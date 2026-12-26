# Layered view

Durable design for how a view's picture is specified (board fx-di2az). Status: stage 1 built (fx-nclrf); stage
2a built (fx-y64eb: `FieldRef.projection` is now `derive: [{ op }]`, `typeOf` in `model/quantity.ts`;
fx-hynys: `kind` is stored only on `named` refs, `kindOf` reads it, and a saved ref with a stored `kind`
elsewhere is refused); stage 2 built (fx-vtseo); stage 3 built (fx-zmegu, see
[Stage 3 as built](#stage-3-as-built)); stage 4 built (fx-o5zq0, fx-0qe53, fx-zm6vd). The code and
[architecture.md](architecture.md#view-shape) describe the implementation. This document describes the design
and its rules. It obeys the playground rule in [goals.md](goals.md): parts below exist because a picture,
preset, saved link or probe needs them.

Rulings (2026-11-16, the user):

- **fx-akvef:** a layer holds its quantity. Derived quantities are not document objects, so Looks and presets
  stay portable and showing curl is no scene edit. Document objects stay an additive later option: a `derived`
  node would publish ordinary outputs that an absolute ref names.
- **fx-cir1x:** the Look stores a layer list. One layer per kind and the canonical kind order are validation
  rules, not shape, so lifting them later needs no data migration.
- **fx-6sq7c:** `FieldRef` names the output's own kind plus a `derive` chain, replacing per-output
  projections. The user ruled (r52, Q9) that `kind` is stored only on `named` outputs; every other output
  fixes its kind.
- **fx-zf7nc:** view scale mapping (fx-1a4rl) and reverse palette (fx-ibb6r) land in stage 3 as fields of
  `Look.scales`.
- **fx-w7c6f (Q4):** a preset or drawing that needs another type than the subject's stores its default reading
  explicitly on apply.
- **fx-kld5j:** a layer stays undrawn with its reason only where no step bridges the types.

## Model

A view shows a **subject**: the output picked under Show (today's Preview output). Its **Look** is a list of
**layers**, each a drawing kind with a **quantity**, plus **scales**, **effects** and **frame**. A quantity is
a source output plus a typed derive chain. A Look can name the subject, another port on the subject's object,
or an absolute output. Threshold and Auto policy stay on the view, outside the Look, per scalar quantity.

| Concept     | Meaning                                                               | Owner                              | Saved in   |
| ----------- | --------------------------------------------------------------------- | ---------------------------------- | ---------- |
| `FieldRef`  | the only absolute reference: object, native output, `derive` chain    | `model/field-output.ts`            | references |
| Step        | a typed unary operator in a derive chain                              | `model/quantity.ts` (new)          | references |
| Type        | `scalar`, `angle`, `vector`, `complex`, computed from output + steps  | `model/quantity.ts`                | never      |
| QuantityRef | a layer's subject-relative, sibling or absolute output                | `looks.ts`                         | Look       |
| Subject     | the view's main quantity, the base of view-relative refs              | `WorkspaceView.subject`            | view       |
| Policy      | threshold, value range (bounds, range mode, Auto), Breathe, ambiguity | `WorkspaceView.policies`           | view       |
| Layer       | a drawing kind with its quantity and settings                         | `Look.layers`                      | Look       |
| Scale       | colour mapping of one quantity: palette, colour range, boost          | `Look.scales`                      | Look       |
| Effects     | data-free post-processing: bloom, brightness                          | `Look.effects`                     | Look       |
| Frame       | grid upscale, Objects, orbit paths, readout chip, legend              | `Look.frame`                       | Look       |
| Available   | what the session can evaluate: source colors, wave phase              | session (`appearanceAvailability`) | never      |

```ts
// model/field-output.ts: only `named` stores `kind` (r52 Q9); every other output fixes it; derive gives the result type.
type FieldRef = { object: string; derive?: readonly Step[] } & (
  | { output: 'value' | 'density' } // scalar
  | { kind: 'scalar' | 'vector'; output: 'named'; name: string }
  | { output: 'velocity'; meaning: 'velocity' } // vector
  | { output: 'amplitude' } // complex
);
// model/quantity.ts
type Step =
  | { op: 'magnitude' | 'direction' } // vector → scalar | angle
  | { op: 'divergence' | 'curl' } // vector → scalar, derivative
  | { op: 'gradient' } // scalar → vector, derivative
  | { op: 'density' | 'phase' } // complex → scalar | angle
  | { op: 'signed-amplitude'; referencePhase: number }; // complex → scalar
type QuantityRef =
  | { from: 'view'; derive?: readonly Step[] }
  | ({ from: 'subject-object' } & FieldSelection)
  | FieldRef;

type Look = {
  layers: readonly Layer[]; // one per kind, canonical order (validation rules)
  scales?: readonly Scale[];
  effects?: {
    bloom?: { hidden?: true; line?; field?; threshold?; spread?; tint? };
    brightness?: { value?: number; at?: 'before' | 'after' };
  };
  frame?: {
    gridUpscale?;
    objects?: 'markers' | 'skins';
    skinView?;
    orbitPaths?: true;
    readout?: true;
    legend?: true;
  };
};
// Switches: a layer or part draws when present and not hidden (see Switches below).
type Layer = { quantity?: QuantityRef; hidden?: true } & (
  | {
      kind: 'field';
      draw:
        | 'palette'
        | 'smoke'
        | 'fire'
        | 'schlieren'
        | 'sea'
        | 'cyclic'
        | 'threshold-fill'
        | 'source-colors'
        | 'wave-phase';
      cyclicWeight?: 'none' | 'weight';
      relief?: { hidden?: true; strength? };
      schlieren?: { filter?; angle?; cut?; strength? };
      fadeUnresolved?;
      mixMode?;
    }
  | {
      kind: 'contours';
      at?: number | '@grid.wet.threshold';
      threshold?: { hidden?: true; color? };
      levels?: { hidden?: true; count?; spacing?; style?; colored?; glow? };
      rings?: { hidden?: true; spacing?; count?; width?; glow? };
    }
  | { kind: 'arrows'; density?; color? }
  | { kind: 'ribbons' /* today's ribbon* settings, same meanings */ }
  | { kind: 'caustics'; depth?; index?; strength? }
  | {
      kind: 'analysis';
      grid?: true;
      points?: true;
      values?: true;
      criticalPoints?: true;
      phaseSingularities?: true;
    }
);
// Matched to layers by the written quantity. colorRange picks the span: 'field' and 'threshold' read the policy,
// 'fixed' reads fixedBounds. Stage 3 adds mapping (fx-1a4rl) and reversed (fx-ibb6r).
type Scale = {
  quantity: QuantityRef;
  palette?;
  colorRange?: 'field' | 'threshold' | 'fixed';
  fixedBounds?;
  boost?;
  weightBounds?;
  weightFit?;
};
// WorkspaceView: these replace `binding`; id, lookId, samples, contourMode, fixedGrid and xray stay.
type ViewQuantities = {
  subject: FieldRef;
  policies: readonly { quantity: FieldRef; policy: ScalarPolicy }[];
};
```

- **Canonical order** is Field, Contours, Arrows, Ribbons, Caustics, Analysis. It is the storage and panel
  order. Draw order stays the renderer's fixed pass order (arrows draw in the overlays pass after compose).
  Decode and edits write layers in canonical order; validation rejects a second layer of a kind or an
  out-of-order list.
- **Sparse:** an absent `quantity` means `{ from: 'view' }`; an absent setting means today's default.
- **Switches, one rule:** everything a person switches on and off (a layer; Field `relief`; Contours
  `threshold`, `levels`, `rings`; Effects `bloom`; the Analysis and Frame toggles) draws when it is present
  and not `hidden`. Absent is off with default tuning; `hidden: true` is off with its tuning kept, as today's
  flags (`particles`, `levels`, `relief`, `bloom`) keep theirs: view settings are outside Undo, so dropping
  the tuning would be unrecoverable. A switch without tuning (Analysis and Frame toggles) is `true` or absent.
  Scenes and presets write their enabled defaults explicitly. Frame Objects stores a per-view mode, with Off
  represented by an absent value. See [desktop scene presentation](scene-presentation.md).
- **Resolution:** `resolve(view, q)` returns a `FieldRef`. A view-relative ref appends its steps to the
  subject's chain. A sibling ref resolves the named port on the subject's object without inheriting its chain.
  An absolute ref is itself. Everything downstream (program requests, publication, policies, probes, legend)
  sees resolved refs keyed by `fieldRefKey`.
- **A layer that does not resolve or type-check** stays undrawn with a reason line and keeps its settings; it
  draws again on a scene where it resolves. This extends today's carried-Look rule (architecture.md, Scene
  load) and replaces the silent heatmap swap (`runtime/field-session.ts`, `sourceColors`/`wavePhase`).
- `contourMode` stays on the view: it is kept across scene loads and toggled by Add view, which a portable
  Look would change.
- Contours can write `at` for a fixed artistic line. Policy controls still own fill, level spacing, Breathe,
  and technical X-ray. The wet-threshold role follows native Depth's wet mask with a shoreline stroke, even
  where its sampled values are masked on the dry side.

Consumer walks:

- **Wind tunnel (stage 3):** subject `lbm · velocity`; Field palette on
  `{ from: 'view', derive: [magnitude] }` (speed); Contours on the absolute `lbm` named output `pressure`
  (built in fx-04sz0); Ribbons on the subject; two scales (speed, pressure); the legend shows two bars. The
  wind scenes themselves open on one view: smoke lines over pressure or swirl.
- **Quantum phase-density:** Field cyclic on `[phase]` weighted by density; today's binding `densityBounds`
  and `densityFit` become the phase scale's `weightBounds`/`weightFit`.
- **Slope direction:** Field cyclic on `[gradient, direction]`, weight from `cyclicIntensity`; Arrows on
  `[gradient]`, which is today's `look.gradient`.
- **Keep current look:** a portable Look keeps view-relative and sibling refs when it moves scenes. An
  unavailable sibling stays saved with its reason. A missing sibling in Field uses the subject's plain readout
  where available.

### Stage 3 as built

Where stage 3 (fx-zmegu) differs from the target above.

- **Quantities:** `QuantityRef` is authored in `looks.ts`. `resolve` appends a view-relative chain to the
  subject and splits off the display steps (`gradient`, `direction`: `DrawStep` in `model/quantity.ts`), which
  only the display shaders derive.
- **Default readings (Q4):** `fitLook` (`looks.ts`) rewrites each view-relative chain the subject refuses to
  `defaultReading` (`model/quantity.ts`) and moves its scale with it, so the picked palette stays. It runs on
  every Look apply: a preset, a Look edit, a Show pick (`withOutput`) and a scene load or Keep current look
  (`app/main-controller.ts`). A chain the new subject takes is left alone, as is every absolute quantity, so a
  Flow ↔ scalar round trip lands where it started only for default readings: a picked curl becomes the
  scalar's value on the way and speed on the way back. Threshold fill, Caustics and Analysis take the same
  value readings as the palette (vector `[magnitude]`, complex `[density]`); Ribbons, source colors and wave
  phase take none.
- **One evaluation per distinct quantity, as the target.** `drawnQuantities` (`looks.ts`) names each reading
  layer's scalar quantity: the Field's colour (or phase × density's weight), the Contours', the Analysis', the
  Caustics' and gradient Arrows'. `drawnScalars` (`model/field-workspace.ts`) keys them for the session, which
  evaluates each distinct one once with its own policy and Auto. Per pixel, the art reads the Contours' and
  the Field's quantities (`artSlotsWgsl` in `runtime/field-webgpu-view.ts`; a quantity on another root gets
  its own `fp_art`, `ownArt` in `runtime/field-wgsl.ts`). A lattice layer on another quantity gets its own
  copy of the view parameters (that quantity's range and threshold, patched by its own scalar frame) and
  lattice sampling (`lattice` in `prepareFieldView`), so classes, caustics and gradient arrows read it.
  Analysis Values labels read the Analysis quantity too, else the lines' (`app/value-label-coordinator.ts`).
  Flow Arrows, cyclic colours, source colors and wave phase follow the subject. Ribbons follow the subject or
  a vector output of its own (`ribbons` in the request, with its own art program). The chips of all are
  read-only.
- **Scales:** the Field and the lines each pack a `PassScale` (`fieldScale`, `lineScale` in `PassLook`) with
  `mapping` (`log`, `gamma`; absent is linear), `gamma` (0.1 to 5, default 0.5) and `reversed`. Log reads the
  range's ends where both are positive, else four decades below the larger end (`paletteLogDecades`); boost
  composes after the mapping; diverging palettes map each side. `paletteIndexer` (`palettes.ts`) applies the
  same mapping for the legend. Levels on the Field's own quantity share its scale and draw white under its
  palette (`coloredLevelsApply`).
- **Policies:** one per scalar quantity the view draws (`viewScalars`, `policyOf`, `withPolicy` in
  `model/field-workspace.ts`); each has its own channel, Auto memory and effective controls. X-ray selects
  among those quantities, and its threshold dock and policy controls edit that quantity's channel (fx-2v2f8).
- **Panel:** the chips of Field (palette, threshold fill), Contours, Caustics and Analysis pick the quantity:
  the subject's scalar readings, then other outputs in the branch. Arrows and Ribbons chips stay read-only.
  Fit colors now snaps the scale's own quantity. Every Look toggle, Effects and Frame included, is a switch
  (fx-8mzop).
- **Every button shows something:** switching on Contours or Analysis without any mark set adds a first one
  (`firstMarks` in `looks.ts`). A layer that cannot draw stays in the bottom bar disabled, with the reason of
  `drawingReason` (`app/look-panel.tsx`) as its title. A scene that paints the whole view itself (`paintsView`
  in `runtime/field-webgpu-view.ts`, or the earthquake ground) gets the lines on top. Gradient arrows measure
  the slope against the field's range where that is under one unit.
- **Built (fx-uzmuc):** Poisson's named vectors offer speed, divergence and curl readings through Show and
  quantity chips. The GPU plan samples each named vector and derives the selected reading; magnitude keeps the
  output units, while divergence and curl divide by world units.
- **Wind tunnel:** view A draws speed in gray, pressure as log-spaced Plasma levels (Berlin's black zero
  vanished on the gray) and white ribbons, with a legend bar for each; view B stays Vorticity.

## Types and validity

Steps by input type (— means refused):

| Step                      | vector               | scalar              | complex                | angle |
| ------------------------- | -------------------- | ------------------- | ---------------------- | ----- |
| magnitude                 | scalar               | —                   | —                      | —     |
| divergence, curl          | scalar (derivative)  | —                   | —                      | —     |
| direction                 | angle (weight \|v\|) | —                   | —                      | —     |
| gradient                  | —                    | vector (derivative) | —                      | —     |
| density, signed-amplitude | —                    | —                   | scalar                 | —     |
| phase                     | —                    | —                   | angle (weight density) | —     |

- **Chain rule:** at most one derivative step, and only first. Codegen stays one differencing instruction over
  the output (`vector-reading`) followed by pointwise steps. `[gradient, divergence]` (a Laplacian) waits for
  a consumer. Gradient of an angle needs wrap-aware differencing and is refused.
- **Wave phase is a drawing, not a step:** it is the phase of the wave formulas, computed only in the analytic
  display code (`prepareWavePhaseDisplay`). No lattice, probe or contour consumer can read it.

Drawings by quantity type. "Default" means the drawing is offered and, when picked, stores that step
explicitly (Q4, `defaultReading` in `model/quantity.ts`):

| Layer / drawing                         | scalar              | angle  | vector             | complex          |
| --------------------------------------- | ------------------- | ------ | ------------------ | ---------------- |
| Field palette                           | yes                 | —      | default: magnitude | default: density |
| Field smoke, fire                       | yes                 | —      | default: magnitude | default: density |
| Field sea (Real water)                  | water grid Surface  | —      | —                  | —                |
| Field cyclic (± weight)                 | —                   | yes    | default: direction | default: phase   |
| Field threshold fill                    | yes                 | —      | default: magnitude | default: density |
| Field source colors, wave phase         | if available        | —      | —                  | —                |
| Field relief (palette, smoke, sources)  | yes                 | —      | —                  | —                |
| Contours (threshold, levels, rings)     | yes                 | —      | default: magnitude | default: density |
| Arrows                                  | default: gradient   | —      | yes                | —                |
| Ribbons                                 | yes (climb or fall) | —      | yes (ride)         | —                |
| Caustics                                | yes                 | —      | default: magnitude | default: density |
| Analysis grid, points, values, critical | yes                 | —      | default: magnitude | default: density |
| Analysis phase singularities            | —                   | —      | —                  | yes              |
| Scale kind (legend)                     | range               | cyclic | —                  | —                |

- **One owner:** `model/quantity.ts` exports `typeOf`, `stepsFor`, `accepts` and `reason`. Panels, session and
  renderer import it. It replaces `acceptedShadings`/`shadingTypeReason` (stage 1), `colorScaleKind`,
  `particlesApply`, `causticsApply`, `reliefApplies`, `singularitiesApply` (all in `looks.ts`), the Look
  panel's `scalarDisabled` gating, the forced direction drawing in `drawnLook` (`runtime/field-session.ts`)
  and the renderer's throws for type mismatches (`runtime/field-webgpu-view.ts`).
- **Two named rules stay beside the table**, because they are not about type: availability (source colors and
  wave phase need analytic sources) and `coloredLevelsApply` (palette-coloured levels draw white where the
  Field layer paints the palette on the same resolved quantity, since they would match the colour beneath).
- A wrapped phase is an angle, so relief, caustics and ribbons refuse it by type, not by special case.

## Scales, policies and legend

- **Scales** live in the Look, one per quantity a palette or cyclic drawing uses, keyed by the quantity as
  written (compared by a key over the written ref; an absent `derive` equals an empty chain). A layer uses the
  scale written for its own `QuantityRef`, so a view-relative scale follows the subject as today's palette
  follows Show, and layers with equal refs share one. That sharing keeps the ratified shared palette and value
  mapping of levels and heatmap ([goals.md](goals.md), Curated experiments): levels use the palette only where
  the Field does not paint it on the same quantity, so a palette picked on the heatmap carries to the levels
  when the Field switches to threshold fill or off. Matching the written ref needs no tie-break: if a subject
  change makes a view-relative and an absolute ref name one output, each keeps its scale, and since
  `coloredLevelsApply` then draws the levels white under a painted Field, the legend shows the one drawn. A
  scale no layer uses stays, like hidden tuning, and applies again when a layer uses that quantity. Mapping
  (log, gamma) and reverse are scale fields from stage 3 (fx-zf7nc).
- **When readings converge:** if changing Show adapts different written readings to the same one, its saved
  scale takes precedence. A sole colouring reading carries all its scale settings with it. When different
  colouring readings converge without a saved destination scale, use the palette from the visible Field
  heatmap, or from coloured levels when they supply the colours. A drawing using the default palette
  participates too. Each original scale keeps its tuning. The shared reading uses its own range and mapping
  defaults.
- **Ranges, one owner each:** the policy owns the quantity's value range on the scene (threshold bounds, range
  mode, Auto memory). The scale owns how values map to colours and only reads that range: `colorRange` `field`
  spans the policy's remembered Auto range, `threshold` its threshold bounds, `fixed` the scale's own
  `fixedBounds` (`app/color-scale.tsx`). Fit colors now snaps the policy's Auto range (`fit-colors`,
  `app/main-controller.ts`), so it acts on the policy of the scale's quantity.
- **Policies** stay on the view (scene-carried), one per scalar quantity a layer draws, keyed by the resolved
  `FieldRef`. Absent means a fresh Auto. Changing the subject drops entries no layer resolves to, keeping
  today's rule that a newly picked output starts fresh. Auto memory is keyed per (mode, view, resolved
  quantity), extending today's (mode, view, output). Policies stay out of the Look: a portable Look would
  carry one scene's threshold into another.
- **Legend:** the Frame `legend` toggle (today `colorScale`) shows one bar per drawn scale in canonical layer
  order, labelled with the quantity ("Velocity · speed"); angle scales show the cyclic bar.

## Renderer

Pass order, bloom, compose, HDR, dither, X-ray and the per-grid view grouping do not change.

- **Stage 2:** the session packs the new Look into today's pass inputs, replacing `drawnLook`'s overrides.
  Every layer resolves to the subject's one evaluation; the only non-empty view-relative chains are the ones
  shaders already derive from it (gradient and direction of a scalar, direction of a vector, phase of a
  complex).
- **Stage 3, one evaluation per distinct quantity (built; see [Stage 3 as built](#stage-3-as-built)):**
  `planView` collects the visible layers' resolved quantities, deduplicated by `fieldRefKey`, and requests
  each; publication is already per (grid, output). `FieldViewRequest.output` becomes `quantities: FieldRef[]`
  with a per-layer index; `scalarPolicy` becomes per quantity.
  - Lattice side: contour segments and their draw read the Contours quantity, classify reads the Analysis
    quantity, value labels and Auto read their own: one extra lattice evaluation per extra distinct quantity.
  - Per pixel: the generated display library (`prepareFieldDisplayWgsl`) emits one `art_value` per distinct
    per-pixel quantity; the art fragment reads the Field layer's for colour and relief and the Contours
    layer's for field lines and levels; ribbons' `fp_art` becomes the Ribbons layer's. Layers sharing a
    quantity alias one function, so a one-quantity Look costs what it costs today.
  - Uniforms: the single colour range, threshold and palette become a small per-scale array.
  - Arrows: gradient arrows and Flow arrows become one draw over the Arrows layer's vector.
- **No lattice-reconstructed stand-in** for a second analytic quantity unless measurement shows a cliff: the
  quiet precision loss would make the picture say something the field does not.

### Measurement

Checked for a cliff only (fx-zmegu, fx-w2y0y, 2026-11-23): GPU pass medians over about 6 s of a running scene,
Chromium on this Mac at 1280×900. Cases: the wind view with a direction cycle, speed palette, speed plus
pressure levels and the full wind Look, four wind views; droplets at 4×4 art samples with a value heatmap,
levels on the same quantity, levels on another droplet, then Analysis points and Caustics on a third and
fourth droplet (one to four distinct quantities). The art pass (`view.render`) stayed within 0.26 to 0.52 ms
for wind and 2 to 4.3 ms for droplets at 4×4 in every case, and adding a quantity never moved it out of that
band. The figures support no ratios: on this GPU the pass timestamps of one frame overlap (render, compose and
overlays read alike), and the same one-quantity droplets row read 2.03 ms in one session and 3.47 ms in the
next. No case shows a cliff, so there is no lattice-reconstructed stand-in. Measuring found the GPU profiler's
16 readback slots starved by four views of two quantities (every view capture dropped); `STAGING_DEPTH` is now
64 (`runtime/webgpu-profiler.ts`).

## Look panel

The Look tab starts with the Look preset and Keep current look (moved from the Scene tab), then **Show** (the
subject picker. X-ray holds threshold policy). Below is the layer stack in canonical order: each row has an
on/off toggle, a quantity chip ("Velocity · speed ▾": the subject's readings valid for the row, then other
outputs) and its drawing controls. Drawings of the wrong type show disabled with the fix as their reason, and
picking the fix applies it. A scale's controls sit in the first row using it; a second row with the same
quantity ref says it shares that scale. Effects and Frame follow as groups. The Layers tab folds into this
stack. Multi-view edits keep sending only changed settings to each selected view.

## Where today's settings go

Old saved shapes are refused, never converted (AGENTS.md); there is no migration step.

- **Scenes and presets** (`model/field-scenes.ts`, `scenes.ts`, `lookPresets` in `looks.ts`) are rewritten in
  source: they are code. Presets hold view-relative refs only, so no preset sets a quantity through a shading
  any more.
- **Sparse:** an absent key maps to an absent setting. Each switch follows the Switches rule: it is written
  when its enabling key is on or it holds tuning, `hidden` when the key is off, and `readout` (absent means on
  today) is written on unless it is `false`.

| Today                                                                               | Home                                                                         |
| ----------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| `shading` heatmap / solid / mix / phase / shadingNone                               | Field palette / threshold-fill / source-colors / wave-phase / no Field layer |
| `shading: 'direction'` on a scalar                                                  | Field cyclic on `[gradient, direction]`                                      |
| a Flow or complex subject drawn cyclic whatever the shading                         | Field cyclic on `[direction]` / `[phase]`, made explicit                     |
| `cyclicIntensity` validity / magnitude                                              | Field `cyclicWeight` none / weight                                           |
| `palette`, `colorRange`, `fixedColorBounds`, `colorBoost`                           | the scale of the palette drawing and levels                                  |
| binding `densityBounds`, `densityFit`                                               | the phase scale's `weightBounds`, `weightFit`                                |
| `overlays.contour`, `contourColor`                                                  | Contours `threshold`                                                         |
| `levels`, `levelCount`, `levelSpacing`, `levelStyle`, `coloredLevels`, `bloomRings` | Contours `levels` (`bloomRings` is its glow)                                 |
| `offsetRings*`                                                                      | Contours `rings`                                                             |
| `gradient`, `arrowDensity`; binding `arrows`, `arrowDensity`, `arrowColor`          | Arrows (`[gradient]` on a scalar subject)                                    |
| `relief`, `reliefStrength`, `fadeUnresolved`, `mixMode`                             | Field options                                                                |
| `particles` and the `ribbon*` keys                                                  | Ribbons, same meanings                                                       |
| `caustics*`                                                                         | Caustics                                                                     |
| `overlays.grid`, `points`, `values`, `criticalPoints`, `phaseSingularities`         | Analysis                                                                     |
| `bloom*`, `brightness`, `brightnessAt`                                              | Effects                                                                      |
| `gridUpscale`, `overlays.markers`, `orbitPaths`, `readout`, `colorScale`            | Frame (`colorScale` is `legend`)                                             |
| binding `output`, `policy`, `contourMode`                                           | view `subject`, `policies`, `contourMode`                                    |

- `ribbonColoring: 'speed'` stays a colouring by screen step length, not a quantity.
- Threshold fill is the Field `threshold-fill` drawing, not a Contours option: today it is a shading,
  exclusive with the palette.
- **Check:** a fixture per preset, plus phase-density, and a Flow with arrows, each decoding to a Look that
  renders identically within the dither tolerance.

## Stages

Each stage lands working software.

1. **Built (fx-nclrf, 57375f5).** Grid rows' vector outputs offer `· speed`, `· divergence` and `· curl`
   through the projection union; the `vector-reading` instruction differences grid samples at ±h, and its sign
   agrees with the LBM Vorticity output (browser-tested). The type check is only `acceptedShadings` in
   `looks.ts` (a Flow accepts direction); the six applicability functions and `drawnLook` still stand alone.
   Poisson's named vectors have no readings yet.
2. **Built (fx-vtseo).** `FieldRef` with `derive` (`kind` only on `named`); `model/quantity.ts` and the two
   tables replacing the functions listed under Types; `QuantityRef`, the layer list, `scales` with today's
   fields, Effects and Frame; `subject` and `policies`; scenes and presets rewritten; `validateWorkspaceLook`
   per layer; the Look panel's layer stack with read-only chips; the session packing the new Look into today's
   passes. Quantity editing, default readings and second evaluations wait for stage 3. Color heatmap on a Flow
   stays undrawn with its reason (`reason` in `model/quantity.ts`). Checks: every scene's opening picture
   unchanged (browser), Keep current look across a scalar and a Flow scene, gates green.
3. **Built (fx-zmegu; differences: [Stage 3 as built](#stage-3-as-built)).** The multi-quantity renderer;
   editable chips (view-relative steps and absolute refs, including Poisson's named vectors); default readings
   (Q4); per-quantity policies and Auto; shared scales with mapping (fx-1a4rl) and reverse (fx-ibb6r); the
   legend stack; the wind Look. Checks: wind tunnel shows speed colours, pressure levels and ribbons; two
   legend bars; pressure's Auto independent of speed's; the measurement plan recorded.
4. **Built (fx-o5zq0, fx-0qe53, fx-zm6vd): probes and readouts per quantity.** The point probe and cursor
   readout list every scalar quantity the view draws, deduplicated, with units. The line probe follows the
   [D1 contract](#probes-and-cursor-readings), and `FieldProbeRequest.output` comes from the resolved
   quantity. Vector and complex quantities stay unprobed unless a step reduces them. The
   [mounted Wind Tunnel check](../source/test/browser/wind-stage4-units.test.ts) compared nonzero Speed and
   Pressure in Point and Cursor with native readings in Chromium and Firefox. It also verified Speed units and
   matched a sample from the selected Pressure line with the native read at the same position. The authored
   Wind Tunnel drag and lift readout belongs to [the grid presentation](field-experiments.md#lbm). Selecting
   and measuring arbitrary regions stays with the loop probe (fx-k83ul).

## Desktop quantity controls (D1 design)

The Wind Tunnel walkthrough has Velocity as its subject, Speed in Field and Threshold policy, and Pressure in
ordinary Contours. A point shows Speed and Pressure at the same world position. The line profile starts on
Speed and can switch to Pressure. The technical X-ray line follows Speed while the ordinary contours keep
reading Pressure.

### Picking quantities and editing scales

Use the existing output inventory and drawing admission rules. List relative readings of the subject first
with the portability mark, then other outputs on the subject object, then outputs from other objects. The
latter two groups use absolute refs until E3 adds portable same-object authoring. Prefer the relative choice
for an identical resolved reading. Keep a currently authored alias in view so the user can change it. Show
incompatible or unavailable choices disabled with their reason. When the chip label is redundant with the
subject, the layer's quantity picker stays reachable through its controls.

Keep the authored scale keys and the existing [convergence rules](#scales-policies-and-legend). Where
different written bindings resolve to one visible colouring quantity, both the legend and the editor use the
effective owner of that scale. A shared written scale or a saved destination is the owner when one exists.
Where bindings merely coincide at runtime, the first visible colouring role owns the scale. This is Field
before coloured levels. Editing it leaves the other binding's saved tuning available when the roles separate.
The renderer and controls derive ownership from the same effective drawing state. View A and view B can still
use different scales for the same output.

On a finite scalar bar, dragging an endpoint uses the existing Fixed range edit and keeps the other endpoint
at its pre-drag value. The gesture uses the value range that was displayed at pointer down. It ends if its
view or bar is replaced and continues only while the endpoints remain finite and ordered. Double-click a
handle to restore Fit. The keyboard range editor uses the same setter. Threshold policy retains its own
bounds.

### Palette and Show previews

Hovering an available palette or Show choice previews the result of the same edit its activation would
perform. Palette preview follows each control's exact view and effective scale owner. Show previews the pane's
chosen subject and fitted Look together. The preview is temporary rendering state associated with the current
scene, view and control choice. It does not change the accepted workspace, history, saved recipe, physics,
probe readings or probe recording. When the pointer leaves, the chooser closes, focus moves to a different
pane, a scene or Look is replaced, or the choice becomes ineligible, restore the accepted view. A newer hover
supersedes the older one, including a preview still preparing to draw. Activation clears the preview and
applies the normal edit once. Keyboard activation uses the same edit. H1 steps 10 and 11 own preset-chip
previews. Physics setups and dials apply on activation.

### Threshold policy and Analysis

The threshold choice is owned by the workspace view, alongside its scalar policies. An absent choice uses the
drawn scalar subject if present, then the first effective drawn scalar. A scalar subject remains the fallback
for controls even with all drawings off. An explicit choice remains while that scalar is eligible in that
pane, and invalidation returns it to the same default. Dock, histogram and X-ray read this same choice and its
exact policy channel. Cell inspection identifies the lattice it will actually inspect.

Alt-click on the stage samples the clicked pane's chosen threshold scalar at that world point and sets only
that scalar's threshold through the normal policy edit. This works for Speed on the Wind Tunnel's Velocity
subject. Keep the clicked view and exact scalar identity through the asynchronous sample. Discard the result
if another click supersedes it or its scene, sample lattice, threshold choice or target view changes before
acceptance. An unavailable sample leaves the policy unchanged.

The X-ray bit stays per view (fx-1js28) and never writes to the Look. While it is on, a view whose Look shows
no Analysis draws one (`drawnLook`): the hidden Analysis layer with its own settings, else the grid, point
classes and values. Switching X-ray off therefore brings back the picture from before. A pane with no
compatible scalar reports why it cannot draw the technical line.

Keep the technical threshold line distinct from the Look's ordinary Contours source and threshold. Use the
existing marching-squares operations with the threshold choice's scalar policy, sample lattice and captured
frame. Reuse the ordinary geometry if those inputs match. The technical line cannot change the pressure
contours, their rings or the inputs to the art pipeline. Include its scalar in scheduling and capture
admission only where needed. The shared scheduling path must still service threshold statistics for the pane
whose threshold controls are shown.

### Probes and cursor readings

Derive one list of effective visible numeric readings, deduplicated by exact resolved ref. Keep the existing
Field-first order for scalar readings. The scheduler's hidden fallback scalar stays outside the observation
list. A point and the momentary cursor report each reading with units. A line reads the first reading until
the user chooses another in the plot picker. A saved line override belongs to its placed line and stays
eligible while its view draws that reading. Fall back after a committed Look or subject change removes it
(fx-bvtsb). Temporary unavailability within a still-valid reading shows a gap. Placing a numeric point or line
requires an eligible reading. Point recording follows the first reading on the existing fixed step clock.

Use the existing capture path per requested output, sharing work when point and line read the same output.
Check document, view, output, lattice, policy, frame and geometry identity before admitting each result. A new
line choice invalidates line results without discarding valid point samples. Visible placed probes drive live
readout demand across tools and drawer collapse. Selecting and moving a probe keeps its world geometry on the
pane and bounds the gesture to its stage. Delete on a focused probe removes it and releases capture demand.
The cell and contributions inspectors retain their existing capture purposes.

#### Direction and phase (fx-37n)

The cyclic Field contributes the angle it colours to the same observation list. Resolve the visible, supported
layer against its view. A cyclic vector Field contributes that native vector's Direction, including a named
vector port. A phase × density Field contributes Phase of that amplitude. A cyclic Field already displaying an
explicit angle contributes that ref once. Scalar slope direction and the Wave influence formula's phase
shading keep their existing display semantics. Append newly observable hue readings after the existing
readings so phase × density still defaults to Density and existing Speed choices keep their order. Use the
line picker to read the angle in a mixed view. Select the explicit Phase or Direction under Show with its
cyclic Field to make it the first reading for point recording.

Use the existing `FieldRef` for each angle. Complex Phase keeps its current ref. Direction is one
`{ op: 'direction' }` step on an unprojected vector ref, with its object and exact fixed or named output
identity. The Look's view-relative `direction` stays a drawing step, including the `gradient` chain for scalar
slope. Only a lone drawing direction over a native vector resolves into a probe ref. `typeOf` owns the angular
type, while `kindOf` still describes the one-component result ABI. The existing v3 line quantity stores the
angle ref in the existing derive tuple. Validate and load current v3 refs and policies as written. Direction
adds an operation to that vocabulary with the same line-choice lifecycle and recording settings.

Publish each observable ref at the view lattice through the existing output requests. The planner shares the
native root and component buffers with the source on that lattice. A direction request is pointwise, like
speed, so it skips the divergence and curl paths. For resident outputs reconstruct the two native components
first using the existing sampling and validity rules. Analytic queries evaluate those components at the
requested world point. Apply `atan2(y, x)` for a vector and `atan2(imaginary, real)` for amplitude. Both
return signed radians in `[-π, π]`, with equivalent endpoints. Direction starts at world +x and increases
toward world +y, which points down the stage. An invalid sample, an exact zero pair, or the existing phaseless
state produces an unavailable value. Density and speed can still report zero. Use the same published
descriptor and capture path for cursor, point, line, recording and line history. A change of ref starts a new
series even when the component root is shared.

Keep angular requests out of linear statistics, Auto, threshold controls and analysis that require a scalar.
The cursor shows angles in radians without a threshold comparison. Field display keeps its native component
path and existing density or magnitude weighting. An explicit angular subject uses the fixed cyclic palette
mapping, independent of scalar policy. Line and time plots share a fixed radian axis and break a stroke at the
wrap or an unavailable sample. Kymograph hue uses the Field's periodic Twilight mapping. For consecutive valid
rows interpolate along the shorter angular arc. Exact antipodes and unavailable endpoints leave a gap between
the stored rows.

Keep numeric admission in the workspace observation list, renderer weights in `drawnQuantities`, projection
and ownership of native roots in the field plan, and time/line presentation in the existing probe panel.
Computing angles in the UI would bypass the capture identity and require every consumer to depend on raw
components. Publishing an angular lattice would add a raster and permit interpolation across the wrap before
the components are reconstructed. The typed projection uses the native raster and admits only the extra point
and line samples actually requested. Integrate with Shape's ref validation and Wave's grid publication and
availability changes at those existing boundaries so those tracks retain their own scalar output and
diagnostic contracts.

Extend one mounted browser probe scenario with an analytic vector, a named resident vector and a complex
amplitude. Check signed radians in cursor, point and line, including a reconstructed sample near π between
vectors on either side of the wrap. Check that exact zero produces an angular gap and a scalar zero. Save and
reload an angular line override, then commit a Look change that removes it. Switch to explicit Show for a
stepped point recording and verify the time seam and periodic kymograph colors. Check that Speed and Density
remain readable and retain their defaults in the original views.

The browser acceptance walks Wind Tunnel and a scalar scene, including converging and separating scales, a
legend edit, X-ray independently of ordinary Contours, both scalar point rows, a switched line with fallback,
and a change of drawing while capture is pending. Also verify live readings with the drawer collapsed and
single-channel point recording. Alt-click a Speed sample in Wind Tunnel and check that Pressure Contours and
other panes keep their thresholds. Change the threshold choice during an outstanding sample and verify the
older sample has no effect. Hover palette and Show choices, cancel and compare against the accepted view, then
activate a choice and verify that there is a single committed edit.

## Open decisions

To ask the user before the stage they block.

- **Q4 (ruled fx-w7c6f): a preset or drawing needs another type than the subject's.** It stores the default
  reading explicitly on apply: Color heatmap on a Flow stores `[magnitude]` and shows "Velocity · speed", and
  the preset's scale moves to the stored ref (`fitLook`). Rejected: offering only valid drawings (most presets
  dead on Flows and quantum views) and an implicit reading at render (hidden semantics, the objection in
  fx-nclrf).
- **Q7 (blocks nothing): time average.** (a) solver outputs only, as today (quantum Average density, wave
  Mean-square); (b) an `average(τ)` step for grid outputs on the grid's world-fixed lattice, an EMA plane per
  averaged quantity reset on load, Undo, Reset and scrub; (c) a step for any quantity, which pan corrupts on
  the camera-bound view lattice. Lean (unverified: a second consumer): (a) until a second consumer is named,
  such as a mean wake of the wind tunnel, then (b).
- **Q8 (proposal, blocks nothing): ribbons coloured by a quantity** through a scale (pressure along the flow),
  beside sign, screen speed and one colour. Ask after stage 3.
- **Q9 (ruled r52): `FieldRef.kind` only on `named` outputs.** The output fixes the kind of every other ref,
  and `typeOf` in `model/quantity.ts` derives it: one owner per fact, one field fewer in saved refs. Size
  (information): grid row output declarations (`model/grid-field.ts`) change too, and 100 to 150 non-test
  `.kind` reads need sorting into ref kind (to `typeOf` or `output`) and projection or binding kind
  (unchanged).

## Unverified and risks

- **Unverified:** every performance figure in the measurement plan.
- **Behaviour changes:** Flow and complex views stop being cyclic whatever the shading (the rewritten scenes
  make the drawing explicit, so pictures stay); the Layers tab merges into Look, which the user should see
  (done in stage 2); Flow arrows and the phase-density bounds move from the scene-carried binding into the
  portable Look, so Keep current look carries them across scenes.
- **Shared scale:** two layers on one quantity ref share palette and colour range; different palettes for one
  quantity need differently written refs, and no consumer asks for them.

## Rejected

- Quantities as document objects (fx-akvef), fixed slots (fx-cir1x), extending the projection union
  (fx-6sq7c).
- Implicit coercion at render: Color heatmap silently showing speed hides the quantity.
- A scale on each colouring layer, or a "same scale as <layer>" reference (re-checked 2026-11-17): one
  palette, colour range and boost feed both heatmap and coloured levels today
  (`runtime/field-webgpu-view.ts`), and levels use them only where the Field does not paint. A layer-owned
  scale must borrow the Field's on the same quantity and keep a dormant one otherwise (a "match Field" case);
  a reference can point at another quantity's bounds; and fixed bounds would follow a layer onto a quantity
  they do not describe.
- Scales and policies as one per-quantity record: presets and Keep current look carry palettes, while a
  scene's threshold must not travel, so they live apart (Looks own palette, Scenes own threshold policy:
  goals.md).
- Matching scales by resolved quantity with "first wins": the written ref matches without a tie-break.
- A generic time average on the view lattice: pan and zoom corrupt it.
