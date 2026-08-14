import fs from "node:fs/promises";
import path from "node:path";
import tls from "node:tls";

const reportPath = process.argv[2];
const dryRun = process.argv.includes("--dry-run");
if (!reportPath) throw new Error("Usage: node send_email.mjs REPORT_JSON [--dry-run]");

const workspaceRoot = path.resolve(path.dirname(reportPath), "..", "..");
const configPath = path.join(workspaceRoot, "config", "email.json");
let config;
try {
  config = JSON.parse((await fs.readFile(configPath, "utf8")).replace(/^\uFEFF/, ""));
} catch {
  console.log(JSON.stringify({status: "not_configured", config: configPath}));
  process.exit(0);
}
if (!config.enabled && !dryRun) {
  console.log(JSON.stringify({status: "disabled"}));
  process.exit(0);
}

const report = JSON.parse((await fs.readFile(reportPath, "utf8")).replace(/^\uFEFF/, ""));
const reportDir = path.dirname(reportPath);
const htmlAttachmentPath = path.join(reportDir, "recommendations.html");
const recipients = (Array.isArray(config.to) ? config.to : [config.to]).map(value => String(value || "").trim()).filter(Boolean);
if (!config.smtp_host || !config.from || !recipients.length) throw new Error("smtp_host, from, and to are required in config/email.json.");

const [reportBytes, htmlAttachmentBytes] = await Promise.all([
  fs.readFile(reportPath),
  fs.readFile(htmlAttachmentPath)
]);

const escapeHtml = value => String(value ?? "").replace(/[&<>"']/g, char => ({"&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;"}[char]));
const paperLink = paper => paper.url || (paper.doi ? `https://doi.org/${paper.doi}` : "");

function staticHtmlBody() {
  const cards = (report.recommendations || []).map(paper => {
    const metrics = paper.journal_metrics || {};
    const identifier = paper.doi || paper.external_id || "?";
    const title = paperLink(paper)
      ? `<a href="${escapeHtml(paperLink(paper))}" style="color:#006699;text-decoration:none">${escapeHtml(paper.title_zh)}</a>`
      : escapeHtml(paper.title_zh);
    return `<article style="border:1px solid #d9e4ec;border-radius:10px;padding:18px;margin:0 0 16px;background:#ffffff">
      <div style="font-size:13px;color:#667788;margin-bottom:8px">${escapeHtml(paper.source)} ? ${escapeHtml(paper.date)}${paper.oa ? " ? ????" : ""}</div>
      <h2 style="font-size:20px;line-height:1.45;margin:0 0 6px;color:#005b8f">${title}</h2>
      <div style="font-size:14px;color:#5a6872;margin-bottom:12px">${escapeHtml(paper.title_en)}</div>
      <div style="font-size:14px;line-height:1.7"><strong>???</strong>${escapeHtml(paper.venue || "??")}
        ${metrics.cas_partition ? ` ? ??? ${escapeHtml(metrics.cas_partition)}?${escapeHtml(metrics.cas_year || "") }?` : ""}
        ${metrics.jcr_quartile ? ` ? JCR ${escapeHtml(metrics.jcr_quartile)}` : ""}
        ${metrics.impact_factor != null ? ` ? IF ${escapeHtml(metrics.impact_factor)}?${escapeHtml(metrics.impact_factor_year || "") }?` : ""}<br>
        <strong>???</strong>${escapeHtml(paper.authors || "??")}<br>
        <strong>DOI/???</strong>${paperLink(paper) ? `<a href="${escapeHtml(paperLink(paper))}">${escapeHtml(identifier)}</a>` : escapeHtml(identifier)}
      </div>
      <h3 style="font-size:15px;margin:14px 0 5px">????</h3>
      <p style="font-size:14px;line-height:1.8;margin:0;color:#263540">${escapeHtml(paper.abstract_zh || "???????")}</p>
      <p style="font-size:13px;line-height:1.7;margin:12px 0 0;color:#526572"><strong>?????</strong>${escapeHtml(paper.reason || "")}</p>
    </article>`;
  }).join("\n");
  return `<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(config.subject || `???? ${report.report_date}`)}</title></head>
  <body style="margin:0;background:#f3f7fa;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI','Microsoft YaHei',Arial,sans-serif;color:#17232d">
    <div style="max-width:820px;margin:0 auto;padding:24px">
      <div style="background:#087caf;color:#fff;padding:20px 24px;border-radius:10px 10px 0 0"><h1 style="margin:0;font-size:25px">??????? ? ????</h1></div>
      <div style="background:#e9f5f8;padding:14px 20px;margin-bottom:18px;font-size:14px;line-height:1.7">?????${escapeHtml(report.report_date)} ? ?????${escapeHtml(report.period?.from || "")} ? ${escapeHtml(report.period?.to || "")} ? ?? ${report.recommendations?.length || 0} ? ? ${escapeHtml(report.repeat_control?.rediscovery_days || 60)} ?????</div>
      ${cards || "<p>?????????????????????</p>"}
      <p style="font-size:12px;color:#73818b">?? recommendations.html ???????????recommendations.json ???????????????????????????</p>
    </div>
  </body></html>`;
}

function smtpError(response, step) {
  const error = new Error(`${step} failed: ${response.lines.join(" | ")}`);
  error.response = response;
  return error;
}
function requireCode(response, expected, step) {
  if (!expected.includes(response.code)) throw smtpError(response, step);
}
function encodeHeader(value) {
  const text = String(value || "").replace(/[\r\n]+/g, " ");
  return /[^\x20-\x7e]/.test(text) ? `=?UTF-8?B?${Buffer.from(text, "utf8").toString("base64")}?=` : text;
}
function base64Lines(bytes) {
  return Buffer.from(bytes).toString("base64").match(/.{1,76}/g)?.join("\r\n") || "";
}

function createMessage() {
  const subject = config.subject || `???? ${report.report_date}`;
  const mixed = `mixed-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
  const alternative = `alt-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
  const plain = [
    `?????? ${report.report_date}`,
    `?????${report.period?.from || ""} ? ${report.period?.to || ""}`,
    `???${report.recommendations?.length || 0} ??${report.repeat_control?.rediscovery_days || 60} ??????? ${report.repeat_control?.suppressed_count || 0} ??`,
    "???????? HTML ??? recommendations.html ???"
  ].join("\n");
  return [
    `From: ${config.from}`,
    `To: ${recipients.join(", ")}`,
    `Subject: ${encodeHeader(subject)}`,
    `Date: ${new Date().toUTCString()}`,
    "MIME-Version: 1.0",
    `Content-Type: multipart/mixed; boundary="${mixed}"`,
    "",
    `--${mixed}`,
    `Content-Type: multipart/alternative; boundary="${alternative}"`,
    "",
    `--${alternative}`,
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: 8bit",
    "",
    plain,
    "",
    `--${alternative}`,
    "Content-Type: text/html; charset=UTF-8",
    "Content-Transfer-Encoding: 8bit",
    "",
    staticHtmlBody(),
    "",
    `--${alternative}--`,
    "",
    `--${mixed}`,
    "Content-Type: text/html; charset=UTF-8; name=\"recommendations.html\"",
    "Content-Transfer-Encoding: base64",
    "Content-Disposition: attachment; filename=\"recommendations.html\"",
    "",
    base64Lines(htmlAttachmentBytes),
    "",
    `--${mixed}`,
    "Content-Type: application/json; name=\"recommendations.json\"",
    "Content-Transfer-Encoding: base64",
    "Content-Disposition: attachment; filename=\"recommendations.json\"",
    "",
    base64Lines(reportBytes),
    "",
    `--${mixed}--`,
    ""
  ].join("\r\n");
}

if (dryRun) {
  const previewPath = path.join(reportDir, "email-preview.eml");
  await fs.writeFile(previewPath, createMessage(), "utf8");
  console.log(JSON.stringify({status: "dry_run", preview: previewPath, html_body: true, attachments: ["recommendations.html", "recommendations.json"]}));
  process.exit(0);
}

const passwordEnv = config.password_env || "LITERATURE_DIGEST_SMTP_PASSWORD";
const password = process.env[passwordEnv];
if (!password) {
  console.log(JSON.stringify({status: "not_configured", reason: `missing ${passwordEnv}`}));
  process.exit(0);
}

function connectSmtp(host, port) {
  return new Promise((resolve, reject) => {
    const socket = tls.connect({host, port, servername: host, rejectUnauthorized: true});
    const timer = setTimeout(() => socket.destroy(new Error("SMTP connection timed out.")), 20_000);
    socket.once("secureConnect", () => { clearTimeout(timer); resolve(socket); });
    socket.once("error", error => { clearTimeout(timer); reject(error); });
  });
}

function responseReader(socket) {
  let buffer = "";
  let pending = null;
  socket.setEncoding("utf8");
  socket.on("data", chunk => {
    buffer += chunk;
    while (true) {
      const end = buffer.indexOf("\r\n");
      if (end < 0) break;
      const line = buffer.slice(0, end);
      buffer = buffer.slice(end + 2);
      if (!pending) continue;
      pending.lines.push(line);
      const match = /^(\d{3})\s/.exec(line);
      if (match) {
        const current = pending;
        pending = null;
        current.resolve({code: Number(match[1]), lines: current.lines});
      }
    }
  });
  socket.on("error", error => {
    if (pending) { pending.reject(error); pending = null; }
  });
  return () => new Promise((resolve, reject) => {
    if (pending) return reject(new Error("SMTP protocol response overlap."));
    pending = {resolve, reject, lines: []};
  });
}

async function send() {
  const socket = await connectSmtp(config.smtp_host, Number(config.port || 465));
  socket.setTimeout(30_000, () => socket.destroy(new Error("SMTP operation timed out.")));
  const nextResponse = responseReader(socket);
  const command = async value => {
    const response = nextResponse();
    socket.write(`${value}\r\n`);
    return response;
  };
  try {
    requireCode(await nextResponse(), [220], "SMTP greeting");
  requireCode(await command("EHLO literature-daily-digest"), [250], "EHLO");
    const auth = Buffer.from(`\0${config.username || config.from}\0${password}`, "utf8").toString("base64");
    requireCode(await command(`AUTH PLAIN ${auth}`), [235], "SMTP authentication");
    requireCode(await command(`MAIL FROM:<${config.from}>`), [250], "MAIL FROM");
    for (const recipient of recipients) requireCode(await command(`RCPT TO:<${recipient}>`), [250, 251], "RCPT TO");
    requireCode(await command("DATA"), [354], "DATA");
    const response = nextResponse();
    socket.write(`${createMessage().replace(/^\./gm, "..")}\r\n.\r\n`);
    requireCode(await response, [250], "Message submission");
    requireCode(await command("QUIT"), [221], "QUIT");
    return {status: "sent", to: recipients, html_body: true, attachments: ["recommendations.html", "recommendations.json"]};
  } finally {
    socket.end();
    socket.destroy();
  }
}

try {
  console.log(JSON.stringify(await send()));
} catch (error) {
  console.log(JSON.stringify({status: "failed", error: error.message}));
  process.exitCode = 1;
}
