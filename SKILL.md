---
name: literature-daily-digest
description: Generate a quality-filtered daily literature digest from a configurable research profile. Use when the user asks for daily literature recommendations, multi-source literature retrieval, computational-catalysis, MLIP, dynamic-catalysis, constant-potential, or electrochemical-interface papers, a persistent literature library, Chinese title or abstract translation, journal metrics enrichment, or email delivery of a literature digest.
---

# Literature Daily Digest

Generate a daily, quality-adaptive literature digest and maintain one cumulative HTML literature library. Work only from the user's configured research profile; do not reuse another user's profile, candidates, report history, or mail settings.

## First run

1. Copy `assets/workspace-sample` into a new workspace, then tailor `config/research_profile.yaml` and `app/data/settings.json`.
2. Use Node.js 20 or later. For local Chinese translation, run `npm install` in this skill directory; the model cache is optional and translation failure must remain explicit in the report.
3. Keep SMTP configuration in `<workspace>/config/email.json`. Put the authorisation password only in the environment variable named by `password_env`; never request it in chat.

## Daily workflow

1. Read `<workspace>/config/research_profile.yaml` and `<workspace>/app/data/settings.json`.
2. Run `scripts/run_daily_digest.ps1 -WorkspaceRoot <workspace> -RunDate <date>`.
3. The runner retrieves candidates, refreshes journal metadata, translates missing Chinese fields, deduplicates, quality-filters, ranks, writes the dated report, then rebuilds `daily_reports/index.html` and `daily_reports/library.json`.
4. Use `-SendEmail` only after a manual run is valid and an SMTP configuration is present. It sends a static HTML body and attaches the interactive HTML report plus JSON data.
5. Use `scripts/register_daily_task.ps1` only after confirming a successful manual run.

## Source and quality rules

- Public sources: OpenAlex, Crossref, arXiv, Semantic Scholar, PubMed, and X-MOL.
- Treat Google Scholar and Web of Science as browser-assisted sources. Include them only when a valid `google_scholar_candidates.json` or `wos_candidates.json` exists; otherwise state that they were not collected.
- Deduplicate by DOI, external identifier, then normalised title. Honour the configured rediscovery window.
- Respect `quality_filter.cas_partitions` and `exclude_unknown_metrics`. Do not pad a weak result set to reach a fixed daily count.
- Preserve verified journal metrics if refresh fails, retaining status, source URL, verification time, and metric year. Do not imply that annual indicators update daily.
- Prefer source-provided Chinese fields, then local translation. Preserve human-curated translations and flag unavailable or failed translation plainly.

## Interface and feedback

Keep the supplied `templates/recommendations.html` interaction model: research-profile updates, author and journal following, filters, and copyable download requests. A download request is only a list for the user to hand off; never fetch papers, SI, PDFs, or create Zotero records.

Read `references/source-contract.md` before extending source adapters. Read `references/delivery.md` before configuring or changing email delivery.
