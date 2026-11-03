# Broader 2D field experiments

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
