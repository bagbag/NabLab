import { afterEach, expect, test } from 'vite-plus/test';

import type { CustomInputReply, CustomInputRequest } from '../../runtime/custom-input';
import { CustomInputSupervisor, type CustomFailure } from '../../runtime/custom-supervisor';
import { sparseArray } from '../fixtures/sparse-array';

let supervisor: CustomInputSupervisor | undefined;
const ports: MessagePort[] = [];
afterEach(() => {
  supervisor?.dispose();
  supervisor = undefined;
  for (const port of ports.splice(0)) {
    port.close();
  }
});

const request = (id: number, code: string): CustomInputRequest => ({
  id,
  generation: { session: 1, document: id, update: 0 },
  samples: 3,
  time: 0.25,
  inputs: [{ id: 'source', code, softness: 0.12, worldToLocal: [2, 0, -1, 0, 2, -1] }],
});

function evaluate(port: MessagePort, job: CustomInputRequest): Promise<CustomInputReply> {
  return new Promise((resolve) => {
    port.onmessage = (event) => resolve(event.data);
    port.start();
    port.postMessage(job);
  });
}

test('custom numeric inputs travel over the execution port and recover after invalid code', async () => {
  const failures: CustomFailure[] = [];
  supervisor = new CustomInputSupervisor((failure) => failures.push(failure));
  expect(supervisor.connected).toBe(false);
  const port = supervisor.connect();
  ports.push(port);
  const valid = await evaluate(port, request(1, '(x,y,t)=>x+y+t'));
  expect(valid.kind).toBe('result');
  if (valid.kind !== 'result') {
    throw new Error(valid.message);
  }
  expect([...valid.inputs[0].values]).toEqual([-1.75, -0.75, 0.25, -0.75, 0.25, 1.25, 0.25, 1.25, 2.25]);
  expect((await evaluate(port, request(2, '()=>NaN'))).kind).toBe('error');
  expect((await evaluate(port, request(3, '()=>1100000'))).kind).toBe('result');
  const sparse = request(4, '(()=>{throw Error("compiled invalid transform")})()');
  const malformed = {
    ...sparse,
    inputs: [{ ...sparse.inputs[0], worldToLocal: sparseArray(6) }],
  } as unknown as CustomInputRequest;
  const rejected = await evaluate(port, malformed);
  expect(rejected.kind).toBe('error');
  if (rejected.kind !== 'error') {
    throw new Error('Sparse transform unexpectedly sampled');
  }
  expect(rejected.message).toContain('finite query transform');
  expect(rejected.message).not.toContain('compiled invalid transform');
  expect(failures).toEqual([]);
});

test('a hanging custom expression terminates only its evaluator and a fresh port recovers', async () => {
  const failures: CustomFailure[] = [];
  supervisor = new CustomInputSupervisor((failure) => failures.push(failure), 150);
  const hung = supervisor.connect();
  ports.push(hung);
  hung.postMessage(request(1, '(()=>{while(true){}})()'));
  await expect.poll(() => failures.length).toBe(1);
  expect(failures[0].ticket?.generation.document).toBe(1);
  expect(failures[0].message).toContain('timed out');
  expect(supervisor.connected).toBe(false);
  const fresh = supervisor.connect();
  ports.push(fresh);
  const reply = await evaluate(fresh, request(2, '()=>.5'));
  expect(reply.kind).toBe('result');
  supervisor.dispose();
  expect(supervisor.connected).toBe(false);
  expect(() => supervisor!.connect()).toThrow('disposed');
});
