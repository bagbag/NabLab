import { compositionTransformPoint, inverseCompositionFrame, type CompositionFrame } from '../composition';
import type { FieldObjectDefinition, GridFieldObject } from '../model/field-document';
import { gridLattice, quantumHbarOverMass, quantumPacketCell } from '../model/grid-field';

/** The shares of all that was sent at a barrier: they add up to 1. */
export type TunnelReading = Readonly<{ through: number; back: number; coming: number }>;

/** Nodes left out along the edges, where the slope of the wave needs its neighbours. */
const rim = 2;
/** The slope per node as the solver's own 4th-order Laplacian carries a wave, from the nodes one and two away. */
const slope = (near: number, far: number) => (8 * near - far) / 6;

/**
 * Counts how much of the waves sent at a wall passes it and how much turns round, from the wave alone: what lies on either
 * side now, and what has left the grid there since the last reading, which the open edges swallow. Before the wall, what comes
 * and what goes back overlap; their share follows from the current, which the one adds to and the other takes from.
 *
 * Nothing is lost on the way, so once the sum is a tenth (set) off what was sent, too much left between two readings, and the
 * gauge says nothing more.
 */
export function createTunnelGauge(nx: number, ny: number, size: number) {
  let last: Readonly<{ time: number; through: number; back: number; sum: number }> | undefined,
    // One wave, and all of them so far.
    wave = 0,
    sent = 0,
    lost = false,
    through = 0,
    back = 0;
  return (
    /** Real and imaginary part of each node in turn. */
    psi: Float32Array,
    time: number,
    /** The column of the wall's middle, and the wave's radians per node towards it. */
    wall: number,
    turns: number,
  ): TunnelReading | undefined => {
    const current = (at: number, step: number) => {
        const part = (n: number) =>
          psi[2 * at] * (psi[2 * (at + n * step) + 1] - psi[2 * (at - n * step) + 1]) -
          psi[2 * at + 1] * (psi[2 * (at + n * step)] - psi[2 * (at - n * step)]);
        return slope(part(1), part(2)) / 2;
      },
      out = { through: 0, back: 0 };
    let before = 0,
      behind = 0,
      towards = 0;
    for (let y = rim; y < ny - rim; y++) {
      for (let x = rim; x < nx - rim; x++) {
        const at = y * nx + x,
          density = psi[2 * at] ** 2 + psi[2 * at + 1] ** 2,
          beyond = x >= wall;
        if (beyond) {
          behind += density;
        } else {
          before += density;
          towards += current(at, 1);
        }
        const across = x === rim ? -1 : x === nx - rim - 1 ? 1 : 0,
          down = y === rim ? -1 : y === ny - rim - 1 ? 1 : 0;
        if (across) {
          out[beyond ? 'through' : 'back'] += Math.max(0, across * current(at, 1));
        }
        if (down) {
          out[beyond ? 'through' : 'back'] += Math.max(0, down * current(at, nx));
        }
      }
    }
    const seconds = last ? time - last.time : 0,
      rate = (quantumHbarOverMass * size ** 2 * seconds) / 2;
    through += rate * ((last?.through ?? 0) + out.through);
    back += rate * ((last?.back ?? 0) + out.back);
    const all = Math.max(before + behind + through + back, 1e-30),
      more = all - (last?.sum ?? 0);
    wave ||= all;
    if (more > 0.2 * wave) {
      sent += more;
    }
    lost ||= Math.abs(all - sent) > 0.1 * sent;
    last = { time, ...out, sum: all };
    if (lost) {
      return undefined;
    }
    const speed = slope(Math.sin(turns), Math.sin(2 * turns)),
      returning = Math.max(0, Math.min(before, (before - towards / speed) / 2));
    return {
      through: (behind + through) / all,
      back: (returning + back) / all,
      coming: (before - returning) / all,
    };
  };
}

/** The column of a barrier's middle, where it stands upright in the way of what the grid sends; else there is nothing to count. */
export function barrierColumn(
  { id, grid, frame }: GridFieldObject,
  objects: ReadonlyMap<string, FieldObjectDefinition>,
  frames: ReadonlyMap<string, CompositionFrame>,
): number | undefined {
  const bound = grid.inputs.potential && objects.get(grid.inputs.potential.object),
    barrier = bound?.kind === 'group' && bound.children.length === 1 ? bound.children[0] : bound;
  if (barrier?.appearance !== 'quantum-barrier' || !barrier.enabled || grid.params.momentumX <= 0) {
    return undefined;
  }
  const own = frames.get(id)!,
    at = frames.get(barrier.id)!,
    { x } = compositionTransformPoint(inverseCompositionFrame(own), at.x, at.y),
    { i0, nx } = gridLattice(grid, frame),
    column = (x - 0.5 + frame.x) * grid.size - i0;
  return Math.abs(Math.sin(at.rotation - own.rotation)) < 0.1 &&
    column > quantumPacketCell(grid)[0] &&
    column < nx - 1
    ? column
    : undefined;
}
