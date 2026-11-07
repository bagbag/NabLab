import assert from 'node:assert/strict';

import { test } from 'vite-plus/test';

import { createCustomInputProcessor } from '../runtime/custom-input.ts';
import { sparseArray } from './fixtures/sparse-array.ts';

const generation = { session: 1, document: 2, update: 3 };
const input = (overrides = {}) => ({
  id: 'custom',
  code: '(x,y,t,s)=>x+2*y+t+s',
  softness: 0.12,
  worldToLocal: [2, 0, -1, 0, -2, 1],
  ...overrides,
});
const request = (overrides = {}) => ({
  id: 4,
  generation,
  samples: 3,
  time: 0.25,
  inputs: [input()],
  ...overrides,
});

test('custom input samples transformed endpoint coordinates directly into recyclable Float32 storage', () => {
  const processor = createCustomInputProcessor();
  const buffer = new ArrayBuffer(9 * 4);
  const result = processor.sample(request({ inputs: [input({ buffer })] }));
  assert.equal(result.kind, 'result');
  assert.equal(result.inputs[0].values.buffer, buffer);
  assert.deepEqual(
    [...result.inputs[0].values],
    [1.37, 2.37, 3.37, -0.63, 0.37, 1.37, -2.63, -1.63, -0.63].map(Math.fround),
  );
  assert.equal(result.generation, generation);
  assert.ok(result.elapsedMs >= 0);
  processor.dispose();
});

test('raw custom values may exceed the contribution limit before GPU gain; non-Float32 values reject', () => {
  const processor = createCustomInputProcessor();
  const result = processor.sample(request({ inputs: [input({ code: '()=>1100000' })] }));
  assert.ok(result.inputs[0].values.every((value) => value === 1100000));
  for (const code of ['()=>NaN', '()=>Infinity', '()=>1e39', '()=>"1"']) {
    assert.throws(() => processor.sample(request({ inputs: [input({ code })] })), /Custom input 'custom'/);
  }
  assert.equal(processor.sample(request()).kind, 'result');
});

test('metadata is validated before any custom expression is compiled', () => {
  const processor = createCustomInputProcessor();
  const explosive = input({ code: '(()=>{throw new Error("compiled too early")})()' });
  for (const patch of [
    { samples: 1 },
    { time: -1 },
    { generation: { session: 1, document: 2 } },
    { inputs: [explosive, explosive] },
    { inputs: [input({ worldToLocal: [1, 0, 0, 0, Infinity, 0] })] },
    { inputs: [input({ ...explosive, worldToLocal: sparseArray(6) })] },
  ]) {
    assert.throws(
      () => processor.sample(request({ inputs: [explosive], ...patch })),
      (error) => !error.message.includes('compiled too early'),
    );
  }
  const buffer = new ArrayBuffer(9 * 4);
  assert.throws(
    () => processor.sample(request({ inputs: [input({ buffer }), input({ id: 'other', buffer })] })),
    /shared recycle buffer/,
  );
  assert.throws(
    () =>
      processor.sample(
        request({ samples: 1024, inputs: Array.from({ length: 17 }, (_, i) => input({ id: String(i) })) }),
      ),
    /budget/,
  );
});

test('multiple custom inputs retain stable order, full local transforms and legacy three-argument functions', () => {
  const processor = createCustomInputProcessor();
  const result = processor.sample(
    request({
      inputs: [
        input({ id: 'turned', code: '(x,y,t)=>x-y+t', worldToLocal: [0, 2, -1, -2, 0, 1] }),
        input({ id: 'flat', code: '()=>-2' }),
      ],
    }),
  );
  assert.deepEqual(
    result.inputs.map((input) => input.id),
    ['turned', 'flat'],
  );
  assert.equal(result.inputs[0].values[0], -1.75);
  assert.equal(result.inputs[0].values[8], 2.25);
  assert.ok(result.inputs[1].values.every((value) => value === -2));
});
