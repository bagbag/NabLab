import { compositionTransformPoint, inverseCompositionFrame } from '../composition';
import { shapeDistance } from '../fields/shape-field';
import { createSpatialState, resolvedMotions, spatialWorldFrames } from '../runtime/spatial-state';
import handoff from './desktop-preset-catalogue.json' with { type: 'json' };
import type { FieldDocument, FieldObjectDefinition, GridFieldObject } from './field-document';
import type { FieldEditOperation } from './field-edits';
import {
  cellsPerWavelength,
  gridLattice,
  gridSolverRows,
  quantumHbarOverMass,
  quantumPacketCell,
} from './grid-field';

type Scalar = Extract<FieldObjectDefinition, { kind: 'field' }>;

function staticBarrier(document: FieldDocument, grid: GridFieldObject) {
  const binding = grid.grid.inputs.potential;
  if (!binding || document.symmetry) {
    return;
  }
  const pathTo = (node: FieldObjectDefinition): FieldObjectDefinition[] | undefined => {
    if (!node.enabled) {
      return;
    }
    if (node.id === binding.object) {
      return [node];
    }
    if (node.kind === 'group') {
      for (const child of node.children) {
        const path = pathTo(child);
        if (path) {
          return [node, ...path];
        }
      }
    }
  };
  const path = pathTo(document.root);
  const source = path?.at(-1);
  if (!path || !source) {
    return;
  }
  const aggregate = source.kind === 'group' ? source.aggregate : undefined;
  const leaves = source.kind === 'group' ? source.children.filter(({ enabled }) => enabled) : [source];
  const leaf = leaves.length === 1 ? leaves[0] : undefined;
  if (
    leaf?.kind !== 'field' ||
    leaf.producer.kind !== 'shape' ||
    leaf.producer.shape !== 'box' ||
    leaf.offset !== 0 ||
    (source.kind === 'group' &&
      (aggregate?.kind !== 'scalar' ||
        aggregate.method !== 'union' ||
        aggregate.offset !== 0 ||
        aggregate.blend?.width ||
        Object.keys(aggregate.childOutputs ?? {}).length))
  ) {
    return;
  }
  const motions = resolvedMotions(document.root);
  if ([...path.slice(1), leaf].some(({ id }) => motions.get(id)?.mode !== 'still')) {
    return;
  }
  const gain = aggregate?.kind === 'scalar' ? aggregate.gain : leaf.gain;
  const withGain = (value: number): FieldEditOperation =>
    source.kind === 'group'
      ? { kind: 'patch-scalar-aggregate', target: source.id, patch: { gain: value } }
      : { kind: 'patch-scalar-values', targets: [source.id], patch: { gain: value } };
  return {
    binding,
    leaf: leaf as Scalar & { producer: typeof leaf.producer },
    target: source.id,
    gain,
    withGain,
  };
}

/** Evaluate the admitted static box on the solver's authored packet row, using the same depth and Potential clamp. */
function barrierHeight(
  document: FieldDocument,
  grid: GridFieldObject,
  barrier: NonNullable<ReturnType<typeof staticBarrier>>,
) {
  const { params } = grid.grid;
  if (params.momentumY !== 0) {
    return;
  }
  const frames = spatialWorldFrames(document.root, createSpatialState(document.root));
  const shape = frames.get(barrier.leaf.id)!;
  const toShape = inverseCompositionFrame(shape);
  const field = frames.get(grid.id)!;
  const lattice = gridLattice(grid.grid, grid.frame);
  const [packetX, packetY] = quantumPacketCell(grid.grid);
  const y = 0.5 + (lattice.j0 + Math.round(packetY)) * lattice.h - grid.frame.y;
  const start = Math.round(packetX);
  const direction = params.momentumX < 0 ? -1 : 1;
  const { min, max, scale } = barrier.binding.mapping;
  const potentialAt = (i: number) => {
    const p = compositionTransformPoint(field, 0.5 + (lattice.i0 + i) * lattice.h - grid.frame.x, y);
    const local = compositionTransformPoint(toShape, p.x, p.y);
    const depth =
      shape.size * shapeDistance('box', barrier.leaf.producer.aspect, local.x - 0.5, local.y - 0.5);
    const gain = barrier.leaf.id === barrier.target ? barrier.gain : barrier.gain * barrier.leaf.gain;
    return Math.min(max, Math.max(min, scale * gain * depth));
  };
  // A packet arriving from outside a positive barrier needs a free region on either side of the obstacle.
  const end = direction > 0 ? lattice.nx - 1 : 0;
  if (potentialAt(start) !== 0 || potentialAt(end) !== 0) {
    return;
  }
  let peak = 0;
  for (let i = start; i !== end; i += direction) {
    peak = Math.max(peak, potentialAt(i));
  }
  return peak > 0 ? peak : undefined;
}

export function quantumSetupOverview(document: FieldDocument, grid: GridFieldObject) {
  const barrier = staticBarrier(document, grid);
  const height = barrier && barrierHeight(document, grid, barrier);
  const choices = handoff.types.quantum.setups.map((preset) => {
    const id = `quantum/${preset.id}`;
    const setsPotentialStrength = !!preset.set && '@input:potential.object.strength' in preset.set;
    const choice = {
      id,
      label: preset.label,
      hint: `${preset.hint}. Restarts this grid.`,
      requiresPotential: !!preset.target || setsPotentialStrength,
    };
    const changes: Record<string, number> = {};
    const edits: FieldEditOperation[] = [];
    const differences: string[] = [];
    let target: string | undefined;
    if (preset.target) {
      if (height === undefined) {
        return {
          ...choice,
          reason:
            'Needs a positive, static single-box Potential barrier crossing the horizontal packet path.',
        };
      }
      const direction = grid.grid.params.momentumX < 0 ? -1 : 1;
      const wavenumber = Math.sqrt((2 * preset.target.energyOverBarrier * height) / quantumHbarOverMass);
      const neededSize = Math.ceil((wavenumber * cellsPerWavelength) / (2 * Math.PI));
      if (grid.grid.size < neededSize) {
        return {
          ...choice,
          reason: `Raise Size to at least ${neededSize} for six cells per packet wavelength.`,
        };
      }
      changes.momentumX = direction * wavenumber;
    } else if (setsPotentialStrength) {
      if (!barrier) {
        return {
          ...choice,
          reason: 'Needs a supported single-box Potential input with a strength to set to zero.',
        };
      }
      target = barrier.target;
      edits.push(barrier.withGain(0));
      if (barrier.gain !== 0) {
        differences.push('Potential strength differs from zero');
      }
    } else {
      if (grid.grid.params.momentumX <= 0 || grid.grid.params.screenX <= grid.grid.params.packetX) {
        return { ...choice, reason: 'The packet must launch toward a detector to its right.' };
      }
      for (const [key, value] of Object.entries(preset.set ?? {})) {
        if (value !== undefined) {
          changes[key] = value;
        }
      }
    }
    for (const [key, value] of Object.entries(changes)) {
      const setting = gridSolverRows.quantum.params.find((item) => item.key === key);
      if (!setting || value < setting.min || value > setting.max) {
        return { ...choice, reason: 'The preset needs momentum outside this solver’s supported range.' };
      }
      if (value !== grid.grid.params[key]) {
        differences.push(`${setting.label} ${value} → ${grid.grid.params[key]}`);
      }
    }
    edits.push(
      {
        kind: 'replace-grid',
        target: grid.id,
        grid: { ...grid.grid, params: { ...grid.grid.params, ...changes } },
        restart: true,
      },
      { kind: 'set-setup-preset', target: grid.id, preset: id, ...(target && { boundTarget: target }) },
    );
    return { ...choice, restart: true as const, target, differences, edited: differences.length > 0, edits };
  });
  const accepted = choices.find(({ id }) => id === grid.setupPresetId);
  const applied =
    accepted && !('reason' in accepted) && accepted.target !== grid.setupBoundTargetId
      ? {
          id: accepted.id,
          label: accepted.label,
          hint: accepted.hint,
          requiresPotential: accepted.requiresPotential,
          reason: 'The original Potential input is no longer bound.',
        }
      : accepted;
  return { choices, applied, barrier, height };
}
