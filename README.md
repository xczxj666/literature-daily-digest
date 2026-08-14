# Literature Daily Digest

一个可配置的 Codex Skill：从多个公开学术来源检索候选文献，按研究画像和质量规则筛选、去重、补全中文信息，并生成每日文献日报与可持续累积的 HTML 文献库。

> The accompanying [`SKILL.md`](SKILL.md) is the instruction entrypoint for Codex. This README is a concise guide for people setting up the project.

<p align="center">
  <img src="assets/workflow-overview.png" alt="Literature Daily Digest workflow overview" width="100%">
</p>

## 工作流

```mermaid
flowchart LR
  P[研究画像] --> S[多源候选检索]
  S --> D[规范化与去重]
  D --> Q[质量过滤与排序]
  Q --> E[指标补全与中文翻译]
  E --> R[每日 HTML / JSON 日报]
  R --> L[累计文献库]
  R --> M[可选邮件投递]
```

## 功能

- 从 OpenAlex、Crossref、arXiv、Semantic Scholar、PubMed 和 X-MOL 获取候选文献。
- 将 Google Scholar 与 Web of Science 作为浏览器辅助来源；仅在已保存规范化结果时纳入日报。
- 按 DOI、外部标识和规范化标题去重，并在设定的时间窗口内抑制重复推荐。
- 根据研究兴趣、关注作者、关注期刊和质量规则排序；推荐数量随有效候选数量变化，不强行凑数。
- 补全中文标题和摘要、作者、开放获取状态、DOI、链接、期刊分区、JCR 分位和影响因子。
- 每日生成独立日报，同时更新一个可筛选、可累积的 HTML 文献库。
- 可选 SMTP 邮件投递：邮件正文为静态 HTML，并附带交互式 HTML 与 JSON 数据。
- 网页支持研究画像更新草稿、关注作者/期刊和可复制的“欲下载文献名单”。

## 快速开始

### 1. 准备环境

- Node.js 20 或更高版本
- PowerShell 5.1 或 PowerShell 7
- 可选：`npm install`，用于本地中文翻译模型

```powershell
git clone https://github.com/xczxj666/literature-daily-digest.git
cd literature-daily-digest
npm install
```

### 2. 创建你的工作区

工作区保存个人研究画像、邮件配置、缓存与日报历史；这些内容不应提交到本仓库。

```powershell
$workspace = 'C:\path\to\my-literature-workspace'
New-Item -ItemType Directory -Force -Path $workspace | Out-Null
Copy-Item '.\assets\workspace-sample\*' $workspace -Recurse
```

编辑以下文件以描述自己的研究方向：

- `config/research_profile.yaml`：研究兴趣、关注作者、期刊、推荐数量、去重窗口和质量门槛。
- `app/data/settings.json`：常用来源与网页偏好。
- `app/data/journal_catalog.json`：可维护的期刊分区、JCR 与影响因子基准数据。

默认示例只接受中科院 1 区或 2 区、且指标已确认的候选文献。你可以在 `quality_filter` 中调整。

### 3. 生成日报

```powershell
.\scripts\run_daily_digest.ps1 -WorkspaceRoot $workspace -RunDate (Get-Date)
```

生成结果位于：

```text
<workspace>/daily_reports/YYYY-MM-DD/recommendations.html
<workspace>/daily_reports/YYYY-MM-DD/recommendations.json
<workspace>/daily_reports/index.html
<workspace>/daily_reports/library.json
```

在浏览器中打开 `daily_reports/index.html`，即可查看当天推荐、历史文献、筛选结果和研究画像更新草稿。

## 邮件投递（可选）

将示例文件复制为 `<workspace>/config/email.json` 并填写 SMTP 主机、端口和收件地址。将 SMTP 授权密码仅保存在 `password_env` 指定的环境变量中；不要把密码写入配置文件、日报或对话。

先完成一次人工验证的日报运行，再使用：

```powershell
.\scripts\run_daily_digest.ps1 -WorkspaceRoot $workspace -RunDate (Get-Date) -SendEmail
```

通过 `scripts/register_daily_task.ps1` 注册计划任务前，也应先确认手动运行和邮件投递均成功。

## 重要边界

- 本项目只做“发现与推荐”，不会下载 PDF、补充材料或创建 Zotero 条目。
- 只有在存在有效的 `google_scholar_candidates.json` 或 `wos_candidates.json` 时，才会声称纳入了 Google Scholar 或 Web of Science 结果。
- 期刊影响因子和分区通常按年度发布；系统会每日核验来源与状态，但不会将年度指标误称为每日变化。
- 翻译、元数据或指标获取失败时应在报告中明确标记，而不是伪造结果。

## 目录结构

```text
literature-daily-digest/
├── SKILL.md                 # Codex 指令入口
├── scripts/                 # 检索、去重、翻译、生成、投递与计划任务脚本
├── templates/               # 日报和文献库网页模板
├── references/              # 来源与邮件配置约定
└── assets/workspace-sample/ # 可复制的个人工作区示例
```

## 许可证

本项目采用 [MIT License](LICENSE)。
