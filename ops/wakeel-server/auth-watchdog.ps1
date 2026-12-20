param(
  [string]$Root = 'C:\WakeelServer',
  [int]$StaleMinutes = 10,
  [int]$CooldownMinutes = 10,
  [switch]$DryRun
)

$ErrorActionPreference = 'Stop'
$taskName = 'WakeelAuthRenewal'
$logDir = Join-Path $Root 'logs'
$renewalLog = Join-Path $logDir 'auth-renewal.log'
$watchdogLog = Join-Path $logDir 'auth-watchdog.log'
$lastRestartFile = Join-Path $logDir 'auth-watchdog.last-restart'
$now = (Get-Date).ToUniversalTime()

function Write-WatchdogEvent([string]$status, [string]$reason) {
  $event = @{ at = $now.ToString('o'); status = $status; reason = $reason } | ConvertTo-Json -Compress
  Add-Content -LiteralPath $watchdogLog -Value $event
  Write-Output $event
}

if (-not (Test-Path -LiteralPath $logDir)) {
  New-Item -ItemType Directory -Path $logDir | Out-Null
}

try {
  $task = Get-ScheduledTask -TaskName $taskName -ErrorAction Stop
  $lastLogWrite = if (Test-Path -LiteralPath $renewalLog) {
    (Get-Item -LiteralPath $renewalLog).LastWriteTimeUtc
  } else {
    [datetime]::MinValue
  }
  $stale = ($now - $lastLogWrite).TotalMinutes -ge $StaleMinutes
  if ($task.State -eq 'Running' -and -not $stale) { exit 0 }

  if (Test-Path -LiteralPath $lastRestartFile) {
    $lastRestart = (Get-Item -LiteralPath $lastRestartFile).LastWriteTimeUtc
    if (($now - $lastRestart).TotalMinutes -lt $CooldownMinutes) { exit 0 }
  }

  $reason = if ($task.State -eq 'Running') { 'renewal_log_stale' } else { 'renewal_task_not_running' }
  if ($DryRun) {
    Write-WatchdogEvent 'dry_run' $reason
    exit 0
  }

  if ($task.State -eq 'Running') {
    Stop-ScheduledTask -TaskName $taskName
    Start-Sleep -Seconds 2
  }
  Start-ScheduledTask -TaskName $taskName
  Set-Content -LiteralPath $lastRestartFile -Value $now.ToString('o') -NoNewline
  Write-WatchdogEvent 'restarted' $reason
} catch {
  Write-WatchdogEvent 'error' $_.Exception.Message
  exit 1
}
