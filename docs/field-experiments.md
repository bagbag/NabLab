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
  - Wire and magnetic dipole sources (fx-vcui), exact rather than gridded: the flux function, softened at the
    source centre so it stays finite, whose contours are the field lines.
- **Gravity (fx-aity3; well, Gravity, Coulomb, merging and collisions built in fx-r9c).** A scene group built
  from parts, like Waves: a mass well source, a Gravity motion and falling ribbons.
  - The well is 3D Newtonian with the inverse-square pull, spline-softened to the source's softness radius and
    exactly Newtonian outside it (fx-9cfd8, replacing Plummer); Gravity works on any source, mass the size of
    its strength, replacing Collapse (fx-hco7y); Coulomb is the same pair-force motion, pushing and pulling by
    the sign of strength (fx-8wnfv).
  - Masses step in fixed slices on the scene clock with leapfrog (to build: time-symmetric substeps on close
    passes, fx-p70uk; the rate a Quality setting, fx-5qsqi; see architecture.md#scene-clock), without the speed cap, damping a setting
    defaulting to none. Merges keep momentum at the centre of mass, the larger source surviving; they are
    running state that Reset and scene load undo, never saved or in Undo (fx-2boih). Every merge, under any
    law, adds strength by sign, and a zero result is removed until Reset (fx-ab4g8, fx-79zny).
  - Motion settings: collision off, bounce or merge (fx-80s96); release Stop, Throw (default) or Slingshot
    (fx-oi6xf); a velocity arrow sets the starting velocity, saved with the scene (fx-b4e7k). Both built in
    fx-8p79r, below.
  - Built (fx-r9c): G = 0.02 in world units (`gravityConstant`; a strength-1 mass holds a radius-0.25 circular
    orbit at about 5.5 s a turn), shared by the Mass well formula and the pull, so the well draws -G·m/d and
    Fall ribbons at strength 1 feel the masses' pull (fx-pj263). The well's coordinates are in source sizes,
    so the plan scales its value (not its offset) by 1/size. Masses step in 240 slices per scene second (the
    default of the Quality slice rate, fx-5qsqi),
    counted from the scene time so frame splits never change a path; the pull uses the group's world size, so
    a scaled group keeps world-unit orbits. Only scalar sources have mass; groups and other kinds move as test
    particles and never collide. The core (softness × size) is also the contact radius. Collision defaults to
    off; a pair collides only when both move by Gravity or Coulomb and their collision settings agree; bounce
    uses the Restitution setting (default 1). Damping is a setting from 0 to 2 per second. Coulomb Strength (0
    to 3, default 1; to build: one Force strength shared by Gravity and Coulomb, fx-kkl65) scales the push; at 1 the push is the signed mass well's drawn slope, as fx-8wnfv's
    point-charge premise needs. Merges live in the running poses (absorbed strength, removed); the program
    builder drops a removed object out like a disabled one (so product, min, mean, max and shape groups stay
    right, at one recompile per merge), and markers and ribbon seeds skip it with its subtree; editing
    Strength mid-run still adds on top. Saved Collapse opens as Gravity with clump damping (`clumpDamping`,
    0.15) and collision off, settings saved before take the new defaults, and Holes' cutouts use the same
    (lead's choice, fx-r9c). Both also take the clump softness (`clumpSoftness`) for blob members (the
    migrated object, or a migrated group's children): softness 1, so the core is the blob's size. A blob draws
    without softness, so the picture is unchanged; at the default 0.12 the pinpoint cores slingshot the
    symmetric infall apart (spread 0.4-0.7 world for 30 s) instead of clumping. That fling is the coarse slices'
    energy gain on close passes, which substeps fix (fx-p70uk); the clump softness is retuned after them, with
    the four scenes that go still (fx-lvbqy). A damped bounce also gains energy today (bug fx-xctf5). Other kinds keep their
    softness, since it shapes what they draw; blobs in nested sub-groups keep theirs too and may scatter until
    Softness is raised. The gravity scenes are fx-ism2l.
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
    every motion setting it lets the members it affects continue under the new setting (fx-9khvq; to build,
    today they restart per fx-wn5 D3). Choices where the rulings left gaps:
    the 100 ms window, the 2/s gain, 3 s of aim, the 1 s arrow scale and rim, holding during the drag (the
    premise that a drag zeroed velocity was a misread: the zeroed actor only validated geometry, and a dragged
    mass kept flying).
  - Falling ribbons stay general and are the test particles (fx-dus9t); Follow's fall is built (fx-pj263,
    [ribbons](architecture.md#ribbons)), ribbons starting at rest. The physical Solar system replaces the
    drawing (fx-0vxf2); six scenes and a sandbox ship (fx-7cwoq).
- **Blow-up (fx-igbl).** A per-cell exponent test in each step flags runaway values through a small async
  readback; the grid pauses and offers Restart.
- **Undo (fx-5xpe).** Undo covers medium painting, emitters and grid parameters. Running state (drops,
  stirring, wipes) is live; only Restart restarts it.
- **Time.** Grids step in their own fixed slices on the one scene clock
  ([scene clock](architecture.md#scene-clock)).

### <a id="grid-foundation"></a>Grid foundation (design fx-zz3lm; fx-0ll steps 1-8 built: grid kind, wave adapter, grid-sample, medium and walls, blow-up halt, resampling, open edges, emitters and coverage)

The foundation chiefly adds one object kind, one session adapter and one program instruction, plus the
`grid-input` command and `grid-halted` event, the `gridOutputs` binding, bound program entries and the
`emitter` producer kind. Each solver is a WGSL file plus a small record, chosen by a switch on its solver
value. There is no registry, plugin or general framework.

- **Grid object (document).** The tree gains a `kind: 'grid'` node beside `vector-field` and `complex-field`,
  so ids, Enabled, history, recipes and references work as they do for every object. Its payload:
  - `solver`: wave, quantum, shallow-water, heat, barkley, gray-scott, smoothlife or fluid. It is fixed for
    the object's life; a different solver is a different object. Heat, Barkley and Gray–Scott are three
    solvers because their roles, outputs and limits differ.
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

  | Solver                    | Published outputs                                                                  |
  | ------------------------- | ---------------------------------------------------------------------------------- |
  | Wave                      | scalar `value` (u), plus scalar mean-square strength and complex lock-in amplitude |
  | Quantum                   | complex `amplitude` ψ, so the existing density and phase views apply               |
  | Shallow water             | scalar `value` (surface)                                                           |
  | Heat, Barkley, Gray–Scott | scalar `value`: T, u and V                                                         |
  | SmoothLife                | scalar `value`                                                                     |
  | Fluid                     | vector `velocity`, which is a Flow ribbons follow, and scalar `value` (dye)        |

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
  - entries for init, poke and output.

  A new solver adds three entries: its row in `model/grid-field.ts`, its case in the solver switch in
  `runtime/grid-webgpu.ts`, and its scenes in `model/field-scenes.ts`. `fields/grid-common.wgsl` holds what
  several solvers share: indexing and edge sampling, the 4th-order Laplacian with its wall closure (wave,
  quantum), the runaway flag, wall nodes and the open-edge band. Heat, Barkley and Gray–Scott are the one
  exception to one file per solver: their records sit in `runtime/grid-solvers/reaction-diffusion.ts` and
  their kernels in `fields/grid-reaction-diffusion.wgsl`, where the harmonic face mean (heat only) also lives.
  The proofs' kernels (`.scratch/explorer/webgpu-kernels/stateful/`, `smoothlife/`) port into this layout.
  Their reject-before-swap sequence does not port (see Blow-up below).

- **Fixed slices on the scene clock (fx-yino).** The slice comes only from authored values: the solver's limit
  for its params, its size and the clamps of its input mappings. It never comes from observed field values,
  which would need a readback, and so a moving medium stays legal. The slice changes only when an edit changes
  those values.
  - Each mapping declares a clamp, so stability holds at the extreme the medium can reach: the largest
    conductivity for heat, both ends of the potential's range for quantum, and for water the deepest water
    plus a margin for drops and run-up. Visscher's quantum step is stable only while |slice·E/ħ| ≤ 2, so a
    deep well (V_min ≥ −2ħ/slice) bounds the slice as a high barrier does (K_max + V_max ≤ 2ħ/slice).
  - The wave slice is set by accuracy, not stability: about 0.35·h/c0. At 6 cells per wavelength, kick-drift
    with the 4th-order Laplacian misses the phase speed by 1.15% on the axis and 1.63% on the diagonal at the
    stability limit 0.612·h/c0. At 0.35 it misses by −0.05% and 0.41%
    (`.scratch/ui-v2/phase-1/r18/fx-zz3lm/dispersion.mjs`, the exact dispersion relation). The diagonal still
    lags about 0.12 wavelength after 30 wavelengths, so the oracle runs at the default time step, and its
    phase tolerance covers the comparison distance or it compares at 8 or more cells per wavelength (0.27%).
  - Time step is a setting on every grid (fx-fjnux): the slice as a fraction of the solver's stability limit
    for its clamps, 0.1 up to just under 1. Waves default to 0.57 (0.35·h over the fastest wave speed; to build:
    0.9 of the 4-4 step's limit, fx-no7ux); other
    solvers default to their designed slice. It is an authored value, so the rule above holds. Fluid and
    SmoothLife have no stability limit to take a fraction of, so their basis differs (fx-03jul): fluid's step
    is cells per step at the fastest of its authored speeds (inflow param, stir-speed cap), 0.1 to 4,
    default 0.5 (lead's choice, fx-zz3lm; the probe `physics-ideas/probes/fluid-cfl.mjs` covered 0.25 to 4),
    which stays the same under Refine; SmoothLife's is its model step (0.01 to 0.2). How its model time maps
    to scene seconds is fx-5zh6j's design.
  - Fluid pressure is solved by a set number of Jacobi iterations (fx-tj4tk), 1 to 200, default 40, each solve
    starting from the last step's pressure.
  - Time step, pressure iterations and band width save with the grid object, because they change the numbers a
    link shows (fx-twqg9), and are listed in the [Quality section](architecture.md#quality). The wave grid's
    mean-square averaging time joins them as a setting (fx-sbh5s).
  - Drop width is a solver-row param (wave, and water where it uses the band) that both the drop poke and the
    band unit read (lead's choice, fx-zz3lm, ratified in fx-dsgoa), so the band follows the saved grid (fx-moouu,
    fx-twqg9) and a gesture never resizes it. The fluid row's stir-speed param is a cap: the stir pushes at
    your drag speed up to it (fx-ptn7w; to build) and the step basis reads it, so a drag never changes the
    slice (fx-yino, fx-03jul).
  - To build (fx-rt9v7): heat convection. A signed fluid-row Buoyancy setting β adds β·dye upward before the
    pressure projection (Boussinesq, no ambient term): positive warm dye rises, negative dense dye sinks. Its
    range is bounded (up to about 4 per unit box) and the step basis reads the bound, since the buoyant speed,
    about 1.2·sqrt(β·L), is not authored (probe `.scratch/ui-v2/phase-1/round-r36/probe/buoyancy.mjs`: β 16
    reaches 5.7 cells per step). The fluid gains a dye-source input role, so a heater shape warms dye steadily.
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
    second order in γ·slice. An unweighted kick diverges at time step f once a falls below 2f² − 1, which a
    high loss reaches above f = 1/√2. So the slice stays set by c0 alone (fx-yino).
  - To build (fx-no7ux): the wave step becomes the modified-equation 4-4 scheme (Dablain), u+ = 2u − u− +
    ν²L4u + (ν⁴/12)c²L2(c²L2u), fused into the same pass with the 13-point neighbourhood loaded once: 1.82x
    fewer slices at equal or better accuracy for about today's cost per slice (1.73-1.99x net, Chromium and
    Firefox, 512-2048). Its stability limit is a Courant number ν of 0.707; the time step setting starts at 0.9 of it (ν 0.636).
    The loss weighting √a carries over, walls and index slabs stay bounded (probe wave-44-walls.mjs), the
    lock-in stays exact (v is the backward difference) and the emitter drive stays second order (0.1-0.7% of
    a fine-slice reference).
  - To build (fx-mttmb): built-in wall materials respond to frequency inside the step, so walls react to
    whatever wave reaches them (mixed bands, pulses, chirps) with no frequency read. Each carries one Debye
    pole (strength Δε, relaxation time τ) plus a constant conductivity, fitted offline to its ITU-R P.2040-3
    law over 2.4-7.1 GHz (within 0.3 dB of through-wall loss). The polarization P obeys τ·P_t + P = Δε·u,
    updated semi-implicitly (trapezoidal, since τ is about 2 slices), and adds −P_tt/ε∞ to the step: two more
    buffers per node. Inside the 4-4 step it stays bounded and within 1.2 dB at 12 cells per wavelength
    (probes `.scratch/ui-v2/phase-1/round-r36/probe/dispersive-probe.mjs`, `pole-44.mjs`). Custom keeps a typed
    index and loss with no pole.
  - A node is a wall where its mapped input exceeds the role's level. Wall nodes are pinned at 0 and a drop
    skips them. Sub-cell wall edges are a display matter (Per-pixel walls below).
  - In the 4th-order stencil (wave, quantum) a one-cell wall must block the 5-wide stencil, and the operator
    must stay symmetric so kick-drift stays stable. Where a distance-1 tap is a wall node, the distance-2 tap
    behind it reads as −u at the centre (odd image); a distance-2 wall node behind a free tap reads 0. This
    keeps 4th order up to the wall at no extra cost. Opaque quantum walls are pinned ψ = 0 wall nodes under
    the same closure, at no slice cost, and take the same wall role and smooth edge mask as wave and fluid
    walls (fx-2jdg2); barriers meant to tunnel stay finite potential under the clamp. fx-0ll checks that a
    one-cell wall blocks (a sine between two one-cell walls stays an exact mode, which also pins the odd
    image, and nothing crosses), and that 20 000 slices at time steps 0.57 and 0.99 with random data around a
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
    unavailable. A prefiltered cubic B-spline for wave, quantum and the exact view is decided by fx-0ll's A/B,
    judged on relief shading (fx-te82v): it halves slope error at 6 cells per wavelength but rings beyond
    walls (`.scratch/ui-v2/phase-1/r27/upscale-ab.mjs`).
  - A solver with a mask role (the row's `mask`, the wave's walls) makes that input an operand, evaluated per
    pixel and mapped by its role's mapping, under the branch and cycle rules of Medium and initial inputs. Its
    margin is the mapped input minus a reference. For walls (wave, fluid, quantum) the reference is the role's
    level. For water's dry land it is the reconstructed output itself: ground above the surface. The margin is
    applied after reconstruction, so cubic overshoot never smears a wall or a shore, and fx-no0gn does not
    need to edit the instruction.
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
    up to the device's limits (about 3.95 GB at size 2048, about 5.3 GB while changing width; to build
    (fx-fttue): an allocation that fails refuses the change).
  - A band-width change (an emitter, frequency or drop-width edit, or the setting) resizes the cells outside
    the extent and resamples the running state in place as Expand does, never a restart; the new band starts
    at rest.
  - Drops, stirring, wipes and packet launches go through one session command,
    `grid-input {id, restart?, pokes}` (`FieldSession.gridInput`), on the FIFO chain. It applies before the
    next slices, adds no history and draws even while paused. Each solver's poke entry gives it meaning.
    Pointer gestures belong to fx-54n and each family's scenes.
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
  - Open-space scenes (fx-co0xb, `model/field-scenes.ts`): Wi-Fi has a router alone and two routers whose
    density shows the dead spots; Wave patterns has a pulse, burst and chirp, two slits, a grating, beam
    steering (eight antennas half a wavelength apart whose phase rates step by 0.25 rad/s) and a Chladni mode
    (a 3,5 plate mode from eight Ideal plane waves). Without walls a slit is its own coherent emitter, as a
    slit narrower than the wavelength radiates; slits cut in a wall wait for the wave grid's scenes.
  - Coverage: the wave grid outputs mean-square strength, 2·mean(u²), equal to |A|² under the shared
    calibration, for every waveform, and an instant lock-in amplitude from u and v (two-sample phasor, no time
    constant) at a reference setting picked from the steady emitters, default the strongest; with none the
    output holds sqrt(mean-square), so |A|² stays the mean-square strength (fx-i3f9i, fx-84eip), and a phase
    view shows a 'no steady reference' reason instead of a flat zero phase (fx-bya7i; to build). The reference is stored on the grid object as an emitter reference in the bound `emitters`
    group, saved with it, so a frequency edit follows the emitter; unset, gone or no longer steady, it falls
    back to the strongest (lead's choice, fx-zz3lm).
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
      within 56% of the oracle's tolerance after a Restart fade-in. No panel picks it yet: the grid panel's
      input pickers come with fx-0ll step 9.
    - The lock-in solves Re Z = u and Re(Z·(1 − e^(iω·slice))/slice) = v for Z, then A = Z·e^(iωt). It is
      exact for the discrete steady state because kick-drift makes v the backward difference of u. The output
      pass demodulates each held state at its own slice time and then blends the two amplitudes (fx-obwle);
      blending u and v first would ripple by about (ω·slice)²/8, 1.7% at the default slice and 6 cells per
      wavelength. A test on unrelated random levels holds the published amplitude to the per-state blend
      (`grid-wave.test.ts`).
  - Exact view for every waveform: the time integral u = (1/2πc0²)∫s(t − (r_eff/c0)coshθ)dθ on the emitter's
    complex signal, with the same softened radius (a pulse's r_s uses the shortest emitted wavelength Detail
    uses), handed over per pixel to the steady formula once t − r_eff/c0 exceeds a 2.5-period half-cosine
    switch-on plus 2 periods, without the grid's footprint gain, which the grid divides out (fx-mhwqy). It is
    evaluated on a lattice whose spacing is a tunable Detail of points per shortest emitted wavelength (1 to
    32, default 16, independent of Grid size, within a fixed 2 million node budget) and upscaled by component
    Catmull-Rom inside the emitter's own program instruction, as `grid-sample` does, with no new
    reconstruction kind; below 8 it reads as approximate (fx-raoqd). To build: since an emitter's field
    depends only on distance, a 1D table over distance replaces the 2D lattice and its 2 million node cap and
    per-point fallback (fx-l6hqb); pulse, burst and chirp skip the exact-in-time computation once the wave
    has passed (wake cutoff, fx-pfj87); and a moving emitter's exact view reads each point's wave from where
    the emitter was when it sent it, so it shows Doppler (fx-tp53o).
    - Built (fx-co0xb): each emitter's lattice is two words per node in the session's `gridOutputs`, after the
      grids' published values, filled every command before the field evaluation (`runtime/emitter-lattice.ts`)
      and read by `fp_emitter` (`runtime/field-wgsl.ts`). It covers the views' span clipped to the front; a
      steady emitter's lattice is omitted once the whole view is past its hand-over. Points past the hand-over
      take the steady formula directly. Points outside the lattice, and within 8 lattice spacings of the
      emitter (half a shortest wavelength at Detail 16, where Catmull-Rom misses the curving centre by about
      1%), take the time integral directly, as a grid's medium pass does. Lattices share a fixed 2 million
      node budget of their own in program order, separate from the analysis budget, so lowering the analysis
      setting never pushes an emitter onto the slower per-point path; one that does not fit evaluates per
      point. Per-point evaluation alone cost 17 to 72 ms per 4K frame for one pulse, burst or chirp at Detail
      16 (`.scratch/ui-v2/phase-1/fx-co0xb/per-pixel-cost.log`).
    - A moving emitter (Motion) evaluates at its current frame, so its whole pattern moves rigidly with it: no
      retardation and no Doppler (until fx-tp53o).
    - Lattice nodes sit at whole multiples of the spacing in world coordinates.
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
