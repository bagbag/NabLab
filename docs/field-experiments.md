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
  - **Record plate (fx-bptmh).** In a Wave grid's Objects inspector, pick Mean-square strength or Wave and a
    vacant Loss or Index role. Drag the recording aperture in the canvas. Its edges snap to the native Wave
    lattice. The action records one accepted native node rectangle and stores its normalized samples as
    ordinary Paint. The binding and object share one Undo step and save with the recipe. Existing inputs
    remain available. The Zone plate scene marks an aperture between the recording point and a reference beam.
    Once the pattern settles, record the marked strip, set Loss Scale to 84, disable Point source, and Restart
    time to replay.
- **Units (fx-ixebx, per grid by fx-j56vu).** A grid's Units preset, saved on the grid (absent is Radio, so
  Radio is never written), gives its emitters' convention; the model is unchanged and only labels and typed
  values convert. One lookup (`gridUnitsRows`, `gridUnitsOf` in `model/grid-field.ts`) holds each preset's
  length and frequency labels and the scene Hz scale:
  - Radio (the default): 1 world unit is 1 m and c0 (0.25 per second) stands for light speed, so 1 scene Hz is
    1.2 GHz; carriers show at 2.0-5.9 Hz for 2.4-7.1 GHz.
  - Sound: 1 m, c0 stands for 343 m/s, frequencies in Hz, 1 scene Hz is 1372 Hz.
  - Scaled: raw world units and scene Hz, for optics at scale.

  Emitter frequency fields, the under-resolution notice and material laws read the convention of the grid
  whose emitters input is the emitter's group or an ancestor of it (`emitterUnits`; the first in tree order);
  an unbound emitter reads Radio. The grid extent range (0.05-10, `gridExtentRange`) fits a real 10 × 6 m
  flat; the Wi-Fi floor plans are real size and open sized for the 6 GHz band (about 285 cells per metre at 12
  per wavelength, 4.9M nodes, which allocates and runs on the real GPU; a size past the device's limits is
  refused by the limit check or the out-of-memory scope, fx-fttue); size stays a setting (fx-ah8i). A grid
  whose size under-resolves its emitters (the highest emitted frequency, `gridTopFrequency`, spans fewer than
  6 cells per wavelength, `cellsPerWavelength`, fx-pm6g) shows a notice in its panel naming the size that
  reaches it (`gridNeededSize`), or that it is above the largest Size; it clears once the size is raised.

- **Resolution (fx-tzqy).** Grid size is a setting. Walls draw per pixel from the medium field with sub-cell
  coverage, and waves are cubic-interpolated for display. No adaptive grid: waves fill the domain and every
  equation would pay; sub-wavelength scenes are reached by scale.
- **Stencil (fx-pm6g).** Wave and quantum grids use a 4th-order Laplacian: about 6 cells per wavelength match
  16 with the 2nd-order one.
- **Plain air (t00cw).** The wave and radar step skips what most nodes never need. A node goes the short way
  when none of the 13 nodes it reads is a wall, it and its four neighbours have index 1, and it has no loss
  and lies inside the extent: 15 reads instead of about 34 and no damping to work out, by the same formula, so
  the waves stay the same to about 1e-5 of the strongest one (`grid-wave-plain.test.ts`). 90% of the radar's
  nodes go it. `grid-wave-plain.wgsl` marks these nodes again with every medium pass, so before the first
  slice of every frame that has one; nothing tracks what changed.
  - **To measure its gain** (AGENTS.md, Speed): `grid-radar` during a sweep first (3.1 slices a frame at 120 a
    second, most of all), then `wifi-router` and `caustics-pool` (1.7), and `grid-glass-lens` (1.5) for glass.
    The slices are the pass `grid.steps`; the marks cost time too, so compare whole frames. For the old way,
    replace `medium[3u * count + index] > 0.0` in `grid-wave.wgsl` with `false` and rebuild; the marks then
    still run.
  - **Tried and left: resting tiles.** Skipping tiles of 8 × 8 nodes in which no wave runs saves little,
    because in a plane a pulse leaves a weak wake everywhere it has been. With an error of 1/1000 of the pulse
    at most (−72 dB at the antenna), 42% of the radar's tiles run on average over a pulse and 75% at the worst
    moment, which sets the frame rate; at 1/10,000 it is 62% and 99%. The Wi-Fi router fills its flat within 4
    s, thunder needs 78%. An area twice as wide and high would need 19% and 39%, so it is worth another look
    for a much larger radar.
  - **Tried and left: several slices in one pass.** Two save about 40% of the memory traffic for 28% more
    arithmetic, four do not fit into a workgroup's 16 KB, and memory is not what limits these grids. The radar
    also has to listen after every slice.
- **Families.** All on the shared stepped grid:
  - Wave equation with speed and loss (2D Maxwell, one polarization, for wifi rooms). Design target (fx-gi0xk,
    confirmed fx-8sein 2026-11-24): one divergence-form step a·u_tt = ∇·(b∇u) with three mappings, TM (today:
    a = n², b = 1, metal pinned), TE (a = 1, b = 1/n², metal as zero-b faces) and Sound (rigid walls as zero-b
    faces, absorbers through loss), so sound walls are not pressure-release; a particle-velocity output (−b∇u)
    and the home-cinema scenes (room modes, sub placement, bass trap, floor bounce) follow (fx-pn0c2,
    fx-a1mrh).
  - Quantum wave packet (fx-8nj3): tunnelling, double slit, trap; launched packets, absorbing edges.
  - Shallow water (fx-evrb), the medium as ground: staggered signed-flux scheme, giving the true wave speed
    sqrt(g·h); the pipe model was rejected for its wrong wave speed (probes `pipe-speed.mjs`, `sw-face2.mjs`).
  - Heat diffusion (fx-uanf) on the reaction-diffusion step; conductivity between cells is the harmonic mean
    of the two cells, so insulators block heat. The planned thermostat, capacity, cooling and Flux extension
    is specified under [Heat between solids](#heat-between-solids).
  - Barkley excitable medium (fx-07qe) on the reaction-diffusion step: spirals start from a broken front, set
    by the scene or wiped live.
  - Stable Fluids (fx-2yjx), the medium as obstacles; its velocity is a Flow ribbons can follow.
  - Gas (fx-qbfee, ruling fx-9ag6c): soft spheres in a box on the grid's particle machinery
    ([particle state](field-experiments.md#grid-particles)); walls from the medium, density and velocity
    published on the nodes. SPH water (fx-jf7t1) and plasma particle-in-cell (fx-y5nzt) are further rows on
    the same code.
  - Poisson steady solve (fx-tcgex; scenes fx-gr376), built, see [Poisson solver](#poisson-solver):
    conductivity, charge and held conductors give the potential, solved by conjugate gradients preconditioned
    with an aggregation multigrid cycle, warm started each slice (fx-yhjro; plain V-cycles diverge at 100:1
    conductivity jumps and plain aggregation stalls on thin insulators). Outputs: the potential and two named
    vector outputs, Field −∇φ and Flux (conductivity times field: current in a plate, water flow in soil),
    which agree wherever no conductivity is drawn (fx-dcp2y); each is the mean of the node's face differences
    per world unit, y down.
  - Elastic waves (fx-ouwcg, ruling fx-84xyk), built, see [Elastic waves](#elastic-waves): P and S waves in a
    solid with a free surface, layered rock and a liquid core.
  - <a id="spin-models"></a>Spin models (fx-yeqkn, ruling fx-adtj8): Ising and XY, Monte Carlo rather than
    differential equations; see Spin models below.
  - Wire and magnetic dipole sources (fx-vcui), exact rather than gridded: the flux function, softened at the
    source centre so it stays finite, whose contours are the field lines. In Field lines, a dipole follows a
    native ellipse around two fixed, oppositely directed wire currents.
- **Gravity (fx-aity3; well, Gravity, Coulomb, merging and collisions built in fx-r9c).** A scene group built
  from parts, like Waves: a mass well source, a Gravity motion and falling ribbons.
  - The well is 3D Newtonian with the inverse-square pull, spline-softened to the source's softness radius and
    exactly Newtonian outside it (fx-9cfd8, replacing Plummer); Gravity works on any source, mass the size of
    its strength, replacing Collapse (fx-hco7y); Coulomb is the same pair-force motion, pushing and pulling by
    the sign of strength (fx-8wnfv).
  - Masses step in fixed slices on the scene clock with leapfrog (time-symmetric substeps on close passes,
    fx-p70uk; the rate a Quality setting, fx-5qsqi; see architecture.md#scene-clock), without the speed cap,
    damping a setting defaulting to none. Merges keep momentum at the centre of mass, the larger source
    surviving; they are running state that Reset and scene load undo, never saved or in Undo (fx-2boih).
    Merges add drawn strength by sign (fx-ab4g8). The current implementation removes a zero result until Reset
    (fx-79zny).
  - Motion settings: collision off, bounce or merge (fx-80s96); release Stop, Throw (default) or Slingshot
    (fx-oi6xf); a velocity arrow sets the starting velocity, saved with the scene (fx-b4e7k). Both built in
    fx-8p79r, below.
  - Cyclotron: with Mass left at its default, a charge circles at the radius v/(Force strength·|Bz|), whatever
    its charge strength, as the default mass equals that strength; positive ones turn clockwise.
  - Charge merging uses signed Coulomb Merge with linear damping off: after the opposite charges merge, the
    remaining positive charges continue under their mutual repulsion. Its charges, like those of the other
    charge scenes, are `charge` sources: the mass well upside down, so the picture and the Coulomb pull have
    one law. Falling wells uses Gravity Bounce with restitution 0.99 and linear damping off; its authored
    five-body trace stays within the scene frame and is still moving at 120 scene seconds. Contact restitution
    dissipates a small amount of energy on each bounce; this is not the fully elastic solver regression case
    below.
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
    Force strength (`forceStrength`, 0 to 3, default 1, shared by Gravity and Coulomb, fx-kkl65) scales the
    pair force; at 1 it is the signed mass well's drawn slope, as fx-8wnfv's point-charge premise needs, and
    the wells draw the same at any value. A save with the old `coulombStrength` key is refused. Merges live in
    the running poses (absorbed strength, removed); the program builder drops a removed object out like a
    disabled one (so product, min, mean, max and shape groups stay right, at one recompile per merge), and
    markers and ribbon seeds skip it with its subtree; editing Strength mid-run still adds on top.
    <a id="magnetic-field"></a>Magnetic field (design target, fx-wyedk and fx-lwyxy, 2026-11-24, superseding
    fx-x3ap6's object clauses): a uniform Bz is a Coulomb motion setting only; Gravity bodies are neutral and
    get none. A Coulomb body's charge is strength × Force strength and its mass an optional setting
    (absent: |strength|, so scenes without one move as before); electric and magnetic accelerations divide by
    that mass (Boris push), so heavier charges arc wider at radius m·v/(q·Bz) while E × B drift stays E/Bz for
    every body. Merges add masses and charges and keep momentum. At zero net charge, the neutral Coulomb body
    keeps its mass and centre-of-mass velocity and remains eligible for mechanical contact (fx-8yh1g). Merge
    requires the same motion law on both bodies. Gravity and Coulomb bodies can still Bounce when both use
    Bounce (fx-zt92q). Gravity bodies keep mass = strength (fx-hb74d). Holes opens playing, so its three
    cutouts gather in the fixed positive field. The cutouts use Gravity with clump damping (`clumpDamping`,
    0.15) and collision off (lead's choice, fx-r9c) and take the clump softness (`clumpSoftness`) for blob
    members (the object, or a group's children): softness 1, so the core is the blob's size. A blob draws
    without softness, so the picture is unchanged; at the default 0.12 the pinpoint cores slingshot the
    symmetric infall apart (spread 0.4-0.7 world for 30 s) instead of clumping. That fling is the coarse
    slices' energy gain on close passes, which substeps fix (fx-p70uk); the clump softness is retuned after
    them, with the four scenes that go still (fx-lvbqy). Other kinds keep their softness, since it shapes what
    they draw; blobs in nested sub-groups keep theirs too and may scatter until Softness is raised. The
    gravity scenes are fx-ism2l.
  - Built (fx-7626u): Moving Coulomb bodies exchange using each body's effective charge,
    `q = strength × Force strength`, so each pair's force is equal and opposite and scales with both charges.
    A Still source continues to contribute its authored Strength as a fixed charge; a held Coulomb body still
    contributes its effective charge. Neutral merged Coulomb survivors keep their mass, centre-of-mass
    velocity and contact behavior; Reset restores the original bodies. Merge requires matching motion laws,
    while mixed Gravity/Coulomb pairs can Bounce when both select Bounce. Cyclotron uses Force strength
    0.7071067812 and Bz 2.1213203436 to keep its previous `Force strength² = 0.5` pair-force scale and
    `Force strength × Bz = 1.5` turn rate. E × B keeps Force strength 1 and Bz 3.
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
    drawing (fx-0vxf2). The gravity scene set includes eight presets, including the sandbox (fx-7cwoq).
  - Gravity scenes (fx-ism2l; `createGravityScene` in model/field-scenes.ts): each scene is one sum group of
    mass wells (softness 1, so size is the core) under Gravity, since pair forces act only between siblings,
    drawn as potential fields, usually on Berlin with fixed symmetric bounds (wells glow blue out of a black
    zero); Tidal breakup, Slingshot and Lagrange points use Frost. Binary stars opens on its paths, with the
    potential and the Fall ribbons hidden. Stars and planets carry their skins and Fall ribbons use strength
    1. Bound orbital systems start with zero total momentum so they stay in view. Trojans and the probe are
       massless test particles. Distances and masses read well, not to scale. Built: Solar system (Sun 1,
       planets of 1e-5 to 1e-4 at 0.075 to 0.43; planets 4 to 10 times heavier crossed orbits within two
       minutes, as these spacings are tighter than the real ones), Binary stars (1 and 0.6, a = 0.26, e =
       0.4), Figure-eight (Chenciner–Montgomery at 0.3 world per unit, masses 2, core 0.5% of the figure, a
       lap in 5.2 s), Slingshot and Lagrange points (both below) and the Gravity sandbox (one Still star of 5,
       fx-44mu6; a click adds a planet of 0.1 on a round orbit, `dropPlanet` in
       `source/model/gravity-orbit.ts`, at most 12). Tidal breakup (fx-09xr9; `source/model/tide.ts`) is a
       moon of 19 bouncing pieces (0.018 in all) on a round orbit, turning with it, round a Still planet of 1.
       The drawn ring is the gravel limit R (3M/m)^(1/3) = 0.234, R the moon's radius: on the scene's own
       steps a moon let go at 0.85 of it is in lumps of under 10 pieces after 10 s and one at 1.15 keeps all
       19, for a planet of 1 and of 2 (`source/test/tide.test.ts`). Pieces do not collide with the planet and
       pass behind it. A click starts the moon there. Two galaxies adds equal-mass cores that pass close by
       and stay bound, so they meet again every 15 s or so; their motion box is 8 wide, or a wall no one sees
       would throw them back in space; the two source rings span 0.08–0.15 world units, inherit each core's
       velocity, and live 25 s across the encounter, drawn as points of light with short tails. Tests
       (`source/test/gravity-scenes.test.ts`, each over a 120 s visit on the real step): the figure-eight
       returns within 0.0074 world of its start after every lap (bound 0.02, also at 60 slices a second); the
       binary keeps its energy within 1e-4 and its separation within 0.156 to 0.364; Trojans hold 60° and the
       swinging ones stay within 38° to 85° of the planet; planets keep within 2% below and 55% above their
       starting distance; a mass of 1 thrown at 0.4 or 0.7 a second beside the sandbox star orbits without
       reaching a wall. Two galaxies (fx-qab94) follow once ribbons can be born in rings that move with each
       core (fx-a0u4b, fx-bfkm0).
  - Slingshot (`source/model/flyby.ts`): a massless probe crosses behind a planet to Jupiter's scale (mass
    0.3, 0.15 world/s for 13.07 km/s, core at Jupiter's radius) on a 4.8 s lap that keeps the exit in the
    picture. It is never bound, so the pass has a true before and after: equally far from the planet, the
    planet sees it leave at 18 km/s as it came, while in the picture 7 km/s became 26. A copy of the lap run
    ahead on the scene's own steps draws the dotted flight and the two speed curves. Pulling the probe, or the
    ring where it starts, aims the start of every lap (undoable). The Planet's speed slider keeps the approach
    the planet sees and the place of the pass, so at 0 the gain is gone. Tests: `source/test/flyby.test.ts`.
  - Lagrange points (`source/model/lagrange.ts`): the Sun and a planet at 0.3 turn about their middle, with a
    small massless body beside each of L1 to L3 and two beside each of L4 and L5. The picture is the potential
    in the planet's turning frame: the gravity group inside a sum with a wide Still sink that stands for
    -½ω²r², so L4 and L5 are its hilltops. The marks are worked out from the running bodies, and trails are
    drawn as the planet sees them. The card's Planet slider sets the mass ratio (0.2 to 20 % of the Sun,
    marked at the limit of 1/24.96), keeps the total mass, and gives every body the start that belongs to the
    new ratio. A Hand click on empty stage lets a small body go at the speed that a round there needs (at the
    five points: the planet's turn); past 12 the oldest goes. At 2 % one let go within about 4 % of the
    distance and 0.2 rad of L4 or L5 stayed for all of 40 s. Tests (`source/test/lagrange.test.ts`): the
    points match the known Earth–Moon values; a body on any mark turns with the planet at 0.2, 2 and 20 %; one
    let go 0.004 beside L4 or L5 stays within 0.12 for 120 s at 1/30 and leaves at 1/15; beside L1 to L3 it
    always leaves.
  - Rutherford scattering (fx-zyjcb, ruling fx-u8m08; `gravity-rutherford`, `createRutherfordScene`): one
    repelling nucleus at the centre (a Still mass well of strength 1 and size 0.01 under a group of gain -1,
    so the peak is G/r with a 0.01 core), viewed on its value, and a fall Look with a line birth along the
    left edge and a `beam` birth to the right at sqrt(2·S·G/r_min), r_min = 0.02 (S the fall strength, G =
    0.02: 1.41 world units a second). A ribbon turns straight back when its impact parameter is under
    r_min/2 = 0.01, a share of about 0.02/0.6 of the line; the rest bend slightly past. The scene opens with
    about 400 ribbons so single paths read (fx-ybl99, user, r44; the Layers Ribbon count changes it). Test:
    `source/test/chip/field-particles-drift.test.ts`, over 5 s with 3000 ribbons, measured 2.6% of born runs
    turned back and 88% past x = 0.6; the turned ones keep their birth energy (kinetic plus G/r) within 0.53%,
    so the fall substeps add none at the core. Try this: narrow the beam, raise the nucleus strength, or drag
    the nucleus.
  - Caustics scenes (fx-rh944, ruling fx-xiw14; `caustics-pool`, `caustics-lens`, `createCausticsScene`; layer
    in [architecture.md](architecture.md#caustics)): Sunny pool is a wave grid with four steady drips at rates
    1, 1.13, 0.91 and 1.27 (wavelength 0.12, amplitude 0.004) so the surface keeps moving and the net dances
    (floor depth 0.15, strength 0.12: at 0.3 the net washes out to white); Focusing bump
    (`source/model/water-lens.ts`) is a Gaussian hill of water, 7 cm high and 11 cm wide, over a dark tiled
    floor; a world unit is a metre. A cut through its middle, painted over the upper part of the picture to
    the same scale, shows the same Snell rays the layer draws. The number is the light on a spot 2 cm wide
    under the hill, in plain sunlight: 6 at the opening depth of 15 cm, 47 at its best near 40 cm. Try this:
    deepen the water through the focus.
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
  - `solver`: wave, quantum, shallow-water, heat, barkley, gray-scott, smoothlife, cahn-hilliard, lenia,
    fluid, gas, poisson, growth, lbm, elastic, ising, xy or crystal. It is fixed for the object's life; a
    different solver is a different object. Heat, Barkley and Gray–Scott are three solvers because their
    roles, outputs and limits differ.
  - `size` n: the resolution setting (fx-tzqy). The step is 1/n world unit (fx-5zkl).
  - `extent {width, height}`: the domain in world units, centred on the frame position. The frame keeps size
    1, rotation 0 and Still motion, so it is never animated. It shows no rotate or scale handles; it moves
    only. The running state stays fixed in the grid's parent frame (fx-qw7zm, Undo below).
  - `timeStep`: the time step setting every grid has (fx-fjnux, below), one common field rather than a row in
    each params table.
  - `edges`: open, open-air, reflect or wrap. Each solver allows a subset.
  - `params`: each solver's numeric settings (key, label, range, default).
  - `inputs`: one binding per role (below).

  The scene root keeps its identity frame and Still motion. A grid under a group has the group's frame and
  motion. Nodes sit on multiples of 1/n in the grid's parent frame, so an analysis grid of density n reads the
  solver's own values when the parent chain is unrotated and unscaled; `grid-sample` and the medium pass map
  positions through the grid's world frame. `model/grid-field.ts` is the one owner of what a solver means to
  the document: one row per solver holds its params table, its input roles with their mapping parameters and
  clamps, its outputs and its allowed edges. That row drives validation, copying, the resize rule, the panel
  rows and the recipe copy (configuration rule), as `model/flow-field.ts` does validation and copying for
  Flow. `field-document.ts` hands validation and output units to it. The model never imports runtime. Each
  solver publishes outputs from the existing selections:

  | Solver                    | Published outputs                                                                        |
  | ------------------------- | ---------------------------------------------------------------------------------------- |
  | Wave                      | scalar `value` (u), plus scalar mean-square strength and complex lock-in amplitude       |
  | Quantum                   | complex `amplitude` ψ, named scalar `hits` (the screen) and scalar `density` (average)   |
  | Shallow water             | scalar `value` (surface), named `depth` (the wet mask), `foam`, `wetness`, `velocity`    |
  | Heat, Barkley, Gray–Scott | scalar `value`: T, u and V                                                               |
  | SmoothLife                | scalar `value`                                                                           |
  | Cahn–Hilliard             | scalar `value` (composition u)                                                           |
  | Lenia                     | scalar `value` (occupancy)                                                               |
  | Fluid                     | vector `velocity`, which is a Flow ribbons follow, and scalar `value` (dye)              |
  | Gas                       | scalar `value` (particles per node) and vector `velocity`, a Flow                        |
  | Splashing water           | scalar `value` (cover), vector `velocity`, named scalars `above` and `foam`              |
  | Two liquids               | scalar `value` (oil), vector `velocity`, named scalars `depth` and `body`                |
  | Poisson                   | scalar `value` (potential) and named vectors `field` and `flux` (fx-dcp2y)               |
  | Growth                    | scalar `value` (light) and named scalars `age` and `potential`                           |
  | Elastic                   | scalar `value` (divergence of v, P), named scalar `curl` (S), `velocity`, `displacement` |
  | Ising                     | scalar `value` (spin ±1)                                                                 |
  | XY                        | complex `amplitude` e^(iθ), so the phase view shows vortices, and vector `velocity`      |

  For grid nodes the row's outputs replace the one-native-selection rule: the first output is the native one,
  used by groups without `childOutputs`. `grid-sample` carries the output it reads, so the fluid's two outputs
  are two roots of one object. A row also declares outputs of its own as
  `{ kind: 'scalar' | 'vector', output: 'named', name }` (fx-1s5qp): `outputName` (`model/field-output.ts`) is
  the one identity, the name for a named output and the fixed `output` for every other, so `gridOutputPlane`,
  `emitGrid`, units and `grid-sample` find an output by it, and a name is unique within its row and never
  `value`, `density`, `velocity` or `named` (a test over `gridSolverRows` holds this). Only a named output
  adds its name to `fieldRefKey`, so saved keys of other outputs are unchanged. A scalar takes one plane of
  the row's block and a vector two, in `outputs` order. Each appears in Preview output with the row's label
  and units; a named scalar is probe-readable, a named vector is not (as `velocity` is not).

- **State and size (session).** The execution session owns solver state (see
  [Ownership](architecture.md#ownership)). `runtime/grid-webgpu.ts` defines one adapter type that serves every
  solver through the solver switch. The session keeps one adapter per grid id in its `grids` map.
  - A replace creates them all. An edit creates one for a new or restored grid, keeps the rest, and disposes
    those whose object left the document. A created adapter starts as Restart does (grid time and emitter
    fade-in).
  - Adapters are created, with their device storage limits checked, before the update writes the GPU (the
    planning boundary in `field-session.ts`). A failed update disposes the ones it created.
  - A grid steps while it and every ancestor are enabled. A disabled grid keeps its adapter and freezes.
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
    ancestor; `GridMedium.compiled`) after creation or Restart, so a frozen grid keeps it pending. After a
    resample (Expand, a frame move) it also runs over the nodes the old extent did not cover, merged under the
    resampled ones, so new nodes start at the solver's rest state, again on the next compiled advance. The
    adapter tells `init` which run it is through a `fill` word in the params after the solver's eight floats;
    on a fill `init` writes the solver's rest state, not its start (quantum: ψ = 0, else the packet returns
    from every new node; heat, Barkley and Gray-Scott: 0, so a seed object outside the old extent does not
    reappear; water's still water over the ground is its rest either way). The state's components interleave
    per node and the resample loops over them; `pack` returns up to eleven floats after the shape (the first
    eight in the params block, the rest after the `fill` word); `planes` (default 1) sizes the accumulator at
    binding 6 to that many node planes, which the resample interpolates and Restart clears; `drive` is
    optional, absent for a solver without an emitters role.

  A new solver adds three entries: its row in `model/grid-field.ts`, its case in the solver switch in
  `runtime/grid-webgpu.ts`, and its scenes in `model/field-scenes.ts`. `fields/grid-common.wgsl` holds what
  several solvers share: indexing and edge sampling, the 4th-order Laplacian with its wall closure (wave,
  quantum), the runaway flag, wall nodes and the open-edge band. Heat, Barkley and Gray–Scott are the one
  exception to one file per solver: their records sit in `runtime/grid-solvers/reaction-diffusion.ts` and
  their kernels in `fields/grid-reaction-diffusion.wgsl`, where the harmonic face mean (heat only) also lives.
  The proofs' kernels port into this layout. Their reject-before-swap sequence does not port (see Blow-up
  below).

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
  - Measured (timing probe in `d6136a6`, forward plus inverse, median of 3 batches of 50): 512² takes 0.2 to
    0.4 ms in Chromium and 2.1 to 2.2 ms in headed Firefox; 1024² takes 1.4 to 6.1 ms and 2.1 to 6.2 ms (two
    runs on a GPU shared with other tests). Firefox's 2.1 ms at both sizes is a fixed submission overhead, not
    FFT cost.
  - A row with `powerOfTwo: true` (`model/grid-field.ts`) needs every axis's node count (extent·size) to be a
    power of two. `snapExtent(extent, size)` returns the extent with the nearest power-of-two count (nearest
    in log2, within `fftSizeRange` and the extent range). Cahn–Hilliard sets the flag and snaps on grid
    creation and Extent and Size (Refine) edits. The panel shows the accepted extent. Canonical load refuses
    either axis whose count falls outside the FFT lattice.

- **Fixed slices on the scene clock (fx-yino).** The slice comes only from authored values: the solver's limit
  for its params, its size and the clamps of its input mappings. It never comes from observed field values,
  which would need a readback, and so a moving medium stays legal. The slice changes only when an edit changes
  those values.
  - Each mapping declares a clamp, so stability holds at the extreme the medium can reach: the largest
    conductivity for heat, both ends of the potential's range for quantum, and for water the deepest water
    plus a margin for drops and run-up. The quantum complex leapfrog is stable only while |slice·E/ħ| < 1, so
    a deep well (V_min > −ħ/slice) bounds the slice as a high barrier does (K_max + V_max < ħ/slice).
  - The wave slice is set by accuracy, not stability: about 0.64·h/c0 (fx-csu7u). At 6 cells per wavelength,
    the 4-4 step (below) misses the phase speed by −0.35% on the axis and −0.03% on the diagonal at the
    default time step, 0.9 of its stability limit 0.707·h/c0; at 8 and 12 cells the worst is 0.11% and 0.02%.
    The kick-drift step it replaced, at 0.35·h/c0, missed by −0.05% and 0.41% at 6 cells, 0.26% at 8 and 0.13%
    at 12 (the exact dispersion relation; `source/test/fixtures/wave-dispersion.ts` is its test form). Smaller
    steps do not help the 4-4 step: its spatial error grows toward −0.55% at 6 cells as the slice shrinks. The
    oracle runs at the default time step.
  - Time step is a setting on every grid (fx-fjnux): the slice as a fraction of the solver's stability limit
    for its clamps, 0.1 up to just under 1. Waves default to 0.9 (0.64·h over the fastest wave speed, 0.9 of
    the 4-4 step's limit; fx-csu7u); other solvers default to their designed slice. It is an authored value,
    so the rule above holds. Fluid and SmoothLife have no stability limit to take a fraction of, so their
    basis differs (fx-03jul): fluid's step is cells per step at the fastest of its authored speeds (inflow
    param under open edges only, stir-speed cap, and the Buoyancy bound 1.2·sqrt(β·H) for the current Buoyancy
    β and the extent's height H, so a Buoyancy edit moves the slice as an Inflow edit does, built in fx-9rhkq
    per fx-fo1kk), 0.1 to 4, default 2 (longer steps blur less and cost less; the midpoint back-trace keeps
    them on curved paths), which stays the same under Refine; SmoothLife's is its model step (0.01 to 0.2,
    default 0.15), and its authored Rate (model time per scene second) maps model time to scene seconds
    (fx-5zh6j).
  - Fluid pressure is solved by one coarse correction and a set number of red-black sweeps, 1 to 100, default
    4, each solve starting from the last step's pressure.
  - Time step, pressure sweeps and band width save with the grid object, because they change the numbers a
    link shows (fx-twqg9), and are listed in the [Quality section](architecture.md#quality). The wave grid's
    mean-square averaging time joins them as a setting (fx-sbh5s).
  - Drop width is a solver-row param (wave, and water where it uses the band) that both the drop poke and the
    band unit read (lead's choice, fx-zz3lm, ratified in fx-dsgoa), so the band follows the saved grid
    (fx-moouu, fx-twqg9) and a gesture never resizes it. The fluid row's stir-speed param is a cap: the stir
    pushes at your drag speed up to it (fx-ptn7w, built in fx-dom92) and the step basis reads it, so a drag
    never changes the slice (fx-yino, fx-03jul).
  - Built (fx-rt9v7, fx-dom92): heat convection. A signed fluid-row Buoyancy setting β adds β·dye upward (−y)
    after the advection and before the pressure projection (Boussinesq, no ambient term): positive warm dye
    rises, negative dense dye sinks. Its range is −4..4. The step basis reads the current β: the buoyant
    speed, about 1.2·sqrt(|β|·H) for the extent's height H (probe: β 16 reaches 5.7 cells per step), is a pure
    function of authored values, so the slice follows a Buoyancy edit as it follows an Inflow edit (fx-fo1kk,
    fx-9rhkq); a stir-only fluid (β 0) takes its slice from Inflow, Stir speed and the vents' Speed. The
    fluid's `dyeSource` input role holds the dye inside its shape at least at min(1, scale · input), so a
    heater shape warms dye steadily. The dye is signed, 0 at rest, so cold air is below 0.
  - Owed slices are the adapter's, separate from `Scene.owedSteps`. Each advance adds seconds divided by the
    slice and takes `takeFixedSteps` whole slices (`runtime/fixed-steps.ts`). An edit that changes the slice
    (time step, Refine) rescales the owed slices so grid time stays scene time plus one new slice (owed may go
    below 0, and then no slice is taken until scene time catches up), and rescales the wave's second level,
    u_{n−1} = u_n − (dt'/dt)(u_n − u_{n−1}), so the velocity carries over. The energy carries over only to
    first order: at 6 cells per wavelength a standing mode's moves by about −10…+20% depending on its phase, a
    travelling packet's stays within 0.5%. A frame's slices go out in submits of about 10⁹ node-slices, so a
    2048 grid at Speed 100 stays clear of Windows' 2 s GPU timeout.
  - Each grid has its own continuous time, which advances only while the grid runs and freezes while it is
    disabled or halted; Restart sets it to scene time plus one slice (fx-9g3nm). A grid whose values run away
    restarts itself with a short notice, and halts for good when it does so again within 5 s. Slice k runs at
    that time t0 + k·slice, and grid sources are driven at it, so they freeze with the grid (lead's choice,
    fx-zz3lm). t0 and the slice are written once per frame, and each slice reads its index k through a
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
- **SmoothLife solver (fx-5zh6j; built).** `runtime/grid-solvers/smoothlife.ts` and
  `fields/grid-smoothlife.wgsl`. The accepted rule (Rafler 2011): occupancy f in 0..1, a disc (R/3) and
  annulus (R) filling by a direct weighted sum with one-cell rims, a sigmoid birth/death transition s, and
  f' = clamp(f + dt (2s − 1), 0, 1). The weights come from the distance in the kernel loop (no tap table); the
  host sums them for the normalization. Edges wrap only. The slice is `timeStep / rate`: the model step dt is
  the common time step (0.01 to 0.2), and Rate (0.5 to 30 model time units per scene second, default 5, so
  about 33 steps a second) is the authored mapping to scene seconds, left of the global Speed. The radius is
  in cells (4 to 8, default 6), as the rule is a lattice one (the accepted proof's), so unlike the other
  reaction-diffusion rows Refine does not keep the picture's scale: doubling Size halves the creatures' world
  size. A radius in world units would cost the fourth power of Size per slice (nodes times taps). Birth and
  death intervals are params and must increase (low < high). Role `seed` (the initial role): the clamped input
  times uniform noise at Restart, so a blob grows spots; the published output is the occupancy. A poke seeds a
  noise disc. Scene `grid-smoothlife-blobs`.
- **Lenia (fx-w9zm8).** `runtime/grid-solvers/lenia.ts` and `fields/grid-lenia.wgsl`: the original single-ring
  rule (Chan 2019), quartic shell and quartic growth with T fixed at 10, since the creatures only live at
  their own step. The radius is in world units, so Refine keeps the picture. Edges wrap; the lattice has a
  power of two nodes on each axis. The first parameters are the Orbium's (growth center 0.15, width 0.015).
  - Cost does not depend on the radius: each slice is one forward and one inverse FFT. The shell and the crowd
    disc are even, so both travel in one complex kernel, transformed only after a parameter change
    (`GridSolverRecord.fft.kernel`), and the inverse returns both convolutions.
  - Two additions are off at zero. **Crowding** lowers growth where the mean occupancy within 4.5 radii passes
    the Crowd limit; without it a collision usually fills the pool with a static maze. A lone Orbium stays
    under the limit, so its motion is the original rule's. **Wall touch** is the occupancy a wall counts as to
    nearby cells: near 0.12 gliders turn away, higher values make them split.
  - Restart scatters Creatures Orbiums by Seed; their cells are Bert Chan's (MIT, `model/lenia-creatures.ts`;
    notice in `RUNTIME-LICENSES.txt`). The `walls` role holds occupancy at 0. A poke sets one more down,
    heading along the drag.
  - Scenes (`model/creature-scenes.ts`): `grid-lenia-gliders`, and `grid-lenia-colony` with a wider growth
    that lets collisions multiply.
  - The published occupancy is blurred 1-2-1 per axis, which hides the stairs of fronts one cell wide and
    keeps the total; the state is not blurred.
- **Cahn–Hilliard (fx-6oowo).** A periodic scalar composition `u` separates into positive and negative
  domains. Each slice computes `N̂ = F[u³ − u]`, updates `û⁺ = (û − dt·k²·N̂)/(1 + dt·γ·k⁴)`, and
  inverse-transforms the result. The zero Fourier mode is invariant. The available lattice has a power of two
  from 64 through 2048 nodes on each axis. Real state rotates through the regular Grid levels. Each sized Grid
  owns its FFT and the two interleaved complex work buffers.
  - The fixed scale is 128 model lengths per world unit and the node spacing is `h = 128/Size` in model
    lengths. Refine changes `h` and leaves the world scale of the model unchanged. The interface coefficient γ
    is in squared model lengths. `timeStep` is the model step, and the scene slice is `timeStep / Rate` with
    Rate in model time units per scene second.
  - Restart starts around Mean composition with deterministic uniform noise at Noise amplitude. A bound
    Initial composition role supplies signed offsets from that mean in place of noise. On Expand, nodes
    outside the old extent start at Mean composition. A poke adds a periodic, local discrete Laplacian of a
    tapered perturbation, so it stirs a disc without changing its total composition.
  - **Slow separation** (`grid-oil-and-water`, on the Bad shelf) starts as a noisy mixture on a 256×128
    lattice over a 1×0.5 world extent. The scalar Composition output shows both phases about zero.
- **Fluid solver (fx-dom92; built).** `runtime/grid-solvers/fluid.ts` and `fields/grid-fluid.wgsl`. Stable
  Fluids on the collocated grid: semi-Lagrangian with a midpoint back-trace and bicubic taps held within the
  four nearest nodes (bilinear beside solids and the rim), central differences and a warm-started pressure
  solve. A node holds (u, v, dye, scratch) in world units per scene second (y down), so Refine and slice
  changes rescale nothing; the pressure of the last slice persists in the solver's one-plane buffer (the
  wave's mean-square slot) and the divergence waits in the newest level's scratch component.
  - A slice is the sequence `advect` (back-trace, stir, vents, dye fade, leaks, dye source, buoyancy),
    `divergence`, the coarse correction (`gather`, block sweeps, `spread`), the node sweeps, `project` and
    `boundary`. The record gained `sequence(definition)` and `entries.extra` for solvers whose slice is
    several passes; submits count passes against the node-slice budget. `groups` gives the block sweeps their
    smaller dispatch. The record's optional `start` lists entries run once after a fresh `init` and after each
    poke batch (quantum's previous level, fx-mtg5x).
  - Pressure: sweeps over nodes alone, Jacobi or red-black, barely move pressure across the grid, which leaves
    the air squeezing at large scale and changes the flow (a room 512 cells wide kept 24% of its large-scale
    divergence after 10 red-black sweeps, and its circulation ran 40% too strong). The correction over blocks
    leaves about 3%. Two rules keep it stable. Every wall face carries no flow in the divergence and in the
    pressure alike, or a closed box has no solution and its pressure drifts without end. And the warm start
    feeds each solve's error into the next, so an error mode may overshoot by at most a third: relaxation is
    1.3, the correction fades to 0 toward the outflow, in a channel the blocks line up with the outflow at any
    size, and round a wrapped seam the narrower last block counts with its true width.
  - The taps' weights take a tenth of the node-to-node alternation away each step. The central differences
    cannot see it, and without this the rows along a wall slid apart and combed the smoke.
  - Edges: reflect is a closed box (no flow through the rim, slip along it), open a channel with the inflow
    param at the left, a copied outflow with pressure 0 at the right and walls above and below, wrap periodic.
    Open edges have no absorbing band. `open-air` is the ground with air that leaves and enters at the sides
    and the top: the pressure is 0 there and the rim copies the node inside it. A back-trace that ends past
    these edges brings in air at rest with the surroundings' dye, the param Surroundings. Letting the flow
    bring its own speed back in would feed itself. Buoyancy counts from that dye and Dye fade goes to it, and
    all of the air starts with it: with no walls to lean on, still air that weighed anything would fall out at
    the sides. A leak over all of the air should take it to that same dye. The Eddy breakup param (every edge
    mode) takes that share of the air's speed per scene second, standing in for swirls that break up in the
    depth a flat flow lacks: 0.3 in open air (the campfire and the schlieren table), where a kept swirl lays a
    fire's flames flat for seconds, 0.1 in the closed rooms (0.12 in the furnished one). A Heat source input
    warms the air in it at a fixed rate, up to a dye of 2. Open air's last blocks count with their true width,
    since both sides cannot line up with the blocks. The rim takes the pressure gradient along it, or a body
    force would accelerate the wall column without bound. Obstacles are solid where the mapped input exceeds
    the level; their neighbours' pressure reads as the node's own. A solid node stores dye 0, so the
    back-trace mixes the dye of the open taps only: air beside an obstacle keeps its temperature.
  - Vents and leaks (a room's air conditioner and open window; the dye source is its radiator). Both act where
    their input is positive. `vents` relax the air toward Speed along Direction (degrees in the grid's frame,
    90 is down) and toward the Supply dye, with the stir's time constant. A vent only drives the air inside
    it, so a closed box stays solvable, and it needs open air behind it: right under an obstacle it stalls.
    Every object in the group shares the one setting, and turning an object does not turn its jet. `leaks`
    take the dye toward Outside at Rate per scene second. The sources keep the dye within −1..1; dye drops may
    leave it. Advection does not conserve the dye.
  - Params: Inflow speed, Stir speed (cap), Stir width, Buoyancy, Dye fade (per scene second, so a held source
    does not fill the box), Pressure sweeps, Surroundings (open air's dye outside the grid). Speeds are world
    units per scene second. The slice is the time step (cells) over the fastest of the inflow (open edges
    only), Stir speed, the vents' Speed and the current Buoyancy's speed, per node spacing. Dye fade is a
    scope addition the heater scene needs (lead accepted it).
  - Stir: a `GridPoke` may carry the drag's `velocity` (world units per second, y down). The solver caps it at
    Stir speed and every slice of the frame relaxes the velocity toward it by a fixed weight per slice (time
    constant 0.05 s) under a Gaussian of Stir width, so the polling rate does not change the push and it never
    exceeds the cap (the projection's answering flow can overshoot it by a few percent). The pokes uniform
    keeps the last pokes until an advance has taken slices with them, so a stir sent while no slice is due
    acts in the next ones; Restart drops it. A poke's amplitude is a drop of dye. A Hand drag in the shown air
    sends them (`stir` in `app/main-controller.ts`).
  - Measured (`source/test/chip/grid-fluid.test.ts`): 4 sweeps leave 5% of a field's divergence after two
    slices, 30 leave 2%; the test checks that a 12-cell cylinder at inflow 2 sheds (the author's probe counted
    29 sign changes of v in 7 s, 2.1 Hz, as Strouhal 0.2 predicts); a uniform dye with Buoyancy 4 leaves a
    bulk drift of 0.16 world units a second against the 2.4 a plume reaches (the collocated stencil's null
    space). Cost (M5 Pro in low power mode, Chromium): 0.66 ms a step at 683 × 384, under half of what 40
    Jacobi passes took, and 297 to 399 steps per scene second in the scenes. A vector output is turned by the
    grid's world frame in `grid-sample` (rotation and scale, as the vector leaf does); complex outputs stay as
    published.
- **Quantum solver (fx-sc6h2; built).** `runtime/grid-solvers/quantum.ts` and `fields/grid-quantum.wgsl`. ħ =
  1 and α = ħ/m is the constant `quantumHbarOverMass` (0.0025 world² per scene second), so a potential is a
  rate per scene second and a packet of wavenumber k has energy αk²/2 and speed αk. A node holds (R, I)
  interleaved; a slice is one pass, `quantum_step`, the three-level complex leapfrog ψ_{n+1} = ψ_{n−1} −
  2i·dt·H·ψ_n (Askar and Cakmak; scheme B of the flux design below, ruling fx-6q21a, fx-mtg5x) with the
  4th-order Laplacian and the shared wall closure. Every level holds the whole ψ at its own time. The
  conserved norm is Re⟨ψ_{n−1}|ψ_n⟩, not the plain norm, which ripples (the test holds the conserved one to
  1e-4 over 1e5 slices in f32 with a wall and a potential: worst drift 2.4e-7 in Chromium, 1.4e-7 in Firefox).
  The output mixes the previous and current levels by the slice blend. The previous level comes from a
  second-order start, the record's `start` passes (`quantum_start_h`, `quantum_start_previous`, third level as
  scratch), run after a fresh init and after each poke batch: ψ + i·dt·Hψ − (dt·H)²ψ/2 of the initial packet,
  which replaces the previous level, or of the batch's packets alone, added to the previous level the leapfrog
  made (the whole state's series at every poke compounded its gain, fx-p159h). A free packet's phase turn
  ψ·e^(+iE·dt) ignores the potential and left a time-reversed (−1)^n copy of the state that lives on in bound
  states instead of decaying (trap: odd-even ripple 4.3 to 4.9e-2, flat; a first-order start with H still 4e-2
  on a slab; second order 1e-5; reviewer's f64 twin). The browser test holds the ripple of a trap, from the
  init and from a poke, under 1e-3.
  - Slice: `timeStep / max(K + V_max, −V_min)` with K = (α/2)(32/3)·size² and the clamp's ends, 0 while the
    potential is unbound; time step default 0.9. Roles: `walls` (pinned ψ = 0, shared mask) and `potential`
    (clamp(scale · input, lowest, highest), the lowest ≤ 0 ≤ highest). A free packet's phase error at 6.4
    cells per wavelength is 0.84%, the stencil's (the leapfrog's own is (E·dt)²/6, about 1e-3 there).
  - Packet params: centre as fractions of the extent, density σ in world units, wavenumber (x, y). The init
    writes it at creation and Restart, and a poke adds one at the pointer with the same width and momentum.
    Walls and the potential have no initial role.
  - Open edges: a complex absorbing potential, each update (a two-slice jump) damped by e^(−Γ·dt), Γ = 12.5
    v/band · depth² at the packet's wavenumber (floored at 1/σ so a packet at rest has a band), the band 1.5
    de Broglie wavelengths by default (Band width param). 1.4e-4 of the norm is left after a packet leaves.
  - Measured (`source/test/chip/grid-quantum.test.ts`): a 9-cell barrier at 1.3 times the packet's energy (k
    100, σ 0.08, 256 cells) transmits 6.84%, identical to an f64 twin of the scheme (6.86% before the
    leapfrog); the exact rectangular-barrier transmission averaged over the packet's momenta is 7.77% (the
    lattice barrier is not exactly 9 cells wide). `tunnel.mjs` says 6.6% with the 2nd-order stencil at k 0.8
    per cell, a different ratio of barrier to energy, so it is a different experiment, not a figure to match.
  - Flux: the params `flux`, `solenoidX`, `solenoidY` put an Aharonov-Bohm branch cut into H (below,
    fx-sdgox).
  - What got through a barrier and what came back (`runtime/tunnel-gauge.ts`) is summed from the published ψ
    on either side, plus the current out of the grid's open edges since the start; before the barrier the
    current parts what comes from what returns. Shown for an upright barrier in the way of the packet. In the
    scene 8.4% get through: the strip's first cell is half as high, so more passes than the 9 full cells above
    (`source/test/tunnel-gauge.test.ts`).
  - Scenes (`quantum-tunnel`, `quantum-double-slit`, `quantum-trap`) show the phase and density view of ψ. The
    trap is a Gaussian-blob influence well, harmonic near its bottom (a shape field is linear in depth).
  - <a id="quantum-average"></a>**Average density (fx-gouyx, ruling fx-fye1u; built).** The row publishes the
    scalar `density`, "Average density": an EMA of the conserved density Re(ψ_n\*ψ_n+1) (the staggered norm
    form, which the leapfrog conserves, so a bound state's average is steady) in grid time, updated every
    slice in `quantum_step` into accumulator plane 0 (zero at walls, cleared by Restart), with weight 1 −
    e^(−dt/τ) as the wave's mean square; τ is the param `averaging`, "Averaging time" (0.05 to 60 scene
    seconds, default 10; ninth solver float, packed before the screen's column). Published after the hits
    (word 3·nodes). Scene `quantum-scars` (Stadium scars): a stadium of straight walls 0.4 long and radius
    0.25 (the walls role is a cut group, a box minus a capsule), a packet (k = 100, σ 0.05) launched straight
    down the middle, the bouncing-ball orbit, τ = 15 s, opening on the moving wave with an Average density
    view on the card; the wave spreads across the section but the average gathers in a vertical stripe with
    bounce fringes. Measured (Chromium and Firefox alike, 256 cells, time step 0.9): after 30 s the average
    along the orbit (x = 0.5) is 2.9 times the stadium's mean (0.101 against 0.0345); the EMA of a constant
    density reaches 1 − 1/e after τ and 1 at 20 τ. Tests: the scene in `source/test/chip/grid-scenes.test.ts`,
    the EMA in `source/test/chip/grid-quantum.test.ts`. A bow-tie orbit (unstable) is not launched. Saved
    quantum grids from before the param fail the exact-key check.
  - <a id="quantum-screen"></a>**Detector screen (fx-htpl1, ruling fx-4pb8p; built).** Every quantum grid has
    a screen at the param `screenX` (a fraction of the extent) and publishes the scalar `hits`. The
    accumulator (`planes: 3`: average density; hits; arrival) gets, in `quantum_step`, ∫ Re(ψ_n\*ψ_n+1) dt at
    the screen's column into the arrival plane. The adapter watches it
    (`runtime/grid-solvers/quantum-detector.ts`): armed by the initial packet, Restart and every launch, it
    copies the column's rows into a mapped buffer every 0.5 s of grid time without waiting for the map, so no
    frame blocks. Once the column's total grew by less than 1% of itself over a window it draws one row by
    inverse cumulative sampling (negative ripple left out, a seeded stream restarted by Restart) and queues a
    hit poke item: a negative width marks it, and `quantum_poke` adds a Gaussian dot of σ one cell at (screen,
    row) to the hits plane and clears the arrival plane. One launch makes one hit; with `fireRepeatedly` (0 or
    1, from 0.5 up) the hit also queues the next packet at the params' centre. `createElectronScreen` in the
    same file holds the watch, the list of hits and what the scene's buttons ask for. Hits are running state:
    they resample with the grid (a refine scales a dot's cells, not its place), survive edits and clear on
    Restart, never saved. A packet that never settles on the screen (a bound state) makes no hit. Scene
    `quantum-hits` (Double slit one particle at a time): the double slit's packet and wall with the screen at
    0.9, waiting for the first particle. One view shows both: the wave in the grid, and the hits as dots on a
    screen turned to face the user, drawn beside the detector (`app/screen-instrument.tsx`) from the adapter's
    list. No scalar sum of the wave's density and the hits is needed for that, and the wave keeps its phase
    colours. Send a particle flies one packet and makes one hit; 100 more draws 100 rows from the wave that
    arrived last, since every packet is sent the same way, and sends one first if none has arrived. After an
    edit of the grid or its wall the next wave comes first. The dots of the hits plane follow in batches while
    no packet is near the screen. Measured (Chromium and Firefox alike): 10 launches make 10 dots; 300 dots
    (2144 scene seconds at 128 cells, about 7 s a packet) correlate 0.878 with one packet's arrival density
    over 16 row bins (0.879 at time step 0.5); tests in `source/test/chip/grid-quantum.test.ts` and
    `source/test/quantum-detector.test.ts`, at the scene's default time step 0.9. Launches used to grow an
    unstable mode at 0.9 (fx-p159h: norm 7.7e2 after 50, 1.5e6 after 75, 9e10 after 100 launches 3 s apart,
    against 7.43e2 flat at 0.5): the start passes rebuilt the whole previous level by the second-order Taylor
    step at every poke batch, a gain sqrt(1 + θ⁴/4) per poke for a mode at θ = dt·E (1.08 at 0.9, 1.008 at
    0.5). Now a poke batch adds the Taylor step of its own packets to the previous level the leapfrog made
    (see the Quantum solver row above); the test holds the norm after 75 launches at 0.9 within 10% of 0.5's.
    Saved grid definitions from before the two params fail the exact-key check.
  - <a id="quantum-flux"></a>**Aharonov-Bohm flux (design fx-4vglz, ruling fx-01p4k; built fx-sdgox; scheme
    ruled by fx-6q21a: B, the complex leapfrog, for every quantum grid, flux or not; the step itself
    fx-mtg5x).** Params `flux` (flux quanta, -3 to 3, default 0, the shipped step) and `solenoidX`,
    `solenoidY` (the solenoid's centre as fractions of the extent, default the middle). The solenoid itself is
    a pinned wall disc the scene puts in the walls role (at least 3 cells of radius, so the cut's start lies
    inside it); the params only place the branch cut. The solenoid position (`solenoidX`, `solenoidY`) is
    separate from the scene's wall disc: moving the disc (Edit) leaves the cut behind at the params' place, so
    move both. The cut runs from the centre's column (state nodes, band included) to the +x edge, between rows
    j0 = floor(centre row) and j0 + 1, and the Laplacian taps that cross it carry the Peierls phase: with θ =
    2π flux, a tap that reads a node below the cut from above gets e^(+iθ) and the reverse e^(-iθ). That is
    the three crossing taps of the fourth-order stencil (j0 to j0 + 1, j0 - 1 to j0 + 1, j0 to j0 + 2, and
    their mirror images), added to `grid_laplacian` as a correction in `quantum_cut` for rows j0 - 1 to j0 + 2
    only; wall taps contribute nothing, as in the closure. `quantum_h` is the one owner of H for the step and
    both start passes (the start passes build the previous level with the same H). H stays Hermitian and its
    Gershgorin bound is the flux-free one (32/3), so the slice and the stability limit are unchanged.
    - Sign: positive flux moves the double slit's fringes by minus that many fringe periods (up the screen,
      toward -y); flux 1 returns the zero-flux pattern, and flux 0.5 shifts half a period either way.
    - Edges: open and reflect only. The row refuses wrap with a nonzero flux (`validateGridDefinition`: on a
      torus the cut would end at the seam as a second solenoid of opposite flux); wrap with flux 0 stays. The
      cut row is clamped to 3 nodes clear of both ends of the state (`quantumCut`), so the shared edge mirror
      never folds a crossing tap back on the cut; a scene's solenoid lies well inside, so the clamp only
      guards edited params; where it acts, it moves the cut away from the solenoid the params name.
    - Cost: the correction touches only four rows of nodes and returns at once at flux 0 (`quantum.flux` is
      tested first). The shared params buffer grew from 64 to 80 bytes for the three new floats (phase, cut
      column, cut row; `runtime/grid-webgpu.ts` `paramBytes`), which every grid row binds; no other row
      changed.
    - Scene: `quantum-flux-slit` (Aharonov-Bohm double slit): the double slit's wall with a disc of radius
      0.03 in the pier at (0.4, 0.5), flux 0 at first. The screen shows what arrived on each row and, with
      flux on, the last run without it as a thin line, until anything but the flux changes. A circulating ring
      scene was dropped (fx-sdgox review): the cut gauge leaves the kinetic momentum unchanged, so a packet
      circling a ring winds the same with or without flux; flux shows only as the fringe shift
      (self-interference of paths either side of the solenoid), not as a change of a single path's motion.
    - The seam: the published ψ is the cut's gauge, so it jumps by e^(iθ) across the cut, a line from the
      solenoid to the right edge in the phase view. Measured 1.5 cells either side of the cut at x = 0.75 in
      the slit scene: ψ above the cut leads ψ below by phase (cos, sin) = (1.00, 0.01) at flux 0 and (-0.02,
      1.00) at flux 0.25, so +π/2 as the convention says (at flux 0.5 the midline is a node). Where |ψ| is
      small the seam hardly shows.
    - Measured (GPU, Chromium and Firefox alike; `source/test/chip/grid-quantum.test.ts`): fringe shifts at
      256 cells, time step 0.9, 6000 slices: flux 0.25 -0.2513, -0.25 +0.2513, 0.5 0.5000, 1 0.0000 (rms
      difference of the pattern 2.4e-7); the CPU twin below gave -0.2510 and 0.5000. The leapfrog's conserved
      sum drifts 4e-7 at most over 1e5 slices at flux 0.25 (64 cells, reflecting edges, a solenoid disc and a
      potential slab; and with a wall across the cut). One slice and the previous level match an independent
      f64 CPU H with the phases to 2e-5. Scene checks in `source/test/chip/grid-scenes.test.ts`, parameter
      packing in `source/test/grid-quantum.test.ts`. An initial packet lying on the cut starts with a phase
      jump across it, the physical gauge image of the field, which is high-energy content: its odd-even ripple
      at the start is 2.5e-2 against 2e-4 without flux (not a start-pass defect: the previous level matches
      the CPU H).
    - Saved quantum grids from before the three params fail the exact-key check.
    - The design record and the twin it was ruled on:
      - A, Visscher with cut-scaled taps plus an exact per-column rotation: reproduces the Aharonov-Bohm phase
        (fringe shift error ≤ 0.001 at fluxes 0.1 to 0.9), but its norm grows without bound except at
        multiples of 1/4 (flux 0.15, n 128: 2.9e-3 to 1.6e10 over 60000 slices). A plus a uniform potential
        offset was stable in the configurations tried; unproven (needs a full flux × n × edges scan).
      - B, the complex leapfrog: keeps the norm at all fluxes tested. About 2.3 times the CPU twin's cost; the
        GPU cost is measured on the GPU (fx-mtg5x): twice the slices of Visscher's step at one pass instead of
        two, so about 2 times the GPU time per scene second on the shipped scenes (ms per scene second, 8 s
        runs, best of 5 on a shared GPU, so noisy: Chromium 11 to 13 before and 20 to 31 after; Firefox ticks
        in 13 ms steps, 13 to 26 before and 26 to 39 after). Half a millisecond a frame at 60 Hz. The double
        slit's fringe period at the detector is 30.02 rows in both browsers, the CPU twin's.
- <a id="grid-particles"></a>**Particle state in grid solvers (fx-qbfee, ruling fx-9ag6c; built).** A row
  whose state includes particles has the optional `particles` field on its `GridSolverRecord` (count, speed
  bound, the entries that run once per particle) and uses `runtime/grid-particles.ts` with
  `fields/grid-particles-common.wgsl`; the row's own kernels compose after it. Only such rows get the
  machinery as bind group 2 (pipeline layouts `[step, empty, particles]`); every other row's layouts are
  unchanged.
  - State: two buffers, since a shader stage holds 8 storage buffers in Firefox and a row's group 0 takes six
    (seven in the wave row, which alone reads the emitter records, and which has no particles), so a particle
    row's step pass binds 8: a `vec4f` pair per particle (position and velocity in node units of the grid's
    lattice, cells and cells per scene second, then a force for the row) and one `u32` buffer of tables (cell
    counts, start slots, sorted indices, the accumulators and their f32 bits; `gridParticlesWords`). The count
    is a row param (Gas: default 20 000, at most 200 000). The levels hold only what the row publishes each
    slice, so a resample may interpolate them as it does for any solver. The machinery's pipelines repeat the
    row's groups 0 and 1 in their layouts, since Firefox drops bound groups when a pipeline of another layout
    is set inside the pass.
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
  - Measured (timing probe in `d6136a6`, 1000 slices averaged, Apple GPU): sort plus the 3×3 neighbour loop
    for 100 000 particles costs 0.31 ms per slice on 256² nodes and 0.52 ms at about 6 per cell on 128² in
    Chromium (0.43 and 0.66 ms in Firefox); 20 000 particles cost 0.18 ms. The deposit adds 0.04 ms for
    100 000. The item's stop was 2 ms in Chromium. The 0.18 ms floor is the single-workgroup scan over 65k
    cells.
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
    component reversed; the position never jumps and the old acceleration is mirrored with the velocity, so a
    bounce does no work. Without that mirror a crowd at a wall cooled: the scene lost a quarter of its warmth
    in 84 s, and now holds it within 1%. A dense random start of overlapping particles warms as they part (the
    scene by 5% to 20%). The test of a hot gas (temperature 150, speed bound 1250) finds no particle through a
    one-cell wall; the bound itself guarantees a step under half a cell. The same wall rule applies to SPH and
    PIC particles.
  - Scene `grid-gas-box` (Gas through a gap): 1200 atoms behind a gate. The switch opens it, and the two
    gauges (`runtime/gas-sides.ts`: the atoms' kinetic energy and the pushes of their neighbours over the
    area) meet. Atoms are drawn by `runtime/field-atoms.ts`, slow ones blue and fast ones red. The speed
    histogram idea is not built.
- <a id="crystal"></a>**Crystal.** The row `crystal` (`runtime/grid-solvers/crystal.ts`,
  `fields/grid-crystal.wgsl`): Lennard-Jones atoms in a heat bath, on the particle machinery above. They
  freeze into a hexagonal lattice and melt and boil when heated.
  - Units: positions are in cells, everything else in reduced units (atom size σ, bond energy ε, mass 1, time
    τ = σ·sqrt(m/ε)); `atomSize` is σ in world units and `pace` is τ per scene second. The mean kinetic energy
    per atom is the temperature. The pair force cuts off at 2.5σ, so the search spans as many cells as that
    takes (a run of sorted slots per row of cells) and Refine keeps the picture. The force stops growing below
    0.8σ, so atoms pushed together by an edit spring apart.
  - Step: BAOAB Langevin, 0.005 τ at the default time step. `exchange` is the friction: how fast the atoms
    take the set temperature, and 0 leaves velocity Verlet. The noise is seeded from each atom's own state.
    The `heat` role adds to the bath's temperature inside a shape (a hot plate). A poke (Drop) melts a disc,
    which freezes again within a second in a cold crystal.
  - Outputs: `amplitude`, the neighbour order ψ6 = Σe^(6iθ)/max(n, 6), whose size is 1 in a crystal and whose
    angle tells grains apart, and `value`, the temperature. Both are smoothed over 0.5 τ for the picture and
    gathered onto the nodes once a frame (the record's `publish`).
  - Drawing: a view that shows one of these outputs draws the atoms as shaded discs over the art
    (`runtime/field-atoms.ts`, `fields/field-atoms.wgsl`), coloured by what the Field layer shows: grains by
    hue, the temperature by the Look's palette.
  - Scenes (`model/crystal-scenes.ts`): `grid-crystal-freeze` starts spread out below the freezing point
    (after cooling at once to 0.3, about 50 grains join into 5 within 40 s; cooling slowly gives no bigger
    ones); `grid-crystal-hot-plate` starts as one crystal with its left end on a hot plate. The `crystals`
    family in `model/desktop-preset-catalogue.json` holds their presets and sliders.
  - Tests: `source/test/chip/grid-crystal.test.ts` (rest distance 2^(1/6)σ, the set temperature within 5%,
    energy within 0.01 ε per atom over 10 000 slices without the bath, order in the cold and none in the
    heat).
- <a id="piston"></a>**Cylinder with a piston.** The row `piston` (`runtime/grid-solvers/piston.ts`,
  `fields/grid-piston.wgsl`) with the scene `piston-boiling` (`model/piston-scene.ts`): 800 attracting atoms
  in a glass cylinder on an optical bench. Over the heater the liquid boils and pushes the piston out; over
  the cooler the vapour turns into drops and the air outside pushes it back; a pull by hand boils the liquid
  without heat. The shader is composed after Crystal's and shares its units, random numbers and limits.
  - The numbers in the scene are those of argon (`argon` in `model/piston-scene.ts`): ε/k = 119.8 K and σ =
    0.3405 nm. The layer counts as one atom thick, so a unit of pressure, ε/σ³, is 419 bar, a volume is the
    layer's area times σ, and a unit of energy per atom is 0.996 kJ/mol. A flat layer of atoms is not real
    argon: each atom has fewer neighbours, so it boils far colder (its critical point is near 50 K, real
    argon's at 151 K). The numbers give the order of size and no more. All settings keep the model's units.
  - The pair force is cut at 2.5σ and shifted to end at zero, so that energy holds and published values apply.
    The step is 0.02 τ; 0.03 τ drifts, and so does 0.02 τ above a temperature of about 1, which only a hard
    push without heat exchange reaches.
  - Heat goes through the glass, over the whole picture at once, wherever heater or cooler stand under it; the
    scene's description says so. This is a prescribed exchange, not a wall the atoms hit. Two single walls
    failed: with only the closed end, or only the floor, at the set temperature, a push by hand heated the
    vapour to 1.0 to 1.7 and left 13% to 18% liquid, because heat reached the atoms too slowly. The glass is
    set to 0.52 (62 K) over the heater and 0.35 (42 K) over the cooler; the room is at 0.41 (49 K).
  - The glass acts only on the velocity across the piston's way. On both velocities it drags on the moving
    gas, and the piston felt 3 to 5 times the pressure. Its rate, 0.5 per τ, is set: slower, and a push by
    hand already heats the vapour.
  - The free piston (`followPiston`): the atoms' pressure works against the air's, 0.0185, and the friction of
    its rings, 0.0035, all set. It has no mass of its own: its speed follows the difference, with a limited
    acceleration and at most 0.5 σ/τ. In the hand it goes at most 0.6 σ/τ, slows from half a set pressure of
    0.12 and stops there. The chip's pressure reaches it a few frames late. For the first 90 τ it waits until
    the atoms have found their places.
  - This is a tiny, nearly weightless piece of matter. The atoms' weight, 0.003 ε/σ, is set just so high that
    the liquid lies at the bottom; drops still hang in the vapour for seconds. A larger weight would make the
    liquid's own pressure outweigh its vapour's.
  - Pressure: the virial theorem along the cylinder, summed on the chip over each advance. Pushes counted on
    the walls are noisier, and drops leaning on a side wall falsify them. It still wavers by 10% to 30%, so
    the gauge is smoothed over 0.4 s.
  - Measured with this model, from rest: a pull tears one body of about 300 atoms into pieces of about 100 or
    less in 3 s and takes the liquid from 45% to 28% of the atoms in 5 s (three starts); at 0.405 and a weight
    of 0.004 it often stayed whole. Over the heater the piston is fully out after 2.5 s with 8% liquid left;
    over the cooler it is back from 111 to 72 after 5 s. A fast pull of warm vapour gives no fog (four warm
    starts tried).
  - The chart's dashed level is a fit through the model's pressure at rest without weight at 0.36, 0.38 and
    0.40, not a published curve. A moving piston runs above it when pushed and below it when pulled. The heat
    under the chart is what went through the glass since the start.
  - Measured with this model against Midya and Das 2017 (arXiv 1609.04647, the same two-dimensional
    shifted-force model, critical point near 0.41), without weight: gas at 0.35 and density 0.03 has a
    pressure of 0.0069 (published 0.0069); at 0.385 the vapour and liquid densities are 0.057 and 0.716
    (published about 0.047 and 0.72). Evaporation takes about 1.8 ε per atom.
  - Limits: the room is close to the critical point, so the liquid's edge is ragged and small drops come and
    go; at 0.35 and below drops freeze. A drop's curved edge raises its vapour pressure, so small drops vanish
    early.
  - Drawing: `runtime/field-piston.ts` and `fields/field-piston.wgsl` draw the room, the bench and the
    cylinder, the liquid as one body from each atom's liquid share (four neighbours within 1.5σ), and the
    atoms as beads by speed, larger than they are so that a lone one is seen. The glow, the frost, the hoses
    and the window's light are only drawn. The grips, the chart and every number are
    `app/piston-instrument.tsx`; gauge and thermometer show the pressure and the atoms' own temperature.
  - Tests: `source/test/piston.test.ts` (the hand, the free piston) and `source/test/chip/grid-piston.test.ts`
    (on the chip: energy without exchange, the pressure of warm vapour by its second virial coefficient, heat
    and work of a push and a pull against the atoms' energy, liquid share, and heater and cooler). Without
    exchange the steps heat the atoms slowly, by about 0.005 ε each in 4 s.
- <a id="splashing-water"></a>**Splashing water.** The row `splash` (`runtime/grid-solvers/splash.ts`,
  `fields/grid-splash.wgsl`): water in a vertical cut, with a surface that breaks and joins. World units and
  scene seconds; y points down.
  - Method: particles carry the water (four to a full cell) and its velocity on a staggered grid, affine
    particle-in-cell ([Jiang et al. 2015](https://doi.org/10.1145/2766996)) with the share `splash` of FLIP
    ([Zhu and Bridson 2005](https://doi.org/10.1145/1073204.1073298)). A slice is 1/120 s. The pressure is the
    Poisson solver's multigrid-preconditioned conjugate gradient, warm-started, 2 iterations; the row supplies
    the held nodes, faces and source that `fields/poisson-solve.wgsl` asks for. Air is held at pressure 0,
    placed at the surface's height inside its cell. The source also pushes overfull cells apart, which is what
    keeps the volume.
  - Walls are the medium's signed depth, so faces are partly open and a slope is smooth. A particle moves in
    steps of half a cell and is put out of any wall. A dragged wall pushes at the speed its margin changes. A
    wall that comes within four cells of a closed edge reaches into it; otherwise water is pressed into the
    film between a crate and its floor. A wall thinner than what it moves in one frame lets water through:
    keep dragged objects thick.
  - The `ball` role (kind `body`, no medium role) binds a disc that the grid moves: gravity, the lift of the
    water it displaces (read from the density around its rim), drag towards that water's velocity, and bounces
    off walls and closed edges, at a fifth of water's density. The water sees it as one more moving wall. Its
    state stays on the GPU and steps with the slices; the page reads it back without waiting and moves the
    object's pose on from the last read (`runtime/grid-body.ts`), so skins and drags find it where it floats.
    A held ball follows the hand and keeps its speed when let go.
  - The tap keeps its cells at four particles: it fills what is missing and takes back what drifts together,
    so it delivers its set speed times its width.
  - Two terms are not derived: a weak drag (0.1 per second at `splash` 1, up to 1.6 at 0) for the friction a
    grid does not see, and the cling of thin sheets, which makes a spill run down a glass.
  - Dragging with the Hand drags the water along within Poke radius, at the hand's speed up to 4 cells a slice
    (set), half of what a particle may move; in the air it takes hold of nothing. It makes and removes no
    water, though an open edge takes what is flung over it. Before the Dam break's gate opens a drag moves the
    view.
  - Outputs: `value` is the cover, 1 in water with the surface at 0.5; `velocity`; `above`, the water light
    has crossed from above; `foam`. The Water drawing (`fields/field-art-water.wgsl`) reads all four.
  - Measured against Martin and Moyce's square column (1952, Phil. Trans. A 244, 312, table 1): on 26 cells a
    base the front reaches 1.89, 2.33, 3 and 3.67 bases at 1.16, 1.49, 1.95 and 2.44 against their 1.14, 1.45,
    1.93 and 2.40 (times in √(base / gravity), both clocks set where the front passes 1.44), so 1 to 3% late.
    Further out the sheet is about a cell thick there and its front is not resolved. Volume: the drawn area
    stays within 1% of the particles' once the dam scene has come to rest; a thin sheet draws about a third of
    a cell too thick.
  - Floating: at a fifth of water's density the ball's middle should ride 0.49 radii over the surface. The
    mean over ten readings in a pool is 0.50 at 384 cells a unit and 0.46 at 256; at 128, where the ball is
    nine cells in radius, it is 0.36. Single readings spread by about 0.35, as it bobs on the last waves.
  - Speed on an M5 Pro in low power mode: a slice of the dam scene takes about 3.0 ms, the pressure solve most
    of it. A pass over a coarse level costs about 0.013 ms however few nodes it has, so many small passes add
    up. The cover is worked out every slice, as clinging water reads it; the light only once a frame. Count
    finished work (`onSubmittedWorkDone`): frames submitted include those the GPU has not drawn yet. Slices of
    1/60 s halve the cost, but hold water to 1.3 units a second (REACH), slower than the dam's front.
  - Known limits: water does not let go of a ceiling by itself, a sheet thinner than a cell is drawn as drops,
    and the ball does not spin.
  - The flume of `splash-dam-break` (`model/flume.ts`, `runtime/flume-gauge.ts`, `app/flume-instrument.tsx`):
    a world unit is 3.27 m, which makes its gravity of 3 units per square second 9.81 m/s². The gauges change
    nothing in the water. A level gauge adds up how much of an upright wire 0.17 m from each end is in water,
    so spray counts for little. The push on the block is the solver's pressure one cell off its four faces,
    added up for each metre of width and evened over 0.2 s; the peak is the most since the gate opened. What a
    drowned block pushes aside is met within 20% at 128 cells a unit, as the pressure is read a cell away. All
    of it lags a few frames behind the picture. The same strike peaks at 7.5 to 8.6 kN/m with 120 to 20
    readings a second; evened over 0.05 s it was 10.9 to 12.9. The gate is only drawn: the water stands by
    itself until the start.
  - It is heard from 4 m in front (`model/water-sound.ts`, `runtime/water-ear.ts`). Each cell adds to a
    running count how much its surface breaks up times its speed squared, by four strips of the tank. What
    that grows by in 0.12 s becomes a rush, deeper the more water it is, and at most three rings of bubbles at
    Minnaert's pitch in each strip. The splashing decides how loud and where, the size of the bubbles is
    chosen. It does not follow the Foam slider.
  - Scenes (`model/water-scenes.ts`): `splash-dam-break` and `splash-pouring`, both on 384 cells a unit.
    Tests: `source/test/chip/grid-splash.test.ts`.
- <a id="two-liquids"></a>**Two liquids.** The row `two-liquids` (`runtime/grid-solvers/two-liquids.ts`,
  `fields/grid-two-liquids.wgsl`): oil and water that push each other about and never mix, in a closed box.
  - Flow as in Fluid, with one block correction and four sweeps for the pressure. The oil's share of a cell is
    a conservative Allen-Cahn phase field ([Jain 2022](https://doi.org/10.1016/j.jcp.2022.111529)) moved by
    fluxes across faces, so its sum only drifts by rounding. Surface tension acts on the pressure's faces,
    which lets a drop rest.
  - The slice is half the time a one-cell ripple takes, or less for the surface's upkeep or thickness. One or
    two sweeps run away at that slice; four do not.
  - Walls: past the floor and the sides the oil's distance falls by 0.9 a cell, a contact angle of about 154°
    for the oil, so it lets go of the glass. The top is neutral, as it stands for an open surface.
  - The Shake button (`trigger`) drives rolling eddies for 1.6 s in the jar as it stands. The lamp warms its
    lowest 7% and cools its top 12% with a time of 0.6 s.
  - Not real: both liquids have one density and one thickness, and oil only feels an upward push. The lamp
    runs many times faster than a real one. Soap is a tenth of the surface tension and nothing else: drops
    break up more easily but still merge. Two rules against merging were tried and dropped, a push between
    close surfaces and a thicker water film between them; neither kept drops apart longer.
  - Drops below about three cells (1% of the height) cannot be resolved.
  - Dragging with the Hand inside the liquid stirs it instead of moving the view (`stir` in
    `app/main-controller.ts`).
  - The Water drawing (`fields/field-art-liquids.wgsl`) reads `depth`, cells from the surface, for a sharp
    edge at any zoom, and `body`, the blurred share, for a round shape.
  - Scenes (`model/liquid-scenes.ts`): `liquids-oil-and-water` and `liquids-lava-lamp`, both on 448 × 256
    cells. Tests: `source/test/chip/grid-two-liquids.test.ts`.
- <a id="poisson-solver"></a>**Poisson solver (fx-tcgex).** The steady problem −∇·(k∇φ) = ρ with held nodes.
  The solve is its own module, used through one call: `runtime/poisson-solve.ts` and
  `fields/poisson-solve.wgsl` hold the kernels and `poissonSolveSequence`, which a solver record puts in its
  `sequence`; the `poisson` record (`runtime/grid-solvers/poisson.ts`, `fields/grid-poisson.wgsl`) adds the
  row's medium planes, the output and a no-op poke.
  - Method (fx-yhjro): conjugate gradients on the free nodes, preconditioned with one aggregation V-cycle (2x2
    aggregates, piecewise-constant Galerkin coarse operators with the faces to held nodes as conductance to
    ground, two red-black Gauss-Seidel sweeps down and up, the coarsest level at most 8 nodes a side relaxed
    in one workgroup). Faces carry the harmonic mean of the two conductivities. Dot products reduce on the GPU
    with no readback. A slice restarts CG from the last slice's φ and takes the Iterations per slice setting
    of steps (2 to 16, default 4); a slice is 1/60 scene second (the time step has the single value 1). A drag
    only changes the medium, and the next slices close the gap. The state is four f32 per node in each of the
    three levels: only φ outlives a slice, so the CG vectors, the faces and the coarse hierarchy are scratch
    rebuilt every slice (layout in the WGSL header). Each level's kernels dispatch over that level's nodes
    only. Poisson edits reject a grid above 2048 nodes on either side.
  - Probe at 512²: uninterrupted PCG needs 24 to 26 iterations to 1e-4 cold (13 to 15 at 128²) and 7 to 18
    after a 20-cell shift. Restarted every slice in f32, one step per slice stalls on three of four fields,
    two reach 1e-4 cold in 15 to 43 slices and after a 5-cell drag in 3 to 13; four reach it cold in 6 to 13
    slices and after the drag in 1 to 5 (at 60 slices a second: 0.1 to 0.2 s cold, under 0.1 s after a drag).
    Hence the setting's floor of 2 and default of 4. With nothing held, f32 plateaus near 1e-4 to 1e-3 of the
    source on 100:1 contrasts with point sources.
  - Row `poisson` (edges reflect or wrap, no open): roles `conductivity` (k = clamp(1 + gain·max(input, 0),
    min, max), stored as k − 1 so an unbound plane is 1), `charge` (ρ = scale·max(input, 0)), `conductor`
    (held at the role's potential where the input exceeds the level) and `ground` (held at 0 where it does). A
    shape's input is its depth, so a potential taken from the input would vary across a plate: the potential
    is the role's, and two potentials need two roles (lead's design wording was `held·input`). The potential
    is the native output. With nothing held the mean of the source and of the solution is projected out each
    slice (lead ruling, 2026-11-09). The row also publishes named vector outputs `field` (−∇φ) and `flux`
    (k·Field); their speed is magnitude, and divergence and curl are central differences at ±h.
  - Scene `grid-poisson-capacitor` (`createPoissonScene`): two plates 0.7 long and 0.15 apart in a closed 16:9
    box, as in the four below, one held at 1 and one grounded, on a 256 grid, with the equipotentials drawn.
  - Scenes `grid-poisson-lightning-rod`, `grid-poisson-faraday-cage`, `grid-poisson-cut-plate` and
    `grid-poisson-seepage` (`poisson-scenes.ts`): a positive charge cloud above a grounded tapered rod and
    ground plane; a grounded ring between held and grounded plates; a conducting plate with a cut running in
    from its upper edge, contacted at opposite ends; and held upstream/downstream heads with a
    low-conductivity sheet pile extending down from the surface. The first two show `field`, the latter two
    `flux`. These are qualitative normalized demonstrations: the current grid and authored geometry do not
    specify dimensional units or calibrated material parameters, so the scenes do not claim lightning
    protection, structural stress, or hydraulic flow rates. They open on how strong the field or the current
    is; the streaks of the first two end where next to no field is left.
  - Tests: `source/test/chip/grid-poisson.test.ts` (gap field within 1% of V/d, a grounded ring shields its
    inside below 1e-3, residual below 1e-4 within 30 slices after a 5-cell drag, 100:1 flux continuity, the
    mean projection for reflect and wrap) and `source/test/grid-poisson.test.ts`.
- <a id="growth-solver"></a>**Growth solver (fx-xoris).** Lightning and crystals by the dielectric breakdown
  model on the Poisson solve: `runtime/grid-solvers/growth.ts`, `fields/grid-growth.wgsl`.
  - Method: grown cells hold the seed's potential 1 and the ground holds 0. A slice (1/120 scene second) takes
    one warm-started conjugate-gradient step, then lets cells beside the growth join at the rate (field /
    strongest field)^exponent. The shortest waiting time within two cells wins, and a cell beside a branch
    rather than ahead of one is left out, so branches stay one cell wide. The cost of a slice does not follow
    the growth speed. The grown cells, their parents and the clock live in the accumulator planes, so Restart
    clears them, and a Refine or a grid move starts the growth again.
  - Landing: when a tip reaches the ground, one pass walks the parents back to the seed and marks the struck
    path. The next growth clears everything and draws other chances. With `storm` it comes after the Pause;
    without, as in Lightning strike until its Storm is switched on, each press of Strike asks for one. Restart
    replays the same ones.
  - Flashes: one to three per landing, the later ones on the struck path only, 0.25 to 0.4 s apart. Landings
    are at least 120 drawn frames apart at any scene speed, so no second has more than three flashes.
    `prefers-reduced-motion` takes one, slower and a third as strong. While it grows, and between the landings
    of a storm, a soft glow swells somewhere inside the seed every 1.4 s; Flash scales both. The glow of the
    air dies away towards the grid's sides and top, so the storm's sky has no edge.
  - Row `growth` (edges reflect): the Poisson row's roles without potentials to set, since the solve reads its
    planes by position. Side leaders 0 lets a single branch leave the seed.
  - Drawing: `strands` on the row publishes one word a node (the neighbour it joins, width and brightness),
    and `fp_strands` draws the lines from them per pixel, so they stay sharp on a coarse grid.
  - The bolts of Lightning strike grow in space: the same rule in a box of cells of 7 m, as deep as the storm
    is high (`model/space-bolt.ts`), in a worker, one bolt ahead (`runtime/bolt-grid.ts`). While something is
    moved none is grown; until one that was asked for is ready, the cloud glows. A round takes four sweeps of
    the field, and the strongest tip waits two rounds. Growing from a point at a tenth of that pace and
    slower, it has a fractal dimension of 2.5 at exponent 1 and 1.9 to 2.1 at exponent 2 (Satpathy, Phys. Rev.
    B 33, 5093, 1986: 2.5 and 2.1); at the scene's pace it is denser. In space 2.5 gives too many branches, so
    its Straightness starts at 3. The solver's own slices rest there: it keeps the clock and the flashes, and
    shows the grown bolt. Growth speed sets how fast it comes down, not how it branches.
  - Those bolts thunder at the microphone out in the field (`runtime/strike-ear.ts`), with the sound of the
    mountains' scene and a world unit taken as 500 m, by how far each part of the struck path is, its depth
    included. Side branches are left out. The reading counts the hits on church and mast since the cloud or
    anything on the ground was last moved, and says how far off the bolt came down; More adds how long its
    thunder took and the hits on ground or tree. Distances count from at least 60 m beside the bolt: struck
    itself, the microphone would hear nothing any more.
  - Scenes (`growth-scenes.ts`): `grid-growth-lightning`, a cloud at 340 m over a plain with a radio mast of
    120 m, a church of 75 m and a tree of 32 m, and `grid-growth-crystal`, frost from a seed inside a round
    ground that is not drawn.
  - Lightning strike is pictured by `fields/field-lightning.wgsl` through `runtime/field-air.ts`: dusk under
    the storm, seen from 8 m over a field path, 900 m before the upright plane in which mast, church and tree
    stand; what is nearer or farther is drawn larger or smaller. The bolt's pieces are drawn where they grew,
    up to 250 m before and behind that plane: near ones thicker and brighter, far ones behind rain, cloud and
    what stands there. In the stroke a branch is as bright as its current and as wide as the root of it; the
    current is taken as its share of all that hangs on the bolt, as if every metre held the same charge.
    Before that all glow about alike. Rain, land and houses are lit from where the bolt is, the cloud from its
    lowest point, which every bolt leaves within some 15 m; and houses and trees of the village throw shadows
    away from it; those of the church and the mast lie along the sight's edge and are left out. Only drawn are
    the finer bends within a cell, the shape of the cloud, rain, hills, fields and houses: a bolt passes the
    houses by, and cells of 7 m make the mast and the spire thicker for it than they look. Light and Age show
    the bolt from the front, Potential the upright plane of mast and church, before the bolt and, once it has
    landed, with it.
  - Tests: `source/test/space-bolt.test.ts` and `source/test/chip/grid-growth.test.ts`.
- <a id="gas-dynamics"></a>**Gas dynamics (fx-0maku, ruling fx-k7fy1).** The row `gas-dynamics`
  (`runtime/grid-solvers/gas-dynamics.ts`, `fields/grid-gas-dynamics.wgsl`; not the particle `gas` row): the
  Euler equations of an ideal gas, γ = 1.4, in world units and scene seconds.
  - Method (Toro, Riemann Solvers and Numerical Methods for Fluid Dynamics, 3rd ed., 2009): a node holds the
    conserved (ρ, ρu, ρv, E). One slice is a dimensionally unsplit MUSCL-Hancock step: each cell limits the
    slopes of its primitives (ρ, u, v, p) with minmod (the density with van Leer's mean where it jumps and the
    pressure does not, so that the edges of bubbles and smoke stay sharp and curl), extrapolates them to its
    four faces and advances those states half a step by its own x and y flux differences; every face then
    takes one HLLC flux (pressure-based wave speeds, Toro 10.5.2) of the two predicted states it joins.
    Fallback: a face where either predicted state has ρ <= 0 or p <= 0 takes the first-order Rusanov flux of
    the two cell states. The decision belongs to the face (a per-cell decision would give the two cells
    sharing it different fluxes and leak mass), and it is the only difference from the ruling's wording "a
    cell whose reconstruction...".
  - Walls (role `walls`, solid where the input exceeds the level): a wall beside a fluid cell is that cell's
    own state with the momentum along the face reversed, so the face is a reflecting mirror; wall cells never
    change. With an inflow the mirror takes the wall's own slope instead (its distance's gradient), which
    keeps the stairs of a slanted wall out of the flow; it conserves mass only on average, so closed boxes
    keep the cells' own edges. Edges: `reflect` mirrors the same way, `wrap` is periodic, `open` copies the
    edge cell (zero gradient). When the Inflow speed is above 0, open edges instead fill the ghost cells left
    of the grid with the authored inflow state (ρ, u, 0, p). `GridEdges` has no separate inflow edge, so this
    stands in for the ruling's inflow edge.
  - Params: ambient density and pressure (the state wherever no region says otherwise, zero velocity), the
    inflow speed, density and pressure, and a speed margin (1 to 8, default 2). Roles `density` and
    `pressure`: each holds its value (a mapping setting) where the input exceeds its level. Time step 0.1 to
    1, default 0.5 (Quality: 0.8, 0.5, 0.3), a fraction of the time the speed bound crosses a cell. A drop is
    a charge: a disc of hot gas at rest at the Charge pressure, its density lumped by up to half so that it
    rolls up as it bursts. A Charge pressure of 0, the default, turns drops off. A charge also goes off at the
    authored place 0.4 s after each Restart. Cooling time: hot gas gives its heat off down to 1.7 times the
    air's temperature (0, the default: it keeps it). Hold: seconds the gas stands still after a Restart. Keep
    the highest pressure: each cell keeps the highest it has felt since the Restart, taken at every slice and
    so the same at any frame rate, in one more plane behind the outputs for a picture and its gauges. Top
    speed: above 0 the gas starts at rest and is brought to the inflow speed as a whole, and the slice allows
    for flows that fast, so the speed can be changed while it runs.
  - Speed bound (fx-yino): S = margin·(sqrt(γ·p_max/ρ_min) + inflow speed when open edges inflow), with p_max
    and ρ_min the highest pressure and lowest density among the ambient state, the bound regions' values and
    the inflow state; a charge counts by its own sound speed when that is higher. No single state reaches
    both, so it over-bounds a mixed problem (Sod: 3.35 against a fastest real signal near 2.1) and the margin
    covers the rest, such as the signal speed behind a strong expansion, estimated at 1.1 times the
    high-pressure state's sound speed for a ratio of 1000 (the blast test passes at the default margin). The
    slice is time step·h/S, so the Courant number is time step/margin times the real speed over the bound
    (unsplit 2D is stable to about 1 summed over the axes). What outruns S, such as a charge set off in the
    hot thin air of another, shortens the slices: a cell whose signals would cross more than one cell in a
    slice says so, and `gas_pace` sets the next slice's length by the fastest. The gas then falls behind the
    clock, by about 0.6 s over ten of the largest charges, and keeps every gram and all its energy. A cell
    that still leaves the physical range within one slice keeps its state for that slice (which neither
    conserves nor has been seen to happen) and halves the next. Only a grid that starts unphysical halts.
  - Outputs, in plane order: `value` the density (native), `velocity` a Flow in world units per scene second,
    and named scalars (fx-1s5qp) `pressure`, `mach` (|u|/c, c = sqrt(γp/ρ)) and raw `schlieren` |∇ρ|h/ρ:
    central differences of the current density per cell, relative to the local density. Ruling fx-k7fy1 asked
    for the grid-wide maximum |∇ρ| as the normalizer; that needs a two-pass reduction the output pass does not
    have, so the local relative gradient stands in (scale-free, no flicker as the strongest shock leaves). The
    output pass has no medium, so a wall's stored density counts as a neighbour; the display masks walls per
    pixel. Target (fx-9ugwv, user, r44): the output publishes the raw scale-free gradient |∇ρ|h/ρ with no
    constant. The Sod Look maps that named output over fixed bounds 0.001–0.3 with a log scale and reversed
    viridis palette, so shocks are dark; built in fx-a2qx8.
  - Fog (`fields/fog.wgsl`, param `humidity`): what the air at a place can no longer hold as it thins and
    cools, from its pressure and temperature, for air of 20 °C at rest. Around a blast the fog moves towards
    that balance in 0.33 scene seconds (15 ms, droplets of 1 µm): in balance at once, each crossing of two
    fronts cut it with straight edges like paper. It does not drift with the air, which is slow there. Beside
    the jet it stands in balance, since the air that runs through brings its fog along. The heat that
    condensing frees is counted in the amount, which it cuts by up to half where the air cools little and
    hardly where it cools much; the gas does not feel it. Blast wave starts at 80 %, Sonic boom at 50 %. A
    flat jet thins the air as a wing without ends does, so its cloud reaches the ground, much farther than a
    real one's.
  - The scenes are pictured by `runtime/field-air.ts`, `fields/field-air.wgsl` and one shader each, and what
    is written over them by `app/air-instruments.tsx`. Schlieren shows them as a knife-edge camera does: the
    density's slope along one direction as light and dark grey.
  - Scene `grid-gas-dynamics-sod` (Shock tube, `gas-tube-scene.ts`): a glass tube with a copper diaphragm that
    bursts at the press of a button, four gauges and a screen with the pressure and the density along the tube
    over the exact solution (`model/riemann.ts`), until the first wave reaches an end. The tube is 1 by 0.124
    on 800 cells. Left ρ 1, p 0.01, right ρ 0.125, p 0.001: a hundredth of Sod's pressures, so every wave runs
    a tenth as fast and the picture at t seconds after the burst is Sod's at t/10.
  - The tube bangs as its diaphragm bursts, heard from 3 m: a blast (`model/blast-sound.ts`) of the energy
    that 4 l of the squeezed gas hold over the other side, taken as the air outside. The waves that run on
    inside the closed glass are not heard.
  - Scene `grid-gas-bullet` (Faster than sound, `gas-bullet-scene.ts`): a bullet, a wedge or a ball in the
    wind it meets in flight, from 0.4 to 3 times the speed of sound, on a schlieren picture. Above Mach 1 the
    lines from its nose stand at the Mach angle asin(1/M); the bow wave is steeper near the body and falls in
    line with them far out.
  - Scene `grid-gas-sonic-boom` (Sonic boom, `gas-boom-scene.ts`): a jet of 17 m over farmland, from 0.6 to 2
    times the speed of sound, 100 m a world unit. The frame moves with the jet: the air streams past a fixed
    body and the land is only drawn (`fields/field-boom.wgsl`), so houses do not disturb the air, nor do the
    jet's wings, fin and flame, which the flat body of the solver does not have. One scene second is 1/17 s,
    the jet is far lower than a real one and its bang far harder, and the shocks are drawn stronger than the
    eye would see them. `runtime/boom-gauge.ts` reads the pressure along the ground each frame: where the
    first shock stands (windows light up and birds fly off behind it) and what each passing microphone hears,
    whose chart stays for 3 s. Dragged, it only goes up or down: beside a jet that is held in the picture none
    would ever hear a bang. A jet that slows below the speed of sound sends its last shocks on ahead, as a
    real one does, and the microphone says so. Each bang on its chart is heard when its shock passes the
    microphone (`model/boom-sound.ts`, worked out in the sound worker): the gauge forecasts it from the shocks
    along the ground, since a sound takes half a second to work out, and corrects the time until just before.
    The two bangs lie 1.5 s apart at Mach 1.6, as in the picture and not as in life (0.09 s); each has its
    natural tone. It is made as of a jet 7 km up, because the picture's, 48 m up, would hurt.
  - Scene `grid-gas-shock-bubble` (Shock and bubble, `gas-bubble-scene.ts`): a shock down a tube over three
    bubbles for each press of Send a shock, with fresh bubbles in the rings. Its bang (`createShockListener`,
    the tube's own sound) is heard when it reaches the middle of the window, as nothing runs ahead of it, and
    is as strong as the pressure behind it. A second one within 1.5 s runs into the first and has no bang. A
    moved ring blows a bubble as large as it at once. The solver knows one gas, so a bubble is hot or cold air
    at the pressure around it, 0.14 to 5 times as dense. The param `shock` is the shock's Mach number; a
    charge (`burst*`) at the pressure of the air at rest is a bubble instead of a blast. Its layers vary by 4%
    in density so its rolling up can be seen.
  - In a wind the last 0.083 world units before an open edge draw the gas to the wind's own state; a plain
    open edge threw slanting shocks back.
  - The step computes each cell's half-step states and each face's flux once per workgroup, in shared memory,
    since up to five cells read the same one. A group whose cells and their neighbours all hold one state
    skips both: nothing there changes.
  - Sizes (cells per world unit): Sonic boom 480, Blast wave and City from above 560, Shock and bubble 580,
    Faster than sound 680. Twice the size costs eight times as much. At 672 the blast and the bubbles can fall
    below 50 frames a second at 5120 pixels wide in low power mode; a finer boom looks the same but for
    thinner lines.
  - Scene `grid-gas-blast-wave` (Blast wave): farmland on an evening after rain, with a concrete wall and a
    farmhouse (a world unit is 55 m, a scene second 45 ms). The first charge hangs as a drum on a mast. Set it
    off starts afresh and sets off that one; a click with the Hand sets off another where it is, and the drum
    stays until it goes off itself or a click hits it. The Hand also drags the wall and the house.
    - `fields/blast-place.wgsl` draws the place once for a view, in one-point perspective from 86 m before the
      upright plane in which the air is computed: what stands in the plane is where the solver has it, and the
      wall (26 m) and the house (12 m) run back from it, which the gas does not know. While the view moves,
      the kept picture is laid under it as in the storm valley; where that leaves too much bare, or a thing is
      dragged, it is drawn with half the pixels each way (a quarter on a very fine screen) and in full 0.15 s
      after it rests. Paused, every frame is drawn in full. The drum and what is broken are drawn anew in
      their part of the picture alone.
    - The air is drawn as the eye would see it: the density's slope bends and shades the land behind, damp air
      turns to mist and hot gas glows by its temperature, from white through red to soot. The front and its
      echo from the ground join into a Mach stem, which is named beside its middle while it stands clear and
      in sight (`runtime/mach-stem.ts`). Only drawn: the light of the fire on the land, as of one glowing ball
      as large and bright as the hot gas, the dust, which rises where the pressure at the ground does, the
      fire's folds finer than a cell, and how much of the mist lies before the wall and the house (15 %).
    - The windows (`model/blast-house.ts`): each of the 22 is a pane of 4 mm float glass held along its edges,
      0.43 by 0.80 m, that swings (14 ms) under the pressure that the solver has before it
      (`runtime/blast-house-air.ts`, every frame) and breaks once it bends as far as under the steady push it
      bears. So a short push must be stronger than a long one, and suction breaks panes too. It bears what
      Roark's plate formula gives for a stress of 55 to 105 MPa, spread around the 80 MPa of Cormie, Mays and
      Smith (Blast Effects on Buildings, 2009) for so short a load: 8 to 16 kPa. The solver has no air before
      the front, so its load is an estimate: half of what the wall facing the wave feels, and towards the
      other wall what that feels.
    - Tiles lift where the air over the roof pulls harder than 3 to 5 kPa, the range that Mercx et al. (see
      City from above) name for the first tiles to go. The suction and the wind there set how fast.
    - The gas feels none of this: it takes the house as whole and shut. The pieces are only drawn: they start
      with the computed speed, then fall freely, without wind and 8 times faster than the air's slow motion.
    - What breaks behind the wall at x 0.9 (on the slider the charge's radius; it starts at 0.055):

      | Radius | Windows, wall | Windows, no wall | Tiles, wall | Tiles, no wall |
      | ------ | ------------- | ---------------- | ----------- | -------------- |
      | 0.0125 | 3 of 22       | 12               | 16 %        | 51 %           |
      | 0.018  | 8             | 13               | 47 %        | 68 %           |
      | 0.025  | 9             | 17               | 56 %        | 75 %           |
      | 0.055  | 22            | 22               | 100 %       | 100 %          |

      At 0.0125 the wall saves most at 0.9: at 0.7, 0.8 and 0.97 eight windows break. A wave that spreads in
      two dimensions weakens more slowly than a real one: farther than five charge radii off it is 3 to 4
      times as strong, so more breaks here than around such a charge.

    - The broken windows and the strongest pressure at the house stand in the corner; a click charts how that
      went and tells what broke on each side (`runtime/push-gauge.ts`). A Restart makes the house whole.
    - The Schlieren and Mach buttons draw those outputs. Pressure is a picture of its own (`air_push` in
      `fields/field-air.wgsl`), as in every scene that this file draws: orange pushes, blue pulls and air at
      rest is dark, on one scale for the charge and for weak fronts far away.
    - Each charge is heard at the microphone, which starts at the house, when its front gets there
      (`runtime/blast-charges.ts`, which foretells the time from a fit to the running scene, since a sound
      takes a second to work out; its front alone comes in a quarter of that). `model/blast-sound.ts` makes it
      and `model/surroundings.ts` what trees and hills throw back. At the house the wall delays it but does
      not dull it ([microphone](#microphone)). Breaking glass and falling tiles make no sound.
    - Tests: `blast-house.test.ts`, one of the model and one in the browser with and without the wall.
  - Scene `grid-gas-district` (City from above, `model/district-scene.ts`): an invented district of twelve
    houses with a narrow street, a square and a town hall. Nothing goes off by itself: Set it off or a click
    does it, and a click first sets off only its own charge. The button starts the town over; the damage of
    clicks adds up. Three gauges show the highest pressure so far and how far the latest charge was from each;
    they start 22 m from the first one, so they can be compared, and can be dragged like the houses. At the
    start values they read +41 % in the street, +19 % on the square and +9 % behind the hall; without houses
    all three read +19 %.
    - The houses do not give way in the simulation: the damage is a picture of the kept pressure before each
      wall (`fields/field-district.wgsl`), in three steps from +5, +15 and +35 % of the air's pressure. They
      are rounded from Mercx, Weerheijm and Verhagen, Some considerations on the damage criteria and safety
      distances for industrial explosions (IChemE Symposium Series 124, 1991), who call such tables rough:
      ceilings, tiles and some panes at 3 to 5 kPa, roofs and outer walls partly down at 16 to 28, beyond
      repair at 35 to 80. The low end holds for long waves of large charges; a small one needs more to bring a
      house down. How deep a house falls in is drawn, not computed. The kept pressure belongs to the place: a
      house that is dragged shows the damage of where it stands now. A wall that faces the charge feels the
      reflected pressure, about twice that of the passing wave, so walls alone do not compare places.
    - The way over the roofs is missing, as the card says. A wave that spreads in two dimensions also weakens
      more slowly than a real one: over open ground from +38 % at 11 m to +19 % at 22 m, where a round blast
      with the same +19 % at 22 m has about +61 % at 11 m (Brode 1955, see
      [Falling building](#building-fall)). So the damage reaches farther here than it would around such a
      charge.
    - Tilt gives the picture its own heights, roofs, trees and rubble, and stands walls with windows on them
      (`stand` in `runtime/field-air.ts`). Each gauge stands on a pole there, faint where a house hides it
      (`surfacePole` in `model/view-tilt.ts`).
    - One listens at the gauge on the square, which has an ear in the picture (`districtListener`): it stands
      in the open and sees the first charge. The bang comes when the pressure at this gauge jumps in the
      simulation, about 0.2 scene seconds late, as it must first be worked out, and its strength is that jump,
      so the houses and the way round them count (`model/district-sound.ts`, `runtime/peak-gauges.ts`). At the
      same distance the street is louder than the square, and behind the hall it is softer, later and duller.
      The grid is too coarse to show which tones a corner keeps out, so the bang is made duller the weaker its
      front is than over open ground; how much is chosen. The straight line only gives the side and that
      comparison.
    - Later jumps are what the houses send back: at most two for each charge, softer (10 dB more than the
      pressure says, since the houses here have no roofs to pass over) and dull.
    - Panes, tiles and walls sound when the pressure before them passes a step of damage, read every 0.1 s for
      each room's width of wall, after the way to the listener at the scene's speed of sound and never before
      the bang. This way is straight, also through houses. What breaks and lands is the falling city's sound
      (`model/rubble-sound.ts`); how much of it a wall gives is chosen. A gauge in a house hears what reaches
      the nearest side of it (`outsideOf`), through the walls and shut windows of a room
      ([microphone](#microphone)); without a gauge nothing is heard. Many clicks in a row make each bang
      softer, and the damage of all of them shares one sound for each quarter second. Test:
      `source/test/district-sound.test.ts`.
  - Tests: `gas-district.test.ts`: the street against the square and the hall for two charges, the kept
    pressure at two frame rates, and the gauges. `gas-blast-wave.test.ts`: the Mach stem, the front's radius
    against the point explosion solution, and charges set off through each other.
    `source/test/chip/grid-gas-dynamics.test.ts`: Sod at 400 cells against the exact Riemann solution
    (normalized L1 error, sum |ρ − ρ_exact| over sum ρ_exact at t = 0.2), conservation of mass and energy, a
    pressure-ratio-1000 blast that stays positive and conserves, a gas at rest around a wall block, and the
    scene's plateaus at Sod time 0.1 read through the density and, by a probe on a view bound to each named
    output, the Pressure star plateau, the Mach plateaus and the schlieren at the shock.
    `main-gas-dynamics-outputs.test.ts`: the tube's gauges and wave names, and that Pressure, Mach and
    Schlieren each draw. `gas-bullet.test.ts`: a wedge's bow wave at Mach 2 against the oblique shock
    relation. `gas-shocks.test.ts`: the jet's shock angle against its strength, an open sky that throws
    nothing back, no bang below Mach 1, and the speed at which a shock sets off a helium bubble against Haas
    and Sturtevant's measurement (J. Fluid Mech. 181, 1987; table in Quirk and Karni, NASA CR-194978).
- <a id="lbm"></a>**Lattice Boltzmann (fx-c2uwn, ruling fx-y00p6).** The row `lbm`
  (`runtime/grid-solvers/lbm.ts`, `fields/grid-lbm.wgsl`): D2Q9 flow past drawn obstacles, for a wing on a
  balance and a cylinder that sheds a vortex street where Stable Fluids is too diffusive.
  - Method (Krüger et al., The Lattice Boltzmann Method, Springer 2017): a node holds its nine populations as
    deviations from their weights, so rest (ρ = 1, u = 0) is all zeros, which is what a cleared or resampled
    node is. One slice is one lattice step in one pass: each population is pulled from the node it streams
    from, then collides, and the stored state is the post-collision one (the collision conserves ρ and
    momentum, so the output reads its moments directly). The collision is recursive regularised (Malaspinas,
    arXiv:1505.06900, 2015): it keeps the momentum flux and the third-order moments that follow from it, which
    stays stable at sharp corners and Re in the thousands where BGK halts. Smagorinsky eddy viscosity (Hou,
    Sterling, Chen and Doolen, 1996): with Π the non-equilibrium momentum flux, the relaxation time is τ =
    ½(τ0 + √(τ0² + 18√2·C²·|Π|/ρ)), derived from ν_t = C²|S|, |S| = √2|Π|/(2ρc_s²τ) and τ = τ0 + 3ν_t.
  - Walls: obstacles (the mask role, solid where the input exceeds the level) bounce back halfway along the
    link, per node; the display masks them per pixel. Edges `open` only (the one mode this row offers): the
    left column holds the equilibrium of the inflow velocity at the density of the node inside it, its speed
    easing in from rest at Restart (0.4% of the way a step, so the wind does not start as a shock); the right
    column copies the node inside it, behind a sponge (48 columns, or 8% of a short tunnel) that relaxes the
    populations towards density 1 and, ramping with depth, towards the inflow velocity (pressure waves from
    the impulsive start and the wake otherwise ring in the tunnel and blew up the runs, an addition to the
    ruling's plain "zero-gradient" outflow). Relaxing the density alone left the velocity half of a pressure
    wave to reflect: the scenes' velocity then held a standing wave at the quarter-wave period 4·L·√3/steps
    (0.887 s at 384 nodes and 3000 steps a second), in phase along the wake, instead of travelling structures
    (fx-825c1: the u spectrum at that period fell from 71-112 to 1-7, the test below). Pinning the outlet
    density to 1 changed nothing; above and below are free-slip (specular) walls. A second one, half as long,
    in front of the inflow swallows what comes back upstream. While the wind starts it speeds up all the air
    at once: pushed from the inflow alone, the resting air sent a wave of c_s times the wind through the
    tunnel, six times the wing's colour range. The starting wind also carries a sideways gust, without which a
    symmetric body's wake sheds only after many seconds. Surface spin moves the obstacles' surface along
    itself and Road speed moves the floor, both as moving-wall bounce-back, 6 w (c · u). Periodic top and
    bottom is not built: `wrap` is both axes in the shared grid code; a separate follow-up with per-axis wrap
    there (fx-cykm2, user, r44).
  - Units: the Lattice speed param (dimensionless, 0.01-0.3) is the lattice speed of the authored inflow, and
    the slice follows from it: `lbmSlice` = latticeSpeed / (inflow · size) scene seconds per lattice step,
    floored at 1/60 (below 60 steps a second the lattice speed falls under the asked one; the panel shows the
    derived "N steps/s"). There is no speed clamp: the runaway halt is the only guard, and a live inflow edit
    keeps the lattice speed (and so the stability) while the steps a second follow. Velocity is lattice speed
    · steps / size and the lattice viscosity viscosity · size² · slice. Params: Lattice speed (default 0.04),
    Inflow speed, Viscosity (floored at lattice 1e-4), Smagorinsky constant (0.1), Surface spin and Road speed
    (in inflow speeds). Re = inflow · length / viscosity for any length in world units, independent of the
    lattice speed. The panel's Reynolds length is authored on each LBM grid and saved in its recipe, with 0.1
    as the default. The wind scenes author their body's length. The length changes the readout without
    changing the running solver. The time step does not apply. Recipes carrying the old `steps` param are
    refused as an unknown param. No poke.
  - Outputs: Velocity (native, a Flow), Vorticity (positive counterclockwise as drawn, the curl of the
    velocity), Density, Pressure (p = c_s² (ρ − 1) = (ρ − 1)/3, lattice units, dimensionless: the gauge
    pressure of the rest density; fx-04sz0).
  - Force on the obstacles (fx-04sz0): the output pass also writes, per node, the momentum the bounce-back
    links hand the obstacles, 2 c f over each link into a solid neighbour (momentum exchange, Krüger 5.3.4.2),
    into the accumulator planes (`planes: 2`, x then y, lattice units per step, +y down as drawn; a gauge
    force: the populations are deviations from the weights, so the rest pressure is left out).
    `runtime/plane-sum.ts` sums any planes of a grid buffer over a node rectangle on the GPU (one word per
    plane comes back), and `lbmCoefficients` converts the lattice forces to dimensionless coefficients. The
    scalar probe roster and line quantity picker (fx-0qe53) read field outputs. Force integrates momentum
    exchange over the obstacle and belongs to the grid's presentation.
  - **Wind scenes** (`model/wind-scenes.ts`): a wing on a balance, two car models on a moving belt, a post
    that sheds a vortex street and a spinning ball. The first two stand in a drawn test section (below); the
    post and the ball are smoke lines (the Ribbons follow `smoke`, a streakline from a rake out of sight at
    the left) over the vorticity or the pressure in Berlin colours. The tunnel is 1.96 long, longer than a
    16:9 picture is wide, on 512 nodes a unit at lattice speed 0.1, 2150 steps a second; the wing and the ball
    run on 384. The post runs at 0.125 and 1720 steps a second, a fifth fewer than at 0.1: that moves its drag
    by 0.3% and its Strouhal number by 1%. The cars stay at 0.1, as their flow breaks down at 0.125. The ball
    runs at 0.06, because its surface moves up to 2.5 times as fast as the wind and 0.1 halts at spin 2. The
    wing that can take the post's place is built from shape pieces after a NACA 4412.
  - **The wing** (`model/naca-wing.ts`, `fields/naca-wing.wgsl`, the `wing_` functions of
    `fields/grid-lbm.wgsl`): a NACA 0012 that belongs to the grid, by its params Wing chord (0 for none) and
    Wing tilt. It is no obstacle: the solver works out its skin where it stands in each step, and a motor
    turns it to the tilt asked for at 60° a second at most, above which the lattice can break down.
    - The skin: the wall stands at its true place on each link (Bouzidi, Firdaouss and Lallemand, 2001), the
      air slides along it at 0.8 of its speed (its boundary layer is thinner than a node; at most 0.2 of a
      node a step), and eddies too small for the grid mix it over 0.41 of the distance to the skin, at most
      0.075 · chord · (|sin tilt| + 0.1). Air faster than 0.3 of a node a step gets thicker. The 0.8 and the
      caps are set; 0.075 is fitted to the drag of a plate square to the wind (Fage and Johansen, 1927). Post,
      ball and cars keep the plain bounce-back skin: they were not tried with this one.
    - Lift and drag by tilt, worked out by the same model in a program of its own (chord 0.30, 384 nodes, Re
      10,000, means over 10 s):

      | Tilt | 0     | 2     | 4     | 6     | 8     | 10    | 12    | 14    | 16    | 18    | 20    | 22    | 24    | 26    |
      | ---- | ----- | ----- | ----- | ----- | ----- | ----- | ----- | ----- | ----- | ----- | ----- | ----- | ----- | ----- |
      | Lift | −0.02 | 0.21  | 0.43  | 0.65  | 0.82  | 0.99  | 1.14  | 1.20  | 1.26  | 1.34  | 1.30  | 1.24  | 1.35  | 1.39  |
      | Drag | 0.050 | 0.053 | 0.050 | 0.058 | 0.071 | 0.092 | 0.115 | 0.155 | 0.206 | 0.250 | 0.303 | 0.390 | 0.453 | 0.493 |

    - **Where it is wrong.** Up to 12° the lift is within about 0.05 of the measured one (NACA TN 3361, Re 0.5
      and 1.8 million). Past the stall a real wing loses a third to a half of its lift, this one only 8% (18°
      to 22°): in a flat slice of air a swirl stays whole and keeps pulling at the upper side, where in a
      real, deep flow it breaks up. The drag at small tilt is several times too high. So the scene has no goal
      that asks for the angle where the lift collapses; the stall shows in the drag, the tufts and the place
      where the air leaves the skin.
    - The best lift for its drag is 11.6 at 8° (11.1 at 6°, 10.8 at 10°). That ratio is too low because of the
      drag, so the goal is the angle.
    - A quick pull from 8° to 24° at 60° a second lifts it to 2.33 (a mean over half a second, 0.8 s after the
      turn), then to 1.16 after some 3.3 s, and it settles at 1.35 to 1.41 from about 5.5 s on. The jolt to
      4.3 while it turns is air pushed aside; the instrument leaves it out.
  - **The test section** (`model/wind-lab.ts`, `fields/field-wind.wgsl`, `runtime/field-wind.ts`): a room with
    a centimetre scale, light from the ceiling, smoke rake, pitot tube and frame. It is kept as two pictures,
    behind and before the smoke, and drawn anew only when something moves.
    - Drawn only, so the air does not feel them: the strut, the rods and load cells, the rake, the pitot tube,
      wheels and feet. In two dimensions wheels would dam the air under a car. The belt's seams run with the
      wind, as the solver's floor does.
    - Pressures count from the air at the pitot tube, as shares of ½ ρ U². The 27 holes read two nodes outside
      the skin, since a node nearer may lie in the metal, and the tufts show the air 0.012 above it. "Air
      leaves the skin" is where the first tuft points back, averaged over a second.
    - The Pressure view colours the air with a line at each 0.1.
    - The cars are a plain panel van, 0.36 long, and the Ahmed body with its 25° slant in its true proportions
      (Ahmed, Ramm and Faltin, SAE 840300, 1984), 0.34 long.
  - **Forces on the bodies** (`runtime/wind-bodies.ts`, `runtime/wind-gauge.ts`): the session sums the force
    plane over the columns between neighbouring bodies about 20 times a scene second and publishes one reading
    per body with the submitted view: eased drag and lift coefficients on the body's length, the points
    measured so far, and the Strouhal number from the lift's upward crossings of its mean.
    - A point is measured only at a setting that is held: the wing 3 s still, then means over 1 s until two in
      a row agree within 5% (without that second rule the dip after a quick pull would count), or a mean over
      10 s where they never do; the ball 3 s and a mean over 4 s; a car 5 s and 10 s. The times of ball and
      car are set, not worked out. Nothing is measured in the first 7 s after a start. What the balance reads
      in between is a mark of its own, never part of the curve.
    - The cars have no curve over their gap: a car's drag is measured behind the other one and alone, and
      moving either starts the measurement behind anew.
    - Another shape, size or wind starts all over. Overlapping bodies, document symmetry and a halted grid
      have no reading.
  - Tests: `source/test/chip/grid-lbm.test.ts`: a channel profile within 1% of the parabola (the relaxation
    time at which bounce-back puts the wall exactly halfway), the Strouhal number of a cylinder at Re 100, a
    cylinder at Re 1000 that stays bounded, a population returning from a wall node and from the slip edge
    (single-node slices at relaxation time 1), a Re 10000 one that stays bounded with the eddy viscosity and
    runs away without it, and the scenes' upstream speed. A cylinder of 30 nodes in a channel 200 high; at 20
    nodes it sheds at St 0.13 and Re 1000 is unstable. Pressure equals (Density − 1)/3 and is 0 at rest; the
    same cylinder at Re 100 feels C_d 1.80 (15% blockage; the test accepts 1.2-2.4) and a lift swinging to
    0.53 whose mean over nine periods is 0.01; at a steady Re 20 on the axis the force equals the x momentum
    crossing two columns around it within 0.1% (0.03 accepted: the columns avoid the inflow column and the
    sponge, which add momentum of their own) and the lift is 1e-6 of it. Each wind scene runs 5 s in a session
    on its own grid without halting, and one of them runs in the app. An empty tunnel given its quarter-wave
    standing wave holds under 1% of it after three crossings, where a sponge on the density alone keeps 88%.
    The Re 100 street travels: the wake's v at 6.5 diameters repeats that at 5 about 800 steps later. Raising
    the inflow live fivefold keeps the grid running, where the same rise at a fixed rate halts it. The force
    tests run on 256 nodes a unit. The wing, on its scene's 384 nodes, has the lift and drag of the table
    above at 8° and 16°; a car close behind a van drags less than the van and less than far behind it; the
    spinning ball's lift matches the published one within a quarter (2.8 against 2.4 at spin 1, 5.2 against
    5.3 at spin 2). At spin 2.5 it sheds nothing, tested on the scene's own 384 nodes because 256 halts there.
- <a id="air-and-heat"></a>**Air and heat.** The row `air` (`runtime/grid-solvers/air.ts`,
  `fields/grid-air.wgsl`) runs the step of `fields/grid-lbm.wgsl` in an open room, which the constant
  `LBM_AIR` switches on, and with it one temperature that moving air and solids share.
  - A face between two nodes passes on exactly what one of them loses: conduction by the harmonic mean of
    both, plus what the flow carries (van Leer's limiter) where both are air. So no heat is lost or made, and
    what a source gives is what the air takes out over the edges.
  - Warm air rises by its °C above the room. A fan pushes the harder the slower the air comes through, so an
    obstacle chokes it. Beyond the edges lies a room at rest, and the outer 16 nodes are thicker air, so no
    swirl comes back from there.
  - Metal behind the picture (heat pipes, a back plate) has its own temperature, meets only the solids in
    front of it, and is not in the air's way.
  - An explicit step takes at most a conductivity of a fifth of the heat a node holds; more counts as that.
  - Scene: [Chip with a fan](#chip-with-a-fan). Test: `source/test/chip/heat-scenes.test.ts` (heat in is heat
    out, twice the load is twice the rise, no fan and crowded fins cool worse).
- <a id="stirred-bowl"></a>**Stirred bowl.** The row `vessel` (`runtime/grid-solvers/vessel.ts`,
  `fields/grid-vessel.wgsl`) runs the step of `fields/grid-lbm.wgsl` in its closed mode, which the constant
  `LBM_VESSEL` picks when the shader is built: no wind, no sponges, and a bowl and a rod as walls. Dye drops
  unmix in syrup when the rod turns back, and not in water.
  - The flow is calculated in the frame that turns with the rod, so no edge moves over the nodes: with the rod
    moving over a still grid, a quarter of the dye found its way back in syrup instead of nearly all. The
    bowl's wall then turns the other way, and a crank that changes speed pushes on every node. The Coriolis
    and centrifugal forces are left out because the pressure of a flat, closed flow takes them up whole; the
    outputs and the picture are turned into the room's frame. Pressure is not published.
  - 128 nodes a unit and 6000 steps a second. Water halts at 3000 with the crank at a turn a second, twice its
    top speed: three turns that fast bring too little dye home even in syrup. A finer grid at the same steps
    brings less dye home. Thickness runs from water (8.7e-5, Reynolds number 2200 at a turn in 4 s) to corn
    syrup (0.175, 1.1); thicker is calculated worse.
  - The adapter turns the crank (the record's `crank`): it goes after the setting `turns` with limited speed
    and gain, and the shader takes its speed evenly from one advance to the next. `drops` counts the times the
    drops were put back, where the turns start from 0 again. The button Stir and undo (`trigger`) makes one
    turn on from where it stands and takes it back, until `turns` or `drops` changes.
  - Each of the 100 000 dye points carries how the flow has stretched the dye around it, and is drawn as long
    as that (`fields/field-vessel.wgsl`), so a thread does not fall apart into dots.
  - Left out: the vortices along the axis (Taylor vortices) that a real bowl of thin liquid has, the surface,
    and diffusion of the dye.
  - Scene (`model/vessel-scenes.ts`): `grid-lbm-stirring-rod`. Tests: `source/test/chip/grid-vessel.test.ts`
    (a cylinder in the middle within 1% of a r + b / r; 95% of the dye within 1.25 drop radii of home after a
    turn of 4 s out and back in syrup, 99% measured; three turns bring 93% home at 4 s each and 80% at 1 s,
    where the syrup's Reynolds number is 4; under 20% in water, 2% measured; a fast hand does not halt it) and
    `source/test/vessel-crank.test.ts`.
- <a id="magnet-table"></a>**Magnet table (xw6gh).** The row `magnets` (`runtime/grid-solvers/magnets.ts`,
  `fields/grid-magnets.wgsl`): bar magnets, iron and a compass on paper strewn with iron filings.
  - The potential A is the sum of two parts. The magnets' part is a formula (a bar magnetised along its length
    is two sheets of current, `fields/magnet-table.wgsl`), so it is sharp at any zoom and needs no grid. What
    the iron adds is solved on the grid by the Poisson row's solver (`runtime/poisson-solve.ts`), whose rim of
    growing cells stands in for the open table. Wood has permeability 1 and adds exactly nothing.
  - The slices do not follow time. A moved piece makes ten due, about one every fourth frame at high frame
    rates, and up to five at once while paused, where no later frame would finish them.
  - Flat: magnets and iron go on without end above and below the table, so the field reaches further than a
    real one. Iron has one permeability and does not saturate.
  - The filings (`runtime/field-filings.ts`, `fields/field-filings-place.wgsl`) are placed from the field
    alone in every frame and glide to a new place. Their direction is calculated. That they gather in chains
    and crowd at the poles is a rule for the picture, not a simulation of filings that touch. They stop being
    placed one second after the last change.
  - Magnets and iron move on the CPU (`runtime/magnet-table.ts`), in steps of 1/500 s, by the forces in
    `runtime/magnet-forces.ts`; contact and table friction bring them to rest. Compasses stay where they are
    put, and nothing leaves the sheet. The strength of the pull and the weights are chosen to look right, not
    measured. With `opening` the first magnet swings slowly for 11 s until something is touched.
  - Forces: magnets act on each other by the poles near their end faces. Iron carries magnetism on its
    outline, 36 to 56 flat panels, by the rule that the field through its edge is mu times weaker inside: a
    linear system for the shape alone, solved once. Several pieces magnetise each other, a few rounds a step.
    All pulls come in pairs, so nothing pushes itself along. The forces were not taken from the grid, whose
    answer comes some frames late and pulls up to a quarter wrong sideways where cells are coarse.
  - The hand takes along the iron that clings to a magnet. A magnet that the held piece clung to when it was
    taken stays where it is, as if the other hand held it: the piece holds until the hand is about 0.15 table
    units ahead (0.25 at most, however strong the magnet), and then comes off. Pulled sideways it first slides
    a little along the magnet's face.
  - Contours draws the calculated field lines over the filings.
  - Arrows show the field itself, from north to south: the slope of A turned by a quarter.
  - The Hand shows the handle to turn a piece by on the one it moved or clicked last.
  - Pieces that hit each other knock (`model/knock-sound.ts`), as do the brake's magnets on its floor: a short
    click and the table's answer, by the energy of the hit. Magnetism, sliding and currents make no sound that
    one would hear, so there is none. No free recording of magnets was found to compare with.
  - Scene (`model/magnet-scenes.ts`): `magnet-table`. Tests: `source/test/chip/grid-magnets.test.ts` (an iron
    disc beside a magnet within 4% of the circle theorem from 1.4 radii out; wood leaves the magnet's formula)
    and `source/test/magnet-table.test.ts` (the field on a magnet's axis; the pull on an iron disc within 8%
    of the circle theorem from 0.05 to 0.6 table units off, and the turning force on an ellipse; magnets and
    iron snap together along the line of symmetry and lie still, iron alone and wood never move; pulling off
    and taking along by hand).
- <a id="city-block"></a>**City block.** The row `city` (`runtime/city-grid.ts`, `fields/city.wgsl`) breaks
  streets of invented buildings (`model/city-block.ts`) seen from the side: up to five in 78 m, or sixteen in
  the 250 m of a whole city. Its state is pieces, not nodes, so it has an adapter of its own beside
  `createGridAdapter`; the grid only publishes the dust.
  - `street` picks one of `cityStreets`: a city, the same with a steel tower, an old town, a factory, a
    skyline, a castle and a whole city. Each has its own place for the charge at the foot and its own one cut:
    two columns of the city's tower on the side of its neighbours, so that it topples into them and the row
    goes down on every try (with one column it is a toss-up, as the touches add up in no fixed order); the
    keystones of the middle arch, after which its neighbours push the piers over; a notch in the tall chimney,
    which falls across the silos; most of the stem of the skyline's tower, which falls across the thin blocks;
    the foot of the keep, which falls on the gate.
  - The crane stands past the end of every street, at 78 m, and reaches over it. The ball hangs 4 m beside the
    tall building, which ends at 36 m; nothing else as high as the ball stands within 10 m of it. Each street
    has its own free metre for the mast of the sling (`sling`); in the city that is the open car park.
  - The whole city (`street` 6, without soil) has a building of nearly every kind and two gabled houses that
    differ. Only here stand two high-rises, about twice as high as the towers of the other streets.
    `steppedTower` (98 m) stands on a hall of four columns, 1 m thick, as those of half a metre buckle under
    it. A charge at its foot breaks one or two, and it falls to that side; with a fifth column in the middle
    it took 10 s to tip. The concrete core of `sailTower` (78 m) stands where the curve of its roof leaves the
    tower in balance; further to the side it leaned and swung by a metre. At its foot the core stands on two
    legs, as no charge here breaks 4 m of concrete. The viaduct, the factory hall and the castle's walls are
    left out: they are low and wide and show little for their many pieces. A moon, stars and thin clouds are
    drawn over it (`night` in `fields/field-city.wgsl`). It keeps the first street's distances round the ball
    and the sling, 88 m further right. `streetWidth` is what the solver, the air, the dust and the picture
    take their size from; a metre is as long in the picture as in the other streets. A drag there moves the
    view, so nothing is cut by a swipe, and a click under the street sets the charge off on it.
  - In the whole city houses sleep (`sleeps` in `fields/city.wgsl`): their joints and pieces are left out of
    every step and of the search for neighbours, and they keep their places and forces. They are still drawn
    and counted.
    - A house falls asleep once none of its pieces has gone farther than 3 mm within 1 s of the city's clock.
      How fast they are does not tell: rubble at rest trembles at some cm/s in its place. All houses sleep
      before the first charge, and about half do again 3 s after one. What has come down sleeps when it is at
      rest, which can take over a minute: a tower that still sways by millimetres keeps the heap that touches
      it awake.
    - It wakes when a charge goes off near it (within 22 m at size 1, further by the cube root of the size),
      when the air at one of its pieces is 200 Pa off, when the ball or a stone comes within 0.3 m, or when a
      piece of a house that is awake comes near enough to touch. Houses that touch stay awake together. A
      charge wakes its surroundings before its wave arrives, as walls that still slept would hold the blast
      in. While the ground shakes nothing sleeps.
    - A ball or a stone that lies within 0.3 m of a house keeps it awake.
    - In four pairs of runs (two charges, the ball and a stone), free to sleep and kept awake, the same houses
      fell. A collapse is chaotic, and so few runs do not rule out a difference of up to about 20 points in
      how often a tower falls.
  - Pieces of 0.25 m (`detail` 2, up to 32 000) or 0.5 m (`detail` 1, a quarter as many) sit on a square
    lattice, joined right and up by short beams that pull, shear and bend, yield (steel, reinforced concrete)
    and break at stress limits. Loose pieces touch as discs with friction and rolling resistance. Lengths are
    metres and strengths are true to scale only against each other: sound runs at 450 m/s in the concrete, a
    ninth of the real speed, so that 0.5 ms steps hold (by calculation up to 0.78 ms). A piece turns as a
    square does in its plane, with m d²/6. With half of that, as at first, rubble tumbled about a quarter
    faster and 0.65 ms flew apart.
  - Joints inside a beam, half a floor, a storey of a column or 2 m of wall hold 3.5 times more than those
    between them, so concrete and brick break into slabs, not gravel. Every pane of glass has its own strength
    and its own cracks: seven wedges round one place, inside which the joints hold 3.5 times more. It breaks
    along them, and the drawing cuts the pieces there instead of at their square sides.
  - Stone is strong and its mortar weak: joints inside a stone hold 40 times more than those round it, so an
    arch falls without its keystone and a wall comes apart in whole stones. The arches are not dry stone: with
    next to no mortar they do not stand (tried on the CPU). Grain holds together just enough to stand in its
    silo and pours out of a broken one.
  - `outside` gives a building slopes and curves. The pieces stay on the lattice; the drawing trims those at
    the edge along the line, so a trimmed piece weighs and pushes as a whole one.
  - Of several joints side by side the weakest tears first, so at `detail` 2 all joints but those of glass are
    1.25 times stronger. At both details the concrete tower then stands with one or two inner columns cut and
    falls with three (tried in a copy of the solver on the CPU, not a test).
  - Buildings start pressed together by the weight above and settle for 0.3 s, unbreakable; that state is
    kept, so Replay is a copy.
  - The street stands until something is done to it, also after Replay. A charge goes off by a click or by the
    buttons Foot, One cut (with a small charge) and Air, the earthquake by its own; each can be pressed again.
    They are events (`trigger`), not settings. Each of the `cityStreets` holds its own places.
  - A charge is a disc of hot dense gas in the air of the street (`runtime/city-air.ts`,
    `fields/city-air.wgsl`): 480 by 240 cells of 0.25 m, or over the whole city as many as its width takes and
    120 m high, that take the slice of `gas-dynamics` as it is, for one city second after a charge. Before and
    after that the air costs nothing. It takes up to four steps to a slice of the pieces for the first 0.25 s,
    then one (two at `detail` 1), as wind and sound are slow enough by then; fewer steps from the start let
    other buildings fall. Groups of 8 by 8 cells at rest sleep until air moves beside them: the GPU lists the
    others for each step. What stands and lies, soil too, fills the cells it covers by more than half, renewed
    every other slice in the listed groups, and everywhere as a charge goes off; a pane or an infill panel
    does so until it breaks, and a cell that opens holds air at rest, or every broken pane would add a push.
    Each free side of a piece feels the pressure before it, so echoes, shelter, corners and suction are the
    gas's own. Loose pieces feel the wind too, but not the suction, which acts on all their sides alike: they
    fly on, while a wall that hides its own back is pulled. Walls push back on the air only by standing in it,
    not by moving, and no side is pushed as if it fled faster than sound. A charge in the ground pushes with
    its own gas and leaves this air alone.
  - Fog in that air (`fields/fog.wgsl`, `humidity`) as in Blast wave, with the same 15 ms, kept in `look`. A
    charge of size 1 cools little air: at 80 % there is no fog, at 95 % a thin one for a tenth of a second.
    Size 4 in the open cools it to -26 °C and makes a cloud of over a thousand m². So it starts at 95 %.
  - The picture is a slice and a blast is round, so the air thins by a further 1/r from the last charge, which
    is exact in the open: 8 m from a charge the peak is within 5 % of Sedov's round blast. Echoes of it are an
    approximation, and so are two charges at once. What is pent up leaks to the front and the back in 0.08 s.
    Windows face the viewer, and no wall stands before them there, so panes also feel the peak of the open air
    (`along_the_front`), fitted to this solver's. It throws their shards up to 12 m/s away from the charge;
    thrown faster or from farther away, their weight brings down the frame they fly into. In the first 10 ms
    the gas falls a few milliseconds behind, as its steps are cut short near a charge; the push is cut by as
    much. What is left of the fire takes in air until sound is no faster than 600 m/s in it, or all the air
    would wait for it.
  - What stands ready is a setting (`tool`): charges, the wrecking ball, stones or the ground. The card shows
    the buttons that go with it, and the ball and the earthquake open at Time 0.7, as they take longer to do
    something.
  - The ball and up to eight stones are pieces after the last one: discs, 1.6 m in radius at size 1, with the
    density of iron and granite. Pieces touch them as they touch each other, and what they feel is added up
    and given back, so a body loses the momentum and the turn they gain. The ball hangs on a chain of 22 m
    that cannot stretch and only pulls, and does not turn. A stone rolls, and stays where it stops; the ninth
    takes the place of the first.
  - Crane, chain and sling (`fields/field-city-crane.wgsl`) are only drawn: debris and buildings pass through
    them, and they through each other. A stone still in the sling does not touch other stones.
  - The hand (`holds` of a poke) pulls a body with a limited force, weaker while it touches something, and
    time runs at 0.4 at least while it is held. The sling pulls by 28 m/s² for each metre, whatever the
    stone's size, and lets go once past its middle; less than 2 m does not throw, and a full pull of 6 m
    throws at about 32 m/s. `throwPath` works out the same flight for the dots shown while aiming. A frame
    reads the body's place back a few frames late and carries it on by its speed for the grip (`CityGrip` in
    `app/city-instrument.tsx`).
  - Shaking moves the footings and the ground's grip sideways by `groundShift`: three sways of 0.5, 1.1 and
    2.3 a second that grow for 3 s and fade out by 22 s. Set off again while it shakes, it goes on for longer.
    Nothing else pushes the buildings. Size 1 moves the ground by up to 0.18 m and reaches about 0.7 g, a very
    strong earthquake; size 4 is four times that and far beyond any real one. The ground does not move up and
    down, and all footings move together.
  - The card's Dust switch (`dust`) clears dust and smoke, so that one sees what breaks; the fall stays the
    same.
  - Dust (`fields/city-dust.wgsl`) comes from hard knocks and, a little, from broken joints. It lies on cells
    of 0.25 m in a flow without divergence that the pieces drag along. It is heavy, so it runs out along the
    street. The air outside is still, and the push that keeps small eddies alive is limited: without both, the
    flow drives itself and sweeps the street clean.
  - Fire is heat in the same air. A charge lights a lump of it, with bulges drawn from the charge's place and
    time, so a replay burns alike and the next charge does not. The heat swells for about a tenth of a second,
    rises, rolls, cools and ends as dust; it does not push the pieces. Within reach of a burning charge the
    air stops at whatever fills over 0.6 of a 0.5 m cell. Glass does not count, for it gives way at once, nor
    do the posts of a frame, since fire goes round them. Up to eight charges burn at once; a ninth takes the
    place of the one that has burnt the largest share of its time. A pane feels the front of each while it is
    on its way. There is one set of gas pieces for a charge in the ground, so a second one takes them over.
    Their light is dimmed by the wall on its way, from a wandering place in the fire, and averaged over some
    steps for soft shadows.
  - Light goes through the dust along straight rays, three from the sky and one from the low sun on the left.
    It shades the dust, the pieces and the street behind it. Buildings throw no shadow in it. The round
    billows in the shading are noise, not flow.
  - Views (`skinView` of a Look's frame, `fields/field-city-views.wgsl`) draw the same pieces another way.
    Forces reads the solver's joint forces of the last slice and shows the difference of the principal
    stresses as a loaded plastic model between crossed filters would: the first round of colours takes about
    930 m²/s², the second 2,800, and there are never more than four, so that they stay readable. Movement
    draws the way from home 20 times larger while it is a centimetre or so, 11 times at 7 cm and 1.3 times at
    a metre; orange is speed away from home, blue back to it. Crumbs and dust stay where they are. Soil keeps
    its own colours, so its scene has no Heat. Heat shows the fire's air and `warmth`, which each piece takes
    from the fire and the light at its sides and from bending steel; the still temperatures are made up.
    Corners average the pieces that still hold together, so no seam shows. Schlieren shows `look` of
    `fields/city-air.wgsl` in the style of Blast wave; once the air rests it is an even grey. Dust shows only
    the dust, from dark to bright in fixed steps, over dim buildings and soil, so that it is dark while there
    is none. Forces is there too for the bridge (a beam's load and bending, near breaking after 2.4 rounds),
    for Save the tower (a storey's load, [there](#save-the-tower)) and for the ground of the two earthquake
    scenes (the strain of its displacement times its stiffness), with the colours of `fields/fringes.wgsl`.
    The town lies close to the break and carries more, so a round there stands for 2.6 times the load it does
    inside the Earth. The town's buildings keep only a sway and no forces inside, so they stay as they are.
  - Crumbs and sparks (`fields/city-crumbs.wgsl`, `runtime/city-crumbs.ts`) are only drawn. Each joint throws
    up to two when it breaks, and most cracks in glass none; they fall, drift with the air and bounce off the
    street, the soil and the rubble, but not off each other or standing walls, and the city does not feel
    them. They glow where steel tears or a charge burns.
  - The status word stops the city when a piece passes 1500 m/s. A frame never takes more than 0.02 s of the
    city's clock, so a slow machine shows it slower.
  - With `ground` 1 or 2 (loose, firm) four lower houses stand in 10 m of soil on rock, each on its own strip,
    cellar or slab, and only the soil's far edges are held. Soil is loose pieces of 0.24 to 0.4 m at both
    details, laid one by one on two others, with a level bed of small ones under each foundation: without it a
    slim house leans by up to a degree. They touch, rub and stick (`soils`); a touch pulled or pushed past
    that is loose for good. A lattice like the houses' did not work: a cut wall never slid. The street settles
    for 2.4 s before the clock starts, as a house rocks on it in about 3 s, and what the soil rests on is kept
    for Replay.
  - With `ground` 3 or 4 (soft, stiff) and `street` 1, five houses that fail in different ways stand on the
    same kind of soil, and `tool` 3 lets a click, or the button, slip a fault in the rock below
    (`runtime/city-rock.ts`, `fields/city-rock.wgsl`). The rock is the elastic grid of Earthquake town
    (`fields/grid-elastic.wgsl`) on cells of 1 m: 220 by 90 m with a free top and a border that swallows the
    waves. A fault is a line at 60° from the click up to the rock's top. Its top 10 m break once and leave a
    step of about 0.75 m; below, 32 patches slip for 0.15 s each over 8 s and send out most of the shaking.
    The upper 14 m are weathered rock, four times as slow and half as heavy, and ring at about 1 Hz, as a real
    layer does. The rock's top hands its speed and its way to the soil on it and to the soil's held edges, and
    from there on only pieces push pieces. It goes one way: the rock does not feel the street. It steps once
    in about eleven slices of the city, rests until a fault slips and is laid to rest 18 s after, where it is;
    Replay puts it back. Squeezes run at 350 m/s and shears at 200 m/s in the sound rock, some twenty times
    slower than in real rock, so the way from house to house can be seen; the way the ground moves is larger
    than in a real earthquake for the same reason.
  - The step at the fault stays. The broad, low bulge that slip deep down leaves over the whole street is not
    kept: it fades in 3 s, which is an approximation. Near a fault the soil and the picture read the rock from
    2 m on their own side of it, as the grid of 1 m smears the edge.
  - A single patch 3 m wide close under the soil, slipping 2 m, shook the houses as hard, but by a bowl metres
    deep that opened under them and closed again, like rubber. With the ringing layer the rock more than 6 m
    from the fault's line moves by 0.35 m at most at the starting strength and is back within 0.05 m after 20
    s, and the houses fall by the shaking. They fall as the patches keep time with the layer's ringing: the
    same 32 in 6 s instead of 8 s left most of the houses standing.
  - Pieces of soil alone did not carry the wave: over still rock, even with stiffer soil and less loss, the
    farthest foundation moved at 5 to 14% of the speed of the nearest. With the rock it is about half or more,
    and in eight earthquakes at strength 1.6 it reached the houses in the order of their distance from where
    the fault comes out. Soft ground does not shake every house harder: at that strength, over 3 s and in
    eight pairs of runs, the two farthest foundations moved 1.07 to 1.26 times as fast on soft soil as on
    stiff, the office block 0.73 times and the others about alike. At the starting strength about as much
    falls on either: in five earthquakes on each, 1870 on soft ground to 1960 on stiff after 14 s, summed in
    per cent of each house. The brick house stands better on soft ground.
  - So the kind of soil is no choice on the card, but under All settings. What real soft ground does, to shake
    tall houses more and low ones less, came only in part. The weathered rock rings at 1.5 Hz under any soil,
    and soft soil swings at about that too. Soil of a fifth of the stiffness slid and shielded the houses.
    With rock that rings more slowly as well, soft ground swung at 1 Hz and stiff at 4, and in twelve
    earthquakes on each soil at strengths of 1.9 to 3.2 the office block fell in 6 of 24 on soft and none of
    12 on stiff, the light house in none and in 4; the brick house, the flats and the slim tower fell about as
    often on either.
  - A charge in the ground is 300 light pieces of hot gas in a hole of 0.9 m, at 60 m/s. They bounce off all
    but each other, push what they hit and leak out through cracks. A pressure pulse as in the air left two
    craters with a mound between them. Its fire is drawn on that gas and does not reach the air's; the pulse
    of a charge in the air moves only the soil's top metre.
  - A charge's size goes up to 16, over the whole city to 64, those of the ball, the stone and the shaking to
    4: a heavier ball fills the street, and a size of 4 shakes harder than any real earthquake.
  - It is heard from 115 m in front (`runtime/city-sounds.ts`). A charge is a blast (`model/blast-sound.ts`),
    muffled in a house and only a deep thump in the ground. For the rest the solver keeps two running totals
    by quarter of the street (20 m, or 63 m of the whole city) and kind of piece: joints broken, and energy
    lost by pieces stopped at over 300 m/s² (counted on the piece's own motion, so once however much it lands
    on). What they grow by in 0.25 s becomes one sound (`model/rubble-sound.ts`), never heard before the
    charge that caused it: at most three heavy hits, a soft roar under them and a few small pieces, so that a
    whole city is hardly louder than a street. Ten thousand equal knocks a second, as at first, were a noise
    without shape. One that would come late is left out. Slow motion spreads the hits out and keeps their
    tone.
  - In front of the whole city one stands before the middle of the picture (`beforePicture`), so what falls in
    the middle is heard there; zooming in brings nobody nearer. That holds until the microphone is dragged.
  - A microphone in each of the four city scenes can be dragged (`model/microphone.ts`); where it starts, the
    street sounds as without one. Under the street's line it stands in front, 8 m off at the line and 250 m at
    the lowest, spread over the ground that the picture has below it: 1.7 m, on soil down into the rock, and
    as much of the picture for the long street. The ground's rumble gets softer with distance too, but no
    later. Each quarter of the street is then heard from its own distance: later, softer (half of the
    difference in decibels, and nearer than 115 m a third for what falls, so a loudspeaker can play both ends)
    and, by the air's loss, duller. Only what starts after a drag is heard from the new place; what already
    sounds runs on.
  - Over a building it hangs in a room there. `runtime/city-room.ts` reads back which pieces of the front
    round it, 5 × 3.5 m, are still within a metre of their place in it (one that only leans keeps its panes,
    and is left behind from 2 to 4 m on), and `app/scene-ear.ts` sends all sound through what is left: panes,
    panels, walls and the open share, each by its share of the energy, then through a small dry room. As the
    frame goes, so does the room. Losses by octave are those of 6 mm glass, 25 mm plaster and 150 mm concrete
    in the UFC Noise and Vibration Control Technical Guide (US Department of Defense, 14 May 2026; pages 119,
    116, 114). Of the loss by which the room is quieter, half the decibels are heard, or nearly nothing would
    be. Brick counts as concrete. Left out: what comes through the building's own frame, other storeys and
    neighbours that stand between. Tests: `source/test/microphone.test.ts` (losses, room and places),
    `source/test/browser/main-city-sound.test.ts` (dragged while it is heard, a pane that breaks, houses of
    other streets), `source/test/microphone-scenes.test.ts` (where it starts and how far it goes) and
    `source/test/browser/scene-sound.test.ts` (no click).
  - Big city is an evening after rain (`fields/city-evening.wgsl`), seen from one place 230 m before the
    street and 22 m up. Set it off fires the drum that stands at the foot of the tallest tower. All is
    computed in one upright plane; the buildings run back from it by what `EVE_DEEP` says, broken pieces by
    1.2 m. The sides that run back are surfaces with a depth of their own (`eve_flank`): each piece draws
    those of its sides that look to the eye and that no joined neighbour covers. What stands there now is also
    drawn once a frame into a plan of 8 texels a metre, through which their shadows and the light on the
    street behind are found. What stands still, sky, rows of houses, street, cars, lamps and park, is drawn
    once for a view and kept while it moves, as in Blast wave (`createStill` in `runtime/air-pictures.ts`).
    Only drawn: all depth, that still picture, and the shade of a row of houses behind the eye. Fire and dust
    are flat. The other views stay as in the other streets.
  - Scenes (`model/city-scenes.ts`): `city-collapse`, `city-big`, `city-ground`, `city-quake`. Tests:
    `source/test/city-street.test.ts` (every street's buildings stand apart, with room for the ball),
    `source/test/rubble-sound.test.ts` (a whole city is hardly louder than a street) and
    `source/test/chip/city-grid.test.ts` (a beam held at both ends sags within 5% of the formula at both
    details; the city stands still by itself and gains no energy as it falls; the other streets stand still at
    both details and fall by their one cut; the dust settles instead of blowing away; a loose heap comes to
    rest; a runaway halts and Replay recovers; the ball keeps the time of a pendulum and its energy while it
    touches nothing, and loses the momentum that a slab it hits gains, without a gain in energy; a stone flies
    along the path shown and hands on its momentum and turn; the footings move as the ground does, and not
    without shaking; an earthquake set off again goes on without a jolt; every button does its thing twice; a
    charge in a room tears the frame round it, and more of it than one as near outside; a wall takes most of a
    charge off what is behind it; houses stand still on the soil; dug away under one side, the soil comes to
    rest and that house goes down; a charge 3 m down digs deeper than one at 1 m or 7.5 m; without soil, a
    click under the street sets the charge off on it; an earthquake under the street reaches one house after
    the other, on soft ground and on firm; the weakest leaves the street standing, the strongest does not; a
    fault leaves a step along its line and the rock beside it keeps its place; what fell never counts as
    standing again; in the whole city all houses sleep until a charge, the far castle still does when the wave
    is under way, and it stands and sleeps again after the office block has come down; the high-rises stand,
    and the taller one falls by a charge at its foot).
- <a id="bridge"></a>**Bridge and trucks (rsdav).** The row `bridge` (`runtime/bridge-grid.ts`, picture in
  `runtime/field-bridge.ts` and `fields/field-bridge.wgsl`) breaks a bridge the user draws. Its state is
  beams, not nodes, so it has an adapter of its own; the grid only carries how hard each beam works.
  - The bridge is the grid's `beams`: pairs of joints on a 2 m lattice (`model/bridge.ts`), at most 12 m long
    and 300 in all. A beam that ends on another, or passes a joint, is joined to it. One on the road's line
    carries the road, weighs five times as much and bends less easily. Every beam drawn or removed is one Undo
    step.
  - An edit shows the bridge as drawn, unloaded and still. The scene opens so. Drive (`trigger`) builds it
    afresh and sends the truck: 10 t first and up to 95 t, one step heavier after each that gets across, one
    lighter after a failure while the bridge has carried nothing. The best load belongs to the bridge as
    drawn, so Undo brings it back; it is not saved.
  - It broke as soon as a beam does, even if the truck still gets over, and the line under it names what ended
    that beam. It held when the truck is across and nothing broke, and folded when the truck fell though no
    beam broke. A gap means there is not road all the way. Stuck means less than half a metre in 4 s of the
    bridge's time.
  - The CPU (`runtime/bridge-solver.ts`) moves each beam as a string of masses about 1 m apart, with springs
    along it and between neighbours that resist bending, in steps of 1/4000 s (2600 a second still end the
    same, 2200 blow up). Beams turn freely at joints. Buckling is not a rule: a beam starts bowed by 1/500 of
    its length and gives way sideways by itself. Past its yield stress it stays bent, then tears.
  - Metres, tonnes and newtons, and the strength of plain steel (235 MPa). Not true to life: steel is six
    times stretchier, so that the give can be seen and long beams buckle at a sixth of the real load; the time
    slider starts at 0.6 of real time; there is one plane of beams, and the far side is only its picture.
    While whole, the bridge loses its swinging faster (1.2 a second) than once something is broken (0.15),
    which stands for joints and road that are not modelled.
  - The road's left end is bolted to the rock; its right end slides on a bearing and falls off after 0.6 m.
    With both ends bolted a bare road carried 38 t like a rope. Joints on the walls at 2, 4 and 6 m below are
    bolted too.
  - Orange is pushed, blue is pulled, and arrows point the same way. Up to half its limit a beam only takes on
    the hue, by four fifths the hue is full, and over the last fifth it glows and beats.
  - Beams pass through each other and through the truck, also in the wreck; only truck and road, and
    everything and the ground, touch. Waves and spray (`runtime/bridge-river.ts`) are only seen: the water
    slows what sinks but the splash pushes on nothing, and its drops fall differently each time.
  - A frame takes at most 0.05 s of the bridge's time, so a slow machine shows it slower, never otherwise.
  - It is heard from the bank, 100 m in front (`model/bridge-sound.ts`). The solver notes each axle that rolls
    onto the next beam, the energy that bending for good swallows, each tear, and what strikes the ground or
    the river. What comes within 0.1 s is one sound of at most five knocks. A beam rings with the tones that
    follow from its length, damped within some 25 swings, since longer it sounds like a tin can. Slow motion
    spreads the knocks out and keeps their tone.
  - Beside the truck's weight the reading gives the road's sag in mm, its lowest point under the line it was
    built on, as long as nothing is broken. Only drawn: sky, two mountain ranges, spruce woods, the rock of
    the valley's walls and the truck's body; its wheels and springs are the solver's.
  - Scene (`model/bridge-scenes.ts`): `bridge-trucks`. Tests: `source/test/bridge-solver.test.ts` (forces in a
    triangle truss within 3%; a beam's sag within 5% of the formula; a bridge at rest gains no energy; the
    weakest breaks first; the same end at 30, 60 and 144 frames a second and with uneven frames; joining and
    refusing beams; every way a crossing ends; a drawn bridge through save, Undo and Drive).
- <a id="sand"></a>**Lightning in the sand.** The row `sand` (`runtime/sand-grid.ts`, `fields/sand.wgsl`,
  picture in `runtime/field-sand.ts` and `fields/field-sand.wgsl`) lets a few thousand grains lie in a box, in
  a silo or on a heap. Its state is grains, not nodes, so it has an adapter of its own; the grid only
  publishes how hard each grain is pressed.
  - Grains are discs that touch as the loose pieces of the city block do: a spring with damping, friction as a
    spring that slips, and a hold against rolling, each touch with its own memory. What the city's kernel
    lacks is a force kept for each touch, a mass that follows the size, and walls.
  - The widest grain is 1.9 times the narrowest, or they would settle into a crystal. Real sand has corners;
    here the hold against rolling stands for them, at 0.12 of the friction, so Friction changes both. With
    more of it arches block even wide outlets.
  - Lengths are metres and grains 0.18 to 0.5 m wide, so all falls as slowly as a house would. Touches are
    soft enough that grains at the foot of a full box overlap by about 2 %. A step is 1.1 ms for each metre of
    a grain, which makes some 35 steps in a frame at 120 Hz with the grains the scene opens with.
  - The walls are lines with round ends (`sandWallsOf` in `model/sand.ts`). The hand moves the plate, the wall
    on the right or a fist of its own. It follows the mouse within about 0.02 s, with 20 times the force while
    nothing pushes back, and less the more the sand does, so a jammed box stops it. Plate and wall stay where
    they are let go. The fist grows out of nothing among the grains and pushes them aside gently; a tap is a
    short one.
  - The sand settles for 2.4 s before the clock starts, and that state is kept for Refill. A silo's floor
    sinks by 0.12 m meanwhile: sand that is poured in slides down the walls as it packs and so hangs on them,
    which grains let go all at once do not.
  - Pour lets rows of eight go at the hand, each grain only where there is room. 2000 wait at the start, and
    what rolls out of the picture joins them.
  - Forces draws each grain as a disc of clear plastic between crossed filters, from the pushes at its rim
    (Flamant's solution for a point load; the pull that a free rim adds is left out), in the colours of the
    city block (`fields/fringes.wgsl`), with a line along each push over it. The colours have a scale for each
    place (`sandFringe`), so box, silo and heap do not compare by colour.
  - The readout divides what floor and walls carry by the weight of the sand. Pushing makes it more than 100
    %.
  - Scene (`model/sand-scene.ts`): `sand-chains`. Tests: `source/test/chip/sand-grid.test.ts` (floor and walls
    carry the weight within 1 %; the load on a silo's floor levels off with filling, but not without friction;
    the slope follows friction; the silo stays shut, blocks when narrow, lets go at a tap and runs when wide;
    pouring and Refill).
- <a id="building-fall"></a>**Falling building.** The row `building` (`runtime/building-grid.ts`, solver in
  `fields/building.wgsl`, picture in `runtime/field-building.ts` and `fields/field-building.wgsl`) is a block
  of four houses, or a single one (`place`), in three dimensions that a click blows up or throws a steel ball
  at. Nothing happens before the first click.
  - Block (`model/building-block.ts`): a tower of ten storeys, flats and two brick houses, 4,008 boxes and
    7,348 joints. At rest nothing is worked on. The card asks for only the tower, then for as many as one
    charge can. Run on the graphics chip:
    - A charge of 0.85 at the foot of the tower's right side brings down that alone, four times of four. At
      size 1 it falls against the flats and tears out some of their brick, which is also what Set it off does.
    - The biggest charge on the ground in the lane, 4 to 5.5 m in front of the tower, brings down the tower
      and both brick houses. The flats go only if the tower falls on them well: in 14 of 20 tries at six
      places there less than a quarter of them was left. One metre farther out the tower stays. One metre
      nearer the flats stayed in all of four tries, and at size 1.2 the tower did as well.
  - The single house (`model/building.ts`) is invented: 13 x 9 m, seven storeys, 2,282 boxes of concrete,
    brick and glass and 4,232 joints. A joint pulls, presses, shears, bends and twists, and breaks beyond what
    its material bears, concrete only down to its steel; loose boxes push and rub on each other and on the
    ground. The step is 0.8 ms; at 1.25 ms the stiffest joints fly apart. The house settles under its weight
    once, and Replay goes back to that.
  - **Set, not found:** the joints are about 40 times softer than real concrete, so the house bends some six
    times as far and swings once in 1.5 s; stiffer ones need shorter steps. Pieces with all their joints lose
    sway at 0.25/s, 3 to 5 % of what would stop a swing at once, as in real buildings. Loose pieces do not.
  - **Steel in the concrete.** Every joint of concrete has bars. Concrete tears at 2.6 N/mm² (EN 1992-1-1,
    C25), where it was cast in one go at 2.5 times that; from then on only the bars pull, up to 500 N/mm² of
    their own area (B500B). Bent, half of them do, on a lever of 0.8 of the depth. Rules of thumb give floors
    some 90 kg of steel in a cubic metre and columns 120: 0.55 % each way and 1.3 % along. They tear after 5
    cm. That is the 5 % that steel of class B stretches at least (EN 1992-1-1, annex C), all along a piece of
    a metre, and also the turn of 0.2 that UFC 4-023-03 expects of floors that hang. A real crack stretches
    the bars over a shorter length, so ours tear late rather than early.
    - Where the concrete is sheared off or crushed, all bars go on as ropes between the two pieces; where they
      were bent too far, those on one side tear and the other half goes on. The pieces then touch as loose
      ones do. Bars that press or buckle are left out.
    - The softness of the joints hardly matters here: ours yield after 5 mm on a metre, real bars after 2.5,
      and both tear after 50. What bends before anything yields bends too far, as ever.
    - Of ten charges at the single house all brought it down within 1.5 s without steel. With it five do,
      after 2 to 4 s, and five leave 70 to 90 % standing, where 70 to 350 of 819 pieces of floor sag by over
      10 cm. In a fall 40 to 80 joints hold by their bars alone after 0.5 s and some 300 in the heap.
    - Energy: from one search to the next it rises by at most 0.08 % of all there is, where torn pieces begin
      to touch, no more than without steel.
  - What stands with broken joints loses its last slow swaying (below 0.2 m/s) as rubble does, or stumps of
    brick would swing on for minutes and keep all of the house awake.
  - **Charge.** It bursts a metre behind what the click meets. Pressure over distance, its decay and how long
    it lasts follow Brode, Numerical Solutions of Spherical Blast Waves, J. Appl. Phys. 26, 766 (1955): eqs.
    16 and 17 for the peak, his curves for duration and impulse fitted within about 10 % (the impulse is some
    25 % low beside the charge). A face that looks at the charge feels the reflected pressure, which is exact
    for a shock in air: `2p(7+4p)/(7+p)`, with p in the air's own. Everything scales with one length, so sizes
    are only relative. The front gets to a place as if it had been as fast all the way as it is there, so near
    the charge it is a little late.
  - **Shelter is an estimate without a source:** each piece on the straight line between charge and face lets
    30 % of the pressure through (`SHELTERED`). Waves do not bounce, bend round corners or fill rooms, and the
    pull after the pressure is missing. So a closed room is hit less hard than a real one.
  - A pane bursts at a tenth of the air's pressure, more or less by chance, or when a joint of it breaks. Its
    24 shards then fly by a formula with the air's drag: they go through floors and press on nothing.
  - At the starting size, about half of the charges at the ground floor bring all of the single house down;
    one on the roof leaves about 90 % where it was, one in the street 10 m off breaks windows and some brick.
    The smallest breaks little more than windows. Still standing counts concrete and brick within a metre of
    where they were built.
  - **Accepted misses:** the house trembles at 1.4 mm/s before the first charge, not below 1. After 20 s the
    heap lies nearly still, but single pieces can roll on, seldom at over 1 m/s. In nine falls on the graphics
    chip none to nine pairs of pieces ended 5 to 9 cm in each other, before the steel hardly ever one. Why is
    not known; the two never shared a joint. A fall differs in detail from the last one with the same charge.
    From a ground-floor charge nearly all stays within 45 m, but single pieces find a way between the
    neighbours.
  - **Street** (`streetBodies` in `model/building-street.ts`). Neighbours, trunks and lamp posts are boxes
    that never move or break; leaves and lamp heads let everything through. A car is two boxes of about a
    tonne in all, which rubble, a ball or a charge pushes and turns over, but it does not bend. These boxes
    are too long for the bins of the neighbour search, so every piece looks at the cars, and at the rest once
    it is off the plot.
  - **Speed.** In the heap a piece has 95 others in the bins round it, 19 of them near enough, 4 listed and 3
    that touch. Each bin entry carries its place, so one read rules most out, and of a listed pair the faces
    are asked before the 40 corners. The dust is drawn at half the picture's size behind a depth of its own,
    with its noise worked out once.
  - **Ball** (`tool` 1). A click throws a steel ball, 1 m in radius at size 1, from the side of the eye and at
    most 16 m away, so that it is where the click was 0.6 s later, at about 27 m/s. It weighs what steel
    weighs, keeps about a fifth of its speed when it bounces, rolls on, and stays; the seventh takes the place
    of the first. Thrown rather than swung: it reaches every side, floor and heap, and a swing on a chain as
    long as the house is high would take 3 s to arrive. It starts nearer if another house is in its way. A
    small one makes a hole. What a hit on the ground floor brings down depends on the columns in its way:
    mostly nothing at size 1. Throw it aims at the end of the single house a storey up, which brings all of it
    down, and at the tower's near columns, where two bring it down.
  - **Sleep.** What has not gone farther than 3 mm in 0.5 s sleeps: no kernel works on it, and it keeps its
    place and its forces. Woken all at once, a heap stirs by at most 9 mm. What moves farther keeps awake all
    it touches. All that hangs together by joints sleeps and wakes together; when each piece slept alone, two
    thirds of a house without its columns hung from its sleeping roof. Which pieces hang together goes from
    joint to joint, one further each search, and is taken over every 64 searches; the farthest are 45 joints
    apart. While a house falls all of it is worked on. With steel it stays awake longer than without: in ten
    tries at the single house 790 to 1,460 of 1,835 pieces were still worked on at 12 s, on the block 1,300 to
    2,600 at 12 to 14 s. Five of six standing ruins slept after 20 to 30 s.
  - What tears apart does not feel each other until the next search, and by then a wall can be stuck in a
    slab. At 0.8 ms and 8 steps that left ten pairs stuck in twelve falls of a brick house; at 5 steps, one or
    none. Pushing stuck pairs apart as wholes made it worse.
  - A blow at the foot of the tower runs up its frame and loosens the brick between the floors, storey by
    storey within 0.08 s. The frame above the first floor stays whole at size 1. Real mortar is weaker than
    ours, so that is no fault of the joints; a piece shows a broken edge only once it is 3 cm from its
    neighbour.
  - The middle piece of a broken column still has all its joints, and two such pieces used to be left out of
    the search: they ended up to half a metre in each other. Now all that came closer to each other is looked
    at.
  - **Drawn, not computed:** the flash, fire and smoke of the charge, its soot, all that is in the rooms, and
    dust. Bars are drawn where the solver has them, four times too thick and bent by a formula; ends of torn
    ones are only drawn. Dust rises where a joint of concrete or brick breaks and where a piece lands hard,
    never on a timer, but how it spreads is a formula. So are the rough broken edges and the evening light.
  - Forces colours each piece by the pull and pressure in its joints and contacts, in the colours of the city
    block (`fields/fringes.wgsl`): more colour rounds, more load. Walls that carry little are see-through, so
    that the columns show. Movement shows shifts of standing parts 20 times larger.
  - It is heard with the falling city's sounds (`model/building-sound.ts`, `model/rubble-sound.ts`) from as
    far off as that, 115 m, at the side from which the picture shows the houses. The picture has no
    perspective, so its eye stands nowhere, and on the pavement a bang would come before it can be worked out.
    So turning swaps left and right for what starts after it, while zoom and tip change nothing. The charge is
    read back once, as only the shader knows where it burst; `building.heard` counts broken joints and the
    energy that landed, by quarter of the ground and material. What they grow by in 0.25 s becomes one sound,
    never before the bang. **Chosen:** the size a charge sounds (a quarter of what its front says, like those
    in the city), how much each landing counts and how loud all of it is (a collapse is as loud as one there,
    and single late pieces are still heard), and that the single house is heard three times as wide as it is.
    Test: `source/test/building-sound.test.ts`. A ball has no bang, only what it breaks and what lands. What
    hits a car or a neighbour is not told apart.
  - Charges clicked in quick succession go off one after the other, 0.15 s of the house's time apart. The last
    three push at once, so that a front on its way reaches its end. The last 16 are drawn, each with its
    flash, fire and soot; then the oldest gives way.
  - Once all is slower than 3 cm/s and 20 s have passed, nothing is worked out until the next charge.
  - It starts in real time: at a pace of 0.6 things fall as if gravity were 0.36 of ours (the pace squared),
    and with the slow motion of a busy chip on top it looked like the moon, where it is 0.17.
  - It works out about 25 steps for each picture at 50 a second. **Speed is not measured yet**: from the times
    of the single house a step of the falling block should take about 0.4 ms.
  - Scene (`model/building-scene.ts`): `building-fall`. Tests: `source/test/chip/building-grid.test.ts`
    (stands still, sways and calms; falls without energy from nowhere, lies nearly still after 20 s, not in
    the ground; Replay; small charges add up; nothing ends inside a neighbour; a ball hits where the click was
    and pushes a car) and `source/test/building.test.ts`.
- <a id="glass-tension"></a>**Glass under tension.** The row `glass` (`runtime/glass-grid.ts`, solver in
  `fields/glass.wgsl`, picture in `runtime/field-glass.ts` and `fields/field-glass.wgsl`) breaks a toughened
  or a plain pane of 80 x 50 mm with a hammer. Everything waits for the first blow.
  - The pane (`model/glass-pane.ts`) is 39,675 irregular cells about 0.34 mm apart, rigid and joined along the
    sides they share by springs across, along and against bending. On the city's square pieces cracks would
    follow the lattice. It is there twice, as the skin of both faces and as the core, twice as thick; springs
    hold the two together, and a joint that breaks in one breaks in the other.
  - Toughened glass froze with a stretch of its own in each layer: the core is pulled by 0.27% of the
    stiffness and the skin pressed by twice that, so the two cancel. A plain pane is the same glass without
    it. Seen through, the two cancel as well, so the spots between crossed filters are only what uneven
    cooling left (`uneven`).
  - Forces takes the colours once round at 100 N/mm², about five times what real glass of this thickness
    needs, and leaves the weakest stress dark. At the real scale the echoes of the blow, which run to and fro
    for long, coloured all of the pane. Push and pull (`skinView` tension) shows the mean stress in the core
    with the colours of the air's pressure (`fields/push-colours.wgsl`): the toughened pane's hidden pull, and
    how it lets go behind the cracks. Cracks colours each crack by the microsecond after the last blow at
    which it opened; those of blows before it are grey.
  - A joint tears once it carries more than the glass bears: little at the scratched skin, much inside, least
    beside a crack, each by chance up to a quarter more or less. The chances are the same in every pane, so
    that two blows can be compared. Broken, the two cells only push each other, from the stress they had:
    measured from where they were cut, breaking made energy out of nothing, as did joints that could turn like
    a hinge.
  - **Set, not found:** a joint takes the time that a crack of 1.5 km/s needs along it. Without that, the pull
    in the core broke one joint a step, at five times the speed of sound. The front in the toughened pane runs
    at about 2.1 km/s, as the next joint can start to tear before the last is through.
  - The strength beside a crack belongs to the size of the cells (it falls with the root of a longer one) and
    sets the size of the crumbs. About half of the toughened pane ends in crumbs of more than 0.4 mm² and the
    rest in single cells, finer than real crumbs.
  - The default blow splits the plain pane and leaves the toughened one whole at the three places tested.
    Elsewhere a crack in the plain one can stop before it reaches the rim, and close to its rim the toughened
    pane can break from it. From about 1.15 it breaks inside too, and then all over.
  - Not in it: gravity, bending of the pane as a plate, and touches between pieces that were not neighbours,
    so crumbs can slide over each other. The step is 0.007 µs; a frame takes at most 128, so the fastest times
    run slower on a slow screen. At 10 µs a second time is 100,000 times slower than real.
  - It is heard from half a metre (`model/glass-sound.ts`): the hammer's tick, then what the shader counts as
    torn in 0.15 s by four strips of the pane. Little of it snaps once or twice, over 2 m of crack a second it
    is one rush, and the first such moment bangs. Time runs 100,000 times slower than real but each sound
    keeps its own tone, so a pane that is gone in 0.1 ms is heard for some seconds.
  - Scene (`model/glass-scene.ts`): `glass-tension`. Tests: `source/test/chip/glass-grid.test.ts` (skin and
    core cancel and nothing breaks by itself; one blow splits the plain pane and not the toughened one, at
    three places; a harder one leaves shards of the one and crumbs of the other; the front stays below twice
    the set speed; the same blow does the same again).
- <a id="wine-glass"></a>**Shatter a wine glass.** The row `wine` (`runtime/wine-grid.ts`, solver in
  `fields/wine.wgsl`, picture in `runtime/field-wine.ts` and `fields/field-wine.wgsl`) lets a loudspeaker
  shake a wine glass at its own tone until it breaks. Everything waits for the user, and the loudspeaker is
  silent until it is switched on.
  - The bowl (`model/wine-glass.ts`) is a thin shell of revolution whose shape and wall were chosen. How it
    swings as an oval, its tone (677 Hz empty), the pull at the rim (112 N/mm² for each millimetre out) and
    how well sound catches it follow from stiffness and weight. Water is a load that moves with the wall: it
    lowers the tone to 628 Hz half full and 313 Hz full, within 6% of the measured shares (arXiv 1801.07514).
  - While it is whole only the size and the phase of that one swing are worked out, in the scene's own time.
    At 120 dB and its own pitch the rim goes 0.27 mm out; Skeldon and others measured 0.25 mm (Am. J. Phys.
    66, 1998). Five hertz beside it, even 145 dB does not break it.
  - **Set, not found:** how long it rings (Q 4000 for the oval, 1500 for the tones above); the pull that its
    rim bears for a second (weak 120, strong 240 N/mm²; held for longer it bears a little less); how far a tap
    sends the rim, 0.5 mm, twice what was measured for a moderately hard one.
  - **Differs from Skeldon:** his glasses went 1 to 2 Hz flat as they swung far. This bowl goes sharp, by 0.17
    Hz for a millimetre and with its square. "Speaker follows the glass" keeps to either.
  - The rim is drawn 8 times as far out as it goes and about once a second, as a flashing lamp would show it.
    The true millimetres stand beside it. The first fractions of a millisecond of the break are drawn larger
    too, which then fades: shards fly as far as they fly.
  - It breaks as 5,287 stiff cells about 2.2 mm apart, joined along their sides, from the moment when the bowl
    is round and fast. A quarter swing later, as the rim turns back, the weakest joint near the rim gives way,
    and cracks run on wherever the wall is pulled harder than it bears. Beside a crack that is what the
    toughness of glass gives for cells of this size. No crack runs faster than 1.5 km/s. A step is 0.08 µs, a
    frame takes at most 64, so on a slow screen it breaks slower. The cells ring 5 to 6% higher than the
    shell.
  - Joints tear along the borders of the cells, so where a crack runs is known to about a cell. It is drawn as
    the smoothest course near them (`wine_course`): the corners that cells share are moved, by a millimetre or
    two, so that both sides of a crack still fit together. It goes straight on through a fork, and the branch
    that came last ends there. A side branch of a single joint is not drawn. This is drawing alone: what
    breaks, when and into how many pieces comes from the cells.
  - After 0.9 ms of cracks each piece is stiff, flies on, falls and comes to rest. Pieces pass through each
    other. The further the rim swung, the more pieces: some 250 to 400 at 1.4 mm and 1,400 to 1,650 at 2.7 mm,
    a few of them large. A joint's strength is by chance, other in each new glass.
  - A glass with water does not break here, since its splash is not worked out. When an empty one would have
    broken the loudspeaker stops, and the reading says so.
  - It is heard softly whatever the decibels say (`model/wine-sound.ts`): the tap with the glass's first four
    tones, the loudspeaker, the cracks as in the pane above, and shards that land.
  - Not in it: the glass on its foot swaying, the row of glasses and other swings than the oval at the break.
  - Scene (`model/wine-scene.ts`): `wine-glass`. Tests: `source/test/wine-glass.test.ts` (tone, water, swing
    and break against the measured ones; first crack near the rim; pieces fall onto the table) and
    `source/test/chip/wine-grid.test.ts` (still until a tap; breaks at its tone and not beside it; no energy
    from nowhere; water holds; a new glass is whole and silent).
- <a id="glass-drop"></a>**Prince Rupert's drop.** The row `drop` (`runtime/drop-grid.ts`, solver in
  `fields/drop.wgsl`, picture in `runtime/field-drop.ts` and `fields/field-drop.wgsl`) drops molten glass into
  a jar of water, lays it on an anvil and waits for a hammer or pliers. Nothing starts before the first click.
  - The drop (`model/glass-drop.ts`) is 45 mm long with a head of 10 mm: 5,722 irregular cells about 0.5 mm
    apart and 36,363 springs, solid all through. They stretch like glass, but always thin by a quarter of the
    stretch.
  - **Cooling is worked out:** heat flows from cell to cell and into the water, hard glass shrinks, and glass
    above 555 °C gives way to what pulls at it. So the skin ends pressed by about 550 N/mm² and the core
    pulled. Real drops were measured at 400 to 700 (Aben and others, Appl. Phys. Lett. 109, 2016). It runs
    twice as fast as real, 2,625 beats of 4 ms with one slice of the springs each.
  - Then the forces come to balance in 90 µs, about 5,300 slices, while the drop is carried to the anvil.
    After a third of that the thin tail would still tear by itself, so hammer and pliers wait until it is
    done.
  - A joint tears on the mean stress of its two cells, not on its own spring, which lies askew. A drop then
    breaks only where a crack gets into the pulled core. Any nick in the head would do that too, so there is
    no tool that scratches it, and the blow ends at 10 kN: at 15 kN the quenched head broke in a trial.
  - **It goes to powder by the energy in it:** joints in the pressed skin, and those whose neighbours tore
    first, lost their pull before they were through, and more than half of the drop hung together. Now a cell
    with more energy frozen in than it takes to part it from its neighbours (0.0076 N/mm a face) comes apart
    whole as a crack passes it. A cut tail then tears over 99.9% of the joints.
  - Before each blow a whole drop lies again as it did at first. Each blow turns it a little, and hammer and
    anvil, which are only two forces here, turned it further with the next: after three or four blows that
    burst it.
  - A slowly cooled drop has no stress at all. It cracks from about 6 kN, and a snip only cuts it. Once a
    fifth of its joints have torn it takes no more blows: the third would throw loose cells away far too fast.
  - **Set, not found:** a crack runs at most 1.9 km/s, as measured in real drops at 1.45 to 1.9 (Chandrasekar
    and Chaudhri, Phil. Mag. B 70, 1994); without that it ran at 37. The front then comes out at about 1.7.
    Set as well: the strengths (100 N/mm² at the skin, 1,000 inside, each by chance up to a quarter more or
    less), the heat that the water takes, and the shrinking of 18 millionths a kelvin, which goes with the
    beat of 4 ms: finer beats press the skin by up to 655.
  - Once all is torn, each cell flies on its own, slowed by the air like a crumb of 0.2 mm and thrown back by
    the anvil. That time gets faster and faster, up to 25 times slower than real. Crumbs do not touch each
    other.
  - **Only drawn:** the workshop, the tools, steam and bubbles, the way to the anvil, four chips for each
    crumb, and in the running front the fine cracks, the ragged edge and its light. Where the front is comes
    from the solver. Light bends in the drop and in the round jar; after its first way through the drop it is
    only a soft glow.
  - Forces takes the colours once round for 600 N/mm² over 1 mm, about a third as often as real glass, or the
    lines would be too fine to see. Push and pull cuts the drop lengthwise.
  - It is heard as the pane is (`model/glass-sound.ts`), by four strips along the drop.
  - Scene (`model/drop-scene.ts`): `glass-drop`. Tests: `source/test/glass-drop.test.ts` (stress of the skin,
    nothing by itself, speed of the front, a slowly cooled drop) and `source/test/chip/drop-grid.test.ts` (the
    same on the graphics chip, and the hammer).
- <a id="force-lab"></a>**Force lab.** The row `plastic` (`runtime/plastic-grid.ts`, solver in
  `runtime/plastic-solve.ts` and `fields/plastic-solve.wgsl`, hand in `fields/plastic-grid.wgsl`, picture in
  `runtime/field-plastic.ts` and `fields/field-plastic.wgsl`) loads a flat shape of clear plastic: a hook, two
  gears, a wrench, a plate with a hole, one with a crack, and a disc between two plates.
  - The shape (`model/plastic.ts`) is a set of distances to its edges. From them come how much of each of 1024
    x 768 square cells is filled and the outline that is drawn, so the edge stays sharp however near one
    looks. Steel parts are 100 times as stiff as the plastic, far less than in truth.
  - It is flat (plane stress), elastic and always at rest: no waves run through it. Conjugate gradients, each
    round made better by one pass over eight grids from fine to coarse, find the rest state for a pull of 1 to
    the right and one up at the held spot, both at once. Everything else is a mix of these two, so a drag
    costs nothing new; only a new hold does (35 rounds, 7 a frame, which leaves at most 0.01% in any of the
    six; at 400 times the stiffness of steel the cracked plate still had 4% after 28). The second grid takes
    the mean of four cells; the coarser ones have matrices worked out from the finer ones.
  - Each node is told apart from its neighbours before the stiffness counts. With plain sums the rounding
    pulled on a body that only shifts: a bent bar carried 1% too little and the rounds doubled.
  - The sums run over all nodes, so a node that a crack has emptied must hold nothing (`resume` clears it).
    Its old numbers made every step length a little wrong: the rest state drifted and cracks forked.
  - How the spot gives (2 x 2 numbers) turns the hand's way into the force, so the spot stays under the hand.
    The hand stops where the mean stretch over a millimetre reaches 10% or a part has turned by 10 degrees;
    past that neither the plastic nor the sum of two pulls would hold. Newtons follow from thickness and
    stiffness.
  - The plastic is a soft polyurethane: 4 N/mm² (1.5 to 12), it narrows by 0.46 of its stretch, and its light
    is delayed by 3000 nm for each millimetre and N/mm². Rubbers keep that number when they are made stiffer.
    Bends are as large as in truth. For the same force neither thickness nor stiffness changes the stripes;
    for the same way of the hand both do.
  - Light: circular filters, dark. What passes is sin² of half the delay for every colour, seen by an eye
    (`model/polarised-light.ts`), so the order of the colours counts the stripes; past about eight they turn
    pale, as in truth. Yellow is a sodium lamp's 589 nm, dark at every whole wave.
  - Gears push through one flank of their teeth, which one follows from the way the hand turns its gear, and
    the other lets go. The disc is only pressed: the upper plate runs between rails, and a hand that goes up
    lets go. The wrench sits firmly on its nut and the hook on its peg: with parts that only touch there, the
    touch ran on into the corners of the nut and the wrench slid.
  - Hook, wrench and both plates tear (`model/plastic-crack.ts`). A crack is a drawn path that empties the
    cells it crosses, 8 cells (1.9 mm) at a time, with a new rest state after each step. The load at its tip
    comes from the shift in a ring 5 to 13 cells round it (interaction integral), so the few wrong cells at
    the tip do not count: within 1.2% of the handbook (Tada) for a straight crack in a plate 256 cells wide.
    It turns to where the pull round the tip is greatest (Erdogan and Sih).
  - A step is cut over 8 frames, about a cell each, so the crack runs on in every frame and every frame does
    the same work: 2 rounds, then 4 more after the last cut, before the tip is read. That is enough because
    each cut starts from the best mix of the two shifts so far (`mix`), which catches a piece that swings
    wider at once: the tip load stays within 3% and the direction within a degree of the state at rest.
    Without the mix 16 rounds were up to 30% off, and 42 in one go made the picture stutter.
  - The passes cover only the box that the shape fills, a cut renews the coarser grids only round itself, and
    the coarsest grid is solved within one group.
  - Set, not found: how much the plastic bears. A crack opens at 4% mean stretch over a millimetre and runs on
    at a tip load of 0.18 (stiffness times the root of a cell, about 30 J/m² at 4 N/mm²). Real rubber takes
    far more of both, and there the bends would be too large for this solver.
  - A crack outruns every hand, so the hand's pull goes only as far as the plastic bears; it grows as the
    crack does, up to where the hand is. A crack that needs more than the hand gives waits.
  - At the hand's limit a crack that has begun runs straight on. That rule is only there so that something
    parts at all: the wrench, and the last bridge of the cracked plate, on which the piece swings.
  - On the hook hang brass discs of 50 g (`model/plastic-load.ts`), six in all. Their pull is worked out: a
    pendulum of 5 cm that a new disc sets swinging. It is the force itself that goes to the solver (mode 4 in
    `fields/plastic-grid.wgsl`), not a way as the hand's is, so nothing gives when a crack opens: at 4 mm the
    hook bears about 135 g, and with 150 g the load at the tip goes from 1.2 to 15 times what tears while the
    crack runs through. No rule carries it on; one says that no second crack opens before the first is
    through, for a real one is far too fast for that, and four at once ran into each other. Stress and tips
    count the whole weight, but the bend is drawn only to 1.6 times the hand's limit; past that the sum of two
    pulls would blow the hook up.
  - There is one held spot, so a hand that takes the hook sets the weights down, and they hang there again
    when it lets go. A new load, thickness or stiffness after it tore is a new hook.
  - The torn half and the weights fall as stiff bodies onto the bench, bounce and tip over (free fall, blows
    at the corners of their outline). They pass through each other. Set: how gently a disc is hung on (0.35
    s), its first swing (4 degrees), a last trace of swing, what comes back of a blow (0.3) and the friction.
  - The workshop (`fields/field-plastic-room.wgsl`) is a picture: a light table with its filters on a bench at
    sunset, a rule in millimetres with its centimetres numbered. What stands still is drawn once a view and
    kept. Drawn, not worked out: the crank of the gears, the screw that pulls the plates and presses the disc
    and the nut that turns with it (they follow the hand), the discs that hop after a blow (higher after a
    harder one), dust and the light in the plastic's edge. "Only colours" shows the stripes without all this.
  - The upper grip of the plate with the hole runs on rails, so both sides tear alike. The cracked plate's is
    free, so its crack curves. The gears stay just below the strength up to the hand's limit and the disc is
    only pressed: neither tears, and their hints promise nothing. "Can tear", "Keep holding" and "One colour
    of light" are in the object's settings. "Can tear" off lets one study loads up to the hand's limit; "Keep
    holding" keeps the hand's place, so a crack can run on without it.
  - Drawn, not found: the swing back when the hand lets go or the hook tears (the real one takes some
    hundredths of a second), how fast a crack runs, and how a torn piece catches up with the hand and falls.
    Under the hand an upper half falls back onto the lower one and can be picked up again; other pieces fall
    on the bench, where a new hold clears them away.
  - It is no second sand box: the sand shows which grains carry a pile, this shows where one piece would
    break.
  - The shapes are 24 cm wide.
  - Scene (`model/plastic-scene.ts`): `force-lab`. Tests: `source/test/chip/plastic-solve.test.ts` (3.03 times
    the pull beside a hole a tenth as wide as its plate within 2%; even stripes in a bent bar within 0.4%; a
    squeezed disc within 2%), `source/test/chip/plastic-grid.test.ts` (the spot follows the hand, its limit,
    the swing back, both flanks of the gears, the disc's middle by its force, the tip load at rest after the
    rounds of a frame, nothing torn at the opening pull, a hook torn in two and whole again, 100 g that hang
    and 150 g that tear it through, the picture in its workshop and alone),
    `source/test/chip/plastic-crack.test.ts` (tip load against the handbook, a slanted crack, a pull that does
    not give way), `source/test/plastic-crack.test.ts` (turns, new cracks), `source/test/plastic-load.test.ts`
    (the weights' pull, the fall) and `source/test/plastic.test.ts`.
- <a id="motor-lamps"></a>**Motor and generator.** The row `motor` (`runtime/motor-grid.ts`, picture in
  `runtime/field-motor.ts` and `fields/field-motor.wgsl`) is an electric machine cut across: a round magnet
  between three iron teeth with a coil each. Turned by hand it lights the lamps of a street; on a battery it
  turns a fan.
  - It is a machine that was built and measured: J. Ma and Z. Q. Zhu, "Mitigation of Unbalanced Magnetic Force
    in a PM Machine with Asymmetric Winding by Inserting Auxiliary Slots", Table I, with the teeth read off
    their Fig. 1. The steel is Cogent's M400-50A by its data sheet.
  - `model/magnetic-sheet.ts` solves such a section on the processor: the magnet by formula and what iron and
    coils add on a grid, as on the magnet table, but with coils that carry current and iron that fills up.
    Rounds of Newton's method take 0.7 of a step each; whole steps swung between two fields for ever at the
    knee of the steel's curve.
  - Nothing in the scene changes iron or windings, so the field is not solved while it runs. Any angle and any
    currents are a sum of six fields (`machineFields`): one and three times round with the magnet, and two of
    the coils. They were solved on 512 x 512 cells, and `source/model/motor-fields.bin` holds them on nodes
    twice as far apart (334 kB). `node tooling/motor-fields.mjs` makes that file again; a unit test fails when
    the machine no longer fits it. The sum is 0.7 % off a field solved for the moment (root mean square, of
    the largest A) without current and up to 4 % at 200 ampere-turns, where the iron fills up more than the
    sum knows. The scene stays below 230.
  - A field solved live was tried on the processor (2026-12-27) and does not fit into 3 ms a frame. Each frame
    went on from the last two, at 1.2 turns a second and 60 frames. Errors as above, on 256 cells with 150
    ampere-turns; the milliseconds are an estimate, `poisson-solve.wgsl`'s passes at the 0.013 ms that one
    costs in the water scene. 3 ms buys one round of three steps, less than the first row:

    | Rounds x steps | Passes | Estimate | Error     |
    | -------------- | ------ | -------- | --------- |
    | 1 x 4          | 304    | 4.0 ms   | 8 to 11 % |
    | 1 x 8          | 592    | 7.7 ms   | 9 %       |
    | 2 x 8          | 1,184  | 15 ms    | 3.5 %     |
    | 1 x 16         | 1,168  | 15 ms    | 1.1 %     |

    Solving the six fields on the chip when the scene opens takes eight solves of 20 rounds and 24 steps, by
    the same estimate about 4 s of its time at every start instead of the file. Torque never comes from a grid
    while the scene runs: it is wrong by up to 7 mN·m by where the edges fall on it, more than the teeth pull.
    `poisson-solve.wgsl` was not touched.

  - `model/motor.ts` turns the magnet and moves the three currents by six numbers: flux, resistance,
    inductance, inertia, friction and the teeth's pull. A step takes the middle of everything, so what the
    hand and the battery put in comes out as light, moved air, heat and motion to 1 in 10,000. Flux and
    inductance come from the solved field. Against the paper's calculated values the flux is 2 to 4 % high and
    the torque at 10 A 4 % high; the teeth's pull came out at half of theirs to a tenth more, by how the grid
    lies, so theirs is used. With the numbers of a maxon EC-max 30 (272766) it runs at the data sheet's speeds
    within 1 %.
  - Set, not found: 100 turns a coil, lamps of 12 ohms, the battery's 3.4 ohms, a small flywheel, friction,
    how soft and how strong the hand is (0.12 N·m a radian; it slips beyond a quarter turn, at 0.13 N·m,
    enough to stop the machine on its fullest battery), and how bright a lamp looks for its watts
    (`lampGlow`), so that a slow first turn already lights them. A lamp's thread keeps its heat for 25 ms,
    half a second of the picture, and its ohms do not change with it: turned slowly the houses flicker, let go
    they fade. The fan takes 3 W at 1000 turns a minute and more with the square of the speed, as one 28 cm
    across would. The battery reaches each coil as a sine in step with the magnet, which is what fast
    switching makes on average.
  - Shown 20 times slower than it runs, and the card and the readout say so. The watts and turns a minute are
    those of the real machine.
  - Picture: every edge is worked out for each pixel, and A is a smooth curve through the nodes, so field
    lines have no steps at 5120 pixels. A drawn wire stands for five turns. Crosses and dots and the marks
    along the leads show which way the current goes; the marks keep its pace, slowed. The amber arc in the gap
    round the magnet runs from where the hand took hold to where it is now: that is the drag.
  - Setting: a workbench at a window, and a street in the snow. Calculated is how brightly each house is lit:
    houses hang on the three coils by turns, up to four on each, and all of one coil are equally bright. The
    fan turns with the magnet. Drawn only: the snow, clouds and hills, the light on snow, walls and bench, the
    bench and what lies on it, the edges of the sheets, the paper in the slots, the way of the leads, the
    belt, and the fan, which is smaller than its watts say. Flat, so the ends of the coils and the field
    beyond the section are left out.
  - Goal on the card: twelve houses lit for ten seconds. A steady hand does it from half a turn to one turn a
    second; slower they flicker, and at 1.3 turns the magnet slips out of the hand. Nothing counts it.
  - Left out for now: coils on the magnet table and the magnetic brake. The field of a straight wire or a flat
    coil has a formula, so they would need no grid, but iron next to them would need the currents in
    `poisson-solve.wgsl`.
  - Scene (`model/motor-scene.ts`): `motor-lamps`. Tests: `source/test/motor.test.ts` (wire and steel ring by
    formula, the paper's flux and torque, the maxon speeds, the energy that goes in and out),
    `source/test/motor-grid.test.ts` (the hand, the lamps on a slow turn, all twelve houses, the drag, the
    battery) and `source/test/browser/motor-view.test.ts` (the picture).
- <a id="stirling-engine"></a>**Stirling engine.** The row `stirling` (`runtime/stirling-grid.ts`, picture in
  `runtime/field-stirling.ts` and `fields/field-stirling.wgsl`) is a beta engine cut along its axis, with air
  at the pressure of the room: displacer and piston in one cylinder of 60 mm, a wire mesh round the displacer
  as regenerator, cranks a quarter turn apart, a wheel of 22 cm and an eddy brake.
  - `model/stirling.ts` works out the air in twelve cells from the hot to the cold space, all at one pressure,
    each with its mass and warmth: the adiabatic nodal model of I. Urieli and D. M. Berchowitz, "Stirling
    Cycle Engine Analysis" (1984), here with walls that give heat at a finite rate, walls and mesh that store
    it, and a free crank, 20,000 steps a second on the processor. Nothing tells it which way to turn or
    whether to run. On ice it runs the other way round, turned by hand it carries heat, and a hot engine that
    nobody pushes rolls outward at most and stops.
  - Losses: heat that hot and cold space pass on too slowly (K. P. Lee 1983, confirmed by A. A. Kornhauser and
    others, NASA CR-197120, 1994); heat that the displacer carries along its 0.3 mm slit as it moves (W. R.
    Martini, "Stirling Engine Design Manual", NASA CR-168088, 1983, equation 5-52); air past the piston
    (laminar flow through a slit of 0.02 mm); and dry friction of the piston by its weight and its slanting
    rod. The piston is ground to fit and has no rings, like those of the two engines below: a ring would stop
    the engine on ice.
  - While the wheel all but stands, the leak is as hurried as the walls (60 times). Without that the air
    heated so fast built up a pressure that threw the wheel round from close to its inner dead centre. With
    walls that warm at their true pace it only creeps outward there.
  - Checks: energy in and out agree within 1 %. Turned slowly it has the pressure of Schmidt's isothermal
    formula within 3 %.
  - Against engines that were built: at 28 mm stroke and 30 % brake, as the flame starts, it settles at 18 W
    and 470 turns a minute; at 32 mm and half the brake at 17 W and 360 with its end at 580 °C, and turns 26 %
    of the heat into work on the piston where Carnot allows 60 %. For its swept volume, turns, pressure and
    warmth that is 1.3 to 1.5 times what a beta engine of 86 mm bore gave on air at the pressure of the room
    (43.18 W at 408 turns a minute and 450 °C; Çınar, Aksoy and Okur, J. Fac. Eng. Arch. Gazi Univ. 28, 795,
    2013; its stroke is taken as twice its crank), and about 5 times what an earlier one of 192 cm³ gave (5.98
    W at 208 turns a minute and 1000 °C; Çınar and others, "Beta-type Stirling engine operating at atmospheric
    pressure", Applied Energy 81, 2005). Neither has a wire mesh. Left out are the air that goes through the
    displacer's slit past the mesh (about 3 % of the stream) and mixing in the spaces.
  - Set, not found: all sizes, how well the mesh passes on heat, the slits, friction, flame (450 W into a cold
    end), salted ice at -18 °C, and the hand. Cap, fins and mesh hold 60 times less heat than real metal, so
    that they warm in seconds; the card says so, as that it is shown 4 times slower than it runs.
  - The dots are the air: each stands for the same share of it and lies where the model has that share, in the
    colour of its cell. Drawn only: how they swirl within a space, the look of the flame, ice and garden, the
    frost (it grows while the end is below 0 °C) and the glow, which starts earlier than to the eye.
  - The nodes publish the warmth of the air, so that the probes read it. The sound is the flame's roar and the
    air in the mesh, from beds that other scenes have.
  - Goals on the card: frost by hand, the most power by brake and stroke, and running on ice, which it does
    only with a short stroke. Nothing counts them.
  - Scene (`model/stirling-scene.ts`): `stirling-engine`. Tests: `source/test/stirling.test.ts`.
- <a id="fusion-reactor"></a>**Fusion reactor.** The row `tokamak` (`runtime/tokamak-grid.ts`, run in
  `runtime/tokamak-worker.ts`, picture in `runtime/field-tokamak.ts` and `fields/field-tokamak.wgsl`) is an
  invented tokamak of ITER's size, cut in half: a ring of hot gas that magnets keep off the wall, in real
  time. It is a simulation, not a formula: `model/tokamak.ts` works out forces, currents and heat anew 60
  times a second. The user starts it, drags the ring and sets heating and current.
  - Worked out: the field of ring, coils and wall together (Grad-Shafranov equation on 65 × 129 nodes with a
    free edge); from it the ring's shape, its last closed surface and where it touches. The ring has no mass:
    in each step it moves just so far that the currents which this wakes in the wall balance the forces on it.
    So a tall ring drifts by itself, the faster the taller it is. Heat goes through 32 shells of the ring, out
    to the wall along the field, and off as light; the tiles take it up in six layers and pass it to water.
  - Set, not found: how fast heat leaks through the ring (0.1, less with more current) and that it leaks 60
    times faster once the safety factor falls below 2, where real rings kink; the gas's density; how much
    metal the wall gives off; and 50 mm of copper behind the tiles, with gaps at the two coils that steer.
    With the steel vessel alone the ring would be lost in about a tenth of a second, too fast for a hand. The
    coils' currents for 9, 10.5 and 12 MA are fitted beforehand. Start skips the minute in which a real
    current rises. Tiles get no hotter than 3422 °C, where tungsten melts; the melting is left out.
  - The hand is a spring of 0.25 MA for each metre that the pointer is ahead of the ring, up to 0.6 MA in the
    pair of coils in the vessel. "Machine steers" does the same from place and speed, while no hand holds it.
  - Checks (`source/test/tokamak.test.ts`): an exact solution of the equation, the field that Shafranov's
    formula asks for (about 1 %), a shell whose drift is known (within 12 %), and the wires' own flux. The
    heat is held 0.5 to 1 times as long as the ITER scaling says, by the leak that was set, so this is no
    proof. After the first touch the ring shrinks in jumps: how it ends is rough.
  - Drawn only: colours and brightness of the gas and of the white flash where it lies on the wall (its place
    and strength are worked out), its streaks (they do follow the field), the sparks (as many as the heat into
    the wall asks for, where the ring touches), how the ring's light falls off on the cut faces, coils and
    floor, the last half second of its glow, and hall and D-shaped coils. The tiles glow by their worked-out
    warmth, so only a hard blow makes them red. The wall that is drawn is the one that is worked with.
  - The machine is drawn once for a view and kept, coarser while the view moves; a frame draws the ring and
    its light. The nodes publish million °C. There is no sound.
  - Scene (`model/tokamak-scene.ts`): `fusion-reactor`. The panel keeps the longest time by hand, one for all
    currents.
- <a id="petrol-engine"></a>**Combustion engine.** The row `petrol` (`runtime/petrol-grid.ts`, run in
  `runtime/petrol-worker.ts`) is a four-stroke single-cylinder engine on a test bench. Which engine it is
  (`model/engine-machine.ts`: all its sizes, speeds and what its bench needs) and how its fuel comes in (port
  injector, direct petrol injection, carburettor or diesel, the desk's "Fuel" row) are two settings that go
  together freely; changing either starts over with a stopped engine. The small engine has 0.5 l and runs to
  6500 rpm. The big one has 9.1 l and runs at 370 rpm, with bore, stroke, speed and power as of a Ruston CR;
  its other sizes are set. At full throttle it gives half as much again as the 12.7 kW it was rated for. Its
  shaft drives a dynamo on a load bank, which runs free or holds the speed; the small engine's flywheel can be
  0.05 to 5 kg m², the big one's 10 to 600. The starter turns on as long as it still gets faster, with the
  throttle a little open. What follows is the petrol engine unless it says diesel; valves, nozzle flow and
  Woschni's wall heat are shared (`model/engine-gas.ts`).
  - Diesel gas (`model/diesel-engine.ts`): no throttle; fuel leaves the nozzle in parcels that fly, take in
    air, evaporate and burn what has found air, after Hiroyasu, Kadota and Arai; soot forms and burns away.
    Checked in `source/test/diesel-engine.test.ts`: the ideal cycle, the energy balance, the ignition delay, a
    small engine's consumption, peak and smoke, cold starting. Not worked out: the jet meeting the bowl's
    wall.
  - Diesel on the bench (`model/diesel-cylinder.ts`): fuel 0 to 36 mg a stroke is its main lever. A governor
    holds an idle of 900 rpm, gives 18 mg to start and nothing above 4500 rpm. Left to itself, injection
    starts where half the fuel is burnt a little after the top (5 to 25° early, 5° when barely turning).
    Flywheel 0.4 kg m², twice the petrol engine's. A cold start has engine and air at −20 °C: it catches only
    with the glow plug. The fire then warms head, crown, rings and intake port within some 12 s, the coolant
    to 90 °C over some minutes. After about 10 s of idling the plug can go off; under load it is needed
    longer, and a warm engine never needs it. Set: the governor's gains, starter, warming.
  - Gas (`model/petrol-engine.ts`): one pressure; while it burns a burnt and an unburnt part with a ball of
    flame between them, heat to the walls after Woschni, friction after Barnes-Moss. What is left of the
    unburnt gas ignites by itself after Douaud and Eyzat. Checked in `source/test/petrol-engine.test.ts`: the
    ideal cycle's work, the best ignition and how long it burns, what makes it knock, the energy balance and
    the pitch of the ringing. The flame goes out where the eddies stretch it too hard for how fast it burns (a
    Karlovitz number over 1.5; the formula is from memory and was not looked up). At 2000 rpm that puts the
    lean limit at 24 kg of gas a kg of fuel; measured are 24 to 26 (SAE 2000-01-1208).
  - Run (`model/petrol-run.ts`, for both engines): 0.5° steps in true time. A free generator takes a torque
    that grows with the speed, as a dynamo on fixed resistances does, and that, the gas, friction and the
    flywheel (0.2 kg m² in the small engine, 250 in the big one to begin with) decide the speed; a holding
    generator takes what it must so that the engine turns no faster than set, and never drives it; set lower,
    its speed comes down by half the full speed a second and softly at the end (set), since at once it braked
    the engine far below that and stalled it. Starter, stalling, rev limiter at 6500 rpm; the diesels and the
    big engine have a governor that takes fuel or throttle back before their limit. Where one leaves them to
    it, a controller lets half of the mixture burn a little after the top, lights later at once as a throttle
    that opens fills the cylinder (set), takes the spark back when it knocks (at low speed only that holds it
    back, so a throttle snapped open knocks for a few cycles on poor petrol), runs rich at full throttle and
    holds an idle of 900 rpm (the big one 100). The idle control never closes the plate further than it has
    learnt that idling takes. As the hand closes it, the plate follows down to 1.75 times that opening and
    closes the rest over some 8 cycles, as a dashpot does (set; a governor is not slowed): shut at once, the
    petrol on the port's wall dries into hardly any air and cycle after cycle misses. On the overrun, with the
    lever shut above 1.6 times the idle speed, an injector gives nothing until the engine is down to 1.3 times
    it (set, after the usual speeds of a car); what lies on the wall dries on. A carburettor cannot do that.
    With the desk's "fuel cut" off it pops instead: for the first 4 s (big: 8 s) of the overrun the injector
    goes on, each stroke takes an idle's charge and the spark fires every other cycle only, 30° (big: 15°)
    after the top, so that the exhaust turns hot and what leaves unburnt bangs in it, 6 ms each, a flame of 50
    m/s along 0.3 m of header (all set). With a turbo "anti-lag" takes its place (below). By hand the ignition
    goes from 50° before to 30° after the top.
  - Gas line (`model/gas-line.ts`, `model/gas-pipe.ts`): the gas from the air through intake, valves and
    exhaust back to the air is one calculation: three pipes in slices of 2 and 3 cm (Euler's equations, second
    order, HLL), with throttle and valves solved together with the waves that their own flow sends into the
    pipes. Power, sound, picture and carburettor all read it, so every change to the exhaust changes all of
    them. Checked in `source/test/gas-pipe.test.ts`: the pitch of a closed pipe, that no gas or energy gets
    lost, flow through an opening (solved to the end: cut short, it fed a hum that never died behind a shut
    intake). Set: the walls' heat, what leaks past the shut throttle. The exhaust's walls also take from its
    sound what Kirchhoff gives for 600 Hz. Where the width jumps, each side answers with its own wave, and a
    steady flow pays what Borda, Carnot and Weisbach say; one mean pressure for both sides had cost a slow
    flow far too much, and made any chamber silence by some 8 dB more than it can. Within each 0.5° step the
    valves see the cylinder's pressure as the piston sweeps on; taken at once, every step knocked on the open
    valve and sounded as a tone (1.2 kHz in the big engine at idle).
  - Camshaft and valves (`model/valve-train.ts`; settings `camshaft`, `springs`, `unlimited`; the desk's row
    "Camshaft" with the chip "weak springs", on the small diesel the row "Valves" with that chip alone, and,
    under "Automatic", "limiter" or "governor"). A camshaft is valve times and lift, no more: idle, torque,
    sound and picture follow from the gas. `mild` is the engine's own, tamer than a road single's. `sport` and
    `race` are Web Cam's grinds 389 ("stock engines") and 88a ("racing engines") for a
    [Yamaha SR500](https://webcamshafts.com/pages_vehicles/motorcycle/yamaha/1740.html), a single of this
    size, their lift made smaller with the valve's head. A change starts over. The diesel keeps its own (the
    crown comes within 2 mm of its valves), the two-stroke and the Wankel have no valves.

    |       | open, seat to seat | both open | lift in / out  | most compression | burnt gas kept at idle | spread of idle's work |
    | ----- | ------------------ | --------- | -------------- | ---------------- | ---------------------- | --------------------- |
    | mild  | 240° / 242°        | 22°       | 9.5 / 9.0 mm   | 13               | 17 %                   | 1.5 %                 |
    | sport | 307°               | 95°       | 9.3 / 9.5 mm   | 11.3             | 25 %                   | 1.7 %                 |
    | race  | 339°               | 127°      | 10.6 / 10.8 mm | 9.6              | 31 %                   | 24 %, 3 to 4 % miss   |

    Torque in N m, full throttle, 98 octane, 9.5:1, without limiter:

    | rpm                | 1000 | 1500 | 2000 | 3000 | 4000 | 5000 | 6000 | 7000 |
    | ------------------ | ---- | ---- | ---- | ---- | ---- | ---- | ---- | ---- |
    | mild, chambers     | 31   | 33   | 33   | 33   | 28   | 20   | 11   | 3    |
    | sport              | 23   | 28   | 34   | 30   | 28   | 23   | 16   | 9    |
    | race               | 22   | 18   | 31   | 25   | 22   | 21   | 16   | 10   |
    | mild, open exhaust | 31   | 32   | 33   | 35   | 27   | 20   | 8    | 2    |
    | sport              | 21   | 28   | 22   | 36   | 34   | 27   | 13   | 2    |
    | race               | 17   | 28   | 19   | 31   | 35   | 29   | 13   | 2    |
    - With the silencer on, race gives no more than sport anywhere below 7000 rpm: its maker asks for a freer
      exhaust, more compression and stronger springs, and this engine's ports and pipes stay as they are.
    - Long cams blow part of the charge back into the intake at low speed. It takes its own petrol along (the
      mean that came in, `back` in `model/wall-film.ts`); counted as the pipe's mixture of that moment, a race
      cam at full throttle and 1000 rpm went ever richer until it stopped. It still runs up to 0.15 richer
      than asked there. On the carburettor it needs the idle screw at 8 %.
    - Most compression keeps 1 mm between valve and crown (set), worked out from the drawn seats, roof and
      crown. The valves never come near each other.
    - Each valve has one lift at each moment. While its spring holds it on its cam it is the cam's (a sine
      squared); where the cam falls away faster than spring and gas can push the valve after it, it flies,
      lands and bounces. That lift is what the gas flows through, what is drawn, and what strikes. Spring:
      both of the SR500's ([280 N shut, 51.7 N/mm](https://www.siue.edu/~rsutton/SR/78-79.htm)); moving mass:
      the drawn steel's, 133 and 115 g. So the mild intake valve flies from 7020 rpm, sport's from 9000 and
      race's from 9700, as the formula for a sine squared says (`source/test/valve-train.test.ts`).
    - Without the limiter and unloaded the small engine goes to 7250 rpm (mild; 8600 with a turbo), 8080
      (sport) or 8270 (race; 10,000 with the belt); the mild one floats from 7100 on. With new springs no
      valve reaches the piston in anything one can build here. The big engine ends at some 830 rpm on petrol
      and 1720 as a diesel, far below its valves' limit: friction and ports hold it. That a real flywheel of
      that size would burst there is not worked out. The Wankel keeps its limiter, since nothing that speed
      harms in it is worked out, and the hot bulb's governor is its fuel pump.
    - "Weak" springs have 40 % of the force. That figure is set, not measured, and far weaker than any worn
      spring: those are changed when [a tenth](https://www.aa1car.com/library/valve_spring_diagnosis.htm) of
      the force is gone. The mild cam then floats from 4500 rpm, and a valve meets the piston at 7000 to 7300
      rpm with 13:1 and boost, sport's at 8100. With the limiter on none of 88 builds, with every boost, fuel
      and cam at their most compression, got there.
    - A blow that bends: what the stem (5.6 mm) takes as a spring is off first, the rest tilts the head, which
      from then on hangs open. Each blow bends it further, up to where the piston pushes it. The gas then
      leaks both ways by the same law as through any valve, also while it burns. "Repair" mends it.
    - Set: how much a landing bounces (0.3; no measurement was found. With 0.1 the same builds hit, with 0.5
      the engine floats itself out of power first and none of the petrol ones does), the clearance's ramp, the
      steel's limit. Not fed back: the blow takes nothing from the crank, damages no piston, and camshaft
      drive and springs do not swing by themselves. A bent valve is drawn open, but not askew.

  - Exhaust (`model/exhaust-line.ts`, sizes in `model/engine-machine.ts`; settings `silencer`,
    `silencer_size`, `header`, `pipe_width`, `tailpipe`; the desk's "Exhaust" group): one outline of pieces
    along the gas's way, header, silencer and tailpipe, which gas line and picture both take. No silencing
    stands in the sound.
    - Silencer "open" is plain pipe of its length. "Chambers" are two empty rooms joined by a pipe: a room
      throws back what the textbook says for its width and length (within 1 dB up to 500 Hz in the small
      engine's 3 cm slices). "Straight" is a pipe full of holes through a can of glass wool: beside each slice
      is a ring of wool, into which the gas is pressed against its own weight and the wool's resistance (4896
      Pa s/m² a metre at 100 g a litre, Lee, Ohio State University 2005), and along which it flows; the fibres
      keep its heat. Beside Lee's measured silencer it is within 3 dB up to 750 Hz; above that it keeps back
      too little (25 dB for 28 at 1 kHz, 29 for 40 at 2). Fast gas lowers what wool can do, in the model as on
      real ones.
    - What each does (small engine, full throttle): a header helps at the speed at which its wave comes back
      in time, a longer one at a lower speed. Against its 0.6 m, 0.9 m gives 7 % more at 5000 rpm and 1.2 m 6
      to 10 % at 4000 to 4500, where the usual rule for that length puts it, and 1 to 5 % less at 3000
      to 3500. Pipes 1.6 times as wide pull 3 to 9 % more at 2000 to 4000 rpm and 3 to 8 % less from 4500 on,
      and are 15 dB(A) louder; a can four times as large is 7 to 13 dB(A) quieter; the tailpipe does least, 2
      to 3 dB(A) between 0.3 and 1.5 m, and shifts the pipe's tones. That wider pipes help below 4000 rpm is
      not what tuners report (they move the peak up); why is open. The setting widens header and tailpipe at
      once. With a turbo the header is as long as it comes.
    - The hiss of the exhaust's valve lies above 2 kHz, too high for the slices: what gets out of it is worked
      out from the same pieces by the same formula, and for wool set at 3 % (Lee measured 1 to 4).
    - The two-stroke has its bare pot, whose way out is narrower than the pipe (Pollock, p. 383). The Wankel's
      pipe is 65 mm wide. A real one of this size has 43 to 46 (Racing Beat, for a Mazda); with 50 mm the
      model keeps too much burnt gas to pull 100 N m past 1900 rpm.
    - Left out: how the pipe's end is cut (for its width only tones above some 3 kHz could turn another way,
      and no measurement of what one hears was found), side branches, pipes that reach into a room, bends, the
      shell's own ringing.
    - Drawn: without a turbo only the header's first part is in view, as wide as it is, and the rest lies
      beyond the picture's edge. With one the silencer stands there cut open, as long and wide as it is.
  - Boost (`model/engine-boost.ts`, sizes in `model/engine-machine.ts`; settings `boost` none, turbo or belt
    and `boost_limit` in bar of gauge, by engine, fuel and boost; the desk's "Boost" row). It is part of the
    one gas line: mouth, compressor, a tank of 7 times the stroke's volume, throttle, and behind a turbo the
    header, turbine with wastegate and then silencer and tail. Without boost the line is as before. A change
    of the kind starts over. A carburettor cannot be boosted: its jets sit at the throttle, which would have
    to move before the compressor.
    - Turbo: a compressor after Gravdahl and Egeland with the gas's inertia in its passage, so that the flow
      turns back by itself, a turbine as a nozzle with an efficiency over blade speed by jet speed, and a
      spring that opens the wastegate at the limit. One design, a Garrett GT1241's wheels (29 and 41 mm,
      turbine 35.5 mm), scaled for each engine: lengths by the factor, nozzle and wastegate by its square, the
      rotor's inertia by its fifth power, bearings by its cube. The small engine has 0.78 of it (about a
      GT06), the big one 1.3, by the flow of one blow of its exhaust, and the Wankel 1.1, as it gives a blow
      at each turn of its shaft. Small and big one breathe in gulps, which would turn the flow of so wide a
      compressor back at low speed (surge), so theirs is narrower at the same rim and takes 0.6 and 0.4 of the
      flow: the most, in steps of 0.05, at which it never turns back at full throttle at 2000 and 250 rpm. A
      diesel has a narrower nozzle than the petrol engine of the same size: it cannot knock, and takes more
      boost. The big diesel's could be narrower still: it would then hold 0.8 bar at 250 rpm instead of 0.6,
      but pull less at 370. Belt: a Roots compressor that delivers by the crank's speed less what leaks back,
      takes its torque from the crank and opens its bypass at the limit, with the lever shut and where the
      throttle holds back a quarter of the tank's pressure. Both charges are cooled, 70 % of the way back to
      the outside's 22 °C (the mouth's air is warmed by the engine to 52): without that the port-injected
      petrol engine pulled less at 4000 rpm than without boost (seen with an earlier turbo). A diesel's most
      fuel follows the air it draws. Where a boosted petrol engine still knocks with the spark held back all
      the controller can, it lowers the boost limit until it stops. A four-stroke's also lowers it where the
      gas before the turbine passes 1050 °C; the desk then says so. With one's own spark it does neither.
    - Full throttle on petrol, small engine, port injector, held and warm (1 minute). Knock decides: lit late
      for it, the charge burns late, gives less work and leaves hotter. With no knock at all 0.8 bar would
      give as much more torque as it brings more air.

      | rpm, octane | boost (limit) | torque | efficiency | before the turbine | spark before the top |
      | ----------- | ------------- | ------ | ---------- | ------------------ | -------------------- |
      | 3000, 91    | none          | 30 N m | 23 %       | 960 °C             | 16°                  |
      |             | 0.43 (0.4)    | 37 N m | 21 %       | 980 °C             | 10°                  |
      |             | 0.78 (0.8)    | 39 N m | 19 %       | 1050 °C            | 4°                   |
      |             | 0.78 (1.2)    | 39 N m | 19 %       | 1050 °C            | 3°                   |
      | 3000, 98    | none          | 32 N m | 24 %       | 930 °C             | 22°                  |
      |             | 0.78 (0.8)    | 43 N m | 20 %       | 1020 °C            | 7°                   |
      |             | 0.98 (1.2)    | 44 N m | 19 %       | 1050 °C            | 4°                   |
      | 4500, 91    | none          | 23 N m | 20 %       | 930 °C             | 30°                  |
      |             | 0.43 (0.4)    | 27 N m | 17 %       | 1005 °C            | 16°                  |
      |             | 0.62 (0.8)    | 28 N m | 16 %       | 1050 °C            | 11°                  |
      | 4500, 98    | 0.79 (0.8)    | 31 N m | 17 %       | 1050 °C            | 12°                  |

      Car makers let the gas before a petrol turbine reach
      [about 1050 °C](https://patents.google.com/patent/US11214852B2/en), an older patent
      [about 1000](https://patents.google.com/patent/US7261095B2/en); real controls make the mixture richer
      first. Here that would take 20 K for 8 % of the torque (mixture 1.3 instead of 1.1, same spark), so it
      is left out. Per litre the engine gives 61 N m without boost at 3000 rpm; a Honda GX390 of 0.39 l gives
      [68 at 2500](https://cdn.powerequipment.honda.com/engines/pdf/brochures/gx-series-brochure-2022.pdf).

    - The reading "Exhaust" is the gas where the header ends, where a probe stands and the turbine begins, in
      the mean by what flows there; the hot bulb's is at its port. In the cylinder it is 100 to 220 K hotter
      as it leaves. How much the header takes hangs on its walls' 550 K, which is set.
    - Sourced: the tank's size (Buchman, Ramanujan and Winter, SAE Int. J. Engines 11(4), 2018, doi
      10.4271/03-11-04-0028) and the wheels' diameters
      (turbozentrum.de/mediafiles/pdf/Anleitungen/Garrett_GT1241.pdf). From forums: 2.4e-6 kg m² for a GT06's
      rotor. The turbo's compressor curve is fitted to Garrett's map of the
      [GT0632SZ](https://cdn.imagearchive.com/homemodelenginemachinist/data/attach/89/89657-Garrett-GT0632SZ.pdf)
      (22.6 and 32 mm, 0.78 of the GT1241): one curve for all three engines, within 4 % of the map's pressure
      ratio from 120,000 to 240,000 rpm, and its top lies at the map's surge line (at 200,000 rpm 1.8 lb/min,
      there 1.73). Garrett's map of the
      [GT1241](http://www.jimwolftechnology.com/wolfpdf/GARRETT_2006_catalog.pdf) (page 4) has the same form,
      with the surge line at larger flows for its size. Below the surge line no map goes: what the curve does
      there, 2 to 6 % less pressure at no flow than at its top, follows from the paper's losses. Set: how much
      narrower the small and the big one's compressor are, the turbine, the cooler, bearings and springs; the
      belt's sizes and leak were tuned until the engines gained.
    - The desk's "Boost" row takes none, turbo or belt (none with the carburettor, no belt on the Wankel), one
      slider for the limit from 0.2 bar, and says under it why the tank holds less: it knocks, the exhaust
      gets too hot, too little exhaust, the wheel surges or is too small, the lever shut, the throttle, or all
      that the blower gives; and where a turbo is at its limit, how long after the lever passed its middle it
      got there. With boost a diesel's lever goes up to the most fuel times one plus the limit, and says what
      the air allows. Most and beginning of the limit (`limits` in `model/engine-machine.ts`), in bar of
      gauge; another engine, petrol for diesel or another boost begins anew:

      |        | petrol turbo  | petrol belt   | diesel turbo  | diesel belt   |
      | ------ | ------------- | ------------- | ------------- | ------------- |
      | small  | 2.0, from 0.8 | 0.7, from 0.5 | 2.0, from 1.0 | 0.7, from 0.5 |
      | big    | 0.6, from 0.3 | 0.6, from 0.4 | 1.0, from 0.8 | 0.6, from 0.5 |
      | Wankel | 0.7, from 0.4 |               |               |               |

    - What real engines run, in bar of gauge: an Audi TT RS
      [1.2](https://www.audi-technology-portal.de/en/download?file=675) and a Mercedes-AMG A 45 S of 2 l
      [2.1](https://www.carsales.com.au/editorial/details/mercedes-amg-m139-more-power-less-lag-118926)
      (petrol turbos, the second by the press); a VW 1.4 TDI
      [2.3 absolute, so 1.3](https://en.wikipedia.org/wiki/List_of_discontinued_Volkswagen_Group_diesel_engines);
      truck diesels of 12 to 15 l
      [about 2](https://www.movinout.com/magazine/article/high-performance-diesel-engines-831.php); Roots kits
      on petrol engines
      [0.35 to 0.55](https://magnusonsuperchargers.com/pages/magnuson-101-supercharging-faq-for-beginners).
      For a single of 0.42 l with a GT0632SZ turbo, Buchman et al. set the wastegate at 0.9 and measured
      [0.66](https://www.gear.mit.edu/s/2018-SAE.pdf). The big engine is a slow one of about 1930, whose
      diesel has 150 bar in the cylinder at 1 bar of boost: its limits are set, below those of today's
      engines. Turbo Wankels: Mazda's 12A turbo of the early 1980s
      [6.2 psi, so 0.43, at 8.5:1](https://autotrader.co.nz/news/1984-mazda-rx-7-gtx-turbo) with
      [118 kW from 1.15 l](https://en.wikipedia.org/wiki/Mazda_Wankel_engine); the 13B turbo of the second
      RX-7 [5.5 psi until 1988 and 7.5 from 1989](https://aaroncake.net/RX-7/buy2.htm), 0.38 and 0.52, with
      136 and 147 kW from 1.3 l; the 13B with two turbos [10 psi, so 0.69](https://drifted.com/13b-engine).
      None of these is a maker's own paper, and for the 13B turbo others say 7 psi. So the Wankel begins with
      0.4 and takes 0.7 at most.
    - One's own turbo (`TurboBuilt` in `model/engine-machine.ts`; settings `turbo_wheels`, `turbo_housing`,
      `lift_off`, `airbox` and `gate_pipe`; the desk's "Turbo" group, which shares its place with "Exhaust").
      Every setting is a size or an opening in the one gas line, and torque, readings, sound and picture
      follow from that. The engine's own turbo is where all of them begin.
      - Wheels, 0.7 to 1.6 times as wide as the engine's own (in mm across the compressor's): lengths by that,
        wastegate by its square, the rotor's inertia by its fifth power, the bearings' drag by its cube.
        Housing, 0.6 to 1.6 times the turbine nozzle's area (in cm²). "quick", "as built" and "huge" set 0.8
        and 0.8, 1 and 1, and 1.5 and 1.2. Held at speed and given all of the lever, by the script:

        | engine, rpm, limit  | quick                   | as built                | huge                        |
        | ------------------- | ----------------------- | ----------------------- | --------------------------- |
        | small, 4000, 0.8    | 2.7 s, 0.63 bar, 28 N m | 2.8 s, 0.70 bar, 33 N m | 4.8 s, 0.76 bar, 36 N m     |
        | diesel, 3000, 1.0   | 4.2 s, 0.89 bar, 54 N m | 3.5 s, 0.91 bar, 57 N m | 0.39 bar, 43 N m: it surges |
        | Wankel, 4000, 0.4   | 1.9 s, 0.41 bar, 90 N m | 2.5 s, 0.40 bar, 96 N m | 0.33 bar, 92 N m: no more   |
        | big, 370, 0.3       | 4.9 s, 486 N m          | 6.0 s, 522 N m          | 9.8 s, 583 N m              |
        | big diesel, 370, .8 | 17 s, 0.64 bar          | 15 s, 0.77 bar          | 20 s, 0.67 bar              |

        (s from the lever to 90 % of the limit.) A tight housing holds the exhaust back, which costs torque at
        speed. At the ends of the ranges: the smallest wheels choke and leave 0.27 bar at 4000 rpm; the
        largest surge below some 3000 rpm in the tightest housing. With 102 octane, compression 8 or 9.5 and a
        limit of 2 bar the small engine holds 1.0 to 1.2 bar as built and 1.2 to 1.5 with the huge one at 4000
        rpm, before the turbine gets too hot; for some seconds both reach 1.6. The run has no end to what a
        wheel stands: 0.75 times as wide it comes to 585 m/s at its rim, which a patent claims for
        [a titanium wheel (579 m/s)](https://patents.google.com/patent/US20060067829A1/en).

      - Lift-off valve (not on a diesel, whose throttle does not shut): none, as it was; open to the air; or
        back before the compressor. It is a hole in the tank behind a piston with the tank's pressure on one
        side and a spring and the pressure behind the throttle on the other. The spring is as strong as the
        engine draws at idle, as
        [TiAL says to choose it](https://cdn.shopify.com/s/files/1/0258/4752/9565/files/Reduced_Size_Q_QR_DATA_SHEET.pdf).
        After the throttle shuts on boost it begins to open after 60 to 70 ms. The small engine's compressor
        then turns back once instead of 43 times in 2 s, the Wankel's not at all. To the air 26 g go out of
        the small one and 56 g of the Wankel. What goes back meets the mouth's pipe, and its heat goes into
        the wheel with it.
      - Airbox: a box with a snorkel before the compressor's pipe, as areas along it, 4 l in the small engine.
        It takes a little torque (1 to 2 %) and keeps in some 17 dB of what the mouth gives off. One hears
        that as the throttle shuts: with the valve that leads back 3 to 11 dB less above 3 kHz.
      - Wastegate: into the exhaust behind the turbine, or through a pipe of its own to the air, 0.45 m in the
        small engines. The turbine then has less pressure behind it, which gives 1 to 3 % more torque. One
        hears it little: no band changes by more than 1.5 dB, measured after the sound's own evening out,
        which counts this pipe's gas too.
      - Scroll: every turbine has it, as a small room (`model/gas-room.ts`) into which the header opens and
        from which nozzle and wastegate each take their gas. Its volume is that of the drawn one (`scrollOf`
        in `model/exhaust-line.ts`): 143 cm³ in the small engine, 625 in the big one and 664 in the Wankel,
        more with larger wheels, a wider housing or a wider exhaust. It evens out the blows, and that costs
        boost where the exhaust is scarce: the small diesel holds 0.67 bar at 2000 rpm where it held 0.80
        without the room, the Wankel 0.31 at 3000 instead of 0.37; full boost comes 0.1 to 0.4 s later. At
        speed the small petrol engine gains 4 to 8 % of torque. The drawn scroll is as wide as the header
        where the gas comes in and is so some four to five times what half its throat times the way round the
        wheel would give; a slimmer one would lose less.
      - Through a lift with each valve tank, wheel, shaft and throttle balance within 0.3 J of some 1600
        (cooler off), and scroll, turbine and the gate's pipe within 1 % of what the header brings.
      - Set: the wheel's thresholds for "surges" and "too small" on the desk, the valve's and the gate's
        times, the sizes of valve, spring, box and pipe (`fittings`), the scroll's shape, and the valve's
        loudness.
      - Left out: the rotor's weight by itself (a rotor of 0.6 times the inertia has its boost a fifth to a
        quarter sooner, much less than the wheels' size does), a header, since the turbine ends it, and the
        airbox in the picture: between compressor and engine is no room for it.
    - Checked (`source/test/engine-boost.test.ts`, `engine-turbo.test.ts`, and by scripts): gas is neither
      made nor lost and the energy balances within 0.2 %; with its bypass wide open the belt holds no pressure
      in the tank and puts no work into the gas. Held at a speed with the limit it begins with: the small
      turbo holds 0.77 to 0.78 bar on petrol at 2000 and 3000 rpm and some 0.68 at 4500 and 5500, where its
      turbine gets too hot; it gives 46 and 29 % more torque than without at 2000 and 3000, and reaches 90 %
      of the boost some 2.7 to 3 s after the throttle opens; on diesel it holds 0.9 bar at 3000 and 4000 but
      0.67 at 2000. The small diesel held at 3700 rpm with 0.9 bar of limit draws 59 % more air and gives 37 %
      more power; Buchman et al. measured 45 % and 29 % on a 0.42 l diesel, uncooled and with a smaller turbo.
      A belt holds about 0.1 bar under its limit, since its bypass opens at the pressure's peaks, and at low
      speed the small one stops at 0.4 to 0.5 bar. At 14° ignition and 95 octane, 2000 and 3000 rpm knock hard
      only when boosted.
    - What it does not get right: the big petrol engine knocks at full load, so that at its compression of 5.5
      the controller leaves it about 0.3 bar at 370 rpm and 0.1 at 250; only with a compression of about 4,
      with one's own spark or as a diesel does it come near 0.6. At 250 rpm its belt takes about as much as it
      brings. The big diesel's belt gives 0.4 bar at most at 370 rpm and 0.3 at 250, and its turbo 0.57
      at 250. What the controller has taken comes back in 10 to 20 s once nothing knocks; while something
      does, the boost wanders by some 0.1 bar. The small diesel's turbo gives only 0.67 bar at 2000 rpm.
    - Launch control (setting `brake` 2 and `launch_speed`; "launch" beside "free" and "holds speed"; petrol
      with a turbo, not on the big engine, whose governor shuts the throttle instead of cutting). It is the rev
      limiter at another speed that leaves out sparks instead of petrol, and the generator takes nothing, as
      behind an open clutch. "Free" is the release: the limit goes back up and the set load comes on. From 500
      rpm below the speed on and with the lever beyond 90 % the spark comes 20° after the top, as [tuners do
      it](https://hpacademy.com/courses/launch-control/advanced-strategies-ignition-retard-building-boost) (to
      the top or 10 to 20° after it;
      [Haltech](https://support.haltech.com/portal/en/kb/articles/how-launch-control-works) 20° or more); the
      Wankel's 30°, since its cycle takes three turns of the shaft for two. Small engine, port injector, load 10
      N m, by the script: 0.69 bar at the release from 3300 rpm where the same speed held with 30 % of the lever
      has 0.12, and 1500 rpm more in 1.8 s instead of 2.2; with the huge turbo 0.40 bar for 0.03, and 1.7 s for
      2.4. Floored from idle it passes 3300 rpm after 2.5 s with 0.50 bar. The Wankel at 3500: 0.19 bar for
      0.04, 0.55 s for 0.86. What burns in the header does a part of that: without it the small one holds 0.61
      bar and its turbine is 170 K cooler, the Wankel 0.07 and 290 K. With the spark at the top instead of 20°
      after it the small one holds 0.37 bar.
    - Anti-lag (setting `anti_lag`; a chip under "Automatic"; the small petrol engine with a turbo, with either
      injector): the pops' law for as long as the overrun lasts, with the lever standing for 40 % (16 % of the
      throttle's area) and a mixture of 1.2. Real ones open the plate [12 to 20° and fire 35 to 45° after the
      top](https://en.wikipedia.org/wiki/Antilag_system), some with an air pipe straight into the exhaust
      instead. While the port's wall still gives more than that, the injector gives none: else it is too rich to
      light. Shut for 1.5 s at 5000 rpm it keeps 0.53 bar instead of 0.17, has 90 % of the boost back in 0.7 s
      instead of 1.5, holds the gas before the turbine at 860 to 1000 °C and takes half as much petrol again,
      three times as much with the direct injector (without what burns in the header: 0.49 bar, 70 K cooler).
      Without load the engine then stays at 2200 to 2400 rpm instead of idling, at 5 N m at some 1800; at 25 N m
      it comes down to its idle. No wear of the turbine is worked out. The Wankel has none: on that much air it
      does not come down from 4600 rpm, and on less its turbo gains nothing. Set: the 40 %, 1.2, and that every
      other cycle stays dark.
    - Flutter, without a lift-off valve: when a petrol engine's throttle shuts on boost, the compressor can no
      longer move so little gas against the tank: its flow turns back, the tank empties a little, it pumps
      again. Nothing starts or times this; it follows from curve, tank, passage and shaft in the one gas line.
      Shut at 4000 rpm the small engine's turns back 27 times in the first 1.3 s, 13 times a second at first
      and 23 later, as the boost falls; the Wankel's some 20 times a second, ever weaker, until the engine
      idles; the big one's (370 rpm) about 3 times a second, each time the engine breathes: that is its gulps
      and no flutter of its own. Tank, passage and mouth's pipe alone would swing at about 34, 25 and 9 Hz;
      deep surge is slower, since the tank has to be emptied and filled. A measured car's turbo surges at
      [5 to 20 Hz](https://www.euroturbo.eu/paper/ETC2023-221.pdf) and a larger wheel, by the size of its
      tank, at [72 or 23](https://torroja.dmt.upm.es/congresos/asme_2011/data/pdfs/trk-33/GT2011-45163.pdf) Hz
      (computed). The shaft loses half its speed in 1.1 s (small and Wankel). Through the reversals no gas is
      made or lost, and the energy of tank and shaft balances within 0.01 J of some 1000 (worked out with the
      cooler off). A diesel has no throttle to shut, so its compressor does not flutter on boost. At steady
      full throttle the flow does not turn back in the small engine from 2000 rpm, the big one from 250 and
      the Wankel from 1500, nor at half the lever there. Held at full throttle below 1800 rpm the small one's
      compressor surges once a cycle and holds less (0.42 bar at 1500 instead of 0.72): in the mean it runs
      right of its surge line, and the gulps, large at that speed, carry it over. Whether a real one of this
      size would is not known; the unnarrowed GT0632SZ's surge line lies at 1.7 lb/min for that pressure, and
      the engine asks for 1.5. At a third of the lever or less, below 0.2 bar, gulps turn a little of the flow
      back once a cycle; whether a real one does that is not known. Sound, reading and the picture's gas get
      the same flow. Where the engine turns too fast for its strokes to be seen, the picture shows the mean of
      all flows, and so no flutter; the boost gauge follows in 0.05 s and shows the swing smaller than it is.
    - Its picture (`model/petrol-boost-parts.ts`, `fields/petrol-boost.wgsl`) is cut open like the engine: the
      header's bore straight into the upper section of the turbine's scroll (drawn: a real one enters beside
      the cut), a smaller section below, each open to its wheel through one slot, both wheels on one shaft in
      a sawn bearing housing with two sleeves and their oil, the wastegate's straight hole from scroll to
      outlet with its flap, lever, rod and can, or a two-lobed Roots blower with a belt from the crank. The
      turbo's two housings are one set of rooms (`turboRooms`): the gas flows in them, and the metal is cast
      round them (`layHousing`). Further, the charge pipe to a standing tank, and from the tank a closed pipe
      to the throttle, in the place of the intake's trumpet (`boost` of the engine's shape, for drawing and
      flow alike). A third "Look at" stands close before turbo or blower. Wheels and rotors turn at the run's
      speed, slowed as the engine is, and where a step is too long to follow, a wheel is a smooth body in a
      faint veil of what its blades sweep (a blower's rotors stay sharp, as the piston does); the turbine's
      housing is tinted by heat and glows by the exhaust's temperature. The gas is that of the engine's own
      grid (Gas, below), which then reaches from the tank to the silencer (`boostGas`): wherever metal is sawn
      open, from the mouth through compressor or blower, tank, bend and throttle to the cylinder, and on
      through header and turbine, one flow works it out between the drawn walls, and the blower's rotors push
      it. Closed pipes show none: what goes into one, or round a scroll behind the cut, leaves the grid by a
      door there and comes back at the next one, as much as the run passes at that moment. So a turbo's
      compressor pumps all the time, by .8 to 1.2 of its mean at 2700 rpm, a belt's evenly, while the throttle
      takes its air in gulps. The wheels', rotors', pulleys' ratio and tank's sizes are the model's. Drawn
      only: the housings, pipes and layout, and the blades' shapes. The wheels do not turn the seen gas.
      Larger wheels and a narrower scroll are drawn and worked out at their size. The lift-off valve stands on
      the closed charge pipe, with its hose to the pipe behind the throttle and a pin that comes out as it
      opens; the wastegate's own valve and pipe stand behind the turbine, and the flap in the cut stays shut.
      Both are closed metal, so what goes through them is not seen; the doors beside them give that much less.
      What the valve leads back is drawn from the room with the rest at the compressor's mouth. To show that
      gas the grid would need more than its 8 doors.
    - Its sound (`model/boost-sound.ts`), beside the exhaust and the mechanics: a turbo's whistle at its
      shaft's own turning, from what it is out of balance (Novotny et al., extrica.com/article/19917), with
      the shaft's speed-ups at every blow; a hiss around it; a rush at the mouth by the compressor's flow,
      louder while it runs backwards and then up to 10 kHz instead of 2.5: that is the flutter, as often and
      as strong as the run's own flow turns back; a Roots blower's four pulses a turn (US patent 4,827,890:
      lobes that cross the outlet a second) by the pressure it pumps against, and its leak's hiss. The turbine
      already stands in the model's exhaust, so the tailpipe's flow is quieter behind it. The lift-off valve
      hisses by the push of its jet, and a wastegate's own pipe sounds by the tailpipe's rule. Left out: the
      compressor's blade tone, above hearing but for a large wheel, and the turbine's through the exhaust:
      patents say it can be heard, but nothing in the run gives its strength. Set: every loudness and the
      pockets' differences. In recordings of ten turbocharged cars no whistle stands well clear of the rest;
      one (a Porsche 911 Turbo) has a faint tone falling from 2.5 to 1.5 kHz after the throttle shuts, half as
      high after 2 s. A Nissan 370Z's halves in 0.7 to 1.1 s, a Subaru WRX STI's in 0.8 to 1. Clean flutter
      was found in two recordings, each clean only above 5 kHz: the Subaru and an unknown car, both with more
      cylinders, a larger turbo and the microphone in or near the car. Each feature by itself, with no score
      over them, 5 to 10 kHz unless named; cars and ours by the same script on the sound alone:

      |                                       | Subaru, 5 times          | unknown car, twice | Wankel       | small        | big           |
      | ------------------------------------- | ------------------------ | ------------------ | ------------ | ------------ | ------------- |
      | pulses heard                          | 13 to 20 in 1.3 to 1.8 s | 9 and 13           | 33 in 1.5 s  | none to tell | none to tell  |
      | a second, at first and later          | 7 to 9, 10 to 13         | 7 to 9, 11 to 13   | 20, 22 to 26 |              |               |
      | depth, mean                           | 7.3 to 9.5 dB            | 9.2 and 11.0 dB    | 12.4 dB      | 1.9 dB       | its own beats |
      | depth, mean, 1.5 to 5 kHz             | 2.7 to 4.4 dB            | 1.7 and 2.8 dB     | 3.7 dB       | 0.8 dB       | its own beats |
      | s in which the whistle's pitch halves | 0.8 to 1                 |                    | 1.1          | 1.1          | over 4        |

      The flow in the small engine turns back 27 times in those 1.3 s, but the clatter of its valves and its
      block covers it: in this band the flutter mostly lies far below them. The Wankel has no valves. The
      loudness of what runs backwards is one for all engines, set so that the Wankel's flutter is about as
      deep as the cars'. No blower's whine was found clean. So no loudness is measured against a real engine
      of this kind.
  - Two-stroke (`model/hot-bulb-engine.ts`, `model/hot-bulb-cylinder.ts`, sizes `hotBulb` in
    `model/engine-machine.ts`; settings `bulb`; the desk's "Engine" row, "hot bulb 10.3 l"): a 10.3 l
    horizontal single with no valves, fired by a hot bulb, rated 28 kW at 630 rpm. The piston opens the ports,
    its back and the crankcase are the pump, behind air flaps that the intake's pipe gives into. What comes
    through the transfer port mixes at once with what is in the cylinder (the perfect-mixing model of
    scavenging). The bulb, a ball of 1 l behind a neck, holds gas of its own and only breathes as the pressure
    rises and falls: scavenging air passes it by, and hot burnt gas waits in it for the next fire. Fuel
    sprayed 135° before the top lies on the bulb, boils off it into the bulb's gas, mixes, and lights by
    `dieselDelay` at a temperature between that gas's and the iron's, the later the more burnt gas thins its
    air. It burns with the air in the bulb, and what is blown out of the neck with the cylinder's. The bulb
    gets heat from blowlamp, gas and flame and gives it to the fuel, the air and its glow; the lamp takes some
    20 s, as the bulb warms and cools six times faster than its iron would. A crank that the gas throws back
    turns the other way: ports and piston are even about the top. Start rocks the flywheel as a hand does, and
    the hand pumps only on the swing against the wished way and lets go as the early fire throws the wheel
    back. From a bulb of 430 to 580 °C it then ran as wished in every run tried with the lamp burning. Colder
    than some 360 °C it starts only with the lamp burning; hotter, the bulb lights the next dose while the
    wheel is still slow and may throw it back again (what the model does, not proven of the real engine).
    Cycles differ by the four-strokes' scatter. From that come: no start from a cold bulb, pre-ignition as the
    bulb overheats, the idle fading with the lamp out (350 rpm for some four minutes, then misfires and a
    stall within about two more; with the lamp left under the bulb it holds), reversing by taking the fuel
    away and giving it back as the engine nearly stands (from 110 rpm down in every run tried, from 150 in
    none). Checked in `source/test/hot-bulb-engine.test.ts`.
    - The valve's hiss beside a recording
      ([a Mustang EcoBoost with a valve to the air](https://archive.org/details/GoodBOV), CC BY-NC-ND, some 20
      lifts, where the microphone stood is not told), each feature by itself and by the same script. Taken are
      lifts where the engine's low tones go on for 20 to 200 ms after the hiss begins, so that no cut of the
      film passes for one. Set by it: only the valve's loudness, one value for all, two to three times what
      one would expect of such a jet by itself.

      | the 0.3 s after the lift by those before | Mustang (four lifts) | Wankel, to the air | small, to the air |
      | ---------------------------------------- | -------------------- | ------------------ | ----------------- |
      | 0.15 to 0.5 kHz                          | -2, -7, 0, -7 dB     | -1 dB              | -6 dB             |
      | 0.5 to 1.5 kHz                           | -5, -8, -4, -6 dB    | -4 dB              | 0 dB              |
      | 1.5 to 3 kHz                             | 9, 2, 2, 0 dB        | 7 dB               | 4 dB              |
      | 3 to 6 kHz                               | 11, 10, 7, 5 dB      | 11 dB              | 4 dB              |
      | 6 to 12 kHz                              | 18, 19, 16, 10 dB    | 18 dB              | 7 dB              |
      | 3 to 6 kHz 0.7 s later                   | -3, -9, -4, -3 dB    | -11 dB             | -6 dB             |
      | rise, 10 to 90 %                         | 8, 68, 88, 176 ms    | 124 ms             | 212 ms            |

      The small engine's own exhaust hides more of it, and the Wankel's hiss dies sooner than the car's.

    - Why the bulb has a gas of its own: with one gas for cylinder and bulb, an open exhaust put the fire out
      at 350 N m. In the model its pull draws air straight through the crankcase, 1.4 strokes' worth a turn
      against 0.8, so that 5 % of the charge was burnt gas instead of 16 and the gas 150 K colder; the iron
      was cooled by all that air, and the fire's heat was thinned in it. Without a silencer the bulb now
      settles at 545 °C at this load, with its pot at 660. The rule behind it is real: makers throttled the
      scavenging air of unloaded engines, as "the flushing of the bulb by cold air" let it go cold (Pollock,
      Hot Bulb Oil Engines and Suitable Vessels, p. 127 and 353). Some real bulbs were flushed on purpose,
      through two openings (the same, p. 12 and 132); this one has a single neck.
    - Its cylinder and crankcase hold the diesel's gas, air with gas oil burnt in it, whose heat capacity
      rises with its heat (`gasOil` in `model/engine-gas.ts`); the pipes are the gas line's.
    - Not proven: that so much air comes through with an open exhaust. Published crankcase pumps deliver 0.5
      to 0.8 of a stroke; the transfer passage here has neither inertia nor friction of its own.
    - Published figures are 326 g/kWh, and about 360 inferred from a 1959 trade book. The model burns some 324
      at its rated speed and load with the bulb settled at 690 °C: 240 mg a stroke for the 28 kW at 630 rpm.
    - For an hour such an engine gave 33 kW: the model does at 630 rpm with some 300 of the pump's 330 mg (344
      g/kWh, the bulb at 707 °C; published are 700 to 800). With all 330 mg it gives 35. Asked for more than
      that it slows.
    - Settled at the desk's rated load (420 N m, lamp out), some 5 minutes after a start: 642 rpm (the
      governor lets it run over 630), the bulb at 695 °C; at half load it settles near 540 °C. Without the
      lamp the fire keeps the bulb hot from 75 N m on with its pot; at 50 it goes cold and the engine dies
      within some minutes. With an open exhaust it takes some 250 N m. Many older real engines needed the lamp
      when they ran unloaded, newer ones throttled their air instead (Pollock, p. 356); no figures for a part
      load with an open exhaust were found.
    - Set: port widths, crankcase, pipes, bulb and lamp, the flame's and gas's heat to the bulb (tuned to the
      rated load with the silencer as it comes), the lighting temperature's share, mixing and burning times,
      low friction, the swing and the dose to start (chosen for a sure start from that range), the governor,
      what its idle control gives (the quantity it learns, and more below the idle speed), the pump's 135° in
      both directions.
    - At idle a hot bulb lights early in a slow engine; with the learned quantity alone it sags to some 200
      rpm for the first minute and a half after a start. The larger dose below the idle speed pulls it up.
      Some real engines also turned the spray to a strong jet into the bulb for idling; that is not worked out
      here.
    - Picture (`model/hot-bulb-parts.ts`, `fields/hot-bulb.wgsl`): the engine lies on the bench, cut along.
      Its gas is the four-strokes' flow on the chip with walls and piston of its own (`model/hot-bulb-gas.ts`
      says what it tells), driven by the run's flows: flap, crankcase, transfer passage, over the piston's
      nose, out of the exhaust. The piston is hollow with gas in it. The crank's web, its counterweight and
      the rod push the gas out of their way and draw it in behind, by the share of the crankcase's depth that
      they fill (set: crank 0.7, rod 0.25); the rest passes before and behind them and is dragged along (a
      blunt body's drag). The two air flaps turn by what flows through them, in the picture as in the flow.
      Too fast to see single strokes, the picture shows a steady stream with the run's share. The bulb up to
      the end of its neck is a room of the grid by itself, with the run's own mass and share of burnt gas for
      it. Its fire starts low on its wall, where the spray lands, and what it makes of the gas no longer fits
      in the bulb and shoots through the neck into the cylinder. The run also burns what fuel's vapour is in
      the cylinder from the first moment, so that glows a little before the jet is there. Only drawn: the
      colours, the blowlamp's flame, the bulb's glow (by its temperature) and the depth of the dots.
    - The desk: blowlamp, the bulb's temperature with the range where a start goes as wished (430 to 580 °C),
      the wished direction and the real one, a line that says what to do next, and "Try this". Its sound is
      the four-strokes' voice with a beat a turn and no valves, teeth or starter, its level set near the big
      one's; no sound of the blowlamp. Its piston strikes the block as it does in the four-strokes, its pump
      as it injects, and its air flaps as they open and shut (how hard: set). Its silencer is a bare pot
      (Pollock, Hot Bulb Oil Engines and Suitable Vessels, p. 174), and its exhaust is cut in 3 cm slices: at
      6 cm the blow was smeared and dull. The pipes so take twice the computing; the run is still six times
      faster than real time, the big engine's 19.
    - Compared with recordings of five other hot-bulb engines and one other two-stroke, speed for speed and in
      no single score: boats under load and engines at 450 to 530 are near in spectrum. What still differs:
      beside the two closest recordings (385 and 285 rpm) it sounds far duller with our tailpipe in the mix,
      as the page has it, but much nearer without (spectrum centre 730 and 590 Hz against 1680 and 810): the
      first was made indoors with the exhaust led outside; the beats are too much alike in shape, under load
      too (below 500 Hz 0.97 to 0.99 of one another against 0.4 to 0.97), and at no load mostly in loudness;
      the thumps swell faster than most (8 ms; 15 to 40 in three of the recordings).
  - Wankel (`model/wankel-geometry.ts`, `model/wankel-engine.ts`, `model/wankel-cylinder.ts`, sizes `wankel`
    in `model/engine-machine.ts`; settings `rotary`; the desk's "Engine" row, "Wankel 0.5 l"): one rotor with
    ports in its housing, the plug where the waist is. Eccentricity, radius, equidistant, width, compression
    8.5, rated speed and the torque's speed are those of the first one built into a car
    (en.wikipedia.org/wiki/NSU_Spider); it had a carburettor, here the controller or the hand asks the
    mixture, as the carburettor gave no usable idle. The three chambers are worked out each for itself from
    the trochoid's geometry, with two flame fronts from the plug; what they have not reached as the port opens
    leaves unburnt, gas leaks past the apexes, and one chamber fires at each turn of the shaft.
    - Set: the flank's arc and recess, the ports' places and widths, the plug's place, the gap at each apex
      (0.2 mm²; figures read at second hand are 1.5 to 2 mm², with which the model hardly runs at low speed),
      the pipes and the throttle's place (0.2 m from the port; far from it part load missed half its charges),
      the burning's stirring (2.6) and the friction's square term (0.012 bar), tuned together. No source for
      port timing or pipe lengths.
    - Burnt gas in the charge delays self-ignition as some more octane would, 3 % for each tenth (Hoepke and
      others, SAE 2012-01-0707; from the paper's abstract). The model knocks lightly at idle after a missed
      charge; we doubt that. The knock sensor acts from a swing of 0.5 bar.
    - In the picture the gas moves on the flow grid between the rotor's moving walls, with each chamber's
      burnt share from the run. Its fire starts at the plug and has as much of the chamber as the run's two
      fronts have taken. The grid takes at most two steps a picture for a rotor that jumps too far to be
      followed.
    - Sound: as the other petrol engines, but it repeats with each turn of the shaft and only the gas strikes
      the block. The one fair recording of a single rotor found (Hercules W2000, no load) idles far less
      evenly: its turns differ by 4.2 dB in loudness, ours by 0.5, since ours fires and misses three by three.
      Spreading the burnt gas at the plug hardly changed that and cost power. Nothing found under load.
    - The desk reads what gets past the seals, by what comes in.
    - Its turbo (`boost` of `wankel`; "Boost" above) is the small engine's design, 1.1 of a GT1241 with the
      same nozzle for its size. Both are set; the limits follow Mazda's engines. Held at a speed with the
      throttle open, 91 octane and the limit of 0.4 it begins with:

      | rpm  | without        | with turbo    | boost    | to 90 % of it |
      | ---- | -------------- | ------------- | -------- | ------------- |
      | 2000 | 36 N m, 7.6 kW | 73 N m, 15 kW | 0.15 bar | -             |
      | 3500 | 73 N m, 27 kW  | 95 N m, 35 kW | 0.38 bar | 2.9 s         |
      | 5000 | 64 N m, 33 kW  | 96 N m, 50 kW | 0.41 bar | 2.4 s         |
      | 6000 | 58 N m, 37 kW  | 84 N m, 53 kW | 0.42 bar | 2.4 s         |

      It knocks there and the controller holds the spark back. At the limit of 0.7 and 5000 rpm that is not
      enough, and it eases the boost to 0.60 bar; 98 octane holds 0.68 and gives 104 N m. At 2000 rpm there is
      little boost, but the chambers fill to 102 % instead of 59: with a limit of 0 it still gives 66 N m.
      Both ports are open together for long, so without a turbo the intake swings between 72 and -41 g/s
      there, and the exhaust's width decides (30 N m with a wide pipe, 46 with one of 38 mm, 36 as built; the
      intake's length hardly does). The tank ends that swing and the turbine narrows the exhaust.

    - With the turbo the exhaust goes from its port up into the turbine, which stands above and left of the
      housing with its outlet over it; the charge goes straight down into the tank, and the throttle's pipe
      leaves that at its side. `siteOf` in `model/petrol-boost-parts.ts` says where an engine's header ends
      and its tank stands; all else is the other engines' turbo. At real speed, where the picture shows the
      mean, the chamber at each port takes or gives all that streams.
    - The desk hides what it has not: fuel systems, the belt, pops, compression, piston and tasks.
  - Port injection (`model/injection.ts`, the button "injector"): petrol in proportion to the gas that flows
    into the cylinder, by the mixture set; gas that flows back and comes again gets none twice. A share of
    what is sprayed wets the wall and dries off later, the same wall as the carburettor's
    (`model/wall-film.ts`). Cold, only part of it evaporates: the controller sprays more, and the liquid rest
    goes through unburnt. The vapour takes some of the air's room in the pipe, and its evaporation takes its
    heat from the wall (the charge is not cooled).
  - Direct injection (`model/injection.ts`, "direct"): the pipes carry air alone. The injector in the head
    sprays the dose in parcels from the start set (30 to 340° before the firing top, 280 to begin with) at a
    rail pressure of 100 to 200 bar. Drops of 15 µm evaporate after Spalding's wet-bulb rate and take that
    heat from the charge, so more air fits in and the end gas is colder. The spray's tip flies after Hiroyasu
    and Arai; what reaches piston or liner wets it and dries slowly. What has evaporated mixes within 40° of
    crank; only that burns. The controller doses by the pipe's density and by what it learnt of the last
    cycles; where the air is more than 5 % over that once the intake has shut, as after a throttle opened in
    between, a second pulse makes it up. Set: the drops' size, how many of them stick, the drying times, the
    mixing angle, the nozzle's place and tilt, the cold enrichment. No stratified charge: injected after about
    100° before the top it misfires.
  - Readings of what injection does: `filling`, the air drawn as the intake shuts by what the stroke holds of
    the outside air, and `unburnt`, the share of the fuel's heat that leaves unburnt. Gas caught in crevices
    and quenched at walls is not modelled, so a warm engine at the right mixture shows nearly none.
    - Direct over port at the right mixture and full throttle: 4 to 6 % better filling, small engine at 1500
      to 5000 rpm and big at 370; SAE 2002-01-0839 measured about 9 %. Cold, 16 % of the fuel leaves unburnt
      against 54 %. The highest compression without knock is only some 0.25 higher; the literature gives more.
  - Carburettor (`model/carburettor.ts`, the desk's "Fuel" row, petrol only; changing it starts over). Without
    it the petrol is injected, in the port or in the cylinder. With it the mixture follows from the run: the
    air speeds up in a 25 mm throat, and the fall of pressure there lifts petrol from the bowl through the
    main jet; behind a nearly shut plate the pipe's vacuum draws the idle jet. Each jet gives into a passage
    that also lets air in through a hole, and the pressure in it is the one at which as much froth leaves as
    comes. Before the throttle's edge passes them, the idle way's transfer holes let air in, after that they
    give petrol. The choke holds back the air, and its cam opens the throttle by up to 15 %, as without that
    air it would have nothing to hold back. Opening the throttle works the pump; part of the petrol wets the
    pipe's wall and comes later (Aquino); the bowl empties and its needle valve fills it through the tap. A
    cylinder burns what it drew in by the time its intake shut. Cold, only part of the petrol evaporates and
    more stays on the wall; 40 s of running warm the pipe, and it stays warm until "Start over". There is no
    idle control: the throttle rests on the idle screw, which does nothing while the throttle is open further
    (the desk says so).
    - Warm, the mixture is 0.85 to 1.28 from the screw to the open throttle at 900 to 6000 rpm. Unloaded, the
      screw sets an idle of about 1000 rpm at 4 % to 2600 rpm at 15 %. Cold it starts with the choke at least
      0.75 shut; left shut, it floods as the engine warms. Without the pump a throttle opened at once at 1800
      rpm gives less than half its torque in the next cycle, and most of it only after some ten. The big
      engine has a larger main jet and less from the idle way than its throat's size asks: 0.9 to 1.05 at full
      throttle from 150 to 370 rpm. Unloaded and wide open its governor holds it with next to no misfires.
    - Set, not computed: the holes' sizes, throat, bowl, cam and pump, chosen for those results; the wall's
      shares and times, and how much petrol the wall and the pipe's air hold before the rest runs off; the
      share that evaporates cold; the warming time.
    - Its picture is the engine's third shape (`mixer`, `layMixer` in `model/petrol-parts.ts`) and a third
      "Look at": throat, choke and throttle are walls of the gas's flow, and the petrol leaves the main jet,
      the idle hole and the pump's spout as drops at the rates of the run (`PetrolShown.carburettor`). Bowl,
      jets and throat have the model's sizes; float, needle and the petrol's surface follow its level. Drawn
      only: the drops' size and number, the film's rivulets on the wall, the pump's body, tap and tank, and
      that petrol stands in the main jet's tube up to its mouth while it flows.
  - Misfires: no two cycles have the same eddies and mixture at the plug (set: 15 % and 2 %), nor the same
    burnt gas there. That it lies unevenly and slows the first flame is measured
    ([Johansson, SAE 962084](https://lup.lub.lu.se/search/ws/files/4893726/625828.pdf)); by how much is set:
    10 %, for every engine with a spark. It says only where the burnt gas lies, not how much there is. This is
    what makes a race camshaft stumble at idle: its work spreads by 8 to 11 % with 5 %, 24 % with 10 and 31 to
    33 % with 15; the mild one stays at 1.5 to 1.7 %. No published spread for two such camshafts was found;
    above 10 % a car is said to drive badly. So near its limits the engine misses some cycles and beyond them
    all. Fuel that left unburnt collects in the exhaust and lights behind the next hot charge; one hears the
    bang and sees it burn there (`model/exhaust-fire.ts`; 15 % of it burns before it leaves the header, set). It
    burns no more than the air that leaves with it can. The Wankel's lights by the same rule; its picture shows
    no flash. At the rev limiter an injector stops its petrol and the spark goes on, so little collects; a
    carburettor cannot stop, there the spark is cut and it bangs. Mixture thinner than some 0.6 of the right one
    does not light in the pipe. When and how loud are set. With the mild camshaft an unloaded idle is smoother
    than a real one, which keeps more burnt gas.
  - Knocking damages the piston's crown, which then drags on the shaft, up to 10 N m, until Repair. That loss
    is set, not worked out: no gas blows past a holed piston.
  - Two clocks (`model/petrol-playback.ts`): readings and sound go at true speed. The picture's crank turns 1
    to 3000 times slower than the engine does now (40 to begin with), so a faster engine looks faster. It
    shows the last whole cycle that ran and at its end takes the newest, so a change in the fire is seen in
    the next shown cycle; throttle, choke and the head move at once. That cycle is kept while the engine runs
    down after Stop. Where there is none (starting, or a two-stroke thrown back) crank and gas show the run's
    present moment, at its own speed and with its real flows. What it gets of a frame is `PetrolShown`
    (`model/petrol-shown.ts`), for the diesel with a part of its own (`DieselShown`: spray, evaporated and
    burnt fuel, soot and glow plug). Each engine has its shape in `engineShapes` (`model/petrol-parts.ts`):
    roof, piston crown, valves and channels, from which its bodies are laid and the gas flow gets its walls.
    The diesel has an all but flat head with upright valves, a bowl in the piston that holds the computed
    volume, an injector with six jets and a glow plug. How far the jets fly, how much is still liquid, burns
    or has turned to soot is computed; drawn is the share of light that the soot takes. While the nozzle
    sprays, the liquid fuel is drawn as six jets, thin at the holes and widening to the tips, darker than the
    fire, with single drops flying off their ends. The direct petrol injector sits in the head's flank under
    the intake. Both injectors are sawn open (`model/engine-injector-parts.ts`): the fuel's line, the bore
    full of fuel in the fuel's colour and the needle. What leaves the nozzle since the last picture comes out
    as drops, however short the injection is (`sprayedBetween`), and each leaves its light along what it flew
    while the eye adds it up, some 1/15 s. Petrol's last as long and fly as far as the run works out, fast at
    first and then slower, and the gas takes them along: a drop of 15 µm has lost its own swing after some 0.5
    ms (Stokes' drag) and lives 5 ms. Not worked out: that the spray drives the gas in turn, and that bent
    drops wet other metal. The diesel's start near the jets' tips. Drawn only: the needle's lift, which nobody
    would see at its true size, the drops' number and fan, the diesel drops' flight, how wide its jets are,
    and the colours.
  - Two engines, one layout: `engineShapes[machine][kind]` lays both out in the small engine's decimetres
    ("head units"), drawn `unit` = bore / 96 mm times as large, so shaders and flow serve both. Stroke, rod,
    valves, ports and pipes follow the machine's data. The big engine (`gear: 'pushrods'`) has gear-driven
    camshafts, pushrods and rockers, a cast column on a concrete plinth and a 2 m door beside it. It stands
    upright, so that the cut cylinder stays in the free middle of the screen. Set or only drawn: the valve
    gear's sizes, the column, the plinth and the room.
  - Flywheel, belt and dynamo (`driveOf`, `layDrive`): the wheel on the crankshaft is an iron rim (7200 kg/m³)
    whose moment of inertia is the chosen one (spokes and hub not counted), laid anew when the slider moves,
    with a chalk mark. It is 0.8 to 1 of its radius and 0.2 of it wide in the small engine, 0.85 to 1 and 0.14
    wide in the big one, about 1.6 m across to begin with. A leather belt drives the dynamo's pulley at the
    speed of the two radii. Set: the rim's proportions and the pulley. Drawn only: the belt (no slip), the
    dynamo's parts, and the small engine's starter and ring gear; the big engine shows no starter. The big
    engine's injector lines end in a drawn tank on a post.
  - Load bank (`model/engine-load.ts`, `bankOf`): the dynamo's load is ten coils of resistance wire in open
    air, in a frame of angle iron with a knife switch each, as generators are tested on; each takes a tenth of
    the desk's largest load at the engine's full speed (2.7 kW the big one's, 1.3 kW the small one's). The
    load switches them on one after another, the last one in part. A free generator's voltage goes with the
    speed, so a coil's power goes as the speed squared; a holding one is taken to be regulated, and as many
    coils are on as take the power it takes off the shaft. Each coil's temperature follows from that power
    against what it radiates (the fourth power), in true seconds, and it is too heavy to flicker; from about
    550 °C it glows, dark red to orange. One 100 W bulb beside the bank is always on the generator: its
    filament follows the crank's speed at the shown moment of the turn (the run keeps it with the cycle) in
    the picture's time, so at a slow idle with a light wheel it flickers with each stroke. The bulb's 100 W is
    left out of the load (under 1 % of it). Set: 900 °C for a coil at its rating and 4 s in which its wire
    would reach that if it gave nothing off, 0.15 s for the bulb's filament (both from memory, not looked up),
    the regulation, a lossless dynamo, and the bulb's exposure: a faint filament is lifted and a full one held
    back. Left out: burning through (the power is held at 1.6 times the rating), the air's cooling, the wire's
    resistance changing with its heat. Drawn: the rack, switches, bulb, cable and the light on the wall, which
    is set.
  - The waves of a knock are worked out from the same cycle once more, in a worker of their own
    (`model/petrol-waves.ts`, `model/petrol-knock.ts`): some seconds, so they show a little after the knocking
    begins. Below 800 times slower the ringing would flicker, and the picture gets how strongly it rings; for
    that limit the pitch is 6.4 kHz in the small bore and lower in proportion in the big one (the sound does
    not follow the bore yet). Where gas lights by itself there is a flash, and the stronger it rings the more
    it shines. Where and when are worked out; color, strength and how long it shines (0.6 ms) are picked.
  - Sound (`model/petrol-sound.ts`, `app/petrol-worklet.ts`), stereo: what the gas line gives at the
    tailpipe's end and at the intake's mouth is what one hears. The run writes it down without a gap, 24,000
    times a second (`model/engine-ear.ts`), and the sound's thread plays it some 0.1 s later, so every stroke
    is heard once, as it was, also while the throttle moves; only where the page is late is the last cycle
    heard twice. The cylinder's pressure thumps the block, and a knock rings in it. Unburnt fuel that lights
    in the header sends its bang through the same pipe. Gas hisses in the valves' and the throttle's gaps as
    hard as its jets push there. The block's tones, the tailpipe's width, when the valves strike and how hard
    follow the machine: the large one sounds lower and each of its strikes is heard on its own. Valves strike
    as hard as they land in the run, on seat, cam or piston, the piston with the root of the pressure that
    throws it over. Knocking rings in the gas at the tones that fit across the bore (Draper; about 5.8 kHz in
    the small engine, 3.0 in the large), each knock another mix of them; its strength is set so that they stand
    out as in microphone recordings of knocking, which peak just above 6 kHz (SAE 2007-01-0007). Each of four
    parts (the exhaust with a wastegate's own pipe, the intake with the lift-off valve, the block, turbo or
    blower) is heard from where it is drawn (`petrolPlaces` of `model/petrol-view.ts`, `model/petrol-ears.ts`):
    straight, and by way of the floor and the back wall, each later and weaker by its longer way. Low tones tell
    the side by when they reach each ear, high ones by how strong, so that one loudspeaker loses next to
    nothing. One stands still 1 m before the bench, 2 m before the big engines; zooming and turning change
    nothing. All echoes together are about as loud as what comes straight, as 1.2 m away in a dry hall of some
    130 m³; the late ones are alike at both ears in the bass, as in every room here (`dryRoom`). Set: where one
    stands, what floor and wall throw back (0.8, from 250 Hz to 4 kHz: deeper, it would make gaps in the bass)
    and the head's shadow. Distance does not make a part quieter beside the others, the exhaust's end is where
    its pipe leaves the picture, and the other walls are left out. Of the range in loudness between idle and
    full load, and between one silencer and another, six tenths are taken out again, by the mean loudness of
    whole cycles of all that one hears, weighed about as the ear does, and peaks over full scale are bent over:
    an open exhaust's blows are the sharpest. The small engine is some 26 dB(A) louder at full load than at
    idle, and comes out some 10 louder. By the exhaust alone, an open one turned block and intake down and came
    out no louder than a silenced one. Set: loudness, how much of that range is taken up, the starter's whine,
    and (`rough`) how loud roar, hiss and the rattle of valves, piston and camshaft drive are, how much one
    fire's blow differs from the next, how long a strike rattles, and the small block's tones. The strikes and
    the block's tones are set after recordings of five four-stroke singles that run free at 167 to 1,300 rpm,
    each beside this engine at the same speed; under load there is none to compare with. Not measured against
    real ones either: pops, the knock's ringing (only its pitch and height follow published figures), the
    limiter and the big diesel's idle. The diesel sounds through the same pipes; its harder knock is the steeper
    rise of its own pressure at the block, with no sound of its own.
  - Picture (`runtime/field-petrol.ts`, parts in `model/petrol-parts.ts`, light and materials in
    `fields/petrol-look.wgsl`): the engine cut open in the light of its workshop, near at the chamber or
    whole. The heads' water rooms are drawn: each fills what the engine's own ports, guides, plug and injector
    leave it behind walls of one thickness. So is the oil's room in the turbo's housing. The fineness of the
    fire's wrinkles, its heat, the knock's waves and the crown's damage are the run's. Dots, sprayed fuel and
    lamps: `fields/petrol-dots.wgsl`.
    - Another engine, boost, pipe or turbo is made ready while the one that stands there stays in the picture. Its
      pieces (`model/petrol-pieces.ts`) are laid in two workers, and only those whose figures changed. What a
      slider changes are numbers that the shaders are told (`Boosted`, the end of `Asked`), so it compiles
      nothing unless the gas's grid changes its size or the coarsest level's share of cells its step; between
      the new walls the running gas goes on. Another engine or boost compiles its shaders, about half a second
      the first time.
  - Gas (`fields/petrol-flow.wgsl`, `runtime/petrol-flow.ts`; `model/gas-asks.ts` makes of what each engine
    tells of the shown moment what the grid takes): one flow on a flat grid in the cut (1 mm cells in the
    small engine, 2.8 mm in the big one, 2.5 with a boost), from before the trumpet past throttle and valves
    through the cylinder to the sawn end of the exhaust, on the graphics chip; with a boost from its mouth to
    the silencer. How much comes, leaves, swells and is pressed together is the run's; jets, swirls and mixing
    follow from walls, valves, throttle and piston. The grid carries the share of burnt gas, and after each
    step brings every room (the pipes, the cylinder or chambers, the two-stroke's crankcase) to the run's
    share of it by mass; one set of dots goes through all of it, and as many of those at a place are burnt as
    that share says.
    - Fire is part of that flow, by one law in every engine. Beside the burnt share the grid carries the share
      that this fire has had (residual gas of the last one must not light anything). The fire starts where it
      does in the engine: at the plug, along the diesel's jets, on the hot bulb's wall. From then on it eats
      into what lies at its edge (burning in proportion to the fire's surface, as flame surface density models
      have it), by as much as makes its share of the room the run's, and the flow carries it on. Were the run
      to burn faster than that edge can go in a step, up to 16 cells, the rest would burn all over the room;
      that happens in a knock, in the last corners, and at the start of the diesel's fire.
    - All of a room swells or is pressed together by its change of pressure (`-dp/dt / (gamma p)`). What its
      balance of mass then still lacks is the fire's heat, and the burning cells get it, in proportion to what
      burns in each: so the fire pushes the rest away. Set: never more room than the fire gains by.
    - How much thinner the burnt gas is than the rest follows from the run's heat of it and from the rest
      being only pressed together since the fire lit. Dots stand thinner there and the haze is fainter.
    - The picture (`fields/petrol-haze.wgsl`) has one glow for all engines: what the fire has had shines by
      the run's heat of it, and where it burns in this moment there is its front. Drawn are the colours (blue
      fronts where fuel and air were mixed before, yellow soot in diesel and hot bulb), the clouds in it and
      the wrinkles, which fold it otherwise at each depth. The soot's lumps and threads are noise that the
      flow draws out for .4 s and that is then new, two patterns in turn, so no stroke looks like the last; as
      the fire cools it turns from yellow to red.

    Once the fire is out, that difference in density fades as fast as the grid mixes, so no gas changes all at
    once; a pipe is also seen to change no faster than that where the picture passes from one cycle of the run
    to another. The injector sprays as many drops as the cycle takes petrol; the air tears them along, they
    dry, and air with petrol in it turns from blue to green. The flow runs at the picture's pace, and speeds
    over 3 dm/s before the eye are shown slower, so gas takes longer through the pipes than it does. Gas is
    never drawn slower than its walls: where the piston or the rotor moves faster than that in a turn before
    the eye, the limit is that speed, one number for grid and dots. The flow gives nothing back to the run.
    Set: how fast swirls calm down, how fast whirls too small for the grid mix the petrol through, how drops
    dry. Drawn: how deep behind the cut a dot is. How dense the gas is, a haze shows in every room, the tank
    and the pipes that are cut open (`fields/petrol-haze.wgsl`): it hides by the run's density and by how deep
    the drawn metal is open there, blue for air and brown for burnt gas where the grid has carried each; only
    the two colors and its strength are set. The dots alone do not show density, as a place may have .5 to 6
    times its number; within that a dot lasts as long as its gas is in the picture, and gas pressed together
    brings its dots together. `test/engine-walls.test.ts` checks for every engine that the gas has no room
    where the cut shows metal. Left out: stems, which would part the flat channel. Streaks are what the eye
    adds up over 1/15 s.

  - Real speed: the picture shows single moments, as a camera does, so an engine in step with the screen seems
    to stand. Where strokes only flash by, no fire can spread from picture to picture, and the eye sees their
    mean: each place of the grid in a cylinder or chamber adds up over some 0.4 s (set) what the run has
    there: its density, its burnt share, and how brightly that shines by its heat. The pipes show the mean of
    what goes through them.
  - Stopping: the engine runs down at its true speed and the picture slowly, so the two stop at different
    angles. The drawn crank then swings to where the engine's stands, and the next start goes on from there.
    That swing is drawn.
  - Desk (`app/petrol-desk.tsx`; levers and gauges shared with the locomotive in `app/desk-parts.tsx`): this
    scene has no card. All that one sets stands left of the picture in one panel (start, throttle, load and
    generator; engine; hot bulb; fuel and ignition; exhaust; picture), every row on one grid of name, way and
    number, since most of it is moved while the engine runs. All that one reads stands right of it (gauges,
    readings, pressure curves or the dyno pull, tasks). "Replay" gives a cold, unharmed engine again. Where
    gauges, levers and sliders end is the engine's data (`desk` in `model/engine-machine.ts`). "Keep as
    before" keeps a settled run (speed and torque the same over the two halves of 4 s; each reading its mean
    over them): its readings and its pressure curve then stand beside what runs now, through another engine or
    fuel system, with the difference once that has settled too. Changing the fuel system keeps a held speed.
    Direct injection has two sliders of its own, injection start and rail pressure. A control that does
    nothing now says so (the idle screw with the throttle past it), and titles say what idle screw, pump,
    choke, octane, silencer, flywheel and glow plug do. "Slowed" stays as set, also through another engine;
    "real" and the engine's usual factor are one press away.
  - Dyno pull (`model/engine-pull.ts`, the bench's part in `model/petrol-run.ts`, the plot in
    `app/petrol-pull.tsx`; the desk's "Dyno pull"): the engine that runs on the bench, on its own brake. The
    lever goes up, the holding generator keeps the speed where the pull begins for 2 s (5 in the big one) and
    then lets it climb evenly; picture, sound and readings go on as always. A standing engine is started
    first, a faster one comes down with the lever shut: at full throttle it knocks on the way, and the spark
    would still be held back for that in the curve. Touching throttle, load, held speed, generator or Stop
    ends it, and nothing of it is kept; else it ends at the limiter, where a governor begins to take fuel or
    throttle back, once it has climbed for 3 s at less than a fiftieth of its rate, or as soon as it falls
    back by 5 %, as with a valve just bent. With limiter or governor off only the last two are left, and the
    plot's axis grows with the curve. The desk's settings never change, so the hands have back what they had.
    - Torque of a cycle: the work that brake and load took and what the flywheel gained, by the angle turned.
      That is exact, also as a cylinder's speed swings. As an engine dyno does
      ([US 4,501,138](https://patents.google.com/patent/US4501138): inertia times acceleration, windows of
      about 100 rpm, a moving average of 15 points, and some 5 s from idle to the top, which agree better with
      steady runs than half a second), the cycles are gathered in 50 windows, each the weighted mean of up to
      five on both sides. Power is torque times speed. No correction for the air's pressure: it never changes.
    - Camshafts in a pull, small engine, 98 octane, limiter on, the most torque and power with their rpm:

      |       | chambers                      | open                          |
      | ----- | ----------------------------- | ----------------------------- |
      | mild  | 33.3 at 2710, 11.7 kW at 4040 | 35.1 at 2810, 11.2 kW at 4040 |
      | sport | 33.2 at 2030, 12.4 kW at 4580 | 36.1 at 3370, 14.8 kW at 4490 |
      | race  | 31.2 at 2210, 11.0 kW at 5030 | 33.9 at 4020, 15.6 kW at 4670 |

    - | engine           | from, rpm | climbs, rpm/s | takes  |
      | ---------------- | --------- | ------------- | ------ |
      | small, petrol    | 2000      | 400           | 11 s   |
      | small, diesel    | 1500      | 250           | 10.5 s |
      | Wankel           | 1500      | 450           | 12 s   |
      | hot bulb         | 300       | 30            | 11 s   |
      | big, either fuel | 150       | 9             | 28 s   |

      Without the limiter the small one takes 26 to 34 s in all and the big one 2 to 3 minutes, as it then
      goes three times as fast.

      Set, with the time to start, settle or come down on top. The big one's flywheel would take all of its
      torque in 15 s. The set speed stays at most 1 s ahead of the engine: one with the heaviest wheel climbs
      as fast as it can (the small one 2 minutes) and gives the same curve.

    - Against the same engine held at a speed, full throttle, warm: small petrol within 4 % from 2500 rpm on,
      small diesel within 1 %, the big ones within 2 % without boost (5 % at one speed), the Wankel within 2 %
      from 3200 on (9 % more at 2100), the hot bulb 4 to 7 % more (probably since its bulb gets hotter when
      held for long). Two pulls of one engine differ by up to 3 %, as its cycles do, and a cold engine's by up
      to 4 %.
    - A turbo needs its time. In a pull it is behind what it would hold at that speed: the small petrol turbo
      up to 5 % less at 2500 rpm and the same from 3000 on, the Wankel's up to 9 % less at 2500 to 3000, the
      small diesel's 16 % less at 2000. That is its lag, as on real dynos, where
      [too short a run does not make full boost and too long a one hides the lag](https://www.darksidedevelopments.co.uk/Blog/dynos-what-to-know).
      The other way round, the big petrol turbo gives up to 19 % more below 250 rpm than held there: probably
      since the controller takes boost and spark back only after some seconds of knocking. Begun at 1500 rpm
      the small engine knocked so hard that its spark was still late at 3000 (the belt's curve 10 % low), so
      it begins at 2000.
    - The desk shows torque and power with their peaks in place of the pressures (the switch "pressure,
      power"), and the last whole pull paler behind. Both outlast another fuel system or boost; another engine
      and "Replay" drop them.
  - Tasks (`model/petrol-tasks.ts`), offered for the engine whose numbers they are set for. Small: most power
    without knocking and least fuel for 5 kW, both at 3000 rpm and measured over 5 s with ignition and mixture
    by hand; and an idle set by hand, as low as still carries 9 N m that switch on for 8 s. Big, with petrol:
    the slowest idle that stays even for 10 s with idle set by hand (the flywheel helps); and the lightest
    flywheel that carries 120 N m for 5 s from an idle under 160 rpm with throttle and wheel left alone. The
    best of each is kept in the browser. Diesel (`model/diesel-tasks.ts`), small engine only: a cold start,
    the fewest seconds of starter; the most torque at 2000 rpm with at most 100 mg/m³ of soot; and 5 kW on the
    least fuel at any held speed, without black smoke and with the injection start by hand. And one for each
    engine on petrol or its own fuel: a power to beat in a dyno pull, the piston harmed by no more than 5 %.
    Tried by runs, kW as it comes, the best of a single change, and the best found:

    | engine   | to beat | as it comes | one change            | best found                                                             |
    | -------- | ------- | ----------- | --------------------- | ---------------------------------------------------------------------- |
    | small    | 19      | 11.3        | 17.3 (belt, 0.7 bar)  | 29.7 (turbo 2.0, direct, 102 octane, wheels 1.3, sport, wide and open) |
    | big      | 28      | 19.0        | 26.3 (governor off)   | 66 (belt, direct, 102 octane, race, wide and straight, governor off)   |
    | hot bulb | 41      | 35.3        | 43.3 (open exhaust)   | 43.3                                                                   |
    | Wankel   | 60      | 38.6        | 59.2 (turbo, 0.7 bar) | 69.1 (turbo 0.7, 102 octane, housing 1.3)                              |

  - Scene (`model/petrol-scene.ts`): `petrol-engine`. Tests: `source/test/petrol-engine.test.ts`,
    `source/test/petrol-run.test.ts`, `source/test/petrol-sound.test.ts`, `source/test/gas-pipe.test.ts`,
    `source/test/diesel-engine.test.ts`, `source/test/diesel-run.test.ts`, `source/test/carburettor.test.ts`,
    `source/test/petrol-tasks.test.ts`, `source/test/petrol-injection.test.ts`,
    `source/test/engine-pull.test.ts`, `source/test/chip/petrol-flow.test.ts`,
    `source/test/chip/petrol-fire.test.ts` and `source/test/browser/petrol-engine.test.ts`.
- <a id="fridge-cycle"></a>**How a heat pump works.** The row `heat-pump` (`runtime/heat-pump-grid.ts`,
  picture in `runtime/field-heat-pump.ts` and `fields/field-heat-pump.wgsl`) runs a heat pump cut open:
  propane boils in the outside air's heat, a compressor squeezes it, it turns liquid as it heats water or a
  room's air, and a valve lets it back. Switched to cooling, a four-way valve turns that round: the water or
  the room's air boils it, and the outside air turns it liquid.
  - It is one model with its sides given: the four-way valve's slider (`slider`, 0 to 1) says how far each
    coil's pipe is open to the squeezed gas and to the compressor's inlet, and all else follows from that. The
    warm coil is the one with the higher pressure at that moment. The coils keep their places in the picture,
    the house's above and the outside air's below, and the names go by place or by what happens there: `upper`
    and `lower`, `condenser` and `evaporator`.
  - **The switch-over is computed.** The slider is pushed by the pressures, as a real one: it starts only
    while they are more than 1 bar apart, so in a machine that has stood for a minute or so the switch waits
    for the compressor, and the sentence says so. Once it moves it goes to its end. On its way its cup's rim
    stands over ports that are open on both sides, so squeezed gas rushes right to the inlet and into the cold
    coil. The valve's chamber, the separator and the two coils are four pressures that are solved together at
    each step's end (`turn` in `model/heat-pump.ts`); gas streams by the root of the fall in pressure, at most
    at the speed of sound. So the compressor runs light at once, the coils' pressures meet after about 5 s and
    build up the other way within 20 s, the liquid's valve lets propane run back, and liquid left in the coil
    that was warm boils off or comes along into the separator. Each opening between two cells has one flow of
    mass and one of heat, so mass is kept, and the energy adds up within 2% (`source/test/heat-pump.test.ts`).
    No pressure, flow, heat or power jumps, with any compressor, also with a second click while it slides
    (`source/test/four-way-valve.test.ts`).
    - Set, not computed: the bore of 10 mm, the 1 bar, and the slider's time of about 1 to 1.5 s, slower as
      the pressures meet. A real one takes a tenth of a second; slower, it is seen.
    - The valve's bore costs a little pressure all the time: the usual winter day gets 4.45 kW of heat for
      each kW, not 4.5.
    - Names, arrows, colours and sentences go by what each part does at that moment. Meanwhile the picture
      shows no COP, as the machine stores heat or gives it back.
  - Between the four-way valve and the compressor stands a **liquid separator** (`separator` in
    `model/heat-pump.ts`), as gas can be squeezed and liquid cannot. It holds 0.75 l (chosen: more than twice
    what comes after a switch) and has a pressure of its own, so mass and heat stay whole. Liquid stays at its
    bottom and the compressor draws gas from its top through a bent pipe. A small hole low in that takes back
    at most 7% liquid by mass, with the oil: after a switch it is empty in about 45 s, with 0.5 kg of propane
    in two minutes, and after an hour's rest in four. A real hole is to that end; its size is chosen, and oil
    is not modelled. With the right filling the compressor gets no more than that after a switch, a start
    after hours of standing or with the valve fully open (without the separator it was up to half). With too
    much propane it fills to the pipe's end at 0.8 of its height after a switch, and up to nine tenths of what
    the compressor draws is liquid. Above 10% the rolling piston, the piston and the turbo wheel stop, as
    liquid cannot be squeezed; a heater of 1.5 kW boils the separator down to 0.6 of its height and they start
    again (`lock` in `model/heat-pump.ts`, all three chosen). With 0.7 kg that happens about every 40 s after
    a switch to cooling. The scroll, whose spirals can give way, runs on. While nothing is drawn it takes no
    part.
  - Liquid that comes with the gas is seen as drops in the pipes, faster than the gas. In the picture the
    level rises only while drops fall in, about a second behind the model's, and what spills over is said and
    shown once it stands at the pipe's end there. The small rest that comes through the hole is not drawn in
    the compressor. The gas in the separator belongs to the chip's particles.
  - The valve is drawn cut open, with the gas in it on the graphics chip: it runs from under the valve down
    through the separator to the compressor, up into the chamber, round the cup and out at the port that the
    cup leaves open. Between a coil and the valve the parcels carry their own temperature, and the pipe is as
    warm as what is in each of its 24 pieces, so a change is seen to run along it.
  - The state is `model/heat-pump.ts`: each coil with its two pipes is one pressure and 16 pieces with an
    enthalpy, 14 of them with a metal temperature. The compressor's metal has one of its own: the squeezed gas
    warms it on its way out, and it gives heat on to the warm coil by gas that rises in the pipe, so no heat
    is lost and the running machine's numbers hardly change (the hot gas is 2 to 3 K cooler). It holds 0.4
    kJ/K, about a tenth of a real one, so a cold start warms it in half a minute; stopped it cools in minutes.
    Another kind of compressor comes as cold as the air outside. What the metal takes is missing in the
    propane, the water and the air within 2% (`source/test/heat-pump.test.ts`). Boiling point, temperature and
    density follow from pressure and enthalpy (within 0.13 K of NIST for the boiling point and 2 K for gas).
    Gas runs ahead of the liquid beside it (Zivi's slip), and liquid runs level in a coil. The propane is
    conserved, and heat out is heat in plus power. The compressor slows itself above 28 bar, below 1.3 bar and
    when its gas comes near 140 °C, where the oil would break down (Secop's data sheet 195B4435 allows 140 °C,
    Danfoss's application guide AB478735922007 150 °C); before that the valve holds less superheat. Seven data
    sheet points from −7 to 35 °C outside and with water up to 55 °C agree, two of them of cooling; beyond
    them it is a guess. Frost and defrosting are left out.
  - Grid settings: `simple` (below), `speed` (turns a second; the turbo wheel makes 105 times as many),
    `compressor`, `valve` with `auto` (1: it keeps the gas `superheat` kelvin above its boiling point),
    `filling` (kg of propane, 0.10 to 0.70; a change goes through a bottle at the upper coil's pipe, about
    0.03 kg a second), `cools` (how the four-way valve is asked to stand; 1: to cool), `season` (1: summer),
    `outside` (the outside air in °C), `indoors` (0 and 1 water for a floor or for radiators, which are fan
    coils when it cools and differ only in what the card sets; 2 air; 3 a buffer tank, below, with a `coil` or
    without), `waterIn` and `waterOut`, `flow` (litres a minute, 3 to 40) with `pump` (1: the pump finds the
    flow for the wanted outlet), and `room` (the room's air). Heating and Cooling set the season and turn the
    valve with it: 7 °C outside and water of 30 to 35 °C, or 32 °C and 23 to 18 °C for a cooled floor; a fan
    coil gets 12 to 7 °C. The outside air, the water that comes in and the room's air glide there within 17 s
    (`inSeason` in `model/heat-pump-scene.ts`; set), as a day does not change with a valve. A click on the
    four-way valve sets `cools` alone. The card then marks neither Heating nor Cooling and says which way the
    machine runs in which season: turned to cool at 7 °C it takes heat out of the house's water and heat runs
    downhill, with little work. Real machines thaw their outer coil that way; frost is left out here. A hand
    on the valve or the pump in the picture sets `auto` or `pump` to 0 in the same edit; asking for an outlet
    gives the pump back to itself. Water out stays at least 1 K above Water in, or below it when it cools
    (`field-edits.ts`).
  - It opens settled, as after minutes of running with its settings, and so does Replay. While it changes, the
    heat that goes out is not what comes in: the metal and the propane keep some or give it back (`stored` in
    `model/heat-pump.ts`), which the picture says instead of a COP. The nodes publish the temperature in °C of
    what the picture shows there, so the Probe reads propane in the coils and the water or air beside them.
  - Plates, sentences, mistakes, the temperature curves and the pressure diagram (Show: Pressure) come from
    the calculated state (`model/heat-pump-scene.ts`), and the sentences hold as it runs: with the compressor
    off none says that something is squeezed. What goes wrong brings a label: more than 10% liquid in what the
    compressor draws (it stops, or the scroll runs on) or in what leaves the cold coil (the separator catches
    it, which is told without the warning's colour), gas more than 15 K above its boiling point, too little
    propane (gas reaches the valve) or too much (more than 10 K subcooled), the compressor off, a stalled
    turbo wheel, more than 28 bar, gas too hot, and a pump that cannot bring the outlet. The stream of heat is
    11 units wide for a kW, in the compressor's power as well.
  - The propane is drawn as parcels of 0.05 g, 7200 at the usual filling (`runtime/heat-pump-flow.ts`). The
    model's pieces own mass and heat; a parcel goes with the flow of its phase there, and boils or turns
    liquid as often as its piece does, in the warm coil as a drop on the cold wall. They keep within a few
    parcels of each piece's mass. Gas spreads over the width of a coil or pipe and from dense places to thin
    ones (`even`), so that no part of a pipe stands empty; it moves drawn parcels only, not mass or heat. The
    warm coil's liquid is a shallow layer whose level the model gives; drops and surges from the valve make
    waves on it that nothing else feels. `model/compressor-rooms.ts` gives what moves in the compressor; the
    shader draws the metal from it and the gas runs into it.
  - As the coils change roles the pool fades out within half a second, is laid in the other coil by the
    model's liquid, and fades in; between, the liquid's level is drawn. The gas particles in the valve leave
    by one port at a time, which changes as the cup passes the middle; the arrows and the parcels in the pipes
    show the flow through both.
  - The cold coil's liquid, in whichever coil that is, is a pool that boils (`fields/coil-pool.wgsl`, run by
    `runtime/coil-pool.ts`): some 50 000 particles in a straight channel of 1020 by 86 cells, moved as in
    `splash` (affine PIC/FLIP and the multigrid pressure solve) in slices of 1/120 s. A bubble is a disc in
    the pressure solve. It weighs nothing and its growth is a source, so it pushes the liquid aside, rises,
    joins others and tears the surface open. Heat goes to the wet floor: to the bubble on one of 68 spots, or
    straight to the surface where the liquid is a film of less than 3.5 cells. A bubble holds what has boiled
    into it at the model's density, or less room where the liquid, drawn too large, leaves the gas less.
  - The model stays the owner of the state, and nothing goes back to it. It says what comes from the valve and
    goes to the compressor, what boils in each piece and how fast the liquid runs there. The gas above does
    not push the liquid in the picture: each column is pulled to the model's pace (12 times a second). A piece
    that has more or less than the model's by over 3% loses or gets particles at its surface within a second
    or so, sooner the further it is off. The liquid is drawn 3.5 times its volume, or it would be a film; as
    the coil fills after switching off, that falls to 1 for a full coil (`drawnLarger`). Chosen, not measured:
    the 68 spots, how warm each has to be, the size at which a bubble lets go, and gravity (4000 cells/s²,
    slow for so large a picture). The gas that draws the liquid up over the lip of the compressor's pipe is a
    chosen pull, too. The channel's ceiling and walls stay dry.
  - The trial before it ran on its own, without that correction, for one fixed state. Two of its limits were
    missed and accepted: a piece's share of gas was off by up to 0.115 (limit 0.10, only the twelfth piece),
    and 7.4% of what the last three pieces held was liquid (limit 5%). In the scene a piece is off by at most
    0.09 and the last three hold less than 1%, measured with the correction and with the model's gas above the
    pool. What boils by heat is the model's within 1%; beside it the correction adds about 8% of what comes
    from the valve and takes as much away. As a flooded machine starts, the outlet's piece lags behind the
    model for some seconds, by up to a third.
  - The warm coil was tried with the same pool and stays a drawn layer. What turned liquid as a film on the
    ceiling and as drops that hung, let go and fell in came out right (within 1% of the model, shares within
    0.104), but not its full end: the liquid packed at the outlet, 70 g where the model has 51, the pipe did
    not fill to the ceiling, and the correction had to carry 2.7 times as much as came through. The outlet's
    given pace packed it; with a pressure outlet it fills, but the gas must push too.
  - The gas from the four-way valve through the compressor and back into the valve is one set of particles on
    the graphics chip (`fields/compressor-gas.wgsl`, run by `runtime/compressor-gas.ts`), each a few of the
    loop's parcels, as many as give it 40 square units of room, and more where there would not be enough of
    them. They push each other apart by their pressure (smoothed particles, pressure in proportion to density)
    and are pushed by the moving metal, with a part of its own for each kind and its measures from
    `runtime/compressor-metal.ts`. Suction, squeezing, the flaps' opening, gushes and back-flow follow from
    that. The turbo wheel's blades push as hard as the pressure that the model says they build, as the picture
    turns too slowly to throw gas outward. The model gives how much comes and goes and both ends of the scale;
    nothing goes back to it. The picture reads the particles where they are; the processor learns a few frames
    late who has left and where the marked drop is. A particle keeps its place in the buffer, and only the
    flow knows its parcels: one that has left coasts on at the pipe's pace until the flow has taken it over,
    so none is lost, doubled or swapped (`source/test/chip/compressor-gas.test.ts` checks that, that none is
    in the metal, and both pipes' density and the closed room's pressure against the model). The cold coil's
    gas hurries when the drawn compressor has got less than the model's drew. While a scene opens the gas
    finds its places in a closed loop.
  - In the Pressure view propane is coloured by pressure (`pressureColours`), in the compressor by each
    particle's own: its density against both pipes', between their two pressures. In pockets hardly wider than
    two particles that is only an estimate: the scroll's are coloured up to about 20% too low.
  - How stiff the gas is drawn (`stiff`) decides how far its pressure runs over the warm coil's while it is
    pushed out: the drawn metal moves at up to half of the speed of sound in the drawn gas, a real one at a
    tenth. Too soft it went to 2.4 times in the rolling piston, and wider ports or a quicker flap did not
    help. Now it is at most 12% over with the starting values and 19% with a radiator. A measured rolling
    piston runs 10% over at 80 turns a second and 25% at 200 (Zheng et al., arXiv 2407.11080, figure 9).
    Stiffer gas takes more steps a frame.
  - The indicator diagram beside it is pressure over room, the mean of the last eight turns of the same
    particles, and dashed the model's curve. A closed room's pressure is the drawn gas in it by its drawn
    room, and stays within 7% of that curve in all three once the gas has settled: a piston just put in starts
    15% below it and needs about 16 s. The gas in the pipe before the piston's port is up to 30% denser than
    the model's, as it is held up there. For the turbo wheel, which closes no room, the diagram is pressure
    from the hub outward. The drawn scroll's pockets shrink to 0.42 of their room before they open to the
    middle, the model's to 0.45. Its line jumps up there: the gas in the middle, which is denser, runs into
    them.
  - Metal has the hue of its own temperature and keeps its brightness (`warmed`), so that the propane, which
    shines, still reads: the compressor's from the model, a coil's by its pieces, a pipe's as warm as what
    streams in it.
  - Gas is drawn alike everywhere: one colour by temperature and density (`gas_of`), and grains of the same
    sizes and brightness, though those in the pipes are parcels and those at the valve and the compressor run
    on the chip. In the compressor they lie under the metal, whose pass runs a second time over them. There
    and in its pipes each particle tints the gas round it, as warm as its own density makes it between the two
    pipes' temperatures, and behind them each room has the mean of its own. A drawn turn stands for 80 real
    ones, for the pipes at the compressor as well: gas is about 12 times slower in them than in the coils and
    changes its pace inside the coils' ends.
  - Four compressors (`compressor`, 0 to 3): a rolling piston, a piston whose dead space costs it gas as the
    pressures move apart, a scroll with a fixed built-in ratio that loses work on either side of it, and a
    turbo wheel that stalls when the pressure gets too high for its speed. The wheel is scaled from a propane
    prototype (MDPI IJTPP 10, 52). Its stall and recovery and the numbers of the piston and the scroll are
    chosen as typical, not measured. Both pipes come in behind the piston's head. The lower one ends wide:
    with an end no wider than the bent pipe, gas was held up before the port and too little came in. The model
    reckons with the mean flow, not with its pulses.
  - Not to scale: the warm coil's liquid stands as high as the square root of its share of the room, the cold
    coil's is drawn up to 3.5 times its volume, one wide channel stands for a stack of thin plates or pipes,
    the compressor turns 80 times slower (the turbo wheel 8400 times), and the marked drop slows down around
    it. How fast liquid runs level is chosen, not measured.
  - The submitted view's `heatPump` holds the compressor's speed and the heat that boils the propane, which is
    what a sound would follow.
  - A **buffer tank** (`indoors` 3, `fields/heat-tank.wgsl`, run by `runtime/heat-tank.ts`) is the fourth
    thing to heat. It is real water: a slice of 0.48 by 1.28 m in 96 by 256 cells, 100 litres, moved by its
    weight and held together by the pressure solver of the other grids. Its layers are nobody's rule. Nothing
    in it is corrected afterwards: heat goes from cell to cell, so what the machine gives is what the water
    gains and the tap takes, within 2%, tested against these kernels.
    - The machine draws at the bottom and its pump lifts the water by 8 K a way round. The kernel adds the
      machine's heat to the water that it draws just then, as what it tells the model comes a few frames late.
      The first water in the tank has 15 °C, the cold water 10 °C, and the open tap (`tap`) draws 20 litres a
      minute.
    - The warm water comes in through an upright pipe with slots, at the highest row that is no warmer than
      it. Let in at the top, it stirs the warm water there as soon as the tap has made it colder, and the tap
      runs cool long before the cold arrives; let in at half height, it mixes the tank.
    - **Direct or Coil** (`coil`) is whether the machine's water goes into the tank's or stays in a coil, so
      that the tank's could be for drinking. The coil is a tube of 28 mm in 15 turns, 1.4 m² or 0.25 m² for
      each kW: makers ask for 0.2 or more, and the cylinders in a test for the British government had 2 and 3
      m². The slice cuts it in 30 places. At each, heat passes by its area and by how much warmer the stream
      is there than the water round it, with the coefficient of a level tube from which water rises by itself
      (Churchill and Chu) and what the wall and the stream inside hold back (Dittus and Boelter). The stream
      goes in as warm as makes it give off just the machine's heat. The tube itself hinders no water.
      - It comes to about 390 W/m²·K, and the coil's water is about 8 K warmer than the tank's for 4 to 5 kW.
        No measured gap was found to hold against that. With as much heat in the tank (31.5 °C on average) the
        propane turns liquid at 45.7 instead of 37.8 °C and the COP is 3.9 instead of 4.7: 2.1% for each
        kelvin. The fit to makers' data by Ruhnau and others (2019) gives 1.8% there.
      - The coil does not keep the layers calmer: what rises off it stirs the tank, which is as warm all over
        while it heats. Only the tap's cold water makes a layer below. The direct way has layers of 14 K.
    - Its time runs 20 times faster than the machine's, and the scene says so. Water warms faster there than
      the machine can settle, so its metal always stores heat or gives some back. The COP beside the tank
      therefore counts what the propane brings to the warm side, the heat out of the air and the electricity,
      and the line under it says what the metal does with it. The other choices show the heat into the water.
    - Left alone the tank warms until the pressure limit slows the machine, in a trial with stirred water at
      about 75 °C after six minutes. A turbo wheel stalls at about 38 °C.
    - The picture shows a wider piece of the machine's plane (`stageOf`), and all else stays where it is.
      Cooling has no tank: it goes on with a floor.
  - **Simple and Full** (`simple`) is the first choice on the card; it opens as Full. The simple machine has
    straight pipes, no four-way valve, separator, injection or tank, only heats, and always has a rolling
    piston and 0.36 kg. It is run that way, not only drawn: `restingHeatPump` gives it no separator, so the
    compressor draws what the cold coil gives and no liquid stops it (the sentence says that a real one could
    break). `simplified` makes the settings what it has, so Full's compressor, propane and injection wait and
    are there again; it goes back to heating a floor with its usual water, and valve and pump by themselves.
    The switch starts the other machine settled and keeps the outside air and the speed. The way of the pipes
    is picked once in the flow (`straightPipes`), in the gas on the chip and in the picture, all from the
    places in `cutaway`; both wide pipes narrow down to the compressor's. Fewer plates and no bottle,
    superheat or water pump by hand.
  - **Gas injection** (`injection`, model in `model/gas-injection.ts`, whose header has its sources and
    limits) is for the rolling piston and the scroll. Behind the warm coil a branch goes through a valve of
    its own into a double pipe, boils there at a middle pressure against the main liquid and joins the gas
    half way through the turn. At −15 °C outside and water of 30 to 35 °C the scroll gives 3.9 kW instead of
    3.2, at a COP of 3.1 instead of 2.8; at 7 °C the heat gains 7 to 12% and the COP 3%.
    - With a piston or a turbo wheel, and while it cools, its switch stays on the card but waits and says why
      (`injectionWaits`): while it cools, the double pipe lies behind the valve. In a trial of the model it
      brought a cooling scroll 9% more cold for the same COP.
    - What it brings is told against the same machine without it, which runs along from the moment it is
      switched on (`without` in `runtime/heat-pump-grid.ts`). The heat shows it within seconds. The COP dips
      at first and settles after about half a minute.
    - The branch holds less than a gram, so its specks are no parcels of the loop
      (`runtime/injection-flow.ts`). The parcels that it takes from the warm coil go to the store, and as many
      as the model says come out of the port into the compressor's gas, only while that is open: at a wall
      port of the rolling piston, at two holes in the scroll's plate.
    - In the Pressure view it has the colour of its own pressure, a third line in the diagram and one in the
      indicator.
  - A real machine takes minutes to fill or empty, not the ten seconds here, and below about 5 °C outside it
    ices up and has to thaw itself. The best possible COP shown is that of a perfect machine between the
    outside air and the water that leaves.
  - Scene (`model/heat-pump-scene.ts`): `fridge-cycle`. Tests: `source/test/heat-pump.test.ts` (the model),
    `source/test/gas-injection.test.ts`, `source/test/compressors.test.ts` (the four kinds),
    `source/test/four-way-valve.test.ts` (the switch-over without jumps), `source/test/heat-pump-flow.test.ts`
    (the parcels against it), `source/test/chip/coil-pool.test.ts` (the pool against it, also switched off and
    started flooded), `source/test/chip/heat-tank.test.ts` (the tank's water beside the machine: heat, layers,
    tap, and the coil) and `source/test/heat-pump-scene.test.ts` (the balance, the tank with a stirred
    stand-in for its water, the pump's search and its limits, the curves, each mistake and its label, the
    card's settings and Undo, the switch to cooling, injection's gain, the simple machine's balance, the
    drop's way round).
- <a id="steam-train"></a>**Steam locomotive.** The row `steam` runs a compound Mallet of 1949 with 0 to 10
  coal wagons over a hill, in real time. The rear cylinders use the steam first, the front ones use it once
  more. Steam, valves, metal, cranks, grip and train run on the graphics chip, one dispatch for each picture
  (`runtime/mallet-chip.ts`, `fields/mallet.wgsl`); its answer comes a picture later. Boiler, fire and crew
  need no more than that and stay on the processor, in `model/steam-run.ts` with what the picture shows;
  `runtime/steam-grid.ts` hands it back to the chip. Numbers and hill are in `model/mallet.ts`. Picture in
  `runtime/field-steam.ts`, the handles on it in `app/steam-instrument.tsx`, both placed by
  `model/steam-view.ts`.
  - Sizes: `model/loco-sizes.ts` is the one list, a 2-6-6-2. Bodies, valve gear, picture and calculation read
    it. Numbers marked `set` are estimated.
  - Steam: 251 slices from the regulator to the chimney, laid out by `model/loco-steam.ts` and
    `line-engine.ts`: mass, momentum and heat, at the true speed of sound, 8,500 steps a second or more
    (`fields/steam-line.wgsl`: MUSCL-Hancock, HLLC). Water and steam are in balance, so it is wet, dry or
    superheated by itself (`model/steam-state.ts`, within 1.5% of the steam tables' density up to 15 bar).
    Iron all along the way takes heat and gives it back (`fields/steam-cylinder.wgsl`; Dittus and Boelter,
    Callendar and Nicolson 1897). Against 1,488 slices in 64 bits the work of a turn is within 0.5% in normal
    driving, within 4 kJ on a short lever at 60 km/h, where hardly any is left, and within 4% in full reverse;
    the tests keep those numbers. Dixwell's measured engine checks one such cylinder.
  - Compound or boost: the intercepting valve starts the front with live steam at reduced pressure and changes
    over by itself within the first turn. Boost holds it there: both units get live steam and both beat up the
    chimney. That is about a third more pull at walking pace, and twice the steam. It costs coal and water,
    not pressure: at 15 to 25 km/h on the climb the stronger blast keeps the boiler over 15 bar.
  - Relief valves on each cylinder end open at 16.5 bar behind and 10.5 in front (the front's and all areas
    are estimated). At speed with a short lever they blow, and pressures above 16 bar have the scale's last
    color.
  - Wheels: Walschaerts' gear with its real rods (`model/loco-gear.ts`); each unit has its own crank, its own
    weight on the rail and its own sand, so each can slip alone. Grip falls as wheels slip (Polach 2005;
    `model/rail-grip.ts`).
  - Brakes: iron blocks on the driven wheels, tender and wagons, that grip less the faster the wheel turns
    (Karwatzki); the air takes its time to reach them, longer with more wagons.
  - The cut side is the engine's right one, though on the real one the intercepting valve sat on the left.
  - Boiler and fire (`model/mallet-boiler.ts`): the jet at the nozzle draws air through the coal (Zeuner
    1863), the fire boils the water, whose surface sloshes in ten cells with slope and pull. Dry, the
    firebox's lead plug melts and drowns the fire.
  - Crew (`model/mallet-crew.ts`): rules as a person would follow them, that also hold when it acts once a
    picture on what it saw one picture ago. On the slope its brake holds what the steam does not yet push. 8
    wagons start there, after a minute or two where the cranks stand badly; 9 and 10 are too heavy, by hand
    too. Each control is the crew's or the player's by itself.
  - Set, not worked out: the crew's rules, how well a dry and a wet bare rail grip, the hill (47 in 1000,
    short and steep, so that it takes two minutes) and what the files call set. The cylinders' ends are
    chambers of slices: a jet's swirl in them is not in it, and what a valve edge or a sharp turn costs comes
    from books.
  - Tasks: over the hill with 6 wagons (the crew needs 100 s), least coal with 5 in at most 110 s, a start on
    the full slope with 8 (only with boost and sand; if wheels spin, ease the steam), a stop at the mark. In a
    script by hand the first took 86 s, the second 48 kg.
  - Published: one block, `steamNames` in `model/steam-scene.ts`; beside it the steam at 16 places along each
    of 13 ways (`steamStrips`), °C of both near cylinders' metal, and the chimney's last 256 puffs (kg/s, °C,
    coal, place), one each 31 ms.
  - Picture: solid bodies, built once by `model/loco-parts.ts`, `loco-body.ts` and `loco-motion.ts` with the
    shapes of `model/solid-shapes.ts`; the near half is sawn away. `fields/loco-place.wgsl` puts each moving
    group in its place once a picture from the solver's numbers, `fields/loco-look.wgsl` says what each part
    is made of. Steam, water, fire and smoke lie on the planes of the saw (`fields/loco-fluids.wgsl`) and thin
    or thicken with the metal behind them. The flames, long sums along each line of sight, are painted at half
    the picture's size and laid between the metal by its depth.
  - Each near unit is one volume of steam: its pipes, chest, ways, cylinder and the valve's hollow
    (`fields/loco-flow.wgsl`, `runtime/loco-flow.ts`). Its walls are one function (`fields/loco-rooms.wgsl`,
    sizes and pipes from `model/loco-rooms.ts`) for flow, fill and dots, so an opening is wherever there is no
    wall. Where a pipe comes into the casting, the casting's edge is that pipe's own outline (`mouth`). A flat
    flow with momentum is solved in the cut in steps of at most 1/170 s (longer only where a picture takes in
    more than 1/30 s), for both units side by side on 256 × 216 cells of 1 cm. Steam goes many cells in a
    picture, so a long step would fold its swing into zigzags; for the same reason its swing is averaged wider
    the more cells it goes. Each room's steam swells as its kg and the piston say. What follows from that for
    the ways into a cylinder, the passage to the receiver and the pipes is set there, so a shut room has no
    net flow.
  - One set of dots rides on it and on along the pipes. They come and go evenly everywhere and stand for no
    kg: colour shows pressure, dots show motion. A dot's trail is the way that the flow of the last 1/15 s
    leads to it, not the path it took, so it does not kink when the steam turns, drawn as a curve through 12
    places. The exhaust's go on through the nozzle, faster as it narrows, to its mouth, where the white jet
    begins; that the steam whitens over the nozzle's last 9 cm is drawn, by the jet's own light and thickness.
    A pipe takes over a room's swirls where the solved part ends and evens them out over a bore and a half. Up
    to the piston's highest speed dots go as fast as the steam, above it only a little faster for each
    doubling.
  - The intercepting valve sits in the rear cylinders' casting between chest and receiver (after a handbook of
    the American Locomotive Company, 1914; its sizes are set). In a start and in boost it is shut: new steam
    comes behind it by a passage and the reducing valve, and the rear's spent steam leaves by a pipe of its
    own.
  - Set or only drawn there: the flow is flat and does not thin where it is throttled, it calms in a quarter
    of a second, loses its small swirls and carries fast jets on slower than they are; new steam passes behind
    the valve's body; the hollow has one speed, and a pipe's flow goes over evenly along its whole length from
    one end's to the other's. The kg are averaged over 0.3 s, in the cylinder over less when it turns fast.
    How the three small valves move is drawn, and boost's own pipe shows no steam.
  - The exhaust is one calculated flow from the nozzle to the sky. Smokebox and chimney have cells of 3 cm and
    steps of 1/240 s (`fields/loco-chimney.wgsl`, `runtime/loco-chimney.ts`), the air round the train wider
    ones and steps of 1/60 s (`fields/loco-exhaust.wgsl`, `runtime/loco-exhaust.ts`). Told are the engine's
    kg/s of steam at the nozzle and of gas at the tubes, and how black it is; walls and pressure do the rest.
    Over the first metre above the rim both hold the stream, and the picture passes from one to the other
    there. Set or only drawn: eddies smaller than a cell and how hard they mix, so that the jet fills the
    chimney as it should; the share of drops in the steam at the nozzle (none in what a standing engine lets
    go), how fast drops dry and grow; folds in the trail far behind. The flow has air of one weight only, so
    it keeps the exhaust's push, not its volume. Far up in the side wind the trail gains up to a seventh in
    kg.
  - Fire (`fields/loco-fire.wgsl`): the gas in firebox and combustion chamber flows in three dimensions
    through cells of 4 cm, 60 steps a second, pulled by the boiler's draught. Coal gas and air burn where they
    mix, gas without air turns to soot, and flames are that soot at its calculated heat. Set or only drawn:
    where the bed gives gas, how fast it mixes, burns and cools, and the arch's glow. It does not act back:
    heat and air for the engine are those of `model/mallet-boiler.ts`.
  - Steam near the ground (`fields/loco-low.wgsl`): cocks, relief valves, glands and the injector's overflow
    let out small puffs with the engine's kg of that moment, which mix, rise and dry but do not push each
    other. The near side's cocks blow only 2 % of their steam, or it would hide the engine that is cut open
    there. The generator's wisp and the far air pump's puffs are only drawn, and boiler and engine lose
    nothing by them.
  - For any scene of solid bodies: `model/solid-shapes.ts`, `model/solid-camera.ts` (an eye that looks level
    and can go round), `runtime/solid-scene.ts` (shadows, picture, shade in corners, even edges; several
    pictures of one scene) and `fields/solid-light.wgsl` (light and materials; under an open sky with
    `fields/solid-sky.wgsl`, or with a room's own `around`), with the photographs of `model/surfaces.ts`. Its
    grain comes out of a small table of chance: `noise3` for metal and wood, `soft3`, a single look, for
    flames, steam and smoke. What stands still can be kept (`still`): it is drawn once for a view, together
    with how each place answers to a light that changes; every picture then draws only what moves. A stand
    says how `large` its scene is against a machine of ten metres, which sets how deep shadows reach and how
    wide corners are dark.
  - Place (`fields/loco-land.wgsl`): a valley at dusk, the sun low ahead of the train and on the eye's side.
    Trees, tufts of grass, three slopes in the distance and the sky are painted once at the start
    (`model/loco-growth.ts`, `fields/loco-bake.wgsl`, `runtime/loco-land.ts`); a picture only stands them up
    at their distance, so each passes at its own speed. All of it is only drawn, but it goes by as the train
    does, and sinks as it climbs. Freight stop, rock cutting (300 to 390 m) and iron bridge (560 to 625 m) are
    solid bodies (`model/loco-places.ts`); the engine does not feel them. Until it sets off the bodies'
    picture is kept, so grass and trees stand still and only steam, water and fire move.
  - Computed in it: pressure and heat along pipes, chests and cylinders, joined smoothly between the slices;
    piston, valve, crosshead, rods and wheels of both units; water level; fire and coal; the gas along the
    tubes; metal of the near cylinders and pistons; the exhaust. Only drawn: bubbles, coal, sand and
    landscape, and how deep steam and water look. The far side's cylinders are calculated and not seen. Water
    in the tender does not go down. In Heat the boiler's plates have the water's temperature, and what is grey
    has none worked out.
  - Desk (`app/steam-desk.tsx`, drawn with `app/steam-parts.tsx` and `app/desk-parts.tsx`): this scene has no
    card. Every control and instrument is always in sight along the bottom: Driver, Engine, Fire and water;
    below 1750 pixels of width in two rows. The shell makes room for it (`desk` and `deskHead` of
    `ExplorerShell`): playback stands at the top left, tools, panels and display layers in a column at the
    right, the line with this round's speed (orange) and the last one's (dotted) at the top.
  - Whose a control is stands on it: "you" or "crew". Whoever moves it takes it, a press on the word gives it
    back. Desk, handles on the engine and keys share one set of hands (`app/steam-hands.ts`). Keys: W and S
    steam, A and D valve lever, Q and E brake, F boost, H whistle. They come before the page's own, so Wipe,
    Solo, Duplicate, Edit, Flip and the Hand tool have no key here.
  - Gauges: speed, pull with what hill and rolling need and what the rails hold, boiler, middle pipe (the
    receiver: what the rear lets go is what the front takes). A press on the bow of speed or pull sets a mark
    of one's own. Each unit's near cylinder has its indicator diagram, the share of its grip in use and its
    slip; while its wheels slip, the grip curve stands in the diagram's place. In Heat the gas from fire to
    chimney takes the place of both. Forces draws the forces along the rail, one arrow for each unit, with the
    most the rail bears. Pull is a mean, while slipping that of the moment. Views: Pressure and Heat. Tilt
    goes round the engine. A Probe reads the near rear cylinder.
  - Run on time (`steamTimetable`, `steamRunResult`, `steamRunTip` in `model/steam-scene.ts`), the task it
    opens with: once round to the next stop, standing within 10 m of the mark, in 150 s and 10 s more for each
    wagon, at most 40 km/h downhill. The score is coal, kept with its speed line for each number of wagons on
    dry and on wet rails, and only where the player held steam, lever, brake and sand. The coal is what burnt
    and what it takes to bring boiler and water back to where they were (70 % of its heat gets in, set):
    otherwise the steam it starts with carries it round on 4 kg. With 4 wagons a calm drive takes 45 kg in 180
    s, the levers left as they open 78 kg in 154 s. On this task the sand lasts 90 s under one unit's wheels
    (set, the real boxes hold more), elsewhere it never ends. Again puts the driver's levers back.
  - Dry and Wet rails: the most that a bare rail grips with is 0.28 or 0.2 of the weight (`railGrip.bare`),
    under sand 0.4 on both. Wet, not even 4 wagons got over the hill in any drive without sand. Only the grip
    changes; there is no rain in the picture.
  - It opens with steam, valve lever, brake, boost and sand in the player's hands and the rest with the crew.
    "All to the crew" lets it drive and fire itself. Sand has a button for the rear and the front wheels each;
    the front unit's own lever is an experiment. The handles on the engine can be clicked and dragged too.
  - Sound (`model/loco-sound.ts`): a beat for each time a valve lets go into the chimney, placed by its unit's
    own crank. In compound only the front unit beats, in boost both, so a unit that slips is heard running
    through the other's beats. Hiss, whistle, brakes and the roar of slipping wheels go on beside them.
  - Whistle: it takes steam from the boiler while its cord is held, by Napier's rule for a slit of about 3 cm²
    (set). The crew calls once before it sets off.
  - Tests: on the chip without a browser (`pnpm test:chip`) `source/test/chip/steam-line.test.ts`,
    `source/test/chip/mallet.test.ts`, `source/test/chip/steam-run.test.ts`,
    `source/test/chip/loco-chimney.test.ts` and `source/test/chip/loco-exhaust.test.ts`;
    `source/test/mallet.test.ts`, `source/test/steam-tasks.test.ts`, `source/test/loco-gear.test.ts`,
    `source/test/loco-sound.test.ts`, `source/test/steam-view.test.ts`, `source/test/solid-shapes.test.ts`,
    `source/test/browser/steam-grid.test.ts`.
- <a id="save-the-tower"></a>**Save the tower.** The row `towers` (`runtime/towers-grid.ts`, picture in
  `runtime/field-towers.ts` and `fields/field-towers.wgsl`) shakes three equal towers: a plain one, one on
  soft bearings, one with a heavy weight hung at its top. Nothing moves until Shake, Blow or a hand starts it,
  and once all is still nothing is worked out.
  - The state is `model/towers.ts`: a chain of ten floors that move aside only, 58 t each (180 kg/m³), with a
    slab under it and the weight at its end, in steps of 1/500 s on the CPU. Storeys get stiffer toward the
    foot so that the slowest sway, 2 s, bends all alike (ASCE 7 puts a 40 m steel frame between 1.4 and 1.9
    s). A slim tower also bends as a whole, which is left out. The towers' damping is 2%.
  - A storey comes back whole up to a bend of 1.2% of its height, upper ones a little further (the factor Ai
    of Japan's building law). Beyond it stays bent and its joints tear, at 5% it gives way (FEMA 356, table
    C1-3: 2.5% badly bent, 5% about to fall), and the weight above, which always pushes a leaning storey on,
    brings the block down on it. The 70% of its resistance lost by then and how fast it comes down are chosen.
  - What lands hard enough crushes the next storey as well, first the one below, then the one above (Bažant
    and Zhou 2002): its columns fold over 0.5 m and hold three times the weight they bear meanwhile. So a
    storey that gives way at the foot or in the middle brings the whole tower down in about 4 s, and a top
    floor alone does not. A crushed storey keeps 28% of its room. From the ground up that lies in one heap
    with sides of 35° (`heapHeight`), 4 m high and 20 m wide for a whole tower, whose pieces are only drawn.
    Towers do not tip over.
  - The earthquake (`source` 0) is like Mexico City's in 1985, whose clay swayed in 2 s for half a minute (17%
    of gravity at the station SCT; Beck in Caltech's Engineering & Science): waves within 10% of `rhythm`,
    faint faster ones and a surge 3 to 5 times as slow, made from a fixed seed, not a record. `strength` is
    the ground's top speed in m/s; its words follow USGS ShakeMap. `pure` 1 leaves one rhythm, which goes on
    until Stop.
  - The bearings are springs with 20% damping (`bearings`, `bearingDamping`), `gap` metres from the pit's
    edge. Too stiff the tower falls as the plain one does, too soft it hits the edge.
  - The weight is 2.5% of the tower, 6.5% of what its slowest sway moves, much as the hung weights on Tokyo's
    towers (Kajima's D3SKY: 2.5% and just over 6%). `weight` is its swing in seconds, which is its cables'
    length: g T²/4π², 1.1 m at the best 2.13 s. Its damper turns what it takes out into heat, up to about 180
    kW. It swings 1 m before it meets rubber, and as evenly there as close to the middle, which a real
    pendulum does not quite.
  - The wind (`source` 1) blows into the picture. Eddies leave each tower left and right in turn, 0.12 × speed
    ÷ width times a second (Strouhal number of a square, EN 1991-1-4, figure E.1), and pull it sideways. A
    wake oscillator (Facchinetti, de Langre and Biolley 2004) gives their beat and lets the swinging tower
    hold on to it. Their pull is 0.7 of the dynamic pressure; the code gives 1.1 for smooth wind. At 135 km/h
    they meet the tower's 2 s. Gusts and the push along the wind are left out.
  - In wind the bearings are held fast (`locked` 1), as in real isolated towers such as Tokyo's Tekko
    Building, whose dampers lock in a storm: there the tower is a plain one, so only the weight helps. With
    `locked` 0 this wind hardly swings it, since its own rhythm then lies at 5 s and its bearings damp it; the
    gusts for which real ones are held are not in the model.
  - Drawn larger than life: all that moves aside 5 times (ground, towers, gap), the weight and its cables 2.5
    times, so that hitting an edge looks like it; the bearings and the weight themselves are about twice as
    large. A fallen storey's block is kept within 3 m aside in the picture, and closer the more storeys lie in
    the heap.
  - The chart's lines are the steady answer of the same chain to lasting, pure shaking of each rhythm, before
    anything bends for good (`steadyBend`); its dots are how far each top has just swung.
  - A hand leans a tower up to just below what bends it for good, slides it on its bearings or draws the
    weight. Swinging along in the tower's rhythm still breaks it. The nodes publish how far the storey there
    is bent, in % of its height.
  - It is heard from 70 m in front (`model/tower-sound.ts`), with the sounds of the bridge and of the falling
    city: a frame groans by the energy it swallows in bending, panes and joints break where the solver has
    them give way, and the floors that come down strike by their energy. A sway that bends nothing is silent.
  - Forces (Show) colours each standing storey in the colours of `fields/fringes.wgsl`, on the bridge's scale
    (6 where the colours have gone round 2.4 times). The model has one spring for a storey, so it takes one
    colour; the steel frame is assumed to carry all of its force, and glass stays a dark pane. The load is the
    force in the frame over the most it can still bear (`Tower.load`): 0 at rest, 1 where it bends for good,
    and 1 on while it bends further and its joints tear, so the cracks, not the colour, show how near it is to
    giving way at 5%. The sideways push of a leaning storey's weight is in it, as the frame holds against
    that; the weight it holds upright, the 2% damping and the 3% the steel gains by bending on are not: the
    model has no strength upright for a whole storey. Bearings and the hung weight have no strength in the
    model either; the force through the bearings (dampers and pit's edge counted) is measured against the
    strength of the unhurt foot storey, and the pull of the weight's cables (damper and stops counted) against
    that of the unhurt top one (`storeyStrength`), and the colour stays at its top beyond it: in the opening
    quake the weight meets its stop with up to 1.8 times that. Held fast, the bearings show no load: the pins
    are not modelled. A storey that gave way is grey rubble without colour, and all else is dimmed.
  - Scene (`model/tower-scene.ts`): `save-the-tower`. Tests: `source/test/towers.test.ts` (its own rhythm; Den
    Hartog's best weight within 9%, and a wrongly tuned one three times worse; the steps against the curves;
    bearings in fast and slow shaking; the worst wind; who stands and who falls as it opens and badly set;
    what brings all of it down; what Forces shows) and `source/test/browser/save-the-tower.test.ts` (it waits,
    falls, and swings from a hand).
- <a id="load-the-ship"></a>**Load the ship.** The row `ship` (`runtime/ship-grid.ts`, `fields/ship.wgsl`,
  picture in `runtime/field-ship.ts` and `fields/field-ship.wgsl`) floats a coaster of 24 m, cut open
  lengthwise, beside a quay with a crane and crates. Water, ship, crates and rope push each other. It has an
  adapter and a shader of its own, as only the pressure solve (`poisson-solve.wgsl`) could be shared with the
  splash.
  - The bodies are in `model/floating.ts`; the chip moves them in slices of about 1/120 s. Water is particles
    on a grid (Zhu and Bridson 2005; Jiang et al. 2015 for how they turn). The pressure is solved together
    with the speeds of the bodies (Batty, Bertails and Bridson 2007), three turns a slice from the last
    answer. Slices are 1/160 to 1/109 s long: a short frame leaves its time to the next, since far shorter or
    very uneven slices throw the ship about; so faster screens than 60 a second see each state more than once.
    Bodies are made of boxes; their touches are impulses in turn (Catto's Box2D Lite, 2006), and bodies that
    press on each other count as one in the solve.
  - Scale: one of the solver's lengths is 5 m, so one of its seconds is √5 real ones (Froude), and cells are 7
    cm. A ship is taken as 5 m wide for the weights in tonnes. She is a slice: water neither flows round her
    nor can she roll over sideways; she pitches, floods and sinks.
  - Set, not worked out: her weight (125 t), its middle and how hard she is to turn, since her plates are
    three cells thick to keep the water out; the crates' weights, 10 and 25 t, of which only the light ones
    float. The hull, its hole and its bulkheads (`shipHull`, `hullWalls`) are one list of plates that the
    solver, the picture and the readout share.
  - Air that the water shuts in is a light liquid of a hundredth of its weight. It holds a volume, not a
    pressure that grows as it is squeezed. It is found by searching down from the sky.
  - The crane's trolley follows the hand at a pace of its own (`stepCrane`), and its rope is one more impulse
    among the touches: it only pulls, at most six times the crate's weight, and holds the middle of the lid,
    so crates swing and tilt. A little air drag on the hanging crate is chosen.
  - The storm is a push on the water at the tank's right end, outside the picture, every 3.9 s; when it is
    calm the same strip swallows waves. A load counts as held after 45 s of storm in which her trim, as the
    mean over one swell, never passes 2° (set); loading more starts the time anew. 100 t laid level hold: the
    mean stays within 1.5° (six runs), single swings reach 6°, and the sea stands on the foredeck in a third
    to half of the time. The same at the bow lie 3 to 5° down and fail at once. The record is kept in the
    browser. In calm water, a hole in the hull puts one end of the hold under after some 20 s with 100 t and
    25 s empty; closed bulkheads keep her afloat with it.
  - Forces: weight and its middle add up the ship and the crates in her hold, but for one on the hook.
    Buoyancy is what the solver did to them (`felt`): the water's impulse on each in a slice, and its moment,
    give its size and the line it acts on, as means over a second. How deep its arrow starts is an estimate:
    half the depth that such a weight needs. In still water it settles on the weight (225.4 of 225 t after 40
    s); before that she still heaves and it swings by a few tonnes about it. Draught is counted from the sea's
    height before her bow, and the water in the hold is a sum over its cells (`ship_gauge`). The second view
    shows the solver's pressure, with a line at every 10 kPa and, on the plates, arrows as long as it is great
    there.
  - The picture closes gaps in the water that are too small for a surface of their own and leaves foam there
    (`ship_fill`). Drawn only: sky, the harbour across the water (hills, town, sheds, cranes, moored coasters,
    about 8 times as far off as the ship; painted once a view), wheelhouse details, funnel and mast, tide
    staff, silt and rain. What does not move is painted once a view into a texture of its own (59 MB at 5120 ×
    2880), and sky, water's colour and spray on at most 1280 pixels across, since they have no edges.
  - Known flaws: what lies on the sea bed rises only after a second or two, since little water gets under it
    (it lies a cell above the tank's floor for that reason, and touching bodies keep a joint of 5%). A line to
    the quay, a weak spring with damping (set), keeps the ship from drifting off; it never tears, and its
    slack is only drawn.
  - Measured with this method: a block's draught within 0.15 cells of Archimedes; a rolling box beats in 0.95
    s, 0.93 s in the tank of Jung, Chang and Jo (2006), but calms down at half the measured rate; water comes
    through a slot at 0.60 to 0.62 of Torricelli's speed times its width (theory 0.611); a crate on its rope
    swings with the beat of its length within 7%.
  - Scene (`model/ship-scene.ts`, sizes in `model/ship.ts`): `load-the-ship`. Tests:
    `source/test/ship.test.ts` (plates and outline, load, forces, states, crane) and
    `source/test/chip/ship-grid.test.ts` (draught by Archimedes, roll and a hole as on a finer grid, tipping,
    trapped air, the beat of a load on its rope; a crate carried aboard by the crane; going down).
- <a id="tree-storm"></a>**Tree in a storm.** The row `tree` (`runtime/tree-grid.ts`, picture in
  `runtime/field-tree.ts` and `fields/field-tree.wgsl`) holds a beech in the wind until a branch, the trunk or
  the roots give way. It stands in a light breeze until Start storm or a hand; the next Start storm after a
  break plants a whole tree.
  - The wood is `model/tree.ts`: some 950 stiffly joined beams in one plane, 21 m high and 40 cm thick at
    breast height, wider at the foot, in implicit steps of 1/120 s on the CPU. The matrix is solved from the
    twigs to the root and back. Thickness follows the leaves a beam bears (Shinozaki's pipes).
  - It sways at 0.36 Hz, on deep roots at 0.39. Trees of this size were measured at some 0.26 to 0.36 Hz and
    beeches in leaf at 0.18 to 0.23, so it is rather stiff.
  - Its drag coefficient over the crown's area in still air is 0.21 at 20 m/s. Vollsinger et al. (2005)
    measured 0.15 to 0.22 on small broadleaved crowns. Leaves fold away, so the push grows with less than the
    square of the wind (`leafFolds`).
  - Green wood breaks at 59 MPa (USDA Wood Handbook), knots take 20% off that in the trunk and about 28% in
    branches, each branch a little differently. These shares are chosen, so that branches go shortly before
    the trunk.
  - The air (`runtime/tree-air.ts`) is the wind tunnel's lattice Boltzmann solver with `LBM_CROWN`: cells of
    0.25 m, ground below, the wind's profile and gusts from the left. The crown slows it by the drag its
    leaves and bark feel (`spreadCrown`), and the tree feels the air of a frame or two ago, since the wood is
    on the CPU. Behind the crown the wind is only some 5% slower: air also passes at the sides of a real
    crown, which the plane stands for with 8.5 m of depth.
  - A gust is the mean of 3 s, 10 m up, as in weather reports. Every storm brings the same gusts (a fixed
    seed), the first strong one after about 8 s.
  - The roots hold a round plate of ground by its weight and by the strength of its rim (`grounds`: reach,
    depth, cohesion, weight; all chosen). Once lifted 5 cm the rim has torn. The roots count as given way when
    the plate leans by 8 degrees.
  - As it opens (90 km/h, gusts 18%) firm ground lets go after about 10 s, and so do wet and shallow ground,
    which need less wind. On deep roots a branch breaks at 90 km/h and the trunk from about 100. In still
    stronger wind the crown often breaks off or loses its branches first, which spares the trunk below. Near
    these limits the outcome can change with the frame rate.
  - Fine roots, leaves and those on branches toward and away from the viewer are drawn only. Leaves tear off
    from 17 m/s at a chosen rate (`model/tree-leaves.ts`).
  - Forces shows the load of the wood in the colour rounds of the other Forces views, 6 rounds where it
    breaks. Roots show the larger of their own load and that of the ground round them. Wind shows the speed
    over that of the free wind at the same height. The nodes publish the load, 1 breaks.
  - It is heard (`model/tree-sound.ts`): wind and leaves by the wind's speed, breaks as cracks and a knock.
  - Scene (`model/tree-scene.ts`): `tree-storm`. Tests: `source/test/tree.test.ts` (what gives way with the
    scene's own settings, sway, drag) and `source/test/chip/tree-grid.test.ts` (the crown slows the air, the
    three ends in it, a hand breaks a branch).
- <a id="two-strings"></a>**Two strings.** The row `strings` (`runtime/strings-grid.ts`, picture in
  `runtime/field-strings.ts` and `fields/field-strings.wgsl`, the body's outline in `model/cello.ts`) holds
  two cello strings over one bridge. A hand pulls a string and lets go, or strokes with the bow; a finger
  touches both strings at a half, a third or a quarter; the upper string's peg sets its pitch.
  - The strings are `model/strings.ts`: 147 points each in 48,000 steps a second, with tension, stiffness and
    losses as measured on a cello's G string (Mansour, Woodhouse and Scavone 2016). A bow holds the string by
    friction until it slips. Both strings pull at the bridge and it moves them, so one wakes the other when
    their pitches agree.
  - Sound and picture share one state (`StringLoan` in `model/string-play.ts`). While the page may sound, an
    AudioWorklet (`app/strings-worklet.ts`, `app/strings-voice.ts`) steps the strings and sends their state at
    each look. Otherwise the picture steps them. The worklet falls silent 0.3 s after the page's last word,
    and nothing is made up for later.
  - At 98 swings a second the picture shows true moments that lie many swings apart, as under a flashing lamp.
    100× slower shows every moment, without sound and without the lamp. A pull itself is never slowed. Swings
    are drawn 11 times as wide, and the strings lie wider apart than on a cello. The band beside a string is
    how far each point gets in its present swing, worked out from where the string is and how fast
    (`reachOf`).
  - The bow's force follows its speed and its distance from the bridge (Schelleng 1973); Bow makes it lighter
    or heavier. Its speed is the slope of the pointer's way over 0.1 s: taken from picture to picture, the
    pointer's whole pixels made it flutter and the string scratch. In 108 starts from rest 94 came to a clear
    tone within half a second. In the page a stroke is rough for about its first half second, and again after
    the pointer stalls for 0.1 s on a busy machine.
  - Set, not worked out: the wooden box (four tones it answers to, at 85, 176, 415 and 760 Hz, and how loud it
    is), the rosin's friction, how the finger damps and how the hand follows the pointer.
  - Left out: twisting of the string, the width of the bow's hair, swinging up and down, and the higher pitch
    of a hard pluck. The hardest force that still gives a tone is about half of what Schelleng's rule allows.
  - Nobody has judged the sound by ear yet: spectrum, envelope and repetition were checked.
  - Scene (`model/strings-scene.ts`): `two-strings`. Tests: `source/test/strings.test.ts` (pitch, losses,
    still points, bow, one string wakes the other, the hands, the loan) and
    `source/test/browser/two-strings.test.ts` (heard, muted, without permission to sound, and ended by another
    scene).
- <a id="tornado"></a>**Tornado.** The row `tornado` computes a storm's air in three dimensions on the GPU
  (`runtime/tornado-air.ts`, rules in `fields/tornado-air.wgsl` and `fields/tornado-look.wgsl`) and
  `runtime/field-tornado.ts` draws it over one invented plain, always the same: a wood of some 700 trees, a
  hamlet of seven houses with a brick church, an orchard, hedgerows, a farm, a river with a bridge, a power
  line, two wind turbines, an irrigation machine, cars and lorries, and nobody in it. The air rests until Let
  warm air rise or a hand; a second press starts over with all of it whole.
  - The box is 2 × 2 × 1 km in cells of 21 m. Each step of 1/75 (0.17 s) carries the wind along itself
    (MacCormack), adds the forces and takes one multigrid cycle for the pressure. A scene second is 60 steps,
    ten seconds of the storm.
  - Set, not worked out: the updraft in the middle, the circulation of the air around it (the way round times
    the wind along it, in m²/s), that this circulation is held up outside 650 m, the height of the cloud's
    base and the gusts. Worked out: how the turning is drawn together and speeds up, the pressure, the funnel,
    and how all of it answers the hand.
  - Cloud stands where rising and low pressure cool the air below its dew point, one rule (`cloudy` in
    `model/tornado.ts`) for the cloud's base, the funnel, the light and the reading. The base is at 480 m, and
    80 m lower within some 250 m of the middle, for the damper air there. That it is damper is set.
  - With 20,000 and 30,000 m²/s the funnel stays aloft, from 45,000 on it reached the ground within 9 s. The
    scene opens with 50,000: down after 5 to 6 s, then 70 to 95 m/s and 50 to 80 hPa. Several whirls round one
    middle did not show clearly up to 150,000, so the scene does not claim them.
  - The ground holds the wind over the land in the lowest cells by the law of the wall, from its roughness
    length (`groundDrag`). A map of it with cells of 50 m follows from what stands on the land
    (`landRoughness`): half its height times the share of the ground its outline covers (Lettau, 1969), over
    0.03 m for fields. The air knows one roughness at a time, everywhere in its box: the mean under the storm
    by nearness to the funnel, within some 200 m (`roughnessUnder`). So the storm feels the wood as it comes
    over it (about 0.8 m), but no wind slows down behind a single house or tree line. Computed with cells of
    21 and of 16 m at 63,000 m²/s, over 1.5 m everywhere: the funnel comes down 2 to 3 s later, air in the
    core rises where over a field it sinks, and the strongest wind stands 40 to 50 m up instead of in the
    lowest cell. Whether the storm is weaker is not clear: the strongest wind was about the same, and which
    pressure was lower changed with time.
  - How strong it gets depends on the step and the cells. The layer of air at the ground, a few metres thick
    in truth, is thinner than a cell, so the wind there is not to be trusted. It is no forecast.
  - The box moves with the storm. A drag moves both over the land, at most at 22 m/s and as near as the farm,
    and in the box the ground slides the other way. Computed the other way round, the updraft ran away from
    its whirlwind.
  - A click lets air down that is 10 °C colder. It sinks by its weight and spreads at the ground, and under
    the funnel it makes it draw up. The computed cold air is drawn as low mist with dust at its edge; how
    thick both are is chosen.
  - **Show** on the card cuts the storm upright through its axis, square to the view: the computed wind (0 to
    100 m/s) or fall of pressure (0 to 100 hPa) with a line every 20, arrows for the air's way in the cut, the
    edge of the cloud in white and of the cold air in blue. The axis is the middle of the lowest pressure 135
    m up. The notes give the radius of the strongest mean wind round it there, and how fast the core rises or
    sinks 52 m up (`stormCore`), read back from the GPU while the cut shows.
  - The ground wind lifts dust from 36 m/s on, and turbulence mixes it. Around the farm the soil is set to
    hold, or dust would hide the barn.
  - What is loose moves by the computed wind: sheets of the roof, boards, rails and posts of the fence, bales,
    straw and twigs come off once the wind where they stand passes what holds each (`HOLDS`), and then fly by
    their own weight and drag, with random kicks for eddies smaller than a cell. A frame of the power line
    breaks at its foot and falls over by its weight, the way the wind blew; its wires go along and tear in the
    middle, with an arc that is drawn. None of them push back on the air. Every limit is set: straw 27 m/s,
    roof sheets 33, twigs 34, rails 40, boards 44, posts 46, bales 31 (each 0.8 to 1.3 times that), frames 48
    to 58, crop laid flat 32, soil laid open 58 to 78. Trees fall from 42 to 61 m/s, nearly half of them
    snapped above a stump. All are met by the wind in the lowest cells, which is not to be trusted (above).
  - **Damage.** Buildings lose their roofs in panels from 43 m/s on, wooden walls fold at their foot from 64,
    brick ones from 75 (each 0.8 to 1.3 times that); boards tear loose as they fold, bricks lie where they
    fell, and the floor stays. The steeple falls at 51. These follow the winds that surveyors expect for such
    damage (`damageSigns` in `model/tornado-damage.ts`): the Enhanced Fujita scale of Texas Tech University
    (2006, as Wikipedia lists it) and, for churches, that of Environment Canada. Three times a scene second
    `runtime/tornado-damage.ts` reads what has gone and counts the trees (`fields/tornado-damage.wgsl`).
  - The panel gives the rating by the worst damage alone, as a surveyor would, and under it the strongest wind
    the ground really felt. The two differ: over fields nothing is there to rate by, and a house can say no
    more than that it is gone, EF4 at the most here. Sheds count as barns; the water tower, vehicles, bales
    and fences count for no rating. Real surveyors also look at how well a house was built.
  - Houses, church, water tower, vehicles, the irrigation machine, the bridge and the turbines are put
    together from 483 boxes (`fields/tornado-parts.wgsl`), each fast to a piece. Set (`strengths` in
    `model/tornado-land.ts`): the irrigation machine falls over at 35 m/s, the water tower at 52. Vehicles
    slide and roll by the push of the wind against a friction of 0.35 of their weight: lorries from 45 m/s on,
    the trailer from 47, cars from 52, the tractor from 66. They are not lifted.
  - The dust takes the color of what stands under the storm (`dustUnder`): soil, spray, leaves and litter,
    brick and plaster. The colors are chosen; how much dust there is does not depend on the ground.
  - A turbine (`mill`) works from 3 m/s on, turns 12 times a minute at 12 m/s and brakes at 25 m/s, all by the
    wind at its hub, 90 m up. It turns into the wind at half a degree a second, slower than a whirlwind. A
    blade breaks at 56 m/s and the tower falls at 67; both are set. While the air rests its rotor goes by the
    clock.
  - The river mirrors the drawn sky and storm. How rough it is, its foam and the spray torn off it (from 34
    m/s on) follow the computed wind; the waves are drawn, and the river gives the storm no water: dust rises
    over it as over land. The puddles on the farm's track and yard are drawn the same way and stay.
  - **Watch from** on the card puts the eye (`tornadoWatch`) on a rise by the road, 19 m up and 1.3 km off, or
    before the farm, 2.4 m up; there the tufts of crop stand 0.9 m apart.
  - Rags of low cloud go in and up round the storm by its circulation once the warm air rises (`scud_at`),
    each in nine seconds; they are no part of the computed cloud. Trees by the farm have crowns of cards
    (`leaves_at`), which bend, tear and fall by the rules of the other trees. The shadows of the other
    buildings go once the wind there has passed 51 m/s. Maize, wheat, meadow and reeds differ in color, height
    and stalk only: all are laid flat by the same wind.
  - Lightning inside the cloud is set, about every seven seconds once the warm air has risen for as long
    (`flashAt`). It is no part of the storm.
  - A map with a mark every 16 m keeps the strongest wind each place has felt and which way it blew (`mark`).
    From it trees lose their leaves and fall, crop lies the way it was pressed and soil is laid open.
  - Crop bends with the computed wind; outside the box, where most of the foreground lies, the air is taken to
    turn on with the same circulation, slower the farther off (`ground_wind`). The gusts that run over the
    fields are drawn, but go as fast and the way that wind does. Before the eye the crop stands as tufts on a
    mesh of 2 m (`tuft_vertex`), farther off and from high up only the land is drawn. Soil that runs in
    streaks along the wind from 22 m/s on is drawn too.
  - Drawn only: the ragged edges of cloud and dust, the clouds and the clear gap outside the box, the rain,
    how far trees bend and swing in the wind near them, and gusts and streaks as said above. The noise rides
    on the computed wind, for 36 steps at most (`half`): longer, it is drawn out into cloth.
  - The cloud is followed at 1280 pixels across and scaled up smoothly (`followed`). At full size its edge is
    worked out once more from the air where it was met (`edge_at`), and the finest grain is laid on
    (`etched`): drawn out along the computed wind for as long as four steps take on the funnel, one in the
    cloud above. A funnel wall moves 10 m from picture to picture, so unstretched grain of a few metres would
    flicker. Dust keeps its soft edge; its heads are drawn out into streaks along the wind. The sky is drawn
    at the smaller size too. The whole picture is kept and drawn again when the storm takes a step (60 a scene
    second), the view changes or, at rest, the scene's clock moves on; other frames only show it.
  - Light and surfaces (`fields/tornado-light.wgsl`) are drawn, not computed: one low sun, the sky's light by
    direction (`sky_light`), and light that is sent on several times in cloud and dust (`scattered`, after
    Wrenninge, Kulla and Lundqvist, "Oz: The Great and Volumetric", 2013). Barn and bins shade the ground by
    formula; the barn's fades by the strongest wind felt there, about as its boards go; trees with cards, 7
    heights long where the sun would throw 9. The damp road mirrors the drawn sky a little, the fields under
    the drawn rain more; that rain and its mist (`rain_at`) stand in one direction from the eye and fall from
    no computed cloud.
  - Outside the round of computed cloud the deck is drawn (`deck_far`, `base_color`) until a cloud is computed
    there: once the warm air rises its noise goes round the axis with the circulation set and is drawn in, it
    hangs 60 m lower at the axis, and the computed cloud takes on its light toward its outer and upper end.
  - Soil, gravel, grass, straw, boards, iron, brick, roof tiles and bark are photographs
    (`runtime/surfaces.ts`), kept as multiples of their mean: the shader colors them, so the land keeps its
    colors from afar. From 1 m a pixel on they are not read.
  - A finer grid at the axis was left out: how strong the storm gets depends on the cells, so the circulation
    at which the funnel comes down, the wind and the pressure would all have to be found again.
  - The panel shows the strongest wind up to 700 m, the deepest fall of the pressure, how high the funnel ends
    and how cold the air at the ground is, read back from the GPU. The wind is heard by the first.
  - Scene (`model/tornado-scene.ts`): `tornado`. Tests: `source/test/tornado.test.ts` (eye, pointer, land,
    circulation, roughness, the core and the power line), `source/test/tornado-land.test.ts` (parts, river,
    buildings and the map of the roughness), `source/test/tornado-damage.test.ts` (the rating) and
    `source/test/chip/tornado-grid.test.ts` (the funnel comes down, wrecks the barn, fence and power line, and
    draws up in cold air).
- <a id="avalanche"></a>**Avalanche.** The row `avalanche` (`runtime/avalanche-grid.ts`, solver in
  `fields/avalanche.wgsl`, what the picture and the powder read of it in `fields/avalanche-show.wgsl`, picture
  in `runtime/field-avalanche.ts` and `fields/field-avalanche.wgsl`) lets a slab of snow slide off its weak
  layer, through a wood and onto a hut. Nothing happens before a hand saws, sets a boulder down or lets it
  snow.
  - Snow is some 42,000 material points on a grid of 0.1 m (MLS-MPM with affine transfer) in one plane, after
    Gaume et al. (2018): elastic with a cohesive Cam clay yield surface, and a weak layer that loses its
    cohesion and its room for good once it breaks. `model/snowslide.ts` holds the laws and the numbers.
  - The slab is 2.5 m thick, weighs 250 kg/m³ and has a stiffness of 1 MPa, less than real slabs of that
    weight, which keeps the step at 0.55 ms, 31 of them in a frame at 60 Hz. So the crack runs slower than a
    real one. The weak layer is 0.3 m thick, three cells, where real ones measure millimetres to centimetres.
    The scene says so of the layer. It makes no claim about how long a cut must be.
  - The slab's strength (25 kPa), cohesion and hardening are chosen so that it breaks into blocks that ride
    along and crumble. The blocks are the solver's own: with less hardening it only flows.
  - Snow slower than 1 cm/s for 0.25 s sleeps, in tiles of 8 × 8 nodes, until something moves beside it. A
    frame in which nothing is awake takes no steps.
  - While the weak layer breaks fast, time runs 5 times slower, then picks up within a second.
  - Six spruces and the hut brake the snow and feel its push, eased over 0.1 s. What each bears before it
    breaks is chosen, and so is what the wall bears: 100 kN a metre, by its weight, so less where the ground
    falls away and nothing on a slope of 1 in 2. At the starting slope a wall 23 to 27 m from the left saves
    the hut and every tree; at its starting place, 30 m, and further up it breaks. The dam is ground and never
    gives way. How a tree or the hut falls is drawn, not worked out.
  - The powder is the falling city's dust air (`fields/city-dust.wgsl`) with a lighter load. Snow faster than
    2.5 m/s with open air above it gives off powder and throws it up in bursts. The rate, the speed and the
    throw are chosen by eye: a real cloud needs a faster slide than this short slope allows. The air does not
    push back on the snow. The nodes publish how much powder hangs in the air.
  - Drawn only: the lumps in broken snow (each rides on one of the solver's points, their size and shape are
    made up), the wall showing through the powder while it holds, the ground behind the cut with its lumps and
    drifts, the finer bulges of the cloud, the mountains, the woods beyond and the white on the trees, which
    follows the powder round them.
  - Wall and dam stand where they are dragged. Moving them, the slope or the weak layer lays the snow anew. It
    settles over some 16 frames before the clock goes on, and that state is kept for Lay the snow again.
  - Mountains, rock and the bank in front are drawn once a view, the sky at a quarter of the pixels each way.
  - Scene (`model/avalanche-scene.ts`): `avalanche`. Tests: `source/test/chip/avalanche-grid.test.ts` (the
    yield surface; a slab at rest does not move; a cut runs along the whole layer and the slab slides, but
    only settles on a gentle slope; it takes the hut and can be laid again; one wall saves hut and wood).
- <a id="magnetic-brake"></a>**Magnetic brake (shabx).** The row `brake` runs the magnet table's solver beside
  strips that conduct: three equal magnets fall between plastic, aluminium and copper.
  - In the metal ∇²A = κ ∂/∂t(A + A_magnets) with κ = μ0 × conductivity, one backward step an advance (at most
    about 130 a second), which has no stability limit. The current is J = −κ ∂/∂t(A + A_magnets). Each step
    needs A + A_magnets from the one before; the first after a Restart only takes note of it, so that no
    current starts from nothing. Two seconds after the last movement the currents have faded and the solve
    stops.
  - The race does not wait for that picture. The magnets fall on the CPU in steps of at most 1/120 s
    (`dropMagnets` in `runtime/magnet-table.ts`), each braked by the currents its own field drives in the
    strips: κ v B² summed over the metal, less what the currents' own field holds up in thick, good metal (a
    fit to the exact answer for endless plates, within 1% up to κ v = 27). So the fall takes the same time at
    every frame rate; when frames take too long, scene time slows down. Reading the push back from the grid
    made the race depend on the frame rate.
  - The weight is chosen, not measured: it is what the drag beside copper of κ 9 holds at 0.27 table units a
    second. Magnets pull on each other by the poles' formula, up to 11% of their weight at Strength 1.
  - A magnet keeps to its lane and stands upright; the hand moves it up and down. Its stopwatch runs from
    letting go to the first touch of the floor. At one step a frame a quick sweep of the hand shows currents
    up to 15% too weak.
  - Flat, as the table: magnets and strips go on without end into the picture.
  - Scene (`model/magnet-scenes.ts`): `magnet-brake`. Tests: `source/test/magnet-table.test.ts` (steady speeds
    beside aluminium and copper within 3% of the exact ones between two endless plates; free fall beside
    plastic; the same race within 1% at 10 to 240 frames a second and with uneven frames, within 2% at the
    ends of both sliders; a turned strip brakes less) and `source/test/chip/magnet-brake.test.ts` (the
    currents on the grid carry a steadily falling magnet's weight within 5%, at 30 to 240 frames a second and
    with uneven frames).
- <a id="chain-reaction"></a>**Chain reaction (k8z75).** The row `chain` (`runtime/grid-solvers/chain.ts`): a
  flat sheet of heavy nuclei and the neutrons in it, with relative numbers and no real material. It shows that
  one number decides: k, the new neutrons for each one lost.
  - The CPU (`runtime/chain-reaction.ts`) draws lots for each neutron. It flies straight until it hits a
    nucleus or leaves the sheet, so each flight is cast once, when it begins. A heavy nucleus splits at half
    of the hits and lets out two or three neutrons, equally often; at the others the neutron bounces off. An
    absorber swallows it. A split nucleus is gone until all are replaced, 1.6 s after the last neutron.
  - Without edges k is `2.5·p(1 − a) / (p(1 − a) + a)`, with p = 0.5 and a the share of absorbers. Leaks
    through the edges lower it. The strip (`app/chain-instrument.tsx`) shows k counted over the last 0.8 s, or
    over the newest 40 neutrons, and the k of an unused sheet, which is worked out beside it one generation of
    800 neutrons a frame. That one draws at each hit what the nucleus is: fixed, its neutrons would gather
    where absorbers happen to be few. Before 40 neutrons ended the strip shows it as the expected k.
  - The first sixty neutrons of a reaction fly in slow motion, from 0.3 of the full speed on, so that the
    first generations can be followed.
  - The first neutron always hits and splits, and none starts by itself: the button Neutron (`trigger`) starts
    one in the middle, a click where it hits. A changed slider lays a new sheet at once, which gets a neutron
    too once one was started. A click on a burnt-out sheet replaces its nuclei first. All neutrons have one
    speed and none come late, so nothing here holds steady the way a reactor does.
  - The grid only holds the heat of the splits, which spreads and cools. `fields/field-chain.wgsl` draws the
    rest and moves it on from the times the CPU gives, so the picture is as smooth as the screen.
  - Real nuclei are far smaller for their distance, and a real chain like this takes less than a millionth of
    a second.
  - Scene (`model/nuclear-scenes.ts`): `chain-reaction`. Tests: `source/test/chain-reaction.test.ts` (k
    without edges against the formula, each slider crosses k = 1, growth by k each generation) and the click
    in `source/test/browser/main-grab.test.ts`.
- <a id="reactor-rods"></a>**Steer a reactor (k8z75).** The row `reactor` (`runtime/reactor-grid.ts`): the
  core of a large pressurised water plant in 193 fuel assemblies by 24 heights, in real time, and the plant
  behind it. The plant is invented; sizes and material values are textbooks', rounded, and `set` in the code
  marks what was chosen to give the known behaviour of such cores.
  - Neutrons (`model/neutron-nodes.ts`): diffusion in two groups with Keepin's six groups of late neutrons,
    each step solved implicitly. k of a bare block is within 6·10⁻⁵ of the formula and the climb within 2 % of
    the in-hour equation.
  - Core (`model/reactor-nodes.ts`): four groups of rods, heat in pellet, cladding and water, boiling and dry
    rods, flow by pumps and by the water's own lift, iodine and xenon, decay heat, damage, and protection that
    drops the rods. Left out: pressuriser, boron, cross flow, burning cladding, anything after melting.
  - Plant (`model/power-plant.ts`): loop, steam generators, turbine, generator, condenser with a river, and
    the city, as a few balances of heat and motion.
  - Four games and one clock (`model/reactor-run.ts`): evening demand, pumps off, save the core, catch the
    window; real time or up to an hour a second, at most ten times as fast while rods move. A worker works it
    out (`runtime/reactor-worker.ts`) and sends one block of numbers for each moment
    (`model/reactor-state.ts`). What it cannot work out in time is owed; beyond 0.4 s the scene slows down.
  - No switch for late neutrons: without them the result changed with the length of the step (at 1/160 s the
    power swung between 0 and 4 times full power), so it was taken out. The Chain reaction scene has none that
    come late.
  - The picture (`runtime/field-reactor.ts`) gets `CoreShown` (`model/core-shown.ts`): for every box blue
    light, cladding's temperature, steam and damage, the rods' heights and where the water ends. The plant
    stands in space, in metres (`model/plant-parts.ts`), and is seen from two places (`model/plant-view.ts`):
    `plant` 0 at the core, 1 over all of it. What stands still is kept until the view changes
    (`fields/plant-*.wgsl`). The Heat view shows the cladding's temperature in an upright cut through the
    middle.
  - Blue light: 0.7 of it from splits and 0.3 from fission products at full power (set), so some stays when
    the rods have fallen. Hot fuel is drawn no brighter past about 1400 °C.
  - The town (`model/plant-town.ts`) is invented. Of its lamps as many are on as the evening wants, by
    districts as far as the supplied megawatts reach.
  - Streaks in the vessel, bubbles, wisps of steam and drops follow the computed flow of water and steam in
    speed and number, much slower than real; their ways are drawn, and real steam in a turbine is clear. Only
    drawn as well: 34 assemblies left out to look in, assemblies 1 cm apart instead of 1 mm, fewer and thicker
    tubes, houses close together, a slow shaft, one whole loop of four, how broken and molten fuel looks.
  - `app/reactor-instrument.tsx` has a grip for each of the four groups of rods in the picture (at the core,
    with the Hand), the slider for all rods, what the task needs, the reactor's power and the city's
    megawatts; single groups of rods, protection, pumps, water, the balance of the reaction and further
    readings are behind "More".
  - Scene (`model/nuclear-scenes.ts`): `reactor-rods`. Tests: `source/test/reactor-nodes.test.ts`,
    `reactor-run.test.ts`, `core-shown.test.ts`, `power-plant.test.ts` and
    `source/test/browser/reactor-grid.test.ts`.
- <a id="cloud-chamber"></a>**Cloud chamber.** The row `cloud-chamber` (`runtime/cloud-chamber-grid.ts`,
  `fields/cloud-chamber.wgsl`, picture in `runtime/field-cloud-chamber.ts` and
  `fields/field-cloud-chamber.wgsl`): a diffusion chamber of 20 × 11.2 × 5 cm seen from above. School and
  museum physics; no advice on sources.
  - The CPU flies each particle at once and in three dimensions (`model/cloud-chamber-particles.ts`). Alphas
    lose energy as in NIST's ASTAR tables, electrons and muons by Bethe's formula (Berger and Seltzer's for
    electrons, with Sternheimer's density effect). They scatter off nuclei by Rutherford's law with Molière's
    screening: small bends add up, large ones are single hits. In the field a way turns by an exact rotation.
    Gamma rays meet electrons by Klein and Nishina, and by photo and pair odds fitted to NIST's tables.
  - What they leave is ions, 34 eV each in air. A list on the chip holds 262,144 ions and droplets, a grid of
    100 × 56 × 20 cells the vapour, the warmth and the air's rise and fall. An ion becomes a droplet where the
    vapour is over the limit of Thomson's formula, about 0.5 to 2.75 cm over the floor. Droplets grow by
    Maxwell's law, take their vapour from the cell that feeds them, warm it, sink by Stokes' law and pull the
    air along. So a trail thins out, and an alpha source uses up the vapour around itself.
  - Known results held by tests: an alpha of 5.5 MeV flies 4.1 cm; electron paths and gamma losses as in the
    NIST tables (3 to 8%); aluminium stops 1 MeV electrons at Katz and Penfold's range; Anderson's 63 MeV
    positron keeps about a third behind 6 mm of lead; circles of 1 MeV electrons are 9.5 cm wide at 0.1 T;
    droplets hold what the vapour lost within 5%.
  - Safe at every speed: steps last 1/60 s, a frame takes at most two, and the air rises or sinks at most 9
    cm/s, below the 9.6 at which its warmth could grow by itself.
  - The magnet: at 0.1 T, which a school can have, only electrons bend. At 1.5 T an electron and a positron of
    a hard photon curl apart; a muon of 4 GeV still bends 0.6 mm across the chamber.
  - A, B and C are gamma, alpha and beta. Ion trails a second that come out behind the plate, from the model:
    alpha 0.25 without a plate and 0 behind paper; beta 2.9, 2.1 behind paper and 0 behind aluminium; gamma
    0.8, 4.2 behind aluminium, which adds electrons, and 0.25 behind lead.
  - Set, not worked out: the chamber's size, floor −30 °C and lid 30 °C; the rays a second (1.5 alphas, 12
    betas, 5000 gammas) and the slit that lets out only rays near to level; the first ray of a click, level
    and at once; the photon's 25 MeV, and that it is drawn again until both trails show, or the best of 400
    draws is taken; an ion's life of 0.4 s; 30 stray ions per cm³ and second, more than the ground makes, for
    the fine rain; the air's slow swirls; an alpha's sideways spread; one droplet for four ion pairs in an
    alpha's trail; size, light and unevenness of the grains, and the fog, by eye after photographs of real
    chambers.
  - Only drawn: the table, brass frame, coil, lamp light and the mist over the floor. The mist does not follow
    the vapour. Droplets are drawn far wider than their few to 22 µm, and those of thin trails brighter than
    an alpha's, or a beta's trail would hardly show; stray ones are drawn dim. Cool blue is fresh and high,
    grey is old and low.
  - Limits: the air has no flow along the floor of its own, only the set swirls. Muons in lead scatter 14 to
    41% too widely. The ion limit is 3.4 for water, where Wilson measured 4.2. Rays pass through the source's
    holder. The plate is as high as the chamber and does not cool or warm the air.
  - After a hard photon time runs at a fifth of its speed for 3.6 s and eases back; the scene says so. At full
    speed the two trails are on the floor within a second. Steps are shorter then, not fewer.
  - The sky is let in when the scene opens; with it shut out, time stands still until a source is put in or a
    photon is sent. Sky muons are 1 per cm² and minute. Most cross steeply and leave a short trail. The
    picture counts those that came and the chamber's seconds they took.
  - Scene (`model/cloud-chamber-scene.ts`): `cloud-chamber`; what flies in it is in
    `model/cloud-chamber-rays.ts`. Tests: `source/test/cloud-chamber.test.ts` (particles),
    `source/test/cloud-chamber-scene.test.ts` (the puzzle, the first ray, the photon) and
    `source/test/chip/cloud-chamber-grid.test.ts` (stillness, growth against Maxwell's, liquid against the
    vapour lost, no trails in used up vapour, bounds, a source over 16 s).
- <a id="grid-radar"></a>**Radar.** The row `radar` (`runtime/grid-solvers/radar.ts`): the wave grid's own
  step (`fields/grid-wave.wgsl`) with an antenna as its drive (`fields/grid-radar.wgsl`) in place of the
  emitters (`fields/grid-wave-emitters.wgsl`). Metal is the wave row's wall, which holds the wave at 0.
  - The antenna is a row of 12 emitters half a wave apart, 2 waves above the lower edge. Each starts a little
    later than its neighbour, so the beam leans to the side that starts last. The whole signal waits, not only
    its phase: a pulse of 5 waves sent at 60 degrees by phase alone would smear out over the 5 waves of delay.
  - A metal plate stands a quarter wave behind the row. It throws what goes backwards forwards in step;
    without it the row would send the same beam to the back. Distances count from this plate.
  - After every slice `radar_listen` writes down what each emitter feels, at the grid's own rate and one by
    one. `runtime/radar-grid.ts` reads that back, a few frames late, and `model/radar.ts` makes the trace of
    it: delay and sum, then the pulse itself is looked for in the sum. That file gets voltages and the
    antenna's own measures and nothing else, so the screen cannot know the things in the picture.
  - A new pulse empties the air first. Otherwise an echo that is late from the last one would seem near. 60 s
    after the last pulse the grid rests (`rests`).
  - The picture (`fields/field-radar.wgsl`) splits the wave by its slopes in time and outwards into what runs
    away from the antenna, blue, and what runs back to it, orange. Weak waves are drawn stronger than they
    are.
  - The button Sweep sends one beam after the other, 25 of them 5 degrees apart from 60 degrees left to 60
    degrees right, until it is pressed again: a row of 12 hears about 6 degrees wide, there and back. It is an
    event and no setting, so no link or recipe opens with it on. A straight row steers no farther well, so the
    screen is a fan and no full circle. A beam needs about 1500 steps, so the waves run some ten times faster
    in a sweep (`turn`, 10 s for all beams). Nobody can follow a wave then, so the picture shows only how high
    the waves are, by the wave here and a quarter wave on, and raises them the more the farther they are.
  - Metal begins between the cells (`wave_edge` in `fields/grid-radar.wgsl`): where its depth passes 0, a
    share of a cell from the node, the wave is held at 0 by a spring on that node. With whole cells a moving
    ball jumped an eighth of a wave at a time, and the tone of its echo was off by up to half of the shift.
    Balls from 60 degrees left to 60 degrees right give the size they have within 0.4 dB. That also needs the
    row on the very nodes where the scene draws it (`middle` in `runtime/grid-solvers/radar.ts`): half a cell
    beside them cost up to 2 dB. Other wave grids keep whole cells.
  - The screen (`app/radar-instrument.tsx`) lies the same way up as the scene. Each beam is a strip that fades
    until the beam comes again. Under it stands the last beam as strength over distance.
  - A click in the air turns the beam there, which moves its slider too, and sends a pulse. It ends a sweep.
  - The radar listens out to 55 waves. The far edge stands at 58, so what it throws back comes too late to be
    heard, and no better edge is needed.
  - Measured on the grid at 8 cells a wave, against what was sent: the 7-wave plate 40 waves away echoes with
    -12.9 dB square on and -40.3 dB turned by 20 degrees. A corner of two 4-wave plates loses 4.8 dB over 25
    degrees, a ball 6 waves wide gives -25.3 dB. Distances are right within half a wave, a pulse is 5 waves
    long. Empty air stays below -81 dB straight ahead and below -107 dB with the beam 30 to 60 degrees to the
    side, where it meets the side edges.
  - The plate is 7 waves long for a reason: one of 5 waves lost only 17.6 to 20.7 dB at 20 degrees, depending
    on how it fell on the cells, since a side lobe of its echo points back there.
  - When it has sent, the row turns into a sheet that takes waves in, a quarter wave before its plate.
    Otherwise each echo would leave again as a second pulse. A weak rest still does.
  - How wide a thing seems (`echoWidth` in `model/radar.ts`) is worked out from what the antenna heard, its
    distance and what the antenna knows of itself: how a near point is out of focus for the row, and how the
    row weakens as it leans. One number is measured, with balls. It is written above each thing as the width
    of a ball that sends back as much. Against the formulas for flat waves in a plane (a ball pi times its
    radius, a plate 2 pi times its length squared over the wave, a corner like a plate as wide as its mouth)
    it is right within 1.5 dB for balls 3 to 8 waves wide, plates of 2 to 4 waves and a corner with a mouth of
    3.5, straight ahead at 40 waves. Wider things read low, the plate of 7 waves and the corner of the scene
    by 2 to 3 dB: the beam is itself only some 6 waves wide out there, so it lights their ends less and out of
    step. Worked out from the row's own field that alone costs a plate 0.9 dB at 4 waves, 2.3 at 5.7 (the
    corner's mouth) and 3.3 at 7. A corner echoes like a flat plate as wide as its mouth within 0.1 dB, on
    cells half as large too. In a sweep a thing between two beams reads a little small too. Moving or turning
    a thing clears its number until a beam sent after that has come back. What stands in the scene only
    decides where the words go and how long the thing is; the screen never sees it.
  - Scene `grid-radar-stealth`: an invented arrowhead whose edges are all slanted sends -40 dB back from
    before its nose and -13 dB turned by 63 degrees, with an edge square on. The skin of the other is the role
    `loss` bound to the same body: damping up to one wave outside its metal, growing towards it, so it takes
    most of a wave before the metal can throw it back. Before its nose nothing above -50 dB is left. Turned by
    about 30 degrees the bare one throws the beam at the ball and back, which shows as a false echo 54 waves
    away, as on a real radar.
  - Scene `grid-radar-answer`: a Van Atta row of 12 antennas (role `row`, the bar of metal behind them). Each
    is a piece of a sheet that takes in all of a wave, and what it takes in leaves at the antenna that mirrors
    it after 6 waves of cable (`radar_listen`), with no power gained. For that the sheet's push has to go with
    the wave's speed at the same moment (`wave_edge`): with the speed of the slice before, waves between the
    row and its bar grew a million times within 10 s of a pulse. Nothing in it knows where the radar is.
    Turned by 20, 30 and 45 degrees it loses 1.4, 2.9 and 6.5 dB, at 60 degrees 12, since each antenna is half
    a wave wide and looks narrower from the side; the bare plate loses over 20 dB at 25 degrees. Waves added
    up without a grid (`answerLoss` in `source/test/browser/main-radar.test.ts`) give 1.1, 2.5 and 6.1 dB. The
    cable makes it seem 3 waves farther.
  - Scene `grid-radar-speed`: a ball that comes and goes, and one that stands. The pulse is 12 waves long,
    since a short one has no clear tone (`shortestTone`). The radar holds the echo against pulses that sound a
    little higher or lower (`toneOf`) and takes the best one; the shift gives the speed. The antenna sends its
    lower tones more strongly, which lowers every echo by 0.6 %; that is taken off. Measured with balls at 0.5
    to 2 waves a second and four distances: at most 9.2 % off. No speed is read in a sweep or from many
    pulses, since the waves then run ten times faster and the shift is ten times smaller. Until the first
    pulse the ball stands (`waits`).
  - Noise is that of the receiver: chance added to every voltage, so strong that one pulse leaves the set
    level in the trace. An echo counts when it stands 13 dB above the middle of its trace, the dashed line.
    `pulses` sends up to 16 one after the other and adds up their voltages before anything else is done with
    them: noise sinks by 12 dB. What moves meanwhile is smeared out (the ball at 1.5 waves a second is not
    found at all), as it is in a real radar that does no more than add.
  - Not to scale: a real radar looks a million waves far, this one 55. In a plane a wave thins out with the
    distance and not with its square, so far things look stronger here than in space.
  - All sizes are in waves: with 3 cm waves, as many radars use them, 40 waves are 1.2 m. A real radar's waves
    are far too fast to watch.
  - Scenes in `model/radar-scene.ts`. Tests: `source/test/radar.test.ts` (the trace from made-up voltages) and
    `source/test/chip/grid-radar.test.ts` (the rules above on the real grid) and `main-radar.test.ts` (the
    scenes).
- <a id="radar-harbour"></a>**Radar: harbour in fog.** Scene `radar-harbour` (`model/harbour-scene.ts`), a
  first playable version beside the four radar scenes. A radar with 16 emitters looks into a foggy bay; the
  task is to bring the red survey boat between two moles by what the radar hears, with few pulses.
  - The bay is in `model/harbour.ts`: shoals, land, moles, boulders, the boats' rounds and the rules for one's
    own boat. One map of distances (`bayGround`) is the metal for the waves, what the boat bumps into and what
    the picture is drawn from. `runtime/harbour-grid.ts` writes it with the boats into the wave grid's wall
    plane for every picture, so boats move while waves run. No object of the scene is bound to that role. The
    boats keep the scene's time, also in a sweep, whose waves run some ten times faster.
  - The orange glow (`model/harbour-glow.ts`) knows only the voltages, like the old screen. Each emitter's
    voltages are searched for the pulse, and a place glows as strongly as they hold a pulse that went there
    and came back in step. The outer emitters count for less, or a sharp echo would show again beside itself.
    A place glows from -39 dB on, corrected for its distance as if 40 waves off, and fades to a third in 7.5
    s. After a click it appears while the echo arrives; a sweep adds whole beams.
  - Every gap that a boat fits through is at least 8 waves wide, and boats that sail never touch anything;
    unit tests hold both. A boat lies side-on before the antenna and the rest stands so that a first pulse in
    any direction finds something. The lights on the moles show only from near, so the radar has to find the
    way.
  - A bump opens the fog there for 3.2 s, then the boat starts again at sea. Inside the moles the fog lifts
    and a line counts the pulses, a sweep's beams among them.
  - Scale: a wave is 2 m (150 MHz, `waveMetres`), so boats of 10 to 19 m, rocks, sheds and the lighthouse (25
    m) have true proportions to it and to each other. Distances and times on the plot follow from that. Ship
    radars use 3 cm.
  - Readings (`app/harbour-instrument.tsx`): range rings with bearings (straight ahead is 000°), a frame at
    the echo of the last pulse that glows most (`brightestEcho`), and its bearing, distance and level from the
    same trace as in the other radar scenes. The glow makes up for distance, the level in dB does not. Raw
    echo draws the voltages of all 16 antennas as they were read, stretched to the strongest echo; an echo
    from the side reaches them one after the other.
  - Set, not worked out: the bay and its boats with their speeds, the boat's turning, how far the lantern
    reaches, and the brightness of all light. Only drawn: fog, water, wakes, lighthouse, sheds, mole lights,
    the boats' looks and the soft blue way of a sweep's beam. All lamps are white: orange means echo.
  - The picture (`fields/field-harbour.wgsl`, `runtime/field-harbour.ts`) works the land out once into a map
    of 28 texels a wave. The fog is made at an eighth of the canvas's resolution, the waves and the glow at
    the grid's.
  - Tests: `source/test/harbour.test.ts` (the ways, the rounds, bump and home), `harbour-glow.test.ts` (the
    glow from made-up voltages) and `source/test/browser/harbour.test.ts`.
- <a id="weather-radar"></a>**Weather radar.** The row `rain` (`runtime/rain-grid.ts`,
  `fields/rain-sum.wgsl`): rain over 120 km of invented land, and the map that a radar in its middle makes of
  the echoes alone.
  - No wave runs on a grid here: 60 km are two million waves. The echo is the sum of the waves that single
    drops throw back once each. 360 directions of a degree and 240 gates of 250 m make the cells. A cell has 8
    drops (and 4 hailstones), each out of a hash, for an eighth of all sizes; in the trial 8 scattered as
    little as many. A direction hears the drops of its neighbours and of the gates beside it with the shapes
    of beam and pulse, over 32 pulses a millisecond apart in which each drop moves by its own share of the
    wave.
  - What a drop throws back and takes out comes from Mie's solution (`model/mie.ts`, the recurrences of Bohren
    and Huffman 1983) for water at 10 °C: 7.853 + 2.387i at 3.2 cm and 8.517 + 1.783i at 5 cm (Liebe, Hufford
    and Manabe 1991), and 1.78 for ice (Gunn and East 1954). Sizes are Marshall and Palmer's (1948), scaled so
    that wider drops are fewer at the same rain (they fall at 3.78 D^0.67 m/s, Atlas and Ulbrich 1977); hail
    is Cheng and English's (1983) with a slope of 0.22 per mm, coarser than most.
  - What the drops take out weakens all behind them. 3 cm waves lose about a tenth less than Recommendation
    ITU-R P.838-3 says. Nothing in the shader says hiding, glare or flicker.
  - The ground throws back `γ sin(grazing angle)` with γ from -20 dB on plains to -10 dB on wooded hills (the
    constant-gamma model, values as in table 3.1 of Salie's thesis on land clutter, University of Cape Town),
    stands still, and blocks the beam, which looks up from a tower of 40 m, by 0.6 degrees unless `tilt` says
    more.
  - The map reads rain as weather services do, Z = 200 R^1.6, and corrects nothing (but see the storm below).
    A real service filters out what stands still and adds back what rain took; both would take away what this
    scene shows.
  - A direction is heard as the beam passes it, so the map is as old as the beam's last visit. Pulses in the
    picture are some 6000 times slower than real ones, and what comes back is the echo just worked out.
  - `close` opens a window with single drops (`runtime/rain-close.ts`, `fields/rain-near.wgsl`, drawn by
    `fields/field-rain-near.wgsl`): 31 by 19 cm of the beam, 15 cm deep, on a wave grid of 1.6 mm, with as
    many and as wide drops as the sum takes. They are far smaller than a wave, so each drives the grid with
    all of its water at one spot; its volume is the only law put in. Twice the width then brings 64 times the
    power, two drops a quarter wave apart cancel, and falling rain flickers. The grid holds only what the
    drops send. Orange is what of it runs back, split off by its slopes.
  - The bars below are the power at the picture's left edge, which the antenna's beam weighs by a squared
    sine, read as rain like the map. So few drops scatter widely about what the map shows, and mostly below
    it: the rare wide drops that bring most of the echo are seldom in the window. Drops are drawn three times
    as large as they are. No hail: there is one stone in some 50 such windows.
  - Showers are discs of a bound group (role `showers`): the hand drags them, a click adds one, and the oldest
    goes beyond 12. The group drifts, not each disc, so none can be thrown and one that hides another goes on
    hiding it. `rain_fall` paints them once a picture into a sheet that sum, picture and nodes read.
  - <a id="weather-snow"></a>Snow (`model/snow.ts`): it is 0 °C 1.7 km above the antenna's ground, and each
    drop of the sum is at its own height within the beam. Below 0 °C a flake melts by the heat that saturated
    air, 0.6 °C warmer every 100 m, and the vapour settling on it bring to its flat ball. Its mass is 0.069
    times its width squared (Wilson and Ballard 1999), it closes up evenly as it melts, and its fall goes over
    from a flake's (Locatelli and Hobbs 1974) to a drop's as Mitra et al. measured in 1990; both as put into
    formulas by Frick et al. (2013). It counts as many times as it falls more slowly than its drop. Flakes of
    5 and 10 mm are gone after some 350 and 530 m, 40 to 100 m deeper than others work out from the same
    measurements.
  - For the wave a flake is a ball of ice, water and air mixed by Maxwell Garnett's rule. Which of them
    surrounds the others is not known and decides much: water all through gives 12 dB over the rain below,
    water only on the ice 5. The middle of the two is taken because it fits what was measured at 3 cm: about 9
    dB, 100 to 200 m below 0 °C (Li et al. 2020, figure 4). It loses 0.12 dB there and back through the layer
    at 1.6 mm an hour, Matrosov's fit (2008) says 0.08. So the strength of the ring leans on that choice; that
    there is a ring, where it lies, how wide it is and that snow outside of it reads low come out by
    themselves.
  - The beam meets the layer at 28 km when it looks 3 degrees up and at 17 km at 5. At 0.6 it stays below, so
    `weather-radar` shows none. Scene `weather-snow` has steady rain all around, since a shower would show
    only a piece of the ring. Above 4 mm an hour nothing was measured there; in real downpours the air is
    stirred and the ring often missing. Snow does not grow on its way down, and the window with single drops
    shows drops at any tilt.
  - The side view (`app/rain-side.tsx`, `model/rain-side.ts`, setting `side`) draws beam, layer, flakes and
    the ring's distance from the numbers the sum takes (`rainBeam`, `model/snow.ts`, `dropTable`), not from
    what was heard. The orange in the beam is how strongly the air there echoes. Heights are stretched, and
    flakes are a few of very many. While Single drops is open its window takes that place, and where less than
    240 pixels are free beside the map there is none.
  - Wind (setting `show`): the wind blows 14 degrees south of east, as the clouds go, the same at all heights,
    and each drop has a gust of its own (1.5 m/s). The map reads the speed along the beam only from how far
    the wave turns from one pulse to the next, over the same 32 pulses as the rain. Half a turn a pulse is all
    it can tell, 8 m/s at 3.2 cm and 12.5 at 5 cm: beyond that the colours flip, which nothing in the shader
    says. Hills show no speed. Colours are the usual ones: green comes, red goes. The clouds drift at their
    own pace whatever the wind, and falling itself is left out: it adds up to 0.8 m/s at a tilt of 6 degrees.
  - The clouds drift ten times faster than real.
  - Not in it: rain that ends below the beam, and waves that go from drop to drop.
  - <a id="weather-storm"></a>**Storm over the town** (scene `weather-storm`): the same land, rain and sum,
    but the land itself is the map, and a storm heads for a town once the beam turns. The town is to be warned
    of hail and not of rain.
    - Worked out: every echo, and with it what hides, shines or flips. Which houses the hail hits comes from
      the sheet of rain that the sum reads (`fields/storm-hail.wgsl`), never from the map.
    - Set by hand (`model/rain-storm.ts`): the storm's four discs of rain, their way and growth, where in it
      the hail is, the town, its 10 s to take cover and 50 s in it. The storm goes with the wind, 0.09 km a
      second for every m/s, so that a second stands for a minute and a half.
    - Three kinds come in an order that chance sets: hail behind rain that goes for the town, the same with
      rain alone, and hail in the part that passes the town in the south. Nothing but the map tells them
      apart. Its hail is three times what the setting gives elsewhere: with less, hail behind rain is hardly a
      colour above rain alone at 5 cm. Coarser hail did not help, more of it did.
    - This radar takes three quarters of what stands still out of an echo's height (`stormStill`, the mean
      over the 32 pulses), as services do in part. Without it the ridge is louder than the storm.
    - Only drawn: clouds, veils of rain, lightning, light and shade, the tower, the width of the beam, broken
      panes and white roofs. Clouds stand over the discs of rain. Rain with hail and without looks the same on
      purpose. Heights are stretched and the town is far too large, which the scene says. The town gives no
      echo. It is some 70 buildings in rows that `model/rain-storm.ts` works out.
    - Read under the pointer (`app/storm-instrument.tsx`): the echo in dBZ with the rain it stands for, or the
      wind towards or away from the radar in m/s, and the distance, the direction and the beam's height there.
      The echoes come back from the chip four times a second (`runtime/rain-grid.ts`) and are evened as the
      map evens them (`rainHeard`); the wind is that of the one cell. Under 5 dBZ it says that there is no
      echo. Rings stand at 20, 40 and 60 km.
    - The view is a slanted plane, north to the right and east towards us at 0.55 of its length
      (`slantedPlace` in `model/rain.ts`), so pan, zoom, clicks and probes need nothing of their own. What
      lies behind a cloud or the ridge is clicked as if it stood on flat land.
    - Storm, warning and outcome are of the moment (`runtime/rain-storm.ts`): no undo and no link brings them
      back, Reset sends the same storm again. Showers that a click adds are part of the document as before,
      without hail.
    - The picture (`runtime/field-storm.ts`): the land in a sheet that is drawn anew only when the view
      changes, clouds at half of the width and height (a quarter above 2560 pixels) with their light worked
      out in a box around them, and one last pass over the whole.
  - Scenes in `model/rain-scene.ts`. Tests: `source/test/rain.test.ts`, `rain-storm.test.ts`,
    `source/test/chip/rain-grid.test.ts` (rain, hail, loss, ridge, ring and wind against the numbers above),
    `rain-close.test.ts` (one, two and many drops), `rain-storm.test.ts` (what hail does to the town) and
    `main-rain.test.ts` (click, beam, storm, undo and link).
- <a id="thunder-valley"></a>**Thunder in the mountains.** The row `sound` (`runtime/grid-solvers/sound.ts`,
  `fields/grid-sound.wgsl`): sound over land in true time, 343 m in a second and 2 km a world unit.
  - The scheme is the wave row's 4-4 one, but rock is hard: no difference is taken over a cell's side to rock,
    so an echo keeps its sign and a listener on the ground hears it. The wave row's walls hold the wave at 0.
  - Nothing strikes by itself, unless the switch Storm is on. A click sends a strike there
    (`runtime/storm-grid.ts`): under 1300 m the bolt comes out of the cloud, passes through the clicked point
    and ends at the land, above it the flash stays in the clouds. Bolts grow by the Lightning strike scene's
    rule in a worker (`model/bolt.ts`), a few ahead; `model/strike.ts` brings them to their place and adds the
    channels in the cloud, the strokes and short sparks from the ground. A flash to the ground hits 1.6 places
    on average, one in the clouds stays alone, and strokes follow each other after some 60 ms. "Same strike
    again" repeats all of it.
  - All strikes push the one air: a strike adds its pulse and stops nothing. The picture shows four bolts at
    once, one more replaces the oldest; eight sound at once.
  - The whole bolt pushes at once with a pulse whose mean is 0. That hides most of the wake that sound has in
    a plane and not in space. Its waves are about 30 m long (11 Hz) on cells of 4 m. A branch pushes by its
    energy. Clouds lie inside the grid, so their fronts start along the whole channel too.
  - Cells of 2 m cost eight times as much and are not heard: the sound is worked out beside the grid (below).
    They change single swings of the microphone's trace, about twice as much as moving it by 4 m does. The
    marks from which bolts are drawn stay 2 m apart, as crooks are finer than the waves.
  - Before the first strike and 40 s after the last one nothing is worked out: no slices, and new outputs and
    pictures of the air only when something on it moves or the view changes (`rests` in the solver's row).
  - The land is taken at the flash, cliffs included, so a mountain dragged during the thunder waits for the
    next. The microphone does not. The cliffs are drawn into smooth slopes by `carve`
    (`model/thunder-scene.ts`), which the shader repeats: a slope under 45° would throw every front up into
    the sky.
  - `fields/field-thunder.wgsl` draws fronts: for each strike a sharp edge with a fade behind it, and what
    comes back as thinner and fainter edges of their own: off the left mountain's face, off the right one's,
    off one and then the other, and for a flash in the clouds off the ground. They are drawn, not read from
    the field. The straight front lies where sound from the main channel (16 points that keep its bends,
    `mainChannel` in `runtime/storm-grid.ts`) has come by now. An echo lies where the earliest sound from that
    channel by way of the face has come: 8 points down the face that the mountain turns to the strike, on the
    land as its thunder found it, the way so far changing evenly between them (`model/thunder-echo.ts`). The
    off-ground front is that of the channel mirrored in the ground; the solver's hard ground sends it, the
    heard thunder leaves the ground's mirror out. An echo shows where it is well behind the straight front and
    on the valley side of the summit. A front shows only where the solver has sound and is brighter where that
    is louder. Set by hand, not by the solver: how much fainter each kind of echo is, that a low mountain's is
    fainter still, that several strikes at once thin each other's echoes and that echoes fade out from 13 to
    16 s. The unit test `thunder.test.ts` holds the first echo off each mountain to 2.5 frames of the heard
    one. The rest of the field is not drawn: the waves from the bolt's crooks, its branches, its channels in
    the cloud, later strokes and the rock are many and weak, and look like scratches as lines and like fog
    patches when smoothed. The microphone's trace and the sound carry them, and so does the light on slopes,
    lake and windows. The main channel stays as a faint trace until its thunder is at the microphone, and the
    part heard at this moment glows: its distance to the microphone is the way sound has gone. How far each
    front still has to come is worked out once a frame on tiles of 8 m, a picture for each way one under the
    other, and read between them, as it changes evenly. The same tiles blur the bolts' light into the glow
    round them.
  - The picture is an alpine valley at late dusk. The rock's outline is the solver's land, with the cliffs of
    `carve` cut in every 2 m where the solver has cells of 4 m; the shader draws snow, ledges (from the same
    `carve`) and gullies into it. Only drawn, and without an echo: the three far ranges, the lake, the
    village, the firs, the rain and the clouds behind. Houses are two to three times too large. Lake and
    windows answer the solver's front at their own place, far more than real ones would. A strike lights land
    and cloud from its own place, without shadows.
  - Sky and far ranges (`thunder_backdrop`) and the land (`thunder_land`: how pale, material, slope) are drawn
    once and then only lit. While the view moves they are laid under it (`laidUnder` in
    `runtime/air-pictures.ts`), drawn with half the pixels each way when more than 4% is bare or a mountain
    moves, and in full 0.15 s after it rests; a paused scene draws them in full at once. The drifting cloud is
    drawn anew ten times a second, and in every frame while a flash lights it.
  - The panel counts the seconds from the flash that was asked for until its thunder is at the microphone,
    then says how far its nearest strong channel was; the microphone glows at that moment (`countedStrike` in
    `runtime/air-pictures.ts`). Of a series only the first is counted, so a nearer later one may be heard
    before.
  - The noise has a hash of whole numbers: with `air_hash` a compiler that fuses products and sums rounds the
    two sides of a cell differently, which shows as hard stripes.
  - `ThunderPlaces` holds bolt, mountains and listener in metres for the sound to read as well.
  - The sound is `thunder` (`model/thunder.ts`): an N-shaped pulse from every half metre of channel over every
    way to the microphone, straight, off one 12 m patch of rock, and off two of them on different slopes. The
    patches come from `landOutline`. Rock scatters 80% of the sound by the cosine; as the picture is flat, a
    mountain is taken as an endless ridge, whose whole echo comes in the picture's plane. That fixes the
    echoes' strength without a free number. Left out: echoes of thin branches, the ground's mirror, and wind.
  - Turbulence takes the roughness out: eddies of a metre smear every arrival over some milliseconds. Their
    size and strength are from memory, not confirmed. Ground, trees and houses around the listener spread it
    once more. Both use new chances for every 0.17 s: the same ones all along gave the thunder one colour, and
    so did pulses of one length, which sounded like a tin can.
  - Near by the pulses are so strong together that loud parts overtake quiet ones. `steepen` lets them, which
    leaves steep fronts: the crack above 1 kHz. Far away the sound is too weak for it.
  - `rolling` adds what the country beyond the picture sends back (`distantEchoes` in `model/outdoors.ts`).
  - `heardThunder` gives a strike one gain, which halves the differences between strikes in decibels. Without
    it a strike beside the microphone is about 80 dB louder than one behind a mountain. Within a strike
    nothing is evened out.
  - Against 27 recordings, thunder near by fades too fast from 1 to 4 s, and its two ears differ too much
    between 300 and 1000 Hz.
  - `app/scene-sound.ts` owns the page's sound for every scene that reports a `hearing`
    (`model/scene-hearing.ts`): a list of sounds, each with its start in scene time and the recipe it is
    worked out from (`app/sound-worker.ts`), first its beginning and then all of it. It adds a quiet night
    (`model/outdoors.ts`), and has the switch, the volume (kept as `nablab:sound`, on until switched off) and
    the limit of 0.8 at the end. The shown frame is the clock: a sound runs like a tape at the picture's own
    pace, so ½× sounds slower and an octave deeper, over 4× is silent, and it fades 0.3 s after the last new
    frame. Only [Two strings](#two-strings) sound straight from their own steps instead, under the same
    switch, volume and limit.
  - <a id="microphone"></a>One microphone (`microphoneAt` in `model/microphone.ts`, drawn by
    `app/scene-microphone.tsx`) can be dragged in the scenes that are heard from a place outdoors: both
    thunders, Blast wave, Sonic boom, Falling city, Big city, Ground that gives way, Earthquake under the
    street, Sound in open air, Two speakers in open air, Doppler effect, Bridge and trucks, Save the tower,
    Tree in a storm, Waves on a beach, Waves round a low island and Campfire. `model/microphone-object.ts`
    says how far it goes in each. Where it starts, a scene sounds as it did before there was one. City from
    above has its gauge with the ear instead. Falling building has none: one stands 115 m off there, far
    outside its 90 × 54 m of street, on the side from which the camera looks. Earthquake town has none: what
    is heard there has no place of the listener.
    - Bridge and trucks and Save the tower (`HeardPicture` in `model/microphone.ts`) have the rule of the
      city: under a line, the river's surface or the ground, it stands before the picture, from 8 m at the
      line to 250 m at the lowest; over it, it hangs 4 m before what is drawn there. It starts 100 m and 70 m
      off. A fixed distance to the front would change the loudness by 1 to 3 dB at most, too little to notice.
      The one of the towers is drawn beside the pit of the bearings and at first heard from the middle, until
      it is dragged. Only what starts after a drag is heard from the new place.
    - The beach, the island and the fire are still one sum on the graphics chip, left and right of the
      microphone. Each cell counts by how much nearer the microphone is to it than where it starts
      (`heardShare` in `model/microphone.ts`, `runtime/heard-share.ts` for the chip), but no nearer than 0.08
      or 0.1 units. So at the start each counts 1, as before. A share of the energy by one over the distance
      is half of the difference in decibels. Foam follows a drag within a second. The fire's heat is also
      summed without the microphone: from that follows how often wood cracks, wherever one listens.
    - The tree's leaves are heard from the middle of its crown and its cracks from where the wood breaks, by
      the same share. The wind in the open is the same everywhere. It starts beside the tree, and as before
      all comes from the middle there; the sides come in over the first 4 m of a drag.
    - Farther off a sound comes later, softer and duller by its own rule. Over a crest, a wall or a roof its
      way gets longer and it loses high tones (`model/crest.ts`, for land and houses alike). Blast wave
      started behind its wall with a sound as clear as without it; that stays, so only what is more in the way
      than there dulls it, and before the wall it gets no clearer. Pushed over a house the microphone hangs in
      a room (`houseRoom`), where all goes through walls and shut windows.
    - A sound that runs while it is dragged goes on as it was until it is worked out from the new place, then
      one takes over from the other in 15 ms (`same` in the hearing). In its first seconds the beginning
      without echoes will do; later the whole of it is waited for, which takes a thunder some 2 to 3 s. One
      whose front has passed the old place and not the new one is heard again as it passes there.
    - Test: `source/test/browser/main-microphone.test.ts`.
  - The sounds of the bridge, the pane, the tank and the tube take the listener's place as a value in metres
    (`bridgeListener` and its like). So do those of the towers; their panes and rubble are the street's
    sounds, heard from the same place. Farther off half, nearer a third of the difference in decibels is
    heard, as in the city: a tear 100 m off is already at the loudspeaker's limit. What stands between is not
    reckoned with. Tests: `source/test/heard-scenes.test.ts` and
    `source/test/browser/main-heard-scenes.test.ts` (silent until set off, then heard).
  - What goes on sounds as long as it does (`steady` in the hearing, `model/steady-sound.ts`): beds of noise,
    bubbles or grains that run round (`app/steady-voice.ts`), of which the scene only sets the loudness, the
    side and the pitch, 8 to 16 times a second. Several beds together change the colour with the strength.
    - Surf (`runtime/surf-ear.ts`, the beach and the island): the energy that waves lose where they break, by
      the solver's own test for it, to the left and right of the [microphone](#microphone). Foam hisses on for
      about a second.
    - A tap (`runtime/tap-ear.ts`, Filling a glass): how much water breaks up, and how high it stands in the
      glass. The air over it rings as a pipe with one end shut, from 600 Hz up as the glass fills, taken as 12
      cm high. Beside the glass nothing rings. A shut tap falls silent within 6 s, though the solver goes on
      counting eddies under water for some 20 s.
    - Sand: the energy that grains rub and knock away (`sand_weigh` in `fields/sand.wgsl`). Finer grains sound
      higher.
    - Ground that shakes rumbles (`model/quake-sound.ts`): in Earthquake town by the ground's speed at its
      three buildings, read together with the forces on them; under the street by the waves just below the
      soil (`runtime/ground-ear.ts`); on both sides of the Earthquake fault by the ground's speed there. Real
      waves are as slow as these and not heard themselves, only the rattle of ground and walls, so the
      rumble's tone is chosen and only its strength and side are computed. Tiles, chimney and windows of the
      town come down with the street's sounds, once the force on them is reached. Inside the Earth and the
      layer that converts waves stay silent: nobody hears a planet or a block of rock.
    - Steam that leaves the [locomotive](#steam-train)'s chimney: a beat with each turn of a valve, as hard as
      its jet.
    - Tones (`model/tone-sound.ts`, played by an oscillator in `app/tone-voice.ts`): a scene with a
      [microphone](#microphone) over waves, or a callout `microphone` (Chladni), is heard at that place
      (`runtime/tone-ear.ts`), with all its waves together. In a wave grid that is the mean-square pressure in
      that cell, over the last turn of the wave, so two speakers cancel there as in the picture. A moving
      source is heard with the pitch and strength that its wave had when it was sent, so its pitch at each
      place follows the way the source goes there. A dragged microphone reads another cell: the step between
      two cells is no change of the wave, so it is left out of the mean (`lately`), which gives no burst. The
      mean lags behind a pulse, so a microphone that is dragged just behind one hums while it moves, up to a
      third as strong as the pulse. Over a grid the tone comes from the side its speakers are on (`aside`),
      blended in over the first 0.1 units from the start, where it is centred. A post in the wind hums with
      the beat of its lift, once the wind gauge has timed a few swings. Speakers in air have their real pitch
      (343 m/s over the 0.25 of the picture: 1372 times). What is too slow to hear is raised by a fixed
      factor, named in the scene's description: Doppler 65 times, the Chladni plate 440, the Kármán
      street 250. A tone keeps its pitch in slow motion. It swells up in about half a second and ends in 0.1
      s, is softer the higher it is, and stays far below the page's limit, which would bend it. Tests:
      `source/test/tone-sound.test.ts`, `source/test/tone-microphone.test.ts` and
      `source/test/browser/main-microphone.test.ts`.
    - The campfire (`runtime/fire-ear.ts`, `model/fire-sound.ts`): its roar follows the heat in the air to the
      left and right of the [microphone](#microphone), and flickers with it. The scene burns no wood, so the
      cracks are chosen: 24 dry clicks, most of them faint, come by chance, the more often the more heat there
      is, about 2.6 a second as the scene starts. Recordings have 1 to 6.
    - Frying (Two pans on the stove, `runtime/pan-gauge.ts`): the egg and the butter hold water, which boils
      off where the food is hotter than 100 °C, the faster the hotter, and is gone in time. So a pan falls
      silent by itself, and fresh food sizzles again. How much water there is (it lasts some 3 minutes at the
      pace of a kitchen) is chosen.
    - Air (`model/air-sound.ts`): a body leaves power in the swirls behind it, as much as the wind's pull at
      it times the cube of the wind's speed. The rush follows that within a second, so a stalled wing is loud
      and a van louder than an Ahmed body (Wind tunnel, Drafting cars). The fan of the chip adds a faint tone
      as its 7 blades pass, 350 Hz at full speed, for a fan of 50 turns a second; the drawn one turns slower.
      The room's air conditioner is hardly there. How loud each is by itself is chosen.
    - Silent on purpose: Faster than sound, where one who flies along would hear the same hiss all the time;
      Curveball, whose ball hisses evenly and, spun fast, on and off by chance; and the heat pump.
    - Loudness and colour of the beds are fitted to the octaves of recordings of small surf, of pouring water,
      of fires and of wind; for sand there was only one, of gravel, and for frying and fans none. Tests:
      `source/test/air-sound.test.ts`, `source/test/steady-sound.test.ts` and
      `source/test/browser/main-steady-sound.test.ts` (silent while nothing goes on).
  - The cells carry only waves longer than about 20 m, too deep to hear; what is heard is worked out apart.
    The microphone is drawn far too large, and the bolt grows down much slower than a real one.
  - Scene `thunder-valley`. Tests: `source/test/thunder-scene.test.ts` (where a click's bolt runs),
    `source/test/thunder-picture.test.ts` (the kept picture under a moved view, how far a strike was),
    `source/test/thunder.test.ts` (when the sound arrives, and the drawn echo with it),
    `source/test/browser/scene-sound.test.ts` (the limit, two sounds at once) and
    `source/test/browser/grid-sound.test.ts` (an echo from a cliff against geometry).
- <a id="elastic-waves"></a>**Elastic waves (fx-ouwcg, ruling fx-84xyk).** The row `elastic`
  (`runtime/grid-solvers/elastic.ts`, `fields/grid-elastic.wgsl`): a solid carries pressure (P) and shear (S)
  waves that colour differently, a surface wave rolls along its free top edge, and a liquid (S speed 0) blocks
  S.
  - Method (Virieux, Geophysics 51, 889, 1986): staggered velocity-stress, second order in space and time.
    Node (i, j) holds vx on its east face, vy on its north face (north is +j, drawn down), σxx and σyy at the
    node and σxy at the north-east corner; five components per node. A slice is two passes (`sequence`): the
    velocity from the old stress into the third level, then the stress in place from the new velocity. λ =
    ρ(vp² − 2vs²) and μ = ρ·vs² come from the nodes; ρ is the arithmetic mean at the velocity points and μ the
    harmonic mean at the corners (0 beside a liquid, so shear never crosses it). The S speed is held under
    vp/√2 (λ ≥ 0). A liquid also keeps no shear stress and an isotropic normal stress (a state it cannot hold
    would push it for ever; a random state at a liquid showed the velocity growing linearly).
  - Edges `open` only: the top row of the extent is a free surface by stress imaging (Levander, Geophysics 53,
    1425, 1988): σyy = 0, σxy imaged antisymmetrically across it and σxx stepping with 4μ(λ+μ)/(λ+2μ), which
    follows from σyy = 0, so no vacuum row needs a velocity; the rows above it are vacuum. The other three
    edges absorb in a graded band: every field is scaled by e^(−γ·dt), γ = 25·vp,max·size/band·depth², which
    keeps the impedance. The band is `bandWidth` times the longest wavelength (8 source widths) as the wave
    row's.
  - Slice: dt = timeStep·h/(√2·vp,max) from the authored P speeds (the ambient one and the bound region's
    value, fx-yino), time step 0.9 by default, up to 0.99; Fast and Accurate both take 0.99 as the wave row
    does.
  - Params: P speed, S speed, Density (the ambient medium, world units per scene second; default 0.6 and
    0.3464, Poisson's ratio 0.25), Source width, Band width, and the source: kind (0 explosion, an isotropic
    stress; 1 fault slip, a shear stress; from 0.5 up), centre as fractions of the extent (y down) and
    strength in ambient P moduli. The source is a Gaussian stress at rest, set at Restart and by every poke
    (strength = the poke's amplitude; kind and width the params'). Strength 0 starts quiet.
  - Roles `pSpeed`, `sSpeed`, `density`: each holds its mapping `value` where the input exceeds `level`, the
    ambient param elsewhere (the gas-dynamics rule). The medium plane stores the value + 1 so a region's S
    speed of 0 stays distinct from the unset 0. One region binds all three roles, so a layer or a core is one
    region; a second kind of rock needs a second grid.
  - Outputs: Divergence of the velocity (native, P; at the free surface from σyy = 0, so a surface probe sees
    the S wave through the surface's horizontal motion too), Curl (named `curl`, S; positive counterclockwise
    as drawn, the mean of the four corners around the node, the two below on the surface row) and Velocity (a
    Flow; the vertical component of the top row is the face's).
  - Ground: param `ground` replaces the ambient medium by a cut below a town (1) or the whole Earth (2), both
    in `fields/quake-ground.wgsl`, which the picture shares. Vacuum above a shaped surface has density and
    moduli 0 (Zeng et al., Geophysics 77, T1, 2012), with the means above. The town has rock, clay and sand (P
    1, 0.6 and 0.42 of the rock's, S 1, 0.47 and 0.3). The Earth follows PREM (Dziewonski and Anderson 1981)
    by radius, with a crust three times too thick. Both lose energy: a plain rate per layer and a Kelvin-Voigt
    viscosity as large as the step allows, so ripples scattered by stepped boundaries fade. That needs a time
    step below 0.97; the scenes use 0.75.
  - Role `quake`: a round object whose centre is the origin. The quake breaks 60 slices after Restart and then
    every `repeat` seconds. `sourceKind` mixes an explosion and a slip, `faultDip` tilts the fault. With
    `rupture` above 0 the slip runs along the fault instead: six uneven breaks over 1.35 s and 0.1 world units
    (times `rupture`), slower than the S wave, so the first arrivals stay those of the origin.
  - Displacement (the velocity summed, settling within 1.6 s as on a seismograph) is a further output. Two
    planes after the outputs hold the instruments: a damped oscillator per column for house, tower, tree and
    bridge, driven by the ground's acceleration there, and the record of the surface's motion. In the town
    they also keep per column the largest force on the house and the tower (ω² times the sway) and the slice
    at which something broke, all since the quake began, and the surface's motion averaged over 32 and over
    112 nodes each way.
  - Scenes (`model/quake-scenes.ts`): `grid-elastic-earthquake` (Earthquake town, 20 km a world unit, 1 by
    0.5625 on 768 nodes per unit, rock P 0.25), `grid-elastic-earth` (Inside the Earth, 800 nodes per unit,
    about 240 times real speed) and `grid-elastic-conversion` (an explosion over a stiffer half-space, on the
    Bad shelf).
  - Tests: `source/test/chip/grid-elastic.test.ts`: P and S front speeds within 1% of vp and vs (measured 0.5%
    and 0.05% at 40 and 80 cells), the surface wave at 0.920 of vs (Rayleigh 0.9194), a random state in rock
    and round a liquid core bounded over 6000 slices, a poke landing under the click, no curl inside a liquid,
    P, S and surface-wave speeds in the town, a place shaking harder and longer on soft ground than on bare
    rock and breaking more there, the tower's own rhythm, the Earth's P travel time to the far side, its
    liquid core free of shear and its motion dying out, and no curl in the conversion scene before the P wave
    meets a boundary.

- <a id="quake-fault"></a>**Earthquake fault.** The row `fault` (`runtime/fault-grid.ts`, solver in
  `fields/fault.wgsl`, picture in `runtime/field-fault.ts` with `fields/field-fault.wgsl` and the land in
  `fields/fault-land.wgsl`): two plates from above stick along a fault, bend, and slip. `model/fault.ts` holds
  the rock, the friction and how both vary along the fault.
  - Why from above: stretches of the fault lie side by side, so one sees a break run and the load move on to
    the next stretch. It is also the plane that the elastic scheme calculates; a sideways slip seen in section
    would need another one.
  - Ground: the staggered grid of [Elastic waves](#elastic-waves) on 576 by 320 cells of 250 m, P and S at 5.7
    and 3.5 km/s, with its Kelvin-Voigt loss. A plate 12 km thick rests on ground that moves on and pulls it
    along by how far it lags (the coupling of Myers, Shaw and Langer, PRL 77, 972, 1996), so only a strip
    about that wide bends. The columns form a ring; at its seam the fault creeps along without sticking, out
    of sight.
  - Fault: the shear stress on one row of corners stays under what friction holds, and what is cut off is slip
    (stress glut; Dalguer and Day, BSSA 96, 1764, 2006, found it good to a few per cent, with fronts a little
    slow and an uncertain convergence). At rest a spot holds 10 MPa and, on average, 10 more; those fall by 33
    MPa per metre of slip and are back after 3 s at rest. How much more a spot holds is fixed roughness over
    all lengths down to 1.5 km. Friction that depends on speed and age (rate and state) was tried and gave the
    same mix of sizes, with quick follow-up quakes besides, for much more work.
  - Load: that of plates which stick everywhere is known exactly, so it is one number, and the grid holds only
    what slips and waves change. When it passes 40 MPa, 30 of it go into the grid as a state at rest that the
    grid's own steps give (`faultProfile`), so 32-bit numbers do not matter: over an hour of play at 120 mm a
    year (6,028 years) the sum of the load stayed right to 0.005%, the drawn part of the movement within 10 m,
    and each twelfth of the hour had 85 to 95 quakes, 42 to 51 of them of magnitude 6 or more. Years are
    counted in whole slices.
  - Time: ten years pass a scene second. From the slice in which a fully sticking spot slips faster than 5
    cm/s until 8 s after the last one does, the years stand still and the scene shows 7 s of the quake a
    second. The clock, the load and the list of quakes are kept on the chip (`fault_clock`), since many slices
    run in a frame; the processor reads them 12 times a second.
  - Water takes off a share of the squeeze and with it of all that friction holds. It soaks in by 2% a year.
  - A click makes the ground jump ahead on one side of it and back on the other, 1.5 m/s at most over 2 km.
    Early in a cycle that breaks some km, late some tens of km. An added stress instead of a speed would have
    stayed as a spot of load after each click.
  - Picture: movement is drawn 1,000 times too far. Roads, river and fields start anew each time the plates
    have passed each other by 8 m, and the panel says so. The load is half the difference of the principal
    stresses beyond what moving friction holds, full colour at 12 MPa. Bright spots are where the fault holds
    hardest, not where it breaks next.
  - What holds: on an even fault the front runs at 0.7 to 0.87 of the S speed at moderate to high load (real
    ones at about 0.8, Heaton 1990), on the scene's rough one at 0.9 to 1 of it on average over its first long
    break, and faster than S after a hard start at high load. Slip grows with the length of the break, 0.3 m
    at 3 to 6 km and 3.4 m beyond 96 km, and flattens beyond about 48 km, as Shaw and Scholz (GRL 28,
    2995, 2001) found. A short crack slips within 10% of crack theory.
  - What does not hold: **there are far too many big quakes.** The numbers fall by the magnitude with a slope
    of 0.4 to 0.5, where Gutenberg and Richter's law has about 1. Quakes under about 3 km depend on the grid:
    with cells half as large there were half as many. The variety comes from the fixed roughness; an even
    fault breaks as a whole, nearly like a clock. Magnitudes take a break to be as deep as it is long, at most
    12 km. Nothing here predicts anything.
  - Sound: the rumble of Earthquake town, by how fast the ground moves 8 km from the fault on the left and
    right.
  - Houses and fields are drawn too large.
  - Scene (`model/fault-scene.ts`): `quake-fault`. Tests: `source/test/chip/fault-grid.test.ts` (nothing
    before a push, front speed against surface waves, slip against crack theory, uneven quakes, the shifted
    load, water).

- <a id="house-two-machines"></a>**Two ways to warm a room.** The row `machine-room`
  (`runtime/machine-room-grid.ts`): a room in section with a monoblock heat pump in the garden, which sends
  water into the floor, and a split air conditioner. Both warm or cool, one at a time, and nothing runs until
  it is clicked. Machines, water and surfaces run on the processor (`model/two-machines.ts`), the air on the
  chip (`runtime/room-air.ts`, `fields/room-air.wgsl`). `model/room-air.ts` is the same air in plain numbers,
  which the tests compare with.
  - Machines: both are the circuit of How a heat pump works, made 0.6 times as large (set). A change of season
    starts this room again, settled, so no switch-over of a four-way valve is seen here. Electricity and heat
    are what it gives; no scale is put on them.
  - Air: 146 by 77 cells of 4 cm, 20 slices a second. It rises by its warmth, and heat goes through the cells'
    sides, so none is lost. The wall unit draws in 500 m³/h and blows it out at 4 m/s, 60° down when it warms
    and 10° when it cools (set). The section is flat: swirls live longer than in a real room.
  - Surfaces give heat to the air by the formulas of Min and others (1956) and shine on each other. The floor
    is checked against Ning, Schiavon and Bauman (2015): 82 W/m² with water of 35 °C, after 66 minutes. The
    chip tells the air's warmth a few frames late, which a unit test covers with two whole seconds.
  - Time: air and machines run in real time; floor, walls and water hold a 60th of their heat, so a second
    counts as a minute for them. Six hours later runs 360 seconds in about 8 and hides the trails meanwhile.
    The walls take longer than that to come to rest.
  - Felt temperature is half the air round the body and half the surfaces. Colours and numbers are blue below
    what is wanted and amber above it.
  - Cooling water stays at 18 °C or 1.5 K above the dew point, whichever is warmer: a valve mixes water that
    comes back into colder water. The wall unit takes vapour out of the air, but the room's moisture stays as
    it is.
  - Start: the room is as it settles some hours after both machines stopped, with two minutes of air on a
    coarser grid, its heavy inner parts at 21 °C in winter and 27 °C in summer (set).
  - Picture (`runtime/field-machine-room.ts`): all that stands still is worked out once per season in 72
    parts, one a frame, and kept (`fields/machine-room-set.wgsl`): a living room by day, with the garden in
    snow or in leaf. Over it the machines are drawn in every frame, on their own small part of the picture.
    Only drawn: the plume outdoors (its warmth is the machine's), the furniture, the sunlight, which warms
    nothing, and the depth of the room; none of them stands in the way of the air or gives heat. The pipes in
    the floor are drawn larger.
  - Machines cut open (`fields/machine-cutaway.wgsl`, layout in `model/machine-cutaway.ts`): the outdoor units
    stand without their fronts, and the room's cut goes through the wall unit. The parts lie as in real ones,
    mirrored so that the compressor is on the side where the pipes leave. The cases are larger than usual for
    3 to 4 kW: 1.36 by 1.1 m in the garden, 1.2 by 0.74 m on the roof, and a wall unit 30 cm deep and 43 cm
    high (real ones are about 1.1 by 0.8, 0.8 by 0.55, and 23 by 30 cm). Pipes, valves and the space between
    fins are larger still.
    - Computed, in each of the 34 places of a machine's loop (`runtime/machine-loop.ts`): the propane's
      temperature, its share of liquid and its flow, as in How a heat pump works. The outdoor coil has a level
      run, the wall unit's a pipe, for each of the model's 14 cells. Colour is temperature, blue below the
      wanted one and amber above it, over a wider span than the air's. Liquid fills a pipe with colour, and
      gas leaves it dark; liquid stands as high as the root of its share of the room.
    - 420 parcels of one mass go with the flow, so they crowd where it is liquid and hurry where it is gas.
      They are 5 times slower than real, and fast gas is held back further: the more, the nearer it comes to
      1.6 m/s. More flow is still faster. A machine that stands is drawn grey, as the model leaves it as it
      was.
    - Also from the model: the expansion valve's opening, which pair of pipes the four-way valve joins, the
      speed of the fans and of the compressor (drawn 30 times slower), the water's warmth, and how wet the
      wall unit's coil gets. Only drawn: the shapes, the water pump's turning, the water's pace, and the
      drops.
  - Energy: the arrows are 7.5 cm wide for each kW: electricity, the heat between the machine and the outdoor
    air, and that between it and the room, each worked out on its own and none from the others. What does not
    add up warms the machine's metal and propane; one line in the panel names what the indoor coil's metal
    takes or gives back. When the wall unit cools, its arrow counts the vapour, too.
  - Clicks: a machine that stands is one large button that starts it (the air conditioner by either unit). One
    that runs has parts instead, each with a label, and stops by Switch off in its panel. Floor and outer
    walls have a label at any time.
  - Labels and Diagram: bar, °C, g/s, the gas share behind the valve and its opening are the loop's own at
    that moment; kW are the arrows'. The diagram draws the four corners of the loop into propane's dome, and
    the other machine's as it ran last. Its lines at the coils are flat, as the model has one pressure on each
    side.
  - Layers of the floor: boards and screed are tinted by their temperatures, two in all, with a smooth step
    between. The model has no temperature for the insulation and the slab, and no heat goes down. Outer walls
    have one temperature, that of the inner face, so their layers stay untinted. The water's temperature is
    the model's at both ends of its pipe; the even change between them is drawn.
  - Readings: head and feet are the air's mean over 40 cm at the armchair, 1.7 m and 0.1 m up. Air temperature
    adds the felt temperature (half the air round the whole body, half the surfaces), the boards, the outer
    wall and the glass, each one temperature for the whole surface. The panel shows the COP and how warm the
    water or the air leaves the machine, and keeps the COP of the machine that ran before, until the weather
    or the wanted temperature changes.
  - COP is the heat that the propane brings to the indoor coil, or takes there with the vapour, over all the
    electricity. Taken from what the water or the air gets, it read 7.9 instead of 4.6 while cold metal warmed
    up. In summer at 33 °C it is 3.5 to 5.2. Real units: 4.63 at 35 °C and 3.5 kW, 7.23 at 30 °C and 2.6 kW
    (Eurovent certificate of a Daikin FTXM35A); 3.90 at 35 °C, 9 kW and water of 18 °C (LG HM093HFX). Fan,
    pump and electronics take 21 W together (set), without the wall unit's own fan: 50 W more would take about
    a tenth off the COP.
  - Left out: frost on the outdoor unit, which needs the outdoor air's moisture, ice by coil cell, its hold on
    heat and air, and thawing by the four-way valve with heat from the floor's water or the room; sun, people
    and lamps as sources of heat, and a warm plume that differs from front to back.
  - Scene (`model/two-machines-scene.ts`): `house-two-machines`. Tests: `source/test/two-machines.test.ts` and
    `source/test/chip/room-air.test.ts` (the chip's air against the model's).
- <a id="solar-wind"></a>**Solar wind.** The row `magnet-gas` (`runtime/solar-wind-grid.ts`): magnetised gas
  in the plane through the sun and the poles blows against the Earth's magnet. `fields/magnet-gas.wgsl` is the
  gas alone and knows nothing of the Earth; `fields/solar-wind.wgsl` adds the magnet, what falls to the poles,
  and what the picture reads (`fields/field-solar-wind.wgsl`).
  - Step: ideal magnetohydrodynamics, one unsplit MUSCL-Hancock step with the HLLD flux (Miyoshi and Kusano,
    J. Comput. Phys. 208, 2005). The field is that of the magnet, which is given, plus the curl of A at the
    cells' corners (Gardiner and Stone, J. Comput. Phys. 205, 2005), so it has no sources, and field lines are
    the contours of A. The energy leaves the magnet's field out (Tanaka, J. Comput. Phys. 111, 1994). In
    shocks the slopes are flat and the flux is the plain HLL one, or the front shakes and leaves ripples
    behind it.
  - Units: ten Earth radii, and the density and speed of a usual wind (400 km/s), so a unit of time is 160 s.
    A usual wind comes at 6 times the speed of sound. The magnet is set so that the front stands near ten
    Earth radii. A scene second is 2 units, about 5 minutes (set).
  - Grid: 832 by 576 cells, 64 a unit, about 25 steps a frame. The speed is fixed up to 40 a frame; a slower
    machine shows a slower wind. In a storm the chip takes steps up to a fifth shorter, and the wind falls
    that far behind the clock.
  - Set besides: a storm is a wind 3 times as dense and 1.6 times as fast with its field south, for 16 units.
    Gas ends at a ball of 3 Earth radii, as in models of the real one, and field lines slip through it slowly.
    Magnetic waves run at most at 4 times the wind's speed: where the field is strong, gas is added to hold
    them to it. The picture leaves that gas out.
  - What the plane gets wrong: its magnet has no end into the picture, so its field falls as 1/r² and not
    1/r³. The front stands at the fourth root of the wind's pressure and not the sixth, so a storm pushes it
    in further than in space. Wind and field cannot slip past at the sides: the front shock stands too far
    out, a field to the north piles up before the Earth for as long as it blows (so the control ends just
    north of zero), and the tail stretches in its own time. Nothing turns, there is no upper air and no ring
    current. How fast lines part and join comes from the cells' size, not from the gas. So sizes, times and
    the strength of the lights are not those of space, and nothing here predicts anything.
  - Lights: the power that gas brings down to the ball by angle, taken over 0.6 units and on a logarithmic
    scale (`fields/northern-lights.wgsl`, set). It gives the brightness on both poles and in the window,
    softer gas more red, and light further from the pole stands higher over the snow.
  - Drawn, not calculated: the Earth's face, three times its size, as the ball is; the stars and the sun's
    glow; snow, mountains, lake and wood; the folds and rays of the northern lights. The streaks go along with
    the calculated gas. The wind left of the grid is the even wind that comes in.
  - What is left: fine specks where the fields join at the nose. They do not go away with 64 cells a unit
    instead of 32. The gas between ball and front is lumpy and is drawn calmly near the ball. Beyond 3.5 units
    above and below, the open edges bend the front shock, so the picture ends before.
  - What holds: Brio and Wu's shock tube; gas and energy kept in a blast, which is the same on both sides of
    the field; the nose of the front within 1.2 cells of the exact one (Hurley, 1961) in a usual wind, before
    half the magnet and in a storm, which presses 7.7 times as hard. With the field south, lines part before
    and behind the Earth and blobs leave down the tail.
  - Scene (`model/solar-wind-scene.ts`): `solar-wind`. The hand on the Earth turns its magnet. Tests:
    `source/test/solar-wind-scene.test.ts` (the window clear of card, panels and Earth) and
    `source/test/chip/solar-wind-grid.test.ts` (what holds, above; nothing before the wind; more light with a
    south field and most in a storm; a turned and stronger magnet).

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
  - Scenes, 480 x 272 sites on a 16:9 extent: `spin-curie` (T = 2 from the slider alone, all spins up at the
    start), `spin-hysteresis` (T = 1.9, h from the Push slider, plus a swing with a 2π s period that is off at
    first) and `spin-kt` (XY with a temperature ramp from 0.3 at the left edge to 1.5 at the right one,
    crossing the transition at about 0.89 in the middle).
  - The magnet's chart (`runtime/magnet-gauge.ts`, `app/magnet-instrument.tsx`) draws the mean of all spins as
    it is measured, against T with a mark at 2.269 or, where a field is bound, against h. T and h are the
    params plus the medium planes at the middle node, so what the chart says is what the sweep used.
    `source/test/magnet-gauge.test.ts`: warmed from all up the mean follows Yang's exact curve within 0.05 up
    to T 2.1 and is gone at T 3; the loop is open at T 1.9 and closed at T 3.2.
  - Checked (`source/test/grid-spins.test.ts`, `source/test/chip/grid-spins.test.ts`): detailed balance of the
    acceptance on every state and site of a 4x4 lattice against exact enumeration, the CPU twin's long-run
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
  - Grid scenes use an organization-only scene ([main page](architecture.md#main-page-integration-contract)
    allows it): the grid, the medium group and the emitter group sit there as siblings, and the workspace
    names the shown output. An arithmetic group cannot hold an organization-only child, and under one the grid
    would add into the sum.
  - Each bound output becomes a bound program entry, never a root. A root would become a lattice job, a
    published output and an Auto statistics frame, and the program validator requires a request and exactly
    one job per root (`runtime/field-plan.ts`). `OrderedFieldProgram` has a `bound` list
    `{object, instruction, closure}`, one entry per object however many roles bind it, for every enabled grid
    of the scene whether or not a view shows it. Its closures join `closure`, the set that decides which
    instructions are packed.
  - The adapter's medium pass evaluates a bound entry at every grid node through a world-position library that
    `prepareFieldWgsl` (`runtime/field-wgsl.ts`) returns per bound entry beside the evaluator (`fp_bound`, on
    the same parameter words), not through `art_value`, which is the view's root. Its pipelines compile in
    planning, so a failure refuses before the GPU is written. It runs in the same command, right before pokes
    and slices, and only when there are some, so a moving or time-varying medium follows at once and a frozen
    grid costs nothing. An eight-shape medium costs about 0.5-0.6 ms per role at 2048², 0.03-0.05 ms at 512²,
    once a frame.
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
    the real adapter (HEAD's `wave_step` against the current one in one harness, same adapter, medians of 25
    alternating batches of 240 slices, µs per slice; Chromium headless and Firefox 157 headed, a GPU shared
    with other work, so noisy): Chromium 512 85.6 against 63.8 and 1024 490.7 against 334.4 (a shorter run of
    60-slice batches: 46.7 against 36.9 and 441.4 against 319.5), so a slice costs 0.68-0.79x the old one and
    the grid covers a scene second 1.82x faster again. Firefox is dispatch-bound: 512 and 1024 both sit near
    440 µs for either shader (437.5 against 439.0, 442.1 against 444.7), so its kernel cost is hidden and only
    the 1.82x fewer slices shows. An earlier kernel-only probe (`timing.log`, the r34 mirror kernel, not the
    shipped `wave_step`) is not the speed criterion.
  - To build (fx-mttmb): built-in wall materials respond to frequency inside the step, so walls react to
    whatever wave reaches them (mixed bands, pulses, chirps) with no frequency read. Each carries one Debye
    pole (strength Δε, relaxation time τ) plus a constant conductivity, fitted offline to its ITU-R P.2040-3
    law over 2.4-7.1 GHz (within 0.3 dB of through-wall loss). The polarization P obeys τ·P_t + P = Δε·u,
    updated semi-implicitly (trapezoidal, since τ is about 2 slices), and adds −P_tt/ε∞ to the step: two more
    buffers per node. Inside the 4-4 step it stays bounded and within 1.2 dB at 12 cells per wavelength.
    Custom keeps a typed index and loss with no pole.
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
    one-cell wall, an L corner and a diagonal staircase show no growth (`source/test/chip/grid-wave.test.ts`).
  - Initial roles use the same binding but are read only at restart. Any solver may declare one: Barkley's
    broken front, Gray–Scott seeds and SmoothLife's start, which its scenes seed.
  - An input that depends on an enabled grid's output is rejected at compile. For its own grid that would be a
    same-time cycle; for another grid it would read a frame-old field. It stays a compile check because
    enabling decides it: a disabled grid inside a medium group feeds nothing. Compile covers every enabled
    grid of the scene, shown or not, so such a binding refuses commands that would use it.
  - A grid's inputs bind fields in the scene, validated on edit and load by `validateGridBindings`. A painted
    scalar field can provide a medium through the same binding. The Wave Paint preset demonstrates a live
    Walls input. See [Paint in one scene](architecture.md#paint-in-one-scene).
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
  - **Repeat (fx-0m7hp, ruling fx-lvbqy).** A pulse, burst or chirp has a Repeat in scene seconds (saved only
    when above 0; absent or 0 sends it once, as before): the signal is the sum of its pulses at start +
    n·Repeat, so Pulse, burst and chirp keeps sending after the first passes. Repeat must be at least the
    signal length, so pulses never overlap. The grid drive and the exact view read that one signal: the host
    folds the clock into the current pulse and the shader folds again where a frame's slices cross the next
    start (`emitter_pulse_time`); the exact view sums each pulse's time integral over the pulses whose front
    has reached the point and whose wake is still above the f32 error (the wake cutoff, below). An emitter
    joining mid-pulse (an edit, or an enabled one) waits for the next pulse, so no pulse plays partly.
  - The open-space speed c0 is a constant of the wave model, so the exact view (k = ω/c0) and the grid cannot
    disagree. Scenes slow waves through the index input, for example with a background index. c0 is 0.25 world
    units per scene second: a wave crosses a unit view in 4 s at Speed 1, and a 512 grid comes close to Speed
    100 under the 2 s cap (lead's choice from fx-0ll step 2; 0.5 reaches only 50-70× at 512, 0.125 is
    sluggish).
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
    exact view's hand-over seam (point source against point source). Grid-to-exact agreement is bounded
    instead by the diagonal phase error, the band's reflection and the footprint gain.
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
      Each emitter drives at most two versions; the record buffer is sized to the versions in force and grows
      with them (fx-4ig87), so no emitter or fade is cut. The lock-in reference follows the versions driving
      now (lead's choices, fx-0ll step 8 reviews 1-2).
    - A transient edited or removed while it plays fades out mid-play without waiting, since a chirp can
      outlast one ramp; that leaves 0.3-1.7% of its playing peak as a net impulse (lead's choice, review 2).
    - A steady emitter's join fade-in starts no earlier than the end of its own switch-on (after a Restart,
      the next whole carrier period), so the two ramps never multiply; a join within one ramp of the emitter's
      start costs up to one ramp of silence (fx-ifegk).
    - Storage: the wave row's step pass binds 7 of the 8 default storage buffers per stage (three levels, the
      medium, the mean square, the status word, the emitter records), with the pokes, params and slice index
      in uniforms; every other row binds 6 (no emitter records), a particle row 8 with its two buffers. The
      wave row's output pass has its own layout with 6 (three levels, the mean square, the emitter records,
      `gridOutputs`), other rows 5, and the resample pass 8. The merged medium is three node planes in one
      binding (12 B per node), so a device at the default 128 MiB binding limit takes about 11.2 million state
      nodes. The published outputs bind first: 16 B per node in one `gridOutputs` buffer, about 8.4 million
      published nodes across all grids at the default limits; desktops request the adapter maximum, where
      neither binds.
    - Measured (`source/test/chip/grid-wave.test.ts`): ∫u's second difference follows dt²·Re s(t)/ĝ slice by
      slice within 2e-4 of its peak through the switch-on, and so does the fade-in after Restart; after a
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
  - Each component (1 or 2) is reconstructed bicubically. Outside the extent the output is unavailable. Wave
    and quantum rows (`spline` in `gridSolverRows`) reconstruct with a prefiltered cubic B-spline (fx-84vzq,
    built in fx-pblzl). The published planes keep node values; after the output pass of every `advance`
    (`grid-webgpu.ts`) a recursive filter writes their B-spline coefficients into a second block of the grid's
    words, after the nodes (`gridOutputPlane`'s `coefficientWord`), along x from the nodes, then along y in
    place; its ends match `fp_grid_at` (half-sample mirror, or periodic for wrap). The `grid-sample`
    descriptor carries both planes, and `fp_grid` evaluates the coefficients with B-spline weights, or the
    nodes with Catmull-Rom when the Look says so. The Look setting is `gridUpscale` (Look panel, Render group,
    "Grid upscale": Smooth (B-spline), the default when absent, or Faceted (Catmull-Rom)); it is per view,
    read by that view's art fragment alone (`fp_faceted`, set from the view uniform's bit 17), so probes,
    queries, particles and the other passes read the B-spline. The spline passes through the node values, and
    a plane's nodes are `(c[i-1] + 4c[i] + c[i+1])/6` per axis (`test/fixtures/spline-nodes.ts`). Open-water
    slope error 0.6% vs 3.6% at 6 cells per wavelength, both about 10% next to a wall; the B-spline's ringing
    sits inside the wall, which the mask covers. Other grids keep Catmull-Rom on node values and ignore the
    setting. The spline's tails reach a few z^distance (z = 0.268) past a wall or source, and a runaway value
    spreads along its row and column until the halt lands.
  - A solver with a mask role (the row's `mask`, the wave's walls) makes that input an operand, evaluated per
    pixel and mapped by its role's mapping, under the branch and cycle rules of Medium and initial inputs. Its
    margin is the mapped input minus a reference. For walls (wave, fluid, quantum) the reference is the role's
    level. A row may instead name one of its own published scalar planes as its mask source: shallow water
    publishes Depth (a named output) and masks where depth is below a fixed internal threshold of 1e-3 (not
    the Depth margin param; `wet` on the row), so dry land reads as no value with an antialiased, moving shore
    (fx-52ike, built in fx-hsiwm: the descriptor carries the Depth plane's word and the threshold, and
    `fp_dry` in `fp_grid`'s reader turns depth below it into the margin). The margin is applied after
    reconstruction, so cubic overshoot never smears a wall or a shore.
  - `grid-sample` returns the margin beside its value, separate from `valid`: a masked pixel stays valid, so
    art's slope and coverage still run there. `FpValue` (`runtime/field-wgsl.ts`) and `ArtValue`
    (`fields/field-art.wgsl`) carry it; a value combined from several operands takes the largest margin, as
    `valid` combines with `&`. Art turns the margin into coverage by the slope distance estimate field
    contours already use (`dpdxFine`, `dpdyFine`) and mixes by it toward a slate solid with a lit rim
    (`art_wall`), or toward the Look's no-value background where the mask is dry water. Compute readers
    (probes, queries, particles), which have no derivatives, treat a positive margin as no value where they
    write their results.
  - A grid output's descriptor says `evaluation: 'sampled'`. The reconstruction lives inside `grid-sample`;
    the published lattice is the view's analysis lattice, reconstructed `component-bilinear` like any other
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
  - Measured (lead's choices, fx-0ll step 7): a carrier at 12 cells per wavelength sends back 9e-6 of its
    energy at normal incidence from 1.5 wavelengths of band, 1.6e-4 at 30° and 5e-4 at 45° (about 2% in
    amplitude), against 2e-3 to 7e-3 at 1 wavelength and 6e-2 to 9e-2 at 0.5. So 1.5 holds as the default; 2
    cuts the worst case to 3e-5 for a third more band cells. The drop factor 8 is the smallest round one at
    which a drop's echo (about 2e-6) stays below that normal-incidence carrier's; 2π·σ sends back up to
    1.4e-5. At the default drop width the band adds 54% to a grid's nodes; at the largest drop width (0.2) a
    unit extent's band holds 34× its nodes, which is allowed up to the device's limits (about 3.95 GB at size
    2048, about 5.3 GB while changing width; an allocation that fails refuses the change and the old grid
    keeps running, fx-fttue, fx-095bc).
  - A band-width change (an emitter, frequency or drop-width edit, or the setting) resizes the cells outside
    the extent and resamples the running state in place as Expand does, never a restart. A wave grid keeps
    what is in the band, and only new nodes start at rest.
  - Drops, stirring, wipes and packet launches go through one session command,
    `grid-input {id, restart?, pokes, event?}` (`FieldSession.gridInput`), on the FIFO chain. It applies
    before the next slices, adds no history and draws even while paused. Each solver's poke entry gives it
    meaning; a poke may carry a stir velocity, which the fluid, the two liquids, both water solvers and Lenia
    read. An `event` is a name its adapter knows (`trigger`), sent by a button of the scene card. A grid that
    `waits` gets no seconds until the user sets the scene off (`going` in the session): by
    `restartTime('start')` from its button, by a poke or `start` here, or by letting go of what the grid
    moves. `restartTime('keep')`, for settings that restart, and a loop leave it going; Replay (`'wait'`) does
    not. For this the session needs nothing from the solver. The runtime-only Touch tool (fx-kut9s) uses
    primary clicks and taps on directly shown Wave values, Water Surface/Depth, Crystal atoms, Cahn–Hilliard
    Composition and Lenia Occupancy. Enter on a focused eligible pane acts at its visible center. It adds no
    source or history entry. A queued poke is discarded if its document or pane output has changed, and points
    outside the physical grid are refused. Cursor sources and fluid stirring remain separate interactions.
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
    new strip, the band except where only its width changes) it starts at rest, and a frame move is an exact
    whole-cell copy. The second level is rescaled to the new slice (Fixed slices above). Medium buffers are
    reallocated empty and the next medium pass refills them. The device limits for the new nodes are checked
    in planning (`checkGridLimits`), so a refused edit leaves the grid running.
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
    - Sound in open air (`grid-sound-open-air`): a Ricker pulse with a 686 Hz peak in homogeneous 2D air on
      the signed Wave output, sent again every 6 scene seconds (3 on the clock at the scene's Speed 2), as
      soon as the last one ends. The [microphone](#microphone) starts 0.5 m from the speaker, so pressure
      disturbances take about 1.46 ms (2 scene seconds) to travel that distance, one second on the clock.
      Pitch keeps the pause between the pulses in periods. Pause and Restart time to place the Point Probe and
      its recording before the pulse. Readings are relative pressure, and the open band absorbs outgoing
      waves.
    - Two speakers in open air (`grid-sound-two-speakers`): two steady 686 Hz drives start in phase in
      homogeneous 2D air, 0.5 m apart. The microphone starts equally far from both. Reverse Right speaker's
      Amplitude real in Objects and restart to see the center line go quiet while pressure remains away from
      it. The same fixed color range shows relative mean-square pressure for both runs.
    - Double slit in a wall (`grid-double-slit`): a union of three metal boxes bound as walls at level 0 (a
      wall is the boxes' inside), with two slits a wavelength wide and four apart. Like the glass lens, the
      slits, paint, fibre and lensing scenes fill the picture with an `open-space` grid of 1.95 × 1.08.
    - The light circuits (prisms, crystals, rings, coupler, adders, Mach–Zehnder) and the whispering gallery
      fill it too, each with a grid in the shape of the window, wider on the left where the card lies. Their
      glass is drawn as a body and their light as waves with fixed colours, dark where there is none; a ring
      shows its mean light instead, because its waves would flicker at 12 times the speed. The peaks of these
      colours are set by eye from a CPU simulation. `light-circuit-framing.test.ts` checks in a 1440 × 900 and
      a 2560 × 1440 window that the working part of a circuit lies beside the controls and that its names
      show; the half-adder's guides end slightly under the tool rail, and only the Mach–Zehnder is held to the
      real height of the bars above and below; in a window narrower than about 3:2 the exits run out of the
      picture.
    - Glass lens (`grid-glass-lens`): an Intersection of two circles bound as index. Index has no scale, so
      the group's gain 7 lifts the shape depth (peak 0.12) to an index of about 1.8 at the centre: a group's
      gain reaches a bound input through its reducer (fx-rm0ag R2, confirmed by the focus in
      `source/test/chip/grid-scenes.test.ts`, about 7 times the open front's mean-square strength). Its front
      has 29 emitters, so that both ends lie outside the picture.
    - Whispering gallery (`grid-whispering-gallery`): a circular Shape Cut wall pins the scalar TM field
      around a cavity of radius 0.35 world units. A near-rim source sends one 32-cycle Hann burst at
      `c₀ j₁₂,₁/(2πR)` ≈ 1.89829 scene Hz, using the first positive zero of `J₁₂` for the circular Dirichlet
      mode ([NIST DLMF 10.21](https://dlmf.nist.gov/10.21)). Its 128 nodes per world unit resolve about 17
      cells per carrier wavelength. After the burst, native samples at four times gave 12.6× larger
      mean-square wave at radius 0.29 than at 0.16, and angular order 12 held 96.9% of the sampled rim power
      in Chromium and Firefox. The scene opens playing the signed Wave on Berlin. An added Mean-square
      strength view shows the standing pattern, and Restart time replays the burst.
    - Glass fibre bend (`grid-fibre`): a painted constant-index channel (`source/model/wave-shapes.ts`) is
      both the wave grid's index and the outline in its Look. Light in the shape the fibre carries comes in
      from outside the picture and runs all the time; the Bend slider paints the channel again for a bend
      radius from 0.055 to 0.25 and reads the radius back from the painting. Of the settled light on a cut
      behind the bend, over 80% is in the glass at the gentle end and under 50% at the tight end
      (`source/test/chip/fibre-scenes.test.ts`); this is a scalar mean-square comparison, not optical flux.
    - Prism tunneling (`grid-prism-gap-narrow`, `grid-prism-gap-wide`): two matched index-1.5 prisms face
      across a 10- or 40-cell air gap at 320 nodes per world unit. A six-cycle burst meets the first face at
      55°, above the critical angle, and more of the pulse reaches the second prism across the narrow gap.
      Both presets use the same source, layout and fixed colours. A second row of emitters behind the first
      cancels the pulse that would run backwards. Restart time replays the pulse.
    - Gravitational lensing (fx-oh7ph, fx-1dnvo, `grid-lensing`, `createGridScene`): the Mass well source
      (size 0.25, softness 1, at x 0.3) in a group of gain -3 bound as index, so the negative well reads as
      n - 1 about 0.06 / d and the plane front bends into a focal line behind the mass (x about 0.5 to 0.7,
      about 13 times the open front's mean-square strength, a dark shadow behind it, bands either side; tuned
      by look in Chromium and headed Firefox, fx-z9mxe; `grid-scenes.test.ts`). A negative group gain reaches
      Index like the glass lens's positive one. The plane front is a distant source, so dragging the mass only
      shifts the focal line and bands. A 2D field slice shows a focus and caustics (fx-yl24e).
    - Lensing a point source (fx-1dnvo, `grid-lensing-point`, `createGridScene`): one steady emitter at x 0.1
      in front of a lighter well (gain -2, at x 0.4) on the line through the source. The focus behind the mass
      follows it, so moving the mass off the line reshapes the caustic and a probe behind it (try-this: press
      P) reads the brightening as the mass is dragged across the line (probe at x 0.85: about 0.06 on the
      line, 0.018 at 0.05 off, 0.012 at 0.1 off, `grid-scenes.test.ts`). The colour range is fixed so the
      source's near field does not hide the focus. Rays follow with the ray view (fx-cc6pj). The three lensing
      scenes show the moving wave, draw each mass as a black disc in a faint ring (`dark-body`), and say in
      their hint that denser glass stands in for gravity.
    - One slit to many (`grid-slit-row`): a wall with 1 to 10 slits a wavelength (0.025) wide and d = 4
      wavelengths apart. The Slits slider only moves the wall's pieces and switches the spare ones off, so the
      row stays centred (`slitRowPieces` in `source/model/wave-shapes.ts`). 63 emitters 0.72 wavelength apart
      (no side lobes) make the front, a loss region behind them swallows what goes the other way, and the view
      shows the mean-square strength at 352 nodes per unit (9 cells per wavelength). With many slits their
      image repeats one Talbot length 2d²/λ = 32 wavelengths behind the wall and is half a period over at half
      of it (`grid-scenes.test.ts`). With eight slits and waves of 0.04 (d = 2.5λ) the first orders leave at
      ±asin(λ/d) = ±23.58°: `diffraction-grating.test.ts` reads the native complex lock-in amplitude on two
      cuts, subtracts the same-source no-wall control and checks the peaks of the angular spectrum against the
      finite grating's first-null lobes. The picture is the near field, not a far-field screen.
    - Thin film (`grid-thin-film-bare`, `grid-thin-film-coated`) shows the reflection fringes on the source
      side of bare glass and their suppression by a quarter-wave coating. Both Scaled Wave scenes use the same
      tapered steady aperture and fixed mean-square color range. The vacuum wavelength is 0.1 world units on a
      320 grid, so the index-√1.5 film has a physical width of 0.020412 units and occupies seven solver nodes.
      The authored Index samples are aligned to the solver lattice and the index-1.5 substrate continues
      through the open absorbing band. The desktop and numerical browser checks open both presets and compare
      matched upstream lock-in phasors with an unbound Index control. The reflected power with coating must
      stay below 25% of bare at both fixed observation times (`source/test/chip/thin-film.test.ts`, the picker
      in `source/test/browser/thin-film-scenes.test.ts`).
    - Mach–Zehnder (`grid-mach-zehnder`) uses a steady, single-frequency scalar Wave in Scaled units. Its two
      45° dielectric plates have index 1.84 and seven diagonal solver rows. Two matching hard mirrors route
      equal arms into the second plate. The source has eleven half-wavelength-spaced elements and a 32-cell
      vacuum wavelength on a 320-node-per-unit grid. Drag the marked index-1.5 plate up into the lower beam in
      Edit. Its one-wavelength thickness adds about half a wavelength of optical path, trading the bright
      right exit for the upper one. The picture shows the swinging wave, while the view's lock-in subject
      supplies complex amplitude. Tests check native Index and matched directional port powers
      (`source/test/chip/mach-zehnder-power.test.ts`) and the live move without restarting
      (`source/test/browser/mach-zehnder-scenes.test.ts`).
    - Mach–Zehnder · Phase switch (`grid-mach-zehnder-phase-switch`) uses two matched coherent launches with
      the phase plate already in the lower arm. One wavelength of index-1.25 material adds about a quarter
      wavelength of optical path. The button Flip the lower beam turns its phase by 180° while the plate and
      both input strengths stay fixed. Unflipped, the upper exit is bright; flipped, the right one. Let the
      wave reach the exits after each change. One Undo restores all eleven south emitter coefficients, and the
      ordinary recipe saves their accepted phase. The browser exercises normal Browse, the Scene Overview and
      the live phase change.
    - Ring resonator · Drop and · Through (`grid-optical-ring-drop`, `grid-optical-ring-through`): open the
      same passive racetrack at 3.072 and 3.104 scene Hz. The 25 steady emitters launch from rest at the
      preset's frequency on the stock Size 320 Wave grid. Drop lights the lower-left guide after the ring
      builds up. Through leaves the upper-right guide bright. Both use the same mean-square color bounds and
      mark the launch and two exits. Restart time replays the selected frequency.
    - Photonic crystal · Pass and · Stop (`grid-photonic-crystal-pass`, `grid-photonic-crystal-stop`): both
      open the same 6×16 array of index-3 glass rods, whose outer rows run past the edges of the grid, at 12
      Wave cells per period and 72 Open padding cells. The same 25-element launch emits one 36-scene-second
      packet at about 0.333 or 0.507 scene Hz. Compare the light behind the rods. Restart time replays the
      packet from rest. Save JSON keeps the exact painted Index. The sample array exceeds the share-link size
      limit.
    - Photonic crystal · Bend (`grid-photonic-crystal-bend`): a missing row turns through 90° in the same
      index-3 rod lattice at 12 Wave cells per period. One centered emitter sends a 48-scene-second packet at
      the Stop carrier (about 0.507 scene Hz), and the missing rods guide it to the exit above. The native
      comparison measures about 98% of the matched straight guide’s net energy at the turn’s output. Restart
      time replays the packet. Save JSON preserves the exact painted Index.
    - Reaction-diffusion scenes (fx-qrdw9, `createReactionScene`): the grid and its medium or initial groups
      as siblings under an organization-only scene, the view on the grid's value, on a 256 grid. Heat round an
      insulator (`grid-heat-insulator`): two box strips bound as conductivity (gain −1000, so any depth inside
      reaches k = 0, largest 1), a hot cone bound as the initial temperature. Spiral from a broken front
      (`grid-barkley-spiral`): the excited strip and the recovery strip beside it, along the upper half only.
      Gray-Scott coral (`grid-gray-scott-coral`): three seed circles, feed 10.9 and kill 12.4 (Pearson's coral
      growth), wrap edges. A shape's depth is negative outside it, so initial roles clamp it.
    - Fluid scenes (fx-dom92, `createFluidScene`): the grid and its obstacle and dye-source groups as siblings
      under an organization-only scene. Room with an air conditioner (`grid-fluid-room`): a closed 16:9 box at
      360 nodes per unit, its dye the temperature. The air conditioner is a vent, the radiator a dye source
      and the window a leak toward outside; each bound shape is the body the `furnished-room` skin draws and a
      drag takes. The view is on the velocity, for the ribbons, under the temperature's colour with fixed
      −1..1 bounds. The skin and the Overview dials read that as 8 to 36 °C with 22 °C at 0 (`roomCelsius`).
      The scene's point probe is the upper of two sensors at an armchair that read the air at 0.1 and 1.1 m
      (`runtime/room-gauge.ts`), evened over 2 s. The radiator and the air conditioner are 3 times as strong
      as real ones, so that the temperature visibly moves (`roomHaste`). The unit's m³/h and kW are summed
      over its outlet for a room 4 m deep and divided by that 3, so they are a real unit's; the kW compare the
      air it blows with the air right behind its outlet. The set speed holds only roughly, since the air's
      pressure answers the vent. The furniture, the garden, the pipes and the radiator's plates are only
      drawn. Flow past a cylinder (`grid-fluid-cylinder`): open edges at inflow 2, a circle 0.14 across bound
      as obstacles at level 0, five dye bars upstream bound as the dye source (scale 200), the view on the
      velocity with ribbons (the dye is the grid's other output). Campfire (`grid-fluid-campfire`): open air
      whose dye is the heat, its lift that of flames 900 K above the evening air. The dye source is a union of
      three logs, each a union of its wood, which burns weakly, and uneven heaps of embers on top, which burn
      hard and wander: every heap sends up a tongue of its own, where an even bed draws them into one. A drag
      takes a log with its embers. A leak over all the air pulls the dye below 0, which ends the flames in
      tips; its rate sets how tall they get. Its dials (Fuel, Updraft, Cooling) show on a Fluid with leaks and
      no vents. The `campfire` appearance draws the dye as flames in its picture, with bloom. Smoke splitter
      (`grid-fluid-splitter`): a 512 grid at inflow 1.2 with open edges and dye fade 0.9; a forked channel and
      one movable gate send the smoke through either outlet. The smoke starts behind a small post, whose wake
      rolls it into curls. The view draws the dye as smoke between solid walls. Heater in a box
      (`grid-fluid-heater`): a closed box seen side-on with a heater strip on the floor, Buoyancy 3 and Dye
      fade 0.4, the view on the dye.
    - Airing a house (`house-airing`, `model/house-scene.ts`): a house in section on a House air grid, 320
      nodes to 10 m, in true time at real speeds. The solver `house` (`runtime/grid-solvers/house.ts`,
      `fields/grid-house.wgsl`) is the fluid's own passes and two more that carry stale air and vapour with
      the flow; other fluid scenes do not pay for them. It publishes the temperature in °C and the stale
      share. Air outdoors, where the `indoors` role is not, takes the outside temperature and turns fresh; air
      indoors goes back to 20 °C, as walls and radiators would bring it. The walls are 8 cells thick on whole
      blocks, or the coarse pressure correction would push air through them. Two slots 3.5 m apart at 20 K
      move what the stack rule 0.6·A·√(2gH·ΔT/T)/√2 says within 10 % (`test/chip/grid-house.test.ts`). In a
      flat picture an opening is a slot as deep as the house, so the house airs several times faster than a
      real one; the wind reaches the house at little more than half its set speed. The stove stands in the
      kitchen, and its pipe leaves the house under the window's sill to a chimney a metre from the wall: in
      section a chimney in the house or on its wall would shut that side's windows off. Air changes count what
      comes in by the windows and, on balance, down the flue; the arrows' m³/h are the same sums, in and out,
      for a house 4 m deep. The kelvins shown are the mean of the four rooms less the outside temperature. The
      furniture, the attic, the garden and its snow are only drawn. The scene's buttons are starting values
      for one house (`SceneStart` in `model/scene-play.ts`), not scenes of their own. The last start has a
      ventilation unit with heat recovery (`model/house-unit.ts`): openings in living room and bedroom give as
      much air as kitchen and bath lose, and two over the roof likewise, by a source in the divergence
      (`house_ports`). The supply is outside + share · (extract − outside), the extract's mean read from the
      grid and share = NTU/(1 + NTU), as in counterflow of equal streams: 87 % at 120 m³/h with plates of 270
      W/K. The exhaust is colder by as much. For m³/h and air changes the house is taken as 4 m deep. The
      unit's air moves 20 times as fast as that, since a real one renews a house in hours; the W and the air
      changes shown are the true ones. The ducts are only drawn, and moisture, frost and the fan's own heat
      are left out. Humidity (`model/humidity.ts`, Magnus' formula): the vapour is carried in g per kg of air
      and published as relative humidity. A click starts the shower or the pot, which steam 20 times as fast
      as real ones, warm enough to rise. Four cold faces (`houseColdFaces`: the panes and a corner of the
      bedroom's ceiling) take water from the air beside them while they are colder than its dew point and give
      it back later; it is kept in the wall's first cell, so air at rest keeps all its water, and stirred air
      loses about 2 % in 40 s. Swirls too small for the grid spread water by 0.003 m²/s; without that a damp
      layer above the windows' tops never left. A face holds only so much, and what it cannot take stays in
      the air. After a long shower the cold corner needs about two minutes of airing to dry. Air may carry
      more than it can hold, shown as 100 %. Left out: water in walls and furniture, the heat that condensing
      frees, frost, and cold air falling off the panes. Mould is only a hint in words. The walls warm the air
      again within a minute, the stove burns far more than a real one, and doors end 12 cm above the floor.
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
    neighbours' caps. The reflect box's outer faces carry nothing. No advection term here. Gravity is
    `waterGravity` = 1 (a wave runs at sqrt(g·h): 0.1 deep crosses a unit tank in about 3 s).
  - The ground role maps its input to a bed height scale · (input − level), floored at −deepest (mapping
    params Level, Scale, Deepest); the plane stores bed + deepest so an unbound or valueless node is the flat
    bed at −deepest. Params: Sea level (the initial water, in the ground's datum), Depth margin and Drop
    width. The slice is the time step (default 0.8) of 1/√2 · h / sqrt(g·H), H the sea over the deepest bed
    plus the margin, with a rotation-angle limit for rotating water. Edges reflect or wrap. Outputs are
    Surface in the ground datum, Depth, Velocity, Foam and Wet ground. Dry land has no value.
  - The sea slice replaces the plain one when a grid has open edges, Advection, Bottom drag or Dye. It adds
    momentum carried by the flow (conservative, limited upwind), implicit quadratic bed drag, and an
    artificial pressure where water piles up, which spreads a bore over a few cells instead of leaving a
    ringing tail; the jump itself keeps mass and momentum. Its slice is 0.7 of the plain one. A small
    fourth-difference damping takes away the ripples a few cells long that a steep front would leave behind
    it. Open edges stand for a wide sea at Sea level: waves leave (Flather), and Swell height, period and
    direction let in five waves around the main one. Foam appears where the surface rises as fast as a
    breaking front, drifts with the water and fades; ground the water leaves stays wet for some seconds.
  - Dragging with the Hand takes each wet face within Drop width towards the hand's velocity, at most half a
    wave's speed there (set). It changes the flux and no depth, leaves dry ground and films under 0.001 alone,
    and does not stop the drops that fall by themselves.
  - Scenes: Waves round a low island and Waves on a beach (`model/sea-scenes.ts`), and Rotating tank, where
    each drop adjusts to the rotating balance and winds up the dye. Its settings Dye and Drop every put two
    dyes in the foam's place and let drops fall by themselves until the first one by hand.
  - Dry land reads as no value (fx-hsiwm, Per-pixel walls above): the shore antialiases and follows the swash;
    probes and Auto skip it.

  - The next water scene adds constant rotation. See the
    [Rotating shallow water design](#rotating-shallow-water-design).
- **Walking skeleton (fx-0ll), one path end to end:**
  1. A wave scene loads: a grid object, a wall group and an emitter group as siblings in an organization-only
     scene root.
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
    view beside a wave grid it drives (fx-emyyq), and two shared routers whose signed wave opens beside their
    stationary settled density map (fx-9wacu); Wave patterns has a pulse, burst and chirp, two slits, a
    grating, beam steering (eight antennas half a wavelength apart whose phase rates step by 0.25 rad/s) and a
    Chladni mode (an idealized 3,5 plate mode from eight Ideal plane waves). Its signed amplitude opens on
    Berlin with levels so the oscillation reverses while the nodal lines stay fixed; add a view and Show
    Sources · density to read the stationary sand pattern. Optical vortices (Complex fields, fx-fctqv) is
    three Ideal plane waves at 120 degrees in one coherent group, viewed as phase × density with Phase
    singularities on. Without walls a slit is its own coherent emitter, as a slit narrower than the wavelength
    radiates; slits cut in a wall are the wave grid's Double slit in a wall (fx-0ll step 9).
  - Coverage: the wave grid outputs mean-square strength, 2·mean(u²), equal to |A|² under the shared
    calibration, for every waveform, and an instant lock-in amplitude from u and v (two-sample phasor, no time
    constant) at a reference setting picked from the steady emitters, default the strongest; with none the
    output holds sqrt(mean-square), so |A|² stays the mean-square strength (fx-i3f9i, fx-84eip), and a phase
    view (Phase × amplitude, phase, signed amplitude) draws no phase and says 'no steady emitter to lock onto'
    through the output's note instead of a flat zero phase (fx-bya7i); a pulse, burst or chirp, repeating or
    not, is no steady emitter, and the saved view keeps its choice until one is added. The reference is stored
    on the grid object as an emitter reference in the bound `emitters` group, saved with it, so a frequency
    edit follows the emitter; unset, gone or no longer steady, it falls back to the strongest (lead's choice,
    fx-zz3lm).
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
    kind; below 8 it reads as approximate (fx-raoqd). Exact to f32 resolution, not beyond (wake cutoff, built
    in fx-aff7k, ruling fx-pfj87): a pulse, burst or chirp skips its exact-in-time wake where a bound on it
    falls below the f32 error of the time integral (2.6e-6 of ∫|s|/(2πc0²), the pulse scene's 7e-7). The bound
    is the signal's first moments about its window centre, (|μ1|·|k'| + |μ2|·k''/2 + ν3·|k'''|/6)/(2π·c0²)
    with k = (τ² − a²)^(-1/2), a the point's softened radius over c0 and τ the time since the pulse start, so
    it depends on time and distance only (`emitterWakeLive`, mirrored by `emitter_wake_live`; the net μ0 is
    zero by construction). It cuts about 16, 10 and 18 s after the window on the pulse scene's pulse, burst
    and chirp. A point past it reads 0, and scrubbing or looping back brings the wake back; a repeating
    emitter tests each pulse, newest first. The distance table starts where the newest pulse is still live
    (`emitterTable`) and is dropped once the whole span is past it. Built (fx-p72hv, ruling fx-tp53o): a
    moving emitter's exact view reads each point's wave from where the emitter was when it sent it, so it
    shows Doppler (below).
    - The midpoint integral computes its angular span and signal ages relative to the represented arrival.
      This retains distant wavefront samples that survive time packing without changing the midpoint count or
      wake cutoff (fx-dvhsq).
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
      from 91-95 ms (lattice over its cap, per point) to about 2 ms in Chromium.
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
      (17-72 ms per 4K frame before the wake cutoff). The grid's medium pass (an emitter read inside a grid
      solver) does not take the path and reads the emitter about its current pose.
    - Above the wave speed this view cannot show a shock wave: while a stretch of a shown emitter's window
      moves at or above c0 (drift caps at 1.2 c0; orbits and throws pass it), the session's output carries a
      note that the Look row's reason line shows when the Look has no reason of its own. What the view draws
      meanwhile is fx-62abd's ruling; until it is ruled, it keeps the single-root picture and points to the
      wave grid.
    - Table nodes sit at whole multiples of the spacing in distance from the emitter.
    - Detail also sets the time integral's samples: Detail midpoint samples per shortest emitted period of the
      signal window the integral covers. That window is at most the signal's length, and for a steady emitter
      the ramp plus 2 periods before the hand-over. At r = 2, 16 meets the counts measured for 1e-3 error (48
      for a 3-cycle burst, 128 for 10 cycles, 32 for a steady emitter before the hand-over). Near the emitter
      it falls short: at r = 0.5 a 10-cycle burst needs 192 against 160, so the time error there is likely a
      little above 1e-3 (not measured), still invisible. Measured (fx-co0xb, `source/test/emitter.test.ts`,
      worst over the signal against a converged integral, at 2 and 8 shortest wavelengths): burst 1.1e-3 at
      Detail 8 and 3.4e-4 at 16, chirp 2e-4 and 5e-5, Ricker pulse 4e-10 and 1e-10.

### <a id="light-grid"></a>Light grid

White light as one wave (`fields/grid-light.wgsl`, `runtime/grid-solvers/light.ts`, constants in
`model/light.ts`). Nothing in it knows about rays or colours bending: refraction, total reflection, partial
reflection, thin-layer fringes and diffraction follow from the wave equation.

- **Glass.** (1 + E)·u_tt + P_tt = c²∇²u with a Lorentz resonance P_tt/ω0² + g·P_t/ω0 + P = D·u at 314 nm.
  Index is n at 589 nm; Dispersion is the resonance's share of n² − 1. At 1 the index runs from about 1.50
  (700 nm) to 1.88 (404 nm) for n = 1.55. That is about 17 times the spread of window glass between the
  standard blue and red lines (486 and 656 nm), so that colours part within one view; water at n = 1.333 gets
  about 14 times its own.
- **Colours.** The lamp shines twelve tones, harmonics 15 to 26 of one period (700 to 404 nm). The grid keeps
  the last 28 evenly spaced samples of u over that period. No two harmonics, nor their sums, share a bin of
  28, so the output pass's transform separates the colours exactly and turns their power into linear RGB by
  the CIE 1931 observer. All tones at equal strength are white.
- **Rays** (`model/light-rays.ts`) fades the picture to strips between pairs of traced rays: Snell with the
  wave's own index, Fresnel for a field across the picture, 25 bands of colour that meet. The trace is redone
  only when the lamp, glass or a mirror changes, on the CPU. The strips overlap about twenty deep, so they add
  up at one pixel per CSS pixel in a texture that is kept until the light or the view changes.
- **The wave under full rays** waits while something moves, then runs until it has settled and stops
  (`runtime/grid-rays.ts`). Dragging costs no wave steps, and the cursor's reading and the slider still find a
  settled wave. It keeps running when anything but its light is shown, such as the wave in slow motion.
- **Wave in slow motion** is the same twelve amplitudes put back together with a clock 14 times slower than
  the grid's. At full speed the wave moves more than its own length between frames and would only flicker.
- **Lamp.** Two source lines a fifth of a wave apart, phased to cancel backwards. The shape's direction and
  height set the beam's; Beam focus curves the wavefront.
- **Past the grid** the table is dark and its last cells dim into it. With `runOn` the picture goes on
  instead, in straight lines from where the lamp's beam passes closest to the glass: each pixel takes the
  colour where its line crosses a rectangle a twentieth of the grid's height inside the rim. No wave is
  calculated there, and the probes read none. Only White light through a prism sets it: its light fans out
  from the glass, while a wide parallel beam, as past the raindrop, would bend at the rim.
- **Loss.** The resonance is 0.4% wide, which costs violet some of its light, as in real glass near its
  absorption, and lets what a drag leaves ringing in the glass die out. Four periods after a drag 16% of the
  picture was still off without loss, 10% at 0.3% and 3% at 1%, where violet is too dim. Easing moved glass in
  over many slices made it worse than following it at once.
- **Cost of the choice.** Running each colour as its own wave would need twelve simulations; one wave with a
  resonance carries all of them, and its samples cost one write in 23 slices.

### <a id="heat-between-solids"></a>Heat between solids

Fx-2oi4t and fx-3h9j7 extend the existing Heat row. A player can move a held hot region into a cold body while
Temperature contours and Flux ribbons show the transfer. The thermostat supplies energy at its prescribed
temperature. Heat stored in the body stays in the grid's parent frame when the thermostat moves away. **Heat
between solids** opens on a movable flat hot block and a cold, higher-capacity slab. The first pane shows
Temperature contours and the second shows Flux ribbons. The four scene fixtures in fx-5csfr use the same
solver.

#### Thermal step

Keep Conductivity and Initial temperature. Use relative conductivity `k` and the existing diffusivity scale
`D`, so the effective conductivity in the normalized heat equation is `D·k`. Capacity `C` is relative to the
ordinary medium. The ambient coefficient `H` removes `H·(T−T_ambient)` per scene second at unit capacity.
Apply both transfers before dividing by the local capacity:

```text
T* at a held node = heldScale·v for valid v > level
T* at a free node = current temperature
T' at a held node = T*
T' at a free node = T + (dt/C)·[D/h²·Σfaces mean_harmonic(k_i,k_j)·(T*_j−T) − H·(T−T_ambient)]
dt = timeStep·Cmin / (4·D·Kmax/h² + Hmax),  h = 1/Size
```

The four face weights and the ambient weight leave a center weight of at least `1−timeStep`. Use the admitted
conductivity maximum, a positive capacity minimum in a clamp containing one, and a finite nonnegative cooling
maximum. Unbound or unavailable fields give `k=1`, `C=1`, `H=0` and a free thermostat cell. Preserve the
former heat step and its clock with no new bindings. A newly held neighbor enters the first due stencil at its
prescribed temperature. A vacated cell starts free with the heat stored there. Use flat-valued movable fields
or Paint plateaus for hot and cold baths in one scalar binding. A signed-distance value used directly
prescribes its mapped variation inside the shape.

Use one medium plane for each role. In the medium dispatch for Heat's Held role, write the raw scalar at a
valid sample and the accepted Held level at an unavailable sample. The stock invalid write of zero still
applies to every other role. With an accepted level of `−1`, a valid zero is held at zero and an unavailable
sample stores `−1` and stays free. When applying a basis with no compiled Held source, clear its plane and set
its effective level to zero together. A command with no due slices retains the applied binding and mapping,
including this cleared state, even when the authored binding changes. Restart applies its new basis
immediately. Store the admitted value directly. Positive margins lose the exterior sign for presentation and
subtracting and adding the level can erase a small valid value in Float32. Capacity stores its relative value
minus one. No extra occupancy or public output plane is needed.

#### Accepted sample and display

Use the medium's existing time convention of one sampled field for the due slices of an accepted command. The
adapter associates the held and conductivity sources and effective diffusivity with the interval between the
last two Heat levels. At the start of the first due interval under a changed basis, apply the new
fixed-temperature constraint to its held cells. The two displayed endpoint values at each such node are the
prescription for that interval. Free nodes blend their two ordinary Heat levels, including temperature carried
by cells the holder left. This defines the picture at the interval's start even with a zero display blend.
Inside the interval the same accepted coefficients serve both endpoints. A due step under the new source
advances the thermal picture. An earlier paused object edit can move the authored object marker while the
thermal picture retains its last applied basis.

Publish Temperature and the named vector Flux into the existing grid output block. Compute a face's oriented
Flux from the displayed nodal temperatures and the same accepted face coefficient as the step. For a
positive-axis face it is `D·harmonic(k_i,k_j)·(T_i−T_j)/h`. Average the two oriented faces per axis at each
node. Reflect has a zero exterior face term and Wrap uses the periodic neighbor. The vector is in world units
per scene second for relative Temperature. The normal named vector sampling, axis transform and Look serve
Flow and ribbons. Probes can read Temperature and the supported scalar readings of Flux. The Flux field is the
reconstructed nodal average of face transport.

For sharp Temperature, reconstruct the free grid normally. At an available point inside the applied thermal
footprint, evaluate the **applied** held source at that point with the same signed scalar composition,
validity, world transform and unsigned medium symmetry as the step. If it is held, return its prescribed
temperature, including zero. Outside that footprint, the point remains free until a due interval or Restart
applies it. Apply this in the shared field program's grid read so Color, isotherms, analysis and probes agree.
Flux stays available through the thermostat because it can supply heat across its faces. The existing wall
mask makes covered samples unavailable. A sampled or clipped margin raster defines a different subcell
boundary. Neither supplies this sharp reading.

The session retains just the applied Held and Conductivity input closures, their effective mapping and
placement, and any exact resident samples they read. Keep the accepted poses, time, source parameters and
validity. Keep Paint by immutable value identity. A future draw or resize uses those values without borrowing
the current writable resident input region. Reuse ordinary field-program packing and resident input addressing
for the retained closure. A retained instruction has a separate internal identity from a live instruction of
the same authored object. Share identical closure data and input regions when the applied and current basis
coincide. The Heat adapter owns the applied nodal medium and two thermal endpoints. The session plans the
matching source closure before submission using the same due-slice schedule as the adapter. The reader
consumes the completed publication. Retention lives only in the runtime and uses the existing GPU bindings.

The following commands use that ownership:

- Creation and Restart replace the basis and set all levels. Held cells start prescribed. Free cells take the
  existing Initial sample, or zero at rest. An ordinary edit to Initial takes effect at the next Restart.
- A paused edit, Undo or advance with zero due slices retains the applied source and conductivity. A free
  runtime poke with zero due slices adds its Gaussian to the shared thermal levels where the applied
  thermostat leaves them free and republishes Flux. A held node ignores the poke. This check uses the existing
  GridInput command. Heat is outside the current desktop Touch tool's allowlist. With due slices in the
  command, use the basis that starts that due interval for the poke.
- Refine or move the extent through the usual grid resampler. On a no-slice update, retain the thermal
  footprint over the remapped overlap in parent coordinates, evaluate the applied Held and Conductivity there,
  and reassert the exact constraint on the refined nodes. Newly exposed nodes fill free at zero with ordinary
  conductivity until a due interval or Restart applies the sources. A later expansion cannot revive discarded
  thermal support. Transform queries from the current grid-parent frame into the frame recorded with the
  source. This follows the same stationary-in-parent rule as the retained temperatures.
- Keep the applied basis with frozen state on disable or halt and release it on replacement, deletion or
  disposal. A resumed grid takes the next due interval's source.

The FieldSession command preflights every recoverable admission, validation and resource failure in the work
required to publish the new generation. Finish that work before any overwrite or retirement of the accepted
grid levels, resident inputs, outputs or scalar frames, including resize and Restart. The stock evaluator
prepares a program snapshot before updating grids and still looks up its pipeline, validates bound buffers and
allocates storage when called after advance. Required scalar analysis also validates and allocates after that
write. Move those checks and allocations into preflight. Queue the prepared work in the existing order and
accept the matching grid state, basis, outputs and generation together. A recoverable refusal leaves the
previous publication available to draw and read. Actual WebGPU device loss terminates the session and follows
the existing explicit recipe reset path. Exact evolved state cannot be recovered from that device. An ordinary
advance reserves its analysis buffers without an error scope, because awaiting one on every frame halved the
frame rate of the heat scenes. A failed allocation there fails the context
(architecture.md#gpu-failure-boundary); edits, Restart and laps still refuse recoverably.

#### Native check and cost

Reuse the landed Initial and insulation checks. One bounded real FieldSession run in Chromium and Firefox
moves a flat hot holder across a subcell boundary near a cold body, with Temperature and Flux live. A held
point between nodes reads the prescription and a nearby free point stays available on the correct side.
Compare both against the applied basis after the paused move, a zero-due free poke, a due slice, a fractional
blend, Refine with retained and newly exposed nodes, and Restart. Before a due slice, sample a newly exposed
point covered by the retained holder and verify its free value. Check a vacated warm point and a newly heated
neighbor. Include an unavailable region beside a valid zero prescription with a negative Held level, and check
a binding removal before and after the next due slice. Verify the real view and point reading on the same
accepted state. Exercise a recoverable evaluator or analysis preflight refusal in the same run and verify the
previous generation's basis, Temperature and Flux stay readable.

Check native Float32 against the held bar's linear profile, the insulated-tip cooled fin's analytic profile
and 100:1 series face flux. Use <2% error for the fin and interface flux and verify the maximum principle near
the combined stability limit. The fx-3h9j7 CPU preflight reproduced bar absolute error `6.47e−14`, fin
relative error `2.07e−5` and harmonic interface flux relative error `1.62e−13`. Its naive center-conductivity
gradient spikes by `25.75×`. The independent review also reproduced the stability counterexample for a bound
that omits cooling and established the no-slice and clipped-margin failures from current code. These are CPU
and source results.

The focused native test passed all five Heat cases in Chromium and Firefox. The contact scene kept its exact
published Temperature, Flux, and generation after an injected scalar-analysis reservation refusal during
Restart. The same run checked the subcell boundary, paused edits and pokes, the due interval and fractional
blend, Refine and Expand, Restart, and binding removal. A translated-grid CPU check locks the retained
footprint to the native half-cell faces.

The cost witness in fx-3h9j7 uses one two-second window per case at 1×, a 256² reflected lattice, time-step
fraction 0.9, and one Temperature pane. Main and candidate stock both use **Heat round an insulator**. The
candidate Held case adds its existing heater as a thermostat, preserving the grid clock and Look. The first
three columns after the case are scene seconds per wall second, application presentations per second, and host
update wall milliseconds.

| Engine and case          | Scene / wall | Presentations / s | Update p50 / p95 ms | Draw p50 / p95 ms | Controls readback p50 / p95 ms |
| ------------------------ | -----------: | ----------------: | ------------------: | ----------------: | -----------------------------: |
| Chromium main stock      |        1.003 |             60.17 |       0.975 / 1.335 |     0.355 / 0.560 |                 7.650 / 11.970 |
| Chromium candidate stock |        0.999 |             60.21 |       1.935 / 2.650 |     0.350 / 0.570 |                 7.160 / 12.380 |
| Chromium candidate Held  |        1.000 |             60.13 |       1.710 / 2.700 |     0.330 / 0.590 |                 6.975 / 10.185 |
| Firefox main stock       |        0.745 |              8.44 |      2.560 / 44.480 |     0.920 / 2.640 |              115.960 / 285.080 |
| Firefox candidate stock  |        1.007 |             47.79 |       4.260 / 9.940 |     0.680 / 0.940 |                17.800 / 33.680 |
| Firefox candidate Held   |        1.006 |             55.25 |       3.760 / 6.620 |     0.640 / 0.940 |                11.540 / 27.720 |

Chromium stock median Update rose by 0.960 ms while scene progress and presentation rate held steady. The same
1280 × 900 CSS viewport and reported DPR 1 gave a 1280 × 900 Chromium backing raster and a 2560 × 1800 Firefox
backing raster, matched across the three cases within each engine. Firefox main's unusually slow controls
readbacks and the large presentation difference are observations from a single window. The candidate Held
comparison includes the changed thermal evolution and contention from medium and solver work. Its draw timings
estimate composed view cost. They cannot isolate the GPU time of the pointwise Held shader branch.

The three mapped planes and two Flux words measured 1,310,720 additional bytes (1.25 MiB) at 256², excluding
old/new resize overlap. Evaluator parameter allocation was 304 bytes for main and candidate stock and 376
bytes with Held. After the same paused hot-spot move, active packed bytes were 304, 248, and 376 respectively.
The shapes here need zero Paint resident bytes. The buffer totals represent declared WebGPU sizes and exclude
CPU closure overhead and device-private allocation.

#### Two pans on the stove

`grid-heat-copper-pan` (`model/pan-scene.ts`) shows a steel and a copper pan from above over the same flame,
on one Heat grid whose values are °C. A burner holds the metal over its ring at the set temperature, a loss to
the room at 20 °C takes the rest of the heat, and nothing conducts outside the pans. Copper conducts 400 / 15
times as well as stainless steel, as in tables. The pans are 28 cm across and 2.5 mm thick, and lose 20
W/(m²·K); all of it runs 14 times faster than in a kitchen. Both metals store the same heat per volume here
(steel really takes 16% more), and the food takes none.

With loss rate `H` and diffusivity `D·k`, the steady temperature follows modified Bessel functions of
`r·sqrt(H/(D·k))`: `I0(mr)/I0(ma)` inside the ring's inner radius `a`, and `I0(mr)K1(mR) + K0(mr)I1(mR)` from
its outer radius to the rim `R`. After 20 seconds the copper pan matches these within 1% (91.5% of the
burner's warmth reaches the rim), while the steel rim is still under 40 °C and would end at 23%.

The food reads the temperature plane about ten times a scene second (`runtime/pan-gauge.ts`). Food starts at
the room's temperature and closes 63% of its gap to the metal in 3 seconds, about 40 at the pace of a kitchen.
Each place keeps the hottest it has been, because an egg does not turn raw again: the white sets from 58 to 82
°C and its rim browns from 140 °C, butter melts from 32 °C. Fresh food on the card starts it over and leaves
the pans as hot as they are; Replay and Reset cool those too. `app/stove-skin.ts` draws the stove, the pans'
rims, the food and each pan's temperatures over the field.

#### Window in winter

`grid-heat-double-glazing` (`model/window-scene.ts`) cuts a wall open at one pane (above) and two panes with
air between them (below), a room on the left and winter on the right. The still air at the glass, the glass
and the gap are the grid; everything else is drawn (`app/window-skin.ts`). Each layer conducts its width over
its real resistance: 0.13 m²·K/W for the still air of the room, 0.004 for a pane, 0.17 for the gap and 0.04
for the still air outside, where wind thins it (ISO 6946). The layers are drawn thicker or thinner than they
are, which changes no steady temperature. Temperatures in series follow the resistances: with 20 °C inside and
−10 °C outside, the room's side of the glass is at −2.4 °C behind one pane and 8.8 °C behind two. They store
little heat, so the windows settle within seconds instead of minutes. Air between panes off fills the gap with
glass.

The label reads just inside the glass (`runtime/thermometers.ts`). Below 6 °C, the dew point of a room at 20
°C and 40% of its full humidity, the glass is drawn wet; below 0 °C, frozen. The drawn dew point does not
follow the Room slider, and the real frame, radiation through the pane and moving air in the gap are left out
except as part of the resistances.

#### Chip with a fan

`grid-heat-sink-fins` (`model/chip-scene.ts`) is a chip under a tower cooler, cut open, in °C. Heat pipes
stand behind the fins and carry the heat up to them; a fan at the side blows between them. The air and the
metal share one temperature ([Air and heat](#air-and-heat)), so the fan, the number of fins and whatever
stands in a gap act on the chip only through the wind. Fins too close choke it. From 95 °C on the chip slows
itself down, to a fifth of its load at 103 °C.

The computer already runs when the scene opens: the metal starts at 67 °C, and at the default settings the
chip stays within 70 to 76 °C and has settled after 40 s. The shapes' edges lie halfway between the grid's
nodes, or a fin would hold a row of nodes more. The view follows the wind and is coloured by the temperature;
past the calculated air the drawing (`app/chip-skin.ts`) goes on in the colour of the room.

Not to scale: the metal holds 2.5 times the heat of the same volume of air instead of some 2000 times, so it
warms in seconds instead of minutes, and it conducts some 75 times as well as air instead of 8000 times. It is
a slice, not a whole cooler; the watts are set so that the default runs at about 75 °C, and the fan turns far
slower than a real one.

#### Thermal cloak

`grid-heat-thermal-cloak` (`model/cloak-scene.ts`) is a metal plate from a hot edge (80 °C) to a cold one (0
°C) with two boxes that let no heat in. The bare one bends the isotherms. The other has a ring that conducts
`k_ring = k_plate · (c² + b²) / (c² − b²)`, with `b` and `c` its inner and outer radii, which makes up for the
box, so outside the ring they stay straight. This is the ideal-insulator case from
[Han et al., _Experimental Demonstration of a Bilayer Thermal Cloak_](https://journals.aps.org/prl/abstract/10.1103/PhysRevLett.112.054302).
It is exact for one box in a wide plate with an even flow; near an edge or the other box it is approximate.
The plate starts at 20 °C and the lines form within seconds. The hand moves a box together with its ring
(`whole` in the catalogue).

### Seeing warm air

`grid-fluid-schlieren` (`model/schlieren-scene.ts`) is a schlieren table: a candle, a hand, a hair dryer or a
cold glass in front of a big mirror, on the air solver as it is. The grid's value is the warmth above the room
as a share of the room's absolute temperature: 1 is about 590 K, the most the solver holds. At constant
pressure the refractive index less one goes as one over the absolute temperature (Gladstone-Dale), and light
bends toward the denser, cooler side by the index's slope.

The Field's Schlieren drawing (`art_schlieren` in `field-art.wgsl`) shows that slope. A knife edge cuts a
share of the undisturbed light (Light cut off) and all that bends toward it; its brightness is that rest plus
the slope across the edge. Upright, it lights the left of a warm column and shades the right; level, the
column's straight middle vanishes. Colours put a wheel in the light instead: the hue is the way the light
bends, the strength of the colour how far. With nothing in the light the mirror is plain. The Show button
Schlieren offers the drawing in every air scene with buoyancy.

Its strength is the share of the absolute temperature that a value of 1 stands for. In the furnished room that
is 14 °C in 295 K, 0.047; the button sets 0.075 there, about one and a half times the real contrast. Over the
campfire the picture fades out into the dark (`openAir` in the view request).

The air moves 4 times slower than real, so that it can be followed.

Exaggerated or left out: a flame is far hotter than 590 K; the hand's and the glass's temperatures (0.14 and
−0.12, about 40 and −35 °C off the room instead of 13 and −15), how strongly the light bends, and the depth of
a real plume along the light. The things do not block the air. Picking another thing starts the air at rest.

In every air grid a thing the hand drags goes its way evenly over the slices of the next frame, a new place
every two cells (`sweeps` in `runtime/grid-webgpu.ts`), so a fast drag leaves no ribs. More than 0.2 in one
frame counts as a jump, such as an Undo.

### Rotating shallow water design

**Rotating tank** (fx-9bk11) is one round tank, 1.04 across and 0.10 deep, on 384 nodes per unit, seen by a
camera that turns with it. The wall is a bed that climbs to the waterline within four cells. Real water draws
it with a metal rim and a light that runs round against the spin, as the room outside would. The water starts
in stripes of two dyes. A drop 0.04 high falls at once and then every 2.5 seconds, raised water and scooped
water in turn, until the first drop by hand; Replay starts them again. Drops never lift the water above twice
the Depth margin, and over 40 seconds the tank finds back to its level. With Spin at 5 the waves leave and
most of the drop stays as a mound that the water circles (geostrophic balance, Rossby radius 0.063), which
winds the dye into a spiral; with Spin at 0 the drop flattens and the waves slosh. Positive rotation turns the
tank clockwise on screen and gives counterclockwise flow around the raised surface.

The signed Coriolis frequency `f0` is in radians per scene second (zero by default, 5 in Rotating tank).
Velocity is reconstructed from each cell's adjacent signed face fluxes divided by its depth and interpolated
between the two displayed states. The wet mask samples the scalar Depth plane at its own stride, including in
the Velocity view. Recipes are current-shape only. Older shallow-water recipes missing `f0` are refused. Other
grid parameter shapes are unchanged.

#### Coriolis operator

On the C-grid, each face couples to four orthogonal faces. The bounded approximation approved in fx-860fg uses
coupled midpoint corrections, retaining the weighted, centred Coriolis intent of fx-9hsmu. The energy
criterion applies with depth held and pressure and the limiter disabled.

Keep the original pressure kick and donor-cell outflow cap. In the rotating path freeze depth during its
momentum step. Give each interior wet/wet face a positive reference depth `H` from its two adjacent depths,
using their arithmetic mean. Store signed flux `q` in the same face as today. In normalized variables
`q / sqrt(H)`, couple each X/Y pair with equal and opposite coefficients `f0 / 4`. Multiplying back gives the
factor `sqrt(Hout / Hin)` on the neighbouring flux, so every pair does zero net work in the frozen-depth
kinetic norm `sum(qx² / Hx + qy² / Hy)`. Omit pairs at closed faces or whenever either face lacks two wet
cells. Pressure and the shared limiter still handle wetting and drying. Do not renormalize the remaining
couplings at a boundary.

With pressure tendency `P`, Coriolis operator `A`, and step `dt`, compute `R = P + A q`. Fold `B = dt A / 2`
into three local corrections `R1 = R + B R`, `R2 = R + B R1`, and `R3 = R + B R2`. The provisional flux is
`q + dt R3`. Combining the terms in the residual preserves explicit discrete pressure–Coriolis equilibrium
when `R = 0`. Use the normal outflow limiter and signed divergence on the provisional flux to finish the step.
This approximates midpoint for the momentum update with held depths and pressure. The full shallow-water step
continues to include the existing non-energy-conserving limiter.

Use `|f0| dt ≤ 1/32` and retain the gravity-wave CFL bound. Apply the authored Time step fraction to both
bounds so it continues to lower the slice duration in either regime. The normalized matrix is skew-symmetric
with at most four symmetric-magnitude links per row or column, so `||A||₂ ≤ |f0|`. The normalized residual of
the midpoint solve satisfies `||(I − B)R3 − R||₂ ≤ (1/64)^4 ||R||₂` (about `6e−8 ||R||₂` in exact arithmetic).
For a rotation-only mode with `s = dt ω`, the squared gain is `1 − s⁶/16 + s⁸/64`. At the cap, truncation
alone changes energy by at most `5.83e−8` in 1000 slices. GPU arithmetic adds rounding. The gate is a measured
relative kinetic-energy drift below `1e−6` for the constant-rotation fixtures, not a claim of exact neutrality
or of conservation through pressure, time-varying depth, or the wet/dry limiter. The weighted operator follows
the energy principle of
[Espelid, Berntsen and Barthel (2000)](https://doi.org/10.1002/1097-0207%2820001230%2949%3A12%3C1521%3A%3AAID-NME9%3E3.0.CO%3B2-F)
adapted to NabLab's stored fluxes.

#### Dispatch and verification

At zero rotation the solver dispatches only its original shallow-water step (or the two sea passes). In
rotation there are five dispatches per slice (residual, two stored corrections, provisional flux with the
third correction, and the capped depth update). The last pass reads provisional flux from separate storage,
since neighbouring invocations share face reads. The previous level remains available for interpolation. The
per-grid accumulator allocates 24 additional bytes per state node (12 of them for foam and wet ground), and
Velocity, Foam and Wet ground add 16 bytes per published node, even at zero rotation.

The two queued GPU fixtures each held depth over 1,000 slices at `|f0| dt = 1/32`. The relative kinetic-energy
drift was `8.53e−7` for uniform flow and `3.60e−7` with mixed modes in both Chromium and Firefox on the
development machine. The inertial period error was `0.00814%`. The rotating solver kept still water over
uneven wet and dry ground. In the drop comparison, reversing the rotation reversed the ring flow at four scene
seconds, while zero rotation dispersed the bump.

The mounted picker, Touch, velocity and Restart checks passed in both desktop browsers. With both panes and
ribbons visible at a 1280 × 900 desktop viewport, scene time advanced at 1.002× in Chromium and 1.000× in
Firefox, with drawn cadence of 60 and 80 FPS (approximately 16.7 and 12.4 ms between frames). The
zero-rotation step and its Surface and Depth outputs matched the prior GPU shader bit for bit after 96 slices
on a disturbed, partly dry tank in both browsers.

The latitude gradient, draining tank, Rossby waves, and cyclone remain in fx-61f1i. Review the boundary rules
for a linear latitude gradient before offering it with wrapped edges.

### Directional coupler

One input lights a pair of waveguides on the Size 320 Wave grid. Short and Long set the close-section length
to 0.628 and 0.730 world units. The guide and launch profile share the half-adder geometry. Changing length
edits the existing painted index, preserves playback time, and adds one Undo step. The recipe saves the
resulting paint and restores the selected length when reopened. Editing the guide by hand disables the stock
length buttons until its paint matches one of the two settings again.

Upper exit and Lower exit show the share of the two paired native mean-square aperture integrals. They are
live relative detector signals. Shares remain hidden until a capture matches the current accepted scene and
detector basis. Play or step to advance the light and watch the signal change as it propagates.

### Optical half-adder design

The desktop Optical half-adder scene uses one Wave grid. Input A and Input B switch two emitter groups on and
off. A compact scene control shows Sum and Carry, the addition in figures, the mean-square strength at each
exit, and whether the readings are ready to interpret. The bits come from the measured light.

- Author the guides and input groups as an ordinary scene recipe. Reuse the fibre scenes' painted index and
  mode-shaped launch. Keep the mirror geometry, fixed input phases, apertures and thresholds together with the
  fixture. Bind the common emitter parent to the Wave grid. A switch uses the existing group enable edit and
  gets one Undo entry, including when raised during propagation. Start with Input A on, so that light runs at
  once and the first click on Input B shows 1 + 1.
- Resolve the accepted preset fixture by its owned identity and graph bindings, independent of names and Look.
  Use document-local identities that survive saving and opening an intact recipe. Keep the input buttons and
  detector display together in the desktop stage controls. Aperture geometry lives in the fixture frame and
  follows the assembly when it moves or rotates. Draw any aperture marks at the same positions the detector
  reads.
- Sample the Wave grid's published mean-square output in both apertures together, independently of the
  displayed quantity and the user's probes. Prefer a paired native-node integral if a calibration run at Sizes
  320 and 480 preserves the classification and threshold margins of the 16 reconstructed samples. If it fails,
  use those reconstructed samples through the existing GPU sampling path. Reuse the session presentation-read
  lifecycle. A read carries its grid, physical basis and source time. Withhold bits on missing, invalid or
  halted reads, or if the accepted frame belongs to a different scene or detector basis. Controls reflect
  accepted state, including after Undo, Redo or a refused edit.
- In stock optics the last mismatching sample disappeared 11.04–12.24 scene seconds after a single switch from
  a settled state. Start with a 13-scene-second propagation window and check rapid switches before choosing
  the authored value. A read captured before the latest window ends cannot produce a final bit. Keep measured
  strengths visible while propagating. Pause freezes the window, Step advances it, and either time restart or
  local grid restart invalidates the prior read. Reset restores the initial inputs. Restore the window after
  accepted physics changes, including Undo and Redo. Look-only and camera edits leave it alone. Edited physics
  can still show usable raw detector values. Show the bits as uncalibrated when inputs, guide, grid or
  relevant bindings depart from the authored calibration apart from switch positions or moving the assembly as
  a unit. Compare calibration against accepted physics on edit or load so unchanged saved recipes and Undo can
  recover it. Keep the check out of the per-frame path.

On Chromium and Firefox desktop, open the scene through the real catalogue and verify all eight directed
one-bit transitions before any restart. In SUM/CARRY order the four settled readings are `00→00`, `01→10`,
`10→10` and `11→01`. Check measured strengths as they change, rapid switching, Pause and restart, recipe
round-trip, grid and scene replacement, and the distinction between a Look change and a physics change. Use a
fresh read after the settling window. Check the guide contrast and measure wall-clock delay at the shipped
playback speed. Try the existing Playback Speed setting if it shortens the wait while keeping the propagation
visible and the controls responsive. If playback still leaves a long wait, recheck the fixture scale before
changing the scene's interaction contract. Signal restoration and carry links belong to a later adder.

The scene opens at 2× playback with both inputs off. Each detector integrates native grid nodes across a
transverse cut, weighting the end nodes by the width of their overlap with the aperture. At Sizes 320 and 480
the difference from reconstructed aperture samples was under 0.2% of the nearest decision margin. After a
switch or restart, the bits appear with the first paired sample taken after a 13-scene-second propagation
window. Save JSON preserves the optics and switch positions.

### Two-bit optoelectronic adder design

The two-bit preset lets a player switch A₁, A₀, B₁ and B₀ and watch three optical stages add two unsigned
operands. The low stage measures sum S₀ and carry C₀. The high stage measures preliminary sum P and carry G.
Two electronic detectors drive the restored stage's coherent emitter rows from P and C₀. Its measured exits
give S₁ and H. The displayed result is C₂ S₁ S₀, with C₂ formed by an electronic OR of G and H. It opens on
2 + 1 = 3, with the three stages one above the other. The panel shows the measured strengths and which stage
is waiting for light or a detector reading.

**Authored setup.** Reuse the half-adder's calibrated waveguide, launcher, mean-square aperture calculation
and thresholds. Use three ordinary, independent Wave grids at the same world pose, each with its own source
rows and reference identity. All three bind the same painted index object. One 993² raster fits the 1025²
authored-paint sample limit and serializes once. Bind separate labeled views to each grid's density so the
player can see all three stages. Each view draws the glass of the common index. Use the existing
scene-authored view layout and test loading with Keep current look active. With fewer or hidden views, the
whole adder still runs. The fixture owns the sources, aperture coordinates and wiring. Resolve it from
accepted document identities and bindings. A stock assembly pose change moves the apertures with it. Relative
physics changes disable binary interpretation and the automatic drives until calibration is restored. Preserve
raw detector readings where they remain meaningful. Camera, Look and view selection do not change calibration
or gate state.

**Session update.** The execution session owns restoration. Use its accepted Wave grid publication as the
sampling source, independently of view rendering. Reuse the native-node aperture integration, with one batch
of small copies at the needed checkpoints. Each read belongs to the accepted fixture, physics epoch and scene
time. Install a detector result only if its basis still matches when it returns, and allow at most one pending
batch per checkpoint. Apply both restored rows together before the next Wave update. Filter gated-off rows out
of the restored grid's runtime emitter selection and let the ordinary source fades carry the change, retaining
the scene clock and phase. The four input switches are authored edits with one Undo entry per edit. The two
restored rows are session state and do not write authored enable flags, increment recipe history or enter a
save. Reopen uses the accepted authored inputs to derive the circuit again from rest.

**Propagation and readout.** An accepted operand edit invalidates the aggregate result and starts an upstream
settling window. Hold the last accepted restored drive until a current stable pair comes back. If P or C₀
changes, start a new restored-stage settling window at the drive update. When the drive is unchanged and its
physics basis is still current, reuse the restored detector result. Publish bits only from compatible detector
evidence for the current operation. Another input edit supersedes pending evidence, including any read that
completes asynchronously. Reset, scene replacement and loop clear the restored drives and detector evidence.
After a local grid restart, take fresh readings for the affected stages before using their bits. Pause freezes
the scene-time windows and Step uses the ordinary clock increment. Look changes leave the windows intact. A
disabled or halted grid, missing sample, or loss of calibration withholds the affected bits. Show raw read
strength, the current upstream or restored stage status, and dashes for the unsettled aggregate.

**Evidence and next gate.** The scratch fresh-stage experiment passed all 16 input pairs at Sizes 320 and 480
in Chromium and Firefox. The persistent three-session Size 320 experiment transmitted both restored links
together and then dropped them individually. Across 14 changed stages, the first sampled agreement held from
11.52 scene seconds. That experiment installed the restored drive 20.28 scene seconds after the inputs
changed. It confirms wave continuity when source rows change. It gives a starting point for a new timing check
with the stock 13-scene-second half-adder window at each stage.

A one-session prototype loaded an encoded and decoded 2.125 MB recipe, drove three grids sharing one guide,
and rendered one stage while reading all three density outputs. Both browsers measured the sequence
`100 → 010 → 001` with a restored drive at +13.2 and a final measurement at +26.4 scene seconds per operation.
Each restored edit preserved the clock and kept the immediate aperture change below 1e-7. The unpaced
update-and-draw test took 0.64–1.24 wall seconds per operation in Chromium and 1.55–2.13 in Firefox. These are
headless throughput figures with one small draw surface. The prototype used the existing reconstructed samples
and applied each link through a test-controlled source edit. The runtime gate and production native detector
remain implementation work.

A second prototype attached three 480 × 270 draw surfaces and paced updates at a requested 3× with
`requestAnimationFrame`. At 13.2 scene seconds per stage, Chromium measured restored handoff 4.44–4.64 wall
seconds and final readings 8.86–9.07 wall seconds after the operand edits were accepted. Firefox measured
4.85–4.88 and 9.29–9.37 wall seconds respectively. Both engines rendered all three stages and measured 100
then 010. The run used test-driven edits and small headless canvases. It establishes headroom for a 3× default
while leaving desktop catalogue, runtime gate, and full-stage timing for implementation.

Start with 3× playback and the existing 13-scene-second per-stage window. Use ten wall seconds as the initial
target after a settled-to-settled transition that changes both restored inputs. Measure achieved scene speed,
input acceptance to first visible response, restored link time and result readiness at the chosen default.
Keep switches responsive and test rapid overwrite, Pause and Step. If the measured result misses the target,
profile solver work and readback before changing the fixture. Any reduced scale or earlier sampling window
needs new signed-margin and live-settling evidence.

An earlier Paint v3 desktop run took 17.374 seconds in Firefox. Profiling found repeated Look quantity picker
work on Firefox's content main thread. After indexing the picker output choices, the mounted desktop at 1440 ×
900 CSS pixels with three visible views, stock Size 320 Wave grids and default 3× playback met the ten-second
target in both browsers. From the last accepted operand edit in a transition that changed both restored
inputs, Chromium measured 4.346 seconds to the link handoff and 8.713 seconds to the final result, with a
median reported 40.2 FPS. Firefox measured 4.612 seconds to handoff and 9.221 seconds to the result, with a
median reported 12.4 FPS. The native tests verify measured carry bits independently of desktop timing.

Before implementation is accepted, open the scene from the desktop catalogue in Chromium and Firefox. Check
all 16 settled output triples through the real measured instrument, both branches of the electronic OR, and at
least one rapid overwrite during a pending restoration. Verify displayed links respond to their upstream
measured source even after changing the visible views. Check Pause, Step, calibration loss and recovery, Undo
and Redo, local restart, and Save JSON and reopen. Check the settled read follows the most recent accepted
state. Use small focused runs for detector validity and the real mounted preset path.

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
    values label with three decimals. `Smooth union` (Shape fields, `shape-union`) shows Circle B orbiting
    through Circle A on a 3.9 s cycle: its native zero contour joins and separates while the box stays apart.
    The `Shapes` preset (`shape-depth`) shows a three-part smooth-union heart, a Cut notch, and a lone exact
    circle under a hard outer Union; the selected Circle in Show reads exact depth, while Shapes reads
    approximate depth. Its Look keeps the signed-depth contour levels and turns on Relief. `Moon phases`
    (`shape-lens-crescent`) uses the existing editable preset ID: one circle orbits inside the Cut to take the
    Moon from near-dark to a full disc, while a circle on the left Intersection breathes. Its Berlin contours
    and Relief shade the same signed-depth field. `Jelly` (`shape-jelly`) remains a separate preset.
    `Liquid drops` (`shape-liquid-drops`) gives two circles an undamped Gravity bounce and a cubic smooth
    Union; their native positions bring the outline together and carry it apart again. Relief is visual
    shading, not a deformation or a second motion model. Sources offers Circle, Box and Capsule, Add shape
    group, Aspect, and a Group row for any selected scalar group (Combine by unit, Blend width and Profile on
    shape methods, group Strength and Offset), each with Undo coalesced per focus.
  - Built (fx-z9byx, under fx-evz): the Point Probe and colour-scale title label signed depth as exact or
    approximate. A single shape at Strength 1 is exact when grown; a circle or capsule remains exact through
    shrinking to its point or centre segment. Shrinking a box, changing Strength, or reading a world group is
    approximate. Capsule shrinkage uses its radius at the composed world size. A direct shape output under
    document symmetry is approximate because the max-fold of mirrored copies may not be an exact distance to
    their union. Influence projections are not signed-distance outputs and receive no label.
  - Built (fx-516ct, under fx-evz): a Shape group can warp all its descendants with two channels of coherent
    noise. Strength and Scale are in world units and Speed multiplies scene time. Zero Strength leaves the
    field in place and zero Speed freezes the deformation. Nested groups displace the point in ancestor order.
    Direct reads of children, their contributions and mirror images use the same warped sampling as the group.
    Warped signed depth is approximate. **Jelly** uses a warped smooth union and measures its offset rings
    from the contour.
  - Built (fx-ry1qw, under fx-evz): offset rings on a single exact native Shape under Field contours measure
    the distance to its current level outline. The inward level of a box uses its true inset rectangle.
    Composed or warped shapes and Marching squares still measure from contour segments. The
    [shape influence design](#shape-distance-as-influence) covers reading and Softness. The Shapes preset is
    tracked in fx-uvvi1.
- Flow fields: explicit vector fields with arrows and ribbons riding their velocity, plus
  scalar-gradient/contour-following ribbons. **Vortex flow** shows a single vortex; **Curl currents** uses a
  seeded curl-noise velocity field so the ribbons trace distinct, stationary eddies at their prescribed speed.
  Distinguish vector velocity from scalar gradient. Keep integration and respawn controls useful and bounded.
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

### Shape distance as influence

Design checkpoint fx-oz7fl follows the user's choice in fx-3wrzr. A shape or a composed shape group keeps its
signed depth in world units. An explicit `{ output: 'value', derive: [{ op: 'shape-influence' }] }` reads that
same authored node as a dimensionless influence. Admit this step only for a shape producer or a world-unit
shape aggregate. The parent reducer accepts the selected units through its existing `childOutputs` entry. Raw
world depth remains inadmissible in a dimensionless group, and a dimensionless influence remains inadmissible
in a world group.

- **Softness.** Convert the published depth `d` with `ni_logistic(-d, softness)`. The outline `d = 0` maps to
  `0.5`, with larger values inside for the normal positive-inside shape. Apply the map after the node's
  Strength and Offset, Boolean fold and existing world-depth symmetry. Softness is a finite positive width in
  world units and stays positive, finite and representable as Float32 in field parameters. It is independent
  of the node's frame and the group's Blend width. Its owner is the shape producer for a primitive and the
  world scalar aggregate for a group. Omission means `0.01` world units. The new `0.08`-radius Circle then
  reaches about `0.98` at depth `0.04`, with a `0.1` to `0.9` band about `0.044` world units wide. Leaf
  Softness affects that leaf's influence reading. A converted group uses its own Softness after composing its
  children's raw depths.
- **Add and inspect.** Extend `addPlacement` with the shape read. Within each candidate pool prefer native
  depth before influence, keeping selected destinations ahead of the rest. Add Circle, Box, Capsule and Add
  shape group all pass the chosen read to `insert-object`. In Droplets, add an empty Shape group, select that
  group, then add its primitives. Its children use world depth, and the dimensionless outer group reads the
  resulting silhouette. An empty shape group, a Cut without its first child, and a disabled shape keep their
  existing participation rules. Their absence in a parent is distinct from a valid depth of zero. Show offers
  both signed depth and “shape as influence”. The source or group inspector shows Softness when the parent or
  a view reads that node as influence, using the existing coalesced property edit and a world-unit label. The
  view's existing Level and range describe the selected output.
- **Field evaluation.** Lower the selection to one ordered scalar evaluation per selected node, using the
  native shape instruction or reducer as its operand. Give that evaluation a distinct internal instruction
  identity while retaining the authored object ID for requests and diagnostics. Pack Softness as a number in
  the existing field parameters so dragging it does not change the shader. The same WGSL evaluation supplies
  reducers, analytic art and direct queries, and writes converted lattice values for ordinary scalar sampling.
  A view of raw depth and a view of influence therefore keep separate scalar quantities and use the same depth
  calculation. Preserve invalid depth as unavailable. Under symmetry a direct shape value unites its mirrored
  images by maximum. Use that native fold also when the shape reaches the projection as an operand, where
  mirror lowering would otherwise treat it as an untwinned sample.
- **Source colours and contributions.** Follow the selected edge and stop at the converted value. A converted
  shape leaf uses its authored colour. A converted shape group contributes one colour, using the existing ID
  fallback and the group's converted silhouette as its weight. Its children remain editable world-depth
  operands. Individual child depths cannot explain the influence of a composed Cut, Intersection or blended
  Union. Use the existing outer contribution and colour mix, keep authored order and ancestor weighting, and
  count the converted group's own modifier once in the source depth. The same terminal is used when inspecting
  that influence directly. The existing raw world diagnostics still describe world depth.
- **Recipes and Undo.** Keep the current v3 tagged reference and object shapes. Store authored Softness once
  at its owning node and use the same default for any current shape that omits it. Shape producer and
  aggregate validation, edit copying and recipe copying must agree on the field. Thus an existing v3 shape and
  its raw views still open with their authored behavior. A new recipe or link preserves the selected read and
  edited width, and malformed widths or a read on the wrong producer fail admission. Insertion, duplication,
  removal, and Undo retain the object and its selected parent edge through the existing edit and inverse. Undo
  restores an omitted width when that was the authored state.

The implementation proof starts in mounted Droplets. Add a Circle by normal placement and compare its native
depth probe with its influence probe at the same point, including `0.5` on the outline. Change Softness and
check that the off-outline reading moves while the native depth stays fixed. Add a Shape group there, create a
Cut from two primitives and read it as one influence. In the converted view a point in the cut-out has
influence below `0.5`, even where the parent shape alone has influence above `0.5`. Compare the actual Source
colours output where the winning source would differ if the world depth or an internal Cut operand were used
as its weight. Check parent output, disable and Undo, reopen a current v3 native shape, and reopen the saved
edited influence. Add a focused non-UI check for mixed-unit admission, invalid and empty shapes, and the same
world-depth fold under symmetry where the mounted case cannot cover it.

## Subsequent object-based orbital direction

The user ratified scientific-looking electron-cloud presets generated through the same editable
sources/objects/groups, plus freer animated compositions. Support density/influence composition and coherent
wave-amplitude composition, with density, signed-amplitude and phase views where meaningful. Distinguish
scalar density blending from summing complex amplitudes before deriving density. The next design must settle
that value/projection contract; no static image atlas or disconnected orbital viewer substitutes for
interactive field objects. Initial candidates are hydrogen-like radial/angular functions, slice orientation
and superpositions, with stationary eigenstate density and explicit illustrative assumptions.

### Orbital density as influence

The Add Orbital ruling (fx-snnh4) applies to the editable slice. Its influence is the slice density times a₀³,
expressed as a dimensionless value. Evaluate the existing complex amplitude and then take its squared
magnitude. Apply the parent reducer's existing arithmetic to that value. Each orbital keeps its native
amplitude, physical slice density, phase and signed amplitude. Full-depth projected density has its own output
identity and units.

- **Selection and units.** Use one explicit amplitude derive,
  `{ output: 'amplitude', derive: [{ op: 'density-influence' }] }`. Admit it only on amplitude in `a0^-3/2`,
  including a coherent orbital group. Use the existing density operator in ordered evaluation, analytic
  drawing and GPU sampling, including projection after reconstruction where sampling already requires it.
  Coherent amplitude and signed mirror images fold before density as they do for the physical density read.
  Raw amplitude and physical density fail admission in dimensionless groups. A distance-to-influence reading
  has its own silhouette falloff and Softness (fx-3wrzr), and fits the same child-output selection boundary.
- **Add and inspect.** Use the designated subtree and the existing selected-group priority. Within each pool
  try native amplitude, physical density, then dimensionless density influence. An Add in Charge Dance or
  Droplets uses the existing insertion edit with the influence selection in the parent `childOutputs` entry.
  The orbital's orientation, placement, scale and coefficients follow the current Add and edit rules. Show and
  probes identify the explicit read as “density as influence”, with dimensionless units and the existing slice
  caption. Existing view policies own threshold Level and range, both for an inspected influence and for the
  combined field. The ruling specifies a unit conversion. The group Level on Saturate remains that reducer's
  parameter, and orbital coefficients remain the authority for changing the amplitude.
- **Source colours.** Follow the selected reducer edge. Include a converted orbital leaf in existing
  attribution membership, retain authored order and ancestor gains, and feed the selected density value into
  the current colour mix. Dominant compares absolute contributions and keeps the first member on a tie. A
  complex leaf's real component would be the wrong weight. Keep the existing eligibility rules for other field
  kinds, including coherent groups whose density cannot be split into independent leaf contributions.
  Contributions already consume the selected reducer operand.
- **Persistence and history.** Use the existing v3 one-step reference shape and stable selection keys.
  Existing v3 recipes and links stay valid. A reader that predates the added operation refuses a new recipe
  containing it at the existing selection check. Remove and Undo keep the child selection and object together
  through the existing edit inverse. A disabled orbital leaves active reduction membership, and its authored
  selection remains available when it is enabled again.

The first executable check opens Charge Dance, places a 1s orbital through the normal Add action, and reads
the combined field and direct orbital output. At a fixed accepted point and clock in an additive group, the
combined reading minus its original charge reading equals the orbital's converted density within the
comparison tolerance for the same evaluation path. Cover removal and Undo, disable and enable, and v3
recipe/link round-trip in the existing entry points. Compare Source colours in a case where the winner by
absolute converted density differs from the winner by real amplitude. In an orbital scene the existing native
placement and density read keep their units and results.
