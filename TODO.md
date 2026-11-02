# Outstanding work

## Version 3 checkpoint

Released as `versions/marching-squares-v3.html`, with the same artifact at root `marching-squares.html`. 307 model/worker/UI tests pass, all 20 presets have desktop/touch browser checks and 0/10-second screenshots, core mouse/touch interactions pass, and independent integration findings are closed. Known performance limits remain below.

## Authorized next pass

- Refine the GUI after the release. Implement the ratified Scene/Look split: recommended Look on scene load, reusable Looks and Keep current look. Improve browsing for 20 scenes and their settings through clear grouping. Keep existing features unless removal is explicitly approved. Reduce visual/control clutter without hiding current state.

- Refine Nucleus after the checkpoint: use a larger atom with 5–8 electrons (recommended Carbon-12: 6 protons, 6 neutrons, 6 electrons), increase source capacity, enlarge the core and make core jostling clearly visible. Keep broader irregular electron motion and illustrative labeling.

- Retain continuous Auto (user rejected setup-once as the default). Make update rate and averaging time independently configurable: frequent analysis, slower smooth threshold/bound movement. Replace the one-second hold/jump, show active bounds beside the range selector, and retain manual freezing. Refine estimated useful ranges from actual motion and typical snapshot peaks; the current forced-coincidence estimate is too broad for Droplets. Keep Full source bounds as the explicit extremes option.

## Further additions and proposals

- Add Subtraction as first source minus the remaining sources, leaving strength values untouched.
- Proposed further combinators: strongest magnitude, smooth max/min with blend width, RMS and saturating sum. No implementation yet.
- Investigate banding: interpolate palette entries and compare subtle dithering with feature-detected float16 Canvas/image buffers. Preserve the offline 8-bit fallback and measure performance before choosing defaults.
- Optional per-layer CPU timing breakdown, separate from the compact normal diagnostics. Candidate groups: shading, level contours, primary contour, arrows, grid and labels. Separate palette-colored levels from their dark outlines, because the current colored path is stroked twice. User reported a large Noise/Terrain cost; profile the exact layers before choosing defaults. This addition is recommended, not yet ratified.

## Performance investigations

- Waves cold startup: actual Chromium 128-sample update rate ramped from about 43 to 60 FPS over two seconds before the latest transfer path; a later run reached about 50 then 60. This reproduces a smaller warmup effect than the reported 10-to-60 transition. The rolling FPS reset fixes a separate stale reading, not the entire reported sluggishness. Revisit with the exact browser, grid and layers if the strong cold-start stall persists. No full root-cause closure is claimed.
- Dense Firefox Canvas rendering remains expensive: Waves at 512 stayed around 20 FPS in a measured run. Native Terrain worker sampling improved substantially, but animated multilevel contours and path drawing still cost time. Pause-only level caching addresses repeated threshold redraws, not animated-field geometry. Consider a backend change only after isolating remaining costs; no Wasm/GPU migration is approved.
- Physical-device touch and Safari profiling have no new executable acceptance evidence; Chromium touch emulation and actual Firefox checks are covered.
