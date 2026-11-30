import { expect, test } from 'vite-plus/test';

import { displayDefaults } from '../../display';
import { analysisLattice } from '../../model/analysis-lattice';
import { fieldRefKey } from '../../model/field-output';
import { createFieldScene } from '../../model/field-scenes';
import { viewSamples, viewScalars } from '../../model/field-workspace';
import { FIELD_GPU_SAMPLE_ABI } from '../../runtime/field-gpu-layout';
import { FieldSession } from '../../runtime/field-session';

const raster = (width: number) => ({ width, height: 96, cssWidth: width, cssHeight: 96 });

test('an evaluator allocation refusal during stock Thin Film local Restart retains the accepted field', async () => {
  const { document: model, workspace } = createFieldScene('grid-thin-film-coated', 17);
  const view = workspace.viewState.views[0];
  const beforeResize = raster(96);
  const afterResize = raster(176);
  const samples = viewSamples(workspace, view);
  const scalarRefs = viewScalars(view);
  expect(new Set([view.subject, ...scalarRefs].map(fieldRefKey)).size).toBe(2);
  expect(scalarRefs).toHaveLength(2);
  // Stock Wave Density and the authored glass contour each have a view root and a 64² statistics root.
  const expectedEvaluatorBytes = (width: ReturnType<typeof raster>) => {
    const { nx, ny } = analysisLattice(
      samples,
      view.fixedGrid === true,
      workspace.camera,
      [width],
      displayDefaults.analysisCells,
    );
    return (nx * ny + 64 ** 2) * 2 * FIELD_GPU_SAMPLE_ABI.sampleStrideBytes;
  };
  const oldBytes = expectedEvaluatorBytes(beforeResize);
  const newBytes = expectedEvaluatorBytes(afterResize);
  expect(newBytes).toBeGreaterThan(oldBytes);

  const canvas = document.createElement('canvas');
  canvas.width = beforeResize.width;
  canvas.height = beforeResize.height;
  document.body.append(canvas);
  const contextFailures: unknown[] = [];
  const session = new FieldSession(canvas, {
    onEvent(event) {
      if (event.kind === 'context-lost') {
        contextFailures.push(event.failure);
      }
    },
  });
  const createBuffer = GPUDevice.prototype.createBuffer;
  const popErrorScope = GPUDevice.prototype.popErrorScope;
  try {
    await session.ready;
    session.resizeView(0, beforeResize);
    const first = await session.replace(model, workspace, false);
    expect(first.time).toBe(0);
    await session.advance(0.2);
    const accepted = await session.advance(0.2);
    expect(accepted.time).toBeCloseTo(0.4, 10);
    async function observe(commit: typeof accepted) {
      const output = commit.outputs.find(
        ({ descriptor }) => fieldRefKey(descriptor.ref) === fieldRefKey(view.subject),
      );
      if (!output) {
        throw Error('Expected the accepted stock Wave density');
      }
      const { descriptor } = output;
      const read = await session.observe(
        {
          kind: 'samples',
          view: 0,
          source: 'drawn',
          output: descriptor.ref,
          latticeId: descriptor.lattice.id,
          policyRevision: 0,
          geometryRevision: 0,
          points: [
            [0.16875, 0.5],
            [0.18125, 0.5],
            [0.19375, 0.5],
          ],
        },
        commit.generation.document,
      );
      if (read.kind !== 'samples') {
        throw Error('Expected accepted Thin Film density samples');
      }
      return read;
    }
    const before = await observe(accepted);
    expect(before.samples.every(({ nativeValid }) => nativeValid)).toBe(true);
    const acceptedValues = before.samples.map(({ components }) => components[0]);
    expect(Math.max(...acceptedValues)).toBeGreaterThan(1e-8);

    let reservedOutput = false;
    let injected = 0;
    GPUDevice.prototype.createBuffer = function (request) {
      reservedOutput ||= request.size === newBytes && request.usage === (0x80 | 0x08 | 0x04);
      return createBuffer.call(this, request);
    };
    GPUDevice.prototype.popErrorScope = async function () {
      const result = await popErrorScope.call(this);
      if (reservedOutput && injected === 0 && result === null) {
        injected++;
        return new GPUOutOfMemoryError('injected Thin Film evaluator reservation refusal');
      }
      return result;
    };
    try {
      // A desktop resize changes pending view analysis. The ordinary grid Restart can claim it before the next draw.
      session.resizeView(0, afterResize);
      await expect(session.gridInput(view.subject.object, { restart: true })).rejects.toThrow(
        'Field buffers could not be reserved: injected Thin Film evaluator reservation refusal',
      );
      expect(injected).toBe(1);
    } finally {
      GPUDevice.prototype.createBuffer = createBuffer;
      GPUDevice.prototype.popErrorScope = popErrorScope;
    }
    const after = await observe(accepted);
    expect(contextFailures).toEqual([]);
    expect(after.generation).toEqual(before.generation);
    expect(after.latticeId).toBe(before.latticeId);
    expect(after.time).toBe(before.time);
    expect(after.samples).toEqual(before.samples);

    const restarted = await session.gridInput(view.subject.object, { restart: true });
    expect(restarted.generation).toEqual(accepted.generation);
    expect(restarted.time).toBe(accepted.time);
    const atRest = await observe(restarted);
    expect(atRest.generation).toEqual(accepted.generation);
    expect(atRest.time).toBe(accepted.time);
    expect(atRest.samples.every(({ nativeValid }) => nativeValid)).toBe(true);
    expect(atRest.samples.map(({ components }) => components[0])).toEqual([0, 0, 0]);
    const frame = await session.draw();
    expect(frame?.drawErrors).toEqual([]);
    expect(frame?.views[0]).toMatchObject({
      generation: accepted.generation,
      output: view.subject,
      raster: afterResize,
    });
    expect(contextFailures).toEqual([]);
  } finally {
    session.dispose();
    canvas.remove();
  }
});
