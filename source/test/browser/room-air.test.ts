import { expect, test } from 'vite-plus/test';

import { stillAir } from '../../model/room-air';
import {
  airNews,
  machineRoom,
  machineSlice,
  settledRoom,
  stepAir,
  stepMachines,
  type MachineKind,
  type RoomWeather,
} from '../../model/two-machines';
import { readWords } from '../../runtime/read-words';
import { createRoomAir, roomGrid } from '../../runtime/room-air';
import { createWebGpuContext } from '../../runtime/webgpu-context';

const winter: RoomWeather = { heating: true, outside: -5, wanted: 21, sun: 0, moisture: 6 },
  summer: RoomWeather = { heating: false, outside: 33, wanted: 25, sun: 0.5, moisture: 11 },
  { nx, ny } = roomGrid,
  cells = nx * ny;

test.each([
  ['the wall unit in winter', winter, 'unit'],
  ['the wall unit in summer', summer, 'unit'],
  ['the floor in winter', winter, 'floor'],
] as const)('%s: the air on the chip is that of the model', async (_, weather, runs: MachineKind) => {
  const context = await createWebGpuContext(),
    air = await createRoomAir(context),
    room = settledRoom(weather),
    model = stillAir(machineRoom.width, machineRoom.height, nx, 0);
  try {
    air.fill(room.air, airNews(room.air));
    const planes = () => readWords(context, air.inspect().air, [{ word: 0, count: 4 * cells }]),
      first = await planes();
    // The model's rows of speeds are one place longer, with the walls at both ends.
    model.celsius.set(first.subarray(0, cells));
    for (let y = 0; y < ny; y++) {
      model.across.set(first.subarray(2 * cells + y * nx, 2 * cells + (y + 1) * nx), y * (nx + 1));
    }
    model.up.set(first.subarray(3 * cells, 4 * cells));
    // Both get the same orders, so only the air can differ.
    for (let k = 0; k < 10 / machineSlice; k++) {
      const orders = stepMachines(room, { ...weather, runs }, airNews(model), machineSlice);
      air.run(1, () => orders, 4);
      stepAir(model, orders, machineSlice);
    }
    const last = await planes(),
      mean = (values: Float32Array) => values.reduce((sum, value) => sum + value, 0) / values.length,
      apart = last.subarray(0, cells).map((celsius, n) => Math.abs(celsius - model.celsius[n]));
    expect(Math.abs(mean(last.subarray(0, cells)) - mean(model.celsius))).toBeLessThan(0.03);
    expect(mean(apart)).toBeLessThan(0.25);
    expect(Math.abs(Math.max(...last.subarray(0, cells)) - Math.max(...model.celsius))).toBeLessThan(0.7);
  } finally {
    air.dispose();
    context.dispose();
  }
});
