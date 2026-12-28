import { sameCompositionValue, type ResolvedCompositionMotion } from '../composition';
import { isMotionRelease, motionSettingBounds } from '../field';
import {
  createLook,
  fitLook,
  layerOf,
  layerReason,
  lookPresets,
  passLook,
  patchLook,
  resolve,
  type Look,
  type LookReference,
  type OutputAvailable,
  type QuantityRef,
} from '../looks';
import { resolvedMotions } from '../runtime/spatial-state';
import handoff from './desktop-preset-catalogue.json' with { type: 'json' };
import { districtSceneId } from './district-scene';
import {
  fieldGroupMemberMotion,
  isVelocitySumMember,
  nativeSelection,
  type FieldGroupDefinition,
  type FieldObjectDefinition,
  type FieldDocument,
  drivingEmitters,
} from './field-document';
import type { FieldEditOperation } from './field-edits';
import { fieldRefKey, type FieldRef } from './field-output';
import { validateWorkspaceLook } from './field-workspace';
import { gravityBody, gravityOrbitPlan } from './gravity-orbit';
import {
  defaultGridDefinition,
  gasInflows,
  gridSolverRows,
  gridSolvers,
  validateGridDefinition,
} from './grid-field';
import { gridSetupChoices } from './grid-setup-preset';
import { kindOf } from './quantity';
import { waveOverviewGrid } from './wave-setup-preset';
import { labSetup } from './wind-lab';

export const desktopPresetFamilies = handoff.types;

export const scalarDialRoles = {
  threshold: '@view.policy.threshold',
  activity: '@group.memberMotion.settings.activity',
  levels: '@look.contours.levels.count',
} as const;

const memberModeRole = '@group.memberMotion.mode';
const cohesionRole = '@group.memberMotion.settings.cohesion';

export function scalarSetup(id: string, target: FieldGroupDefinition) {
  const preset = desktopPresetFamilies.scalar.setups.find((setup) => setup.id === id);
  if (!preset) {
    return;
  }
  const key = `scalar/${preset.id}`;
  const activity = preset.set[scalarDialRoles.activity];
  const cohesion = preset.set[cohesionRole];
  const mode = preset.set[memberModeRole] === 'drift' ? 'drift' : 'attract';
  const memberSettings = {
    ...(activity === undefined ? {} : { activity }),
    ...(cohesion === undefined ? {} : { cohesion }),
  };
  const operations: readonly FieldEditOperation[] = [
    { kind: 'patch-motion', targets: [target.id], patch: { memberMotion: { mode }, memberSettings } },
    { kind: 'set-setup-preset', target: target.id, preset: key },
  ];
  return { ...preset, key, mode, activity, cohesion, operations };
}

export function scalarSetupBaseline(target: FieldGroupDefinition, motion: ResolvedCompositionMotion) {
  const key = target.setupPresetId;
  const baseline = key?.startsWith('scalar/') ? scalarSetup(key.slice('scalar/'.length), target) : undefined;
  if (baseline) {
    const differences: string[] = [];
    if (baseline.mode !== motion.mode) {
      differences.push(`Member motion ${baseline.mode} → ${motion.mode}`);
    }
    if (baseline.activity !== undefined && baseline.activity !== motion.settings.activity) {
      differences.push(`Liveliness ${baseline.activity} → ${motion.settings.activity}`);
    }
    if (baseline.cohesion !== undefined && baseline.cohesion !== motion.settings.cohesion) {
      differences.push(`Cohesion ${baseline.cohesion} → ${motion.settings.cohesion}`);
    }
    return { ...baseline, differences, edited: differences.length > 0 };
  }
}

/** Plans are also checked in the edit queue, where the current mass, drag law and motion are authoritative. */
export function gravitySetupChoices(root: FieldGroupDefinition, selected: string) {
  const target = gravityBody(root, selected);
  if (!target) {
    return;
  }
  const { body, motion, parent } = target;
  const orbit = gravityOrbitPlan(root, selected);
  const choices = desktopPresetFamilies.gravity.setups.map((preset) => {
    const key = `gravity/${preset.id}`;
    const write = preset.set['@selection.initialVelocity'];
    const speed =
      write === "orbitVelocity('circular')"
        ? 'circular'
        : write === "orbitVelocity('escape')"
          ? 'escape'
          : undefined;
    const release = preset.set['@selection.release'];
    const reason = speed && 'reason' in orbit ? orbit.reason : undefined;
    const operations: FieldEditOperation[] = [];
    const differences: string[] = [];
    if (isMotionRelease(release)) {
      operations.push({ kind: 'set-gravity-release', target: body.id, release });
      if (motion.settings.release !== release) {
        differences.push(`Release ${release} → ${motion.settings.release}`);
      }
    }
    if (speed) {
      operations.push({ kind: 'set-gravity-orbit-speed', target: body.id, speed });
      if (
        !('reason' in orbit) &&
        Math.hypot(orbit[speed].x - body.initialVelocity.x, orbit[speed].y - body.initialVelocity.y) > 1e-10
      ) {
        differences.push('Initial velocity differs from the preset');
      }
    }
    operations.push({ kind: 'set-setup-preset', target: body.id, preset: key });
    return { ...preset, key, reason, differences, edited: differences.length > 0, operations };
  });
  return {
    target: body,
    group: parent.group,
    choices,
    setup: choices.find(({ key }) => key === body.setupPresetId),
  };
}

/** Resolve the existing Looks referenced by the scalar Show picker. */
export function scalarShowLook(id: string, reference: LookReference, sceneId?: string) {
  const preset = desktopPresetFamilies.scalar.views.find((view) => view.id === id);
  if (!preset) {
    return;
  }
  let look = createLook(preset.existing, reference);
  if (sceneId === 'droplets' && preset.id === 'glow') {
    look = patchLook(look, {
      layers: {
        contours: { threshold: { color: '#fff8ee' }, levels: { style: 'ink', colored: false, glow: 0 } },
      },
      effects: { bloom: { field: 0, line: 0.45 } },
      frame: { objects: undefined, legend: true },
    });
  }
  return { ...preset, key: `scalar/${preset.id}`, look };
}

export type DesktopShowPreset = Readonly<{
  id: string;
  key: string;
  label: string;
  hint?: string;
  look: Look;
  lookId: string;
  /** This view is the look its scene opens in. */
  opening?: true;
}>;

/** The View preset identity of a scene in the look it opens in. */
/** What the opening view of a scene is called where none of its other views is like it. */
const movingWave = {
  label: 'Moving wave',
  hint: 'Bright where the particle is likely to be. Places of the same colour swing in step.',
};
const upAndDown = { label: 'Up and down', hint: 'Amber atoms point up, blue ones down.' };
const openingViews: Readonly<Record<string, Readonly<{ label: string; hint?: string }> | undefined>> = {
  ...Object.fromEntries(
    [
      ['kaleido-droplets', 'Mirrored drops'],
      ['nucleus', 'Atom'],
      ['cluster', 'Drops'],
      ['ring', 'Rings'],
      ['noise', 'Hills'],
      ['signed-noise', 'Warm and cool'],
      ['signed-terrain', 'Land and water'],
      ['holes', 'Holes'],
      ['random', 'Blobs'],
      ['vortex', 'Circling drops'],
      ['whirlpool', 'Spiral'],
      ['flow-garden', 'Shapes'],
      ['field-lines', 'Magnet and wires'],
      ['dipole', 'Charges'],
      ['moving-dipole', 'Charges'],
      ['quadrupole', 'Charges'],
      ['charge-dance', 'Charges'],
      ['charge-merging', 'Charges'],
      ['contour-lab', 'Grid and values'],
      ['cyclotron', 'Charges and paths'],
      ['exb-drift', 'Charges and paths'],
      ['orbital-signed', 'Electron cloud'],
      ['orbital-4d', 'Electron cloud'],
      ['orbital-4s', 'Electron cloud'],
      ['optical-vortices', 'Whirls'],
      ['shape-depth', 'Shapes'],
      ['shape-lens-crescent', 'Moon'],
      ['shape-jelly', 'Jelly'],
      ['shape-liquid-drops', 'Drops'],
      ['grid-fluid-room', 'Room'],
      ['grid-fluid-campfire', 'Campfire'],
      ['grid-fluid-heater', 'Warm air'],
      ['grid-fluid-splitter', 'Smoke'],
      ['grid-heat-insulator', 'Heat and walls'],
      ['grid-heat-contact', 'Hot and cold blocks'],
      ['grid-heat-thermal-cloak', 'Plate and boxes'],
      ['grid-barkley-spiral', 'Waves'],
      ['grid-gray-scott-coral', 'Coral'],
      ['grid-smoothlife-blobs', 'Blobs'],
      ['grid-oil-and-water', 'Mixture'],
      ['grid-lenia-gliders', 'Creatures'],
      ['grid-lenia-colony', 'Creatures'],
      ['grid-lbm-wind-tunnel', 'Test section'],
      ['grid-lbm-karman', 'Wind and forces'],
      ['grid-lbm-car', 'Test section'],
      ['grid-lbm-spinning-ball', 'Wind and forces'],
      ['grid-gas-box', 'Atoms'],
      ['grid-gas-dynamics-sod', 'Tube and curves'],
      ['grid-gas-sonic-boom', 'Sky and land'],
      ['grid-growth-lightning', 'Storm'],
      ['grid-gas-shock-bubble', 'Tube and bubbles'],
      ['grid-gas-blast-wave', 'Blast'],
      ['grid-elastic-earthquake', 'Town'],
      ['grid-elastic-earth', 'Cut-open Earth'],
      ['grid-elastic-conversion', 'Layers'],
      ['caustics-pool', 'Pool'],
      ['caustics-lens', 'Light on the floor'],
    ].map(([id, label]) => [id, { label }]),
  ),
  [districtSceneId]: { label: 'Town', hint: 'The town and its damage.' },
  'field-lines': {
    label: 'Lines and colors',
    hint: 'The lines run along the magnetic field. It is strong where they crowd.',
  },
  'charge-dance': { label: 'Charges and border', hint: 'The line is the border between plus and minus.' },
  cyclotron: { label: 'Charges and paths', hint: 'Orange is around a plus, blue around a minus.' },
  'exb-drift': { label: 'Charges and paths', hint: 'Orange is around a plus, blue around a minus.' },
  'gravity-rutherford': {
    label: 'Beam',
    hint: 'The beam and how the nucleus bends it. Bright is where it pushes.',
  },
  'gravity-solar-system': { label: 'Planets', hint: 'The planets and the paths they set out on.' },
  'gravity-two-galaxies': { label: 'Stars', hint: 'Every streak is a star that both galaxies pull.' },
  'gravity-figure-eight': { label: 'Stars and trails', hint: 'The three stars and the path they share.' },
  'gravity-sandbox': {
    label: 'Star and dust',
    hint: 'The dust falls round the star. Blue is where it pulls.',
  },
  'gravity-slingshot': { label: 'Flight', hint: 'The probe, the planet and the path between them.' },
  'gravity-lagrange': {
    label: 'Balance',
    hint: 'The five places that turn with the planet, and what is put there.',
  },
  'gravity-tidal-breakup': { label: 'Moon', hint: 'The planet and the pieces of its moon.' },
  'quantum-tunnel': movingWave,
  'quantum-double-slit': movingWave,
  'quantum-hits': movingWave,
  'quantum-flux-slit': movingWave,
  'quantum-scars': movingWave,
  'spin-curie': upAndDown,
  'spin-hysteresis': upAndDown,
  ...Object.fromEntries(
    [
      'grid-prism-gap-narrow',
      'grid-prism-gap-wide',
      'grid-photonic-crystal-pass',
      'grid-photonic-crystal-stop',
      'grid-photonic-crystal-bend',
      'grid-optical-half-adder',
      'grid-optical-two-bit-adder',
      'grid-directional-coupler',
      'grid-mach-zehnder',
      'grid-mach-zehnder-phase-switch',
    ].map((id) => [
      id,
      { label: 'Light', hint: 'Bright lines are the crests of the light. Dark is no light.' },
    ]),
  ),
  ...Object.fromEntries(
    ['grid-optical-ring-drop', 'grid-optical-ring-through'].map((id) => [
      id,
      { label: 'Light', hint: 'Bright is strong light. Dark is no light.' },
    ]),
  ),
  ...Object.fromEntries(
    ['wave-pulses', 'wave-two-slits', 'wave-grating'].map((id) => [
      id,
      { label: 'Glowing crests', hint: 'Bright is a crest. Dark is a trough or still water.' },
    ]),
  ),
  'wave-doppler': {
    label: 'Waves with height lines',
    hint: 'Orange is up, blue is down. A line joins places of one height.',
  },
};
/** Views that mean nothing on a scene, by their keys. */
const plainScalarViews = ['scalar/glow', 'scalar/map', 'scalar/inside', 'scalar/study'];
const droppedViews: Readonly<Record<string, readonly string[] | undefined>> = {
  'orbital-bonding': plainScalarViews,
  'orbital-antibonding': plainScalarViews,
  'orbital-signed': plainScalarViews,
  'orbital-4d': plainScalarViews,
  'orbital-4s': plainScalarViews,
  'caustics-lens': plainScalarViews,
  'signed-terrain': ['signed/field-lines', 'signed/potential'],
  'caustics-pool': ['waves/signal', 'waves/rhythm'],
  'shape-liquid-drops': ['gravity/well', 'gravity/fall', 'gravity/orbits'],
};
export const openingPresetId = 'look/recommended';

/** Global presets share the stored View preset identity, including after edits set lookId to custom. */
export function globalLookPreset(
  key: string | undefined,
  reference: LookReference,
): DesktopShowPreset | undefined {
  const preset = lookPresets.find(({ id }) => key === `look/${id}`);
  if (preset) {
    return {
      key: `look/${preset.id}`,
      id: preset.id,
      label: preset.name,
      lookId: preset.id,
      look: createLook(preset.id, reference),
    };
  }
}

type ShowContext = Readonly<{
  root: FieldGroupDefinition;
  subject: FieldRef;
  object: FieldObjectDefinition;
  available: OutputAvailable;
  reference: LookReference;
  sceneId?: string;
}>;

type ShowFamily = keyof typeof desktopPresetFamilies;
const showFamilies = Object.keys(desktopPresetFamilies) as ShowFamily[];
type ShowTemplate = Extract<
  (typeof desktopPresetFamilies)[ShowFamily]['views'][number],
  { look: unknown }
>['look'];
type ShowRow = Readonly<{
  id: string;
  label: string;
  hint?: string;
  for?: string;
  existing?: string;
  look?: ShowTemplate;
}>;
/**
 * The heat flow that ribbons follow at 0.7 of their full pace, as a share of the scene's coldest to hottest color, in world
 * units per second: the heat scenes carry from a tenth of it to ten times as much.
 */
const middlingHeatFlow = 0.02;
type InletLine = NonNullable<Extract<Look['layers'][number], { kind: 'ribbons' }>['line']>;

/** The gases that fields/field-air.wgsl draws. */
const gasPictures: readonly FieldObjectDefinition['appearance'][] = [
  'blast-field',
  'district',
  'glass-tube',
  'flight',
  'boom-field',
  'shock-tube-window',
];

/** Whether the scene draws its own bodies, which then stay in place of plain markers. */
const hasSkin = (node: FieldObjectDefinition): boolean =>
  node.appearance !== undefined || (node.kind === 'group' && node.children.some(hasSkin));

function lowerShowTemplate(
  template: ShowTemplate,
  reference: LookReference,
  inlet?: InletLine,
  drawsBodies = false,
) {
  const layers: { layer: Look['layers'][number]; optional?: boolean }[] = [];
  for (const row of template.layers) {
    const { optional, ...raw } = row as typeof row & { optional?: boolean };
    if ('line' in raw && raw.line === '@inlet-line' && !inlet) {
      return;
    }
    let layer: Look['layers'][number] = raw as Look['layers'][number];
    if ('line' in raw && raw.line === '@inlet-line') {
      layer = { ...raw, line: inlet } as Look['layers'][number];
    } else if (layer.kind === 'contours' && layer.levels?.count === 0) {
      const { count: _hiddenCount, ...levels } = layer.levels;
      layer = { ...layer, levels: { ...levels, hidden: true } };
    }
    if ('strength' in raw && raw.strength === '@scene.heat') {
      const { min, max } = reference.bounds;
      layer = {
        ...raw,
        strength: 1 / (middlingHeatFlow * (max - min)),
      } as Look['layers'][number];
    }
    if (layer.kind === 'arrows' && layer.color && /^#[\da-f]{3}$/i.test(layer.color)) {
      layer = { ...layer, color: layer.color.replace(/[^#]/g, (digit) => digit.repeat(2)) };
    }
    layers.push({ layer, optional });
  }
  const span = Math.max(Math.abs(reference.bounds.min), Math.abs(reference.bounds.max));
  const scales = ('scales' in template ? template.scales : undefined)?.map((scale) =>
    !('fixedBounds' in scale) || typeof scale.fixedBounds !== 'string'
      ? scale
      : {
          ...scale,
          fixedBounds:
            scale.fixedBounds === '@scene.bounds.symmetric'
              ? { min: -span, max: span }
              : { ...reference.bounds },
        },
  );
  const {
    markers,
    readout = true,
    ...frame
  }: { markers?: boolean; readout?: boolean } & object = ('frame' in template ? template.frame : undefined) ??
  {};
  const look = {
    ...template,
    layers: layers.map(({ layer }) => layer),
    ...(scales && { scales }),
    frame: {
      objects: markers && !drawsBodies ? 'markers' : reference.look.frame?.objects,
      legend: true,
      ...(readout && { readout }),
      ...frame,
    },
  } as Look;
  return { look, layers };
}

/** Grid templates use the solver's native chart, even on a pane inspecting another output. */
function gridTemplateQuantity(quantity: QuantityRef, native: FieldRef): QuantityRef | undefined {
  if (!('from' in quantity) || quantity.from !== 'view') {
    return quantity;
  }
  const resolved = resolve(native, quantity);
  if (resolved?.type === undefined || resolved.draw.length) {
    return;
  }
  const { object: _object, ...selection } = resolved.ref;
  return { from: 'subject-object', ...selection };
}

/** Resolve sibling and authored geometry references before making a preset available. */
function familyShows(family: ShowFamily, context: ShowContext, match?: string): readonly DesktopShowPreset[] {
  const { subject, object, available, reference, sceneId } = context;
  const native = object.kind === 'grid' ? { ...nativeSelection(object), object: object.id } : undefined;
  const useSibling = native && fieldRefKey(native) !== fieldRefKey(subject);
  const inlet =
    sceneId === 'grid-lbm-car' && object.id === 'grid-lbm-car-grid'
      ? layerOf(reference.look, 'ribbons')?.line
      : family === 'gas-dynamics' &&
          object.kind === 'grid' &&
          kindOf(subject) === 'vector' &&
          gasInflows(object.grid)
        ? '@gas.inlet'
        : undefined;
  const presets: readonly ShowRow[] = desktopPresetFamilies[family].views;
  return presets.flatMap((preset) => {
    if (preset.for !== undefined && preset.for !== match) {
      return [];
    }
    // Soil is drawn in its own colours, which a heat camera would not see.
    if (
      preset.id === 'heat' &&
      object.kind === 'grid' &&
      object.grid.solver === 'city' &&
      object.grid.params.ground
    ) {
      return [];
    }
    // Plain blocks of rock have no picture of their own to show their forces in.
    if (
      preset.id === 'forces' &&
      object.kind === 'grid' &&
      object.grid.solver === 'elastic' &&
      !object.grid.params.ground
    ) {
      return [];
    }
    if (preset.existing !== undefined) {
      const existing = preset.existing;
      let look: Look;
      if (existing === 'phase-amplitude') {
        if (kindOf(subject) !== 'complex') {
          return [];
        }
        const phase: QuantityRef = { from: 'view', derive: [{ op: 'phase' }] };
        look = {
          layers: [{ kind: 'field', draw: 'cyclic', quantity: phase }],
          scales: [{ quantity: phase, palette: 'twilight' }],
          frame: { legend: true, readout: true },
        };
      } else if (existing === 'wave-phase' && family === 'complex') {
        // The renderer's Wave phase drawing needs scalar wave diagnostics, which orbitals lack.
        return [];
      } else {
        look = fitLook(createLook(existing, reference), subject);
      }
      const { id, label, hint } = preset;
      return [{ id, label, hint, key: `${family}/${id}`, look, lookId: existing }];
    }
    if (family === 'patterns' && preset.id === 'spiral-tips') {
      // Barkley publishes no inhibitor output for an intersection of the two field levels.
      return [];
    }
    if (family === 'water' && preset.id === 'pool' && object.kind === 'grid' && object.grid.inputs.ground) {
      // Caustics fall on a flat pale floor; a sea scene has its own bed.
      return [];
    }
    if (!preset.look) {
      return [];
    }
    // A gas with a picture of its own shows there how it pushes and pulls: the field's colours know no pressure at rest.
    const pushes =
      family === 'gas-dynamics' &&
      preset.id === 'pressure' &&
      reference.look.frame?.objects === 'skins' &&
      gasPictures.includes(object.appearance);
    // So does the wind tunnel's test section.
    const inLab =
      family === 'flows' &&
      preset.id === 'pressure' &&
      reference.look.frame?.objects === 'skins' &&
      object.kind === 'grid' &&
      labSetup(object.grid) !== undefined;
    const template: ShowTemplate =
      pushes || inLab ? { layers: [], frame: { skinView: 'pressure', readout: false } } : preset.look;
    const lowered = lowerShowTemplate(template, reference, inlet, hasSkin(object));
    if (!lowered) {
      return [];
    }
    const layers: Look['layers'][number][] = [];
    for (const { layer: rawLayer, optional } of lowered.layers) {
      let layer = rawLayer;
      if (useSibling && rawLayer.kind !== 'trails' && rawLayer.quantity) {
        const quantity = gridTemplateQuantity(rawLayer.quantity, native);
        if (!quantity) {
          if (optional) {
            continue;
          }
          return [];
        }
        layer = { ...rawLayer, quantity };
      }
      if (layerReason(layer, subject, available)) {
        if (optional) {
          continue;
        }
        return [];
      }
      layers.push(layer);
    }
    const scales = useSibling
      ? lowered.look.scales?.flatMap((scale) => {
          const quantity = gridTemplateQuantity(scale.quantity, native);
          return quantity ? [{ ...scale, quantity }] : [];
        })
      : lowered.look.scales;
    let look: Look = { ...lowered.look, layers, ...(scales && { scales }) };
    if (family === 'patterns' && preset.id === 'fronts') {
      // Black the fill without multiplying the contour and its bloom by zero.
      look = patchLook(look, { layers: { field: { hidden: true } }, effects: { brightness: null } });
    } else if (family === 'complex' && preset.id === 'nodes') {
      look = patchLook(look, { layers: { contours: { at: 0 } } });
    }
    return [
      {
        id: preset.id,
        label: preset.label,
        hint: pushes
          ? 'Orange air pushes, blue air pulls, dark air is at rest.'
          : inLab
            ? 'Blue air pulls, red air pushes. A line at every tenth of the oncoming pressure.'
            : preset.hint,
        key: `${family}/${preset.id}`,
        look,
        lookId: 'custom',
      },
    ];
  });
}

function waveInput(object: FieldObjectDefinition): boolean {
  if (!object.enabled) {
    return false;
  }
  if (object.kind === 'complex-field') {
    return object.producer.kind === 'emitter' || object.producer.kind === 'complex-wave';
  }
  if (object.kind === 'field') {
    return (
      object.producer.kind === 'influence' &&
      ['wave', 'radialWave', 'reverseWave', 'verticalWave'].includes(object.producer.formula)
    );
  }
  return object.kind === 'group' && object.children.some(waveInput);
}

type SignedSource = 'source:wire' | 'source:dipole' | 'source:signed-charge';

function chargeOf(object: FieldObjectDefinition) {
  return object.enabled &&
    object.kind === 'field' &&
    object.producer.kind === 'influence' &&
    (object.producer.formula === 'blob' || object.producer.formula === 'charge')
    ? object.gain
    : 0;
}

function hasOppositeCharge(group: FieldGroupDefinition, id: string): boolean {
  if (!group.enabled) {
    return false;
  }
  if (group.children.some((child) => child.id === id)) {
    return (
      group.aggregate?.kind === 'scalar' &&
      group.aggregate.method === 'sum' &&
      group.children.some((child) => chargeOf(child) < 0)
    );
  }
  return group.children.some((child) => child.kind === 'group' && hasOppositeCharge(child, id));
}

function signedInput(object: FieldObjectDefinition): SignedSource | undefined {
  if (!object.enabled) {
    return;
  }
  if (object.kind === 'field' && object.producer.kind === 'influence') {
    const { formula } = object.producer;
    if (formula === 'wire' || formula === 'dipole') {
      return `source:${formula}`;
    }
    if (chargeOf(object) < 0) {
      return 'source:signed-charge';
    }
  } else if (object.kind === 'group') {
    for (const child of object.children) {
      const signed = signedInput(child);
      if (signed) {
        return signed;
      }
    }
  }
}

function subjectMatch(root: FieldGroupDefinition, object: FieldObjectDefinition): string | undefined {
  if (object.kind === 'grid') {
    return `grid:${object.grid.solver}`;
  }
  if (waveInput(object)) {
    return 'ideal-wave';
  }
  if (object.kind === 'complex-field' && object.producer.kind === 'orbital') {
    return 'orbital';
  }
  if (object.kind === 'group' && object.aggregate?.kind === 'coherent-amplitude') {
    return 'group:amplitude-sum';
  }
  if (object.kind === 'field' && object.producer.kind === 'influence' && object.producer.formula === 'well') {
    return 'source:mass-well';
  }
  const motion =
    object.kind === 'group'
      ? fieldGroupMemberMotion(root, object.id)?.mode
      : resolvedMotions(root).get(object.id)?.mode;
  if (motion === 'gravity' || motion === 'coulomb') {
    return `motion:${motion}`;
  }
  if (chargeOf(object) > 0 && hasOppositeCharge(root, object.id)) {
    return 'source:signed-charge';
  }
  return signedInput(object) ?? (isVelocitySumMember(object) ? 'flow-field' : undefined);
}

/** Scalar Setup owns the subject group's member settings. A single field has no member settings of its own. */
export function scalarSetupTarget(root: FieldGroupDefinition, object: FieldObjectDefinition | undefined) {
  return object?.enabled &&
    object.kind === 'group' &&
    object.aggregate?.kind === 'scalar' &&
    !subjectMatch(root, object)
    ? object
    : undefined;
}

/** Air that rises by its warmth also bends light. */
function schlierenShow({ object, reference }: ShowContext): readonly DesktopShowPreset[] {
  if (object.kind !== 'grid' || object.grid.solver !== 'fluid' || object.grid.params.buoyancy === 0) {
    return [];
  }
  return [
    {
      id: 'schlieren',
      key: 'flows/schlieren',
      label: 'Schlieren',
      hint: 'Light and shadow where warm air bends the light.',
      look: patchLook(reference.look, {
        // The air's value has no unit here.
        frame: { readout: undefined },
        layers: {
          field: {
            draw: 'schlieren',
            hidden: undefined,
            quantity: { from: 'subject-object', output: 'value' },
            relief: undefined,
            // A value of 1 is 14 °C there, a real strength of 0.047; a little more makes it show.
            schlieren: object.appearance === 'furnished-room' ? { strength: 0.075 } : {},
          },
          ribbons: null,
        },
        effects: { bloom: null },
      }),
      lookId: 'custom',
    },
  ];
}

/**
 * What a look draws, apart from its streaks and glow, the color bar, the readout and the settings of what it does not
 * draw.
 */
function pictureOf(look: Look, { root, object, subject, available }: ShowContext) {
  const {
    look: pass,
    quantities,
    phaseDensityBounds,
    ...rest
  } = passLook(fitLook(look, subject), subject, available);
  const { colorScale: _bar, fieldScale, lineScale, levelCount, coloredLevels, overlays, ...drawn } = pass;
  const { ribbons, field, lines, ...others } = quantities;
  const colored = pass.shading !== 'shadingNone',
    lined = pass.levels || overlays.contour;
  // White light, phase × density and the art shadings bring their own colors.
  const paletted =
    ['heatmap', 'solid', 'cyclic'].includes(pass.shading) &&
    !phaseDensityBounds &&
    !(object.kind === 'grid' && object.grid.solver === 'light' && field?.output === 'density');
  const streaks = {
    ribbons,
    ...Object.fromEntries(Object.entries(drawn).filter(([key]) => /^(ribbon|particles)/.test(key))),
  };
  return {
    colored,
    glows: pass.bloom,
    streaks: pass.particles && streaks,
    picture: {
      ...rest,
      ...others,
      ...Object.fromEntries(
        Object.entries(drawn).filter(([key]) => !(key in streaks) && !key.startsWith('bloom')),
      ),
      // Without skins, the marks of things are too faint to make another view.
      overlays: { ...overlays, readout: false, markers: hasSkin(root) && overlays.markers },
      schlieren: { ...drawn.schlieren },
      phaseDensityBounds: !rest.phaseDensityFit && phaseDensityBounds,
      field: colored && { field, fieldScale: paletted ? fieldScale : { ...fieldScale, palette: '' } },
      lines: lined && { lines, lineScale, levelCount, coloredLevels },
      trails: layerOf(look, 'trails'),
      skinView: look.frame?.skinView,
      // Markers stand in for skins, so they only differ where a body has one.
      objects: hasSkin(root) && look.frame?.objects,
    },
  };
}

/**
 * The views of a scene. The one that already shows what the scene opens in, or that without its streaks and glow, is
 * the opening look; where none does, the opening look comes first as a view of its own. So one view is always chosen at
 * the start and leads back to it.
 */
export function desktopShowPresets(context: ShowContext): readonly DesktopShowPreset[] {
  if (!context.available(context.subject)) {
    return [];
  }
  const shows = [...familyOrScalarShows(context), ...schlierenShow(context)],
    { sceneId, reference } = context;
  // Droplets opens in one of its views, not in the look of its scene.
  if (!shows.length || sceneId === undefined || sceneId === 'droplets') {
    return shows;
  }
  const { look } = reference,
    opened = pictureOf(look, context);
  const same = shows.find((show) => {
    const { picture, glows, streaks, colored } = pictureOf(show.look, context);
    return (
      sameCompositionValue(picture, opened.picture) &&
      (opened.glows || !glows) &&
      (sameCompositionValue(streaks, opened.streaks) || (colored && !streaks))
    );
  });
  const dropped = droppedViews[sceneId];
  const all: readonly DesktopShowPreset[] = same
    ? shows.map((show) => (show === same ? { ...show, look, lookId: 'recommended', opening: true } : show))
    : [
        {
          ...globalLookPreset(openingPresetId, reference)!,
          hint: 'The scene as it opens. Pick another to change the view.',
          ...openingViews[sceneId],
          opening: true,
        },
        ...shows,
      ];
  return all.filter(({ key, opening }) => opening || !dropped?.includes(key));
}
function familyOrScalarShows(context: ShowContext): readonly DesktopShowPreset[] {
  const { root, object, subject, reference, sceneId } = context;
  const match = subjectMatch(root, object);
  const family = showFamilies.find((id) => match && desktopPresetFamilies[id].matches.includes(match));
  if (family && family !== 'scalar') {
    const presets = familyShows(family, context, match);
    if (presets.length || kindOf(subject) !== 'scalar') {
      return presets;
    }
  }
  if (kindOf(subject) !== 'scalar') {
    return [];
  }
  return desktopPresetFamilies.scalar.views.flatMap(({ id }) => {
    // Sheets of samples and insides say nothing about a single charge.
    if (sceneId === 'gravity-rutherford' && id !== 'glow' && id !== 'heatmap') {
      return [];
    }
    const preset = scalarShowLook(id, reference, sceneId);
    return preset ? [{ ...preset, lookId: preset.existing }] : [];
  });
}

type CompareSide = Readonly<{ subject: FieldRef; preset: DesktopShowPreset }>;
export type DesktopComparePair = Readonly<{
  id: string;
  label: string;
  why: string;
  a: CompareSide;
  b: CompareSide;
}>;

export function desktopComparePairs(
  document: FieldDocument,
  first: ShowContext,
  second: ShowContext,
  objectById: (id: string) => FieldObjectDefinition | undefined,
): readonly DesktopComparePair[] {
  const showsA = desktopShowPresets(first);
  const showsB = first === second ? showsA : desktopShowPresets(second);
  return showFamilies.flatMap((family) =>
    desktopPresetFamilies[family].compare.flatMap((pair): DesktopComparePair[] => {
      if ('requires' in pair && pair.requires === 'emitter driving a wave grid') {
        if (!showsA.some(({ key }) => key === 'waves/waves')) {
          return [];
        }
        const grid = waveOverviewGrid(document, first.subject.object);
        const bound = grid?.grid.inputs.emitters?.object;
        const emitters =
          bound && drivingEmitters(document.root, bound).length ? objectById(bound) : undefined;
        if (!grid || !emitters) {
          return [];
        }
        const exact: ShowContext = {
          ...first,
          object: emitters,
          subject: {
            object: emitters.id,
            output: 'amplitude',
            derive: [{ op: 'signed-amplitude', referencePhase: 0 }],
          },
        };
        const sampled: ShowContext = {
          ...first,
          object: grid,
          subject: { object: grid.id, ...nativeSelection(grid) },
        };
        const showExact = desktopShowPresets(exact).find(({ key }) => key === `${family}/${pair.a}`);
        const showGrid = desktopShowPresets(sampled).find(({ key }) => key === `${family}/${pair.b}`);
        return showExact && showGrid
          ? [
              {
                id: `${family}/${pair.id}`,
                label: pair.label,
                why: pair.why,
                a: { subject: exact.subject, preset: showExact },
                b: { subject: sampled.subject, preset: showGrid },
              },
            ]
          : [];
      }
      const showA = showsA.find(({ key }) => key === `${family}/${pair.a}`);
      const showB = showsB.find(({ key }) => key === `${family}/${pair.b}`);
      return showA && showB
        ? [
            {
              id: `${family}/${pair.a}/${pair.b}`,
              label: pair.label,
              why: pair.why,
              a: { subject: first.subject, preset: showA },
              b: { subject: second.subject, preset: showB },
            },
          ]
        : [];
    }),
  );
}

type CatalogueRow = Readonly<{
  id: string;
  label: string;
  for?: string;
  default?: boolean;
}>;

function validateRows(family: string, section: string, rows: readonly CatalogueRow[]) {
  const ids = new Set<string>();
  const defaults = new Set<string | undefined>();
  for (const row of rows) {
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(row.id) || !row.label.trim() || ids.has(row.id)) {
      throw Error(`Invalid or repeated ${family} ${section} ID: ${row.id}`);
    }
    if (row.default && defaults.has(row.for)) {
      throw Error(`Repeated ${family} ${section} default for ${row.for ?? 'the family'}`);
    }
    ids.add(row.id);
    if (row.default) {
      defaults.add(row.for);
    }
  }
  return ids;
}

/** The normal app build rejects dangling handoff references before bundling the catalogue. */
export function validateDesktopPresetCatalogue() {
  for (const solver of gridSolvers) {
    for (const plan of gridSetupChoices(defaultGridDefinition(solver))) {
      if (plan.grid) {
        validateGridDefinition(plan.grid);
      }
    }
  }
  const reference: LookReference = { look: { layers: [] }, bounds: { min: -1, max: 1 } };
  for (const family of showFamilies) {
    for (const preset of desktopPresetFamilies[family].views) {
      if (!('look' in preset) || !preset.look) {
        continue;
      }
      try {
        const template = lowerShowTemplate(preset.look, reference, [
          [0, 0],
          [0, 1],
        ])!;
        validateWorkspaceLook(template.look);
      } catch (error) {
        throw Error(`Invalid Show template ${family}/${preset.id}`, { cause: error });
      }
    }
  }
  const scalar = desktopPresetFamilies.scalar;
  for (const { id, set } of scalar.setups) {
    const mode = set[memberModeRole];
    const setting = mode === 'drift' ? scalarDialRoles.activity : cohesionRole;
    const value = set[setting];
    const [, min, max] = motionSettingBounds.find(
      ([key]) => key === (mode === 'drift' ? 'activity' : 'cohesion'),
    )!;
    if (
      !['drift', 'attract'].includes(mode) ||
      Object.keys(set).length !== 2 ||
      value === undefined ||
      !Number.isFinite(value) ||
      value < min ||
      value > max
    ) {
      throw Error(`Scalar Setup ${id} has an invalid motion configuration`);
    }
  }
  const scalarRoles: ReadonlySet<string> = new Set(Object.values(scalarDialRoles));
  const dials = new Set(scalar.dials.map(({ role }) => role));
  if (
    dials.size !== scalar.dials.length ||
    dials.size !== scalarRoles.size ||
    [...dials].some((role) => !scalarRoles.has(role))
  ) {
    throw Error('Scalar Overview dials must name each supported role once');
  }
  const matches = new Set<string>();
  for (const [id, family] of Object.entries(desktopPresetFamilies)) {
    for (const match of family.matches) {
      if (matches.has(match)) {
        throw Error(`Desktop preset match ${match} is assigned to multiple families`);
      }
      matches.add(match);
    }
    if ('fallback' in family && !Object.hasOwn(desktopPresetFamilies, family.fallback)) {
      throw Error(`Desktop preset family ${id} has unknown fallback ${family.fallback}`);
    }
    const views = validateRows(id, 'Show', family.views);
    validateRows(id, 'Setup', family.setups);
    for (const row of [...family.views, ...family.setups, ...family.dials]) {
      if ('for' in row && row.for?.startsWith('grid:') && !family.matches.includes(row.for)) {
        throw Error(`Desktop preset ${id}/${row.label} names a grid outside its family: ${row.for}`);
      }
    }
    for (const view of family.views) {
      if ('existing' in view && !lookPresets.some((preset) => preset.id === view.existing)) {
        throw Error(`Desktop preset ${id}/${view.id} names unknown Look ${view.existing}`);
      }
    }
    for (const pair of family.compare) {
      if (!views.has(pair.a) || !views.has(pair.b)) {
        throw Error(`Desktop preset ${id} compares unknown Show choices: ${pair.a} and ${pair.b}`);
      }
    }
  }
  for (const solver of Object.keys(gridSolverRows)) {
    if (!matches.has(`grid:${solver}`)) {
      throw Error(`The desktop preset catalogue has no family for ${solver}`);
    }
  }
}
