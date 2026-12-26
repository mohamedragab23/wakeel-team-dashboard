# Wakeel-Server runtime reference

The checked-in supervisor, operations scheduler, and recruitment escalation
runner are copies of the files read from Wakeel-Server on 15 December 2026.
They are stored here so the application can be recovered alongside its code.
Do not copy this folder over a running server or start a second scheduler.

The application source in the server-parity baseline corresponds to the
production build `f4dEF_el4VowKEPqqBwCY` observed on that date. Repository-only
documentation, scripts, tests, and unused modules were retained. Subsequent
commits may contain changes made after that baseline.

- `supervise.cjs` runs at `C:\WakeelServer\supervise.cjs` and starts the local
  dashboard and its Cloudflare tunnel. The dashboard scheduled task is named
  `WakeelDashboard`.
- `operations-scheduler.cjs` runs separately at the server root. Its state is
  stored under `private`, not in this repository.
- `live-scheduler.cjs` runs through the `WakeelLiveScheduler` scheduled task.
  It requests Rooster Live 3PL sync every minute after success. After a failed
  request it retries after two minutes, including repeated failures, so an
  outage does not result in an hour-long wait after connectivity returns.
  This limit was installed on 19 December 2026; the previous server file is
  saved as `C:\WakeelServer\live-scheduler.cjs.bak-20261219`.
- `recruitment-escalation-runner.ps1` runs separately through the existing
  `WakeelRecruitmentDistributionEscalation` scheduled task, every minute. The
  application handles the 30-minute and two-hour stages and duplicate checks.
  `Install-RecruitmentEscalation.ps1` is a recovery helper for a server that
  does not already have the task or runner; it refuses to overwrite either.

All runtime credentials, `runtime-config.json`, the `private` directory,
user data, and logs stay on the server or in a secure backup. They must not
be committed. The checked-in runner reads `CRON_SECRET` from the existing
local runtime configuration; it does not contain the secret itself.

Next.js is built in standalone mode. Preserve the server's existing runtime,
environment, data, and scheduled tasks during an application update. The
Windows deployment package performs version, dependency, backup, and startup
checks before it replaces `.next`.
