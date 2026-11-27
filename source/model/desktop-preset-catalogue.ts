import type { ResolvedCompositionMotion } from '../composition';
import { motionSettingBounds } from '../field';
import { createLook, lookPresets, patchLook, type LookReference } from '../looks';
import handoff from './desktop-preset-catalogue.json' with { type: 'json' };
import type { FieldGroupDefinition } from './field-document';
import type { FieldEditOperation } from './field-edits';
import { gridSolverRows } from './grid-field';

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

export function scalarShowBaseline(key: string | undefined, reference: LookReference, sceneId: string) {
  return key?.startsWith('scalar/')
    ? scalarShowLook(key.slice('scalar/'.length), reference, sceneId)
    : undefined;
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
