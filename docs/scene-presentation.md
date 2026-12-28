# Desktop scene presentation

C3 of the desktop proposal defines per-view object skins, field-free props and scene-authored callouts. Use
the written C3 and H2 rules and the scene examples in `SkinsBoard.dc.html` as the visual acceptance list.
Physical grid-driving props, further Touch verbs, and the Needles and Dots primitives belong to H1 step 12.

## Ownership and editing

- **View.** Look › Frame › Objects selects Off, Markers or Skins for each selected view. Replace the saved
  Frame marker switch with this choice. The scene’s own Look and Art presets request Skins. Plain Looks
  request Markers. A missing applicable skin falls back to the existing marker. Edit retains faint handles in
  Off so the selected object remains operable. Keep current look preserves this setting while the newly opened
  scene supplies the objects and materials.
- **Object.** Looks like is an authored appearance identifier on the object, with Auto represented by an
  omitted value. A bound medium takes its material from the object that supplies that input. Changing the
  binding changes which object supplies the material. Rebinding leaves the old object's authoring intact.
  Shape, units, strength and the grid's mapping retain their existing owners.
- **Scene.** Props and callouts live in the authored Living scene beside the numerical tree. A prop has an ID,
  name, kind and world frame. Add › Props places a field-free prop. The collapsed Props row supports
  selection, movement in Edit, inspector edits, removal and Undo. Props use their own selection within that
  row. Field grouping, output requests, grid inputs and solver steps continue to operate on the numerical
  tree; Living limits nesting depth rather than source count.
- **Scene.** Callouts have up to three authored entries. Start with bundled scene definitions and preserve the
  definitions in recipes. Deleting the entity an authored callout references removes that callout in the same
  reversible batch. A runtime-disabled, merged or unavailable anchor hides the label until it resolves again.

Use the normal authored edit and Undo queue for appearance and prop edits. Pure presentation edits publish
authored changes and invalidate the draw while preserving poses, Auto memory, the field clock and the
recording stream. An edit batch containing a numerical operation uses ordinary field update semantics.
Ordinary history replay re-fits Auto today, so classify both pure presentation edits and their inverses before
the numerical replay path. Concurrent workspace edits still follow the workspace path. Validate and copy the
new values at the canonical recipe and scene boundaries. Remap authored object and quantity references with
the incoming scene. A new preset without presentation starts without the previous scene’s props and callouts.
Copying a field object copies its appearance.

## Rendering, measurement and stills

Use one accepted-view drawing plan for object artwork, decor, and scene labels. Paint this in a transparent
Canvas 2D pass with the accepted camera, poses and raster. Reuse the marker transform and hit-test ownership.
Draw applicable skins over actual bound geometry and keep broad fills subdued enough to read the field and
X-ray. Prop hit testing stays in Edit and follows its painted geometry or handle. Touch and probe click paths
continue to own their events.

### Water material

Use the shallow-water solver’s published Surface and Depth planes for the water-dependent material. The planes
share the same frame blend. Surface contains bed plus depth, so bed is Surface minus Depth at the same
reconstructed point. The ordinary field reconstruction intentionally masks dry values, so this material has
its own maps (`source/fields/sea-picture.wgsl`): once a frame a small compute pass turns the published planes
into three textures with a texel per grid node, holding depth, bed, slopes, curvature, foam and wetness. A
pixel then takes nine filtered reads instead of some fifty from the buffer, which was most of the drawing's
cost at 5K. The contours of the bed on other Looks read the planes directly, since they are finer than the
maps' 16-bit steps. Keep these reads private to the renderer.

The Look's Field draws either **Real water** (`sea`) or a physical quantity in a palette. Real water shows the
bed through the depth (absorption per colour channel), light bundles on it from the curvature of the Surface,
sky and sun off the slope of the Surface, and the solver's foam. On a palette the wet pixels keep the selected
field colours with faint bed contours. Both draw the land from the bed: sand by height above the grid's sea
level, rock where it is steep, grass and trees higher up, and darker wet sand from the solver's Wet ground
plane. A grid without a bound ground stands on a tiled floor. Ripples below the grid's resolution drift with
the scene clock and carry no physics. Their noise is one small repeating texture, drawn once.

A water grid whose ground is a circle with the Tank on a turntable appearance is drawn as that tank instead
(`art_tank`): floor dial, dyes from the Foam plane, rim, and a light that runs against the spin. The rim and
its light stay in every Look.

An open sea, and a grid with the Open space appearance, open filling the stage, behind the card, rail and bars
(`fills` in `source/model/view-transform.ts`); their absorbing edges lie outside the picture. Compose such
scenes so that what moves or can be dragged lies in the clear middle. Where waves first have to cross the
picture, give the scene a lead (`sceneLeads` in `source/model/scene-catalog.ts`): it runs four times faster
until that scene time, at every start.

Foam and wet ground come from the solver, so they drift, fade and dry in scene time, and a paused frame
repeats. Ground grain fades out below a few device pixels. A dry neighbor's Surface contains only the bed and
contributes no free-surface slope. Land fills dry pixels in the field art pass before the technical overlays;
the runtime's moving shoreline stays, with no separate field readback or solver. Verify the material after a
bed edit and during run-up, and check Markers and Off remove the skins while leaving the ordinary field and
X-ray unchanged.

### Furnished room

The Furnished room appearance on a closed Fluid grid paints a living room by day (`app/room-skin.ts`) from
what the grid binds: vents are the air conditioner, a dye source the radiator and leaks the window. It is
planned with the callouts, because that plan reads the whole document: a device that is switched off is still
drawn, as off. The room, its furniture and the garden are the kept pictures below; the machines and the
window's sash are painted over them. The outdoor air that the grid holds past the window's wall shows by the
window and melts into the garden. The point probe on such a grid is drawn as an armchair with a sensor at
ankle and one at head height (`app/room-instrument.tsx`), which a drag keeps on the floor. Its readings and
what passes the unit's outlet come from `runtime/room-gauge.ts`. Stills do not include the armchair, as they
do not include probes.

### Pictures of homes

The furnished room and the house cut open show pictures that are worked out once and kept as files
(`app/home-pictures.ts`), so that they match Two ways to warm a room: the same furniture, wood, light and
garden (`fields/machine-room-set.wgsl`), with the house's own rooms in `tooling/home-pictures/homes.wgsl`.
After a change to either run `node tooling/home-pictures/draw.mjs [name]`, which needs clang++ and ImageMagick
and keeps the processor busy for a few seconds a picture. The rooms are partly clear, so that over the
palettes' cream they look as worked out and warmer, colder, fresh or stale air tints them. The garden lies
under snow while it is colder outside than 2 °C. All of it is only drawn: nothing in the pictures stands in
the way of the air, and their sunlight warms nothing. The panes on the side walls are always shut: the window
that opens is the one in the cut. Keep the floors and what stands on them pale, or the cold air there does not
show.

### House cut open

The House cut open appearance on a House air grid paints the house round its air (`app/house-skin.ts`) from
the fixed plan in `model/house-scene.ts`: the picture of its rooms, walls and roof, and over it the stove, the
ventilation unit, and every window, door and the chimney's flap as it stands. An opening is an object that is
enabled while it is shut. Each has a button over it (`app/house-openings.tsx`), and so has the stove. The
garden covers the outdoor air but for soft holes at open windows and over the chimney. Arrows there show the
measured m³/h each way (`app/house-flows.tsx`). The figure in a room follows the view: its fresh air in %, or
its °C. Both are means over the room's cells (`runtime/house-gauge.ts`). The ventilation unit's ducts and
plates take the temperature view's colours in every view, and dashes over them (`app/house-unit-flow.tsx`) run
with the scene's clock. The Humidity view adds the relative humidity to the rooms' figures; water on a cold
face shows in every view.

### Campfire

The Campfire appearance on a Fluid grid shows a fire on the shore of a lake at dusk, 2 m a world unit, as
someone sees it who sits 4 m away (`fields/field-campfire.wgsl`). The flames are the solver's heat, and all
the heat there is sets how brightly they light the shore, so the light flickers and grows with the fire. The
first three boxes in the dye source are drawn as logs where they lie. The lake, wood, tent, stones and the few
sparks are only drawn. What stands still is drawn once per view. The reading is the hottest air 30 cm over the
ground, averaged over about a second (`runtime/fire-ear.ts`). The picture takes the place of the Field layer
only while that draws the heat as fire, or is off. In the other views `app/campfire-skin.ts` paints the logs
over the field. The embers and the evening air are never drawn, and their motion does not repaint the skin.

### Storm and frost

The Plain under a storm appearance on a Growth grid draws a landscape at dusk (`fields/field-lightning.wgsl`)
with the grid's seed as the cloud and its ground objects by their own appearance (radio mast, church, tree),
where they stand, as they are turned and as large as they are. The drawn cloud hangs about as low as its seed,
which a drag takes by its low part too, and hides the start of a bolt. The look keeps its Field off; switched
on, it takes the landscape's place. The Frost appearance paints the ice seed over the field
(`app/growth-skin.ts`).

### Open country

`fields/countryside.wgsl` has farmland, hedges, trees and houses in metres, for pictures whose scale is known:
the plain of Lightning strike, the land under the jet of Sonic boom, the houses of Earthquake town and the
grain of the Campfire's shore. It says which colour a place has and which way it faces, and each picture
lights it with its own one light. Sonic boom keeps its sky for each view, and its land as strips that repeat
and slide past at their own pace (`strips` in `runtime/field-air.ts`). They are drawn again only when the size
of a pixel changes, so a frame draws the jet, the shocks, lit windows, birds and the near grass.

### Glass of a light circuit

A Wave grid's Index with the Glass lens appearance that is painted or built from several shapes is drawn as
one body of glass (`app/glass-body.ts`): a faint blue fill with a bright rim, over the field, so the light
inside keeps its colours. A painted Index is outlined once and kept. A drag passes through the body to its
parts, such as the loose glass plate of the Mach–Zehnder. Where several groups of emitters have the Emitter
bar appearance, each bar says its group's name.

### Light table

A shape that a Light grid binds is drawn as what it is there: glass, a mirror or the lamp
(`app/optic-skin.ts`, chosen by `boundOptics` in `app/source-marker-plan.ts`). The glass is mostly its rim, so
the light inside stays visible.

### Water tank, tap and table

The Water tank and Tap and table appearances on a Splashing water grid paint what stands around and in the
water (`app/water-skin.ts`): the wall behind, a glass tank where the edges are closed, else a floor with a
grating the water runs off through, and each wall and tap shape by its own appearance (Test block, Float,
Drinking glass, Table, Tap). The bodies lie over the field, which already draws the wall behind the water
inside the grid. A tap that is switched off is still drawn, as shut. The starting water is never drawn.

### Jar and lava lamp

The Jar and Lava lamp appearances on a Two liquids grid paint the glass, its reflections, the lid or metal and
the room around the liquid (`app/liquids-skin.ts`). The field draws the liquid and the water behind it.

### Stove

The Stove appearance on the pans' Heat grid paints the worktop, the burners, the pans' rims and handles, the
food and each pan's temperatures (`app/stove-skin.ts`). The field is the metal inside the rims, in the Thermal
camera palette from 20 to 200 °C.

### Window, heat sink and metal plate

Three more appearances of a Heat grid paint what surrounds the field and leave the field itself bare. Window
paints the room, the winter, the wall, and water or ice on cold glass (`app/window-skin.ts`). Heat sink paints
the board, the fan with its air, and a red glow and label once the chip passes 95 °C (`app/chip-skin.ts`).
Metal plate paints the heater, the ice, the two boxes and the cloak's ring (`app/cloak-skin.ts`). All use the
Thermal camera palette with fixed ends. Labels follow the readings in whole °C.

### Schlieren table

The Schlieren table appearance on an air grid paints a dark laboratory round a big mirror, the things in front
of it as shadows, and the returning spot of light with the knife or the colours in it
(`app/schlieren-skin.ts`). The field is the light in the mirror, in the Schlieren drawing.

### Callouts

- **Object and world.** Resolve against accepted enabled poses or fixed world coordinates. For capacitor
  potential, use a typed bound value from the accepted Poisson grid’s Conductor role, `mapping.held`. Resolve
  its anchor against the current bound plate, so edits update the text and rebinding moves the label. Hide the
  value if the role is unbound, disabled or unsupported. The current Poisson outputs are dimensionless. Show
  their actual numeric potential with the scene’s declared display unit when one exists.
- **Line feature.** Reuse the accepted scene-authored probe line and the exact quantity the label interprets.
  Suppress the label when the line is removed or its quantity changes. Check the pane, current probe geometry
  and capture identity before publishing positions. Rank adjacent finite samples by absolute change per world
  distance for a steepest step. Extremes name the desired minimum or maximum. Crossings interpolate within
  consecutive finite samples at an authored level or the corresponding effective threshold. Break ties along
  the line and skip gaps and constant or undersampled spans. Preserve Sod’s authored density line through
  normal preset loading and remap it to the incoming pane. Sod detects a broad fan followed by two distinct
  jumps within a contiguous finite span of its density samples. It suppresses the labels when those shapes
  overlap or the line lacks both plateaus. During playback the newest matching read may be up to 0.15 scene
  seconds behind the draw to allow for asynchronous readback. Pause, Step and stills require a read from the
  displayed frame, with exact probe, quantity and lattice identity.
- **Lens focus.** Resolve the Glass lens’s brightest point over the accepted mean-square wave output. Search a
  bounded downstream region relative to the Index object and the incident direction, clipped to the valid
  grid. Start from the native grid samples and reduce to the value and position, with a deterministic tie and
  unavailable on empty, flat or ambiguous data. Keep only a compact result and use the existing query/capture
  scheduling and accepted identity checks. Reject results from stale scene, grid, binding or search region.
  The search follows the enabled two-circle Index lens and the accepted incident emitter line. Other emitter
  layouts or non-steady contributors have no focus label. The GPU reduces to the minimum, the brightest node,
  a count and the strongest separated sample, with 32 bytes of staging. The label requires a distinct peak.
  During playback a result can lag by up to 0.25 scene seconds within the exact same world-space region. Pause
  and still captures require a reading from the exact submitted update and time.

Fade label opacity by the anchor’s distance to the nearest pane edge over a small CSS-pixel band. Place labels
inside the pane and clip their artwork there. At or beyond the edge their opacity is zero. Missing or stale
measurements hide immediately. Use the same rule across all anchor types and in stills that have a matching
measurement.

### Stills

Compose skins and eligible labels with the accepted field in the render task that supplies the GPU canvas
pixels. The renderer already provides a post-submit hook used by `FieldSession.captureNextDraw`. Build from
that hook. Chromium can return blank pixels when a presented WebGPU canvas is drawn into a 2D canvas in a
later task. Capture accepts the expected committed setup and pane basis, including the view transform. Compose
the accepted presentation for that basis before encoding and skip stale captures. Leave transient look
previews, gestures and edit handles out of saved stills.

The same pane's orbit paths and object Trails use the captured scene time, camera and accepted trail samples.

- **Scene Browser.** Ready-made pictures from `pnpm previews`, the same one for card and detail.
- **Pin and back slot.** Keep pinning the current setup immediately. Attach an asynchronous still only when it
  matches the pinned setup and the slot still refers to that pin. A repeated pin invalidates the older
  completion. Freeze the first outgoing accepted basis before queuing the replacement and publish Slot 0 on
  successful replacement. Bind the async still to that outgoing setup and discard it if a newer departure
  supersedes it. A setup may be available for recall before its still or with no still if the setup differs
  from the available picture.
- **Morph.** Keep the outgoing accepted picture and skin in the same snapshot using the same pane basis.
  Compose with the old scene before changing layout. A later replacement supersedes the previous fade
  completion. Export PNG and its object Trails rule remain with `fx-yxrd3`.

## Acceptance sequence

1. **Capacitor Fringe Field.** Open through the production Scene Browser. Compare Skins, Markers and Off,
   including separate choices in two panes. Show bound plate materials, live potential, a fixed label and
   field-free battery/wires. Change and rebind potential, move decor and Undo, then save and open the recipe.
   Compare potential, probes, Auto, recording and time before and after pure presentation changes. Compare the
   stage, the first-frame still and slots and exercise rapid pinning and replacement.
2. **Sod shock tube.** Verify an accepted line-based label at evolved times. Remove the line and change its
   quantity, then restore it and verify a matching result. Capture profiles to establish separately
   identifiable Shock, Contact and Expansion fan features on the actual solver. Use experimentally grounded
   bounds or signal criteria and hide fronts that cannot be identified.
3. **Waves on a beach and Glass lens.** Exercise the real plane-based water material and measured 2D focus
   described above. Verify feature freshness and edge fade while panning, zooming and editing.
4. **Remaining C3 families.** Check the devices, materials, decor and annotations listed for each
   `SkinsBoard.dc.html` scene against production assets and accepted field values. For example, gravity discs
   track the real contact radius, while mass affects glow. Only use units the actual scene supports. Keep
   later primitives with their documented owners and record any other concrete difference and reason in
   `gui-adoption.md`. Use matched production Playwright screenshots at 1180 and 1440 px with Chromium and
   Firefox checks.

The first checkpoint verifies state ownership and the visible editing path. The line, field-derived art and
remaining scene walks are required for full C3 acceptance.
