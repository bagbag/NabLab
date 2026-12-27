import { expect, test } from 'vite-plus/test';

import { sceneGrids } from '../../model/field-document';
import { createFieldScene } from '../../model/field-scenes';
import { readHeatPump } from '../../model/heat-pump';
import {
  circuitInputs,
  fromTank,
  heatTank,
  pumpBalance,
  runCircuit,
  settledCircuit,
} from '../../model/heat-pump-scene';
import { cellHolds, createHeatTank } from '../../runtime/heat-tank';
import { createWebGpuContext } from '../../runtime/webgpu-context';

const { params } = sceneGrids(createFieldScene('fridge-cycle').document).find(
    ({ node }) => node.grid.solver === 'heat-pump',
  )!.node.grid,
  [wide, high] = heatTank.cells;

/** The tank beside the machine, which has heated a floor until now. */
async function heating(coiled = false) {
  const context = await createWebGpuContext(),
    { gpu } = context.device,
    tank = await createHeatTank(context),
    circuit = settledCircuit(params),
    settings = () => fromTank(params, tank.news().drawn),
    reading = () => readHeatPump(circuit.pump, circuitInputs(settings(), circuit.litres));
  /** kJ from the machine, in the tank's time. */
  let heat = 0;
  return {
    news: tank.news,
    heat: () => heat,
    power: () => reading().heatOut,
    efficiency: () => pumpBalance(reading()).lasting,
    async seconds(count: number, draws = 0) {
      for (let k = 0; k < 10 * count; k++) {
        runCircuit(circuit, settings(), 0.1);
        const { heatOut } = reading();
        heat += heatOut * 0.1 * heatTank.faster;
        tank.run({ heat: heatOut, flow: circuit.litres, draws, coiled }, 0.1);
        // What it tells is a frame late, as on a screen.
        await gpu.queue.onSubmittedWorkDone();
        await new Promise((next) => setTimeout(next));
      }
    },
    /** °C of every cell. */
    async water() {
      const { water } = tank.inspect(),
        to = gpu.createBuffer({ size: 4 * wide * high, usage: 0x01 | 0x08 }),
        encoder = gpu.createCommandEncoder();
      encoder.copyBufferToBuffer(water, 0, to, 0, to.size);
      gpu.queue.submit([encoder.finish()]);
      await to.mapAsync(1);
      const copy = new Float32Array(to.getMappedRange().slice(0));
      to.destroy();
      return copy;
    },
    close: () => {
      tank.dispose();
      context.dispose();
    },
  };
}

test('the tank keeps the machine’s heat in layers, and its tap draws them from the top', async () => {
  const machine = await heating(),
    /** kJ in the water more than at first, and what the tap took. */
    held = async () =>
      (await machine.water()).reduce((sum, celsius) => sum + celsius - heatTank.start, 0) * cellHolds,
    /** The share of the height that is colder than this. */
    colder = (than: number) => machine.news().rows.filter((celsius) => celsius < than).length / high,
    balance = async () =>
      expect(Math.abs(((await held()) + machine.news().taken) / machine.heat() - 1)).toBeLessThan(0.02);
  await machine.seconds(15);
  // Warm water lies on top of cold, and no water between them is warmer or colder than what came in.
  const at = (share: number) => machine.news().rows[Math.round(share * high)];
  expect(at(0.05)).toBeGreaterThan(heatTank.start + 8);
  expect(at(0.8)).toBeCloseTo(heatTank.start, 0);
  const easy = machine.efficiency();
  await machine.seconds(50);
  expect(machine.efficiency()).toBeLessThan(0.85 * easy);
  await balance();

  const warm = machine.news().tapped,
    half = (warm + heatTank.cold) / 2,
    climbs: number[] = [];
  let sags = 0;
  for (let k = 0; k < 20 && colder(half) < 0.9; k++) {
    await machine.seconds(2, heatTank.draws);
    climbs.push(colder(half));
    // The tap has warm water until the cold is all but there.
    if (colder(half) < 0.7) {
      sags = warm - machine.news().tapped;
    }
  }
  climbs.forEach((share, k) => expect(share).toBeGreaterThan((climbs[k - 1] ?? 0) - 0.02));
  expect(climbs.at(-1)).toBeGreaterThan(0.9);
  expect(sags).toBeLessThan(0.25 * (warm - heatTank.cold));
  const water = await machine.water();
  expect(Math.min(...water)).toBeGreaterThan(heatTank.cold - 0.5);
  await balance();
  machine.close();
}, 60_000);

test('through a coil the tank gets all the heat, but the machine runs hotter for it', async () => {
  const direct = await heating(),
    coil = await heating(true);
  /** How far apart the rows are, but for those at the roof and the floor. */
  const layers = ({ news }: typeof coil) => {
    const rows = news().rows.subarray(12, high - 12);
    return Math.max(...rows) - Math.min(...rows);
  };
  await direct.seconds(16);
  await coil.seconds(16);
  // What rises off the coil stirs the tank, before the machine has drawn all the cold water from the other.
  expect(layers(coil)).toBeLessThan(0.3 * layers(direct));
  await direct.seconds(14);
  await coil.seconds(14);
  const inWater =
      (await coil.water()).reduce((sum, celsius) => sum + celsius - heatTank.start, 0) * cellHolds,
    { tube, turns, left, right } = heatTank.coil,
    area = turns * Math.PI * (right - left) * heatTank.cell * Math.PI * tube,
    { gap } = coil.news();
  expect(Math.abs(inWater / coil.heat() - 1)).toBeLessThan(0.02);
  // W/m²·K, of water that rises by itself off a level tube, less what the tube holds back.
  const passes = (1000 * coil.power()) / area / gap;
  expect(passes).toBeGreaterThan(250);
  expect(passes).toBeLessThan(600);
  expect(coil.efficiency()).toBeLessThan(0.9 * direct.efficiency());
  direct.close();
  coil.close();
}, 60_000);
