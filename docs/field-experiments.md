# Broader 2D field experiments

## <a id="grid-physics"></a>Waves, grids and physics families (rulings of 2026-11-07)

All of this is in scope ([goals](goals.md#first-release-families)); it supersedes the checkpoint scope below,
which kept these as isolated proofs. Four scene sets ship, each arriving when its engine part lands (fx-v456):
Wi-Fi, wave patterns, water, and quantum and gravity.

- **Emitters (fx-9urv, fx-t53l).** One emitter source drives both the exact antenna view (open space, closed
  form) and the wave simulation, built together; the exact view is the simulation's test oracle. Waveforms:
  steady, smooth pulse, burst and chirp, plus phase over time for beam steering. Pulses stay band-limited,
  since sharp edges alias on the grid.
- **Medium (fx-rn87, fx-vgcp).** A grid's medium inputs are scene fields built with shape sources, Paint and
  groups; each input binds its own field: wave speed and loss, water ground, heat conductivity, fluid
  obstacles. No separate wall or island tools. Walls act only in the simulation; the exact view stays open
  space.
- **Units (fx-ixebx).** Wave grids share one convention: 1 world unit is 1 m and c0 (0.25 per second) stands
  for light speed, so 1 scene Hz is 1.2 GHz. Emitter frequencies read in GHz and lengths in metres, and
  material laws convert through it (carriers show at 2.0-5.9 Hz for 2.4-7.1 GHz). To build: the grid extent
  range (0.05-4, `gridExtentRange`) grows to fit a real 10 × 6 m flat; the Wi-Fi floor plans are real size and
  open sized for the 6 GHz band (about 285 cells per metre at 12 per wavelength, 4.9M nodes); size stays a
  setting (fx-ah8i), and a frequency the size under-resolves is reported with the size it needs.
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
  - Gas (fx-qbfee, ruling fx-9ag6c): soft spheres in a box on the grid's particle machinery
    ([particle state](field-experiments.md#grid-particles)); walls from the medium, density and velocity
    published on the nodes. SPH water (fx-jf7t1) and plasma particle-in-cell (fx-y5nzt) are further rows on
    the same code.
  - Poisson steady solve (fx-tcgex; scenes fx-gr376), to build: conductivity, charge and held conductors give
    the potential, solved by conjugate gradients preconditioned with an aggregation multigrid cycle, warm
    started each slice (fx-yhjro; plain V-cycles diverge at 100:1 conductivity jumps and plain aggregation
    stalls on thin insulators, probes `.scratch/ui-v2/phase-1/ideas-plan/probes/pcg-*`). Outputs: the
    potential and two vector outputs, Field −∇φ and Flux (conductivity times field: current in a plate, water
    flow in soil), which agree wherever no conductivity is drawn (fx-dcp2y). Vector outputs carry their own
    meaning and units, since the field is not a velocity.
  - <a id="spin-models"></a>Spin models (fx-yeqkn, ruling fx-adtj8): Ising and XY, Monte Carlo rather than
    differential equations; see Spin models below.
  - Wire and magnetic dipole sources (fx-vcui), exact rather than gridded: the flux function, softened at the
    source centre so it stays finite, whose contours are the field lines.
- **Gravity (fx-aity3; well, Gravity, Coulomb, merging and collisions built in fx-r9c).** A scene group built
  from parts, like Waves: a mass well source, a Gravity motion and falling ribbons.
  - The well is 3D Newtonian with the inverse-square pull, spline-softened to the source's softness radius and
    exactly Newtonian outside it (fx-9cfd8, replacing Plummer); Gravity works on any source, mass the size of
    its strength, replacing Collapse (fx-hco7y); Coulomb is the same pair-force motion, pushing and pulling by
    the sign of strength (fx-8wnfv).
  - Masses step in fixed slices on the scene clock with leapfrog (to build: time-symmetric substeps on close
    passes, fx-p70uk; the rate a Quality setting, fx-5qsqi; see architecture.md#scene-clock), without the
    speed cap, damping a setting defaulting to none. Merges keep momentum at the centre of mass, the larger
    source surviving; they are running state that Reset and scene load undo, never saved or in Undo
    (fx-2boih). Every merge, under any law, adds strength by sign, and a zero result is removed until Reset
    (fx-ab4g8, fx-79zny).
  - Motion settings: collision off, bounce or merge (fx-80s96); release Stop, Throw (default) or Slingshot
    (fx-oi6xf); a velocity arrow sets the starting velocity, saved with the scene (fx-b4e7k). Both built in
    fx-8p79r, below.
  - Built (fx-r9c): G = 0.02 in world units (`gravityConstant`; a strength-1 mass holds a radius-0.25 circular
    orbit at about 5.5 s a turn), shared by the Mass well formula and the pull, so the well draws -G·m/d and
    Fall ribbons at strength 1 feel the masses' pull (fx-pj263). The well's coordinates are in source sizes,
    so the plan scales its value (not its offset) by 1/size. Masses step in 240 slices per scene second (the
    default of the Quality slice rate, fx-5qsqi), counted from the scene time so frame splits never change a
    path; the pull uses the group's world size, so a scaled group keeps world-unit orbits. Only scalar sources
    have mass; groups and other kinds move as test particles and never collide. The core (softness × size) is
    also the contact radius. Collision defaults to off; a pair collides only when both move by Gravity or
    Coulomb and their collision settings agree; bounce uses the Restitution setting (default 1), applied where
    the cores touched within the slice and the rest of the slice drifted at the new velocities, as walls
    reflect; an overlap that drift does not explain is pushed apart keeping the pair's angular momentum, since
    pushing apart in place spun damped clusters up (fx-xctf5). Damping is a setting from 0 to 2 per second.
    Coulomb Strength (0 to 3, default 1; to build: one Force strength shared by Gravity and Coulomb, fx-kkl65)
    scales the push; at 1 the push is the signed mass well's drawn slope, as fx-8wnfv's point-charge premise
    needs. Merges live in the running poses (absorbed strength, removed); the program builder drops a removed
    object out like a disabled one (so product, min, mean, max and shape groups stay right, at one recompile
    per merge), and markers and ribbon seeds skip it with its subtree; editing Strength mid-run still adds on
    top. Saved Collapse opens as Gravity with clump damping (`clumpDamping`, 0.15) and collision off, settings
    saved before take the new defaults, and Holes' cutouts use the same (lead's choice, fx-r9c). Both also
    take the clump softness (`clumpSoftness`) for blob members (the migrated object, or a migrated group's
    children): softness 1, so the core is the blob's size. A blob draws without softness, so the picture is
    unchanged; at the default 0.12 the pinpoint cores slingshot the symmetric infall apart (spread 0.4-0.7
    world for 30 s) instead of clumping. That fling is the coarse slices' energy gain on close passes, which
    substeps fix (fx-p70uk); the clump softness is retuned after them, with the four scenes that go still
    (fx-lvbqy). Other kinds keep their softness, since it shapes what they draw; blobs in nested sub-groups
    keep theirs too and may scatter until Softness is raised. The gravity scenes are fx-ism2l.
  - Built (fx-8p79r): Release is a motion setting for every motion but Orbit and Still, which keep their own
    motion. A drag holds its targets (a held mass only pulls, a held controller skips its step) and the
    release sets running velocities at the next step, never saved or in Undo: Throw takes the pointer's mean
    velocity over its last 100 ms in wall time divided by Speed, Stop zero, and a Slingshot target in a plain
    move stops. With every target on Slingshot, the move grip pulls instead: the launch is 2/s per world unit
    of pull, opposite it, and the dotted aim line steps a ghost copy of the accepted state with
    `advanceSpatialState` for 3 s in 1/30 s steps, so its slices fall where the real run's do and a paused
    launch follows it exactly. The velocity arrow shows for one selected non-grid target in drift, attract,
    repel, vortex, cursor, Gravity or Coulomb (`startingVelocityModes`): it starts on a 22 px rim around the
    move grip and reaches as far past it as one scene second carries the object, so a tip inside the rim is
    zero; a zero arrow rests below the grip. It patches `initialVelocity` (a spatial transform, one Undo step
    named Velocity) and the edit sets the running velocity too. Changing Release is a motion edit, so like
    every motion setting it lets the members it affects continue under the new setting (fx-9khvq). Choices
    where the rulings left gaps: the 100 ms window, the 2/s gain, 3 s of aim, the 1 s arrow scale and rim,
    holding during the drag (the premise that a drag zeroed velocity was a misread: the zeroed actor only
    validated geometry, and a dragged mass kept flying).
  - Falling ribbons stay general and are the test particles (fx-dus9t); Follow's fall is built (fx-pj263,
    [ribbons](architecture.md#ribbons)), ribbons starting at rest. The physical Solar system replaces the
    drawing (fx-0vxf2); six scenes and a sandbox ship (fx-7cwoq).
- **Blow-up (fx-igbl).** A per-cell exponent test in each step flags runaway values through a small async
  readback; the grid pauses and offers Restart.
- **Undo (fx-5xpe).** Undo covers medium painting, emitters and grid parameters. Running state (drops,
  stirring, wipes) is live; only Restart restarts it.
- **Time.** Grids step in their own fixed slices on the one scene clock
  ([scene clock](architecture.md#scene-clock)).

### <a id="grid-foundation"></a>Grid foundation (design fx-zz3lm; fx-0ll steps 1-9 built: grid kind, wave adapter, grid-sample, medium and walls, blow-up halt, resampling, open edges, emitters and coverage, input pickers and walled scenes)

The foundation chiefly adds one object kind, one session adapter and one program instruction, plus the
`grid-input` command and `grid-halted` event, the `gridOutputs` binding, bound program entries and the
`emitter` producer kind. Each solver is a WGSL file plus a small record, chosen by a switch on its solver
value. There is no registry, plugin or general framework.

- **Grid object (document).** The tree gains a `kind: 'grid'` node beside `vector-field` and `complex-field`,
  so ids, Enabled, history, recipes and references work as they do for every object. Its payload:
  - `solver`: wave, quantum, shallow-water, heat, barkley, gray-scott, smoothlife, fluid, gas, ising or xy. It
    is fixed for the object's life; a different solver is a different object. Heat, Barkley and Gray–Scott are
    three solvers because their roles, outputs and limits differ.
  - `size` n: the resolution setting (fx-tzqy). The step is 1/n world unit (fx-5zkl).
  - `extent {width, height}`: the domain in world units, centred on the frame position. The frame keeps size
    1, rotation 0 and Still motion, so it is never animated. It shows no rotate or scale handles; it moves
    only. The running state stays fixed in the grid's parent frame (fx-qw7zm, Undo below).
  - `timeStep`: the time step setting every grid has (fx-fjnux, below), one common field rather than a row in
    each params table.
  - `edges`: open, reflect or wrap. Each solver allows a subset.
  - `params`: each solver's numeric settings (key, label, range, default).
  - `inputs`: one binding per role (below).

  The identity frame and Still motion are kept only by the retained wrappers (root, Living, Painted); a grid
  under a group has the group's frame and motion. Nodes sit on multiples of 1/n in the grid's parent frame, so
  an analysis grid of density n reads the solver's own values when the parent chain is unrotated and unscaled;
  `grid-sample` and the medium pass map positions through the grid's world frame. `model/grid-field.ts` is the
  one owner of what a solver means to the document: one row per solver holds its params table, its input roles
  with their mapping parameters and clamps, its outputs and its allowed edges. That row drives validation,
  copying, the resize rule, the panel rows and the recipe copy (configuration rule), as `model/flow-field.ts`
  does validation and copying for Flow. `field-document.ts` hands validation and output units to it. The model
  never imports runtime. Each solver publishes outputs from the existing selections:

  | Solver                    | Published outputs                                                                   |
  | ------------------------- | ----------------------------------------------------------------------------------- |
  | Wave                      | scalar `value` (u), plus scalar mean-square strength and complex lock-in amplitude  |
  | Quantum                   | complex `amplitude` ψ, so the existing density and phase views apply                |
  | Shallow water             | scalar `value` (surface)                                                            |
  | Heat, Barkley, Gray–Scott | scalar `value`: T, u and V                                                          |
  | SmoothLife                | scalar `value`                                                                      |
  | Fluid                     | vector `velocity`, which is a Flow ribbons follow, and scalar `value` (dye)         |
  | Gas                       | scalar `value` (particles per node) and vector `velocity`, a Flow                   |
  | Ising                     | scalar `value` (spin ±1)                                                            |
  | XY                        | complex `amplitude` e^(iθ), so the phase view shows vortices, and vector `velocity` |

  For grid nodes the row's outputs replace the one-native-selection rule: the first output is the native one,
  used by groups without `childOutputs`. `grid-sample` carries the output it reads, so the fluid's two outputs
  are two roots of one object.

- **State and size (session).** The execution session owns solver state (see
  [Ownership](architecture.md#ownership)). `runtime/grid-webgpu.ts` defines one adapter type that serves every
  solver through the solver switch. The session keeps one adapter per grid id in the Living branch, in a
  `grids` map, whichever branch is active, so a switch to Painted and back keeps every grid's state.
  - A replace creates them all. An edit creates one for a new or restored grid, keeps the rest, and disposes
    those whose object left the document. A created adapter starts as Restart does (grid time and emitter
    fade-in).
  - Adapters are created, with their device storage limits checked, before the update writes the GPU (the
    planning boundary in `field-session.ts`). A failed update disposes the ones it created.
  - A grid steps only while it and every ancestor are enabled and Living is active. Otherwise it keeps its
    adapter and freezes; Painted never advances.
  - Session disposal and context loss dispose them all.

  Each adapter owns all of its grid's running state, so Restart and dispose are one call each:
  - the state levels: the wave holds three displacement levels (u_n, u_{n−1}, u_{n−2}; v is the backward
    difference), rotating so each slice overwrites the oldest, because its lock-in demodulates each held state
    with its own v;
  - the solver's scratch buffers (for example the fluid's pressure, or the wave's mean-square accumulator);
  - one medium buffer with a plane per medium role;
  - owed slices, grid time and the halt;
  - one status word and its staging copy.

  Cell count is the extent times n, plus the open-edge band; only the extent's nodes are published.

- **Solvers.** Each solver's runtime half is `runtime/grid-solvers/<name>.ts` plus `fields/grid-<name>.wgsl`.
  The record holds only what the GPU needs:
  - state and scratch components;
  - `slice(params, size, mappings)`;
  - packing;
  - the kernel passes of one slice;
  - entries for init, poke and output. `init`, for solvers with initial roles, sets all three levels from the
    medium planes. It runs on the first advance where the grid itself is compiled (enabled with every
    ancestor, Living shown; `GridMedium.compiled`) after creation or Restart, so a frozen grid keeps it
    pending. After a resample (Expand, a frame move) it also runs over the nodes the old extent did not cover,
    merged under the resampled ones, so new nodes start at the solver's rest state, again on the next compiled
    advance. The adapter tells `init` which run it is through a `fill` word in the params after the solver's
    eight floats; on a fill `init` writes the solver's rest state, not its start (quantum: ψ = 0, else the
    packet returns from every new node; heat, Barkley and Gray-Scott: 0, so a seed object outside the old
    extent does not reappear; water's still water over the ground is its rest either way). The state's
    components interleave per node and the resample loops over them; `pack` returns up to eight floats after
    the shape; `drive` is optional, absent for a solver without an emitters role.

  A new solver adds three entries: its row in `model/grid-field.ts`, its case in the solver switch in
  `runtime/grid-webgpu.ts`, and its scenes in `model/field-scenes.ts`. `fields/grid-common.wgsl` holds what
  several solvers share: indexing and edge sampling, the 4th-order Laplacian with its wall closure (wave,
  quantum), the runaway flag, wall nodes and the open-edge band. Heat, Barkley and Gray–Scott are the one
  exception to one file per solver: their records sit in `runtime/grid-solvers/reaction-diffusion.ts` and
  their kernels in `fields/grid-reaction-diffusion.wgsl`, where the harmonic face mean (heat only) also lives.
  The proofs' kernels (`.scratch/explorer/webgpu-kernels/stateful/`, `smoothlife/`) port into this layout.
  Their reject-before-swap sequence does not port (see Blow-up below).

- **FFT module and power-of-two rows (fx-uqp93, ruling fx-3d38l; built).** `runtime/gpu-fft.ts` and
  `fields/fft.wgsl`; the k-space panel, deep water, Cahn-Hilliard and the condensate build on it.
  - `createFft(device, {width, height})` returns `{forward, inverse, forwardAxis, inverseAxis, dispose}`. Each
    call encodes in place on an interleaved complex f32 storage buffer (STORAGE and COPY_DST usage; the
    odd-pass result is copied into it), row-major, through an internal ping-pong buffer. Real fields pack with
    a zero imaginary part. Forward is unscaled; the inverse scales by 1/n per transformed axis.
    `forwardAxis`/`inverseAxis` take `'x'` (rows) or `'y'` (columns) and serve the condensate's rotation
    shears.
  - Each axis size is a power of two from 64 to 2048 (`fftSizeRange` in `model/grid-field.ts`); anything else
    throws at creation.
  - Stockham autosort radix-2: log2 n passes per axis, one dispatch per pass inside one compute pass, no
    bit-reversal. Per-pass parameters sit in one uniform buffer chosen by dynamic offset; twiddles are
    computed in f64 and stored in a table. An odd pass count ends in the scratch buffer and costs one buffer
    copy. Radix-4 was not built: radix-2 is far inside the budget.
  - Measured (browser test `gpu-fft.test.ts`, forward plus inverse, median of 3 batches of 50): 512² takes 0.2
    to 0.4 ms in Chromium and 2.1 to 2.2 ms in headed Firefox; 1024² takes 1.4 to 6.1 ms and 2.1 to 6.2 ms
    (two runs on a GPU shared with other tests). Firefox's 2.1 ms at both sizes is a fixed submission
    overhead, not FFT cost.
  - A row with `powerOfTwo: true` (`model/grid-field.ts`) needs every axis's node count (extent·size) to be a
    power of two. `snapExtent(extent, size)` returns the extent with the nearest power-of-two count (nearest
    in log2, within `fftSizeRange` and the extent range). `validateGridDefinition` refuses a load whose count
    is not a power of two. No row sets the flag yet; the first spectral solver does and wires the snap into
    grid creation and the Extent and Size (Refine) edits, and the panel then shows the snapped extent.

- **Fixed slices on the scene clock (fx-yino).** The slice comes only from authored values: the solver's limit
  for its params, its size and the clamps of its input mappings. It never comes from observed field values,
  which would need a readback, and so a moving medium stays legal. The slice changes only when an edit changes
  those values.
  - Each mapping declares a clamp, so stability holds at the extreme the medium can reach: the largest
    conductivity for heat, both ends of the potential's range for quantum, and for water the deepest water
    plus a margin for drops and run-up. Visscher's quantum step is stable only while |slice·E/ħ| ≤ 2, so a
    deep well (V_min ≥ −2ħ/slice) bounds the slice as a high barrier does (K_max + V_max ≤ 2ħ/slice).
  - The wave slice is set by accuracy, not stability: about 0.64·h/c0 (fx-csu7u). At 6 cells per wavelength,
    the 4-4 step (below) misses the phase speed by −0.35% on the axis and −0.03% on the diagonal at the
    default time step, 0.9 of its stability limit 0.707·h/c0; at 8 and 12 cells the worst is 0.11% and 0.02%.
    The kick-drift step it replaced, at 0.35·h/c0, missed by −0.05% and 0.41% at 6 cells, 0.26% at 8 and 0.13%
    at 12 (`.scratch/ui-v2/phase-1/r18/fx-zz3lm/dispersion.mjs`, the exact dispersion relation;
    `source/test/fixtures/wave-dispersion.ts` is its test form). Smaller steps do not help the 4-4 step: its
    spatial error grows toward −0.55% at 6 cells as the slice shrinks. The oracle runs at the default time
    step.
  - Time step is a setting on every grid (fx-fjnux): the slice as a fraction of the solver's stability limit
    for its clamps, 0.1 up to just under 1. Waves default to 0.9 (0.64·h over the fastest wave speed, 0.9 of
    the 4-4 step's limit; fx-csu7u); other solvers default to their designed slice. It is an authored value,
    so the rule above holds. Fluid and SmoothLife have no stability limit to take a fraction of, so their
    basis differs (fx-03jul): fluid's step is cells per step at the fastest of its authored speeds (inflow
    param under open edges only, stir-speed cap, and the Buoyancy bound 1.2·sqrt(β·H) for the current Buoyancy
    β and the extent's height H, so a Buoyancy edit moves the slice as an Inflow edit does, fx-fo1kk; built
    with the range end 4 in place of β until then), 0.1 to 4, default 0.5 (lead's choice, fx-zz3lm; the probe
    `physics-ideas/probes/fluid-cfl.mjs` covered 0.25 to 4), which stays the same under Refine; SmoothLife's
    is its model step (0.01 to 0.2). How its model time maps to scene seconds is fx-5zh6j's design.
  - Fluid pressure is solved by a set number of Jacobi iterations (fx-tj4tk), 1 to 200, default 40, each solve
    starting from the last step's pressure.
  - Time step, pressure iterations and band width save with the grid object, because they change the numbers a
    link shows (fx-twqg9), and are listed in the [Quality section](architecture.md#quality). The wave grid's
    mean-square averaging time joins them as a setting (fx-sbh5s).
  - Drop width is a solver-row param (wave, and water where it uses the band) that both the drop poke and the
    band unit read (lead's choice, fx-zz3lm, ratified in fx-dsgoa), so the band follows the saved grid
    (fx-moouu, fx-twqg9) and a gesture never resizes it. The fluid row's stir-speed param is a cap: the stir
    pushes at your drag speed up to it (fx-ptn7w, built in fx-dom92) and the step basis reads it, so a drag
    never changes the slice (fx-yino, fx-03jul).
  - Built (fx-rt9v7, fx-dom92): heat convection. A signed fluid-row Buoyancy setting β adds β·dye upward (−y)
    after the advection and before the pressure projection (Boussinesq, no ambient term): positive warm dye
    rises, negative dense dye sinks. Its range is bounded to −4..4 and the step basis reads the bound, since
    the buoyant speed, about 1.2·sqrt(β·H) for the extent's height H, is not authored (probe
    `.scratch/ui-v2/phase-1/round-r36/probe/buoyancy.mjs`: β 16 reaches 5.7 cells per step): 2.4 world units a
    second for a unit box, so a Buoyancy edit never moves the slice as built; fx-fo1kk rules that the basis
    reads the current β instead, so a Buoyancy edit moves the slice as an Inflow edit does. The fluid's
    `dyeSource` input role holds the dye inside its shape at least at min(1, scale · input), so a heater shape
    warms dye steadily.
  - Owed slices are the adapter's, separate from `Scene.owedSteps`. Each advance adds seconds divided by the
    slice and takes `takeFixedSteps` whole slices (`runtime/fixed-steps.ts`). An edit that changes the slice
    (time step, Refine) rescales the owed slices so grid time stays scene time plus one new slice (owed may go
    below 0, and then no slice is taken until scene time catches up), and rescales the wave's second level,
    u_{n−1} = u_n − (dt'/dt)(u_n − u_{n−1}), so the velocity carries over. The energy carries over only to
    first order: at 6 cells per wavelength a standing mode's moves by about −10…+20% depending on its phase, a
    travelling packet's stays within 0.5% (`.scratch/ui-v2/phase-1/fx-0ll/review6-probe/rescale-energy.mjs`).
    A frame's slices go out in submits of about 10⁹ node-slices, so a 2048 grid at Speed 100 stays clear of
    Windows' 2 s GPU timeout.
  - Each grid has its own continuous time, which advances only while the grid runs and freezes while it is
    disabled, halted or Painted is shown; Restart sets it to scene time plus one slice (fx-9g3nm). Slice k
    runs at that time t0 + k·slice, and grid sources are driven at it, so they freeze with the grid (lead's
    choice, fx-zz3lm). t0 and the slice are written once per frame, and each slice reads its index k through a
    per-slice offset into a small index buffer, because every `writeBuffer` lands before the submit.
  - Step adds 1/60 s, as it does for every part.
  - No grid has its own step cap (fx-9o26). fx-0ll measures grid cost under the one scene-time cap. If frames
    stall, how that one cap is sized goes to the user; per-part caps do not come back.
- **Reaction-diffusion solvers (fx-qrdw9; built: heat, Barkley, Gray-Scott).** One kernel file
  (`fields/grid-reaction-diffusion.wgsl`) and one record file; forward Euler with the 5-point Laplacian, edges
  reflect (no flux) or wrap, no open band. Each slice is the time step as a fraction of its bound, from
  authored values only. Params are in world units and scene seconds, so Refine keeps the picture.
  - Heat: T_t = ∇·(k∇T), face conductivity the harmonic mean, so a cell of 0 blocks its faces and a one-cell
    insulator holds. Role `conductivity` maps k = clamp(1 + gain·max(input, 0), smallest, largest) times the
    diffusivity (the plane stores k − 1, so an unbound role is 1; outside a shape the depth is negative and
    reads as 0, so signed Paint lowers conductivity only through a negative gain); the slice is
    `timeStep · h² / (4 · diffusivity · largest)` with the clamp's largest (1 while unbound). Role `initial`
    (temperature scale · max(input, 0)). A poke adds a Gaussian of the drop width.
  - Barkley: u_t = u(1 − u)(u − (v + b)/a)/ε + D∇²u, v_t = (u − v)/τ (a 0.75, b 0.06, ε 0.005 s, τ 0.25 s, D
    2.4e-4: the probe `fhn.mjs` regime, four model steps a second). Roles `excited` and `refractory` are the
    initial u and v, clamped to 0..1. The slice bound is dt(8D/h² + 1.5/ε + 1/τ) ≤ 2. A poke wipes a disc of
    the wipe radius to rest, whatever its amplitude.
  - Gray-Scott: stored as (s = 1 − U, V) so rest is zero, as Restart and the resampler need; the published
    output is V. Reaction rate `grayScottRate` (200 model steps a second) multiplies the literature's feed and
    kill; the slice is capped at one model step by reaction stiffness and by diffusion's bound. Role `seed`:
    where its clamped input is 1 the cells start at U = 0.5, V = 0.25 with 2% noise. A poke seeds a disc.
- **Fluid solver (fx-dom92; built).** `runtime/grid-solvers/fluid.ts` and `fields/grid-fluid.wgsl`. Stable
  Fluids on the collocated grid, semi-Lagrangian with bilinear taps (no MacCormack or vorticity confinement:
  plain, it sheds a street, probe `fluid.mjs`), central differences and Jacobi pressure. A node holds (u, v,
  dye, scratch) in world units per scene second (y down), so Refine and slice changes rescale nothing; the
  pressure of the last slice persists in the solver's one-plane buffer (the wave's mean-square slot) as the
  warm start, the second Jacobi buffer and the divergence being the scratch components of the previous and
  newest levels.
  - A slice is the sequence `advect` (back-trace, stir, dye source and fade, buoyancy), `divergence`, the
    Jacobi iterations (alternating two buffers; the projection reads whichever the last wrote and copies it to
    the warm-start plane), `project` and `boundary`. The record gained `sequence(definition)` and
    `entries.extra` for solvers whose slice is several passes; submits count passes against the node-slice
    budget.
  - Edges: reflect is a closed box (no flow through the rim, slip along it), open a channel with the inflow
    param at the left, a copied outflow with pressure 0 at the right and walls above and below, wrap periodic.
    Open edges have no absorbing band. The rim takes the pressure gradient along it, or a body force would
    accelerate the wall column without bound. Obstacles are solid where the mapped input exceeds the level;
    their neighbours' pressure reads as the node's own.
  - Params: Inflow speed, Stir speed (cap), Stir width, Buoyancy, Dye fade (per scene second, so a held source
    does not fill the box), Pressure iterations. Speeds are world units per scene second. The slice is the
    time step (cells) over the fastest of the inflow (open edges only), Stir speed and the Buoyancy bound, per
    node spacing. Dye fade is a scope addition the heater scene needs (lead accepted it).
  - Stir: a `GridPoke` may carry the drag's `velocity` (world units per second, y down). The solver caps it at
    Stir speed and every slice of the frame relaxes the velocity toward it by a fixed weight per slice (time
    constant 0.05 s) under a Gaussian of Stir width, so the polling rate does not change the push and it never
    exceeds the cap (the projection's answering flow can overshoot it by a few percent). The pokes uniform
    keeps the frame's pokes for its slices and is cleared by the next frame without pokes. A poke's amplitude
    is a drop of dye. The pointer gesture that sends them is fx-54n's.
  - Measured (`source/test/browser/grid-fluid.test.ts`): 40 iterations leave 13% of a field's divergence after
    two slices, 200 leave 3%; the test checks that a 12-cell cylinder at inflow 2 sheds (the author's probe
    counted 29 sign changes of v in 7 s, 2.1 Hz, as Strouhal 0.2 predicts); a uniform dye with Buoyancy 4
    leaves a bulk drift of 0.16 world units a second against the 2.4 a plume reaches (the collocated stencil's
    null space). Cost (the author's probe, Apple GPU, 40 iterations, per frame): Chromium 256² takes 5 ms at
    Speed 1 and 100 ms at Speed 10, 512² 145 ms at Speed 1; Firefox 256² takes 28 ms at Speed 1. The Buoyancy
    bound sets 20 slices a frame of 44 passes at 256 and 41 at 512; the scenes use 256. A vector output is
    turned by the grid's world frame in `grid-sample` (rotation and scale, as the vector leaf does); complex
    outputs stay as published.
- **Quantum solver (fx-sc6h2; built).** `runtime/grid-solvers/quantum.ts` and `fields/grid-quantum.wgsl`. ħ =
  1 and α = ħ/m is the constant `quantumHbarOverMass` (0.0025 world² per scene second), so a potential is a
  rate per scene second and a packet of wavenumber k has energy αk²/2 and speed αk. A node holds (R, I)
  interleaved; a slice is two passes, `quantum_kick` (I from the level's R) and `quantum_drift` (R from the
  new I), with the 4th-order Laplacian and the shared wall closure. A level holds (R_n, I_{n−1/2}), so the
  conserved norm is the older level's R² plus the product of the two levels' I (the test holds it to 1e-4 over
  470 slices with a wall and a potential; the init writes three alike levels, so it holds from the first
  slices). The output takes each level's I at its own time (the mean with the next level's, extrapolated for
  the latest) before the slice blend.
  - Slice: `timeStep · 2 / max(K + V_max, −V_min)` with K = (α/2)(32/3)·size² and the clamp's ends, 0 while
    the potential is unbound; time step default 0.9. Roles: `walls` (pinned ψ = 0, shared mask) and
    `potential` (clamp(scale · input, lowest, highest), the lowest ≤ 0 ≤ highest). A free packet's phase error
    at 6.4 cells per wavelength is 0.86%, the stencil's (Visscher's own is (E·dt/2)²/6, 4e-4 there).
  - Packet params: centre as fractions of the extent, density σ in world units, wavenumber (x, y). The init
    writes it at creation and Restart (I a half slice back by the free phase e^(iE·dt/2)), and a poke adds one
    at the pointer with the same width and momentum. Walls and the potential have no initial role.
  - Open edges: a complex absorbing potential, each update damped by e^(−Γ·dt/2), Γ = 12.5 v/band · depth² at
    the packet's wavenumber (floored at 1/σ so a packet at rest has a band), the band 1.5 de Broglie
    wavelengths by default (Band width param). 1.4e-4 of the norm is left after a packet leaves.
  - Measured (`source/test/browser/grid-quantum.test.ts`): a 9-cell barrier at 1.3 times the packet's energy
    (k 100, σ 0.08, 256 cells) transmits 6.86%, identical to an f64 twin of the scheme; the exact
    rectangular-barrier transmission averaged over the packet's momenta is 7.77% (the lattice barrier is not
    exactly 9 cells wide). `tunnel.mjs` says 6.6% with the 2nd-order stencil at k 0.8 per cell, a different
    ratio of barrier to energy, so it is a different experiment, not a figure to match.
  - Scenes (`quantum-tunnel`, `quantum-double-slit`, `quantum-trap`) show the phase and density view of ψ. The
    trap is a Gaussian-blob influence well, harmonic near its bottom (a shape field is linear in depth).
  - <a id="quantum-flux"></a>**Flux step (design fx-4vglz, ruling fx-01p4k; build fx-sdgox; scheme ruled by
    fx-6q21a: B, the complex leapfrog, for every quantum grid, flux or not; its GPU cost is measured in the
    build).** Probed on a CPU twin (`ab-*.mjs` in `.scratch/ui-v2/phase-1/ideas-plan/probes/`; review and its
    `rv-*.mjs` probes in `.scratch/ui-v2/phase-1/wave-r38/fx-4vglz-review/review.md`). Open and reflect edges
    only: on a wrap edge the cut ends at the seam, so wrap is excluded.
    - A, Visscher with cut-scaled taps plus an exact per-column rotation: reproduces the Aharonov-Bohm phase
      (fringe shift error ≤ 0.001 at fluxes 0.1 to 0.9), but its norm grows without bound except at multiples
      of 1/4 (flux 0.15, n 128: 2.9e-3 to 1.6e10 over 60000 slices). A plus a uniform potential offset was
      stable in the configurations tried; unproven (needs a full flux × n × edges scan).
    - B, the complex leapfrog: keeps the norm at all fluxes tested. About 2.3 times the CPU twin's cost; the
      GPU cost is not measured.
- <a id="grid-particles"></a>**Particle state in grid solvers (fx-qbfee, ruling fx-9ag6c; built).** A row
  whose state includes particles has the optional `particles` field on its `GridSolverRecord` (count, speed
  bound, the entries that run once per particle) and uses `runtime/grid-particles.ts` with
  `fields/grid-particles-common.wgsl`; the row's own kernels compose after it. Only such rows get the
  machinery as bind group 2 (pipeline layouts `[step, empty, particles]`); every other row's layouts are
  unchanged.
  - State: two buffers, since a shader stage holds 8 storage buffers in Firefox and a row's group 0 takes six:
    a `vec4f` pair per particle (position and velocity in node units of the grid's lattice, cells and cells
    per scene second, then a force for the row) and one `u32` buffer of tables (cell counts, start slots,
    sorted indices, the accumulators and their f32 bits; `gridParticlesWords`). The count is a row param (Gas:
    default 20 000, at most 200 000). The levels hold only what the row publishes each slice, so a resample
    may interpolate them as it does for any solver. The machinery's pipelines repeat the row's groups 0 and 1
    in their layouts, since Firefox drops bound groups when a pipeline of another layout is set inside the
    pass.
  - Passes of a slice, which the row's `sequence` orders with the markers `particleSort` and
    `particleDeposit`: the counting sort by cell (clear the counts, bin with atomic counts, one workgroup's
    prefix sum, scatter into sorted order), the row's interaction pass over the 3×3 cells around a particle
    (`gp_range`, so a contact distance stays within one cell), and the cloud-in-cell deposit onto the four
    nodes around a particle into `i32` accumulators at 2^16 per unit (WGSL has no float atomics), resolved to
    f32. A particle deposits exactly one unit of weight (the fourth corner takes the remainder), so the count
    is conserved to the unit, and its momentum scales by the row's speed bound so the accumulators hold up to
    2^15 particles' worth per node.
  - Particles live in the grid's parent frame like any grid state: a resample (Refine, Expand, a frame move)
    remaps their positions onto the new lattice and keeps their velocities, clamped to the box, and
    reallocates the cell tables. A changed count reallocates and reseeds through `init`; reserve, release,
    dispose and `checkGridLimits` cover the particle buffers, allocated in the same out-of-memory scope as the
    node buffers (fx-095bc). Restart reseeds through `init` (initial speed spread and, from the initial role,
    the probability of a particle per cell). A poke recycles particles into a disc.
  - Measured (`source/test/browser/grid-particles.test.ts`, 1000 slices averaged, Apple GPU): sort plus the
    3×3 neighbour loop for 100 000 particles costs 0.31 ms per slice on 256² nodes and 0.52 ms at about 6 per
    cell on 128² in Chromium (0.43 and 0.66 ms in Firefox); 20 000 particles cost 0.18 ms. The deposit adds
    0.04 ms for 100 000. The item's stop was 2 ms in Chromium. The 0.18 ms floor is the single-workgroup scan
    over 65k cells.
  - Gas (`runtime/grid-solvers/gas.ts`, `fields/grid-gas.wgsl`): params count, radius (contact distance,
    cells, at most 1), stiffness (the acceleration of a pair at zero separation, cells per second squared),
    temperature (spread of the initial speeds, cells per second) and the poke radius. Pair acceleration
    `k(1 − r/d)` for r < d, velocity Verlet, mass 1. The slice is `0.1·sqrt(1/stiffness)·timeStep` from
    authored values (fx-yino; time step 0.1 to 1, default 0.4); the speed bound is half a cell per slice, so
    no step crosses a one-cell wall. Roles: `walls` (solid where the input exceeds the level; a step from free
    space into one goes back and its velocity mirrors about the wall's normal, the plane's gradient, or
    against its velocity where flat; a particle already inside a wall, from a dragged or re-rasterized wall,
    is not held and moves on) and `initial` (the probability of a particle per cell is min(scale·input, 1)
    where the input is positive and none where it is not; an even fill where the role has no value). Edges:
    reflect (the box). Outputs: `value`, the deposited particle count per node, and `velocity`, their mean
    velocity in world units per scene second, a Flow. Stiffness, radius and temperature edits keep the
    particles; a count edit reseeds them. A step out of the box goes back to where it began with the velocity
    component reversed; the position never jumps, so the potential energy stays continuous. Measured energy
    over 5000 slices (`source/test/browser/grid-gas.test.ts` for the dilute gas; the rest by a throwaway test,
    both browsers, 2 runs each): a dilute gas of 400 particles, radius 1 cell, holds within 1% at the default
    time step 0.4 (1.6% at time step 1; a CPU twin shows the same, and a periodic box holds 0.2%). Wall hits
    make the drift first order in the slice. The cause of larger drift is a dense random start, where
    overlapping pairs make the potential energy most of the total and the contact too stiff for the step: 8000
    particles on 64² (radius 1) drift −6% at time step 1 and −5.5% at 0.4; 20 000 gain 42% at time step 1 and
    drift −2.7% at 0.4 and −1.7% at 0.1. Mirroring the position at the box edge instead was no worse for the
    dilute gas (0.3% at 0.4), so it is not the cause. At the scene's own density (`grid-gas-box`: 20 000
    particles on 128², left half, walls) the drift is −1.7 to −2.0% at the default 0.4 (open: above the 1%).
    The test of a hot gas (temperature 150, speed bound 1250) finds no particle through a one-cell wall; the
    bound itself guarantees a step under half a cell. The same wall rule applies to SPH and PIC particles.
  - Scene `grid-gas-box`: the gas starts in the left half of a box with a wall across it and a gap, and leaks
    through. The speed histogram, sand and chain-reaction ideas are not built.
- **Spin models (fx-yeqkn, ruling fx-adtj8).** Two rows, `ising` and `xy`, in `runtime/grid-solvers/spins.ts`
  and `fields/grid-spins.wgsl` (one pair, as reaction-diffusion shares one). J = 1, edges wrap (an odd node
  count leaves one seam of same-coloured neighbours).
  - One slice is one sweep of two checkerboard half-sweeps. A node accepts a change ΔE with probability min(1,
    e^(−ΔE/T)): Ising flips a spin, ΔE = 2s(Σ neighbours + h); XY turns the angle by δ uniform in ±π·step
    width, ΔE from the four neighbours' cosines and the field h along x. The even half reads `current` and
    writes `third`; the odd half updates `third` in place, which the framework rotates to the latest level.
  - Random numbers: pcg3d of (cell, sweep, half, seed) (Jarzynski and Olano, JCGT 9(3), 2020). A slice has no
    other memory, so each node keeps its sweep count as the second component of its state (wrapping at 2^20);
    a resample leaves a mixed count, which only changes the stream.
  - Params: temperature T (0.05 to 10), field h, sweeps per scene second (1 to 1000, the time basis: a slice
    is one sweep, so the common time step has the single value 1 and does not apply), seed (the start at
    Restart), step width (XY only) and the poke radius. Roles: `initial` (Ising +1 where the input exceeds the
    level, else -1; XY the angle scale·input; unbound nodes start random, as do nodes a resample fills),
    `temperature` (added to T per node, from the source's depth inside, never below 0) and `field` (added to
    h, signed). A bound source therefore sweeps T or h in space or time; the effective T is floored at 0.01. A
    poke sets an Ising disc to the sign of its amplitude and randomizes an XY disc.
  - Outputs: Ising `value`, the spin ±1; XY the complex `amplitude` e^(iθ) (the phase view; the singularity
    marks that show the vortices arrive with fx-j8o63) and the `velocity` Flow (cos θ, sin θ). The picture is
    the latest sweep, with no blend.
  - Scenes: `spin-curie` (T = 3.4 − 2.4w with w a plane wave from 0 to 1 over a 2π s period, so it cools
    through T_c = 2.269 and warms again), `spin-hysteresis` (T = 1.9, h = 0.6(2w − 1): up domains nucleate
    after the field turns, and the magnet lags it) and `spin-kt` (XY with a temperature ramp from 0.3 at x =
    0.5 to 1.5 at the right edge, crossing the transition at about 0.89 near x = 0.87).
  - Checked (`source/test/grid-spins.test.ts`, `source/test/browser/grid-spins.test.ts`): detailed balance of
    the acceptance on every state and site of a 4x4 lattice against exact enumeration, the CPU twin's long-run
    mean energy and magnetization against it, the GPU kernel equal to the twin sweep for sweep, a 256² magnet
    above 0.95 at T 1.5 and below 0.1 at T 3.5, and a cold XY lattice at the spin-wave energy 2 − T/2 per
    site, and the temperature and field planes adding to T and h.
- **Medium and initial inputs (fx-rn87).** A medium or initial role binds an object id whose scalar output is
  built in the scene from shape sources, Paint and groups, together with the role's mapping parameters.
  - Example mapping: the wave's index role is the refractive index 1 + value, never below 1 (waves run at c0
    over it). A coastline level is a mapping parameter, not the view's Threshold (fx-drh4).
  - Removing a bound object also unbinds its roles in the same edit, as removing a group's child drops it from
    `childOutputs`; Undo restores both, and Delete never refuses (lead's choice, fx-0ll review; refusing would
    make a delete fail on a bad moment Undo fixes).
  - Grid scenes use an organization-only Living ([main page](architecture.md#main-page-integration-contract)
    allows it): the grid, the medium group and the emitter group sit there as siblings, and the workspace
    names the shown output. An arithmetic group cannot hold an organization-only child, and under one the grid
    would add into the sum.
  - Each bound output becomes a bound program entry, never a root. A root would become a lattice job, a
    published output and an Auto statistics frame, and the program validator requires a request and exactly
    one job per root (`runtime/field-plan.ts`). `OrderedFieldProgram` has a `bound` list
    `{object, instruction, closure}`, one entry per object however many roles bind it, for every enabled grid
    of the active Living branch whether or not a view shows it. Its closures join `closure`, the set that
    decides which instructions are packed and which custom sources run.
  - The adapter's medium pass evaluates a bound entry at every grid node through a world-position library that
    `prepareFieldWgsl` (`runtime/field-wgsl.ts`) returns per bound entry beside the evaluator (`fp_bound`, on
    the same parameter words), not through `art_value`, which is the view's root. Its pipelines compile in
    planning, so a failure refuses before the GPU is written. It runs in the same command, right before pokes
    and slices, and only when there are some, so a moving or time-varying medium follows at once and a frozen
    grid costs nothing. An eight-shape medium costs about 0.5-0.6 ms per role at 2048², 0.03-0.05 ms at 512²,
    once a frame (`.scratch/ui-v2/phase-1/fx-0ll/step4/medium-measurements.md`).
  - Each role writes one mapped f32 per node into its own plane of one merged medium buffer, each plane the
    size of a state level, where 0 means no effect, so an unbound, disabled or valueless role is a cleared
    plane (lead to ratify): walls hold the input minus the level, index s ≥ 0 with n = 1 + s (the role is
    named Index: a larger input slows waves), and loss the damping rate γ = scale · max(0, input) per scene
    second. With a = e^(−γ·slice) the wave steps u_tt + γ·u_t = (c0/n)²·∇²u as u + a·(u − u_prev) + √a·kick/n²
    (lead's choice, fx-0ll review 4): n never lowers the stability limit, and the half-slice weight √a keeps
    every mode stable at any rate and any time step below the limit (√a·K < 2(1 + a) whenever K < 4) and is
    second order in γ·slice. An unweighted kick diverges once a falls below K_max/2 − 1, with K_max = (16f² −
    4f⁴)/3 the 4-4 step's largest kick, which a high loss reaches above f ≈ 0.647. So the slice stays set by
    c0 alone (fx-yino).
  - Built (fx-csu7u, ruling fx-no7ux): the wave step is the modified-equation 4-4 scheme (Dablain), u+ = 2u −
    u− + ν²L4u + (ν⁴/12) c²L2(c²L2u), fused into the one pass with the 13-point neighbourhood loaded once (a
    kernel that re-reads per term loses at 512): 1.82x fewer slices at equal or better accuracy. Its stability
    limit is a Courant number ν of 0.707 (`waveStabilityLimit`); the time step setting starts at 0.9 of it (ν
    0.636). Wall nodes read 0 and the correction's L2 is 0 at a wall node, so a one-cell wall still blocks.
    The loss weighting √a, the index (c = 1/n at each node of the correction) and the lock-in carry over (v
    stays the backward difference), and the emitter drive stays second order (0.1-0.7% of a fine-slice
    reference). Saved grids keep their fraction of the limit, so an older wave grid runs a larger Courant
    number than it did. The first-order velocity rescale of an edited slice (above) errs in proportion to the
    Courant number and the wave number (r(1−r)(ω·dt)²/2 on u_{n−1}). Refine of a running 16-cell packet,
    compared at equal grid time, differs by 2.2% of its peak at the default (both browsers); how much of that
    is the rescale is not measured in 2D (a 1D probe at matched time gives 2.85% with this rescale, 1.37% with
    the exact older level). Compared at equal scene time it reads 10%: Refine leaves a slice owed (owed −1),
    so after a second the pond has taken one fine slice fewer and sits half a coarse slice behind the
    reference; the published output blends to scene time, so users do not see the lag. A second-order rescale
    would take the acceleration from one wave step (u₊ − 2u + u₋, which the step already writes) inside the
    shared resample path of every solver; not built. A fourth-order drive correction is not built. Measured on
    the real adapter (`.scratch/ui-v2/phase-1/wave-r38/fx-csu7u/ab/`: HEAD's `wave_step` against the current
    one in one harness, same adapter, medians of 25 alternating batches of 240 slices, µs per slice; Chromium
    headless and Firefox 157 headed, a GPU shared with other work, so noisy): Chromium 512 85.6 against 63.8
    and 1024 490.7 against 334.4 (a shorter run of 60-slice batches: 46.7 against 36.9 and 441.4 against
    319.5), so a slice costs 0.68-0.79x the old one and the grid covers a scene second 1.82x faster again.
    Firefox is dispatch-bound: 512 and 1024 both sit near 440 µs for either shader (437.5 against 439.0, 442.1
    against 444.7), so its kernel cost is hidden and only the 1.82x fewer slices shows. An earlier kernel-only
    probe (`timing.log`, the r34 mirror kernel, not the shipped `wave_step`) is not the speed criterion.
  - To build (fx-mttmb): built-in wall materials respond to frequency inside the step, so walls react to
    whatever wave reaches them (mixed bands, pulses, chirps) with no frequency read. Each carries one Debye
    pole (strength Δε, relaxation time τ) plus a constant conductivity, fitted offline to its ITU-R P.2040-3
    law over 2.4-7.1 GHz (within 0.3 dB of through-wall loss). The polarization P obeys τ·P_t + P = Δε·u,
    updated semi-implicitly (trapezoidal, since τ is about 2 slices), and adds −P_tt/ε∞ to the step: two more
    buffers per node. Inside the 4-4 step it stays bounded and within 1.2 dB at 12 cells per wavelength
    (probes `.scratch/ui-v2/phase-1/round-r36/probe/dispersive-probe.mjs`, `pole-44.mjs`). Custom keeps a
    typed index and loss with no pole.
  - A node is a wall where its mapped input exceeds the role's level. Wall nodes are pinned at 0 and a drop
    skips them. Sub-cell wall edges are a display matter (Per-pixel walls below).
  - In the 4th-order stencil (wave, quantum) a one-cell wall must block the 5-wide stencil, and the operator
    must stay symmetric so kick-drift stays stable. Where a distance-1 tap is a wall node, the distance-2 tap
    behind it reads as −u at the centre (odd image); a distance-2 wall node behind a free tap reads 0. This
    keeps 4th order up to the wall at no extra cost. Opaque quantum walls are pinned ψ = 0 wall nodes under
    the same closure, at no slice cost, and take the same wall role and smooth edge mask as wave and fluid
    walls (fx-2jdg2); barriers meant to tunnel stay finite potential under the clamp. fx-0ll checks that a
    one-cell wall blocks (a sine between two one-cell walls stays an exact mode, which also pins the odd
    image, and nothing crosses), and that 20 000 slices at time steps 0.9 and 0.99 with random data around a
    one-cell wall, an L corner and a diagonal staircase show no growth
    (`source/test/browser/grid-wave.test.ts`).
  - Initial roles use the same binding but are read only at restart. Any solver may declare one: Barkley's
    broken front, Gray–Scott seeds and SmoothLife's start, which its scenes seed.
  - An input that depends on an enabled grid's output is rejected at compile. For its own grid that would be a
    same-time cycle; for another grid it would read a frame-old field. It stays a compile check because
    enabling decides it: a disabled grid inside a medium group feeds nothing. Compile covers every enabled
    grid of the active Living branch, shown or not, so such a binding refuses every Living command.
  - A grid's inputs bind only objects in its own branch, refused at edit or load (`validateGridBindings`): a
    Living grid cannot read a Painted field (lead's choices, fx-0ll Q1 and review 4 R1). Both rules hold for
    every input role, the mask included.
  - Painting a medium needs Paint on any scene (fx-2rq). Until then, media come from shape sources and groups.
- **Emitters (fx-9urv, fx-t53l, fx-vgcp).**
  - An emitter is a `complex-field` leaf with producer `kind: 'emitter'`. It holds the waveform (steady,
    smooth pulse, burst, chirp, with its settings), frequency, complex amplitude and phase rate; its position
    comes from the frame and poses.
  - One WGSL function, `emitter_signal(e, t)` in `fields/emitter.wgsl`, and one calibration from source
    strength to amplitude serve the exact view, the grid's source term and the CPU oracle. The amplitude is
    the source strength: u_tt − c0²∇²u = Re s(t)·δ, so the calibration is unity and 1/(4c0²) belongs to the
    Green's function. `model/emitter.ts` is its CPU twin (signal, timing, A&S H0, steady field, time
    integral).
  - Each emitter also holds its start (scene seconds; the signal is zero before it) and its Detail (1 to 32,
    default 16). Detail is a scene part stored on each emitter, as a grid stores its time step, so it saves
    with the scene (fx-twqg9) and undoes through the producer edit; a Quality preset (fx-399pk) sets it on
    every emitter (lead's choice, fx-co0xb).
  - Waveforms (fx-co0xb choices): the phase rate ρ adds ρt to the signal's phase, so a carrier runs at
    2π·frequency − ρ and the steady formula stays exact with that carrier; it must stay positive. Burst and
    chirp are (w + i(w/ψ')')·e^(−iψ), the time derivative of a Hann-enveloped (w/ψ')·e^(−iψ), so their mean is
    exactly zero at any cycle count or sweep; a burst lasts its cycles of the carrier, a chirp sweeps linearly
    from the frequency to its end frequency over its duration. The smooth pulse is a Ricker peaking at the
    frequency over 3 periods (ends at 2e-10), the second derivative of a Gaussian times e^(iρ(t − t0)). Bursts
    and chirps last at most 32 carrier cycles (2πf − ρ), and a pulse's phase turns at most 32 times over its 3
    periods, which bounds the time integral's samples. The shortest emitted wavelength (r_s, Detail) uses the
    top frequency: the carrier for steady, the top carrier plus 2/length for a Hann envelope, 2.5 × the peak
    plus |ρ|/2π for a pulse (spectra within about 3% of their peak).
  - The open-space speed c0 is a constant of the wave model, so the exact view (k = ω/c0) and the grid cannot
    disagree. Scenes slow waves through the index input, for example with a background index. c0 is 0.25 world
    units per scene second: a wave crosses a unit view in 4 s at Speed 1, and a 512 grid comes close to Speed
    100 under the 2 s cap (lead's choice from fx-0ll step 2;
    `.scratch/ui-v2/phase-1/fx-0ll/step2-measurements.md`; 0.5 reaches only 50-70× at 512, 0.125 is sluggish).
  - Steady exact field: the 2D Green's function, (i/4c0²)·H0⁽¹⁾(kr)·A·e^(−iωt), softened where H0 or the time
    integral diverges: inside the softening radius r_s the radius r is replaced by r_eff = (r² + r_s²)/(2r_s),
    and r_eff = r from r_s outward, so the field stays exact beyond r_s (as the spline well does, fx-9cfd8;
    √(r² + r_s²) would shift the phase by k·r_s²/2r, 2.6° at one wavelength). r_s = 0.17 times the emitter's
    shortest emitted wavelength: about one cell at 6 cells per wavelength, and the centre value then matches
    the grid's gain-divided footprint (|H0| 1.01 against 1.01; probe
    `physics-ideas/probes/softening-radius.mjs`). The radius is defined without any grid and has no setting
    (lead's choice, fx-zz3lm; fx-mhwqy). Today's radial complex wave, e^(i(kr−ωt)) with no decay
    (`fields/complex-field.wgsl`), is not it; it stays as the Ideal ring wave (no decay), beside the Ideal
    plane wave (fx-y92hq).
  - On the grid an emitter is a soft source: A·s(t)·g(x) is added to the velocity update. It never pins a
    value, because a pinned value reflects. g is a normalized Gaussian of σ ≈ 0.7 cells: its sampled alias
    ripple is about 0.2%, so the far field does not depend on where the emitter sits in its cell (a tent
    ripples 13%). Outside the footprint the field is the point-source field times ĝ(k) = e^(−k²σ²/2), about
    0.76 at 6 cells per wavelength. The shared calibration stays gain-free; only the grid's source term
    divides its drive by ĝ at the carrier, so it matches the exact view in open space and the exact view stays
    self-contained (fx-mhwqy). A pulse or chirp keeps a small residual, since the gain depends on wavenumber.
  - Every waveform's source term has zero mean over time (for example a Ricker smooth pulse). A net impulse
    leaves a slow 2D wake and makes a lossless reflecting or wrapping domain drift.
  - A steady emitter switches on with a 2.5-period half-cosine ramp. An odd number of half-periods nulls the
    2D tail: two periods after the ramp the tail has settled to within 0.12% of the steady field, which is the
    exact view's hand-over seam (`.scratch/ui-v2/phase-1/r25/research/handover.mjs`, point source against
    point source). Grid-to-exact agreement is bounded instead by the diagonal phase error, the band's
    reflection and the footprint gain.
  - The oracle compares steady emitters outside the footprint, with a tolerance for the open band's small
    reflection. A pulse's band spans several ĝ(k), which one gain at the carrier cannot match.
  - The wave grid's `emitters` role binds a coherent group of emitters, the same group an exact view shows. It
    is not a medium role: each frame the adapter packs the group's emitter records with their world poses
    (`spatialWorldFrames`), outside the medium pass.
  - Emitter time reaches the GPU reduced in f64 on the host, as wave phases do since c9ca615 (`wrapWaveTime`,
    `runtime/complex-plan.ts`): a steady emitter past its ramp wraps by its period, and a pulse, burst or
    chirp passes time since its start, which stays small while it plays. Slices add k·slice to it, so f32
    never holds raw scene seconds. The exact view needs both clocks at once: the per-pixel hand-over and the
    time integral read time since start (f32 only compares it at large times), the steady formula reads the
    wrapped carrier time (fx-co0xb).
  - Built (fx-0ll step 8):
    - The `emitters` role (the row role of kind `emitters`, saved as
      `inputs.emitters = {object, mapping: {}}`) binds a coherent-amplitude group of the grid's branch
      (`validateGridBindings`). It is no medium role (`gridMediumRoles`), so it never becomes a bound entry.
      The session packs the group's emitters that are enabled with every ancestor, with their world poses
      (`gridEmitters` in `runtime/field-session.ts`); more than 64 per grid is refused in planning. Ideal
      plane and ring waves in the group are not drawn into the grid; only its exact view shows them.
    - The kick adds dt²·Re s(t)·g, g a normalized Gaussian of σ = 0.7 cells cut at 5σ, divided by ĝ at the
      carrier (`waveFootprintGain`, `runtime/grid-solvers/wave.ts`). s is `emitter_signal` at slice k's grid
      time t0 + k·slice, k read through a dynamic offset into a buffer of 0, 1, 2, …. The host writes each
      emitter's time since its start at t0 in f64: a steady emitter's is kept between one and two carrier
      periods past its ramp by whole periods of the f32 carrier, a transient's stops at its end.
    - Restart, and a new adapter, fade in every steady emitter that started before them over the 2.5-period
      half-cosine, from the first whole carrier period after the Restart: the carrier keeps the phase of its
      start (the exact view's) and the fade has the shape of its own fresh switch-on. A transient that started
      before the Restart stays silent: a pulse that already fired does not fire again, and a mid-play fade-in
      is not zero-mean (lead's choice, fx-0ll step 8 review).
    - A change never starts or stops a source term abruptly, which would leave a net impulse of up to |A|/ω
      that drifts a closed lossless grid and biases its coverage. An emitter that joins (added, enabled,
      bound), leaves, or has its signal edited (amplitude, frequency, phase rate, waveform, start; not its
      pose) cross-fades: the old version fades out from where it is and the new one fades in at once, both
      over the switch-on's half-cosine. A transient joining after its start stays silent, as after Restart.
      While a fade runs (a fade-out, or a steady version's fade-in or own switch-on), further changes (a drag,
      nudges, a leave) coalesce into one pending change that starts its cross-fade once both versions have
      settled: fading out a version not yet fully in, or cutting one, leaves part of the abrupt impulse (up to
      4% and 50%). The lag is at most one ramp. A rejoin after a leave starts at once, as nothing is faded.
      Each emitter drives at most two versions, so the uniform holds 128 records and only churn through more
      than 64 emitters within one fade cuts the faintest fades. The lock-in reference follows the versions
      driving now (lead's choices, fx-0ll step 8 reviews 1-2).
    - A transient edited or removed while it plays fades out mid-play without waiting, since a chirp can
      outlast one ramp; that leaves 0.3-1.7% of its playing peak as a net impulse (lead's choice, review 2).
    - A steady emitter's join fade-in starts no earlier than the end of its own switch-on (after a Restart,
      the next whole carrier period), so the two ramps never multiply; a join within one ramp of the emitter's
      start costs up to one ramp of silence (fx-ifegk).
    - Storage: the step pass binds 6 of the 8 default storage buffers per stage (three levels, the medium, the
      mean square, the status word), with the emitters, pokes, params and slice index in uniforms; the output
      pass has its own layout with 5 (three levels, the mean square, `gridOutputs`), and the resample pass 8.
      The merged medium is three node planes in one binding (12 B per node), so a device at the default 128
      MiB binding limit takes about 11.2 million state nodes. The published outputs bind first: 16 B per node
      in one `gridOutputs` buffer, about 8.4 million published nodes across all grids at the default limits;
      desktops request the adapter maximum, where neither binds.
    - Measured (`source/test/browser/grid-wave.test.ts`): ∫u's second difference follows dt²·Re s(t)/ĝ slice
      by slice within 2e-4 of its peak through the switch-on, and so does the fade-in after Restart; after a
      pulse, burst or chirp a closed lossless grid's ∫v stays within 2e-5 of its peak, and within the 2e-3 bar
      after edits spaced past their fades, a 30-frame frequency drag and a removal. In open space at the
      default time step and 12 cells per wavelength the steady field matches `emitterSteadyField` from 4 cells
      to 3 wavelengths within 45% of a tolerance of 3% plus the diagonal lag (2π·0.0013 per wavelength), with
      a best-fit amplitude of 1.003.
- **Per-pixel walls and cubic display (fx-tzqy).**
  - A `grid-sample` program instruction reads the grid's published output from one new storage binding,
    `gridOutputs`. Every adapter's output pass writes it after that frame's slices, in queue order. The
    session owns the buffer (each grid at a word offset, grown and never shrunk) and every command rewrites
    it, after the resident input upload and before the field evaluation, since a buffer or offset may have
    moved. Each grid's block holds every output of its row in order: the value, the mean-square strength and
    the complex lock-in amplitude (interleaved), four words per node for the wave (`gridOutputPlane` in
    `model/grid-field.ts`). A `grid-sample` instruction reads one of them, and a program holds one instruction
    per object and output (`instructionKey` in `runtime/field-plan.ts`).
  - The output pass writes the previous and current state mixed by the leftover fraction of a slice
    (fx-obwle), so a slowed grid moves smoothly and picture, contours and probes read one state, exactly one
    slice behind grid time. Stepping is untouched. At the default wave slice and 6 cells per wavelength that
    lag is 21° of phase. Grid sources therefore run one slice ahead, at grid time, which is scene time plus
    one slice from Restart until the grid next freezes, so the blended picture lands on scene time (fx-9g3nm);
    the oracle compares each state at its own time. The instantaneous output then lines up with the exact view
    at scene time, within the blend's amplitude dip of up to (ω·slice)²/8 (1.7% at the default) and the bounds
    above; coverage outputs carry no dip.
  - Each component (1 or 2) is reconstructed with Catmull-Rom bicubic. Outside the extent the output is
    unavailable. To build (fx-84vzq, after fx-0ll's A/B, fx-te82v; in fx-pblzl): wave and quantum pictures use
    a prefiltered cubic B-spline, a prefilter pass turning each published plane into coefficients that every
    reader evaluates through `fp_grid`; a Look setting switches back to Catmull-Rom's faceted relief.
    Open-water slope error 0.6% vs 3.6% at 6 cells per wavelength, both about 10% next to a wall; the
    B-spline's ringing sits inside the wall, which the mask covers
    (`.scratch/ui-v2/phase-1/r42/upscale-err-results.txt`). Other grids keep Catmull-Rom.
  - A solver with a mask role (the row's `mask`, the wave's walls) makes that input an operand, evaluated per
    pixel and mapped by its role's mapping, under the branch and cycle rules of Medium and initial inputs. Its
    margin is the mapped input minus a reference. For walls (wave, fluid, quantum) the reference is the role's
    level. A row may instead name one of its own published scalar planes as its mask source: shallow water
    publishes Depth and masks where depth is below a fixed small internal threshold (not the Depth margin
    param), so dry land reads as no value with an antialiased, moving shore (fx-52ike; to build in fx-hsiwm,
    plateau meanwhile). The margin is applied after reconstruction, so cubic overshoot never smears a wall or
    a shore.
  - `grid-sample` returns the margin beside its value, separate from `valid`: a masked pixel stays valid, so
    art's slope and coverage still run there. `FpValue` (`runtime/field-wgsl.ts`) and `ArtValue`
    (`fields/field-art.wgsl`) carry it; a value combined from several operands takes the largest margin, as
    `valid` combines with `&`. Art turns the margin into coverage by the slope distance estimate field
    contours already use (`dpdxFine`, `dpdyFine`) and mixes toward the Look's no-value background by it.
    Compute readers (probes, queries, particles), which have no derivatives, treat a positive margin as no
    value where they write their results.
  - A grid output's descriptor says `evaluation: 'sampled'`. The Catmull-Rom lives inside `grid-sample`; the
    published lattice is the view's analysis lattice, reconstructed `component-bilinear` like any other
    (lead's choice, fx-0ll review of steps 1-3).
  - Art, probes, queries, particles and ribbons all read through the same program, so they agree.
  - The CPU-uploaded resident input buffer cannot carry grid state. It is written under `assertIdle`, with
    square regions of at most 1025 per side (`runtime/field-webgpu-inputs.ts`).
- **Edges and live input.**
  - Open edges absorb in a band of cells outside the visible extent: graded damping for waves, a complex
    absorbing potential for quantum. The band leaves a small reflection, which the oracle's tolerance absorbs.
    Its width is a setting (fx-nfb76) in the longest wavelength on the grid: the emitters' carriers (a chirp's
    lowest) and each drop's wavelength from its width (fx-moouu), or the packet's longest de Broglie
    wavelength for quantum. Drop wavelength comes from the drop-width param.
  - Built for the wave (fx-0ll step 7): Band width is a row param (0.5 to 4, default 1.5) and `gridBandCells`
    (`model/grid-field.ts`) sizes the band from the row's longest wavelength, so far 8 drop widths (σ) per
    drop wavelength (`waveDropWavelength`), and the bound emitters' longest carrier wavelength
    (`gridEmitterWavelength`: a chirp's lower end, a pulse's peak frequency; built in step 8). The band adds
    γ = γmax·depth² to the loss, depth 0 at the extent to 1 at the outer nodes, γmax = 25·c0 over the band's
    width; a face-mirror reflect closes it behind. `grid-sample` reads only the extent and mirrors its last
    half cell, as reflect does. New wave grids still default to reflect.
  - Measured (lead's choices, fx-0ll step 7; `.scratch/ui-v2/phase-1/fx-0ll/steps5-7/band-measurements.md`): a
    carrier at 12 cells per wavelength sends back 9e-6 of its energy at normal incidence from 1.5 wavelengths
    of band, 1.6e-4 at 30° and 5e-4 at 45° (about 2% in amplitude), against 2e-3 to 7e-3 at 1 wavelength and
    6e-2 to 9e-2 at 0.5. So 1.5 holds as the default; 2 cuts the worst case to 3e-5 for a third more band
    cells. The drop factor 8 is the smallest round one at which a drop's echo (about 2e-6) stays below that
    normal-incidence carrier's; 2π·σ sends back up to 1.4e-5. At the default drop width the band adds 54% to a
    grid's nodes; at the largest drop width (0.2) a unit extent's band holds 34× its nodes, which is allowed
    up to the device's limits (about 3.95 GB at size 2048, about 5.3 GB while changing width; an allocation
    that fails refuses the change and the old grid keeps running, fx-fttue, fx-095bc).
  - A band-width change (an emitter, frequency or drop-width edit, or the setting) resizes the cells outside
    the extent and resamples the running state in place as Expand does, never a restart; the new band starts
    at rest.
  - Drops, stirring, wipes and packet launches go through one session command,
    `grid-input {id, restart?, pokes}` (`FieldSession.gridInput`), on the FIFO chain. It applies before the
    next slices, adds no history and draws even while paused. Each solver's poke entry gives it meaning; a
    poke may carry a stir velocity, which only the fluid reads. Pointer gestures belong to fx-54n and each
    family's scenes.
- **Blow-up (fx-igbl).**
  - Each kernel ORs a sticky status word when a value's magnitude reaches 2^64, by a bitcast test on its
    exponent bits (`grid_runaway` in `fields/grid-common.wgsl`; the wave's step and drop kernels, built in
    fx-0ll step 5). Valid wave settings cannot blow up (time step below 1, the √a kick, n ≥ 1), so today only
    a drop of absurd amplitude reaches the bound. WGSL does not promise that infinity or NaN survive, and
    explicit schemes pass through large finite values first, so the finite bound fires earlier and on defined
    arithmetic. Steps never wait to reject before the swap, because that waits on the GPU (fx-3ol).
  - After a frame's slices, the adapter copies the word to staging when no read is in flight and maps it
    without waiting, like control reads.
  - On a nonzero word the adapter stops stepping (no slices, nothing owed, grid time frozen; drops and the
    output pass still run), and the session emits `grid-halted {id}`. The controller keeps the halted ids
    (`haltedGrids`, cleared by Restart, by a scene load and when the grid is removed) and shows a notice per
    halted grid of the shown branch in the alerts, with Restart (`app/grid-panel.tsx`).
  - A few frames of runaway values before the halt lands are accepted; a sample past the bound reads as no
    value (`fp_grid` in `runtime/field-wgsl.ts`). A status read issued before a Restart cannot halt the fresh
    state.
- **Restart** ([Main-page integration contract](architecture.md#main-page-integration-contract): Reset
  restores the baseline, Restart reinitializes the current settings). Restart rebuilds a grid's state from the
  current document (initial inputs and params), so the fx-igbl walk keeps a lowered forcing. It zeroes the
  owed slices, sets grid time to scene time plus one slice so emitters stay in phase with the exact view
  (fx-9g3nm), fades the emitters in (fx-zm8vy), and clears the halt and status, through
  `grid-input {restart}`. A pulse that already fired does not fire again. Restart is never a history entry;
  the blow-up notice and the grid's panel offer it. The tool strip's Reset keeps its baseline meaning, and a
  scene replacement recreates every grid.
- **Undo (fx-5xpe).**
  - Edits to grid fields, bindings, medium objects and emitters are document edits with history. Running state
    is never in history, so edits, Undo and Redo leave the waves running.
  - Only Restart restarts a grid. Moving a grid's frame keeps its running state in the world: the state stays
    fixed in the parent frame against world-fixed walls and media, so moving the grid alone shifts it by whole
    cells (the new strip starts empty) and moving a group holding the grid and its walls carries everything
    (fx-qw7zm). A size or extent edit (Refine or Expand, [scene clock](architecture.md#scene-clock)) therefore
    resamples the running state onto the new nodes: bilinear per buffer, with Expand padding at rest. The
    slice is resized.
  - Built (fx-0ll step 6): one resample pass in the adapter serves Refine, Expand, band changes and frame
    moves. Each new node takes its own position in the parent frame; inside the old extent (to half a cell
    past its end nodes, taps beyond them by the edge rule) it is bilinear between the old nodes, elsewhere (a
    new strip, the band) it starts at rest, and a frame move is an exact whole-cell copy. The second level is
    rescaled to the new slice (Fixed slices above). Medium buffers are reallocated empty and the next medium
    pass refills them. The device limits for the new nodes are checked in planning (`checkGridLimits`), so a
    refused edit leaves the grid running.
  - An edit to an initial input acts at the next restart.
- **Recipes and scenes.**
  - Saved: the grid object with its bindings, the medium objects (Paint samples included) and the emitters,
    which is the authored setup.
  - Live and never saved: state, owed slices, grid time, halt and pokes.
  - Reopening starts from the initial state. The format stays version 2, since a new kind is additive;
    `copyObject` and `validateFieldDocument` gain the grid branch.
  - Scenes are field-native presets in `model/field-scenes.ts`.
  - Context loss loses grid state; Restart is the way back.
  - Built (fx-0ll step 9): `gridScene` in `model/field-scenes.ts` builds a wave-grid scene: the grid (open
    edges, so only walls reflect), its medium groups and its emitter group as siblings under an
    organization-only Living, the view on the grid's wave or mean-square output. fx-dshrp's floor plans reuse
    it. A plane front is a line of 25 steady emitters half a wavelength apart across the extent, since the
    wave row has no plane-wave role.
    - Double slit in a wall (`grid-double-slit`): a union of three boxes bound as walls at level 0 (a wall is
      the boxes' inside), with two slits a wavelength wide and four apart.
    - Glass lens (`grid-glass-lens`): an Intersection of two circles bound as index. Index has no scale, so
      the group's gain 7 lifts the shape depth (peak 0.12) to an index of about 1.8 at the centre: a group's
      gain reaches a bound input through its reducer (fx-rm0ag R2, confirmed by the focus in
      `source/test/browser/grid-scenes.test.ts`, about 7 times the open front's mean-square strength).
    - Gravitational lensing (fx-oh7ph, `grid-lensing`, `createGridScene`): the Mass well source (size 0.25,
      softness 1) in a group of gain −2 bound as index, so the negative well reads as n − 1 ≈ 0.04 / d (index
      about 1.45 at the centre) and the front bends into a focus behind the mass, about 6 times the open
      front's mean-square strength at x ≈ 0.79 (browser test `grid-scenes.test.ts`). A negative group gain
      reaches Index like the glass lens's positive one. The plane front is a distant source: dragging the mass
      shifts the focal line and the bands where the paths from either side cross, unchanged; a 2D field slice
      shows caustics, not an Einstein ring, arcs or a microlensing bump (fx-yl24e). To build in fx-1dnvo: tune
      the mass position, gain and view range by a look in both browsers so the focal line and bands sit well
      inside the picture (fx-z9mxe), and add a second scene with a point source in front of the mass, where
      moving the mass off the line reshapes the caustic and a probe behind it plots the brightening as the
      mass drifts past (fx-yl24e). Rays follow with the ray view (fx-cc6pj).
    - Talbot carpet (`grid-talbot-carpet`, fx-ag43k, ruling fx-fye1u): a wall of seven box pieces bound as
      walls at level 0 leaves six slits a wavelength (0.025) wide and d = 4 wavelengths apart; 24 emitters
      0.95 wavelength apart (no side lobes) make the front. The grid is 320 nodes a side (8 cells per
      wavelength), the view on the mean-square strength. The slits' image repeats one Talbot length 2d²/λ = 32
      wavelengths behind the wall and is half a period over at half of it (`grid-scenes.test.ts`: correlation
      0.93 with the image just behind the wall, -0.44 at half the length). Six slits rather than the ruling's
      ten: a Living holds 32 leaves, and ten slits need 11 wall pieces and about 40 emitters at a wavelength
      apart.
    - Reaction-diffusion scenes (fx-qrdw9, `createReactionScene`): the grid and its medium or initial groups
      as siblings under an organization-only Living, the view on the grid's value, on a 256 grid. Heat round
      an insulator (`grid-heat-insulator`): two box strips bound as conductivity (gain −1000, so any depth
      inside reaches k = 0, largest 1), a hot cone bound as the initial temperature. Spiral from a broken
      front (`grid-barkley-spiral`): the excited strip and the recovery strip beside it, along the upper half
      only. Gray-Scott coral (`grid-gray-scott-coral`): three seed circles, feed 10.9 and kill 12.4 (Pearson's
      coral growth), wrap edges. A shape's depth is negative outside it, so initial roles clamp it.
    - Fluid scenes (fx-dom92, `createFluidScene`): the grid and its obstacle and dye-source groups as siblings
      under an organization-only Living, on a 256 grid. Flow past a cylinder (`grid-fluid-cylinder`): open
      edges at inflow 2, a circle 0.14 across bound as obstacles at level 0, five dye bars upstream bound as
      the dye source (scale 200), the view on the velocity with ribbons (the dye is the grid's other output).
      Heater in a box (`grid-fluid-heater`): a closed box seen side-on with a heater strip on the floor,
      Buoyancy 3 and Dye fade 0.4, the view on the dye.
    - The grid panel picks each role's input among the shown branch's objects that `gridBindingRule`
      (`model/field-document.ts`, the rule `validateGridBindings` applies, read over the whole document)
      allows, with the role's mapping values (Walls level, Loss scale), and the lock-in reference from the
      bound group's steady emitters that are enabled with every ancestor, the ones the runtime drives (unset:
      the strongest; a disabled, unsteady or gone reference reads as the strongest standing in).
- **Shallow water, built (fx-no0gn).** `runtime/grid-solvers/shallow-water.ts`,
  `fields/grid-shallow-water.wgsl`.
  - State per node: depth, the signed fluxes across the west and south faces, and the bed height the step saw
    (the output pass cannot read the medium). A slice forms each face's flux from the old depths with the
    upwind depth, caps each cell's outflow at its depth, then moves the depth; each cell recomputes its
    neighbours' caps, since a slice is one pass, and the reflect box's outer faces carry nothing. No advection
    term. Gravity is `waterGravity` = 1 (a wave runs at sqrt(g·h): 0.1 deep crosses a unit tank in about 3 s).
  - The ground role maps its input to a bed height scale · (input − level), floored at −deepest (mapping
    params Level, Scale, Deepest); the plane stores bed + deepest so an unbound or valueless node is the flat
    bed at −deepest. Params: Sea level (the initial water, in the ground's datum), Depth margin and Drop
    width. The slice is the time step (default 0.8) of 1/√2 · h / sqrt(g·H), H the sea over the deepest bed
    plus the margin. Edges reflect or wrap (open to build if a scene needs it). The published value is the
    surface, bed plus depth, in the ground's datum; dry land publishes its ground.
  - Scenes: Waves round a low island, Waves on a beach; nothing disturbs the water at load, so an orbiting
    shape in the ground is the wave maker (drops need fx-54n's gestures; a dam break needs an initial-surface
    role).
  - Dry land is not masked yet: dry land publishes its ground and shows as a plateau (run-up still draws)
    until fx-hsiwm builds the Depth mask source ruled by fx-52ike (Per-pixel walls above).
- **Walking skeleton (fx-0ll), one path end to end:**
  1. A wave scene loads: a grid object, a wall group and an emitter group as siblings in an organization-only
     Living branch (Living, not Painted, until fx-2rq).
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

- **Settled points (rulings of 2026-11-08).**
  - Analytic complex waves stay, renamed Ideal plane wave and Ideal ring wave (no decay) (fx-y92hq). The
    editor shows the names; the saved values stay `complex-wave` with `plane` or `radial`.
  - Open-space scenes (fx-co0xb, `model/field-scenes.ts`): Wi-Fi has a router alone, which opens its exact
    view beside a wave grid it drives (fx-emyyq), and two routers whose density shows the dead spots; Wave
    patterns has a pulse, burst and chirp, two slits, a grating, beam steering (eight antennas half a
    wavelength apart whose phase rates step by 0.25 rad/s) and a Chladni mode (a 3,5 plate mode from eight
    Ideal plane waves). Without walls a slit is its own coherent emitter, as a slit narrower than the
    wavelength radiates; slits cut in a wall are the wave grid's Double slit in a wall (fx-0ll step 9).
  - Coverage: the wave grid outputs mean-square strength, 2·mean(u²), equal to |A|² under the shared
    calibration, for every waveform, and an instant lock-in amplitude from u and v (two-sample phasor, no time
    constant) at a reference setting picked from the steady emitters, default the strongest; with none the
    output holds sqrt(mean-square), so |A|² stays the mean-square strength (fx-i3f9i, fx-84eip), and a phase
    view shows a 'no steady reference' reason instead of a flat zero phase (fx-bya7i; to build). The reference
    is stored on the grid object as an emitter reference in the bound `emitters` group, saved with it, so a
    frequency edit follows the emitter; unset, gone or no longer steady, it falls back to the strongest
    (lead's choice, fx-zz3lm).
    - The mean is a running mean (EMA) of 2u², kept in an accumulator buffer and updated every slice in grid
      time, so Speed does not change what it samples. It shimmers 8.1% at a 1-period window and 1.7% at 5
      (research-exact-view.md item 5), so its window is about 5 periods or longer. The window is a grid
      setting saved with the grid, and presets carry its default (fx-sbh5s).
    - Built (fx-0ll step 8): the window is the wave row's Averaging time param, the EMA's time constant in
      scene seconds (0.05 to 60, default 2, six periods of the scenes' 3.1 Hz carrier; lead's choice), updated
      in the step kernel. Measured at a 5-period window: 1.6% shimmer (half the peak-to-peak over the mean, as
      1/(2ωτ) predicts), the strength within 1.2% of |A|².
    - Built (fx-0ll step 8): the lock-in reference is the grid's optional `reference` emitter id, neither
      refused nor cascaded when it dangles. The lock-in demodulates on the reference's own clock, time since
      its start wrapped by its period on the host, so A is the static phasor (i/4c0²)·H0(kr)·A_e, matched
      within 56% of the oracle's tolerance after a Restart fade-in. The grid panel picks it (fx-0ll step 9).
    - The lock-in solves Re Z = u and Re(Z·(1 − e^(iω·slice))/slice) = v for Z, then A = Z·e^(iωt). It is
      exact for the discrete steady state because kick-drift makes v the backward difference of u. The output
      pass demodulates each held state at its own slice time and then blends the two amplitudes (fx-obwle);
      blending u and v first would ripple by about (ω·slice)²/8, 1.7% at the default slice and 6 cells per
      wavelength. A test on unrelated random levels holds the published amplitude to the per-state blend
      (`grid-wave.test.ts`).
  - Exact view for every waveform: the time integral u = (1/2πc0²)∫s(t − (r_eff/c0)coshθ)dθ on the emitter's
    complex signal, with the same softened radius (a pulse's r_s uses the shortest emitted wavelength Detail
    uses), handed over per pixel to the steady formula once t − r_eff/c0 exceeds a 2.5-period half-cosine
    switch-on plus 2 periods, without the grid's footprint gain, which the grid divides out (fx-mhwqy). Since
    an emitter's field depends only on distance, it is evaluated on a 1D table over distance whose spacing is
    a tunable Detail of points per shortest emitted wavelength (1 to 32, default 16, independent of Grid size)
    and upscaled by 4-tap Catmull-Rom inside the emitter's own program instruction, with no new reconstruction
    kind; below 8 it reads as approximate (fx-raoqd). To build: pulse, burst and chirp skip the exact-in-time
    computation once the wave has passed (wake cutoff, fx-pfj87). Built (fx-p72hv, ruling fx-tp53o): a moving
    emitter's exact view reads each point's wave from where the emitter was when it sent it, so it shows
    Doppler (below).
    - Built (fx-7hp9i, ruling fx-l6hqb, replacing fx-co0xb's 2D lattice and its 2 million node cap, per-point
      fallback and device-limit risk): each emitter's table is two words per node in the session's
      `gridOutputs`, after the grids' published values, filled every command before the field evaluation with
      the exact view at r = (first + k)·h (`emitterTable` in `model/emitter.ts`, filled by
      `runtime/emitter-table.ts`) and read by `fp_emitter` (`runtime/field-wgsl.ts`) with one distance and
      four taps. It covers the distances from the emitter to the views' span, clipped to the front; a steady
      emitter's table starts at its hand-over and is omitted once the whole view is past it. Points past the
      hand-over take the steady formula directly. Points within 8 spacings of the emitter take the exact view
      directly: the softening radius (0.17·Detail spacings) bends the field faster than Catmull-Rom follows
      (0.3% at Detail 16), and r_s plus two taps stays inside 8 spacings up to Detail 32. So do points past
      the table (beyond the front, zero at once). Outside 8 spacings the table stays within 2e-3 of the
      field's peak in view at Detail 16 and 32 (`emitter.test.ts`; worst 1.4e-3, near an early front). A table
      grows with reach, not area (at Detail 32 in a 40-unit window, 9,000 to 15,000 nodes, at most 120 kB), so
      it needs no budget: at Detail 32 on Pulse, burst and chirp with 1024 view samples, update plus draw went
      from 91-95 ms (lattice over its cap, per point) to about 2 ms in Chromium
      (`.scratch/ui-v2/phase-1/wave-r38/fx-7hp9i/frame-before.kept.log`, `frame-after.log`).
    - Built (fx-p72hv, ruling fx-tp53o): Doppler. The session records each emitter's world position (a 60 s
      ring, the scrub window): a play advance drops poses at or after the new time, then appends the current
      one once 1/60 scene s has passed since the last kept pose; a seek neither records nor drops; Restart
      time, a Loop lap and a replacement start the ring over; an edit shifts the ring of every emitter it
      moved in the world (a drag, a group drag), the exact view's retroactive rule for edits
      (`runtime/emitter-history.ts`). Each plan takes the current pose (age 0) and the recorded poses back
      until the farthest corner of the views is within the front, plus one more. An emitter whose window stays
      within 1e-3 shortest wavelengths of its current pose is still, whatever its Motion, and keeps its
      distance table; any other has no table and its poses (age, x, y) go to `gridOutputs` after the tables at
      a runtime offset, with two fixed payload words (offset, poses), so `fieldParams` keeps its length and
      the shader does not recompile as the window grows or the camera pans. `fp_emitter` binary-searches the
      poses for the retarded age, takes the segment's exact root, and reads the still field at the mapped
      distance R' = (R − d·v/c0)/(1 − M²) and time τ + R'/c0, over √(1 − M²) (`emitter_doppler` in
      `fields/emitter.wgsl`; twin `emitterDopplerField` in `model/emitter.ts`). That is exact for uniform
      motion and every waveform: against the exact retarded Green's integral, a straight path to 0.8 c0 is
      within 2e-4 and an orbit to 0.5 c0 within 5e-3 (`emitter-doppler.test.ts`); the ruling's simpler
      emitterField(R, t)/√(1 − n·v/c0) errs 0.5 to 0.9%. A segment at or above c0 uses v = 0, and a root older
      than the poses holds the emitter still there. Cost: a moving pulse reads the time integral per point
      (17-72 ms per 4K frame until fx-aff7k). The grid's medium pass (an emitter read inside a grid solver)
      does not take the path and reads the emitter about its current pose.
    - Above the wave speed this view cannot show a shock wave: while a stretch of a shown emitter's window
      moves at or above c0 (drift caps at 1.2 c0; orbits and throws pass it), the session's output carries a
      note that the Look row's reason line shows when the Look has no reason of its own. What the view draws
      meanwhile is fx-62abd's ruling; until it is ruled, it keeps the single-root picture and points to the
      wave grid.
    - Table nodes sit at whole multiples of the spacing in distance from the emitter.
    - Detail also sets the time integral's samples: Detail midpoint samples per shortest emitted period of the
      signal window the integral covers. That window is at most the signal's length, and for a steady emitter
      the ramp plus 2 periods before the hand-over. At r = 2, 16 meets the counts measured for 1e-3 error
      (`.scratch/ui-v2/phase-1/r25/research/quad.mjs`: 48 for a 3-cycle burst, 128 for 10 cycles, 32 for a
      steady emitter before the hand-over). Near the emitter it falls short: at r = 0.5 a 10-cycle burst needs
      192 against 160, so the time error there is likely a little above 1e-3 (not measured), still invisible.
      Measured (fx-co0xb, `source/test/emitter.test.ts`, worst over the signal against a converged integral,
      at 2 and 8 shortest wavelengths): burst 1.1e-3 at Detail 8 and 3.4e-4 at 16, chirp 2e-4 and 5e-5, Ricker
      pulse 4e-10 and 1e-10.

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
  - <a id="shape-fields"></a>Rulings of 2026-11-08 (fx-evz; foundation built in fx-ozvmh, below). Shapes
    output true distances in a new `world` unit, zero on the outline and positive inside, named signed depth
    (fx-zajmw, fx-wnf). Distance outputs label with three decimals. A lone circle, box or capsule moved,
    rotated or uniformly scaled is exact; anything combined, blended, warped or non-uniformly scaled is
    approximate, shown in the probe and colour-bar title. Warp shifts the sampling position by a world-unit
    displacement.
  - Distance groups have their own menu: Union, Intersection and Cut (the later children cut from the first),
    each with a blend width in world units, 0 hard (fx-uvyuu). The width is the reach: the outline rounds only
    where it lies within the width of the other shape, a fillet of that radius at a right angle with the
    circular profile (fx-i878g). Each group picks a cubic (default) or circular profile (fx-3unbd).
  - A distance child can be read as influence through the child-output selection, with the silhouette falloff
    1/(1+exp(−depth/softness)) and per-source Softness, outline at 0.5; raw mixing stays rejected and nothing
    converts back (fx-3wrzr).
  - Built (fx-ozvmh, slices 1-3 of the fx-evz design): `fields/shape-field.wgsl` and its twin `shape-field.ts`
    hold the primitives restored from 3bbe2c4^ sign-flipped, and the kernel with h = max(w − |a−b|, 0)/w
    (cubic min − w·h³/6, circular min − w·(1 + h − √(1 − h(h−2)))/2, width 0 hard), shared with fx-7jh. A
    shape is a scalar leaf with producer `{kind: 'shape', shape, aspect}` (no aspect on a circle; box
    half-extents size × (aspect, 1); the capsule is the stadium inscribed in that box, so aspect < 1 stands it
    upright). Its output is `value` in `world`: the local distance times the composed frame size. A shape
    group is a scalar aggregate with `units: 'world'`, method `union | intersection | cut`, folded left in
    child order, and a `blend: {width, profile}` that is required on those methods and refused on the rest
    (`validateScalarReduction`, which the document, the plan and edits share). Width is a parameter word;
    method and profile are code. A shape group that contains no shape (empty, or a Cut without its first
    child) drops out of its parent's operands; a view of it alone reads no valid samples. Contributions treat
    the methods as non-linear: Union marks the deepest shape, Intersection the shallowest, Cut none. World
    values label with three decimals. Scene "Smooth union" (Shape fields) shows a blended pair and a separate
    box with Auto rule zero. Sources offers Circle, Box and Capsule, Add shape group, Aspect, and a Group row
    for any selected scalar group (Combine by unit, Blend width and Profile on shape methods, group Strength
    and Offset), each with Undo coalesced per focus.
  - Open on fx-evz: as-influence reading and Softness, so shapes cannot yet enter influence groups (shape adds
    are disabled there, and influence adds inside shape groups); exactness labels; warp; offset rings on world
    outputs; the D3 scenes. Source colours report shapes as unattributed until as-influence lands.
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
