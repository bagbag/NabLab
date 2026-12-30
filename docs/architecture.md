# NabLab foundation

How the code is built: ownership, the field pipeline, execution, time, editing and recipes. It says what the
code does; work that does not exist yet is named by its board item, and design-stage claims by the item that
judges them. The project board owns progress and open choices. [goals.md](goals.md) owns product scope;
[groups.md](groups.md) owns existing spatial/motion behavior; [layered-view.md](layered-view.md) owns the
layered view design (Look layers, quantities, stages). Superseded designs and chronology:
[history/architecture-superseded.md](history/architecture-superseded.md).

The app lives in `app/main-*` and `runtime/field-*`. Shared math and data live in their owners.

## Rendering direction (Field Explorer v2)

User rulings of 2026-11-03 unless marked. Rulings as given:
[history/field-explorer-v2-rulings.md](history/field-explorer-v2-rulings.md). Design reviews:
[history/field-explorer-v2-renderer-review.md](history/field-explorer-v2-renderer-review.md).
<a id="rendering-direction"></a>The art pipeline is built and no person has judged it: it stands until the
user judges it by playing (fx-re4.15, judged under fx-re4.33). Pending sections name the item that judges
them: art evaluation, field contour lines, particles and view scale (fx-re4.33), the X-ray grid fade
(fx-re4.34), relief, bloom and dither (fx-re4.35), and HDR and P3 on real displays (fx-re4.39).

- **Separate art from analysis.** Art has its own field, so camera and DPR never change values or simulation.
  The analysis grid owns marching squares and inspection.
- <a id="probes"></a>**Probes and recording** evaluate the field directly at their point, so panning never
  disturbs a measurement and a probe works off-screen. They measure the exact field rather than what the grid
  sees (fx-re4.5). A probe may sit anywhere, also when typed in the panel (fx-hly). Inspected cells keep an
  absolute address.
- <a id="analysis-grid"></a>**Analysis grid.** Defined by a density, not a fixed N by N. Density n means a
  step of 1/n, so densities line up (fx-cgn), and sharing a computation across densities stays optional until
  measured. Cells sit at fixed world positions, so a cell's value never depends on the camera. By default its
  range follows the view, recomputing on pan and zoom (fx-re4.1, fx-cfie): a fixed grid shows its edge on any
  pan at zoom 1 and saves only about 1.2 ms while panning. A toggle in X-ray fixes the range to the area zoom
  1 shows in the current window, so resizing moves only where the grid ends, never a value (fx-re4.7). Past a
  budget of 2 million cells, cell size doubles in whole steps, keeping cells on the same world points (budget
  fx-re4.6, doubling fx-re4.2). The budget is a setting, default 2 million, capped by the device's buffer
  limits, and kept in this browser rather than the scene (fx-gzky1, fx-twqg9); when the grid coarsens, the
  drawn step shows beside Grid density ("drawn at 512"). Engine's Quality section sets it as "Analysis cells"
  (min 10,000, default 2 million, capped at the smaller of `maxBufferSize` and `maxStorageBufferBindingSize`
  over 32 bytes per cell; the device requests the adapter's own values for both, so the cap follows the
  adapter's limits, not WebGPU's defaults). The cap is per grid, but every grid's roots share one evaluator
  buffer, so near the cap several grids (views at different densities, Fix grid, a two-root view) can exceed
  the binding limit; that fails closed with a draw error and lowering the setting recovers (fx-6kkyv review).
  One number applied per grid, clamped in `clampDisplay` and by the session against the device cap
  (`maxAnalysisCells` capability). The session emits an `analysis-grid` event with each view's drawn density
  when any changes; the controller keeps it in `drawnSamples` and X-ray labels a view whose drawn density is
  below its Grid density. Value labels plan against the same budget. The cell count rounds away floating-point
  leftovers before its ceiling, so a pan never adds a column (fx-dbd7). Density and the toggle are per view
  (fx-n6c). The range is runtime state derived in the session, never saved; only density and mode
  (`fixedGrid: true`) persist. `model/analysis-lattice.ts` gives `{i0,j0,nx,ny,h}`, a node sits at world
  `((i0+x)h, (j0+y)h)`, and the session re-plans at the top of `draw()` when the view moves the range, without
  re-uploading inputs. The published descriptor is `{id,h}` and changes only with the density step. Cells are
  addressed by signed absolute index in the density's own step; a cell off the grid reads as off-screen.
  Statistics keep their own fixed 64 by 64 grid. Review:
  [addendum](history/field-explorer-v2-renderer-review.md).
- **One update path** (fx-3ol). A playing or edited view never waits on the GPU, because Firefox answers GPU
  completion on a fixed 100 ms timer. The CPU admits what it can know: document validity, compile and
  descriptor limits. Nothing checks numeric values (fx-i9w): a huge value simply renders, and Undo restores
  the picture. `valid` still marks where a field has no value (outside a painted frame, disabled, undefined
  phase). Heat commands and local Wave Restart reserve required resources before overwriting the accepted
  field. A recoverable refusal in that preflight preserves the accepted grid and its publication. Commands
  queue physical writes in place and draw straight to the canvas. Device loss follows the renderer's explicit
  recovery path. Paused inspection and probes may wait, since a person asked.
- **Statistics.** Auto and the histogram measure a fixed scene area on their own 64 by 64 grid (fx-6j4), so
  threshold and contours stay put under pan, zoom and resize. The coarse grid can read tiny peaks low, keeping
  the picture readable.
- **Wheel zoom.** The stage (`app/canvas-stage.tsx`) zooms about the cursor on wheel and trackpad pinch (ctrl
  plus wheel), factor `exp(-deltaY * 0.0015)` clamped to `viewZoomRange`. Panels sit beside the stage, so a
  wheel over them does nothing. Like the Zoom input it edits the camera only: no Undo step.
- **Tilt** (fx-780). `model/scene-relief.ts` lists the scenes that offer it and their exaggeration; everything
  else follows from `camera.tilt`, which is absent in the flat view, where no extra pass runs. A tilted frame
  draws the flat picture as always, into its own texture, then its field once more as a small map of heights
  (`art_height`, 641 points across, or the picture's own heights and walls, `stand` in
  `runtime/field-air.ts`), and `runtime/field-tilt.ts` lays the one on the other before bloom and encoding.
  The camera has no perspective, so `model/view-tilt.ts` maps both ways with the same map read back:
  `viewWorldToCss` puts markers and paths on the surface, `viewCssToWorld` finds the first point the pointer's
  ray meets. The map read back is a frame or so old while the scene plays, exact when it is paused. A drag
  moves on the level it was pressed at (`levelView`), so passing a rock does not throw what is held. In wave
  scenes a mark over a hollow stands at the level of rest, in the middle of its opening (`surfaceMark`). Four
  samples a pixel smooth the outlines; where the browser offers it their memory exists only during the pass.
  X-ray marks and arrows are drawn after encoding, flat on the window, so a tilted view leaves them out.
- **Scenes in the round.** With `camera.tilt.round` (`sceneRounds` in `model/scene-relief.ts`) the scene is
  drawn in three dimensions by its own pass and only takes turn and pitch from the tilt: no relief, no heights
  read back, the same size from every side, turning about a point `round` over the camera's place. A click
  carries the way to the eye (`eye` of a poke), and the simulation finds what its ray meets.
- **Electron clouds.** In the orbital scenes `camera.tilt.cloud` replaces the relief. The skin is the surface
  of equal density that holds the chosen share of the electron: `model/orbital-cloud.ts` weighs sample points
  of the sum of states and takes the level from them, every frame, since a sum changes shape.
  `fields/field-cloud.wgsl` walks each ray through the exact states (`complexComputeWgsl`, the same as the
  flat slice), at half the pixels on dense screens; the cut faces and their edges are worked out at full
  resolution. `runtime/field-cloud.ts` walks again only when the view or the states change. The orbitals must
  add up as amplitudes in one group without mirror lines (`cloudOrbitals`), else the button says why not.
- <a id="view"></a>**Zoom 1.** Scales the scene from the window's shorter side with extra field at the sides
  and no visible box (fx-re4.3). Zoom runs 0.25 to 32; zooming out stays, since panning reaches the same areas
  and removing it would save little (fx-rba). The controls float over the stage, and the scene stays clear of
  them: the view moves as little as it can from the window's middle, and shrinks only when the scene does not
  fit the free area. The shift lives in the view, so the saved camera carries no panel state. Mechanism: the
  stage observer measures how far the card, toolbar, strip and open panel reach into the stage
  (`ViewRaster.cover`), and the controller adds what the scene shows from its opening camera
  (`ViewRaster.frame`: its running grids, else the unit square). `createViewTransform` derives `center` and
  the scale from both, and the CPU transform, overlays, pointer input and the WGSL twin (`v_css`, `v_world`,
  via the packed uniform) all use them. Stills and exports build rasters without a cover and keep the
  window-centred framing.
- <a id="shell"></a>**Shell** (`fx-4ck`). `ExplorerShell` (`app/explorer-shell.tsx`) lays out the stage, the
  title and scene card at the left, the tools at the top, playback and the look layers at the bottom, and at
  the right a rail that opens one panel at a time ([gui-adoption.md](gui-adoption.md#desktop-stage)). Physics
  holds the scene list, seed, Mutate and recipes. A scene that one drives (the steam locomotive) hands it a
  `desk` in place of the card: all its controls and instruments along the bottom, the rest in the corners. The
  petrol engine, which is tall, has no card either and stands its controls and instruments at both sides of
  the picture. Objects holds the source list and its inspectors in every tool, plus scene symmetry, root
  Combine and member motion. Edit brings Objects forward. Look holds the subject and drawing controls
  ([layered-view.md](layered-view.md#look-panel)). Measure holds the X-ray overlay toggle, analysis, the
  threshold and its policy, field analytics, cell inspector and probes. Inspect brings Measure forward. Engine
  holds quality, display, playback settings and runtime diagnostics. The X-ray toggle (`xray?: true` on each
  view, saved with the recipe, fx-1js28) adds the real marching-squares line using the view's threshold
  quantity, which the threshold control and histogram also read. Ordinary contours keep their own source.
  X-ray also draws the analysis grid, point classes and values where the Look shows no Analysis layer
  (`drawnLook`), without writing to the Look, so switching it off brings back the picture from before. The
  Analysis layer keeps its own settings. Critical points (peaks, pits, saddles) are their own Analysis key
  (`criticalPoints` on the Analysis layer, absent is off), saved with the view's Look and independent of X-ray
  (fx-upe1i, fx-8ejbr). The Look tab's Analysis row names it Critical points and the lattice overlay pass
  draws it from the same analysis nodes as Point classes (`v_critical_class` in `field-webgpu-view.wgsl`,
  controls bit 15), after the prototype's rule: a node with any neighbour equal to it marks nothing, so flat
  plateaus and their rims stay clear; otherwise one beating all eight neighbours is a peak (filled triangle),
  below all eight a pit (outlined inverted triangle), and one whose neighbour ring alternates above and below
  four times or more a saddle (cross), all white on a 1 CSS px dark rim so they read on palettes that end in
  white. Edge nodes mark nothing. A compute pass (`field_view_classify`) classifies every node once into a u32
  class buffer, rebuilt on the contour pass's rules and kept only while the key is on (`classifyComputeCount`
  in the view stats); each overlay pixel reads the classes of the 3x3 nodes around its nearest, so a mark
  keeps its CSS size down to cells of about 6-7 CSS px (it sits up to half a cell from its node) and does not
  fade with cell size; the prototype's magnitude gates and 120-mark cap are not used. Phase singularities
  (fx-fctqv, ruling fx-j8o63) share the pass and the class buffer: their own Analysis key
  (`phaseSingularities` on the Analysis layer, absent is off, disabled off complex outputs by
  `accepts('phase-singularities')` in `model/quantity.ts`; controls bit 16). `field_view_classify` also
  writes, per cell whose lowest corner is the node, bit 22 (winding +) or 23 (winding −) of the node's class
  word when the cell's four native complex corners are valid and nonzero and their wrapped phase differences,
  taken in node order, sum to a nonzero multiple of 2π (`v_winding_bits`). The bits stay out of the kind field
  because a vortex is also a density pit, so both marks can sit on one node; the overlay draws a plus or minus
  (white on the dark rim, legend `singularityLegend` in `marker-key.tsx`) at the cell centre, so it is within
  one cell of the zero. + is phase growing from x toward y (clockwise on screen). The class word packs the
  stationary point of a 3x3 quadratic fit around the node, clamped to half a cell per axis, and the mark is
  drawn there, so it sits on its feature instead of up to half a cell off; every real mark stays, however
  faint (fx-uzz45); a mark is skipped when a same-kind neighbour's drawn point lies within 0.75 cell and has
  the smaller offset, so one feature fitted from two nodes draws once (fx-uhs5z). Field analytics
  (`app/xray-panels.tsx`) charts the 64-bin statistics histogram, captured with the controls on every copy, in
  log counts with the threshold marked (fx-6o0). <a id="contributions"></a>The Contributions panel (rulings of
  2026-11-07, fx-toqsa) beside the histogram splits the point probe's value, on the probe's own view, into one
  row per source in Sources order (none for a source a merge removed, as for a disabled one; Total is
  unaffected), read on the GPU by the code that draws the field (fx-cin9b). Through sum, mean and subtract
  groups the rows add up to a Total row read in the same dispatch (the probe value when paused; while playing
  the probe value holds and the Total moves), a Group offsets row holding what groups add as constants (hidden
  when it rounds to zero); a max, min, strongest, saturating-sum, product or rss group inside them is one row
  (fx-ole63). At a max, min, strongest, saturating-sum, product or rss root the rows are each source's own
  value through every group, captioned as not shares, the largest (max), smallest (min) or largest-magnitude
  (strongest) marked (fx-1t3dx, fx-7jh). Shape groups are such roots too: Union marks the deepest shape,
  Intersection the shallowest, Cut none (fx-ozvmh). The rows refresh every frame while the scene plays and the
  panel is visible; otherwise, they refresh on placement, edits and the Refresh readings action, like the
  probe value (fx-tbj1x). Rows and probe reads alternate turns, so a line re-queued every frame starves
  neither. The engine read: `prepareFieldDisplayWgsl` emits `contributions` (`fp_contributions`, compiled only
  into the query's `captureContributions`), a samples observe with `contributionsAt` carries
  `pointContributions` rows (terms, `groupOffsets`, `marked`). `ProbeCoordinator` asks it as its own read of
  the probe's view (`pointContributions`), when the Measure panel is open; it drops a reading whose probe
  moved or cleared meanwhile. An inactive tab is hidden, not unmounted, so property gestures and drafts
  survive. Every played frame commits, so `MainExplorer` reads `MainController.published` (what the field
  publishes, changing only with the scene) and never `committed`; the clock, FPS and detector readouts read
  `committed` in components of their own, and a hidden tab's readouts wait until it is shown. Choosing Edit or
  Inspect brings its tab forward. `MainExplorer` (`app/main-explorer.tsx`) composes it; each control has one
  owner file in `app/`: `tool-strip.tsx` (`ToolStrip`), `threshold-dock.tsx` (`ThresholdDock`,
  `DiagnosticsReadout`), `scene-look-controls.tsx`, `look-panel.tsx`, `motion-panel.tsx`, `field-panel.tsx`,
  with the shared form fields in `control-fields.tsx`, the intent contract and `panelModel` in
  `main-controls.ts`, the stage in `canvas-stage.tsx` (`CanvasStage`, gesture state in
  `spatial-canvas-gesture.ts`) and the Sources list in `sources.tsx`. Hotkeys (one table, `toolShortcuts`, and
  the listener, `useExplorerHotkeys`, in `app/explorer-hotkeys.ts`): H Hand, E Edit handles, I Inspect, P
  Probe, L Line, F full window on the first selected view, then each view in turn, Space Play/Pause,
  Ctrl/Cmd+Z and Shift+Ctrl/Cmd+Z undo and redo, Shift+1-9 and 1-9 snapshot slots (`app/snapshot-slots.tsx`:
  pin, tap to recall through `MainController.replace`, hold to peek at the pinned still). Pins publish the
  setup immediately and add the still only when the captured setup, pane and pin still match. The scene
  browser, pins, back slot and Morph compose the field and artwork in the post-submit capture. Scene pick,
  dice, Reset, recipe open, link load and slot recall all pass `MainController.queueReplacement` (fx-ntrs3).
  The first pending request captures the outgoing panes before the layout changes. Later pending requests
  share that departure. Slot 0 receives the departed setup after a successful replacement. The overlay eases
  out from the new scene's first frame. Startup replaces through the session directly and never dissolves;
  Morph time 0 switches at once. Beneath the dissolve a glide runs (fx-kngk2; rulings fx-a5grw, fx-54phg):
  `planMorph` (`model/scene-morph.ts`, pure) pairs objects of the same formula in order across any two setups,
  as the prototype's `stepMorph` does (same kind and producer kind, the shape for shapes, the formula for
  influences, the solver for grids; tree order within each; ids and parents play no part, since catalogue
  scenes share ids; a source a merge removed is skipped), and returns `step(e)`, the patch for the target
  document. Eased: frame x, y, size and rotation, scalar gain, offset and softness, scalar group gain and
  offset, and the camera; seeds, counts, integers, Look and threshold switch under the dissolve, and unpaired
  objects too. At acceptance the controller applies `step(0)` (paired objects where they showed, the poses
  read at request time), then `runFade`'s frames apply `step(ease)` as one coalescing `'preserve'` edit (no
  history) plus the camera; the scene clock does not advance meanwhile (`frame` and Step skip it), so the new
  setup plays from time 0 after. Every grid restarts at the landing: one that travels fills its new cells from
  what it starts from (a gas from its two sides), which travels too. `document.value` and the camera are
  intermediates until the end; `finishGlide` lands the target at once (queues `step(1)`, drops the overlay,
  sets Auto snap) at the chokepoints `edit` (not `'preserve'` edits) and a drain error (Undo and Redo cannot
  run mid-glide: a replacement clears the history); `snapshotForRecipe` (save, link, pin, slot 0) returns the
  target document and camera without finishing; a successful replacement drops the glide (`endFade`) and
  captures what is showing then, while a final refused replacement restores the eligible accepted workspace
  before landing the accepted target. A newer workspace revision keeps its current camera. Slot 0 is the back
  slot (fx-d18eq): `queueReplacement` captures the setup it leaves, with a still, when no replacement is
  outstanding (a later one would capture a target never shown); once a replacement is accepted
  `MainController.onLeave` hands it to the explorer, which pins it in slot 0, and a rejected one pins nothing,
  so 0 returns to the setup left; the recall of 0 is itself a replacement, so it refills 0 with the setup it
  leaves and 0 swaps back. Slot 0 cannot be pinned. The hotkeys ignore key repeats and typing fields (text and
  number inputs, selects, textareas); Space also yields to a focused button, tab or checkbox. A tool hotkey
  always switches tabs; if that hides the focused control, focus moves to the new tab's button. The toast
  (`useToast`) names Play/Pause, resets, scene loads and Undo/Redo. A control for an engine that does not
  exist is absent, not disabled.

  Drop (`T`) sends runtime-only input to a directly shown Wave value, Water Surface/Depth, Crystal atoms,
  Cahn–Hilliard Composition, or Lenia Occupancy. Enter on a focused eligible pane acts at its visible center.
  Scene loads select Hand. Drop changes no recipe, source count or history.

- **One art field:** direct fragment evaluation, for every Look that draws through art. Scaled art, the Detail
  setting and Auto scale were built or planned and the user retired them on the evidence, with the planned
  Grid mode (`fx-re4.27`, 2026-11-04): at 4K, Scaled at 50% was slower than Direct in 22 of 23 shipped scenes,
  1.8 to 2.7 ms against 1.0 to 3.0, because rebuilding the picture costs about 1.8 ms at any scale. One Mac;
  no weak GPU was measured, and no fallback remains for a machine too slow for Direct. The code stays in
  history (`f2278bb`).
- <a id="moire"></a>**Moire** (fx-72sbx). Fade unresolved is on by default and can be turned off: where waves
  or phase turn faster than about half a pixel, the colour fades to its local mean. It is a picture choice and
  saves with the Look of each view (`fadeUnresolved`, absent means on); its control sits under Field › More.
  The turn comes from each native wave's formula and affine frame, since sampled slopes alias exactly where
  moire beats (`nativeWaveSwing` in `runtime/field-wgsl.ts`, `art_resolved` in field-art.wgsl). Wave phase and
  Source colors damp each wave's phasor or contribution. Color heatmap, relief and slope direction read
  `fp_art_filtered`, the art evaluation with each wave leaf's swing faded before the reducers combine leaves
  (fx-6jk7g). That is the exact local mean under sum, mean and subtract groups; under max, min, strongest,
  saturating sum, product and rss it combines each wave's own mean, an approximation that still stops the
  beating; lines and the threshold fill keep the raw value. Slope direction (Color only) and relief also fade
  by the share of the slope the fade keeps, since they show any steep slope about alike (as Wave phase
  validity fades by its resolved share). It costs a second evaluation per sample, only where a wave leaf
  exists and a colour reads it (at 4K, 1.3 to 1.6 times the heatmap art). Supersampling Off, 2x2 or 4x4 sits
  on top, each sample fading only detail finer than its own footprint; it loops the art fragment over the
  samples, costs 4 or 16 times the art and is kept in this browser (`DisplaySettings.supersampling`, the
  Quality section's Supersampling select; fx-twqg9).
- <a id="quality"></a>**Quality section** (fx-399pk). One section lists the scene and browser quality
  settings: exact-view Detail, supersampling, analysis budget, grid time step, fluid pressure sweeps, Poisson
  CG iterations (fx-tcgex), edge band width, the wave grid's mean-square averaging time (fx-sbh5s) and the
  motion slice rate ([One scene clock](#scene-clock), fx-7brc2); pressure sweeps (Fast 3, Default 4, Accurate
  12, with the fluid time step 3, 2, 1). The section sits in Engine beside Display. Fast, Default and Accurate
  set them together. Default uses each setting's own default. Scene values go to every grid and emitter and
  the scene's slice rate in one Undo step. Browser settings are global. The preset label marks edited values,
  lists the differences and offers a reset to reapply the named preset. Output settings may join it (fx-hp0,
  deferred). Settings that change the numbers or the picture save with the scene; the analysis budget and
  supersampling only bound this machine's spending and stay in this browser beside the display settings
  (fx-twqg9, [Output](#output)). `model/quality.ts` holds the one table of Fast, Default and Accurate values
  (Default reads each owner's default). `app/quality-panel.tsx` applies grid and emitter values with
  `replace-grid` and `replace-complex-producer`, and the budget and supersampling through `setDisplay`. A
  preset's budget is clamped to the device cap before comparison. Undo restores scene values. Preset values
  are listed in README Layers and inspection.
- **Offset rings** (fx-is91u, fx-3tr8l). A Look option (Look tab, Contours row: Offset rings, with spacing in
  world units, count, width and glow; the Contours layer's `rings`) draws rings and glows at whole multiples
  of a world spacing from the Threshold outline, on both sides, in the threshold line's colour. Under Field
  contours, a single exact native Shape on the Lines quantity can measure this distance directly (fx-ry1qw).
  The shader reads the accepted world frame and GPU-effective contour threshold. The selected level shifts the
  circle or capsule radius, rounds an outward box, or forms a sharp inset rectangle inside a box. A level with
  no remaining interior draws no rings. No contour extraction or flood is needed for these rings. X-ray can
  still request its own contour geometry.

  All other rings, including Marching squares and warped or composed shapes, use jump flooding over the
  analysis grid's cells (`runtime/offset-rings.ts`; halving jumps then one more 1, 12 passes at 2000 × 1000
  cells) leaves each cell the index of its nearest segment from the contour pass, not a distance texture, so
  art measures the exact distance to that segment per pixel, looking at the 3 × 3 cells around it. A saddle's
  two segments are written together by one contour invocation, so a seed stands for both. While rings are on,
  the contour pass runs in either contour mode, and the flood reruns only when it does (the outline moved).
  Rings are exact within a cell of the outline and up to 0.022 cells off farther inside the grid (jump
  flooding settles on a neighbouring segment), which is sub-pixel and meets "match the drawn line exactly",
  the line itself being exact (lead ruling); past the grid the edge cells answer, up to 0.32 cells off, and
  outlines beyond the grid are missed. Under Field contours the drawn line is per pixel, so rings match it
  within a cell. The spacing slider is logarithmic, so the 0.03 default sits mid-track. The device requests
  the adapter's `maxStorageBuffersPerShaderStage`, since art's fragment stage binds all 8 default storage
  buffers. Pixels beyond the last ring skip the 3 × 3 search. Firefox withholds GPU timestamps, so it has no
  figure. Value over slope is not used, being off by 109% one blob width out.

- **Art contours** are user-selectable: Field contours (derived per pixel, the default) or antialiased
  Marching squares, which draws from the analysis grid over every art Look. The mode governs every contour
  (fx-roy6, fx-wz2y): the threshold line's segments come from the contour compute pass, while art draws the
  level lines and Solid shading's fill per pixel from the cells around the pixel. `ms_cell` in
  `fields/marching-squares.wgsl` owns the corners and saddle rule for all three, and `ms_high_distance` beside
  it the filled side of a cell. The saddle rule is the output's Ambiguous cells setting: Center value (the
  default), Connect high or Connect low, plus the asymptotic decider, which connects high corners when the
  bilinear saddle value reaches the level (fx-0wfne; ties connect high). Level lines keep their placement and
  styles; each pixel takes the nearest segment among every level crossing the four cells around its nearest
  node, since on a coarse grid a segment can lie far from where the pixel's own value would put it. Crowding
  fades them by the cell's slope; the field lines' crossing gate and slope-floor fade do not apply. Outside
  the analysis grid there are no cells, so Marching squares draws neither fill nor lines there. It belongs to
  a scalar view and saves with the recipe, because it is a choice about the picture rather than about this
  machine (fx-7h8). The control lives in the Engine section of X-ray, one Contours select for the selected
  views (`app/split-view.tsx`). X-ray always shows real marching squares.
- **Art evaluation** (pending: fx-re4.33). `fp_art` in `runtime/field-wgsl.ts` is a value-only emission beside
  `fp_display`: no leaf writes, and it returns the root value as is. `fields/field-art.wgsl` holds the shared
  sample and shade path in `field_art_fragment`, composed with `art_value(pixel)` and `art_center(pixel)` over
  device pixels, returning components and validity. Slope is always the fine derivative of the projected
  value, taken at the top level of the entry before any return, and is unknown where validity changes within
  the pixel quad. Source colors and Wave phase use the art fragment and keep per-leaf evaluation. Vector and
  complex roots draw through it too, with lines reading the numeric projection; scalar Direction takes its
  gradient from the fine slope. The session builds this display for every root and a view request requires it,
  so art is the only shading path.
- **Field contour lines** (pending: fx-re4.33). Coverage comes from the distance estimate `|v - L| / |slope|`.
  A line draws only if slope is known and the level lies between two valid samples of `art_value` taken along
  the gradient, at the line half width plus 1.5 device pixels either side, so a slope floor alone never
  decides. The threshold fill's soft edge obeys the same check; without a real crossing, a pixel takes the
  hard value test. Level lines are placed in closed form from the colour range, with no level arrays
  (fx-qt5d): From threshold (default) at whole multiples of a gap, colour range span / (levels + 1), counted
  out from the effective threshold; Logarithmic at 0.8 of each side's extreme, then halving, with the count
  split between the sides of zero present. No level lies within half its gap of the threshold, which its line
  owns. Look settings `levelSpacing` and `levelStyle` (absent means the default) pick the rule and the look:
  Even contrast (white, opacity from the field colour's luminance), Strength by size or Thicker toward the
  centre (opacity and width by the level against its side's extreme). Where the heatmap paints the levels' own
  quantity the lines stay white (`coloredLevelsApply`), since a palette colour would match the field beneath
  (fx-o5ye); levels on another quantity take their own scale (fx-zmegu). Lines fade where level spacing nears
  line width. Glow for both contour modes comes from bloom of line emission (fx-re4.14): per-line glow
  brightens with grid density, bloom's does not. Lines also fade as the slope nears the Float32 floor, so a
  field that runs out of range far from its sources ends a line softly. Marching squares ends alike: `ms_cell`
  emits nothing where every corner is within 1e-30 of the level, so underflowed zeros beside tiny values draw
  no ring, while a real crossing still does.
- <a id="render-stage-owners"></a>**Render stage owners** (pending: fx-re4.33; the grid fade, fx-re4.34).
  X-ray grid lines and sample points are a separate overlay pipeline; `field_view_overlay_fragment` fades
  lines out between 12 and 4 px per cell; points are 0.12 of the cell (1.2 to 6 CSS px) and fade over the same
  span, so a dense grid never covers the field (values kept, fx-3hf; judged under fx-re4.34). Compiled art
  variants live in a small bounded map per renderer. One private frame per renderer serves every non-native
  draw. `runtime/field-compose.ts` owns one float16 frame and one bloom chain per renderer and encodes into
  the canvas frame in the same submission as the draw (fx-nvr), with dither (the canvas format and capability
  message: [Output](#output)). Art and Marching squares write linear; X-ray overlays and arrows draw over the
  encoded frame, so they neither glow nor take the bloom. [Caustics](#caustics) is its own pass in
  `field-webgpu-view.ts` after art, additive into the same linear frame (before bloom). Gradient and velocity
  arrows sit on world positions, absolute multiples of a world stride chosen to keep today's on-screen
  spacing, so they pan with the field (fx-ppm2, fx-xm88: the stride is a whole number of 1/256 world units,
  `fields/field-webgpu-flow.wgsl`).
- <a id="relief-and-bloom"></a>**Relief and bloom** (pending: fx-re4.35). Both are optional Look booleans,
  absent means off, Bloom's settings are per view in the Look and presets set them: line strength, field
  strength, threshold, spread, tint and level ring strength (fx-re4.14, fx-urk4). Bloom starts at the user's
  sheet picks, 2 / 0.05 / 0.3 / 20 (fx-ykwm), and the user judges them under fx-re4.35. Scenes that turn bloom
  on without values, Charge dance included, show these defaults (fx-zx8j0). A save stores only the Look values
  that were set, so a later default change shows in saved files (fx-cunq0). Relief multiplies color in
  `field_art_fragment` by the angle between the surface and a light at the upper left (shade 0.35 to 1.5, not
  squared, so steep fields change smoothly around a disc), the surface height being the value over the color
  range times the Look's `reliefStrength` (0 to 2, absent 0.25), so neither zoom nor field scale moves it;
  `reliefApplies` limits it to Color heatmap, Smoke and Source colors, where color reads as height. Smoke and
  Fire read the value as an amount from 0 to the top of the color range, and 0 and below as clear air: smoke
  covers the backdrop by an exponential of it, with relief lighting the smoke alone, and fire adds a red to
  pale yellow ramp. Schlieren reads the value as warmth and shows its slope across a knife edge, or by a wheel
  of colors (docs/field-experiments.md, Seeing warm air). Water reads the value as the share of water in a
  cell, its surface at 0.5, and shades depth and foam where the subject is a Splashing water grid, and oil or
  lamp wax where it is a Two liquids grid. Choosing Fire turns on the Warm relief bloom where Bloom is off.
  Bloom reads scene alpha as line emission, set by field lines and Marching squares alike, and adds a share of
  bright color only, since a lift of dark color in linear shows as a veil. Its chain is half resolution with a
  level count from the Bloom spread setting in CSS px (default 20), so the size holds at any device pixel
  ratio. Compose screens it over the scene, which cannot pass 1, so there is no tone map and color bloom does
  not reach stays exact. Source flow stays the only art preset with particles until the full preset pass
  (fx-sbkz), with bloom line 2, field 0.05, threshold 0.3, spread 20 (fx-b3j2).
- <a id="caustics"></a>**Caustics** (fx-rh944, ruling fx-xiw14; checked in Chromium). An optional Look layer
  on scalar outputs (`accepts('caustics', …)` in `looks.ts`; a wrapped phase has no height): `caustics`,
  `causticDepth` (floor depth below height 0, world units, 0.01 to 1, default 0.1), `causticIndex` (1.05 to
  2.5, default 1.33) and `causticStrength` (0 to 2, default 0.15). The shown value is a water surface height
  in world units: a cubic B-spline through the analysis nodes. Vertical rays on a lattice of about 256 columns
  over it, whatever the analysis density, each refract once, air to the medium (Snell, n_air/n), to where they
  meet the floor. `runtime/field-caustics.ts` draws one beam per ray (`fields/field-caustics.wgsl`) in its own
  pass after art, additively into the linear scene frame (`view.caustics.<surface>` in the GPU timings), so
  the light bends nothing, takes bloom, and is built on the first frame that asks. A beam is a soft patch, a
  quadratic B-spline over three ray spacings, stretched as the refraction stretches its cell; its light is
  strength times the cell's original over its refracted area. The patches of a flat surface sum to an even
  floor, so no facets or seams show. A beam focused below a device pixel would fall between pixel centres and
  speckle, so its narrow axis is held at one pixel per spacing (never past its original) and spreads the same
  light over that area: a point focus stays a bright point and total light is conserved. One surface refracts,
  so a spherical bump of radius R focuses at n R / (n - 1) under its apex, not the thin lens's R / (n - 1)
  (measured, `field-caustics.test.ts`).
- **View scale** (pending: fx-re4.33). One uniform `pixelsPerWorld` from the view model; no consumer computes
  a per-axis scale. Gradient arrow counts fit a budget instead of failing on large windows. Arrows cover the
  analysis grid, so they reach the window edges when the grid follows the view.
- <a id="measuring-frame-time"></a>**Measuring frame time.** (Rulings of 2026-11-06, fx-6b9b, with the
  [frame loop](#frame-loop).) FPS counts frames drawn over the last 2 seconds, one decimal, and reads idle
  after 2 seconds without a draw; ms/update averages the updates in that window and keeps its last value while
  idle (fx-5b7h); X-ray's update stage rows and Total average the same window, always on, a stage that did not
  run in an update counting 0, so a row reads per-update cost (fx-3auc); X-ray's Render row, under the heading
  Frame, is the latest drawn frame's draw time. Smoothness passes on frames drawn at the display rate, read at
  full window; heavy Looks that can't hold it there are reported, not failed (fx-wsrh). Every frame advances
  the simulation by its elapsed time, so playing draws at the display rate at any speed up to 100 (fx-os8a)
  Load, Chromium only: the p95 interval between `onSubmittedWorkDone` resolutions at or under 18 ms, plus GPU
  timestamp spans for headroom. In Firefox even an empty submit reads about 100 ms and pass timestamps are
  unreliable (small passes read zero, values arrive a submission late on a neighbouring pass, render spans
  don't follow the work): Firefox requests no timestamps (fx-4sy) and presented frames are its only measure.
  Firefox 160 behaves the same (fx-6i5.13); a later one gets rechecked (fx-6i5.14). The context reports why
  timing is off (`timestampsWithheld`: Firefox's are unreliable, else the adapter lacks `timestamp-query`),
  and X-ray says which: 'GPU timestamps unreliable in Firefox (zeros, stale or neighbouring values), so none
  are shown', or 'GPU timestamps unavailable here' (fx-tiv0). X-ray heads Total and the update stages 'Update
  time' and Render 'Frame' (fx-3qpd). CPU stage times rest on `performance.now()`, which the dev and preview
  servers sharpen by cross-origin isolation (Firefox 1 ms to 0.02 ms, Chromium 0.1 ms to 0.005 ms); a host
  without those headers falls back to the coarse clock. Firefox frame timing is read by hand, never through
  Playwright: driven by it the frame callback read 60 Hz and Vortex flipped between 40 and 60 FPS, while run
  by hand it read 120 Hz and held 60 (fx-c9ab). The flip was the tick counter landing 0, 2, 1 ticks per frame
  on a 60 Hz clock; `takeFixedSteps` (`runtime/fixed-steps.ts`) counts a step falling due within 0.05 of a
  frame on that frame, and particles and recording use it. The pref `layout.frame_rate: 120` runs Playwright's
  Firefox at 120 Hz on a timer, not the display's clock, with 60 pointer moves a second against 30 by default.
  Images stay automated.
- **Particles** (pending: fx-re4.33). `runtime/field-particles.ts` owns the particles of a renderer as view
  state: not saved, no undo, and no GPU readback, so frames never wait. Their settings are the
  [ribbon](#ribbons) Look settings; the values below are the defaults. A compute pass steps them at a fixed
  rate of simulation time, so trail length follows neither frame rate nor load, and a pause stops them. Its
  follow snippet decides the motion, which `field-particles-step.wgsl` integrates by RK4 (see
  [ribbons](#ribbons)) except for fall. On a scalar (`field-particles-gradient.wgsl`) it samples the art
  program at four offsets from one call site and moves up the gradient at an even speed; step length and probe
  distance divide by camera zoom, so trails look the same at every zoom; fall ([ribbons](#ribbons)) reads the
  same four samples as a force instead. On a Flow's velocity (`field-particles-velocity.wgsl`, fx-pcu.1) it
  reads the velocity from the art program once per RK4 stage and moves by it times the 1/60 s slice: true
  speed in world units, which zoom leaves alone, so trails lengthen on screen as you zoom in; their stall fade
  compares the step with a fixed world length (0.0065, a zoom-1 gradient step) instead of a zoomed one. They
  spawn, and are killed, in the visible world rectangle grown by 24% on each half extent (1.54 times the area,
  hence 1400 to keep the on-screen density of 900), so trails enter from past the edge. A point's `w` is 0
  unset, 1 start of a path, 1 + age after; a ribbon segment's alpha is scaled by
  `min(1, CSS length / nominal CSS step)`, so stalled particles fade, and by `min(1, age / 12)` of its newer
  point, so births fade in. Trails are world-space ribbons from a ring of 40 points, so they stay on their
  path through pan and zoom; feedback raster was not built, at 236 MB per surface. Ribbons draw in the scene
  frame and write their glow as emission (blend constant alpha, default 0, which only covers), so without glow
  bloom sees only their brightness. Velocity ribbons have no sign and take the cool tint. Slope swirl defaults
  to the prototype's setting of 0.8, a turn of `atan(0.8)`; plain presets set none. Vortex leaves add their
  own swirl to the step.
- <a id="ribbons"></a>**Ribbons** (rulings of 2026-11-05). Ribbons replace dot tracers on flows (fx-e1h,
  fx-pcu.1), at true speed across the window. Follow, speed, count, tail, width, opacity, lifetime, colour,
  glow and swirl are optional Look settings (`ribbon*` keys, so each view has its own, fx-3ti), which presets
  and scenes can set, absent meaning the defaults `ribbonLook` in `looks.ts` fills in (fx-w48, fx-ktv). Follow
  is even speed (one pace on screen, slowing on flat slopes as before) or true speed (a Flow's velocity over a
  1/60 s slice, or on a slope a pace growing with the slope past the even cap); true on flows and even on
  slopes by default. A Flow also offers true speed up to a limit: the even pace times √(s·v/(1 + s·v)) with
  `ribbonStrength` s, so a flux with a steep peak shows its weak parts too. Under s·v 0.1 it fades out and
  under 0.01 there is no ribbon, so weak flow gathers in no bright ring and rest stays empty. Heat flow uses
  it, with s from the scene's temperature span. Every non-fall step on flows and slopes alike is classic RK4
  over the same fixed step, taken 60 times a second (a Flow's 1/60 s slice; on a slope a world length) (the
  fx-pcu.4 stepper). The first read is the one the step already makes, the other three run in one
  `particle_advance` loop, so the step has two `particle_motion` call sites (cold compile +9 to +98 ms in
  Chromium, ribbon-heavy-spike). A later stage leaving the valid field falls back to the simple step, so a
  path ends at an edge or wall as before. Vortex cores stay filled and contour-following ribbons stay on their
  level lines, where the simple step drifted about 30% a second at r = 0.05; `field-particles-drift.test.ts`
  holds the median under 0.002% a second (measured at most 0.0002%). Births, kills, the ring and the stall and
  age fades are unchanged, the stall fade reading the step actually taken. Fall keeps its own step. Speed
  multiplies the step and its stall-fade length, so it changes pace, not brightness. Count (1400) and tail (40
  points) size the ring, and a new one starts the ribbons over; a tail fades as far over its length as 0.915
  per point does over 40, smoothly along the trail by per-pixel age, not in flat per-step bands (fx-m4ha5).
  Lifetime (0.2–30 s, default 8/3 s) is the longest life, lives spreading from 50/160 of it, and caps the step
  backlog. Width is in CSS px (1), opacity 0.6. Colour is field sign (warm and cool; flows cool), the
  prototype's five speed bands of a quarter step each, or one colour. Glow (0 to 1, default 0) is the emission
  ribbons give bloom, so the control waits for Bloom. Swirl is an angle up to 90°, 38.7° on slopes and 0 on
  flows by default, and turns velocity too; plain presets (every group but Art) set it to 0, so their ribbons
  follow the field exactly (fx-ktv), while Art presets and scene-recommended Looks keep the default. Controls
  sit in the Look tab's Ribbons row. The start setting (`ribbonStart`) offers random (default), sources, point
  and line (fx-cik). The point and line are Look settings too (`ribbonPoint`, `ribbonLine`, world positions
  per view, defaulting to the probes' start `[0.5, 0.5]` and `[0, 0.5]` to `[1, 0.5]`), so a preset, scene or
  recipe can carry them and undo covers placing them; a Look moved to another scene keeps its positions. The
  Ribbon point (R) and Ribbon line (N) tools sit in the tool strip beside the probes and are available while
  the view's ribbons draw (Particles on, a scalar or Flow output): a click sets `ribbonStart` and the position
  through the ordinary `look-settings` intent on the view clicked, the line taking two clicks. Sources are the
  enabled sources under the living root at their current poses (the markers' set; `enabledSourceStates`,
  passed in the view request), however many, and ribbons follow them as they move; a scene without sources
  resolves Sources to random in `ribbonLook`. Births at a source or the point sit on a ring of 0.5 to 1 times
  0.02 world units (divided by zoom), whose hole keeps them off a peak or well where a slope has none to
  follow; births on a line fall uniformly along it. Fall Looks can opt into source-frame ring births with
  `sourceRing: { inner, outer }` world radii. This keeps sources on the legacy small ring unless opted in,
  then adds the selected source's live world velocity (including moving parent groups) to its beam or orbit
  birth; that makes a ring ride its core. Source-frame births spread uniformly between the two radii and
  inherit the source velocity even with no beam or orbit birth. Saved Looks without `sourceRing` retain their
  prior birth positions and velocities.

  A held source contributes no velocity of its own, even before the next motion slice. Release gives new
  births the running velocity again.

  Smoke lines (the follow `smoke`, for Flows) are streaklines instead of paths: the line is a rake of `count`
  holes, each ribbon joins the puffs its hole has let go, and every puff rides the flow every frame
  (`field-particles-smoke-step.wgsl`), so a line rolls up in a vortex. Lifetime is how long a puff lives. A
  line thins as the flow stretches it.

  Only births move: ribbons already alive finish their lives before a new start shows fully. Follow's fall
  value (fx-raku, fx-pj263): ribbons keep a velocity, start at rest and accelerate down the slope by strength
  (`ribbonStrength`, default 1, 0.01 to 100 on a log slider) times the field's raw world gradient, the field
  read as a potential, so they gather in its lows: a mass well's −m/r pulls them in, a positive peak pushes
  them off. Colour range, zoom, the even cap, swirl and vortex leaves leave the force alone, since a turned or
  added force would not keep an orbit's energy; the swirl control is disabled under fall. Speed is too:
  `ribbonLook` resolves it to 1, so falling ribbons advance the scene's time as fx-yino requires, and their
  fade and colour unit stay put. Each fixed 1/60 s step is kick-drift-kick, symplectic, with the velocity
  synchronised at the step's end, split into n = ceil(step · sqrt(Strength · λ) / 0.05) substeps (at most 16),
  λ the largest eigenvalue magnitude of the field's Hessian. The count is chosen at the step's start from six
  reads inside `particle_motion` under fall (the four gradient reads, the centre, and (+p, +p) for a one-sided
  Hxy), so any field works and the GPU needs no well positions. Hxx and Hyy alone would see half a well's pull
  on a diagonal approach and fling those ribbons out. Each substep's read goes through the step's first
  `particle_motion` call site, which sits in the substep loop; the closing read of one step is carried as the
  next step's first. The step therefore keeps its two call sites, and its cold compile changed by −122 to +6
  ms in Chromium and +11 to +17 ms in Firefox. Tests: a ribbon falling from rest 0.2 from a unit mass well
  with a 0.04 core swings through the core within 0.04% of the well depth, along an axis and diagonally, where
  the fixed step read 8%. Across swings through two Gaussian wells the error is within 0.33%, measured with a
  5-point velocity. The velocity rides in the life buffer. Flows offer no fall, having no slope, and a Look
  carrying fall follows truly on one. Gravity scenes set the strength that matches the masses' pull
  (fx-dus9t). A fall Look's optional `ribbonBirth` (absent or `none`: at rest, so a saved Look has no birth
  velocity) gives births a velocity, set at a ribbon's first step, which reads the birth point itself. `beam`
  has a direction (radians, counter-clockwise on screen, so 90° points up) and a speed in world units per
  scene second. `orbit` has a sense (1 turns counter-clockwise on screen, -1 clockwise) and starts at sense ·
  sqrt(Strength) · |g| / sqrt(Htt) along the tangent t, g the raw world gradient, Htt = tᵀHt: for a central
  potential Φ'/r, so the circular speed sqrt(r · Strength · Φ') with no well positions; it rests where Htt <=
  0 or the slope is flat. The orbit birth's first step takes one extra read at (−p, −p) beyond fall's six, so
  Hxy is central (worst error 0.12% in speed at r = 0.1 on a mass well; the one-sided Hxy of the six reads was
  3.2% on a diagonal); the substep count still comes from the six-read criterion. Births on a line or point
  keep their placement. The Birth control sits under Ribbon follow = Fall; a Flow offers none. The
  near-circular moving-core CPU twin stays below 0.1 eccentricity for one orbit at 0.14 world/s source speed;
  Two galaxies uses these births for its encounter rings (fx-a0u4b, fx-qab94).
  <a id="object-trails"></a>**Object trails** (fx-q3fkz). The Trails layer uses the accepted world positions
  of moving sources, including motion inherited through groups. It shares the world-space path overlay with
  orbit guides. Each view owns trail length in scene seconds, width in CSS pixels, opacity and an optional
  uniform colour. Trails default to the accepted source colour, including edits made while paused. Hiding the
  layer while paused keeps its paths. Advancing with no visible Trails, restarting, looping or loading a scene
  clears them. A body absorbed in a merge stops adding samples and its retained path fades. At high slice
  rates, history samples real slice poses at a stride to retain at most 8,192 points per source. Rendering
  uses at most 1,024 points per source. Ribbons can follow the velocity of a Flow sum (fx-rfu9).

- <a id="comparison"></a>**Comparison.** Rulings of 2026-11-05 (fx-3ti, fx-701): any number of views, no fixed
  limit, in a near-square grid, one canvas per view, with the page owning layout, clicks and labels (fx-46o,
  fx-6h9). A selector has one entry per view plus All (A, B, C, D, All, letters continuing past D), and F
  cycles the views (fx-7h8, fx-46o); Ctrl- or Shift-click selects several views, an edit then reaching those,
  and All selects every view (fx-2i5be). With All or several selected, a control shows the first selected view
  it applies to. Each view has full control: everything in Look, contour mode, output shown, ribbon settings,
  threshold, range mode, density, Fix grid and X-ray (fx-ags, fx-7h8, fx-n6c, fx-1js28). Scene, sources, time
  and camera stay shared. Add view copies the selected view's settings exactly. The comparison pair menu sets
  distinct settings deliberately. Removing a view discards its settings. Views with the same grid share one
  computation, and different thresholds need no extra field work; different densities compute once per
  distinct grid.

  <a id="desktop-wipe"></a>**Desktop Wipe design target** (D3, H1 step 8).

  - Grid and Full keep their existing actions. W toggles between Grid and Wipe with exactly two views. F from
    Wipe opens the first selected view full-window and then cycles as usual. View IDs anchor the panes and the
    visible order supplies their letters. The layout and divider stay in `useViewLayout` as explorer state.
    The same view pair keeps its divider position while switching layouts. A new pair starts at the midpoint.
    Add, Remove, accepted carried-view loads, recipes and slots start in Grid.
  - Wipe keeps both existing canvases full-size and uses the shared camera and equal raster geometry.
    Complementary horizontal clips on the view cells reveal their contents, including artwork and overlays.
    The divider uses the visible stage width between the floating controls, and the whole stage in Zen.
    Dragging changes the seam while canvas bounds, view identities and world coordinates stay fixed. The seam
    reaches both edges. A reachable handle owns its pointer while dragging and exposes arrow keys, Home and
    End through a horizontal slider. At an edge, the hidden side leaves hit testing and sequential focus.
    Close any open popover on that side. Focus returns to the handle if a layout change covers its current
    target. The handle stays reachable. The exposed pane fills the host at an endpoint.
  - A fresh press targets the exposed pane. Existing pointer capture keeps the starting pane through mouse up,
    cancel or loss, including when the pointer crosses the seam. The selected tool keeps its pane-local
    behavior. Enter still touches the centre of the focused view. If that point is beyond the divider, give
    feedback for the same Drop and preserve its world position. Move screen-space controls and the cursor
    badge into the exposed area where they fit. A fully clipped control leaves the tab order, and a held
    gesture keeps its owner until release. The cursor badge identifies the exposed pane even when field
    readings are off and drops stale readings as the seam passes it. Canvas tags use the same selection action
    and modifiers as view chips. Drawer selection stays independent of which side receives a tool.
  - Each visible view uses its own existing legend model and identifies its scales by letter. Range and
    palette edits go to the view named on the legend. Opening its settings in Look selects that view first.
  - Freeze outgoing pane IDs and clip geometry when the first scene replacement starts. The existing
    post-submit capture applies these clips to both the WebGPU pixels and each pane's Canvas artwork when
    composing a Morph. At an endpoint only the exposed pane participates in the capture. Advance the
    carried-view layout epoch when the replacement is accepted after the outgoing capture. A refused or
    superseded carried load leaves the active layout intact.
  - Pin, peek and Slot 0 keep the full first exposed pane. At an endpoint this is the sole exposed view. Wipe
    clips peeks to that pane's exposed area. A departing Wipe with two exposed panes and Morph queues the
    existing standalone slot capture alongside the clipped composite before the scene changes. At an endpoint
    the composite already contains the sole full pane. Morph uses the outgoing presentation's geometry. Pin
    synchronizes the selected pane's layout. A standalone slot draw checks the saved scene, view and camera. A
    pane change during either capture invalidates the draw through the session's capture check. Recalling a
    slot restores both view settings in Grid.
  - Compare the production layouts with the handoff at 1180 and 1440 px in Chromium and Firefox. Check equal
    canvas bounds and camera projection, native hit testing and keyboard controls, pane-specific probes and
    legend edits, focus at the edges, and continued Grid and Full behavior. Check the actual outgoing Morph
    pixels and full-pane Slot 0 pixels for a non-centred divider and at an edge.

  <a id="wipe-endpoint-rendering"></a>**Wipe endpoint rendering design** (fx-54chf, fx-j15yl).

  - At an exact endpoint the fully covered pane stays attached and retains its view, raster, field inputs and
    renderer. It advances its ribbons against each accepted scene update while skipping the artwork, bloom,
    composition and raster overlays. Grid, Full and partially exposed Wipe panes retain their existing
    behavior. `useViewLayout` derives coverage from the ordered view IDs and the exact endpoint. Coverage is a
    surface intent in `FieldSession`, alongside the existing raster and inactive state. It travels by the
    existing controller boundary and lives only for the current attachment and layout.
  - `FieldSession` keeps covered panes in lattice selection, view planning and pipeline preparation.
    `FieldWebGpuView` explicitly receives a covered update and keeps the existing prepared analytic bindings,
    scalar policy patch and particle step in queue order on that renderer. Gradient ribbons read the
    policy-patched colour span. A covered pane with ribbons steps through the same scene-time slices, epoch,
    Look, camera and source seeds as an exposed pane. A pane without ribbons has no per-view simulation to
    submit. Geometry caches remain valid across a skipped update and the next raster draw checks them against
    the current field. A withdrawn ordinary target, such as a stale Show preview, still exits before work for
    that target. Covered compute acquires no canvas texture and publishes no `FieldSubmittedView`.
  - The requested layout makes a returning pane eligible for a raster draw immediately, even while paused. At
    Wipe endpoints the compute-only update applies when both the requested and displayed layouts fully cover
    that pane and no explicit capture targets it. A reveal takes effect after successful submission for the
    current view attachment and surface revision. Use the existing surface revision and accepted frame path
    and include cover/reveal among the transitions that advance that revision. The displayed clip continues to
    own hit testing, pane controls, pin and Morph while Wipe waits for the returning pane. At a direct jump
    between endpoints, both panes remain eligible for raster draws until the requested pane submits and takes
    over. If the layout changes away from Wipe, keep a returning pane's artwork and fresh interactions
    concealed until its first draw at the new raster. Further divider or layout changes supersede the pending
    reveal. A drawing error uses the existing error path. Attachment replacement and device recovery discard
    the old intent and publication. An existing captured gesture keeps its pane and accepted mapping through
    release.
  - Pin and outgoing Morph use the effective displayed clips and the existing frozen pane/scene/raster
    validation. A normal endpoint capture includes only the exposed pane. An explicit full-pane capture of a
    covered but attached view may request a real target for that capture alone, under the same acceptance
    checks. It has no effect on layout exposure or normal submitted-view metadata. Advance ribbons at the
    current scene time through the same renderer, including when a still redraws an accepted frame.
  - Prove the first revealed pixels in the mounted desktop Wipe path. Pause at an endpoint, change the covered
    pane's palette or camera, and jump directly to the opposite endpoint. Observe accepted surface revisions
    and confirm that the old clip stays exposed until the returning pane submits, then inspect the first
    revealed pixels without forcing a standalone capture to redraw them. In a focused GPU comparison, advance
    two equivalent views through the same timed sequence of changing analytic inputs, with one covered, and
    compare their ribbon state at reveal. Reuse the existing endpoint Morph and Slot checks. In a short
    matched desktop run, record accepted scene updates and per-pane raster submissions at both endpoints and
    inside Wipe. Take an unoptimized endpoint with the same scene, Looks and backing size as the control.
    Record the evidence before claiming a cadence improvement.

  <a id="view-shape"></a>Shape (fx-dom.2, accepted fx-5ahfn):
  - _What a view is._ Each mode has `views` an ordered list of at least one view:
    `{ id, subject, policies, contourMode?, look, lookId, samples, fixedGrid?, xray? }` (fx-vtseo;
    [layered-view.md](layered-view.md#model)). `subject` is the output shown; `policies` holds one threshold
    policy per scalar quantity the view draws (`viewScalars`, `policyOf`; fx-zmegu), so a threshold belongs to
    the output it was set on; `contourMode` applies only to a scalar subject. Flow arrows and the
    phase-density bounds are in the Look (Arrows layer, phase scale). One policy per view: a newly picked
    output starts at Auto with fresh Auto memory, and switching back does not restore a typed threshold
    (fx-fztbj). There is no `shadingOverride`: B's shading is B's Look. Art presets, contour colour and every
    later Look key follow the Look into the view. Letters come from position; `id` is a small whole number,
    unique in its mode, saved, and a new view takes the largest plus one, so runtime state (canvas, renderer,
    particles, Auto memory, presented scene) stays with its view when an earlier view is removed. Views stay
    per mode, because their outputs validate inside that mode's branch; the mode keeps the inspected cell as
    `{ view, cell }`.
  - _What stays shared._ The document (sources, and for grid scenes the simulation's resolution, medium,
    emitters and solver state), the scene clock, playback, camera, tool, selection, `keepCurrentLook` and
    probe geometry. A view's density is only its analysis grid; a simulation steps once per frame whatever
    views read it. `analysisPresetOverride` stays workspace-wide: while a scene sets it, it wins over every
    view's density, and editing any view's density clears it for every view, the others returning to their own
    (fx-wlm0i). The workspace holds no `preferredAnalysisSamples`, `fixedGrid` or `scalarPolicies`; each is
    per view.
  - _Clicks._ A tool acts on the canvas clicked (fx-6h9: the page owns clicks). A probe stores the view it was
    placed on instead of an output and reads that view's current output on that view's grid; every view draws
    its geometry. The inspected cell likewise stores the view id and the cell in that view's grid. So every
    probed or inspected output is one a view shows, and none needs a grid of its own; a probe follows its view
    when that view changes output, and removing a view drops the probes and inspected cell on it (fx-bvtsb,
    fx-k1geg). Value labels, source markers and orbit paths draw on every view from its own presented scene.
  - _Selector and F._ Which entry is selected and which view is full window are explorer state, never saved or
    in history, like the layout. Edits carry a target, a view id or All. Under All an edit applies only what
    changed to each view it applies to (a Look edit sends the changed keys, never the whole Look; a
    threshold-policy edit applies over each view's own shown policy, so unticking Auto freezes each view at
    its own range); a preset pick replaces each view's Look; a control shows the first view it applies to. F
    shows the selected view full window (A under All), then cycles, and the selector follows it; X-ray keeps
    the way back to the grid. Opening a recipe, recalling a slot or loading a scene that brings its own views
    starts at A in the grid, even when a view was full window (fx-4jjjf). Picking an output drops that view's
    policy, so it starts at Auto, and keeps its Look and contour mode. Add copies the selected view (A under
    All) with a fresh id and selects it. Remove discards the selected view and is unavailable unless exactly
    one view is selected and more than one exists (fx-4ovlx, fx-5ahfn). With one view the selector is hidden
    (fx-3j06x). The selection, one view or several, is explorer state; edits carry a set of view ids. Under
    All or several selected, a typed or dragged threshold, range bound or fixed colour bound reaches every
    selected scalar view whatever its output (fx-94gme). None of this is in Undo, as view settings are not.
  - _Scene load._ Views keep their count, contour mode, density, Fix grid and X-ray, and each shows the
    scene's output with the scene's threshold policy. With Keep current look off, A takes the scene's
    recommended Look and every other view whose `lookId` names a preset is rebuilt for the new scene, as
    picking that preset again would; custom Looks stay. With it on, every view keeps its Look (fx-042zc). A
    kept Look loses what it reads from an object of the scene left behind: Field returns to the view's
    palette, other such layers and scales go. The scene's own camera always applies, since it is not part of
    the Look; so Reset of a preset scene and a new seed return to it too. A scene may carry (fx-emyyq,
    fx-4udlg) views (`FieldScene.carriesViews`, the views in its workspace, A first), and loading it with Keep
    current look off replaces your views with them, each with its output, policy, density and Look (a preset
    `lookId` rebuilt for the scene, a custom Look as authored); a scene without views follows the rule above
    and keeps the current count, and with Keep current look on every scene does, so you keep your views. Views
    a scene brought leave with it: until you add or remove one, the next scene opens with its own. A scene's
    own point probe goes to the first of your views, except where the scene carries views and Keep current
    look keeps yours instead. Router in open space carries two: the exact field beside a wave grid the router
    drives. A carried Look (fx-edh19, fx-j1599) that can't show on the new scene (Source flow off a scalar
    influence, Wave phase off a wave) draws the plain heatmap field and keeps the Look, with its reason line,
    instead of stopping the view with an error; it draws again on a scene where it can show. Reset of a scene
    loaded from a preset is a fresh load of it, by this rule. Reset of a scene opened from a file, a reopened
    save of an edited preset included, returns the file's setup, its saved playback, and drops selected
    objects the file lacks. Its views keep their count, contour mode, density, Fix grid and X-ray; the scene
    content, its output and policy, its density override (the baseline stores it) and, without Keep current
    look, the file's Looks return, matched by view id; a view the file never had shows A's output and keeps
    its own Look (fx-00j9n).
  - _Session._ `FieldSurfaceId` is the view id; the page mounts a canvas per view of the active mode and
    attaches and detaches it. Visible views group by grid (effective density, fixed); each group gets one
    `analysisLattice` over its views' rasters and one evaluation per output it shows, and the 2 million cell
    budget holds per grid. A commit publishes each output once per grid, keyed by (grid, output); probes and
    inspection look theirs up through their view's grid. Threshold, Auto memory and contour segments are per
    view, keyed by (mode, view id, output): ids repeat across modes, whose Auto state stays dormant across a
    mode switch as today, and a view that changes output starts that output's Auto fresh instead of inheriting
    a same-unit range. The 64 by 64 statistics grid stays per output and is shared. Value labels read their
    view's session grid instead of building one from A's raster.
  - _Recipes._ The recipe format is version 3; files and links with older shapes are refused. Add copies the
    selected view's X-ray (fx-1js28).
  - _Controls and layout._ + View (`AddView` in `app/split-view.tsx`) ends the toolbar. The selector
    (`ViewSelector`), Remove view and the layout appear below it with two or more views; Remove is disabled,
    with the reason as its tooltip, unless its rule holds. After a Remove the neighbouring view is selected,
    as closing a browser tab does (fx-506xf). Every Field, Look and X-ray control edits the selected views.
    The layout (the grid, or one view full window) and the selection are explorer state (`useViewLayout`,
    `MainController.viewSelection`), not in history or the recipe; an Add or Remove returns to the grid, and
    X-ray has the way back to it. The grid has `ceil(sqrt(n))` columns and as many rows as needed
    (`viewGridShape`): 2 side by side, 3 or 4 as 2 by 2 with a cell empty at 3, 5 or 6 as 3 by 2, 16 as 4
    by 4. With several views the grid takes the space between the controls, so no view has a cover; a single
    view keeps the Zoom 1 rule. From 801 to 900 px the same columns sit in flow as squares; up to 800 px the
    views stack. A view the full-window layout hides keeps its attachment and sits unseen at full-window size,
    and the session skips drawing it (`setViewVisible`, checked in `planView`), so a flip needs no resize and
    showing it draws at once, paused or not; its last presented scene stays stale until then. A hidden view on
    a grid no shown view uses still costs that grid's evaluation, its lattice spanning the hidden surface. The
    session starts with the page's first canvas attached as view 0; the first stage of view 0 adopts that
    attachment, and removing A detaches it like any view, so a later view 0 (a reopened recipe) attaches
    afresh. While GPU profiling is on, each view shows its own GPU total. The cell inspector names the view
    (View A).

- <a id="color"></a>**Color.** Field values stay Float32; composition is float16 with continuous palettes,
  mixed in linear: Oklab differs by under half a byte between adjacent entries of every palette, so it adds
  nothing. Dithering is fixed per pixel at the output stage only, leaving scalar data, classification and
  contour geometry unchanged; `fx-hp0` adds its Off, Auto and On control. Brightness and exposure never move
  contours or thresholds, because a contour moved by brightness silently stops meaning its value (fx-8ya). An
  overall brightness setting exists per view, and the view chooses whether it applies before or after bloom
  (fx-id17). Whether palettes keep their hue in HDR is open: hue-keeping palettes are compared with tuned HDR
  versions on a real display under `fx-re4.39`, which decides (fx-v2dn). Contour line colour is a Look setting
  presets can set, with its picker beside the Contour toggle until the GUI revision round places it (fx-0gva).
  Picking an art preset brings back the scene's palette (fx-y87i). A saved scene naming a look that no longer
  exists opens as a Custom look with its settings intact; Cool glass gets a fresh id rather than reusing the
  removed Soft glass id (fx-tc2j). A retuned preset keeps its id: a save made before the retune keeps its
  stored settings under the preset's name until a look is picked again (fx-sxdgp).
- <a id="output"></a>**Output** is capability-based: maximum quality the browser and display allow. SDR and
  HDR are both supported and selectable (fx-16o). The SDR/HDR switch defaults to SDR so judging stays on
  normal output (user, 2026-11-07, fx-81d). Any difference the HDR work causes in normal mode comes to the
  user, who accepts or rejects it (fx-76pe). Firefox currently rejects a float16 canvas (bug 1834395).
  Physical HDR needs human judgement on an HDR display (pending: fx-re4.39). The SDR/HDR switch and the HDR
  headroom are an app display setting (`display.ts`; Engine tab, Display group), kept in this browser's
  localStorage and in no Look, scene or recipe, so presets leave it alone. The analysis budget and
  supersampling join these per-browser settings (fx-twqg9; both shown in Engine's Quality section): they bound
  this machine's spending, survive reloads and never travel in links, and the Quality presets set them
  ([Quality](#quality)). It picks each canvas's `OutputConfig` in `resolveOutput`
  (`runtime/webgpu-context.ts`). SDR configures the 8-bit canvas exactly as before. HDR is `rgba16float`
  wherever the browser accepts it (probed once per context; Firefox throws on `configure`, so it keeps the
  8-bit canvas and the diagnostics line says HDR is unavailable), with `display-p3` if `(color-gamut: p3)`
  matches and `extended` tone mapping if `(dynamic-range: high)` matches. The session reads them on each drawn
  frame (fx-bnyl: change listeners on both queries also request a draw, so a paused scene follows a screen
  move), and a change reconfigures the canvas and recreates that surface's view, which resets its particles. A
  float16 canvas takes the same sRGB-encoded values as the 8-bit one (swatch, Chromium compositor screenshot),
  so compose keeps its encode, and on a P3 canvas compose and the overlays (grid, points, arrows) convert sRGB
  to Display P3 first. On a float16 canvas compose clamps nothing at 1: bloom adds, brightness and scene color
  run over white, and the headroom setting (1 to 16 times white, slider in powers of two, default 2; fx-bfyn)
  caps the result by scaling the whole color, so its hue holds. SDR compose scales the same way to white, and
  a test draws SDR frames before and after HDR was toggled and compares them. The diagnostics line states the
  configuration, never that the display shows HDR.
- <a id="retained-mechanisms"></a>**Retained mechanisms**: bounded tick batching, GPU histogram reduction,
  resident parameters and Paint, and sample observations through `observe` stay until measured: fx-omz.1
  measures them and proposes removals (fx-tpp). Add regression budgets only when measured, not arbitrary
  round-trip or allocation limits or new benchmark infrastructure.
- **Wasm and higher-bit storage** have no active task; reconsider only for a demonstrated visual, memory or
  performance problem.
- **Paint** is an editable scalar field in the current scene. Its samples and frame remain independent of the
  view and solver lattices. See [Paint in one scene](#paint-in-one-scene).

## Ownership

Keep one ordered spatial object tree with stable ids. Definitions are serializable authored data: topology,
parameters, initial conditions, seeds and bindings. They contain no evaluator functions, workers, DOM objects
or GPU handles. Existing scalar groups retain their ordered reduction and modifier semantics. Mixed families
can use explicit organization-only groups; incompatible children never silently disappear from arithmetic.

Separate four concerns:

| Concern            | Owner and consumers                                                                        |
| ------------------ | ------------------------------------------------------------------------------------------ |
| Authored document  | Main controller, edit history, recipes and validation                                      |
| Evolving runtime   | Execution session: poses, solver state, clocks and random state                            |
| Typed field output | Producer identity and numeric meaning shared by rendering, composition, ribbons and probes |
| View/workspace     | Selected output, Look, camera, comparison, inspection and presentation                     |

Use plain data and functions for definitions, transforms, reducers and numerical references. Focused runtime
owners encapsulate resources and disposal. No universal field class hierarchy, ECS, plugin framework or
general graph editor is required.

## Symmetry

`FieldDocument.symmetry?: { mirrors: 1..12, twins: 'same' | 'alternating' }` (absent is None) is scene data,
not view or Look: it changes the field's values for every view. `model/symmetry.ts` owns the type, its
validation and `mirrorImages`, the 2k elements of the dihedral group of k lines through (0.5, 0.5), one
vertical: k rotations, then k reflections, each an orthogonal 2x2 matrix M and a sign s (Alternating: -1 per
reflection). The `set-symmetry` edit (no target; null removes) is one Undo step named Symmetry with the
previous value as inverse. Recipes carry it in `scene`, and loading a scene takes the incoming scene's value,
present or absent. Images apply to the scene.

Twins are made in the generator (`runtime/field-mirror-wgsl.ts`, used by `field-wgsl.ts`), not as planned
leaves: the twin of a leaf at `world` is s times the leaf at `c + Mt(world - c)`; Flow velocity and swirl
become s M v, complex amplitudes take s only. The image table (count, then [a b c d s] per image) is the last
block of the parameter words at a fixed capacity of 24, so count and sign edits never recompile; only symmetry
being present or absent changes the code, and absent is bit-for-bit today's. A leaf a group reads enters the
unchanged reducer as a partial: folded over its twins by the parent's own method when a scalar or
coherent-amplitude group reads it unprojected (sum, mean, subtract, saturate and coherent add; product, rss,
max, min, strongest and the shape methods use theirs; Mean still divides by the number of operands, not twins;
a cut operand unites its copies). Smooth shape kernels are not associative, so blended unions are symmetric to
about 0.003 of the blend width. A partial starts empty and takes the first twin with a value, so a twin
outside a Paint layer is skipped rather than blanking the field. Leaves read on their own (a root, display
slots, `fp_swirl`) sum their twins in their kind, plain max for distances. Source colors' wave fade and Wave
phase loop the image table themselves, one position or phasor per twin. Contributions and probes read the
reducer's operand expressions: the partials, projected where the operand projects (Rules).

Rules (rulings of 2026-11-10): twins add in the leaf's own kind before any projection, so an operand read
through density, phase, signed amplitude or speed, or under an incoherent-density group, projects the sum of
its twins, as a leaf read alone does (fx-khn19). Alternating flips field values only: distances (shape leaves)
and grid medium inputs reflect with s = 1, so every mirrored shape and wall stays solid (fx-2wk9l; the medium
pass binds its inputs with unsigned twins). A grid runs with mirrored emitters: each emitter's images drive
the simulation as real emitters (`gridEmitters` in `runtime/field-session.ts`: id `id#k`, position c + M(p -
c), amplitude times s), and walls and medium are mirrored inputs, not a mirrored picture; the grid's own
picture gets no twin overlay (fx-9awl1, fx-90i3v). Grid nodes sit on multiples of 1/size, which the axis and
diagonal mirrors (Mirror, Quad) map onto themselves, other angles to the lattice's resolution; the window's
edge is mirrored only for a square grid centred on the scene centre with an odd node count (an even count sits
a cell off), so a grid picture is symmetric in the interior, not to its edge. Cost is 2k evaluations per leaf
per point in every entry; frame times are in the fx-z1b hand-over.

## Typed composition

Outputs distinguish scalar, two-component vector and complex amplitude, with explicit meaning. A velocity,
gradient and displacement are different vector uses; two chemical concentrations do not become a complex
amplitude merely because storage has two components. Distance fields identify Euclidean distance versus
implicit approximations. Existing wave-phasor coherence remains a distinct diagnostic.

Retain spatial parenting and add narrow references only for shared consumers: warp inputs, particle velocity,
aggregate child-output selections, views and probes. Resolve references and derive dependency order during
compilation; do not maintain another editable membership graph. Same-time cycles are rejected with their path.
A solver's prior-to-next-state update is internal temporal ownership, not arbitrary graph feedback.

References mean world-space output. Scalar influence, velocity, gradient and distance each apply the
appropriate transform. Preserve x-right/y-down coordinates. Warp is coordinate pullback; differentiating the
warped result must include its effect. A family owns its output's lattice, reconstruction, validity and
outside-support rules. Finish those rules when integrating that family; camera/DPR/display refinement must not
silently change particle dynamics or solver state.

Coherent composition sums complex amplitudes before deriving density. Density-only composition sums individual
densities separately. Phase is invalid at zero amplitude. Scientific orbital objects evaluate editable
hydrogen-like functions on an oriented slice; distinguish slices from projections and stationary eigenstates
from animated superpositions. Preserve the separate Carbon-12 particle illustration.

An orbital (fx-93r, rulings fx-9ednq and fx-0ghf8) has one 3D turn, `orientation` (rows are its axes in the
screen's chart: x right, y up, z toward the viewer), and the screen is the slice. `slice` holds only the
offset `originBohr`, whose z is the atom's depth behind the screen, and `bohrPerLocalUnit`; there is no saved
slice plane. Packing reads `p = M(o + b·(u, −v, 0))` after the frame's rotation and size
(`runtime/complex-plan.ts`). The editor shows the turn as Tilt and Turn in degrees
(`orientation = Rz(turn)·Rx(tilt)·Rz(spin)`, `orientationAngles` and `orientationFromAngles`); spin is the
canvas rotate handle, and an in-plane part saved in the orientation (a later tumble) moves into the canvas
rotation, with the offset turned by it, in the first Tilt or Turn edit and the same Undo step
(`retiltOrbital`). XY, XZ and YZ are quick picks (Tilt and Turn 0/0, 90/0, 90/90). Add offers three first
pictures (`orbitalPresets`): 2p m=0 side on, the 2p m=+1 ring and 1s. A new orbital alone in its group scales
to show its state whole (`newOrbitalScale`, 3n² Bohr half-width); beside other orbitals it takes the first
one's scale and size. Every Add follows one placement rule (`addPlacement` in `model/field-edits.ts`):
selected groups of the designated subtree first, then the subtree in tree order, and in each a group that
takes the object as it is before one that takes it read as density, so an orbital goes into an amplitude
group, or into an `a0^-3` sum with a density read. A type no group takes is disabled in the Add row with the
reason. Add group copies its parent's kind (`addGroupPlacement`).

Emitter and Ideal wave placement uses the same resolver, limited to groups whose output is an exact scene
view's Show subject or one of its scalar readings; for Emitters it also includes groups under the Emitters
input of an enabled grid. Disabled groups and disabled grid ancestry do not qualify. This lets a wave-grid
scene accept an Emitter without offering an Ideal wave that the grid cannot consume, while hybrid exact/grid
scenes can use both producers. The Add row checks this same destination rule, including selected-group
precedence, before enabling each type.

The colour scale's (fx-cfc) title and the probe label name the slice an output's orbitals cut
(`outputSliceCaption` in `model/complex-field.ts`: the atom's axis plane the screen cuts, from the turn and
the depth, "oblique slice", or "slices differ" across a group). A projection view, the density summed along
the slice's normal, is pending (fx-5qena). Signed amplitude's reference phase is a per-view slider
(`withReferencePhase`). A phase change (fx-p2s5n, fx-kad1u) replaces only the output and keeps the view's
threshold policy and inspected cell, so a typed threshold such as 0 follows the nodal lines as they turn;
picking another output still starts at Auto (fx-fztbj). Arriving (fx-cykp9) at signed amplitude, divergence or
curl keeps the palette; on a one-sided or cyclic palette the Look tab's palette row shows a hint with a
one-click Use Berlin. The phase scale's `weightFit` (absent: on) makes brightness follow the density channel's
remembered range on the GPU, as Fit field colors do (the scalar frame patch writes the density bounds);
`weightFit: false` keeps the typed `weightBounds`.

`model/spatial-document.ts` owns the existing `SpatialObjectBase`; scalar definitions name it through the
`ScalarObjectBase` alias. Further cross-family activation uses that shared base. `model/field-output.ts` owns
finite output selections, reference validation and descriptor types; descriptors derive units, reconstruction
and validity from the producer. Port-shape validation alone does not establish object existence or compatible
units. Direct children alone define ordered membership. A group's optional child-output selections choose
among those children's outputs; they do not create another membership graph. Organization-only groups expose
no arithmetic output. Coherent reductions require compatible amplitude units; scalar reductions preserve the
existing modifier and disabled-operand rules.

A Flow (fx-q529z, ruling fx-k83ul) (a vector-field object) offers its divergence and curl beside its speed, as
the scalar `velocity` selection's derive steps `divergence` and `curl` (unit 1/scene-second). Unlike speed,
which projects the lattice's velocity after reconstruction, each is a native scalar root: a `velocity-reading`
instruction differences the Flow's own program at ±h along each axis, h half the root lattice's spacing in
world units (a parameter word, so zoom changes no shader), so art, lattice and probes of one view agree. Under
mirror lines the Flow is the twin sum, so the reading is of the symmetrised flow. Curl is positive
counterclockwise as drawn (the screen is y down): ∂vx/∂y − ∂vy/∂x in world coordinates; a solid rotation Ω
reads 2Ω. Arriving at either reading moves a view on a one-sided palette to Berlin (`withOutput`). A scalar
group takes a Flow's speed. A Flow group (`velocity-sum`, fx-rfu9) sums the world velocities of its enabled
direct Flow members and nested Flow groups. Its native velocity feeds Show, arrows and ribbons. Speed projects
the sum, and divergence and curl differentiate it. **Add Flow group** creates the group and **Flow** in Add
places a uniform member. Point-vortex circulation is signed. The cylinder preset combines a uniform Flow and a
doublet, with an ideal exterior and a metal disc over the core, where the formula means nothing.

A grid row's vector `velocity` output (not Poisson's named vectors) offers the same speed, divergence and curl
(fx-nclrf; output picks `<grid> · Velocity · speed`, `· divergence`, `· curl`): the `velocity-reading`
instruction differences the grid-sample instruction at ±h, reading the grid with the centre's mask margin, and
the reading carries the largest margin of its four reads (`fp_masked`), so a wall or dry pixel is no value, as
the solver's own outputs are there; neighbours across a wall edge see the solver's solid velocity. The LBM row
lists Vorticity beside `· curl`; both are positive counterclockwise as drawn and agree to reconstruction.

## Main-page integration contract

The scene has one organization root, workspace and chronological Undo journal. Field combination and
member-motion controls target the designated scalar aggregate where a preset supplies one. Every other scene
points its workspace at an explicit output. The root has no arithmetic output. Enabled grids advance
regardless of their visibility. Incoming scene choice and recipe import validate a single document/workspace
pair before publication. One scene replaces the previous authored tree. Document-bound UI reads the accepted
pair and commit until the new setup publishes. Source editors disable during replacement and stay available
through playback.

The scene has no object limit (fx-lvsgs). Nesting depth is limited to 32 below the root, with a shared
authored-paint allowance of 1025² samples. Allocate incoming ids against the root and remap affected handles
and references atomically. Preserve ID-derived colors and deterministic motion before renaming. The optional
authored motion key preserves Wander seeds when a tree's topology remaps ids.

Preserve the complete existing Look (`Look` in `looks.ts`), source colors/mixes, scalar wave phase/coherence,
camera, overlays and comparison. The workspace owns its views and inspected cell ([view shape](#view-shape)).
What a view shares and owns is under [Comparison](#comparison); threshold and range policy move to the view
with it (fx-n6c), and separate outputs cannot borrow summaries or thresholds: the system never derives one
output's values from another's, while an explicit edit under All or several selected views may set the same
number on several outputs (fx-94gme). Family-specific appearance belongs to the existing Look owner. Each
view's analysis density remains independent of paint-data and solver layouts; preserve painted resizing as an
explicit Paint grid size edit.

Catalog provenance distinguishes a preset id/seed from an authored/imported setup; an imported file has no
inferred preset. Retain an immutable authored baseline on successful creation/load, sharing unchanged data.
Reset restores that baseline or explicit preset; Replay reinitializes current accepted authored settings.
Save/reopen initializes the saved authored setup as the new baseline, without serializing redundant historical
baselines or evolved state.

### Paint in one scene

Paint is an ordinary scalar field object in the scene tree. Its accepted samples and frame determine its
output, whether a view draws it or a solver consumes it through an existing input role. There is one workspace
and one chronological Undo history. Pattern starts and empty scenes use the same tree and workspace as the
solver presets. A designated scalar aggregate is a regular scene object in presets that use it.

#### Paint and the running solver

Add a Paint field through the object picker. Select it to make a brush available alongside the existing edit
tools. Activating the brush shows the target name, its editable bounds and the cursor footprint in the current
view. Draw into the named field while the view continues to show its subject, including a running solver. Keep
the existing canvas manipulation actions when the brush is inactive. A stroke pins the accepted target ID,
sample layout and inverse world frame. New Paint starts still at the scene root. Paint remains editable during
playback when the target is still in world space. A moving target can be painted while paused. Play, Step and
Replay settle its stroke before moving the target. Stationary targets can keep receiving brush input as the
scene advances.

Sweep a round brush across each segment between pointer positions, including a disk for a stationary press.
Use a fixed radius of 1.5 paint-sample intervals initially. For any point along an in-bounds centerline, every
node of its bilinear cell lies within that radius. On the blank field the reconstructed value along the line
is therefore the brush value, including halfway between rows and on diagonals. Paint and erase use the same
footprint. Brush geometry belongs to the authored paint lattice and frame. Camera zoom, view density and
solver size change how the mark is displayed or sampled, while leaving its placement and footprint in the
paint field intact. Visit only rows within one radius of the segment. For each row, take the part of the
centerline within one radius of the row and expand its column range by that radius. Clip the rows and columns
to the paint grid, test their sample centers against the segment, and emit the existing before/after patches.
Coalesced events extend from the last accepted pointer position.

A normal pointer-up adds its final valid position. Save, Copy Link, snapshot pinning, Undo, Redo and other
authored commands finish the active stroke at the latest valid position immediately, even while the pointer is
down. Stop accepting new input for that gesture, wait for its admitted writes, publish one history entry for
the net change and then run the requested command. Recipes and explicit pins snapshot after this finish. A pin
captures its still from that setup. Copy Link retains its selectable-link fallback if the clipboard write
fails. Camera changes and playback can continue as long as the stroke's target basis holds. If that basis is
lost or a write fails, settle the in-flight write, discard unaccepted input and journal only the accepted
prefix once. If a waiting command intended a normal finish, report the interruption and leave that command
unapplied for explicit retry. The established admission checks, bounded gesture coalescing and journal budgets
remain.

A user can choose the painted field in an existing scalar grid input picker. A stroke alters the bound data
through the current resident upload. The next solver slice reads it through the existing medium evaluation.
Wave Walls interpret its scalar values through the existing Level mapping and per-pixel mask. Paint samples
and Wave nodes retain separate layouts. Paint follows its world frame across camera changes and solver
resolution changes. The existing Wave adapter retains the clock and evolved field through Paint edits and
Undo. A newly painted wall influences the current evolution. Undo reverses the stored samples and removes the
obstacle from subsequent evolution. Restart applies the current authored inputs from the beginning.

The first mounted example is a Wave preset with a running incident wave and a selected, initially zero Paint
field bound as its sole Walls input. A stroke at brush value 1 makes a barrier at Walls Level 0.5. Choose the
preset's paint resolution and frame against its intended Wave resolution so the swept mark spans enough solver
nodes to form a continuous barrier. Keep the sample layouts independent. The resident upload repacks a changed
region in full and skips unchanged regions. Measure edit cost in the mounted example before adding upload
machinery.

The input picker continues to bind one authored scalar field per role. Changing a bound Walls input is a
visible replacement through that picker. Paint samples stay unavailable outside their frame. A sole Paint
input is neutral there because the medium pass uses zero for an unavailable input. Max and Union currently
require both operands to be available, so wrapping an existing Walls field and a smaller Paint field in either
aggregate can drop the existing wall outside the Paint frame. The first example avoids that case. Treat
automatic paint-over-existing-walls as a separate product decision under fx-bi0ph. Review whether the
operation needs a role-specific additive composition or an explicit outside value on Paint before exposing it.
Ground, index and ordinary scalar sampling depend on their current validity semantics.

#### Stored data and scope

The recipe stores one scene and its one workspace, including authored paint samples, their world frame and
solver input bindings. It reopens as the authored baseline, with a fresh simulation and a fresh journal. The
same decode path serves file and link openings. Refuse v2 files and links with the old branch-shaped data and
drop invalid retained workspace state per the evergreen rule. Advance the current recipe version to identify
the single-scene shape at admission. Keep the existing recipe size and validation boundaries. Resize remains
an explicit edit to the selected paint grid, independent of analysis and solver density.

Use a focused model check for a horizontal stroke halfway between paint rows and a diagonal stroke. Verify
continuous reconstructed coverage and clipping at the paint bounds. Verify in the normal desktop product path
in Chromium and Firefox. With the selected target and footprint visible over the Wave view, draw the off-grid
and diagonal barriers at the preset's intended densities. Check the physical wall mask and compare transmitted
wave energy with an unobstructed run over a window that excludes paths around the ends. The scene clock
continues through the edit and Undo. While a final valid paint segment is pending, invoke Save, Copy Link or
an ordinary edit and verify that the saved or subsequent state includes that accepted segment. Undo and Redo
preserve the chronological ordering across paint and object edits. Reopen a saved recipe and confirm its
authored samples and binding affect a fresh running wave at the same world location. Cover pattern and empty
scene creation, target or layout invalidation, invalid recipe admission, and viewport or solver density
changes with focused checks. At the preset's authored resolution, compare frame cadence and edit latency with
and without strokes.

## Execution and failure boundaries

<a id="execution"></a>GPU Float32 computation and rendering are the production target. CPU work remains for
object controls, planning, UI, serialization and small returned observations. Mathematical CPU references
remain tests, not another production backend. Report missing required GPU capabilities explicitly.

WebGPU uses direct WGSL and the vgpu 0.6 public core, which needs no dependency patch or compiler-policy
relaxation. WGSL owns shader layouts; the execution owner (an instance on the main thread, fx-xp38) owns
resources and rendering. The app runs in Chromium and headed Firefox, including scalar/vector/complex fields,
Flow ribbons, source colors and wave phase. Headless Firefox has no adapter on this host, so automated tests
skip it; that absence does not describe the verified headed path. Concrete layouts/packing stay with their
existing owners. There is no WebGL2 backend.

`runtime/field-plan.ts` owns the new main's mixed scalar/vector/complex instructions, document lowering and
plan admission. `runtime/field-wgsl.ts` packs native parameters and emits its WGSL, including all 25 scalar
influences without native CPU samples. Shared `fields/native-influence.ts` owns wave membership and clock
preparation: preserve raw scene time and wrap the four wave phases and the vortex phase (both read the wrapped
clock; only the waves feed wave-phase views) before Float32 upload. Source types sink, vortex, wall and noise
blob are native influences with CPU oracles in `field.ts`, selected through the ordinary shape control; vortex
is signed (output bounds -0.3 to 1) and is not a velocity field. Wire and dipole (fx-aurof, ruling fx-vcui)
are native influences whose value is the flux function softened with ε² = 0.12 (wire `1 - ln(r/ε)`, unbounded
below; dipole `2ε·y/(r²+ε²)` along the local +x axis, ±1), exact sources rather than grid; their contours are
field lines. A point charge (`charge`) is the mass well upside down, one law with the Coulomb pull. The type
picker beside Add source picks the new source's type (default charge, not saved; emitters and Ideal waves join
it, fx-xip09, user r44); markers show ↓ sink, ↻ vortex, ~ noise before their number and a dashed line along a
wall; walls sway by 0.25·sin(0.2t) rad and noise drifts at (0.3, 0.17) cells per second of scene time, all
walls in phase; the Whirlpool, Walls and Nebula scenes come from the prototype (fx-c7gz). The wobble lives in
three copies kept in step: `ni_wall`, the wall formula's expression and `wallWobble` in `field.ts` for the
marker. Gradient particles swirl around vortex leaves: the art program emits `fp_swirl`
(`prepareFieldDisplayWgsl`), a tangential velocity of gain times the leaf's Gaussian envelope times 1.4 that
the particle step adds to its gradient step, as the prototype does (fx-qcke). Pose/time/softness/gain edits
retain shader topology. Device-specific resource limits remain graphics-owner checks, separate from
document/plan integrity. A field program's structure is checked once, at creation
(`validateOrderedFieldProgram`, fx-1sb); later stages trust it.

Source colors use pixel-level analytic evaluation through the shared compiler, rather than dense native leaf
planes. Views borrow the current parameters and data inputs from their existing resource owners. Scalar wave
phase/coherence uses that same compiler's wave-local positions, phase functions and parameter words,
independently of intrinsic complex phase. Published output metadata owns appearance availability; the UI does
not duplicate membership rules. The analysis grid still defines classic marching-squares geometry and
inspection. Grid size n means a step of 1/n everywhere, so a data grid of size n holds n+1 samples and lines
up with density n (fx-5zkl). Paint keeps its own size, and its saved samples keep their format.

GPU queue order carries every dependency between passes, with no CPU completion fence. Evaluation, Auto and
view passes write their buffers in place and draw straight to the canvas texture, acquired just before
submission. <a id="gpu-failure-boundary"></a>The uncaptured-error handler and device loss are the GPU failure
boundary: runs push no error scopes, since three scopes cost about 10 ms per update in Firefox. A validation
error fails the context. After GPU out-of-memory or an internal error a reload is the way back (the one
exception: a grid allocation or width change runs inside an out-of-memory error scope and a failure refuses
the change with a reason, keeping the old grid, fx-fttue, fx-095bc): no recovery machinery, and a real
occurrence gets a root-cause search (fx-dhu). An operation has one deadline, 120 s (fx-qofk): the instance
runs them one at a time, and a GPU promise that never settles fails it. No command maps a numeric status or
summary: edits and advances alike take resident scalar statistics and Auto policy into rendering without a
wait. Flow advances on the same frame path as everything else; a disabled Flow does not advance. Auto keeps,
per scalar output, a remembered range and a 64-bin histogram weighted by age, and both advance by the update's
scene seconds (zero when paused, longer at Speed 0.25), never by wall time (fx-ziiy). The session snaps them
to the current field, clearing the memory, on a replacement, Undo and Redo (so the level and range return with
the restored picture), a scene time that runs backwards, an Auto rule change, ticking Auto level and
`setWorkspace(…, snap)`; the controller asks for that last one after every finished edit (a gesture's end, an
edit outside a gesture, a structural edit, a paint stroke) and for Fit colors now, never while a gesture is
open. Independent captured staging supplies controls, labels, probes and cells asynchronously; those maps do
not hold the mutation pump. The control read is sampled, one in flight per output, so the dock can show the
previous frame until the next command. After an edit the controller keeps the last controls for display only
(dock and value-label width) while the lattice matches, so Threshold and Observed hold their values through a
drag (`getDisplayControls`). Every Threshold edit saves what's shown, so a recipe saves from the workspace
with no wait on controls, and a saved value under Auto is only the first frame's start. A threshold or bound
goes to the GPU only when Auto doesn't own it (fx-cecu). Readings hold between reads: value labels stay on
their nodes through pan and zoom (fx-e2ww), and the cell diagram and probes keep the last reading until its
replacement lands, clearing only when position, output or cell changes (fx-20jg).

`model/field-generation.ts` owns the shared session/document/update identity and equality rule. Probe
geometry, workspace intent and request identity remain distinct because they can change at the same field
generation. `model/complex-field.ts` owns orbital quantum admission; shader compatibility exports reference
that rule.

<a id="execution-owner"></a>Rendering runs on the main thread (fx-xp38, ruled 2026-11-06): the execution
module is an instance there (`FieldSession`, `runtime/field-session.ts`) owning GPU fields, solver state,
composition and canvas rendering, and the rendering worker and its session protocol are gone. One FIFO chain
inside it runs every operation that touches the GPU or the scene, since the GPU context refuses concurrent
calls; events reach the controller through a callback that catches a throwing handler. The
[frame loop](#frame-loop) runs on it. Measured at 120 Hz, the main thread matched or beat the worker, and
Firefox's worker canvas lags without bound when the GPU falls behind while its main thread paces itself.

One command runs in one order: plan and check on the CPU, then write Flow, inputs, field and Auto in place,
publish the scene, and draw. A refusal in the planning part (a bad document, compile planning, a limit, scalar
bounds with no 32-bit value) leaves the scene as it was and adds no history. Past that point nothing is staged
and a failure has nothing to restore; Undo or Reset is the recovery. A view that cannot draw reports as a draw
error on the published scene, and its setting stays. A Flow velocity output forces direction shading and
ignores contour, point classes, levels and gradient arrows; a phase-density output ignores gradient arrows, so
neither draws an error for those flags. The Look panel's Shading list disables, with the reason beside it, the
drawings an output type does not accept (`accepts()` and `reason()` in `model/quantity.ts`, as Wave phase's
availability is): a Flow accepts direction only, and its reason points to the speed, divergence or curl picks;
the same check greys the look presets. Bound pending jobs, buffers, shaders, trails, probes and
instrumentation. Pose, gain and ordinary parameter changes update numeric inputs without recompiling shaders.
Adding or removing a source, enabling or disabling one, or changing a formula kind changes the generated
program, so it compiles anew. A merge does not (fx-nyt9u): the source it removes keeps its place at zero
strength (`spatialStrength`) under a combine where zero is the identity (`mergeDropped` in `field-plan.ts`:
Sum, Saturate, Subtract, RSS, Strongest); under Mean, Product, Min, Max and the shape methods a zero operand
would change the answer, so it drops out and the program compiles anew. A live edit never freezes the picture
(fx-9zwh8): shaders are compiled ahead and the scene changes in one commit. The pump sends a forward edit with
`editAhead`; when the new program's pipelines are not in the caches (`pipeline-cache.ts`: the evaluator's
compute pipeline by code, each view's display pipeline by code), the session starts them and answers
`compiling` before it touches the scene. The edit stays at the head of the queue, the stages that must follow
it in order wait, and advance and draw go on with the drawn scene, so lattice, outputs, Auto, ribbons and
grids (with their old bound entries) keep running on the old program. When the pipelines resolve, the next
pass commits the edit, newer compatible edits joining it, so only the newest program swaps in; the swap is the
commit, atomic per scene. Recorded edits (property edits that each own an Undo step) stay sequential and never
supersede one another: two quick adds each compile and appear in turn. A compile the driver refuses rejects
the queued edit like any refusal, with the scene untouched. A merge under a combine that drops the absorbed
source changes the program inside `advance`, which cannot wait: until the new program's pipelines are ready
the scene packs the field with the merges of the last committed state (`programState`: removed set and
absorbed strengths), so the picture is the pre-merge field while positions and time go on; a refused program
is reported by the next advance as a rejection, which pauses playback, so nothing retries every frame. Every
path that builds pipelines commits the same way (fx-k32ol): Undo and Redo, a scene load, and a workspace
change that gives a view a new Look (a display variant, ribbons, Marching squares). The set compiled together
is the field's compute, each visible view's display with its ribbon and particle step, the recording point
probe's read and the medium pass of the grids that keep their adapter; a failure in any discards the set and
keeps the drawn scene. Undo and Redo steps commit one after another, each its own step and each when its
pipelines are ready (fx-pewd3; a request that waits stays at the head of the queue). Each program-keyed cache
keeps the newest `programCacheLimit` (16) programs, so a held Undo through a realistic history replays older
states from cache: only structural edits and formula changes change a program, property edits never do. A grid
a commit creates has its solver's pipelines compiled in the same set (one shared set per solver per device).
Memory: a cached program holds about 52 KiB of shader text in the page (measured: 999 KiB over 19 programs),
so a full cache is about 0.8 MiB; there is one evaluator cache, a display and a particle-step cache per view,
a medium cache per grid and one probe-read cache, so two views and a grid can hold about six full caches (~5
MiB) page-side. The driver's compiled-pipeline memory cannot be seen from the page and is unmeasured. In
Firefox the picture still holds while a pipeline is built: Firefox withholds the page's frame callback (rAF)
for the whole compile of any pipeline, compute or render, while the page presents a canvas; timers keep firing
and compiles run one at a time (Mozilla bug 2083376, fx-htus0). The gap equals the compile time, about 200 ms
for the art pipeline of a three-source scene, and the page cannot avoid it, only shorten it: compiling less
per edit (the marching-squares gate and pruned WGSL) cuts about 45%. An edit's pipelines compile all at once,
not one per frame (fx-njw7e): pacing would cap Firefox's gap at the longest single pipeline, still 80-120 ms
on the five measured scenes, and would delay every edit in Chromium by 74-129 ms. Firefox's under-50 ms edit
target waits on Mozilla's fix (fx-3ir50); when Firefox ships it, re-measure and update this paragraph. Adding
an object compiles like any structural edit; no spare object slots are compiled in ahead (fx-cfz0n). The field
shader sums every object at every pixel; skipping far objects per tile was slower at every measured count
(fx-328rq).

The user's rule, 2026-11-04: we don't need to protect against unrealistic inputs. Code and tests carry no
guards for them. Field programs check nothing numeric (fx-i9w): no finiteness test, no 1e6 limit. Guards on
every sum and product made Metal compile for up to tens of seconds, because its compiler inlines them at each
call site (`fx-re4.22`). Overflow arrives as a valid inf or NaN; the query kernels and `readFieldGpuSample`
read a non-finite sample as no value, so statistics and Auto stay finite.

A scene holds any number of objects, and a grid any number of emitters (fx-lvsgs): more only gets slower
(frames grow linearly, each structural edit compiles about 2 ms longer per object, pair motion grows with the
square). Real failures already stop cleanly: buffers past the device's limits are refused with a message, and
a lost GPU pauses with a message until Reset. Nesting depth and painted values keep their limits.

Submission replies name the generation, poses and descriptors; captured observations carry their own
generation/time and cannot advance or rewind the scene clock.

The execution session is the sole scene publication boundary: definitions, required roots, poses/time, family
state/serials, effective lattices and generation become visible together. Family adapters own their
allocations; the shared context owns the Device and GPU operation lifetime.

Keep admitted data lifetime separate from evaluation. Reuse resident painted inputs and compiled topology
across numeric edits; only changed data/layout or recreated resources requires a paint upload. Whole
document/workspace admission is for import and structural changes, not the ordinary drag/tick path. This
belongs to the existing session and concrete adapters, without a global cache service or content hashing.

For cross-family activation, replacement carries its intended output references with the definitions. Ordinary
edits retain current consumer roots. An edit that activates a retained experiment carries its intended
workspace in the same command: the edited document and newly active branch are checked before either runs.
Such a workspace cannot change experiment ownership. Queued edits retain their originating experiment, and
coalescing cannot cross experiment boundaries. Newer workspace intent survives completion of an earlier scoped
edit. Every enabled stateful consumer advances regardless of visibility.

Context loss pauses execution. Stateless definitions can be reevaluated; GPU-only evolved state cannot be
claimed recovered exactly without snapshots/replay. Offer explicit recipe reset and disclose that limitation.

### Desktop renderer restart

G1 design target. The first terminal notification from `GPUDevice.lost` offers Restart the renderer when the
active explorer has accepted a setup. Initial startup and the generic GPU faults in
[the failure boundary](#gpu-failure-boundary) keep their existing paths. An uncaptured failure can reach
teardown before the device-loss notification. The ordering in a real driver fault is unverified, and the
generic-first case retains the existing reload behavior.

The retiring controller closes admission and retains the last accepted authored document, view settings and
camera. An accepted glide uses its authored destination because the intermediate transforms belong to the
transition. Pending replacements, previews and temporary Solo stay out of the recovery setup. In-flight
controller continuations cannot accept or publish results after the cutoff. The accepted scene Reset baseline
survives.

Finish any accepted property gesture when submissions close. An open Paint stroke publishes its accepted
prefix after the outstanding patch settles locally. No new pointer intent goes to the retired session. Copy
both authored undo and redo scopes and their retained-entry budgets into a fresh journal. Immutable entries
carry over. Each journal issues its own replay tokens. The snapshot, accepted paint and journal must agree.
Reset the simulation clock, evolution and GPU state. End the interrupted probe recording. Preserve playback
speed and loop, and return paused in Pan.

The page mount owns the active controller and primary canvas and at most one replacement candidate. The
candidate uses the existing session startup path and waits for a browser animation frame before promotion. A
visible page that stops receiving frame callbacks keeps the device-loss notice and its retry action. The frame
deadline runs only while the page is visible. The promoted controller attaches fresh canvases. A failed
attempt, including loss after readiness and before promotion, disposes the candidate and keeps the same
recovery setup and action. The first-load WebGPU alert remains separate. The mounted explorer retains its
location navigation, slots and valid view layout. Its view subtree belongs to one controller lifetime at a
time. End temporary peeks and gestures at retirement, and prevent late readiness and page disposal from
promoting an old candidate.

The current-app device-destruction probe verified terminal loss in Chromium and Firefox. Implementation checks
must cover retry after a failed attempt, actual rendering of both views, unchanged accepted edits and camera,
accepted gesture history, a queued replacement, an accepted glide, and retained slot and location behavior.
Exercise initial startup and generic terminal paths separately.

## Time, observation and rendering

<a id="frame-loop"></a>**Frame loop** (rulings of 2026-11-06, fx-6b9b): the display callback on the main
thread is the frame. It runs one bounded pass (each stage of the command queue at most once, so a slow update
cannot starve the draw), then draws once and only if something changed; commands no longer draw (fx-a7ev). The
simulation steps (fx-sqi.1) once per frame by the elapsed simulated time that frame owes (capped wall time, at
most 0.1 s, times Speed, at most 2 scene seconds; fx-os8a), Step adds 1/60 simulation second, and an update
count replaces the tick number. Particles and recording count owed fixed steps of simulated time through
`runtime/fixed-steps.ts` with no cap of their own, so trails and recording history don't follow the refresh
rate (fx-1nyb). Particles and flow tracers are drawn between their last two fixed steps by the leftover
fraction of a step, clamped to 0..1: head and tail both move, the trail fades smoothly by each pixel's age in
steps (fx-m4ha5), speed fade and colour come from the full segment, and no segment interpolates across a
respawn, so motion is smooth at any refresh rate and Speed with a one-step lag (fx-fzds). Recording appends a
sample only when an advance takes a fixed step; an edit, replacement or workspace change that alters the field
records a sample flagged `fixedStep: false`, which replaces the latest point with its own true time. Every
layer, handle and orbit path shows the frame's own state, and Pause freezes the picture where it is (fx-5cby).
No limit on unfinished frames: both browsers pace the main thread's callback when the GPU falls behind; a
limit, counting frames from 3, goes in only if play shows lag growing (fx-5du6). Values read back from the
GPU, sample-value text, probes and cells, show the latest finished read, and nothing waits for them (fx-js2f).

<a id="scene-clock"></a>**One scene clock** (rulings of 2026-11-07; the frame cap, the end of the part step
caps and the Speed range, fx-os8a; wave slices too, fx-0ll). Exact fields stay per frame (fx-1nyb). Each grid
solver and falling ribbons step in their own fixed slices, sized by their equation and re-sized only at edits,
so results don't vary frame to frame; all advance the same scene time (fx-yino). Gravity and Coulomb masses
step by leapfrog in fixed slices (fx-2boih, fx-r9c). (fx-7brc2, ruling fx-5qsqi): the rate is a scene part in
Quality, any whole number from 1 to 10000 on a log slider, default 240, Fast 60 and Accurate 960 (values and
evidence: README Layers and inspection). It is `FieldDocument.sliceRate` (absent is `defaultSliceRate`, as
`symmetry` absent is None), read with `sliceRateOf(document)`, saved in the recipe's scene and set by the
`set-slice-rate` edit; a scene load replaces it. `advanceSpatialState` takes it as a required argument.
`lastSlice` records the rate and slice index it was stepped at, so a change mid-play holds the drawn pose
until the next slice and then glides on. Poses never jump or clear, but the drawn pose can step forward by up
to one slice of the old rate, and slices count from absolute scene time, so a change drops or adds under one
slice of motion (fx-p70uk). Each slice splits into equal substeps where a pair passes close, the count from
the pair rate sqrt(k / r³), k the pair's effective constant (Force strength included), r floored at the pair's
core: the mean of the rate at the slice start and at a trial end, η 0.02, at most 16 a slice, or down to
1/3840 s at slower rates, so the count depends on the slice's start state alone and frame splits still never
change a path. Each slice's closing accelerations open the next (`pairCarry` of the spatial state), reused
only while every body still matches, so an edit, merge or drag recomputes them. (fx-wfhdx) Every other motion
steps in the same fixed slices, counted from absolute scene time (`sliceAt`), so the poses at a scene time do
not depend on how frames split it; a step under the leftover of a slice moves nothing. Each group steps
together per slice, the nodes that share a motion as one batch whose force loop reads slice-start states.
Every layer, marker, handle and orbit path reads `drawnPoses`: one pose per object blended between the last
two slices (`lastSlice` of the spatial state) by the leftover fraction of the slice, clamped to 0..1, one
slice behind. An object whose pose a drag or edit replaced, or that a merge moved or removed, shows as it
stands; Pause keeps the time, so the picture. The session commits `drawnPoses`; motion itself, edits and drags
step the unblended poses. Grid emitters and their history read the drawn poses too, until fx-obvkc gives them
the per-slice poses. The profile before building (fx-68syp) is in the item fx-wfhdx: the batched slice step
was cheaper than the frame step at 32, 64 and 128 Cluster objects, Speed 100, in both browsers. An elastic
bounce splits its slice at the contact time (kick-drift-kick segments, contacts found on the curved relative
path, overlap the split cannot explain left to the push-apart fallback), so a single bounce keeps its energy
within 1e-3 and resting clusters stop gaining it; the close-pass substeps compose with this (fx-c1p92,
fx-imupa). The Time slider and its readout are pending (fx-htwrn: rewinding what was played, about 30 states a
second over the last minute, reaching back to the later of one minute and the last edit, fx-5qsqi; fx-uypbg:
on a grid scene a drag previews and release recomputes exactly, fx-944fh); the slider will span the current
lap. Loop is a seconds field with quick picks, off by default; a lap ends in a cut that is a Replay (fx-h3tqg,
fx-whkvl). Replay, beside Reset, restarts motion and grids and keeps your edits (fx-ntovi); Loop sits under
More in the bottom strip (fx-v5mny). (fx-8dj) Replay is the session command `restartTime()` (poses from the
current document, every grid restarted, Auto re-fitted, a new recording stream, no history entry);
`playback.loop` (seconds, absent or 0 = off) makes `advance` run it when a step reaches the lap length,
dropping the overshoot. Particles restart with it through a restart count the view reads, so Restart at time 0
restarts them too. Loop has quick picks (off, 5, 10, 30, 60 s) beside its field, and a scene definition may
set `loop` and `breathe`. Speed reaches about 100×; one cap on scene time per frame, 2 scene seconds, keeps
frames responsive and reaches 100× down to 50 frames per second; Speed shows the rate actually reached when
the cap binds (fx-9o26, fixing fx-os8a). Frames that arrive while a pass runs add at most 0.1 s of wall time,
so a stall slips. Particles drop a backlog past their lifetime setting in steps (160 by default), the longest
any of them lives. Particles and ribbons draw between their last two fixed steps by the leftover step fraction
(fx-ay9ht), one step behind, so they glide at any refresh rate and Speed. Speed is a number field from 0.1 to
100 that reads "(reaching N×)" beside its value when the scene time taken per real second over the last 2 s is
under 90% of it. A stall clears that window, so it reads as nothing, and the readout never shows below 10
frames per second. Where a frame takes longer than 1/30 s, scene time slows until it does not, down to a
quarter of Speed (`model/slow-motion.ts`), with a note over the bar; a scene that gets no more frames by it,
as in a browser that limits them itself, has its Speed back after about a second. Fast-forward is tap for
burst, hold to boost (fx-2k31, fx-rr1zr): the B key boosts at press; a release before the hold threshold (0.4
s) continues as a 5 s burst, a release after it stops, and a press during a burst ends it at release. The
boost sets Speed to 100 on the one Speed control, held by the controller and never in the workspace, so a
saved scene or link never carries it. Threshold and burst duration are browser-kept app settings
(`source/fast-forward.ts`, like `display.ts`), shown under Display on the Look tab. Blur ends a press still
down and starts no burst, but a running burst runs out its time; dragging Speed ends the boost. Its button
placement goes to the GUI revision round.

Catch-up is bounded, not reported: wall time per frame clamps at 0.1 s, so a stalled or hidden tab resumes
without catching up (user, 2026-11-07; the playground rule outranks the earlier reporting rule). Disable
freezes local evolving state, while global analytic time continues. Views never double-step shared producers.

Solver resolution and physical domain size are separate. Refine (fixed domain, finer cells; the default) and
Expand (fixed cell size, larger domain) are explicit operations; neither changes the meaning of
display/analysis Samples. For grids (fx-0ll) a size edit is Refine and an extent edit Expand, and both
resample the running state in place ([grid foundation](field-experiments.md#grid-foundation), Undo).

Analyze every new committed field frame for Auto using bounded GPU summaries. Camera-only redraws reuse the
summary. Auto's math is `fields/field-auto-policy.wgsl`: an envelope on the range that follows a new extreme
at once, keeps it for Hold (default 3 s), then lets go over Memory (10 s), and an age-weighted histogram
(Otsu) that is re-binned onto the range as it moves; the result eases over Attack (0.5 s). Defaults are in
`auto-threshold.ts`; all three are scene time. Memory 0 still eases over Attack; Memory 0 with Attack 0 is the
moment-by-moment fit (fx-dgrz). The effective record also carries the eased remembered range, which Fit field
colors read; Follow threshold keeps its padded Auto bounds. The CPU oracle for this lives in
`test/fixtures/auto-threshold.ts`. No independent analysis-Hz setting. Rendering consumes this policy in GPU
state, with generation-tagged asynchronous observations for controls. Capture observations before source
buffers are reused; do not relabel them as a newer frame. Preserve each committed point-recording sample
through bounded batching rather than dropping frames during readback. Paused inspection may await its
requested observation. Keep observed Auto, conservative bounds, estimates and manual policy distinct.

GPU renders numeric field reconstruction, shading and heavy overlays. Canvas 2D presents text, handles and
cell diagrams from bounded observations using shared coordinate transforms. Classic marching-squares straight
geometry and smooth bilinear-field boundaries remain explicitly distinct. Sample/cell queries return the
actual committed values; reconstructed point queries identify their meaning. Interpolate scalars, vectors and
complex components before deriving colors/angles. Dominant-source identities remain categorical.

Art evaluates the same GPU field functions at rendered pixel positions
([One art field](#rendering-direction)), with no display sample count. The analysis grid stays explicit for
marching squares, classification, sample labels and cells. Painted fields and evolving simulations keep their
data lattice and reconstruct it for display; more display pixels create no simulated information. Render
quality, analysis resolution and solver/data resolution have separate owners.

The workspace holds each view's analysis density (`samples`) and an optional scene override,
`analysisPresetOverride` (Contour Lab requests 16). Effective lattices derive from the density, the override
and family/device caps; an explicit density edit clears the override. Recipe imports restore the saved
densities and override subject to later user intent. Analysis changes never alter painted data or solver
layout.

Cross-family observations also identify their output/projection and a session-unique lattice id, which changes
when the density step changes, even at the same field generation. A pan, zoom or resize moves the grid's
origin and extent but not the id, because no node changes its value. Pending batches and caches must match all
three. Probe histories reset on output/projection, units, reconstruction, relevant geometry or lattice
changes. Cell inspection borrows threshold/ambiguity only from an accepted scalar view of the same output, or
receives them explicitly; a phase-density view supplies none.

Flow's resolved frame maps reference-square positions as `F(q)=c+sR(q−½)`. Its world velocity is
`sR·u(F⁻¹(x))`, with the existing y conversion applied once. Frames prescribe an Eulerian velocity field
without an added frame-carry term. Ribbons read that field where they are, through the view's art program, so
they need no Flow state of their own.

Sample-value text uses a separate pointer-transparent Canvas2D presenter. Labels sit on absolute multiples of
a pixel-spaced stride, so a pan moves them and never reassigns them. The existing execution pump reads the
field directly at the world positions of the labelled nodes, at most256 per request, and publishes the finite
observation atomically for one committed generation. Each nonempty batch packs into one small GPU
target/readback; empty queries allocate/read nothing. Nothing waits for that set (fx-js2f); interactive probes
and newer edits retain priority between batches. Scene, geometry, visibility and generation changes discard
partial reads. A paused rejected edit restores a missing read of the retained field; failed gathers pause
without an automatic retry loop. Recipes keep the optional values visibility, defaulting to off. Font spacing
and clipped absolute anchors are display rules; returned Float32 values are not rounded.

Views reuse one committed field and execution state. Resize/DPR changes rendering resources rather than solver
layout. Timings distinguish CPU submission, GPU execution, field commits and actual presentation.

## Editing, recipes and UI

One authored-document history records user transactions. Coalesce a gesture/stroke; exclude ticks and
per-frame observations. Moving-object Undo restores its previous authored setup and restarts only that
object's affected motion; the shared scene clock continues. For a group transform, only the patched group's
motion restarts; members retain their current local motion. Redo restores the authored endpoint and restarts
the same affected motion, mirroring Undo. Both also restart a grid that reads the object only at its start
(`gridsStartedBy`), as a Pan drag's release does. Do not apply stale inverse pose deltas after motion or imply
exact simulation rewind. Canvas transform edits keep motion running by default. Canonical spatial edits store
absolute authored property endpoints; canvas pointer deltas are transient input. Numeric controls and history
use that same operation rather than separate durable transform commands. Restoring a deleted object recreates
its authored setup and restarts it, without a runtime snapshot. A motion edit (`patch-motion`) lets every
object whose resolved motion changes continue from where it is under the new settings, forward and on Undo and
Redo (fx-9khvq). For a group's member motion that includes members naming a mode without settings, which
inherit the settings, and members of nested groups that inherit. The pose, its velocity and its motion clock
carry over and the new settings apply from the next step; an object entering Orbit takes its path over through
where it is, phase from its position about the path's centre and both radii scaled to reach it; when that
ellipse would leave its motion box, the radii shrink just enough to fit and the orbit's centre moves so the
path still runs through where the object is, and the drawn path shows the moved centre (fx-jij45). A path with
a zero radius takes over the same way, keeping its radii. An object outside its Wander region, on entering
Wander or after the radius shrinks, returns into the region smoothly instead of snapping onto its edge:
outside, only the restoring term acts (no noise) and the edge projection waits until it is back inside
(fx-y49gg). Replay (fx-ntovi) is the way to see the new motion from the setup.

An amplitude group's Combine switches `coherent-amplitude` and `incoherent-density` as one undoable "Combine"
batch of `replace-aggregate` operations (the group, and its scalar parent's read of it). Operands are checked
once at the end of an edit batch, so op order does not matter; an option the edit would refuse shows disabled
with the reason. There is no per-child read row: phase and signed amplitude are Preview output picks.

Undo covers edits to the scene only. View settings (Threshold and its range, camera and zoom, speed, tool,
probes) have no Undo step; after a Threshold drag, ticking Auto level is the way back (fx-drh4). The one
exception is a view whose output a Combine switch removes (Sum densities has no phase): the view follows to
the object's first Show pick, and Undo or Redo of the Combine moves it back the same way, so it returns to
phase × density with default bounds, not its earlier choice (fx-3r6). The message after Undo or Redo names the
step it reverted, e.g. "Undo: Paint stroke" (fx-2c44). A drag's name is its control's panel label ("Size",
"Strength", "Offset"), and a canvas drag reads "Move". Names sit beside the gesture keys, which keep deciding
which consecutive drags merge into one step.

In Edit, a press on an object that is not selected selects it (fx-5bm8g, ruling fx-o63iy). Pointer travel past
about 4 CSS px then starts the same drag a selected object gets, from the press point; a release under that
travel is a click: it selects, never reaches the release path, and leaves a moving body moving. Dragging a
selected object is unchanged, and throw on release (fx-oi6xf) applies only once a drag started. A press with a
modifier key only selects or extends the selection.

In Pan the same drag works without selecting: `grabAt` (`app/source-marker-plan.ts`) picks the object from the
document, so it also works when the Look hides objects. A shape is taken anywhere on its body, a point source
within 22 px or on its skin, and the closest wins, then the topmost. A cut, an intersection or a union inside
a union is one body and moves whole, as does a group of more than two emitters. Grids, painted fields, noise
and plane waves fill the view and are never taken, nor is anything in the preset's `fixed` list. On release
the grids that read the object only at their start restart (`gridsStartedBy`). Decor props move the same way,
except wires. A press that takes no object but lies in a `fluid`, `house`, `two-liquids`, `splash` or
`shallow-water` grid stirs it (`canStir` in `app/main-controller.ts`; water that still waits to be let go does
not); any other press pans. Shift-drag and the middle button always pan, and with Hand two fingers move and
zoom the view.

Climb on click (fx-dxqml, fx-ztigh; `climbSelection` in `app/source-marker-plan.ts`). The canvas hits only
leaf markers, so a group is picked by climbing. A press on a piece the selection does not cover selects the
piece. A click (no drag past the threshold above) on a piece the selection covers, whether it holds the piece
or a group around it, selects the next enclosing group; past the outermost group under the scene root the next
click selects the piece again. The scene root is never taken this way. A press on a covered piece keeps the
selection, so the drag that follows moves the group; this includes a press on the move grip when it sits on
that piece's marker. Ctrl, Cmd and Shift extend as before, and Alt does not climb. No saved field, layer flag
or drill-in state: the selection is the state. A nested body takes two or three clicks; a scene's own
container groups (the scalar aggregate, a grid scene's obstacles group) are groups like any other.

Undo and Redo use the current scene's chronological journal. An accepted scene replacement or Reset starts a
fresh journal. Rejected commands preserve it. Paint strokes and ordinary object edits replay in their accepted
order.

Send stable-id semantic property edits and bounded paint-address patches through the existing session. The
session checks them against its resident definitions. An unrelated drag or gain edit can reuse unchanged paint
data across the scene; bulk import/resize/save may remain bulk operations. Bound/coalesce pending gesture
targets, retain final pointer-up, reject stale accepted bases explicitly, and publish history only after
success. This is a targeted protocol extension, not a generic patch language or second cache authority.

Remix (the Mutate action, fx-tlz3j) prepares an immutable seeded native gain/softness edit, plus size and
position for stationary fields, in `model/scalar-remix.ts`, limited to the selection's subtree (else the whole
scene) and scaled by an Amount of 5% to 100%, and submits it as one edit, so one Undo step. Disabled objects,
painted producers, moving objects' transforms and motion initialization retain their owners and values. Bounds
are relative per invocation, not lifetime caps. Each press uses a fresh seed shown in status, while recipes
store the resulting authored values. A newer Remix invalidates older pending file reads through the existing
import revision.

Save versioned recipes containing definitions/settings/seeds, painted authored samples and relevant workspace.
Reopen initializes the recipe, not an arbitrary evolved state. Validate imported structure, finite values,
sizes, ids, bindings, cycles and versions before commit. Offline files and bounded static URL fragments need
no service. Remix is one validated, seeded, bounded edit transaction. Point/line/time probes have typed
outputs, generations, validity and bounded histories.

The app shares the versioned recipe through a UTF-8/base64url fragment, capped at64KiB; larger recipes use
JSON files. Initial navigation and later fragment changes reuse the file-import validator. A newer
import/scene choice supersedes a pending file read. Copying a link leaves the current page address unchanged
and keeps a selectable link when clipboard access is unavailable. These links restore authored
setup/workspace, not moving poses or evolved state.

Scalar and angular measurements use bounded generation-tagged direct reads: one compute entry composed from
the output's display code evaluates the field at each world position, so a value is exact between nodes and
off the grid. Each point/profile request asks for at most 64 world positions; cell inspection alone reads the
grid. Profiles are captured on request. Optional point recording observes each advance that takes a fixed 1/60
s step (60 samples per simulated second up to speed 1), retains at most 512 samples, and replaces the latest
value on a same-time edit. Its plot updates while recording (fx-bnm): the session reads unread samples as soon
as the previous read lands, one read in flight, so samples that pile up behind a slow read come in one batch
and the tail lands even when the scene pauses. The 512-sample ring stays the limit, and an update waits only
while it is full. Measured on one Mac playing Droplets (fx-69g): 60 reads per second of one sample each, read
latency 1.3 ms in Chromium and 3 ms (p95 7 ms) in Firefox, update time within 0.08 ms of not recording and
frame pacing unchanged in both. View-only redraws do not record. Pending responses must match scene, geometry
revision and committed generation. Workspace recipes optionally retain point/line geometry in world
coordinates and recording preference; histories/readings are transient.

Probe presentation uses the current pane's visible numeric readings in layer order. An explicit cyclic Field
angle comes first; a Phase × Density view keeps Density before Phase. The point and momentary cursor read each
distinct scalar or angle. The line defaults to the first reading, or its saved choice while that reading
remains drawn. A raw vector or amplitude alone supplies no numeric reading; a drawing's explicit projection,
such as Speed, Density, Direction or Phase, can supply one. Angular values use radians and invalid samples
remain gaps.

Placed probes display their readings on their own panes in any tool, even with the panel closed. During
playback the line and point re-read through the same bounded observation turns as the cell and contributions.
Point recording uses the first drawn numeric reading and its fixed-step clock. Other point readings keep
updating. Line profiles retain the last four changed profiles until the geometry or reading changes. Angular
profiles use a fixed −π..π axis, break at wrap seams, and color the time plot with the matching periodic
Twilight palette. Earlier valid point and time histories remain visible when the current Phase becomes
unavailable; the current sample and transient line profile show the unavailable reason and missing values
remain gaps. The cursor readout queues current-position readings through the same observation gate and yields
to a pending Alt-click.

The Loop probe owns one closed, world-space polygon on one pane in the v3 workspace. Its unfinished vertices
and readings are transient. It measures the pane's subject with the published field buffers and effective
analysis spacing. Circulation and curl use the counterclockwise convention. Flux and divergence use the
outward convention. Reversing the vertices preserves all four readings. For an ordinary scalar the piecewise
endpoint differences telescope to zero on a valid closed boundary. Angle, complex and masked inputs give an
unavailable result wherever the corresponding measurement is undefined. The Loop observation shares the
existing queue and keeps its geometry plan until either the polygon or effective lattice changes. A GPU
workgroup reduction covers signed boundary samples, full interior row spans and fractional edge cells, and the
capture maps only the compact result.

Opening a recipe replaces the document and workspace whole, and an obsolete scene load can't restore its
workspace. Dragging the threshold or unticking Auto level fixes the range at what's shown; ticking Auto level
or picking Auto range resumes both, dropping a typed range (fx-yihx). Typing a bound keeps Auto level
(fx-cecu). The GPU clamps the effective threshold to the effective range, so a typed range limits Auto level.
Alt-click sets the clicked pane's chosen scalar threshold to the value under the cursor (fx-gz4mr). When that
value lies outside a typed or dragged (frozen) range, the range widens just enough to include it, so the
contour runs through the point (fx-m11pm, fx-rt6tn; Auto range stays as it is). Like every view setting it has
no Undo step (fx-drh4); picking Auto range or typing the bounds again is the way back.

Breathe (fx-8dj) is an optional `breathe: {amount, period}` on a scalar view's policy (absent = off; defaults
0.45 and 7 scene seconds); it is a view setting with no Undo step. Each update the session computes
`amount·sin(2π·frac(t/period))` from the published scene time and the finalizer writes
`level = clamp(threshold + offset·(max−min)/2, min, max)` into the effective record, never reading it back, so
Auto and the stored threshold stay the centre. The view patch, the cell capture and the captured controls all
read `level`: picture, cell inspector and dock readout cannot disagree. The dock slider shows and edits the
centre; its Level line shows the swept value.

Fixed scalar color bounds are a separate workspace setting. Their accepted pair drives view-only redraws;
incomplete drafts and local errors remain editor state and are never serialized. Color edits do not advance
the field, change threshold policy or append probe observations.

Preact owns controls and panels; Signals hold small document/workspace/status state. Semantic commands belong
to the controller, whose one pump executes them. `app/field-command-queue.ts` owns what is queued,
`app/probe-coordinator.ts` owns probe, cell-inspection, point-recording, cursor-chip, live line-profile, Loop
and one-shot value (Alt-click threshold) reads, and `app/value-label-coordinator.ts` owns sample labels. GPU
grids and particles are not reactive UI state. Canvas identity remains stable across component updates. Finish
scene curation after mechanics and the cross-feature GUI refinement last; intermediate controls must still be
usable.

## Orbital coefficients

Complex coefficients stay free and live as typed, with computed normalization status and an explicit Normalize
button (fx-esb). Scientific orbital presets still start normalized; only a distinct shared orthonormal basis
supports the normalization certificate. Do not retain a whole-form Apply gate.

## Build

Use pnpm, pinned versions and its lockfile; direct dependencies require the user's allowlist. Ordinary
TypeScript modules and standard Vite configuration build the static site in `dist/`. The user removed the
single-HTML/offline requirement; external scripts and styles are expected. Use relative asset paths for static
project-subpath hosting. No dependency patch or custom single-file builder is required. Type checking is
independent of Vite transpilation.

GUI integration tests exercise the built HTML through Vite's standard public-file serving; build before
browser/all tests. Numerical and resource-owner tests import their source modules. Keep the static delivery
contract under test instead of relying on an iframe's development-module graph.

WebGPU is required: a client without it gets an explanation (`app/webgpu-required.tsx`), with no fallback
backend or legacy link.

Canvas presentation textures are acquired immediately before synchronous submission, after asynchronous
private-frame preparation, because a texture held across that preparation can expire.
