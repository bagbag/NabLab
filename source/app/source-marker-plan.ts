import { sourceColorHex } from '../colors';
import type { FieldDocument, FieldObjectDefinition } from '../model/field-document';
import { viewWorldToCss, type ViewPoint, type ViewTransform } from '../model/view-transform';
import { spatialWorldFrames, type SpatialRuntimeState } from '../runtime/spatial-state';
import type { SourceMarker } from './source-marker-overlay';

/** Parent owns active mode and layer visibility; geometry uses accepted runtime poses. */
export function planSourceMarkers(
  document: FieldDocument,
  state: SpatialRuntimeState,
  livingRootId: string,
  selection: readonly string[],
  view: ViewTransform,
): SourceMarker[] {
  const frames = spatialWorldFrames(document.root, state);
  const selected = new Set(selection);
  const markers: SourceMarker[] = [];
  let ordinal = 0;
  const visit = (node: FieldObjectDefinition, enabled: boolean, covered: boolean, living: boolean): void => {
    enabled = enabled && node.enabled;
    covered = covered || selected.has(node.id);
    living = living || node.id === livingRootId;
    if (node.kind === 'group') {
      node.children.forEach((child) => visit(child, enabled, covered, living));
    } else if (living) {
      // Disabled leaves retain their ordinal, matching legacy numbering and avoiding enable-toggle renumbering.
      ordinal++;
      if (enabled) {
        const frame = frames.get(node.id)!;
        markers.push({
          id: node.id,
          ...viewWorldToCss(view, { x: frame.x, y: frame.y }),
          color: sourceColorHex(node),
          selected: covered,
          label: String(ordinal),
        });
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
    cssPoint.x < view.origin * cssWidth ||
    cssPoint.x > (view.origin + view.span) * cssWidth ||
    cssPoint.y < view.origin * cssHeight ||
    cssPoint.y > (view.origin + view.span) * cssHeight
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
