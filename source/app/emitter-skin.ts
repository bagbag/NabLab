import type { CompositionFrame } from '../composition';
import type { EmitterProducer } from '../model/complex-field';
import { emitterTiming } from '../model/emitter';
import type { FieldObjectDefinition } from '../model/field-document';
import type { FieldRef, ScalarSelection } from '../model/field-output';
import { emitterUnits, gridUnitsRows } from '../model/grid-field';
import { clearEdges, type ViewPoint, type ViewTransform } from '../model/view-transform';

export type EmitterSkin = Readonly<{
  kind: 'router' | 'speaker' | 'antenna';
  rotation: number;
  /** Antennas stand too close together for one. */
  label?: string;
  /** In CSS pixels. A speaker in a room is as big as the world it stands in; the others keep one size. */
  halfHeight: number;
}>;

const speakerAspect = 0.66;
/** Metres from a speaker's middle to its top, and the fewest pixels it is drawn with. */
const speakerHalfHeight = { world: 0.075, pixels: 15 } as const;

export function emitterSkin(
  root: FieldObjectDefinition,
  object: FieldObjectDefinition,
  frame: CompositionFrame,
  { pixelsPerWorld }: Pick<ViewTransform, 'pixelsPerWorld'>,
): EmitterSkin | undefined {
  if (object.kind !== 'complex-field' || object.producer.kind !== 'emitter') {
    return undefined;
  }
  if (object.appearance === 'antenna') {
    return { kind: 'antenna', halfHeight: 14, rotation: frame.rotation };
  }
  if (object.appearance === 'speaker') {
    return { kind: 'speaker', halfHeight: 20, rotation: frame.rotation, label: object.name };
  }
  if (object.appearance !== 'emitter-device') {
    return undefined;
  }
  const units = emitterUnits(root, object.id);
  if (units === gridUnitsRows.scaled) {
    return undefined;
  }
  const { producer } = object;
  const displayFrequency = (omega: number) =>
    Number(((omega / (2 * Math.PI)) * units.frequencyScale).toPrecision(3));
  const { omega, omegaEnd } = emitterTiming(producer);
  const frequency = displayFrequency(omega);
  const bandwidth = producer.waveform.kind === 'chirp' ? `–${displayFrequency(omegaEnd)}` : '';
  const router = units === gridUnitsRows.radio;
  return {
    kind: router ? 'router' : 'speaker',
    halfHeight: router ? 8 : Math.max(speakerHalfHeight.pixels, speakerHalfHeight.world * pixelsPerWorld),
    rotation: frame.rotation,
    label: `${object.name} · ${frequency}${bandwidth} ${units.frequency}`,
  };
}

export function radioStrengthOutputs(
  objects: ReadonlyMap<string, FieldObjectDefinition>,
  routers: ReadonlySet<string>,
): FieldRef<ScalarSelection>[] {
  const radioGroup = (id: string): EmitterProducer[] | undefined => {
    const node = objects.get(id);
    if (node?.kind !== 'group' || node.aggregate?.kind !== 'coherent-amplitude') {
      return undefined;
    }
    const emitters: EmitterProducer[] = [];
    for (const source of node.children) {
      if (!objects.has(source.id)) {
        continue;
      }
      if (routers.has(source.id) && source.kind === 'complex-field' && source.producer.kind === 'emitter') {
        emitters.push(source.producer);
      } else {
        const nested = radioGroup(source.id);
        if (!nested) {
          return undefined;
        }
        emitters.push(...nested);
      }
    }
    return emitters.length > 0 ? emitters : undefined;
  };
  const sharedCarrier = (id: string): boolean => {
    const group = radioGroup(id);
    if (!group || group.some((emitter) => emitter.waveform.kind !== 'steady')) {
      return false;
    }
    const carrier = emitterTiming(group[0]).omega;
    return group.every((emitter) => emitterTiming(emitter).omega === carrier);
  };
  const outputs: FieldRef<ScalarSelection>[] = [];
  for (const [id, node] of objects) {
    if (sharedCarrier(id)) {
      outputs.push({ object: id, output: 'amplitude', derive: [{ op: 'density' }] });
    }
    if (
      node.kind === 'group' &&
      node.aggregate?.kind === 'scalar' &&
      node.aggregate.method === 'sum' &&
      node.aggregate.gain === 1 &&
      node.aggregate.offset === 0
    ) {
      const inputs = node.children.filter((child) => objects.has(child.id));
      const input = inputs[0];
      const selection = input && node.aggregate.childOutputs?.[input.id];
      if (
        inputs.length === 1 &&
        sharedCarrier(input.id) &&
        selection?.output === 'amplitude' &&
        selection.derive?.[0]?.op === 'density'
      ) {
        outputs.push({ object: id, output: 'value' });
      }
    }
  }
  return outputs;
}

export function emitterSkinHit(skin: EmitterSkin, x: number, y: number): boolean {
  const cos = Math.cos(skin.rotation);
  const sin = Math.sin(skin.rotation);
  const u = Math.abs(x * cos + y * sin);
  const v = -x * sin + y * cos;
  if (skin.kind === 'antenna') {
    return u <= 10 && Math.abs(v) <= skin.halfHeight;
  }
  return skin.kind === 'router'
    ? (u <= 22 && Math.abs(v) <= 8) || (v < -8 && v >= -31 && Math.abs(u - (14 - (v + 8) * 0.25)) <= 3)
    : u <= speakerAspect * skin.halfHeight && Math.abs(v) <= skin.halfHeight;
}

/** A wooden cabinet with a tweeter over a woofer. */
function paintSpeaker(context: CanvasRenderingContext2D, h: number, selected: boolean) {
  const w = speakerAspect * h;
  const cabinet = context.createLinearGradient(-w, 0, w, 0);
  cabinet.addColorStop(0, '#8a5a35');
  cabinet.addColorStop(0.5, '#a9744a');
  cabinet.addColorStop(1, '#6b4426');
  context.save();
  context.shadowColor = '#0009';
  context.shadowBlur = 0.25 * h;
  context.shadowOffsetY = 0.06 * h;
  context.fillStyle = cabinet;
  context.roundRect(-w, -h, 2 * w, 2 * h, 0.08 * h);
  context.fill();
  context.restore();
  context.strokeStyle = selected ? '#fff' : '#d9a97b';
  context.lineWidth = selected ? 2.5 : 1;
  context.stroke();
  const disc = (y: number, radius: number, stops: readonly (readonly [number, string])[]) => {
    const fill = context.createRadialGradient(-0.25 * radius, y - 0.25 * radius, 0, 0, y, radius);
    stops.forEach(([at, color]) => fill.addColorStop(at, color));
    context.beginPath();
    context.arc(0, y, radius, 0, 2 * Math.PI);
    context.fillStyle = fill;
    context.fill();
  };
  // Metal ring, rubber edge, cone, dust cap.
  const metal = [
    [0, '#f1f4f8'],
    [1, '#8d97a6'],
  ] as const;
  disc(0.3 * h, 0.52 * h, metal);
  disc(0.3 * h, 0.47 * h, [
    [0, '#2c3038'],
    [1, '#15171c'],
  ]);
  disc(0.3 * h, 0.38 * h, [
    [0, '#5b6472'],
    [1, '#2a2f38'],
  ]);
  disc(0.3 * h, 0.14 * h, metal);
  disc(-0.58 * h, 0.24 * h, metal);
  disc(-0.58 * h, 0.2 * h, [
    [0, '#5b6472'],
    [1, '#1c1f26'],
  ]);
}

/** A dipole: two rods fed in the middle. */
function paintAntenna(context: CanvasRenderingContext2D, h: number, selected: boolean) {
  context.lineCap = 'round';
  for (const [width, color] of [
    [6, '#10131a'],
    [3.5, selected ? '#fff' : '#d8dee8'],
  ] as const) {
    context.beginPath();
    for (const sign of [-1, 1]) {
      context.moveTo(0, 3.5 * sign);
      context.lineTo(0, h * sign);
    }
    context.lineWidth = width;
    context.strokeStyle = color;
    context.stroke();
  }
  context.beginPath();
  context.arc(0, 0, 3.5, 0, 2 * Math.PI);
  context.fillStyle = '#e2a04a';
  context.fill();
}

export function paintEmitterSkin(
  context: CanvasRenderingContext2D,
  point: ViewPoint,
  skin: EmitterSkin,
  selected: boolean,
) {
  context.save();
  context.translate(point.x, point.y);
  context.rotate(skin.rotation);
  context.beginPath();
  if (skin.kind === 'router') {
    context.roundRect(-22, -8, 44, 16, 4);
    context.fillStyle = '#eee9df';
    context.fill();
    context.strokeStyle = selected ? '#fff' : '#8195af';
    context.lineWidth = selected ? 2 : 1;
    context.stroke();
    context.beginPath();
    for (const sign of [-1, 1]) {
      context.moveTo(14 * sign, -8);
      context.lineTo(19.5 * sign, -30);
    }
    context.strokeStyle = '#eee9df';
    context.lineWidth = 3;
    context.lineCap = 'round';
    context.stroke();
    for (const x of [-13, -6]) {
      context.beginPath();
      context.arc(x, 1, 1.7, 0, 2 * Math.PI);
      context.fillStyle = '#4b946d';
      context.fill();
    }
  } else if (skin.kind === 'antenna') {
    paintAntenna(context, skin.halfHeight, selected);
  } else {
    paintSpeaker(context, skin.halfHeight, selected);
  }
  context.restore();
}

export function paintRadioScale(context: CanvasRenderingContext2D, view: ViewTransform) {
  const { cssHeight } = view.raster;
  const { left, right } = clearEdges(view.raster);
  const visibleWidth = right - left;
  if (visibleWidth < 50) {
    return;
  }
  const target = Math.min(104, visibleWidth * 0.3) / view.pixelsPerWorld;
  const decade = 10 ** Math.floor(Math.log10(target));
  const metres = decade * (target >= 5 * decade ? 5 : target >= 2 * decade ? 2 : 1);
  const length = metres * view.pixelsPerWorld;
  const x = right - 22;
  const y = Math.min(94, cssHeight * 0.18);
  context.save();
  context.strokeStyle = '#f5f0e8';
  context.fillStyle = '#f5f0e8';
  context.shadowColor = '#121720';
  context.shadowBlur = 4;
  context.lineWidth = 2;
  context.beginPath();
  context.moveTo(x - length, y - 3);
  context.lineTo(x - length, y);
  context.lineTo(x, y);
  context.lineTo(x, y - 3);
  context.stroke();
  context.fillText(`${Number(metres.toPrecision(2))} m`, x - length / 2, y - 7);
  context.restore();
}
