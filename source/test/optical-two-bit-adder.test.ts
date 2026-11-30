import { expect, test, vi } from 'vite-plus/test';

import { applyFieldEdits } from '../model/field-edits';
import { createFieldScene } from '../model/field-scenes';
import { opticalHalfAdderCalibration } from '../model/optical-half-adder';
import { opticalTwoBitAdderFixture, opticalTwoBitAdderSceneId } from '../model/optical-two-bit-adder';
import { readOpticalApertures, type OpticalStrengths } from '../runtime/optical-aperture-read';
import { createOpticalTwoBitAdder } from '../runtime/optical-two-bit-adder';
import type { WebGpuContext } from '../runtime/webgpu-context';

vi.mock('../runtime/optical-aperture-read', () => ({ readOpticalApertures: vi.fn() }));

const healthy = () => true;

test('a paused detector reports changed carry links only after their lasers are applied', async () => {
  const scene = createFieldScene(opticalTwoBitAdderSceneId);
  const { stages } = opticalTwoBitAdderFixture(scene.document)!;
  const [low, high, restored] = stages;
  const { document } = applyFieldEdits(scene.document, [
    {
      kind: 'set-enabled',
      targets: [low.inputs[0].id, low.inputs[1].id, high.inputs[0].id],
      enabled: true,
    },
  ]);
  const adder = createOpticalTwoBitAdder();
  const dark: OpticalStrengths = [0, 0];
  const { thresholds } = opticalHalfAdderCalibration;
  const carry: OpticalStrengths = [0, 2 * thresholds.carry];
  const sum: OpticalStrengths = [2 * thresholds.sum, 0];
  const upstream = [carry, sum, dark];
  const settled = [carry, sum, carry];
  vi.mocked(readOpticalApertures)
    .mockResolvedValueOnce([dark, dark, dark])
    .mockResolvedValueOnce(upstream)
    .mockResolvedValue(settled);

  const context = {} as WebGpuContext;
  const source = {} as GPUBuffer;
  const offsets = new Map(stages.map(({ grid }) => [grid.id, 0]));
  const frames = new Map();
  const plan = (time: number) => adder.plan(document, time, false, [], healthy);
  const publish = (transaction: ReturnType<typeof plan>, time: number) =>
    adder.publish(transaction, time, true, context, source, offsets, frames, healthy);
  const links = (p: boolean, c: boolean) =>
    new Map<string, boolean>([
      [restored.inputs[0].id, p],
      [restored.inputs[1].id, c],
    ]);

  await publish(plan(0), 0);

  const beforeMeasurement = plan(0);
  expect(adder.applyDrives(beforeMeasurement, restored.grid.id)).toEqual(links(false, false));
  const measured = await publish(beforeMeasurement, 13);
  expect(measured).toEqual({
    status: 'restored',
    drives: [false, false],
    sample: { time: 13, strengths: upstream },
  });

  const handoff = plan(13);
  expect(adder.applyDrives(handoff, restored.grid.id)).toEqual(links(true, true));
  const applied = await publish(handoff, 13);
  expect(applied?.drives).toEqual([true, true]);
  expect(applied?.result).toBeUndefined();

  const beforeSettled = await publish(plan(13), 25.99);
  expect(beforeSettled?.status).toBe('restored');
  expect(beforeSettled?.result).toBeUndefined();

  const result = await publish(plan(25.99), 26);
  expect(result).toEqual({
    status: 'ready',
    drives: [true, true],
    sample: { time: 26, strengths: settled },
    result: [true, false, false],
  });
});
