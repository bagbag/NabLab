import { expect, test } from 'vite-plus/test';

import gearWgsl from '../../fields/loco-gear.wgsl?raw';
import { locoGear, locoRodWords } from '../../model/loco-gear';
import { locoSizeWords } from '../../model/loco-sizes';
import { readWords } from '../../runtime/read-words';
import { createWebGpuContext } from '../../runtime/webgpu-context';

const turns = 24,
  levers = [-1, -0.3, 0.5, 1];

test('the rods in the picture stand as those that the unit tests measure', async () => {
  const context = await createWebGpuContext();
  try {
    const { gpu } = context.device,
      count = 2 * levers.length * turns,
      { gpu: module } = context.device.createShader(`const PI = 3.14159265;
${locoSizeWords}${locoRodWords}${gearWgsl}
@group(0) @binding(0) var<storage, read_write> found: array<Gear, ${count}>;
@compute @workgroup_size(1) fn main() {
  var levers = array<f32, ${levers.length}>(${levers.map((lever) => lever.toFixed(2)).join(', ')});
  for (var k = 0u; k < ${count}u; k++) {
    found[k] = gear_at(RODS[k / ${levers.length * turns}u], f32(k % ${turns}u) * 2.0 * PI / ${turns}.0, levers[k / ${turns}u % ${levers.length}u]);
  }
}`),
      pipeline = await gpu.createComputePipelineAsync({
        layout: 'auto',
        compute: { module, entryPoint: 'main' },
      }),
      found = context.device.createBuffer({ size: 4 * 22 * count, usage: ['storage', 'copy_src'] }).gpu,
      encoder = gpu.createCommandEncoder(),
      pass = encoder.beginComputePass();
    pass.setPipeline(pipeline);
    pass.setBindGroup(
      0,
      gpu.createBindGroup({
        layout: pipeline.getBindGroupLayout(0),
        entries: [{ binding: 0, resource: { buffer: found } }],
      }),
    );
    pass.dispatchWorkgroups(1);
    pass.end();
    gpu.queue.submit([encoder.finish()]);
    const words = await readWords(context, found, [{ word: 0, count: 22 * count }]);
    let worst = 0;
    for (let k = 0; k < count; k++) {
      const gear = locoGear(
          k < count / 2 ? 'rear' : 'front',
          ((k % turns) * 2 * Math.PI) / turns,
          levers[Math.floor(k / turns) % levers.length],
        ),
        { pin, cross, eccentric, foot, block, radius, leverFoot, armFoot, valvePin, tip, held } = gear;
      [pin, cross, eccentric, foot, block, radius, leverFoot, armFoot, valvePin, tip, held]
        .flat()
        .forEach((value, n) => (worst = Math.max(worst, Math.abs(words[22 * k + n] - value))));
    }
    // A tenth of a millimetre.
    expect(worst).toBeLessThan(1e-4);
  } finally {
    context.dispose();
  }
});
