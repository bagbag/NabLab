# Layered view

Durable design for how a view's picture is specified (board fx-di2az). Status: stage 1 built (fx-nclrf); stage
2a built (fx-y64eb: `FieldRef.projection` is now `derive: [{ op }]`, `typeOf` in `model/quantity.ts`;
fx-hynys: `kind` is stored only on `named` refs, `kindOf` reads it, and a saved ref with a stored `kind`
elsewhere is refused); stage 2 built (fx-vtseo, see [Stage 2 as built](#stage-2-as-built)); stages 3 and 4 are
planned on the board (fx-zmegu, fx-o5zq0). Until a stage lands, the code and
[architecture.md](architecture.md#view-shape) describe what exists; this document describes the target and its
rules. It obeys the playground rule in [goals.md](goals.md): parts below exist because a picture, preset,
saved link or probe needs them.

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

## Model

A view shows a **subject**: the output picked under Show (today's Preview output). Its **Look** is a list of
**layers**, each a drawing kind with a **quantity**, plus **scales**, **effects** and **frame**. A quantity is
a source output plus a typed derive chain, written relative to the subject (portable) or absolute
(scene-specific). Threshold and Auto policy stay on the view, outside the Look, per scalar quantity.

| Concept     | Meaning                                                               | Owner                              | Saved in   |
| ----------- | --------------------------------------------------------------------- | ---------------------------------- | ---------- |
| `FieldRef`  | the only absolute reference: object, native output, `derive` chain    | `model/field-output.ts`            | references |
| Step        | a typed unary operator in a derive chain                              | `model/quantity.ts` (new)          | references |
| Type        | `scalar`, `angle`, `vector`, `complex`, computed from output + steps  | `model/quantity.ts`                | never      |
| QuantityRef | a layer's quantity: `{ from: 'view', derive? }` or a `FieldRef`       | `model/quantity.ts`                | Look       |
| Subject     | the view's main quantity, the base of view-relative refs              | `WorkspaceView.subject`            | view       |
| Policy      | threshold, value range (bounds, range mode, Auto), Breathe, ambiguity | `WorkspaceView.policies`           | view       |
| Layer       | a drawing kind with its quantity and settings                         | `Look.layers`                      | Look       |
| Scale       | colour mapping of one quantity: palette, colour range, boost          | `Look.scales`                      | Look       |
| Effects     | data-free post-processing: bloom, brightness                          | `Look.effects`                     | Look       |
| Frame       | grid upscale, markers, orbit paths, readout chip, legend              | `Look.frame`                       | Look       |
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
type QuantityRef = { from: 'view'; derive?: readonly Step[] } | FieldRef;

type Look = {
  layers: readonly Layer[]; // one per kind, canonical order (validation rules)
  scales?: readonly Scale[];
  effects?: {
    bloom?: { hidden?: true; line?; field?; threshold?; spread?; tint? };
    brightness?: { value?: number; at?: 'before' | 'after' };
  };
  frame?: { gridUpscale?; markers?: true; orbitPaths?: true; readout?: true; legend?: true };
};
// Switches: a layer or part draws when present and not hidden (see Switches below).
type Layer = { quantity?: QuantityRef; hidden?: true } & (
  | {
      kind: 'field';
      draw: 'palette' | 'cyclic' | 'threshold-fill' | 'source-colors' | 'wave-phase';
      cyclicWeight?: 'none' | 'weight';
      relief?: { hidden?: true; strength? };
      fadeUnresolved?;
      mixMode?;
    }
  | {
      kind: 'contours';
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
  Switches that are on by default today (the scene threshold line, markers, the readout, whose absence means
  on) are written explicitly by scenes and presets.
- **Resolution:** `resolve(view, q)` returns a `FieldRef`: a view-relative ref appends its steps to the
  subject's chain; an absolute ref is itself. Everything downstream (program requests, publication, policies,
  probes, legend) sees resolved refs keyed by `fieldRefKey`.
- **A layer that does not resolve or type-check** stays undrawn with a reason line and keeps its settings; it
  draws again on a scene where it resolves. This extends today's carried-Look rule (architecture.md, Scene
  load) and replaces the silent heatmap swap (`runtime/field-session.ts`, `sourceColors`/`wavePhase`).
- `contourMode` stays on the view: it is kept across scene loads and toggled by Add view, which a portable
  Look would change.

Consumer walks:

- **Wind tunnel (stage 3):** subject `lbm · velocity`; Field palette on
  `{ from: 'view', derive: [magnitude] }` (speed); Contours on the absolute `lbm` named output `pressure`
  (built in fx-04sz0); Ribbons on the subject; two scales (speed, pressure); the legend shows two bars. Today
  the LBM scenes open with ribbons plus a Vorticity view B; whether the wind Look replaces or joins that pair
  is the scene's curation at stage 3.
- **Quantum phase-density:** Field cyclic on `[phase]` weighted by density; today's binding `densityBounds`
  and `densityFit` become the phase scale's `weightBounds`/`weightFit`.
- **Slope direction:** Field cyclic on `[gradient, direction]`, weight from `cyclicIntensity`; Arrows on
  `[gradient]`, which is today's `look.gradient`.
- **Keep current look:** a preset Look holds only view-relative refs and moves to any scene; a custom Look's
  absolute refs show their reason where they do not resolve.

### Stage 2 as built

Where stage 2 (fx-vtseo) stops short of the target above; stage 3 lifts each.

- **View-relative quantities only.** A layer's quantity is `ViewQuantity` (`{ from: 'view', derive? }`,
  `looks.ts`); there are no absolute refs and no `resolve`, so every layer draws from the subject's one
  evaluation. `gradient` and `direction` are drawing steps (`DrawStep` in `model/quantity.ts`): a layer's
  quantity may hold them, a `FieldRef` may not, since only the display shaders derive them.
- **Types:** `model/quantity.ts` owns `typeAfter`, `accepts` and `reason` over the drawings table. Default
  readings (Q4) are refused, so a palette or contour drawing on a Flow or complex subject stays undrawn with
  its reason, as does any preset applied there (ruling fx-kld5j: no interim reading until stage 3). The reason
  names the fix in plain words ("Color heatmap needs a value at each point; this output is a Flow. Pick its
  speed, divergence or curl under Show, or Flow direction in Shading."); `reason` in `model/quantity.ts` owns
  the wording. **Behaviour change:** before stage 2 a Flow or complex view drew its cyclic colours whatever
  the Look, so a preset or Show pick never left it blank; now the scene's own Look (Scene recommended) draws
  it, and a scalar Look leaves the Field undrawn there. The chain rule is not enforced: the only chains
  written are the four the shaders derive. An angle subject drawn cyclic with no steps draws the heatmap with
  the twilight palette.
- **One palette per view:** the colour scale is the one written for the Field's quantity when the Field paints
  the palette, else the Contours' (`colorQuantity`); a cycle draws its own colours. The phase scale holds only
  `weightBounds`/`weightFit`.
- **Policies:** at most the subject's own; changing the subject drops it.
- **Session:** `passLook` (`looks.ts`) packs a view's Look into today's flat renderer input (`PassLook`) and
  replaces `drawnLook`'s overrides; Flow arrows and the phase-density bounds come from the Look. The renderer
  keeps its own type throws. Source colors and wave phase still fall back to the heatmap when the session
  cannot evaluate them (`runtime/field-session.ts`); their reason shows on the Shading option.
- **Legend:** `colorScaleKind` stays in `looks.ts` because it reads the Field layer and the packed drawing;
  the kind of a quantity type is `scaleKind` in `model/quantity.ts`. Relief likewise reads `accepts('relief')`
  through `reliefApplies` in `looks.ts`, which both `passLook` and the panel use.
- **Panel:** see [Look panel](#look-panel). The chips are read-only, so the pickers that need a reading write
  it themselves: Arrows on a scalar subject writes `[gradient]` when switched on, and the Shading pick of the
  cyclic drawing writes the subject's reading (a scalar `[gradient, direction]`, a Flow `[direction]`, a
  complex field `[phase]`). These are a person's picks, not default readings (Q4).
- **Scenes:** the one-particle double slit's view B (the hits) carries its own heatmap Look with `lookId`
  `custom`, since a carried `recommended` would be rebuilt to view A's phase Look on load.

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
  the output (`velocity-reading` today) followed by pointwise steps. `[gradient, divergence]` (a Laplacian)
  waits for a consumer. Gradient of an angle needs wrap-aware differencing and is refused.
- **Wave phase is a drawing, not a step:** it is the phase of the wave formulas, computed only in the analytic
  display code (`prepareWavePhaseDisplay`). No lattice, probe or contour consumer can read it.

Drawings by quantity type. "Default" means the drawing is offered and, when picked, stores that step
explicitly (Q4):

| Layer / drawing                         | scalar              | angle  | vector             | complex          |
| --------------------------------------- | ------------------- | ------ | ------------------ | ---------------- |
| Field palette                           | yes                 | —      | default: magnitude | default: density |
| Field cyclic (± weight)                 | —                   | yes    | default: direction | default: phase   |
| Field threshold fill                    | yes                 | —      | —                  | —                |
| Field source colors, wave phase         | if available        | —      | —                  | —                |
| Field relief (palette or source colors) | yes                 | —      | —                  | —                |
| Contours (threshold, levels, rings)     | yes                 | —      | default: magnitude | default: density |
| Arrows                                  | default: gradient   | —      | yes                | —                |
| Ribbons                                 | yes (climb or fall) | —      | yes (ride)         | —                |
| Caustics                                | yes                 | —      | —                  | —                |
| Analysis grid, points, values, critical | yes                 | —      | —                  | —                |
| Analysis phase singularities            | —                   | —      | —                  | yes              |
| Scale kind (legend)                     | range               | cyclic | —                  | —                |

- **One owner:** `model/quantity.ts` exports `typeOf`, `stepsFor`, `accepts` and `reason`. Panels, session and
  renderer import it. It replaces `acceptedShadings`/`shadingTypeReason` (stage 1), `colorScaleKind`,
  `particlesApply`, `causticsApply`, `reliefApplies`, `singularitiesApply` (all in `looks.ts`), the Look
  panel's `scalarDisabled` gating, the forced direction drawing in `drawnLook` (`runtime/field-session.ts`)
  and the renderer's throws for type mismatches (`runtime/field-webgpu-view.ts`).
- **Two named rules stay beside the table**, because they are not about type: availability (source colors and
  wave phase need analytic sources) and `coloredLevelsApply` (palette-coloured levels draw white where the
  Field layer paints the palette on the same resolved quantity, since they would match the colour beneath;
  today: on Color heatmap).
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
- **Stage 3, one evaluation per distinct quantity:** `planView` collects the visible layers' resolved
  quantities, deduplicated by `fieldRefKey`, and requests each; publication is already per (grid, output).
  `FieldViewRequest.output` becomes `quantities: FieldRef[]` with a per-layer index; `scalarPolicy` becomes
  per quantity.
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

### Measurement plan

All figures here are unverified estimates. Analytic scenes evaluate the program for up to 16 art samples per
pixel, so a second distinct per-pixel analytic quantity (slope contours over a value heatmap) roughly doubles
that cost; a grid output adds a few reconstruction fetches; derivative steps cost four reads per evaluation.
Before stage 3 is accepted, measure GPU time per view through `pnpm test:browser` and the existing timing
transport, and record the deltas on fx-zmegu: (a) wind tunnel, one quantity against speed plus pressure
contours plus ribbons; (b) droplets at 4×4 art samples, value heatmap against heatmap plus slope contours; (c)
four views.

## Look panel

The Look tab starts with the Look preset and Keep current look (moved from the Scene tab), then **Show** (the
subject picker, moved from the Field tab, which keeps policy and threshold). Below is the layer stack in
canonical order: each row has an on/off toggle, a quantity chip ("Velocity · speed ▾": Same as view, the steps
valid for the subject, then other outputs with their valid steps; read-only until stage 3) and its drawing
controls. Drawings of the wrong type show disabled with the fix as their reason, and picking the fix applies
it. A scale's controls sit in the first row using it; a second row with the same quantity ref says it shares
that scale. Effects and Frame follow as groups. The Layers tab folds into this stack. Multi-view edits keep
sending only changed settings to each selected view.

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

1. **Built (fx-nclrf, 57375f5).** Grid rows' vector `velocity` outputs offer `· speed`, `· divergence` and
   `· curl` through the existing projection union; the `velocity-reading` instruction differences grid samples
   at ±h, and its sign agrees with the LBM Vorticity output (browser-tested). The type check is only
   `acceptedShadings` in `looks.ts` (a Flow accepts direction); the six applicability functions and
   `drawnLook` still stand alone. Poisson's named vectors have no readings yet.
2. **Built (fx-vtseo; what it leaves for stage 3: [Stage 2 as built](#stage-2-as-built)).** `FieldRef` with
   `derive` (`kind` only on `named`); `model/quantity.ts` and the two tables replacing the functions listed
   under Types; `QuantityRef`, the layer list, `scales` with today's fields, Effects and Frame; `subject` and
   `policies`; scenes and presets rewritten; `validateWorkspaceLook` per layer; the Look panel's layer stack
   with read-only chips; the session packing the new Look into today's passes. Quantity editing, default
   readings and second evaluations wait for stage 3. Color heatmap on a Flow stays undrawn with its reason
   (`reason` in `model/quantity.ts`). Checks: every scene's opening picture unchanged (browser), Keep current
   look across a scalar and a Flow scene, gates green.
3. **fx-zmegu: per-layer quantities.** The multi-quantity renderer; editable chips (view-relative steps,
   absolute refs; Poisson's named vectors get their steps here, as any vector output does); default readings
   (Q4); per-quantity policies and Auto; shared scales with mapping (fx-1a4rl) and reverse (fx-ibb6r); the
   legend stack; the wind Look. Checks: wind tunnel shows speed colours, pressure levels and ribbons; two
   legend bars; pressure's Auto independent of speed's; the measurement plan recorded.
4. **fx-o5zq0: probes and readouts per quantity.** The point probe and cursor readout list every scalar
   quantity the view draws, deduplicated, with units; the line probe reads one quantity (Q5);
   `FieldProbeRequest.output` comes from the resolved quantity. Vector and complex quantities stay unprobed
   unless a step reduces them. The LBM drag and lift readout (fx-v4rt4) is a region sum with its own data
   path, shown here. Checks: the point probe on the wind tunnel reports speed and pressure matching published
   values; a line probe on pressure.

## Open decisions

To ask the user before the stage they block.

- **Q4 (blocks stage 3): a preset or drawing needs another type than the subject's.** Options: store the
  default reading explicitly on apply (Color heatmap on a Flow stores `[magnitude]` and shows "Velocity ·
  speed"; the preset's scale is written under the same stored ref); offer only valid drawings (most presets
  dead on Flows and quantum views); an implicit reading at render (rejected: hidden semantics, the user's own
  objection in fx-nclrf). Lean (your call: whether presets should work on every subject or the panel should
  refuse rather than add a step): stored explicitly, which keeps presets usable on every subject and the
  quantity visible.
- **Q5 (blocks stage 4): what the line probe reads.** (a) the first scalar quantity in canonical order with a
  picker; (b) always the subject; (c) every quantity on its own axis. Lean (your call: whether the line probe
  follows what is drawn or always the subject): (a). The point readout lists all in every option.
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
