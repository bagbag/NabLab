import { createSheet, type MagneticSheet, type SheetMagnets } from './magnetic-sheet';

/**
 * The electric machine in section: a round magnet on a ring of iron turns between three iron teeth, each with a coil. The
 * sizes are those of the machine that J. Ma and Z. Q. Zhu built and measured ("Mitigation of Unbalanced Magnetic Force in a PM
 * Machine with Asymmetric Winding by Inserting Auxiliary Slots", Table I); the teeth are read off their Fig. 1. Millimetres.
 */
export const machine = {
  outside: 25,
  yoke: 19.8,
  bore: 9.5,
  magnet: 9,
  core: 5,
  shaft: 3.5,
  /** Half the width of a tooth, half that of the gap between two tips, and how far out the slots begin. */
  tooth: 4.7,
  opening: 1,
  slot: 10.45,
  /** Into the picture. */
  length: 30,
  /** Tesla. */
  remanence: 1.2,
} as const;
/** Metres in a table unit: the machine fills nine tenths of the sheet. */
export const machineScale = machine.outside / 0.9 / 1000;
const mm = 1 / (machineScale * 1000);

const toothAngles = [0, 1, 2].map((k) => (2 * Math.PI * k) / 3);
/** Along the nearest slot's middle, across it, and off the nearest tooth's middle, in mm; `coil` is the tooth on that side. */
function slotAt(x: number, y: number) {
  const angle = Math.atan2(y, x),
    k = Math.round((angle - Math.PI / 3) / ((2 * Math.PI) / 3)),
    middle = Math.PI / 3 + (2 * Math.PI * k) / 3,
    r = Math.hypot(x, y) / mm,
    along = r * Math.cos(angle - middle),
    across = r * Math.sin(angle - middle),
    off = along * Math.sin(Math.PI / 3) - Math.abs(across) * Math.cos(Math.PI / 3),
    before = (((across < 0 ? k : k + 1) % 3) + 3) % 3;
  return { r, along, across, off, before };
}
const slotDepth = ({ r, along, off }: ReturnType<typeof slotAt>) =>
  Math.min(machine.yoke - r, along - machine.slot, off - machine.tooth);

export function machineIron(x: number, y: number): number {
  const at = slotAt(x, y),
    gap = Math.min(machine.opening - Math.abs(at.across), at.along),
    stator = Math.min(
      machine.outside - at.r,
      at.r - machine.bore,
      -slotDepth(at),
      // The gap between the tips ends in the slot.
      -Math.min(gap, machine.slot + 1 - at.along),
    );
  return mm * Math.max(stator, Math.min(machine.core - at.r, at.r - machine.shaft));
}

/** Coil `k` fills the halves of the two slots beside its tooth. */
const machineCoil = (k: number) => (x: number, y: number) => {
  const at = slotAt(x, y);
  return slotDepth(at) > 0 && at.before === k ? (at.across < 0 ? 1 : -1) : 0;
};

export const createMachine = (cells: number, reluctivity?: number) =>
  createSheet({
    cells,
    metres: machineScale,
    iron: machineIron,
    coils: toothAngles.map((_, k) => machineCoil(k)),
    reluctivity,
  });

/** The magnet alone, by formula: a ring magnetised straight across, its north side towards `angle`. */
export function magnetPotential(angle: number, x: number, y: number): number {
  const square = x * x + y * y,
    [inner, outer] = [(machine.core * mm) ** 2, (machine.magnet * mm) ** 2];
  return square <= inner
    ? 0
    : 0.5 *
        machine.remanence *
        (Math.cos(angle) * y - Math.sin(angle) * x) *
        ((square < outer ? 1 : outer / square) - inner / square);
}

/** The magnet at `angle` as the sheet takes it. */
function magnetAt({ nx, each, cell }: MagneticSheet, angle: number): SheetMagnets {
  const [mx, my] = [Math.cos(angle) * machine.remanence, Math.sin(angle) * machine.remanence],
    [inner, outer] = [machine.core * mm, machine.magnet * mm],
    potential = new Float32Array(nx * nx),
    rise = [new Float32Array(nx * nx), new Float32Array(nx * nx)] as const;
  each((x, y, at) => {
    potential[at] = magnetPotential(angle, x, y);
    for (const [way, dx, dy, own] of [
      [0, cell, 0, -my],
      [1, 0, cell, mx],
    ] as const) {
      const a = Math.hypot(x, y),
        b = Math.hypot(x + dx, y + dy),
        [low, high] = [Math.min(a, b), Math.max(a, b)],
        within = (radius: number) => Math.max(0, Math.min(1, (radius - low) / (high - low || 1e-9)));
      rise[way][at] =
        magnetPotential(angle, x + dx, y + dy) - potential[at] - (within(outer) - within(inner)) * cell * own;
    }
  });
  return { potential, rise };
}

/** Turns the magnet to `angle`. */
export const turnMagnet = (sheet: MagneticSheet, angle: number) => sheet.setMagnets(magnetAt(sheet, angle));

/** How hard iron and coils turn the magnet towards larger angles, N·m: by the energy that turning on would set free. */
export const machineTorque = (sheet: MagneticSheet, angle: number, ampereTurns: readonly number[]) =>
  (sheet.freed(magnetAt(sheet, angle + Math.PI / 2), ampereTurns) * machine.length) / 1000;

/** Wb a turn of each coil catches. */
export const coilFluxes = (sheet: MagneticSheet) =>
  toothAngles.map((_, k) => (sheet.flux(k) * machine.length) / 1000);

/**
 * What iron and coils add to A at any angle and any currents, as a sum of six solved fields: one and three times round with the
 * magnet, then for each ampere-turn of the first coil that comes back half through each of the others, and for each of the
 * second that comes back through the third. A few steps from the last picture's field are far too few to follow a turning
 * magnet; these are solved well, once, and then hold for every speed. It is off a field solved for the moment
 * by 0.7 % (root mean square, of the largest A) without current and by up to 4 % at 200 ampere-turns.
 */
export type MachineFields = readonly Float32Array[];
export const fieldShares = (angle: number, [a, b, c]: readonly number[]) =>
  [Math.cos(angle), Math.sin(angle), Math.cos(3 * angle), Math.sin(3 * angle), a, (b - c) / 2] as const;

/** `steps` a round must be more the finer the sheet is: 8 on 48 cells, 24 on 512. */
export function machineFields(sheet: MagneticSheet, steps: number): MachineFields {
  const angles = 6,
    few = 100,
    fields = Array.from({ length: 6 }, () => new Float32Array(sheet.added.length));
  // Half a turn is enough: over the other half the magnet's field is the same the other way round.
  for (let k = 0; k < angles; k++) {
    const angle = (Math.PI * k) / angles,
      shares = fieldShares(angle, [0, 0, 0]);
    turnMagnet(sheet, angle);
    sheet.solve([0, 0, 0], 20, steps);
    for (let way = 0; way < 4; way++) {
      sheet.added.forEach((value, i) => (fields[way][i] += (2 / angles) * shares[way] * value));
    }
  }
  const still = sheet.added.slice();
  [
    [few, -few / 2, -few / 2],
    [0, few, -few],
  ].forEach((ampereTurns, way) => {
    sheet.added.set(still);
    sheet.solve(ampereTurns, 20, steps);
    sheet.added.forEach((value, i) => (fields[4 + way][i] = (value - still[i]) / few));
  });
  return fields;
}

/**
 * The six fields as the scene has them, from the file `motor-fields.bin` (tooling/motor-fields.mjs): the sheet's middle, where
 * the machine is, on nodes `cell` apart. The machine is the same above and below, so the file holds the lower half: for each
 * field the value of its largest step, then 16 bits a node, row by row from the middle down.
 */
export const fieldGrid = { nodes: 236, cell: 2 / 256 } as const;
const half = fieldGrid.nodes / 2,
  /** What a field is above the middle to what it is below: the same (1) or the opposite. */
  mirrored = [-1, 1, -1, 1, -1, 1];

/** Makes the file from fields on a sheet of twice as many cells, smoothed so that no line shows the sheet's own steps. */
export function packFields({ nx }: MagneticSheet, fields: MachineFields): ArrayBuffer {
  const count = half * fieldGrid.nodes,
    file = new ArrayBuffer(fields.length * (4 + 2 * count)),
    steps = new Float32Array(file, 0, fields.length),
    near = [1, 3, 3, 1],
    first = nx / 2 - fieldGrid.nodes;
  fields.forEach((field, way) => {
    const values = Float64Array.from({ length: count }, (_, at) => {
      const i = at % fieldGrid.nodes,
        j = half + (at - i) / fieldGrid.nodes;
      let sum = 0;
      for (let k = 0; k < 16; k++) {
        const x = first + 2 * i - 1 + (k & 3),
          y = first + 2 * j - 1 + (k >> 2),
          weight = near[k & 3] * near[k >> 2];
        sum += (weight * (field[y * nx + x] + mirrored[way] * field[(nx - 1 - y) * nx + x])) / 128;
      }
      return sum;
    });
    steps[way] = values.reduce((most, value) => Math.max(most, Math.abs(value)), 0) / 32767;
    new Int16Array(file, 4 * fields.length + 2 * way * count, count).set(
      values.map((value) => Math.round(value / steps[way])),
    );
  });
  return file;
}

export function readFields(file: ArrayBuffer): MachineFields {
  const count = half * fieldGrid.nodes;
  return Array.from(new Float32Array(file, 0, mirrored.length), (step, way) => {
    const kept = new Int16Array(file, 4 * mirrored.length + 2 * way * count, count),
      field = new Float32Array(2 * count);
    kept.forEach((value, at) => {
      const i = at % fieldGrid.nodes,
        j = (at - i) / fieldGrid.nodes;
      field[(half + j) * fieldGrid.nodes + i] = step * value;
      field[(half - 1 - j) * fieldGrid.nodes + i] = mirrored[way] * step * value;
    });
    return field;
  });
}
