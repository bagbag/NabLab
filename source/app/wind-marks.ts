import { compositionTransformPoint, type CompositionFrame } from '../composition';
import type { GridFieldObject } from '../model/field-document';
import { pivotShare, turnedPlace, wingHoles, wingTufts } from '../model/naca-wing';
import { viewWorldToCss, type ViewPoint, type ViewTransform } from '../model/view-transform';
import { labSetup, seenAt, windLab, wingHub } from '../model/wind-lab';
import type { WingSkin } from '../runtime/wind-holes';

/** What is written and drawn over the laboratory's picture, in CSS pixels: elements on the page, strokes in a still. */
export type WindMark =
  | Readonly<{ kind: 'line'; points: readonly ViewPoint[]; color: string; width: number; closed?: true }>
  | Readonly<{ kind: 'dot'; at: ViewPoint; radius: number; color: string }>
  | Readonly<{
      kind: 'text';
      at: ViewPoint;
      text: string;
      size: number;
      color: string;
      anchor: 'start' | 'middle' | 'end';
    }>;

const pale = '#dfe8ea',
  dim = '#8fa1a8',
  yarn = '#f3e27a',
  metalHole = '#0d1316';

/** Suction blue, overpressure red, the stronger the brighter; `pressure` is a share of the oncoming wind's own. */
export function pressureColor(pressure: number): string {
  const mix = (from: readonly number[], to: readonly number[], share: number) =>
    `rgb(${from.map((value, k) => Math.round(value + (to[k] - value) * Math.min(1, share))).join(' ')})`;
  return pressure < 0
    ? mix([70, 110, 130], [90, 215, 255], -pressure / 1.2)
    : mix([130, 90, 80], [245, 110, 72], pressure / 0.8);
}

/** The scale of the pressure arrows: this long for the oncoming wind's own pressure, and where even a hole without any shows. */
const pressureLength = 0.04,
  pressureLeast = 0.003,
  tuftLength = 0.036;

/** The numbers on the back wall and on the angle scale, and what the model is. */
export function roomMarks(
  grid: GridFieldObject,
  frame: CompositionFrame,
  view: ViewTransform,
): readonly WindMark[] {
  const setup = labSetup(grid.grid);
  if (!setup) {
    return [];
  }
  const { css, unit } = labView(frame, view),
    size = (at: number, least: number) => Math.max(least, at * unit),
    deep = (x: number, y: number, share: number) => css(seenAt(x, y, share)),
    wing = setup === 'wing',
    centimetres = Array.from({ length: 8 }, (_, k) => 10 * k - 20),
    tail = (1 - pivotShare) * grid.grid.params.chord + 0.0355;
  return [
    ...centimetres.map((cm): WindMark => {
      const at = deep(windLab.zero + cm * windLab.centimetre, wing ? 0.842 : 0.03, windLab.wall);
      return {
        kind: 'text',
        at: { x: at.x + 4 * unit, y: at.y },
        text: `${cm}${cm === 50 ? ' cm' : ''}`.replace('-', '−'),
        size: size(13, 9),
        color: dim,
        anchor: 'start',
      };
    }),
    {
      kind: 'text',
      at: deep(0.945, wing ? 0.058 : 0.085, windLab.wall),
      text: wing
        ? `NACA 0012, chord ${Math.round(grid.grid.params.chord / windLab.centimetre)} cm`
        : 'Models at 1 : 4.6 on a moving belt',
      size: size(17, 11),
      color: pale,
      anchor: 'end',
    },
    ...(wing ? [0, 5, 10, 15, 20, 25, 30] : []).map((angle): WindMark => {
      const radians = (angle * Math.PI) / 180,
        at = deep(wingHub.x + tail * Math.cos(radians), wingHub.y + tail * Math.sin(radians), windLab.mount);
      return {
        kind: 'text',
        at: { x: at.x, y: at.y + 4.5 * unit },
        text: `${angle}${angle === 30 ? '°' : ''}`,
        size: size(13.5, 9),
        color: pale,
        anchor: 'middle',
      };
    }),
  ];
}

/** From the section's own places to CSS pixels; `unit` is 1 where the section stands 1440 pixels a unit, as it was drawn for. */
function labView(frame: CompositionFrame, view: ViewTransform) {
  return {
    css: ({ x, y }: ViewPoint) =>
      viewWorldToCss(
        view,
        compositionTransformPoint(frame, 0.5 + x - windLab.middle.x, 0.5 + y - windLab.middle.y),
      ),
    unit: (view.pixelsPerWorld * frame.size) / 1440,
  };
}

/** The pressure on the wing's skin, its tufts, and where the air leaves it, at its tilt in degrees. */
export function skinMarks(
  grid: GridFieldObject,
  frame: CompositionFrame,
  view: ViewTransform,
  tilt: number,
  { pressures, tufts, leaves }: WingSkin,
): readonly WindMark[] {
  const { chord } = grid.grid.params,
    { css, unit } = labView(frame, view),
    angle = (tilt * Math.PI) / 180,
    turn = ({ x, y }: ViewPoint) => ({
      x: x * Math.cos(angle) - y * Math.sin(angle),
      y: x * Math.sin(angle) + y * Math.cos(angle),
    }),
    /** A place on the skin and the way it faces, in the section. */
    placed = wingHoles.map((hole) => {
      const at = turnedPlace(chord, tilt, hole),
        out = turn({ x: hole.nx, y: hole.ny });
      return { ...hole, x: wingHub.x + at.x, y: wingHub.y + at.y, nx: out.x, ny: out.y };
    }),
    off = ({ x, y, nx, ny }: (typeof placed)[number], away: number) =>
      css({ x: x + away * nx, y: y + away * ny }),
    lengths = pressures.map((value) => Math.min(3.2, Math.abs(value)) * pressureLength + pressureLeast),
    base = 0.0028,
    marks: WindMark[] = [];
  placed.forEach((hole) =>
    marks.push({ kind: 'dot', at: off(hole, -0.005), radius: Math.max(1, 2.3 * unit), color: metalHole }),
  );
  placed.forEach((hole, k) => {
    const color = pressureColor(pressures[k]),
      near = off(hole, base),
      far = off(hole, base + lengths[k]),
      // Suction draws the skin outwards, overpressure presses on it.
      [from, tip] = pressures[k] < 0 ? [near, far] : [far, near],
      long = Math.hypot(tip.x - from.x, tip.y - from.y) || 1,
      ux = (tip.x - from.x) / long,
      uy = (tip.y - from.y) / long,
      head = Math.min(Math.max(4, 8 * unit), 0.6 * long);
    marks.push(
      { kind: 'line', points: [near, far], color, width: Math.max(1.3, 2.2 * unit) },
      {
        kind: 'line',
        points: [
          tip,
          { x: tip.x - head * (ux + 0.42 * uy), y: tip.y - head * (uy - 0.42 * ux) },
          { x: tip.x - head * (ux - 0.42 * uy), y: tip.y - head * (uy + 0.42 * ux) },
        ],
        color,
        width: 0,
        closed: true,
      },
    );
  });
  for (const side of [-1, 1] as const) {
    marks.push({
      kind: 'line',
      points: placed.flatMap((hole, k) =>
        hole.side === side || hole.share === 0 ? [off(hole, base + lengths[k])] : [],
      ),
      color: '#dfe8ea73',
      width: Math.max(0.8, 1.1 * unit),
    });
  }
  wingTufts.forEach((tuft, k) => {
    const root = turnedPlace(chord, tilt, tuft),
      at = { x: wingHub.x + root.x, y: wingHub.y + root.y },
      out = turn({ x: tuft.nx, y: tuft.ny }),
      speed = Math.hypot(tufts[k].x, tufts[k].y) || 1,
      // The metal keeps the yarn outside.
      inwards = Math.min(0, (tufts[k].x * out.x + tufts[k].y * out.y) / speed),
      way = { x: tufts[k].x / speed - inwards * out.x, y: tufts[k].y / speed - inwards * out.y },
      // Taped down at its root, the yarn bends into the wind.
      along = { x: -out.y, y: out.x };
    marks.push({
      kind: 'line',
      points: [0, 0.25, 0.5, 0.75, 1].map((s) => {
        const bend = s * s,
          straight = s - bend / 2;
        return css({
          x: at.x + 0.002 * out.x + tuftLength * ((straight - bend / 2) * along.x + bend * way.x),
          y: at.y + 0.002 * out.y + tuftLength * ((straight - bend / 2) * along.y + bend * way.y),
        });
      }),
      color: yarn,
      width: Math.max(1.4, 2.6 * unit),
    });
  });
  if (leaves !== undefined) {
    const upper = placed.filter(({ side }) => side === -1),
      behind = upper.findIndex(({ share }) => share >= leaves),
      next = behind < 0 ? upper.length - 1 : Math.max(1, behind),
      [a, b] = [upper[next - 1], upper[next]],
      share = (leaves - a.share) / (b.share - a.share),
      mix = (key: 'x' | 'y' | 'nx' | 'ny') => a[key] + (b[key] - a[key]) * share,
      at = { ...a, x: mix('x'), y: mix('y'), nx: mix('nx'), ny: mix('ny') },
      end = off(at, 0.09),
      label = { x: end.x + 40 * unit, y: end.y - 24 * unit };
    marks.push(
      { kind: 'line', points: [off(at, 0), end, label], color: pale, width: Math.max(1.2, 1.8 * unit) },
      { kind: 'dot', at: off(at, 0), radius: Math.max(2.5, 4 * unit), color: pale },
      {
        kind: 'text',
        at: { x: label.x + 6, y: label.y + 4 },
        text: `Air leaves the skin at ${Math.round(100 * leaves)} % of the chord`,
        size: Math.max(12, 18 * unit),
        color: pale,
        anchor: 'start',
      },
    );
  }
  return marks;
}

export function paintWindMarks(context: CanvasRenderingContext2D, marks: readonly WindMark[]) {
  context.save();
  context.lineCap = 'round';
  context.lineJoin = 'round';
  for (const mark of marks) {
    if (mark.kind === 'text') {
      context.font = `${mark.size}px system-ui`;
      context.textAlign = mark.anchor === 'middle' ? 'center' : mark.anchor;
      context.strokeStyle = '#0b1214d0';
      context.lineWidth = 3;
      context.strokeText(mark.text, mark.at.x, mark.at.y);
      context.fillStyle = mark.color;
      context.fillText(mark.text, mark.at.x, mark.at.y);
      continue;
    }
    context.beginPath();
    if (mark.kind === 'dot') {
      context.arc(mark.at.x, mark.at.y, mark.radius, 0, 2 * Math.PI);
    } else {
      mark.points.forEach(({ x, y }, k) => (k ? context.lineTo(x, y) : context.moveTo(x, y)));
    }
    if (mark.kind === 'dot' || mark.closed) {
      context.fillStyle = mark.color;
      context.fill();
    } else {
      context.strokeStyle = mark.color;
      context.lineWidth = mark.width;
      context.stroke();
    }
  }
  context.restore();
}
