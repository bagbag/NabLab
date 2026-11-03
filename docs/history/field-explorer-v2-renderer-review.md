> History: independent reviews of the v2 renderer and art designs, as written. Current rules live in
> [architecture](../architecture.md); open work lives on the board.

# Renderer design review

Independent adversarial review of `renderer-review.md` against source at `19ad84d`, plus `plan.md` and
`rulings.md`. Read and reason only: no browser or GPU run. One CPU-only math probe,
`/tmp/renderer-review-probe.mjs`, supplies the figures marked **probe**. Reuse was searched inline, not
delegated.

Short names: `view.ts` = `source/runtime/field-webgpu-view.ts`, `view.wgsl` =
`source/fields/field-webgpu-view.wgsl`, `worker` = `source/runtime/field-execution-worker.ts`, `wgsl.ts` =
`source/runtime/field-wgsl.ts`.

## Verdict

**The direction holds; the design is not ready to build as written.** Value upsampling, a separate analysis
grid, implicit art lines and float16 composition all survive scrutiny, and upsampling is better than the
review assumes. Three items change the design before step 1:

1. Art fills the window, but everything else in the engine is confined to the unit square. Nobody has decided
   what happens outside it. **User decision.**
2. `fp_display` is scalar-only, and mix and wave-phase shading cannot be fed from a value texture. The Detail
   setting is therefore not orthogonal to the field or the Look.
3. "Particles read the analysis grid" contradicts `architecture.md:250` and the existing analytic tracers, and
   the grid does not cover the window. Remedy: analytic evaluation or a particle-owned lattice (finding 3).

Everything else refines the design. Item 4 below (flood on flats) must be designed in from the start, or the
first proof scene breaks when zoomed out.

## Confirmed findings, ranked by design impact

### 1. The art domain is the window; every other subsystem's domain is the unit square (blocker, user question)

| Subsystem                                             | Bound to [0,1]² or a fixed frame                                                    | Evidence                                                          |
| ----------------------------------------------------- | ----------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| Analysis grid, so statistics, X-ray, marching squares | Identity frame                                                                      | `worker:600`                                                      |
| Reconstruction from the grid                          | Invalid outside                                                                     | `field-webgpu-queries.wgsl:95`; `view.wgsl:135`                   |
| Flow tracers                                          | Respawn, wrap or clamp at the square; a stage is rejected if any particle leaves it | `flow-compute.ts:33,69,75-79`; `flow-webgpu.ts:87`; `view.ts:229` |
| Painted input                                         | Unavailable outside its frame                                                       | `wgsl.ts:441`                                                     |
| Custom input                                          | Frame is the job frame                                                              | `field-plan.ts:1813`                                              |

Unavailability propagates. `fp_add` returns unavailable if either operand is (`field-program.wgsl:28`), and
min/max AND the valid bits (`wgsl.ts:329`). **So under the ruling "paint is a layer on any scene", a painted
or custom leaf makes the whole sum invalid at every pixel outside its frame.** Native leaves extend
indefinitely, so the art itself is fine for native-only scenes.

At 16:9 and zoom 1 with a fit-height mapping, the square is 56% of the window; zoom-out shrinks it further.
Outside it: no marching squares (including the art "marching squares" contour mode, which would stop dead at
the square's edge), no X-ray, no particles if they read the grid, and art values that Auto never saw.

`plan.md:66` names part of this as a scene-tuning risk. It is an architecture decision. Options:

| Option                                                                                                                | For                                                                                          | Against                                                                                                               |
| --------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| **A. Analysis stays the unit square; art extends analytically; outside-support leaves contribute nothing in display** | Keeps "stable across zoom, resize, Detail" (`plan.md:16`) and "fixed in world"; least change | X-ray visibly ends at a square; Auto ignores off-square values; display and analysis differ for paint at the boundary |
| B. Larger fixed analysis domain (say [-1,2]²)                                                                         | X-ray covers more of the window                                                              | Same N spread over 9× the area, so coarser at default; moves every lattice label and probe; still ends somewhere      |
| C. Analysis domain follows window aspect                                                                              | X-ray always fills the window                                                                | Breaks the stability ruling: resizing changes statistics and Auto                                                     |

`lean (your call: whether a visible X-ray boundary is acceptable): A`. A also needs a defined meaning for
"paint outside its frame": treat as zero for sum-like reductions, which is a semantic rule the user must rule
on (it interacts with product and min). The fit-versus-fill mapping at zoom 1 is also unstated, and it decides
how much of the window is off-square.

### 2. `fp_display` does not cover vector or complex roots, and a single value cannot feed mix or wave-phase (blocker, fixable)

`renderer-review.md:25` claims `fp_display` is "the route to native resolution, with no second evaluator".
That holds only for native scalar roots: `wgsl.ts:723-725` throws otherwise and `worker:610` skips them. See
the eligibility table below. The guard looks removable because the emission is generic, but projection then
needs adding.

Separately, **Scaled and Grid modes cannot serve two existing shadings**:

- Source colors read every leaf per pixel (`view.ts:584-592`).
- Wave phase sums a phasor per leaf (`view.ts:648-687`).

A one- or two-channel art field cannot supply these, and upsampling their colors would violate idea 1.
`TODO.md:374` already names this as accumulator reconstruction. Three scenes recommend phase shading
(`scenes.ts:321-327`), and `source-colors` is a Look preset. Until decided, these Looks are Direct-only, so
Auto cannot hold 60 fps on them at about 32 ms. **Needed rule:** which Details each shading admits, published
through the existing `appearanceAvailability` owner (`worker:732`).

### 3. "Particles read the analysis grid" is the wrong source (blocker, fixable)

- `renderer-review.md:84` says particles read the grid and that `architecture.md` already requires this. It
  requires the opposite on one axis: "Analysis changes never alter painted data, solver layout or tracer
  integration" (`architecture.md:250`). View independence is required too (`:51-52`).
- `plan.md:14` lists particles under the art layer, so the two documents disagree. Reading art would violate
  the same rule through Detail.
- Existing tracers are analytic: `flow_world_velocity` and `dynamics: 'analytic-rk4'` (`flow-compute.ts:35`,
  `flow-plan.ts:12`). They never touch the grid; samples are carried but unused by integration.
- The grid is also bilinear (creased gradients at default 64²) and stops at the unit square.

Statistics reading the grid is correct and stays. For particles, two sources meet the rule; this is a
trade-off:

| Option                                                                | Dynamics                                                                                                              | Cost per tick at the limit of 16384 tracers (`flow-field.ts:32`), forward-difference gradient, review's rate                                                                                                                          |
| --------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Shared world-space function in the particle compute pass**          | Exact, unbounded domain, independent of Samples, Detail and camera. Paint and custom reconstruct through `fp_painted` | Faithful 8 × RK4 substeps (`flow-plan.ts:64,109`): 1.57M evaluations, about 3.5 ms on Charge dance, about 18 ms at 32 leaves, more on catch-up (up to 6 ticks, `flow-plan.ts:102`). One RK2 step for art particles: 98k, about 0.2 ms |
| Lattice owned by the particle system, independent of analysis Samples | Bounded domain, creased gradients unless reconstructed cubically                                                      | One fixed-size compute plus cheap lookups; flat in leaf count                                                                                                                                                                         |

`lean (unverified: GPU cost of the chosen integrator; choice depends on it): analytic with a light integrator for art particles`.
Exact tracers keep today's kernel. Reading the analysis grid is not an option under either.

### 4. Implicit isolines flood on flat regions, and the proposed clamp causes it (must be in the first proof)

`renderer-review.md:81` says "near-zero slope needs clamping". With `v == L` on a plateau, clamping gives
`0/ε = 0`, which is on the line everywhere. **Charge dance has threshold 0** (`scenes.ts:312`) and Gaussian
tails underflow to exactly 0.

**Probe**, Charge dance t=0, float32, 5120×2880, half-width 2.5 px, slope clamp 1e-12 per px. All figures are
% of screen. "True" means the sign changes within 3 px.

| Zoom | World width | Exactly zero | True line | False line, clamp | Slope floor: false / true lost | Straddle gate: false / true kept |
| ---- | ----------- | ------------ | --------- | ----------------- | ------------------------------ | -------------------------------- |
| 1    | 1.78        | 0.0          | 0.40      | 0.3               | 0.00 / 0.10                    | 0.00 / 0.40                      |
| 0.5  | 3.56        | 2.9          | 0.61      | 53                | 0.00 / 0.44                    | 0.00 / 0.42                      |
| 0.25 | 7.11        | 61           | 0.67      | 88                | 0.00 / 0.59                    | 0.00 / 0.21                      |
| 0.1  | 17.8        | 94           | 0.27      | 98                | 0.00 / 0.24                    | 0.00 / 0.09                      |

The exact-zero column is independent of the chosen clamp and is a lower bound on a real GPU if subnormals
flush. The false-line column depends on the clamp. Far Gaussian tails are also a genuine estimator failure,
since `|v|/|∇v| = R²/2r` falls with distance although no zero exists there. Marching squares draws nothing
here, because `>=` puts all corners high (`marching-squares.wgsl:15-19`), so **the two art contour modes
disagree exactly where zoom-out arrives**.

**A slope floor alone is not the remedy.** A floor of 1e-6 of span per device px removes every false line, but
also a quarter of the true line at zoom 1 and most of it when zoomed out: the real zero contour between
opposite charges runs far into low-slope tails. **Remedy:** a straddle gate. Sample the field 3 px either side
along the gradient and draw only if the level lies between them, with a very small floor (1e-30 per px in the
probe) so the underflow edge draws no line. The gate's shortfall against "true" at low zoom is probably the
underflow edge and crossings off the gradient direction, but the probe did not separate them, so what it drops
needs checking by eye. Cost: neighbor reads under Scaled; 2 extra evaluations under Direct, or the cheaper
floor with faint tail lines lost. That is one more visible difference for the Direct-versus-Scaled comparison.

**What held up:** saddles are fine. Near a saddle at level, the estimate is `r|cos 2θ|/2` against a true
distance of `r|sin(θ-45°)|`: line width grows by at most √2, and only at the crossing. At a level exactly
equal to an extremum, the contour is a dot drawn at twice its width. A phantom ring needs the level within
about 3e-5 of the peak. These are acceptable for art; `plan.md:25` can stop worrying about saddles and focus
on flats. Min/max creases thin the line near corners (slope drops, estimate rises) but cannot break it,
because `v-L = 0` still gives distance 0. Ambiguity policy (`view.density.z`) has no meaning for implicit
lines; `TODO.md:361-364` already separates the two kinds, so it must be labelled.

### 5. "Direct re-evaluates 4-5×" is false, which changes what the experiment compares

`renderer-review.md:78`. `fwidth` and `dpdx` supply slope with one evaluation per pixel, and the code already
uses `fwidth` (`field-webgpu-flow.wgsl:130`). Forward differences need 3 evaluations and central 5. So:

- **For palette and line antialiasing, Direct costs one evaluation** (three with the finding 4 gate), and
  Scaled 100% gives identical values at pixel centers for one evaluation, a store and fetch, and 59 MB.
  Without the gate Scaled 100% cannot beat Direct per frame; with it, Scaled is cheaper.
- Scaled 100% wins on: look-only and paused redraws (no re-evaluation), a topology-independent shade pipeline
  (no recompile, see finding 10), and better slopes for relief (derivatives are 2×2 quad-constant; visibility
  at DPR 2 is a measurement question).
- Constraint: derivatives need uniform control flow, and today's fragment returns early on non-uniform
  conditions (`view.wgsl:133-136`). The new function has to be structured for that.
- Analytic slope exists for one kernel (`fv_noiseValueGradient`, `vector-field.wgsl:21`). Extending it to 17
  kernels and reductions is the only route to exact slopes; it is not needed now.

The ruling to build both and measure stands. This only corrects the prior. **Likely outcome to test:** Direct
for lines, Scaled for relief and sub-100% scales, and 100% Scaled retained only if relief needs it.

### 6. Painted and custom data cannot become smooth through this design, and custom has no grid of its own

- `plan.md:17` says data fields have "their own grids" and are "smoothly interpolated into the art field".
- `fp_painted` is bilinear (`wgsl.ts:438-448`) and the validator demands `component-bilinear` (`wgsl.ts:529`).
  Cubic upsampling of art then faithfully reproduces paint-cell creases at any Detail. Isolines kink and
  relief facets.
- **Custom is not independent of analysis:** region samples equal job samples (`field-webgpu-inputs.ts:61`,
  enforced at `wgsl.ts:531`), with the job frame. A custom field at default Samples is 64² across the window's
  central square. Raising Samples changes its display data too. Custom JS cannot run per pixel.

Real smoothing means cubic reconstruction on the data lattice inside `fp_painted`, for display only. That
makes display and analysis deliberately different functions of the same data, which `architecture.md:233-236`
requires be named, so it is **a user semantic decision**, along with a custom raster size independent of
analysis. The plan's sentence is currently unsupported by the code.

### 7. `r32float` has nowhere to put validity

`FieldProgramSample` carries valid and rejected flags (`view.wgsl:19-21`), and invalid samples must stay
unavailable (`architecture.md:177`). The direction lists only `r32float or rg32float`. NaN sentinels are
unsafe in float paths, which is why `fp_read` inspects bits (`wgsl.ts:434-436`).

**Remedy reusing that convention:** store raw bits in `r32uint`/`rg32uint`, with reserved exponent patterns
for unavailable and rejected. No extra memory, and the textures are not filterable either way because taps are
manual. A cubic stencil touching an invalid texel falls back to nearest. Without this rule, one rejected
sample contaminates a 4×4 block, or validity is silently lost.

### 8. The output stage has no owner, and color handling is incomplete

- `capabilities.canvasFormat` is fixed per context at creation (`webgpu-context.ts:38,239`), used by every
  pipeline (`view.ts:919,925,946,956`) and by `attach` (`worker:2227`). HDR needs a per-surface output
  configuration.
- HDR and gamut detection needs `matchMedia`, which is a window API (`observe-view-raster.ts:58` is
  main-thread) while the canvas is configured in the worker. A main-to-worker message and a reconfigure on
  display change are missing.
- Firefox: `rgba16float` canvas confirmed absent and the bug still open
  ([1834395](https://bugzilla.mozilla.org/show_bug.cgi?id=1834395)). The offscreen float16 pipeline is
  unaffected, so only the output branch forks. SDR is the primary path, not a fallback.
- Safari: a WebKit report says `getConfiguration()` returns `extended` while display stays SDR
  ([272702](https://bugs.webkit.org/show_bug.cgi?id=272702), current status not confirmed). Configuration is
  not proof, as `TODO.md:325-326` already warns.
- LUT entries are sRGB bytes/255 (`view.ts:447-449`), `sc_finish` returns bytes (`view.ts:605`), and level and
  solid colors are encoded constants (`view.wgsl:148,191`). All must decode for linear compositing.
- An sRGB palette written to a `display-p3` canvas without conversion oversaturates, which breaks "faithful by
  default".

### 9. Tone mapping "identity below a knee" cannot make palettes faithful as claimed

`renderer-review.md:86-87`. In SDR, a curve that is identity up to knee `k < 1` and maps everything above into
`[k,1]` must change palette values in `[k,1]`. With `k = 1` it hard-clips emission. So the claim holds only if
the curve is off. Options:

| Option                                                        | Palette faithful               | Bloom toggle stable            | Cost                                               |
| ------------------------------------------------------------- | ------------------------------ | ------------------------------ | -------------------------------------------------- |
| Fixed knee around 0.8                                         | No, top of every palette moves | Yes                            | None                                               |
| **Bypass with no emission, knee around 0.9+ when effects on** | Yes with effects off           | Top colors shift when toggling | None                                               |
| Separate emission layer, `base + e(1-base)`                   | Yes, always                    | Yes                            | One more float16 target (118 MB) or a half-res one |

`lean (your call: whether the shift on toggle is visible enough to justify a layer): bypass`. Judge by eye in
phase 1. HDR with `extended` needs no knee, but no web API reports headroom, so clipping is uncontrolled and
per-channel clip shifts hue. Measure on a real HDR display, as `plan.md:71` notes.

### 10. Persistent raster layers conflict with staging, camera and Auto

- Trails are view state. `stage()` renders without touching the canvas and can be aborted
  (`view.ts:1415-1428`), and a failed view must retain the previous one (`architecture.md:206`). A trail layer
  mutated during stage is left advanced on abort. It needs candidate semantics like `FlowWebGpu`'s pool
  (`flow-webgpu.ts:327-339`), which means ping-pong and 236 MB.
- Screen-space trails smear on pan and zoom. The prototype simply clears them
  (`Field Explorer v2.dc.html:707`). The review does not state a rule.
- Fade per frame makes trail length depend on frame rate and so on Auto. It must be time-based.
- Resize and A/B flip both orphan the layer.

**Simpler alternative, a real trade-off:** world-space ribbons from a position ring buffer. 20k particles × 32
points × 8 bytes is 5 MB against 118-236 MB per surface. Camera-safe, shared by comparison surfaces, trivially
candidate-staged, crisp at any scale, and the break flag already exists (`flow-webgpu.ts:41`). Against:
bounded trail length, and vertex load grows with count, so the smoky unbounded-accumulation look is harder.
Feedback raster is the better look if accumulation is what beats the prototype. Decide from a side-by-side,
and streamlines need no persistent layer either way.

### 11. Auto scale has no reliable signal, and no owner across surfaces

- Timing is optional (`webgpu-context.ts:234`) and Firefox render capture is a held failure (`STATE.md:101`).
  FPS read a cap around 51 at every size (`rulings.md:73`), so it shows no headroom. A controller needs GPU
  time where available and a defined fallback elsewhere. Readback latency also calls for hysteresis.
- Each surface has its own renderer (`worker:2231`), so split view would run two controllers fighting over one
  budget. One budget owner in the worker is needed.
- Reallocating art per step is churn. Allocate at 100% and render a sub-rectangle.
- **The cost floor is untouched by Auto.** Shade, bloom and compose run at native pixels regardless. If they
  exceed the budget on some GPU, "lowers only art sharpness" (ruling) cannot hold 60 fps. Measure first;
  flagged as a possible challenge to that ruling, without evidence yet.
- **The range is too narrow for the design's own cost model.** Extrapolating linearly to the 32-leaf limit
  (`architecture.md:89`): 173 ms at 100%, 43 ms at 50%, 11 ms at 25%. Let Auto go lower than 50; see the next
  finding for why that is visually safe.

### 12. Grid N is not "the same mechanism" as render scale

`renderer-review.md:74`. The sampler is shared, but coverage is not. A world-fixed grid has no answer for
off-square pixels, no re-evaluation on pan, and needs a second N. If its purpose is showing what a grid
resolves, reading the existing analysis root through the same cubic function needs no second evaluation or
texture and answers "what does this grid see". `lean (your call: whether Grid N must differ from analysis N)`:
reuse the analysis root.

### 13. Device limits and format facts the design must respect

- Device is requested with default limits (`webgpu-context.ts:234-236`). The 16-byte sample layout at 14.7M
  pixels is 236 MB, which should exceed the default storage binding limit, so compact art storage is required,
  not optional. Default value of that limit not re-fetched; see open questions.
- 14.7M invocations need 2D dispatch: reuse `fieldDispatchWorkgroups` (`wgsl.ts:59`).
- `float32-filterable` is not requested, so cubic means 16 `textureLoad`s per native pixel, unaccounted in the
  "8 ms" claim.
- Exceeding `maxTextureDimension2D` throws (`worker:1392`, `view.ts:1019`). With Scaled available, clamping
  scale would serve a very large window better than an error.

### 14. Staged frames allocate at full size on every non-native draw

`render()` is stage then present (`view.ts:996-999`), and each stage creates a texture (`view.ts:1239-1248`)
and destroys the old front (`view.ts:1404-1405`). `front` is otherwise unused. At today's 2.35M pixels this is
tolerable; at 14.7M, or in float16, every authored edit allocates 59-118 MB. Pool two frames. Staging itself
fits the new path: loans already reach display via `fieldLoans` (`worker:1435`), so art can bind candidate
parameters. After an abort, any cached art must be marked stale.

## Field eligibility for `fp_display` per pixel

| Field                                                               | Today                                                  | Real gap                                                                                                                                                                                 |
| ------------------------------------------------------------------- | ------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Native scalar influence (17)                                        | Yes                                                    | Cost varies widely: `bat` loops 28 edges (`native-influence.wgsl:134`), `fractal` runs 3 octaves × 4 corners. Measured only on `blob`                                                    |
| Scalar group: sum, mean, subtract, product, rss                     | Yes                                                    | None for sums and products. rss creases only where all operands reach zero together (`wgsl.ts:321-325`)                                                                                  |
| Scalar group: min, max                                              | Yes                                                    | C0 along `a = b`, so slope jumps and relief shows creases (`wgsl.ts:326-331`). Thin lines at corners                                                                                     |
| Scalar aggregate over complex or velocity                           | Yes, projection inside the operand (`wgsl.ts:254-270`) | Per-pixel cost includes complex terms                                                                                                                                                    |
| Painted                                                             | Evaluates                                              | Bilinear only; invalidates the sum outside frame (findings 1, 6). 4 reads and guarded arithmetic per pixel                                                                               |
| Custom JS                                                           | Evaluates                                              | Grid equals analysis N, job frame, no smoothness (findings 1, 6)                                                                                                                         |
| Vector root                                                         | **No**, throws `wgsl.ts:723`                           | Emission is generic; lift guard, keep components                                                                                                                                         |
| Complex root                                                        | **No**, same                                           | As vector. Must upsample components and derive afterwards (`architecture.md:235`). This, not scalars, requires two channels                                                              |
| Density, phase, signed amplitude, velocity magnitude on those roots | **No**                                                 | Project after reconstruction via `fg_project`; composition already includes it (`view.ts:594`). Slope of phase needs wrap-aware handling, already declared unsupported (`view.ts:91-94`) |
| Orbital                                                             | **No** (complex root)                                  | Up to 30 terms (`field-plan.ts:1267`), each reading 20 words. Likely the heaviest per-pixel case; unmeasured                                                                             |
| Source colors, wave phase                                           | Direct only                                            | No Scaled route (finding 2)                                                                                                                                                              |
| Flow tracers                                                        | Separate kernel                                        | Analytic and single-kernel, not via the field program. Fine (finding 3)                                                                                                                  |
| Later: shape, stateful grids                                        | n/a                                                    | Deferred. Grids follow the painted pattern; warp is coordinate pullback, which composes. Addable                                                                                         |

Also: `fp_display` writes a full leaves array, 32 bytes per leaf, on every call (`wgsl.ts:808-812`), which is
about 1 KB per pixel at the leaf limit unless the compiler removes it. Emit a value-only variant when no
membership is requested. Trivial, and it should precede measurement.

## Claims in `renderer-review.md`

| Claim                                                    | Result                                                                                                                                                                                                                                                                                 |
| -------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Memory: art 59, frame 118, bloom about 40, trails 118 MB | Arithmetic correct for 14.75M px and `r32float`. **Incomplete:** `rg32float` is 118. Omits validity, canvas buffers, `front` and pending frames, segments (33.5 MB at 1024), trail ping-pong (236). Realistic total at least 500 MB                                                    |
| "Comparison doubles it"                                  | **True only for A/B with both retained.** A window split halves each side, so the total stays about the same                                                                                                                                                                           |
| 50% = 3.7M, about 8 ms; 100% = about 32 ms               | Arithmetic correct. Scaling sound: 1.98 ms/M at 512², 2.18 at 1024² (64² at 17 is noise and overhead). **Unsupported as a budget:** headless, DPR 1, one capture, compute writing a buffer rather than fragment or texture, Chromium only, cheapest kernel, and it excludes shade cost |
| "One render pass, straight to the canvas"                | True for `renderNative` only; `render()` goes through a private frame and copy (`view.ts:1383`)                                                                                                                                                                                        |
| "4-5× for gradients"                                     | **False for palette and line width; holds for relief-grade slopes** (finding 5)                                                                                                                                                                                                        |
| `fp_display` as the route with no second evaluator       | **Overstated** (finding 2)                                                                                                                                                                                                                                                             |
| "`architecture.md` already requires" grid particles      | **False on analysis dependence** (finding 3)                                                                                                                                                                                                                                           |
| "Faithful by default" through a knee                     | **Not as stated** (finding 9)                                                                                                                                                                                                                                                          |
| Render scale and Grid "the same mechanism"               | **Partly** (finding 12)                                                                                                                                                                                                                                                                |
| `plan.md:17` data fields on "their own grids", smooth    | **False for custom; unsupported for smoothness** (finding 6)                                                                                                                                                                                                                           |
| `rulings.md:54` "100-200 lines" for Direct               | Plausible for scalars with one variant. Excludes vector/complex eligibility and the uniform-control-flow restructure                                                                                                                                                                   |
| Problems 1-12 with line references                       | Confirmed: `view.wgsl:64,176-192,196-210,232`, `view.ts:1278`, `worker:2225`, `flow-webgpu.ts:59,105`, `view.ts:193`                                                                                                                                                                   |
| Problem 13, Auto renormalizes per frame                  | True for color range (`view.ts:727-730`), while threshold uses wall-time averaging (`architecture.md:225`)                                                                                                                                                                             |
| `TODO.md` asks for true isoline against reconstruction   | Supported (`TODO.md:361-364`)                                                                                                                                                                                                                                                          |

## Does upsampling hold? Better than assumed

**Probe**, worst-case 1D error for a unit feature, in art texels:

| Feature             | Catmull-Rom           | B-spline |
| ------------------- | --------------------- | -------- |
| Gaussian R = 8      | 0.013%                | 0.5%     |
| Gaussian R = 4      | 0.12%                 | 2.0%     |
| Gaussian R = 2      | 1.4%                  | 7.6%     |
| Gaussian R = 1      | 14%                   | 25%      |
| Logistic scale 1    | 0.3%, no overshoot    | 1.5%     |
| Logistic scale 0.25 | 12.6%, overshoot 2.4% | 15%      |
| Logistic scale 0.1  | 42%, overshoot 7%     | 40%      |

Charge dance at R ≈ 0.15 is 216 texels at 50% scale and 54 at 12.5%. Default softness 0.12 at R 0.2 has
logistic scale 34 texels at 50%. So smooth fields are effectively exact far below 50%, and the error is
confined to hard features: softness below about 0.002, narrow sources at low Grid N, and creases.
Consequences:

- **Choose Catmull-Rom, clamped to the 2×2 neighborhood.** It interpolates, so it is identity at 100% and
  needs no special case, where B-spline would blur 100%. Clamping removes overshoot, which would otherwise
  create spurious contour rings near a plateau. Its slope is only C0, so relief may show faint lattice-locked
  facets that stay put as the field moves. **Only measurement can settle this;** compare with B-spline for
  slopes only.
- **Noise and waves hold at ordinary sizes** (worked from the kernels, not probed). At 50% scale, 1440 texels
  per world unit: wave wavelength `2π/6·R` (`native-influence.wgsl:175-176`) is 300 texels at R 0.2 and 75 at
  R 0.05; ripple `2π/8·R` is 226 and 56; the fractal top octave cell, `R/4`, is 72 and 18. All map to the
  sub-0.2% rows above. At R 0.05 and zoom 0.25 the fractal cell falls to about 4.5 texels at 50% (error in the
  1-14% rows), and native pixels alias below about zoom 0.05 in every mode. **Small sources plus zoom-out are
  the at-risk regime** for `renderer-review.md:94`.
- Float32 slope noise is not the problem expected: 0.06% at zoom 32 on Charge dance (probe). Slower fields
  scale proportionally, so keep watching in relief.
- Aliasing at zoom-out affects both modes equally, since neither pre-filters. Dense level lines need the
  planned fade.

## What is over-engineered, and what is missing

Over-engineered, or to defer:

- Per-tile source culling: approximate, and a lower scale achieves the same more simply. Keep only if
  measurement demands it.
- Raster trails, if ribbons win (finding 10).
- A separate Grid N evaluator (finding 12).
- Bloom, trails, relief and comparison all in the first proof (`plan.md:40-44`). The user chose this, so this
  is only an ordering note: those are cheap to stage after the art function proves out.

Missing and needed:

- World-domain rule (1); Detail/Look admission rule (2); validity encoding (7); per-surface output owner (8);
  a budget owner and timing fallback (11); level-crossing gate (4).
- Persistent-resource rules for resize, camera and abort (10).
- Zoom below 1 is a contract change beyond the transform: `view-transform.ts:30`, `field-workspace.ts:489`,
  and aspect handling such as `field-webgpu-flow.wgsl:65`. WGSL (`view.wgsl:25-31`) and TypeScript
  (`view-transform.ts:46-61`) both own the equation; keep them in step and in tests.
- Still and export rendering at full quality needs a path; canvas usage lacks `copy_src` today
  (`worker:2229`).

A simpler design meeting the rulings exists only at the edges. **Fragment-fill art instead of compute:**
rendering to `r32uint`/`rg32uint` shares a pipeline shape with Direct and avoids storage-texture format
questions. Direct and Scaled differ only in where the same fragment function is linked. Worth trying first;
loses tile control, which nothing needs yet.

## Risks needing measurement

| Risk                                                                                                                                                                  | How it settles                   |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------- |
| Per-pixel fragment cost per browser, per kernel                                                                                                                       | Headed runs; see order step 0    |
| Shade plus compose floor at 14.7M, including 16 fetches                                                                                                               | Timestamp with art at low scale  |
| Quad-derivative facets vs texture slopes in relief, at DPR 2                                                                                                          | Side-by-side                     |
| Catmull-Rom slope lattice patterns in moving relief                                                                                                                   | Side-by-side at 50% and lower    |
| Peaks clipped: 64² sees extrema -0.9063/0.8650, fine grid -0.9103/0.8650 on Charge dance (probe), small here but larger for narrow sources; palette plateaus at peaks | Narrow-source scene              |
| `fp_display` compile time for 32-leaf variants, per surface, and flip-time stalls; only one variant cached (`view.ts:1073,1096`)                                      | Time `createRenderPipelineAsync` |
| Firefox Charge dance glitch (`STATE.md:56`)                                                                                                                           | Recheck, unchanged from the plan |

## Open questions

For the user:

1. World-domain rule (finding 1), including fit versus fill at zoom 1, and paint outside its frame.
2. Mix and wave-phase under Scaled: Direct-only, or accumulator textures?
3. Cubic data reconstruction for display of paint and custom, and an independent custom raster size?
4. Raster trails or ribbons, after a side-by-side.
5. Grid N independent of analysis N?

Facts to check, not verified here. The spec's format table and canvas section were not retrievable through the
fetch tool:

- `rg32uint`/`rg32float` as render attachment and storage, core and in each browser. Check by `createTexture`
  in an error scope. Memory says write-only and read-only storage in core, unverified.
- Default `maxStorageBufferBindingSize`; memory says 128 MiB.
- Whether `srgb` on an `rgba16float` canvas expects gamma-encoded values. MDN says only "displayed with", and
  no linear option exists. Memory says encoded extended sRGB. A swatch test settles it; getting it wrong is a
  one-line fix.
- Safari: OffscreenCanvas WebGPU in a worker, which the whole app needs (`worker:2221-2224`),
  `timestamp-query`, and whether `extended` displays as HDR.

## Implementation order

The review's order has three problems. Step 1 presupposes the domain answer. Step 2 builds a shade pass
without its target, so step 3 redoes target handling, and it removes grid and point overlays from the frame
until step 6. And the first test of the risky idea (implicit lines, step 4) comes after two large builds.
Recommended:

0. **No-code probe.** The Source colors Look on Charge dance already runs `fp_display` per fragment in the
   existing path, and `view.render.primary` already times it (`view.ts:1282`). Run headed in Chromium, Firefox
   and Safari. This gives real fragment cost per browser (upper bound, includes mixing) on 2.35M pixels, shows
   whether Safari runs at all, and whether timing works. Get the domain ruling at the same time.
1. **Art function, in the existing pass:** value-only `fp_display`, world-domain transform, `fwidth` slope,
   continuous palette, implicit lines with the level-crossing gate. Run the adversarial set: Charge dance
   threshold 0 at zoom 0.25, plateau level, min/max group, `bat` at low softness, painted saddle. Time headed
   at full window. **First stop-or-go.** The lowest build cost tests the highest risk.
2. **Scaled art behind the same function,** with explicit validity and clamped Catmull-Rom, and with one
   vector and one complex scene included, because those decide the channel format. Add Detail admission rules.
   **Second stop-or-go,** on the A/B.
3. **Float16 and output together:** target, per-surface output, encode and dither, stage and native both,
   pooled frames. Move grid, points and marching squares after tone map in this step, not last.
4. Relief, then bloom. Judge the tone-map option here.
5. Gradient particles from the finding 3 choice. Trails with candidate semantics, after the raster-or-ribbon
   side-by-side.
6. Comparison and Auto with one budget owner. Auto needs real timings from all of the above. Split view is
   what proves it.

Steps 1 and 2 cover the plan's "stop and revisit if per-pixel cost or quality fails" (`plan.md:44`) before
composition work is sunk. This reorders within phase 1 and changes no ruling.

## Refactoring opportunities in touched code

- `prepareAnalyticDisplay` and `prepareWavePhaseDisplay` duplicate root and loan validation
  (`view.ts:548-583`, `:624-646`). One `validateDisplayLoan` removes about 25 lines, and a third display kind
  makes it necessary.
- Scalar and wave membership mapping are near-identical (`wgsl.ts:751-773`, `:781-803`). One mapper.
- Common layout entries are repeated (`view.ts:871-879`, `:1075-1085`), as are the two "direction" and
  "gradient" bounds admissions (`view.ts:348-375`).
- Geometry swap and drop appears twice (`view.ts:1344-1355`, `:1392-1403`).
- Reuse rather than add: `fieldDispatchWorkgroups`, `fg_project`, `FlowWebGpu`'s scratch pool, the `fp_read`
  bit convention, `appearanceAvailability`, the existing `timestampWrites` labels.

## Lenses with no findings

Scalar-frame patching stays valid: word offsets are stable if the uniform is only extended
(`view.ts:725-736`). GPU-resident Auto, async observations and queue-order dependencies carry over unchanged.

## Temporary probes

- `/tmp/renderer-review-probe.mjs`: CPU-only, no repository writes.

## Sources

- [Firefox bug 1834395](https://bugzilla.mozilla.org/show_bug.cgi?id=1834395)
- [WebKit bug 272702](https://bugs.webkit.org/show_bug.cgi?id=272702)
- [MDN: GPUCanvasContext.configure()](https://developer.mozilla.org/en-US/docs/Web/API/GPUCanvasContext/configure)
- [Chrome: HDR canvas tone mapping](https://developer.chrome.com/blog/new-in-webgpu-129)
- [Chrome: float32-filterable](https://developer.chrome.com/blog/new-in-webgpu-119)
- [vgpu texture format guide](https://vgpu.labs.vercel.dev/docs/guides/texture-formats)

## Addendum: assessment of the amended world-domain design

Assesses the lead's amendment after the user rejected options A, B and C in finding 1. Source read only, no
runs. This supersedes finding 1's options and settles finding 2's mix and wave-phase question and finding 3's
particle source.

**Verdict: the concept holds and is better than A, B or C, but "the grid follows the view" cannot be a
workspace change.** Density with anchored cells gives marching squares across the window and nested
coarsening, and stats on their own grid stop Auto resetting on pan. Today, though, a lattice is a
workspace-derived, transactional, single-per-output identity. The amendment needs one new owner: **a
worker-derived runtime view lattice, recomputed through a light non-transactional path, keyed per surface.**
Without it, every pan runs the authored-edit transaction and destroys probe history.

### Confirmed findings, ranked by design impact

**A1. A camera change would take the strict transaction path.** A workspace command skips field work only if
the request signature is unchanged (`field-execution-worker.ts:1754`), and that signature includes lattice
size and frame (`:686`). A range change therefore falls through, and native admission requires `advance`
(`:1907-1910`). Each range change would then:

- re-run custom JS (`:1915-1949`), even with custom on its own grid, unless split out
- stage every active Flow (`:2062-2088`)
- map a summary for each scalar output (`:2004`)
- reset scalar policy (`:871-872`)
- stage a private full-size frame (`:2113-2118`, `field-webgpu-view.ts:1239`)
- fail the pan outright if strict status rejects a sample, against `architecture.md:177`

The GPU cost is not the problem: 1M cells is about 2.3 ms plus 0.33 ms for contours. At density 1024 a cell is
1.4 CSS px at zoom 1, so this would fire on nearly every pointer move. At density 64 it is 23 CSS px.

Remedy, three parts:

- A `view-range` admission beside native: stateless, at the same tick, no custom, Flow, policy or history. A
  failure keeps the previous lattice and reports it.
- Overscan by a margin (5% per side costs 21% more cells) and recompute only when the view leaves it.
- **Compute no view lattice without a consumer.** With X-ray, art marching squares, labels and inspection off,
  no art depends on it. `requestsFor` adds every view binding today (`:587`) and `planView` requires a root
  (`:1387-1390`), so the root becomes optional for the art path. Note that Charge dance's gradient arrows read
  the grid today (`scenes.ts:318`, `field-webgpu-flow.wgsl:52`), so they count as a consumer until moved to
  the direct function.

**A2. Requests are derived from the workspace, but range depends on raster.** `requestsFor` and
`requestSignature` read only the workspace (`field-execution-worker.ts:569-600,683-688`). Raster is per
surface, and `resize-view` only redraws (`:2587-2604`). So resizing never recomputes the lattice, and the
first frame after attach uses the canvas size (`:2241`). Range must be derived in the worker from camera,
raster, density and mode, never serialized. Only density and mode persist.

**A3. Edit admission would depend on the camera.** Validation uses a fixed lattice passed at
`field-execution-worker.ts:1901` (`field-plan.ts:784-799`), and history acceptance rests on it
(`architecture.md:201-207`). If that lattice follows the view, an edit could be rejected at one pan and
accepted at another. **Bind validation to the fixed statistics grid,** which also keeps history independent of
the view.

**A4. One root per output is assumed throughout the worker and UI.** The plan layer already supports several
lattices per object (`field-plan.ts:671`). These do not:

- `outputs`, `nativeRoots` and `scalarFrames` are keyed by reference alone
  (`field-execution-worker.ts:1998,2007,2051`)
- `planView` looks up by reference (`:1387,1407`)
- the controller finds outputs by reference (`main-controller.ts:762-764,2299-2301`)

A statistics grid plus a view grid for one output collides immediately, and comparison adds a third. The key
must become output plus lattice role or surface, and the published descriptors must say which. Also, **there
is one camera** in the workspace (`field-workspace.ts:71`, `field-execution-worker.ts:1464`), so "comparison
views with different cameras" has no owner yet. `TODO.md:309` lists it as a future override. With a linked
camera and equal rasters the plan shares one root, which is the right default.

**A5. Statistics on their own grid breaks two identity checks, always.** `prepareFieldView` throws unless the
scalar frame's root is the view's root (`field-webgpu-view.ts:472-491`), and the controller discards a policy
whose lattice id differs from the output's (`main-controller.ts:778`, identity set at
`field-execution-worker.ts:860`). Compare selection only in the first, and give policy its own statistics
lattice identity in the second. Benefit: `scalarReset` then sees a stable lattice, so **Auto no longer resets
on pan** (`field-execution-worker.ts:871-872`). One silent weakening: `numericBounds` are documented as actual
lattice extrema and admit marching squares against overflow (`field-webgpu-view.ts:62,308-323`). Statistics no
longer bound the view lattice. The failure needs values near 8.5e37 and is wrong geometry, not corruption, but
the admission should say so.

**A6. Every range change resets probes and closes recording.** The lattice id increments when frame or size
changes (`field-execution-worker.ts:698-708`). Probe requests key on it (`field-probe-plan.ts:83-90,208`), the
session matches on it (`field-session.ts:523-528`), and the recording key includes the whole descriptor,
closing the stream on any difference (`field-execution-worker.ts:1000,1225-1229`). `architecture.md:254`
requires those resets. Probes gather by world position through bilinear reconstruction
(`field-webgpu-queries.ts:84`), which returns unavailable off the lattice (`field-webgpu-queries.wgsl:95`). So
in the default mode, panning wipes probe history and recording, and an off-screen probe reads nothing. The
fixed rectangle does not have this problem. See question 1.

**A7. Inspected cells and sample labels are origin-relative.**

- `inspectedCell.cell` is an index saved in recipes (`field-workspace.ts:54,417`), computed as `world*(n-1)`
  (`main-explorer.tsx:1075-1079`), and rejected if negative or past the size
  (`field-webgpu-queries.ts:1443,1623`). Indices must become absolute, signed, and tied to a coarsening level.
- Out of range or after coarsening, inspection silently blanks (`main-controller.ts:2305-2311`). It needs a
  stated state.
- Labels distribute evenly between the first and last visible index (`visuals.ts:31-34`), so they **crawl and
  jump on pan**. They need absolute index modulo stride. `sample-value-plan.ts:57,75-76,84` also assumes a
  square frame.

**A8. Custom on its own grid is a real change, not a retained behavior.** Today custom data equals the job's
lattice in size and frame (`field-webgpu-inputs.ts:61`, `field-wgsl.ts:531`, `field-plan.ts:1813`), runs per
job (`field-execution-worker.ts:1915-1949`), and the compute path reads it by sample index
(`field-wgsl.ts:375-377`). The change: one region per custom node, following paint's dedupe
(`field-webgpu-inputs.ts:42-55`), always read through `fp_painted`. A size owner is also needed: a sensible
default is the recipe's saved Samples, kept independent thereafter. Until phase 3 a Living scene with a custom
leaf shows nothing outside that leaf's frame, because unavailability propagates (finding 1). The amendment
accepts this; it is a deferred committed item.

**A9. Allocation churns as size changes, and shape can avoid most of it.**

- Field output scratch is reused only at the exact size (`field-webgpu.ts:340-344`).
- Contour segments are freshly allocated at worst case on each recompute (`field-webgpu-view.ts:1181-1184`,
  budget at `:98-105`): 32 MB at 1M cells.
- Root offsets shift when an earlier root resizes (`field-plan.ts:684-688`), which defeats
  `canReuseAnalyticDisplays` (`field-execution-worker.ts:647-657`) and fails the exact root match on displays
  (`field-webgpu-view.ts:548-556,624-634`).

Remedies: derive `nx, ny` from extent, not endpoints, so **pan never changes shape**, only origin. Then only
zoom, resize and density reallocate. Use grow-only capacity; the logical and physical byte split already
exists (`field-webgpu.ts:204-208`). Detach Direct displays from the root check, because their formula is
world-based and their code is unaffected by lattice words (`field-wgsl.ts:613-616`). Pan needs no recompile,
since lattice values are parameter words.

**A10. Every program gets a second copy of the evaluator.** One function is emitted per job
(`field-wgsl.ts:591-611`), so a statistics job plus a view job doubles the generated code and compile time,
and each comparison lattice adds another. Jobs on equal lattices merge (`field-plan.ts:784-792`), so a
comparison camera converging or diverging changes the topology and recompiles. Emit one function per distinct
closure, with the job selecting inputs. Compile time is unmeasured.

**A11. The 1024-per-axis caps conflict with the budget, and the budget regresses today's maximum.** 1M cells
at 16:9 is 1333×750 and at 32:9 is 1886×530. The caps are at `field-plan.ts:1096,1365,1447`,
`field-gpu-sampling.ts:108`, `field-webgpu-view.ts:99`, `field-webgpu-queries.ts:27`, `scalar-probes.ts:50`,
`field-execution-worker.ts:2526` and `flow-plan.ts:22`. For view lattices they should become a cell budget;
nothing technical requires 1024 per axis. Paint and custom keep theirs (`field-webgpu-inputs.ts:211`,
`field-wgsl.ts:528`, `custom-input.ts:51`, `field-plan.ts:1769`). **Regression:** at density 1024, zoom 1,
16:9, the window needs 1.86M cells, so cell size doubles and the unit square gets 512 per axis where today it
gets 1024. Density 1024 is reached only at zoom 1.37 or above. See question 2. Doubling also needs hysteresis,
or zoom near a threshold flips the lattice and pops the geometry each frame.

**A12. Anchored cells need index-based world positions, and pan has no bound.** The current path computes
`q = i/(n-1)` and then an affine transform (`field-wgsl.ts:615-616`), so one anchored cell gets different
rounding at different ranges. That is about 2.4e-7 near 1, or 2.5e-4 of a density-1024 cell: invisible, but
not bit-stable. Computing `f32(i)*h` from an absolute index fixes it, and if `h` scales by exact powers of
two, **surviving points are bit-identical across coarsening**, which is a useful property for tests. Camera x
and y are only checked as finite (`field-workspace.ts:487-488`). Float32 spacing exceeds a device pixel at
zoom 32 beyond about |x| = 128, and exceeds a density-1024 cell beyond about 8192. Bound the camera in the
workspace validator; this also protects art.

**A13. Zoom 1 "as the prototype does" brings two things not intended.** `Field Explorer v2.dc.html:425-426`
subtracts a 352 px drawer inset and multiplies by 0.92, and its world spans -1 to 1. Copied literally, opening
the drawer rescales the world and moves the lattice. Take the shorter side only; the drawer floats. The 0.92
margin is a trivial look choice. Zoom below 1 still needs `view-transform.ts:30` and `field-workspace.ts:489`.

**A14. Art marching-squares mode: the edge problem is solved, others are not.** In the default mode the lines
now reach the window edge. In the fixed-rectangle mode they stop at its edge. Doubling makes all segments jump
at once. At default density and zoom 32 only about 3.5 cells span the window, as today, but now next to
per-pixel art. No refinement on zoom-in follows from the density ruling, so this is expected behavior to
label, not a defect.

### Is "about 25 sites" fair? No: about 60

Distinct code clusters in about 22 production files, excluding paint and custom, which stay square:

| Layer                               | Clusters | Where                                                                                                                                                                                                                                            |
| ----------------------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Types, protocol, workspace, recipes | 7        | `field-output.ts` lattice, `field-plan.ts:110`, `FieldGpuRootSpan`, `field-session-protocol.ts:39`, `field-workspace.ts:67`, `field-recipe-migration.ts:161`, Contour Lab 17 (`main-controller.ts:123`)                                          |
| Plan and emission                   | 9        | `field-plan.ts:671-688,796-799,1095-1102,1365-1368,1447-1450,1485`; `field-wgsl.ts:554-558,613-616`; `field-webgpu.ts:262`                                                                                                                       |
| Sampling                            | 3        | `field-gpu-sampling.ts:108-110,128-139`; `field-webgpu-queries.wgsl:96-101`                                                                                                                                                                      |
| Queries, lattice-addressed          | 9        | `field-webgpu-queries.ts:27,91,96-106,153,1087,1099,1267,1443,1545,1623`                                                                                                                                                                         |
| Queries, statistics                 | 5        | `field-webgpu-queries.ts:193-204,742,787,978,1720`. **Unchanged if the statistics grid stays square**                                                                                                                                            |
| View                                | 12       | `field-webgpu-view.ts:99-104,163,354,368,438-441,520`; `field-webgpu-view.wgsl:70-76,84-92,109-117,175-176,186-187,196-209`                                                                                                                      |
| Worker                              | 9        | `field-execution-worker.ts:571,600,686,698-710,871,1387,1901,1998-2051,2526`                                                                                                                                                                     |
| UI and model                        | 10       | `main-explorer.tsx:1075-1079`, `main-controller.ts:2289,2309`, `sample-value-plan.ts:57,75-76,84`, `scalar-probes.ts:44-71`, `scalar-values.ts`, `visuals.ts:24-34`, `main-controls.ts:723,781`, `field-workspace.ts:417`, `field-probe-plan.ts` |

25 is about right for WGSL and plan alone. In addition, 71 test files mention samples, so test churn is real
under "keep engine tests".

**Reductions:**

- Keep statistics and validation on a square lattice; one lattice type with `nx == ny` covers them, which
  removes 5 clusters from change.
- Replace `samples` plus `frame` with one type, `{i0, j0, nx, ny, h}`. The worker only ever passes the
  identity frame (`:600,1901`), so rotation may be removable, but the view honors it
  (`field-webgpu-view.ts:438-441`); I did not check whether tests rely on rotated lattices, so check before
  dropping.
- Flow's `samples` is vestigial: `flow_observe` has no caller (`flow-compute.ts:51`) and integration ignores
  it. Remove it from `FlowWebGpuSetup` and `flow-plan.ts` rather than generalizing it.

### Answers to the listed points

| Point                                  | Answer                                                                                                                    |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| Recompute vs view-only and staging     | A1. Needs a light admission; no staging for range changes                                                                 |
| Lattice identity, policy, history      | A5, A6. Policy moves to the statistics lattice and becomes stable. Edit history is unaffected if validation is fixed (A3) |
| Probes, labels, off-screen, coarsening | A6, A7. Question 1                                                                                                        |
| Marching-squares buffers, allocation   | A9                                                                                                                        |
| Float precision                        | A12. Fine with index-based positions and a pan bound                                                                      |
| Recording                              | A6. Closes on every range change in the default mode                                                                      |
| 1024 limits                            | A11                                                                                                                       |
| Art marching-squares mode              | A14                                                                                                                       |
| Comparison                             | A4. Needs per-view camera and keying                                                                                      |
| Paint and custom                       | A8. Paint needs nothing new; custom needs real work                                                                       |

### Risks

- Evaluator duplication increases compile stalls on structural edits; measure with 32 leaves (A10).
- Scene area is unstated. Identity is the natural choice, and `validateProbePoint` already assumes [0,1]
  (`scalar-probes.ts:23`). If phase 4 retuning moves sources beyond it, Auto stops seeing them.
- Peaks outside the scene area clip against statistics bounds. That is expected under the ruling, and visible
  at zoom-out.
- Budget accounting is per lattice in this wording. Two views at 1M each are 32 MB of samples and 64 MB of
  worst-case segments; a total budget is safer. Worst-case segment reservation could be reduced with a
  capacity guard that drops and reports, since `atomicAdd` is unguarded today
  (`field-webgpu-view.wgsl:115-119`). Whether typical counts justify it is a measurement.

### Effect on the implementation order

The rectangular lattice does not block the first proof. Steps 1 and 2 need the transform and art only, with
statistics and validation on today's lattice. Add the view lattice, keyed outputs and light admission as their
own step after step 2 and before the float16 step. Phase 1 requires it at exit only for the art
marching-squares mode. The 60-cluster size argues against bundling it with art.

### Questions for the user

1. **Probes and recording while the grid follows the view.** Options:
   - Direct point evaluation by the shared formula: never off-grid, history survives pan, and values no longer
     depend on Samples. Changes the "explicitly named bilinear" meaning in `architecture.md:334`.
   - Read the statistics grid: stable but coarse, and only inside the scene area.
   - Keep today's behavior: reset on each range change, unavailable off-screen.

   `lean (your call: whether probes should show the grid's reconstruction or the true value): direct evaluation`,
   with inspected cells holding their absolute address and showing "off-screen" when not on the lattice.

2. **Cell budget.** About 1M halves today's 1024 on a wide window at zoom 1 (A11). About 2M holds it, at about
   32 MB of samples and 64 MB of worst-case segments per view.
   `lean (your call: memory vs maximum density): about 2M`.
3. **Fixed rectangle.** Is it captured from the current view at toggle time and saved in world units, staying
   put on resize, or re-derived from the window?
   `lean (your call): captured, world units, saved in the recipe`.

Everything else is entailed by the rulings, or is the lead's call: light admission, overscan, lazy lattice,
keyed outputs, absolute indices, fixed validation lattice, camera bound.

---

## Art design review

Board item `fx-mf6`. Subject: `.scratch/ui-v2/phase-1/art-design.md` ("art"). Read-only; no browser or GPU
run; two new CPU probes, listed at the end. Paths: `view.ts` = `source/runtime/field-webgpu-view.ts`,
`view.wgsl` = `source/fields/field-webgpu-view.wgsl`, `flow.wgsl` = `source/fields/field-webgpu-flow.wgsl`,
`wgsl.ts` = `source/runtime/field-wgsl.ts`, `worker` = `source/runtime/field-execution-worker.ts`. The
renderer and WGSL files cited are unchanged since 19ad84d. `main-controller.ts` and the worker are under
active edit by `fx-2ze`, so they are cited by symbol.

**Verdict.** The direction holds and needs no user ruling. Do not write it into `docs/architecture.md` as
drafted: defects 1-5 would make step 1 fail or lose committed behavior on the first proof scene, and 6-9
change the interface. Most corrections are one sentence, and 6 removes structure.

### Confirmed defects, ranked by impact

**1. "In the existing pass" reads as inside the uber fragment, where the derivatives would not compile.**
`art-design.md:74`, also `fx-1ez`'s design; `:30`, `:38`. `field_view_fragment` returns non-uniformly before
any art code could run (`view.wgsl:133`, `:135`, `:136`, `:142-143`), so `dpdx` after those is a uniformity
error. The note at `art:38` is right but does not name the entry point. Correction for `art:74`: "Art function
in a new fragment entry, `field_art_fragment`, in the same render pass, with `dpdx`/`dpdy` at its top level.
It reuses the analytic variant slot (`view.ts:1073-1098`), with the entry point taken from the prepared draw
instead of the fixed name at `view.ts:1093`."

**2. X-ray overlays disappear on moved Looks from step 1 until step 4.** `art-design.md:16`, `:77`. Grid lines
and sample points are drawn inside the uber fragment (`view.wgsl:196-210`). The art fragment replaces that
fragment for moved Looks, and art names no owner for overlays before step 4, so toggling either silently does
nothing. Correction, add to step 1: "Move the block at `view.wgsl:196-210`, with the `css` and `lattice` setup
it needs (`:174-175`), into `field_view_overlay_fragment`, a blended fullscreen pipeline drawn right after the
base draw and before contours (`view.ts:1290`), keeping today's order, and using `v_inside` until `fx-igw`.
Both base fragments use it. Step 4 moves it after tone mapping."

**3. Source colors and Wave phase stay boxed, against the ruling.** `art-design.md:30`, `:67`;
`docs/architecture.md:33`. Modes 5 and 6 reach `v_source_colors` only after the inset return, `v_inside` and a
bilinear read (`view.wgsl:133`, `:135`, `:137`, `:145-146`). Art keeps them in the per-leaf path and drops
`v_inside` only on "the art path". Keeping per-leaf evaluation is right. Keeping that gate gives these
Direct-only shadings a visible box through phase 1, because phase 2 is the only stated retirement. Correction
for `art:30`: "Modes 5 and 6 use `field_art_fragment`, with `art_shade` calling `v_source_colors(world)`; the
per-leaf evaluator stays and its colors keep the nearest lookup." Also name the step 1 set: heatmap,
threshold, levels, modes 5 and 6. Vector and phase-density modes (`view.wgsl:151-173`) stay boxed until step
2, labelled transitional.

**4. Gradient arrows, which the proof scene shows, break at full window and are not in the design.** Charge
dance sets `gradient: true` (`source/scenes.ts:318`) and takes the shared default density 3
(`source/scenes.ts:264`, the file's only assignment).

- `view.ts:272-277`: 2560 CSS px / 36 = 72 columns, over the per-axis limit of 64, so
  `FieldViewCapabilityError` fires on the recommended Look at the target window once the view fills it. The
  count only sets instances (`view.ts:1301`, `flow.wgsl:42-44`); a search of `view.ts`, `flow.wgsl` and
  `flow-webgpu.ts` found no allocation sized from 64 per axis, so the limit is a budget guard. An area limit
  of 4096 alone passes density 3 (72×40 = 2880) but not density 4 (99×56) or 5 (143×80). Correction, one
  change replacing `view.ts:272-277`: "`fit = max(1, sqrt(cssWidth*cssHeight / (spacing*spacing*4096)))`;
  `columns = ceil(cssWidth / (spacing*fit))`; `rows` likewise; no throw. The fit bounds the count at about
  4096 for any window." Neither art nor `fx-sjw` covers this. The flow arrow guard at `view.ts:209-211` uses
  fixed counts and is unaffected.
- `flow.wgsl:52` reads the grid and `flow.wgsl:45-49`, `:74` apply the inset, so arrows cover only the central
  square until `fx-igw` (addendum A1), which touches "no visible box" (`docs/architecture.md:33`). Lead's call
  between labelling that transitional and evaluating `fp_art` in the vertex stage (visibility change at
  `view.ts:1082-1084`). Lean: transitional through steps 1-2, written into `art:67`, because `fx-igw` at step
  3 removes it before the proof and a vertex path would be a second route to retire.

**5a. The go and stop rules name a measure the app does not report.** `art-design.md:74`, `:83`. The FPS
readout counts commits in `MainController.accept`, not presented frames; `pulse` quantizes to 60 ticks per
second and `drain` batches pending ticks into one `session.advance(ticks)`. My model of `pulse` at a 60 Hz rAF
gives 59.7 commits per second with no jitter and 58.4 with any jitter tried, at 60 ticks per second. So a
literal "holds 60 fps" on that readout can never pass, even when the simulation keeps time. Correction for
`art:74`, `:83`: "Measured as p95 rAF frame interval plus GPU ms per frame from `onSubmittedWorkDone`, never
the FPS readout."

**5. The view change is understated.** `art-design.md:66` names `createViewTransform`, `v_css` and `v_world`.
These consumers read the slots or stretch by `cssWidth` and `cssHeight` directly: `flow.wgsl:47-48`, `:65`,
`:100`; `view.wgsl:131`, `:230`; `source/app/sample-value-plan.ts:57`;
`source/app/source-marker-plan.ts:54-57`; `source/app/spatial-edit-plan.ts:103`, `:263-264`, `:298-299`;
`source/app/orbit-path-overlay.tsx:11-12`, `:29`; `source/app/spatial-edit-overlay.tsx:26`;
`source/app/main-explorer.tsx:1302`. On a wide window, markers, orbit paths, edit handles and arrow speed
would disagree with the field while tests of `v_world` still pass. Correction: list them in `art:66` and
`fx-sjw`, with "one uniform `pixelsPerWorld`, exposed by the view model; no consumer computes per-axis scale".
The clip paths become unneeded at zero inset.

**6. The sample interface contradicts itself, and has no primitive for gate samples or Scaled slope.**
`art-design.md:24` declares `art_sample(world, pixel)`, `:39` declares `art_sample(world)`; `pixel` has no
consumer. Art gives Scaled no slope source (`:46-48`), and gate samples (`:59-60`) make shading ask "under
Direct" or "under Scaled", which contradicts `:24` "shading never knows the Detail". Correction, one
Detail-specific function with everything else shared, which removes the per-Detail `art_sample`:

```wgsl
fn art_value(world: vec2<f32>) -> ArtValue;           // per Detail: fp_art, cubic texture, cubic grid
fn art_sample(world: vec2<f32>) -> ArtSample;         // once: art_value + derivatives at top level
```

Slope is `dpdxFine`/`dpdyFine` of the reconstructed projected value in every Detail. This needs no cubic
derivative weights, and clamped Catmull-Rom stays consistent with what is drawn. Gate samples call
`art_value`, so Scaled pays two 16-fetch reconstructions only on candidates, which replaces "neighbour reads"
at `art:60`. `textureLoad` has no uniformity restriction. Test impact at `art:88`: Scaled 100% equals Direct
in value and slope at pixel centers; colors differ only where gate samples land between texels.

**7. Validity is not carried into the slope, so false lines appear at every paint or custom edge.**
`art-design.md:41`. `fp_unavailable` returns zero components (`source/fields/field-program.wgsl:4`), so a quad
straddling valid and unavailable pixels gets a large false slope, and `value` 0 lies at or near the threshold.
Art's fallback covers only the cubic stencil (`:47`). Correction: "`slopeKnown` is false where
`fwidthFine(f32(valid))` is nonzero; no line where slope is unknown or either gate sample is invalid." Add a
paint edge to the adversarial set at `art:82`. Also state that `fp_art` keeps the rejected OR and its forced
`fp_unavailable` (`wgsl.ts:807`, `:815`), and drops only the leaf writes at `wgsl.ts:808-812`; `art:23` could
be read as dropping both, which would show partial sums as valid.

**8. The single `value` cannot carry vector or phase modes, so step 2 rewrites the struct.**
`art-design.md:36`, against `:52` and `view.wgsl:151-173`. Correction:
"`ArtValue { components: vec2<f32>, valid: bool }` from step 1; `art_sample` projects it, then differentiates
the projected scalar. Phase-gradient slope stays unsupported as today (`view.ts:268-270`)."

**9. Grid Detail is not "the same cubic function".** `art-design.md:51`. The analysis root is storage samples
with flags (`view.wgsl:19-21`), and the texture path is raw bits, so they share a stencil and not a fetch.
Correction: "One Catmull-Rom stencil over a composed `art_fetch(ij)`; the grid is a lattice consumer under
lazy lattice (A1)."

**10. `rejected` has no consumer; this revises my finding 7.** `art-design.md:36`, `:46`.
`v_unavailable_sample` returns `view.background` (`view.wgsl:22-24`), the same as the invalid path (`:143`),
so the two states render identically. Finding 7 said "reserved exponent patterns for unavailable and
rejected"; source supports only one here. Correction: one `valid` and one reserved bit pattern. Add the second
when a consumer shows rejected differently.

**11. The line rule is under-specified.** `art-design.md:58-60`. Replace with:

```text
reach = lineHalfWidth + 1.5 device px, from the one width constant
m = max(|sx|, |sy|); no line if m < floor; g = m * length(s / m)
L = nearest level to v, plus the threshold; A, B = art_value(world ± reach * worldPerPixel * s / g)
draw only if (A >= L) != (B >= L); one pair serves both tests
```

Evidence, from the CPU model below: a plain `length(slope)` underflows on 6-12% of pixels at zoom 0.5 and
0.25, though only about 0.01% are line pixels, and GPUs may flush subnormals, which makes that worse. `dpdx`
may be coarse, and fine derivatives cut the worst width error at zoom 0.25 from 20.7% to 11.4%. "3 px" equals
half-width 2.5 plus the 0.5 px antialiasing tail exactly, leaving no margin for that error; 3.5 px adds at
most 0.4 percentage points of candidates (cost 1.06 instead of 1.05). Delete "where control flow allows it"
(see the first answer below).

**12. "The same glow" is unsupported.** `art-design.md:62`. The contour pipeline has no blend state
(`view.ts:925`), so distance coverage needs one; `flowBlend` (`view.ts:928`, `:946`) can be reused.
Per-segment additive glow would double at every joint and scale with grid density, and a 3.5 px reach cannot
carry wide glow on field lines. Correction: "Marching squares gets coverage with source-over, with `fwidth`
before any discard. Glow for both modes comes from bloom of line emission in step 5." `fx-z8g` says "with
glow", so it depends on step 5, or its acceptance moves there.

**13. The single-entry pipeline cache recompiles on flips, and art adds variants.** `view.ts:857`, `:1073`,
`:1096`; art is silent. Every code change replaces `analyticVariant`. With art variants per shading and
Detail, each Look change, A/B flip (step 7), or Detail change that switches kind runs
`createRenderPipelineAsync`. Correction, add to step 1: "`analyticVariants: Map<code + entry, variant>`, small
and bounded, per renderer." This keeps the rest of that mechanism and is my main change to coexistence.

**14. `planView` builds a display only for mix and phase.** The `analyticDisplay` branch in the worker's
`planView`, against `art:26`, `:30`. Art does not name this widening, and the two prepare branches at
`view.ts:548-556` and `:624-634` assume those payloads. Correction: "The analytic plan gains an art branch:
`look` uses art when the root is Direct-eligible; the `fieldLoans` handling and the root match stay." Routing
has one owner: this branch. I checked the exact-root checks: they still hold, because art borrows the same
root, so they need no relaxing until `fx-igw` adds a second lattice.

**15. Board order contradicts the design.** Not editable by me. `fx-z8g` is blocked by all of `fx-1ez`, while
art step 1 includes lines. `fx-1ez` contains Grid Detail and blocks `fx-igw`, so its Grid mode is boxed by
construction, and `fx-1ez`'s first stop-or-go says `fwidth` with no gate. Correction: split `fx-1ez` into
Direct with lines (step 1), Scaled (step 2) and Grid Detail (after `fx-igw`), and relink `fx-z8g`.

**16. Labels at `art-design.md:9` and `:11`.** "3.21 ms bilinear" is the recommended Look, including heatmap,
level lines and arrows (`probe-fragment.log:2`), and 4.33 ms also includes the bilinear read at
`view.wgsl:137`. So 1.0 ms/Mpx is an upper bound on evaluation only if timestamps are truthful. Correct both
labels. The `float32-filterable` remark has no consumer under `r32uint`, which cannot filter: delete it, or
state that using it means abandoning the bit encoding.

### Findings dropped or weakened

| Source                                                                                         | Status in art                                      | Correction                                                                                                                                                                                                                               |
| ---------------------------------------------------------------------------------------------- | -------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Upsampling section: fade lines where level spacing nears line width                            | Absent from Shade                                  | Add a fade by `levelSpacing/                                                                                                                                                                                                             | slope | `. It is also the bound on gate cost, without which dense levels cost 3 evaluations per pixel |
| Finding 14: pooled private frames                                                              | Absent                                             | Pool two frames per surface in step 1. At full window each non-native draw allocates 59 MB (`view.ts:1239-1248`)                                                                                                                         |
| Finding 11: fallback, hysteresis, cost floor                                                   | Only the owner is kept (`art:28`)                  | Auto reads `onSubmittedWorkDone` wall time when a pass is unavailable, which is measured in Firefox with `timestamp:true` (`probe-fragment.log:8`, `:10`), steps with hysteresis, and reports when shade and compose alone exceed budget |
| Finding 8: LUT decode, `sc_finish` bytes, encoded constants, P3 conversion, capability message | One step 4 row                                     | Name them under `field-compose.ts`, and specify interpolation after decode at `art:57`, or the continuous palette changes meaning in step 4                                                                                              |
| Finding 13: fetch count, dimension clamp                                                       | Fetches absent                                     | State 16 fetches per pixel, and clamp allocation at `maxTextureDimension2D`                                                                                                                                                              |
| Finding 10: trail candidates, camera clear, time-based fade                                    | Deferred to `fx-n9h`, which holds none of them     | Copy them into `fx-n9h`'s design                                                                                                                                                                                                         |
| A1: arrows as a lattice consumer                                                               | Absent                                             | Defect 4                                                                                                                                                                                                                                 |
| Finding 4, finding 5, finding 7, A12, A13, admission rule, ambiguity label                     | Kept correctly, apart from defects 7, 10, 11 above | None                                                                                                                                                                                                                                     |

### Answers to the named points

- **Direct gate under uniformity limits: it works, unconditionally.** The restriction covers derivatives and
  implicit-LOD sampling only. `fp_art` uses storage reads and arithmetic, so two more calls inside a
  non-uniform `if` pass analysis, and Scaled uses `textureLoad`. Two conditions: derivatives run first at the
  top level of the new entry, and `fp_art` contains none. The repo has no derivative outside `flow.wgsl:130`,
  `:160`. These follow the WGSL rule and were not compiled here; the first browser test settles it. Gate cost
  in the model: 0.7-2.4% of pixels are candidates on Charge dance with 10 levels, so 1.01-1.05 times the base
  evaluation. On this scene at t=0 the gate rejects only 0.01-0.02% of pixels at a 1e-30 floor, so its value
  there is small. It matters on plateaus and kinks, which the adversarial set must show. That set is what
  proves or retires it, and I would keep it until then.
- **Separate fragment beside the uber shader: yes, through the analytic variant slot.** Group layouts, pass
  order and the `common` rebind for contours and arrows (`view.ts:1285-1296`) carry over. X-ray needs defect
  2, the cache needs defect 13, routing needs defect 14, and staging is sound: loans already reach the
  analytic path via `fieldLoans`, and the worker's view-only redraw branch needs no field recomputation. Only
  the allocation (finding 14) needs work.
- **Step 1 as the cheapest test: no, as written.** It bundles a ruled view contract, a new fragment, and the
  gate, so a failure has three suspects. The largest unknown is full-window cost truth: lines have a fallback,
  cost has none. Cheapest test, no product code, run by the lead when the GPU is free: the existing view
  harness (`source/test/browser/field-source-colors-view.test.ts`) takes its raster in the request (`:152`,
  65×65 today). If it accepts a private 5120×2880 raster (not tried), render Source colors there and compare
  `onSubmittedWorkDone` wall time with the timestamp. That settles 15 against 32 ms and tiled understatement.
  Then the flood test: Charge dance sources and orbits scaled by 1/7.11 reproduce zoom 0.25 at 16:9 in pixels
  per feature on today's square view. Honest limit: the view work is ruled and not wasted, so what this buys
  is failure isolation and an earlier cost answer, not avoided sunk cost. Correction for `art:74`: split into
  1a cost test, 1b view (`fx-sjw`), 1c art fragment and gate, and give 1a its go criterion in milliseconds
  rather than "looks reachable".
- **Parts with no consumer:** `rejected` (defect 10), `pixel` (defect 6), the filterable note (defect 16). The
  rest have one.

### Risks

- **The readout of about 51 is only partly explained.** It read that in both browsers at very different loads
  (`probe-fragment.log:2`, `:4`, `:8`, `:10`). Quantization (defect 5a) explains the step to about 58 and not
  the rest; I ran nothing live. Log rAF period and ticks per commit when 1a runs. It could be a meter artifact
  or a real cap, and goes to the user only if the cap proves external to the app.
- **Headroom is thin before any Shade.** 15 ms is from single captures and leaves under 2 ms at 60 fps at
  Direct 100. Source colors and Wave phase are Direct only by ruling, so Auto has no lever for them, and the
  stop rule at `art:83` does not say whether they count. Decide after the 1a measurement; bring it to the user
  only if measurement shows those Looks cannot hold at full window.
- **Timing disagreement:** compute at about 2.2 ms/M against fragment at about 1.0 ms/M is unexplained. It may
  be real, or tiled understatement, and 1a tests it.
- **Inlining and compile time:** three `fp_art` call sites may expand when drivers inline them, raising
  compile time on scene edits. Unmeasured.
- **`v_palette` is shared** (`view.wgsl:53-65`): changing it in place (`art:57`) also changes the boxed Looks
  and any test expecting a nearest lookup. Add a separate continuous function until the old path retires.
- **Model limits:** Charge dance at t=0, every tenth quad, at 5120×2880, no plateau or painted case, IEEE
  subnormals assumed. Slope error will vary over the animation. Safari is still unprobed.
- **Auto below 50** (`art:49`) goes beyond the listed "Auto, 100, 75, 50", which does not forbid it. Lead's
  call; record it in Rendering direction.

### Questions for the user

None now. The parked `fx-re4.5`, `.6`, `.7` and `fx-mmj` stand. The two risks above reach the user only under
the conditions stated there.

### Refactoring opportunities

`view.ts:548-556` and `:624-634` are identical root-match predicates, and defect 14 would add a third: extract
`matchesBorrowedRoot(display, payload, root, request)`, leaving one line at each site. Reuse lens, searched
inline: `fp_display` for `fp_art`, the `fp_read` bit test, `flowBlend`, the analytic variant slot and
`v_source_colors` all fit; only `field-art.ts` and `field-compose.ts` are justified as new owners.

### Temporary probes added

`/tmp/renderer-review-gate-probe.mjs` (candidate fraction, gate rejection, slope error, length underflow) and
`/tmp/renderer-review-tick-probe.mjs` (commit rate of `pulse`). CPU only, and modelled from source: neither
runs the app.

---

## Art design recheck

Delta on "Art design review", against the rewritten `.scratch/ui-v2/phase-1/art-design.md` ("art"),
`docs/architecture.md`, Rendering direction, and the board. No new probes, no GPU runs.

**Verdict.** Corrections 1-16 are carried, apart from the small items in section 1; 5a was carried faithfully
but was itself partly wrong (B). What each finding holds:

- **C, stop first:** `fx-re4.8` is in progress, and part of it cannot run as written.
- **A, B:** hold `fx-mf6`, because B's text is in `docs/architecture.md` and A's gate is on `fx-1ez`. Both are
  text fixes.
- **D:** holds only `art:78`, `:92`, the `fx-xyp` links and the arrow label, and needs a decision. It does not
  block steps 1a-2.

### 1. Dropped or wrongly transcribed

- **Line rule floor, `art:61`, `fx-1ez`.** The draft's "very small floor" lost its size, so an implementer can
  pick one that deletes real lines (finding 4). Fix: "`floor = 1e-30`, the value modelled; a larger clamp
  deletes real lines". Also write `worldPerPixel` as "per device pixel" at `art:63`, because `reach` and slope
  are in device pixels and `pixelsPerWorld` (`art:76`) names no unit.
- **`art_sample`, `art:19`.** Named as a part but never defined; the body sits in `field_art_fragment`
  (`art:37-44`). Fix: remove it from the table, and keep `ArtSample` only if a function returns it.
- **Finding 8 at `art:24`.** "Encoded constants" was lost. Fix: add it.
- **Fallback slope, my omission from defect 6.** `art:50` falls back to nearest beside an invalid texel while
  `valid` stays true, so `slopeKnown` stays true and stepped values give false lines. Fix on `art:47`, `:50`
  and `fx-re4.9`: "A nearest fallback also clears `slopeKnown`; `art_value` reports it."

### 2. Written without my proposing it, and wrong

**A. The 12 ms go figure (`fx-re4.8`, `art:88`, `:90`, `fx-1ez`).** Wrong as a gate; acceptable as a
provisional reading.

- It predicts its own miss. The harness runs Source colors, with per-leaf evaluation and the bilinear read,
  which `art:7` extrapolates to about 15 ms. That number says little about the value-only `fp_art`.
- It contradicts itself. `art:88` says a miss does not stop the view, but `art:90` and `fx-1ez` require "the
  figure holds" for 1c, and `fx-re4.9`, the ruled lever for an over-budget Direct, is blocked by `fx-1ez`. A
  miss therefore blocks its own remedy. `art:99` asks whether any Detail holds, not Direct 100.
- It is not derived. No compose figure exists until step 4, and shade already runs inside the Direct fragment.
  The statistic and the wall-time noise floor are unstated too: `onSubmittedWorkDone` has event-loop latency,
  and a private raster excludes present.

Fix for `fx-re4.8`: "Awaiting each frame, so one is in flight, record wall time and timestamp span, p95 over
at least 300 frames after warm-up, with an empty-submit baseline. No pass or fail. Under 12 ms (lead's
provisional figure) reads as Direct 100 plausible; over it, Scaled carries the hold." Fix for `art:90` and
`fx-1ez`: delete "the figure holds" and use "record value-only fragment wall time against `fx-re4.8`; a miss
passes to `fx-re4.9`".

**B. The stop rule "p95 rAF interval of 16.7 ms" (`art:99`), and my 5a behind it.** Wrong three ways.

- 16.7 ms is the 60 Hz period itself, so ordinary timing jitter fails it at a steady 60 Hz; the margin is 0.03
  ms.
- **My error, rAF.** rAF runs on the main thread (`source/app/main-explorer.tsx:1512`), while rendering runs
  in the worker on an `OffscreenCanvas` (`source/runtime/field-session-protocol.ts:249`), and `source/runtime`
  uses neither rAF nor `onSubmittedWorkDone` today. rAF can therefore hold while the worker falls behind; how
  far GPU load also slows it is unmeasured. It cannot carry the rule, and `art:99` also dropped the GPU half
  that `art:82` keeps.
- **My error, "commits rather than presented frames" (`docs/architecture.md:69`, `art:82`).** I had not
  checked this. In the worker, `stageWorkspaceViews` and `presentWorkspaceViews` stage and present each
  surface during a commit, and `MainController.accept` records its time afterwards. So while playing, one
  commit is one presented render per surface, up to whatever the browser later drops. The readout's real flaws
  are its averaging and that it cannot show gaps. The modelled shortfall below 60 is real too: `pulse`'s floor
  yields zero-tick pulses, about 1.6 skipped renders per second at a 60 Hz rAF in the model. The readout of
  about 51 is therefore more likely a real render shortfall than a meter artifact; its cause stays unknown,
  because quantization accounts for only part of it. That is a pacing item for the lead, not a user question.

Fix for `art:82`, `:99`, `docs/architecture.md:68-69`, and add to `fx-xyp`, which holds only an unquantified
"stop and revisit": "Presented-frame measure: p95 interval between commits, from `accept` timestamps, at or
under 18 ms. Load measure: p95 interval between successive `onSubmittedWorkDone` resolutions, at or under 18
ms, plus GPU ms per frame for headroom. Not the FPS readout, which averages over a second and hides gaps. Stop
if no Detail meets both on the real screen with acceptable quality." The 18 ms is my tolerance above the 16.7
ms period, unmeasured. Skips of the modelled size (about 2.7% of frames) stay under p95. I use done-to-done
because submit-to-done includes queueing when more than one frame is in flight.

**C. Spike scope, `fx-re4.8`, `art:82`, `:88`. Both errors come from my wording.**

- **Flood test.** Today's view has no implicit lines; its levels are per-cell marching squares
  (`view.wgsl:174-194`), so there is nothing to flood without product code. My scaled-scene trick only
  mattered if art preceded the view, and 1b now provides zoom 0.25 first. Fix: delete it from `fx-re4.8` and
  `art:88`; zoom 0.25 is already in the adversarial set.
- **rAF and ticks per commit.** The harness has no `MainController`. Fix: "Measure rAF period with a page-side
  loop in the headed app, beside the readout"; ticks per commit then follows from 60 divided by the readout.
  rAF at 60 with a readout of 51 means the app renders 51.

**D. Removing the `fx-s42` edge, and arrows left transitional. The edge removal is right; my lean no longer
holds.**

- **The edge.** The comment reads the addendum fairly: it gave no technical reason for putting the lattice
  before float16. Keeping the edge would deadlock: `fx-igw` waits on `fx-re4.5`, `.6`, `.7`, which are parked
  until the return at the proof, and the proof chain ran through `fx-s42` to `fx-xyp`. Keep it removed.
- **The consequence.** With the edge gone, `fx-igw` lands after the proof unless those questions are answered
  sooner, and no edge orders it before `fx-e9v` or `fx-xyp`. So `art:92` is no longer step 3 of an order. My
  lean rested on "`fx-igw` at step 3 removes it before the proof", and that is now false.
- **What the user would see at the proof.** Charge dance's recommended Look shows arrows in a central square,
  against "no visible box" (`docs/architecture.md:34`). Marching squares would span only that square beside
  full-window Field contours, which biases the comparison the user rules on. `fx-re4.10` could not run, yet
  `fx-re4` asks the user to rule on "each Detail and contour mode".

**Decision for the lead to route; it does not block steps 1a-2:** how does the proof get the view lattice, or
go without it? The first two options add about 60 code clusters of work before the proof.

- **Build on the three leans as lead defaults awaiting ratification at return,** as `fx-re4.1` to `.4` did.
  There is no interrupt and the proof is complete, but work is redone if the user reverses a lean, most likely
  `fx-re4.5`, which changes probe semantics. All three were written as the user's call, so the lead must check
  that this fits the ratified authority.
- **Ask `fx-re4.5`, `.6`, `.7` now.** No rework risk, but it interrupts a run whose return at the proof the
  user ratified.
- **Prove without it.** Grid Detail is ruled later, and arrows and Marching squares need labelling. Arrows
  should then not show a box on the proof Look, which reopens vertex-stage `fp_art` despite the second route
  to retire.
- `lean (your call: rework risk vs interruption vs a narrower proof): build on the leans if authority allows, otherwise ask now`,
  because the proof's acceptance names every mode.

Then fix `art:78`, `:92`, `docs/architecture.md:66-67` and the `fx-xyp` links to match. Under any option,
`art:92` must stop presenting `fx-igw` as ordered before `fx-s42`.

### 3. Items that cannot be read without the scratch file

- **`fx-s42`.** Art says steps and go rules go on the board (`art:3`), but only art holds its go rule
  (`art:93`), overlays after tone map, LUT decode, `sc_finish` bytes, encoded constants and P3 conversion
  (`art:24`). Fix: copy them into a design field on `fx-s42`.
- **`fx-1ez` palette.** "Interpolate after decode" is only at `art:56`, and `fx-s42` also claims continuous
  palettes. At step 1 there is no compose stage, so linear output needs an encode. Fix on `fx-1ez`:
  "Interpolates after decode and encodes at the end of `field_art_fragment` until `fx-s42` takes that over;
  `fx-s42` then owns only perceptual interpolation and the move."
- **`fx-igw`, `fx-re4.10`.** `fx-igw`'s design opens by pointing at "A1-A14" in `.scratch`, and `fx-re4.10`
  says "lazy lattice", defined only there. Fix: promote the addendum to `docs/history/` and repoint, and write
  "no view lattice without a consumer" in place of "lazy lattice".
- **`docs/architecture.md:19-20`, `:31`.** They point a durable doc at `.scratch/`, which is gitignored
  (`.gitignore:1`). The contracts read without it, but the links will die. Fix: repoint at the same promoted
  file.
- **Stop rule and the Source colors decision.** `art:99` is on no board item. Fix: the `fx-xyp` text in B,
  plus on `fx-re4.8`: "From this result, decide whether Direct-only Source colors and Wave phase count toward
  the stop rule."
