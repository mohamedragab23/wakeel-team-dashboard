# WakeelAuthRenewal watchdog

Schedule `auth-watchdog.ps1` every five minutes on Wakeel-Server under SYSTEM.
It restarts `WakeelAuthRenewal` when the task is not running or
`logs/auth-renewal.log` has not advanced for ten minutes. The ten-minute
cooldown prevents repeated restarts during a persistent outage.

The watchdog records only status and reason in `logs/auth-watchdog.log`.
It does not read credentials or modify the dashboard application.

To check a healthy installation, run the script with `-DryRun`; when the
renewal log is current, it should exit successfully without changing tasks.
