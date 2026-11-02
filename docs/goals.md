# Marching squares explorer

## Outcome

Provide an interactive, locally runnable page for people exploring how marching squares turns a scalar field into contours. Direct manipulation and optional explanations should make the relationship between input values, the threshold, individual cells, and the resulting contour visible.

## First milestone

Deliver a single HTML file with embedded JavaScript and CSS that opens in a browser without a server or external dependencies. It starts with an interesting field and immediately displays its contour.

The explorer can:

- Set a selectable scalar brush value by clicking or dragging across grid points, using mouse or touch.
- Adjust the threshold and see the contour update.
- Independently toggle the contour and explanatory overlays, including the grid, point values, and above-threshold classification.
- Inspect a cell and see its corner values, classifications, case number, and resulting segments.
- Choose between ambiguity-resolution methods and see how the selected method resolves ambiguous cells.
- Load a few simple starting patterns, including a saddle case, and reset an experiment.
- Toggle a continuous heatmap of the interpolated field values.
- See an enlarged selected-cell diagram with corner values, classifications, edge crossings, and segments.
- Undo complete drawing strokes without resetting the field.

The interface makes the brush value and affected point clear and explains how values equal to the threshold are classified. Numeric overlays remain optional and controls remain usable at common screen sizes. Canvas marks and labels preserve their CSS display size on high-DPI screens.

## Acceptance evidence

Open the file directly in a browser and exercise editing, threshold changes, overlays, presets, reset, and cell inspection. Construct and inspect a saddle case, compare ambiguity-resolution methods, and observe how changing a corner value or threshold changes its result. Check that intermediate values produce interpolated contour crossings and that mouse and touch interactions work.

Verify that a whole drag is undone in one action, the heatmap can be hidden independently, and the enlarged diagram reflects the selected cell. Check layout, hit testing, and readability across desktop and mobile viewports and different pixel densities.

The value hypothesis is that direct editing and optional cell-level explanations help someone understand how local decisions form a contour. The cheapest useful test is to have an explorer construct and inspect several different patterns, including a saddle, and describe the resulting changes.

## Living field milestone (ratified)

Extend exploration to moving, formula-defined sources whose combined field produces changing contours. Preserve separate painted and living experiments when switching modes. Sources can be added, removed, dragged, and edited through their shape/influence function, size, and strength. Ship predefined shapes as TypeScript functions and also allow a live custom JavaScript `(x, y, t) => value` function after a short typing debounce. Here x and y are local coordinates and t is simulation time in seconds: pausing freezes it, stepping advances it, restarting resets it. No mathematical expression parser is required. Custom JavaScript is a trusted-code feature; evaluate it in a terminable worker with a timeout so invalid or hanging code preserves the last valid scene and leaves the controls responsive. Motion initially supports drift/bounce, attraction, and repulsion, with pause, single-step, and speed controls.

Offer sum, mean, maximum, minimum, product, and root-sum-square combination, defaulting to sum. Explain their meanings and accommodate their output ranges in threshold and heatmap controls. Resolution is configurable from coarse inspection to finer grids; changing resolution resamples the same living scene without changing its objects. Zoom and pan keep individual cells inspectable. Preserve existing optional overlays, ambiguity choices, enlarged cell inspection, and the offline HTML output built from TypeScript with Canvas 2D.

Acceptance: watch sources merge and separate; pause and inspect a cell; compare all six combination methods and multiple resolutions with stationary objects; edit a formula and observe its field; recover from invalid formulas without corrupting the scene. Verify painted experiments survive a living-mode visit. Use a simple moving two-source scene as the earliest executable proof. Measure performance on larger grids before claiming supported animation rates. The value hypothesis is that controllable movement and formula-defined influence expose contour changes that are cumbersome to construct manually.

Motion formulas, collisions, flocking, and 3D are deferred. Desktop mouse and emulated mobile touch browser acceptance has executable Chromium evidence.

## Living-field interaction refinements (ratified)

Use compact global controls at the top and fit the square canvas into the remaining desktop viewport. Keep Field settings and Layers expanded in their own right-hand panel below the contextual editor; omit Combination help. Edit and Inspect choose the contextual side panel: sources, paint tools, or the cell inspector. Only Inspect shows the selected-cell highlight and diagram; switching to Edit preserves the selection for later inspection. Use intrinsic panel/list sizes without decorative blank space. Keep only useful optional help and code disclosures. Use a small plot inset and one shared transform for drawing and input. Sample labels may add a text gutter without resizing the canvas.

Use a source checklist with an All checkbox and a partial-selection state. Ctrl/Cmd-click toggles canvas membership; a selected group can be dragged together. Sliders edit size and strength, and native shape changes apply live. Each control changes only its property across the group; mixed values are indicated. Replace Apply, separate bulk scope, and bulk property checkboxes with this one selection model. Custom code uses a 350 ms debounce; invalid drafts retain the valid running scene and show an editor-specific error. Timeouts still pause the scene. Include heart, bat silhouette, star, and flower native presets.

Keep source access independent of contour visibility through a small fixed screen-space handle target and the source list. Away from handles, accept body picks only within the displayed threshold region, choosing the strongest absolute contribution. Do not select invisible far-away field tails. Empty-space clicks clear selection without modifiers.

Use 0.01 threshold steps for normal ranges and finer steps for narrow custom ranges. Preserve threshold policies and manual bounds across mode switching. Living Auto selects useful observed bounds and a useful level; manual interaction freezes them. Retain conservative source bounds, sampled estimates and snapshot fitting as explicit alternatives. Include FPS in the always-visible header diagnostics without a separate canvas counter or disclosure button. Keep source checkbox rows compact.

Provide a distinct Threshold fill overview layer as a cached raster mask of the bilinear field. Keep individual classified samples for zoomed inspection; explain the coarse-grid boundary difference from straight marching-squares segments in optional layer help. Batch points, cache contours, and coalesce redraws. Render text using readable CSS-pixel fonts. Show a spaced subset of sample-value labels at overview scale, with more labels as zoom permits; zoom hints overlay the canvas without resizing it. Place the cell-diagram visibility control in Inspect beside the diagram. Arrow keys change focused dropdowns directly while preserving normal opening keys.

Acceptance covers composition of overlapping edits, stable slider bounds during motion, per-property group editing, mixed states, weak-source access, rejection of distant tails, shared input/drawing transforms, debounce cancellation, stale response protection, and preservation of painted/living experiments. Desktop and emulated mobile touch layout acceptance is checked with Playwright; performance observations are engine- and machine-specific.

## Other deferrals

Saving, importing or exporting fields and guided tutorials remain outside the current milestones.

## Visualization release checkpoint (completed)

Finish and verify a standalone version before the next experiments. Include 512 samples per axis; fixed two-decimal sample labels with evenly spaced rows; cached grid and lazy reusable shading buffers; event-driven idle rendering; per-source Softness and a fourth custom function argument; opaque color heatmap using fixed value bounds; multi-level topographic contours; individual source preview; and gradient arrows. Silhouette presets use continuous falloff around their preserved 0.5 outline. Softness is exposed for applicable silhouettes and custom functions. Gaussian defaults remain unchanged. Heart and radial silhouette distances are approximations, not uniformly Euclidean distances.

Acceptance: unit and worker tests, actual Playwright desktop/touch checks, visible label/overlay inspection, and browser measurements compared with the previous output. Completed: 106 Node tests pass, independent preview/render review passed, and Playwright desktop/emulated-touch plus new layer checks pass. `versions/marching-squares-v2.html` preserves the standalone checkpoint.

## Color and experiments milestone (completed in v3)

After the visualization checkpoint, add stable per-source colors and a contribution-mixing view; reproducible scenes including droplets, a nucleus/orbit-like illustration, clusters and a ring; coherent animated noise fields; and the previously proposed positive/negative hole-cutting sources, cursor attractor and seeded random scene. These remain scalar-field illustrations, not physical or atomic simulations. Scene loading replaces the living experiment coherently, including sources, time, motion, combination and useful visualization settings. Noise and color must compose with the existing single-source preview, soft sources, inspection and fixed value ranges. All remain offline in the generated HTML; optional experiments must not add work to the default rendering path.

## Curated experiments refinements (ratified)

Every scene is a full starting configuration, including threshold policy, view, palette, overlays, level count, mixing, motion, speed, playback, combined preview and fit view. The user sample-count preference survives ordinary scene changes. Contour Lab temporarily uses 17 samples for 16 cells, then the preference is restored. Offer 16 and 17 for their distinct central cell/sample alignment; omit redundant 15. Subsequent edits compose with an in-flight load; scene data and its metadata commit together. Reset restores the current preset, not the original droplets unconditionally. Newer selection, inspection and camera actions remain authoritative.

Scalar level contours share the selected heatmap palette and value mapping, with an outline for legibility; the active threshold remains emphasized. Scientific palette tables are bundled with attribution: Viridis, Magma, Inferno, Plasma, Cividis, Batlow, Berlin, grayscale and Classic blue–amber for scalar values; cyclic Twilight for phase and direction. Berlin's neutral pivot remains zero, including asymmetric or one-sided ranges.

Wave phase has explicit plane/radial wave functions. Combined phase is the signed-strength-weighted phasor angle; destructive interference fades by coherence, and unsupported shapes do not invent a phase. Gradient direction is independently available for every scalar field, fading flat regions. Both views use a fixed cyclic scale distinct from scalar range controls.

Motion includes active Cluster with cohesion, separation, damping and configurable activity; activity zero allows settling. Collapse retains pure attraction. Vortex and coherent noise Flow have contextual controls. Retain drift, repulsion, orbit, cursor attraction and stationary sources. Add bounded heterogeneous wandering for moving atom particles; move the fixed-orbit illustration to a separate compressed Solar system scene. These are visual dynamics, not physical simulations.

Range policy is now ratified: Auto chooses both a useful actual threshold and useful observed range, rather than making rare total source overlap define the default slider. Use histogram analysis for ordinary fields, scene-selected relative levels for waves/ring/atom and zero for signed charge scenes. Analyze a bounded sample approximately 30 times per second, expand promptly, delay contraction and smooth level changes. Threshold interaction disables Auto and freezes its range; reenabling Auto resumes it. Retain explicit Full source bounds, Estimated sampled layouts, manual bounds and padded Fit current range. Color contrast remains independently configurable. Do not advertise estimates as guarantees or add redundant estimation hints.

## Version 3 checkpoint (completed)

Create a new working standalone version at the root F5 entry and preserve a frozen v3 copy under `versions/`. Organize authoring under `source/` and tests under `source/test/`. Preserve useful features: the user explicitly approved removing only the Soft shapes scene, retaining its native functions; the delegated sample-count decision retains 16 and 17.

Include the native shapes, palettes, phase/direction, source colors/mixing, noise and complete scene profiles. Refine Nucleus into a lithium-7 illustration with three protons, four neutrons and three electrons; core particles and electrons use bounded wandering rather than fixed ellipses. Keep this illustrative rather than claiming physical accuracy. Solar system provides the Sun and eight named planets with compressed orbital distances/speeds. Cluster should expose structure through scalar heatmap/levels and separation, rather than flattening into additive white. Extend the successful Dipole with moving dipole, quadrupole and charge dance, and Waves with standing, crossing and ripple-interference scenes.

Resolve restored-control startup mismatch, transactional scene metadata, live source dragging, edge value-label alignment and tiny numeric labels. Diagnostics retain FPS and useful compute/delivery/draw timings, omitting redundant sample/cell counts. Profile Terrain at 512 and Waves cold startup in actual browsers; transfer typed results and optimize repeated native calculations before selecting another backend. Preserve the standalone file contract; no Rust/Wasm or GPU migration has been ratified.

Acceptance requires all model/worker/UI tests, independent integration review, real Playwright desktop and emulated-touch acceptance, screenshots of each preset at initial and later states, and scoped performance measurements with honest remaining limitations. Completed on 2026-11-02: 307 tests pass; independent integration findings are closed; all 20 scenes have desktop/touch browser and initial/later screenshot evidence; Firefox reload and paused-contour timing checks pass. The frozen output is `versions/marching-squares-v3.html`, identical to the root release artifact. Remaining performance investigations are recorded in TODO.md. Visual review covers every preset, especially Nucleus and Cluster. Synchronize README and outstanding investigations before freezing the version. The user has explicitly authorized Git initialization, `.gitignore`, and an initial verified commit; no push is requested.

After this release, make a separate GUI refinement pass. The user ratified composable Scenes and Looks: Scenes own sources, functions, strengths, motion and threshold policy; Looks own shading, palette, color mixing, contours, arrows and overlays. Each scene opens with a recommended Look by default; Keep current look preserves visual settings for comparisons. Do not multiply scenes into every rendering combination. Improve browsing with clear grouping rather than an undifferentiated catalog. Preserve the global sample preference. Do not remove features during this pass without asking.

The next atom refinement should use a larger atom with 5–8 electrons and visibly moving nucleons. Carbon-12 (six protons, six neutrons, six electrons) is the recommended reversible default. Increase the source capacity needed for that scene and make the nucleus larger on screen, with visible jostling and broader irregular electron movement. Preserve the current Li-7 checkpoint first.

Continuous Auto remains desired; the user declined setup-once as its replacement. In the next pass, separate configurable update frequency from averaging time, with frequent analysis and slower smooth threshold/range changes. Display active bounds next to the policy selector, distinct from sampled extrema. The current forced-coincidence estimator is too broad for Droplets: refine a typical-motion estimate while keeping explicit conservative Full source bounds.
