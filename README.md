# Marching Squares Explorer

Open `marching-squares.html` directly in a browser. The page contains its CSS, JavaScript, worker code, palettes and notices; no server or runtime dependencies are required. Build output stays at this stable path so F5 loads the latest build. The verified v3 checkpoint is `versions/marching-squares-v3.html`; v2 is also retained in `versions/`.

## Build and test

Use Node.js 26:

```sh
node build.mjs
node --test source/test/*.test.mjs
```

The build strips TypeScript and embeds everything into the root HTML. No package installation is needed. `source/index.html` owns markup and styles; `source/main.ts` owns the controller and Canvas 2D renderer. `field.ts` owns native functions, combination and motion; `sampler.ts` and `field-worker.ts` own worker requests. `ranges.ts` and `auto-threshold.ts` own range analysis; `visuals.ts`, `colors.ts` and `palettes.ts` own visualization calculations. `scenes.ts` owns complete scene profiles. Tests live in `source/test/`.

Unit tests simulate UI/canvas state; worker tests run real Node workers. Browser acceptance uses Playwright against the generated file, with desktop and emulated touch layouts. Browser launch requires elevated sandbox permissions in this development environment. Temporary screenshots, profiling scripts and logs live in ignored `.scratch/`.

## Workspace and controls

Field, sample count, combination and threshold controls stay above the canvas. The right side shows the contextual editor and expanded Field settings/Layers; narrow screens stack them below the plot. Edit shows sources or paint tools. Inspect shows the selected cell, classifications, case number and optional enlarged diagram. Only Inspect highlights that cell.

Choose 16, 17, 32, 64, 128, 256 or 512 samples per axis. There are one fewer cells per axis: 16 samples put a cell at the center, while 17 put a sample at the center and give 16 cells. Most scene changes preserve your chosen sample count. Contour Lab temporarily uses 17 for cell inspection; leaving it restores your preference. Painted mode starts with 16 samples.

Zoom with the slider or wheel; pan with Pan or Shift-drag; Fit view restores the whole field. The plot normally has an 8 CSS pixel inset. Sample labels add a small text gutter while retaining the same shared drawing/input transform. Hints overlay the plot and never move it. Arrow keys change focused dropdowns directly, skipping disabled options; Enter, Space and Alt+Down retain normal opening behavior.

Diagnostics show FPS, worker computation, delivery/queue/unpacking overhead, drawing time and simulation time. FPS uses a rolling redraw window reset on scene changes and playback changes. Timings are observations of the current browser, not guaranteed frame rates.

## Threshold and color ranges

Living scenes start with useful Auto settings. Auto chooses the actual threshold and observed range, rather than using the maximum possible overlap as the default slider domain. Most scenes use a stratified histogram threshold; wave/ring/atom scenes use an explicit relative level, and signed charge scenes preserve zero. Analysis visits at most 4096 values approximately 30 times per second. Bounds expand promptly and contract only after sustained spare space; level changes are smoothed.

Dragging the threshold disables Auto and freezes its range. Turn Auto back on to resume adaptation. Field settings also retain Full source bounds, Estimated sampled layouts, manual bounds, and Fit current range. Full bounds derive conservative native-function intervals; unknown custom functions use the estimator. Estimates examine reproducible layouts and are not guarantees about every future field. Fit current range includes padding and then stays fixed. Each field mode retains its own threshold/range. Normal threshold steps are 0.01; narrow ranges use finer steps so small custom outputs remain usable.

Heatmap and level-contour colors share one value mapping. Fitted colors can use a separate range from the threshold control; Fit colors refreshes it, and Threshold range restores the shared domain. Color boost optionally increases low-value contrast. Scalar palettes include Viridis, Magma, Inferno, Plasma, Cividis, Batlow, Berlin, grayscale and Classic blue–amber. Berlin keeps its neutral pivot at zero. Cyclic phase and field-slope direction use Twilight. Attribution is embedded in the HTML and in `THIRD-PARTY-NOTICES.txt`.

## Sources and formulas

The source checklist supports All and partial selection. Ctrl/⌘-click toggles canvas membership. A normal click selects a source or keeps an already selected group for dragging. Dragging moves the group; orbit and wander regions translate with it. Empty-space clicks clear selection unless modified. Up to 12 sources are supported.

Small source-center hit targets remain available even at zero strength, without a contour or with markers hidden: 12 CSS pixels for mouse/pen and 22 for touch. Away from those handles, body picking requires the visible above-threshold region, then chooses the strongest absolute contribution. Distant Gaussian tails do not select sources.

Shape, size, strength, softness and color edits apply live to the selected group, changing only the edited property. Mixed values are indicated. Native functions include Gaussian, ellipse, ring, square, diamond, ripple, cone, heart, bat silhouette, star, flower, coherent noise, fractal noise, and horizontal/reverse/vertical/radial waves. Displayed code comes from the functions themselves. Soft silhouettes cross 0.5 at their outline and merge through continuous tails. Heart and radial silhouette distances are approximations, not uniformly Euclidean distances.

Custom JavaScript accepts `(x, y, t, softness) => value`; three-argument functions remain compatible. x/y are local coordinates divided by source size; t is simulation time in seconds. Strength multiplies the function output. Contributions and final samples must be finite with magnitude at most 1,000,000. Code should be deterministic and free of side effects.

Custom drafts apply after a 350 ms typing pause. Invalid drafts preserve the valid scene and show an editor error. Changing selection cancels queued drafts. This is trusted executable JavaScript, not a security sandbox. Compilation/evaluation run in a terminable worker with a two-second watchdog; a timeout preserves the scene and pauses playback. Correct the code, then resume.

## Scenes, motion and field composition

Twenty curated scenes cover droplets, Li-7 nucleus, active cluster, ring, noise, terrain, four wave experiments, holes, seeded random shapes, vortex, flow garden, four signed-charge experiments, Contour Lab and a compressed solar system. Only the Soft shapes scene was removed; all its native shape functions remain available.

Loading/resetting a scene restores its sources, time, combination, threshold policy, motion settings, palette, shading, layers, playback, selection and camera together. Most scenes preserve the user's sample preference. Reset restores the current scene. Reload starts with the complete Droplets profile, overriding browser-restored form values. Scenes are scalar-field illustrations, not physical simulations. Nucleus has three protons, four neutrons and three bounded wandering electrons; its core particles also move. Solar system has the Sun and eight planets with compressed distances and speeds.

Motion includes drift/bounce, active Cluster, Collapse, Vortex, noise Flow, repulsion, Orbit, bounded Wander, cursor attraction and stationary sources. Cluster exposes cohesion, spacing and activity; Vortex exposes circulation and radius; Flow exposes frequency and change rate. Activity zero permits a cluster to settle. Stationary source positions do not freeze time-dependent functions. Pause freezes time; Step advances 1/60 second independently of playback speed. Hidden tabs and Painted mode do not advance the living simulation.

Combine sources with sum, mean, maximum, minimum, product or root-sum-square. Signed strengths/functions are supported; root-sum-square is nonnegative. Empty scenes produce zero for every method. Preview isolates a source's contribution while preserving and validating the complete scene.

## Layers and inspection

Choose no shading, Threshold fill, opaque scalar heatmap, source-color mixing, wave phase or field-slope direction. Weighted source mixing preserves contribution colors; additive mixing intentionally clips bright overlaps. Negative sources still affect the scalar field. Phase is available for native wave functions; combined phase uses signed weighted phasors and fades destructive interference. Field-slope direction points uphill, not along source velocity, and fades flat areas.

Optional overlays include the active contour, 2–16 level contours, gradient arrows, grid, point classes, sample values, source markers and orbit paths. Level contours follow the heatmap palette and value mapping; the active contour is emphasized. Arrows point uphill, suppress unreadable tiny marks and fade small arrows smoothly. Density is configurable. Point classes need at least 8 CSS pixels between nodes. Values show a readable subset, centered on their real nodes including the field edges. Sample values and sampled-range diagnostics use two decimals; tiny signed values display 0.00.

Values equal to the threshold count as high. Ambiguous cells can connect high corners, low corners, or follow their bilinear center. Inspect shows the selected cell's values, case, edge crossings and resulting segments. The threshold-fill mask uses bilinear interpolation, so its coarse-grid boundary can differ from straight marching-squares segments.

## Painted fields and integrity

Mode switching retains painted values, sample count, threshold, selected cell and undo history, and retains the living scene. Paint grid points with the chosen brush value. Undo restores a whole stroke via the button or Ctrl/⌘ Z outside inputs; up to 100 strokes are retained. Changing painted resolution interpolates values and clears history. Reset/pattern changes replace the field and clear history. State is held in memory and is not saved across reloads.

Overlapping live edits compose in one desired scene. Sampling and scene metadata commit atomically; stale responses cannot overwrite newer edits. Failed requests preserve the last valid scene. Dragging coalesces pending targets while displaying intermediate results and retaining the final pointer-up position.

## Performance

The renderer uses Canvas 2D, cached grid/contour geometry, reusable image buffers, batched point/arrow drawing and idle redraw suppression. Paused level contours can reuse one raster across threshold changes; animated fields draw them directly. Native Gaussian and noise grids reuse repeated calculations. Field, color and phase results use transferable buffers; public field rows remain ordinary arrays. SharedArrayBuffer is not used: the standalone file does not provide cross-origin isolation. Transfer avoids cloning the large payload, while packing/unpacking and drawing still cost time.

On this machine, Chromium Terrain at 512 samples reduced worker sampling from about 20.6 to 8.7 ms and round-trip time from 32.9 to 17 ms after native-grid reuse and packed transfers. These measurements exclude drawing; terrain levels still add substantial rendering cost. Firefox Canvas paths remain substantially slower in several dense scenes. Cold Waves startup and high-resolution animation remain performance investigation targets; no fixed FPS promise is made. A Rust/Wasm or GPU backend has not been introduced.
