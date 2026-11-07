# Broader 2D field experiments

## <a id="grid-physics"></a>Waves, grids and physics families (rulings of 2026-11-07)

All of this joins the first release ([goals](goals.md#first-release-families)); it supersedes the checkpoint
scope below, which kept these as isolated proofs. Four scene sets ship, each arriving when its engine part
lands (fx-v456): Wi-Fi, wave patterns, water, and quantum and gravity.

- **Emitters (fx-9urv, fx-t53l).** One emitter source drives both the exact antenna view (open space, closed
  form) and the wave simulation, built together; the exact view is the simulation's test oracle. Waveforms:
  steady, smooth pulse, burst and chirp, plus phase over time for beam steering. Pulses stay band-limited,
  since sharp edges alias on the grid.
- **Medium (fx-rn87, fx-vgcp).** A grid's medium inputs are scene fields built with shape sources, Paint and
  groups; each input binds its own field: wave speed and loss, water ground, heat conductivity, fluid
  obstacles. No separate wall or island tools. Walls act only in the simulation; the exact view stays open
  space.
- **Resolution (fx-tzqy).** Grid size is a setting. Walls draw per pixel from the medium field with sub-cell
  coverage, and waves are cubic-interpolated for display. No adaptive grid: waves fill the domain and every
  equation would pay; sub-wavelength scenes are reached by scale.
- **Stencil (fx-pm6g).** Wave and quantum grids use a 4th-order Laplacian: about 6 cells per wavelength match
  16 with the 2nd-order one.
- **Families.** All on the shared stepped grid:
  - Wave equation with speed and loss (2D Maxwell, one polarization, for wifi rooms).
  - Quantum wave packet (fx-8nj3): tunnelling, double slit, trap; launched packets, absorbing edges.
  - Shallow water (fx-evrb), the medium as ground: staggered signed-flux scheme, giving the true wave speed
    sqrt(g·h); the pipe model was rejected for its wrong wave speed (probes `pipe-speed.mjs`, `sw-face2.mjs`).
  - Heat diffusion (fx-uanf) on the reaction-diffusion step; conductivity between cells is the harmonic mean
    of the two cells, so insulators block heat.
  - Barkley excitable medium (fx-07qe) on the reaction-diffusion step: spirals start from a broken front, set
    by the scene or wiped live.
  - Stable Fluids (fx-2yjx), the medium as obstacles; its velocity is a Flow ribbons can follow.
  - Wire and magnetic dipole sources (fx-vcui), exact rather than gridded: the flux function, softened at the
    source centre so it stays finite, whose contours are the field lines.
- **Blow-up (fx-igbl).** A per-cell exponent test in each step flags infinity or NaN through a small async
  readback; the grid pauses and offers Reset.
- **Undo (fx-5xpe).** Undo covers medium painting, emitters and grid parameters. Running state (drops,
  stirring, wipes) is live; only Reset restarts it.
- **Time.** Grids step in their own fixed slices on the one scene clock
  ([frame loop](architecture.md#frame-loop)).

### <a id="grid-foundation"></a>Grid foundation (design fx-zz3lm, not built)

The foundation adds one object kind, one session adapter and one program instruction. Each solver is a WGSL
file plus a small record, chosen by a switch on its kind. There is no registry, plugin or general framework.
Open points are listed at the end.

- **Grid object (document).** The tree gains a `kind: 'grid'` node beside `vector-field` and `complex-field`,
  so ids, Enabled, history, recipes and references work as they do for every object. Its payload:
  - `solver`: wave, quantum, shallow-water, reaction-diffusion, smoothlife or fluid. It is fixed for the
    object's life; a different solver is a different object.
  - `size` n: the resolution setting (fx-tzqy). The step is 1/n world unit (fx-5zkl).
  - `extent {width, height}`: the domain in world units, centred on the frame position. The frame keeps size
    1, rotation 0 and Still motion, so the domain stays fixed in the world.
  - `edges`: open, reflect or wrap. Each solver allows a subset.
  - `params`: each solver's numeric settings (key, label, range, default).
  - `inputs`: one binding per role (below).

  Nodes sit on absolute multiples of 1/n, so an analysis grid of density n reads the solver's own values.
  `model/grid-field.ts` is the one owner of what a solver means to the document: one row per solver holds its
  params table, its input roles with their mapping parameters and clamps, its outputs and its allowed edges.
  That row drives validation, copying, the resize rule, the panel rows and the recipe copy (configuration
  rule), as `model/flow-field.ts` does for Flow. `field-document.ts` hands validation and output units to it.
  The model never imports runtime. Each solver publishes outputs from the existing selections:

  | Solver             | Published outputs                                                           |
  | ------------------ | --------------------------------------------------------------------------- |
  | Wave               | scalar `value` (displacement u)                                             |
  | Quantum            | complex `amplitude` ψ, so the existing density and phase views apply        |
  | Shallow water      | scalar `value` (surface)                                                    |
  | Reaction-diffusion | scalar `value`: V for Gray–Scott, u for Barkley, T for heat                 |
  | SmoothLife         | scalar `value`                                                              |
  | Fluid              | vector `velocity`, which is a Flow ribbons follow, and scalar `value` (dye) |

- **State and size (session).** The execution session owns solver state (see
  [Ownership](architecture.md#ownership)). `runtime/grid-webgpu.ts` holds one adapter per grid object,
  modelled on `FlowWebGpu` (reset, edit, advance, dispose). The adapters live in a `grids` map beside `flows`
  with the same lifecycle: a replace creates them, an edit keeps them, and retired ones are disposed. A
  disabled grid keeps its adapter and freezes, as Flow is handed `enabled`. An adapter owns:
  - two copies of the state buffers;
  - the solver's scratch buffers (for example the fluid's pressure);
  - the medium buffer;
  - one status word and its staging copy.

  Cell count is the extent times n, plus the open-edge band. Device storage limits are checked when the
  adapter is created, as other graphics-owner checks are. There is no generic adapter interface: with two
  families, a shared interface would buy nothing.

- **Solvers.** Each solver's runtime half is `runtime/grid-solvers/<name>.ts` plus `fields/grid-<name>.wgsl`.
  The record holds only what the GPU needs:
  - state and scratch components;
  - `slice(params, size, mappings)`;
  - packing;
  - the kernel passes of one slice;
  - entries for init, poke and output.

  A new solver adds three entries: its row in `model/grid-field.ts`, its case in the solver switch in
  `runtime/grid-webgpu.ts`, and its scenes in `model/field-scenes.ts`. `fields/grid-common.wgsl` holds what
  several solvers share: indexing and edge sampling, the 4th-order Laplacian (wave, quantum), the nonfinite
  flag, node coverage and the open-edge band. The harmonic face mean belongs to heat alone, so it lives in
  `fields/grid-reaction-diffusion.wgsl`. The proofs' kernels (`.scratch/explorer/webgpu-kernels/stateful/`,
  `smoothlife/`) port into this layout. Their reject-before-swap sequence does not port (see Blow-up below).

- **Fixed slices on the scene clock (fx-yino).** The slice comes only from authored values: the solver's limit
  for its params, its size and the clamps of its input mappings. It never comes from observed field values,
  which would need a readback, and so a moving medium stays legal. The slice changes only when an edit changes
  those values.
  - Each mapping declares a clamp, so stability holds at the extreme the medium can reach: the largest
    conductivity for heat, the largest potential for quantum, and for water the deepest water plus a margin
    for drops and run-up.
  - The wave slice is set by accuracy, not stability: about 0.35·h/c0. At 6 cells per wavelength, kick-drift
    with the 4th-order Laplacian misses the phase speed by 1.15% on the axis and 1.63% on the diagonal at the
    stability limit 0.612·h/c0. At 0.35 it misses by −0.05% and 0.41%, so the open-space oracle does not drift
    (`.scratch/ui-v2/phase-1/r18/fx-zz3lm/dispersion.mjs`, the exact dispersion relation).
  - The session keeps each grid's owed slices in `Scene` beside `owedSteps`. Each advance adds seconds divided
    by the slice and takes `takeFixedSteps` whole slices (`runtime/fixed-steps.ts`).
  - Each grid has its own continuous time, which advances only while the grid runs and freezes while it is
    disabled or halted. Slice k runs at that time t0 + k·slice. t0 and the slice are written once per frame,
    and each slice reads its index k through a per-slice offset into a small index buffer, because every
    `writeBuffer` lands before the submit.
  - Step adds 1/60 s, as it does for every part.
  - No grid has its own step cap (fx-9o26). fx-0ll measures grid cost under the one scene-time cap. If frames
    stall, how that one cap is sized goes to the user; per-part caps do not come back.
- **Medium and initial inputs (fx-rn87).** A role binds an object id whose scalar output is built in the scene
  from shape sources, Paint and groups, together with the role's mapping parameters.
  - Example mapping: wave speed uses refractive index 1 + value, never below 1. A coastline level is a mapping
    parameter, not the view's Threshold (fx-drh4).
  - Bound objects sit in an organization-only group, so they do not add into the displayed output.
  - Each bound output becomes a program-only root, never a requested root. A requested root would become a
    lattice job, a published output and an Auto statistics frame (`runtime/field-plan.ts`, jobs from roots;
    `runtime/field-session.ts`, outputs and scalar frames per requested root). A program-only root has no job,
    no publication and no Auto, but it still counts toward the closure that decides which custom sources run.
  - The adapter's medium pass evaluates that root at every grid node through the world-position root function
    (`prepareFieldDisplayWgsl`, `runtime/field-wgsl.ts`), not through `art_value`, which is the view's root.
    It runs in the same command, right before the slices, so a moving or time-varying medium follows at once.
  - The wall role gets sub-cell coverage per node from its value and its neighbours' gradient against the
    level.
  - A one-cell wall must block the 5-wide stencil. fx-0ll gives walls a stencil treatment, for example a
    2nd-order fallback wherever a tap would cross a wall node. A check proves a one-cell wall blocks.
  - Initial roles use the same binding but are read only at restart: Barkley's broken front, Gray–Scott seeds.
  - An input that depends on any grid's output is rejected at compile. For its own grid that would be a
    same-time cycle; for another grid it would read a frame-old field.
  - Painting a medium needs Paint on any scene (fx-2rq). Until then, media come from shape sources and groups.
- **Emitters (fx-9urv, fx-t53l, fx-vgcp).**
  - An emitter is a `complex-field` leaf with producer `kind: 'emitter'`. It holds the waveform (steady,
    smooth pulse, burst, chirp, with its settings), frequency, complex amplitude and phase rate; its position
    comes from the frame and poses.
  - One WGSL function, `emitter_signal(e, t)` in `fields/emitter.wgsl`, and one calibration from source
    strength to amplitude serve the exact view, the grid's source term and the CPU oracle.
  - The open-space speed c0 is a constant of the wave model, so the exact view (k = ω/c0) and the grid cannot
    disagree. Scenes slow waves through the speed input, for example with a background index.
  - Steady exact field: the 2D Green's function, (i/4c0²)·H0⁽¹⁾(kr)·A·e^(−iωt), softened inside the emitter's
    footprint where H0 diverges. Today's radial complex wave, e^(i(kr−ωt)) with no decay
    (`fields/complex-field.wgsl`), is not it.
  - On the grid an emitter is a soft source: A·s(t)·g(x) is added to the velocity update, where g is a
    normalized, band-limited footprint 1 to 2 cells wide. It never pins a value, because a pinned value
    reflects. A steady emitter switches on with a smooth ramp, so its start stays band-limited.
  - The oracle compares outside the footprint, with a tolerance for the open band's small reflection.
  - The wave grid's `emitters` role binds a coherent group of emitters, the same group an exact view shows.
- **Per-pixel walls and cubic display (fx-tzqy).**
  - A `grid-sample` program instruction reads the grid's published output from one new storage binding,
    `gridOutputs`. Every adapter's output pass writes it after that frame's slices, in queue order.
  - Each component (1 or 2) is reconstructed with Catmull-Rom bicubic. Outside the extent the output is
    unavailable.
  - A solver with a mask role makes that input an operand, evaluated per pixel and mapped by its role's
    mapping. The pixel is invalid where the mapped input exceeds a reference. For walls (wave, fluid) the
    reference is the role's level. For water's dry land it is the reconstructed output itself: ground above
    the surface. The antialiased edge comes from the fine slope, by the same distance estimate field contours
    use. It is applied after reconstruction, so cubic overshoot never smears a wall or a shore, and fx-no0gn
    does not need to edit the instruction. A masked pixel shows the Look's no-value background.
  - The descriptor is `evaluation: 'sampled'`, lattice h = 1/n, with a new reconstruction kind,
    `component-cubic`.
  - Art, probes, queries, particles and ribbons all read through the same program, so they agree.
  - The CPU-uploaded resident input buffer cannot carry grid state. It is written under `assertIdle`, with
    square regions of at most 1025 per side (`runtime/field-webgpu-inputs.ts`).
- **Edges and live input.**
  - Open edges absorb in a band of cells outside the visible extent: graded damping for waves, a complex
    absorbing potential for quantum. The band leaves a small reflection, which the oracle's tolerance absorbs.
  - Drops, stirring, wipes and packet launches go through one session command,
    `grid-input {id, restart?, pokes}`, on the FIFO chain. It applies before the next slices, adds no history
    and draws even while paused. Each solver's poke entry gives it meaning. Pointer gestures belong to fx-54n
    and each family's scenes.
- **Blow-up (fx-igbl).**
  - Each kernel ORs a sticky status word when a value's exponent is all ones. Steps never wait to reject
    before the swap, because that waits on the GPU (fx-3ol).
  - After a frame's slices, the adapter copies the word to staging when no read is in flight and maps it
    without waiting, like control reads.
  - On a nonzero word the adapter stops stepping, and the session emits `grid-halted {id}`. The controller
    shows a notice that offers Restart.
  - A few frames of NaN before the flag lands are accepted; a NaN sample reads as no value.
- **Restart.** The per-grid action is labelled Restart, following
  [Main-page integration contract](architecture.md#main-page-integration-contract): Reset restores the
  baseline, Restart reinitializes the current settings. Restart rebuilds a grid's state from the current
  document (initial inputs and params). It zeroes the owed slices and clears the halt and status, through
  `grid-input {restart}`. The fx-igbl walk keeps a lowered forcing because of this. Restart is never a history
  entry; the blow-up notice and the grid's panel offer it. The tool strip's Reset keeps its baseline meaning,
  and a scene replacement recreates every grid.
- **Undo (fx-5xpe).**
  - Edits to grid fields, bindings, medium objects and emitters are document edits with history. Running state
    is never in history, so edits, Undo and Redo leave the waves running.
  - Only Restart (the ruling's Reset) restarts a grid. A size or extent edit (Refine or Expand,
    [scene clock](architecture.md#scene-clock)) therefore resamples the running state onto the new nodes:
    bilinear per buffer, with Expand padding at rest. The slice is resized.
  - An edit to an initial input acts at the next restart.
- **Recipes and scenes.**
  - Saved: the grid object with its bindings, the medium objects (Paint samples included) and the emitters,
    which is the authored setup.
  - Live and never saved: state, owed slices, grid time, halt and pokes.
  - Reopening starts from the initial state. The format stays version 2, since a new kind is additive;
    `copyObject` and `validateFieldDocument` gain the grid branch.
  - Scenes are field-native presets in `model/field-scenes.ts`.
  - Context loss loses grid state; Restart is the way back.
- **Walking skeleton (fx-0ll), one path end to end:**
  1. A wave scene loads: a grid object, a wall group and an emitter group, in the Living branch until fx-2rq.
  2. The session creates the adapter. Measure here, before building further:
     - cells × slices per frame at Speed 1 and Speed 100 under the 2 s cap;
     - frame time, and whether one huge submit risks device loss;
     - phase speed against c0.

     c0 is chosen from these numbers.

  3. Each frame's advance runs the medium pass, the slices and the output pass.
  4. Field evaluation, Auto and art read `grid-sample` with cubic reconstruction and per-pixel walls. A probe
     reads the same value.
  5. Dragging a wall is a history edit that leaves the waves running, and Undo reverses it.
  6. A forced blow-up halts the grid and Restart restarts it.
  7. A recipe round-trip starts from rest.

  In open space, the steady emitter matches the exact view after settling.

- **Open points (for the user, through the lead).**
  - What happens to the existing analytic radial complex wave (`model/complex-field.ts` `WaveProducer`, the
    editor in `app/field-family-editors.ts`) once emitters exist: keep it, relabel it, or remove it. The
    recommendation is to remove the radial geometry, since the emitter replaces it with the true 2D field, and
    keep the plane wave.
  - How the wave grid shows coverage and phase: a lock-in complex amplitude at a reference frequency, or a
    running mean of u², which gives intensity only.
  - What the exact view shows for pulse, burst and chirp. In 2D these leave a wake, so a retarded-time closed
    form is only approximate (fx-co0xb).

## Ratified parallel checkpoint

The user authorized starting the previously discussed 2D field explorations in parallel with V4 and the
rendering experiment. Deliver isolated, offline runnable proofs and validation notes; production integration,
product renaming and a general simulation framework are not part of this checkpoint. Existing explorer
features remain intact and the next V4 intermediate must not wait for these experiments.

The intended user explores how fields are composed, evolve and become visual representations. Each demo must
expose useful controls, pause/step/reset where time matters, a reproducible initial scene, and enough visual
evidence to judge its value. Float32 is an acceptable visual-computation target; do not deliberately quantize
internal state to display decimals.

## Tracks

- Shape fields: signed-distance primitives and explicit smooth union/intersection/subtraction, domain warping,
  and scalar hillshading. Clearly distinguish distance semantics from positive influence fields and mark
  blended distance approximations truthfully.
- Flow fields: explicit vector fields with arrows and ribbons riding their velocity, plus
  scalar-gradient/contour-following ribbons. Distinguish vector velocity from scalar gradient. Keep
  integration and respawn controls useful and bounded.
- Evolving grids: reaction–diffusion, genuine wave propagation with boundary reflection/interference, and a
  SmoothLife-like continuous cellular automaton. State must advance from previous grids, unlike predefined
  time-dependent formulas. Label mathematical approximations and avoid claims of physical/biological fidelity.

Each track owns one scratch subdirectory and standalone artifact, with tests/checks and a report of actual
runs, controls, limitations and suggested integration seams. Capture initial and evolved screenshots in real
browsers. Coordinate performance runs with the rendering experiment; do not infer 1024/60 support from a small
demo. Use established equations with primary references when technical details need verification. No new
dependency or arbitrary formula parser is required.

The value hypothesis is that these three tracks demonstrate distinct, coherent extensions without forcing
premature shared infrastructure. The cheapest acceptance is opening each artifact and exercising its controls,
verifying defining behavior numerically and visually, and reviewing the author evidence independently before
selecting production additions.

## Subsequent object-based orbital direction

The user ratified scientific-looking electron-cloud presets generated through the same editable
sources/objects/groups, plus freer animated compositions. Support density/influence composition and coherent
wave-amplitude composition, with density, signed-amplitude and phase views where meaningful. Distinguish
scalar density blending from summing complex amplitudes before deriving density. The next design must settle
that value/projection contract; no static image atlas or disconnected orbital viewer substitutes for
interactive field objects. Initial candidates are hydrogen-like radial/angular functions, slice orientation
and superpositions, with stationary eigenstate density and explicit illustrative assumptions.
