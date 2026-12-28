import { roomCelsius, type RoomOpening } from '../model/scene-presentation';
import type { ViewTransform } from '../model/view-transform';
import { paintGarden, paintHome } from './home-pictures';
import { pill } from './skin-pens';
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
    /** A metre in CSS px. */
    metre: number;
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
    ? { id, ring: { kind: 'box', x, y, halfWidth, halfHeight, rotation: 0, cornerRadius: 4 } }
    : undefined;
}

const steelDark = '#77858d',
  aluminium = '#dfe5e8',
  ink = '#22323e';
type Stops = readonly (readonly [number, string])[];

export function paintRoom(
  context: CanvasRenderingContext2D,
  room: RoomSkin,
  view: ViewTransform,
  selected: ReadonlySet<string>,
): void {
  const { cssWidth, cssHeight } = view.raster,
    { metre } = room,
    width = 2 * room.halfWidth,
    left = -room.halfWidth,
    right = room.halfWidth,
    top = -room.halfHeight,
    floor = room.halfHeight,
    gap = room.devices.find(({ kind }) => kind === 'window'),
    celsius = roomCelsius.zero + roomCelsius.perUnit * room.outside;
  const rect = (color: string | CanvasGradient, x: number, y: number, w: number, h: number) => {
    context.fillStyle = color;
    context.fillRect(x, y, w, h);
  };
  const round = (color: string | CanvasGradient, x: number, y: number, w: number, h: number, r: number) => {
    context.fillStyle = color;
    context.beginPath();
    context.roundRect(x, y, w, h, r);
    context.fill();
  };
  const oval = (color: string | CanvasGradient, x: number, y: number, rx: number, ry: number) => {
    context.fillStyle = color;
    context.beginPath();
    context.ellipse(x, y, rx, ry, 0, 0, 2 * Math.PI);
    context.fill();
  };
  const line = (color: string, wide: number, points: readonly (readonly [number, number])[]) => {
    context.strokeStyle = color;
    context.lineWidth = wide;
    context.beginPath();
    points.forEach(([x, y], k) => (k ? context.lineTo(x, y) : context.moveTo(x, y)));
    context.stroke();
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
  // The garden lies over all but the air in the room and in the window's gap, and lets the outdoor air show by the window.
  // The room's picture is clear to its air.
  inBox(room, () => {
    context.save();
    context.beginPath();
    const reach = 2 * (cssWidth + cssHeight);
    context.rect(-reach, -reach, 2 * reach, 2 * reach);
    context.rect(left, top, width, floor - top);
    if (gap) {
      context.rect(right, gap.y - room.y - gap.halfHeight, 2 * gap.halfWidth, 2 * gap.halfHeight);
    }
    context.clip('evenodd');
    inMetres(() => paintGarden(context, 'lounge', celsius, reach / metre));
    paintOutdoorAir();
    context.restore();
    inMetres(() => paintHome(context, 'lounge'));
  });

  inBox(room, () => {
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
  inBox(room, () =>
    pill(
      context,
      1,
      right + 2 * (gap?.halfWidth ?? 0) + 0.55 * metre,
      top + 0.24 * metre,
      `${Math.round(celsius)} °C outside`,
    ),
  );

  /** Paints in metres from the foot of the room's left-hand wall. */
  function inMetres(paint: () => void) {
    context.save();
    context.translate(left, floor);
    context.scale(metre, metre);
    paint();
    context.restore();
  }

  /** The air outside is the field's own: it shows by the window and melts into the garden before the grid ends. */
  function paintOutdoorAir() {
    if (!gap) {
      return;
    }
    const y = gap.y - room.y,
      from = right + 2 * gap.halfWidth;
    context.save();
    context.beginPath();
    context.rect(from, top, right + room.beyond - from, floor - top);
    context.clip();
    context.translate(from, y);
    context.scale(right + room.beyond - from, Math.min(y - top, floor - y));
    context.globalCompositeOperation = 'destination-out';
    context.fillStyle = blend(context.createRadialGradient(0, 0, 0, 0, 0, 1), [
      [0, 'rgba(0,0,0,.6)'],
      [0.35, 'rgba(0,0,0,.42)'],
      [0.7, 'rgba(0,0,0,.14)'],
      [1, 'rgba(0,0,0,0)'],
    ]);
    context.fillRect(0, -1, 1, 2);
    context.restore();
  }

  /** The sash in the outer wall's gap, `halfWidth` its thickness. */
  function paintWindow({ halfWidth, halfHeight, opening }: RoomDevice) {
    const thick = 2 * halfWidth,
      h = 2 * halfHeight,
      frame = 0.28 * thick,
      glass = 'rgba(158,196,214,.9)';
    // The fixed frame round the gap and the sill in the room.
    rect(aluminium, -halfWidth - 0.1 * thick, -halfHeight - frame, 1.2 * thick, frame);
    rect(aluminium, -halfWidth - 0.7 * thick, halfHeight, 1.8 * thick, frame);
    rect(steelDark, -halfWidth - 0.7 * thick, halfHeight + frame, 1.8 * thick, 1);
    if (opening === 'tilted') {
      // The reveal the tilted sash still closes, where the grid holds a solid.
      rect('#cfd8dc', -halfWidth, -halfHeight + h / 4, thick, (3 * h) / 4);
    }
    context.save();
    // Hinged at the sill to tilt, swung into the room to stand wide open.
    context.translate(-0.3 * halfWidth, halfHeight);
    context.rotate(opening === 'tilted' ? -Math.atan((0.25 * h) / (3 * thick)) / 3 : 0);
    if (opening === 'open') {
      context.globalAlpha = 0.6;
      context.translate(-2.2 * thick, 0);
      context.transform(1, -0.18, 0, 1, 0, 0);
      rect(aluminium, -0.3 * thick, -h, 2 * thick, h);
      rect(glass, 0, -h + 0.3 * thick, 1.4 * thick, h - 0.6 * thick);
    } else {
      // Two panes in their frame, cut open.
      rect(aluminium, -0.35 * thick, -h, 0.7 * thick, 0.6 * thick);
      rect(aluminium, -0.35 * thick, -0.6 * thick, 0.7 * thick, 0.6 * thick);
      rect('#f2f6f7', -0.2 * thick, -h + 0.6 * thick, 0.4 * thick, h - 1.2 * thick);
      for (const x of [-0.26, 0.12]) {
        rect('#6f9fb4', x * thick, -h + 0.5 * thick, 0.14 * thick, h - thick);
      }
      line(steelDark, 1, [
        [-0.35 * thick, 0],
        [-0.35 * thick, -h],
      ]);
      rect(ink, -0.8 * thick, -0.52 * h, 0.45 * thick, 0.12 * thick);
      rect(ink, -0.8 * thick, -0.52 * h, 0.14 * thick, 0.09 * h);
    }
    context.restore();
  }

  /** A plate radiator on its stand, with the pipes to the floor. */
  function paintRadiator({ y: middle, halfWidth, halfHeight, on }: RoomDevice) {
    const w = 2 * halfWidth,
      h = 2 * halfHeight,
      x = -halfWidth,
      y = -halfHeight,
      down = room.y + room.halfHeight - middle,
      bars = 22;
    oval('rgba(20,32,40,.2)', 0, down, 0.52 * w, 0.025 * metre);
    for (const foot of [0.1, 0.88]) {
      rect('#88959d', x + foot * w, y + 0.6 * h, 0.02 * w, down - y - 0.6 * h);
    }
    for (const [k, color] of ['#eeebe4', '#d9d6ce'].entries()) {
      const pipe = x - (0.035 + 0.03 * k) * w;
      line(color, 0.025 * metre, [
        [x + 0.02 * w, y + (k ? 0.93 : 0.12) * h],
        [pipe, y + (k ? 0.93 : 0.12) * h],
        [pipe, down],
      ]);
    }
    round(
      blend(context.createLinearGradient(0, y, 0, y + h), [
        [0, on ? '#fbf3ea' : '#f7f7f4'],
        [1, on ? '#e6d3c2' : '#d3d5d2'],
      ]),
      x,
      y,
      w,
      h,
      0.02 * h,
    );
    for (let bar = 0; bar < bars; bar++) {
      const at = x + ((bar + 0.5) / bars) * w;
      rect(
        on ? 'rgba(150,92,58,.3)' : 'rgba(80,88,90,.26)',
        at - 0.008 * w,
        y + 0.12 * h,
        0.006 * w,
        0.76 * h,
      );
      rect('rgba(255,255,255,.6)', at, y + 0.12 * h, 0.006 * w, 0.76 * h);
    }
    // The grille the warm air leaves by.
    rect('#5d6b73', x, y, w, 0.045 * h);
    for (let slot = 0; slot < 40; slot++) {
      rect('#dbe1e4', x + ((slot + 0.2) / 40) * w, y, (0.5 / 40) * w, 0.045 * h);
    }
    context.strokeStyle = 'rgba(34,50,62,.45)';
    context.lineWidth = 1;
    context.strokeRect(x, y, w, h);
    // The thermostat's valve.
    round(on ? '#c9532b' : '#5d6b73', x - 0.05 * w, y + 0.08 * h, 0.05 * w, 0.08 * h, 2);
  }

  /** The wall unit on its rail, with the pipes to the ceiling. */
  function paintAirConditioner({ y: middle, halfWidth, halfHeight, on, level }: RoomDevice) {
    const w = 2 * halfWidth,
      h = 2 * halfHeight,
      x = -halfWidth,
      y = -halfHeight,
      up = room.y - room.halfHeight - middle;
    if (up < y) {
      // The pipes run up to the ceiling behind a cover.
      rect('#e9e8e3', x + 0.07 * w, up, 0.075 * metre, y - up);
      rect('rgba(60,66,66,.28)', x + 0.07 * w + 0.06 * metre, up, 0.015 * metre, y - up);
    }
    round('rgba(20,32,40,.2)', x + 0.008 * w, y + 0.06 * h, w, h, 0.08 * h);
    round(
      blend(context.createLinearGradient(0, y, 0, y + h), [
        [0, '#fbfcfc'],
        [0.7, '#e3e9eb'],
        [1, '#b9c4c9'],
      ]),
      x,
      y,
      w,
      h,
      0.08 * h,
    );
    context.strokeStyle = 'rgba(34,50,62,.5)';
    context.lineWidth = 1;
    context.stroke();
    // The intake's grille on top, and the blade in the outlet.
    for (let slot = 0; slot < 5; slot++) {
      rect('rgba(34,50,62,.22)', x + 0.03 * w, y + (0.06 + 0.035 * slot) * h, 0.94 * w, 1);
    }
    rect(on ? '#1c2830' : '#7b8890', x + 0.04 * w, y + 0.73 * h, 0.92 * w, 0.18 * h);
    rect(aluminium, x + 0.05 * w, y + (on ? 0.86 : 0.78) * h, 0.9 * w, 0.045 * h);
    oval(on ? '#46c07a' : '#8b98a0', x + 0.8 * w, y + 0.52 * h, 0.022 * h, 0.022 * h);
    // The temperature that is set shines through its front.
    context.fillStyle = on ? '#2f7fae' : '#9aa3a6';
    context.font = `600 ${0.15 * h}px "IBM Plex Sans", system-ui, sans-serif`;
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    context.fillText(
      on ? `${Math.round(roomCelsius.zero + roomCelsius.perUnit * level)} °C` : 'off',
      x + 0.87 * w,
      y + 0.52 * h,
    );
  }
}
