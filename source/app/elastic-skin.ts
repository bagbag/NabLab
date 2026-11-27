import type { CompositionFrame } from '../composition';
import type { FieldObjectDefinition, GridFieldObject } from '../model/field-document';
import { viewWorldToCss, type ViewPoint, type ViewTransform } from '../model/view-transform';
import { spatialStrength, type SpatialRuntimeState } from '../runtime/spatial-state';

type OrientedBox = Readonly<ViewPoint & { halfWidth: number; halfHeight: number; rotation: number }>;
type Rock = Readonly<{
  id: string;
  box: OrientedBox;
  circle: boolean;
  name: string;
  pSpeed: number;
  liquid: boolean;
}>;
export type ElasticSkin = Readonly<{
  terrain: OrientedBox;
  source?: ViewPoint & { label: string };
  layered: boolean;
  ambient: number;
  ambientLiquid: boolean;
  rock?: Rock;
}>;

export function elasticRock(
  grid: GridFieldObject,
  enabled: ReadonlyMap<string, FieldObjectDefinition>,
  frames: ReadonlyMap<string, CompositionFrame>,
  state: SpatialRuntimeState,
  view: ViewTransform,
): Rock | undefined {
  const { pSpeed, sSpeed } = grid.grid.inputs;
  if (
    !pSpeed ||
    !sSpeed ||
    pSpeed.object !== sSpeed.object ||
    pSpeed.mapping.level !== sSpeed.mapping.level
  ) {
    return undefined;
  }
  let medium = enabled.get(pSpeed.object);
  const name = medium?.name;
  let level = pSpeed.mapping.level;
  while (medium?.kind === 'group') {
    const aggregate = medium.aggregate;
    const active = medium.children.filter(({ id }) => enabled.has(id));
    if (
      active.length !== 1 ||
      aggregate?.kind !== 'scalar' ||
      aggregate.method !== 'union' ||
      aggregate.gain <= 0 ||
      aggregate.blend?.width
    ) {
      return undefined;
    }
    level = level / aggregate.gain - aggregate.offset;
    medium = active[0];
  }
  if (!name || medium?.kind !== 'field' || medium.producer.kind !== 'shape') {
    return undefined;
  }
  const circle = medium.producer.shape === 'circle';
  const gain = spatialStrength(state, medium.id, medium.gain);
  if (gain <= 0 || (!circle && medium.producer.shape !== 'box')) {
    return undefined;
  }
  const frame = frames.get(medium.id)!;
  const offset = medium.offset - level / gain;
  // An expanded box has round corners. The skin admits its raw rectangle or an eroded one.
  if (!circle && offset > 0) {
    return undefined;
  }
  const aspect = medium.producer.shape === 'box' ? (medium.producer.aspect ?? 1) : 1;
  const halfWidth = (frame.size * aspect + offset) * view.pixelsPerWorld;
  const halfHeight = (frame.size + offset) * view.pixelsPerWorld;
  if (halfWidth <= 0 || halfHeight <= 0) {
    return undefined;
  }
  return {
    id: medium.id,
    box: { ...viewWorldToCss(view, frame), halfWidth, halfHeight, rotation: frame.rotation },
    circle,
    name,
    pSpeed: pSpeed.mapping.value,
    liquid: sSpeed.mapping.value === 0,
  };
}

function title(context: CanvasRenderingContext2D, text: string, x: number, y: number) {
  context.save();
  context.font = '11px system-ui';
  context.lineWidth = 3;
  context.lineJoin = 'round';
  context.strokeStyle = '#181522dc';
  context.strokeText(text, x, y);
  context.fillStyle = '#f5eee2';
  context.fillText(text, x, y);
  context.restore();
}

export function paintElasticSkin(context: CanvasRenderingContext2D, skin: ElasticSkin) {
  const {
    terrain: { x, y, halfWidth: w, halfHeight: h, rotation },
    layered,
    rock,
    source,
  } = skin;
  context.save();
  if (layered) {
    context.translate(x, y);
    context.rotate(rotation);
    const sky = context.createLinearGradient(0, -h - 52, 0, -h);
    sky.addColorStop(0, '#253d7000');
    sky.addColorStop(1, '#547db98f');
    context.fillStyle = sky;
    context.fillRect(-w, -h - 52, 2 * w, 52);
    context.fillStyle = '#9b633124';
    context.fillRect(-w, -h, 2 * w, 2 * h);
    context.strokeStyle = '#c6a781b0';
    context.lineWidth = 1.5;
    context.beginPath();
    context.moveTo(-w, -h);
    context.lineTo(w, -h);
    context.stroke();
    if (w > 100) {
      context.fillStyle = '#222435';
      for (const [position, height] of [
        [-0.63, 17],
        [-0.33, 24],
        [0.42, 15],
        [0.66, 21],
      ] as const) {
        const at = w * position;
        context.fillRect(at - 9, -h - height, 18, height);
        context.beginPath();
        context.moveTo(at - 11, -h - height);
        context.lineTo(at, -h - height - 7);
        context.lineTo(at + 11, -h - height);
        context.fill();
      }
    }
    context.restore();
    context.save();
  }

  // Material ink is clipped to the actual native extent and kept translucent over the measured wave.
  context.translate(x, y);
  context.rotate(rotation);
  context.beginPath();
  context.rect(-w, -h, 2 * w, 2 * h);
  context.clip();
  if (w > 120) {
    const ambient = skin.ambientLiquid ? 'Surrounding liquid' : layered ? 'Rock' : 'Surrounding solid';
    title(context, `${ambient} · P ${skin.ambient.toPrecision(2)}`, 0.54 * w, 0.75 * h);
  }
  context.rotate(-rotation);
  context.translate(-x, -y);
  if (rock) {
    const { x: rx, y: ry, halfWidth, halfHeight, rotation: angle } = rock.box;
    context.save();
    context.translate(rx, ry);
    context.rotate(angle);
    context.beginPath();
    if (rock.circle) {
      context.arc(0, 0, halfWidth, 0, 2 * Math.PI);
    } else {
      context.rect(-halfWidth, -halfHeight, 2 * halfWidth, 2 * halfHeight);
    }
    context.fillStyle = rock.liquid ? '#d98a4238' : '#cf986a49';
    context.strokeStyle = rock.liquid ? '#f4b36cc4' : '#efbd85b5';
    context.lineWidth = 1.5;
    context.fill();
    context.stroke();
    context.restore();
    if (w > 120) {
      const label = `${rock.name} · ${rock.liquid ? 'liquid · no S' : `P ${rock.pSpeed.toPrecision(2)}`}`;
      if (rock.circle || Math.abs(Math.sin(rotation - angle)) > 1e-6 || Math.abs(Math.sin(rotation)) > 1e-6) {
        title(context, label, rx, ry - 17);
      } else {
        const top = Math.max(y - h, ry - halfHeight);
        const bottom = Math.min(y + h, ry + halfHeight);
        const left = Math.max(x - w, rx - halfWidth);
        const right = Math.min(x + w, rx + halfWidth);
        if (bottom > top && right > left) {
          title(context, label, left + (right - left) * 0.77, top + (bottom - top) / 2 + 4);
        }
      }
    }
  }
  if (source) {
    context.beginPath();
    for (let i = 0; i < 10; i++) {
      const angle = i * (Math.PI / 5) - Math.PI / 2;
      const radius = i % 2 ? 5 : 12;
      context.lineTo(source.x + radius * Math.cos(angle), source.y + radius * Math.sin(angle));
    }
    context.closePath();
    context.fillStyle = '#ffd27a';
    context.strokeStyle = '#553717';
    context.lineWidth = 1.5;
    context.fill();
    context.stroke();
    context.save();
    context.textAlign = 'left';
    title(context, source.label, source.x + 17, source.y - 9);
    context.restore();
  }
  context.restore();
}
