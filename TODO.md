# Outstanding work

This is the complete current backlog. **Committed** means authorized work; **investigation** means a problem to resolve with evidence; **proposal** needs a later decision. Parallel experiments do not block the next V4 intermediate, and passing prototype checks does not authorize production migration.

## V4 preview 3 checkpoint — published

Current live file: `marching-squares.html`, frozen as `versions/marching-squares-v4-preview3.html` (459 tests at publication). Frozen v2, v3 and earlier previews stay intact.

- [x] Finish independent integration review of nested composition, worker consumers and UI; close confirmed findings before publication. The recursive Product bounds-ordering defect is repaired with post-modifier clamping and three regressions; real Chromium/Firefox worker/UI checks now include the attainable 195312.5 value. Bounds and current Auto/Look correctness are independently closed. Native flat Terrain512 sampling measures about 8.2 → 10.2 ms versus frozen V3 (~24% slower), despite faster Gaussians. The user explicitly accepts this interim CPU limitation and cancelled its repair because the production target is GPU. Record it honestly; it no longer blocks publication. Canonical contract: [groups](docs/groups.md).
- [x] Finish scaled/rotated-group gesture checks: moving, resizing, strength and rotation, child motion domains, selection antichains, reparenting and inherited/explicit motion. The reproduced scaled-domain drag failure is fixed with shared-delta constraints and a regression; independently recheck it.
- [x] Verify the single wrapping canvas toolbar (Edit/Inspect/Pan, Pause/Step/Reset/Speed, Zoom/Fit): latest desktop/mobile group runs and independent focused Chromium layout checks pass. Publish it with the next intermediate.
- [x] Complete current model/worker/UI and desktop/mobile acceptance, with Chromium/Firefox static project-subpath checks, linked views, group gestures, subtree enabling, preserved modes and asynchronous edits. The exact generated candidate is published.
- [x] Capture/review all 23 scenes at 0/10 simulated seconds on desktop/mobile (92 captures). Later capture Auto is fitted at the snapshot; separate tests verify averaging at 30/60/144 field-frame rates. Every-field-frame Auto and the removed Hz control are published. Broader dynamic curation remains a later committed pass.
- [x] Retain final author handoffs and measured CPU limitations; preserve source capacity, function/Look coverage, recursive bounds and typical/stress estimation semantics. Optimize CPU code only when it remains in the final CPU path; do not optimize reference-only or GPU-bound sampling/solver implementations.
- [x] Commit the reviewed/published checkpoint. Root, `dist/index.html` and frozen preview3 are identical; README/contracts are reconciled. No push requested.

Already implemented in the working source: Scene/Look split and grouping, Carbon-12, offsets/enabling, subtraction, stable palette bounds, six color mixes, configurable Wander/Turbulent flow, cyclic magnitude options, absolute clipped value labels, full-precision threshold model with 1-second averaging, nested groups and both motion levels, tree editor, canvas edit handles and linked comparison. Latest full suite: 459 passing, including scaled-domain, bounds-ordering, Painted/Looks and every-field-frame Auto regressions. Independent correctness review passes; the measured interim CPU performance trade-off is explicitly accepted. Bounds, Auto and Looks are independently closed; the CPU regression remains an accepted interim limitation. Earlier real desktop/mobile group checks passed; final candidate acceptance remains open.

## Foundation for viable integration — committed assessment

- [ ] Run the requested step-back and architectural assessment of models, interfaces, ownership, execution and rendering against the broader 2D Field Explorer goal. User wants all viable experiments integrated, preserving interactive objects/groups and existing useful features.
- [ ] Ground the design in the current source and runnable scalar/shape/flow/stateful/GPU prototypes. Cover scalar, vector and complex values; analytic versus evolving-grid producers; typed composition/domain warp; particles; scene/Look/UI state; fixed time stepping; backend capabilities; worker ownership and resource/error lifecycle.
- [ ] Compare plain data/functions, focused runtime classes and larger graph/framework approaches on realistic consumer cases. Settle contracts before committing representation; avoid a speculative universal hierarchy.
- [ ] Obtain independent architecture review and distinguish clear evidence-backed choices from genuine trade-offs. The user delegates implementation of no-brainer architecture changes; return consequential contested choices instead of asking again for already delegated work. Keep the current intermediate's correctness/publication gate moving independently.
- [ ] Integrate all viable demonstrated capabilities in coherent, independently usable slices after foundation assessment; retain required custom-input paths, useful features and honest mathematical/performance semantics. The user explicitly wants viable integration, not only disconnected demonstrations.
- [ ] Add the approved package/build/test setup using the latest stable versions, exact pnpm-lock.yaml resolution, pinned packageManager and compatibility checks: `preact`, `@preact/signals`, `vite`, `typescript`, `vitest`, `@playwright/test`, `@vitest/browser-playwright`. Preact + Signals is the settled UI choice. No other direct dependency may be added without approval; no router, state library, math library or UI kit is implied.
- [ ] Produce a static `dist/index.html` site with local assets where needed, deployable on GitHub Pages including project subpaths. Preserve the standalone HTML/F5 entry. No backend or production server is required.
- [ ] Migrate tests/build/module boundaries coherently with the foundation: useful type-checking, Vitest numerical/runtime tests, Playwright-backed browser tests, reproducible pnpm scripts and pnpm lock. Do not add an npm lockfile. Preserve current behavioral coverage.
- [ ] Finish with a GUI refinement pass across all integrated capabilities: scene/function grouping, contextual inspectors, spatial groups versus field operations, simulation-specific controls, layer/view choices, comparison, keyboard/touch/DPR, compact diagnostics and responsive toolbars. Keep features discoverable without clutter or hiding current state.

## GPU rendering and computation — committed isolated experiments

Contract: [rendering experiment](docs/rendering-experiment.md). Float32 shader arithmetic **and field textures** are the target. No deliberate decimal rounding in calculations; visual quality matters rather than preserving 15 significant digits.

- [x] First offline WebGL2 heatmap/fill/levels proof with worker-owned CPU sampling plus OffscreenCanvas rendering; independent review accepted the isolated checkpoint. It avoids recurring worker-to-main field transfers. Its numeric CPU raster reference is not a production Canvas speed comparison.
- [x] Measure CPU-sampled 1024 fields. Native Terrain sampling was about 40 ms Chromium / 66 ms Firefox in the prototype; that path cannot supply fresh 60 Hz fields. Worker ownership improves main-thread responsiveness, not sampling throughput.
- [x] Finish corrected GPU-native sampling benchmark/report and fresh independent review (bounded prototype accepted; production gates below remain): blobs, coherent/fractal noise, rings/waves, nested reducers and CPU custom-JS texture inputs. Native-only frames must skip CPU grid sampling/uploads. Preserve old artifacts and distinguish CPU submission, GPU compute/draw, uploads and acknowledgements from actual presentation latency.
- [ ] Compare against the **actual production** Canvas pipeline with identical scenes/settings, including cold startup, steady updates, upload/readback, dense levels, main-thread interaction and context-loss recovery. Prototype acknowledgement times alone do not establish 1024/60 FPS.
- [ ] Address confirmed GPU promotion gaps: signed/cumulative negative rotation emits a double-minus GLSL token; generate the signed numeric literal correctly. Add source/group preview through the existing selection contract, bounded timing-query retention/backpressure, validation communicated to the controller, resize/DPR and renderer lifecycle coverage. Current output timing evidence uses 384² display output and does not prove sustained displayed 60 FPS.
- [ ] Advance the committed GPU production path where evidence and architecture give a clear answer; surface genuine trade-offs: worker-owned field/render lifecycle, truthful unsupported-GPU handling, source/function coverage, custom-JS watchdog/restart, inspection/sample labels without recurring full-grid readback, resizing/DPR and resource cleanup. Preserve the standalone offline contract and existing useful features.
- [ ] Preserve distinct **classic marching-squares geometry** and **smooth bilinear-field reconstruction**; implement/verify matching fill semantics if both become production options. Shader isolines must not silently replace classic segments.
- [ ] Optimize enabled custom-JS input cost after measuring the corrected path: write directly into reusable Float32 buffers instead of allocating row matrices then packing; preserve finite checks, gains/offset ordering and watchdog semantics. Consider explicit cache/recompute policies only with truthful time/transform semantics. Do not imply the mixed custom 1024 path already meets 60 Hz.
- [ ] Extend field-aware reconstruction to phase complex components, gradient vectors and source-color contributions/accumulators. Preserve categorical dominant-source boundaries and measure custom/source-color upload costs.

Later rendering proposals, not yet production commitments: nearest/pixelated inspection, bounded cubic reconstruction, Auto/Half/Full render scale, palette interpolation/dithering and higher-bit display buffers. Float16 is a later measured optimization candidate, not the current target. WebGPU/Wasm remain reconsideration candidates only if a measured bottleneck warrants them.

## Broader 2D fields — committed parallel prototypes

Contract: [field experiments](docs/field-experiments.md). Each track must deliver a runnable offline artifact, numerical/visual evidence and independent review. Production integration and the product rename remain separate decisions.

- [ ] **Shape fields:** signed-distance primitives, smooth union/intersection/subtraction, domain warping and hillshading. Author demo and 14 numerical / 22 browser checks delivered; independent review accepts the isolated proof. Choose a coherent integration slice under the foundation design. Preserve truthful distance/approximation semantics and zero boundaries.
- [ ] **Flow fields:** explicit vectors, arrows, streamlines, moving tracers and gradient/contour-following particles. Author demo and 14 numerical tests delivered; independent math/browser review passed defining behavior but found paused/reduced-motion frames continuously repaint unchanged content. The frame-owner repair and paused-paint regression are independently closed; the isolated proof is accepted. Preserve idle behavior during integration. Keep flow velocity distinct from scalar gradient, with bounded integration/respawn behavior.
- [ ] **Stateful grids:** Gray–Scott reaction–diffusion, genuine wave propagation/reflection/interference and SmoothLife-like continuous cellular automata. Author demo and 14 numerical tests delivered; independent equations/solver/browser review passed defining behavior but found invalid-seed/family recovery repeatedly reuses Wave dt in Gray–Scott. The coherent selector/parameter recovery repair and real-browser regression are independently closed; the isolated proof is accepted. Preserve solver/control integrity during integration. Use evolving grids rather than time-only formulas.
- [ ] Choose coherent integration slices after review: editable field objects, reusable visualization, controls appropriate to each simulation, stable reset/step behavior and honest performance limits. Avoid introducing a general framework before these consumers demonstrate the need.

## Orbital and wave-field objects — committed direction, design pending

Use our interactive sources/objects/groups to generate electron-cloud and related scientific-looking scenes naturally; no static image replicas or disconnected orbital-only viewer. Support both scientifically grounded configurations and freer animated experiments with our own visual styling.

- [ ] Define explicit **density/influence composition** and **coherent wave-amplitude composition**. Add amplitudes before deriving density for genuine interference; ordinary density blending remains available. Design scalar/complex contracts and group projection ownership before implementation.
- [ ] Add reusable radial envelopes, angular/orbital functions and wave objects with editable orientation, scale, strength and appropriate parameters. Hydrogen-like s/p/d/f states and curated superpositions are initial candidates; label model assumptions honestly.
- [ ] Provide density, signed-amplitude and phase/density views where meaningful; selectable 2D slice orientation and useful fixed/normalized color mappings. Distinguish slices from projections, and nonnegative probability density from signed amplitude.
- [ ] Make motion and parameter editing part of the same object/group interaction model. Single-state density is stationary; animate slices, spatial transforms or coherent superpositions rather than implying electrons follow classical orbital paths. Preserve the separate Carbon-12 particle illustration.
- [ ] Validate nodal patterns, sign/phase behavior, superposition interference and visually useful starting presets. Scientific-looking output alone does not establish a physically accurate many-electron atom.

## Performance and usability investigations

- **Waves startup:** reported real 10-to-60 FPS sluggishness is not fully reproduced/root-caused. Chromium runs showed a smaller 43-to-60 or 50-to-60 warmup; FPS-counter reset fixed a separate stale reading. Revisit exact browser/grid/layers and cold compilation/allocation/queue costs if the stall persists.
- **Firefox dense rendering:** Waves512 measured around 20 FPS; colored multilevel Noise/Terrain contours are expensive. Native Terrain sampling/packed transfer and paused level caching help particular costs, not all animated drawing. Use production GPU comparison to isolate remaining work and prevent native fast-path regressions.
- **Auto/estimates:** assess useful variation versus over-normalizing motion, especially Droplets. Frequent analysis and smooth averaging are implemented; verify real scenes and typical-motion estimates rather than using rare complete overlap as the default. Keep full/stress/manual alternatives explicit.
- **Browser/device coverage:** physical touch and fresh Safari profiling remain unverified; desktop Chromium, emulated touch and Firefox have executable evidence. Check display-scale/context recovery when adopting a new renderer.
- **Optional layer diagnostics proposal:** per-layer CPU/GPU costs for shading, levels, main contour, arrows, grid and text; retain compact always-visible normal diagnostics. Separate level outline control is also a proposal. Measure the reported colored-level cost before choosing defaults.

## Dynamic scenes, fun and appearances — committed pass after mechanics

- [ ] Curate predefined scenes after integration so the collection demonstrates every distinct field/simulation/rendering family through attractive dynamic behavior. Favor meaningful motion/evolution over static demonstrations; retain intentional static study cases where they teach something useful.
- [ ] Consolidate duplicate scenes and redundant variants; the user explicitly permits removing duplicative scenes in this curation pass. Preserve underlying useful functions and feature coverage.
- [ ] Make recommended Looks, palettes, thresholds, motion/solver settings and input affordances suit each scene; keep global sample preferences and independent Scene/Look comparisons coherent.
- [ ] Assess and add viable engaging interactions: pointer impulses, stirring/forces, emitters, seeds/brushes, grabbing/moving objects and field-driven particles. Map them clearly to scene capabilities, with mouse/touch/keyboard access, Pause/Step and Undo behavior.
- [ ] Assess useful new appearance treatments with the actual fields: hillshading, particle trails/flow texture, phase/density encodings, selective glow/contrast and clearly distinguished contour reconstruction. Add effects only with a concrete visual/interactive benefit and measured cost; do not hide physical/value semantics behind styling.
- [ ] Capture and review initial/evolved scenes, real interactions and scene transitions; refine visual defaults for every retained scene. Then complete the final cross-feature GUI pass recorded under the foundation work.

## Additional composition proposals

- Demonstrate subtraction recipes using nested groups: first/base, mean or maximum base minus sum/mean/maximum cutters. The current tree/reducers can express these; decide whether named recipes or extra flat modes add useful clarity.
- Strongest magnitude, smooth max/min with blend width, RMS and saturating sum remain proposed combinators. Distance-specific smooth Boolean operations belong to the distance-field semantics, not an ambiguous replacement for influence combination.
- Arbitrary blending of all rendering modes is not a current commitment; explicit phase×magnitude, direction×slope and linked comparison are the chosen combinations.

## Exploration tools — committed

- [ ] **Undo/redo beyond painting:** object creation/removal/grouping, transforms and parameter edits. Treat a slider drag as one user edit; keep simulation ticks out of edit history. Revisit with the new definition/runtime ownership so undo semantics remain coherent.
- [ ] **Save/reopen/share experiments:** preserve definitions, settings and seeds; support saving/reopening and static-host-compatible sharing. Define versioned files/links, stateful snapshot limits and explicit handling of imported trusted custom code. This is approved and replaces the previous save/import/export deferral.
- [ ] **Bounded Remix:** seeded, sensible variations of the current scene, with Undo and safe numerical parameter ranges. Broader than the existing Random sources scene; keep recognizable starting experiments.
- [ ] **Interactive probes:** point/line/time measurements for scalar values, vector direction/magnitude and complex phase/density. Extend meaningful inspection without forcing full-grid readback or cluttering the default view.

## Retained deferrals

Guided tutorials remain deferred. Saving/import/export are now approved under the exploration tools above. No Rust/Wasm rewrite, GPU migration of arbitrary JavaScript, mathematical-expression parser or production backend removal is authorized merely by this backlog. Completed v3 evidence remains in the frozen release/docs; completed features are not pending work again.
