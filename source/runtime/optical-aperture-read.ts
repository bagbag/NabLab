import { compositionTransformPoint, type CompositionFrame } from '../composition';
import type { GridFieldObject } from '../model/field-document';
import { gridCellTransform, gridLattice, gridOutputPlane } from '../model/grid-field';
import { opticalHalfAdderCalibration } from '../model/optical-half-adder';
import type { WebGpuContext } from './webgpu-context';

type DetectorGrid = Readonly<{ grid: GridFieldObject; offset: number }>;
export type OpticalStrengths = readonly [number, number];

export async function readOpticalApertures(
  context: WebGpuContext,
  source: GPUBuffer,
  grids: readonly DetectorGrid[],
  assemblyId: string,
  frames: ReadonlyMap<string, CompositionFrame>,
): Promise<readonly (OpticalStrengths | undefined)[]> {
  const installationFrame = frames.get(assemblyId);
  if (!installationFrame) {
    return [];
  }
  const stages = grids.map(({ grid, offset }) => {
    const gridFrame = frames.get(grid.id);
    if (!gridFrame) {
      return undefined;
    }
    const { nx, ny } = gridLattice(grid.grid, grid.frame);
    const [a, b, c, d, e, f] = gridCellTransform(grid, gridFrame);
    const toCell = (x: number, y: number) => {
      const p = compositionTransformPoint(installationFrame, x, y);
      return { x: a * p.x + b * p.y + c, y: d * p.x + e * p.y + f };
    };
    const { apertures } = opticalHalfAdderCalibration;
    const sum = apertureTaps(apertures.sum, toCell, nx, ny);
    const carry = apertureTaps(apertures.carry, toCell, nx, ny);
    if (sum && carry) {
      const plane = gridOutputPlane(grid.grid, nx * ny, 'density');
      return { word: offset + plane.word, sum, carry };
    }
  });
  const words = stages.reduce(
    (count, stage) => count + (stage ? stage.sum.length + stage.carry.length : 0),
    0,
  );
  if (!words) {
    return [];
  }
  const staging = context.device.gpu.createBuffer({
    size: 4 * words,
    usage: 0x08 | 0x01,
    label: 'Optical aperture readback',
  });
  try {
    const encoder = context.device.gpu.createCommandEncoder();
    let word = 0;
    for (const stage of stages) {
      if (stage) {
        for (const { cell } of [...stage.sum, ...stage.carry]) {
          encoder.copyBufferToBuffer(source, 4 * (stage.word + cell), staging, 4 * word++, 4);
        }
      }
    }
    context.submit(encoder);
    await staging.mapAsync(0x01);
    const values = new Float32Array(staging.getMappedRange());
    word = 0;
    const integrate = (taps: readonly Tap[]) =>
      taps.reduce((total, { weight }) => {
        const value = values[word++];
        return Number.isFinite(value) && value >= 0 ? total + value * weight : NaN;
      }, 0);
    return stages.map((stage) => {
      if (stage) {
        const sum = integrate(stage.sum);
        const carry = integrate(stage.carry);
        if (Number.isFinite(sum) && Number.isFinite(carry)) {
          return [sum, carry] as const;
        }
      }
    });
  } finally {
    staging.destroy();
  }
}

type Point = Readonly<{ x: number; y: number }>;
type Aperture = Readonly<{ x: number; y: number; halfWidth: number }>;
type Tap = Readonly<{ cell: number; weight: number }>;

function apertureTaps(
  aperture: Aperture,
  toCell: (x: number, y: number) => Point,
  columns: number,
  rows: number,
): readonly Tap[] | undefined {
  const end0 = toCell(aperture.x, aperture.y - aperture.halfWidth);
  const end1 = toCell(aperture.x, aperture.y + aperture.halfWidth);
  const low = Math.min(end0.y, end1.y);
  const high = Math.max(end0.y, end1.y);
  const column = Math.round((end0.x + end1.x) / 2);
  // The authored transverse cut maps to one column; a clipped or independently rotated cut is unavailable.
  if (
    Math.abs(end0.x - end1.x) > 1e-6 ||
    column < 0 ||
    column >= columns ||
    low < -0.5 ||
    high > rows - 0.5 ||
    high <= low
  ) {
    return undefined;
  }
  const lengthPerRow = (2 * aperture.halfWidth) / (high - low);
  const taps: Tap[] = [];
  for (let row = Math.floor(low + 0.5); row < high + 0.5; row++) {
    const overlap = Math.min(high, row + 0.5) - Math.max(low, row - 0.5);
    if (overlap > 0) {
      taps.push({ cell: row * columns + column, weight: overlap * lengthPerRow });
    }
  }
  return taps;
}
