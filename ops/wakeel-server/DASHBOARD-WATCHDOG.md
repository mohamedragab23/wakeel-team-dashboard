# Dashboard dependency watchdog

Schedule `dashboard-watchdog.ps1` every five minutes under SYSTEM. It probes
the local authenticated dependency diagnostics endpoint. Three consecutive
timeouts or transport failures restart `WakeelDashboard`. A 503 from a known
external dependency is observed but does not trigger a restart. A 30-minute
cooldown avoids repeated tunnel interruptions.

Logs and the small failure counter live in `C:\WakeelServer\logs`. The script
reads the existing cron secret locally and never prints or persists its value.
