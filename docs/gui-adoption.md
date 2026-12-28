# Field Explorer desktop GUI adoption

The updated designer handoff defines the desktop layout from 1180 px wide. The adoption follows the working
increments in H1. The production renderer and the existing owners of scene, view and runtime state apply
throughout.

The [desktop scene presentation design](scene-presentation.md) specifies H1 step 7. The
[desktop preset design](desktop-presets.md) specifies H1 steps 9–11.

## Items requiring a separate design

H1 step 12 leaves these features out of the adoption until their interaction and state rules are settled.

| Item                         | Reason                                                                                    |
| ---------------------------- | ----------------------------------------------------------------------------------------- |
| Touch verbs beyond Drop      | Each verb needs a defined effect and checks on the grids that support it.                 |
| Time average                 | The averaging window, its reset and what a probe reads still need definitions.            |
| Needles and Dots             | Their density controls and legend need a design.                                          |
| Group reparenting in Objects | G, drag, Ungroup and Move to need the same world-pose, velocity and Undo contract.        |
| Physical props               | Collision, flow obstruction and probe visibility need rules for the affected simulations. |
| User-authored presets        | Browser-local saving and later recipe storage need a design.                              |

The updated E1 keeps Quality scoped to the scene and browser. Fade unresolved is saved with each view's Look
and edited under Field › More. The [Quality section](architecture.md#quality) names the preset, shows the
differences when edited, and lets the player reapply it. Opening a recipe infers the starting label from its
scene values, with Default as the fallback. Recipes carry the actual scene values. Once you apply a Quality
preset, the label follows that choice while you edit the scene.

C3 names several physical materials by example. Where it gives a qualitative property such as low Wave loss or
high Heat conductivity, a material preset needs a defined role-specific value before it can change the
simulation. Existing skin choices remain available.

## Desktop stage

One screen serves everyone: a large scene, few clear controls, and every expert tool one or two clicks away.
It replaces the handoff's stage with its fixed drawer, threshold dock and Slots strip.

- **Left:** the scene's name, All scenes and the scene card. The card folds; folding is remembered in this
  browser. Scene-specific controls such as the optical adders' inputs are part of the card.
- **Top:** the toolbar. Tools used less often sit under More. The view selector and layout appear with two or
  more views, and a tool's own options appear below the bar while it is active.
- **Right:** a rail that opens one panel at a time. A panel hides without unmounting, so its state survives.
  The threshold and its policy are in Measure, and diagnostics in Engine. Errors stay on the stage whatever is
  open, folded or hidden.
- **Bottom:** playback at the left, then clock, speed and the look layers this scene can draw. Each layer chip
  switches its layer, and the arrow beside it opens the same Basic controls as Look. Exact speed, Step,
  Fast-forward and Loop are under More.

Text and every size in rem are the same on every screen, 15 px at the browser's usual setting (user,
2026-12-26: growing with the window made everything too big). The panels are nearly opaque and have no
backdrop blur, because blurring the running canvas costs every frame. Below 901 px the parts stack in page
flow.

The scene keeps clear of the card, the toolbar, the strip and an open panel, following
[the view rule](architecture.md#view). A scene that fills the window, such as Gravity sandbox, still runs
behind them. With two or more views the grid of views takes the space between the controls.

The playback clock's ruler follows elapsed scene time and the selected loop. It reports progress without a
seek action. Reset restores the loaded scene, while Replay keeps edits and returns the simulation to time
zero. Shift+Space steps one slice, Shift+R replays, and [ opens or closes the panel. The shortcut sheet also
lists Find, extending view selection and panning in any tool.

Hand selects the thing you click and moves the thing you drag. Clicking never switches anything on or off. The
wheel and pinch always zoom at the pointer. Numbered badges and their key show with Edit and while Objects is
open.

The live probe readouts stay in their own pane, beside the card and panel. The Ising magnet's temperature and
field are set on the card and in Physics, not on the stage.

The stage renders the active Look and accepted scene state. Droplets uses the Blue–sand–rust ramp with a muted
neutral and the five softened sources, as the updated Explorer mockup shows. NabLab's Sink formula supplies
their spatial profile after converting the handoff's source width to its radius convention. The sources move
through NabLab's Drift model during playback.

The Look panel starts with separate Preset and Subject blocks. Both keep their controls discoverable in Find
when closed. A layer's compact Quantity control names the reading when it differs from the subject and
continues to offer the same grouped binding choices. Look and the bottom strip list layers the selected views
can draw from their subjects or authored bindings. The panel folds the other layers under Not for this
simulation with reasons and any available quantity rebind. With several views selected, a layer's controls
skip unsupported views. The Look picker and shared Look numbers show mixed states. Other native controls show
the first applicable view. The prototype's counts and per-view option details would need each control to
resolve the choices and value against every selected view's quantity. Trails are offered when the scene has
moving objects or recorded paths.

The checked-in [preset catalogue](../source/model/desktop-preset-catalogue.json) is a snapshot of the
handoff's `spec/presets.json`. The app build checks family coverage, variant defaults, Look references and
compare pairs. The handoff's `from` fields name existing examples in prose. Treat them as design notes while
lowering their supported behavior through the model.

The Show picker uses the selected subject's simulation family in Scene and Look. Flow Pressure requires a
named Pressure output. Stable Fluids omits it and its Speed preset leaves out the optional pressure contours.
Smoke needs an authored inlet line, which Drafting cars supplies; the other Flow scenes do not offer that
preset. Water's Sea preset draws the wet boundary from the grid's Depth mask and turns off level contours.

Wave Crests uses an explicit zero contour. Rhythm and Signal strength require the actual amplitude and
mean-square outputs. Scalar sums of wave sources publish only their combined value. Gravity's Potential well
and Fall lines use the scene bounds mirrored around zero. Orbits only turns off the field fill and shows the
existing markers, orbit paths and Trails.

Grid presets that show the solver's native reading continue to use it when a pane inspects another output. For
example, P waves reads Divergence on a pane showing Curl. Quantum's Average density uses the existing solver
average. Spins presents the variants for the selected Ising or XY grid.

Barkley Spiral tips needs the inhibitor output to locate intersections of the activator and inhibitor levels.
The grid publishes only the activator. Orbital Wave phase needs the scalar wave-source diagnostics used by
that drawing. Phase × density uses the view's native amplitude for phase and weighting. On Quantum, select the
amplitude to use it alongside the separate Hits and Average density presets. Nodes draws the real component's
zero contour and marks phase singularities. Ribbons and vector arrows use the view's own output, so a preset
that follows a sibling vector is available only when that vector is the view's subject. Gas dynamics
Streamlines appears on the Velocity view when Open edges and a positive inflow speed admit gas through the
left boundary. It applies ribbons seeded just inside that boundary over a dim Density layer. New ribbon births
follow the grid's current pose. The reflecting Sod preset has no inflow.

Flow Setup writes the current grid's parameters in one edit. Lattice Boltzmann presets use the accepted inflow
speed and characteristic length to reach the requested Reynolds number. A preset that would take viscosity
outside the solver's range is omitted from the choices and explains how to adjust inflow beside the picker.
Stable Fluids uses its separate buoyancy, dye fade and inflow settings. The Physics dials use the same
parameters as Objects. Ribbon density applies to the Look. Zero hides the ribbons and nonzero counts use the
renderer's minimum.

## Grid Setup differences

Shallow water reads sea level when it initializes. Calm sea, High tide, Low tide and Sea level therefore
restart only the water grid while preserving scene time. The tide presets are a fifth of the bound Ground's
Deepest. Tsunami changes the width of the next Drop. Gas temperature initializes particle speeds, so Cold,
Room, Hot and the Temperature dial reseed the particles.

Strong insulation remains unavailable. Its specified Conductivity clamp raises the maximum to 100, which
cannot reduce conductivity when the current minimum already permits zero. Heat offers Spread speed there.
Objects exposes the bound Conductivity maximum and the grid's advanced Drop width setting.

Gas-dynamics Mach targets require Open edges. The Sod scene uses Reflect edges, with an Initial pressure
region that supports Shock tube. The current stability bound includes inlet speed already, so Mach changes
retain the authored Speed margin. The grid validates the resulting speed and reports out-of-range targets.

Spin presets and the Temperature and Field dials set base T and h. Bound Temperature and Field inputs add to
those bases. The Physics panel identifies the bound dials as base values and presents the transition
temperature as a reference, without inferring the current phase from base T. Quench removes a bound Initial
state so the grid starts from its seeded random spins. Undo restores the input.

Wave Setup uses the grid shown in view A, or the unique Wave grid driven by the exact view's emitters. Wi-Fi
and Sound write the grid's units and a selected enabled emitter's carrier together. When only one emitter
drives the grid, it is the target. Scaled changes units and keeps scene frequency. Wave fields without a
unique grid have no units, resolution or Drop size target. Wall loss is available when Loss names a single
scalar object. A Loss group can contain several contributors with no unique strength to edit. The wavelength
readout uses the open-space carrier, and Raise Size uses the six-cell rule for the shortest wavelength among
all bound emitters.

Poisson Setup writes the existing Conductor voltage or Conductivity ceiling. Raising the ceiling allows more
contrast where the bound field reaches it. The Capacitor has a Conductor and Ground, with no Charge or
Conductivity binding.

Quantum Tunnelling and Reflection use the effective positive barrier along the authored horizontal packet row.
A supported Potential input is one stationary rectangular shape, directly bound or inside a hard union with no
other enabled contributors. The resolver evaluates the shape and the clamp at grid nodes ahead of the packet,
then converts the energy ratio using the continuum relation with the solver's kinetic coefficient. The
requested wavelength must span at least six cells to stay in the stencil's resolved range. Curved, moving,
mirrored, or more complex potentials need a separate measurement rule. Free flight zeros the supported bound
object's strength and remembers that object for Reset. Barrier strength shows the actual editable multiplier
and reports the effective peak separately, since the clamp can saturate. The Physics panel shows the
finite-barrier setups and strength control only when Potential is bound. One at a time requires a packet aimed
toward a detector to its right. Setup and the Momentum and Packet width dials restart only the Quantum grid.

Orbital Setup edits the terms of a visible orbital or the two members of an enabled coherent orbital sum. The
2p preset tips a central nodal slice side-on so its two lobes stay visible. Other slices retain their
orientation. Bonding and Antibonding write both 1s coefficients together when the members share a model time
rate. Tilt and Turn use the inspector's orientation and canvas-rotation convention. Brightness edits view A's
Look.

Signed Setup requires an actual Coulomb member group. Signed scalar fields without Coulomb motion offer Show
presets, with no magnetic or collision settings to change. Force, Magnetic field, and Damping edit only that
group's named settings. Wires, dipole sources and negative Gaussian charges identify Signed fields. An enabled
positive Gaussian charge also counts when an opposite charge shares its sum group. This gives both poles in
Dipole the same Show presets. An isolated nonnegative Gaussian still uses Scalar presets. A directly shown
Coulomb charge can reach the parent group's Setup and dials for the settings it inherits. An override on the
charge disables the affected group control there.

Scalar fields offer Threshold and Levels whenever those readings are available for view A. Setup writes the
shown scalar group's member motion, and Liveliness reads that same group in Drift or Attract. A directly shown
individual field has no member settings. The Physics panel explains which group the control needs.

## Wipe comparison

The Explorer mockup uses a fixed divider and an illustrative second still. For example, the Droplets mockup
shows a Wind tunnel still on side B. The running comparison uses both configured views of the same scene and
their shared camera, as D3 specifies. The divider starts at the midpoint of the usable stage and can move
across it.

D3 specifies an exact copy for Add view. The released comparison ruling fx-46o gives the new scalar view the
alternate contour mode so a difference is visible immediately. The default needs a separate decision before it
changes. Wipe works with either default.

The arrow beside Add view lists the catalogue comparisons available for the selected views. A pair applies two
complete Show presets in Grid. With one selected view it adds the other side. With two selected views it
updates both in stage order. Other views stay as they are. Ordinary pairs keep each view's subject. Exact vs
grid selects the signed amplitude of the grid's enabled emitter group for the first view and the Wave output
of the same grid for the second. It needs one identifiable driven grid and an active emitter binding. Wipe is
available when the stage has exactly two views.

## Objects tree and inspector

Setup is available in the Physics panel and in the heading of the Objects inspector for one enabled Living
object with a supported grid or motion setup. The inspector resolves roles from its selected object even when
view A displays a different subject. Both pickers use the same choices, refusal reasons and history path. If
the inspected Wave grid has multiple enabled emitters, choose the one the Setup should write in Setup emitter.
The Physics panel uses the selected emitter for that grid.

The tree shows the current scene hierarchy and a live object count. The authoring model enforces a 32-level
nesting limit. The Add menu can arm every supported placement family and decorative prop. Creating a
standalone grid still starts from a scene preset because its solver, lattice, inputs and shown output need an
initial setup. Adding a Paint layer to any scene depends on the shared paint-layer editing model.

The menu creates supported group kinds. Grouping, drag reparenting, Ungroup and Move to share the deferred H1
step 12 rules for world pose, velocity and Undo. The grid inspector still uses the existing inputs and mapping
controls. Direct outline and rebind controls on input chips need a shared selection action, and output buttons
need to use the same quantity routing as Look.

When scalar sources and groups are selected together, Common settings shares Strength and Offset if their
scalar outputs have the same units. Incompatible selections offer their compatible source-specific controls.

## Scene preparation

The stage shows the incoming scene's name after 300 ms of shader compilation. The current scene stays visible.
Scene selection, panel navigation and playback commands remain available. The pill shows the configured
dissolve duration when Morph is enabled and disappears on acceptance, refusal, or a newer request.

Object edits, placement, Drop and probe tools wait for acceptance. The objects and views they target still
belong to the outgoing scene while the incoming one compiles.

## WebGPU startup fallback

G1 uses the designer's Droplets still as a bundled image so the fallback can show the stage without a GPU. Try
again reloads the current address, including any recipe hash. Copy link copies that same address and offers a
selectable copy if clipboard access fails. The screen reports the detected device capability because browser
names alone cannot establish whether a device exposes an adapter.

## WebGPU device loss

A confirmed device loss after the first accepted setup offers Restart the renderer on the stage. A failed
attempt leaves the same setup available for retry. The explorer keeps its slots, scene previews and view
layout while it attaches fresh canvases. The new renderer opens the accepted setup paused at time zero, with
its authored history and existing code approvals. Generic terminal GPU faults still use reload.

Forced loss while Firefox is playing can stop animation callbacks before the renderer can restart. A bare
WebGPU page reproduced the stall by rendering to a configured canvas after device destruction and before the
browser delivered the loss notification. A fresh device alone does not recover the frame scheduler. The
explorer keeps the recovery notice and the accepted setup if the visible page stops receiving frames. The
successful Firefox recovery check pauses playback before forcing device loss; Chromium exercises loss during
playback.

## Refused edits

A rejected edit keeps the accepted scene and its Undo history. The controller pauses playback and reports the
refusal. The initiating control receives a brief amber ring; coalesced edits preserve every originating
control through the rejection.

The Wave grid inspector warns when bound emitters need a finer grid. Grid-size refusals show the requested
size and the size kept beside Size when that section is open. An alert reports the refusal while the inspector
is elsewhere or folded.

## Refused recipe loads

The app refuses older recipe versions and reports unreadable input separately. The accepted stage stays in
place. Copy the error offers selectable text when clipboard access fails. Browse scenes opens the catalogue or
returns there from Your setups.

## Empty stage

Living shows the empty notice when there are no field objects, props or scalar group offsets. Empty groups can
remain in the tree. Painted shows the notice when its samples and offset are zero. Add opens the existing
picker. Edit enables the brush. Browse scenes keeps the current setup until a scene is opened.

The dark stage background carries through to Morph and slot stills. X-ray and Analysis views continue to draw
their technical overlays on zero fields. Adding an object or painting restores the view's Look, and undoing
the last painted sample shows the notice again.

## Scene Browser shelves

F2 predates the grown catalogue. The browser adds a first shelf, Featured, for the best scenes, where it opens
for the opening scene and for featured ones, a last shelf for Bad scenes, and gives near-duplicates one card;
[scene-catalog.ts](../source/model/scene-catalog.ts) lists all three. Shelf and family numbers count cards.
The header counts normal scenes, further versions and Bad scenes separately. The scene card shows a Versions
row for scenes that share a card.

## Scene Browser previews

F2 calls for paused first-frame stills. The browser shows a ready-made picture per scene instead, taken by
`pnpm previews` at a moment when the scene shows what it is about: drawing them live blocked the page. The
selected-scene preview enlarges the card's picture. The prototype animates its illustrative detail canvas.

## Capacitor field lines

The Capacitor's scalar contours are equipotentials calculated by the Poisson grid. The C3 illustration shows
cross-gap electric field lines. Use the grid's Field output for the perpendicular electric field direction.
Rotating the authored plates to match the illustration preserves the closed box, gap and plate length.

## Waves on a beach

The shoreline and crests come from the running shallow-water grid. Its ground is a curved bay between a
headland and a point, with a sandbar, rocks and a breakwater that can be dragged while the coast stays in
place. Swell enters through the open edges at an angle, turns and steepens as the bed rises, breaks into foam
and runs up the sand.

Deep water and Shallows label the Depth chart only: on Real water, badges that follow the waves would cover
the picture. They report the sampled native Depth on a transect across the grid. Each label follows a wet cell
in its depth range. The site selection uses the whole transect so the camera leaves the labels anchored to the
measured water. Labels fade as their sites leave the visible pane. Paused frames, saved stills, and local Drop
use the exact updated depth. Touch gives feedback at the cursor where the drop lands.

## Sod shock tube

The C3 illustration shows all three fronts at once. The live density line has to resolve the expansion,
contact and shock before their labels appear. During playback the labels follow the latest matching density
read within 0.15 scene seconds. Paused views and saved stills require a measurement of that exact frame.

The dashed diaphragm marks the shared initial density and pressure boundary. It appears when one enabled,
aligned box in a hard union spans the tube's height. Other initial-region shapes can produce a different
boundary and do not imply a transverse diaphragm. The gauges read the solver's published Pressure at two
tube-relative taps. They use the simulation's values, 0.010 and 0.001 at restart, and leave the user's point
probe and the Density view in place. During playback they can lag by up to 0.25 scene seconds. Paused views
and stills read the exact frame. At 1180 px, zooming out reveals both caps when the retained camera crops the
tube.

## Wind tunnels

A body in a wind tunnel is painted along the edge the solver sees: its outline is read from the same shapes,
blends and frames as the Obstacles input. A ball's seams are only drawn. The wing and the cars stand in a
drawn test section; [field experiments](field-experiments.md#lbm) names what in it is only drawn. The wing
belongs to the grid and is bolted to its strut: the Tilt slider, the handle behind its tail and the
instrument's quick pull turn it, and Wing chord and Wing tilt are settings of the grid. It cannot be dragged.

The arrows show the momentum exchange read from the published lattice, eased over a few tenths of the time the
wind takes to pass the body. They are coefficients at the scene's own wind speed and grow with its square.
Each vehicle gets the force of the columns between it and its neighbour, so the arrows disappear while two
overlap. Paused views and stills keep the last reading. The live parts (arrows, scale numbers, pressure
arrows, tufts, tilt handle and the instrument) are elements over the canvas
(`source/app/wind-instruments.tsx`, `source/app/wind-lab.tsx`); room, wing and cars are on it.

## Earthquake town and Inside the Earth

The shader draws both pictures (`fields/field-art-quake.wgsl`), so everything moves with the simulated ground
in the same frame. In the town, the ground moves as a stiff plate: its displacement averaged over a house and
a half. Drawn motion enlarges the average over many houses, so the plate moves further but bends little more.
Everything that stands on it is stiff too. The house rocks over a corner of its foot, the tower's level floors
shift by the sway of their own oscillator, trees swing over their foot and the bridge deck bounces. The fast
part of the ground's speed throws them about on top of that. P waves are blue and S waves orange. The
Seismogram switch on the card (`record` of the grid) shows the trace of the ground below the seismograph's
hut; its P and S flags stand at the travel time along the straight way (`townTravel`), and so do the arrivals
and the distance in the colour key. The first waves come a little sooner, round the soft ground. The ring
round the Earth records what each part of the surface felt. The overlay adds the names, the colour key and the
shadow zones, which follow the quake.

The town has two scales: the ground is 20 km a world unit, which gives its rock real wave speeds, and what
stands on it 250 m a world unit, true among itself. At one scale for both a house would be smaller than a
pixel. The hills, fields, river and far houses are only drawn, and so are the beds in the rock and the
pebbles.

Damage follows from the largest force on the oscillator of a building at that place since the quake began:
tiles slide, the chimney falls, walls crack, windows break and the lights go out. It stays until the quake
starts again, and a dragged building shows the damage of its new place. Other houses stand along the surface
to compare, each damaged by the ground below it. The words over the buildings (`app/quake-skin.ts`) read the
same forces back from the grid. Dust hangs where the ground moved fast, and birds leave two trees when the P
wave arrives. Camera shake is a switch on the card and a grid setting; it is off, without a switch, where the
system asks for reduced motion.

House, tower and seismograph settle on the ground when dragged, and the quake stays inside it
(`model/quake-ground.ts`). Releasing the star, or clicking it, starts the quake again. A Look with a Field
layer shows that field in the ground instead of the two wave colours. Point and line probes read the shaking
in the recommended Look too, and a point probe shows the seismograph recorder.

## Glass lens

The Focus label follows the brightest resolved region in the actual mean-square wave plane. The default view
shows the instantaneous wave, so the label can sit between the crests visible at that moment.

The glass outline follows the positive Index footprint of the two-circle group, with a badge showing its
refractive index at the centre. The bundled lens starts at about n 1.78. The emitter bar spans the enabled
elements of the bound plane-wave source.

Objects › Looks like offers **Glass material · n = 1.5** on an enabled shape or two-circle intersection that
supplies a single Wave Index input. It sets a uniform index inside the positive field and applies the glass
skin in one Undo step. Rebinding the grid leaves both choices on the original object. **Use field index**
restores the varying index while keeping the skin. Skin-only choices leave the physics in place. The material
choice explains when it cannot follow a mirrored or unsupported footprint, an ambiguous grid binding, or an
object also used as an impermeable wall by the same grid. The handoff gives no numeric loss for glass, so the
material changes Index only.

## Solar system

Body discs use the contact radii with an eight-pixel minimum. The Sun’s glow changes with its mass. The faint
guides show each planet’s two-body ellipse at the start, outside the softened core. The short live trails show
where the bodies actually travelled under the many-body simulation. The preset’s distances and masses are
chosen for readability.

## Field lines

Wire skins use a dot for current out of the screen and a cross for current into it. The magnet’s poles follow
the dipole’s actual direction. Its north pole is on local +x for positive strength, so it appears on the right
at the bundled rotation. The surrounding field contours still come from the flux functions.

## Gray–Scott coral

The glass rim follows the rectangular reaction grid and leaves the wrapped corners visible. A circular dish
would cover cells that still evolve. The badge shows the grid’s actual Feed and Kill settings. Seeding with
the pipette and wiping with the swab belong to the later Touch Seed and Wipe controls in H1 step 12.

## Heater in a box

Heater in a box draws the bound Dye source as a radiator. The walls and decorative window follow the closed
grid boundary. Rounded radiator edges follow Dye source offsets through hard unions of shapes. Blended or
mirrored sources use ordinary markers because their footprint can depart from the authored box. A placed point
probe uses a thermometer icon when its view draws Dye, with the raw Dye reading. The scene publishes dye and
velocity. A reading in degrees and insulation driven by thermal conductivity need a coupled heat model.

## Wi-Fi

The router skins use the emitter’s accepted position, orientation and frequency. Two routers and dead spots
uses a shared carrier for coherent interference. Its bundled frequencies are both 3.75 GHz. It opens with the
moving signed wave on the left and the settling coverage on the right. Moving either router updates both
views. Its analytic preset has no wall or room media. Wall materials and room labels from the prototype
require a room scene with actual attenuation inputs. The scale bar measures the radio view in metres. On the
coverage pane, the Point probe compares the actual mean-square strength with the maximum on the view’s sampled
analysis grid. The dBm display requires calibrated transmitter power.

## Double slit one particle at a time

The electron gun follows the accepted packet start and momentum. Repeat mode launches on a detected hit. Its
timing follows the packet, so the gun omits the prototype’s fixed firing interval. The detector frame follows
the solver’s rounded screen column. Beside it stands the same screen turned to face the user, with a dot at
the height of each hit, so one view keeps the wave with its phase colours and shows the hits. The simulation
is flat: where a dot lies from left to right means nothing. In the Aharonov-Bohm double slit that screen shows
how much arrived at each height. The slit uses the bound Walls level. The finite barrier in Quantum tunnelling
is labelled Barrier; how much gets through and comes back stands in the scene reading. Blended, mirrored and
shared quantum wall inputs use ordinary markers when a single box would misrepresent their footprint.

## Gas through a gap

The glass box follows the reflected gas grid. The metal partition follows the enabled Walls shapes and their
actual level. In Edit, drag either strip by the tip at the gap and use the existing Undo action. The end marks
select the strips, so their movement changes the simulation opening. Unsupported wall compositions use
ordinary markers. The dots come from the live gas particle positions and share the GPU frame used for stills.
The glass badge reports the configured particle count.

## Sunny pool

The tiles use the wave grid’s footprint and the same floor depth as the refracted light. Light stays inside
the pool with Skins on. The rim is decorative because the simulation uses absorbing open edges. The drip rings
follow the bound emitters, with faint rings for symmetry images. Edit moves the original sources. The emitters
drive continuous waves, so there is no separate drop-impact clock.

## Ising magnet through the Curie point

Skins draws discrete sites from the solver’s published spins. The needles appear when a site covers at least
10 CSS pixels and point in the two directions along the grid’s x axis. Bound inputs can add a different value
at each site, so the controls label the settings as base values. In the bundled scene nothing adds to the
temperature. The chart on the right draws the pull of the whole magnet as it is measured, against the
temperature or, in Hysteresis loop, against the push.

## Export PNG

The layout leaves the export button pending `fx-yxrd3`. The existing export proof can capture native field
panes and GPU ribbons. Object Trails are rendered in a separate SVG layer, and the open decision determines
whether exports include them.

## Object shortcuts on the stage

Hand drags the object under the pointer (`docs/architecture.md`, canvas editing) without changing the
selection; a plain click selects it. A scene names objects a drag must leave alone, such as a beach filling
half the water, in its preset's `fixed` list.

Edit opens the quick inspector for a selected object with a visible marker, and Hand or Edit can open it by
double-clicking a marker. Groups without a stage marker remain editable in Objects. Drop, Inspect, Probe and
Ribbon keep immediate single-click actions. Opening an inspector by double-click in those tools also needs a
gesture rule so the first click cannot drop, inspect, or place anything as a side effect.

Alt-drag horizontally on a visible, Strength-editable object in Edit or while the object is selected changes
its Strength. A drag makes one Undo step. An Alt-click on the stage samples the pane's threshold quantity on
release. The wheel and trackpad pinch always zoom.

## Resetting an edited number to its preset

An edited Look number shows its reset ring and button. Double-click the number or use its reset button to
restore that setting from the applied Show or global Look. Each selected view with a preset value restores its
own number. Other overrides remain, including a layer's quantity. A Look saved without an applied preset ID
keeps its authored values and has no reset baseline. A setting added without a preset counterpart also has no
preset number to restore. Display numbers use their browser defaults.

## Group selection shortcut

The shortcut sheet lists G as reserved. Grouping, Ungroup, Move to and dragging between parents wait on the
motion and Undo contracts in `fx-egv1w` and `fx-s4jpf`.

## Relief shortcut

Use Heatmap changes the shading and enables Relief in one Look edit. It follows B1's scene-only Undo rule, so
the change uses the same history behavior as the other Look controls.

## Interactions with later controls

The quantity and shared-scale work in H1 step 6 owns dragging the legend range, moving and removing live
probes, and previewing palette or Show choices. Those gestures need to target the exact view and quantity,
including when several scales share a pane. The several-view work in step 8 owns dragging the Wipe boundary.
The scene preset chips in steps 10 and 11 own preset hover previews. Physics setup and dial controls apply on
activation.
