import { expect, test, vi } from 'vite-plus/test';

import { createFieldScene } from '../../model/field-scenes';
import { withPlaying } from '../../model/field-workspace';
import { opticalHalfAdderCalibration } from '../../model/optical-half-adder';
import { opticalTwoBitAdderFixture, opticalTwoBitAdderSceneId } from '../../model/optical-two-bit-adder';
import { FieldSession, type FieldSessionCommit } from '../../runtime/field-session';

test('the hidden two-bit stages add correctly from measured light and reject superseded reads', async () => {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  document.body.append(canvas);
  const session = new FieldSession(canvas);
  const scene = createFieldScene(opticalTwoBitAdderSceneId);
  const fixture = opticalTwoBitAdderFixture(scene.document)!;
  const [low, high, restored] = fixture.stages;
  const inputs = [low.inputs[0], high.inputs[0], low.inputs[1], high.inputs[1]];
  const { thresholds } = opticalHalfAdderCalibration;
  let commit: FieldSessionCommit;
  let enabled = inputs.map((input) => input.enabled);
  const originalMap = GPUBuffer.prototype.mapAsync;
  let releaseMap: (() => void) | undefined;

  async function toggle(a: number, b: number) {
    const next = [(a & 1) !== 0, (a & 2) !== 0, (b & 1) !== 0, (b & 2) !== 0];
    const before = commit.time;
    const operations = inputs.flatMap(({ id }, index) =>
      enabled[index] === next[index]
        ? []
        : [{ kind: 'set-enabled' as const, targets: [id], enabled: next[index] }],
    );
    if (operations.length) {
      commit = await session.edit(operations);
      enabled = next;
      expect(commit.opticalTwoBit?.result).toBeUndefined();
      expect(commit.time).toBe(before);
    }
  }

  async function advance(seconds: number) {
    const end = commit.time + seconds;
    while (commit.time < end - 1e-7) {
      commit = await session.advance(Math.min(seconds, 0.24, end - commit.time));
    }
  }

  async function settled() {
    const end = commit.time + 30;
    while (commit.opticalTwoBit?.status !== 'ready' && commit.time < end) {
      commit = await session.advance(0.24);
    }
    const readout = commit.opticalTwoBit;
    expect(readout?.status).toBe('ready');
    if (!readout?.result || !readout.sample) {
      throw Error('Expected a native measured result');
    }
    return {
      result: readout.result.map(Number).join(''),
      strengths: readout.sample.strengths,
      drives: readout.drives,
    };
  }

  try {
    await session.ready;
    session.setViewVisible(0, false);
    commit = await session.replace(scene.document, withPlaying(scene.workspace, false));
    // Not all 16 sums: the stages are separate grids joined only by the thresholded P and C0 bits, and these five
    // give each stage (low bits, high bits, P with C0) all four of its input pairs.
    for (const [a, b] of [
      [3, 3],
      [3, 1],
      [0, 2],
      [0, 1],
      [1, 0],
    ] as const) {
      await toggle(a, b);
      const { result, strengths, drives } = await settled();
      const [lowStrengths, highStrengths, restoredStrengths] = strengths;
      expect(lowStrengths).toBeDefined();
      expect(highStrengths).toBeDefined();
      expect(restoredStrengths).toBeDefined();
      const c0 = lowStrengths![1] >= thresholds.carry;
      const p = highStrengths![0] >= thresholds.sum;
      const g = highStrengths![1] >= thresholds.carry;
      const h = restoredStrengths![1] >= thresholds.carry;
      expect(drives).toEqual([p, c0]);
      expect(result).toBe((a + b).toString(2).padStart(3, '0'));
      if (a === 3 && b === 3) {
        expect([g, h]).toEqual([true, false]);
      } else if (a === 3 && b === 1) {
        expect([g, h]).toEqual([false, true]);
      }
    }
    await toggle(0, 0);
    expect((await settled()).drives).toEqual([false, false]);

    // Hold the actual upstream map across the accepting edit, then release its obsolete result.
    await toggle(3, 1);
    await advance(12.95);
    await session.setWorkspace(scene.workspace);
    GPUBuffer.prototype.mapAsync = function (mode, offset, size) {
      const mapped = originalMap.call(this, mode, offset, size);
      return this.label === 'Optical aperture readback'
        ? mapped.then(
            () =>
              new Promise<void>((resolve) => {
                releaseMap = resolve;
              }),
          )
        : mapped;
    };
    await advance(0.1);
    await vi.waitFor(() => expect(releaseMap).toBeDefined());
    GPUBuffer.prototype.mapAsync = originalMap;
    await toggle(2, 2);
    expect(commit.opticalTwoBit?.drives).toEqual([false, false]);
    expect(commit.opticalTwoBit?.result).toBeUndefined();
    releaseMap?.();
    await session.setWorkspace(withPlaying(scene.workspace, false));
    expect((await settled()).result).toBe('100');
    expect(commit.opticalTwoBit?.drives).toEqual([false, false]);

    const stock = restored.grid.grid;
    commit = await session.edit([
      {
        kind: 'replace-grid',
        target: restored.grid.id,
        grid: { ...stock, params: { ...stock.params, averaging: 0.3 } },
      },
    ]);
    expect(commit.opticalTwoBit).toMatchObject({ status: 'uncalibrated' });
    expect(commit.opticalTwoBit?.result).toBeUndefined();
    commit = await session.edit([{ kind: 'replace-grid', target: restored.grid.id, grid: stock }]);
    expect((await settled()).result).toBe('100');

    commit = await session.gridInput(restored.grid.id, { restart: true });
    expect(commit.opticalTwoBit?.result).toBeUndefined();
    expect((await settled()).result).toBe('100');
    expect((await session.draw())?.views ?? []).toHaveLength(0);
  } finally {
    GPUBuffer.prototype.mapAsync = originalMap;
    releaseMap?.();
    session.dispose();
    canvas.remove();
  }
}, 240_000);
