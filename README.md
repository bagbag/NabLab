# Marching Squares Explorer

For session recovery, start with [STATE.md](STATE.md); [TODO.md](TODO.md) owns the current backlog.

Build with `pnpm build`, then run `pnpm preview`. The static site is in `dist/`, ready for GitHub Pages or
another static host. The standard `index.html` still mounts the earlier Canvas 2D explorer; the integrated
greenfield WebGPU main is the product target but has not yet replaced that entry. `gpu-preview.html` is an
unmaintained earlier experiment, not the production migration path. The legacy implementation receives no
maintenance or compatibility work; useful capability commitments and acceptance remain tracked in
[TODO.md](TODO.md). Earlier standalone archive builds have been retired; their release records remain
historical evidence only.

The V4 preview 12 checkpoint is retained here as historical evidence; its archived files were retired on
2026-11-03 and are no longer available. At publication it batched sparse GPU reads and improved gain sliders,
retaining actual-lattice values, Remix, Grid, scalar probes and independent heatmap bounds. All792 normal
tests, strict typechecks,22 static/control E2E cases and independent GPU/desktop/narrow/DPR2 checks passed. At
publication all ten files matched the tested build and checked live HTTP assets; earlier archive builds are
retired as well.

At that V4 checkpoint, the matched native-Gaussian label workflow's median Step-to-ready time fell from37.7
to6.1ms in Chromium and56 to11ms in Firefox at64 samples; at1024 it fell from49.9 to10.2ms and72.5 to10ms.
These small sequential observations include scheduling, commit, drawing and labels, not just GPU execution;
they do not certify60FPS.

## Build and test

Use Node.js 26 and pnpm (the exact manager version is pinned in `package.json`):

```sh
pnpm install --frozen-lockfile
pnpm build
pnpm test
pnpm exec playwright install chromium firefox
pnpm test:browser
pnpm test:e2e
pnpm typecheck
pnpm format:check
pnpm lint
pnpm dev
pnpm preview
```

Vite+ (`vp build`) uses Vite to compile TypeScript modules, styles and workers into `dist/`. Worker imports
use Vite's supported `?worker` form with external worker assets. There is no custom bundler, single-file
packager, worker-source loader or dependency patch. Publish the entire contents of `dist/`; relative assets
support project subpaths. `pnpm dev` serves source modules and `pnpm preview` serves the built site. Use HTTP
rather than opening the new pages with `file://`. Runtime licenses ship in `RUNTIME-LICENSES.txt`; palette
notices remain available in the UI.

The approved toolchain is pinned in `pnpm-lock.yaml`; use pnpm rather than npm. Vite+, Vitest browser
projects, Oxfmt and Oxlint share `vite.config.ts`. Formatting sorts imports and keeps arrow-parameter
parentheses; linting requires braces and checks correctness. The existing lint backlog remains tracked in
TODO.md. Application, worker and tooling have separate strict TypeScript checks. Node-only packaging tests use
JavaScript, so no additional Node typings dependency is needed.

`source/index.html` still loads the earlier `source/main.ts` Canvas 2D application. Its modules remain in the
repository for the current standard entry but are not a maintenance or compatibility target. The greenfield
main lives in `source/app/main-explorer.tsx` and `source/runtime/field-*`: Preact + Signals UI,
authored-intent and history controller, typed session, mixed-field WebGPU worker, and worker-owned GPU
rendering. Mounted browser tests cover real interactions including custom-code editing, painting/Undo,
recording and recipe actions.

The greenfield main is served locally at `http://127.0.0.1:4186/field-explorer/`;
[TODO.md](TODO.md#current-working-intermediate--static-site) records the candidate, evidence and remaining
acceptance. The current static artifact is the 84-module, 77ms candidate: worker
`field-execution-worker-BZPJAUEV.js`, main `index-C94ZJkOL.js`, CSS `index-CSAGmjXc.css`. Its bounded static
gate passed4/4 in5.6s across Chromium and headed Firefox, covering real GPU-worker startup at desktop/narrow
widths, continuous labels, and frozen-control Save JSON. It includes submitted viewport, Clear, CPU/GPU
diagnostics and policy-guard changes. Current source implements native stateless submission, GPU-resident
Auto/statistics, asynchronous captured observations, direct native rendering, ordered recording and async
recipe snapshots that wait for matching accepted effective controls (unavailable frozen controls fail closed
rather than serializing stale values). Focused correctness gates include current-source component GPU6 and
controller2 cases. The mounted-main GPU gate is still under investigation: Chromium1/1 passed, while headed
Firefox1/1 failed because render capture was missing; timing span drops were reported explicitly. That Firefox
gate is at its two-attempt limit after independent challenge, pending renewed user permission. Focused Clear
repair is independently accepted in source (4/4 units, 2/2 actual-GPU browser tests, and all three
typechecks); two older controller fixtures remain held, so this is not release certification. The static gate
does not close that held diagnostic case or the Charge dance glitch. The earlier198–218ms Firefox profile
measured an older blocking revision; neither it nor the served artifact measures the current native loop's
sustained playback or presentation FPS. GPU timing transport is implemented; the held capture-verification
gates remain open. No legacy-runtime parity gate is part of acceptance.

Vitest runs model, simulated UI/canvas and real Node-worker tests. Its Playwright browser project imports
numerical/runtime modules and loads the built pages for GUI integration in Chromium and Firefox; browser/all
scripts build first. `test:e2e` checks both static pages and worker assets under a project subpath, blocking
requests outside that subpath. Release acceptance also covers desktop and emulated touch layouts.
Installations and browser launch require elevated sandbox permissions in this development environment.
Temporary screenshots, profiling scripts and logs live in ignored `.scratch/`.

Chromium tests select Playwright's `chromium` channel (full Chromium in new headless mode). The default
headless shell used SwiftShader on this host and stalled unrelated checks behind dense contour draws; the full
browser uses Metal here. This setting does not guarantee hardware acceleration on every machine. Firefox keeps
its normal desktop launcher because the host's headless profile exposes no WebGPU adapter; concurrency,
deadlines and assertions are unchanged.

Two earlier final runs encountered intermittent Firefox initialization/session timeouts. Controlled
lifecycle/workload checks and the subsequent normal 720-case run pass; the cause remains unresolved in
TODO.md. No cleanup workaround, timeout increase or concurrency reduction was applied.

## Historical GPU preview snapshot

The following describes the retired V4 GPU preview, not the current product or a supported alternate entry.
The implementation/build remains historical evidence; the useful capability commitments are tracked for the
greenfield main.

The retired GPU preview supported moving Gaussian/group fields, custom JavaScript, a painted saddle, up to
1024 display samples, heatmap/fill/classic contours, actual GPU cell inspection, scalar point/profile/time
probes, per-frame Auto, property undo/redo and versioned recipe save/open/share. Native fields and rendering
stay in an OffscreenCanvas worker; custom code runs in a separate terminable worker. It does not yet include
the complete explorer's scene/Look catalog, canvas gestures or comparison. Those were limitations of that
retired preview, not a current migration plan.

In the retired preview, **Copy share link** created a static URL preserving authored objects and workspace
settings. Opening restarts at time0; imported JavaScript waits for explicit activation. Clipboard denial
leaves the link available to select/copy. Large recipes use Save JSON instead of a URL; share fragments are
limited to64KiB. No sharing service is required.

The retired preview also had **Point probe** and **Line probe** canvas tools with editable coordinates.
Measurements reconstruct the committed sample lattice bilinearly. Capture a line profile on request, or enable
**Record point** to plot observations over simulation time; recording is off by default. Captures show their
time/tick and identify an earlier field after changes. Recipes preserve probe positions and recording
preference; opening starts a fresh history. The complete explorer's existing cell inspector remains separate.

The retired preview exposed **Color minimum/maximum** independently of the threshold and Auto controls.
**Palette defaults** restores 0…1 for its current sequential palettes. Invalid or incomplete input keeps the
last valid colors while retaining the draft and its local error. Recipes preserve full-precision accepted
bounds; older recipes retain the original 0…1 appearance.

**Analysis grid** marks the committed sample lattice independently of shading and contours. It starts off and
saves with the workspace. The grid reuses its drawing across simulation ticks; toggling it requires no field
computation or sample readback.

In the retired preview, **Sample values** labelled the actual committed lattice nodes. It kept the complete
explorer's readable spacing and clips labels at their absolute edge positions. Readable nodes are gathered in
batches of at most256, with one packed GPU readback per nonempty batch; a complete frame appears together. The
layer starts off, saves with the workspace and adds observation/text work only when enabled.

Gain sliders fit imported/remixed values without clamping their thumbs. Their bounds stay stable while focused
or dragged, then refit when editing ends or the scene changes. Only labels round; saved values and existing
gesture Undo remain unchanged.

The retired preview's **Remix** varied enabled native gains and supported edge softness by up to20% in either
direction per click. It showed the used seed, preserved object motion/time and recorded one property edit for
Undo/Redo. Custom and painted fields stayed untouched; staged imports disabled the action. GPU rejection
retained the previous field. Saved recipes contained the exact resulting parameters.

That retired preview used WebGL2. The current greenfield main uses the approved vgpu public core with direct
WGSL, without a dependency patch. Library-comparison experiments remain separate from product behavior.

## Workspace and controls

Scene and Look controls stay above the canvas. Pan/Edit/Inspect, playback, speed and Zoom/Fit share one
wrapping toolbar in the render panel; samples, combination, preview, motion and threshold sit in Field. Pan is
the default; canvas transform handles and painting appear only in Edit. Contour Lab starts in Inspect. The
right side shows the contextual editor and expanded Field settings/Layers; narrow screens stack them below the
plot. Inspect shows the selected cell, classifications, case number and optional enlarged diagram. Only
Inspect highlights that cell.

Choose 16, 17, 32, 64, 128, 256 or 512 samples per axis. There are one fewer cells per axis: 16 samples put a
cell at the center, while 17 put a sample at the center and give 16 cells. Most scene changes preserve your
chosen sample count. Contour Lab temporarily uses 17 for cell inspection; leaving it restores your preference.
Painted mode starts with 16 samples.

Zoom with the slider or wheel; pan with Pan or Shift-drag; Fit view restores the whole field. The plot
normally has an 8 CSS pixel inset. Sample labels stay centered at their true coordinates and are clipped at
canvas edges; enabling values never changes the plot transform. Hints overlay the plot and never move it.
Arrow keys change focused dropdowns directly, skipping disabled options; Enter, Space and Alt+Down retain
normal opening behavior.

Edit shows compact Move, Size, Rotate and Strength grips with numeric values and hover feedback. Start a
parameter drag with Alt for fine adjustment. Selected groups show a box around member positions/sizes and
highlight their members; resizing and rotation keep the visible group center fixed where the group's own
motion bounds permit it, while retaining local member frames. A status message identifies constrained
transforms. Multiple selections share a centered Move grip. These guides appear only in Edit.

Diagnostics show FPS, worker computation, delivery/queue/unpacking overhead, drawing time and simulation time.
FPS uses a rolling redraw window reset on scene changes and playback changes. Timings are observations of the
current browser, not guaranteed frame rates.

## Threshold and color ranges

Living scenes start with useful Auto settings. Auto chooses the actual threshold and observed range, rather
than using the maximum possible overlap as the default slider domain. Most scenes use a stratified histogram
threshold; wave/ring/atom scenes use an explicit relative level, and signed charge scenes preserve zero.
Analysis visits at most 4096 values once for every new committed field frame. There is no independent
update-rate control. Bounds and level changes use configurable wall-clock exponential averaging (0–3 seconds,
default 1 second), with the same response at different frame rates. The active threshold range is displayed.

Dragging the threshold disables Auto and freezes its range. Turn Auto back on to resume adaptation. Field
settings also retain Full source bounds, Estimated sampled layouts, manual bounds, and Fit current range. Full
bounds derive conservative native-function intervals; unknown custom functions use the estimator. Estimates
examine reproducible layouts and are not guarantees about every future field. Fit current range includes
padding and then stays fixed. Each field mode retains its own threshold/range. Thresholds and bounds keep full
JavaScript numeric precision; the slider does not snap computed values to a decimal step. Only displayed
labels round.

Heatmap and level-contour colors share one value mapping. Fitted colors can use a separate range from the
threshold control; Fit colors refreshes it, and Threshold range restores the shared domain. Color boost
optionally increases low-value contrast. Color range choices are Fit field, Follow threshold and Fixed bounds.
Palette default sets Berlin to −1 … +1 and other scalar palettes to 0 … 1; fixed bounds remain independent of
source and threshold edits. Scalar palettes include Viridis, Magma, Inferno, Plasma, Cividis, Batlow, Berlin,
grayscale and Classic blue–amber. Berlin keeps its neutral pivot at zero. Cyclic phase and field-slope
direction use Twilight. Attribution is embedded in the HTML and in `THIRD-PARTY-NOTICES.txt`.

## Sources and formulas

The tree checklist supports sources, persistent nested groups, enabling and temporary selection. All sources
selects leaves for bulk edits. Ctrl/⌘-click toggles canvas membership. Selected ancestors subsume descendants;
unchecking a child expands the ancestor selection into the remaining branches. Group selection wraps selected
objects; Ungroup releases its children, and Parent group reparents without moving world geometry. Empty-space
clicks clear selection unless modified. Up to 32 source leaves are supported; group headers do not consume
that capacity.

Small source-center hit targets remain available even at zero strength, without a contour or with markers
hidden: 12 CSS pixels for mouse/pen and 22 for touch. Away from those handles, body picking requires the
visible above-threshold region, then chooses the strongest absolute contribution. Distant Gaussian tails do
not select sources.

Shape, size, strength, offset, rotation, softness and color edits apply live, changing only that property.
Mixed values are indicated; mixed source/group selections expose compatible common controls. Groups own a
uniform size, rotation, strength/offset and child combination. Source function/color controls apply to leaves.
In Edit, selected-object handles change size, strength and rotation; a selected group has a center drag
handle. Edit handles can be hidden. Dragging translates orbit/wander regions and respects active moving-object
domains. Native functions include Gaussian, ellipse, ring, square, diamond, ripple, cone, heart, bat
silhouette, star, flower, coherent noise, fractal noise, and horizontal/reverse/vertical/radial waves.
Displayed code comes from the functions themselves. Soft silhouettes cross 0.5 at their outline and merge
through continuous tails. Heart and radial silhouette distances are approximations, not uniformly Euclidean
distances.

Custom JavaScript accepts `(x, y, t, softness) => value`; three-argument functions remain compatible. x/y are
local coordinates divided by source size; t is simulation time in seconds. Contribution is
`strength × (function output + value offset)`. Offsets also shift a source’s far-away background. Enabled is
separate from selection; disabled sources retain their settings but do not contribute, render or move.
Contributions and final samples must be finite with magnitude at most 1,000,000. Code should be deterministic
and free of side effects.

Custom drafts apply after a 350 ms typing pause. Invalid drafts preserve the valid scene and show an editor
error. Changing selection cancels queued drafts. This is trusted executable JavaScript, not a security
sandbox. Compilation/evaluation run in a terminable worker with a two-second watchdog; a timeout preserves the
scene and pauses playback. Correct the code, then resume.

## Scenes, motion and field composition

Twenty-three curated scenes cover droplets, Carbon-12 nucleus, active cluster, ring, noise, terrain, four wave
experiments, holes, seeded random shapes, vortex, flow garden, four signed-charge experiments, Contour Lab and
a compressed solar system. Only the Soft shapes scene was removed; all its native shape functions remain
available.

Loading/resetting a scene restores its sources, time, combination, threshold policy, motion settings, palette,
shading, layers, playback, selection and camera together. Most scenes preserve the user's sample preference.
Reset restores the current scene. Reload starts with the complete Droplets profile, overriding
browser-restored form values. Scenes are scalar-field illustrations, not physical simulations. Nucleus now
illustrates Carbon-12 with six protons, six neutrons and six bounded wandering electrons; its core particles
also move. Solar system has the Sun and eight planets with compressed distances and speeds.

Motion for chooses Field members, Selected objects or Group members. A group can move as a whole and
independently supply member defaults; children can inherit or override motion/settings. Explicit Still differs
from Inherit. Bounds travel with group frames; reparenting follows new inherited defaults while retaining
explicit overrides. Motion includes drift/bounce, active Cluster, Collapse, Vortex, noise Flow, repulsion,
Orbit, bounded Wander, cursor attraction and stationary sources. Cluster exposes cohesion, spacing and
activity; Vortex exposes circulation and radius; Flow exposes frequency and change rate. Activity zero permits
a cluster to settle. Wander exposes speed, turning and confinement size. Turbulent flow uses a curling noise
field; Flow and Turbulent flow expose strength and inertia as well as scale and evolution. Stationary source
positions do not freeze time-dependent functions. Pause freezes time; Step advances 1/60 second independently
of playback speed. Hidden tabs and Painted mode do not advance the living simulation.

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

Compare adds a second shading view of the same committed field, camera, palette and overlays. Both canvases
support editing/inspection and zoom/pan; mobile layouts stack them. Optional phase/color buffers are requested
only when a visible view needs them. Comparison choice survives scene/Look changes, with independent
painted/living state.

Scenes and Looks are independently selectable. Scenes initialize the field and recommend a Look; Keep current
look retains appearance across scene changes. Looks configure shading, palette, color ranges and overlays
without changing sources or threshold policy. Source functions are grouped into Shapes, Noise, Waves and
Custom JavaScript families.

Choose no shading, Threshold fill, opaque scalar heatmap, source-color mixing, wave phase or field-slope
direction. Cyclic shading can use color alone or color with magnitude; Phase × amplitude and Direction × slope
are reusable Looks. Source mixing offers weighted RGB, additive light, linear-light, perceptual Oklab, Screen
and dominant-source modes. Additive mixing intentionally clips bright overlaps. Negative sources still affect
the scalar field. Phase is available for native wave functions; combined phase uses signed weighted phasors
and fades destructive interference. Field-slope direction points uphill, not along source velocity, and fades
flat areas.

Optional overlays include the active contour, 2–16 level contours, gradient arrows, grid, point classes,
sample values, source markers and orbit paths. Level contours follow the heatmap palette and value mapping;
the active contour is emphasized. Arrows point uphill, suppress unreadable tiny marks and fade small arrows
smoothly. Density is configurable. Point classes need at least 8 CSS pixels between nodes. Values show a
readable subset, centered on their real nodes including the field edges. Sample values and sampled-range
diagnostics use two decimals; tiny signed values display 0.00.

Values equal to the threshold count as high. Ambiguous cells can connect high corners, low corners, or follow
their bilinear center. Inspect shows the selected cell's values, case, edge crossings and resulting segments.
The threshold-fill mask uses bilinear interpolation, so its coarse-grid boundary can differ from straight
marching-squares segments.

## Painted fields and integrity

Mode switching retains painted values, sample count, threshold, selected cell and undo history, and retains
the living scene. Paint grid points with the chosen brush value. Undo restores a whole stroke via the button
or Ctrl/⌘ Z outside inputs; up to 100 strokes are retained. Changing painted resolution interpolates values
and clears history. Reset/pattern changes replace the field and clear history. State is held in memory and is
not saved across reloads.

Overlapping live edits compose in one desired scene. Sampling and scene metadata commit atomically; stale
responses cannot overwrite newer edits. Failed requests preserve the last valid scene. Dragging coalesces
pending targets while displaying intermediate results and retaining the final pointer-up position.

## Performance

The standard `index.html` entry currently uses Canvas 2D, cached grid/contour geometry, reusable image
buffers, batched point/arrow drawing and idle redraw suppression. Paused level contours can reuse one raster
across threshold changes; animated fields draw them directly. Native Gaussian and noise grids reuse repeated
calculations. Field, color and phase results use transferable buffers; public field rows remain ordinary
arrays. SharedArrayBuffer is not used; the default static deployment does not configure cross-origin
isolation. Transfer avoids cloning large payloads, while packing/unpacking and drawing still cost time. This
describes the earlier standard-entry implementation, not the greenfield product renderer.

On this machine, Chromium Terrain at 512 samples reduced worker sampling from about 20.6 to 8.7 ms and
round-trip time from 32.9 to 17 ms after native-grid reuse and packed transfers. These measurements exclude
drawing; terrain levels still add substantial rendering cost. Firefox Canvas paths remain substantially slower
in several dense scenes. Cold Waves startup and high-resolution animation remain performance investigation
targets; no fixed FPS promise is made. The production target is GPU-native Float32 sampling with worker-owned
OffscreenCanvas and isolated CPU custom-JavaScript inputs, now integrated in the greenfield source. The old
Canvas 2D implementation remains only in the current standard entry pending product acceptance and activation.
Its measured Terrain regression remains an accepted intermediate, not a repaired result. Further CPU
optimization targets only work retained on the CPU. The parallel
[rendering experiment](docs/rendering-experiment.md). Broader [field experiments](docs/field-experiments.md)
also run separately; the remaining work and proposals are owned by [TODO.md](TODO.md).

The earlier Canvas 2D entry measured native Terrain512 sampling at about 10.2 ms versus 8.2 ms at the V3
checkpoint. This regression remains accepted in that entry; it is not reported as fixed. The production GPU
path is integrated in greenfield source. Further CPU optimization targets only work retained on the CPU.
