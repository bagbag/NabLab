# Agent instructions

This is a playground and over-engineering is the defect to watch for. Follow "It's a playground" in
[docs/goals.md](docs/goals.md) when designing, reviewing or briefing a worker.

The project is evergreen: only the current shape exists. Write no migrations, backward compatibility, legacy
readers, version shims or old-format fixtures. When a saved shape (recipe, link, stored state) changes, the
old shape is refused or dropped, never converted. Remove existing migration code when you touch it.

Run browser tests and probes only through `pnpm test:browser` or `pnpm test:e2e` (queued across sessions;
README "Build and test"); never remove `/tmp/fx-browser-run.lock.d`, its queue or `/tmp/fx-gpu-lock` by hand.
Tests and probes always run headless; never open a visible browser window.

## Check every change against the version before it

Nothing built or refactored lands on `main` before these hold (user, 2026-12-26):

- **Features:** every control, tool, key, scene and setting still works or has a named new place. List what moved.
- **Speed:** measure the affected scenes before and after on the same setup: 5120×2880 canvas, frame limit off, GPU
  otherwise idle. Fix a slowdown, or show the user what it buys and let them decide.
  Note the power mode with every number (`pmset -g | grep powermode`; 1 is low power, which slows the GPU) and
  compare only numbers taken in the same mode. Never change the mode yourself.
- **Picture:** compare screenshots of the affected scenes, closed and in use, at 2560×1440 (2×) and 1440×900. Look at
  them; a passing test does not show that it looks good.
- **Physics:** a changed solver or grid size keeps its known results.
- **Tests:** type check, lint, unit, browser and e2e show no failure that the version before did not have.
