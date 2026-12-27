import type { FieldGroupDefinition } from '../model/field-document';
import {
  lagrangeLimit,
  lagrangeNow,
  lagrangePoints,
  lagrangeSystem,
  starterColor,
  type LagrangePoint,
} from '../model/lagrange';
import { surfaceEllipse } from '../model/view-tilt';
import { viewWorldToCss, type ViewPoint, type ViewTransform } from '../model/view-transform';
import type { ObjectTrail } from '../runtime/object-trails';
import { drawnPoses, type SpatialRuntimeState } from '../runtime/spatial-state';

export type LagrangeSkin = Readonly<{
  sun: ViewPoint;
  planet: ViewPoint;
  middle: ViewPoint;
  /** The planet's round, where it does not lie flat on the window. */
  round?: readonly ViewPoint[];
  points: readonly LagrangePoint[];
  /** The planet is light enough for L4 and L5 to hold what is near them. */
  holds: boolean;
}>;

/** The marks of the five places, in CSS pixels; they turn with the planet. */
export function planLagrange(
  root: FieldGroupDefinition,
  state: SpatialRuntimeState,
  view: ViewTransform,
): LagrangeSkin | undefined {
  const system = lagrangeSystem(root);
  if (!system) {
    return undefined;
  }
  const { sun, planet, middle } = lagrangeNow(system, drawnPoses(state));
  const radius = Math.hypot(planet.x - middle.x, planet.y - middle.y),
    round = surfaceEllipse(view, { ...middle, rx: radius, ry: radius, rotation: 0 });
  return {
    ...(round && { round }),
    sun: viewWorldToCss(view, sun),
    planet: viewWorldToCss(view, planet),
    middle: viewWorldToCss(view, middle),
    points: lagrangePoints(sun, planet).map(({ name, ...at }) => ({ name, ...viewWorldToCss(view, at) })),
    holds: planet.mass / sun.mass < lagrangeLimit,
  };
}

/** Trails as the planet sees them: every past place turned on by what the pair has turned since. */
export function turnTrails(
  root: FieldGroupDefinition,
  state: SpatialRuntimeState,
  trails: readonly ObjectTrail[] | undefined,
): readonly ObjectTrail[] | undefined {
  const system = trails && lagrangeSystem(root);
  if (!system) {
    return trails;
  }
  const { middle, rate } = lagrangeNow(system, drawnPoses(state));
  return trails.map((trail) => ({
    ...trail,
    color: starterColor(system, trail.id) ?? trail.color,
    points: trail.points.map(({ time, x, y }) => {
      const angle = rate * (state.time - time),
        cos = Math.cos(angle),
        sin = Math.sin(angle),
        dx = x - middle.x,
        dy = y - middle.y;
      return { time, x: middle.x + dx * cos - dy * sin, y: middle.y + dx * sin + dy * cos };
    }),
  }));
}

export function paintLagrange(
  context: CanvasRenderingContext2D,
  { sun, planet, middle, round, points, holds }: LagrangeSkin,
  view: ViewTransform,
): void {
  // Bigger on a big screen.
  const scale = Math.max(1, view.raster.cssHeight / 1000);
  context.save();
  context.lineWidth = scale;
  context.strokeStyle = '#dfe9ee30';
  context.beginPath();
  if (round) {
    round.forEach(({ x, y }) => context.lineTo(x, y));
  } else {
    context.arc(middle.x, middle.y, Math.hypot(planet.x - middle.x, planet.y - middle.y), 0, 2 * Math.PI);
  }
  context.stroke();
  // L4 and L5 make equal triangles with the Sun and the planet.
  context.setLineDash([3 * scale, 6 * scale]);
  context.beginPath();
  context.moveTo(sun.x, sun.y);
  context.lineTo(planet.x, planet.y);
  for (const { name, x, y } of points) {
    if (name === 'L4' || name === 'L5') {
      context.moveTo(sun.x, sun.y);
      context.lineTo(x, y);
      context.lineTo(planet.x, planet.y);
    }
  }
  context.stroke();
  context.setLineDash([]);
  context.font = `600 ${15 * scale}px "IBM Plex Sans", system-ui`;
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  for (const { name, x, y } of points) {
    const color = holds && (name === 'L4' || name === 'L5') ? '#9df0a8' : '#ffc27d',
      ring = 11 * scale,
      out = Math.hypot(x - middle.x, y - middle.y);
    context.strokeStyle = color;
    context.lineWidth = 1.6 * scale;
    context.beginPath();
    context.arc(x, y, ring, 0, 2 * Math.PI);
    for (const [dx, dy] of [
      [1, 0],
      [0, 1],
      [-1, 0],
      [0, -1],
    ]) {
      context.moveTo(x + dx * ring, y + dy * ring);
      context.lineTo(x + dx * ring * 1.5, y + dy * ring * 1.5);
    }
    context.stroke();
    // L1's name goes towards the Sun, where the planet is not.
    const side = name === 'L1' ? -1 : 1,
      at = {
        x: x + (side * 31 * scale * (x - middle.x)) / out,
        y: y + (side * 31 * scale * (y - middle.y)) / out,
      };
    context.lineWidth = 4 * scale;
    context.lineJoin = 'round';
    context.strokeStyle = '#0b0f17d9';
    context.strokeText(name, at.x, at.y);
    context.fillStyle = color;
    context.fillText(name, at.x, at.y);
  }
  context.restore();
}
