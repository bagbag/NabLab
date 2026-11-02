# Field Explorer foundation

Accepted technical direction for integration; implementation and acceptance proceed in working slices. V4 preview12 is the current frozen static checkpoint, retaining the complete explorer alongside a temporary GPU migration preview with packed sparse GPU observations, adaptive gain controls, actual-lattice sample values, scalar measurements, independent color bounds, cached Grid and seeded native Remix. [TODO.md](../TODO.md) owns progress, outstanding semantic choices and activation gates. [goals.md](goals.md) owns product scope; [groups.md](groups.md) owns existing spatial/motion behavior.

## Ownership

Keep one ordered spatial object tree with stable ids. Definitions are serializable authored data: topology, parameters, initial conditions, seeds and bindings. They contain no evaluator functions, workers, DOM objects or GPU handles. Existing scalar groups retain their ordered reduction and modifier semantics. Mixed families can use explicit organization-only groups; incompatible children never silently disappear from arithmetic.

Separate four concerns:

| Concern | Owner and consumers |
|---|---|
| Authored document | Main controller, edit history, recipes and validation |
| Evolving runtime | Execution session: poses, solver state, particles, clocks and random state |
| Typed field output | Producer identity and numeric meaning shared by rendering, composition, particles and probes |
| View/workspace | Selected output, Look, camera, comparison, inspection and presentation |

Use plain data and functions for definitions, transforms, reducers and numerical references. Focused runtime owners encapsulate resources and disposal. No universal field class hierarchy, ECS, plugin framework or general graph editor is required.

## Typed composition

Outputs distinguish scalar, two-component vector and complex amplitude, with explicit meaning. A velocity, gradient and displacement are different vector uses; two chemical concentrations do not become a complex amplitude merely because storage has two components. Distance fields identify Euclidean distance versus implicit approximations. Existing wave-phasor coherence remains a distinct diagnostic.

Retain spatial parenting and add narrow references only for shared consumers: warp inputs, particle velocity, aggregate child-output selections, views and probes. Resolve references and derive dependency order during compilation; do not maintain another editable membership graph. Same-time cycles are rejected with their path. A solver's prior-to-next-state update is internal temporal ownership, not arbitrary graph feedback.

References mean world-space output. Scalar influence, velocity, gradient and distance each apply the appropriate transform. Preserve x-right/y-down coordinates. Warp is coordinate pullback; differentiating the warped result must include its effect. A family owns its output's lattice, reconstruction, validity and outside-support rules. Finish those rules when integrating that family; camera/DPR/display refinement must not silently change particle dynamics or solver state.

Coherent composition sums complex amplitudes before deriving density. Density-only composition sums individual densities separately. Phase is invalid at zero amplitude. Scientific orbital objects evaluate editable hydrogen-like functions on an oriented slice; distinguish slices from projections and stationary eigenstates from animated superpositions. Preserve the separate Carbon-12 particle illustration.

`model/spatial-document.ts` owns the existing `SpatialObjectBase`; scalar definitions retain the `ScalarObjectBase` compatibility alias. Further cross-family activation uses that shared base. Finite output selections identify the object, native output and any scalar projection; descriptors derive units, reconstruction and validity from the producer. Direct children alone define ordered membership. A group's optional child-output selections choose among those children's outputs; they do not create another membership graph. Organization-only groups expose no arithmetic output. Coherent reductions require compatible amplitude units; scalar reductions preserve the existing modifier and disabled-operand rules.

## Execution and failure boundaries

GPU Float32 computation and rendering are the production target. CPU work remains for custom JavaScript, object controls, planning, UI, serialization and small returned observations. Mathematical CPU references remain tests, not another production backend. Report missing required GPU capabilities explicitly.

The next integration target is WebGPU with direct WGSL and vgpu, selected after matched working vgpu/TypeGPU experiments and independent review. WGSL owns shader resource layouts; helper reflection/bindings and resource/pass APIs support the existing execution owner. The user approved vgpu. A bounded worker-safe public core consumer passes strict typing and actual Chromium compute/gather/lifecycle checks without patches. It is not the existing recursive-plan port. The high-level entry offers reflected packing and managed uniform capture, but its surface declarations still fail the worker-only typecheck contract; entry/packing ownership remains open before production adoption. No patch or compiler-policy relaxation has been applied. Existing WebGL2 components remain working migration evidence, not a second permanent backend commitment. [TODO.md](../TODO.md#webgpu-helper-selection-and-parallel-integration) owns the activation gates.

`runtime/scalar-plan.ts` owns the numeric scalar instruction types, document lowering and device-limit validation. Graphics code consumes that plan and supplies its actual limits; the WebGL module retains its old type exports for compatibility. Moving the existing validation body preserves its admission rules and avoids separate rules in each driver.

One execution worker owns GPU fields, solver/particle state, composition and OffscreenCanvas rendering. Main receives generation-tagged summaries, poses and requested small sample sets; ordinary frames do not transfer full fields to main.

Arbitrary custom JavaScript runs in a lazily started disposable worker, isolated from the sole owner of committed GPU state. Transfer raw custom inputs directly to execution through a MessagePort, before leaf gain/offset and reduction. Main supervises its watchdog. Native-only scenes start no custom worker or CPU native grid evaluation. A custom timeout rejects the candidate and pauses advancement while preserving committed work. Transferable buffer ownership is not evidence of a memory copy or a zero-cost GPU upload; measure and bound handoff/recycling.

Apply edits and advances transactionally. Keep the committed generation until candidate validation succeeds, including intermediate-node limits. Stage evolving state, motion and random state as well as resources. Bound pending jobs, buffers, shaders, trails, probes and instrumentation. Dispose failed/superseded resources after their last use. Pose, gain and ordinary parameter changes update numeric inputs without recompiling shaders.

For cross-family activation, replacement carries its intended output references with the definitions. Ordinary edits retain accepted consumer roots. Validate changed/newly enabled native producers and affected required reductions before history acceptance, including invisible producers; scalar compatibility retains its existing whole-tree intermediate checks. Every enabled stateful consumer advances regardless of visibility. Evaluation failure retains definitions, roots, layouts, runtime and history. A later drawing failure reports separately from a successful field commit; failed standalone view materialization retains the previous view. These are candidate-lattice/intermediate guarantees, not certification of every future world-space value.

Context loss pauses execution. Stateless definitions can be reevaluated; GPU-only evolved state cannot be claimed recovered exactly without snapshots/replay. Offer explicit recipe reset and disclose that limitation. A custom-code failure must not replace the execution worker or canvas.

## Time, observation and rendering

One scene clock owns fixed ticks; Step remains 1/60 simulation second. Solvers own stable numerical substeps/model-time mapping. Bound catch-up and report dropped wall-time debt; never advance scene time while silently omitting required solver steps. Disable freezes local evolving state, while global analytic time continues. Views never double-step shared producers.

Analyze every new committed field frame for Auto using bounded GPU/worker summaries. Camera-only redraws reuse the summary. Main applies configurable wall-time averaging, default one second; no independent analysis-Hz setting. Keep observed Auto, conservative bounds, estimates and manual policy distinct.

GPU renders numeric field reconstruction, shading and heavy overlays. Canvas 2D presents text, handles and cell diagrams from bounded observations using shared coordinate transforms. Classic marching-squares straight geometry and smooth bilinear-field boundaries remain explicitly distinct. Sample/cell queries return the actual committed values; reconstructed point queries identify their meaning. Interpolate scalars, vectors and complex components before deriving colors/angles. Dominant-source identities remain categorical.

Rendering-resolution design target: analytic fields can evaluate the same GPU field functions at rendered pixel positions (Native/display resolution), without an arbitrary display sample count. The analysis grid remains explicit for marching squares, classification, sample labels and cells. Painted fields, custom-input textures and evolving simulations retain their actual data lattice and reconstruct it for display; more display pixels do not create additional simulated information. Render quality, analysis resolution and solver/data resolution have separate owners. This path is not yet implemented; profile normal scenes before selecting defaults.

The shared workspace owns one preferred analysis sample count. Effective lattices derive from that preference, a temporary scene override and family/device caps. Ordinary scenes preserve the preference; Contour Lab temporarily requests17, and leaving restores it. Explicit sample edits clear the override. Recipe imports restore saved preference/override subject to later user intent; v1 sample counts migrate numerically without guessing a scene identity. Analysis changes never alter painted data, solver layout or tracer integration.

Cross-family observations also identify their output/projection and a session-unique lattice id, which changes when effective geometry changes even at the same field generation. Pending batches and caches must match all three. Probe histories reset on output/projection, units, reconstruction, relevant geometry or lattice changes. Cell inspection borrows threshold/ambiguity only from an accepted scalar view of the same output, or receives them explicitly; a phase-density view supplies none. These are integration requirements, not claims that today's scalar-only protocol already carries the new identities.

Flow's resolved frame maps reference-square positions as `F(q)=c+sR(q−½)`. Its world velocity is `sR·u(F⁻¹(x))`, with the existing y conversion applied once. Frames prescribe an Eulerian velocity field without an added frame-carry term. Hold resolved pre-tick poses through RK4 substeps, then publish the next poses. Disabled tracer state freezes positions, ages and its active-substep random serial; global analytic time continues. Tracer attachment versus independent ownership remains an open UI/model choice in TODO.

The preview's analysis grid uses a transparent main-thread Canvas2D layer below probe guides, sharing lattice coordinates with the complete explorer. Its drawing cache depends on committed sample count, visibility and physical/CSS size; value and tick changes reuse it. The grid reads no field data and issues no execution commands. Its optional workspace flag defaults off and follows the existing per-setting import-intent rules. Rejected document edits leave the committed lattice drawing intact.

Sample-value text uses a separate pointer-transparent Canvas2D presenter and the shared legacy integer-index selection. The existing execution pump gathers only readable lattice addresses, at most256 per request, and publishes the finite observation atomically for one committed generation. Each nonempty batch packs into one small GPU target/readback; empty queries allocate/read nothing. Simulation waits until that set finishes; interactive probes and newer edits retain priority between batches. Scene, geometry, visibility and generation changes discard partial reads. A paused rejected edit restores a missing read of the retained field; failed gathers pause without an automatic retry loop. Recipes keep optional values visibility, defaulting old files off. Font spacing and clipped absolute anchors are display rules; returned Float32 values are not rounded.

Compare views reuse one committed field and execution state. Resize/DPR changes rendering resources rather than solver layout. Timings distinguish CPU submission, GPU execution, field commits and actual presentation; acknowledgements alone do not establish 1024/60 FPS.

## Editing, recipes and UI

One authored-document history records user transactions. Coalesce a gesture/stroke; exclude ticks and per-frame observations. Moving-owner Undo and live-forcing behavior require the explicit choices tracked in TODO before those consumers ship. Do not implement inverse pose deltas that can invalidate a moving object, or imply exact simulation rewind.

The scalar preview's Remix prepares an immutable seeded native gain/softness edit in `model/scalar-remix.ts` and submits it through that same parameter-edit transaction. Disabled branches, custom/painted producers, transforms and motion initialization retain their owners and values. Bounds are relative per invocation, not lifetime caps. Existing GPU validation remains authoritative, including intermediate contributions and signed cancellation; rejection creates no history entry. Each click uses a fresh seed shown in status, while recipes store the resulting authored values. A newer Remix invalidates older pending file reads through the existing import revision; staged code must be resolved first.

Save versioned recipes containing definitions/settings/seeds, painted authored samples and relevant workspace. Reopen initializes the recipe, not an arbitrary evolved state. Validate imported structure, finite values, sizes, ids, bindings, cycles and versions before commit. Imported custom code requires explicit activation before compilation/evaluation. Offline files and bounded static URL fragments need no service. Remix is one validated, seeded, bounded edit transaction. Point/line/time probes have typed outputs, generations, validity and bounded histories.

The GPU preview shares the existing versioned recipe through a UTF-8/base64url fragment, capped at64KiB; larger recipes use JSON files. Initial navigation and later fragment changes reuse the file-import validator and code-activation gate. A newer import/scene choice supersedes a pending file read. Copying a link leaves the current page address unchanged and keeps a selectable link when clipboard access is unavailable. These links restore authored setup/workspace, not moving poses or evolved state.

Scalar measurements use bounded generation-tagged lattice queries and explicitly named bilinear reconstruction. Each point/profile request asks for at most64 world positions and256 deduplicated lattice addresses; this small observation reconstruction is not a CPU field evaluator. Profiles are captured on request. Optional point recording observes each new committed field, retains at most512 samples and replaces the latest value on a same-time edit. View-only redraws do not record. Pending responses must match scene, geometry revision and committed generation. Workspace recipes optionally retain normalized point/line geometry and recording preference; histories/readings are transient. Legacy recipes without probes remain valid.

Workspace restoration respects later user intent per setting. Obsolete scene loads cannot restore their workspace; a current import applies only settings the user has not edited since it began, including edits changed back to their original value. File selection captures that baseline before reading. Explicit activation of staged custom code begins a fresh import intent. Threshold level/bounds/Auto are one setting; averaging and individual probe descriptors remain independent.

Fixed scalar color bounds are a separate workspace setting. Their accepted pair drives view-only redraws; incomplete drafts and local errors remain editor state and are never serialized. An import restores bounds and their drafts only while that setting is untouched. Color edits do not advance the field, change threshold policy or append probe observations. Legacy recipes without saved bounds retain 0…1 in the current sequential-palette preview.

Preact owns controls and panels; Signals hold small document/workspace/status state. Semantic commands belong to the controller. GPU grids and particles are not reactive UI state. Canvas identity remains stable across component updates. Finish scene curation after mechanics and the cross-feature GUI refinement last; intermediate controls must still be usable.

## Build and migration

Use pnpm, pinned versions and its lockfile; direct dependencies require the user's allowlist. Ordinary TypeScript modules and standard Vite configuration build the static site in `dist/`. The user removed the single-HTML/offline requirement; external scripts, styles and workers are expected. Use relative asset paths for static project-subpath hosting. Supported Vite `?worker` imports construct external workers; their runtime owners handle termination. No project worker compiler/Blob wrapper, dependency patch or custom single-file builder is required. Type checking is independent of Vite transpilation.

GUI integration tests exercise the built HTML and worker graph through Vite's standard public-file serving; build before browser/all tests. Numerical and resource-owner tests import their source modules. Keep the static delivery contract under test instead of relying on an iframe's development-module graph.

The first working vertical covers a moving Gaussian/group and painted saddle, GPU heatmap/classic contour/inspection, parameter edits, Pause/Step, per-frame Auto, a point probe, coalesced history, recipe round-trip and isolated custom timeout recovery. It is a labeled transition build. Preserve the complete current live entry until scalar functions, motion, Looks, color/phase diagnostics, preview, comparison and interaction parity pass. Then integrate shape/warp/flow, evolving grids, complex/orbital fields, exploration tools, dynamic scenes and final GUI refinement. Avoid two indefinitely maintained applications.
