# Broader 2D field experiments

## <a id="grid-physics"></a>Waves, grids and physics families (rulings of 2026-11-07)

All of this joins the first release ([goals](goals.md#first-release-families)); it supersedes the checkpoint
scope below, which kept these as isolated proofs. Four scene sets ship, each arriving when its engine part
lands (fx-v456): Wi-Fi, wave patterns, water, and quantum and gravity.

- **Emitters (fx-9urv, fx-t53l).** One emitter source drives both the exact antenna view (open space, closed
  form) and the wave simulation, built together; the exact view is the simulation's test oracle. Waveforms:
  steady, smooth pulse, burst and chirp, plus phase over time for beam steering. Pulses stay band-limited, since
  sharp edges alias on the grid.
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
- Flow fields: explicit vector fields with arrows, streamlines and moving tracers, plus
  scalar-gradient/contour-following particles. Distinguish vector velocity from scalar gradient. Keep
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
