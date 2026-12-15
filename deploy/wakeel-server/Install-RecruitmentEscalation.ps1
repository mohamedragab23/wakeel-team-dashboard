$ErrorActionPreference = 'Stop'
$Root = 'C:\WakeelServer'

$name = 'WakeelRecruitmentDistributionEscalation'
$private = Join-Path $Root 'private'
$configFile = Join-Path $Root 'runtime-config.json'
$source = Join-Path $PSScriptRoot 'recruitment-escalation-runner.ps1'
$destination = Join-Path $private 'recruitment-escalation-runner.ps1'
if (Get-ScheduledTask -TaskName $name -ErrorAction SilentlyContinue) { throw 'Task already exists; nothing changed.' }
if (!(Test-Path -LiteralPath $private -PathType Container) -or !(Test-Path -LiteralPath $configFile -PathType Leaf)) { throw 'Existing server private folder and runtime configuration are required.' }
$config = Get-Content -LiteralPath $configFile -Raw | ConvertFrom-Json
if (-not $config.CRON_SECRET) { throw 'CRON_SECRET is missing; nothing changed.' }
if (Test-Path -LiteralPath $destination) { throw 'Runner already exists; nothing changed.' }

[System.IO.File]::Copy($source, $destination, $false)
$registered = $false
try {
  $action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument ('-NoProfile -NonInteractive -ExecutionPolicy Bypass -File "' + $destination + '"')
  $trigger = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) -RepetitionInterval (New-TimeSpan -Minutes 1) -RepetitionDuration (New-TimeSpan -Days 3650)
  $settings = New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -StartWhenAvailable -ExecutionTimeLimit (New-TimeSpan -Minutes 3)
  Register-ScheduledTask -TaskName $name -Action $action -Trigger $trigger -Settings $settings -User 'SYSTEM' -RunLevel Highest | Out-Null
  $registered = $true
  Start-ScheduledTask -TaskName $name
  Write-Host 'Recruitment escalation scheduled task installed.'
} catch {
  if ($registered) { Unregister-ScheduledTask -TaskName $name -Confirm:$false -ErrorAction SilentlyContinue }
  Remove-Item -LiteralPath $destination -ErrorAction SilentlyContinue
  throw
}
