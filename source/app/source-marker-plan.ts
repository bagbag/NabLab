import { sourceColorHex } from '../colors';
import { wallWobble } from '../field';
import type { FieldDocument, FieldObjectDefinition } from '../model/field-document';
import { viewWorldToCss, type ViewPoint, type ViewTransform } from '../model/view-transform';
import { enabledSourceLeaves, spatialWorldFrames, type SpatialRuntimeState } from '../runtime/spatial-state';
import type { SourceMarker } from './source-marker-overlay';

/** Source type mark drawn before a marker's number; charges and walls have none. */
const sourceGlyphs: Readonly<Record<string, string>> = {
  sink: '↓',
  vortex: '↻',
  noiseBlob: '~',
  wire: '⊙',
  dipole: '↔',
  well: '•',
  circle: '○',
  box: '□',
  capsule: '⬭',
};
const sourceFormula = (node: Exclude<FieldObjectDefinition, { kind: 'group' }>) =>
  node.kind === 'grid'
    ? undefined
    : node.producer.kind === 'influence'
      ? node.producer.formula
      : node.producer.kind === 'shape'
        ? node.producer.shape
        : undefined;

/**
 * The marked source types among the enabled Living leaves, as [type, mark] in mark-table order, for the marker key.
 * Same leaves as planSourceMarkers draws.
 */
export function sourceMarkTypes(
  document: FieldDocument,
  state: Pick<SpatialRuntimeState, 'poses'> | undefined,
  livingRootId: string,
): (readonly [type: string, glyph: string])[] {
  const enabled = new Set(enabledSourceLeaves(document.root, livingRootId, state).map(({ id }) => id));
  const present = new Set<string>();
  const visit = (node: FieldObjectDefinition): void => {
    if (node.kind === 'group') {
      node.children.forEach(visit);
    } else if (enabled.has(node.id)) {
      present.add(sourceFormula(node) ?? '');
    }
  };
  visit(document.root);
  return Object.entries(sourceGlyphs).filter(([type]) => present.has(type));
}

/** Parent owns active mode and layer visibility; geometry uses accepted runtime poses. */
export function planSourceMarkers(
  document: FieldDocument,
  state: SpatialRuntimeState,
  livingRootId: string,
  selection: readonly string[],
  view: ViewTransform,
  faint = false,
): SourceMarker[] {
  const frames = spatialWorldFrames(document.root, state);
  const selected = new Set(selection);
  const markers: SourceMarker[] = [];
  let ordinal = 0;
  const visit = (node: FieldObjectDefinition, enabled: boolean, covered: boolean, living: boolean): void => {
    // An object a merge removed is gone with its subtree until Reset, like a disabled one, ordinals kept.
    enabled = enabled && node.enabled && !state.poses[node.id]?.removed;
    covered = covered || selected.has(node.id);
    living = living || node.id === livingRootId;
    if (node.kind === 'group') {
      node.children.forEach((child) => visit(child, enabled, covered, living));
    } else if (living) {
      // Disabled leaves retain their ordinal, matching legacy numbering and avoiding enable-toggle renumbering.
      ordinal++;
      if (enabled) {
        const frame = frames.get(node.id)!;
        const formula = sourceFormula(node);
        const marker: SourceMarker = {
          id: node.id,
          ...viewWorldToCss(view, { x: frame.x, y: frame.y }),
          color: sourceColorHex(node),
          selected: covered,
          ...(faint ? { faint } : {}),
          label: String(ordinal),
          ...(formula && formula in sourceGlyphs ? { glyph: sourceGlyphs[formula] } : {}),
        };
        if (formula === 'wall') {
          // Same segment as the field: half-length 2.2 sizes, aimed by the frame plus the wobble.
          const angle = frame.rotation + wallWobble(state.time),
            reach = 2.2 * frame.size;
          const end = (sign: number) =>
            viewWorldToCss(view, {
              x: frame.x + sign * reach * Math.cos(angle),
              y: frame.y + sign * reach * Math.sin(angle),
            });
          markers.push({ ...marker, wall: [end(-1), end(1)] });
        } else {
          markers.push(marker);
        }
      }
    }
  };
  visit(document.root, true, false, false);
  return markers;
}

/** Hit the drawn marker layer in CSS pixels, independent of field strength, size and backing DPR. */
export function hitSourceMarker(
  markers: readonly SourceMarker[],
  view: ViewTransform,
  cssPoint: ViewPoint,
): string | undefined {
  const { cssWidth, cssHeight } = view.raster;
  if (
    !Number.isFinite(cssPoint.x) ||
    !Number.isFinite(cssPoint.y) ||
    cssPoint.x < 0 ||
    cssPoint.x > cssWidth ||
    cssPoint.y < 0 ||
    cssPoint.y > cssHeight
  ) {
    return undefined;
  }
  let nearest: string | undefined,
    distanceSquared = 14 * 14;
  for (const marker of markers) {
    const distance = (marker.x - cssPoint.x) ** 2 + (marker.y - cssPoint.y) ** 2;
    if (distance <= distanceSquared) {
      nearest = marker.id;
      distanceSquared = distance;
    }
  }
  return nearest;
}

/**
 * What a canvas press on `leafId` does under the climb rule (docs/architecture.md, canvas editing). The chain runs from
 * the piece up through its groups, stopping below the living root. `covered`: the selection already holds one of them,
 * so a press keeps it and a click selects `next`, the next group out, or the piece again past the outermost group.
 * Otherwise a press selects the piece.
 */
export function climbSelection(
  document: FieldDocument,
  livingRootId: string,
  leafId: string,
  selection: readonly string[],
): { covered: boolean; next: string } {
  const living = document.root.children.find(({ id }) => id === livingRootId);
  const path = (node: FieldObjectDefinition): string[] | undefined => {
    if (node.id === leafId) {
      return [node.id];
    }
    if (node.kind === 'group') {
      for (const child of node.children) {
        const found = path(child);
        if (found) {
          return [...found, node.id];
        }
      }
    }
    return undefined;
  };
  const below = (living && path(living)?.slice(0, -1)) ?? [];
  const chain = below.length ? below : [leafId];
  const held = chain.findIndex((id) => selection.includes(id));
  return held < 0 ? { covered: false, next: leafId } : { covered: true, next: chain[held + 1] ?? chain[0] };
}
