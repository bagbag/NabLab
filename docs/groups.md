# Nested composition and motion

## Ratified outcome

Nested groups belong in V4. A user can combine sources differently within groups, give groups/member sets
distinct dynamics, move a compound object, override inherited motion per source/subgroup, and disable a
subtree. Preserve static-site delivery, existing functions/layers/Looks, undoable edits, and performance of
the final retained execution paths. The user accepts the measured interim native-CPU Terrain regression while
the GPU production path is built. Temporary selection is distinct from persistent grouping.

Walking cases: Holes is a stationary base minus a Max group of positive cutouts swarming under damped Gravity;
where cutouts overlap the hole stays one flat-bottomed hole (fx-7jh). Carbon-12 has Core and Electrons groups
inside Atom; core and electrons use independent defaults, while Atom can move as a unit. A wave/noise group
can combine with another field. Charge dance retains its orbit default. Source offsets, enabling, palette
bounds and Subtraction continue working.

## Ownership

Use one canonical tree whose leaf nodes own source data, rather than a second source registry plus membership
references. Unique stable ids identify every node. The existing UI `sources` list can be a derived traversal,
never a second editable owner. New `composition.ts` owns tree validation, poses, immutable edits, hierarchy
motion and compiled reductions. `field.ts` remains the owner of leaf formulas and the optimized sampling
kernel.

Source nodes extend the current source data with local rotation and optional motion override. Group nodes own
children, combination, enabled, local position/velocity, uniform size, rotation, strength/offset, own motion,
and member-default motion/settings. Local coordinates remain normalized about parent center .5. Group
transform maps local points by uniform scale, rotation and translation. Sources own local radius; derived
world leaves supply effective center/radius/rotation to sampling and picking. No DAG/shared-parent/cycle
support.

Root is a group. Its default transform is identity, own motion stationary, and member default is the existing
scene motion. Global Field combination edits root combination. Groups default to stationary own motion plus
inherited member motion, avoiding accidental double movement on grouping. Every source/subgroup may override
the parent member default. A group's own motion acts on its pose among siblings; member defaults act on
immediate children. Explicit inheritance resolves outward, never to the node's own motion.

## Evaluation and numerical behavior

Compile the active tree once per job: world leaf poses plus postorder group reductions with reusable scratch
arrays. Evaluate each leaf once per grid point; reduce node values without per-point allocation or retaining a
matrix per leaf/group. Extract/reuse the existing native Gaussian/noise preparation kernel. Flat identity-root
sampling retains the existing fast path and numerical behavior. Rotation zero preserves that path; rotated
anisotropic/noise sources can use the generic path initially.

Influence groups combine by Sum, Mean, Max, Min, Strongest, Saturating sum, Product, RSS or Subtract.
Strongest takes the child of largest magnitude with its sign (the first on a tie). Saturating sum is
k·tanh(Σ/k) with a Level k above 0 (slope 1 at zero, odd, bounded by k); a Level exists only on it, and the
group's strength and offset apply after. Max and Min take an optional blend (width in the group's value units,
profile cubic or circular, the smooth kernel of shape groups); without one, or at width 0, they are hard, and
a blended group folds left in child order. There is no RMS: rss/√n gives the same picture under Auto. Nested
subtraction (a base minus a Max or Sum group of cutters) needs no further method.

Each node's scalar output is strength × (combined/function value + offset), with no numeric limit on the GPU
(fx-i9w). Disabled subtrees never compile/evaluate their custom code and do not advance internally. For
Subtraction, the first child's base stays zero when disabled; remaining active children are subtracted. Mean
counts active direct children, including an enabled empty group whose reduction is zero before its own
gain/offset. An empty group is still a logical motion actor with a small fallback radius. Grouping is an
explicit compositional operation: Mean/Subtract/nonlinear group modifiers may change the field. Preserve world
poses when grouping/reparenting/ungrouping; do not invent hidden weights to make all reducers associative.

All scene session requests use one serialized tree contract; legacy flat public sampler methods can wrap an
identity root. Numeric results remain transferred buffers and public scalar matrices remain ordinary rows.
Full sampling still validates every enabled node before an isolated preview commits. Disabled ancestors
suppress preview. Isolated preview retains ancestor geometry but evaluates the chosen subtree independently of
ancestor scalar gains/offsets. Color/phase views validate leaf scalar outputs before applying ancestor
diagnostic gains. Stable accumulation handles large weights in a cancelling scalar tree. Color/phase views use
effective leaf poses and ancestor gains; they remain source-contribution/phasor views, independent of
nonlinear scalar reducers. Group DC offsets are not invented wave phases.

Recursive interval bounds apply the same reducers and node modifiers. Typical estimates advance the same tree
motion code used by playback. Stress estimates and native bounds remain explicit alternatives.

## Motion and editing

Motion domains are independent similarity frames mapping a unit motion box into parent coordinates. They
travel with the containing group. Local poses may lie outside the parent's unit square; finite poses must not
fail or clamp merely because of reparenting. Structural edits transform domain frames, velocities,
orbit/wander paths and poses to preserve world geometry. New ancestry supplies inherited motion; explicit
overrides remain explicit. Geometry preservation does not promise identical subsequent trajectories because
sibling interaction scope and inherited defaults can change.

Every controller reads the same immutable start-of-substep tree snapshot, proposes updates only for its
targets and commits together. Pair interactions include enabled immediate siblings, including stationary
neighbors. Gravity and Coulomb siblings are the exception: they step together in fixed slices through one pair
loop (`advancePairBodies`), with the other siblings as fixed masses, and merges and bounces act between them
by the collision setting (fx-80s96, built in fx-r9c). An object a merge removed is gone from every marker and
ribbon seed until Reset, and from every combine as a disabled one is, except under Sum, Saturate, Subtract,
RSS and Strongest, where zero changes nothing: there it keeps its place in the program at zero strength, so
the merge changes parameter words and never recompiles the shader (fx-nyt9u); massless members (groups,
non-scalar sources) never collide, so a merge never takes a subtree. The
[magnetic-field rule](field-experiments.md#magnetic-field) keeps neutral Coulomb survivors and limits Merge to
bodies with the same motion law; mixed Gravity/Coulomb pairs may Bounce. A target's controller may normalize
sibling actors into that target's motion domain, but must never advance those neighbors hypothetically. Parent
and child proposals use old transforms in the same substep; committing local poses then carries child motion
with its parent. Reuse the current numerical kernels by exposing an actor/target boundary. Disabled subtrees
freeze pose/path state while global simulation time continues; enabled ancestors may still carry their frames.
A canvas drag holds its targets: a held object keeps its pose and a held mass only pulls, and on release the
step sets running velocities by the Release setting (fx-oi6xf, built in fx-8p79r). The authored
`initialVelocity`, in the parent's units, is a spatial transform property: the velocity arrow patches it with
Undo, and the edit also sets the running velocity (fx-b4e7k).

Canonical edits return a fresh tree, preserving untouched branches. Grouping selected nodes uses their lowest
common parent and preserves world transforms and motion path geometry. A cycle, duplicate id, invalid
reference/transform, or failed sample leaves the last committed tree intact. Source creation targets the
active group; removing a group removes its subtree. Source capacity counts leaves (32 in the UI), not group
headers.

The tree replaces the flat source list with indentation, group expansion and separate selection/enabling.
Selection is an antichain: selected ancestors subsume descendants; unchecking a descendant expands the
selected ancestor into remaining selections. Single-group inspection shows group combination, frame and
own/member motions. Leaf inspection shows function family/variant and source influence. Mixed selections show
only compatible common controls. “All sources” still selects leaves for bulk source editing.

Canvas handles appear in Edit for active selection: position, size, strength and rotation. Handles keep
compact screen sizes independently of object size/zoom and show values plus hover/drag feedback. Alt at
gesture start selects fine adjustment. Source handles affect source properties. Group selection boxes use
descendant positions/radii in the group's orientation, with member highlights and a grip at the box center.
Group scaling/rotation retain that visible center through parent-frame conversion, adjusting the group frame
while preserving local child geometry and motion domains. The group's own motion bounds constrain this
compensating translation using the same rule as dragging; a status message identifies the limit. Selection
alone rewrites no frame. Multiple selections share a Move grip; compatible property edits remain in the
editor. Preserve shared camera/input transforms, clipping and coalesced updates. Picking normally selects
leaves; explicit selected-group handles move the compound object. Broader GPU, recipe and field-family work
follows [architecture.md](architecture.md).

## Acceptance

Tests cover nested scalar reduction, parent transforms, first-child subtraction, disabled invalid code,
inheritance/overrides, immutability, membership edits and preview atomicity. Real browser checks exercise
grouping/ungrouping, per-group dynamics, canvas handles, Source/Group editor, and linked comparison. Capture
Holes and Atom at several times. Compare flat Terrain 512 update/draw costs against V3 and label actual
remaining regressions. Keep tested working intermediates available and make a coherent reviewed commit.

## Review resolution

Independent design review retained the canonical tree. Its three required changes are incorporated above:
explicit motion domains, simultaneous controller proposals from a common snapshot, and separate diagnostic
gains. The user ratified travelling bounds and following new inherited defaults on reparenting. Implementation
is published in V4 preview 3: 459 model/worker/UI tests and independent integration review pass, with actual
Chromium/Firefox and desktop/emulated-touch acceptance. The measured interim Terrain512 CPU regression is
accepted, not repaired. Broader typed-field/GPU integration is governed by [architecture.md](architecture.md).
