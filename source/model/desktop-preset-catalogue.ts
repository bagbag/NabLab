import { createLook, lookPresets, type LookReference } from '../looks';
import handoff from './desktop-preset-catalogue.json' with { type: 'json' };
import { gridSolverRows } from './grid-field';

export const desktopPresetFamilies = handoff.types;

/** Resolve the existing Looks referenced by the scalar Show picker. */
export function scalarShowLook(id: string, reference: LookReference) {
  const preset = desktopPresetFamilies.scalar.views.find((view) => view.id === id);
  return preset && { ...preset, key: `scalar/${preset.id}`, look: createLook(preset.existing, reference) };
}

export function scalarShowBaseline(key: string | undefined, reference: LookReference) {
  return key?.startsWith('scalar/') ? scalarShowLook(key.slice('scalar/'.length), reference) : undefined;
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
