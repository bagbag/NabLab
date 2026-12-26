import { useLayoutEffect, useRef } from 'preact/hooks';

import { causticSettings } from '../looks';
import {
  sodGaugePositions,
  type DecorProp,
  type HatchbackDrag,
  type LbmWingCoefficients,
  type SodPressure,
} from '../model/scene-presentation';
import { measuredViewRaster, type ViewPoint, type ViewTransform } from '../model/view-transform';
import { paintCampfire } from './campfire-skin';
import { paintEmitterSkin, paintRadioScale, type EmitterSkin } from './emitter-skin';
import { paintGrowthSkin } from './growth-skin';
import {
  paintHatchback,
  paintSmokeRake,
  paintWindTunnel,
  type HatchbackSkin,
  type smokeRake,
  type TunnelSkin,
} from './hatchback-skin';
import { emitterBarWidth } from './lens-skin-plan';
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
import type { SolarSkin } from './solar-skin-plan';
import { paintWater } from './water-skin';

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
  metalPlate?: SkinBox;
  glassTube?: SkinBox & Readonly<{ diaphragm?: number; gaugeMax: number }>;
  car?: HatchbackSkin;
  tunnel?: TunnelSkin;
  quake?: QuakeSkin;
  glassLens?: Readonly<{ outline: readonly ViewPoint[]; index: number }>;
  emitterBar?: readonly [ViewPoint, ViewPoint];
  wireCurrent?: number;
  solar?: SolarSkin;
  optic?: OpticSkin;
  device?: EmitterSkin;
  petriDish?: SkinBox & Readonly<{ feed: number; kill: number }>;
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
      cap?: number;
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
    sodPressure?: SodPressure;
    hatchbackDrag?: HatchbackDrag;
    lbmWingCoefficients?: LbmWingCoefficients;
    smokeRake?: ReturnType<typeof smokeRake>;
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
  const { halfWidth, halfHeight, rotation } = plate;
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
  context.roundRect(
    -halfWidth,
    -halfHeight,
    halfWidth * 2,
    halfHeight * 2,
    Math.min(2, halfWidth / 2, halfHeight / 2),
  );
  context.fillStyle = sweep;
  context.fill();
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
  context.strokeStyle = marker.selected ? '#fff' : '#bce6f6';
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
  context.lineWidth = 2;
  context.stroke();
  const text = `Glass · n ${index.toFixed(2)}`;
  const labelX = right + context.measureText(text).width / 2 + 14;
  paintSkinLabel(context, text, labelX, marker.y + 18);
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
  [a, b]: NonNullable<SourceMarker['emitterBar']>,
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
  const text = 'Plane-wave source';
  const labelX = (a.x + b.x) / 2 + width / 2 + context.measureText(text).width / 2 + 14;
  paintSkinLabel(context, text, labelX, (a.y + b.y) / 2 - 23);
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
  paintSkinLabel(context, 'Dipole · bar magnet', marker.x, marker.y + verticalReach + 7);
}

function paintSolarDecor(context: CanvasRenderingContext2D, markers: readonly SourceMarker[]) {
  context.lineWidth = 1;
  for (const { solar, color } of markers) {
    const orbit = solar?.orbit;
    if (orbit) {
      context.beginPath();
      context.ellipse(orbit.x, orbit.y, orbit.rx, orbit.ry, orbit.rotation, 0, 2 * Math.PI);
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

function paintSolarBody(context: CanvasRenderingContext2D, marker: SourceMarker, body: SolarSkin) {
  context.beginPath();
  context.arc(marker.x, marker.y, body.radius, 0, 2 * Math.PI);
  context.fillStyle = marker.color;
  context.fill();
  context.strokeStyle = marker.selected ? '#f5f0e8' : marker.color;
  context.lineWidth = 1;
  context.stroke();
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
  { halfWidth, halfHeight, rotation, feed, kill }: NonNullable<SourceMarker['petriDish']>,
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
  paintSkinLabel(context, `Petri dish · feed ${feed} · kill ${kill}`, marker.x, top + 8);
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
  { halfWidth, halfHeight, cornerRadius, rotation, kind, cap, clip }: NonNullable<SourceMarker['boundWall']>,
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
  if (partition) {
    // Only tips that reach into the grid show a grip; the wall remains the drag target.
    const arrowWidth = Math.min(halfWidth * 0.55, 5);
    if (halfHeight > 15 && arrowWidth >= 2) {
      context.strokeStyle = '#ffe0a2';
      context.lineWidth = 2;
      context.lineCap = 'round';
      for (const sign of [-1, 1]) {
        const y = sign * (halfHeight - 12);
        context.beginPath();
        context.moveTo(-arrowWidth, y + 4 * sign);
        context.lineTo(0, y);
        context.lineTo(arrowWidth, y + 4 * sign);
        context.stroke();
      }
    }
  }
  context.restore();
  if (cap !== undefined && hitsOrientedBox(marker, clip)) {
    paintSkinLabel(context, `Potential cap · ${Number(cap.toPrecision(3))} rad/s`, marker.x, marker.y + 14);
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
  depth: number,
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
  const text = `Pool floor · depth ${Number(depth.toPrecision(3))}`;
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
  const campfires =
    decor?.callouts.flatMap((sprite) => ('campfire' in sprite ? [sprite.campfire] : [])) ?? [];
  for (const fire of campfires) {
    paintCampfire(context, fire, new Set(markers.flatMap(({ id, selected }) => (selected ? [id] : []))));
    [fire.id, ...fire.logs.map(({ id }) => id), ...fire.unseen].forEach((id) => drawn.add(id));
  }
  for (const sprite of decor?.callouts ?? []) {
    if ('growth' in sprite) {
      paintGrowthSkin(
        context,
        sprite.growth,
        new Set(markers.flatMap(({ id, selected }) => (selected ? [id] : []))),
      );
      sprite.growth.covers.forEach((id) => drawn.add(id));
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
  const drag = decor?.hatchbackDrag;
  const peak = drag ? Math.max(...drag.forces.map(({ force }) => Math.abs(force))) : 0;
  if (decor?.smokeRake && markers.some(({ tunnel }) => tunnel)) {
    paintSmokeRake(context, decor.smokeRake, decor.view);
  }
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
    if (marker.tunnel) {
      paintWindTunnel(context, marker.tunnel);
      if (!marker.selected) {
        continue;
      }
    }
    if (marker.car) {
      const force = drag?.forces.find(({ body }) => body === marker.id)?.force;
      paintHatchback(context, marker.car, marker.selected, marker.color, force, peak, drag?.axis ?? 0);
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
      paintSkinLabel(context, marker.device.label, marker.x, marker.y + 14);
      continue;
    }
    if (marker.solar) {
      paintSolarBody(context, marker, marker.solar);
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
        paintSkinLabel(context, 'Repeats on hit', gun.x, gun.y + 35);
      }
      const detectorLabelX = detector.x - detector.halfWidth - context.measureText('Detector').width / 2 - 12;
      const detectorTop = detector.y - Math.abs(Math.cos(detector.rotation)) * detector.halfHeight;
      paintSkinLabel(context, 'Detector', detectorLabelX, Math.max(8, detectorTop + 8));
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
      paintPoolRim(context, marker, marker.poolRim, decor?.poolDepth ?? causticSettings.depth.value);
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
    if (marker.glassTube) {
      const { halfWidth, halfHeight, rotation, diaphragm, gaugeMax } = marker.glassTube;
      const cap = Math.min(12, halfHeight * 0.3);
      const radius = Math.min(cap, halfWidth);
      context.save();
      context.translate(marker.x, marker.y);
      context.rotate(rotation);
      context.fillStyle = '#bad4ef17';
      context.strokeStyle = marker.selected ? '#fff' : '#d5ebf4ca';
      context.lineWidth = marker.selected ? 2 : 1.5;
      context.beginPath();
      context.roundRect(-halfWidth, -halfHeight, 2 * halfWidth, 2 * halfHeight, radius);
      context.fill();
      context.stroke();
      context.fillStyle = '#7d8fa6';
      for (const x of [-halfWidth, halfWidth - cap]) {
        context.beginPath();
        context.roundRect(x, -halfHeight, cap, 2 * halfHeight, cap / 3);
        context.fill();
        context.stroke();
      }
      if (diaphragm !== undefined) {
        context.save();
        context.strokeStyle = '#f1f5ffb3';
        context.lineWidth = 1.5;
        context.setLineDash([4, 3]);
        context.beginPath();
        context.moveTo(diaphragm, -halfHeight);
        for (let step = 1; step <= 6; step++) {
          const x = step === 6 ? diaphragm : diaphragm + (step % 2 ? -3 : 3);
          context.lineTo(x, -halfHeight + (step * halfHeight) / 3);
        }
        context.stroke();
        context.restore();
        context.font = '12px "IBM Plex Sans", system-ui, sans-serif';
        context.fillStyle = '#f1f5ff';
        context.fillText('Burst diaphragm', diaphragm, -halfHeight - 9);
      }
      const pressure = decor?.sodPressure;
      if (halfWidth >= 46 && pressure?.grid === marker.id) {
        for (const [index, position] of sodGaugePositions.entries()) {
          const x = (2 * position - 1) * halfWidth;
          const y = -halfHeight - 44;
          const value = pressure.values[index]!;
          const angle = (1 + Math.min(value / gaugeMax, 1)) * Math.PI;
          context.beginPath();
          context.moveTo(x, y + 17);
          context.lineTo(x, -halfHeight);
          context.strokeStyle = '#8f9dad';
          context.lineWidth = 2;
          context.stroke();
          context.beginPath();
          context.arc(x, y, 18, 0, 2 * Math.PI);
          context.fillStyle = '#f4f1ea';
          context.fill();
          context.stroke();
          context.beginPath();
          context.moveTo(x, y);
          context.lineTo(x + 13 * Math.cos(angle), y + 13 * Math.sin(angle));
          context.strokeStyle = '#c03936';
          context.stroke();
          context.font = '12px "IBM Plex Mono", monospace';
          context.fillStyle = '#f4f1ea';
          context.fillText(`p ${value.toPrecision(3)}`, x, y - 23);
        }
      }
      context.restore();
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
  const pressure = decor?.sodPressure;
  const wingCoefficients = decor?.lbmWingCoefficients;
  const wingCoefficientText =
    wingCoefficients &&
    (wingCoefficients.drag === undefined || wingCoefficients.lift === undefined
      ? 'Wing Cd / Cl unavailable'
      : `Wing Cd ${wingCoefficients.drag.toPrecision(3)} · Cl ${wingCoefficients.lift.toPrecision(3)} · L ${wingCoefficients.referenceLength.toPrecision(3)}`);
  const room = decor?.callouts.find((sprite) => 'room' in sprite)?.room;
  const cars = markers.filter(({ car }) => car);
  const quake = markers.find((marker) => marker.quake)?.quake;
  const hasDiaphragm = markers.some(({ glassTube }) => glassTube?.diaphragm !== undefined);
  const hasGauges =
    pressure &&
    markers.some(({ id, glassTube }) => id === pressure.grid && glassTube && glassTube.halfWidth >= 46);
  // Plans are rebuilt every frame, mostly to the same picture, so repaint by content. Late web fonts count as a change.
  const painted = JSON.stringify([markers, badges, decor, document.fonts.status]);
  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext('2d');
    if (!canvas || !context) {
      return;
    }
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.clearRect(0, 0, canvas.width, canvas.height);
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
        data-hatchbacks={cars.length || undefined}
        data-wind-tunnel={markers.some(({ tunnel }) => tunnel) || undefined}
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
      {wingCoefficientText && (
        <output
          class='explorer-wing-coefficients'
          aria-label='Wind Tunnel wing coefficients'
          data-wing-coefficients
        >
          {wingCoefficientText}
        </output>
      )}
      {(hasDiaphragm ||
        hasGauges ||
        !!decor?.callouts.length ||
        quake ||
        (cars.length > 0 && decor?.hatchbackDrag)) && (
        <ul class='explorer-scene-callouts' aria-label='Scene callouts'>
          {hasDiaphragm && <li>Burst diaphragm</li>}
          {hasGauges && (
            <>
              <li>Left pressure {pressure.values[0].toPrecision(3)}</li>
              <li>Right pressure {pressure.values[1].toPrecision(3)}</li>
            </>
          )}
          {decor?.callouts.map((sprite) => 'text' in sprite && <li key={sprite.id}>{sprite.text}</li>)}
          {quake?.labels.map(({ text, note }, index) => (
            <li key={`quake-${index}`}>{note ? `${text}: ${note}` : text}</li>
          ))}
          {decor?.hatchbackDrag?.forces.map(({ body, force }) => {
            const car = cars.find(({ id }) => id === body)?.car;
            return (
              car && (
                <li key={body} data-drag-force={force}>
                  {car.name} drag {force.toPrecision(2)}
                </li>
              )
            );
          })}
        </ul>
      )}
    </>
  );
}
