# Explorer worklog

Completed release, prototype and test chronology moved from `TODO.md` on 2026-11-03. This is provenance, not a
current status or production-parity claim. Current open commitments and holds remain in `TODO.md`.

## Superseded current-integration and release snapshot (verbatim)

This captured status predates the mounted recording E2E and current worker/hold snapshot. Its pending items
are historical; consult the active TODO for current dispositions.

### Current integration evidence and next work — 2026-11-03

- [x] Resident scalar policy/query producer32GPU; direct view12units/38GPU; evaluator7units/18GPU. Independent
      component reviews accepted. Strict authored/custom/stateful admission remains transactional; accepted
      invalid native samples render unavailable on both private and direct paths.
- [x] Whole-plan sample/cell capture producer30GPU across both engines, independently replayed. Native worker
      host25 +session15 pass40/40; actual observation gate4/4 (2.74s) covers held289-value read with advancing
      native frames and captured effective/explicit cell thresholds.
- [x] Separate native submissions from strict commits and captures. Request IDs are assigned at posting,
      fixing the reproduced2,1 concurrent-ready ordering. Observation results never settle a mutation or
      change its clock. Native outputs exclude summaries by type.
- [x] Connect asynchronous main labels/cells/probes outside the mutation drain. Complete labels remain visible
      while a newer plan maps; geometry/hide/context retire obsolete plans. Label review13 focused cases
      passes. Probe/cell consumer13 +planner8 pass21/21; cell/probe and label readers alternate fairly in one
      read slot. Paused observations refresh to the exact stopped frame; playing observations retain their
      capture clock.
- [x] Accept matching delayed controls by context and per-output monotonic revision. Explicit numeric channel
      intents pass22/22 browser cases. Captured statistics own their timestamp. Wide-value label planning
      again uses valid matched observed bounds; values themselves remain unrounded.
- [x] Connect async recipe snapshots for active/inactive frozen channels, preserving authored Auto settings
      and rejecting superseded intent. The combined controller/label/probe gate passes98/98 (8.13s); this
      includes a red-before-fix failure-order regression: Save after a known paused controls-read failure now
      rejects instead of waiting forever, and a fresh receipt permits export again. Independent controller
      review replayed82 earlier cases; the latest small failure-outcome fix awaits independent closure.
- [x] Implement the confirmed frozen GPU policy-lifetime root fix. Mode-away/back originally failed in both
      engines; retained effective/math state now survives without retaining old field roots/statistics. New
      actual policy/query gate20/20 and host27/27 pass. Strict reactivation abort retains dormant state;
      accept consumes it. Initialization is separate from math reset. Independent review and
      actual20GPU/27host replay accept the delta. Lead retention/frame/recording query replay passes24/24
      (5.88s). Included in the latest candidate; broader release acceptance remains open.
- [x] Retain full native timing evidence. Sixteen sequential native acknowledgements perengine, without
      awaiting controls between them, show warm medians Chromium1.2ms/Firefox2ms; first3/5ms. Individual scope
      waits remain small in this run. Both cases pass1.97s; logs and parsed JSON are retained. This is not
      presentation FPS, sustained main-page performance, or1024/complex-scene proof. The old4.5–5updates/s
      measurement describes the earlier blocking loop, not this candidate.
- [x] Implement the query-owned512-slot GPU recording producer. Author actual browser gate passes4/4: 812
      ordered samples across wraparound, no-map appends, held-read continuation, full-ring refusal,
      unavailable/numeric flags and cleanup. Lead current-source combined query replay passes24/24.
- [ ] Wire ordered recording into worker/session/controller. Current UI history still contains coalesced
      sampled observations; it must not be described as recording every accepted field. Preserve CPU-owned
      full-precision sequence/time/context metadata, drain accepted samples on stop, and apply backpressure
      before overwriting unread slots.
- [ ] Close held MainExplorer orbital/marker cases. Orbital test now preserves valid-count/min/max evolution
      using exact stopped-frame captured statistics. One focused Chromium/Firefox retry has been requested
      under the user's AGENTS.md retry-limit rule; **approval pending**, no rerun. Prepared rationale:
      `.scratch/explorer/main-integration/orbital-native-test-retry.md`. Marker selection needs causal
      evidence before a new attempt. No deadline/tolerance increase or forced strict backend is authorized.
- [ ] Close independent review of the latest small recipe failure-outcome change, then activate the new main
      as the standard static entry, translating useful test duties and retiring obsolete runtime work.
- [ ] Measure sustained main presentation and complex1024/enabled-layer costs. Broader2D mechanics, dynamic
      Scene/Look curation, comparison expansion, configurable output/HDR and final GUI refinement remain
      committed; they are not displaced or silently removed.

Last maintenance build: `pnpm build` passed (45 modules,88ms), with the complete older entry still default.
The latest whole unit gate passes939/939 across69 files after the current main/renderer integration.
Independent probe closure passes100/100 plus seven host scenarios; history ordering passes73/73 plus nine
lifecycle scenarios. The earlier complete main GUI snapshot was Chromium13/13 and Firefox9/13. Subsequent
Firefox targeted checks still fail Paint latency, orbital Step completion and comparison binding acceptance;
import→Scene passes. Preserve those open failures separately from the new candidate startup/interaction gate.
UI1/UI2 custom-editor repairs are independently closed. Point/Line placement, Capture, recording and Clear
pass in the actual main UI in both engines. C1 is independently accepted; its GPU gate passes4/4 selected
cases in both engines. All three strict graphs pass at the939-unit checkpoint; later in-progress edits require
scoped gates. The fresh static candidate build passes; earlier diagnostics are resolved. V4 preview12 is the
last archived checkpoint record; its files have been retired. These are scoped snapshots, not a combined
release gate or finished GPU-main release.

`pnpm build` produces `dist/index.html` (complete explorer) and `dist/gpu-preview.html` (temporary GPU
migration preview), with local JS/CSS/worker assets. `pnpm preview` serves them. Direct-file/single-HTML
delivery is retired; archived builds are also retired while their historical evidence remains here. One
eventual UI/runtime remains the target.

- [x] Build with standard Vite and the approved pinned pnpm dependencies; remove the custom single-file
      builder, worker-source loader and Blob wrapper. No dependency patch remains.
- [x] Independently verify project-subpath static hosting in Chromium/Firefox: four E2E cases pass, including
      native/custom workers, actual cell inspection and runtime-license assets.
- [x] Verify Pan default, exclusive Pan/Edit/Inspect and Edit-only in-view tools: ten hosted scenarios pass;
      Contour Lab keeps its Inspect recommendation.
- [x] Verify the built GPU page through 16 consecutive iframe open/Pause/close cycles: 16 workers created and
      closed, 16 pagehide events, zero page errors.
- [x] Retain all original 459 behavioral cases; the latest release-unit selection passes 482 cases. Strict
      application/worker/browser/config checks pass.
- [x] Finish the normal parallel browser integration gate: **703/703 tests pass**, 35 files, 11.59 seconds for
      preview 6, preserving maxWorkers4, deadlines and assertions. Four Chromium/Firefox static
      project-subpath checks and all strict typechecks also pass.
- [x] Historical V4 preview 4 checkpoint: at publication, all ten archived files matched the tested `dist/`
      hashes. Complete explorer and temporary GPU preview remain explicitly separate in this migration
      checkpoint.
- [x] Record the verified static checkpoint in the authorized coherent commit. No push; experimental
      dependencies and candidates remain in ignored scratch.
- [x] Freeze **V4 preview 5** with the completed edit-tool refinement. Corrected source passes **691/691
      tests** in the normal parallel run, all strict typechecks and four Chromium/Firefox static-subpath
      checks. Four desktop/narrow interaction walks and independent motion-boundary closure pass. At
      publication, all ten archived files matched tested `dist/` and the live preview's HTTP hashes; the
      earlier unpublished candidate is preserved only as superseded scratch evidence.
- [x] Freeze **V4 preview 6** with static recipe sharing in the GPU preview. All703 tests, strict typechecks,
      four static-subpath checks and independent review pass. Links preserve full-precision
      definitions/workspace, keep imported code staged, handle malformed/oversized data and clipboard denial,
      and retain newer scene/import intent. At publication, all ten files matched tested `dist/` and live HTTP
      hashes. Earlier archive files are retired; their release records remain historical evidence.
- [x] Freeze **V4 preview 7** with scalar point/profile/time probes, bounded actual-GPU observations and
      optional recipe probe geometry/preferences. Final normal suite passes720/720 across36files in13.76s;
      strict graphs, four current static-subpath checks and independent feature/repair review pass. At
      publication, all ten archived files matched final tested `dist/` and live HTTP assets. The earlier
      intermittent Firefox startup failures remain recorded below; no causal fix is claimed.
- [x] Freeze **V4 preview 8** with independent fixed heatmap bounds, full-precision recipe compatibility and
      preserved unfinished edits during imports. Final normal suite passes728/728 across36files in14.61s;
      strict graphs, four static-subpath cases in3.6s, independent source/codec/pixel/import/desktop/narrow
      review and final error-layout closure pass. At publication, all ten archived files matched final tested
      `dist/` and live HTTP assets. No new dependency or renderer path.
- [x] Freeze **V4 preview 9** with a persistent cached analysis grid and consistent tiny-value readouts. Final
      normal suite passes741/741 across36files in16.36s; strict typechecks, four static-subpath checks in3.6s
      and independent source/codec/pixel/import/desktop/narrow/real-DPR2 verification pass. Dense1024 visual
      closure preserves field contrast. At publication, all ten archived files matched tested `dist/` and live
      HTTP assets. Values and point-class GPU overlays remain open.
- [x] Freeze **V4 preview 10** with seeded native gain/softness Remix through the existing parameter edit/Undo
      path. Final normal suite passes763/763 across37files in17.44s; strict checks, four static-subpath cases
      in3.4s and independent14-unit/8-browser/four desktop/narrow Playwright walks pass. All ten files match
      tested dist, pinned reviewed assets and live HTTP. No transform edits, lifetime variation cap, new
      dependency or full Scene/Look parity claim.
- [x] Freeze **V4 preview 11** with actual-lattice sample values, finite same-generation batches, clipped
      labels and recipe visibility. Normal suite783/783 across38files in20.94s, strict graphs and
      static4/4in3.6s pass. Independent125units/14browser/six desktop-narrow-DPR2 walks pass. At publication,
      all ten assets matched tested dist and live HTTP. Enabled labels cost~38–73ms Step-ready versus~3–5ms
      off in the recorded matrix; no60FPS/GPU-time claim. Root packed-gather optimization remains below.
- [x] Freeze **V4 preview12** with packed sparse GPU observations and adaptive gain slider windows.
      Normal792/792 tests across39files20.24s, strict3graphs and22/22 static/control E2E cases12.9s pass.
      Independent8GPU probes and4 desktop/narrowDPR2 walks pass. Six additional matched visual walks and16
      timing blocks complete; enabled-label medians64/1024 are Chromium6.1/10.2ms and Firefox11/10ms versus
      preview11's37.65/49.85ms and56/72.5ms. Step-ready, not GPU time/FPS. An initial791/792 run exposed a
      resize-oracle race; waiting for the actual backing resize preserves exact-label assertions. At
      publication, all ten archived assets equaled tested dist and checked HTTP.
- [x] Diagnose the separate cold-test dependency reload. Explicit optimization removed that reload; current
      GUI tests instead load bundled static assets, so the temporary application-optimization override is
      retired. Current combined failures have no reload warning. Do not raise timeouts, skip assertions or
      change production disposal speculatively.
- [x] Make GUI integration checks exercise the actual static delivery graph using standard Vite public-file
      serving and a build before browser/all tests. Existing assertions are preserved; this stronger delivery
      target did not resolve the combined Chromium failures. Numerical/module tests still import their source
      owners.
- [x] Isolate and fix the Chromium test environment at its launcher. The old default run failed 21/686; the
      same sources passed at maxWorkers1, which established scheduling sensitivity but was not adopted as a
      fix. Controlled overlap then identified the default headless-shell's SwiftShader backend: a 1024-grid
      contour draw delayed unrelated SDF/session work beyond 15 seconds. The same artifact and workload on
      full Chromium/Metal completed those tasks in 14–21 ms. Both test launchers now select supported
      `channel: 'chromium'` only for Chromium; Firefox is unchanged. Independent source/evidence review
      passes, and the actual normal maxWorkers4 suite now passes 686/686. No production renderer workaround,
      serial policy or deadline increase was added. This does not certify software-renderer performance or
      explain the unavailable original mismatched image pair.
- [x] Replace the confirmed stale-frame capture oracle with independent topology/presentation probes,
      preserving exact full-image comparison and read-only inspection assertions. The focused Chromium/Firefox
      case passes in both engines; strict tooling checks and independent bounded closure review pass. This
      does not resolve the separate concurrent timeouts or explain the unavailable original mismatched image
      pair.

Current GPU preview: Gaussian/group/custom/painted-saddle fields, heatmap/bilinear fill/classic contours,
actual GPU cell decisions, per-frame Auto, fixed stepping, property history and recipe save/open/share. Full
Scene/Look/camera/source editing/color/phase/comparison parity remains open. New shape/flow/orbital modules
are being integrated separately; they are not yet available in this UI.

The V4 preview12 checkpoint added packed sparse observations and adaptive gain sliders to preview11
values/Remix/probes/color bounds/Grid. All ten files match tested `dist/` and checked live HTTP at
publication. The archived files were retired on 2026-11-03; earlier archive files are retired too. The
checkpoint's test and feature record remains here. Intermittent Firefox startup remains an investigation.

Independent fixed heatmap bounds are complete in preview8. A reproduced pending-import bug that erased
unfinished drafts is fixed at the restoration owner. Current sequential palettes are retained until the
diverging/cyclic normalization owners migrate; broader Look parity remains open below. No second backend or
Look catalog was added.

Tiny negative scalar probe/inspector/diagnostic values now display `0.00`, matching the complete explorer.
Both-engine red was reproduced; the existing exact two-decimal formatter is shared through visuals.ts and
reused without rounding samples. Independent bounded verification,731/731 normal tests across36files in15.17s,
all strict graphs and four static-subpath checks in3.5s passed for that fix. It is included in the historical
preview9 checkpoint record; its archive is retired.

Current slice: persistent analysis Grid is implemented using cached transparent2D presentation, shared lattice
coordinates and workspace/import patterns. Independent verification confirms23 fresh units,8 fresh browser
cases, strict graphs and4 real-DPR2 desktop/narrow walks, including alignment, command-free toggles, caching,
probe clicks, rejected edits and recipe intent. Final normal suite passes741/741 across36files in16.36s and
all4 static-subpath cases pass in3.6s. Dense1024 visual closure passes with every grid line retained and
opacity0.35; at the preview9 checkpoint, all ten archived files matched the tested dist and checked HTTP
hashes. Capacity-failed partial assessments are not counted as completed verification. Keep full legacy
point-class coverage for GPU integration; sparse classes are not accepted as parity. Later sample values
retain the existing readability density rather than a new total256-label cap; request bounds and generation
safety still apply.

Preview10: seeded scalar Remix is integrated through the existing immutable document, parameter transaction
and Undo/Redo path. Enabled native gains and supported softness vary by up to20% per invocation; topology,
motion, offsets, custom/painted data and disabled branches stay unchanged. Each click shows its fresh seed;
recipes preserve exact results. Newer Remix supersedes delayed file reads; staged imports disable it.
Focused14 author units, all strict graphs and8 current Chromium/Firefox GUI cases pass; the normal full suite
passes763/763 across37files in17.44s. All4 static-subpath cases pass in3.4s; independent verification and four
actual desktop/narrow Playwright walks pass. At publication, preview10 matched the reviewed/tested dist. The
values slice is published in preview11; preview12 publishes improved observation cost and gain controls.

Preview11: sample-value overlays are integrated using finite batches of actual lattice nodes in the existing
pump. All120 legacy/codec and5 batching units,14 Chromium/Firefox cases, strict graphs and783 full-suite cases
pass. New cases cover289-label density, absolute clipped edges, signs/tiny numbers, stale held batches, paused
rejection recovery, point-recording priority, gather-error recovery and link/import intent. All4 static checks
and independent source/visual/cost checks pass. Frozen11 is accepted with the measured enabled-layer cost
retained as an open optimization, not hidden.

## Completed preview 3 publication record (verbatim)

## V4 preview 3 checkpoint — published

The V4 preview3 publication record preserves its 459 tests at publication; its standalone archive and older
v2/v3 archives are retired. New working builds use the static-site contract below.

- [x] Finish independent integration review of nested composition, worker consumers and UI; close confirmed
      findings before publication. The recursive Product bounds-ordering defect is repaired with post-modifier
      clamping and three regressions; real Chromium/Firefox worker/UI checks now include the attainable
      195312.5 value. Bounds and current Auto/Look correctness are independently closed. Native flat
      Terrain512 sampling measures about 8.2 → 10.2 ms versus the V3 checkpoint (~24% slower), despite faster
      Gaussians. The user explicitly accepts this interim CPU limitation and cancelled its repair because the
      production target is GPU. Record it honestly; it no longer blocks publication. Canonical contract:
      [groups](docs/groups.md).
- [x] Finish scaled/rotated-group gesture checks: moving, resizing, strength and rotation, child motion
      domains, selection antichains, reparenting and inherited/explicit motion. The reproduced scaled-domain
      drag failure is fixed with shared-delta constraints and a regression; independently recheck it.
- [x] Verify the single wrapping canvas toolbar (Edit/Inspect/Pan, Pause/Step/Reset/Speed, Zoom/Fit): latest
      desktop/mobile group runs and independent focused Chromium layout checks pass. Publish it with the next
      intermediate.
- [x] Complete current model/worker/UI and desktop/mobile acceptance, with Chromium/Firefox static
      project-subpath checks, linked views, group gestures, subtree enabling, preserved modes and asynchronous
      edits. The exact generated candidate is published.
- [x] Capture/review all 23 scenes at 0/10 simulated seconds on desktop/mobile (92 captures). Later capture
      Auto is fitted at the snapshot; separate tests verify averaging at 30/60/144 field-frame rates.
      Every-field-frame Auto and the removed Hz control are published. Broader dynamic curation remains a
      later committed pass.
- [x] Retain final author handoffs and measured CPU limitations; preserve source capacity, function/Look
      coverage, recursive bounds and typical/stress estimation semantics. Optimize CPU code only when it
      remains in the final CPU path; do not optimize reference-only or GPU-bound sampling/solver
      implementations.
- [x] Commit the reviewed/published checkpoint. At publication, root and `dist/index.html` matched preview3;
      README/contracts were reconciled. The preview3 archive is retired. No push requested.

Already published: Scene/Look split and grouping, Carbon-12, offsets/enabling, subtraction, stable palette
bounds, six color mixes, configurable Wander/Turbulent flow, cyclic magnitude options, absolute clipped value
labels, full-precision threshold model with 1-second averaging, nested groups and both motion levels, tree
editor, canvas edit handles and linked comparison. The 459-test suite includes scaled-domain, bounds-ordering,
Painted/Looks and every-field-frame Auto regressions. Independent correctness and final candidate acceptance
pass; the measured interim CPU performance trade-off is explicitly accepted.

## Completed checklist records moved verbatim

### Preview 13 — next main-page release

- [x] Close G1/G2 keyed ordering and terminal promise settlement through reproduced tests and independent
      source/host review.

- [x] Close targeted custom-code activation, including unchanged disabled code. Renaming cannot authorize
      code; 39 focused host/edit cases and seven actual Chromium worker cases pass.

- [x] Close Paint1–Paint3 transaction races: retain originating workspace/revision, preserve newer Living
      selection even after rejection, and defer stroke creation behind accepted grid changes while retaining
      the final pointer. The scoped host gate passes23 cases; independent probes close the three findings.
      Broader property/pose history remains open.

- [x] Connect all four Painted patterns, reset and grid resampling. Only accepted baseline edits clear Painted
      history; rejection preserves it and Living data/time remain intact.

- [x] Connect Save JSON, Copy link and staged recipe Open. Imported custom code requires explicit review;
      stale file reads/errors cannot replace newer drafts. Component checks pass in both engines and the
      actual main path passes in Chromium.

- [x] Connect sample-value planning, complete-frame batching and the clipped overlay. Exact-node GPU reads
      preserve projected-field semantics; eight Chromium query cases and the combined10-case worker/main gate
      pass. No reconstructed-world substitute or256-label cap.

- [x] Connect the observation-backed enlarged cell diagram in Inspect. Eight Chromium/Firefox component cases
      and the actual main path pass; no second field evaluation.

- [x] Repair numeric panel spacing: row-only8rem flex basis no longer stretches column controls to128px. Red
      reproduced in both engines;14 layout/control cases pass.

- [x] Values1: incomplete labels resume after ordinary edit rejection, while failed gathers do not retry
      automatically. Paired regressions pass23 controller cases; independent retained-field probe and32
      focused cases close the finding.

- [x] Admit valid organization-only V1 imports through an explicit selected output and nullable aggregate
      designation, preserving mathematics and Painted data. Model/migration gate52 and planner/migration
      gate23 pass; subsequent independent scene/migration review passes83/83, including S1 closure below.

- [x] Connect native typed scene loading and canonical Look references. Main load/ID gate30 passes, including
      collisions with retained Painted IDs and preferred samples. The six-case main Chromium file includes
      orbital selection, editable complex output and density evolution through t=2; full visual curation
      remains open.

- [x] Connect classic two-view comparison canvases. Controller routes pass26 cases with linked document/clock
      and independent scalar shading. The main Chromium file covers lazy attachment, retained canvas identity
      across hide/show, shared stepping, independent shading/inspection and responsive layout.

- [x] Close S1: immediate Scene selection after a queued/in-flight import uses that replacement's matching
      document/workspace, retains imported Painted values and recovers if the older import rejects. Red2fail/
      27pass became29/29; independent83-case gate and rejection probes close the controller repair. Source
      lists/canvas bindings use the accepted pair; source editors disable only during replacement, with a
      dedicated main Chromium race case. Ordinary playback busy state leaves source editing available.

- [x] Mount source names and markers from committed poses. Component checks pass16/8 browser cases and the
      shared marker planner/hit helper passes8 pure cases. Pointer selection is connected below; drag/pose
      editing remains open.

- [x] Implement scalar gradient glyphs over resident GPU data. Dedicated Chromium GPU gate3/3 and pure11/11
      pass; no CPU grid/readback is added. Wrap-aware phase gradients remain unsupported, and the separate
      Flow fixture below now has its own passing gate.

- [x] Resolve the held Flow presentation check. Independent source/geometry review reproduces the three
      recorded RGB values from a correct arrowhead overlapping the fixture's asserted-empty region. The user
      approved a corrected fixture: longer test vectors, separated exact-zero regions and extra directional
      head checks, with unchanged production rendering/tolerances. The full Chromium renderer file now passes
      11/11; the retry hold is cleared. Sandbox initially denied localhost before any test ran; the approved
      elevated execution passed. Evidence: `flow-diagnostic-geometry-review.md`, `flow-fixture-proposal.patch`
      and `flow-corrected-fixture-gpu.log` under `.scratch/explorer/main-integration/`.

- [x] Connect marker clicks/additive selection and orbit paths to accepted main views. Radius14CSS marker
      picking uses the shared helper in Edit only, with Shift/Ctrl/Meta additive selection; paths use
      committed poses and the accepted Look. Main Chromium file passes7/7; no marker drag/pose editing claim.

- [x] Deliver scalar probe panel and bounded world-gather planner. Component gate12/12 Chromium/Firefox and
      planner7/7 units pass. Raw vector/complex references show unsupported status without invented
      reductions; unknown current generation is labelled unavailable. Independent panel closure passes12/12;
      planner assessment passes26 pure checks. Main pump wiring remains below. Arithmetic numeric rejection
      remains a failed whole gather; ordinary unavailable samples become gaps, without silently weakening
      query integrity.

- [x] Close Point/Line capture on the existing main pump and actual main UI. Independent PC1 closure passes
      100/100 focused tests plus seven host scenarios. The real UI places both geometries, captures, records a
      Step and clears readings while retaining geometry/recording in Chromium and headed Firefox (2 passed, 24
      skipped). Scalar projections and unavailable gaps remain explicit; arithmetic rejection fails the whole
      gather. No second query loop or CPU field grid.

- [x] Close C1 standalone view retention. Real materialization now stages privately before workspace
      publication; a second comparison-stage failure aborts the earlier private frame. Later presentation
      failures retain the accepted field and report per-surface draw errors. Red reproduced the mislabeled
      Look; focused14/14 units, actual two-engine4/4 GPU cases and independent helper/source review pass.
      Reuse the existing renderer/context resource owners; no generic transaction manager.

- [x] R1: retain an outstanding command while asynchronous resize redraw finishes; ordinary presentation
      contention must not discard an edit or tick. The bounded queue repair passes its real-worker host
      regression and independent host probe; this is not a GPU timing claim.

- [x] R2/R3: admit enabled hidden native producers on replacement/experiment activation and re-enable
      organization-only groups through executable descendant validation. Planner/worker seams pass26 focused
      tests and independent host/source review.

- [x] R4: invalidate/refresh inspected cells when accepted output, lattice, generation or scalar policy
      changes; reject observations superseded by newer workspace intent. Different retained inspection outputs
      are covered; independent source/host review closes the repaired paths.

- [x] R5: apply Auto to newly materialized workspace outputs while paused; reuse analyzed observations while
      still applying their derived policy. Both acknowledged and held-ack Auto reactivation sequences pass
      without clock movement or acknowledgement feedback; independent source/host review closes R5.

- [x] R6: surface standalone view/session failures while retaining an already accepted field. Ordinary
      candidate rejection stays retryable; fatal notification remains distinct. Independent source/host review
      passes.

- [x] Align Painted advance with the documented paused shared clock: unsupported advance rejects without
      changing the accepted generation, and Living resumes at the retained time. Host regression and actual
      five-case Chromium worker gate pass.

- [x] Connect the real mixed execution worker to `FieldSession`: native GPU evaluation, resident
      painted/custom inputs, bounded queries, rendering, shared motion/clock and staged Flow publication. Five
      actual Chromium worker cases pass; the renderer's five cases pass alongside them. The connected test
      exposed canvas textures expiring across asynchronous work; the renderer now acquires the presentation
      texture immediately before submission. Host boundaries pass46 focused cases; strict app/worker/tooling
      checks pass. No Firefox WebGPU or whole-main parity claim.

- [x] Connect a TSX main interface to the signal-based controller and real worker in an executable
      main-consumer test: Step, source selection/live strength edits, zoom without replacing the canvas and
      actual cell inspection pass. This mount is not yet the default `index.html` entry; missing existing
      features remain release work below.

- [x] Replace numeric prop-mirroring effects with signal-owned active drafts. Both engines pass16 GUI cases,
      including the reproduced accepted-update-during-edit case and pair-level draft retention. Independent
      source/lifecycle review closes the two distinct draft-loss mechanisms; this is not blanket controller
      acceptance.

- [x] Repair numeric panel spacing at the shared CSS owner: 8rem flex basis applies only to horizontal rows,
      rather than stretching column fields to 128px. Red reproduced in both engines; 14 Chromium/Firefox
      layout/control cases pass.

- [x] Deliver bounded accepted-property gesture collection and exact directional custom-code history grants.
      Collector7 pure, history16 pure and real Chromium worker9 cases pass. Grants remain attached to bounded
      journal entries and never approve unrelated code.

- [x] Connect accepted main property edits/gestures to the one scoped journal. Slider gestures retain first
      inverse/latest forward, net no-ops preserve Redo, accepted prefixes survive rejected suffixes, and exact
      directional code grants replay without broad activation. Ticks are excluded. Bulk Paint sent to this
      owner rejects before dispatch; real strokes/baseline routes retain their explicit owners. Moving poses
      and tree history remain separate.

- [x] Close PH1–PH5 in the main history path. After two incomplete ordering approaches, a fresh challenge
      reproduced PH4/PH5 and supported a changed ownership-based repair: one authored queue, captured history
      workspace/revision, and Paint readiness from active plus earlier queued history. Red2fail/46pass became
      73/73 across four focused files; fresh independent closure adds nine lifecycle scenarios, including
      rejection, replacement and shutdown. No remaining blocker in this repair. Evidence under
      `.scratch/explorer/main-integration/`: `history-ordering-challenge.md`,
      `history-context-{red,green}.log`.

- [x] Close custom-editor UI1/UI2. Collision-safe target identity and uniform compatible-source applicability
      pass independent Chromium/Firefox checks. Preserve incompatible-family editing restrictions.

- [x] Repair orbital positional-row draft transfer on term removal. A red-first regression failed in both
      engines; row-count changes now invalidate positional row drafts while ordinary value acknowledgements
      preserve them. Focused numeric UI gate passes24/24 across Chromium/Firefox.

- [x] Correct full-root screenshot capture and the local render-panel stretch. The capture gate passes1/1
      Chromium with usable desktop/narrow and initial/evolved orbital images; the panel now uses its square
      canvas height instead of the entire Inspector height. Main placement/layout assertions pass. Remaining
      clutter and the final cross-feature GUI pass are open.

- [x] Refine the new orbital preset's initial presentation. Normalized1s/2p weights, 5-Bohr slice and
      meaningful intensity reference reveal evolving asymmetry at64 samples. Scoped scene5/5 and actual
      visual1/1 pass; lead inspected both initial/t=2 captures. Full catalog curation remains after mechanics.

- [x] Diagnose Firefox GPU absence at its owning launch profile. Headless Firefox157 is blocklisted; headed
      Firefox157 without custom flags/preferences supplies window/worker adapters, OffscreenCanvas WebGPU and
      successful worker compute/readback. Only the Firefox Vitest instance is now headed. Four selected
      production worker/renderer/gradient cases and active all17-native parity pass. Full main UI still has
      four failures; focused production checks are not whole-app parity.

- [x] Connect main Remix through existing native-scalar gain/softness preparation and the accepted edit
      journal. Six controller cases and one actual Chromium GUI walk pass, including Undo, preserved clock/
      Paint data, replacement supersession and status clearing. Other source families/topology are unchanged.

- [x] Finish Flow presentation acceptance. The approved split gate passes2/2 actual Chromium/Firefox
      activation/movement cases at a fixed Look and1/1 worker ownership case: Look-only changes reuse the
      exact committed particle span without resetting, staging or advancing Flow. Formatting, scoped lint and
      strict checks pass. The earlier color-mask/inverse-alpha failures remain historical test-oracle
      evidence; production Flow was not changed by this correction.

- [x] Factor the four existing native-wave phase expressions at their numerical WGSL owner; scalar functions
      call the shared helpers. Focused CPU/Chromium GPU checks against independent sourcePhaseAt and ordinary
      scalar outputs pass. No formula/range/phase-policy changes. Legacy phase view integration remains open.

- [x] Finish WebGPU-required startup acceptance. Actual missing-API/null-adapter errors carry one typed code;
      the new UI shows the requirement without legacy fallback/link. Context/component and supported main
      startup checks pass. An isolated main-mount fixture now passes2/2 Chromium cases for typed-unavailable
      versus generic startup failure, including disposal and no legacy link. This is simulated readiness
      coverage, not a claim that the supported host lost its hardware adapter.

- [x] Implement and independently review authored/imported Living Reset baseline. Accepted snapshots retain
      only exact previously approved code grants; unreviewed imports stay inert. Reset retains current Painted
      data, camera and preferences.72/72 controller/worker cases pass; tooling strict is green after
      correcting the Flow host fixture import boundary.

- [x] Finish scalar wave phase/coherence using the new shared GPU compiler, alongside intrinsic complex phase
      and phase-density. Signed source/group weights and offsets/reducer-independent phasor semantics pass
      known-pixel GPU oracles. Combined renderer/session/UI gate passes38 across both engines; four actual
      main-UI Source colors/phase selection and wave-Step cases pass separately. Accepted-output appearance
      availability replaces migration placeholders and duplicated UI membership traversal. Source-color worker
      borrowing/availability is independently accepted11 units/2 GPU. Archive artifacts are retired; this
      acceptance record remains historical.

- [x] Preserve field-update timing through view-only workspace acknowledgements. The old path replaced
      roughly200ms field timing with a1–3ms Auto redraw timing. A red-first distinct-timing regression failed;
      retaining the field commit's diagnostics fixes it, with all67 controller cases passing. The
      current81-module candidate includes the diagnostics correction.

- [x] Close comparison-canvas spatial editing review. Both surfaces use the same Move/Size/Rotate consumer
      with their own measured raster and shared history. One shared spatial-drag owner prevents simultaneous
      pointers from splitting the global history gesture. Author6/6 and independent combined raster/spatial
      8/8 two-engine cases pass, including competing pointers and one Undo. The separate pre-enabled
      comparison attachment gap remains below; no generic gesture framework was added.

### Main quality review — intake before default-entry activation

- [x] Q1: retire the unused scalar-only WebGPU implementation after checking consumers and preserving useful
      coverage/evidence. Active all17-native parity passes in both engines. Independent review closes the
      fractional-hour packed-clock gap with14/14 packer tests. Production packing is unchanged; no extreme
      clock defense. Shared formulas and the live older GL preview remain intact; archived release files are
      retired.

- [x] Q5: close neutral shared owners. FieldGeneration/sameFieldGeneration belong to
      model/field-generation.ts; orbital quantum validation belongs to model/complex-field.ts. Compatibility
      exports retain existing consumers. Independent review passes36/36; no framework or runtime conversion.

### Foundation for viable integration — committed assessment

- [x] Run the requested step-back and architectural assessment of models, interfaces, ownership, execution and
      rendering against the broader 2D Field Explorer goal. User wants all viable experiments integrated,
      preserving interactive objects/groups and existing useful features.

- [x] Ground the design in current source and runnable scalar/shape/flow/stateful/GPU prototypes.
      [Architecture](docs/architecture.md) owns typed outputs, definition/runtime/view separation,
      dependencies, time, worker/GPU ownership and failure boundaries. Per-family sampling defaults remain
      explicit activation gates.

- [x] Compare plain data/functions, focused lifetime owners and larger graph/framework approaches on realistic
      consumer cases. Retain plain definitions/functions plus focused resource owners; no universal hierarchy
      or graph editor.

- [x] Obtain independent architecture review. The unsafe moving-pose inverse is withdrawn; core technical
      integration proceeds while the remaining consumer-specific choices below are settled.

- [x] Set moving-object Undo semantics: restore its previous authored setup and restart only that object's
      affected motion; the shared scene clock continues. This is ratified behavior, not implemented
      acceptance.

- [x] Set solver resizing direction: offer both explicit **Refine** (fixed domain, more detail; default) and
      **Expand** (fixed cell size, more area). Solver resolution/domain size remain separate from display/
      analysis Samples. The user can choose either operation; no silent reinterpretation of Samples.

- [x] **Share the existing spatial/plan contracts:** `model/spatial-document.ts` owns the unchanged spatial
      base with a scalar compatibility alias. Plan types and the existing validation body now belong to
      `runtime/scalar-plan.ts`; WebGL consumes that owner and retains type reexports. Normal796/796 tests
      across40files21.17s,22 E2E cases11.1s and all strict graphs pass. Independent verification confirms
      exact baseline shape/body,12 focused units and strict graphs. No v2 recipe/schema or field activation is
      implied; preview12 remains the latest historical checkpoint record, and its archive files were retired
      on 2026-11-03.

- [x] Add the approved package/build/test setup using the latest stable versions, exact pnpm-lock.yaml
      resolution, pinned packageManager and compatibility checks: `preact`, `@preact/signals`, `vite`,
      `typescript`, `vitest`, `@playwright/test`, `@vitest/browser-playwright`. Preact + Signals is the
      settled UI choice. No other direct dependency may be added without approval; no router, state library,
      math library or UI kit is implied.

- [x] Convert existing production files to ordinary TypeScript modules and preserve the original 459
      behavioral cases, with real module imports for math and a restricted legacy fixture adapter for private
      controller/worker instrumentation. Strict DOM/worker graphs pass; the adapter retires as those legacy
      consumers migrate. Narrow motion actors to their actual data needs so the GPU runtime advances objects
      without fake evaluators or custom compilation.

- [x] Accept the standard static Vite build under a project subpath. Independent source/build/license checks
      and four actual Chromium/Firefox E2E cases pass. The retired loader's HMR omission and inline-Blob leak
      no longer require fixes. Current delivery and the separate test-harness gate are recorded above.

- [x] Freeze the first usable GPU/Preact transition in V4 preview 4 after the final combined checks. Standard
      `dist/` builds contain the complete explorer and a separate Gaussian/group/custom/painted-saddle preview
      with actual GPU inspection, property history and recipe save/open activation. Independent
      runtime/GUI/static/Pan findings are closed. Native-only work starts no custom worker. Preserve the
      complete entry until full parity; the temporary preview is not its replacement.

- [x] Close the bounded GPU runtime review. Sparse query-transform validation is fixed; classic contours now
      use segment geometry with stable physical width across cells and coarse rasters, including 1024 samples.
      GPU cell inspection queries the actual contour program's Float32 decision; GUI inspection no longer
      derives a conflicting topology in JavaScript. Separate device 68-case, session 22-case and UI 30-case
      Chromium/Firefox runs pass. Runtime and focused GUI findings are independently closed;
      packaging/integration checks remain separate.

- [x] Finish the bounded native shader library: all 17 influences, ordinary local domains through ±32,
      softness outlines and hour-scale/wrap-continuous waves pass actual Chromium/Firefox cases in the
      combined run. Four waves use one CPU-wrapped time uniform; scene/noise/custom time stays unchanged.
      Removed extreme-only tests/helpers per user ruling. No precision framework or all-finite accuracy
      promise.

- [x] Refine existing canvas interaction: Pan default; exclusive Pan/Edit/Inspect; in-view
      move/size/strength/rotation only in Edit; ordinary scene/reset and asynchronous mode choices verified.
      GPU camera/gesture parity remains below.

- [x] Close final verification of the implemented edit-tool refinement: compact screen-sized handles, visible
      selection boxes/member highlights, centered group/multiple-selection move grips, numeric labels,
      hover/drag feedback and Alt-drag fine adjustment. Four desktop/narrow Chromium/Firefox mouse interaction
      walks and independent visual review pass. All 96 explorer unit cases pass within the 691-case full run.
      Self-review additionally reproduced and fixed a centered transform moving the group's own Orbit outside
      its domain; reuse of the existing drag constraint preserves valid motion. Independent focused three-case
      closure and an outward/inward reversal probe pass. Selection alone preserves authored frames and motion
      state; group center retention is limited by its own motion bounds. Published in preview 5.

- [x] Verify static `dist/index.html`, temporary `dist/gpu-preview.html` and local assets on GitHub
      Pages-style project subpaths. Static HTTP hosting is sufficient; the user explicitly retired
      single-HTML/direct-file requirements. Archived artifacts are retired; this verification remains
      historical evidence. No backend is needed. Four actual project-subpath E2E cases pass.

### GPU rendering and computation — committed isolated experiments

- [x] First offline WebGL2 heatmap/fill/levels proof with worker-owned CPU sampling plus OffscreenCanvas
      rendering; independent review accepted the isolated checkpoint. It avoids recurring worker-to-main field
      transfers. Its numeric CPU raster reference is not a production Canvas speed comparison.

- [x] Measure CPU-sampled 1024 fields. Native Terrain sampling was about 40 ms Chromium / 66 ms Firefox in the
      prototype; that path cannot supply fresh 60 Hz fields. Worker ownership improves main-thread
      responsiveness, not sampling throughput.

- [x] Finish corrected GPU-native sampling benchmark/report and fresh independent review (bounded prototype
      accepted; production gates below remain): blobs, coherent/fractal noise, rings/waves, nested reducers
      and CPU custom-JS texture inputs. Native-only frames must skip CPU grid sampling/uploads. Preserve old
      artifacts and distinguish CPU submission, GPU compute/draw, uploads and acknowledgements from actual
      presentation latency.

- [x] Prepare accepted GPU parameter/input borrowing for the pixel display consumer. Parameter buffers now
      share candidate/accepted ownership with numeric outputs; abort/rejection cannot overwrite accepted
      parameters. Existing buffers are reused. Twelve unit and16 actual Chromium/Firefox GPU evaluator cases
      pass. Display/compiler/view integration and independent acceptance remain below.

- [x] Share actual instruction emission between numeric compute and a callable world-position scalar display
      evaluator. All17 native formulas/seven reducers and reconstructed custom/painted inputs use the same
      compiler. Twenty CPU and10 actual Chromium GPU cases pass; fragment compilation is checked, main
      presentation is not yet activated. Contribution membership and wave-phase helpers are complete; consumer
      activation remains below.

- [x] Correct custom input display-frame provenance at its preparation owner. Custom samples already include
      producer transforms on the job lattice, so their metadata must use the job frame; authored paint keeps
      its producer frame. A distinct translated/scaled/rotated producer regression reproduces red;33 plan/
      display/packer tests and strict worker pass. Independent19-case closure accepts the one-line root fix.
      Native source-color renderer and worker gates pass; UI capability activation/independent review remain
      separate.

- [x] Write custom-JS inputs directly into reusable Float32 buffers with finite checks, raw-before-gain/offset
      ordering, direct evaluator→execution ports and recycling. Production avoids row-matrix packing.
      Benchmark the mixed 1024 path before further CPU optimization; no 60 Hz claim.

- [x] Explore GPU-resident Auto policy math using the existing64-bin histogram, Otsu plateau rule and
      zero/relative/averaging behavior.108 cases per browser match CPU owners within7.28e-7, with no observed
      plateau disagreement. This is an isolated math proof; production Auto/async observations are not yet
      integrated. Native playback failure policy is now ratified; production integration remains open.

### Broader 2D fields — committed production integration

- [x] Port the accepted primitive/Boolean/warp/height-lighting kernels to binding-free WGSL for the new GPU
      path. Actual Chromium/Firefox2/2 tests and independent formula/oracle review pass. This is kernel
      preparation, not typed distance/warp/hillshade model, compiler or main-UI activation. No legacy runtime
      was extended.

### Performance and usability investigations

- [x] **Approved visual repair:** remove the dark outline from palette-colored level contours while keeping
      the colored line and active threshold contour. A real pixel regression fails on the old darkened
      neighbors and passes at DPR1/3 after removal; full focused renderer26/26 both-engine cases and
      independent source/oracle review pass. The first fixture incorrectly used one level; corrected to the
      supported three-level configuration before the meaningful red. Included in the81-module96ms static
      refresh.

- [x] Share one native component reconstruction across fragment display/numeric projections and reuse the
      phase mode's already-computed density. Known phase/density pixel fixtures,26 both-engine renderer cases,
      five sampling units and independent source/oracle review pass. No change to classic node projection or
      contour geometry. This later optimization is not yet in the96ms built candidate; no speedup is claimed.

- [x] Promote GPU Auto policy math and query-private elapsed-time smoothing to production WGSL. Four actual
      Chromium/Firefox tests cover108 original oracle cases plus80 sequential delta/config states per engine;
      full strict checks pass. Unusable frames retain elapsed wall time, and current averaging applies on
      resume without resetting EMA for rule/fraction changes. Query finalizer/view/session integration remains
      open; this does not remove production readback barriers by itself.

- [x] Add explicit evaluator `stageNativeFrame` sharing the existing encode/accept/abort/input lifetime while
      omitting only numeric-status CPU readback. Strict `stage` still validates numeric status. Seven units
      and18 actual Chromium/Firefox GPU cases pass; independent acceptance is in progress. Worker native
      eligibility and whole-loop activation remain open; this API alone does not improve mounted FPS.

- [x] Finish the pure structural model/spatial slice and independent53/53 model/gesture gate. The worker now
      wires topology, candidate workspace cleanup, referenced-output rejection, exact custom grants and Flow
      retirement;13 focused worker cases and independent source/fixture review pass. Source/group controller,
      history and main-UI activation remain in progress. Add/Remove is not yet a shipped user feature.

### WebGPU helper selection and parallel integration

- [x] Compare matched **TypeGPU and vgpu** experiments using direct WGSL: two editable sources, GPU diffusion
      feedback, bilinear heatmap, OffscreenCanvas worker, reset/step/resize and bounded probes. Both pass
      Chromium at128/1024 with 20 reference comparisons each and lifecycle/input-retention checks. Independent
      code/evidence review passes the bounded slice; neither is full production acceptance. Firefox's test
      runtime has no WebGPU adapter, explicitly unavailable rather than a pass.

- [x] Select **vgpu** for the next WebGPU integration slice, following the user's delegated choice after
      experiments. WGSL owns resource declarations; reflection, named bindings, compute/render passes and
      public resource lifetimes fit our pipeline. TypeGPU's typed host schemas remain a credible alternative;
      no numerical or performance superiority is claimed. vgpu's current DOM candidate passes full TypeScript7
      checking; TypeGPU's minimal public import additionally fails eight published variance checks. Approved
      vgpu0.6.0 is installed and used by authored production adapters; main-page activation is still pending.

- [x] Resolve **worker-safe application adoption** via unpatched public `vgpu/core`. The historical
      root-import declaration issue remains upstream; it no longer blocks the selected application path.
      Earlier root-import investigation found both libraries reference missing HTMLCanvasElement in the
      worker-only typecheck environment. The minimal upstream type-only fix is prepared and independently
      reviewed: strict DOM/Worker positive and negative consumers pass; emitted runtime JS is unchanged.
      Current release/main/canary still lack the fix. A separate upstream source-build value-global error
      remains disclosed; no successful upstream strict source-build claim. vgpu is approved; the user
      challenged the pnpm patch, which remains held while the public worker-safe core path is evaluated. No
      fake browser globals, installed dependency patch or compiler-policy relaxation has been applied. Retire
      any approved local patch when a fixed release passes these consumer gates. Fresh2026-11-02 live
      registry/main/canary recheck confirms latest0.6.0 and both unconditional HTMLCanvasElement references;
      six strict consumer checks reproduce the failure and proposed fix. **User approved vgpu, but explicitly
      challenged the pnpm patch. Keep that patch held.** Public worker-safe `vgpu/core` now passes a bounded
      actual OffscreenCanvas compute/render/gather consumer, strict worker typing and lifecycle checks without
      patches. UniformPool snapshots, ordered submissions and packed storage preserve distinct per-operation
      values. This is not the current recursive scalar-plan port or full render/pixel parity. Independent
      review confirms both clean routes remain viable: root owns reflected packing/managed capture; core
      leaves concrete packing/submission ownership to the application. The real scalar-plan gate now
      passes41cases/185observations on hardware WebGPU. Proceed with unpatched public core as a reversible
      lead default; keep the patch held. The approved dependency may now be adopted for the real worker,
      rather than another toy experiment.

- [x] **Native scalar WGSL:** all17 functions compile and pass 7,875 Chromium/Metal comparisons, maximum
      error4.33e-5; independent bounded review passes. Candidate only, not yet application-integrated.

- [x] **Vector WGSL candidate:** reusable velocity, analytic gradient/curl and RK4 pass 1,326 actual GPU
      queries (maximum component error2.44e-5) and 48 identical integration pairs. Independent bounded review
      passes. Flow/tracer application integration remains open above.

- [x] **Geometry/orbital WGSL candidate:** source translation and 1,324 actual GPU comparisons pass across 331
      observations, with zero mismatches. Independent bounded review passes; editable object/view application
      integration remains open above.

- [x] **Stateful WGSL candidates:** Gray–Scott and genuine wave kernels plus explicit parameter packing pass
      eight CPU reference checks, strict own-code/build checks and eight actual Chromium GPU cases, including
      32-step evolution, boundary modes, rejection retention and bounded readback. Independent bounded review
      passes; chosen-helper/application integration remains. Caller-defined units/timesteps neither settle the
      remaining live-forcing/state-Undo choice nor implement the ratified Refine/Expand behavior.

- [x] **SmoothLife WGSL candidate:** accepted sparse periodic SmoothLife-like rate update is authored and
      frozen. Seven CPU reference checks, strict own-code/build checks and four actual Chromium GPU cases pass
      at32/64 grids, radii4..8; maximum observed error2.58e-6, integer translation bit-exact, invalid-edit
      retention and bounded-readback cleanup covered. Independent review passes, including fresh CPU, strict
      and four-case Chromium GPU execution. No original-paper glider, 1024 performance or Firefox-adapter
      claim; application integration remains separate.

- [x] **Source-color WGSL candidate:** six existing color-mixing rules are ported using already evaluated
      contributions, preserving absolute weights, ancestor gains, background fade, linear/Oklab transforms and
      dominant first-on-Float32-tie. Strict DOM/Worker checks, five offline cases and516 actual Chromium
      observations pass, with at most one RGB byte difference and86 exact dominant winners. Independent
      bounded source/strict/reference/packing/hash review passes; retained GPU evidence was inspected rather
      than replayed. Firefox adapter unavailable. Application integration remains separate. Do not replace
      categorical winners with interpolated RGB.

- [x] **Classic marching-squares WGSL candidate:** shared numerical functions for geometry/inspection preserve
      corner order, equality-high, ambiguity modes and Float32 decisions. Strict fixture/harness checking
      and82 actual Chromium GPU observations pass, including all16cases×3modes, saddles/equality/edge
      fixtures. Classification/connectivity/count exact; endpoint maxerror5.96e-8 within declared2e-6.
      Independent bounded review passes with15 offline owner/table tests, strict checking, frozen hashes and
      retained GPU evidence inspection. Firefox adapter unavailable. Smooth field isolines remain separate;
      application integration is not implied.

- [x] Inspect additional helpers from primary documentation:
      [webgpu-utils](https://github.com/greggman/webgpu-utils),
      [wgsl_reflect](https://github.com/brendan-duncan/wgsl_reflect),
      [WESL](https://github.com/webgpu-tools/wesl-js) and
      [luma.gl](https://luma.gl/docs/api-reference/core/device). None added to the application; do not combine
      libraries by default.

### Formatting and safety linting

- [x] Consolidate formatting/linting through Vite+: scripts use native Oxfmt/Oxlint and obsolete direct
      dprint/plugin/Oxlint dependencies are removed. User preferences are arrow-function parentheses always
      and native import sorting. Vite+ supplies Vite internally; workspace overrides align transitive
      consumers. Browser mode retains a direct matching Vitest peer. Native control-flow braces are required
      as well. Remaining regression and WGSL coverage work is tracked below.

### Main quality review — intake before default-entry activation

- [x] Trim TODO to current outstanding work/decisions and move historical release evidence to a durable owner,
      preserving otherwise-uncommitted provenance. Separate architecture contracts from execution status.
      Archive retirement is authorized and recorded above.

### Completed investigations and optimizations

- **Working fix — property slider bounds:** adaptive gain windows represent imported/remixed out-of-range
  values, hold steady while focused/dragging, and refit on blur, idle changes or a new scene. Raw definitions
  and existing history callbacks remain unchanged. Seven helper units,18 focused two-engine E2E cases and
  separate Chromium touch checks pass; combined792/full22 E2E gates also pass. Independent GPU/GUI acceptance
  passes and the preview12 artifact is retired; this checkpoint remains historical evidence.

### Completed investigations and optimizations

- **Working optimization — sparse GPU observations:** each nonempty <=256-point gather now uses one
  packed16×16 GPU target/readback, retaining Float32 order/duplicates and zero work for empty requests.
  Saved-HEAD control reads256 times versus one for the same values;70/70 source GPU cases pass across
  Chromium/Firefox. Preview11 baseline Step-ready medians: Chromium64 Off4.05ms/On37.65ms,1024
  Off5.25/On49.85; Firefox64 Off3/On56,1024 Off5/On72.5. This is not GPU time/FPS. Matched post-change label
  Step-ready medians64/1024: Chromium6.1/10.2ms, Firefox11/10ms; off medians4.05/6.55ms and5.5/8ms. Each cell
  has8 observations; Firefox64 enabled includes one65ms outlier. Independent acceptance passes and preview12
  is frozen. No GPU-time/FPS guarantee or native CPU sampling optimization is involved.

## Superseded worker and release status paragraphs (verbatim)

These lifecycle and worker-status paragraphs were kept as historical context; the active assignment table and
holds remain in `TODO.md`.

Goodall2 completed Gray–Scott initialization (Chromium9 seed/oracle+3 repeat+3 changed-seed checks) and was
closed only after terminal handoff to free the Sonnet slot. No needed active worker was closed. All five
existing handles were polled on resume; their prior assignments were complete. Six disjoint integration/review
fronts are now dispatched. Completed Heisenberg2 was closed after the corrected contract handoff to free
Hegel2’s implementation slot; the external review has completed. No global GPU hold is active.

Bohr2 completed the Firefox profile and was closed only after terminal handoff, freeing Heisenberg's slot. No
active primary was stopped. Next feature assignment for finished integration workers follows the current
performance/ownership handoffs; no disconnected experiment takes precedence over the main build.

One worker created an unauthorized extra second-opinion reviewer despite its no-children brief. That child
completed and was closed; a native wait now reports its handle absent. The total worker cap remains six,
including external CLI reviews. No active primary worker was closed to free a slot. Huygens2 spatial review is
completed/closed; findings remain recorded. PH1–PH5 and PC1 are independently closed. No global GPU hold is
active; performance measurement requires separate quiet-window coordination.

All four Native/planes benchmark batches passed: Gaussian1v/2v and noise1v/2v,12 rows each. The remaining
three completed in4.336 seconds and released their shared window. The reconciled report covers all48 rows,
actual allocations and limitations. User selected pixel-level evaluation now for source colors. This is not a
production throughput/60FPS claim. Evidence: .scratch/explorer/native-display-comparison/report.md.

The exclusive Firefox diagnostic window is RELEASED. After correcting the scratch worker-entry hook and
proving exact backend identity, the renewed run passed2/2 and measured the actual native wait bottleneck
above. Ordinary functional GPU checks are unheld; exclusive performance measurements require quiet
coordination.

Next release blockers: Firefox responsiveness/acceptance, spatial/structural editing, comparison labels, whole
main/static/visual acceptance and remaining source/group CRUD integration. Authored Reset is implemented and
independently accepted (72/72 focused units). Main URL navigation is implemented with6 component/1 real main
Chromium checks. Keep six useful disjoint fronts where viable; no unmanaged children or overlapping profiles.

Earlier five restarted workers (Nash, Archimedes, Dirac, Epicurus and Avicenna) terminated with service429
errors and were closed only after terminal status was observed. Source was retained. Their old V1 migration
handoff has since been completed/reviewed above; it is not still an active worker or compatibility blocker. No
approved broader-field work is removed.

Prior module evidence remains scoped: mixed generator5cases/33observations maxerror9.45e-7; query4Chromium
cases pass; renderer5Chromium cases pass. Actual connected-worker evidence now supersedes the claim that no
worker connection exists. Whole main-page feature parity, static-default migration, independent integration
review and implementation of the settled WebGPU-required client policy remain unfinished. Native1024/60 is not
certified. The captured main screenshot is clipped by the test viewport and is not complete visual acceptance;
correct the viewport and repeat the visual walk after the migration gate. Shape's authoritative constant-NaN
fix and stateful activation gates remain open.

Completed numerical candidates are not live jobs or shipped features. Erdos independently closes the final
Flow attempt06 (12 native GPU checks, bounded1024 observations/RK4/lifecycle,278/278 buffers destroyed).
Schrodinger independently closes the repaired scalar compiler:41 actual-plan cases,185 observations, maximum
error7.45e-9; unsupported-builtin failures remain preserved. Poincare delivers the shape/distance adapter with
six pure tests and strict checks; Singer later tests a composed version on native GPU with the
marker-translation limitation recorded above. All three workers are closed. Helmholtz delivers the complex
gate (46 observations/552 comparisons, maximum error4.14e-7); Pascal independently closes host/GPU evidence
and the corrected hash pin. Firefox WebGPU adapter is unavailable; this is not a numerical pass.

Completed and closed: Descartes shared-contract verification; Copernicus preview12 acceptance; Darwin packed
observations; Locke gain controls; Euler public-core consumer and Hilbert its bounded review. Mencius's
earlier Flow and Gauss's complex candidates, their refinements, and the Zeno/Popper cross-family design review
remain accepted preparation. None establishes full main-page wiring. Complex whole-form Apply is still to be
replaced by live editing at integration. Lead defaults remain attached tracers, free coefficients with
Normalize/status, and unpatched public core; the dependency patch stays held.

James completed bounded values verification and is closed; all own browsers/CLI handles closed. Banach and
Chandrasekhar completed author/offline handoffs and are closed; the initial Undo finding was withdrawn as a
false positive. Earlier Remix authors/reviewers are complete, not active jobs.

Lovelace completed independent Grid verification and dense-grid visual closure and is closed. Godel's startup
and Harvey's continuation hit capacity and are closed; Harvey's119-unit output remains partial evidence, not a
completed review. Sagan, Ptolemy, Rawls and Galileo completed their bounded formatter/plan/palette/probe
handoffs and are closed. Goodall's earlier root challenge/control reviews are retained; optional final-log
reconciliation was canceled when unnecessary and is not an additional completed review. The intermittent
investigation reopens on recurrence. Averroes's limited Remix preparation and Huygens's bounds patch are
delivered and closed. Kernel/declaration-fix authors and reviewers are complete and closed. Accepted kernel
candidates remain scratch-only; completed reviews do not imply shipped UI support.

## Formatting and safety linting

Current pass: Oxfmt changed158 authored files across TS/TSX/MJS/CSS/HTML/JSON/Markdown. Arrow parameters
always use parentheses; native import sorting is enabled. Oxlint curly/all is the explicitly requested style
exception:2,222 violations were reduced by two safe partial fix passes, then the remaining28 were completed
manually after independent challenge. The whole curly-only scan has zero diagnostics. The legacy VM fixture
loader now handles formatted multiline static imports; a real-source regression and386 affected focused tests
pass. Full post-repair unit/type/build/static acceptance remains open, and WGSL formatter coverage is still
unresolved. Frozen release artifacts and generated output were excluded at the time; the archived release
files were retired on 2026-11-03, while generated output remains excluded.

- [ ] Format all authored file types with a maintained, trustworthy toolset and readable layouts. Preserve
      generated output; standalone release archives have been retired. User prefers alternatives to Prettier's
      decisions; dprint plus language plugins was approved, then third-party plugin maintenance concerns
      reopened selection. An isolated Biome trial was approved; The user subsequently approved a Vite+ trial,
      which includes Oxfmt, then directed a direct working-project migration with no temporary copy. The
      migration is now authorized/in progress. Apply and validate the selected toolchain in the working
      project; preserve separate strict app/worker/tooling checks and pnpm/static hosting.
- [ ] Complete WGSL formatter assessment. Reject the tiny `@wasm-fmt/wgslfmt` wrapper. Upstream wgsl-analyzer
      provides an official `wgslfmt_dprint` implementation and a current stable WASM release, but
      choosing/adopting it remains open. No homegrown shader formatter or hidden wrapper.
- [ ] Resolve formatter selection/coverage and run source formatting plus regression checks. Oxfmt and
      manual-brace passes are applied; run final full regression/stability checks after current integration
      repairs. WGSL remains a separate open item.
- [ ] Address safety lint findings at their owners. Latest recorded Oxlint baseline133errors/319warnings is
      not clean. Current config enables correctness/suspicious and disables style. Lead recommends perf plus
      selected pedantic rules; full pedantic is not recommended and category expansion is not yet ratified. No
      blind automatic fixes, baseline hiding or new type-aware dependency.

## Retained deferrals

Guided tutorials remain deferred. Saving/import/export are now approved under the exploration tools above. No
Rust/Wasm rewrite, GPU migration of arbitrary JavaScript or mathematical-expression parser is authorized
merely by this backlog. The user explicitly authorized retiring the legacy production backend after migration;
standalone release archives are retired, while historical evidence and useful-feature parity remain. Completed
v3 evidence remains in retained release records/docs; completed features are not pending work again.
