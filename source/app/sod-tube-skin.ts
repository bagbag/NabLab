import type { CompositionFrame } from '../composition';
import type { FieldObjectDefinition, GridFieldObject } from '../model/field-document';
import { spatialStrength, type SpatialRuntimeState } from '../runtime/spatial-state';

/** The Sod diaphragm is the initial common pressure and density break across the tube. */
export function sodDiaphragm(
  grid: GridFieldObject,
  frame: CompositionFrame,
  enabled: ReadonlyMap<string, FieldObjectDefinition>,
  frames: ReadonlyMap<string, CompositionFrame>,
  state: SpatialRuntimeState,
) {
  const { extent, inputs, params } = grid.grid;
  const { density, pressure } = inputs;
  if (
    !density ||
    !pressure ||
    density.object !== pressure.object ||
    density.mapping.level !== pressure.mapping.level ||
    density.mapping.value === params.density ||
    pressure.mapping.value === params.pressure
  ) {
    return undefined;
  }

  let level = density.mapping.level;
  let source = enabled.get(density.object);
  while (source?.kind === 'group') {
    const aggregate = source.aggregate;
    const children = source.children.filter(({ id }) => enabled.has(id));
    if (
      children.length !== 1 ||
      aggregate?.kind !== 'scalar' ||
      aggregate.method !== 'union' ||
      aggregate.gain <= 0 ||
      aggregate.blend?.width
    ) {
      return undefined;
    }
    level = level / aggregate.gain - aggregate.offset;
    source = children[0];
  }
  if (source?.kind !== 'field' || source.producer.kind !== 'shape' || source.producer.shape !== 'box') {
    return undefined;
  }
  const box = frames.get(source.id);
  const gain = spatialStrength(state, source.id, source.gain);
  if (!box || gain <= 0 || Math.abs(Math.sin(box.rotation - frame.rotation)) > 1e-6) {
    return undefined;
  }
  const cos = Math.cos(frame.rotation);
  const sin = Math.sin(frame.rotation);
  const dx = box.x - frame.x;
  const dy = box.y - frame.y;
  const x = dx * cos + dy * sin;
  const y = -dx * sin + dy * cos;
  const offset = source.offset - level / gain;
  const width = (extent.width * frame.size) / 2;
  const height = (extent.height * frame.size) / 2;
  const boxHalfWidth = box.size * source.producer.aspect + offset;
  const diaphragm = x + boxHalfWidth;
  // Rounded, off-axis or partial breaks do not represent a transverse diaphragm.
  return boxHalfWidth > 0 &&
    box.size + Math.min(offset, 0) >= Math.abs(y) + height &&
    x - boxHalfWidth <= -width &&
    diaphragm > -width &&
    diaphragm < width
    ? diaphragm
    : undefined;
}
