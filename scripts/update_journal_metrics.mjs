import fs from "node:fs/promises";
import path from "node:path";

const positionalRoot = process.argv.slice(2).find(value => !String(value).startsWith("--")) || ".";
const candidatesArg = process.argv.find(value => String(value).startsWith("--candidates="));
const candidatesPath = candidatesArg ? path.resolve(String(candidatesArg).slice("--candidates=".length)) : null;
const workspaceRoot = path.resolve(positionalRoot);
const limitArg = process.argv.find(value => /^--limit=\d+$/.test(value));
const limit = limitArg ? Number(limitArg.split("=")[1]) : Infinity;
const catalogPath = path.join(workspaceRoot, "app", "data", "journal_catalog.json");
const catalog = JSON.parse((await fs.readFile(catalogPath, "utf8")).replace(/^\uFEFF/, ""));
if (!Array.isArray(catalog.journals)) catalog.journals = [];
const normalizeJournal = value => String(value || "").toLowerCase().replace(/&amp;/g, "and").replace(/&/g, "and").replace(/[^a-z0-9]+/g, " ").trim();
const existingJournalNames = new Set(catalog.journals.flatMap(journal => [journal.name, ...(journal.aliases || [])]).map(normalizeJournal).filter(Boolean));
let candidateJournalNames = [];
let candidateJournalsAdded = 0;
if (candidatesPath) {
  try {
    const candidateData = JSON.parse((await fs.readFile(candidatesPath, "utf8")).replace(/^\uFEFF/, ""));
    candidateJournalNames = [...new Set((candidateData.results || []).map(item => String(item.venue || "").trim()).filter(Boolean))];
    for (const name of candidateJournalNames) {
      const normalized = normalizeJournal(name);
      if (!normalized || existingJournalNames.has(normalized)) continue;
      catalog.journals.push({
        name,
        aliases: [],
        category: "????",
        cas_partition: null,
        cas_year: null,
        jcr_quartile: null,
        impact_factor: null,
        impact_factor_year: null,
        metrics_status: "candidate_added"
      });
      existingJournalNames.add(normalized);
      candidateJournalsAdded += 1;
    }
  } catch { /* Candidate refresh is best effort; the catalog can still be refreshed normally. */ }
}
const knownDetailUrls = new Map(Object.entries({
  "National Science Review": "https://www.ablesci.com/journal/detail?id=DbVnBD",
  "Journal of the American Chemical Society": "https://www.ablesci.com/journal/detail?id=pnGnw5",
  "ACS Catalysis": "https://www.ablesci.com/journal/detail?id=DMLO65",
  "Nature Catalysis": "https://www.ablesci.com/journal/detail?id=DakLLp",
  "npj Computational Materials": "https://www.ablesci.com/journal/detail?id=5ElOlp",
  "Acta Materialia": "https://www.ablesci.com/journal/detail?id=05Vg0D",
  "Nature Communications": "https://www.ablesci.com/journal/detail?id=pB7xG5",
  "Energy & Environmental Science": "https://www.ablesci.com/journal/detail?id=DbG97r"
}));

const cleanText = html => String(html || "")
  .replace(/<script\b[\s\S]*?<\/script>/gi, " ")
  .replace(/<style\b[\s\S]*?<\/style>/gi, " ")
  .replace(/<[^>]+>/g, " ")
  .replace(/&nbsp;|&#160;/gi, " ")
  .replace(/&amp;/gi, "&")
  .replace(/&lt;/gi, "<")
  .replace(/&gt;/gi, ">")
  .replace(/&quot;/gi, '"')
  .replace(/&#39;/gi, "'")
  .replace(/\s+/g, " ")
  .trim();

async function getText(url) {
  const response = await fetch(url, {
      headers: {"User-Agent": "Mozilla/5.0 literature-daily-digest/1.0", Accept: "text/html,application/xhtml+xml"},
    signal: AbortSignal.timeout(20_000)
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.text();
}

function findDetailUrl(html, names) {
  const links = [...String(html).matchAll(/<a\b[^>]*href=["']([^"']*\/journal\/detail\?id=[^"'&]+[^"']*)["'][^>]*>([\s\S]*?)<\/a>/gi)];
  if (!links.length) return null;
  const normalized = value => cleanText(value).toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  const wanted = names.map(normalized).filter(Boolean).sort((a, b) => b.length - a.length);
  for (const match of links) {
    const label = normalized(match[2]);
    if (wanted.some(name => label === name || label.startsWith(`${name} `))) {
      return new URL(match[1].replace(/&amp;/g, "&"), "https://www.ablesci.com").href;
    }
  }
  return null;
}

function parseMetrics(html) {
  const text = cleanText(html);
  const latestIf = text.match(/(20\d{2})\s*??????[\s\S]{0,160}????????\s*\|?\s*(\d+(?:\.\d+)?)/i);
  const ifMatch = latestIf
    || text.match(/(?:??????|Impact\s*Factor|\bIF\b)\s*[:?]?\s*(\d+(?:\.\d+)?)/i);
  const releaseYear = Number(latestIf?.[1]
    || text.match(/(20\d{2})\s*?[^??]{0,24}(?:????|IF)/)?.[1]
    || text.match(/(?:????|IF)[^??]{0,24}(20\d{2})\s*?/)?.[1]) || null;
  const cas = text.match(/???\s*(20\d{2})\s*???[\s\S]{0,180}?(?:??|????|??|????|?????)?\s*([1-4])\s*?/)
    || text.match(/???[^??]{0,80}?([1-4])\s*?/);
  const jcr = text.match(/(?:JCR|WOS)[^??]{0,60}?Q\s*([1-4])/i)
    || text.match(/Q\s*([1-4])[^??]{0,40}?(?:JCR|WOS)/i);
  return {
    impact_factor: ifMatch ? Number(latestIf ? ifMatch[2] : ifMatch[1]) : null,
    impact_factor_year: releaseYear ? releaseYear - 1 : null,
    cas_partition: cas ? `${cas[cas.length - 1]}?` : null,
    cas_year: cas?.[1] && /^20\d{2}$/.test(cas[1]) ? Number(cas[1]) : null,
    jcr_quartile: jcr ? `Q${jcr[1]}` : null
  };
}

function parseSearchMetrics(html, names) {
  const text = cleanText(html);
  const lowered = text.toLowerCase();
  let index = -1;
  let matchedName = "";
  for (const name of names) {
    const current = lowered.lastIndexOf(String(name).toLowerCase());
    if (current > index) { index = current; matchedName = name; }
  }
  if (index < 0) return {};
  const row = text.slice(index + matchedName.length, index + matchedName.length + 420);
  const impact = row.match(/(\d+(?:\.\d+)?)\s*[??]/);
  const jcr = row.match(/\bQ\s*([1-4])\b/i);
  const releaseYear = Number(text.match(/(20\d{2})\s*?????/)?.[1]) || null;
  return {
    impact_factor: impact ? Number(impact[1]) : null,
    impact_factor_year: impact && releaseYear ? releaseYear - 1 : null,
    cas_partition: null,
    cas_year: null,
    jcr_quartile: jcr ? `Q${jcr[1]}` : null
  };
}

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const checkedAt = new Date().toISOString();
const summary = {checked_at: checkedAt, checked: 0, updated: 0, preserved: 0, candidate_journals: candidateJournalNames.length, candidate_journals_added: candidateJournalsAdded, failures: []};

for (const journal of (catalog.journals || []).slice(0, limit)) {
  summary.checked += 1;
  try {
    const searchUrl = new URL("https://www.ablesci.com/journal/index");
    searchUrl.searchParams.set("keywords", journal.name);
    const names = [journal.name, ...(journal.aliases || [])];
    const searchHtml = await getText(searchUrl);
    const detailUrl = knownDetailUrls.get(journal.name) || findDetailUrl(searchHtml, names);
    const parsed = detailUrl ? parseMetrics(await getText(detailUrl)) : parseSearchMetrics(searchHtml, names);
    if (!Object.values(parsed).some(value => value != null)) throw new Error("No exact metric row or detail page found");
    const changed = ["impact_factor", "impact_factor_year", "cas_partition", "cas_year", "jcr_quartile"]
      .some(key => parsed[key] != null && parsed[key] !== journal[key]);
    for (const [key, value] of Object.entries(parsed)) if (value != null) journal[key] = value;
    journal.metrics_source = "??????????";
    journal.metrics_source_url = detailUrl || searchUrl.href;
    journal.metrics_checked_at = checkedAt;
    journal.metrics_status = detailUrl ? "checked" : "checked_partial_public_index";
    if (changed) summary.updated += 1; else summary.preserved += 1;
  } catch (error) {
    journal.metrics_checked_at = checkedAt;
    journal.metrics_status = "refresh_failed_preserved";
    summary.failures.push({journal: journal.name, error: error.message});
    summary.preserved += 1;
  }
  await sleep(300);
}

catalog.metric_note = "???????????????????????????????????????????????????????????????????????????";
catalog.metrics_last_refresh = checkedAt;
catalog.metrics_refresh_source = "https://www.ablesci.com/journal/index";
await fs.writeFile(catalogPath, JSON.stringify(catalog, null, 2), "utf8");
console.log(JSON.stringify(summary));
