param(
  [string]$Root = 'C:\WakeelServer',
  [string]$BuildZip = (Join-Path $PSScriptRoot 'dashboard-build.zip')
)

$ErrorActionPreference = 'Stop'
$server = Join-Path $Root 'server'
$current = Join-Path $server '.next'
$backup = Join-Path $Root ('dashboard-next-backup-' + (Get-Date -Format 'yyyyMMdd-HHmmss'))
$stage = Join-Path $Root ('dashboard-next-stage-' + [guid]::NewGuid().ToString('N'))
$failed = Join-Path $Root ('dashboard-next-failed-' + [guid]::NewGuid().ToString('N'))
$rootFull = [IO.Path]::GetFullPath($Root.TrimEnd('\') + '\')

function Assert-InRoot([string]$path) {
  if (-not [IO.Path]::GetFullPath($path).StartsWith($rootFull, [StringComparison]::OrdinalIgnoreCase)) {
    throw 'Deployment path is outside WakeelServer.'
  }
}

function Stop-Dashboard {
  Stop-ScheduledTask -TaskName WakeelDashboard -ErrorAction SilentlyContinue
  Start-Sleep -Seconds 3
  Get-CimInstance Win32_Process | Where-Object {
    $_.ExecutablePath -eq (Join-Path $Root 'runtime\node.exe') -and
    ($_.CommandLine -like '*\supervise.cjs*' -or $_.CommandLine -like '*\server\server.js*')
  } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
}

function Test-LocalPortOpen {
  $client = [Net.Sockets.TcpClient]::new()
  try {
    $connect = $client.BeginConnect('127.0.0.1', 3000, $null, $null)
    if (-not $connect.AsyncWaitHandle.WaitOne(1000)) { return $false }
    try { $client.EndConnect($connect); return $true } catch { return $false }
  } finally { $client.Dispose() }
}

function Wait-DashboardStopped {
  for ($i = 0; $i -lt 15; $i++) {
    if (-not (Test-LocalPortOpen)) { return }
    Start-Sleep -Seconds 2
  }
  throw 'Port 3000 is still occupied after stopping WakeelDashboard. No build files changed.'
}

function Assert-UnauthRoute([string]$path) {
  $lastError = 'No response'
  for ($i = 0; $i -lt 6; $i++) {
    try {
      $response = Invoke-WebRequest ('http://127.0.0.1:3000' + $path) -UseBasicParsing -TimeoutSec 20
      $lastError = "Unexpected unauthenticated response $($response.StatusCode)"
    } catch {
      if ($_.Exception.Response -and [int]$_.Exception.Response.StatusCode -eq 401) { return }
      $lastError = $_.Exception.Message
    }
    Start-Sleep -Seconds 3
  }
  throw "Route smoke check failed for $path : $lastError"
}

foreach ($path in @($server, $current, $BuildZip, (Join-Path $Root 'runtime\node.exe'), (Join-Path $server 'server.js'))) {
  if (-not (Test-Path -LiteralPath $path)) { throw "Required deployment input is missing: $path" }
}
foreach ($path in @($server, $current, $backup, $stage, $failed)) { Assert-InRoot $path }

$task = Get-ScheduledTask -TaskName WakeelDashboard -ErrorAction Stop
if ($task.Actions.Execute -ne (Join-Path $Root 'runtime\node.exe')) {
  throw 'Unexpected dashboard task action. No changes made.'
}

Add-Type -AssemblyName System.IO.Compression.FileSystem
$archive = [IO.Compression.ZipFile]::OpenRead($BuildZip)
try {
  foreach ($entry in $archive.Entries) {
    $name = $entry.FullName.Replace('\', '/')
    if (-not $name.StartsWith('.next/', [StringComparison]::Ordinal) -or
        $name.Contains('../') -or $name.Contains(':') -or $name.StartsWith('/')) {
      throw "Unsafe build archive entry: $name"
    }
  }
} finally { $archive.Dispose() }

New-Item -ItemType Directory -Path $stage | Out-Null
Expand-Archive -LiteralPath $BuildZip -DestinationPath $stage -Force
$stagedNext = Join-Path $stage '.next'
foreach ($path in @((Join-Path $stagedNext 'BUILD_ID'), (Join-Path $stagedNext 'server\app-paths-manifest.json'), (Join-Path $stagedNext 'static'))) {
  if (-not (Test-Path -LiteralPath $path)) { throw "Incomplete build archive: $path" }
}
$oldBuild = (Get-Content -LiteralPath (Join-Path $current 'BUILD_ID') -Raw).Trim()
$newBuild = (Get-Content -LiteralPath (Join-Path $stagedNext 'BUILD_ID') -Raw).Trim()
if (-not $newBuild -or $oldBuild -eq $newBuild) { throw 'Build is empty or already installed. No changes made.' }

Write-Host "Installing build $newBuild (current: $oldBuild)."
Stop-Dashboard
try {
  Wait-DashboardStopped
  Move-Item -LiteralPath $current -Destination $backup
  Move-Item -LiteralPath $stagedNext -Destination $current
  Start-ScheduledTask -TaskName WakeelDashboard
  $ready = $false
  for ($i = 0; $i -lt 30; $i++) {
    Start-Sleep -Seconds 3
    try {
      $response = Invoke-WebRequest 'http://127.0.0.1:3000/api/health' -UseBasicParsing -TimeoutSec 4
      if ($response.StatusCode -eq 200) { $ready = $true; break }
    } catch {}
  }
  if (-not $ready) { throw 'New dashboard did not become ready.' }
  foreach ($path in @('/api/live-riders', '/api/live-riders/supervisor-summary', '/api/ticketing')) {
    Assert-UnauthRoute $path
  }
  Write-Host "DASHBOARD BUILD INSTALLED: $newBuild" -ForegroundColor Green
  Write-Host "Previous build saved at: $backup"
} catch {
  Stop-Dashboard
  if (Test-Path -LiteralPath $backup) {
    if (Test-Path -LiteralPath $current) { Move-Item -LiteralPath $current -Destination $failed }
    Move-Item -LiteralPath $backup -Destination $current
  }
  Start-ScheduledTask -TaskName WakeelDashboard
  throw
}
