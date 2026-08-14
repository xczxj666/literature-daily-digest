import fs from "node:fs/promises";
import path from "node:path";

const [workspaceArg, latestDateArg] = process.argv.slice(2);
if (!workspaceArg) throw new Error("Usage: node build_literature_site.mjs WORKSPACE_ROOT [LATEST_DATE]");

const workspaceRoot = path.resolve(workspaceArg);
const reportsRoot = path.join(workspaceRoot, "daily_reports");
const sitePath = path.join(reportsRoot, "index.html");
const libraryPath = path.join(reportsRoot, "library.json");
const datePattern = /^\d{4}-\d{2}-\d{2}$/;
const normalizeIdentifier = value => String(value || "").replace(/^https?:\/\/doi\.org\//i, "").trim().toLowerCase();
const normalizeTitle = value => String(value || "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const keyOf = item => item.doi ? `doi:${normalizeIdentifier(item.doi)}`
  : item.external_id ? `id:${normalizeIdentifier(item.external_id)}`
    : `title:${normalizeTitle(item.title_en || item.title || item.title_zh)}`;
const asArray = value => Array.isArray(value) ? value : (value ? [value] : []);

const entries = await fs.readdir(reportsRoot, {withFileTypes: true});
const reportDates = entries.filter(entry => entry.isDirectory() && datePattern.test(entry.name)).map(entry => entry.name).sort();
const items = new Map();
const reports = [];
for (const date of reportDates) {
  let report;
  try { report = JSON.parse((await fs.readFile(path.join(reportsRoot, date, "recommendations.json"), "utf8")).replace(/^\uFEFF/, "")); }
  catch { continue; }
  const recommendations = Array.isArray(report.recommendations) ? report.recommendations : [];
  reports.push({date: report.report_date || date, count: recommendations.length, period: report.period || null, path: `${date}/recommendations.html`});
  for (const recommendation of recommendations) {
    const key = keyOf(recommendation);
    if (!key || key.endsWith(":")) continue;
    const old = items.get(key);
    const dates = new Set([...(old?.recommended_dates || []), report.report_date || date]);
    const sources = new Set([...(old?.sources || []), ...asArray(recommendation.sources), recommendation.source].filter(Boolean));
    const tags = new Set([...(old?.tags || []), ...asArray(recommendation.tags)].filter(Boolean));
    const latest = !old || String(report.report_date || date) >= String(old.last_recommended || "") ? recommendation : old;
    items.set(key, {
      ...old,
      ...latest,
      id: key,
      sources: [...sources],
      tags: [...tags],
      recommended_dates: [...dates].sort().reverse(),
      first_recommended: [...dates].sort()[0],
      last_recommended: [...dates].sort().reverse()[0],
      recommendation_count: dates.size
    });
  }
}
reports.sort((a, b) => b.date.localeCompare(a.date));
const latestReportDate = latestDateArg || reports[0]?.date || new Date().toISOString().slice(0, 10);
const library = {
  schema_version: 1,
  updated_at: new Date().toISOString(),
  latest_report_date: latestReportDate,
  total_reports: reports.length,
  total_items: items.size,
  reports,
  items: [...items.values()].sort((a, b) => String(b.last_recommended || b.date || "").localeCompare(String(a.last_recommended || a.date || "")))
};
await fs.writeFile(libraryPath, JSON.stringify(library, null, 2), "utf8");

const latestReport = reports.find(report => report.date === latestReportDate) || reports[0];
if (!latestReport) throw new Error("No daily report is available to use as the UI template.");
const templatePath = path.join(reportsRoot, latestReport.path);
let html = await fs.readFile(templatePath, "utf8");
const safeJs = value => JSON.stringify(value).replace(/</g, "\\u003c");
const normalizeSourceLabel = value => {
  const text = String(value || "").trim();
  if (!text) return "";
  if (text.toLowerCase() === "cached") return "????";
  if (/^openalex/i.test(text)) return "OpenAlex";
  if (/^crossref/i.test(text)) return "Crossref";
  if (/^arxiv/i.test(text)) return "arXiv";
  if (/^semantic scholar/i.test(text)) return "Semantic Scholar";
  if (/^google scholar/i.test(text)) return "Google Scholar";
  if (/^pubmed/i.test(text)) return "PubMed";
  if (/^x[- ]?mol/i.test(text)) return "X-MOL";
  if (/^(web of science|wos)/i.test(text)) return "Web of Science";
  return text.replace(/?.*???.*?|\s*\(.*not connected.*\)/gi, "").trim();
};
const sourceNames = [...new Set(library.items.flatMap(item => item.sources || [item.source]).map(normalizeSourceLabel).filter(Boolean).filter(source => source !== "????"))].sort();
const tags = [...new Set(library.items.flatMap(item => item.tags || []).filter(Boolean))].sort((a, b) => String(a).localeCompare(String(b), "zh"));
const filterOptions = (values, allLabel) => [`<option value="all">${allLabel}</option>`, ...values.map(value => `<option value="${String(value).replace(/&/g, "&amp;").replace(/"/g, "&quot;")}">${String(value).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")}</option>`)].join("");
const paperTuples = library.items.map((item, index) => [
  index + 1, item.title_zh || "???????", item.title_en || item.title || "", item.venue || "", item.date || latestReportDate,
  item.doi || item.external_id || "", item.abstract_zh || item.abstract_en || "", item.abstract_en || "", item.reason || "",
  item.tags || [], normalizeSourceLabel(item.source) || "unknown", Boolean(item.oa), item.toc_image_url ? {url: item.toc_image_url, alt: item.title_en || item.title || ""} : null,
  item.authors || "", item.corresponding_authors || [], item.journal_metrics || null,
  {recommended_dates: item.recommended_dates || [], sources: [...new Set((item.sources || [item.source]).map(normalizeSourceLabel).filter(Boolean).filter(source => source !== "????"))], recommendation_count: item.recommendation_count || 1, last_recommended: item.last_recommended || item.date || latestReportDate}
]);

const styleAnchor = "    @media (max-width:980px)";
const filterCss = `    .library-filter { margin:0 0 18px; padding:14px 16px; }\n    .library-filter-title { display:flex; justify-content:space-between; align-items:center; gap:12px; margin-bottom:10px; }\n    .library-filter-title h2 { margin:0; }\n    .library-filter-title span { color:var(--muted); font-size:12px; }\n    .library-filter-row { display:grid; grid-template-columns:1fr 1fr 1fr 2fr; gap:9px; align-items:center; }\n    .library-filter-row label { display:grid; gap:4px; color:var(--muted); font-size:12px; }\n    .library-filter-row select,.library-filter-row input { width:100%; border:1px solid #c9d5dd; border-radius:4px; padding:8px 9px; color:var(--ink); background:#fff; font:inherit; }\n    .library-filter-status { margin-top:9px; color:var(--muted); font-size:12px; }\n    @media (max-width:980px) { .library-filter-row { grid-template-columns:1fr 1fr; } }\n    @media (max-width:620px) { .library-filter-row { grid-template-columns:1fr; } }\n`;
if (html.includes(styleAnchor)) html = html.replace(styleAnchor, filterCss + styleAnchor);
const filterHtml = `<section class="panel library-filter"><div class="library-filter-title"><h2>????</h2><span>????????????</span></div><div class="library-filter-row"><label>??<select id="libraryDateFilter"><option value="all">????</option><option value="today">????</option><option value="week">????</option><option value="month">????</option></select></label><label>??/??<select id="libraryTagFilter">${filterOptions(tags, "????")}</select></label><label>??<select id="librarySourceFilter">${filterOptions(sourceNames, "????")}</select></label><label>???<input id="libraryQuery" placeholder="???????????DOI??????"></label></div><div class="library-filter-status" id="libraryFilterStatus"></div></section>`;
const compactUiCss = `    .control-grid { height:430px !important; }\n    .library-filter-quick { display:flex; flex-wrap:wrap; gap:7px; margin-bottom:10px; padding-bottom:10px; border-bottom:1px solid var(--line); }\n    .library-filter-quick button { border:1px solid #c9e4f1; background:var(--paper); color:#075f8d; border-radius:4px; padding:6px 11px; font:inherit; cursor:pointer; }\n    .library-filter-quick button.active,.library-filter-quick button:hover { color:#fff; background:var(--primary); border-color:var(--primary); }\n`;
html = html.replace('</style>', compactUiCss + '</style>');
const polishUiCss = `    .library-filter-title span { color:var(--primary-dark); background:var(--primary-soft); border:1px solid #c9e4f1; border-radius:4px; padding:4px 8px; white-space:nowrap; }
    .library-filter-row input[type=date] { cursor:pointer; }
`;
html = html.replace('</style>', polishUiCss + '</style>');
const beautifyCss = `    :root { --ink:#132238; --muted:#64748b; --line:#dbe5f1; --paper:#fff; --page:#f5f7fb; --primary:#2563eb; --primary-dark:#1e3a8a; --primary-soft:#eef4ff; --sky:#60a5fa; --green:#0f9f77; --green-soft:#e9fbf4; --yellow:#f59e0b; --yellow-soft:#fff7e6; --orange:#f97316; --orange-soft:#fff1e8; --vermillion:#dc5a3c; --purple:#8b5cf6; }
    body { color:var(--ink); background:radial-gradient(circle at 12% -8%, #eaf2ff 0, transparent 34%), radial-gradient(circle at 92% 0%, #f2eaff 0, transparent 28%), var(--page); font-family:"Inter","Noto Sans SC","Microsoft YaHei","Segoe UI",Arial,sans-serif; }
    .appbar { min-height:76px; position:sticky; top:0; z-index:20; background:rgba(255,255,255,.94); color:var(--ink); border-bottom:1px solid #e2e8f0; box-shadow:0 8px 28px rgba(30,58,138,.08); backdrop-filter:blur(14px); }
    .appbar::after { content:""; position:absolute; left:0; right:0; bottom:-1px; height:3px; background:linear-gradient(90deg,#2563eb 0%,#06b6d4 48%,#8b5cf6 100%); }
    .brand { display:inline-flex; align-items:center; gap:10px; color:#0f172a; font-size:22px; font-weight:750; letter-spacing:-.03em; }
    .brand::before { content:""; width:18px; height:18px; display:inline-block; flex:none; border-radius:6px; transform:rotate(45deg); background:linear-gradient(135deg,#2563eb 0%,#06b6d4 48%,#a855f7 100%); box-shadow:0 5px 12px rgba(37,99,235,.24); }
    .brand span { color:#64748b; font-weight:500; }
    main { max-width:1440px; padding:34px 28px 84px; }
    .control-grid { margin-bottom:26px; }
    .panel { background:rgba(255,255,255,.88); border:1px solid rgba(148,163,184,.22); border-radius:18px; padding:22px; box-shadow:0 18px 48px rgba(30,58,138,.08); backdrop-filter:blur(10px); }
    .preferences { gap:0 32px; }
    .preference-left { padding-right:32px; border-right-color:#e2e8f0; }
    .preference-subsection + .preference-subsection { border-top-color:#e2e8f0; }
    h2 { font-size:20px; font-weight:750; letter-spacing:-.02em; }
    .preference-section h2, .preference-subsection h2 { color:#172554; }
    .chip-row { gap:8px; }
    .chip { color:#1d4ed8; background:linear-gradient(135deg,#eff6ff,#eef2ff); border:1px solid #c7d7fe; border-radius:999px; padding:6px 8px 6px 12px; box-shadow:0 3px 9px rgba(37,99,235,.06); }
    .chip-remove { color:#5b7ccc; border-radius:999px; }
    .chip-remove:hover { background:#2563eb; }
    .icon-btn { width:38px; height:38px; border-radius:12px; border-color:#bfdbfe; background:#f8fbff; color:#2563eb; box-shadow:0 5px 12px rgba(37,99,235,.08); transition:transform .18s ease, box-shadow .18s ease, background .18s ease; }
    .icon-btn:hover { background:#2563eb; color:#fff; transform:translateY(-2px); box-shadow:0 8px 18px rgba(37,99,235,.22); }
    .person-row, .catalog-journal, .source-option { border-color:#e2e8f0; border-radius:12px; background:rgba(248,250,252,.82); padding:10px 12px; }
    .person-row:hover, .catalog-journal:hover, .source-option:hover { border-color:#bfdbfe; background:#f8fbff; }
    .journal-meta span, .metric-badge { border-radius:999px; border-color:#c7d7fe; background:#eff6ff; color:#315b9e; padding:3px 8px; }
    .monitor-badge { border-radius:999px; padding:3px 8px; }
    .source-chip { border-radius:999px; padding:6px 10px; background:#f8fafc; }
    .library-filter { border-radius:18px; padding:20px 22px; box-shadow:0 14px 40px rgba(30,58,138,.06); }
    .library-filter-title { margin-bottom:14px; }
    .library-filter-title h2 { font-size:23px; color:#172554; }
    .library-filter-title span { color:#1d4ed8; background:linear-gradient(135deg,#eff6ff,#f5f3ff); border-color:#c7d7fe; border-radius:999px; box-shadow:0 4px 12px rgba(37,99,235,.08); }
    .library-filter-quick { gap:8px; padding-bottom:14px; margin-bottom:14px; border-bottom-color:#e2e8f0; }
    .library-filter-quick button { border-radius:999px; padding:8px 15px; border-color:#c7d7fe; background:#fff; color:#315b9e; transition:all .18s ease; }
    .library-filter-quick button.active, .library-filter-quick button:hover { background:linear-gradient(135deg,#2563eb,#4f46e5); border-color:transparent; box-shadow:0 7px 16px rgba(37,99,235,.22); }
    .library-filter-row { gap:12px; }
    .library-filter-row label { color:#64748b; font-weight:600; }
    .library-filter-row select,.library-filter-row input { border-color:#d8e1ed; border-radius:12px; padding:10px 12px; background:rgba(255,255,255,.92); transition:border-color .18s ease, box-shadow .18s ease; }
    .library-filter-row select:focus,.library-filter-row input:focus { outline:none; border-color:#60a5fa; box-shadow:0 0 0 4px rgba(96,165,250,.16); }
    .toolbar { margin:26px 0 18px; }
    .toolbar h2 { font-size:30px; color:#172554; letter-spacing:-.03em; }
    .window { color:#64748b; font-size:14px; }
    .download-draft, .profile-draft { border-radius:18px; padding:20px; box-shadow:0 14px 38px rgba(30,58,138,.07); }
    .download-draft { background:linear-gradient(135deg,#ecfdf5,#f0fdf9); border-color:#c7eadc; border-top-color:#10b981; }
    .profile-draft { background:linear-gradient(135deg,#eff6ff,#f5f3ff); border-color:#c7d7fe; border-top-color:#4f46e5; }
    .download-draft textarea, .profile-draft textarea { border-radius:12px; border-color:#cbd5e1; background:rgba(255,255,255,.86); }
    .draft-actions button, .draft-actions button.primary { border-radius:999px; padding:9px 15px; }
    .grid { gap:20px; }
    .card { background:rgba(255,255,255,.94); border-color:rgba(148,163,184,.22); border-radius:18px; padding:20px; box-shadow:0 12px 32px rgba(30,58,138,.07); transition:transform .2s ease, box-shadow .2s ease, border-color .2s ease; }
    .card:hover { transform:translateY(-4px); border-color:#bfdbfe; box-shadow:0 20px 42px rgba(30,58,138,.14); }
    .source, .oa, .date { border-radius:999px; padding:4px 9px; }
    .source { background:linear-gradient(135deg,#2563eb,#4f46e5); box-shadow:0 4px 10px rgba(37,99,235,.18); }
    .oa { background:#e9fbf4; }
    h3 { color:#1e3a8a; font-size:20px; letter-spacing:-.015em; }
    .en-title { color:#64748b; font-size:14px; }
    .meta { color:#64748b; }
    .author-name, .tag-button, .feedback-button, .tag { border-radius:999px; }
    .author-name { border-color:#c7d7fe; background:#eff6ff; color:#315b9e; padding:5px 9px; }
    .tag-button, .feedback-button { border-color:#c7d7fe; background:#eff6ff; color:#315b9e; padding:5px 9px; }
    .feedback-button.negative { background:#fff7ed; border-color:#fed7aa; color:#c2410c; }
    .tag { background:#e9fbf4; color:#087555; padding:5px 9px; }
    .select { border-top-color:#e2e8f0; color:#64748b; }
    .card.selected { border-color:#60a5fa; box-shadow:0 0 0 3px rgba(96,165,250,.18), 0 18px 40px rgba(37,99,235,.12); }
    dialog { border-radius:18px; border-top-width:0; border:1px solid #d8e1ed; box-shadow:0 24px 70px rgba(15,23,42,.22); }
    dialog::backdrop { background:rgba(15,23,42,.48); backdrop-filter:blur(3px); }
    .dialog-actions button { border-radius:999px; }
    .appbar + main { position:relative; }
    .appbar + main::before { content:""; position:absolute; left:0; right:0; top:0; height:180px; pointer-events:none; background:linear-gradient(180deg,rgba(239,246,255,.72),transparent); z-index:-1; }
    .preference-subsection > .chip-row,.preference-subsection > .researcher-list,.preference-section > .researcher-list { scrollbar-width:thin; scrollbar-color:#c7d7fe transparent; }
    @media (max-width:980px) { .panel { border-radius:16px; } .preference-left { padding-right:0; } .grid { gap:16px; } }
    @media (max-width:620px) { .appbar { min-height:66px; } .brand { font-size:18px; } .brand::before { width:15px; height:15px; } main { padding:24px 16px 62px; } .panel, .library-filter, .download-draft, .profile-draft, .card { border-radius:14px; } .toolbar h2 { font-size:26px; } }
`;
html = html.replace('</style>', beautifyCss + '</style>');
const refineCss = `    :root { --ink:#17212b; --muted:#68737e; --line:#dce3e8; --paper:#fff; --page:#f6f8fa; --primary:#0072B2; --primary-dark:#005d91; --primary-soft:#eaf5fb; --sky:#56B4E9; --green:#009E73; --green-soft:#e6f5f0; --yellow:#F0E442; --yellow-soft:#fffbe1; --orange:#E69F00; --orange-soft:#fff5dc; --vermillion:#D55E00; --purple:#CC79A7; }
    body { color:var(--ink); background:var(--page); font-family:"Segoe UI","Microsoft YaHei",Arial,sans-serif; }
    .appbar { min-height:72px; padding-top:18px; padding-bottom:18px; position:relative; background:var(--primary); color:#fff; border-bottom:4px solid var(--sky); box-shadow:0 5px 16px rgba(18,66,94,.12); backdrop-filter:none; }
    .appbar::after { content:none; }
    .brand { color:#fff; font-size:24px; font-weight:700; letter-spacing:0; }
    .brand::before { content:none; }
    .brand span { color:rgba(255,255,255,.92); font-size:inherit; font-weight:inherit; }
    main { max-width:1280px; padding:26px 24px 72px; }
    .appbar + main::before { display:none; }
    .panel { background:var(--paper); border:1px solid var(--line); border-radius:8px; padding:19px; box-shadow:0 8px 22px rgba(35,64,85,.045); backdrop-filter:none; }
    .control-grid { height:400px !important; padding:18px 20px; }
    .preferences { grid-template-columns:34% 66%; gap:0 22px; }
    .preference-left { display:block; padding-right:22px; border-right-color:var(--line); }
    .preference-left .preference-subsection:last-child { margin-top:24px; margin-bottom:0; padding-top:18px; border-top:1px solid var(--line); }
    .preference-right { display:block; overflow:visible; padding-right:16px; box-sizing:border-box; }
    .preference-right .preference-subsection:first-child { display:block; margin-bottom:0; padding-bottom:12px; }
    .preference-right .journal-catalog { max-height:175px; overflow-y:auto; padding:0 4px 2px 0; }
    .preference-right .preference-subsection:last-child { margin:0; padding:13px 0 0; border-top:1px solid var(--line); }
    .preference-subsection + .preference-subsection { border-top-color:var(--line); }
    h2 { font-size:18px; font-weight:700; letter-spacing:0; }
    .preference-section h2, .preference-subsection h2 { color:var(--ink); }
    .chip-row { gap:7px; }
    .chip { color:#075f8d; background:var(--primary-soft); border:1px solid #c9e4f1; border-radius:6px; padding:4px 5px 4px 9px; box-shadow:none; }
    .chip-remove { color:#4183a7; border-radius:3px; }
    .chip-remove:hover { background:var(--primary); }
    .icon-btn { width:34px; height:34px; border-radius:7px; border-color:var(--primary); background:var(--paper); color:var(--primary); box-shadow:none; }
    .icon-btn:hover { background:var(--primary); color:#fff; transform:none; box-shadow:0 4px 10px rgba(0,114,178,.18); }
    .person-row, .catalog-journal, .source-option { border-color:#e1e8ed; border-radius:6px; background:#fbfcfd; padding:9px 10px; }
    .catalog-journal { display:grid; grid-template-columns:auto minmax(0,1fr) auto auto; align-items:center; gap:8px; margin-top:7px; }
    .catalog-journal strong { line-height:1.35; overflow-wrap:anywhere; }
    .catalog-journal .journal-meta { margin-left:0; justify-content:flex-end; }
    .journal-meta .journal-summary { white-space:nowrap; }
    .person-row { display:grid; grid-template-columns:auto auto minmax(0,1fr) auto; }
    .person-row:hover, .catalog-journal:hover, .source-option:hover { border-color:#c9e4f1; background:#f8fcff; }
    .journal-meta span, .metric-badge { border-radius:4px; border-color:#d3eaf4; background:#eff8fc; color:#24607f; padding:2px 5px; }
    .monitor-badge { border-radius:4px; padding:1px 5px; }
    .source-chip { border-radius:5px; padding:3px 6px; background:#fbfcfd; }
    .library-filter { border-radius:8px; padding:14px 16px; box-shadow:0 8px 22px rgba(35,64,85,.04); }
    .library-filter-title { margin-bottom:10px; }
    .library-filter-title h2 { font-size:18px; color:var(--ink); }
    .library-filter-title span { color:var(--primary-dark); background:var(--primary-soft); border-color:#c9e4f1; border-radius:5px; box-shadow:none; }
    .library-filter-quick { gap:7px; padding-bottom:10px; margin-bottom:10px; border-bottom-color:var(--line); }
    .library-filter-quick button { border-radius:6px; padding:6px 11px; border-color:#c9e4f1; background:var(--paper); color:#075f8d; box-shadow:none; }
    .library-filter-quick button.active, .library-filter-quick button:hover { background:var(--primary); border-color:var(--primary); box-shadow:0 4px 10px rgba(0,114,178,.16); }
    .library-filter-row { gap:9px; }
    .library-filter-row label { color:var(--muted); font-weight:400; }
    .library-filter-row select,.library-filter-row input { border-color:#c9d5dd; border-radius:5px; padding:8px 9px; background:#fff; }
    .library-filter-row select:focus,.library-filter-row input:focus { outline:none; border-color:var(--sky); box-shadow:0 0 0 3px rgba(86,180,233,.16); }
    .toolbar { margin:0 0 17px; }
    .toolbar h2 { font-size:25px; color:var(--ink); }
    .download-draft, .profile-draft { border-radius:8px; padding:15px; box-shadow:0 8px 22px rgba(35,64,85,.04); }
    .download-draft { background:var(--green-soft); border-color:#c9e8df; border-top-color:var(--green); }
    .profile-draft { background:#fff; border-color:#c9e4f1; border-top-color:var(--primary); }
    .download-draft textarea, .profile-draft textarea { border-radius:5px; border-color:var(--line); background:#fff; }
    .draft-actions button, .draft-actions button.primary { border-radius:5px; padding:7px 10px; }
    .grid { gap:14px; }
    .card { background:var(--paper); border-color:var(--line); border-radius:8px; padding:17px; box-shadow:0 8px 22px rgba(35,64,85,.045); transition:box-shadow .18s ease, border-color .18s ease; }
    .card:hover { transform:none; border-color:#b7d9ea; box-shadow:0 12px 28px rgba(35,64,85,.10); }
    .source, .oa, .date { border-radius:4px; padding:3px 7px; }
    .source { background:var(--primary); box-shadow:none; }
    .oa { background:var(--green-soft); }
    h3 { color:var(--primary-dark); font-size:18px; letter-spacing:0; }
    .en-title { color:#5d6974; font-size:13px; }
    .meta { color:var(--muted); }
    .author-name, .tag-button, .feedback-button, .tag { border-radius:4px; }
    .author-name { border-color:#c9e4f1; background:var(--primary-soft); color:#075f8d; padding:3px 6px; }
    .tag-button, .feedback-button { border-color:#c9e4f1; background:var(--primary-soft); color:#075f8d; padding:3px 6px; }
    .feedback-button.negative { background:var(--orange-soft); border-color:#f0c4a6; color:#9a3d00; }
    .tag { background:var(--green-soft); color:#167661; padding:3px 6px; }
    .select { border-top-color:var(--line); color:#4b5965; }
    .card.selected { border-color:var(--primary); box-shadow:0 0 0 2px #0072b21f inset, 0 10px 24px rgba(0,114,178,.08); }
    dialog.modal { width:min(520px,calc(100vw - 40px)); margin:auto; padding:0; border:1px solid #b7d9ea; border-top:5px solid var(--primary); border-radius:12px; box-shadow:0 24px 64px rgba(18,66,94,.24); overflow:hidden; }
    dialog.modal form { padding:24px 26px 22px; }
    dialog.modal h2 { margin:0 0 16px; font-size:21px; color:var(--ink); }
    dialog.modal input { height:46px; box-sizing:border-box; margin:0 0 18px; padding:0 13px; border:1px solid #b7cbd8; border-radius:7px; font-size:15px; }
    dialog.modal input:focus { outline:none; border-color:var(--primary); box-shadow:0 0 0 3px rgba(86,180,233,.18); }
    dialog.modal .dialog-actions { padding-top:2px; gap:10px; }
    dialog.modal .dialog-actions button { min-width:78px; padding:9px 15px; border-radius:7px; }
    dialog.modal .dialog-actions button[value="confirm"] { background:var(--primary); color:#fff; }
    dialog.modal::backdrop { background:rgba(20,49,70,.45); backdrop-filter:blur(2px); }
    @media (max-width:980px) { .control-grid { height:440px !important; } .preferences { grid-template-columns:39% 61%; gap:0 18px; } .preference-left { padding-right:18px; } .preference-right { padding-right:10px; } .catalog-journal { grid-template-columns:auto minmax(0,1fr) auto; } .catalog-journal .remove { grid-column:3; } .catalog-journal .journal-meta { grid-column:2 / -1; justify-content:flex-start; } }
    @media (max-width:620px) { .appbar { min-height:64px; padding-top:16px; padding-bottom:16px; } .brand, .brand span { font-size:22px; } .brand::before { content:none; } main { padding:20px 16px 52px; } .panel, .library-filter, .download-draft, .profile-draft, .card { border-radius:7px; } .toolbar h2 { font-size:23px; } dialog.modal { width:calc(100vw - 28px); } dialog.modal form { padding:20px; } }
`;
html = html.replace('</style>', refineCss + '</style>');
const typographyCss = `    body { font-size:14px; line-height:1.62; letter-spacing:.005em; font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Hiragino Sans GB","Microsoft YaHei",Arial,sans-serif; }
    .brand { letter-spacing:-.015em; }
    h2, h3 { text-rendering:optimizeLegibility; }
    h2 { line-height:1.35; }
    h3 { font-weight:750; line-height:1.42; }
    .library-filter-title { align-items:baseline; gap:16px; }
    .library-filter-title .library-filter-stats { display:inline-flex; align-items:baseline; gap:2px; color:var(--muted); background:transparent; border:0; border-radius:0; padding:0; font-size:14px; font-weight:600; letter-spacing:.01em; white-space:nowrap; }
    .library-filter-stats strong { color:var(--primary); font-size:21px; font-weight:800; letter-spacing:-.02em; }
    .library-filter-row label { font-size:13px; }
    .library-filter-row select,.library-filter-row input { font-size:14px; line-height:1.4; }
    .library-filter-status { font-size:13px; }
    .toolbar h2 { line-height:1.25; }
    .window { line-height:1.4; }
    .card { font-size:14px; }
    .card h3 { font-size:19px; line-height:1.42; margin-top:14px; }
    .en-title { font-size:14px; line-height:1.55; }
    .meta { font-size:13px; line-height:1.5; }
    .abstract { font-size:14px; line-height:1.68; }
    .abstract-label { font-size:13px; }
    .authors { font-size:12px; }
    .author-name, .tag-button, .feedback-button, .tag { font-size:12px; }
    .select { font-size:14px; }
    .download-draft h3, .profile-draft h3 { font-size:20px; }
    .download-draft p, .profile-draft p { font-size:14px; line-height:1.55; }
    @media (max-width:620px) { .library-filter-title { align-items:flex-start; flex-direction:column; gap:5px; } .library-filter-title .library-filter-stats { font-size:13px; } .library-filter-stats strong { font-size:19px; } }
`;
html = html.replace('</style>', typographyCss + '</style>');
const scrollbarCss = `    html, body, .panel, .preference-subsection > .chip-row, .preference-subsection > .researcher-list, .preference-section > .researcher-list, .journal-catalog, .card { scrollbar-color:#aeb7c1 #f2f4f6; scrollbar-width:auto; }
    html::-webkit-scrollbar, body::-webkit-scrollbar, .panel::-webkit-scrollbar, .preference-subsection > .chip-row::-webkit-scrollbar, .preference-subsection > .researcher-list::-webkit-scrollbar, .preference-section > .researcher-list::-webkit-scrollbar, .journal-catalog::-webkit-scrollbar, .card::-webkit-scrollbar { width:10px; height:10px; }
    html::-webkit-scrollbar-track, body::-webkit-scrollbar-track, .panel::-webkit-scrollbar-track, .preference-subsection > .chip-row::-webkit-scrollbar-track, .preference-subsection > .researcher-list::-webkit-scrollbar-track, .preference-section > .researcher-list::-webkit-scrollbar-track, .journal-catalog::-webkit-scrollbar-track, .card::-webkit-scrollbar-track { background:#f2f4f6; border-radius:8px; }
    html::-webkit-scrollbar-thumb, body::-webkit-scrollbar-thumb, .panel::-webkit-scrollbar-thumb, .preference-subsection > .chip-row::-webkit-scrollbar-thumb, .preference-subsection > .researcher-list::-webkit-scrollbar-thumb, .preference-section > .researcher-list::-webkit-scrollbar-thumb, .journal-catalog::-webkit-scrollbar-thumb, .card::-webkit-scrollbar-thumb { background:#aeb7c1; border:2px solid #f2f4f6; border-radius:8px; }
    html::-webkit-scrollbar-thumb:hover, body::-webkit-scrollbar-thumb:hover, .panel::-webkit-scrollbar-thumb:hover, .preference-subsection > .chip-row::-webkit-scrollbar-thumb:hover, .preference-subsection > .researcher-list::-webkit-scrollbar-thumb:hover, .preference-section > .researcher-list::-webkit-scrollbar-thumb:hover, .journal-catalog::-webkit-scrollbar-thumb:hover, .card::-webkit-scrollbar-thumb:hover { background:#8f9aa5; }
`;
html = html.replace('</style>', scrollbarCss + '</style>');
const quickFilterHtml = `<div class="library-filter-quick"><button type="button" data-library-period="today" class="active">??</button><button type="button" data-library-period="week">??</button><button type="button" data-library-period="month">??</button><button type="button" data-library-period="all">??</button></div>`;
const normalizedFilterHtml = filterHtml.replace(/<label>??<select id="libraryDateFilter">[\s\S]*?<\/select><\/label>/, `<label>??<input type="date" id="libraryDateFilter" value="${latestReportDate}"></label>`);
const filterHtmlWithQuick = normalizedFilterHtml
  .replace(/<div class="library-filter-title">[\s\S]*?<\/div><div class="library-filter-row">/, `<div class="library-filter-title"><h2>????</h2><span class="library-filter-stats">?? <strong>${library.total_items}</strong> ? ? ???? <strong>${latestReport?.count || 0}</strong> ?</span></div>${quickFilterHtml}<div class="library-filter-row">`)
  .replace(/<option value="today">/, '<option value="today" selected>');
const toolbarPattern = /<section><div class="toolbar">[\s\S]*?<section class="download-draft">/;
if (!toolbarPattern.test(html)) throw new Error(`Daily report template is missing the toolbar: ${templatePath}`);
html = html.replace(toolbarPattern, `${filterHtmlWithQuick}<section><div class="toolbar"><div><h2>???</h2><div class="window">?? ${library.total_items} ? ? ???? ${latestReportDate}</div></div><span class="hint">???? ${latestReport?.count || 0} ?</span></div><section class="download-draft">`);
html = html.replace(/<title>[^<]*<\/title>/, `<title>??? ? ????</title>`);
html = html.replace(/<div class="window">[\s\S]*?<\/div>/, `<div class="window">?? ${library.total_items} ? ? ???? ${latestReportDate}</div>`);
html = html.replace(/<span class="hint">[\s\S]*?<\/span>/, `<span class="hint">???? ${latestReport?.count || 0} ?</span>`);
const dailyWindow = latestReport?.period?.from && latestReport?.period?.to ? `${latestReport.period.from} ? ${latestReport.period.to}` : latestReportDate;
html = html.replace(/<div class="toolbar">[\s\S]*?<\/div><section class="download-draft">/, `<div class="toolbar"><div><h2>??????</h2><div class="window">${dailyWindow}</div></div><span class="hint">${latestReport?.count || 0} ???</span></div><section class="download-draft">`);
html = html.replace(/const papers=\[[\s\S]*?\];/, `const papers=${safeJs(paperTuples)};`);

const cardsStart = html.indexOf("papers.forEach");
const cardsEnd = html.indexOf("document.querySelectorAll('.select input').forEach", cardsStart);
const cardClickStart = html.indexOf("    cards.addEventListener('click'", cardsEnd);
if (cardsStart < 0 || cardsEnd < 0 || cardClickStart < 0) throw new Error(`Daily report template is missing card rendering: ${templatePath}`);
const cardRenderer = html.slice(cardsStart, cardsEnd).replace("papers.forEach", "filteredPapers().forEach");
const filteredRenderer = `function renderFilteredCards(){cards.innerHTML='';${cardRenderer}}\n    function setCardMetadata(){const visible=filteredPapers();document.querySelectorAll('.select input').forEach((input,index)=>{input.dataset.title=visible[index]?.[1]||visible[index]?.[2]||'';const labelText=input.nextElementSibling;if(labelText)labelText.textContent='?????????';});}`;
html = html.slice(0, cardsStart) + filteredRenderer + "\n    renderFilteredCards();setCardMetadata();\n" + html.slice(cardClickStart);
const cardsDeclaration = "const cards=document.querySelector('#cards'),count=document.querySelector('#count'),downloadDraft=document.querySelector('#downloadDraft'),downloadStatus=document.querySelector('#downloadStatus');";
const filterScript = `const libraryLatestDate=${safeJs(latestReportDate)};let libraryPeriod='today';const libraryDateFilter=document.querySelector('#libraryDateFilter'),libraryTagFilter=document.querySelector('#libraryTagFilter'),librarySourceFilter=document.querySelector('#librarySourceFilter'),libraryQuery=document.querySelector('#libraryQuery'),libraryFilterStatus=document.querySelector('#libraryFilterStatus');const dateDistance=(a,b)=>Math.floor((new Date(a+'T00:00:00Z')-new Date(b+'T00:00:00Z'))/86400000);function filteredPapers(){const exactDate=libraryDateFilter.value,period=libraryPeriod,tag=libraryTagFilter.value,source=librarySourceFilter.value,q=libraryQuery.value.trim().toLowerCase();const result=papers.filter(p=>{const meta=p[16]||{};const dates=meta.recommended_dates||[];const inPeriod=period==='date'?dates.includes(exactDate):period==='all'?true:dates.some(d=>{const days=period==='today'?0:period==='week'?7:31;return dateDistance(libraryLatestDate,d)>=0&&dateDistance(libraryLatestDate,d)<=days;});const inTag=tag==='all'||(p[9]||[]).includes(tag);const inSource=source==='all'||(meta.sources||[p[10]]).includes(source);const text=[p[1],p[2],p[3],p[4],p[5],p[6],p[7],p[9],p[13]].flat().join(' ').toLowerCase();return inPeriod&&inTag&&inSource&&(!q||text.includes(q));});libraryFilterStatus.textContent='?? '+result.length+' / '+papers.length+' ?';return result;}`;
if (!html.includes(cardsDeclaration)) throw new Error(`Daily report template is missing card declarations: ${templatePath}`);
html = html.replace(cardsDeclaration, cardsDeclaration + filterScript);
const listenerAnchor = "cards.addEventListener('change',update);update();";
const listenerCode = "cards.addEventListener('change',update);libraryDateFilter.addEventListener('change',()=>{libraryPeriod='date';document.querySelectorAll('[data-library-period]').forEach(button=>button.classList.remove('active'));renderFilteredCards();setCardMetadata();update();});[libraryTagFilter,librarySourceFilter].forEach(element=>element.addEventListener('change',()=>{renderFilteredCards();setCardMetadata();update();}));libraryQuery.addEventListener('input',()=>{renderFilteredCards();setCardMetadata();update();});document.querySelectorAll('[data-library-period]').forEach(button=>button.addEventListener('click',()=>{libraryPeriod=button.dataset.libraryPeriod;libraryDateFilter.value=libraryPeriod==='today'?libraryLatestDate:'';document.querySelectorAll('[data-library-period]').forEach(item=>item.classList.toggle('active',item===button));renderFilteredCards();setCardMetadata();update();}));update();";
if (!html.includes(listenerAnchor)) throw new Error(`Daily report template is missing card listeners: ${templatePath}`);
html = html.replace(listenerAnchor, listenerCode);
html = html.replace(/<nav class="appbar">[\s\S]*?<\/nav>/, `<nav class="appbar"><span class="brand">???<span> ? ????</span></span></nav>`);
html = html.replace(/<nav class="appbar">[\s\S]*?<\/nav>/, `<nav class="appbar"><span class="brand">???????<span> ? ????</span></span></nav>`);
await fs.writeFile(sitePath, html, "utf8");
console.log(JSON.stringify({site: sitePath, library: libraryPath, reports: reports.length, items: items.size, latest: latestReportDate}));
