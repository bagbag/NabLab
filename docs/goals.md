# NabLab

## Current direction: Field Explorer v2 (ratified 2026-11-03)

This section supersedes conflicting text below. `Field Explorer v2.dc.html` (run with `support.js` over HTTP)
is the reference prototype for UI and render ideas; its CPU renderer is not to be ported.

- **Aim:** mainly a playground with nerdy behind-the-scenes visualisations, at the maximum quality each
  browser and display allows. All four nerdy groups are in scope: marching-squares X-ray, field analytics,
  probes and plots, engine internals. They appear through an X-ray toggle over the art, with panels in a
  drawer tab.
- <a id="configuration-rule"></a>**Configuration (user, 2026-11-05):** "users should be able to configure
  everything exactly as they want, we ship presets", and "the whole render pipeline should be configurable
  where it makes sense". So swirl, ribbon and bloom values are settings in the Look, and presets set them.
- <a id="scientific-look"></a>**Scientific look (user, 2026-11-05):** besides the art, the plain math, and it
  still looks good. There is no Plain switch and no single preset: every effect (bloom, relief, grain,
  vignette, particles and the like) is a layer toggled per Look, and presets show off both styles. The look
  list gets an Art group; the existing plain looks stay as they are, with effects that depart from the field's
  values off. Dithering stays on in them: it changes a pixel by under one colour step and prevents banding,
  and the exactness test allows for it. Any Look can show a colour scale through a Layers checkbox: min and
  max values, cyclic for phase and direction, none for Solid and Source colors. The bar follows Brightness, so
  it matches the picture (fx-4ffa).
- **It's a playground (user, 2026-11-04):** nothing of importance depends on this app, so over-engineering is
  the defect to watch for. This outranks older text in these docs.
  - Before adding a layer, abstraction or protocol, ask what the person playing would lose without it. If the
    answer is a bad moment that Undo or Reset fixes, leave it out.
  - No transactions, rollback, ownership tokens or refusal machinery to prevent a bad moment.
  - No guards or tests for unrealistic inputs. Checks that stop a silently wrong answer stay.
  - Look and feel are the product: complexity for them must show a gain someone can see or measure.
  - Delete rather than preserve; git keeps history. Features stay unless removing one saves substantially.
  - Tests prove what a person would notice, not internal mechanics. Independent review is for shared wiring
    and silently wrong answers; everything else gets `pnpm check` and a look at the result.
- **Physics depth (user, 2026-12-26):** the playground is also for people who love physics. Between two
  workable methods, prefer the one that simulates the real mechanism, so that its side effects appear by
  themselves: light is a wave that disperses in glass, not a traced ray. Say in the scene where a value is
  exaggerated. Easy controls come first; the numbers behind them stay reachable.
  - NabLab is a simulator wherever that is viable (user, 2026-12-27). When a simulation is too slow or too
    small, first use a better algorithm, then skip what does not matter: parts at rest sleep, coarse cells
    away from the action, fine ones where something happens. What is skipped must not change what one sees.
  - Heavy computation runs on the graphics chip (user, 2026-12-27). The processor keeps small models and what
    must be read or tested exactly.
  - A formula or a drawn effect takes the place of a simulation only after a trial has shown that none is
    viable, and the docs of the scene say so. Known formulas serve to check the simulation.
- **Features:** nothing is cut artificially; remove something only where removal brings a real benefit.
  Prototype additions are welcome.
- **Canvas:** the field fills the window. Grid-based layers stay fixed in the world and stable under pan and
  zoom. Value labels stay on their grid nodes while you move and refresh when a read lands (fx-e2ww).
- <a id="paint"></a>**Paint:** a data layer on any scene, replacing the Painted/Living switch. Patterns and
  empty-scene starts remain. One scene, no experiments (fx-mmj): a second piece of work is a second saved
  recipe.
- **Momentary effects:** click ripples and cursor-as-source are runtime-only: no undo and not saved.
- **Browsers:** Chromium is automated, always headless (user, 2026-12-25). Firefox is supported and checked by
  hand, since headless Firefox has no WebGPU on the test host. Safari is best effort: nothing is built to
  exclude it, and it is checked only when convenient, with no milestone checks.
- **Name:** NabLab (renamed from Field Explorer on 2026-11-09; repository github.com/bagbag/NabLab). The
  saved-document format id is `nablab`. "Field Explorer v2" below names the ratified direction and its
  prototype file.
- **Tests:** engine, model and GPU tests keep running. UI tests are rewritten as each shell area replaces the
  old one. Held tests are fixed if their code stays and retired with it if it goes.
- **Execution:** workers are allowed. Performance benchmarks and by-hand timing run alone on the GPU. A test
  run holds the GPU lock, and its workers share the GPU inside it (fx-utra).
- **Scope adds (no release milestone, user 2026-11-08):** relief, bloom, contour styles, ink wash, grain,
  vignette, line art; gradient particles and trails, streamlines, swirl, speed color, bounce; cursor source,
  click ripples; scene pictures, Mutate with 4 previews, Export PNG, Zen, scene morphing; sink, vortex, wall
  and noise-blob sources; real 3D tilt; capability-based HDR.
- <a id="first-release-families"></a>**Also in scope (user, 2026-11-07, fx-cqwk, fx-u4bj):** wave simulations
  and antennas, and every larger family: shape fields, stateful grids, orbital editing, symmetry, gravity with
  merging, scrub, loop, Breathe, Domain color redesign. Grid physics is in
  [field-experiments.md](field-experiments.md#grid-physics).
- <a id="parallel-judging"></a>**Feature work and art judging run in parallel (user, 2026-11-07, fx-esqw):**
  work that does not build on the art look starts now; the user judges the art pipeline at their pace.

Phases and status are on the project board (`$HOME/.agents/bin/board position`); rendering direction is in
[architecture.md](architecture.md#rendering-direction-field-explorer-v2).

## Original outcome

Provide an interactive, locally runnable page for people exploring how marching squares turns a scalar field
into contours. Direct manipulation and optional explanations should make the relationship between input
values, the threshold, individual cells, and the resulting contour visible.

Visual appeal and playful interaction are core outcomes. Curate dynamic scenes and rendering quality for
pleasing motion, composition, color and legibility, and assess them in the running interface rather than
accepting numerical correctness alone.

## Current delivery contract

The user now requires a statically served site; a single self-contained HTML file and direct `file://` loading
are no longer requirements. Use standard Vite builds, relative assets under `dist/`, suitable for GitHub Pages
project subpaths. Earlier standalone archive files are retired; the checkpoint evidence below is historical
only. The greenfield `app/main-*` / `runtime/field-*` application is the production target and now serves the
standard `index.html`, ahead of full product acceptance by user decision; product acceptance returns as a
release check before publishing. The earlier implementation is neither built nor linked and receives no
further maintenance or compatibility work. Acceptance follows committed useful capabilities and realistic use,
not runtime/source parity. Production requires WebGPU; when unavailable, explain that requirement without a
legacy backend or legacy link.

Treat the project as greenfield and evergreen: the new `app/main-*` / `runtime/field-*` application is the
product target. The retired legacy main, scalar/WebGL2 and preview runtimes are deleted (git history keeps
them); shared math/data the new app uses lives in its proper owners. Useful capabilities remain required on
the new foundation; legacy feature records are references, not a requirement to keep old code or archived
builds alive. Saved recipes and links are evergreen too: only the current shape opens; an older shape fails
with an error and is never converted.

The approved simplifications are one standard build, one eventual UI/runtime, plain typed modules instead of a
generic field/plugin framework, and acceptance focused on realistic use. Retain transactional state
preservation because it addresses ordinary failure cases. Retire legacy CPU sampling/controller/test adapters
when their last production consumer migrates; do not remove useful features to shorten that migration.

V4 preview12 was the last archived checkpoint: complete explorer plus the temporary GPU preview with batched
sparse observations and adaptive gain sliders, retaining actual-lattice values, Remix/history, recipe sharing,
scalar probes, independent color bounds and cached Grid. Its archive files were retired on 2026-11-03; this
record remains historical evidence. At publication all792 normal tests,22 static/control E2E cases, strict
checks and independent GPU/GUI verification passed; all ten files matched the tested build and checked HTTP
assets. Matched native-Gaussian label observations improve materially (about6–11ms median Step-ready
versus38–73ms before), without a1024/60FPS guarantee. Earlier Firefox startup failures remain an unresolved
investigation. Native GPU execution/rendering is integrated in the greenfield source; broader field
integration, whole-main acceptance and performance measurement remain active. Approved vgpu0.6.0 is now
installed for the unpatched public-core production port. Main-page activation remains pending.

## Preview 13 — main-page integration

The user explicitly directs the next release toward `index.html`, not another GPU-preview increment. Deliver a
usable main interface that preserves the committed useful capabilities of the earlier explorer while using the
production GPU architecture. The feature commitments—source functions, Scenes/Looks, nested groups/motion,
painting, editing, overlays, inspection, comparison and exploration tools—remain. They are product acceptance
criteria, not a requirement to maintain, rebuild or compare against the retired runtime. The next
broader-family target is interactive Flow ribbons and orbital/complex-wave objects in that same interface and
object model; do not publish another disconnected viewer.

The walking skeleton is a scalar scene, a Flow field with ribbons and a coherent orbital/wave object using the
same controller, clock, selection/editor and session; save/reopen restores authored settings/seeds, and
ordinary edits apply live. Before promoting this as the main release, finish the existing-feature migration
and real scene/interaction acceptance. Numeric kernel checks alone are infrastructure evidence, not this
product milestone.

Acceptance includes the standard static project-subpath build, independent integration review, real main-page
desktop/narrow interactions, initial/evolved scene review, editing/inspection/history/recipe tests, actual GPU
observations and scoped performance measurements. Until promotion, the standard entry remains as-is; no legacy
maintenance work is implied. The test host's headless Firefox profile has no WebGPU adapter; the headed
profile runs real GPU checks, while full-main acceptance remains unfinished. The user settled
unsupported-client handling: require WebGPU and explain its absence, with no legacy fallback/link. Implement
and verify that state before switching the default main entry. Current-source browser acceptance remains
incomplete; do not imply whole-app cross-browser acceptance from component gates.

Shape/warp/hillshade, evolving grids, broader particles/streamlines, dynamic scene curation and the final
cross-feature GUI pass remain committed work beyond this first main integration, not removed scope.
Moving-pose Undo restores the previous authored setup and restarts only the affected object's motion while the
scene clock continues. For a group transform, restart only the group's own motion; members retain their
current local motion. Redo restores the authored endpoint and restarts that same affected motion. Canvas
move/resize/rotate keeps motion running by default. Store exact authored transform endpoints for accepted
edits/history, with relative pointer movement confined to the canvas interaction. Deletion Undo restores the
authored setup and restarts the restored object, without a runtime snapshot. Solver resizing offers explicit
Refine (fixed area, finer cells; default) and Expand (fixed cell size, more area), separate from Samples.
These ratified behaviors still need consumer implementation/tests. Moving-parent structural edits and
transient forcing versus state Undo remain open. Source/data/solver/analysis/display resolutions retain
separate owners.

## First milestone

Deliver a single HTML file with embedded JavaScript and CSS that opens in a browser without a server or
external dependencies. It starts with an interesting field and immediately displays its contour.

The explorer can:

- Set a selectable scalar brush value by clicking or dragging across grid points, using mouse or touch.
- Adjust the threshold and see the contour update.
- Independently toggle the contour and explanatory overlays, including the grid, point values, and
  above-threshold classification.
- Inspect a cell and see its corner values, classifications, case number, and resulting segments.
- Choose between ambiguity-resolution methods and see how the selected method resolves ambiguous cells.
- Load a few simple starting patterns, including a saddle case, and reset an experiment.
- Toggle a continuous heatmap of the interpolated field values.
- See an enlarged selected-cell diagram with corner values, classifications, edge crossings, and segments.
- Undo complete drawing strokes without resetting the field.

The interface makes the brush value and affected point clear and explains how values equal to the threshold
are classified. Numeric overlays remain optional and controls remain usable at common screen sizes. Canvas
marks and labels preserve their CSS display size on high-DPI screens.

## Acceptance evidence

Open the file directly in a browser and exercise editing, threshold changes, overlays, presets, reset, and
cell inspection. Construct and inspect a saddle case, compare ambiguity-resolution methods, and observe how
changing a corner value or threshold changes its result. Check that intermediate values produce interpolated
contour crossings and that mouse and touch interactions work.

Verify that a whole drag is undone in one action, the heatmap can be hidden independently, and the enlarged
diagram reflects the selected cell. Check layout, hit testing, and readability across desktop and mobile
viewports and different pixel densities.

The value hypothesis is that direct editing and optional cell-level explanations help someone understand how
local decisions form a contour. The cheapest useful test is to have an explorer construct and inspect several
different patterns, including a saddle, and describe the resulting changes.

## Living field milestone (ratified)

Extend exploration to moving, formula-defined sources whose combined field produces changing contours. Sources
can be added, removed, dragged, and edited through their shape/influence function, size, and strength. Ship
predefined shapes as TypeScript functions of `(x, y, t)`. Here x and y are local coordinates and t is
simulation time in seconds: pausing freezes it, stepping advances it, restarting resets it. There is no
user-written formula: the custom JavaScript source and its isolation were removed to keep the controls and the
engine simple (user 2026-12-25). Motion initially supports drift/bounce, attraction, and repulsion, with
pause, single-step, and speed controls.

Offer sum, mean, maximum, minimum, product, and root-sum-square combination, defaulting to sum. Explain their
meanings and accommodate their output ranges in threshold and heatmap controls. Resolution is configurable
from coarse inspection to finer grids; changing resolution resamples the same living scene without changing
its objects. Zoom and pan keep individual cells inspectable. Preserve existing optional overlays, ambiguity
choices, enlarged cell inspection, and the offline HTML output built from TypeScript with Canvas 2D.

Acceptance: watch sources merge and separate; pause and inspect a cell; compare all six combination methods
and multiple resolutions with stationary objects; edit a formula and observe its field; recover from invalid
formulas without corrupting the scene. Use a simple moving two-source scene as the earliest executable proof.
Measure performance on larger grids before claiming supported animation rates. The value hypothesis is that
controllable movement and formula-defined influence expose contour changes that are cumbersome to construct
manually.

Motion formulas, collisions, flocking, and 3D are deferred. Desktop mouse and emulated mobile touch browser
acceptance has executable Chromium evidence.

## Living-field interaction refinements (ratified)

The field fills the window; controls float above it in one collapsible panel that does not rescale the world.
Keep Field settings and Layers expanded inside that panel below the contextual editor; omit Combination help.
Edit and Inspect choose the contextual panel: sources, paint tools, or the cell inspector. Only Inspect shows
the selected-cell highlight and diagram; switching to Edit preserves the selection for later inspection. Use
intrinsic panel/list sizes without decorative blank space. Keep only useful optional help and code
disclosures. Use no plot inset and one shared transform for drawing and input. Labels remain centered at
absolute sample coordinates and may clip at canvas edges; toggling values never changes the plot transform.

Use a source checklist with an All checkbox and a partial-selection state. Ctrl/Cmd-click toggles canvas
membership; a selected group can be dragged together. Sliders edit size and strength, and native shape changes
apply live. Each control changes only its property across the group; mixed values are indicated. Replace
Apply, separate bulk scope, and bulk property checkboxes with this one selection model. Include heart, bat
silhouette, star, and flower native presets.

Keep source access independent of contour visibility through a small fixed screen-space handle target and the
source list. Away from handles, accept body picks only within the displayed threshold region, choosing the
strongest absolute contribution. Do not select invisible far-away field tails. Empty-space clicks clear
selection without modifiers.

Keep internal thresholds and bounds unrounded, with full JavaScript numeric precision; only displayed labels
round to two decimals. Preserve threshold policies and manual bounds across mode switching. Living Auto
selects useful observed bounds and a useful level; manual interaction freezes them. Retain conservative source
bounds, sampled estimates and snapshot fitting as explicit alternatives. Include FPS in the always-visible
header diagnostics without a separate canvas counter or disclosure button. Keep source checkbox rows compact.

Provide a distinct Threshold fill layer. In Marching squares mode it fills cell by cell from the same corners
and saddle rule as the outline, so fill and outline agree; Compare shows the smooth field region beside it
(fx-wz2y). Keep individual classified samples for zoomed inspection. Batch points, cache contours, and
coalesce redraws. Render text using readable CSS-pixel fonts. Show a spaced subset of sample-value labels at
overview scale, with more labels as zoom permits; zoom hints overlay the canvas without resizing it. Place the
cell-diagram visibility control in Inspect beside the diagram. Arrow keys change focused dropdowns directly
while preserving normal opening keys.

Acceptance covers composition of overlapping edits, stable slider bounds during motion, per-property group
editing, mixed states, weak-source access, rejection of distant tails, shared input/drawing transforms,
debounce cancellation and stale response protection. Desktop and emulated mobile touch layout acceptance is
checked with Playwright; performance observations are engine- and machine-specific.

## Other deferrals

Guided tutorials remain deferred. Save/reopen/share is now committed under the broader exploration-tool work.

## Visualization release checkpoint (completed)

Finish and verify a standalone version before the next experiments. Include 512 samples per axis; fixed
two-decimal sample labels with evenly spaced rows; cached grid and lazy reusable shading buffers; event-driven
idle rendering; per-source Softness; opaque color heatmap using fixed value bounds; multi-level topographic
contours; individual source preview; and gradient arrows. Silhouette presets use continuous falloff around
their preserved 0.5 outline. Softness is exposed for applicable silhouettes. Gaussian defaults remain
unchanged. Heart and radial silhouette distances are approximations, not uniformly Euclidean distances.

Acceptance: unit and session tests, actual Playwright desktop/touch checks, visible label/overlay inspection,
and browser measurements compared with the previous output. Completed: 106 Node tests pass, independent
preview/render review passed, and Playwright desktop/emulated-touch plus new layer checks pass. The V2
standalone checkpoint artifact is retired; this document preserves its feature and acceptance record.

## Color and experiments milestone (completed in v3)

After the visualization checkpoint, add stable per-source colors and a contribution-mixing view; reproducible
scenes including droplets, a nucleus/orbit-like illustration, clusters and a ring; coherent animated noise
fields; and the previously proposed positive/negative hole-cutting sources, cursor attractor and seeded random
scene. These remain scalar-field illustrations, not physical or atomic simulations. Scene loading replaces the
living experiment coherently, including sources, time, motion, combination and useful visualization settings.
Noise and color must compose with the existing single-source preview, soft sources, inspection and fixed value
ranges. All remain offline in the generated HTML; optional experiments must not add work to the default
rendering path.

## Curated experiments refinements (ratified)

Every scene is a full starting configuration, including threshold policy, view, palette, overlays, level
count, mixing, motion, speed, playback, combined preview and fit view. The user sample-count preference
survives ordinary scene changes. Contour Lab temporarily uses density 16 for 16 cells, then the preference is
restored. Offer 16 and 17 for their distinct central cell/sample alignment; omit redundant 15. Subsequent
edits compose with an in-flight load; scene data and its metadata commit together. Reset restores the current
preset, not the original droplets unconditionally. Newer selection, inspection and camera actions remain
authoritative.

Scalar level contours share the selected heatmap palette and value mapping without a dark outline; the user
chose its removal because it overwhelmed the colored lines. The active threshold remains emphasized.
Scientific palette tables are bundled with attribution: Viridis, Magma, Inferno, Plasma, Cividis, Batlow,
Berlin, grayscale and Classic blue–amber for scalar values; cyclic Twilight for phase and direction. Berlin's
neutral pivot remains zero, including asymmetric or one-sided ranges.

Wave phase has explicit plane/radial wave functions. Combined phase is the signed-strength-weighted phasor
angle; destructive interference fades by coherence, and unsupported shapes do not invent a phase. Gradient
direction is independently available for every scalar field, fading flat regions. Both views use a fixed
cyclic scale distinct from scalar range controls.

Motion includes active Cluster with cohesion, separation, damping and configurable activity; activity zero
allows settling. Gravity replaces Collapse (fx-hco7y), with Coulomb beside it. Vortex and coherent noise Flow
have contextual controls. Retain drift, repulsion, orbit, cursor attraction and stationary sources. Add
bounded heterogeneous wandering for moving atom particles; the physical Solar system scene in the Gravity
group replaces the fixed-orbit illustration (fx-0vxf2). Gravity and Coulomb follow real force laws, and motion
is heading towards physical simulation; the other motions stay visual dynamics (fx-w1q82).

Range policy is now ratified: Auto chooses both a useful actual threshold and useful observed range, rather
than making rare total source overlap define the default slider. Use histogram analysis for ordinary fields,
scene-selected relative levels for waves/ring/atom and zero for signed charge scenes. Analyze a bounded sample
once for every new field frame; do not impose a separate updates-per-second setting. Auto remembers (fx-ziiy,
2026-11-07): the user judged fitting each moment wrong, since Droplets looked the same whether drops touched
or not and Standing waves jumped on Color heatmap. Level and both ranges ease over Attack, a new extreme of
the range is kept for Hold, then lets go over Memory, and the level reads a histogram weighted by age over
Memory, all in scene time (default 0.5, 3 and 10 seconds): Speed stretches them and a pause freezes them.
Memory 0 with Attack 0 is the old moment-by-moment fit; Memory 0 alone still eases over Attack (fx-dgrz). Fit
field and Follow threshold use the remembered range. Auto re-fits at once (snaps) on load or reset, Undo and
Redo, every finished edit, an Auto rule change, ticking Auto level and Fit colors now, never mid-gesture.
Avoid decimal quantization and hold/jump deadbands. Dragging the threshold or unticking Auto level disables
Auto and freezes its range; reenabling Auto resumes both. Typing a bound keeps Auto level (fx-yihx, fx-cecu).
Retain explicit Full source bounds, Estimated sampled layouts, manual bounds and padded Fit current range.
Color contrast remains independently configurable. Do not advertise estimates as guarantees or add redundant
estimation hints.

## Version 3 checkpoint (completed)

The V3 checkpoint used a working standalone root entry; its archived copy is retired. Organize authoring under
`source/` and tests under `source/test/`. Preserve useful features: the user explicitly approved removing only
the Soft shapes scene, retaining its native functions; the delegated sample-count decision retains 16 and 17.

Include the native shapes, palettes, phase/direction, source colors/mixing, noise and complete scene profiles.
Refine Nucleus into a lithium-7 illustration with three protons, four neutrons and three electrons; core
particles and electrons use bounded wandering rather than fixed ellipses. Keep this illustrative rather than
claiming physical accuracy. Solar system provides the Sun and eight named planets with compressed orbital
distances/speeds. Cluster should expose structure through scalar heatmap/levels and separation, rather than
flattening into additive white. Extend the successful Dipole with moving dipole, quadrupole and charge dance,
and Waves with standing, crossing and ripple-interference scenes.

Resolve restored-control startup mismatch, transactional scene metadata, live source dragging, edge
value-label alignment and tiny numeric labels. Diagnostics retain FPS and useful compute/delivery/draw
timings, omitting redundant sample/cell counts. Profile Terrain at 512 and Waves cold startup in actual
browsers; transfer typed results and optimize repeated native calculations before selecting another backend.
Preserve the standalone file contract; no Rust/Wasm or GPU migration has been ratified.

Acceptance requires all model/session/UI tests, independent integration review, real Playwright desktop and
emulated-touch acceptance, screenshots of each preset at initial and later states, and scoped performance
measurements with honest remaining limitations. Completed on 2026-11-02: 307 tests pass; independent
integration findings are closed; all 20 scenes have desktop/touch browser and initial/later screenshot
evidence; Firefox reload and paused-contour timing checks pass. At the V3 checkpoint, the output was identical
to the root release artifact; its archived copy is retired. The root now serves working V4 intermediates.
Remaining performance investigations are recorded on the project board. Visual review covers every preset,
especially Nucleus and Cluster. Synchronize README and outstanding investigations before freezing the version.
The user has explicitly authorized Git initialization, `.gitignore`, and an initial verified commit; no push
is requested.

After this release, make a separate GUI refinement pass. The user ratified composable Scenes and Looks: Scenes
own sources, functions, strengths, motion and threshold policy; Looks own shading, palette, color mixing,
contours, arrows and overlays. Each scene opens with a recommended Look by default; Keep current look
preserves visual settings for comparisons. Do not multiply scenes into every rendering combination. Improve
browsing with clear grouping rather than an undifferentiated catalog. Preserve the global sample preference.
Do not remove features during this pass without asking.

The next atom refinement should use a larger atom with 5–8 electrons and visibly moving nucleons. Carbon-12
(six protons, six neutrons, six electrons) is the recommended reversible default. Increase the source capacity
needed for that scene and make the nucleus larger on screen, with visible jostling and broader irregular
electron movement. Preserve the current Li-7 checkpoint first.

Continuous Auto remains desired; the user declined setup-once as its replacement. Analyze each new field frame
and ease threshold/range changes (this was configurable wall-clock averaging; fx-ziiy replaced it with Attack,
Hold and Memory on scene time). Display active bounds next to the policy selector, distinct from sampled
extrema. The current forced-coincidence estimator is too broad for Droplets: refine a typical-motion estimate
while keeping explicit conservative Full source bounds.

The following V4 approval and publication record is historical; the useful capability commitments are carried
forward in the current-main backlog. Approved additions included Scenes/Looks with Keep current look; grouped
source families/variants; adaptive one/two-column controls; per-field-frame continuous Auto and configurable
averaging with visible active bounds; typical-motion estimates while retaining stress/full options; Carbon-12
with visible nucleon motion; Subtraction; independently fixed palette bounds/defaults; offsets and Signed
noise/Signed terrain/Noisy waves; explicit source enabling; configurable Wander and separate Turbulent flow
while retaining Charge dance orbits; linear-light/Oklab/Screen/dominant color mixing; explicit phase/amplitude
and direction/slope encodings; linked side-by-side comparison. Sample labels stay at absolute coordinates,
clip at canvas edges, and share a sign-aware density. V4 preview 3 published comparison, nested groups and the
revised Auto behavior in that intermediate. Current implementation/acceptance status is tracked on the project
board; the retired runtime and archived builds are not parity targets.

V4 groups are now ratified, including nesting and both whole-group movement and member motion defaults with
individual source/subgroup overrides. Required examples are a stationary Holes base with collapsing cutouts,
and Core/Electrons inside a movable Atom. Groups have their own scalar combination and enabling; temporary
multi-selection remains separate. Preserve world geometry during structural edits, active-source validation,
native sampling performance, and existing Looks. Canvas editing should expose selected-source
size/strength/rotation. Playback belongs in the render panel and threshold in Field; tighten influence-slider
spacing while separating composition controls. These groups and inheritance rules are verified and published
in V4 preview 3; the broader field-explorer foundation is a separate architectural assessment.

Group motion domains travel with their group frame. Reparenting preserves world geometry and explicit motion
overrides, while inherited motion follows the new group defaults. Controllers read one immutable substep
snapshot and commit their own targets together. Disabled subtrees freeze local pose/path state, while global
simulation time continues.

The nested-group contract is owned by [groups.md](groups.md); implementation acceptance passed for V4
preview 3.

A parallel [rendering experiment](history/rendering-experiment.md) was authorized at that stage: isolated
WebGL2 heatmap/fill/levels and worker-owned OffscreenCanvas comparison, retaining CPU field authority. The
later ratified production direction is the greenfield WebGPU main described above; the experiment record
remains historical evidence, not the current production plan.

Precision clarification: internal calculations must not be deliberately rounded to display decimals. Ordinary
floating-point storage/arithmetic, including Float32 for GPU field computation, is acceptable; the priority is
coherent, artifact-free visuals. The parallel rendering experiment now includes GPU-native sampling.

The user authorized parallel isolated [2D field experiments](field-experiments.md):
shape/distance/warping/hillshade, vector flow/tracers/particles (ribbons have since replaced tracers), and
stateful reaction–diffusion/waves/continuous cellular automata. They do not block the next V4 intermediate;
production integration follows demonstrated value and review.

The user inspected the parallel experiments, especially Flow, and requested integrating all viable
capabilities into the explorer. The model, interfaces, ownership, execution and rendering foundation were
reassessed for a coherent 2D Field Explorer; the current target and acceptance are in the greenfield sections
above and on the project board. Preserve useful behavior and return consequential architecture/semantic
choices for ratification. Classes versus plain data/functions remains an architectural choice, not a
requirement to create a hierarchy.

The user delegates implementation of architecture choices that have a clear evidence-backed answer, while
genuine consequential trade-offs still return to the user. Finish with GUI refinement across the integrated
capabilities. Preact + `@preact/signals` is now selected. The approved direct dependency allowlist is
`preact`, `@preact/signals`, `vite`, `typescript`, `vitest`, `@playwright/test` and
`@vitest/browser-playwright` and the subsequently approved `vgpu`, using latest stable versions with a
lockfile; any other direct dependency needs approval. Build output must be a static site suitable for GitHub
Pages, including project-subpath asset handling. Historical standalone archives are retired; release evidence
remains in this document. The current entry uses the static delivery contract above.

After integrating the field mechanics, curate the predefined scenes to showcase distinct features with
attractive dynamic behavior. The user explicitly permits consolidating duplicate scenes during this pass. Fun
is a goal: assess engaging pointer/brush/force/emitter interactions and useful appearance options, then finish
the cross-feature GUI refinement. Auto analysis should follow every new field frame rather than a separate
updates-per-second setting; smoothing is Attack, Hold and Memory on scene time (fx-ziiy).

The user approved all four exploration tools: Undo/redo for object/parameter edits, save/reopen/share scenes,
seeded bounded Remix, and interactive point/line/time probes. This supersedes the earlier saving/import/export
deferral. Integrate them with the accepted definition/runtime ownership and static/offline build contracts.
Dynamic scene curation, engaging interactions, viable useful appearance additions and the final GUI pass are
committed parts of the broader integration work.

GPU is now the committed production compute/render target. The user explicitly cancelled further optimization
of the native CPU sampling path and accepts its measured interim Terrain512 regression (~8.2 to 10.2 ms versus
the V3 checkpoint) while the next intermediate retains that path. CPU control/UI work and reference tests
remain necessary; a duplicate full native CPU production backend is not required. Do not describe the interim
regression as repaired.

Scope implementations and acceptance to realistic use throughout the project. Favor useful visuals, ordinary
interactive scenes, hours-long sessions and plausible input/lifecycle failures. Do not add numerical
machinery, architecture or release gates for fantastical magnitudes such as a 1e20-second clock. Retain
meaningful feature coverage and integrity; this is a direction to remove speculative complexity, not useful
behavior.

CPU optimization is limited to work that remains on the CPU in the final architecture, including
object/control work, UI, serialization and required messaging/planning. Keep reference-only and GPU-bound
implementations correct without spending performance scope on them. Use pnpm, a pnpm lockfile and a pinned
package-manager version; do not introduce an npm lockfile.

Built-in stateless animation must continue when an evaluated sample is invalid: leave that sample unavailable
and report captured diagnostics, rather than pausing or rolling back the whole native scene. Authored edits
and evolving simulations retain transactional recovery. Native Auto and observations are separated from the
per-frame CPU readback barrier while preserving numerical meaning and captured frame identity. The current
greenfield source implements native submission/observation separation, GPU Auto/statistics, direct native
rendering and captured recording/controls. Captured controls, labels, cells and probes retain their actual
clocks. Current source component GPU6 and controller2 cases pass. The mounted-main GPU gate is partial:
Chromium1/1 passed; headed Firefox1/1 failed because render capture was missing, with timing-span drops
reported. That Firefox gate is at its two-attempt limit after independent challenge, pending renewed user
permission. Focused Clear is accepted in source: 4/4 units, 2/2 actual-GPU browser tests, and
app/worker/tooling typechecks pass; the two older controller fixtures were resolved on 2026-11-03; release
acceptance is not implied. The served 84-module/77ms candidate now includes submitted viewport, Clear, CPU/GPU
diagnostics and policy-guard changes; its bounded static gate passed4/4 in5.6s across Chromium and headed
Firefox. That gate does not close the separate held Firefox render-capture case or the Charge dance glitch.
Integrated current-source playback/presentation performance and full product acceptance remain open. GPU
timing transport is implemented; held capture verification remains open; no sustained-FPS claim is made.

The accepted technical integration direction is owned by [architecture.md](architecture.md): one spatial
document, typed field outputs, separate evolving state, GPU execution/rendering on the main thread (moved
there from a worker, fx-xp38). The independent review supports those boundaries; moving-object Undo follows
the ratified authored-setup/restart rule above, with implementation still due. Remaining choices and
per-family activation gates are tracked on the project board. Tooling preparation is separate from product
acceptance; it does not establish whole-main release readiness.

The user approved dprint and its web-language plugins, then requested a stronger maintenance/adoption bar and
reconsidered formatter selection. Oxlint is approved for safety/correctness checks, without style rules.
Plugin versions should be visible in package.json/pnpm outdated where npm packages exist. The tiny wasm-fmt
WGSL wrapper is rejected. Biome was approved for an isolated formatting trial; the latest explicit direction
is to apply Vite+ directly to the working project, without a temporary copy, and verify it there. Use Oxfmt's
native import sorting and always parenthesize arrow-function parameters. The full authored-project formatting
pass is approved; keep generated output excluded. Keep pnpm, static hosting, explicit app/tooling typechecks
and current useful product behavior. Do not silently adopt third-party formatter plugins or use a migration to
weaken browser checks.
