# Desktop presets, scene card and Physics panel

Design target for E1–E3, F1 and H1 steps 9–11 of the Field Explorer desktop handoff. The first production
slice opens Droplets with live Glow lines, a folded drawer and the open scene card. It applies Calm and Lively
to the same motion settings the Objects inspector edits, and changing Threshold uses the dock's existing
policy. A Flow slice then exercises two different solvers and different native outputs. This proves the
catalogue, role and edit boundaries before the remaining types use them.

## Owners

| Value                                                                   | Owner                                                           | Lifetime                             |
| ----------------------------------------------------------------------- | --------------------------------------------------------------- | ------------------------------------ |
| View subject, authored Look and last applied Look preset ID             | Workspace view                                                  | Recipe and slot                      |
| Last applied Setup ID and the settings it changed                       | Authored scene, with each physical value on its existing object | Recipe, slot and one scene Undo step |
| Your look, selected views and open picker                               | Explorer                                                        | Mounted page                         |
| Whether the title card is folded and the drawer's disclosure choices    | Browser settings                                                | Browser                              |
| An available variant, effective draw, edited-label diff and dial target | Derived from the accepted scene and current view                | Recomputed                           |

Workspaces keep the authored Look when an output or a layer is unavailable on the current subject. The runtime
derives the effective Look and retains the reason for the unavailable choice. A temporary hover changes only
drawing and uses the existing preview admission rules. Leaving cancels it. The Setup picker previews the
explanation and restart consequence as text. Activation is the only route that changes physics.

The E1 rule and the existing [Undo contract](architecture.md#editing-recipes-and-ui) govern history. Setup
writes are one scene transaction and changing a Look stays outside the journal. The generic E3 Undo wording
applies to scene writes. A failed setup leaves values, label, evolution and journal intact.

## H1 step 9 model capabilities

**Sibling output.** Extend the authored Look quantity with the E3 subject-object form, using the same output,
type and derivation rules as a normal output selection. Resolving it joins the selection to the subject's
object ID and validates the real published output using the admitted document. A view-relative derivative
instead starts with the complete subject, including its derivation. Keep those two authored identities
distinct through copy, equality, scale grouping and recipe validation. Resolve before building draw, legend
and probe requests. The existing named grid output contract answers whether the sibling exists. Applying a
preset with absent required outputs omits the choice. Optional layers drop at application, and the authored
sibling relation survives subsequent subject changes. If the new subject cannot publish it, reuse the existing
field/layer fallback and explanation without rewriting the saved Look.

**Contour value.** The contour layer's optional `at` accepts a finite number or the wet-threshold role and
sets the value of its threshold line. The effective contour request gets this value after resolving the
contour quantity. The wet role reads the resolved grid's row metadata and exists only for that row's wet
output. A missing role makes the explicit line unavailable. Absent means the existing per-view policy and
Breathe path. Ordinary contour geometry can use the explicit value while the dock, analysis, legend policy and
threshold sampling continue to use their existing owner. The same authored line goes through the live pane,
preview, Morph and slot still. Keep the line value separate when packing the GPU draw uniforms so the
effective view-policy frame cannot overwrite it. Verify a wet-to-dry transition crosses the chosen value with
the actual Depth mask enabled.

**Reynolds length.** An LBM grid owns an optional authored characteristic length in world units, with the
current 0.1 default when absent. A scene can specify a different length on its LBM grid. A single scene-wide
length would couple distinct grids brought into the same scene. The grid inspector uses the existing document
edit path and the readout and Flow setup resolver use the same value. Length sets the definition of the
displayed and requested Reynolds number. The solver still consumes viscosity and inflow. Re targets compute
viscosity from the grid's accepted inflow and length, validate before admission and report a concrete
corrective action when the supported parameter range prevents the target. Changing length alone does not
restart or rebuild the grid evolution. Use the current grid validation and copy paths to bind its storage to
the LBM family. Update the existing field experiments documentation when the authored setting lands.

**Orbit velocity.** Share one authored calculation between the selected body inspector and Gravity setups.
Resolve the selected moving Gravity body, its supported group and the heaviest eligible still mass through the
admitted document hierarchy. Use the runtime's force strength, softened force kernel and world/local transform
conventions. Refuse ambiguous or absent centres and unsupported motion. Use the specified tangential circular
velocity and sqrt(2) escape multiplier only outside the pair's softened core. Inside it, explain that the body
needs to move beyond the core before this approximation applies. The edit resolves after any earlier queued
changes, then writes the existing initial velocity through the spatial edit path. Undo and Redo replay the
accepted velocity.

## Catalogue and activation

The handoff JSON is the catalogue input. Its rows are templates. Water's zero level count becomes a disabled
level component and Gravity's bounds role resolves before a template becomes a production Look. Lower
prototype frame flags to the model's frame setting and validate the resulting Look as usual. Make the JSON
available in a clean checkout and validate it in the normal build before producing typed production data. Keep
one row per declared type and one definition per preset, dial or comparison. The generator validates IDs,
solver and role coverage, referenced variants and the supported configuration keys. Runtime code should not
interpret display hints or arbitrary property paths as setters. Resolver code for a formula or role stays
alongside existing model helpers; the catalogue selects that code and supplies its values. Cases requiring
later primitives stay absent from the picker with their coverage reasons in [GUI adoption](gui-adoption.md).

Simulation type comes from the view's subject and its admitted object. For grids use the registered solver and
for other objects use the E1 precedence across producer, aggregate and motion. A type only describes the
catalogue family. Eligibility and defaults inspect the actual solver, outputs and resolved roles. Presets may
share a label across Flow variants without requiring Pressure on a solver that lacks it. An exact wave emitter
and the grid it drives share the Wave family, while a setup is only offered if its unique target exists. A
role walks the existing grid bindings or known scene target. A missing optional target removes its control and
the Physics panel explains why. An ambiguous required target refuses the transaction. A compare pair gives
each side its own subject and complete preset, using the existing view validation and Grid/Wipe layout.

The workspace view keeps its last applied preset ID through edits. The label compares the resolved full preset
Look with the authored Look on the current subject. Explicit values equal to the implicit defaults count as
the same setting. Added or removed layers and edited quantity bindings still count because Show replaces the
whole Look. A custom Look with no applied preset has no baseline to compare. Applying a Show replaces the
whole selected Look. The scene card and Look share the preset choices, with live hover previews resolved
separately for each selected pane. Type choices use chips for up to six presets; larger sets open a list. The
preset a scene opens in is chosen from the start and leads back to the opening Look: it is the Show preset
that draws the same picture, its streaks, glow and color bar aside, and otherwise the opening view, listed
first and named per scene by what it shows (`openingViews`; **Original** where none is set). Views that mean
nothing on a scene are left out there (`droppedViews`). A Show preset that changes nothing in a scene is a
defect. Other presets holds the global Looks. Global picks store their origin alongside the authored Look so
the name and edited state remain meaningful after editing or saving.

An edited previous Look can be restored through a transient Your look chip in that view until its next Look
replacement. Restoring consumes the chip and returns the previous preset identity with the authored Look. An
accepted scene replacement clears the chip for that scene. Multiple views can show Mixed from their resolved,
visible differences. Keep current look preserves authored values and latent output choices across scene
changes. With it off, authored scene defaults follow the handoff and the other preset-derived views resolve on
their new subjects. Only values actually saved by a recipe or slot are restored on open.

A Setup resolves against a single accepted document and produces a typed batch of existing owner edits.
Represent the last applied Setup by catalogue ID on its canonical authored target, independent of the current
diff. A grid setup anchors to the grid, and a body-velocity setup to the body it writes. This identity changes
in the same accepted scene batch and inverse as its settings. Applying multiple values must reach the ordinary
controller command pump and runtime validation in one step. A solver that changes initial conditions restarts
exactly as the existing edit path defines. If a new setup needs a combined restart and edit that existing
operations cannot express, validate and admit both together in the runtime operation rather than issue a
second UI command after the edit. Do not reset the scene clock to implement a one-grid restart. Undo and Redo
replay the same initial-condition restart when needed. The compact Setup button opens the shared preset
choices, with hints and the restart consequence on each available choice. Blocked choices explain the missing
role or constraint next to the picker. The button names the applied Setup and derives its edited differences
through the same resolved plan that would apply it. A dial shows the owning role and the inspector's setting
name and uses the same intents and gesture history as that inspector.

The Physics panel resolves its Setup from view A and the family's selected roles. The Objects inspector
resolves its Setup from its single selected enabled Living object, independent of what view A shows. An
inspector intent carries both that selection and the canonical object that owns the setup. The controller
checks both against the accepted scene before queuing and again before applying the edit. The Wave grid
inspector can choose a bound emitter without changing the selected object or view A.

Droplets' Calm and Lively both use Drift. Activity scales its pace around the default 0.4, where the authored
velocity gives the original speed. Zero activity is quarter pace. Pointer throws and slingshots supply an
actual launch velocity in scene units, which the integrator converts when it stores Drift's unit-pace
velocity. The motion inspector and the Physics panel edit the same member setting. A Setup changes only the
member fields named by the catalogue, including when the group inherits other settings.

Materials are role-aware document edits. A material on a bound input changes its existing physical values and
its authored skin in one batch. A decorative prop applies the skin through its existing edit and has no
physical binding. Expose material choices through Objects › Looks like alongside its current skin-only
choices. Derive availability from the selected object's accepted bindings. C3's Glass choice stores an
authored Wave material on the object. Where a Wave Index binding uses that object, its positive field gives
the footprint and the material supplies the index of 1.5. The grid reads a contribution of 0.5 within that
footprint. A physical choice without defined values for the affected roles stays unavailable with a
description in the adoption notes. Ambiguous mappings also stay unavailable. Undo restores both the prior skin
and material.

Quality and Units keep their existing owners. Quality applies scene and browser settings and uses the shared
edited preset label and reapply action. Fade unresolved belongs to Field › More and saves with the Look.

### Gravity Setup

Choose one enabled Gravity body in Living. Stable orbit applies Throw release and the same authored circular
velocity as the Objects inspector. Escape applies the authored escape velocity and keeps the release mode.
Slingshot changes release only and does not require a still center. The Setup pick is one history entry, and
Undo and Redo restore the accepted velocity, release binding and preset origin together.

A body's release can override its parent's release while continuing to inherit its other motion settings. Pull
strength edits the Gravity group's member settings. Trail length edits view A's Look, with zero hiding Trails,
and Accuracy edits the scene's slice rate logarithmically and labels the three reference values from Quality.

## Scene card and opening

The scene card at the left of the stage is for playing: a hint, the scene's versions, up to four sliders, a
few choices and switches, the selected object, then Show and All settings. It is open on a first visit, and
its fold persists through existing browser settings. All settings opens the Physics panel, which holds the
full set: the description, Setup and every dial with its number box, the scene list, seed, mutation and
recipes. Both read the same accepted scene and view A.

A scene names its card's controls in the `play` record beside its hint (`model/scene-play.ts`), and
`model/scene-controls.ts` finds what each one sets; a scene without a record and an opened recipe show the
first dials of their kind. A control that has nothing to set in the scene is left out. A slider shows its
physical value; one with a word at each end shows it small beside the label. A slider on a wave front moves
all its emitters as one Undo step, and one marked `replay` starts the scene again on release, for settings a
scene reads only at its start. A choice swaps objects that take each other's place, such as the two vehicles
of the drafting cars, and a wind slider moves a tunnel's inflow and lattice speed together, which keeps its
steps a second. `again` adds a button that starts the scene again with its edits kept, such as Fresh sheet. A
choice with `list` opens as a list instead of a row of chips, and so do the views and versions where the card
would not fit otherwise. `events` adds buttons that make something happen in the running scene, such as a
charge at a tower's foot. A press sends the event's name to the scene's grid (`trigger` of its adapter),
changes no setting and leaves no Undo step, so it can be pressed again at any time. A single one stands above
the sliders. Nothing that happens once starts by itself: a scene whose button sends `startEvent`, such as
Earthquake, stands as it opened (`waits` of its grid, which then takes no time) until the button is pressed or
a hand sets it off, by a click on the grid or by dragging what it starts from. After that a `replay` slider
sets it off again with its new value; Replay puts it back to wait. The record is catalogue data and is never
saved. Saved workspaces and shared links keep their accepted authored content. The first-run affordance does
not define a separate mode or initialize a second copy of settings.

## Delivery and evidence

1. Wire model capabilities into actual render/edit consumers and verify an independently configured contour
   line, a saved LBM length, and two distinct outputs of the same object. Keep the current recipe parser
   strict. A replaced saved shape is refused by the existing old-format path.
2. Land the typed catalogue and shared application through the Droplets scene card and Physics panel. Verify a
   Show changes the field on screen, Setup Undo restores its accepted values and origin, and a dial reaches
   the same value as its inspector. Extend the same path across types, including Flow Pressure availability,
   Water's wet contour, Gravity's authored speed, and a setup on an initial-condition solver. On a compatible
   Index input, verify glass changes the admitted index and the skin together and one Undo restores both.
3. Land the stage placement and opening defaults. Use real Chromium and Firefox Playwright at 1180 and 1440
   px. Compare the same scene, frame, Look and drawer state with both handoff examples. Check reload, recipe
   and slot recall, a disabled output, Keep current look, comparison and the edited-label recovery.
