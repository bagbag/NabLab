Historical since 2026-11-03. Rules in force live in `docs/architecture.md` and `docs/goals.md`.

# Rendering experiment

## Ratified outcome and checkpoint

Explore a hybrid WebGL2 renderer in parallel with V4, preserving the standalone offline HTML contract. The
intended user should gain smoother field shading and more responsive controls on dense scenes. The next
checkpoint is an isolated working prototype and comparative evidence, not a production backend replacement.

The walking slice uses identical CPU-generated scalar fields for Canvas 2D and WebGL2 heatmap, threshold fill
and multilevel contours. Reconstruct numeric values before applying palettes/thresholds; retain exact
marching-squares geometry as a distinct interpretation from smooth bilinear-field boundaries. CPU field values
remain authoritative for custom JavaScript and inspection. Existing production features remain available.

The user specifically wants to avoid large recurring field transfers. Compare main-thread rendering with a
worker that owns both CPU sampling and an OffscreenCanvas renderer, retaining its full field locally.
Main-thread controls send small updates and receive timings/requested inspection data. A separate render
worker receiving full fields is not evidence of eliminating that transfer. GPU uploads still exist and must be
measured separately.

## Evidence and limits

Capture initial and later frames, coarse saddle geometry and dense Noise/Terrain fields; report cold startup,
steady-state sampling, packing/delivery, upload, CPU submission, frame latency and main-thread responsiveness.
Report actual GPU time only where timer queries are supported and valid; never substitute JavaScript
submission time. Feature-detect WebGL2/OffscreenCanvas and report unsupported paths truthfully.
Browser-specific results must name the engine and graphics backend where observable. Use real Playwright
Chromium and Firefox runs with elevation where required; avoid concurrent performance benchmarks.

Palette interpolation and a one-pixel antialiasing treatment belong in this slice. Source-color
reconstruction, phase/gradient vector reconstruction, cubic interpolation and render-scale options remain
subsequent candidates, not requirements for the first proof. Production defaults, removal of Canvas fallback,
GPU field computation, WebGPU/Wasm and migration of arbitrary custom functions into shaders are outside this
checkpoint.

The load-bearing hypotheses are that heavy drawing is material to the current frame cost, numeric
reconstruction improves zero-crossing/color fidelity, and worker ownership reduces main-thread
transfer/processing work. The cheapest test is the isolated same-field comparison above. Present measurements
and limitations before recommending integration.

## Next prototype: GPU field computation

The user ratified GPU-native field computation with CPU-sampled custom-JavaScript inputs, and clarified the
precision target: avoid deliberate decimal rounding, but Float32 arithmetic/storage is acceptable for visual
exploration. Exact 15-digit numeric preservation is not required. Check visible artifacts and threshold-edge
behavior rather than promising bitwise CPU/GPU equality.

After recording the CPU-sampling 1024 baseline, extend the isolated experiment with native GPU sampling for
representative blobs, coherent/fractal noise, rings and waves. Enabled custom JS is evaluated in a terminable
CPU worker and uploaded as numeric per-source inputs before the same group reduction; no custom sources means
no recurring CPU field sampling/upload. Subtraction/product/nested-group semantics must remain coherent.
Unsupported prototype functions may use an explicitly labeled CPU compatibility path; production feature
coverage is unchanged.

Compare native-only and mixed custom scenes at 512/1024, including the cost of custom sampling/upload, numeric
texture creation, GPU field computation and drawing. Keep the previous artifact/evidence reproducible.
CPU-vs-GPU readback checks are diagnostic-only and excluded from ordinary frames and timings. Native shader
precision differences must be described honestly. This authorizes the next isolated proof, not a silent
production migration.

Precision target settled: use Float32 shader calculations and field textures for the next prototype. Float16
remains a possible later optimization only if measurements justify it; no Float16 comparison is required for
this checkpoint.

## Production direction after the proofs

GPU computation/rendering is the committed target. CPU optimization applies only to retained custom-input
evaluation/packing, object/control work, UI, serialization and messaging/planning. Do not optimize native CPU
field/solver paths merely for reference parity. The existing CPU intermediate's measured Terrain regression is
accepted, not fixed.
