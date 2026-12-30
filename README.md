# NabLab

An interactive WebGPU explorer for 2D fields: a visual playground with nerdy views of what happens underneath,
including how marching squares turns a scalar field into contours. WebGPU is required.

Open it at <https://bagbag.github.io/NabLab/>. Every push to `main` publishes it
(`.github/workflows/pages.yml`).

Outstanding work and the v2 plan live on a local project board in `.board/`, which is not committed: run
`agents status` for an overview and `agents board next` for ready work. Earlier trackers are in
[docs/history/](docs/history/).

Build with `pnpm build`, then run `pnpm preview`. The static site is in `dist/`, ready for GitHub Pages or
another static host. `Field Explorer v2.dc.html` is the reference prototype for the coming UI and render work;
serve the repository over HTTP to view it. It loads React from a CDN and is not part of the build.

The old Canvas 2D page, GPU preview and their runtime are gone; git history keeps them. Only
`source/index.html` is built and published.

## Build and test

Use Node.js 26 and pnpm (the exact manager version is pinned in `package.json`):

```sh
pnpm install --frozen-lockfile
pnpm build
pnpm test
pnpm test:chip
pnpm exec playwright install chromium firefox
pnpm test:browser
pnpm test:e2e
pnpm previews
pnpm robot 1-18
pnpm check
pnpm typecheck
pnpm format:check
pnpm lint
pnpm dev
pnpm preview
```

`pnpm check` runs type checks, unit tests, the format check and lint, and exits non-zero on the first failure.
Run it before a commit; chip and browser tests stay separate because they need the GPU.

`pnpm test:chip [vitest args]` runs `source/test/chip/`: solvers, shaders and drawing into textures on the
real graphics chip, without a browser and outside its queue. Node gets the chip from Dawn, Chrome's WebGPU
engine, which vgpu brings along ([chip.setup.mjs](source/test/chip/chip.setup.mjs)). Before each file it waits
while an `--alone` run measures time. Without a chip these tests fail; they never skip.

`pnpm test:browser [--out <base>] [vitest args]` and `pnpm test:e2e [--out <base>] [playwright args]` build
and run the browser or Playwright tests through `tooling/browser-run.sh`. Up to two runs go at once across all
sessions, first come, first served; two runs of the same tree never do, so one run's build never replaces
`dist/` under another's. A run that measures time or frame rate takes `--alone`, as do the full suites, which
fill the GPU by themselves. A Playwright config of your own takes its preview port from `FX_BROWSER_PORT`, or
it runs alone too. A run that had others beside it, or an `--alone` run on a GPU that something else kept
busy, says so. Waiters print their queue position and the holders each minute; `pnpm test:browser:status`
shows both. With `--out`, the build log, test log and JSON report go to `<base>.build.log`, `<base>.log` and
`<base>.json` and only the summary prints. A run is stopped after 15 minutes (`FX_BROWSER_RUN_LIMIT`, in
seconds), or once it has printed nothing for 3 minutes (`FX_BROWSER_RUN_SILENCE`), which happens when a page
freezes, since its test timeouts freeze with it. The run then names the browser test files that started but
did not finish and saves the CPU use and stacks of its browser processes in `hang/` under its artifacts
folder. Start browser runs only through it.

Every browser and e2e test run also takes its slot's GPU lock, `/tmp/fx-gpu-lock` for the first (a directory
holding the holder's pid), in its global setup, and gives up after 25 minutes of waiting for it. A lock whose
process is dead is cleared. `compare/run.sh` and by-hand GPU probes take the same lock by hand; while holding
it by hand, do not run tests.

Vite+ (`vp build`) uses Vite to compile TypeScript modules and styles into `dist/`. There is no custom
bundler, single-file packager or dependency patch. Publish the entire contents of `dist/`; relative assets
support project subpaths. `pnpm dev` serves source modules and `pnpm preview` serves the built site. Use HTTP
rather than opening the new pages with `file://`. Runtime licenses ship in `RUNTIME-LICENSES.txt`; palette
notices remain available in the UI.

`pnpm robot <scene ids or ranges>` (say `pnpm robot 1-18` or `pnpm robot building-fall tree-storm`, at most 18
a run; a range counts places in the scene catalogue) opens each scene, does its first action and writes a
contact sheet, `robot/index.html`, into the run's artifacts folder in scratch; the run prints its path. Scenes
with something to look at come first: a console error, `NaN`, an empty or stopped picture, an action that
failed or changed nothing. It cannot tell what an action changed in a scene that was already moving, so look
at those. [scene-starts.mjs](tooling/scene-starts.mjs) holds what sets particular scenes off, for the robot
and the previews.

`pnpm previews [scene ids]` takes the scene browser's pictures, of all scenes or the named ones, through the
same queue and writes them to `source/public/previews/`. A new scene, or one whose look changes, gets a new
picture; look at it before you commit it. [previews.spec.mjs](tooling/previews.spec.mjs) holds the moment each
picture is taken at.

The approved toolchain is pinned in `pnpm-lock.yaml`; use pnpm rather than npm. Vite+, Vitest browser
projects, Oxfmt and Oxlint share `vite.config.ts`. Formatting sorts imports and keeps arrow-parameter
parentheses; linting requires braces and checks correctness. Lint warnings do not fail the check. Application
and tooling have separate strict TypeScript checks. Node-only packaging tests use JavaScript, so no additional
Node typings dependency is needed.

`source/index.html` mounts the app through `source/app/main-entry.ts`. The app lives in
`source/app/main-explorer.tsx` and `source/runtime/field-*`: Preact + Signals UI, authored-intent and history
controller, and the typed execution session that owns the mixed-field WebGPU evaluation and rendering on the
main thread. Mounted browser tests cover real interactions including painting/Undo, recording and recipe
actions.

The scene fills the window. The scene's name, **All scenes** and the scene card are at the left; the tools are
at the top; Pause, Replay, Undo, Redo and Reset are at the bottom left; the clock, speed and the layers to
show are at the bottom. The rail at the right opens one panel at a time: Objects, Look, Physics, Measure or
Engine, and Find searches them all. The scene keeps clear of the card and of an open panel. Hotkeys: H Hand, E
Edit handles, I Inspect, P Probe, L Line, R Ribbon point, N Ribbon line, Space Play/Pause, Shift+Space Step,
Shift+R Replay, [ opens or closes the panel, B fast-forward (tap for a 5 s burst at Speed 100, hold to boost
until release), S solos the one selected source in Edit and shows only its field with a "Solo: name" chip (S
or Escape returns; momentary: not in Undo and never saved, so Save and Share keep the view's own output;
loading a scene, undo or redo, or adding or removing a view ends it), M Mutate (below), Delete removes the
active or focused probe, and Delete or Backspace removes selected sources in Edit. D duplicates selected
sources (copies a small step aside, selected, one Undo step; Ctrl/Cmd+D stays the browser's), picking a type
in Sources' Add arms a placement: a ghost follows the pointer over a view and a click places the source there
(Escape or another tool cancels), Ctrl/Cmd+Z undo, Shift+Ctrl/Cmd+Z redo, Shift+1-9 pins the setup to a
snapshot slot (a numbered thumbnail in the scene browser; by physical digit key, so any layout; kept for the
browser session, not saved), a tap on 1-9 recalls the slot like opening a recipe (restarts at time 0, clears
Undo and replaces the authored scene; browser settings stay; the old picture dissolves into the new scene over
Morph time) and a hold peeks at its picture at half opacity over the canvas without recalling, 0 is the back
slot: every recall or scene change (scene pick, dice, Reset, recipe open, link load) stores the setup it
leaves there once the change is accepted (a refused one stores nothing), so 0 returns to it and 0 again swaps
back (it cannot be pinned), Alt-click sets the threshold at the clicked point (Inspect, Probe), ? opens a
sheet listing every key (? or Escape closes it). T Drop (click or tap a directly shown Wave value or Water
Surface/Depth; Enter on a focused eligible pane drops at its visible center; runtime-only, with no Undo,
recipe or source-count change). Where a scene lies still until something falls in, its card offers **Try a
drop** to arm it.

The mouse wheel and pinch zoom at the pointer in every tool. In Edit, Alt-drag changes a selected scalar's
Strength and the handles change its size and angle. On a magnet table the Hand also shows the handle that
turns the piece moved last, and Add offers a Bar magnet. In the falling city a Hand click sets off a charge
and a swipe knocks out what it crosses; in the big city a swipe moves the view instead. In Falling building a
click on the house or the ground is a charge or a thrown ball, as the card says. In Bridge and trucks it draws
a beam from point to point and a click takes one away; Drive then sends a truck across, heavier after each
that makes it. In How a heat pump works it turns the valve and the compressor up and down. In Lightning in the
sand it pushes into the sand, pulls the plate and the wall, or pours. In Save the tower it pulls a tower, its
bearings or its weight aside and lets go. In Glass under tension a click is a hammer blow. In Shatter a wine
glass one on the glass taps it. In Prince Rupert's drop it lets the drop fall, then hammers its head or snips
its tail. In Tornado a drag takes the storm over the land and a click lets cold air down. In the Force lab it
pulls the plastic. In Two ways to warm a room it switches the wall unit and the garden's heat pump. In Tree in
a storm it pulls a branch until it breaks. In Avalanche it saws into the weak layer, lets a boulder down on
the snow or lets it snow, and drags the wall or the dam. In Steer a reactor it draws the control rods up and
down. Combustion engine has no card: its controls stand at the left, its instruments at the right. In Motor and
generator it turns the magnet. In Solar wind it turns the Earth's magnet. In Two strings it pulls a string
aside or strokes with the bow. Focus an Edit canvas to nudge the selection with the arrow keys or rotate an
eligible single selected object or group with [ and ]. When canvas rotation applies, [ rotates instead of
closing the panel. Each burst is one Undo step.

Use **All scenes** or press **O** to browse and search the scene catalogue by picture, and open a scene, slot,
recipe file or recipe link.

The address says what is open. An untouched scene is short (`#city-collapse`, with `:seed` where the dice
changed it); a changed setup is carried compressed in `#field=…`, rewritten after a short rest. Reload or a
pasted address opens the same setup, starting from its beginning; choosing another scene adds a history entry,
so Back and Forward move between scenes. **Share** beside All scenes hands that link to the system's share
sheet or copies it. A setup over 64 KiB keeps the scene's short address, and Share says to use **Save JSON**.

Near-duplicate scenes share one card. Its badge counts the versions, and the scene card's **Versions** buttons
switch between them. The scene browser opens on **Featured**, the best scenes, which also stay on their own
shelf. Weaker scenes sit on the last shelf, **Bad**, which Random skips. Search finds every scene. These lists
are in [scene-catalog.ts](source/model/scene-catalog.ts); deleting a scene's line gives it a normal card
again.

The card under each scene's name is for playing: a "try this" line, two to four sliders with their physical
values, a few switches and the settings of the selected object. **All settings** opens the Physics panel with
the Setup presets and every dial as a number box; the arrow beside All scenes folds the card. The round button
at the top right, or Z, hides the controls while the scene keeps running; the same button, Z or Escape brings
them back. Errors stay on the stage either way. Below 901 px the parts stack in page flow. The Measure panel
shows the threshold, the marching-squares Cell inspector and the point and line probes; **Record point** plots
the point probe over simulation time, and the plot updates while recording. Point readouts use scientific
notation when regular rounding would display a nonzero value as zero. With a point probe placed, Measure's
**Contributions** panel splits the point's value per source (rows plus a Group offsets row add up to its
Total; under a max, min, product or rss root each row is the source's own value, not a share) and refreshes
every frame while the scene plays. A placed line probe's profile does too while Measure is open, with the
previous four profiles as fading ghosts. Measure also stacks recent profiles into a space-time picture, where
travelling waves form slanted stripes and standing waves form a checkerboard; Pause freezes it, and the axes
show elapsed scene seconds and distance in world units. Moving the line or switching its output or view clears
the probe history (nothing is saved or undoable). Cyclic direction and phase readings appear in radians; their
plots use a fixed −π..π axis and split at wrap seams, while the space-time view uses the matching Twilight
cycle. The shell is described in
[docs/architecture.md](docs/architecture.md#rendering-direction-field-explorer-v2).

Press **I** and click the field, then open **Measure** and scroll to **Cell inspector** to read the samples.
Turn on **Cell diagram** there to see the corner classes, contour crossings and saddle choice for an ambiguous
cell.

**Shift+L** opens the Loop probe. Click vertices and double-click the last vertex to close the polygon. Drag
its handles while the tool is active, press Escape to cancel a draft, or use **Remove loop probe** to clear
it. On Velocity the readout compares circulation with enclosed curl and outward flux with enclosed divergence.
An ordinary scalar shows the closed gradient integral when the boundary is valid. The recipe saves the closed
polygon with its view. Each reading follows that view's current subject.

The board records the plan and remaining acceptance. Timing and capture investigations remain open there; no
sustained-FPS or release acceptance claim is made.

Vitest runs model, simulated UI/canvas and Node tests. Its Playwright browser project imports
numerical/runtime modules and loads the built page for GUI integration in Chromium; browser/all scripts build
first. `test:e2e` checks the published page under a project subpath, blocking requests outside that subpath.
Release acceptance also covers desktop and emulated touch layouts. Installations and browser launch require
elevated sandbox permissions in this development environment. Browser test runs route named screenshots,
failure screenshots, attachments and Playwright output to a unique directory under the current change
request's scratch area, or shared `test-results` scratch outside a change request. The `agents` command must
be available on `PATH` or at `~/.agents/commands/agents`.

Chromium tests select Playwright's `chromium` channel (full Chromium in new headless mode). The default
headless shell used SwiftShader on this host and stalled unrelated checks behind dense contour draws; the full
browser uses Metal here. This setting does not guarantee hardware acceleration on every machine. Tests always
run headless. Headless Firefox exposes no WebGPU adapter on this host, so Firefox has no automated runs and is
checked by hand.

## Historical GPU preview snapshot

The following describes the retired V4 GPU preview, not the current product or a supported alternate entry.
The implementation/build remains historical evidence; the useful capability commitments are tracked for the
greenfield main.

The retired GPU preview supported moving Gaussian/group fields, custom JavaScript, a painted saddle, up to
1024 display samples, heatmap/fill/classic contours, actual GPU cell inspection, scalar point/profile/time
probes, per-frame Auto, property undo/redo and versioned recipe save/open/share. Native fields and rendering
stayed in an OffscreenCanvas worker; custom code ran in a separate terminable worker. It does not yet include
the complete explorer's scene/Look catalog, canvas gestures or comparison. Those were limitations of that
retired preview, not a current migration plan.

In the retired preview, **Copy share link** created a static URL preserving authored objects and workspace
settings. Opening restarts at time0; imported JavaScript waits for explicit activation. Clipboard denial
leaves the link available to select/copy. Large recipes use Save JSON instead of a URL; share fragments are
limited to64KiB. No sharing service is required.

The retired preview also had **Point probe** and **Line probe** canvas tools with editable coordinates.
Measurements reconstruct the committed sample lattice bilinearly. Capture a line profile on request, or enable
**Record point** to plot observations over simulation time; recording is off by default. Captures show their
time/update and identify an earlier field after changes. Recipes preserve probe positions and recording
preference; opening starts a fresh history. The complete explorer's existing cell inspector remains separate.

The retired preview exposed **Color minimum/maximum** independently of the threshold and Auto controls.
**Palette defaults** restores 0…1 for its current sequential palettes. Invalid or incomplete input keeps the
last valid colors while retaining the draft and its local error. Recipes preserve full-precision accepted
bounds; older recipes retain the original 0…1 appearance.

**Analysis grid** marks the committed sample lattice independently of shading and contours. It starts off and
saves with the workspace. The grid reuses its drawing across simulation updates; toggling it requires no field
computation or sample readback.

In the retired preview, **Sample values** labelled the actual committed lattice nodes. It kept the complete
explorer's readable spacing and clips labels at their absolute edge positions. Readable nodes are gathered in
batches of at most256, with one packed GPU readback per nonempty batch; a complete frame appears together. The
layer starts off, saves with the workspace and adds observation/text work only when enabled.

Gain sliders fit imported/remixed values without clamping their thumbs. Their bounds stay stable while focused
or dragged, then refit when editing ends or the scene changes. Only labels round; saved values and existing
gesture Undo remain unchanged.

**Mutate** (M, or the button in Physics) varies the selection, or the whole scene when nothing is selected, by
the **Amount** beside it (5% to 100%, default 30%; the Amount is a view setting, never saved). Each press
draws a fresh seed, shown in the status line with the Amount, and is one Undo step, so pressing M and undoing
back is a random search you steer. It scales every enabled native influence's gain and edge softness by up to
the Amount in either direction, and for objects that stay still (their own motion and their groups' resolve to
still) also their size and position. Moving objects keep their size and pose until the pose-history contract
(fx-fev). Disabled, painted, vector and complex fields stay untouched, and the edit is validated like any
other, so a rejected Mutate leaves the scene as it was.

The retired preview's **Remix** varied enabled native gains and supported edge softness by up to20% in either
direction per click. It showed the used seed, preserved object motion/time and recorded one property edit for
Undo/Redo. Custom and painted fields stayed untouched; staged imports disabled the action. GPU rejection
retained the previous field. Saved recipes contained the exact resulting parameters.

That retired preview used WebGL2. The current greenfield main uses the approved vgpu public core with direct
WGSL, without a dependency patch. Library-comparison experiments remain separate from product behavior.

## Workspace and controls

The toolbar holds Hand, Probe, Line, Loop and Inspect. **More** holds Edit handles, Paint, Drop, Ribbon point,
Ribbon line and the zoom controls; a tool chosen there shows in the bar while it is active, and Paint has its
own place in the bar on a painted scene. **+ View** adds a view, and its arrow a comparison; the view buttons
appear with the second view. Hand is the default; canvas transform handles and painting appear only in Edit.
Contour Lab starts in Inspect. Samples and the threshold are in Measure, combination and motion in Objects,
Show in Look and on the scene card, and the scene list, seed, Mutate and recipes in Physics. Inspect shows the
selected cell, classifications, case number and optional enlarged diagram. Only Inspect highlights that cell.

Set the grid density to a whole number from 2 to 1024: cells per world unit, a step of 1/n, so the nodes of a
density include those of any density that divides it. 16 puts a sample at the center, while 17 puts a cell
there. Most scene changes preserve your chosen density. Contour Lab temporarily uses 16 for cell inspection;
leaving it restores your preference. Grid size n means a step of 1/n everywhere: a Paint grid of size n holds
n+1 samples, and its nodes coincide with density n. A Paint field's grid size runs from 1 to 1024.

With Hand, drag a thing you see (a cylinder, planet, lamp or wall) to move it, and drag empty space to pan. In
simulated air and in the water scenes, oil and water included, a drag stirs instead (in Dam break once the
water is let go). A ring and a grab cursor show what a drag would take. Each move is one Undo step and leaves
the selection as it was. A click selects the thing under it, and a click on empty space clears the selection.
In Blast wave, City from above and Falling building a click also sets off a charge, in Chain reaction it
starts a neutron, and in Cloud chamber it puts the source there. Shift-drag and the middle button pan over
objects, air and liquids too, and on a touch screen two fingers move and zoom the view. Moving a seed, or a
wall in a quantum scene, starts that simulation again so the move shows.

**Tilt** in the toolbar lays the picture on a surface you look at from an angle. Scenes that show a height or
a potential offer it: water, waves, gravity, the wave packet at a double slit and in a stadium, and the town
of City from above. Drag with the right mouse button to turn and tip it, or twist two fingers to turn it; the
button or a double click on an empty spot goes back to flat (only the button where a click drops something, as
with a moon or a small body). Hand, Probe, Line, Loop, Inspect and Drop work where the pointer meets the
surface. Edit handles, Paint, Arrows and the Analysis marks need the flat view. Heights are exaggerated by a
fixed amount for each scene (the town's are not); **Tilted height** in Physics changes it. Links and reloads
keep the tilt.

Falling building opens tilted, since it is computed in three dimensions: turn and tip it all the way round.
**Houses** on its card changes between a block of four and a single one. What stands between you and the
houses turns faint. The flat view shows it from straight above. Tornado is seen from the plain; tip it back or
go to the flat view to rise to just under the cloud.

In the orbital scenes **Tilt** shows the atom's electron cloud in the round. Its skin holds a share of the
electron, 80 % to begin with: you would find the electron inside it 8 times out of 10. **Electron inside the
skin** in Physics changes the share, and **Cut open** on the card closes the quarter that is cut out. Color is
the phase of the wave. Hand works there; the other tools, contours and marks need the flat view.

Zoom with the wheel, or with the controls under More; Fit there shows the whole field. **Back to full view**
appears above the strip once the camera has left the scene's opening view. Numbered object badges show with
Edit and while the Objects panel is open. Sample labels stay centered at their true coordinates and are
clipped at canvas edges; enabling values never changes the plot transform. Hints overlay the plot and never
move it. Arrow keys change focused dropdowns directly, skipping disabled options; Enter, Space and Alt+Down
retain normal opening behavior.

Edit shows compact Move, Size, Rotate and Strength grips with numeric values and hover feedback. Start a
parameter drag with Alt for fine adjustment. Selected groups show a box around member positions/sizes and
highlight their members; resizing and rotation keep the visible group center fixed where the group's own
motion bounds permit it, while retaining local member frames. A status message identifies constrained
transforms. Multiple selections share a centered Move grip. These guides appear only in Edit.

The bar at the bottom shows the FPS beside the scene's time. Diagnostics, in Engine, show it too, with the
update's elapsed time (labelled Update time), readback timing, drawing time and simulation time. FPS counts
frames drawn over the last 2 seconds and reads idle when none was; ms/update averages the updates in that
window and keeps its last value while none arrives; Engine's update stage rows and Total average the same
window, a stage that did not run in an update counting 0 (per-update cost); Render, under Frame, is the latest
drawn frame. Timings are observations of the current browser, not guaranteed frame rates.

## Threshold and color ranges

Scenes start with useful Auto settings. Auto chooses the actual threshold and observed range, rather than
using the maximum possible overlap as the default slider domain. Most scenes use a stratified histogram
threshold; wave/ring/atom scenes use an explicit relative level, and signed charge scenes preserve zero.
Analysis visits at most 4096 values once for every new committed field frame. There is no independent
update-rate control. Auto remembers: the range follows a new peak over Attack (0.5 s), keeps it for Hold (3
s), then lets go over Memory (10 s), and the level comes from a histogram of recent frames weighted by age, so
Droplets shows whether drops touch and Standing waves do not jump. All three are Measure > Threshold policy
settings in scene time, so Speed stretches them and a pause freezes them, with the same response at different
frame rates; Memory 0 with Attack 0 follows each moment. Fit field colors and Follow threshold use the
remembered range. Auto starts afresh (snaps) on a scene load or reset, Undo and Redo, each finished edit, a
rule change, ticking Auto level and Fit colors now, never mid-drag. The active threshold range is displayed.

Dragging the threshold, or unticking Auto level, fixes level and range at what Measure shows. Alt-click on a
view in Inspect or Probe does the same with the threshold set to the field's value at the clicked point, so
the contour runs through it (a paused scene waits for the reading; views without a threshold ignore it). A
typed or dragged range that doesn't hold the value widens just enough to include it. Typing a bound keeps Auto
level, which stays inside the typed range. Ticking Auto level or picking Auto range resumes both. A saved
recipe holds the values shown at the last edit; Auto replaces them on its first frame. Breathe in Measure
sweeps the drawn level around the threshold in scene time, so contours and the Cell inspector follow it while
the slider and Auto stay at the centre and the Level line there shows the swept value; Measure > Threshold
policy sets its amount (a share of half the range, default 0.45) and period (default 7 s). It is saved with
the view and is no Undo step. Field settings also retain Full source bounds, Estimated sampled layouts, manual
bounds, and Fit current range. Full bounds derive conservative intervals from the source functions. Estimates
examine reproducible layouts and are not guarantees about every future field. Fit current range includes
padding and then stays fixed. Each field mode retains its own threshold/range. Thresholds and bounds keep full
JavaScript numeric precision; the slider does not snap computed values to a decimal step. Only displayed
labels round.

With Hand or Inspect a chip beside the cursor shows the shown scalar output's value there, whether it is above
or below the threshold, and its slice or unit. It is one GPU point read through the probe path (exact when
paused, at most one read old while playing, about 100 ms behind in Firefox), momentary, never saved or
undoable; Look > Frame > Cursor readout (per view, on in scenes and presets) hides it.

Heatmap and level-contour colors share one value mapping. Fitted colors can use a separate range from the
threshold control; Fit colors now re-fits Auto to the field as it is now, and Threshold range restores the
shared domain. Color boost optionally increases low-value contrast. Color range choices are Fit field, Follow
threshold and Fixed bounds. Palette default sets Berlin to −1 … +1 and other scalar palettes to 0 … 1; fixed
bounds remain independent of source and threshold edits. Scalar palettes include Viridis, Magma, Inferno,
Plasma, Cividis, Batlow, Berlin, grayscale and Classic blue–amber. Berlin keeps its neutral pivot at zero.
Cyclic phase and field-slope direction use Twilight. Attribution is embedded in the HTML and in
`THIRD-PARTY-NOTICES.txt`.

## Sources and formulas

The tree checklist supports sources, persistent nested groups, enabling and temporary selection. All sources
selects leaves for bulk edits. Ctrl/⌘-click toggles canvas membership. Selected ancestors subsume descendants;
unchecking a child expands the ancestor selection into the remaining branches. Empty-space clicks clear
selection unless modified. Grouping and reparenting existing objects await the motion and Undo rules. Nesting
is limited to 32 levels.

Small source-center hit targets remain available even at zero strength, without a contour or with markers
hidden: 12 CSS pixels for mouse/pen and 22 for touch. Away from those handles, body picking requires the
visible above-threshold region, then chooses the strongest absolute contribution. Distant Gaussian tails do
not select sources.

Shape, size, strength, offset, rotation, softness and color edits apply live, changing only that property.
Mixed values are indicated; mixed source/group selections expose compatible common controls. Groups own a
uniform size, rotation, strength/offset and child combination. Source function/color controls apply to leaves.
Look › Frame › Objects sets Off, Markers or Skins for each view. Skins falls back to the source marker where a
skin is unavailable. Edit keeps faint markers at grabbable source centres and walls when Objects is Off.
Selected-object handles change size, strength and rotation; a selected group has a center drag handle. Edit
handles can be hidden. Dragging translates orbit/wander regions and respects active moving-object domains;
letting go follows the motion's Release, and moving sources show a velocity arrow (see Motion below). Native
functions include Gaussian, ellipse, ring, square, diamond, ripple, cone, heart, bat silhouette, star, flower,
coherent noise, fractal noise, and horizontal/reverse/vertical/radial waves. Soft silhouettes cross 0.5 at
their outline and merge through continuous tails. Heart and radial silhouette distances are approximations,
not uniformly Euclidean distances.

Contribution is `strength × (function output + value offset)`, evaluated in local coordinates divided by
source size. Offsets also shift a source’s far-away background. Enabled is separate from selection; disabled
sources retain their settings but do not contribute, render or move.

## Scenes, motion and field composition

Thirty-one curated scenes cover droplets, Carbon-12 nucleus, active cluster, ring, noise, terrain, four wave
experiments, holes, seeded random shapes, vortex, Whirlpool, Walls, Nebula, Field lines, flow garden, four
signed-charge experiments, Contour Lab, a compressed solar system, Charge merging, Falling wells, Cyclotron
and E × B drift. Whirlpool, Walls and Nebula show the sink, vortex, wall and noise blob source types; in Field
lines a magnetic dipole orbits two fixed wires carrying opposite currents. Only the Soft shapes scene was
removed; all its native shape functions remain available.

Loading/resetting a scene restores its sources, time, combination, threshold policy, motion settings, palette,
shading, layers, playback, selection and camera together. Most scenes preserve the user's sample preference.
Reset restores the current scene. A start without an address opens the complete Droplets profile, overriding
browser-restored form values. Most scenes are scalar-field illustrations, not physical simulations; the Wi-Fi
and Wave patterns scenes show the exact open-space wave field of their emitters
([docs/field-experiments.md](docs/field-experiments.md#grid-foundation)). Router in open space opens two views
side by side, the exact field beside a wave grid the router drives, so the grid's front can be watched
catching up. Two routers and dead spots compares the moving signed wave with coverage from the same routers. A
scene that opens its own views replaces yours and shows them in the grid, even from a full-window view, unless
Keep current look is on. Those views leave with the scene; views you add or remove yourself stay. Nucleus now
illustrates Carbon-12 with six protons, six neutrons and six bounded wandering electrons; its core particles
also move.

Scenes for the newer families, each opening with its recommended Look:

- **Dipole**, **Moving dipole** and **Quadrupole** (Signed fields): point charges drawn by their true 1/r
  potential. Those of Dipole are held where you leave them; the others move only by their own pull and push.
  The ring of Quadrupole breaks up by itself sooner or later. **Charge dance** has point charges too, but they
  run on set tracks.
- **Charge merging** (Signed fields): charges released at rest under Coulomb; like charges push apart,
  opposite ones pull together and merge, their charges adding by sign; the positive survivors keep moving
  under their mutual repulsion.
- **Cyclotron** (Signed fields): four charges thrown with the velocity arrow under Coulomb circle in a uniform
  magnetic field, set by Bz in Motion. With Mass left at its default, each speed has radius v/(Force
  strength·|Bz|), independent of charge strength; positive ones turn clockwise, negative ones the other way.
- **E × B drift** (Signed fields): two moving charges of opposite sign beside a fixed one do not recede from
  it; Bz makes both drift sideways around it at E/Bz.
- **Falling wells** (Gravity): five masses released at rest fall together under Gravity and bounce into a
  moving cluster, with Fall ribbons tracing the pull.
- **Room with an air conditioner** (Air and smoke): a living room by day. Cold air from the unit sinks while
  the radiator and the open window warm the room. The unit shows its supply air, m³/h and kW; two sensors at
  the armchair read the air at ankles and head. Drag the unit, the radiator or the armchair.
- **White light through a prism**, **Colour fringes of a lens**, **Rainbow in a raindrop** and **Two slits in
  white light** (Light grid): real waves of twelve colours at once. Drag the glass, the mirrors or the lamp
  and the light follows. The glass parts colours about 15 times as far as real glass at Dispersion 1; set
  Output to Wave in slow motion to see the waves themselves.
- **Light as rays** (Light grid): the same lamp, glass and mirrors traced as rays. Rays give the directions;
  fade to the wave to see the diffraction and the fringes that rays leave out.
- **Campfire** (Air and smoke): flames lick up from three logs by a lake at dusk. Drag a log and its flames go
  with it.
- **Smoke splitter** (Air and smoke): curling smoke meets a fork. Drag the gate across it to send the smoke
  through the other outlet, then watch the old trail fade.
- **Dam break** (Water): a gate opens in a flume, and a wall of water strikes a test block and climbs the far
  end. Gauges read the level and the push on the block; move the block, or throw the float in.
- **Load the ship** (Water): a small coaster, cut open lengthwise, lies at a cargo quay. Lay crates in her
  hold and read load, draught, trim and the water in her; two arrows show weight and buoyancy to one scale.
  Hold 100 t under 2° of mean trim through 45 s of storm. A hole floods her, bulkheads keep her afloat, and a
  second view shows the water's pressure.
- **Filling a glass** (Water): a tap fills a glass until it runs over the rim and off the table. Drag the tap,
  or shut it with the switch on the card.
- **Gravity scenes** (Gravity): every body is a mass well under Gravity in one group, stars drawn as points of
  light and the potential behind most of them, distances and masses chosen to read well rather than to scale.
  Solar system: a Sun and eight light planets on gently eccentric orbits, with orbit-born ribbons. Binary
  stars: masses 1 and 0.6 on an eccentric orbit, opening on their paths alone. Figure-eight: three equal
  masses on the Chenciner–Montgomery orbit. Slingshot: a probe swings behind a moving Jupiter and leaves over
  three times as fast, while the planet sees it leave as fast as it came. Pull the probe to aim every 4.8 s
  lap; both speeds are plotted. Lagrange points: the five places that turn with a planet are marked over the
  potential the planet sees. Click to let small bodies go: near L4 and L5 they stay while the planet is under
  4 % of the Sun, near the others they drift off. Tidal breakup: a moon of 19 loose pieces, held together by
  their own pull alone, goes round a planet. Inside the drawn ring it is torn into a stream, outside it
  survives; click to let it go somewhere else. Gravity sandbox: one heavy Still star. Click beside it to let a
  planet circle there; past 12 the oldest goes.
- **Turning 3d orbital** (Complex fields): a 3d (m = 2) orbital in signed amplitude; its four lobes alternate
  sign and turn as the phase advances, and Reference phase turns them by hand. **Electron cloud of an atom**
  combines normalized 2p, 3d and 4f states; their different energies reshape the cloud during playback. Moving
  orbital superposition does the same with 1s and 2p. **4d** has rings, lobes and a smaller copy inside,
  **4s** four shells. All but the turning 3d open in the round; Tilt goes to the flat slice.
- **Bonding orbital** and **Antibonding orbital** (Complex fields): two hydrogen 1s orbitals 1.5 a0 apart,
  summed as amplitudes and shown as density. In phase the charge piles between the nuclei; with opposite signs
  a node opens there. Drag a nucleus, or flip a coefficient's sign.
- **Optical vortices** (Complex fields): three Ideal plane waves at 120 degrees in one coherent group, shown
  as phase × density with Phase singularities on. The waves cancel on a honeycomb of points where the phase
  winds once, + and − alternating; select a wave under Edit and turn it to drift the lattice.
- **Doppler effect** (Wave patterns): one steady emitter follows a shallow bounded orbit at less than half the
  open-space wave speed. Its exact retarded-time field shows the crests bunch ahead and spread behind, the
  classical moving-source effect
  ([OpenStax University Physics §17.7](https://openstax.org/books/university-physics-volume-1/pages/17-7-the-doppler-effect)).
- **Optical half-adder** (Wave experiments) uses two coupled guides. It opens with Input A on. Toggle Input A
  and Input B above the field and watch the signal travel to the exits. Sum and Carry are thresholded,
  measured mean-square strengths. The readings are shown as the light propagates, and the bits appear after 13
  scene seconds and a fresh detector sample. Pause freezes propagation. Edits to the calibrated optics leave
  the measured strengths available where the detector can sample, and mark the bits uncalibrated. Use Save
  JSON to save a recipe with the guide's painted index and the selected input positions.
- **Lensing binary (optical analogy)** (Wave experiments) sends a plane-wave front past two orbiting Gravity
  wells that also shape the Wave Index. The moving pair reshapes the downstream mean-square pattern relative
  to a matched frozen-well control. The grid resolves 16 cells per open-space wavelength; at the sampled index
  near a primary, the shorter local wavelength has about 9 cells.
- **Moon phases** (Shape fields): a circular-profile Intersection lens breathes as one circle orbits the
  other. The orbiting Cut takes the Moon from near-dark to a full disc and back. Berlin contours and Relief
  show the same signed-depth field; Edit can change either composition.

Objects sets Field member motion, how the scene's members move; the members it affects carry on from where
they are under the new setting, on Undo and Redo too (Replay shows the new motion from the setup). Under Edit,
Sources adds a Motion row for the selected objects and, for one selected group, a Member motion row, both with
Undo; Inherit hands an object back to its group's member motion, a mixed selection shows only the mode, and a
grid keeps Still. A group can move as a whole and independently supply member defaults; children can inherit
or override motion/settings. Explicit Still differs from Inherit. Bounds travel with group frames; reparenting
follows new inherited defaults while retaining explicit overrides. Motion includes drift/bounce, active
Cluster, Gravity, Coulomb, Vortex, noise Flow, repulsion, Orbit, bounded Wander, cursor attraction and
stationary sources. Gravity pulls every source by the size of its strength with an inverse-square law softened
inside each source's core (softness × size); Coulomb pushes like signs apart and pulls opposite ones together,
scaled by its Strength. Both step in fixed slices without a speed cap and expose Damping (default none) and
Collision: off, bounce (with Restitution) or merge, where the larger source survives at the centre of mass
with the strengths added by sign. Moving Coulomb bodies exchange using both effective charges; Still sources
keep authored Strength as a fixed charge. An equal-and-opposite merge keeps a neutral Coulomb body with its
mass and momentum. Merge requires matching motion laws; mixed Gravity/Coulomb pairs can Bounce when both
choose Bounce. A merged-away source drops out like a disabled one. Merges are running state: Reset and scene
load undo them, and they are never saved or in Undo. Saved Collapse opens as damped Gravity. Every motion but
Orbit and Still has Release, what letting go of a dragged source does: Throw (default) keeps the pointer's
speed over its last 100 ms, divided by Speed so a throw looks the same at any Speed; Stop leaves it at rest;
Slingshot pulls back from the source instead of moving it and launches it the other way (2 per second per unit
of pull) along a dotted aim line that steps a copy of the scene ahead 3 s. A dragged or pulled source is held
still meanwhile; a held mass still pulls. Throws and launches are running state, like merges. Drift, Cluster,
Repel, Vortex, Cursor, Gravity and Coulomb keep a starting velocity: a selected source in Edit shows it as an
arrow from a rim around its grip, reaching where it goes in a second; dragging the tip sets it (inside the rim
is zero), on the running source too, with Undo, saved with the scene and restored by Reset. Cluster exposes
cohesion, spacing and activity; Vortex exposes circulation and radius; Flow exposes frequency and change rate.
Activity zero permits a cluster to settle. Wander exposes speed, turning and confinement size. Turbulent flow
uses a curling noise field; Flow and Turbulent flow expose strength and inertia as well as scale and
evolution. Stationary source positions do not freeze time-dependent functions. Pause freezes time; Step
advances 1/60 second independently of playback speed. Playing steps each display frame by its elapsed time, so
motion follows the refresh rate. Hidden tabs pause scene advancement. Replay runs the current setup from time
0 with your edits kept and every grid restarted; Loop (s) under More in the bottom strip (off by default,
quick picks 5, 10, 30 and 60 s) does the same each time scene time reaches its length. Neither is an Undo
step; Loop is saved with the recipe.

Shape fields (Circle, Box, Capsule) output signed depth in world units, positive inside, and live in shape
groups (Add shape group) that combine by Union, Intersection or Cut with a Blend width (the reach, 0 hard) and
a Cubic or Circular profile; the Smooth union and Moon phases scenes show them
(docs/field-experiments.md#shape-fields). Selecting any group shows its Combine, blend, Strength and Offset in
Sources. An amplitude group's Combine is Sum amplitudes (the waves interfere) or Sum densities (no
interference); an option the group above or a grid input bound to the group could not read, such as Sum
densities under a signed-amplitude read, shows disabled with the reason. On a wave scene, switching back to
Sum amplitudes leaves the parent reading density, which still shows the interference; Undo restores the signed
view.

Symmetry (Objects): Mirror lines is None, 1 Mirror, 2 Quad, 3 to 5, 6 Kaleido or 7 to 12; Twins is Same sign
or Alternating. Every source acts through its rotated and reflected images about the scene centre, one line
vertical: with Same sign the lines behave like insulating walls, with Alternating like grounded ones (one
charge near a line shows the classic image charge and the field is zero on the line). A dipole, wall or vortex
twin is the whole reflection, orientation and spin included. Markers, handles, picking and motion stay on the
real sources; dragging one moves its twins. The setting belongs to the scene: it is saved in recipes, one Undo
step named Symmetry, and loading a scene takes that scene's lines (Kaleido Droplets opens with six). Not
mirrored yet, and Objects says so: grids, their medium inputs and emitters driving them, and operands read
through density, phase, signed amplitude or speed or under an incoherent-density group (they draw once; a
source read on its own, as the root or one source in Show, is mirrored); shape distances keep their sign under
Alternating. Cost grows with the lines: every source is evaluated 2 x lines times per point.

Combine sources with sum, mean, maximum, minimum, product, root-sum-square or subtraction. Each group reduces
its ordered direct children. Subtraction uses the original first child minus the rest; a disabled base remains
zero. Nested groups can express a maximum or mean base minus separately combined cutters. Signed
strengths/functions are supported; root-sum-square is nonnegative. Empty scenes produce zero for every method.
Each node applies strength × (value + offset), with finite outputs limited to ±1,000,000. An enabled empty
group reduces to zero before its own modifiers. Preview isolates a source or group, preserving ancestor
geometry/enabling and validating the complete scene before commit. Grouping or ungrouping can change the field
under non-associative reducers or group modifiers; preserving geometry does not promise identical reduction
semantics.

## Layers and inspection

**+ View** copies the selected view's settings and selects the copy. The comparison menu beside it applies a
pair with deliberately different settings. There is no fixed limit; the views sit in a near-square grid (two
side by side, three or four 2 by 2, up to 16 as 4 by 4 and on). Remove view discards the selected view and
needs exactly one selected while more than one exists. Each view owns its Look, output, threshold policy,
density, Fix grid and X-ray; the selector under the toolbar (A, B, C, ..., All; Ctrl- or Shift-click for
several) picks the views the panels edit, and F shows one view full window, then the next. Views on the same
grid share one computation. Every canvas supports editing, probes, inspection and zoom/pan; below 801 px they
stack. Optional phase/color buffers are requested only when a visible view needs them. Views survive scene
loads.

A complex output (an orbital, or a coherent group) offers four views in Show: phase × density, density, phase
and signed amplitude. Signed amplitude is Re(ψ·e^(−iφ)) at a reference phase φ, set by the Reference phase
slider under the select (0 to 2π rad; at π the picture inverts); picking it keeps the view's palette. On a
one-sided or cyclic palette the Look tab's palette row says zero has no colour of its own and offers Use
Berlin, whose zero pivot keeps the sign visible. Phase × density takes its brightness from the density's
range, as Fit field colors do, while Fit density range is on (the default), else from the typed Density
bounds, and typing bounds turns fit off. Orbitals are slices, not projections: the color scale's title and the
probe label name the slice ("xy slice, z = 0 a0", "oblique slice", or "slices differ" for a group whose
orbitals cut different planes). Add source offers three orbitals (a 2p seen side on, the 2p ring, a 1s): one
lands in an amplitude group, or in a density sum selected as its read, and interferes with the orbitals there;
a type no group takes is disabled with the reason. The screen is the slice, so an orbital's editor turns it
with Tilt and Turn in degrees (XY, XZ and YZ are quick picks) and the canvas rotate handle spins it; the
Origin's Z is its depth behind the screen. A group set to Sum densities has no phase or signed amplitude, so
it offers only density: switching to it moves a view showing the group's phase or signed amplitude to density,
and Undo (Combine) restores the amplitude group and moves such a view back to phase × density with default
density bounds, not its earlier choice.

In Engine's Display settings, Output is SDR, the 8-bit canvas, unless set to HDR, which draws on a float16
canvas where the browser accepts one, in Display P3 and with extended tone mapping when the display reports
them. In HDR, bloom and brightness may pass white, up to the HDR headroom (1 to 16 times white, in powers of
two on the slider, default 2). The setting is kept in this browser, and Looks, scenes and recipes do not hold
it. Firefox rejects a float16 canvas, so it stays on the 8-bit canvas and the Diagnostics line says HDR is
unavailable. That line shows how the canvas is configured; it does not show that the display is HDR. Morph
time (seconds, 0 to 10, default 0.75, 0 = off) is kept in this browser too: every scene change (scene pick,
dice, Reset, opening a recipe or link, slot recall) copies the picture showing into an overlay, holds it while
the new scene compiles, then eases it out from the new scene's first frame (ease-in-out quadratic) with the
new scene live under it. Under the dissolve, sources and other objects of the same kind and formula travel
from where they showed to their places in the new scene, in tree order, whichever two scenes they come from
(the rest switch under the dissolve); the scene's motion holds meanwhile and the new scene then plays from
time 0. An edit (a slider drag, say) during the glide lands the new scene first. Startup and Morph time 0
switch at once; a failed change removes the overlay and a newer one starts its own dissolve. Below it,
Fast-forward sets how long B is held before it counts as a hold (0.1 to 2 s, default 0.4) and how long a tap's
burst runs (1 to 30 s, default 5); also kept in this browser.

Engine's Quality presets set scene and browser quality together. Fast, Default and Accurate apply at their
respective scopes. The preset label shows when values have been edited, and its reset reapplies the named
preset. Fade unresolved lives under Field › More and saves with each view's Look.

| Setting                | Where it lives               | Fast   | Default | Accurate |
| ---------------------- | ---------------------------- | ------ | ------- | -------- |
| Analysis cells         | this browser                 | 500000 | 2000000 | 8000000  |
| Supersampling          | this browser                 | Off    | Off     | 2x2      |
| Emitter detail         | every emitter of the scene   | 8      | 16      | 32       |
| Motion slices a second | the scene                    | 60     | 240     | 960      |
| Grid time step         | every wave grid of the scene | 0.9    | 0.57    | 0.4      |
| Grid band width        | every wave grid of the scene | 1      | 1.5     | 3        |
| Grid averaging time    | every wave grid of the scene | 0.5 s  | 2 s     | 5 s      |
| Water time step        | each water grid of the scene | 0.99   | 0.8     | 0.99     |
| Quantum time step      | each quantum grid            | 0.99   | 0.9     | 0.5      |
| Quantum band width     | each quantum grid            | 1      | 1.5     | 3        |

Motion slices a second is the rate motion steps at, a whole number from 1 to 10000 on a log slider. A slice's
cost is linear in it and the energy error of a close pass falls with its square: over 60 s an orbit at 0.4 of
circular speed has |dE/E| 1.2 at 60, 0.09 at 240 and 0.006 at 960, where 960 closes it and 240 still
precesses. It saves with the scene (absent is 240), and changing it while playing alters paths from then on:
poses never jump, but the picture can step forward by up to one slice of the old rate.

The device's limit caps Analysis cells, Accurate included. Values here edit at the same scope, so a value
shows the first grid's or emitter's and notes when the others differ; each object's own panel still sets it
alone. Scene settings save with the scene and links, and the two browser settings stay in this browser.

Scenes and Looks are independently selectable. Scenes initialize the field and recommend a Look; Keep current
look retains appearance across scene changes. Looks configure shading, palette, color ranges, overlays and
effects without changing sources or threshold policy. Overview Looks include Shape halos, Blueprint and
Coverage heat, which styles the selected output. The Art group (Glow lines, Warm relief, revised Cool glass,
Source flow, Field lines, Contour flow and Falling orbits) shows off effects and keeps the scene's palette;
plain Looks keep effects that depart from the field's values off. Below the Look preset, Keep current look and
Show, the Look tab stacks one row per layer in a fixed order (Field, Contours, Arrows, Ribbons, Trails,
Caustics, Analysis), each with its switch, hint and settings. Quantity layers show the quantity they draw. A
layer that cannot draw on the output shown gives a reason (docs/layered-view.md).

Trails show recent paths of moving sources. While paused, you can hide and show the same paths or change their
colour. Replay, Loop and scene replacement clear them. Each view has its own trail length, width, opacity and
colour settings.

Effects (Bloom, Brightness) and Frame (Grid upscale, Objects, Color scale, Orbit paths, Cursor readout)
follow. The Field row holds Shading, Relief and, while Relief is on, Relief strength (0 to 2, default 0.25).
Caustics on a scalar field treats the shown value as the height of a water surface, in world units, over a
floor below it, and adds the bright net of the light the surface bends: depth of the floor (0.01 to 1, default
0.1), refractive index (1.05 to 2.5, default 1.33) and strength (0 to 2, default 0.3, the brightness of an
undisturbed floor). The Sunny pool and Focusing bump scenes show it. With Bloom on, its line, field,
threshold, spread and level ring strengths, tint and whether Brightness applies before or after bloom are
settings of the Look (starting values 2, 0.05, 0.3 and spread 20). While Contour is on, the Contours row also
sets the contour line's color (default teal #75f1d1), a Look setting in both contour modes. The Ribbons layer
draws ribbons: on a scalar they climb the slope at an even speed, and on a Flow's velocity (the Vortex flow
scene, or a heat grid's Heat flux) they ride it at its true speed across the whole window. A Show preset can
have them follow another flow of the same object than the view shows: Heat flow draws the flux over the
temperature. While it is on, its row sets the ribbons as Look settings, which presets and scenes can set too:
Follow (even speed, or true speed: the Flow's velocity, or a pace growing with the slope; or, on a scalar,
fall: ribbons keep a velocity and accelerate down the slope by a fall strength, default 1 from 0.01 to 100, so
they orbit and swing through the field's lows in the scene's own time, swirl and speed not applying; or, on a
Flow, true speed up to a limit, which a Ribbon strength sets, with no ribbon where next to nothing flows),
speed (default 1), count (1400 over the view grown to 1.54 times its area), tail points (40), width (1 CSS
px), opacity (0.6), lifetime (8/3 s, the longest of lives spread from 50/160 of it), swirl (degrees up to 90,
which follows contours; default 38.7, a turn of atan 0.8, on slopes and 0 on flows; plain Looks set 0 so
ribbons follow the field), color (field sign: warm above zero and cool below, flows cool; speed bands; or one
color) and glow (emission for Bloom, default 0, only with Bloom on). Start sets where ribbons are born: random
(the whole view, the default), sources (in a ring around each enabled source; a scene without sources starts
them at random, and Start says so), point or line. The **Ribbon point** tool (R) puts the point at a click and
the **Ribbon line** tool (N) puts the line between two clicks, on the view clicked, and each also picks that
start; both need Ribbons on and a scalar or Flow view. With Ribbons off they are greyed but a click (or R / N)
turns Ribbons on in the selected views and picks the tool. A new count or tail starts the ribbons over. Color
scale draws a bar at the bottom right with the colors and the numbers they stand for, scaled by Brightness
like the picture but without Bloom's glow (a closed 0 to 2π cycle for phase, direction and complex outputs);
it has no bar for Solid or Source colors, or for a cyclic palette with Color boost, which the view rejects.
Source functions are grouped into Shapes, Noise and Waves families. Sink (a heavy-tailed peak), Vortex (signed
spiral arms that turn with scene time, down to -0.3), Wall (a rotatable capsule ridge that sways about its
angle by 0.25 rad at 0.2 rad/s of scene time) and Noise blob (a Gaussian envelope modulating coherent noise
that also drifts across the blob with scene time) sit under Shapes. Both stand still when paused. Wire and
Magnetic dipole are exact sources whose value is the flux function, softened at the centre like Sink, so
contours of the field (Levels, Threshold) are the magnetic field lines and several sources sum; a wire is -ln
r (circles), a dipole points along its source's rotation (extremes ±1). Mass well is the Newtonian potential
-G·m/d of a mass the size of its strength, softened by a spline inside its core (softness × size) and exact
outside it, the same law Gravity pulls with, so Fall ribbons at strength 1 feel what the masses feel. Point
charge is the same upside down, the law Coulomb pushes and pulls with; the plain Charge is a soft blob. In
Edit, the buttons beside Add source (Charge, Point charge, Sink, Vortex, Wall, Noise blob, Wire, Dipole, Mass
well) choose the type the next source is added as. Markers show ↓ for a sink, ↻ for a vortex, ~ for a noise
blob, ⊙ for a wire, ↔ for a dipole and • for a mass well before the number, a point charge shows + or −
instead of one, and a wall gets a dashed line along its length.

Focusing bump also draws a cut through its hump of water with the light in it, and tells how bright the middle
of the floor is in plain sunlight.

Use **Add Flow group**, then choose **Flow** in Add to place members. **Show** offers the sum's velocity,
speed, divergence and curl. **Potential flow around a cylinder** combines a uniform Flow and a doublet so
ribbons show the combined field.

Choose no shading, Threshold fill, opaque scalar heatmap, source-color mixing, wave phase or field-slope
direction. Cyclic shading can use color alone or color with magnitude; Phase × amplitude and Direction × slope
are reusable Looks. Source mixing offers weighted RGB, additive light, linear-light, perceptual Oklab, Screen
and dominant-source modes. Additive mixing intentionally clips bright overlaps. Negative sources still affect
the scalar field. Phase is available for native wave functions; combined phase uses signed weighted phasors
and fades destructive interference. Field-slope direction points uphill, not along source velocity, and fades
flat areas.

Optional overlays include the active contour, 2–16 level contours, gradient arrows, grid, point classes,
critical points (peaks ▲, pits ▽ and saddles × of the analysis nodes; their own Analysis key, independent of
X-ray), sample values, source markers and orbit paths. Level contours sit at whole multiples of a gap counted
from the threshold (From threshold) or halve toward zero on each side (Logarithmic), none within half a gap of
the threshold. Line style is Even contrast, Strength by size or Thicker toward the centre; Palette-colored
levels applies off Color heatmap, where lines are white. The active contour is emphasized. Arrows point
uphill, suppress unreadable tiny marks and fade small arrows smoothly. Density is configurable. Point classes
need at least 8 CSS pixels between nodes. Values show a readable subset, centered on their real nodes
including the field edges. Sample values and sampled-range diagnostics use two decimals; tiny signed values
display 0.00. The marker key in the legend stack names the canvas marks when Frame Objects displays source
marks, Critical points (▲ peak, ▽ pit, × saddle), or Phase singularities (+ and −) is on. Phase singularities,
an Analysis key for complex outputs (off by default; per view, saved with the Look), marks every analysis cell
whose phase winds: the wrapped phase differences round its four corners sum to a nonzero multiple of 2π. + is
where the phase grows going from the x axis toward the y axis (clockwise on screen), − the reverse; the mark
sits at the cell centre, so it is within one cell of the zero.

Values equal to the threshold count as high. Ambiguous cells can connect high corners, low corners, follow
their bilinear center, or use the asymptotic decider (the bilinear saddle value against the level). Inspect
shows the selected cell's values, case, edge crossings and resulting segments. Contours (in Measure) picks how
every contour draws. Field contours, the default, evaluate the field per pixel across the whole window for the
threshold fill, the Contour overlay and level lines; the Ambiguous cells choice does not shape them. Marching
squares draws all three from the analysis grid's cells with the same corners and Ambiguous cells rule:
straight segments for the threshold line and each level, with the level styles kept, and the threshold fill
bounded by those segments cell by cell.

## Painting in a scene

Open **Paint a wave wall** to draw a barrier while waves propagate. Select the Paint field in Objects, choose
the **Paint** tool, and drag over the view. The canvas shows the target bounds and brush footprint. Use the
brush value to draw or erase. Paint fields can be added through Objects and seen directly or bound to a solver
input such as Walls. Pause before painting a field that moves.

Each stroke is one step in the scene's Undo history, alongside object and property edits. Use Undo or Ctrl/⌘ Z
outside inputs to undo the stroke. Changing a Paint field's grid size interpolates its values. Save JSON and
Share finish the current stroke and preserve the authored samples in the scene recipe. Opening that recipe
starts simulation again from its authored setup.

Overlapping live edits compose in one desired scene. Sampling and scene metadata commit atomically; stale
responses cannot overwrite newer edits. Failed requests preserve the last valid scene. Dragging coalesces
pending targets while displaying intermediate results and retaining the final pointer-up position.

## Performance

Frame timing is described under Diagnostics above. GPU timestamps show in Chromium only; Firefox's are
unreliable, so presented frames are its only measure. The dev and preview servers set cross-origin isolation
for a finer clock. Measurements are single-machine and live with the mechanism they measure in
[docs/architecture.md](docs/architecture.md), starting at
[Measuring frame time](docs/architecture.md#measuring-frame-time); this README states none.
