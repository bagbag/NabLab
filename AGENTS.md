# Agent instructions

This is a playground and over-engineering is the defect to watch for. Follow "It's a playground" in
[docs/goals.md](docs/goals.md) when designing, reviewing or briefing a worker.

The project is evergreen: only the current shape exists. Write no migrations, backward compatibility, legacy
readers, version shims or old-format fixtures. When a saved shape (recipe, link, stored state) changes, the
old shape is refused or dropped, never converted. Remove existing migration code when you touch it.

Run browser tests and probes only through `pnpm test:browser` or `pnpm test:e2e` (queued across sessions;
README "Build and test"); never remove `/tmp/fx-browser-run.lock.d`, its queue or `/tmp/fx-gpu-lock` by hand.
Tests and probes always run headless; never open a visible browser window.
