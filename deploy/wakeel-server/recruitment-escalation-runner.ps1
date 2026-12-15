$ErrorActionPreference = 'Stop'
$config = Get-Content -LiteralPath 'C:\WakeelServer\runtime-config.json' -Raw | ConvertFrom-Json
if (-not $config.CRON_SECRET) { throw 'CRON_SECRET is missing' }
$response = Invoke-RestMethod -Uri 'http://127.0.0.1:3000/api/cron/recruitment-distribution-escalation' -Headers @{ Authorization = ('Bearer ' + $config.CRON_SECRET) } -TimeoutSec 100
if (-not $response.success) { throw 'Distribution escalation failed' }
