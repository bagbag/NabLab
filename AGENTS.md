# Agent instructions

This is a playground and over-engineering is the defect to watch for. Follow "It's a playground" in
[docs/goals.md](docs/goals.md) when designing, reviewing or briefing a worker.

The project is evergreen: only the current shape exists. Write no migrations, backward compatibility, legacy
readers, version shims or old-format fixtures. When a saved shape (recipe, link, stored state) changes, the
old shape is refused or dropped, never converted. Remove existing migration code when you touch it.

Run browser tests and probes only through `pnpm test:browser` or `pnpm test:e2e` (queued across sessions;
README "Build and test"); never remove `/tmp/fx-browser-run.lock.d`, its queue or `/tmp/fx-gpu-lock` by hand.
Tests and probes always run headless; never open a visible browser window.

Up to two browser runs go at once, for all sessions. Give `--alone` to every run that measures time or frame
rate, since only its numbers count, and to the full suites: one run of tests fills the GPU, so several take as
long and time out (three: 54 s together against 59 s in turn, 2026-12-26). Pictures and checks go without it,
apart from speed. A probe's Playwright config takes its port from `FX_BROWSER_PORT`, or it runs alone.

Most queue time went to probes, not tests (445 of 520 minutes in 8 hours, 2026-12-26), so:

- **Speed is measured once, by whoever combines the changes:** one `--alone` run over all affected scenes.
  While building, measure only when speed is the task or the change could plainly cost a lot.
- **Pictures share a run:** open the scenes in up to three pages at the same time, and wait only until the
  picture shows what you need. Never one run per scene or per try. Read the scene's clock (`t` at the bottom),
  not the time on the wall: a busy GPU slows the scene. Keep the frame limit on, since a run without it takes
  the whole GPU. Look at drafts at 1440×900; only the final pictures need 2560×1440 (2×).
- **At most six jobs that need the browser at once,** and what the user waits for goes first. A finished fix
  goes into the next version without waiting for the others.
- **Check without a browser what needs none:** models, layouts and numbers belong in unit tests or a script.

Everyone waits for the one queue, so keep runs short. While working, run only the test files your change can
affect, and have one run queued at a time. A probe holds a slot for at most about 3 minutes: check a few
representative scenes, and split a sweep over all scenes into several runs. The full browser and e2e suites
run once, when the change is combined with `main`; compare with the latest results from `main` instead of
running the old version again, and rerun there only what fails.

## Check every change against the version before it

Nothing built or refactored lands on `main` before these hold (user, 2026-12-26):

- **Features:** every control, tool, key, scene and setting still works or has a named new place. List what
  moved.
- **Speed:** measure the affected scenes before and after on the same setup: 5120×2880 canvas, frame limit
  off, GPU otherwise idle. Playwright's `deviceScaleFactor` leaves the field canvas at 2560×1440: start
  Chromium with `--force-device-scale-factor=2 --window-size=2560,1440` and `viewport: null`, and log the
  field canvas's width. Fix a slowdown, or show the user what it buys and let them decide. Note the power mode
  with every number (`pmset -g | grep powermode`; 1 is low power, which slows the GPU) and compare only
  numbers taken in the same mode. Never change the mode yourself.
- **Picture:** compare screenshots of the affected scenes, closed and in use, at 2560×1440 (2×) and 1440×900.
  Look at them; a passing test does not show that it looks good.
- **Physics:** a changed solver or grid size keeps its known results.
- **Tests:** type check, lint, unit, browser and e2e show no failure that the version before did not have.
