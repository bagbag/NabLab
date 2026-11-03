Historical record copied from `.scratch/ui-v2/plan/rulings.md` on 2026-11-03. Rules in force live in
`docs/goals.md` and `docs/architecture.md`; the project board owns outstanding work.

# Field Explorer v2: planning state

Working notes, not yet promoted to docs. Promote to `docs/goals.md`, `docs/architecture.md`, `TODO.md` and
`STATE.md` in one pass after the user confirms the premise. Feature list: `feature-inventory.md`.

## User rulings so far

- Aim: mainly a playground, with nerdy behind-the-scenes visualisations.
- Features: no artificial cuts; remove only where it brings real benefit. Add new ones from the prototype.
- Nerdy views: all four (marching-squares X-ray, field analytics, probes and plots, engine internals), shown
  by an X-ray toggle over the art, with panels in a drawer tab.
- Canvas: field fills the window, grid fixed in the world. (Native-resolution question below may refine this.)
- Commit: user first said no commit, then allowed it and asked for a backup: `19ad84d` (staged everything,
  nothing pushed). Later commits still need an explicit ask.
- Order: switch default entry now (old app stays in repo until its features move, then deleted), then UI.
  Missing features get built directly in the new UI. Larger field families (shape, stateful, orbital editing)
  after first release; hillshade comes early as relief.
- First proof: Charge dance slice that beats the prototype side by side.
- Paint: a layer on any scene, replacing the Painted/Living switch (changes a ratified rule in goals.md).
- Tests: keep engine tests; rewrite UI tests as each shell area replaces the old; held tests fixed if their
  code stays, retired with it if it goes.

### First-release additions chosen

Relief, bloom, contour styles (glow, chromatic, lines, bands), ink wash, grain, vignette; gradient particles
and trails, streamlines, swirl, speed color, bounce; cursor as source, click ripples; live thumbnails, Mutate
with 4 previews, Export PNG, Zen, scene morphing; new source types (sink, vortex, wall, noise blob); line art;
real 3D tilt; Full HDR (being re-raised, see below).

Backlog: symmetry, gravity with merging, sound, scrub, loop, Breathe.

### Later rulings

- HDR: do the best each browser allows and let it decide per user; aim for maximum quality. Safari is
  available too, in addition to Chromium and Firefox.
- Domain color: backlog, redesign later.
- Ripples and cursor source: runtime-only (no undo, not saved, not counted against the 32-source limit).

- Safari: between full target and best effort. Working interpretation, unconfirmed: designed for and checked
  by hand at milestones, with Safari-only problems not automatically blocking release.
- Workers: allowed, GPU runs serial; art pipeline stays with the lead until phase 1 is proven. Lifts the
  no-new-workers pause in `STATE.md` once work resumes.
- Name: Field Explorer, across UI, page title and docs.

## Open, being asked

Go-ahead given: phase 0 plus an independent design review, then phase 1 once findings are handled.

Latest rulings:

- Failing tests: shared typed mock, fix now.
- Commit phase 0 only after the review's changes are in the docs and tests are repaired; ask the user first.
- Review findings: apply small corrections and report them; anything changing a ruling or the design's
  direction goes to the user as a question with a recommendation, and phase 1 waits for those answers.
- Safari: looser than first read: best effort, no milestone checks, checked only when convenient. Recorded in
  goals.md.

Autopilot ratified (user, 2026-11-03): return at "Phase 1 proof" (no time cap); workspace "Branch here"
(`autopilot/ui-v2/phase-1`, carrying the uncommitted phase 0 work); "Local checkpoints": commit phase 0 once
tests and review changes are in, then after each passing checkpoint, never pushing. This replaces "ask first"
for local commits. Tracking: user answered "I will run the skill", then ran `/board-migrate`. Kept: no pushes
or new dependencies without asking; direction-changing review findings park phase 1; art pipeline stays with
the lead, with independent review.

Next steps: finish the last 3 unit failures (STATE.md), rerun the full unit suite, format, typecheck; then
read `renderer-design-review.md` when the background review reports.

## Renderer rulings

- Art path: both texture with value upsampling and direct fragment evaluation, configurable, so they can be
  compared by experiment. Draft shape: one Detail setting (Direct; Scaled texture Auto, 100, 75, 50; Grid N),
  behind one value-and-slope function in the shade pass. User asked how much machinery; answered: about
  100-200 lines beyond the texture path (estimate), since `fp_display` per-pixel pipelines exist.
- Art contours: user-selectable (field-derived or marching squares). X-ray always shows real marching squares.
- Priority: Auto starts at 100% and lowers only art sharpness to hold 60 fps, with a lock at 100%. Stills and
  exports render at full quality.
- "Pixel-art" meant per-pixel art; no chunky look planned.
- Detail and contour modes live in the Engine section of X-ray.
- After measuring, the user decides on evidence and modes with no real benefit are retired.
- Comparison: split view with per-side Detail plus a hotkey A/B flip.

Assumptions to state, not ask: self-host IBM Plex as vendored OFL files; Mutate is one undoable structural
edit, so it depends on structural undo; after the switch the old app is neither built nor linked.

## Rulings on the renderer design review (2026-11-03)

- Particles: "Direct formula": gradient particles evaluate the field analytically with a light integrator;
  existing tracers keep RK4. Replaces the lead's unruled "particle dynamics on the analysis grid" in
  `architecture.md`.
- Source colors and Wave phase: "Direct only for now"; revisit on measured cost.
- World domain: user declined the three options: "I think the grid does not need to be a square? Instead of
  defining 256x256, we define a grid density or so and it spans the full view?" Then on following the view or
  a fixed window rectangle: "can we support both, toggable?" Lead reading: both, following the view by default
  (not yet confirmed).
- Statistics: "Fixed scene area": Auto and the histogram measure a fixed area on their own small grid.
- Zoom 1: user asked "we don't have a square? What do I miss?" Answered: scale from the window's shorter side,
  as the prototype does (`Field Explorer v2.dc.html:426`); user told, no objection recorded yet.
- Lead default for ratification: Grid N reads the analysis grid rather than a second evaluator.

## Evidence (2026-11-03)

- Scripts here: `measure-resolution.mjs`, `measure-gpu-passes.mjs`, `probe-display.mjs`; prototype screenshots
  in `../prototype-review/`. Temporary port 4190 server stopped.
- GPU passes, Charge dance (6 sources), headless Chromium, DPR 1, single latest captures, so rough: field
  compute 64² 0.07 ms, 512² 0.52 ms, 1024² 2.29 ms; marching squares 1024² 0.33 ms; render 0.66-0.72 ms. About
  2.2 ms per million evaluations for 6 sources.
- FPS read about 51 at every grid size: looks like a cap, so FPS says nothing here.
- Screen in headed Chromium: 2560×1440 CSS at DPR 2, about 14.7M device pixels. Rough full-window native cost
  about 32 ms for the field alone, over the 16.7 ms budget, before relief and bloom. Unmeasured; must be
  measured headed in the first slice.
- HDR: Chromium accepts `rgba16float` with extended tone mapping and display-p3 (configuration only). Firefox
  throws "Canvas texture format `rgba16float` is not yet supported" (bug 1834395). Headed Chromium on this
  screen reports `dynamic-range: high` false and `color-gamut: p3` false, so this display may not show HDR at
  all.
- Domain is 0-1, grids N×N, `fieldContourBudget` caps at 1024 per axis; worst-case 16 bytes × 2 segments per
  cell.
- Per-pixel analytic evaluation already exists for source-color and wave-phase views via the shared compiler.
- Contours in the current renderer use a hard `discard`; no MSAA found.
- Prototype runtime `support.js` loads React and Babel from unpkg. Palette thumbnails throw in
  `componentDidUpdate` (prev state undefined under the DC runtime); irrelevant to a port.
