const defaultQueries = [
  "machine learning interatomic potentials catalysis",
  "dynamic catalysis reactive molecular dynamics",
  "constant potential electrochemical interface DFT",
  "single atom catalyst machine learning DFT",
  "methane activation catalyst machine learning"
];
const from = process.argv[2] || "2026-08-01";
const to = process.argv[3] || "2026-08-08";
const output = process.argv[4] || "daily_reports/2026-08-08/source_candidates.json";
const sourceDirectory = process.argv[5] || new URL(".", import.meta.url).pathname;
const profilePath = process.argv[6];
const settingsPath = process.argv[7];

async function profileQueries() {
  if (!profilePath) return defaultQueries;
  try {
    const profile = await (await import("node:fs/promises")).readFile(profilePath, "utf8");
    const values = [...profile.matchAll(/^\s+-\s+"?([^"\r\n]+?)"?\s*$/gm)].map(match => match[1].trim()).filter(Boolean);
    const lowered = values.map(value => value.toLowerCase());
    const has = term => lowered.find(value => value.includes(term)) || "";
    const queries = [
      `${has("machine-learning interatomic") || "machine learning interatomic potentials"} catalysis`,
      `${has("dynamic catalysis") || "dynamic catalysis"} ${has("molecular dynamics") || "molecular dynamics"}`,
      `${has("constant-potential") || "constant potential"} ${has("electrochemical interfaces") || "electrochemical interface"}`,
      `${has("single-atom catalysts") || "single atom catalysts"} ${has("machine learning") || "machine learning"} DFT`,
      `${has("methane activation") || "methane activation"} catalyst DFT`
    ];
    return [...new Set(queries.map(query => query.replace(/\s+/g, " ").trim()))];
  } catch { return defaultQueries; }
}
const queries = await profileQueries();

async function monitoredSettings() {
  if (!settingsPath) return {researchers: [], journals: []};
  try {
    const settings = JSON.parse((await (await import("node:fs/promises")).readFile(settingsPath, "utf8")).replace(/^\uFEFF/, ""));
    const enabledNames = values => [...new Set((values || []).filter(item => item?.enabled !== false && item?.name).map(item => String(item.name).trim()).filter(Boolean))];
    return {researchers: enabledNames(settings.followed_researchers), journals: enabledNames(settings.followed_journals)};
  } catch {
    return {researchers: [], journals: []};
  }
}
const monitored = await monitoredSettings();

function abstractText(inverted) {
  if (!inverted) return "";
  const words = [];
  for (const [word, positions] of Object.entries(inverted)) {
    for (const position of positions) words[position] = word;
  }
  return words.filter(Boolean).join(" ");
}

const all = [];
const sourceStatus = {xmol: "querying", web_of_science: "not_connected", openalex: "queried", crossref: "queried", arxiv: "queried", semantic_scholar: "queried", google_scholar: "browser_assisted", pubmed: "queried"};
async function getJson(url, headers = {}) {
  try {
    const response = await fetch(url, {headers: {"User-Agent": "literature-daily-digest/0.1 (mailto:researcher@example.org)", ...headers}});
    if (!response.ok) return null;
    return await response.json();
  } catch { return null; }
}
async function getText(url, headers = {}) {
  try {
    const response = await fetch(url, {headers: {"User-Agent": "literature-daily-digest/0.1 (mailto:researcher@example.org)", ...headers}});
    if (!response.ok) return null;
    return await response.text();
  } catch { return null; }
}
function decodeXml(value = "") {
  return value.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1").replace(/<[^>]+>/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/\s+/g, " ").trim();
}
function stripMarkup(value = "") {
  return decodeXml(String(value).replace(/<br\s*\/?>/gi, " "));
}
function xmlField(xml, field) {
  return decodeXml(xml.match(new RegExp(`<${field}[^>]*>([\\s\\S]*?)</${field}>`, "i"))?.[1] || "");
}
function pubmedDate(article) {
  const articleDate = article.match(/<ArticleDate[^>]*>([\s\S]*?)<\/ArticleDate>/i)?.[1] || "";
  const dateSource = articleDate || article.match(/<PubDate[^>]*>([\s\S]*?)<\/PubDate>/i)?.[1] || "";
  const year = xmlField(dateSource, "Year");
  const monthRaw = xmlField(dateSource, "Month");
  const day = xmlField(dateSource, "Day");
  const months = {jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12};
  const month = Number(monthRaw) || months[monthRaw.slice(0, 3).toLowerCase()] || 1;
  return year ? `${year}-${String(month).padStart(2, "0")}-${String(Number(day) || 1).padStart(2, "0")}` : "";
}
function addPaper(paper, source, query) {
  const doi = (paper.doi || "").replace(/^https?:\/\/doi.org\//i, "").trim();
  const externalId = paper.external_id || paper.id || "";
  if (!doi && !externalId) return;
  const publicationDate = String(paper.date || "").slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(publicationDate) || publicationDate < from || publicationDate > to) return;
  all.push({...paper, date: publicationDate, doi, external_id: externalId, source, query});
}
function addOpenAlexWork(work, query) {
  addPaper({
    doi: work.doi || "",
    external_id: work.id || "",
    title: work.title || "",
    date: work.publication_date || "",
    venue: work.primary_location?.source?.display_name || work.host_organization_name || "",
    authors: (work.authorships || []).map(author => author.author?.display_name).filter(Boolean).join("; "),
    corresponding_authors: (work.authorships || []).filter(author => author.is_corresponding).map(author => author.author?.display_name).filter(Boolean),
    abstract: abstractText(work.abstract_inverted_index),
    cited: work.cited_by_count || 0,
    oa: Boolean(work.open_access?.is_oa),
    url: work.primary_location?.landing_page_url || work.doi || work.id || null
  }, "OpenAlex", query);
}
function addCrossrefWork(item, query) {
  addPaper({
    doi: item.DOI || "",
    title: item.title?.[0] || "",
    date: item.published?.["date-parts"]?.[0]?.map((part, index) => index ? String(part).padStart(2, "0") : String(part)).join("-") || "",
    venue: item["container-title"]?.[0] || "",
    authors: (item.author || []).map(author => `${author.given || ""} ${author.family || ""}`.trim()).filter(Boolean).join("; "),
    abstract: (item.abstract || "").replace(/<[^>]+>/g, ""),
    cited: 0,
    oa: false,
    url: item.URL || (item.DOI ? `https://doi.org/${item.DOI}` : null)
  }, "Crossref", query);
}
function addXmolWork(item, query) {
  const date = item.pubDate || (item.publishDate ? new Date(Number(item.publishDate)).toISOString().slice(0, 10) : "");
  if (!date || date < from || date > to) return;
  addPaper({
    doi: item.doi || "",
    external_id: item.paperId ? `XMOL:${item.paperId}` : "",
    title: stripMarkup(item.title),
    title_zh: stripMarkup(item.titleZh),
    date,
    venue: item.journalName || item.journalShortName || "",
    authors: stripMarkup(item.author),
    abstract: stripMarkup(item.summary),
    abstract_zh: stripMarkup(item.summaryZh),
    cited: 0,
    oa: Boolean(item.isOa || item.oaStatus),
    impact_factor: Number(item.impactFactor) || null,
    journal_id: item.journalId || null,
    url: item.paperId ? `https://www.x-mol.com/paper/${item.paperId}` : (item.doi ? `https://doi.org/${item.doi}` : null)
  }, "X-MOL", query);
}
async function addBrowserSource(filename, source, statusKey) {
  try {
    const fs = await import("node:fs/promises");
    const path = await import("node:path");
    const sourcePath = path.resolve(sourceDirectory, filename);
    const records = JSON.parse((await fs.readFile(sourcePath, "utf8")).replace(/^\uFEFF/, ""));
    for (const item of Array.isArray(records) ? records : records.results || []) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(item.date || "") || (!/^10\./.test(item.doi || "") && !item.external_id)) continue;
      addPaper({...item, oa: Boolean(item.oa), cited: Number(item.cited || 0)}, source, "browser_adapter");
    }
    sourceStatus[statusKey] = "queried";
  } catch {
    if (!sourceStatus[statusKey] || sourceStatus[statusKey] === "querying") sourceStatus[statusKey] = "not_connected";
  }
}
for (const query of queries) {
  const xmolUrl = new URL("https://www.x-mol.com/spaceApi/next/paper/doc/search");
  xmolUrl.searchParams.set("option", query);
  const xmol = await getJson(xmolUrl, {Accept: "application/json"});
  if (!xmol) sourceStatus.xmol = "partial_failure";
  else {
    sourceStatus.xmol = "queried";
    for (const item of xmol.obj?.pageResults?.results || []) addXmolWork(item, query);
  }

  const url = new URL("https://api.openalex.org/works");
  url.searchParams.set("search", query);
  url.searchParams.set("filter", `from_publication_date:${from},to_publication_date:${to},has_doi:true`);
  url.searchParams.set("per-page", "25");
  url.searchParams.set("sort", "publication_date:desc");
  const data = await getJson(url);
  if (!data) sourceStatus.openalex = "partial_failure";
  for (const work of data.results || []) addOpenAlexWork(work, query);

  const crossrefUrl = new URL("https://api.crossref.org/works");
  crossrefUrl.searchParams.set("query", query); crossrefUrl.searchParams.set("filter", `from-pub-date:${from},until-pub-date:${to},has-doi:true`); crossrefUrl.searchParams.set("rows", "25"); crossrefUrl.searchParams.set("select", "DOI,title,author,published,container-title,abstract,URL,type");
  const crossref = await getJson(crossrefUrl, {Accept: "application/json"});
  if (!crossref) sourceStatus.crossref = "partial_failure";
  for (const item of crossref?.message?.items || []) addCrossrefWork(item, query);

  const semanticUrl = new URL("https://api.semanticscholar.org/graph/v1/paper/search"); semanticUrl.searchParams.set("query", query); semanticUrl.searchParams.set("limit", "25"); semanticUrl.searchParams.set("fields", "title,abstract,authors,venue,publicationDate,externalIds,isOpenAccess,citationCount,url");
  const semantic = await getJson(semanticUrl);
  if (!semantic) sourceStatus.semantic_scholar = "partial_failure";
  for (const item of semantic?.data || []) addPaper({title: item.title || "", date: item.publicationDate || "", venue: item.venue || "", authors: (item.authors || []).map(author => author.name).join("; "), abstract: item.abstract || "", cited: item.citationCount || 0, oa: Boolean(item.isOpenAccess), url: item.url || null, doi: item.externalIds?.DOI || ""}, "Semantic Scholar", query);

  const arxivUrl = new URL("https://export.arxiv.org/api/query"); arxivUrl.searchParams.set("search_query", `all:${query.replace(/\s+/g, " AND all:")}`); arxivUrl.searchParams.set("start", "0"); arxivUrl.searchParams.set("max_results", "25");
  try {
  const arxivResponse = await fetch(arxivUrl, {headers: {"User-Agent": "literature-daily-digest/0.1"}});
    const xml = arxivResponse.ok ? await arxivResponse.text() : "";
    for (const entry of xml.match(/<entry>[\s\S]*?<\/entry>/g) || []) {
      const title = (entry.match(/<title>([\s\S]*?)<\/title>/)?.[1] || "").replace(/\s+/g, " ").trim();
      const summary = (entry.match(/<summary>([\s\S]*?)<\/summary>/)?.[1] || "").replace(/\s+/g, " ").trim();
      const published = entry.match(/<published>(\d{4}-\d{2}-\d{2})/)?.[1] || "";
      const id = entry.match(/<id>(https?:\/\/arxiv\.org\/abs\/[^<]+)<\/id>/)?.[1] || "";
      if (published >= from && published <= to) addPaper({title, date: published, venue: "arXiv", authors: [...entry.matchAll(/<name>([^<]+)<\/name>/g)].map(match => match[1]).join("; "), abstract: summary, cited: 0, oa: true, url: id, external_id: id.replace("https://arxiv.org/abs/", "arXiv:")}, "arXiv", query);
    }
  } catch { sourceStatus.arxiv = "partial_failure"; }

  const pubmedSearch = new URL("https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esearch.fcgi");
  pubmedSearch.searchParams.set("db", "pubmed");
  pubmedSearch.searchParams.set("retmode", "json");
  pubmedSearch.searchParams.set("retmax", "25");
  pubmedSearch.searchParams.set("sort", "pub+date");
  pubmedSearch.searchParams.set("term", `(${query}) AND (\"${from}\"[Date - Publication] : \"${to}\"[Date - Publication])`);
  const pubmedIds = await getJson(pubmedSearch);
  if (!pubmedIds) sourceStatus.pubmed = "partial_failure";
  const ids = pubmedIds?.esearchresult?.idlist || [];
  if (ids.length) {
    const pubmedFetch = new URL("https://eutils.ncbi.nlm.nih.gov/entrez/eutils/efetch.fcgi");
    pubmedFetch.searchParams.set("db", "pubmed");
    pubmedFetch.searchParams.set("retmode", "xml");
    pubmedFetch.searchParams.set("id", ids.join(","));
    const xml = await getText(pubmedFetch);
    if (!xml) sourceStatus.pubmed = "partial_failure";
    for (const article of xml?.match(/<PubmedArticle>[\s\S]*?<\/PubmedArticle>/g) || []) {
      const pmid = xmlField(article, "PMID");
      const doi = decodeXml(article.match(/<ArticleId\b[^>]*IdType=["']doi["'][^>]*>([\s\S]*?)<\/ArticleId>/i)?.[1] || "");
      const authors = [...article.matchAll(/<Author\b[^>]*>([\s\S]*?)<\/Author>/gi)].map(match => {
        const last = xmlField(match[1], "LastName"), fore = xmlField(match[1], "ForeName");
        return [fore, last].filter(Boolean).join(" ") || xmlField(match[1], "CollectiveName");
      }).filter(Boolean).join("; ");
      const abstracts = [...article.matchAll(/<AbstractText\b[^>]*>([\s\S]*?)<\/AbstractText>/gi)].map(match => decodeXml(match[1])).filter(Boolean).join(" ");
      addPaper({title: xmlField(article, "ArticleTitle"), date: pubmedDate(article), venue: xmlField(article.match(/<Journal\b[\s\S]*?<\/Journal>/i)?.[0] || "", "Title"), authors, abstract: abstracts, cited: 0, oa: false, url: pmid ? `https://pubmed.ncbi.nlm.nih.gov/${pmid}/` : null, doi, external_id: pmid ? `PMID:${pmid}` : ""}, "PubMed", query);
    }
  }
}

function normalizedName(value) {
  return String(value || "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}
async function monitoredCrossref(parameter, value, query) {
  const url = new URL("https://api.crossref.org/works");
  url.searchParams.set(parameter, value);
  url.searchParams.set("filter", `from-pub-date:${from},until-pub-date:${to},has-doi:true`);
  url.searchParams.set("rows", "25");
  url.searchParams.set("select", "DOI,title,author,published,container-title,abstract,URL,type");
  const data = await getJson(url, {Accept: "application/json"});
  if (!data) sourceStatus.crossref = "partial_failure";
  for (const item of data?.message?.items || []) addCrossrefWork(item, query);
}
async function monitoredOpenAlex(entity, name, query) {
  const lookup = new URL(`https://api.openalex.org/${entity}`);
  lookup.searchParams.set("search", name);
  lookup.searchParams.set("per-page", "5");
  const lookupData = await getJson(lookup);
  if (!lookupData) { sourceStatus.openalex = "partial_failure"; return; }
  const candidates = lookupData.results || [];
  const match = candidates.find(item => normalizedName(item.display_name) === normalizedName(name)) || candidates[0];
  if (!match?.id) return;
  const works = new URL("https://api.openalex.org/works");
  const monitorFilter = entity === "authors" ? `author.id:${match.id}` : `primary_location.source.id:${match.id}`;
  works.searchParams.set("filter", `${monitorFilter},from_publication_date:${from},to_publication_date:${to}`);
  works.searchParams.set("per-page", "25");
  works.searchParams.set("sort", "publication_date:desc");
  const worksData = await getJson(works);
  if (!worksData) { sourceStatus.openalex = "partial_failure"; return; }
  for (const work of worksData.results || []) addOpenAlexWork(work, query);
}

for (const researcher of monitored.researchers) {
  const query = `followed_researcher:${researcher}`;
  await monitoredCrossref("query.author", researcher, query);
  await monitoredOpenAlex("authors", researcher, query);
}
for (const journal of monitored.journals) {
  const query = `followed_journal:${journal}`;
  await monitoredCrossref("query.container-title", journal, query);
  await monitoredOpenAlex("sources", journal, query);
}

await addBrowserSource("xmol_candidates.json", "X-MOL", "xmol");
await addBrowserSource("wos_candidates.json", "Web of Science", "web_of_science");
await addBrowserSource("google_scholar_candidates.json", "Google Scholar", "google_scholar");

const unique = new Map();
for (const paper of all) {
  const key = (paper.doi || paper.external_id).toLowerCase();
  const existing = unique.get(key);
  if (!existing) { unique.set(key, {...paper, sources: [paper.source]}); continue; }
  const paperIsRicher = String(paper.abstract || "").length > String(existing.abstract || "").length;
  const primary = paperIsRicher ? paper : existing;
  const secondary = paperIsRicher ? existing : paper;
  unique.set(key, {
    ...secondary,
    ...primary,
    title_zh: paper.title_zh || existing.title_zh || "",
    abstract_zh: paper.abstract_zh || existing.abstract_zh || "",
    impact_factor: paper.impact_factor ?? existing.impact_factor ?? null,
    journal_id: paper.journal_id || existing.journal_id || null,
    corresponding_authors: paper.corresponding_authors?.length ? paper.corresponding_authors : existing.corresponding_authors || [],
    sources: [...new Set([...(existing.sources || [existing.source]), paper.source].filter(Boolean))]
  });
}
if (unique.size === 0) {
  const fs = await import("node:fs/promises");
  const path = await import("node:path");
  const reportsRoot = path.resolve(output, "..", "..");
  try {
    const dirs = (await fs.readdir(reportsRoot, {withFileTypes: true}))
      .filter(entry => entry.isDirectory() && entry.name.length === 10 && entry.name[4] === "-" && entry.name[7] === "-")
      .sort((a, b) => b.name.localeCompare(a.name));
    for (const entry of dirs) {
      if (entry.name === to) continue;
      const cachedPath = path.join(reportsRoot, entry.name, "source_candidates.json");
      try {
        const cached = JSON.parse((await fs.readFile(cachedPath, "utf8")).replace(/^\uFEFF/, ""));
        for (const item of cached.results || []) {
          const publicationDate = String(item.date || "").slice(0, 10);
          if (!/^\d{4}-\d{2}-\d{2}$/.test(publicationDate) || publicationDate < from || publicationDate > to) continue;
          const key = (item.doi || item.external_id || item.id || "").toLowerCase();
          if (key && !unique.has(key)) unique.set(key, {...item, date: publicationDate, source: item.source || "cached", cached_from: entry.name});
        }
        if (unique.size) {
          for (const key of ["openalex", "crossref", "arxiv", "semantic_scholar", "pubmed"]) sourceStatus[key] = "cached_fallback";
          break;
        }
      } catch { /* ignore malformed cache */ }
    }
  } catch { /* no cache directory */ }
}
const terms = ["catalys", "machine learning", "potential", "DFT", "electro", "molecular dynamics", "single atom", "methane", "interface"];
const papers = [...unique.values()].map(paper => {
  const haystack = `${paper.title} ${paper.abstract}`.toLowerCase();
  const sourceBonus = {"X-MOL": 6, "Web of Science": 6, "OpenAlex": 5, "Crossref": 4, "PubMed": 4, "Google Scholar": 4, "arXiv": 3, "Semantic Scholar": 2}[paper.source] || 0;
  paper.score = terms.reduce((score, term) => score + (haystack.includes(term.toLowerCase()) ? 1 : 0), 0) * 10 + sourceBonus + (paper.oa ? 2 : 0) + Math.min(paper.cited, 20) / 10;
  return paper;
}).sort((a, b) => b.score - a.score || String(b.date || "").localeCompare(String(a.date || "")));

const result = {
  generated_at: new Date().toISOString(),
  window: {from, to},
  queries,
  monitored: {schedule: "daily", researchers: monitored.researchers, journals: monitored.journals},
  source_status: sourceStatus,
  count: papers.length,
  results: papers.slice(0, 40)
};
const fs = await import("node:fs/promises");
const path = await import("node:path");
await fs.mkdir(path.dirname(path.resolve(output)), {recursive: true});
await fs.writeFile(output, JSON.stringify(result, null, 2), "utf8");
console.log(JSON.stringify({output, count: result.count, selected: result.results.length, source_status: result.source_status}));
