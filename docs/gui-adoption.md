# Field Explorer desktop GUI adoption

The updated designer handoff defines the desktop layout from 1180 px wide. The adoption follows the working
increments in H1. The production renderer and the existing owners of scene, view and runtime state apply
throughout.

## Items requiring a separate design

H1 step 12 leaves these features out of the adoption until their interaction and state rules are settled.

| Item                        | Reason                                                                                    |
| --------------------------- | ----------------------------------------------------------------------------------------- |
| Touch verbs beyond Drop     | Each verb needs a defined effect and checks on the grids that support it.                 |
| Time average                | The averaging window, its reset and what a probe reads still need definitions.            |
| Needles and Dots            | Their density controls and legend need a design.                                          |
| Drag reparenting in Objects | Moving between parents needs a contract for inherited motion and Undo.                    |
| Physical props              | Collision, flow obstruction and probe visibility need rules for the affected simulations. |
| User-authored presets       | Browser-local saving and later recipe storage need a design.                              |

## Export PNG

The layout leaves the export button pending `fx-yxrd3`. The existing export proof can capture native field
panes and GPU ribbons. Object Trails are rendered in a separate SVG layer, and the open decision determines
whether exports include them.

## Group selection shortcut

G is reserved for grouping selected objects. Moving selected objects into a different parent needs the motion
and Undo contracts in `fx-egv1w` and `fx-s4jpf`, which also apply to drag reparenting.
