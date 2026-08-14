param(
  [Parameter(Mandatory = $true)] [string]$WorkspaceRoot,
  [datetime]$RunDate = (Get-Date),
  [switch]$SendEmail
)

$ErrorActionPreference = 'Stop'
$skillRoot = Split-Path -Parent $PSScriptRoot
$nodeCommand = Get-Command node -ErrorAction SilentlyContinue
$node = if ($nodeCommand) { $nodeCommand.Source } else { Join-Path $WorkspaceRoot 'runtime\node-v22.23.2-win-x64\node.exe' }
if (-not (Test-Path -LiteralPath $node)) { throw "Node.js 20+ is required. Install Node.js or place a runtime at: $node" }
$date = $RunDate.ToString('yyyy-MM-dd')
$profilePath = Join-Path $WorkspaceRoot 'config\research_profile.yaml'
$settingsPath = Join-Path $WorkspaceRoot 'app\data\settings.json'
$profileText = if (Test-Path -LiteralPath $profilePath) { Get-Content -Raw -LiteralPath $profilePath } else { '' }
$windowMatch = [regex]::Match($profileText, 'discovery_window_days:\s*(\d+)')
$countMatch = [regex]::Match($profileText, 'daily_recommendations:\s*(\d+)')
$windowDays = if ($windowMatch.Success) { [int]$windowMatch.Groups[1].Value } else { 7 }
$recommendationCount = if ($countMatch.Success) { [int]$countMatch.Groups[1].Value } else { 10 }
$from = $RunDate.Date.AddDays(-$windowDays).ToString('yyyy-MM-dd')
$out = Join-Path $WorkspaceRoot "daily_reports\$date"
New-Item -ItemType Directory -Force -Path $out | Out-Null
$candidates = Join-Path $out 'source_candidates.json'
& $node (Join-Path $PSScriptRoot 'daily_search.mjs') $from $date $candidates $out $profilePath $settingsPath
if ($LASTEXITCODE -ne 0) { throw "Daily search failed with exit code $LASTEXITCODE" }
& $node (Join-Path $PSScriptRoot 'update_journal_metrics.mjs') $WorkspaceRoot "--candidates=$candidates"
if ($LASTEXITCODE -ne 0) { throw "Journal metric refresh failed with exit code $LASTEXITCODE" }
& $node (Join-Path $PSScriptRoot 'auto_translate.mjs') $candidates $out $recommendationCount $WorkspaceRoot
if ($LASTEXITCODE -ne 0) { throw "Automatic translation failed with exit code $LASTEXITCODE" }
& $node (Join-Path $PSScriptRoot 'generate_daily_report.mjs') $date $candidates $out $recommendationCount
if ($LASTEXITCODE -ne 0) { throw "Report generation failed with exit code $LASTEXITCODE" }
& $node (Join-Path $PSScriptRoot 'build_literature_site.mjs') $WorkspaceRoot $date
if ($LASTEXITCODE -ne 0) { throw "Cumulative literature site generation failed with exit code $LASTEXITCODE" }
if ($SendEmail) { & $node (Join-Path $PSScriptRoot 'send_email.mjs') (Join-Path $out 'recommendations.json') }
Write-Output "Digest generated: $out"
