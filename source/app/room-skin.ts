import { roomCelsius, roomLayout, type RoomOpening } from '../model/scene-presentation';
import type { ViewTransform } from '../model/view-transform';
import { wordSize } from './skin-pens';
import type { Grab } from './source-marker-plan';

type Box = Readonly<{ x: number; y: number; halfWidth: number; halfHeight: number; rotation: number }>;
/** One thing that works on the room's air, drawn on the shape bound to its role; `level` is its setting, -1..1. */
export type RoomDevice = Box &
  Readonly<{ id: string; kind: 'air conditioner' | 'radiator' | 'window'; on: boolean; level: number }> &
  Readonly<{ opening?: RoomOpening }>;
export type RoomSkin = Box &
  Readonly<{
    id: string;
    /** How far the grid goes on past the right-hand wall, with the outdoor air. */
    beyond: number;
    cell: number;
    outside: number;
    devices: readonly RoomDevice[];
  }>;

/** The air conditioner's unit, which a drag takes as much as its outlet, or nothing; `held` names what a drag holds. */
export function grabRoom(
  { devices }: RoomSkin,
  css: Readonly<{ x: number; y: number }>,
  held?: string,
): Grab | undefined {
  const unit = devices.find(({ kind }) => kind === 'air conditioner');
  if (!unit) {
    return undefined;
  }
  const { id, x, y, halfWidth, halfHeight } = unit;
  const inside = Math.abs(css.x - x) <= halfWidth && Math.abs(css.y - y) <= halfHeight;
  return (held === undefined ? inside : held === id)
    ? { id, ring: { kind: 'box', x, y, halfWidth, halfHeight, rotation: 0, cornerRadius: 8 } }
    : undefined;
}

const ink = '#22323e';
type Stops = readonly (readonly [number, string])[];

export function paintRoom(
  context: CanvasRenderingContext2D,
  room: RoomSkin,
  view: ViewTransform,
  selected: ReadonlySet<string>,
): void {
  const { cssWidth, cssHeight } = view.raster;
  const width = 2 * room.halfWidth;
  const left = -room.halfWidth;
  const top = -room.halfHeight;
  const floor = room.halfHeight;
  const at = (share: number) => left + share * width;
  const wall = 0.016 * width;
  const rect = (color: string, x: number, y: number, w: number, h: number) => {
    context.fillStyle = color;
    context.fillRect(x, y, w, h);
  };
  const round = (color: string | CanvasGradient, x: number, y: number, w: number, h: number, r: number) => {
    context.fillStyle = color;
    context.beginPath();
    context.roundRect(x, y, w, h, r);
    context.fill();
  };
  const oval = (color: string, x: number, y: number, rx: number, ry: number, turn = 0) => {
    context.fillStyle = color;
    context.beginPath();
    context.ellipse(x, y, rx, ry, turn, 0, 2 * Math.PI);
    context.fill();
  };
  const blend = (gradient: CanvasGradient, stops: Stops) => {
    stops.forEach(([offset, color]) => gradient.addColorStop(offset, color));
    return gradient;
  };
  const inBox = ({ x, y, rotation }: Box, paint: () => void) => {
    context.save();
    context.translate(x, y);
    context.rotate(rotation);
    paint();
    context.restore();
  };
  const mix = (cold: readonly number[], hot: readonly number[]) =>
    `rgb(${cold.map((c, i) => Math.round(c + (hot[i] - c) * ((room.outside + 1) / 2))).join()})`;

  // Everything but the room's air and the wall's gap is painted over the field, the outdoor air past the wall too: a soft
  // hole shows it at the window. The walls overlap the room's rim, whose cells hold no temperature.
  const rim = 1.5 * room.cell;
  const gap = room.devices.find(({ kind }) => kind === 'window');
  const facade = gap ? gap.x + gap.halfWidth - room.x : left + width;
  context.save();
  context.beginPath();
  context.rect(0, 0, cssWidth, cssHeight);
  inBox(room, () => context.rect(left + rim, top + rim, facade - left - rim, 2 * room.halfHeight - rim));
  context.clip('evenodd');
  context.fillStyle = blend(context.createLinearGradient(0, 0, 0, cssHeight), [
    [0, mix([40, 60, 82], [34, 62, 86])],
    [0.62, mix([112, 138, 160], [120, 128, 130])],
    [1, mix([176, 196, 210], [233, 160, 112])],
  ]);
  context.fillRect(0, 0, cssWidth, cssHeight);
  inBox(room, () => {
    const reach = 2 * (cssWidth + cssHeight);
    const ground = floor + 0.05 * width;
    const hills = (color: string, height: number, base: number, bend: number, phase: number) => {
      context.fillStyle = color;
      context.beginPath();
      context.moveTo(-3 * width, reach);
      for (let x = -3 * width; x <= 3 * width; x += width / 40) {
        const wave = (x / width) * bend + phase;
        context.lineTo(
          x,
          base - height * width * (1 + 0.6 * Math.sin(wave) + 0.3 * Math.sin(2.3 * wave + 1)),
        );
      }
      context.lineTo(3 * width, reach);
      context.fill();
    };
    hills(mix([150, 170, 184], [54, 78, 92]), 0.05, ground - 0.02 * width, 5, 1);
    hills(mix([196, 210, 219], [36, 56, 68]), 0.028, ground, 9, 3);
    rect(mix([214, 225, 232], [25, 41, 50]), -reach, ground, 2 * reach, reach);
    paintOutdoorAir();

    // Walls, ceiling and the floor under the air.
    const slab = 0.032 * width;
    rect('#3b505e', left - wall, top - wall, width + wall, 2 * room.halfHeight + wall + slab);
    round('#2b3d4a', left - 2.6 * wall, top - 2 * wall, width + 5.2 * wall, 1.3 * wall, 0.3 * wall);
    rect('#c9ad90', left, floor, width, slab);
    for (let board = 1; board < 12; board++) {
      rect('#b59879', at(board / 12), floor, Math.max(1, 0.0008 * width), slab);
    }
    rect('#2b3d4a', left - 2.2 * wall, floor + slab, width + 4.4 * wall, 1.4 * wall);
  });
  context.restore();

  inBox(room, () => {
    const feet = floor + 0.0068 * width;
    rect('#fbfcfa', left, floor - 0.007 * width, width, 0.007 * width);
    paintPicture();
    paintLamp(feet);
    paintPlant(feet);
    paintSofa(feet);
    paintOutdoors(feet);
    if (selected.has(room.id)) {
      context.strokeStyle = '#fff';
      context.lineWidth = 2;
      context.strokeRect(left, top, width, 2 * room.halfHeight);
    }
  });
  for (const device of room.devices) {
    inBox(device, () => {
      const { halfWidth, halfHeight } = device;
      if (device.kind === 'window') {
        paintWindow(device);
      } else if (device.kind === 'radiator') {
        paintRadiator(device);
      } else {
        paintAirConditioner(device);
      }
      if (selected.has(device.id)) {
        context.strokeStyle = '#fff';
        context.lineWidth = 2;
        context.strokeRect(-halfWidth - 3, -halfHeight - 3, 2 * halfWidth + 6, 2 * halfHeight + 6);
      }
    });
  }

  /**
   * The air outside is the field's, at the outside temperature: it shows round the window and melts into the sky before
   * the grid ends. `rect` draws the hole in the box's own coordinates.
   */
  function paintOutdoorAir() {
    if (!gap) {
      return;
    }
    const y = gap.y - room.y;
    const across = left + width + room.beyond - facade;
    const up = Math.min(y - top, floor - y);
    context.save();
    context.beginPath();
    context.rect(facade, top, across, floor - top);
    context.clip();
    context.translate(facade, y);
    context.scale(across, up);
    context.globalCompositeOperation = 'destination-out';
    context.fillStyle = blend(context.createRadialGradient(0, 0, 0, 0, 0, 1), [
      [0, 'rgba(0,0,0,1)'],
      [0.35, 'rgba(0,0,0,.75)'],
      [0.7, 'rgba(0,0,0,.25)'],
      [1, 'rgba(0,0,0,0)'],
    ]);
    context.fillRect(0, -1, 1, 2);
    context.restore();
  }

  function paintPicture() {
    const w = 0.115 * width,
      h = 0.74 * w,
      x = at(0.47),
      y = top + 0.09 * width;
    round('rgba(30,45,55,.14)', x + 0.003 * width, y + 0.004 * width, w, h, 2);
    rect('#fff', x, y, w, h);
    context.save();
    context.beginPath();
    context.rect(x + 0.07 * w, y + 0.09 * h, 0.86 * w, 0.82 * h);
    context.clip();
    rect('#dfe9e6', x, y, w, h);
    oval('#e9b26c', x + 0.66 * w, y + 0.42 * h, 0.15 * h, 0.15 * h);
    oval('#6b93a0', x + 0.32 * w, y + 0.98 * h, 0.46 * w, 0.38 * h);
    oval('#3f6672', x + 0.86 * w, y + 1.02 * h, 0.44 * w, 0.34 * h);
    context.restore();
    context.strokeStyle = ink;
    context.lineWidth = 0.0022 * width;
    context.strokeRect(x, y, w, h);
  }

  function paintLamp(feet: number) {
    const x = at(0.085),
      shade = feet - 0.27 * width,
      glow = 0.13 * width;
    context.fillStyle = blend(context.createRadialGradient(x, shade, 0, x, shade, glow), [
      [0, 'rgba(255,231,178,.75)'],
      [1, 'rgba(255,231,178,0)'],
    ]);
    context.save();
    context.beginPath();
    context.rect(left + rim, top, width, 2 * room.halfHeight);
    context.clip();
    context.fillRect(x - glow, shade - glow, 2 * glow, 2 * glow);
    context.restore();
    rect(ink, x - 0.0016 * width, shade, 0.0032 * width, feet - shade);
    round(ink, x - 0.02 * width, feet - 0.005 * width, 0.04 * width, 0.005 * width, 0.002 * width);
    context.fillStyle = '#fff3d3';
    context.strokeStyle = '#c9ad7c';
    context.lineWidth = 0.001 * width;
    context.beginPath();
    context.moveTo(x - 0.02 * width, shade - 0.022 * width);
    context.lineTo(x + 0.02 * width, shade - 0.022 * width);
    context.lineTo(x + 0.031 * width, shade + 0.018 * width);
    context.lineTo(x - 0.031 * width, shade + 0.018 * width);
    context.closePath();
    context.fill();
    context.stroke();
  }

  function paintPlant(feet: number) {
    const x = at(0.945);
    for (const [turn, length] of [
      [-0.75, 0.9],
      [-0.35, 1.15],
      [0, 1.25],
      [0.3, 1.1],
      [0.62, 0.85],
    ]) {
      context.save();
      context.translate(x, feet - 0.034 * width);
      context.rotate(turn);
      oval('#3f7361', 0, -0.05 * width * length, 0.0095 * width, 0.052 * width * length);
      context.restore();
    }
    context.fillStyle = '#8b5f4a';
    context.beginPath();
    context.moveTo(x - 0.02 * width, feet - 0.04 * width);
    context.lineTo(x + 0.02 * width, feet - 0.04 * width);
    context.lineTo(x + 0.015 * width, feet);
    context.lineTo(x - 0.015 * width, feet);
    context.fill();
  }

  function paintSofa(feet: number) {
    const w = roomLayout.sofa.width * width,
      h = roomLayout.sofa.height * width,
      x = at(roomLayout.sofa.x) - w / 2,
      y = feet - h;
    const part = (color: string, px: number, py: number, pw: number, ph: number, r: number) =>
      round(color, x + px * w, y + py * h, pw * w, ph * h, r * h);
    oval('rgba(30,45,55,.16)', x + w / 2, y + h, 0.53 * w, 0.05 * h);
    part('#38515c', 0.08, 0.88, 0.02, 0.12, 0);
    part('#38515c', 0.9, 0.88, 0.02, 0.12, 0);
    part('#4d7580', 0.05, 0, 0.9, 0.75, 0.14);
    part('#5b8793', 0.105, 0.08, 0.385, 0.5, 0.09);
    part('#5b8793', 0.51, 0.08, 0.385, 0.5, 0.09);
    part('#6a97a2', 0.09, 0.5, 0.405, 0.24, 0.07);
    part('#6a97a2', 0.505, 0.5, 0.405, 0.24, 0.07);
    part('#466b76', 0.05, 0.7, 0.9, 0.2, 0.05);
    part('#53808b', 0, 0.3, 0.11, 0.6, 0.11);
    part('#53808b', 0.89, 0.3, 0.11, 0.6, 0.11);
    context.save();
    context.translate(x + 0.2 * w, y + 0.38 * h);
    context.rotate(-0.18);
    round('#e0b56b', -0.15 * h, -0.15 * h, 0.3 * h, 0.3 * h, 0.05 * h);
    context.restore();
  }

  /** What says that the air past the wall is outdoors: a shrub on the ground and the temperature there. */
  function paintOutdoors(feet: number) {
    const x = left + width + 0.5 * room.beyond;
    for (const [dx, dy, r] of [
      [-0.022, 0.016, 0.022],
      [0.022, 0.018, 0.024],
      [0, 0.034, 0.03],
    ]) {
      oval('#3f7361', x + dx * width, feet - dy * width, r * width, r * width);
    }
    const label = `${Math.round(roomCelsius.zero + roomCelsius.perUnit * room.outside)}° outside`;
    const size = wordSize(0.018 * width);
    context.font = `600 ${size}px "IBM Plex Sans", system-ui, sans-serif`;
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    const w = context.measureText(label).width + 1.3 * size;
    const y = top + 0.036 * width;
    round('rgba(19,33,44,.85)', x - w / 2, y - 0.9 * size, w, 1.8 * size, 0.9 * size);
    context.fillStyle = '#fff';
    context.fillText(label, x, y);
  }

  /** The right-hand wall with the window's gap, `halfWidth` its thickness, and the sash in it. */
  function paintWindow({ y, halfWidth, halfHeight, opening }: RoomDevice) {
    const thick = 2 * halfWidth,
      h = 2 * halfHeight,
      above = y - halfHeight - (room.y - room.halfHeight),
      below = room.y + room.halfHeight - (y + halfHeight),
      glass = mix([140, 180, 204], [214, 196, 184]);
    rect('#3b505e', -halfWidth, -halfHeight - above, thick, above);
    rect('#3b505e', -halfWidth, halfHeight, thick, below + 0.032 * width);
    rect('#fbfcfa', -thick, -halfHeight - 0.25 * thick, 2 * thick, 0.25 * thick);
    rect('#fbfcfa', -1.5 * thick, halfHeight, 3 * thick, 0.25 * thick);
    if (opening === 'tilted') {
      // The reveal the tilted sash still closes, where the grid holds a solid.
      rect('#e3eaec', -halfWidth, -halfHeight + h / 4, thick, (3 * h) / 4);
    }
    context.save();
    // Hinged at the sill to tilt, swung into the room to stand wide open.
    context.translate(-0.3 * halfWidth, halfHeight);
    context.rotate(opening === 'tilted' ? -Math.atan((0.25 * h) / (3 * thick)) / 3 : 0);
    if (opening === 'open') {
      context.globalAlpha = 0.55;
      context.translate(-2.2 * thick, 0);
      context.transform(1, -0.18, 0, 1, 0, 0);
      rect('#fbfcfa', -0.3 * thick, -h, 2 * thick, h);
      rect(glass, 0, -h + 0.3 * thick, 1.4 * thick, h - 0.6 * thick);
    } else {
      rect('#fbfcfa', -0.35 * thick, -h, 0.7 * thick, h);
      rect(glass, -0.12 * thick, -h + 0.4 * thick, 0.24 * thick, h - 0.8 * thick);
    }
    context.restore();
  }

  function paintRadiator({ halfWidth, halfHeight, on }: RoomDevice) {
    const w = 2 * halfWidth,
      h = 2 * halfHeight,
      x = -halfWidth,
      y = -halfHeight,
      fins = 11;
    round('rgba(30,45,55,.14)', x + 0.02 * w, y + 0.08 * h, w, 0.84 * h, 0.06 * h);
    for (let fin = 0; fin < fins; fin++) {
      const at = x + (w * fin) / fins;
      const gradient = blend(context.createLinearGradient(at, 0, at + w / fins, 0), [
        [0, '#fff'],
        [0.45, on ? '#ee8c5c' : '#f4f6f5'],
        [1, on ? '#c9603c' : '#c4cdcf'],
      ]);
      round(gradient, at + 0.006 * w, y, w / fins - 0.012 * w, 0.92 * h, 0.05 * h);
    }
    for (const bar of [0.14, 0.72]) {
      rect(on ? '#c9603c' : '#c4cdcf', x + 0.02 * w, y + bar * h, 0.96 * w, 0.045 * h);
    }
    rect('#9aa7ad', x + 0.08 * w, y + 0.9 * h, 0.025 * w, 0.12 * h);
    rect('#9aa7ad', x + 0.9 * w, y + 0.9 * h, 0.025 * w, 0.12 * h);
    round(ink, x - 0.055 * w, y + 0.73 * h, 0.05 * w, 0.1 * h, 2);
  }

  function paintAirConditioner({ halfWidth, halfHeight, on, level }: RoomDevice) {
    const w = 2 * halfWidth,
      h = 2 * halfHeight,
      x = -halfWidth,
      y = -halfHeight;
    round('rgba(30,45,55,.16)', x + 0.01 * w, y + 0.06 * h, w, h, 0.24 * h);
    round(
      blend(context.createLinearGradient(0, y, 0, y + h), [
        [0, '#fff'],
        [1, '#e8edee'],
      ]),
      x,
      y,
      w,
      h,
      0.24 * h,
    );
    context.strokeStyle = 'rgba(34,50,62,.3)';
    context.lineWidth = 1.2;
    context.stroke();
    round('#d3dbde', x + 0.05 * w, y + 0.13 * h, 0.9 * w, 0.05 * h, 2);
    round(on ? ink : '#c3cdd1', x + 0.05 * w, y + 0.74 * h, 0.9 * w, 0.16 * h, 0.07 * h);
    if (on) {
      context.fillStyle = '#fff';
      context.beginPath();
      context.moveTo(x + 0.05 * w, y + 0.9 * h);
      context.lineTo(x + 0.95 * w, y + 0.9 * h);
      context.lineTo(x + 0.97 * w, y + 1.03 * h);
      context.lineTo(x + 0.07 * w, y + 1.03 * h);
      context.fill();
      context.fillStyle = '#1f6fb8';
      context.font = `600 ${0.32 * h}px "IBM Plex Sans", system-ui, sans-serif`;
      context.textAlign = 'right';
      context.textBaseline = 'middle';
      context.fillText(
        `${Math.round(roomCelsius.zero + roomCelsius.perUnit * level)}°`,
        x + 0.94 * w,
        y + 0.45 * h,
      );
    } else {
      oval('#aab6bc', x + 0.92 * w, y + 0.45 * h, 0.06 * h, 0.06 * h);
    }
  }
}
