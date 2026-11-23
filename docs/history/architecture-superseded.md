Historical since 2026-11-23. Provenance, not current status: text moved verbatim from
[architecture.md](../architecture.md) when it was rewritten to say what the code does. The project board owns
progress; the doc owns current rules.

# Architecture doc: superseded and historical text

## Transition-build plan and implementation checkpoint (Build and migration, Main integration implementation checkpoint)

The first working vertical covers a moving Gaussian/group and painted saddle, GPU heatmap/classic
contour/inspection, parameter edits, Pause/Step, per-frame Auto, a point probe, coalesced history, recipe
round-trip and isolated custom timeout recovery. It is a labeled transition build. Preserve the complete
current live entry until scalar functions, motion, Looks, color/phase diagnostics, preview, comparison and
interaction parity pass. Then integrate shape/warp/flow, evolving grids, complex/orbital fields, exploration
tools, dynamic scenes and final GUI refinement. Avoid two indefinitely maintained applications. The user
requires WebGPU for production: explain unsupported clients without a legacy fallback or legacy link, and
retire the legacy production runtime after feature migration. Archived standalone releases are retired; this
history does not require compatibility maintenance.

## Main integration implementation checkpoint

The first concrete `FieldSession` now executes the shared mixed program, resident painted/custom inputs,
queries, spatial state and Flow state. The main TSX mount uses a signal-based intent controller on this same
session; initial Step, live scalar-property edits, zoom and cell inspection execute together. This is an
implementation checkpoint, not the default-entry or full-parity milestone. The remaining integration and
implementation of the settled WebGPU-required client policy are tracked on the project board.

Canvas presentation textures are acquired immediately before synchronous submission, after asynchronous
private-frame preparation. Holding a canvas texture across that preparation can expire it. Numeric editors
retain only active drafts in local signals; accepted values are derived when no draft is active. Component
lifecycle cleanup remains separate from reactive state.

## Wrong premise note

The record's "Undo restores the bounds" was a wrong premise.

## Scalar-only adapter and GL preview deletion (Execution and failure boundaries)

The scalar-only WebGPU adapter/compiler and the older GL preview are deleted; the active mixed-field parity
tests retain all 23 native formulas and realistic wave-clock packing coverage. Shared numeric formulas remain
intact; historical release records remain while their standalone artifacts are retired.

## Superseded bullet (square view, N by N lattice)

- **Superseded:** the Painted/Living branch contract below and its experiment scopes, once paint becomes a
  layer: one scene, no experiments (fx-mmj). It still describes the code until then. The N by N analysis
  lattice is gone (fx-igw). The square view and zoom-at-least-1 are gone; the camera center stays within 64 of
  the origin (`model/view-transform.ts`).

## Opening paragraphs (V4 preview12 scope, deleted old runtime)

Accepted technical direction for integration; implementation and acceptance proceed in working slices. V4
preview12 was the last archived static checkpoint, retaining the complete explorer alongside a temporary GPU
migration preview with packed sparse GPU observations, adaptive gain controls, actual-lattice sample values,
scalar measurements, independent color bounds, cached Grid and seeded native Remix. Its archive files were
retired on 2026-11-03; this paragraph records historical scope only. The project board owns progress,
outstanding semantic choices and activation gates. [goals.md](goals.md) owns product scope;
[groups.md](groups.md) owns existing spatial/motion behavior; [layered-view.md](layered-view.md) owns the
layered view design (Look layers, quantities, stages).

Development is greenfield and evergreen on `app/main-*` and `runtime/field-*`. The old runtime (legacy main,
scalar/WebGL2 and the GPU preview, with their pages and tests) is deleted; git history keeps it. Shared
math/data it consumed lives in its proper owners. Archived build files are retired, while their historical
evidence remains.

## Offset rings cost measurements

Cost (Chromium, one Mac): the flood takes 3.4 to 3.8 ms at 2000 × 1000 cells in isolation and 0.06 to 0.1 ms
on Droplets' 64 × 64 grid in the app, where the contour pass is 0.02 ms; drawing added about 0.75 ms to the
art at 1400 × 900 on Droplets at 1× (1.06 to 1.8 ms, fx-3tr8l). Rings draw once per pixel after the
supersample average (fx-7jlla), so their cost no longer scales with supersampling; on the light test scene the
4 × 4 ring delta measured −0.4 to +0.4 ms (it was +1.8 ms per sample), and rings look slightly crisper than
the lines there.

## Frame-pacing measurement of Speed 100 (fx-os8a)

(measured, fx-os8a, in both browser projects on the droplets, flow-garden, nebula, whirlpool and waves scenes
at Speed 1, 30 and 100: frame intervals were the same at all three; Speed 100 owes 100 fixed steps a frame at
60 Hz, and the cap never bound, so a frame at the cap's 120 steps was not measured).

## Frame pacing at 4 and 16 views (fx-701)

Frame pacing (fx-701, headed, dev app, 1600 by 900 at DPR 2, Droplets, copies on one grid): at 4 views
Chromium holds its 120 Hz (rAF p95 9.9 ms, 120 FPS readout) and Firefox its 60 Hz (p95 17.0 ms, 60 FPS); at 16
views Chromium reads 104 FPS (rAF p95 16.7 ms, max 42 ms) and Firefox 50 FPS (p95 33.3 ms), with every view
presenting and 1.4 to 1.7 ms per update. Measured: rAF and the app's presented FPS readout; commit intervals
were not captured.

## slice.right/slice.up fold-on-load description

A recipe saved with `slice.right` and `slice.up` folds into the turn on load, exactly (`o' = Sᵀo`, `M' = M·S`
for `S = [right, up, right × up]`; aligned slices are bit-equal, oblique ones agree within f32 rounding).
