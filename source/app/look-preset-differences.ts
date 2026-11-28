import { sameCompositionValue } from '../composition';
import {
  bloomSettings,
  layerKinds,
  layerNames,
  layerOf,
  levelDefaults,
  passScale,
  quantityKey,
  scaleOf,
  type Look,
  type QuantityRef,
} from '../looks';
import type { DesktopShowPreset } from '../model/desktop-preset-catalogue';
import type { WorkspaceView } from '../model/field-workspace';

export function appliedLookPreset(
  view: WorkspaceView,
  shows: readonly DesktopShowPreset[],
  globals: readonly DesktopShowPreset[],
) {
  return (
    shows.find(({ key }) => key === view.showPresetId) ?? globals.find(({ key }) => key === view.showPresetId)
  );
}

function changedSettings(before: unknown, after: unknown, path: string): string[] {
  if (sameCompositionValue(before, after)) {
    return [];
  }
  if (
    before &&
    after &&
    typeof before === 'object' &&
    typeof after === 'object' &&
    !Array.isArray(before) &&
    !Array.isArray(after)
  ) {
    const a = before as Record<string, unknown>;
    const b = after as Record<string, unknown>;
    return [...new Set([...Object.keys(a), ...Object.keys(b)])].flatMap((key) =>
      changedSettings(
        a[key],
        b[key],
        `${path} · ${key.replace(/[A-Z]/g, (part) => ` ${part.toLowerCase()}`)}`,
      ),
    );
  }
  if (
    Array.isArray(before) &&
    Array.isArray(after) &&
    [...before, ...after].every((value) => typeof value === 'number')
  ) {
    return [`${path} ${before.join('–')} → ${after.join('–')}`];
  }
  if (typeof before === 'object' || typeof after === 'object') {
    return [`${path} ${before === undefined ? 'added' : after === undefined ? 'removed' : 'changed'}`];
  }
  return [`${path} ${before ?? 'default'} → ${after ?? 'default'}`];
}

function layerSettings(look: Look, kind: (typeof layerKinds)[number]) {
  const layer = layerOf(look, kind);
  if (layer?.kind === 'contours' && layer.levels) {
    return { ...layer, levels: { ...levelDefaults, ...layer.levels } };
  }
  return layer;
}

function colorSettings(look: Look, quantity: QuantityRef) {
  const scale = scaleOf(look, quantity);
  return {
    ...passScale(look, quantity),
    weightBounds: scale?.weightBounds ?? [0, 1],
    weightFit: scale?.weightFit ?? true,
  };
}

function brightnessSettings(look: Look) {
  return {
    value: look.effects?.brightness?.value ?? bloomSettings.brightness.value,
    at: look.effects?.brightness?.at ?? 'after',
  };
}

export function lookDifferences(before: Look, after: Look): string[] {
  if (sameCompositionValue(before, after)) {
    return [];
  }
  const scaleQuantities = new Map(
    [...(before.scales ?? []), ...(after.scales ?? [])].map(({ quantity }) => [
      quantityKey(quantity),
      quantity,
    ]),
  );
  return [
    ...layerKinds.flatMap((kind) =>
      changedSettings(layerSettings(before, kind), layerSettings(after, kind), layerNames[kind]),
    ),
    ...[...scaleQuantities.values()].flatMap((quantity) =>
      changedSettings(colorSettings(before, quantity), colorSettings(after, quantity), 'Color scale'),
    ),
    ...changedSettings(brightnessSettings(before), brightnessSettings(after), 'Brightness'),
    ...changedSettings(before.effects?.bloom, after.effects?.bloom, 'Bloom'),
    ...changedSettings(before.frame, after.frame, 'Frame'),
  ];
}
