import type { FieldGroupDefinition } from '../model/field-document';
import { tidalLimit, tidalSystem } from '../model/tide';
import { surfaceEllipse } from '../model/view-tilt';
import { viewWorldToCss, type ViewPoint, type ViewTransform } from '../model/view-transform';
import { drawnPoses, type SpatialRuntimeState } from '../runtime/spatial-state';

export type TideSkin = Readonly<{ planet: ViewPoint; limit: number; onSurface?: readonly ViewPoint[] }>;

/** The distance inside which the planet tears the moon apart, in CSS pixels. */
export function planTide(
  root: FieldGroupDefinition,
  state: SpatialRuntimeState,
  view: ViewTransform,
): TideSkin | undefined {
  const system = tidalSystem(root);
  if (!system) {
    return undefined;
  }
  const { x, y } = drawnPoses(state)[system.planet.id].frame,
    limit = tidalLimit(system.planet.gain),
    onSurface = surfaceEllipse(view, { x, y, rx: limit, ry: limit, rotation: 0 });
  return {
    planet: viewWorldToCss(view, { x, y }),
    limit: limit * view.pixelsPerWorld,
    ...(onSurface && { onSurface }),
  };
}

export function paintTide(
  context: CanvasRenderingContext2D,
  { planet: { x, y }, limit, onSurface }: TideSkin,
  view: ViewTransform,
): void {
  // Bigger on a big screen.
  const scale = Math.max(1, view.raster.cssHeight / 1000);
  context.save();
  context.beginPath();
  if (onSurface) {
    onSurface.forEach((at) => context.lineTo(at.x, at.y));
  } else {
    context.arc(x, y, limit, 0, 2 * Math.PI);
  }
  context.fillStyle = '#ff7a4a12';
  context.fill();
  context.lineWidth = 1.6 * scale;
  context.strokeStyle = '#ff9b6bb3';
  context.setLineDash([7 * scale, 7 * scale]);
  context.stroke();
  context.setLineDash([]);
  context.font = `600 ${14 * scale}px "IBM Plex Sans", system-ui`;
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  context.lineJoin = 'round';
  context.lineWidth = 4 * scale;
  context.strokeStyle = '#0b0f17d9';
  context.fillStyle = '#ffb08a';
  const text = 'inside this ring a moon is torn apart';
  const above = (onSurface ? Math.min(...onSurface.map((at) => at.y)) : y - limit) - 15 * scale;
  context.strokeText(text, x, above);
  context.fillText(text, x, above);
  context.restore();
}
