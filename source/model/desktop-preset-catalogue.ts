import type { ResolvedCompositionMotion } from '../composition';
import { motionSettingBounds } from '../field';
import {
  createLook,
  layerOf,
  layerReason,
  lookPresets,
  patchLook,
  type Look,
  type LookReference,
  type OutputAvailable,
} from '../looks';
import { resolvedMotions } from '../runtime/spatial-state';
import handoff from './desktop-preset-catalogue.json' with { type: 'json' };
import {
  fieldGroupMemberMotion,
  isVelocitySumMember,
  type FieldGroupDefinition,
  type FieldObjectDefinition,
} from './field-document';
import type { FieldEditOperation } from './field-edits';
import type { FieldRef } from './field-output';
import { validateWorkspaceLook } from './field-workspace';
import { gridSolverRows } from './grid-field';
import { kindOf } from './quantity';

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

/** Resolve the existing Looks referenced by the scalar Show picker. */
export function scalarShowLook(id: string, reference: LookReference, sceneId: string) {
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
}>;

type ShowContext = Readonly<{
  root: FieldGroupDefinition;
  subject: FieldRef;
  object: FieldObjectDefinition;
  available: OutputAvailable;
  reference: LookReference;
  sceneId?: string;
}>;

const templateFamilies = ['flows', 'water', 'heat', 'gravity', 'waves'] as const;
type TemplateFamily = (typeof templateFamilies)[number];
type ShowTemplate = (typeof desktopPresetFamilies)[TemplateFamily]['views'][number]['look'];
type InletLine = NonNullable<Extract<Look['layers'][number], { kind: 'ribbons' }>['line']>;

function lowerShowTemplate(template: ShowTemplate, reference: LookReference, inlet?: InletLine) {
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
    layers.push({ layer, optional });
  }
  const span = Math.max(Math.abs(reference.bounds.min), Math.abs(reference.bounds.max));
  const scales = template.scales?.map((scale) =>
    'fixedBounds' in scale && scale.fixedBounds === '@scene.bounds.symmetric'
      ? { ...scale, fixedBounds: { min: -span, max: span } }
      : scale,
  );
  const { markers, ...frame } = ('frame' in template ? template.frame : undefined) ?? {};
  const look = {
    ...template,
    layers: layers.map(({ layer }) => layer),
    ...(scales && { scales }),
    frame: {
      objects: markers ? 'markers' : reference.look.frame?.objects,
      legend: true,
      readout: true,
      ...frame,
    },
  } as Look;
  return { look, layers };
}

/** Resolve sibling and authored geometry references before making a preset available. */
function templateShows(
  family: TemplateFamily,
  { subject, object, available, reference, sceneId }: ShowContext,
): readonly DesktopShowPreset[] {
  const inlet =
    sceneId === 'grid-lbm-car' && object.id === 'grid-lbm-car-grid'
      ? layerOf(reference.look, 'ribbons')?.line
      : undefined;
  return desktopPresetFamilies[family].views.flatMap((preset) => {
    const lowered = lowerShowTemplate(preset.look, reference, inlet);
    if (!lowered) {
      return [];
    }
    const layers: Look['layers'][number][] = [];
    for (const { layer, optional } of lowered.layers) {
      if (layerReason(layer, subject, available)) {
        if (optional) {
          continue;
        }
        return [];
      }
      layers.push(layer);
    }
    const look = { ...lowered.look, layers };
    return [
      {
        id: preset.id,
        label: preset.label,
        hint: preset.hint,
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

function subjectMatch(root: FieldGroupDefinition, object: FieldObjectDefinition): string | undefined {
  if (object.kind === 'grid') {
    return `grid:${object.grid.solver}`;
  }
  if (isVelocitySumMember(object)) {
    return 'flow-field';
  }
  if (waveInput(object)) {
    return 'ideal-wave';
  }
  if (object.kind === 'group' && fieldGroupMemberMotion(root, object.id)?.mode === 'gravity') {
    return 'motion:gravity';
  }
  if (object.kind === 'field' && object.producer.kind === 'influence' && object.producer.formula === 'well') {
    return 'source:mass-well';
  }
  if (object.kind === 'field' && resolvedMotions(root).get(object.id)?.mode === 'gravity') {
    return 'motion:gravity';
  }
}

export function desktopShowPresets(context: ShowContext): readonly DesktopShowPreset[] {
  const { root, object, subject, reference, sceneId, available } = context;
  if (!available(subject)) {
    return [];
  }
  const match = subjectMatch(root, object);
  const family = templateFamilies.find((id) => match && desktopPresetFamilies[id].matches.includes(match));
  if (family) {
    return templateShows(family, context);
  }
  if (sceneId !== 'droplets' || kindOf(subject) !== 'scalar' || object.kind === 'grid') {
    return [];
  }
  return desktopPresetFamilies.scalar.views.flatMap(({ id }) => {
    const preset = scalarShowLook(id, reference, sceneId);
    return preset ? [{ ...preset, lookId: preset.existing }] : [];
  });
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
  const reference: LookReference = { look: { layers: [] }, bounds: { min: -1, max: 1 } };
  for (const family of templateFamilies) {
    for (const preset of desktopPresetFamilies[family].views) {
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
