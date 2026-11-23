import type { Texture } from 'vgpu/core';
import { afterEach, expect, test, vi } from 'vite-plus/test';

import { initialMainRecipe } from '../../app/main-controller';
import marchingSquares from '../../fields/marching-squares.wgsl?raw';
import { createLook, passLook } from '../../looks';
import { defaultSliceRate, validateFieldDocument } from '../../model/field-document';
import type { FieldRef, ScalarSelection } from '../../model/field-output';
import { sceneLookReference } from '../../model/field-scenes';
import { scalarChannelKey, subjectPolicy } from '../../model/field-workspace';
import { squareLattice } from '../../model/lattice';
import { kindOf } from '../../model/quantity';
import { fieldProgramSampleWgsl } from '../../runtime/field-gpu-layout';
import { createOrderedFieldProgram, prepareFieldProgram } from '../../runtime/field-plan';
import { createFieldWebGpu, type FieldWebGpu } from '../../runtime/field-webgpu';
import {
  createFieldWebGpuQueries,
  type FieldWebGpuQueries,
  type FieldGpuScalarFrame,
} from '../../runtime/field-webgpu-queries';
import { createFieldWebGpuView, type FieldWebGpuView } from '../../runtime/field-webgpu-view';
import { prepareFieldDisplayWgsl, prepareFieldWgsl } from '../../runtime/field-wgsl';
import { advanceSpatialState, createSpatialState } from '../../runtime/spatial-state';
import { createWebGpuContext, type WebGpuContext } from '../../runtime/webgpu-context';

let context: WebGpuContext | undefined,
  evaluator: FieldWebGpu | undefined,
  queries: FieldWebGpuQueries | undefined,
  renderer: FieldWebGpuView | undefined,
  target: Texture | undefined;
const diagnosticBuffers: GPUBuffer[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  renderer?.dispose();
  queries?.dispose();
  evaluator?.dispose();
  target?.destroy();
  for (const buffer of diagnosticBuffers.splice(0)) {
    buffer.destroy();
  }
  context?.dispose();
  context = undefined;
  evaluator = undefined;
  queries = undefined;
  renderer = undefined;
  target = undefined;
});

test('Charge dance native contour draw range contains only final same-frame MS segments after ordinary advances', async () => {
  const n = 64,
    cells = (n - 1) ** 2,
    segmentBytes = cells * 2 * 16;
  const recipe = initialMainRecipe('charge-dance', 2288764886),
    workspace = recipe.workspace;
  const view = workspace.modes.living.views[0];
  if (kindOf(view.subject) !== 'scalar') {
    throw Error('Scalar Charge dance output required');
  }
  const output = view.subject as FieldRef<ScalarSelection>;
  const look = passLook(
    createLook('recommended', sceneLookReference('charge-dance', 2288764886)),
    output,
  ).look;
  expect(look.overlays.contour).toBe(true);
  const index = validateFieldDocument(recipe.document, workspace.experiments);
  const program = createOrderedFieldProgram(recipe.document, index, workspace.experiments, 'living', [
    { ref: output, lattice: squareLattice(n) },
  ]);
  let state = createSpatialState(recipe.document.root);
  for (let tick = 0; tick < 231; tick++) {
    state = advanceSpatialState(
      recipe.document.root,
      state,
      1 / 60,
      defaultSliceRate,
      undefined,
      workspace.experiments.living,
    );
  }
  context = await createWebGpuContext();
  const gpu = context.device.gpu,
    createBuffer = gpu.createBuffer.bind(gpu);
  let segments: GPUBuffer | undefined, indirect: GPUBuffer | undefined;
  // Diagnostic read capability only; production allocation/count/reset/draw code is unchanged.
  vi.spyOn(gpu, 'createBuffer').mockImplementation((descriptor) => {
    const segment = descriptor.size === segmentBytes && (descriptor.usage & 128) !== 0;
    const argument = descriptor.size === 16 && (descriptor.usage & 256) !== 0;
    const buffer = createBuffer({ ...descriptor, usage: descriptor.usage | (segment || argument ? 4 : 0) });
    if (segment) {
      segments = buffer;
    }
    if (argument) {
      indirect = buffer;
    }
    return buffer;
  });
  evaluator = createFieldWebGpu(context);
  queries = await createFieldWebGpuQueries(context);
  renderer = await createFieldWebGpuView(context);
  target = context.device.createTexture({
    kind: '2d',
    size: [640, 640],
    format: context.capabilities.canvasFormat,
    usage: ['render_attachment', 'copy_src'],
  });
  const scalarPolicy = subjectPolicy(view)!;
  const config = {
    rule: 'zero' as const,
    autoRange: true,
    autoLevel: true,
    fraction: scalarPolicy.autoFraction,
    attackSeconds: 1,
    holdSeconds: 0,
    memorySeconds: 0,
    threshold: 0,
    bounds: scalarPolicy.bounds,
    sceneSeconds: 1 / 60,
  };
  let frame: FieldGpuScalarFrame | undefined;
  let root: ReturnType<FieldWebGpu['output']> | undefined;
  for (let iteration = 0; iteration < 16; iteration++) {
    if (iteration) {
      state = advanceSpatialState(
        recipe.document.root,
        state,
        1 / 60,
        defaultSliceRate,
        undefined,
        workspace.experiments.living,
      );
    }
    const prepared = prepareFieldProgram(program, recipe.document, state, []);
    await evaluator.evaluate(prepareFieldWgsl(prepared));
    root = evaluator.output(program.requests[0].nativeRoot);
    const input = { root, selection: program.requests[0].selection };
    const identity = {
      channel: scalarChannelKey('living', 0, output),
      generation: { session: 1, document: 1, update: state.update },
      time: state.time,
      output,
      latticeId: 1,
      policyRevision: 0,
    };
    frame = await queries.updateScalarFrame(input, config, identity, frame);
    await renderer.render(
      root,
      {
        surface: 0,
        output,
        analyticDisplay: {
          root,
          preparation: prepareFieldDisplayWgsl(prepared, 0),
          parameters: evaluator.parameters(),
          sources: [],
        },
        contourMode: 'marching-squares',
        scalarFrame: frame,
        scalarPolicy: { ...scalarPolicy, output },
        colorBounds: scalarPolicy.bounds,
        look,
        camera: workspace.camera,
        raster: { cssWidth: 640, cssHeight: 640, width: 640, height: 640 },
      },
      () => target!.gpu,
    );
  }
  expect(renderer.stats.contourComputeCount).toBe(16);
  expect(queries.stats.readbackBytes).toBe(0);
  if (!root || !segments || !indirect) {
    throw Error('Actual contour resources were not captured');
  }
  const referenceBytes = cells * 3 * 16;
  const reference = createBuffer({ size: referenceBytes, usage: 128 | 4 });
  diagnosticBuffers.push(reference);
  const shader = gpu.createShaderModule({
    code: `${fieldProgramSampleWgsl}\n${marchingSquares}
@group(0) @binding(0) var<storage,read> field:array<FieldProgramSample>;
@group(0) @binding(1) var<storage,read_write> result:array<vec4<f32>>;
@compute @workgroup_size(64) fn main(@builtin(global_invocation_id) invocation:vec3<u32>) {
  let id=invocation.x; if(id>=${cells}u) {return;}
  let x=id%63u; let y=id/63u; let base=${root.sampleOffset}u+y*64u+x;
  let values=vec4<f32>(field[base].components.x,field[base+1u].components.x,
    field[base+65u].components.x,field[base+64u].components.x);
  let cell=ms_cell(values,0.0,0u); let origin=vec2<f32>(f32(x),f32(y));
  result[id*3u]=vec4<f32>(f32(cell.segment_count),0,0,0);
  result[id*3u+1u]=vec4<f32>((origin+cell.first_start)/63.0,(origin+cell.first_end)/63.0);
  result[id*3u+2u]=vec4<f32>((origin+cell.second_start)/63.0,(origin+cell.second_end)/63.0);
}`,
  });
  const pipeline = await gpu.createComputePipelineAsync({
    layout: 'auto',
    compute: { module: shader, entryPoint: 'main' },
  });
  const group = gpu.createBindGroup({
    layout: pipeline.getBindGroupLayout(0),
    entries: [
      { binding: 0, resource: { buffer: root.buffer } },
      { binding: 1, resource: { buffer: reference } },
    ],
  });
  const staging = createBuffer({ size: 16 + segmentBytes + referenceBytes, usage: 1 | 8 });
  diagnosticBuffers.push(staging);
  const encoder = gpu.createCommandEncoder(),
    pass = encoder.beginComputePass();
  pass.setPipeline(pipeline);
  pass.setBindGroup(0, group);
  pass.dispatchWorkgroups(Math.ceil(cells / 64));
  pass.end();
  encoder.copyBufferToBuffer(indirect, 0, staging, 0, 16);
  encoder.copyBufferToBuffer(segments, 0, staging, 16, segmentBytes);
  encoder.copyBufferToBuffer(reference, 0, staging, 16 + segmentBytes, referenceBytes);
  gpu.queue.submit([encoder.finish()]);
  await staging.mapAsync(1);
  const bytes = staging.getMappedRange().slice(0);
  staging.unmap();
  const args = new Uint32Array(bytes, 0, 4),
    referenceFloats = new Float32Array(bytes, 16 + segmentBytes);
  const referenceWords = new Uint32Array(bytes, 16 + segmentBytes),
    drawn = new Uint32Array(bytes, 16, args[1] * 4);
  const expected: string[] = [],
    actual: string[] = [];
  for (let cell = 0; cell < cells; cell++) {
    for (let segment = 0; segment < referenceFloats[cell * 12]; segment++) {
      expected.push(
        Array.from(referenceWords.subarray(cell * 12 + 4 + segment * 4, cell * 12 + 8 + segment * 4)).join(
          ',',
        ),
      );
    }
  }
  for (let segment = 0; segment < args[1]; segment++) {
    actual.push(Array.from(drawn.subarray(segment * 4, segment * 4 + 4)).join(','));
  }
  console.info(
    'CONTOUR_SAME_FRAME',
    JSON.stringify({
      n,
      seed: 2288764886,
      update: state.update,
      time: state.time,
      header: Array.from(args),
      expectedCount: expected.length,
      exactSegmentMismatches: actual.filter((key) => !expected.includes(key)).length,
    }),
  );
  expect(Array.from(args)).toEqual([4, expected.length, 0, 0]);
  expect(actual.toSorted()).toEqual(expected.toSorted());
});
