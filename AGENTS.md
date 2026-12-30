# Agent instructions

This is a playground and over-engineering is the defect to watch for. Follow "It's a playground" in
[docs/goals.md](docs/goals.md) when designing, reviewing or briefing a worker.

The project is evergreen: only the current shape exists. Write no migrations, backward compatibility, legacy
readers, version shims or old-format fixtures. When a saved shape (recipe, link, stored state) changes, the
old shape is refused or dropped, never converted. Remove existing migration code when you touch it.

## Packages

Work reaches `main` in packages of 3 to 5 finished changes. One session combines them:

1. Freeze the package once 3 to 5 changes are ready. What comes later goes into the next one; a finished
   change never waits for an unfinished one.
2. Check it against the version before it (below). Run the full unit suite, and only those chip, browser and
   e2e files that the changes can affect and that have not passed on the same code yet. A change to code that
   all scenes share (session, renderer, shell, card, solvers) also gets three to five scenes that use it.
3. Fix what fails, rerun only that, and land.

The full chip, browser and e2e suites run once a day at most, while the user is away, and never hold up a
landing. What they find is fixed in the next package.

## Look and play

Agree on the picture before the details: one target picture of a new or reworked scene in use, judged large
beside the featured scenes. A scene lands only if it holds up beside them.

- **A place:** time of day, one main light, real materials and something of known size; never an object before
  an empty dark ground. The subject fills the free middle of a wide screen.
- **Technical, not toy-like:** no toys, cartoon shapes or cute props. Machines and experiments may look like a
  test bench. Homes, landscapes, weather and towns look like the real place, not like a lab. One or two live
  readings with units are in the picture; curves, field views and key numbers are one click away. Goals are
  experiments or measurements.
- **Three moments:** something clear within 3 seconds of the first click, a "wow" with consequences within a
  minute, and a goal or puzzle that invites another try.
- **Honest:** consequences come from the simulation where viable; the docs name what is only drawn.

## Shared foundation

Before writing drawing or solver code for a scene, look for it in what scenes already share: photographed
surfaces (`source/model/surfaces.ts`), solid bodies with camera, sun and shadows ("For any scene of solid
bodies" in [docs/field-experiments.md](docs/field-experiments.md)), a kept picture (`createStill`) and the
solvers in `source/runtime/grid-solvers`.

- **Use it, never copy it.** If it lacks something, extend the shared file in a small change of its own on
  `main`, with before and after pictures of the scenes that use it. Other work then starts from that version.
  A long-running copy takes over the shared files from `main` before it goes on.
- **Share on the second use.** When a second scene needs the same code, move it to one file without scene
  names. Never design shared code ahead of a scene that needs it.
- **Keep it fast.** Share functions that a scene puts into its own shader with its own constants, not a system
  with options. Grid size, resolution and which passes run stay with the scene.
- **Leave alike but different code apart** when joining it would need options or cost speed. What makes a
  scene's physics and look its own stays in the scene.

## While building

- Run only the one to five test files your change can affect, never a full suite.
- Check models, layouts and numbers in unit tests or a script, without a browser.
- A new test goes to the first that can hold it: `source/test/` (plain calculation), `source/test/chip/`
  (anything on the graphics chip, run with `pnpm test:chip <files>`), `source/test/browser/` (page, controls,
  canvas picture, sound).
- Test physics on the code the app runs, never on a copy in TypeScript. Compare with a formula, a measurement
  or another method.
- Keep a unit or chip test file under about 10 seconds, since everyone runs it: share worked-out states
  between tests and simulate no longer than the rule needs.
- When a test fails that your change cannot affect, run it once without your change or alone. If it fails
  there too, or passes alone, name it in your report and go on.
- Measure no speed. Remove plainly unnecessary work when you see it in the code.

## Browser runs

Everyone waits for one queue, and most of its time went to probes, not tests (445 of 520 minutes, 2026-12-26).

- Run browser tests and probes only through `pnpm test:browser` or `pnpm test:e2e` (README "Build and test").
  Never remove `/tmp/fx-browser-run.lock.d`, its queue or `/tmp/fx-gpu-lock` by hand.
- Run headless. Never open a visible browser window.
- Two runs go at once, for all sessions. Give `--alone` to the full suites and to every run that measures time
  or frame rate, and to nothing else. A probe's Playwright config takes its port from `FX_BROWSER_PORT`, or it
  runs alone.
- Have one run queued at a time, and at most six jobs that need the browser across all workers. What the user
  waits for goes first.
- A probe holds a slot for at most about 3 minutes. Open its scenes in up to three pages at once instead of
  one run per scene or per try, and split a sweep over all scenes into several runs.
- Wait only until the picture shows what you need, by the scene's clock (`t` at the bottom): a busy GPU slows
  the scene. Keep the frame limit on.
- Take drafts at 1440×900 and only the final pictures at 2560×1440 (2×).

## Check every package against the version before it

Nothing lands on `main` before these hold:

- **Features:** every control, tool, key, scene and setting still works or has a named new place. List what
  moved.
- **First minute:** open each new or changed scene and do what its card says first, with the starting values.
  The first click must show clearly what the scene is about.
- **Picture:** compare screenshots of the affected scenes, closed and in use, at 2560×1440 (2×) and 1440×900.
  Look at each one large; an overview of small pictures hides faults, and a passing test does not show that it
  looks good.
- **Physics:** a changed solver or grid size keeps its known results.
- **Tests:** type check, lint, unit and the chosen chip, browser and e2e files show no failure that the
  version before did not have. Compare with the latest results from `main` instead of running the old version
  again.

## Speed

Draw what is solid as surfaces with a depth, never by a search along the ray in every pixel. Search only
through what is see-through (cloud, smoke, fire), and keep what stands still instead of drawing it again
(`createStill`).

Speed is measured once, at the very end, when all planned work is built: one `--alone` run over the affected
scenes by the session that combines, before the user tests it. The aim at 5120 pixels wide is at least 120
frames per second in high power mode and 50 in low power mode. Fix a scene below it, or show the user what the
speed buys and let them decide.

- Use a 5120×2880 canvas with the frame limit off and the GPU otherwise idle. Playwright's `deviceScaleFactor`
  leaves the field canvas at 2560×1440: start Chromium with
  `--force-device-scale-factor=2 --window-size=2560,1440` and `viewport: null`, and log the field canvas's
  width.
- Note the power mode with every number (`pmset -g | grep powermode`; 1 is low power) and compare only numbers
  taken in the same mode. Never change the mode yourself.
