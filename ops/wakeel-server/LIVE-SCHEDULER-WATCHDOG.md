# Live Rooster scheduler watchdog

Run `live-scheduler-watchdog.ps1` as a SYSTEM task every five minutes. The
Rooster scheduler writes a log entry after each sync attempt. If the log has
not changed for five minutes, or the task is stopped, restart the scheduler.
The 15-minute cooldown avoids loops. Failed sync attempts still write the log;
authentication recovery is handled by `WakeelAuthWatchdog`.
