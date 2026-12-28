import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';

import { causticSettings } from '../looks';
import type { DecorProp } from '../model/scene-presentation';
import { measuredViewRaster, type ViewPoint, type ViewTransform } from '../model/view-transform';
import { paintCampfire } from './campfire-skin';
import { paintChip } from './chip-skin';
import { paintCloak } from './cloak-skin';
import { paintEmitterSkin, paintRadioScale, type EmitterSkin } from './emitter-skin';
import { paintFlyby } from './flyby-skin';
import { paintGlassBody, type GlassBody } from './glass-body';
import { paintCloudPuffs, paintGrowthSkin } from './growth-skin';
import { onHomePicture } from './home-pictures';
import { paintHouse } from './house-skin';
import { paintLagrange } from './lagrange-skin';
import { emitterBarWidth } from './lens-skin-plan';
import { paintLiquids } from './liquids-skin';
import { paintOptic, type OpticSkin } from './optic-skin';
import { paintQuakeSkin, type QuakeSkin } from './quake-skin';
import {
  clipAroundDetector,
  hitsOrientedBox,
  paintQuantumDetector,
  paintQuantumGun,
  type QuantumSkin,
} from './quantum-skin';
import { paintRoom } from './room-skin';
import type { SceneSprite } from './scene-callout-plan';
import { paintDecorProps, paintSceneCallouts } from './scene-decor-paint';
import { paintSchlieren } from './schlieren-skin';
import { paintPlanet, paintStarDisc, paintStars } from './sky-skin';
import type { SolarSkin } from './solar-skin-plan';
import { paintStove } from './stove-skin';
import { paintTide } from './tide-skin';
import { paintWaterLens } from './water-lens-skin';
import { paintWater } from './water-skin';
import { paintWindBody, type WindSkin } from './wind-skin';
import { paintWindow } from './window-skin';

type SkinBox = Readonly<{ halfWidth: number; halfHeight: number; rotation: number }>;

export type SourceMarker = Readonly<{
  id: string;
  x: number;
  y: number;
  color: string;
  selected: boolean;
  label: string;
  /** Source type mark drawn before the number; charges and walls have none. */
  glyph?: string;
  /** Edit-only hint when the Look hides markers: a small translucent dot and wall line, no number. */
  faint?: boolean;
  /** A wall's two ends in CSS pixels, drawn as a dashed segment. */
  wall?: readonly [ViewPoint, ViewPoint];
  /** Round with a corner radius of its half width, and then a ring with a `hole` of that radius. */
  metalPlate?: SkinBox & Readonly<{ cornerRadius?: number; hole?: number }>;
  /** A point charge by its sign. */
  charge?: number;
  /** A storm cloud of one puff, by its radius. */
  cloud?: number;
  quake?: QuakeSkin;
  wind?: WindSkin;
  glassLens?: Readonly<{ outline: readonly ViewPoint[]; index: number }>;
  glassBody?: GlassBody;
  /** Where a front of waves starts, with its name where a scene has several. */
  emitterBar?: Readonly<{ ends: readonly [ViewPoint, ViewPoint]; label?: string }>;
  wireCurrent?: number;
  solar?: SolarSkin;
  optic?: OpticSkin;
  device?: EmitterSkin;
  petriDish?: SkinBox;
  heaterRoom?: SkinBox;
  gasBox?: SkinBox & Readonly<{ caption: string }>;
  poolRim?: SkinBox;
  drip?: true;
  dripImages?: readonly ViewPoint[];
  radiator?: SkinBox & Readonly<{ cornerRadius: number }>;
  quantum?: QuantumSkin;
  boundWall?: SkinBox &
    Readonly<{
      cornerRadius: number;
      kind: 'quantum-wall' | 'quantum-barrier' | 'gas-partition' | 'hot-plate';
      clip: ViewPoint & SkinBox;
    }>;
  magnet?: Readonly<{ halfWidth: number; halfHeight: number; rotation: number; northAtPositiveX: boolean }>;
}>;
export type ScenePresentationOverlayProps = Readonly<{
  markers: readonly SourceMarker[];
  cssWidth: number;
  cssHeight: number;
  dpr: number;
  width?: number;
  height?: number;
  badges: boolean;
  decor?: Readonly<{
    props: readonly DecorProp[];
    callouts: readonly SceneSprite[];
    view: ViewTransform;
    poolDepth?: number;
    skins: boolean;
    handles: boolean;
    selected?: string;
  }>;
}>;

function paintMetalPlate(context: CanvasRenderingContext2D, marker: SourceMarker): void {
  const plate = marker.metalPlate;
  if (!plate) {
    return;
  }
  const {
    halfWidth,
    halfHeight,
    rotation,
    cornerRadius = Math.min(2, halfWidth / 2, halfHeight / 2),
  } = plate;
  context.save();
  context.translate(marker.x, marker.y);
  context.rotate(rotation);
  const horizontal = halfWidth > halfHeight;
  const sweep = context.createLinearGradient(
    horizontal ? 0 : -halfWidth,
    horizontal ? -halfHeight : 0,
    horizontal ? 0 : halfWidth,
    horizontal ? halfHeight : 0,
  );
  sweep.addColorStop(0, '#535a65');
  sweep.addColorStop(0.22, '#a4abb2');
  sweep.addColorStop(0.48, '#e1e4e8');
  sweep.addColorStop(0.67, '#8e959e');
  sweep.addColorStop(1, '#464c55');
  context.beginPath();
  context.roundRect(-halfWidth, -halfHeight, halfWidth * 2, halfHeight * 2, cornerRadius);
  if (plate.hole) {
    context.moveTo(plate.hole, 0);
    context.arc(0, 0, plate.hole, 0, 2 * Math.PI);
  }
  context.fillStyle = sweep;
  context.fill('evenodd');
  context.strokeStyle = marker.selected ? '#fff' : '#232734';
  context.lineWidth = marker.selected ? 2 : 1;
  context.stroke();
  context.restore();
}

function paintGlassLens(
  context: CanvasRenderingContext2D,
  lens: NonNullable<SourceMarker['glassLens']>,
  marker: SourceMarker,
) {
  const { outline, index } = lens;
  const left = Math.min(...outline.map(({ x }) => x));
  const right = Math.max(...outline.map(({ x }) => x));
  const glass = context.createLinearGradient(left, 0, right, 0);
  glass.addColorStop(0, '#71b5e84d');
  glass.addColorStop(0.3, '#d4f3f95c');
  glass.addColorStop(0.65, '#83c8fb20');
  glass.addColorStop(1, '#82c8fa4d');
  context.beginPath();
  context.moveTo(outline[0].x, outline[0].y);
  for (const { x, y } of outline.slice(1)) {
    context.lineTo(x, y);
  }
  context.closePath();
  context.fillStyle = glass;
  context.fill();
  // The rim catches the light: a soft wide band inside the edge under a thin bright one.
  context.save();
  context.clip();
  for (const [width, color] of [
    [28, '#c8ecff1f'],
    [14, '#dcf4ff33'],
    [6, '#f4fcff66'],
  ] as const) {
    context.lineWidth = width;
    context.strokeStyle = color;
    context.stroke();
  }
  context.restore();
  context.strokeStyle = marker.selected ? '#fff' : '#d3f0fb';
  context.lineWidth = marker.selected ? 2.5 : 1.5;
  context.stroke();

  context.beginPath();
  for (const [step, { x, y }] of outline.slice(47, 60).entries()) {
    const glintX = marker.x + 0.8 * (x - marker.x);
    const glintY = marker.y + 0.8 * (y - marker.y);
    if (step === 0) {
      context.moveTo(glintX, glintY);
    } else {
      context.lineTo(glintX, glintY);
    }
  }
  context.strokeStyle = '#f5fbffbf';
  context.lineWidth = 4;
  context.lineCap = 'round';
  context.stroke();
  context.lineCap = 'butt';
  const text = `Glass · n ${index.toFixed(2)}`;
  const labelX = right + context.measureText(text).width / 2 + 14;
  // By the lower end, clear of what the glass gathers behind its middle.
  paintSkinLabel(context, text, labelX, marker.y + 0.8 * (Math.max(...outline.map(({ y }) => y)) - marker.y));
}

function paintSkinLabel(context: CanvasRenderingContext2D, text: string, x: number, y: number) {
  const width = context.measureText(text).width + 12;
  context.beginPath();
  context.roundRect(x - width / 2, y, width, 17, 4);
  context.fillStyle = '#16191fe8';
  context.fill();
  context.fillStyle = '#f5f0e8';
  context.fillText(text, x, y + 12);
}

function paintEmitterBar(
  context: CanvasRenderingContext2D,
  { ends: [a, b], label }: NonNullable<SourceMarker['emitterBar']>,
  selected: boolean,
) {
  const length = Math.hypot(b.x - a.x, b.y - a.y);
  const width = emitterBarWidth;
  context.save();
  context.translate(a.x, a.y);
  context.rotate(Math.atan2(b.y - a.y, b.x - a.x));
  const steel = context.createLinearGradient(0, -width / 2, 0, width / 2);
  steel.addColorStop(0, '#526175');
  steel.addColorStop(0.35, '#b9d3e3');
  steel.addColorStop(1, '#657b97');
  context.beginPath();
  context.roundRect(-width / 2, -width / 2, length + width, width, width / 2);
  context.fillStyle = steel;
  context.fill();
  context.strokeStyle = selected ? '#fff' : '#bce6f6';
  context.lineWidth = selected ? 2 : 1;
  context.stroke();
  context.restore();
  if (label) {
    // Before the bar, clear of the light that leaves it.
    const upright = Math.abs(b.y - a.y) > Math.abs(b.x - a.x),
      half = context.measureText(label).width / 2 + 14;
    paintSkinLabel(
      context,
      label,
      (a.x + b.x) / 2 - (upright ? width / 2 + half : 0),
      (a.y + b.y) / 2 + (upright ? -8 : width / 2 + 8),
    );
  }
}

function paintWire(context: CanvasRenderingContext2D, { x, y, selected }: SourceMarker, current: number) {
  context.beginPath();
  context.arc(x, y, 14, 0, 2 * Math.PI);
  context.fillStyle = '#cd894c';
  context.fill();
  context.strokeStyle = selected ? '#fff' : '#29211f';
  context.lineWidth = 2;
  context.stroke();
  context.beginPath();
  if (current > 0) {
    context.arc(x, y, 3.5, 0, 2 * Math.PI);
    context.fillStyle = '#29211f';
    context.fill();
  } else if (current < 0) {
    context.moveTo(x - 5, y - 5);
    context.lineTo(x + 5, y + 5);
    context.moveTo(x + 5, y - 5);
    context.lineTo(x - 5, y + 5);
    context.strokeStyle = '#29211f';
    context.stroke();
  }
  const meaning = current > 0 ? 'out of the screen' : current < 0 ? 'into the screen' : 'no current';
  paintSkinLabel(context, `Wire · ${meaning}`, x, y + 21);
}

function paintMagnet(
  context: CanvasRenderingContext2D,
  marker: SourceMarker,
  { halfWidth, halfHeight, rotation, northAtPositiveX }: NonNullable<SourceMarker['magnet']>,
) {
  context.save();
  context.translate(marker.x, marker.y);
  context.rotate(rotation);
  context.fillStyle = northAtPositiveX ? '#3b64a2' : '#c0392b';
  context.fillRect(-halfWidth, -halfHeight, halfWidth, halfHeight * 2);
  context.fillStyle = northAtPositiveX ? '#c0392b' : '#3b64a2';
  context.fillRect(0, -halfHeight, halfWidth, halfHeight * 2);
  context.strokeStyle = marker.selected ? '#fff' : '#d0b6a2';
  context.lineWidth = marker.selected ? 2 : 1;
  context.strokeRect(-halfWidth, -halfHeight, halfWidth * 2, halfHeight * 2);

  const north = ((northAtPositiveX ? 1 : -1) * halfWidth) / 2;
  context.fillStyle = '#fff';
  context.fillText('N', north, 4);
  context.fillText('S', -north, 4);
  context.restore();
  const verticalReach = Math.abs(Math.sin(rotation)) * halfWidth + Math.abs(Math.cos(rotation)) * halfHeight;
  paintSkinLabel(context, 'Bar magnet', marker.x, marker.y + verticalReach + 7);
}

function paintSolarDecor(context: CanvasRenderingContext2D, markers: readonly SourceMarker[]) {
  context.lineWidth = 1;
  for (const { solar, color } of markers) {
    const orbit = solar?.orbit;
    if (orbit) {
      context.beginPath();
      if (orbit.onSurface) {
        orbit.onSurface.forEach(({ x, y }) => context.lineTo(x, y));
      } else {
        context.ellipse(orbit.x, orbit.y, orbit.rx, orbit.ry, orbit.rotation, 0, 2 * Math.PI);
      }
      context.strokeStyle = color + '40';
      context.stroke();
    }
  }
  for (const { x, y, solar, color } of markers) {
    if (solar?.star && solar.mass > 0) {
      const glowRadius = solar.radius + 35 * Math.log1p(solar.mass);
      const glow = context.createRadialGradient(x, y, solar.radius / 2, x, y, glowRadius);
      glow.addColorStop(0, color + '96');
      glow.addColorStop(1, color + '00');
      context.beginPath();
      context.arc(x, y, glowRadius, 0, 2 * Math.PI);
      context.fillStyle = glow;
      context.fill();
    }
  }
}

/** A ball with its sign, in the color the field takes round it. */
function paintCharge(context: CanvasRenderingContext2D, { x, y, selected }: SourceMarker, sign: number) {
  context.beginPath();
  context.arc(x, y, 10, 0, 2 * Math.PI);
  context.fillStyle = sign > 0 ? '#c8472f' : sign < 0 ? '#2f7fc4' : '#6b7078';
  context.fill();
  context.strokeStyle = '#fff';
  context.lineWidth = selected ? 2.5 : 1;
  context.stroke();
  if (sign) {
    context.lineWidth = 2;
    context.beginPath();
    context.moveTo(x - 5, y);
    context.lineTo(x + 5, y);
    if (sign > 0) {
      context.moveTo(x, y - 5);
      context.lineTo(x, y + 5);
    }
    context.stroke();
  }
}

/** A cloud with its charge written on it. */
function paintCloud(context: CanvasRenderingContext2D, marker: SourceMarker, radius: number) {
  const { x, y, selected } = marker;
  paintCloudPuffs(context, [
    { x: x - 0.55 * radius, y: y + 0.12 * radius, halfWidth: 0.6 * radius },
    { x: x + 0.55 * radius, y: y + 0.12 * radius, halfWidth: 0.6 * radius },
    { x, y: y - 0.12 * radius, halfWidth: 0.85 * radius },
  ]);
  context.strokeStyle = '#ffd9a0';
  context.lineWidth = Math.max(2, 0.09 * radius);
  context.beginPath();
  for (const [across, down] of [
    [0.28 * radius, 0],
    [0, 0.28 * radius],
  ]) {
    context.moveTo(x - across, y - down);
    context.lineTo(x + across, y + down);
  }
  context.stroke();
  if (selected) {
    context.beginPath();
    context.arc(x, y, radius, 0, 2 * Math.PI);
    context.strokeStyle = '#fff';
    context.lineWidth = 2;
    context.stroke();
  }
}

/** A mass that gives no light: it bends the waves into a faint ring round its edge. */
function paintDarkBody(
  context: CanvasRenderingContext2D,
  { x, y, selected }: SourceMarker,
  { radius }: SolarSkin,
) {
  const reach = 2 * radius;
  const glow = context.createRadialGradient(x, y, radius, x, y, reach);
  glow.addColorStop(0, '#04060af0');
  glow.addColorStop(0.45, '#04060a90');
  glow.addColorStop(1, '#04060a00');
  context.beginPath();
  context.arc(x, y, reach, 0, 2 * Math.PI);
  context.fillStyle = glow;
  context.fill();
  context.beginPath();
  context.arc(x, y, radius, 0, 2 * Math.PI);
  context.fillStyle = '#020306';
  context.fill();
  for (const [width, color] of [
    [Math.max(3, radius * 0.3), '#ffe3b030'],
    [Math.max(1, radius * 0.07), selected ? '#fff' : '#ffe9c4b0'],
  ] as const) {
    context.beginPath();
    context.arc(x, y, radius * 1.18, 0, 2 * Math.PI);
    context.strokeStyle = color;
    context.lineWidth = width;
    context.stroke();
  }
}

function paintSolarBody(
  context: CanvasRenderingContext2D,
  marker: SourceMarker,
  body: SolarSkin,
  markers: readonly SourceMarker[],
) {
  if (body.dark) {
    paintDarkBody(context, marker, body);
    return;
  }
  const color = body.color ?? marker.color;
  if (body.star) {
    paintStarDisc(context, marker, body.radius, color);
  } else if (body.small) {
    context.beginPath();
    context.arc(marker.x, marker.y, body.radius, 0, 2 * Math.PI);
    context.fillStyle = color;
    context.fill();
  } else {
    // By the scene's star, or from the upper left where none shows.
    const star = markers.find(({ solar }) => solar?.star);
    paintPlanet(
      context,
      marker,
      body.radius,
      color,
      star ?? { x: marker.x - 2 * body.radius, y: marker.y - body.radius },
    );
  }
  if (marker.selected) {
    context.beginPath();
    context.arc(marker.x, marker.y, body.radius, 0, 2 * Math.PI);
    context.strokeStyle = '#f5f0e8';
    context.lineWidth = 1;
    context.stroke();
  }
  if (body.star) {
    paintSkinLabel(
      context,
      `${body.name} · mass ${body.mass.toPrecision(3)}`,
      marker.x,
      marker.y + body.radius + 7,
    );
  }
}

function paintPetriDish(
  context: CanvasRenderingContext2D,
  marker: SourceMarker,
  { halfWidth, halfHeight, rotation }: SkinBox,
) {
  context.save();
  context.translate(marker.x, marker.y);
  context.rotate(rotation);
  context.fillStyle = '#ead8b018';
  context.fillRect(-halfWidth, -halfHeight, 2 * halfWidth, 2 * halfHeight);
  context.strokeStyle = marker.selected ? '#fff' : '#c9e1eea6';
  context.lineWidth = marker.selected ? 3 : 2;
  context.strokeRect(-halfWidth, -halfHeight, 2 * halfWidth, 2 * halfHeight);

  // An outer glass rim surrounds the rectangular solver footprint without hiding its corners.
  context.beginPath();
  context.roundRect(-halfWidth - 5, -halfHeight - 5, 2 * halfWidth + 10, 2 * halfHeight + 10, 5);
  context.strokeStyle = '#9ab2c57c';
  context.lineWidth = 2;
  context.stroke();
  context.restore();
  const top = marker.y - Math.abs(Math.sin(rotation)) * halfWidth - Math.abs(Math.cos(rotation)) * halfHeight;
  paintSkinLabel(context, 'Petri dish', marker.x, top + 8);
}

function paintHeaterRoom(context: CanvasRenderingContext2D, marker: SourceMarker, box: SkinBox) {
  const { halfWidth, halfHeight, rotation } = box;
  context.save();
  context.translate(marker.x, marker.y);
  context.rotate(rotation);
  context.beginPath();
  context.rect(-halfWidth - 6, -halfHeight - 6, 2 * halfWidth + 12, 2 * halfHeight + 12);
  context.rect(-halfWidth, -halfHeight, 2 * halfWidth, 2 * halfHeight);
  context.fillStyle = marker.selected ? '#fff' : '#afa79a';
  context.fill('evenodd');
  context.strokeStyle = '#4d4545';
  context.lineWidth = 1;
  context.strokeRect(-halfWidth - 3, -halfHeight - 3, 2 * halfWidth + 6, 2 * halfHeight + 6);
  // The decorative window is painted in the wall band so the full dye field stays visible.
  context.fillStyle = '#8dc7e3';
  context.fillRect(-halfWidth * 0.52, -halfHeight - 5, halfWidth * 0.45, 4);
  context.restore();
}

function paintRadiator(
  context: CanvasRenderingContext2D,
  marker: SourceMarker,
  { halfWidth, halfHeight, rotation, cornerRadius }: NonNullable<SourceMarker['radiator']>,
) {
  const width = 2 * halfWidth;
  const height = 2 * halfHeight;
  context.save();
  context.translate(marker.x, marker.y);
  context.rotate(rotation);
  context.beginPath();
  context.roundRect(-halfWidth, -halfHeight, width, height, cornerRadius);
  context.fillStyle = '#b5a799';
  context.fill();
  context.strokeStyle = marker.selected ? '#fff' : '#6e5b54';
  context.lineWidth = marker.selected ? 2 : 1;
  context.stroke();
  const finWidth = width - 2 * cornerRadius;
  const fins = Math.max(3, Math.min(12, Math.round(finWidth / 11)));
  const pitch = finWidth / fins;
  for (let fin = 0; fin < fins; fin++) {
    context.beginPath();
    context.roundRect(
      -finWidth / 2 + pitch * (fin + 0.18),
      -halfHeight * 0.75,
      pitch * 0.64,
      height * 0.75,
      2,
    );
    context.fillStyle = '#f2e9d7';
    context.fill();
  }
  context.restore();
}

function paintBoundWall(
  context: CanvasRenderingContext2D,
  marker: SourceMarker,
  { halfWidth, halfHeight, cornerRadius, rotation, kind, clip }: NonNullable<SourceMarker['boundWall']>,
) {
  context.save();
  // Build the clip in the grid's frame and keep it while drawing in the shape's frame.
  const transform = context.getTransform();
  context.translate(clip.x, clip.y);
  context.rotate(clip.rotation);
  context.beginPath();
  context.rect(-clip.halfWidth, -clip.halfHeight, clip.halfWidth * 2, clip.halfHeight * 2);
  context.clip();
  context.setTransform(transform);
  context.translate(marker.x, marker.y);
  context.rotate(rotation);
  context.beginPath();
  context.roundRect(-halfWidth, -halfHeight, halfWidth * 2, halfHeight * 2, cornerRadius);
  if (kind === 'hot-plate') {
    // An outline only: the atoms on it are the picture.
    context.strokeStyle = marker.selected ? '#fff' : '#ff9a5cb0';
    context.lineWidth = 2;
    context.setLineDash([8, 6]);
    context.stroke();
    context.restore();
    return;
  }
  const barrier = kind === 'quantum-barrier';
  const gradient = context.createLinearGradient(-halfWidth, 0, halfWidth, 0);
  const partition = kind === 'gas-partition';
  gradient.addColorStop(0, barrier ? '#743f6466' : partition ? '#616b7e' : '#44475a');
  gradient.addColorStop(0.48, barrier ? '#ee87cf95' : partition ? '#d6e1e6' : '#9e98a4');
  gradient.addColorStop(1, barrier ? '#743f6466' : partition ? '#747f91' : '#595466');
  context.fillStyle = gradient;
  context.fill();
  context.strokeStyle = marker.selected ? '#fff' : barrier ? '#f0a1dbba' : '#777184';
  context.lineWidth = marker.selected ? 2 : 1;
  context.stroke();
  context.restore();
  if (barrier && hitsOrientedBox(marker, clip)) {
    paintSkinLabel(context, 'Barrier', marker.x, marker.y + 14);
  }
}

function paintGasBox(
  context: CanvasRenderingContext2D,
  marker: SourceMarker,
  { halfWidth, halfHeight, rotation, caption }: NonNullable<SourceMarker['gasBox']>,
) {
  context.save();
  context.translate(marker.x, marker.y);
  context.rotate(rotation);
  context.strokeStyle = marker.selected ? '#fff' : '#bedcebaf';
  context.lineWidth = marker.selected ? 3 : 2;
  context.strokeRect(-halfWidth, -halfHeight, halfWidth * 2, halfHeight * 2);
  context.strokeStyle = '#b6c9df4d';
  context.lineWidth = 1;
  if (halfWidth > 4 && halfHeight > 4) {
    context.strokeRect(-halfWidth + 4, -halfHeight + 4, halfWidth * 2 - 8, halfHeight * 2 - 8);
  }
  context.restore();
  const sin = Math.abs(Math.sin(rotation));
  const cos = Math.abs(Math.cos(rotation));
  const top = marker.y - sin * halfWidth - cos * halfHeight;
  const left = marker.x - cos * halfWidth - sin * halfHeight;
  paintSkinLabel(context, caption, left + context.measureText(caption).width / 2 + 14, top + 9);
}

function paintPoolRim(
  context: CanvasRenderingContext2D,
  marker: SourceMarker,
  { halfWidth, halfHeight, rotation }: SkinBox,
) {
  context.save();
  context.translate(marker.x, marker.y);
  context.rotate(rotation);
  context.strokeStyle = marker.selected ? '#fff' : '#d1e4e7';
  context.lineWidth = 3;
  context.strokeRect(-halfWidth, -halfHeight, 2 * halfWidth, 2 * halfHeight);
  if (halfWidth > 5 && halfHeight > 5) {
    context.strokeStyle = '#bce9ee9c';
    context.lineWidth = 1;
    context.strokeRect(-halfWidth + 5, -halfHeight + 5, 2 * halfWidth - 10, 2 * halfHeight - 10);
  }
  context.restore();
  const sin = Math.abs(Math.sin(rotation));
  const cos = Math.abs(Math.cos(rotation));
  const text = 'Pool floor';
  const labelX = marker.x - cos * halfWidth - sin * halfHeight + context.measureText(text).width / 2 + 14;
  paintSkinLabel(context, text, labelX, marker.y - sin * halfWidth - cos * halfHeight + 11);
}

function paintDrip(context: CanvasRenderingContext2D, { x, y }: ViewPoint, selected: boolean) {
  context.beginPath();
  context.arc(x, y, 10, 0, 2 * Math.PI);
  context.strokeStyle = selected ? '#fff' : '#d7f5f7';
  context.lineWidth = selected ? 3 : 1.7;
  context.stroke();
  context.beginPath();
  context.arc(x, y, 2.6, 0, 2 * Math.PI);
  context.fillStyle = '#f6fdff';
  context.fill();
}

export function paintScenePresentation(
  context: CanvasRenderingContext2D,
  markers: readonly SourceMarker[],
  decor?: ScenePresentationOverlayProps['decor'],
  /** The numbered badges and wall lines of objects; a still shows the scene alone. */
  badges = false,
): void {
  context.save();
  context.font = '12px system-ui';
  context.textAlign = 'center';
  context.textBaseline = 'alphabetic';
  const detectors = markers.flatMap(({ quantum, selected }) =>
    quantum ? [{ detector: quantum.detector, selected }] : [],
  );
  if (decor) {
    const { cssWidth, cssHeight } = decor.view.raster;
    for (const { detector } of detectors) {
      clipAroundDetector(context, detector, cssWidth, cssHeight);
    }
  }
  context.save();
  const rooms = decor?.callouts.flatMap((sprite) => ('room' in sprite ? [sprite.room] : [])) ?? [];
  const drawn = new Set(rooms.flatMap(({ id, devices }) => [id, ...devices.map((device) => device.id)]));
  for (const room of rooms) {
    paintRoom(
      context,
      room,
      decor!.view,
      new Set(markers.flatMap(({ id, selected }) => (selected ? [id] : []))),
    );
  }
  for (const sprite of decor?.callouts ?? []) {
    if ('house' in sprite) {
      paintHouse(context, sprite.house, decor!.view);
      sprite.house.covers.forEach((id) => drawn.add(id));
    }
  }
  const campfires =
    decor?.callouts.flatMap((sprite) => ('campfire' in sprite ? [sprite.campfire] : [])) ?? [];
  for (const fire of campfires) {
    paintCampfire(context, fire, new Set(markers.flatMap(({ id, selected }) => (selected ? [id] : []))));
    [fire.id, ...fire.logs.map(({ id }) => id), ...fire.unseen].forEach((id) => drawn.add(id));
  }
  for (const sprite of decor?.callouts ?? []) {
    if ('flyby' in sprite) {
      paintStars(context, decor!.view);
      paintFlyby(context, sprite.flyby, decor!.view);
    }
    if ('waterLens' in sprite) {
      paintWaterLens(context, sprite.waterLens, decor!.view);
    }
    if ('tide' in sprite) {
      paintStars(context, decor!.view);
      paintTide(context, sprite.tide, decor!.view);
    }
    if ('lagrange' in sprite) {
      paintStars(context, decor!.view);
      paintLagrange(context, sprite.lagrange, decor!.view);
    }
    if ('growth' in sprite) {
      paintGrowthSkin(
        context,
        sprite.growth,
        new Set(markers.flatMap(({ id, selected }) => (selected ? [id] : []))),
      );
      sprite.growth.covers.forEach((id) => drawn.add(id));
    }
    if ('liquids' in sprite) {
      paintLiquids(context, sprite.liquids, decor!.view);
      drawn.add(sprite.liquids.id);
    }
    if ('stove' in sprite) {
      paintStove(context, sprite.stove, decor!.view);
      drawn.add(sprite.stove.id);
    }
    if ('window' in sprite) {
      paintWindow(context, sprite.window, decor!.view);
      drawn.add(sprite.window.id);
    }
    if ('chip' in sprite) {
      paintChip(context, sprite.chip, decor!.view);
      drawn.add(sprite.chip.id);
    }
    if ('schlieren' in sprite) {
      paintSchlieren(context, sprite.schlieren, decor!.view);
      drawn.add(sprite.schlieren.id);
    }
    if ('cloak' in sprite) {
      paintCloak(context, sprite.cloak, decor!.view);
      drawn.add(sprite.cloak.id);
    }
    if ('water' in sprite) {
      const { water } = sprite;
      paintWater(
        context,
        water,
        decor!.view,
        new Set(markers.flatMap(({ id, selected }) => (selected ? [id] : []))),
      );
      [water.id, ...water.bodies.map(({ id }) => id), ...water.unseen].forEach((id) => drawn.add(id));
    }
  }
  paintSolarDecor(context, markers);
  if (decor && markers.some(({ device }) => device?.kind === 'router')) {
    paintRadioScale(context, decor.view);
  }
  for (const marker of markers) {
    if (drawn.has(marker.id) || !Number.isFinite(marker.x) || !Number.isFinite(marker.y)) {
      continue;
    }
    context.globalAlpha = marker.faint ? 0.4 : 1;
    if (marker.quake) {
      paintQuakeSkin(context, marker.quake);
      continue;
    }
    if (marker.wind) {
      paintWindBody(context, marker.wind);
      continue;
    }
    if (marker.glassBody) {
      paintGlassBody(context, marker.glassBody);
      continue;
    }
    if (marker.glassLens) {
      paintGlassLens(context, marker.glassLens, marker);
      continue;
    }
    if (marker.emitterBar) {
      paintEmitterBar(context, marker.emitterBar, marker.selected);
      continue;
    }
    if (marker.device) {
      paintEmitterSkin(context, marker, marker.device, marker.selected);
      if (marker.device.label) {
        paintSkinLabel(context, marker.device.label, marker.x, marker.y + marker.device.halfHeight + 6);
      }
      continue;
    }
    if (marker.solar) {
      paintSolarBody(context, marker, marker.solar, markers);
      continue;
    }
    if (marker.charge !== undefined) {
      paintCharge(context, marker, marker.charge);
      continue;
    }
    if (marker.cloud !== undefined) {
      paintCloud(context, marker, marker.cloud);
      continue;
    }
    if (marker.wireCurrent !== undefined) {
      paintWire(context, marker, marker.wireCurrent);
      continue;
    }
    if (marker.magnet) {
      paintMagnet(context, marker, marker.magnet);
      continue;
    }
    if (marker.petriDish) {
      paintPetriDish(context, marker, marker.petriDish);
      if (!marker.selected) {
        continue;
      }
    }
    if (marker.quantum) {
      const { gun, detector } = marker.quantum;
      paintQuantumGun(context, gun, marker.selected);
      paintSkinLabel(context, 'Electron gun', gun.x, gun.y + 17);
      if (gun.repeats) {
        paintSkinLabel(context, 'Keeps firing', gun.x, gun.y + 35);
      }
      const detectorLabelX = detector.x - detector.halfWidth - context.measureText('Screen').width / 2 - 12;
      const detectorTop = detector.y - Math.abs(Math.cos(detector.rotation)) * detector.halfHeight;
      paintSkinLabel(context, 'Screen', detectorLabelX, Math.max(8, detectorTop + 8));
      continue;
    }
    if (marker.boundWall) {
      paintBoundWall(context, marker, marker.boundWall);
      continue;
    }
    if (marker.optic) {
      paintOptic(context, marker, marker.optic);
      continue;
    }
    if (marker.radiator) {
      paintRadiator(context, marker, marker.radiator);
      continue;
    }
    if (marker.drip) {
      paintDrip(context, marker, marker.selected);
      context.save();
      context.globalAlpha *= 0.5;
      for (const image of marker.dripImages ?? []) {
        paintDrip(context, image, false);
      }
      context.restore();
      continue;
    }
    if (marker.poolRim) {
      paintPoolRim(context, marker, marker.poolRim);
      if (!marker.selected) {
        continue;
      }
    }
    if (marker.gasBox) {
      paintGasBox(context, marker, marker.gasBox);
      if (!marker.selected) {
        continue;
      }
    }
    if (marker.heaterRoom) {
      paintHeaterRoom(context, marker, marker.heaterRoom);
      if (!marker.selected) {
        continue;
      }
    }
    if (marker.metalPlate) {
      paintMetalPlate(context, marker);
      continue;
    }
    if (!badges) {
      continue;
    }
    if (marker.wall) {
      context.beginPath();
      context.setLineDash([4, 4]);
      context.moveTo(marker.wall[0].x, marker.wall[0].y);
      context.lineTo(marker.wall[1].x, marker.wall[1].y);
      context.strokeStyle = marker.color;
      context.lineWidth = 2;
      context.stroke();
      context.setLineDash([]);
    }
    context.beginPath();
    context.arc(marker.x, marker.y, marker.faint ? 5 : 11, 0, Math.PI * 2);
    context.fillStyle = marker.color;
    context.fill();
    context.strokeStyle = marker.selected ? '#fff' : marker.color;
    context.lineWidth = marker.selected ? 2.5 : 1;
    context.stroke();
    if (marker.faint) {
      continue;
    }
    const rgb = parseInt(marker.color.slice(1), 16);
    context.fillStyle =
      (rgb >> 16) * 0.299 + ((rgb >> 8) & 255) * 0.587 + (rgb & 255) * 0.114 > 145 ? '#101725' : '#fff';
    context.fillText((marker.glyph ?? '') + marker.label, marker.x, marker.y + 4);
  }
  context.restore();
  if (decor) {
    paintDecorProps(context, decor.props, decor.view, decor.skins, decor.handles, decor.selected);
    paintSceneCallouts(context, decor.callouts, decor.view);
  }
  context.restore();
  for (const { detector, selected } of detectors) {
    paintQuantumDetector(context, detector, selected);
  }
}

export function ScenePresentationOverlay({
  markers: planned,
  cssWidth,
  cssHeight,
  dpr,
  width,
  height,
  badges,
  decor,
}: ScenePresentationOverlayProps) {
  const raster = measuredViewRaster(
    cssWidth,
    cssHeight,
    dpr,
    width === undefined || height === undefined ? undefined : { width, height },
  );
  const canvasRef = useRef<HTMLCanvasElement>(null);
  // A campfire's embers wander every frame but are never drawn, so they must not count as a change either.
  const unseen = decor?.callouts.flatMap((sprite) => ('campfire' in sprite ? sprite.campfire.unseen : []));
  const markers = unseen?.length ? planned.filter(({ id }) => !unseen.includes(id)) : planned;
  const room = decor?.callouts.find((sprite) => 'room' in sprite)?.room;
  const house = decor?.callouts.find((sprite) => 'house' in sprite)?.house;
  const quake = markers.find((marker) => marker.quake)?.quake;
  const [pictures, setPictures] = useState(0);
  useEffect(() => onHomePicture(() => setPictures((count) => count + 1)), []);
  // Plans are rebuilt every frame, mostly to the same picture, so repaint by content. Late fonts and pictures count as a change.
  const painted = JSON.stringify([markers, badges, decor, document.fonts.status, pictures]);
  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext('2d');
    if (!canvas || !context) {
      return;
    }
    // Not clearRect: a clip left over from a paint that failed would keep part of the old picture.
    context.reset();
    if (cssWidth <= 0 || cssHeight <= 0) {
      return;
    }
    context.setTransform(canvas.width / cssWidth, 0, 0, canvas.height / cssHeight, 0, 0);
    paintScenePresentation(context, markers, decor, badges);
  }, [painted, cssWidth, cssHeight, raster.width, raster.height]);

  return (
    <>
      <canvas
        ref={canvasRef}
        class='explorer-scene-presentation-overlay'
        data-props={decor?.props.length || undefined}
        data-glass-lens={markers.some(({ glassLens }) => glassLens) || undefined}
        data-glass-body={markers.some(({ glassBody }) => glassBody) || undefined}
        data-emitter-bar={markers.some(({ emitterBar }) => emitterBar) || undefined}
        data-solar-bodies={markers.filter(({ solar }) => solar).length || undefined}
        data-solar-guides={markers.filter(({ solar }) => solar?.orbit).length || undefined}
        data-petri-dish={markers.some(({ petriDish }) => petriDish) || undefined}
        data-heater-room={markers.some(({ heaterRoom }) => heaterRoom) || undefined}
        data-campfire-logs={
          decor?.callouts.flatMap((sprite) => ('campfire' in sprite ? sprite.campfire.logs : [])).length ||
          undefined
        }
        data-growth-skin={
          decor?.callouts
            .flatMap((sprite) => ('growth' in sprite ? sprite.growth.things.map(({ kind }) => kind) : []))
            .join(', ') || undefined
        }
        data-house={house?.rooms?.map(({ fresh }) => fresh).join(' ')}
        data-room={room?.devices.map(({ kind, on }) => `${kind} ${on ? 'on' : 'off'}`).join(', ')}
        data-tap={
          decor?.callouts
            .flatMap((sprite) => ('water' in sprite ? sprite.water.bodies : []))
            .filter(({ kind }) => kind === 'tap')
            .map(({ on }) => (on ? 'on' : 'off'))
            .join(', ') || undefined
        }
        data-radiator={markers.some(({ radiator }) => radiator) || undefined}
        data-router-skins={markers.filter(({ device }) => device?.kind === 'router').length || undefined}
        data-speaker-skins={markers.filter(({ device }) => device?.kind === 'speaker').length || undefined}
        data-quantum-apparatus={markers.some(({ quantum }) => quantum) || undefined}
        data-wind-bodies={markers.filter(({ wind }) => wind).length || undefined}
        data-quake-skin={!!quake || undefined}
        data-quantum-walls={
          markers.filter(({ boundWall }) => boundWall && boundWall.kind !== 'gas-partition').length ||
          undefined
        }
        data-gas-box={markers.some(({ gasBox }) => gasBox) || undefined}
        data-pool-rim={markers.some(({ poolRim }) => poolRim) || undefined}
        data-pool-depth={
          markers.some(({ poolRim }) => poolRim)
            ? (decor?.poolDepth ?? causticSettings.depth.value)
            : undefined
        }
        data-pool-drips={markers.filter(({ drip }) => drip).length || undefined}
        data-gas-partitions={
          markers.filter(({ boundWall }) => boundWall?.kind === 'gas-partition').length || undefined
        }
        data-magnetic-skins={
          markers.filter(({ magnet, wireCurrent }) => magnet || wireCurrent !== undefined).length || undefined
        }
        aria-hidden='true'
        width={cssWidth > 0 ? raster.width : 0}
        height={cssHeight > 0 ? raster.height : 0}
        style={{
          position: 'absolute',
          inset: 0,
          width: '100%',
          height: '100%',
          pointerEvents: 'none',
          background: 'transparent',
        }}
      />
      {(!!decor?.callouts.length || quake) && (
        <ul class='explorer-scene-callouts' aria-label='Scene callouts'>
          {decor?.callouts.map((sprite) => 'text' in sprite && <li key={sprite.id}>{sprite.text}</li>)}
          {quake?.labels.map(({ text, note }, index) => (
            <li key={`quake-${index}`}>{note ? `${text}: ${note}` : text}</li>
          ))}
        </ul>
      )}
    </>
  );
}
