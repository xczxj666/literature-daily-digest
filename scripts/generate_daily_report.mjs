import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const [date, candidatesPath, outputDir, requestedCount = "10"] = process.argv.slice(2);
if (!date || !candidatesPath || !outputDir) {
  throw new Error("Usage: node generate_daily_report.mjs DATE CANDIDATES_JSON OUTPUT_DIR [COUNT]");
}

const workspaceRoot = path.resolve(outputDir, "..", "..");
const candidates = JSON.parse((await fs.readFile(candidatesPath, "utf8")).replace(/^\uFEFF/, ""));
const profilePath = path.join(workspaceRoot, "config", "research_profile.yaml");
const profileText = await fs.readFile(profilePath, "utf8").catch(() => "");
const rediscoveryDays = Number(profileText.match(/rediscovery_days:\s*(\d+)/)?.[1] || 60);
const minimumRecommendations = Math.max(1, Number(profileText.match(/daily_recommendations_min:\s*(\d+)/)?.[1] || 5));

let translations = {};
try {
  translations = JSON.parse((await fs.readFile(path.join(outputDir, "translations_zh.json"), "utf8")).replace(/^\uFEFF/, ""));
} catch { /* Translation overrides are optional. */ }
try {
  const curated = JSON.parse((await fs.readFile(path.join(outputDir, "translations_curated_zh.json"), "utf8")).replace(/^\uFEFF/, ""));
  translations = {...translations, ...curated};
} catch { /* Curated translations are optional and take precedence when present. */ }

let journalCatalog = {journals: []};
try {
  journalCatalog = JSON.parse((await fs.readFile(path.join(workspaceRoot, "app", "data", "journal_catalog.json"), "utf8")).replace(/^\uFEFF/, ""));
} catch { /* Journal metrics degrade to explicit unknown labels. */ }

const historyPath = process.env.LITERATURE_DIGEST_HISTORY_PATH
  ? path.resolve(process.env.LITERATURE_DIGEST_HISTORY_PATH)
  : path.join(workspaceRoot, "app", "data", "recommendation_history.json");
let history = {schema_version: 1, items: {}};
try {
  history = JSON.parse((await fs.readFile(historyPath, "utf8")).replace(/^\uFEFF/, ""));
  if (!history.items || Array.isArray(history.items)) history.items = {};
} catch { /* Start with an empty recommendation history. */ }

const normalizeJournal = value => String(value || "").toLowerCase().replace(/&amp;/g, "and").replace(/&/g, "and").replace(/[^a-z0-9]+/g, " ").trim();
const normalizeIdentifier = value => String(value || "").replace(/^https?:\/\/doi\.org\//i, "").toLowerCase().trim();
const normalizeTitle = value => String(value || "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const historyKey = item => item.doi ? `doi:${normalizeIdentifier(item.doi)}`
  : item.external_id ? `id:${normalizeIdentifier(item.external_id)}`
    : `title:${normalizeTitle(item.title)}`;
const journalLookup = new Map();
for (const journal of journalCatalog.journals || []) {
  for (const name of [journal.name, ...(journal.aliases || [])]) journalLookup.set(normalizeJournal(name), journal);
}
const preferredJournalBlock = profileText.match(/preferred_journals:\s*\n([\s\S]*?)(?=\n[a-z_]+:\s|\n*$)/)?.[1] || "";
const preferredJournalNames = [...preferredJournalBlock.matchAll(/^\s*-\s*["']?(.+?)["']?\s*$/gm)]
  .map(match => match[1].trim().replace(/["']$/g, ""));
const visibleJournalCatalog = [];
for (const journalName of preferredJournalNames) {
  const journal = journalLookup.get(normalizeJournal(journalName));
  if (!journal || journal.cas_partition !== "1?" || visibleJournalCatalog.some(item => normalizeJournal(item.name) === normalizeJournal(journal.name))) continue;
  visibleJournalCatalog.push(journal);
}
const configuredCasPartitions = new Set(
  (profileText.match(/cas_partitions:\s*\[([^\]]*)\]/)?.[1]?.match(/[1-4]?/g) || ["1?", "2?"])
);
const excludeUnknownMetrics = !/exclude_unknown_metrics:\s*false/i.test(profileText);
const resolveJournalMetrics = venue => {
  const catalogMetrics = journalLookup.get(normalizeJournal(venue)) || null;
  return catalogMetrics?.verified_metrics
    ? {...catalogMetrics, ...catalogMetrics.verified_metrics}
    : catalogMetrics;
};

const relevanceTerms = ["catalys", "machine learning", "potential", "dft", "electro", "molecular dynamics", "single atom", "methane", "reaction network", "interface", "first-principles", "interatomic potential"];
const excludedTerms = [
  "biosens", "healthcare", "lung injury", "disease", "microneedle", "immunotherapy", "clinical",
  "biodiesel", "lipase", "battery", "batteries", "solid electrolyte", "sei formation", "supercapacitor",
  "optoelectronic", "thermoelectric", "drug binding", "biomolecular", "synaptic", "cortisol", "sensing",
  "microdroplet", "microdroplets"
];
const domainTerms = [
  "catalys", "electrocatal", "photocatal", "reaction pathway", "reaction intermediate", "hydrogenation",
  "oxygen reduction", "hydrogen evolution", "co2 reduction", "co2 methanation", "methane activation",
  "water activation", "spillover", "electrochemical interface", "constant potential", "grand canonical",
  "interatomic potential", "machine learning force field", "reactive molecular dynamics"
];
const textOf = item => `${item.title || ""} ${item.abstract || ""}`.toLowerCase();
const hasChinese = value => /[\u3400-\u9fff]/.test(String(value || ""));
const isUseful = item => !excludedTerms.some(term => textOf(item).includes(term))
  && domainTerms.some(term => textOf(item).includes(term));
const score = item => {
  const hits = relevanceTerms.filter(term => textOf(item).includes(term)).length;
  return Number(item.score || 0) + hits * 10 + (item.oa ? 2 : 0);
};
const rejectedByVenueQuality = [];
const ranked = (candidates.results || []).filter(isUseful).filter(item => {
  const journalMetrics = resolveJournalMetrics(item.venue);
  const partition = journalMetrics?.cas_partition || null;
  const allowed = partition ? configuredCasPartitions.has(partition) : !excludeUnknownMetrics;
  if (!allowed) rejectedByVenueQuality.push({
    title: item.title || "",
    venue: item.venue || "",
    cas_partition: partition
  });
  return allowed;
}).sort((a, b) => score(b) - score(a) || String(b.date || "").localeCompare(String(a.date || "")));

const reportDate = new Date(`${date}T00:00:00Z`);
const elapsedDays = lastDate => Math.floor((reportDate - new Date(`${lastDate}T00:00:00Z`)) / 86_400_000);
const suppressed = [];
const eligible = ranked.filter(item => {
  const previous = history.items[historyKey(item)];
  if (!previous?.last_recommended || previous.last_recommended === date) return true;
  const elapsed = elapsedDays(previous.last_recommended);
  if (elapsed >= 0 && elapsed < rediscoveryDays) {
    suppressed.push({key: historyKey(item), last_recommended: previous.last_recommended, title: item.title || ""});
    return false;
  }
  return true;
});

const maximumRecommendations = Math.max(minimumRecommendations, Math.min(10, Number.parseInt(requestedCount, 10) || 10));
const topEligibleScore = eligible.length ? score(eligible[0]) : 0;
const qualityFloor = topEligibleScore ? Math.max(18, topEligibleScore * 0.78) : 0;
const qualityCount = qualityFloor ? eligible.filter(item => score(item) >= qualityFloor).length : 0;
const targetCount = Math.min(maximumRecommendations, Math.max(minimumRecommendations, qualityCount));
const selected = eligible.slice(0, Math.min(eligible.length, targetCount));
const recommendations = selected.map((item, index) => {
  const identifier = item.doi || item.external_id || item.id || `candidate-${index + 1}`;
  const translation = translations[String(identifier).toLowerCase()] || {};
  const terms = relevanceTerms.filter(term => textOf(item).includes(term)).slice(0, 4);
  const journalMetrics = resolveJournalMetrics(item.venue);
  return {
    rank: index + 1,
    date: item.date || date,
    source: item.source || "unknown",
    sources: item.sources || [item.source || "unknown"],
    venue: item.venue || "",
    authors: translation.authors || item.authors || "",
    corresponding_authors: Array.isArray(translation.corresponding_authors)
      ? translation.corresponding_authors
      : (Array.isArray(item.corresponding_authors) ? item.corresponding_authors : []),
    journal_metrics: journalMetrics,
    doi: item.doi || null,
    external_id: item.external_id || null,
    url: item.url || (item.doi ? `https://doi.org/${item.doi}` : null),
    oa: Boolean(item.oa),
    title_en: item.title || identifier,
    title_zh: hasChinese(translation.title_zh) ? translation.title_zh : (hasChinese(item.title_zh) ? item.title_zh : "??????"),
    abstract_en: item.abstract || "Abstract unavailable from metadata source.",
    abstract_zh: hasChinese(translation.abstract_zh) ? translation.abstract_zh : (hasChinese(item.abstract_zh) ? item.abstract_zh : "???????"),
    reason: item.reason || `????????????????????????????????????${terms.join("?") || "???"}??`,
    tags: item.tags || terms,
    tag_source: "research_profile_match",
    toc_image_url: item.toc_image_url || null,
    zotero_status: "not_in_scope"
  };
});

const report = {
  report_date: date,
  period: {from: candidates.window?.from || "", to: candidates.window?.to || date, rule: "published in the configured discovery window"},
  profile: "config/research_profile.yaml",
  databases: [
    ["OpenAlex", "openalex"], ["Crossref", "crossref"], ["arXiv", "arxiv"],
    ["Semantic Scholar", "semantic_scholar"], ["Google Scholar", "google_scholar"], ["PubMed", "pubmed"],
    ["X-MOL", "xmol"], ["Web of Science", "web_of_science"]
  ].map(([name, key], index) => ({name, priority: index + 1, status: candidates.source_status?.[key] || "not_queried"})),
  queries: candidates.queries || [],
  monitored: candidates.monitored || {schedule: "daily", researchers: [], journals: []},
  repeat_control: {rediscovery_days: rediscoveryDays, suppressed_count: suppressed.length, suppressed},
  selection: {
    mode: "quality_adaptive",
    minimum: minimumRecommendations,
    maximum: maximumRecommendations,
    eligible_count: eligible.length,
    quality_floor: qualityFloor,
    quality_count: qualityCount,
    venue_quality: {
      cas_partitions: [...configuredCasPartitions],
      exclude_unknown_metrics: excludeUnknownMetrics,
      rejected_count: rejectedByVenueQuality.length
    }
  },
  count: recommendations.length,
  download_policy: "????????????Zotero ????????? skill?",
  recommendations
};

await fs.mkdir(outputDir, {recursive: true});
await fs.writeFile(path.join(outputDir, "recommendations.json"), JSON.stringify(report, null, 2), "utf8");

const md = [
  `# ?????? ? ${date}`,
  "",
  `?????${report.period.from} ? ${report.period.to}???? ${recommendations.length} ????${rediscoveryDays} ??????? ${suppressed.length} ??`,
  "",
  ...recommendations.map(paper => [
    `## ${paper.rank}. ${paper.title_zh}`,
    `**????**?${paper.title_en}`,
    `**??**?${paper.venue || ""}?**?????**?${paper.journal_metrics?.cas_partition || "???"}?**????**?${paper.journal_metrics?.impact_factor ?? "???"}?**??**?${paper.date}?**??**?${paper.source}`,
    `**??**?${paper.authors || ""}`,
    `**DOI/??**?${paper.doi || paper.external_id || ""}`,
    `**????**?${paper.reason}`,
    `**????**?${paper.abstract_zh}`,
    ""
  ].join("\n"))
].join("\n");
await fs.writeFile(path.join(outputDir, "recommendations.md"), md, "utf8");

// Keep the report UI with the skill instead of depending on a generated, historical report.
// This lets the output directory be safely reset before a fresh run.
const templatePath = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "templates", "recommendations.html");
const template = await fs.readFile(templatePath, "utf8");
const sourceNames = ["OpenAlex", "Crossref", "arXiv", "Semantic Scholar", "Google Scholar", "PubMed", "X-MOL", "Web of Science"];
const templatePapers = recommendations.map(paper => [
  paper.rank, paper.title_zh, paper.title_en, paper.venue, paper.date, paper.doi || paper.external_id || "",
  paper.abstract_zh, paper.abstract_en, paper.reason, paper.tags, paper.source, paper.oa,
  paper.toc_image_url ? {url: paper.toc_image_url, alt: paper.title_en} : null,
  paper.authors || "", paper.corresponding_authors || [], paper.journal_metrics
]);
const safeJs = value => JSON.stringify(value).replace(/</g, "\\u003c");
const replaceRequired = (text, pattern, value, label) => {
  if (!pattern.test(text)) throw new Error(`Daily report template is missing ${label}: ${templatePath}`);
  return text.replace(pattern, value);
};

let html = template;
html = html.replaceAll("?? Zotero ????", "?????????");
html = replaceRequired(html, /<title>[^<]*<\/title>/, `<title>???? ? ${date}</title>`, "title");
html = replaceRequired(html, /<div class="window">[\s\S]*?<\/div>/, `<div class="window">${report.period.from} ? ${report.period.to}</div>`, "report window");
html = replaceRequired(html, /<span class="hint">[\s\S]*?<\/span>/, `<span class="hint">${recommendations.length} ???</span>`, "candidate count");
html = replaceRequired(html, /const reportDate='[^']*';/, `const reportDate=${safeJs(date)};`, "report date");
html = replaceRequired(html, /const papers=\[[\s\S]*?\n\s*\];/, `const papers=${safeJs(templatePapers)};`, "papers");
html = replaceRequired(html, /const journalCatalog=\[[^\n]*\];/, `const journalCatalog=${safeJs(visibleJournalCatalog)};`, "journal catalog");
html = replaceRequired(html, /const availableSources=\[[^\n]*\];/, `const availableSources=${safeJs(sourceNames)};`, "available sources");
html = replaceRequired(html, /const initialSources=\[[^\n]*\];/, `const initialSources=${safeJs(sourceNames)};`, "selected sources");
await fs.writeFile(path.join(outputDir, "recommendations.html"), html, "utf8");

// A rerun for the same report date replaces that day's history rather than accumulating stale selections.
for (const [key, item] of Object.entries(history.items)) {
  if (item.last_recommended === date) delete history.items[key];
}
for (const item of selected) {
  const key = historyKey(item);
  history.items[key] = {
    title: item.title || "",
    doi: item.doi || null,
    external_id: item.external_id || null,
    last_recommended: date
  };
}
for (const [key, item] of Object.entries(history.items)) {
  if (item.last_recommended && elapsedDays(item.last_recommended) > 365) delete history.items[key];
}
if (process.env.LITERATURE_DIGEST_HISTORY_READONLY !== "1") {
  await fs.mkdir(path.dirname(historyPath), {recursive: true});
  await fs.writeFile(historyPath, JSON.stringify(history, null, 2), "utf8");
}

console.log(JSON.stringify({date, count: recommendations.length, repeat_suppressed: suppressed.length, outputDir}));
