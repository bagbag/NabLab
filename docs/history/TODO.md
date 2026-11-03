Retired 2026-11-03. Outstanding work now lives on the project board (`$HOME/.agents/bin/board position`); this
file is the pre-board backlog.

# Outstanding work

This is the complete current backlog. **Committed** means authorized work; **investigation** means a problem
to resolve with evidence; **proposal** needs a later decision. The viable experiments and GPU production path
are authorized; passing prototype checks do not establish integrated product acceptance or production
performance.

Resume snapshot: [STATE.md](STATE.md). The earlier pause and no-new-workers instruction are lifted: workers
are allowed, with GPU runs one at a time.

## Field Explorer v2 plan

Rulings: [goals.md](../goals.md). Rendering:
[architecture.md](../architecture.md#rendering-direction-field-explorer-v2). Working detail:
`.scratch/ui-v2/plan/` (`plan.md`, `rulings.md`, `renderer-review.md`, `feature-inventory.md`). This order
supersedes the fixes-first ordering below; open repairs stay tracked and get fixed when they affect this path.

- [x] **Phase 0, entry:** `index.html` and `pnpm build` serve the new app under the Field Explorer name. The
      old page is `source/legacy-explorer.html` and `source/gpu-preview.html` stays too, reachable only
      through `pnpm dev`. Their tests are excluded from the run and go when those pages are deleted. E2E
      rewritten for the new app.
- [x] **Phase 0, test baseline:** unit suite passes 1031/1031 (was 45 failed on the backup commit), through
      the shared typed WebGPU context mock and updated recording fixtures; typecheck and format pass.
- [ ] **Phase 1, first proof:** Charge dance beats the prototype: window-filling view, art field with all
      Detail modes, float16 composition, capability-based output, both contour modes with glow, relief, bloom,
      gradient particles and trails, split and A/B comparison, minimal floating shell. Measure headed in each
      browser. The user judges side by side and rules on each mode.
- [ ] **Phase 2, shell and existing features:** tools, hotkeys, drawer, transport, X-ray and nerdy panels,
      inspector, probes, recording, custom JS, recipes, comparison, scene catalog. UI tests rewritten as each
      area moves.
- [ ] **Phase 3, missing features:** canvas move, rotate and group tools; source add, remove and grouping;
      structural undo; paint as a layer; new source types; Flow and tracer interactions; compact numeric
      inputs.
- [ ] **Phase 4, play and finish:** cursor source, ripples, thumbnails, Mutate, Export PNG, Zen, scene
      morphing, remaining looks and flow options, HDR palettes, scene curation.
- [ ] **Phase 5, tilt and release:** real 3D tilt; acceptance on desktop, narrow and touch across browsers;
      delete the old runtime and its tests.

Test policy: engine, model and GPU tests keep running; UI tests are rewritten as each shell area replaces the
old one; held tests are fixed if their code stays and retired with it if it goes.

Archive-retirement record (2026-11-03): the user authorized deletion of the files formerly under `versions/`.
Archived builds are unavailable; historical release, feature and verification evidence is kept in the Explorer
worklog. This does not withdraw any product-feature commitment or test evidence.

## Current direction — greenfield and evergreen

The new `app/main-*` + `runtime/field-*` explorer is the product target. Legacy `main.ts`, GPU preview,
scalar/WebGL2 runtimes and archived versions receive no maintenance, review or compatibility work. Extract
shared math/data still consumed by the new app into clear owners, then retire obsolete implementations. Useful
capabilities remain required on the new foundation. The user explicitly cancelled archive retention; 95
generated files under `versions/` and their active links have been retired. Mount the new main as standard
entry when ready; an old-runtime parity gate must not create more legacy work.

## Current working intermediate — static site

**Current main:** `pnpm build` then `pnpm preview`; static output is `dist/`. Packaging E2E passes 4/4 across
Chromium and headed Firefox: real GPU-worker startup at desktop and narrow widths under a project subpath, no
outside requests, licenses shipped, one published page. The earlier scratch candidate on port 4186 is retired.

The requested responsive layout is shipped: desktop canvas fits remaining viewport height, settings use two
columns from1400px, controls cap at18rem, and the settings aside scrolls independently. Mobile keeps normal
page flow. Source regressions reproduced oversized canvases in both browsers, then passed8/8. Independent
headed-Firefox screenshots/bounds cover1920×1080,1440×900,1366×768,390×844 with comparison off/on. No
horizontal overflow; desktop canvases fit and comparison canvases align. `responsive-layout-review.md` owns
evidence.

### Priority now — fixes, cleanup/restructuring, then integration

The user explicitly put review fixes ahead of new field features. The complete backlog remains approved;
SDF/wave/scene experimentation cannot displace these repairs. This is an unfrozen intermediate, not full
Preview13 acceptance; individual green gates do not certify the whole current worktree.

- [ ] Root-cause the captured Firefox Charge dance glitch: seed2288764886,64 samples, recommended Look,
      Berlin, zero threshold. The field has a rectangular discontinuity; the left contour has a closed loop
      plus a detached fragment. Current source review and final-frame contour-buffer checks do not explain the
      transient. Boyle completed fresh headed-Firefox captures: the current worker loaded HTTP200 without
      page/worker errors; accepted tick233 and stopped step234 have submitted-view receipts. These do not
      establish the artifact's cause. Both earlier scripts paused before their screenshots. Lead then
      collected eight genuinely live Firefox screenshots at ticks231–255, with active-playback receipt
      brackets and no page errors. Inspected frames00/03/07 show no decisive reproduction; the defect remains
      open. Evidence: `live-current-charge-dance/` in frame-order scratch. No worker assignment remains
      active. Preserve image/field/policy/contour identities and clocks; no cosmetic joining, waits or
      compositor attribution without evidence. Screenshot and reports are under
      `.scratch/explorer/firefox-frame-order/`.

- [x] Native submission/GPU Auto/asynchronous observations, complete labels, captured controls, direct native
      rendering, comparison raster repair, dormant frozen-policy retention and palette outline removal are
      implemented. Shared generation/quantum owners and unused scalar-WebGPU/archive retirement are done.
- [x] Ordered recording producer/query/session/controller is implemented with null gaps, stop draining and
      contiguous-sequence enforcement (17 focused controller cases). Mounted actual main recording passes2/2
      browsers; producer/controller21 focused units pass. No synthetic GPU values or presentation-FPS claim.
- [x] A newly discovered authored-edit regression in policy prior validation is repaired in source. Forward
      document revisions now preserve valid policy state; backward/session/output/lattice mismatches still
      reject. Actual red4 became24/24 both-engine cases plus inactive-mode edit/reactivation2/2. This fix was
      absent from the prior259ms artifact and is included in the current84-module/77ms candidate.
- [ ] Finish acceptance of unified device-pixel viewport ownership and submitted-view receipts (F1/F2).
      Implementation is included in the current candidate. New real-browser coverage now passes actual
      pointer/comparison behavior 8/8 across Chromium and headed Firefox; measured/ submitted identity has 6
      CPU and 31 worker/session cases passing. These results supersede the older red pointer/comparison
      assertions, but do not certify every viewport source/overlay path. Independent source review supports
      the repair; its later browser run crashed before assertions and adds no passing evidence. The actual
      worker URL/error was not retained; an earlier legacy-dist-worker attribution was corrected. The earlier
      captured-raster stage/present race is closed. No scanout claim.
- [ ] Finish in-page timing verification. CPU stages now measured at worker boundaries; host timing1 +worker12
      tests pass. UI wall-time breakdown passes24 controls/component browser cases. GPU timing transport and
      controller/UI integration are implemented in the current84-module/77ms candidate: transport1 selected
      unit +2 actual browser cases and profiler adapters8 browser cases pass; independent consumer review
      reproduced six GPU component cases and two controller cases. The mounted-main GPU gate is partial:
      Chromium1/1 passed; headed Firefox1/1 failed because the render capture was missing, with dropped timing
      spans explicitly reported. Two all-render assertions failed across workers. Independent challenge
      rejects the unrun cumulative-loss fallback as uncorrelated: capture target-stamped raw samples before
      choosing a replacement oracle. The held-map worker gate also needs a targeted assertion that permits
      real drop notifications; automatic approval review rejected its rerun pending renewed permission. An
      isolated view timestamp fixture is prepared/typechecked, not executed. Details:
      `gpu-timing-held-tests-challenge.md` and `gpu-timing-integration.md` in main-integration scratch. Do not
      mark the main gate complete. Shared render-pass features must be labeled as combined GPU costs; no
      integrated current-source FPS measurement is claimed.
- [x] Focused recording Clear repair accepted and included in the current candidate. Clear uses the existing
      mutation-pump `reset-recording` command/result, including geometry context; there is no separate request
      lane. The immediate controller gate, retired-stream floor, worker close-before-await, unread-ring
      discard and fresh-stream behavior passed4/4 units and2/2 actual-GPU Chromium/Firefox tests;
      app/worker/tooling typechecks pass. Clear preserves geometry, recording preference and field generation.
- [ ] The two older controller fixtures remain at their retry hold and were not rerun; the focused Clear fix
      does not certify full recording/UI/history release acceptance. The older worker test also reported two
      rings before its Clear request; retain that fixture/setup question without reopening the accepted Clear
      behavior.
- [ ] Resolve the retry-limited source-marker selection failure. Source-only diagnosis confirms that the
      spatial-handle branch consumes no-hit clicks before marker selection; the instrumentation-ready proposal
      is recorded in `main-marker-cause.md`. The failed marker retry remains held; do not rerun or alter it
      without the required gate. Isolated Firefox orbit-stroke and Chromium pointer-cancel assertions reached
      their retry limits; independent review found test-oracle mismatches and prepared exact corrections,
      without tolerance changes or runs. Renewed permission is pending. The separate main-orbital
      exact-capture retry approval also remains pending. Do not weaken assertions, force strict mode or
      increase deadlines.
- [ ] Continue controller/worker lifecycle extraction along existing seams (Q3/Q6) and remaining shared
      foundation work. Q2 stays parked as a structural validation API/ownership choice, not an FPS blocker.
      The current entry map now corrects its stale app-typecheck-root/build claims and identifies active
      formula, motion, custom-JS, formatting, scene and composition consumers before host-module retirement.
      Measure allocation, shader/level, compilation, UI and payload costs before introducing caches/pooling
      (P3–P7).

### Current integration status — 2026-11-03

The ordered recording path is connected through worker/session/controller. The mounted main E2E passed in
Chromium and headed Firefox with three accepted GPU Step frames, stop/drain, ordered times/ticks/history, and
a final value matched to an independent GPU point capture; producer and consumer focused tests pass 21/21. The
focused Clear repair is now independently accepted in source (4/4 units, 2/2 actual-GPU browser tests, three
typechecks). The two older controller fixtures remain held and do not establish full release acceptance.

The refreshed 84-module/77ms candidate passed its bounded static gate and includes submitted viewport, Clear,
CPU/GPU diagnostics and policy-guard changes. The full release and Charge dance glitch remain open. The
mounted-main Firefox render-capture gate also remains held separately; the static 4/4 does not close it.

Captured scalar controls, source markers, probes, comparison views and native rendering are integrated in the
current main. Focused gates are evidence for those slices, not a combined release gate. Prototype and release
chronology has moved to the worklog.

## Preview 13 — next main-page release

The earlier implementation remains at the standard entry until the new main passes committed-feature, scene,
interaction, static-host and independent acceptance. It receives no further maintenance or compatibility work.
The current static candidate is served under `/field-explorer/`; focused checks and prototypes do not
establish whole-product acceptance. Open integration commitments below remain required before default-entry
activation.

- [ ] Add output-specific comparison sample labels; never copy the primary output's numbers into another view.
      Richer dynamic comparisons remain the separate rendering backlog.
- [ ] Finish compact numeric presentation and the approved threshold/size/strength sliders. Source Size now
      uses exact spatial patches and existing property gestures/journal; a Chromium1/1 main-widget test checks
      accepted edits and Undo/Redo. Mixed selections report mixed values and ancestor/descendant targets are
      normalized. Controller replay63/63 and spatial runtime16/16 pass; independent spatial review remains.
      Independent model/runtime/session/worker/controller review now passes116/116 with no confirmed defect;
      this does not complete canvas tools. Full precision stays internal. Final cross-feature GUI and canvas
      move/rotate/group tools remain.

Current integration repair gate (independent review; not release acceptance):

- [ ] Close the four headed Firefox main GUI failures. Investigation confirms orbital/import global-idle
      predicates are invalid during playback; accepted target/commit is the readiness authority. Live Paint
      completes before pointer-up but measured1.66s in one diagnostic; responsiveness still needs attention.
      Comparison attachment reproduced a real worker busy rejection. The existing bounded worker request owner
      now admits view actions across execution/redraw; host11/11 and strict worker pass. Independent scheduler
      review and corrected actual GUI gate remain. No increased runner deadline, paused-playback workaround or
      transferred-canvas retry. Evidence: firefox-acceptance-repair.md and comparison-admission logs under
      .scratch/explorer/main-integration/.
- [ ] Finish remaining main integration: object/group structural and pose editing/history, comparison labels,
      source CRUD/groups, remaining Flow/tracer interactions and broader comparison settings. Source parameter
      history, Paint patterns/grid/strokes, code activation/editor, labels/diagram, marker selection/orbit
      paths, two-view canvases, Reset and recipe actions are already connected with the scoped evidence above.
      Do not mark those pending again. Explicit unavailable diagnostics are not completed features.

- [x] Promote the integrated GPU/Preact main to `index.html`, done ahead of product acceptance by user
      decision. Do not create another GPU-only release page. Preserve the committed useful capabilities
      recorded below without making the retired runtime an implementation or compatibility gate.
- [ ] Preserve existing main-page functionality while integrating the first interactive Flow/tracer and
      orbital/wave objects in the same controls, tree, clock, worker and recipe path. Numeric proofs are ready
      in parts; application wiring is not complete.
- [ ] Complete production WebGPU integration and product acceptance. The device/render/summary/query
      implementation and native17 path pass bounded Chromium tests; borrowed-context/scalar staging passes14
      Chromium cases. The unified mixed evaluator passes8 actual Chromium cases, including four1024² roots
      dispatched in2D. Query4/4, renderer5/5 and connected worker5/5 Chromium cases pass; integrated product
      acceptance remains open. The current mounted main executes through the mixed WebGPU worker; standard
      entry activation and full committed-feature acceptance remain open. Approved vgpu0.6.0 is
      pinned/installed without scripts or patches.
- [ ] Finish shared model/workspace integration with the full main page. Pure document/units, retained
      branches, full workspace/Look/comparison, joint bindings,23-scene conversion, motion and source payloads
      now exist and have focused tests. V2 recipe codec (with inert custom-code manifest), stable-id semantic
      edits and reusable Preact controls are authored. Remaining controller/editor routes and independent
      product acceptance remain. V1 migration and local S1 review are closed above; the worker/session and
      first main UI interaction path execute successfully; remaining editor routes and product acceptance are
      tracked separately.
- [ ] Pass committed-feature/scene/interaction/static-host/independent acceptance before publishing; the
      default entry has already changed by user decision. Headless Firefox lacks an adapter on this host; the
      native headed window/worker path is verified and production GPU checks are now scheduled. Require WebGPU
      and explain its absence, with no legacy backend/link; retire the old production runtime after feature
      migration. Historical release records are evidence only; archived files are retired. No whole-main
      product acceptance claim yet.
- [ ] Continue shape/warp/hillshade, evolving grids, particles/streamlines, dynamic scene curation and final
      GUI refinement afterward; these remain the broader approved goal.

## Main quality review — intake before default-entry activation

Review: `.scratch/explorer/main-quality-review/main-quality-review.md`; item dispositions and current-source
verification: `main-quality-triage.md` alongside it. Finish in-flight probe/UI acceptance, then reduce the
foundation machinery without changing behavior. These are cleanup targets, not authorization to remove useful
features.

Q1 and Q5 are closed; detailed evidence is in the historical record. Q2–Q4 remain open, with Q3/Q6 sharing one
extraction item. Q7 and F3, F4, F5, F6, F7 and F8 had no entries in the source backlog and are not inferred
here. F1/F2 and P1–P8 retain their existing dispositions below.

- [ ] Q2 (parked API/ownership choice; not an FPS blocker): settle one structural program-validation owner
      against actual callers. Current construction, preparation and WGSL packing all call the validator.
      Preserve genuinely distinct current-document coherence and device-limit checks; do not remove checks by
      assumption. CPU attribution measures about0.14–0.16ms total preparation for32 leaves, independent of
      64/1024 samples. Nested programs are not deeply immutable. No opaque brand or validation removal is
      implemented. Evidence: main-quality-review/plan-validation-audit.md in scratch.
- [ ] Q3/Q6: extract probe/value-label/command lifecycle owners behind current regression gates, keeping one
      session/pump and publication authority. Separate worker candidate resolution/staging/commit where it
      makes rollback ownership clearer. Field generation does not replace geometry/workspace intent revisions;
      those can change without a field generation. No second scheduler or generic stale-result framework.
- [ ] Q4: decide authored experiment ownership before default-entry activation. The source-backed paper
      comparison is complete in .scratch/explorer/main-quality-review/experiment-document-comparison.md.
      Separate documents remove branch splices; current one-tree remains authorized pending user choice.
      Include recipe, output identity, clock, dormant state, queue/history and scope costs. Two documents
      remove the Painted splice but do not remove the need for per-experiment history and intent ownership.
      User decision required before changing the current revisable representation.

## Foundation for viable integration — committed assessment

- **Ratified:** spatial edits store exact authored property endpoints. Canvas pointer intent stays relative
  and transient; numeric controls, accepted edits and Undo/Redo share one canonical operation. No separate
  durable Move/Scale/Rotate command family.
- [ ] Implement/test that moving-object Undo rule before pose history ships. Never apply stale inverse drag
      deltas after evolution. User settled deletion Undo: restore authored setup and restart the restored
      object, without runtime snapshots or scene-clock rewind. Canvas transform edits keep motion running by
      default. Moving-parent structural edits still need explicit semantics; no existing Preview3 defect
      claim.
- [ ] Implement/test both solver resize operations with their actual consumers. Settle transient live forcing
      versus simulation-state Undo before those interactions ship. These gates do not block stateless GPU
      work.
- [ ] Activate the shared scalar/vector/complex contract after its completed design-level review closure: one
      spatial base/tree, finite typed output selections, atomic intended roots plus changed-producer
      validation, independent views and one global preferred analysis resolution. Preserve version1 recipes
      and scalar facades. Shared documents, typed outputs, workspace bindings, mixed-program lowering, motion
      and family payloads are authored. Worker/view/UI integration is incomplete. Attached tracers and free
      live coefficients with Normalize are the revisable lead defaults for unpublished integration; they are
      not explicit user ratifications.
- [ ] Integrate all viable demonstrated capabilities in coherent, independently usable slices after foundation
      assessment; retain required custom-input paths, useful features and honest mathematical/performance
      semantics. The user explicitly wants viable integration, not only disconnected demonstrations.
- Tooling: pnpm 12.16.1; Preact 11.1.1, Signals 2.11.4, Vite 8.3.5, TypeScript 7.0.2, Vitest/provider 5.0.5
  and Playwright 1.64.1 installed and locked. The original 459 cases are preserved. Strict application,
  worker, browser-test and configuration checking passes; Node-only E2E/build tooling uses JavaScript, so the
  additional Node-types request is withdrawn. The subsequently approved eighth direct dependency, vgpu0.6.0,
  is installed without scripts or a patch for the WebGPU integration. Preact is the current greenfield main
  UI; committed feature and standard-entry acceptance remain open without a retired-runtime compatibility
  gate.
- Current integration evidence and the remaining test-harness investigation are owned by the
  working-intermediate section above. Earlier prototype/focused runs do not establish whole-suite or 1024/60
  acceptance.
- [x] Native shader activation in the execution worker/main page. Production WebGPU-target lowering/compiler
      now represents all17 formulas with numeric transforms/softness/raw time and wrapped wave phase; no
      native CPU inputs. Shared metadata/GLSL compatibility and promoted WGSL byte identity are checked.
      Earlier20 focused plan/compiler tests and555 units establish that historical slice. The mixed WebGPU
      worker and tested main TSX mount execute native plans; full main/default-entry product acceptance
      remains open above. The old Gaussian-only GL preview limitation is not the current execution-worker
      state.
- [ ] Migrate tests/build/module boundaries coherently with the foundation: useful type-checking, Vitest
      numerical/runtime tests, Playwright-backed browser tests, reproducible pnpm scripts and pnpm lock. Do
      not add an npm lockfile. Preserve current behavioral coverage.
- [ ] Finish with a GUI refinement pass across all integrated capabilities: scene/function grouping,
      contextual inspectors, spatial groups versus field operations, simulation-specific controls, layer/view
      choices, comparison, keyboard/touch/DPR, compact diagnostics and responsive toolbars. Keep features
      discoverable without clutter or hiding current state.

## GPU rendering and computation — committed isolated experiments

Backlog — richer comparison (proposal under refinement):

- [ ] Replace the fixed pair with dynamic Add/Duplicate/Remove views and a selected-view settings panel. Each
      tile identifies its differing settings and owns inspection against its exact output/lattice/policy.
- **Ratified:** sources and simulation time stay linked. Source geometry, strength, enabling, motion, Painted
  data and solver grids remain shared. Per-view sample settings affect analysis/rendering, not separate
  simulations.
- [ ] Compare appearance/layers, coarse/fine/native reconstruction, thresholds/ambiguity/levels,
      palettes/color bounds and compatible scalar combinator overrides. Combinator changes must be labeled as
      different field results over the same sources.
- [ ] Offer linked camera and compatible numeric scales, with explicit per-view overrides. Shared color bounds
      should remain useful for intensity comparisons so independent Auto normalization does not hide
      differences. Reuse identical computations and measure the additional cost of genuinely different
      grids/composition.

Backlog — high-quality color and HDR (after main integration):

- [ ] Replace discrete palette lookup stepping with continuous interpolation and assess perceptual
      interpolation (including Oklab) on animated scenes. Preserve scientific palette intent, signed centers
      and categorical source boundaries.
- [ ] Provide presentation-quality presets plus advanced settings for compatible output precision/format,
      sRGB/Display-P3 color space, SDR/HDR and optional dithering. Bit depth and canvas format are dependent
      choices; do not offer an unsupported arbitrary10-bit canvas option. Show effective configuration without
      claiming measured physical display precision. Global defaults with per-comparison-view overrides are a
      proposed UI direction.
- [ ] Add configurable higher-precision presentation, including float16 canvas output where supported. Float32
      field computation/storage stays unchanged. Verify the complete output path; successful HDR canvas
      configuration alone does not prove physical HDR display.
- [ ] Use HDR where it improves the visuals: curated luminous waves/particles/density peaks and
      purpose-designed HDR palette variants, with coherent SDR rendering. Candidate looks include warm Ember,
      violet/teal Aurora, cyan Glacier and blue/orange Signed glow; these names/designs are proposals, not
      standardized or validated scientific maps. Judge real animated scenes and controls before choosing
      defaults.
- [ ] Keep HDR brightness/exposure distinct from palette interpolation and scalar thresholds. Current SDR
      palettes should retain their intended appearance instead of being automatically stretched into HDR.
- [ ] Tune Auto threshold and Auto color-range behavior for visual appeal as well as coverage: per-frame
      normalization can hide changing intensity. Compare stable/reference scaling and adaptive modes on actual
      evolving scenes; keep threshold, color range and luminance/exposure independently meaningful. Preserve
      configurable smoothing and per-frame observations. Evaluate initial/evolved contrast, motion, peak
      intensity and signed-field balance before choosing scene defaults.
- **Updated decision:** presentation quality is configurable, including optional dithering. This supersedes
  the earlier no-dithering ruling. Keep Off/Auto/On choices at the output stage; scalar data, classification
  and contour geometry are unchanged. HDR/color-quality work remains backlog and must not delay main-page
  integration.

Contract: [rendering experiment](rendering-experiment.md). Float32 shader arithmetic **and field textures**
are the target. No deliberate decimal rounding in calculations; visual quality matters rather than preserving
15 significant digits.

- [ ] Measure the delivered GPU pipeline: cold startup, sustained presentation, interaction, uploads/readbacks
      and enabled-layer costs on useful scenes. The renderer choice is settled; a new CPU/Canvas head-to-head
      benchmark is optional context, not a release gate or CPU-optimization task. Prototype acknowledgement
      times alone do not establish 1024/60 FPS.
- [ ] Finish remaining GPU promotion consumers: source/group preview, compact truthful timings,
      resize/DPR/lifecycle and full-function coverage. Negative/cumulative rotation shader emission is
      repaired in the uniform-based production device and covered by passing browser cases. Prototype 384²
      timings do not establish displayed 1024/60.
- [ ] Advance the committed GPU production path where evidence and architecture give a clear answer; surface
      genuine trade-offs: worker-owned field/render lifecycle, truthful unsupported-GPU handling,
      source/function coverage, custom-JS watchdog/restart, inspection/sample labels without recurring
      full-grid readback, resizing/DPR and resource cleanup. Preserve static hosting and existing useful
      features.
- [ ] Expose clearly named **Marching squares** contours (straight segments extracted from an explicit sample
      grid) and **Field contours** (smooth boundaries of the displayed field). Cell inspection and ambiguity
      controls describe marching squares. Keep fill/reconstruction labels consistent with the selected
      interpretation; comparison can show both.
- **Ratified:** use pixel-level evaluation now for source-color mixing, sharing the existing shader compiler
  instead of dense native per-source planes. Analysis samples still own classic marching squares and
  inspection; custom/data fields retain their data lattices. Implement accepted input/parameter borrowing
  through existing resource owners. Scratch timings show viability, not integrated production performance.
- [ ] Add **Native / display-resolution** rendering for analytic fields, reusing the actual GPU field
      functions at rendered pixel positions. Keep the explicit analysis grid for marching squares, point
      classes, values and cell inspection. Painted/evolved/custom-input grids retain their own data resolution
      and are reconstructed for display; render quality does not change simulation dynamics. Profile useful
      scenes before choosing the default quality. This is a design target, not an existing option.
- [ ] Extend field-aware reconstruction to phase complex components, gradient vectors and source-color
      contributions/accumulators. Preserve categorical dominant-source boundaries and measure
      custom/source-color upload costs.

Keep nearest/pixelated inspection and measured render-scale/palette quality work available as useful view
refinements. Bounded cubic reconstruction, higher-bit display buffers, Float16 and Wasm have no active
implementation task; reconsider only for a demonstrated visual, memory or performance problem. WebGPU
integration is active under the helper-selection section below. Float32 remains the target. SharedArrayBuffer
is not an active requirement: GPU fields stay resident and custom inputs already use transferable
ownership/recycling.

## Broader 2D fields — committed production integration

Contract: [field experiments](../field-experiments.md). The isolated proofs are accepted; viable production
integration is now authorized under the foundation design. Current consumers use the static-site contract.
Product renaming is a separate decision.

- [ ] **Shape fields:** production GLSL primitives, smooth union/intersection/subtraction, pullback warping
      and hillshading are authored. Ten actual Chromium/Firefox cases and 36 HTTP-consumer checks pass; strict
      checks pass. Independent bounded math/source review passes. Next: typed distance/implicit outputs,
      execution/view/UI wiring and useful dynamic scenes. Preserve exact-versus-approximate distance meaning
      and zero boundaries.
- [ ] **Flow fields:** production vector kernels and a GPU-resident tracer/arrow owner are authored, with
      square isotropic world coordinates, fixed integration and explicit context ownership. Four pure
      reference tests, strict checks, all 18 actual Chromium/Firefox executions, four desktop/narrow
      HTTP-consumer checks and independent bounded final review pass. References are retained test fixtures,
      with no gitignored scratch dependency. Next: execution/UI wiring, streamlines/trails and
      gradient/contour-following particles.
- [ ] **Stateful grids:** Gray–Scott reaction–diffusion, genuine wave propagation/reflection/interference and
      SmoothLife-like continuous cellular automata. Author demo and 14 numerical tests delivered; independent
      equations/solver/browser review passed defining behavior but found invalid-seed/family recovery
      repeatedly reuses Wave dt in Gray–Scott. The coherent selector/parameter recovery repair and
      real-browser regression are independently closed; the isolated proof is accepted. Preserve
      solver/control integrity during integration. Use evolving grids rather than time-only formulas.
- [ ] Choose coherent integration slices after review: editable field objects, reusable visualization,
      controls appropriate to each simulation, stable reset/step behavior and honest performance limits. Avoid
      introducing a general framework before these consumers demonstrate the need.

## Orbital and wave-field objects — committed integration

Use our interactive sources/objects/groups to generate electron-cloud and related scientific-looking scenes
naturally; no static image replicas or disconnected orbital-only viewer. Support both scientifically grounded
configurations and freer animated experiments with our own visual styling.

- [ ] Implement the accepted scalar/complex distinction in document/execution composition: coherent amplitudes
      sum before deriving density; density-only blending remains separate. Finish group projection and slice
      binding at activation; no generic graph framework.
- [ ] Integrate reusable orbital objects. Hydrogen-like Z=1 n=1…4 complex-amplitude GPU kernels, a test-only
      numerical reference and an actual-module HTTP consumer are authored; focused strict checks pass. All 12
      Chromium/Firefox executions now pass. The initial Chromium phase-density drift was traced to a non-unit
      sin/cos pair and fixed by normalizing the phase vector; test limits were unchanged. Both HTTP-consumer
      browser checks and independent bounded kernel/basis review pass. The model is a nonrelativistic single
      electron with a fixed point nucleus; density remains 3D volume density on a slice, not a projection or
      2D renormalization. Next: editable orientation/scale/strength, coherent superpositions and UI wiring.
- [ ] Provide density, signed-amplitude and phase/density views where meaningful; selectable 2D slice
      orientation and useful fixed/normalized color mappings. Distinguish slices from projections, and
      nonnegative probability density from signed amplitude.
- [ ] Make motion and parameter editing part of the same object/group interaction model. Single-state density
      is stationary; animate slices, spatial transforms or coherent superpositions rather than implying
      electrons follow classical orbital paths. Preserve the separate Carbon-12 particle illustration.
- [ ] Validate nodal patterns, sign/phase behavior, superposition interference and visually useful starting
      presets. Scientific-looking output alone does not establish a physically accurate many-electron atom.

## Performance and usability investigations

- **Firefox presentation/labels/comparison:** user reports default Droplets jumping/flickering and sample
  labels flashing.32 actual static-candidate screenshots/13 commits show smooth CPU poses and no repeated
  older PNG in that sample; this does not disprove compositor tearing. The earlier label-count alternation
  (0/256 during asynchronous refresh) is fixed in source: capture identity is truthful, invalidation and
  replacement are guarded, and a single-flight/latest-pending reader handoff lets native advances continue.
  The controller review's13 pure unit cases pass. This resolves the count/publication defect, not the separate
  user-reported visual flicker; that is not declared globally fixed. A newer Charge dance screenshot shows a
  rectangular shaded seam and a closed contour plus detached stale-looking fragment. Arendt owns contour-root
  investigation; Boyle owns frame-consistency review. Current source review has not localized the cause; the
  screenshot needs matched submitted generation/root identity, sample-validity statistics and contour counts
  before attributing it to field data or stale geometry. See
  `.scratch/explorer/firefox-frame-order/charge-dance-glitch-review.md`. Comparison sizing had two global-idle
  waits, now removed. Resize during stage/present also mixed mutable raster sizes; one captured raster now
  carries through presentation and queued redraw uses the latest size. The source fixes are in the current
  static refresh. Original toggle regression2/2 and independent combined spatial/raster8/8 pass; held-raster
  worker regression passes. A later pre-enabled test relied on incidental scheduling, then its single revised
  barrier fixture failed because updates coalesced. At the retry limit, independent review prepared a
  reversible UI-predicate isolation test; the user approved replacement and one run. That exact run now
  passes4/4 Chromium/Firefox, retaining real attachment/raster and the separate worker queue proof. No sleeps,
  raised timeouts or weakened raster assertions. Logs: comparison-ui-idle-approved.log; capture:
  .scratch/explorer/firefox-frame-order/. Remaining flicker is not declared globally fixed.
- **Root review:** read the latest greenfield verdict/addenda. Confirm each finding against current source
  before adopting it. Consolidate viewport/raster ownership and asynchronous presentation/observations using
  the existing typed model/compiler. Preserve distinct classic marching squares versus field/level contours;
  do not erase a capability to unify a drawing path. World-anchored glyph spacing is a proposed behavior
  change, not yet ratified. Avoid an automatic eight-layer/five-service rewrite based on file size/import
  counts alone. Report: .scratch/rendering-foundation/root-fix-review/greenfield-verdict.md.
- **Independent Claude Sonnet review completed:** user-requested CLI used only Read/Grep/Glob, no shell,
  edits, MCP servers or children; actual model claude-sonnet-5-5. It confirms label invalidation and
  identifies mutable resize state between stage/present as a source-level race. Cross-canvas physical
  presentation is not proven atomic; GPU queue ordering within the shared device remains sound. Verify runtime
  effects before claiming their cause. .scratch/explorer/firefox-quality-review/sonnet-review.md.

- **Firefox new-main throughput — historical profile; current-source performance unmeasured:** the reported
  1.4FPS was reproduced on an earlier candidate at536–538ms advances plus205–214ms Auto redraws. A later
  pre-native-loop source profile measured198–218ms advances and3–4ms Auto redraws (about4.5–5 updates/s), with
  two4/276-byte maps at85–109ms. Those numbers describe that measured revision, not today's submission path.
  Native stateless submission, resident GPU Auto, asynchronous captured observations and direct native
  rendering are now implemented in source; renderer/query/controller/UI correctness gates pass on source. The
  served candidate is now84modules/77ms and contains the recent viewport/Clear/diagnostics/policy changes; its
  4/4 static gate does not measure playback FPS or integrated GPU timestamps. No current mounted playback FPS
  or integrated GPU-timestamp profile is claimed. Galileo's optional timestamp transport remains in progress;
  worker wall times must not be labeled GPU time. The native path preserves unavailable invalid samples while
  authored/custom/stateful transactions retain recovery. Historical profile and query evidence:
  `.scratch/explorer/main-integration/firefox-pipeline-improvement.md` and `gpu-readback-architecture.md`.
  Mozilla1870699 describes completion polling; it does not prove today's bottleneck or its cause. No
  sleeps/prefs/empty-submit/browser workaround or relaxed failure behavior.

### Follow-up performance review — current-source disposition

Read `.scratch/rendering-foundation/root-fix-review/followup-performance-review.md`. It is source-only; the
following tasks distinguish confirmed paths from unmeasured costs. Full P1–P8 disposition:
`.scratch/rendering-foundation/root-fix-review/followup-performance-disposition.md`.

- [ ] **P1/P2 — frame and presentation latency:** measure the delivered native submission/Auto/observation
      path and visible presentation separately. The source implementation and coherent viewport receipts are
      present and included in the current served candidate; the latest mounted-main GPU gate has a missing
      Firefox render capture. Earlier readback-heavy profiles are historical, not today's performance
      baseline. Three error filters are present per scoped operation, but scope pops totaled1–3ms in that old
      trace; “one GPU-process round trip per pop” is unproven. Preserve required transactional failures.
- [ ] **P3 — allocation and copies:** measure full-raster texture, contour-buffer and bind-group creation.
      Rethink retention per operation: strict authored Look failures must preserve the accepted image, while
      admitted native Play may render directly. Evaluate resize-keyed reuse/bindings where needed. The user
      explicitly requested rethinking implementations, not freezing private staging on every frame. Preserve
      failure behavior and borrowed-resource lifetimes rather than a particular allocation/copy mechanism.
- [ ] **P4 — shader/layer work:** measure repeated component/projection sampling, per-pixel level loops and
      analytic source evaluation on relevant scenes. Reuse identical reconstruction only when configs and
      flags match. Evaluate efficient level geometry without deleting colored levels or conflating them with
      the active classic marching-squares contour; preserve requested pixel-level source-color quality.
- [ ] **P5 — compilation:** measure warm scene/Look alternation and added-comparison compile counts. The
      current analytic cache is one slot and base pipelines are per renderer. Reuse device/format/layout
      compatible pipelines when the measurements justify it; string hashing or an arbitrary-size LRU is not a
      requirement in itself.
- [ ] **P6 — UI subscriptions:** count actual root/leaf renders and CPU work in the real main. Root signal
      reads and reconciliation/key creation exist. Arendt measured80 field commits +81 workspace accepts
      causing161 root renders, with measured controls rendering at the same cadence in Chromium/Firefox. CPU
      cost remains unmeasured; report `.scratch/explorer/main-render-cost/report.md`. Isolate narrow
      subscriptions where useful without a speculative blanket memo pass or a newly imposed4Hz throttle.
- [ ] **P7 — command payload ownership:** profile large Paint/custom/edit payloads before removing copies. The
      pre-send clone is an intentional admission snapshot across asynchronous readiness. Any replacement must
      preserve caller intent and retained authored/history buffers; do not detach them through transfer. User
      explicitly wants implementation reconsidered: immutable handoff is required, double cloning is not.
      Likewise share reconstruction work across projections and reevaluate mixing work without losing
      phase/density distinctions, same-frame attribution or the chosen smooth visuals.
- **P8 — retain:** bounded tick batching, GPU histogram reduction, resident parameters/Paint and <=256-address
  sparse gathers are confirmed. Reuse existing instrumentation for Chromium/headed-Firefox map/scope/compile/
  submit/allocation counts; distinguish wall waits from GPU time. Add measured regression budgets only when
  supported, not arbitrary round-trip/allocation limits or new benchmark infrastructure.
- [x] Native frame-submission handoff implemented in source per
      `.scratch/explorer/main-integration/native-frame-submission-design.md`: submission is separate from
      captured controls/labels/probes, Auto is GPU-resident, and ordered512-point recording retains strict
      authored/custom/stateful transactions. Per-operation staging, immutable handoff and shared native roots
      avoid mandatory per-frame copies. The corrected query/view handoff uses16-byte effective policy and
      276-byte statistics buffers with query-private EMA. The latest mounted-main GPU gate remains partial;
      current-source sustained playback/presentation performance is unmeasured.

### Other retained investigations

- **Waves startup:** reported real 10-to-60 FPS sluggishness is not fully reproduced/root-caused. Chromium
  runs showed a smaller 43-to-60 or 50-to-60 warmup; FPS-counter reset fixed a separate stale reading. Revisit
  exact browser/grid/layers and cold compilation/allocation/queue costs if the stall persists.
- **Firefox dense rendering:** Waves512 measured around 20 FPS; colored multilevel Noise/Terrain contours are
  expensive. Native Terrain sampling/packed transfer and paused level caching help particular costs, not all
  animated drawing. Use production GPU comparison to isolate remaining work and prevent native fast-path
  regressions.
- **Auto/estimates:** assess useful variation versus over-normalizing motion, especially Droplets. Frequent
  analysis and smooth averaging are implemented; verify real scenes and typical-motion estimates rather than
  using rare complete overlap as the default. Keep full/stress/manual alternatives explicit.
- **Browser/device coverage:** physical touch and fresh Safari profiling remain unverified; desktop Chromium,
  emulated touch and Firefox have executable evidence. Check display-scale/context recovery when adopting a
  new renderer.
- **Investigation — intermittent Firefox startup/session connection:** two final probe-source runs failed with
  GPU initialization / existing scalar-session bootstrap timeouts and a Vitest Firefox browser-session
  connection timeout; respectively689 and646 cases completed. The second ended after163.67s. Independent
  assessment found no proven cause. Changed controls pass:32 actual Firefox app-frame cycles (observed
  live-worker peak1,31 closes before teardown; last close unobserved), predecessor/bootstrap pair2cases,
  overlapping Firefox files36cases, both-browser files72cases and added direct-GPU/1024 workload140cases. The
  original full workload then passes720/720,36files13.76s with detailed pool/provider/API logs and unchanged
  policies. That run used four initial sessions without later page creation; no stalled process required
  sampling. It establishes the current release gate, not a causal repair or guarantee of future startup
  reliability. Failed evidence is preserved. No forced cleanup, new preference, timeout increase or
  concurrency reduction. Common macOS warnings also occur on passing runs; display-off predates earlier
  passes. Revisit on recurrence with the actual session/context/page/worker stage and read-only samples of the
  exact task-owned processes; avoid another blind retry or speculative production change.
- **Optional layer diagnostics proposal:** per-layer CPU/GPU costs for shading, levels, main contour, arrows,
  grid and text; retain compact always-visible normal diagnostics. The user chose removal of colored-level
  outlines; an additional outline control is not needed. Measure remaining colored-level cost separately.

## Dynamic scenes, fun and appearances — committed pass after mechanics

The inspected new-main candidate is usable at desktop/narrow widths but still exposes long inactive numeric
input values and a very tall appearance sidebar. Refine compact numeric drafts, contextual control grouping,
and panel density in the final GUI pass; preserve full internal precision and existing feature visibility.

- [ ] Curate predefined scenes after integration so the collection demonstrates every distinct
      field/simulation/rendering family through attractive dynamic behavior. Favor meaningful motion/evolution
      over static demonstrations; retain intentional static study cases where they teach something useful.
- [ ] Consolidate duplicate scenes and redundant variants; the user explicitly permits removing duplicative
      scenes in this curation pass. Preserve underlying useful functions and feature coverage.
- [ ] Make recommended Looks, palettes, thresholds, motion/solver settings and input affordances suit each
      scene; keep global sample preferences and independent Scene/Look comparisons coherent.
- [ ] Assess and add viable engaging interactions: pointer impulses, stirring/forces, emitters, seeds/brushes,
      grabbing/moving objects and field-driven particles. Map them clearly to scene capabilities, with
      mouse/touch/keyboard access, Pause/Step and Undo behavior.
- [ ] Assess useful new appearance treatments with the actual fields: hillshading, particle trails/flow
      texture, phase/density encodings, selective glow/contrast and clearly distinguished contour
      reconstruction. Add effects only with a concrete visual/interactive benefit and measured cost; do not
      hide physical/value semantics behind styling.
- [ ] Capture and review initial/evolved scenes, real interactions and scene transitions; refine visual
      defaults for every retained scene. Then complete the final cross-feature GUI pass recorded under the
      foundation work.

## Additional composition proposals

- Demonstrate subtraction recipes using nested groups: first/base, mean or maximum base minus sum/mean/maximum
  cutters. The current tree/reducers can express these; decide whether named recipes or extra flat modes add
  useful clarity.
- Strongest magnitude, smooth max/min with blend width, RMS and saturating sum remain proposed combinators.
  Distance-specific smooth Boolean operations belong to the distance-field semantics, not an ambiguous
  replacement for influence combination.
- Arbitrary blending of all rendering modes is not a current commitment; explicit phase×magnitude,
  direction×slope and linked comparison are the chosen combinations.

## Exploration tools — committed

- [ ] **Undo/redo beyond painting:** object creation/removal/grouping, transforms and parameter edits. Treat a
      slider drag as one user edit; keep simulation ticks out of edit history. Revisit with the new
      definition/runtime ownership so undo semantics remain coherent. Property-only coalesced undo/redo is
      implemented in the GPU preview; broader tree/pose edits remain. The new main has exact spatial
      model/collector operations (35 focused tests) and continuing-motion/restart runtime reconciliation (16
      tests). Session/worker, controller and actual canvas consumers remain integration work.
- [ ] **Save/reopen/share experiments:** preserve definitions, settings and seeds; support saving/reopening
      and static-host-compatible sharing. Define versioned files/links, stateful snapshot limits and explicit
      handling of imported trusted custom code. This is approved and replaces the previous save/import/export
      deferral. GPU-preview static fragment links are published in preview 6 using the existing versioned
      recipe validator and activation gate; four unit and eight focused Chromium/Firefox cases, the
      full703-case suite, strict typechecks, four static-subpath checks (including actual share-link reloads)
      and independent closure pass. Links are bounded to64KiB with JSON-file fallback. Reproduced
      older-file/newer-link and picker-reselection races are fixed at their input owners. Broader-family
      recipes and stateful snapshot semantics remain.
- [ ] **Bounded Remix:** seeded, sensible variations of the current scene, with Undo and safe numerical
      parameter ranges. Broader than the existing Random sources scene; keep recognizable starting
      experiments. A backend-independent scalar parameter candidate passes13 focused tests and preserves
      object identity, authored data and motion. It is limited to native gain attenuation and progressively
      weakens fields, so it is not accepted as the intended Remix feature. The current working integration
      supersedes that candidate with two-sided native gain/softness variations and one existing edit/Undo
      transaction; Preview10 passes full/static/independent acceptance. Frame/size changes still require the
      pose-history contract. Retain runtime transactional validation because changing signed cancellation can
      increase aggregate magnitude despite smaller individual gains. No CPU field evaluator or new history
      owner is needed.
- [ ] **Interactive probes:** point/line/time measurements for scalar values, vector direction/magnitude and
      complex phase/density. Scalar UI is published in preview7 using bounded actual-GPU lattice gathers and
      explicitly named bilinear reconstruction; optional geometry/preferences persist in recipes, histories
      remain transient. Independent code review, five desktop/narrow/DPR2 walks and focused Chrome/Firefox
      checks pass. Resize-marker and stale-workspace findings are repaired and independently closed; later
      user settings survive queued replacement and delayed file reads while untouched imported settings apply.
      Sparse codec/plan inputs reject before partial output. Final720-case normal suite, strict checks and
      four static-subpath checks pass. Extend typed vector/complex measurements when those producers
      integrate. No recurring full-grid readback.

## WebGPU helper selection and parallel integration

- [ ] Integrate the selected helper through the existing execution worker, committed generation/validation
      boundary and custom-JS isolation, preserving committed behavior. Avoid a second permanent backend or
      experiment protocol. CPU remains only for retained control/custom/UI work. WebGPU is the evaluated
      target; historical release records remain, and their standalone artifacts were retired on 2026-11-03.
- Experimental dependencies stay isolated in ignored `.scratch/explorer/gpu-library-comparison/`:
  TypeGPU0.12.9, vgpu0.6.0 and WebGPU types0.1.74. Install passes with pinned pnpm12.16.1 and reviewed
  explicit denials of unused Node/Dawn builds. The comparison did not add TypeGPU or extra WebGPU types to the
  application; approved vgpu0.6.0 has since been installed in the application/lockfile. TypeScript7 already
  supplies WebGPU types; the redundant extra ambient reference was an experiment configuration error, now
  corrected. Independent compatibility checks separate it from actual library declaration failures. Worker
  handoff (2026-11-03; all six handles are listed in STATE.md):

Exclusive performance windows are closed; no benchmark hold is active. The mounted-main Firefox render-capture
gate remains at its two-attempt limit; independent challenge is complete and renewed user permission is
pending. Normal functional runs remain separate from that held gate.

Lead owns controller/UI integration and build. The served candidate is now84modules/77ms; its bounded static
gate passes4/4 in5.6s. The separate Firefox render-capture hold and Charge dance glitch remain open.
Current-source component GPU6 + controller2 cases pass.

| Worker   | Last assignment                                         | State                                                                                   |
| -------- | ------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| Galileo2 | GPU timing transport and isolated view fixture          | Completed; fixture is not run, related gates held                                       |
| Hooke2   | Held-test challenge/preparation and GPU consumer review | Completed; consumer2 units +6 UI browser cases pass                                     |
| Sartre2  | Clear repair and profiler held-test challenge           | Completed; Clear independently accepted, timing oracle needs correlation                |
| Arendt2  | Viewport ownership and contour-root diagnostic          | Completed; final contour209 segments match exactly in2 browsers, transient remains open |
| Boyle2   | Actual-app Charge dance capture/startup evidence        | Completed; current worker HTTP200, tick233/234 captures, artifact cause remains open    |
| Hegel2   | TODO/README/goals reconciliation                        | Completed; lead owns final STATE/TODO sync                                              |

The latest user instruction is to let these assignments finish and start no new workers or replacement
assignments. Temporary429 retry permission applies to an unfinished existing assignment only. All six
assignments have now finished; no replacement work was started.

### Current worker/hold status

Normal functional browser checks need no exclusive performance window. The retry holds remain the isolated
orbit-stroke and pointer-cancel cases, main orbital exact capture, marker selection, two older recording
fixtures and the profiler render/held-map gates. Independent challenges and prepared changes are recorded;
renewed approval is still required for held retries. The cumulative-loss GPU test fallback is not an accepted
oracle. Focused Clear repair and component profiling gates do not certify release acceptance. STATE.md records
the exact evidence, stop boundaries and next steps.

Completed release, prototype and test chronology is retained in the [Explorer worklog](explorer-worklog.md).

### Formatting cleanup — completed after worker handoff

- [x] Applied the approved formatter to the28 remaining files after all workers finished. Full
      `pnpm format:check` passes across284 files; app/worker/tooling typechecks pass. A separate verification
      build passes4/4 static Chromium/headed-Firefox cases (6.5s). Worker and CSS output match the served
      build; main module ordering changes its hash. The original4186 artifact remains available. No held test
      ran, dependency changed, worker started or Git state mutated. Evidence:
      `.scratch/explorer/main-integration/handoff-format-final.log`, `format-*-types.log`, `format-build.log`,
      `format-static.log`.

### Main lint cleanup — completed

- [x] Removed all 39 lint errors in `main-controller.ts` and `main-explorer.tsx`: required braces, unused
      imports and explicit unused values for intentional reactive history reads. Current scoped lint exits0
      with15 warnings; all3 typechecks pass. All6 emitted verification files are byte-identical to the
      prior4/4-tested formatting build, so no browser or held-test rerun was needed. Whole-project baseline
      still has errors elsewhere; this is not global lint closure. Logs:
      `.scratch/explorer/main-integration/main-lint-cleanup.log`, `lint-cleanup-*-types.log`,
      `lint-cleanup-output-comparison.txt`.

### Resident-resource cleanup — completed in source

- [x] Removed temporary Set-to-array copies in resident-input/evaluator disposal; cleanup only deletes current
      members, with no insertion path. Added required braces in recipe actions/history. Scoped lint exits0;31
      focused resource/history units and all3 typechecks pass. Evidence:
      `.scratch/explorer/main-integration/lifecycle-cleanup-{unit,lint}.log` and `lifecycle-*-types.log`. This
      source change is included in the current77ms artifact; refreshed static checks pass4/4 in5.6s. No held
      test ran.
- Intentional lint finding: Painted preallocation uses validated2–1024 sample dimensions and fills every slot
  before publication/resampling. The two `no-new-array` findings are not confirmed defects; replacing them
  with an extra initialization pass is not justified. Keep them separate from real correctness failures when
  deciding lint policy.

Current cleanup refresh: `main-cleanup-refresh-build.log` records84modules77ms;
`main-cleanup-refresh-static.log` records4/4 passing actual Chromium/Firefox checks in5.6s. Formatting, main
lint and resident-resource cleanup are delivered at the same4186 URL. The Firefox visual artifact and held
retries remain open.

Firefox visual investigation update: the current77ms build also completed eight live captures at2560×1325 CSS
(field1038.5²), tick brackets231–265, no page errors; all eight visually inspected without a decisive
reproduction. Across both capture sizes16 live frames are reviewed. Defect remains open; current-build user
confirmation requested and pending. Evidence `.scratch/explorer/firefox-frame-order/live-large-charge-dance/`.
No production change or new worker. Further identical capture runs need new evidence, not blind repetition.
