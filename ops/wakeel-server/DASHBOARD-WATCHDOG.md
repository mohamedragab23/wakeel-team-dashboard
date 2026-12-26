# Dashboard dependency watchdog

Schedule `dashboard-watchdog.ps1` every five minutes under SYSTEM. It probes
the local authenticated dependency diagnostics endpoint. Three consecutive
timeouts or transport failures restart `WakeelDashboard`. It also starts that
task when it is stopped. A 503 from a known external dependency is logged but
does not trigger a restart. A 30-minute cooldown avoids repeated restarts.

Logs and the small failure counter live in `C:\WakeelServer\logs`. The script
reads the existing cron secret locally and never prints or persists its value.
