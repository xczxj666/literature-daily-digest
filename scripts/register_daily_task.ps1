param(
  [Parameter(Mandatory = $true)] [string]$WorkspaceRoot,
  [string]$TaskName = 'Literature Daily Digest'
)

$runner = Join-Path $WorkspaceRoot 'skills\literature-daily-digest\scripts\run_daily_digest.ps1'
if (-not (Test-Path -LiteralPath $runner)) { throw "Digest runner not found: $runner" }
$arguments = "-NoProfile -ExecutionPolicy Bypass -File `"$runner`" -WorkspaceRoot `"$WorkspaceRoot`" -SendEmail"
$action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument $arguments
$trigger = New-ScheduledTaskTrigger -Daily -At 09:00
Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Description 'Generate the daily literature discovery report.' -Force | Out-Null
Get-ScheduledTask -TaskName $TaskName | Select-Object TaskName, State
