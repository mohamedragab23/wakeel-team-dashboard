param(
  [string]$Root = 'C:\WakeelServer',
  [int]$FailureThreshold = 3,
  [int]$CooldownMinutes = 30,
  [switch]$DryRun
)

$ErrorActionPreference = 'Stop'
$logDir = Join-Path $Root 'logs'
$logFile = Join-Path $logDir 'dashboard-watchdog.log'
$countFile = Join-Path $logDir 'dashboard-watchdog.failures'
$lastRestartFile = Join-Path $logDir 'dashboard-watchdog.last-restart'
$now = (Get-Date).ToUniversalTime()

function Write-Event([string]$status, [string]$reason, [int]$failures) {
  $entry = @{ at = $now.ToString('o'); status = $status; reason = $reason; failures = $failures } | ConvertTo-Json -Compress
  Add-Content -LiteralPath $logFile -Value $entry
  Write-Output $entry
}

if (-not (Test-Path -LiteralPath $logDir)) {
  New-Item -ItemType Directory -Path $logDir | Out-Null
}

try {
  $task = Get-ScheduledTask -TaskName WakeelDashboard -ErrorAction Stop
  $reason = 'ok'
  if ($task.State -ne 'Running') {
    $reason = 'dashboard_task_not_running'
  } else {
    $config = Get-Content -LiteralPath (Join-Path $Root 'runtime-config.json') -Raw | ConvertFrom-Json
    if (-not $config.CRON_SECRET) { throw 'cron_secret_missing' }
    $headers = @{ Authorization = 'Bearer ' + $config.CRON_SECRET }
    try {
      $response = Invoke-WebRequest 'http://127.0.0.1:3000/api/health/diagnostics' -Headers $headers -UseBasicParsing -TimeoutSec 30
      if ($response.StatusCode -ne 200) { $reason = 'diagnostics_non_200' }
    } catch {
      $status = if ($_.Exception.Response) { [int]$_.Exception.Response.StatusCode } else { 0 }
      # An external dependency returning 503 needs attention, not a process restart.
      $reason = if ($status -eq 503) { 'dependency_unavailable' } else { 'diagnostics_unreachable' }
    }
  }

  if ($reason -eq 'ok' -or $reason -eq 'dependency_unavailable') {
    Set-Content -LiteralPath $countFile -Value '0' -NoNewline
    if ($reason -ne 'ok') { Write-Event 'observed' $reason 0 }
    exit 0
  }

  $failures = 0
  if (Test-Path -LiteralPath $countFile) {
    [void][int]::TryParse((Get-Content -LiteralPath $countFile -Raw).Trim(), [ref]$failures)
  }
  $failures++
  Set-Content -LiteralPath $countFile -Value $failures -NoNewline
  if ($failures -lt $FailureThreshold) {
    Write-Event 'waiting' $reason $failures
    exit 0
  }

  if (Test-Path -LiteralPath $lastRestartFile) {
    $lastRestart = (Get-Item -LiteralPath $lastRestartFile).LastWriteTimeUtc
    if (($now - $lastRestart).TotalMinutes -lt $CooldownMinutes) {
      Write-Event 'cooldown' $reason $failures
      exit 0
    }
  }

  if ($DryRun) {
    Write-Event 'dry_run' $reason $failures
    exit 0
  }

  if ($task.State -eq 'Running') {
    Stop-ScheduledTask -TaskName WakeelDashboard
    Start-Sleep -Seconds 2
  }
  Start-ScheduledTask -TaskName WakeelDashboard
  Set-Content -LiteralPath $lastRestartFile -Value $now.ToString('o') -NoNewline
  Set-Content -LiteralPath $countFile -Value '0' -NoNewline
  Write-Event 'restarted' $reason $failures
} catch {
  Write-Event 'error' $_.Exception.Message 0
  exit 1
}
