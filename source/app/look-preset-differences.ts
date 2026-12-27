import { sameCompositionValue } from '../composition';
import {
  arrowDensitySettings,
  bloomSettings,
  bloomTintDefault,
  causticSettings,
  contourColorDefault,
  gridUpscales,
  layerKinds,
  layerNames,
  layerOf,
  levelDefaults,
  offsetRingSettings,
  passScale,
  quantityKey,
  ribbonColorDefault,
  ribbonMotionDefaults,
  ribbonSettings,
  scaleOf,
  trailSettings,
  type Look,
  type QuantityRef,
} from '../looks';
import { openingPresetId, type DesktopShowPreset } from '../model/desktop-preset-catalogue';
import type { FieldRef } from '../model/field-output';
import type { WorkspaceView } from '../model/field-workspace';
import { kindOf } from '../model/quantity';

export function appliedLookPreset(
  view: WorkspaceView,
  shows: readonly DesktopShowPreset[],
  globals: readonly DesktopShowPreset[],
) {
  const id = view.showPresetId;
  return (
    shows.find(({ key, opening }) => key === id || (opening && id === openingPresetId)) ??
    globals.find(({ key }) => key === id)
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

function defaultsOf(settings: Readonly<Record<string, Readonly<{ value: number }>>>) {
  return Object.fromEntries(Object.entries(settings).map(([key, { value }]) => [key, value]));
}

const ringDefaults = defaultsOf(offsetRingSettings);
const trailDefaults = defaultsOf(trailSettings);
const causticDefaults = defaultsOf(causticSettings);
const bloomDefaults = defaultsOf({
  line: bloomSettings.line,
  field: bloomSettings.field,
  threshold: bloomSettings.threshold,
  spread: bloomSettings.spread,
});
const ribbonDefaults = {
  ...defaultsOf({
    speed: ribbonSettings.speed,
    count: ribbonSettings.count,
    tail: ribbonSettings.tail,
    width: ribbonSettings.width,
    opacity: ribbonSettings.opacity,
    lifetime: ribbonSettings.lifetime,
    glow: ribbonSettings.glow,
    strength: ribbonSettings.strength,
  }),
  coloring: 'sign',
  color: ribbonColorDefault,
  start: 'random',
  point: ribbonSettings.point,
  line: ribbonSettings.line,
  birth: { kind: 'none' },
};

/** Compare authored tuning, including hidden layers, with only implicit defaults filled in. */
function layerSettings(look: Look, kind: (typeof layerKinds)[number], subject: FieldRef) {
  const layer = layerOf(look, kind);
  switch (layer?.kind) {
    case 'field':
      return {
        mixMode: 'weighted',
        fadeUnresolved: true,
        cyclicWeight: 'weight',
        ...layer,
        ...(layer.relief && { relief: { strength: bloomSettings.relief.value, ...layer.relief } }),
      };
    case 'contours':
      return {
        ...layer,
        ...(layer.threshold && { threshold: { color: contourColorDefault, ...layer.threshold } }),
        ...(layer.levels && {
          levels: { ...levelDefaults, glow: bloomSettings.rings.value, colored: true, ...layer.levels },
        }),
        ...(layer.rings && { rings: { ...ringDefaults, ...layer.rings } }),
      };
    case 'arrows':
      return { density: arrowDensitySettings.value, color: contourColorDefault, ...layer };
    case 'ribbons':
      return { ...ribbonDefaults, ...ribbonMotionDefaults(subject), ...layer };
    case 'trails':
      return { ...trailDefaults, ...layer };
    case 'caustics':
      return { ...causticDefaults, ...layer };
    default:
      return layer;
  }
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

function bloomSettingsFor(look: Look) {
  const bloom = look.effects?.bloom;
  return bloom && { ...bloomDefaults, tint: bloomTintDefault, ...bloom };
}

export function lookDifferences(
  before: Look,
  after: Look,
  beforeSubject: FieldRef,
  afterSubject = beforeSubject,
): string[] {
  if (kindOf(beforeSubject) === kindOf(afterSubject) && sameCompositionValue(before, after)) {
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
      changedSettings(
        layerSettings(before, kind, beforeSubject),
        layerSettings(after, kind, afterSubject),
        layerNames[kind],
      ),
    ),
    ...[...scaleQuantities.values()].flatMap((quantity) =>
      changedSettings(colorSettings(before, quantity), colorSettings(after, quantity), 'Color scale'),
    ),
    ...changedSettings(brightnessSettings(before), brightnessSettings(after), 'Brightness'),
    ...changedSettings(bloomSettingsFor(before), bloomSettingsFor(after), 'Bloom'),
    ...changedSettings(
      { gridUpscale: gridUpscales[0].id, ...before.frame },
      { gridUpscale: gridUpscales[0].id, ...after.frame },
      'Frame',
    ),
  ];
}
