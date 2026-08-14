import fs from "node:fs/promises";
import path from "node:path";
import {pathToFileURL} from "node:url";

const [candidatesPath, outputDir, requestedCount = "10", suppliedRoot] = process.argv.slice(2);
if (!candidatesPath || !outputDir) {
  throw new Error("Usage: node auto_translate.mjs CANDIDATES_JSON OUTPUT_DIR [COUNT] [WORKSPACE_ROOT]");
}

const workspaceRoot = suppliedRoot ? path.resolve(suppliedRoot) : path.resolve(outputDir, "..", "..");
const count = Math.max(1, Number.parseInt(requestedCount, 10) || 10);
const translationsPath = path.join(outputDir, "translations_zh.json");
const statusPath = path.join(outputDir, "translation_status.json");
const candidates = JSON.parse((await fs.readFile(candidatesPath, "utf8")).replace(/^\uFEFF/, ""));
let translations = {};
try {
  translations = JSON.parse((await fs.readFile(translationsPath, "utf8")).replace(/^\uFEFF/, ""));
} catch { /* Start a new translation cache for this report. */ }

const hasChinese = value => /[\u3400-\u9fff]/.test(String(value || ""));
const clean = value => String(value || "")
  .replace(/<br\s*\/?>/gi, " ")
  .replace(/<[^>]+>/g, " ")
  .replace(/&amp;/g, "&")
  .replace(/&lt;/g, "<")
  .replace(/&gt;/g, ">")
  .replace(/&quot;/g, '"')
  .replace(/&#39;/g, "'")
  .replace(/\s+/g, " ")
  .trim();
const normalizedDoi = value => String(value || "").replace(/^https?:\/\/doi\.org\//i, "").toLowerCase().trim();
const normalizedTitle = value => clean(value).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const identifierOf = (item, index) => String(item.doi || item.external_id || item.id || `candidate-${index + 1}`).toLowerCase();
const excludedTerms = [
  "biosens", "healthcare", "disease", "microneedle", "immunotherapy", "clinical", "biodiesel", "lipase",
  "battery", "batteries", "solid electrolyte", "sei formation", "supercapacitor", "optoelectronic",
  "thermoelectric", "drug binding", "biomolecular", "synaptic", "cortisol", "sensing",
  "microdroplet", "microdroplets"
];
const domainTerms = [
  "catalys", "electrocatal", "photocatal", "reaction pathway", "reaction intermediate", "hydrogenation",
  "oxygen reduction", "hydrogen evolution", "co2 reduction", "co2 methanation", "methane activation",
  "water activation", "spillover", "electrochemical interface", "constant potential", "grand canonical",
  "interatomic potential", "machine learning force field", "reactive molecular dynamics"
];
const isDomainRelevant = item => {
  const text = `${item.title || ""} ${item.abstract || ""}`.toLowerCase();
  return !excludedTerms.some(term => text.includes(term)) && domainTerms.some(term => text.includes(term));
};

async function xmolTranslation(item) {
  if (!item.title) return null;
  try {
    const url = new URL("https://www.x-mol.com/spaceApi/next/paper/doc/search");
    url.searchParams.set("option", clean(item.title));
    const response = await fetch(url, {
      headers: {"User-Agent": "literature-daily-digest/1.0", Accept: "application/json"},
      signal: AbortSignal.timeout(15_000)
    });
    if (!response.ok) return null;
    const json = await response.json();
    const records = json.obj?.pageResults?.results || [];
    const doi = normalizedDoi(item.doi);
    const title = normalizedTitle(item.title);
    const matched = records.find(record => doi && normalizedDoi(record.doi) === doi)
      || records.find(record => normalizedTitle(record.title) === title);
    if (!matched) return null;
    return {
      title_zh: hasChinese(matched.titleZh) ? clean(matched.titleZh) : "",
      abstract_zh: hasChinese(matched.summaryZh) ? clean(matched.summaryZh) : ""
    };
  } catch {
    return null;
  }
}

let translatorPromise;
async function getTranslator() {
  if (!translatorPromise) {
    translatorPromise = (async () => {
      let transformers;
      try {
        transformers = await import("@huggingface/transformers");
      } catch {
        const localModule = path.join(workspaceRoot, "node_modules", "@huggingface", "transformers", "dist", "transformers.node.mjs");
        transformers = await import(pathToFileURL(localModule).href);
      }
      const {pipeline, env} = transformers;
      env.localModelPath = path.join(workspaceRoot, "runtime", "models");
      env.allowRemoteModels = false;
      env.allowLocalModels = true;
      try {
        const translator = await pipeline("translation", "Xenova/nllb-200-distilled-600M", {
          dtype: "q8",
          device: "cpu",
          local_files_only: true
        });
        return {translator, model: "Xenova/nllb-200-distilled-600M q8"};
      } catch {
        const translator = await pipeline("translation", "Xenova/opus-mt-en-zh", {
          dtype: "q8",
          device: "cpu",
          local_files_only: true
        });
        return {translator, model: "Xenova/opus-mt-en-zh q8 fallback"};
      }
    })();
  }
  return translatorPromise;
}

function splitText(value, maxChars = 760) {
  const text = clean(value);
  if (text.length <= maxChars) return text ? [text] : [];
  const sentences = text.match(/[^.!?;]+[.!?;]?/g) || [text];
  const chunks = [];
  let current = "";
  for (const sentence of sentences) {
    if (current && current.length + sentence.length > maxChars) {
      chunks.push(current.trim());
      current = "";
    }
    if (sentence.length > maxChars) {
      for (let offset = 0; offset < sentence.length; offset += maxChars) chunks.push(sentence.slice(offset, offset + maxChars).trim());
    } else current += sentence;
  }
  if (current.trim()) chunks.push(current.trim());
  return chunks.filter(Boolean);
}

function scientificCleanup(value) {
  return clean(value)
    .replace(/????/g, "????")
    .replace(/????/g, "?????")
    .replace(/??/g, "??")
    .replace(/???????/g, "??????")
    .replace(/?????/g, "?????")
    .replace(/????/g, "?????")
    .replace(/????/g, "???")
    .replace(/????/g, "?????")
    .replace(/????/g, "????")
    .replace(/?????????/g, "??????????")
    .replace(/????????/g, "CO? ????")
    .replace(/??????/g, "??????")
    .replace(/????/g, "?????")
    .replace(/????/g, "????")
    .replace(/CO 2/g, "CO?")
    .replace(/H 2/g, "H?")
    .replace(/O 2/g, "O?")
    .replace(/CH 4/g, "CH?")
    .replace(/\s+([??????])/g, "$1")
    .trim();
}

async function localTranslate(value) {
  const chunks = splitText(value);
  if (!chunks.length) return "";
  const {translator, model} = await getTranslator();
  const translated = [];
  for (const chunk of chunks) {
    const options = model.startsWith("Xenova/nllb")
      ? {src_lang: "eng_Latn", tgt_lang: "zho_Hans", max_new_tokens: 512, num_beams: 4}
      : {max_new_tokens: 512};
    const output = await translator(chunk, options);
    translated.push(output?.[0]?.translation_text || "");
  }
  return scientificCleanup(translated.join(""));
}

const status = {
  generated_at: new Date().toISOString(),
  providers: ["X-MOL exact Chinese metadata", "local Xenova/nllb-200-distilled-600M q8", "local opus-mt-en-zh fallback"],
  attempted: 0,
  from_candidate: 0,
  from_xmol: 0,
  from_local_model: 0,
  complete: 0,
  failures: []
};

// Translate a wider candidate window so the final quality-adaptive selection always has a Chinese title,
// even when source ordering differs from the ranking used by generate_daily_report.mjs.
const selected = (candidates.results || []).filter(isDomainRelevant).slice(0, Math.max(count * 4, 40));
for (const [index, item] of selected.entries()) {
  const key = identifierOf(item, index);
  const current = translations[key] || {};
  let titleZh = hasChinese(current.title_zh) ? clean(current.title_zh) : "";
  let abstractZh = hasChinese(current.abstract_zh) ? clean(current.abstract_zh) : "";
  if (!titleZh && hasChinese(item.title_zh)) { titleZh = clean(item.title_zh); status.from_candidate += 1; }
  if (!abstractZh && hasChinese(item.abstract_zh)) { abstractZh = clean(item.abstract_zh); status.from_candidate += 1; }
  if (titleZh && abstractZh) {
    translations[key] = {...current, title_zh: titleZh, abstract_zh: abstractZh};
    status.complete += 1;
    continue;
  }

  status.attempted += 1;
  const xmol = await xmolTranslation(item);
  if (!titleZh && hasChinese(xmol?.title_zh)) { titleZh = xmol.title_zh; status.from_xmol += 1; }
  if (!abstractZh && hasChinese(xmol?.abstract_zh)) { abstractZh = xmol.abstract_zh; status.from_xmol += 1; }
  try {
    if (!titleZh && item.title) { titleZh = await localTranslate(item.title); status.from_local_model += 1; }
    if (!abstractZh && item.abstract) { abstractZh = await localTranslate(item.abstract); status.from_local_model += 1; }
  } catch (error) {
    status.failures.push({id: key, error: error.message});
  }
  translations[key] = {...current, title_zh: titleZh, abstract_zh: abstractZh};
  if (hasChinese(titleZh) && hasChinese(abstractZh)) status.complete += 1;
}

await fs.mkdir(outputDir, {recursive: true});
await fs.writeFile(translationsPath, JSON.stringify(translations, null, 2), "utf8");
await fs.writeFile(statusPath, JSON.stringify(status, null, 2), "utf8");
console.log(JSON.stringify({status: "ok", output: translationsPath, ...status}));
process.exit(0);
