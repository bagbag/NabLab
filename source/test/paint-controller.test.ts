import { expect, test } from 'vite-plus/test';

import {
  PaintController,
  type AcceptedPaintStroke,
  type PaintEdit,
  type PaintedProducer,
} from '../app/paint-controller.ts';

function applyTo(producer: PaintedProducer, edit: PaintEdit): PaintedProducer {
  if (edit.kind !== 'patch-painted-values' || edit.target !== 'paint') {
    throw Error('Unexpected paint edit');
  }
  const values = producer.values.slice();
  for (const patch of edit.patches) {
    const index = patch.address.row * producer.samples + patch.address.column;
    if (!Object.is(values[index], patch.before)) {
      throw Error('Stale paint patch');
    }
    values[index] = patch.after;
  }
  return { kind: 'painted', samples: producer.samples, values };
}

function controllerWith(
  values: readonly number[],
  samples: number,
  apply?: (edit: PaintEdit) => Promise<PaintedProducer>,
) {
  let accepted: PaintedProducer = { kind: 'painted', samples, values };
  const edits: PaintEdit[] = [],
    transactions: AcceptedPaintStroke[] = [];
  const controller = new PaintController(
    { target: 'paint', producer: accepted },
    async (edit) => {
      edits.push(edit);
      accepted = await (apply ? apply(edit) : Promise.resolve(applyTo(accepted, edit)));
      return accepted;
    },
    (transaction) => transactions.push(transaction),
  );
  return {
    controller,
    edits,
    transactions,
    get accepted() {
      return accepted;
    },
  };
}

test('a completed stroke publishes one forward and inverse semantic transaction', async () => {
  const setup = controllerWith(Array(16).fill(0), 4),
    { controller, edits, transactions } = setup;
  await controller.beginStroke({ x: 0, y: 0 }, 0.12345678901234566);
  expect(await controller.finishStroke({ x: 1, y: 0 }, 0.12345678901234566)).toBe(true);
  expect(setup.accepted.values.slice(0, 4)).toEqual(Array(4).fill(0.12345678901234566));
  expect(edits).toHaveLength(2);
  expect(transactions).toHaveLength(1);
  expect(transactions[0].forward).toEqual({
    kind: 'patch-painted-values',
    target: 'paint',
    patches: [0, 1, 0, 1, 2, 3, 2, 3].map((column, index) => ({
      address: { column, row: index < 2 ? 0 : index < 4 ? 1 : index < 6 ? 0 : 1 },
      before: 0,
      after: 0.12345678901234566,
    })),
  });
  expect(transactions[0].inverse.patches.map(({ address }) => address)).toEqual(
    transactions[0].forward.patches.map(({ address }) => address),
  );
  expect(
    transactions[0].inverse.patches.every(
      ({ before, after }) => before === 0.12345678901234566 && after === 0,
    ),
  ).toBe(true);
});

test('coalesces moved pointer intent, retains pointer-up, and rejects a new stroke while finishing', async () => {
  let releaseFirst!: (producer: PaintedProducer) => void,
    accepted: PaintedProducer = { kind: 'painted', samples: 8, values: Array(64).fill(0) };
  const edits: PaintEdit[] = [],
    transactions: AcceptedPaintStroke[] = [],
    controller = new PaintController(
      { target: 'paint', producer: accepted },
      (edit) => {
        edits.push(edit);
        if (edits.length === 1) {
          return new Promise((resolve) => {
            releaseFirst = (next) => resolve(next);
          });
        }
        accepted = applyTo(accepted, edit);
        return Promise.resolve(accepted);
      },
      (transaction) => transactions.push(transaction),
    );

  void controller.beginStroke({ x: 0, y: 0 }, 3);
  controller.moveStroke({ x: 0.25, y: 0 }, 3);
  controller.moveStroke({ x: 0.5, y: 0 }, 3);
  const finishing = controller.finishStroke({ x: 1, y: 0 }, 3);
  expect(() => controller.beginStroke({ x: 0, y: 0 }, 4)).toThrow(/busy/);
  expect(edits).toHaveLength(1);

  accepted = applyTo(accepted, edits[0]);
  releaseFirst(accepted);
  expect(await finishing).toBe(true);
  expect(edits).toHaveLength(2);
  expect(edits[1].patches.map(({ address }) => `${address.column},${address.row}`)).toEqual([
    ...Array.from({ length: 6 }, (_, index) => `${index + 2},0`),
    ...Array.from({ length: 6 }, (_, index) => `${index + 2},1`),
  ]);
  expect(accepted.values.slice(0, 8)).toEqual(Array(8).fill(3));
  expect(transactions).toHaveLength(1);
});

test('sealing waits for a submitted patch and discards pointer-up intent', async () => {
  let release!: (producer: PaintedProducer) => void;
  const setup = controllerWith(
    Array(4).fill(0),
    2,
    () =>
      new Promise((resolve) => {
        release = resolve;
      }),
  );
  const { controller, edits, transactions } = setup;
  const started = controller.beginStroke({ x: 0, y: 0 }, 3);
  const finishing = controller.finishStroke({ x: 1, y: 0 }, 3);
  const sealed = controller.sealAcceptedPrefix();
  expect(transactions).toHaveLength(0);

  release(applyTo(setup.accepted, edits[0]));
  await Promise.all([started, finishing, sealed]);
  expect(edits).toHaveLength(1);
  expect(transactions).toHaveLength(1);
  expect(transactions[0].forward).toEqual(edits[0]);
  expect(applyTo(setup.accepted, transactions[0].inverse).values).toEqual(Array(4).fill(0));
});

test('a rejected numeric edit preserves accepted prefix and can retry the retained final point', async () => {
  let rejectNext = false;
  const setup = controllerWith(Array(16).fill(0), 4, async (edit) => {
    if (rejectNext) {
      rejectNext = false;
      throw Error('paint contribution rejected');
    }
    return applyTo(setup.accepted, edit);
  });
  await setup.controller.beginStroke({ x: 0, y: 0 }, 6);
  rejectNext = true;
  await expect(setup.controller.finishStroke({ x: 1, y: 0 }, 6)).rejects.toThrow(
    'paint contribution rejected',
  );
  expect(setup.accepted.values.slice(0, 8)).toEqual([6, 6, 0, 0, 6, 6, 0, 0]);
  expect(setup.controller.busy).toBe(true);
  expect(setup.controller.retryable).toBe(true);

  await setup.controller.retry();
  expect(setup.accepted.values.slice(0, 8)).toEqual(Array(8).fill(6));
  expect(setup.controller.busy).toBe(false);
  expect(setup.controller.error).toBe('');
  expect(setup.transactions).toHaveLength(1);
  expect(setup.transactions[0].inverse.patches).toEqual([
    { address: { column: 0, row: 0 }, before: 6, after: 0 },
    { address: { column: 1, row: 0 }, before: 6, after: 0 },
    { address: { column: 0, row: 1 }, before: 6, after: 0 },
    { address: { column: 1, row: 1 }, before: 6, after: 0 },
    { address: { column: 2, row: 0 }, before: 6, after: 0 },
    { address: { column: 3, row: 0 }, before: 6, after: 0 },
    { address: { column: 2, row: 1 }, before: 6, after: 0 },
    { address: { column: 3, row: 1 }, before: 6, after: 0 },
  ]);
});

test('no-ops publish nothing; ending a stale failed stroke publishes inverse for accepted prefix', async () => {
  const noOp = controllerWith(Array(4).fill(2), 2);
  await noOp.controller.beginStroke({ x: 0, y: 0 }, 2);
  expect(await noOp.controller.finishStroke({ x: 0, y: 0 }, 2)).toBe(false);
  expect(noOp.edits).toEqual([]);
  expect(noOp.transactions).toEqual([]);

  const staleSetup = controllerWith(Array(16).fill(0), 4, async (edit) => {
    if (edit.patches[0].after === 9 && edit.patches[0].address.column > 0) {
      throw Object.assign(Error('Paint base changed'), { code: 'stale-basis' });
    }
    return applyTo(staleSetup.accepted, edit);
  });
  await staleSetup.controller.beginStroke({ x: 0, y: 0 }, 9);
  await staleSetup.controller.moveStroke({ x: 1, y: 0 }, 9);
  expect(staleSetup.controller.retryable).toBe(false);
  expect(staleSetup.accepted.values.slice(0, 8)).toEqual([9, 9, 0, 0, 9, 9, 0, 0]);
  expect(await staleSetup.controller.endAcceptedPrefix()).toBe(true);
  expect(staleSetup.transactions).toHaveLength(1);
  expect(
    staleSetup.transactions[0].forward.patches.map(({ address }) => `${address.column},${address.row}`),
  ).toEqual(['0,0', '1,0', '0,1', '1,1']);
  expect(
    staleSetup.transactions[0].inverse.patches.map(({ address }) => `${address.column},${address.row}`),
  ).toEqual(['0,0', '1,0', '0,1', '1,1']);
});
