# Agent instructions

This is a playground and over-engineering is the defect to watch for. Follow "It's a playground" in
[docs/goals.md](docs/goals.md) when designing, reviewing or briefing a worker.

Run browser tests and probes only through `pnpm test:browser` or `pnpm test:e2e` (queued across sessions;
README "Build and test"); never remove `/tmp/fx-browser-run.lock.d`, its queue or `/tmp/fx-gpu-lock` by hand.
