import assert from 'node:assert/strict';
import { stripTypeScriptTypes } from 'node:module';
import { runInNewContext } from 'node:vm';
import { Worker as ThreadWorker } from 'node:worker_threads';

import { test } from 'vite-plus/test';

import { readLegacySource } from './legacy-source.mjs';

const read = (name) => readLegacySource(new URL('../' + name, import.meta.url), 'utf8');
const strip = (source) => stripTypeScriptTypes(source, { mode: 'strip' });
const plain = (value) => JSON.parse(JSON.stringify(value));
const sampleReply = (n, value = 0) => ({ field: new Float64Array(n * n).fill(value) });
const filledField = (n, value = 0) => Array.from({ length: n }, () => Array(n).fill(value));
const source = (overrides = {}) => ({
  id: 'test',
  name: 'Test source',
  x: 0.5,
  y: 0.5,
  vx: 0,
  vy: 0,
  radius: 0.5,
  strength: 1,
  shape: 'blob',
  code: '(x, y, t) => x + 2*y + t',
  evaluate() {
    throw new Error('Must never evaluate in the client');
  },
  ...overrides,
});

function client(Worker, timeout = 1000, code = 'fixture') {
  const urls = new Map();
  const revoked = [];
  let next = 0;
  const create = runInNewContext(
    `${strip(read('colors.ts') + '\n' + read('sampler.ts'))}\ncreateFieldSampler`,
    {
      Worker,
      Blob,
      Array,
      Uint8ClampedArray,
      Float32Array,
      Float64Array,
      setTimeout,
      clearTimeout,
      eval: undefined,
      Function: undefined,
      URL: {
        createObjectURL(blob) {
          const url = `blob:test-${++next}`;
          urls.set(url, blob);
          return url;
        },
        revokeObjectURL(url) {
          revoked.push(url);
          urls.delete(url);
        },
      },
    },
  );
  return { sampler: create(code, timeout), urls, revoked };
}

function controlled(timeout = 1000) {
  const workers = [];
  class ControlledWorker {
    messages = [];
    terminated = false;
    constructor(url) {
      this.url = url;
      workers.push(this);
    }
    postMessage(message) {
      this.messages.push(structuredClone(message));
    }
    terminate() {
      this.terminated = true;
    }
    reply(data) {
      this.onmessage?.({ data });
    }
  }
  return { ...client(ControlledWorker, timeout), workers };
}

function threaded(
  timeout = 1000,
  code = strip(
    read('field.ts') +
      '\n' +
      read('composition.ts') +
      '\n' +
      read('ranges.ts') +
      '\n' +
      read('colors.ts') +
      '\n' +
      read('field-worker.ts'),
  ),
) {
  const workers = [];
  let harness;
  class BrowserWorker {
    constructor(url) {
      workers.push(this);
      this.ready = harness.urls
        .get(url)
        .text()
        .then((text) => {
          if (this.terminated) {
            return;
          }
          this.thread = new ThreadWorker(
            `
          const { parentPort } = require('node:worker_threads');
          let transferred = [];
          globalThis.self = {
            postMessage(message, options) { transferred = options?.transfer ?? [];parentPort.postMessage(message, transferred); },
            onmessage: null,
          };
          ${text}
          parentPort.on('message', data => {
            if (data.inspectTransfers) parentPort.postMessage({ transferReport: transferred.map(buffer => buffer.byteLength) });
            else self.onmessage({ data });
          });
        `,
            { eval: true },
          );
          this.thread.on('message', (data) => this.onmessage?.({ data }));
          this.thread.on('error', (error) => this.onerror?.({ message: error.message, preventDefault() {} }));
        });
    }
    postMessage(data) {
      const message = structuredClone(data);
      this.ready.then(() => {
        if (!this.terminated) {
          this.thread.postMessage(message);
        }
      });
    }
    terminate() {
      this.terminated = true;
      this.thread?.terminate();
    }
  }
  harness = { ...client(BrowserWorker, timeout, code), workers };
  return harness;
}

test('client snapshots data, omits evaluate, forwards time, and matches only the running id', async (t) => {
  const h = controlled();
  t.onTestFinished(() => h.sampler.dispose());
  assert.equal(h.workers.length, 0);
  const sources = [source()];
  const request = h.sampler.sample(sources, 3, 'rss', 7.25);
  const worker = h.workers[0];
  const message = worker.messages[0];
  assert.deepEqual(
    Object.keys(message.sources[0]).sort(),
    Object.keys(sources[0])
      .filter((key) => key !== 'evaluate')
      .sort(),
  );
  assert.equal(message.t, 7.25);
  assert.equal(message.method, 'rss');
  assert.equal(message.n, 3);
  sources[0].x = 99;
  assert.equal(message.sources[0].x, 0.5);
  worker.reply(null);
  worker.reply({ id: message.id + 1, ...sampleReply(3, 999) });
  worker.reply({ id: message.id, ...sampleReply(3, 3) });
  assert.deepEqual(plain(await request), filledField(3, 3));
  const next = h.sampler.sample([], 2, 'sum');
  assert.equal(worker.messages[1].t, 0);
  worker.reply({ id: worker.messages[1].id, ...sampleReply(2, 0) });
  await next;
});

test('sample and pick snapshots include softness only when defined without reading evaluators', async (t) => {
  const h = controlled();
  t.onTestFinished(() => h.sampler.dispose());
  for (const kind of ['sample', 'pick']) {
    const sources = [source(), source({ softness: undefined }), source({ softness: 0.35 })];
    for (const s of sources) {
      Object.defineProperty(s, 'evaluate', {
        get() {
          throw new Error('Must not read evaluator');
        },
      });
    }
    const result =
      kind === 'sample' ? h.sampler.sample(sources, 2, 'sum', 3) : h.sampler.pick(sources, 0.5, 0.5, 3);
    const worker = h.workers[0],
      message = worker.messages.at(-1);
    assert.deepEqual(
      Object.keys(message).sort(),
      (kind === 'sample'
        ? ['id', 'sources', 'n', 'method', 't']
        : ['id', 'sources', 'kind', 'x', 'y', 't']
      ).sort(),
    );
    const legacyKeys = Object.keys(sources[0])
      .filter((key) => key !== 'evaluate')
      .sort();
    for (const snapshot of message.sources.slice(0, 2)) {
      assert.deepEqual(Object.keys(snapshot).sort(), legacyKeys);
      assert.equal('softness' in snapshot, false);
    }
    assert.deepEqual(Object.keys(message.sources[2]).sort(), [...legacyKeys, 'softness'].sort());
    assert.equal(message.sources[2].softness, 0.35);
    assert.equal('evaluate' in message.sources[2], false);
    sources[2].softness = 0.9;
    assert.equal(message.sources[2].softness, 0.35);
    worker.reply({ id: message.id, ...(kind === 'sample' ? sampleReply(2, 0) : { sourceId: null }) });
    await result;
  }
});

test('only newest pending is sent, older promises resolve null, and no stale field is applied', async (t) => {
  const h = controlled();
  t.onTestFinished(() => h.sampler.dispose());
  const first = h.sampler.sample([source()], 2, 'sum');
  const worker = h.workers[0];
  const second = h.sampler.sample([], 3, 'sum');
  const sources = [source({ x: 0.25 })];
  const third = h.sampler.sample(sources, 4, 'max', 9);
  sources[0].x = 0.8;
  assert.equal(await first, null);
  assert.equal(await second, null);
  assert.equal(worker.messages.length, 1);
  worker.reply({ id: worker.messages[0].id, ...sampleReply(2, 111) });
  assert.equal(worker.messages.length, 2);
  const latest = worker.messages[1];
  assert.equal(latest.n, 4);
  assert.equal(latest.t, 9);
  assert.equal(latest.sources[0].x, 0.25);
  worker.reply({ id: worker.messages[0].id, error: 'old error' });
  worker.reply({ id: latest.id, ...sampleReply(4, 4) });
  assert.deepEqual(plain(await third), filledField(4, 4));
});

test('latest worker errors reject clearly and sampling can continue', async (t) => {
  const h = controlled();
  t.onTestFinished(() => h.sampler.dispose());
  const first = h.sampler.sample([], 2, 'sum');
  const worker = h.workers[0];
  const rejected = assert.rejects(first, /bad custom formula/);
  worker.reply({ id: worker.messages[0].id, error: 'bad custom formula' });
  await rejected;
  const second = h.sampler.sample([], 2, 'sum');
  worker.reply({ id: worker.messages[1].id, ...sampleReply(2, 0) });
  await second;
  assert.equal(h.workers.length, 1);
});

test('an obsolete running error does not reject the newest pending request', async (t) => {
  const h = controlled();
  t.onTestFinished(() => h.sampler.dispose());
  const old = h.sampler.sample([], 2, 'sum');
  const latest = h.sampler.sample([], 3, 'sum');
  const worker = h.workers[0];
  worker.reply({ id: worker.messages[0].id, error: 'obsolete formula failure' });
  assert.equal(await old, null);
  worker.reply({ id: worker.messages[1].id, ...sampleReply(3, 3) });
  assert.deepEqual(plain(await latest), filledField(3, 3));
});

test('serialization skips evaluator accessors and rejects bad input without stranding the queue', async (t) => {
  const h = controlled();
  t.onTestFinished(() => h.sampler.dispose());
  const s = source();
  Object.defineProperty(s, 'evaluate', {
    get() {
      throw new Error('Must not read evaluator');
    },
  });
  const first = h.sampler.sample([s], 2, 'sum');
  const queued = h.sampler.sample([], 3, 'sum');
  const invalid = source();
  Object.defineProperty(invalid, 'x', {
    get() {
      throw new Error('Cannot read x');
    },
  });
  await assert.rejects(h.sampler.sample([invalid], 2, 'sum'), /Cannot serialize.*Cannot read x/);
  assert.equal(await first, null);
  assert.equal(await queued, null);
  const worker = h.workers[0];
  worker.reply({ id: worker.messages[0].id, ...sampleReply(2, 1) });
  const recovered = h.sampler.sample([], 2, 'sum');
  worker.reply({ id: worker.messages[1].id, ...sampleReply(2, 0) });
  await recovered;
});

test('timeout terminates and revokes; pending request recovers; stale callbacks are ignored', async (t) => {
  const h = controlled(30);
  t.onTestFinished(() => h.sampler.dispose());
  const first = h.sampler.sample([], 2, 'sum');
  const old = h.workers[0];
  const oldMessage = old.onmessage,
    oldError = old.onerror,
    oldMessageError = old.onmessageerror;
  const latest = h.sampler.sample([], 3, 'sum');
  assert.equal(await first, null);
  await new Promise((resolve) => setTimeout(resolve, 45));
  assert.equal(old.terminated, true);
  assert.equal(h.revoked.length, 1);
  const replacement = h.workers[1];
  const id = replacement.messages[0].id;
  oldMessage({ data: { id, ...sampleReply(3, 999) } });
  oldError({ message: 'stale crash', preventDefault() {} });
  oldMessageError({});
  assert.equal(replacement.terminated, false);
  replacement.reply({ id, ...sampleReply(3, 3) });
  assert.deepEqual(plain(await latest), filledField(3, 3));
});

test('latest timeout rejects; dispose settles running and pending, revokes once, and stays closed', async () => {
  const h = controlled(20);
  await assert.rejects(h.sampler.sample([], 2, 'sum'), /timed out.*20|timeout.*20/i);
  assert.equal(h.workers[0].terminated, true);
  const running = h.sampler.sample([], 2, 'sum');
  const pending = h.sampler.sample([], 3, 'sum');
  h.sampler.dispose();
  h.sampler.dispose();
  assert.equal(await running, null);
  assert.equal(await pending, null);
  assert.equal(await h.sampler.sample([], 2, 'sum'), null);
  assert.equal(h.workers.length, 2);
  assert.equal(h.revoked.length, 2);
  assert.equal(h.urls.size, 0);
});

test('worker construction and postMessage exceptions reject and release their Blob URLs', async (t) => {
  let count = 0;
  class BrokenWorker {
    constructor() {
      if (count++ === 0) {
        throw new Error('construction denied');
      }
    }
    postMessage() {
      throw new Error('clone failed');
    }
    terminate() {
      this.terminated = true;
    }
  }
  const h = client(BrokenWorker);
  t.onTestFinished(() => h.sampler.dispose());
  await assert.rejects(h.sampler.sample([], 2, 'sum'), /construction denied/);
  assert.equal(h.urls.size, 0);
  assert.equal(h.revoked.length, 1);
  await assert.rejects(h.sampler.sample([], 2, 'sum'), /clone failed/);
  assert.equal(h.urls.size, 0);
  assert.equal(h.revoked.length, 2);
});

test('worker crash and message deserialization failures reject latest and replace the worker', async (t) => {
  const h = controlled();
  t.onTestFinished(() => h.sampler.dispose());
  for (const event of ['onerror', 'onmessageerror']) {
    const result = h.sampler.sample([], 2, 'sum');
    const rejected = assert.rejects(result, /crash|deserializ/i);
    const worker = h.workers.at(-1);
    worker[event]({ message: 'worker crash', preventDefault() {} });
    await rejected;
    assert.equal(worker.terminated, true);
  }
  assert.equal(h.revoked.length, 2);
});

test('actual worker samples presets and custom JavaScript with simulation time', async (t) => {
  const h = threaded();
  t.onTestFinished(() => h.sampler.dispose());
  const preset = await h.sampler.sample(
    [source({ code: 'invalid code ignored for preset', strength: 2 })],
    3,
    'sum',
  );
  assert.equal(preset[1][1], 2);
  assert.ok(Math.abs(preset[0][0] - 2 * Math.exp(-2)) < 1e-12);
  const custom = source({ shape: 'custom' });
  assert.deepEqual(await h.sampler.sample([custom], 3, 'sum', 4), [
    [1, 2, 3],
    [3, 4, 5],
    [5, 6, 7],
  ]);
  assert.deepEqual(await h.sampler.sample([custom], 2, 'sum'), [
    [-3, -1],
    [1, 3],
  ]);
  assert.deepEqual(await h.sampler.sample([], 2, 'rss', 9), [
    [0, 0],
    [0, 0],
  ]);
});

test('actual worker samples forward per-source softness and its legacy default', async (t) => {
  const h = threaded();
  t.onTestFinished(() => h.sampler.dispose());
  const code = '(x, y, t, s) => s + t';
  const low = source({ id: 'low', shape: 'custom', code, softness: 0.25 });
  const high = source({ id: 'high', shape: 'custom', code, softness: 0.75 });
  const legacy = source({ id: 'default', shape: 'custom', code });
  for (const [s, expected] of [
    [low, 2.25],
    [high, 2.75],
    [legacy, 2.12],
  ]) {
    assert.deepEqual(await h.sampler.sample([s], 2, 'sum', 2), [
      [expected, expected],
      [expected, expected],
    ]);
  }
  assert.deepEqual(await h.sampler.sample([low, high], 2, 'sum', 2), [
    [5, 5],
    [5, 5],
  ]);
  const threeArgs = source({ shape: 'custom', code: '(x, y, t) => t + 1', softness: 0.75 });
  assert.deepEqual(await h.sampler.sample([threeArgs], 2, 'sum', 2), [
    [3, 3],
    [3, 3],
  ]);
});

test('actual worker picks forward per-source softness and its legacy default', async (t) => {
  const h = threaded();
  t.onTestFinished(() => h.sampler.dispose());
  const code = '(x, y, t, s) => s + t';
  const low = source({ id: 'low', shape: 'custom', code, softness: 0.25 });
  const high = source({ id: 'high', shape: 'custom', code, softness: 0.75 });
  const legacy = source({ id: 'default', shape: 'custom', code });
  assert.equal(await h.sampler.pick([low, high], 0.5, 0.5, 2), 'high');
  assert.equal(await h.sampler.pick([high, low], 0.5, 0.5, 2), 'high');
  const competitor = source({ id: 'competitor', shape: 'custom', code: '() => 2.1' });
  assert.equal(await h.sampler.pick([legacy, competitor], 0.5, 0.5, 2), 'default');
  assert.equal(await h.sampler.pick([legacy, competitor], 0.5, 0.5), 'competitor');
  const threeArgs = source({ id: 'three-args', shape: 'custom', code: '(x, y, t) => t + 1', softness: 0.75 });
  assert.equal(await h.sampler.pick([threeArgs, competitor], 0.5, 0.5, 2), 'three-args');
});

for (const kind of ['sample', 'pick']) {
  test(`actual ${kind} rejects invalid softness with source IDs and retains contribution guards and recovery`, async (t) => {
    const h = threaded();
    t.onTestFinished(() => h.sampler.dispose());
    const request = (s, time = 0) =>
      kind === 'sample' ? h.sampler.sample([s], 2, 'sum', time) : h.sampler.pick([s], 0.5, 0.5, time);
    for (const softness of [0, -1, NaN, Infinity, -Infinity]) {
      const invalid = source({ id: 'invalid-softness', softness });
      await assert.rejects(request(invalid), /invalid-softness.*softness/i);
    }
    const excessive = source({
      id: 'excessive-softness',
      shape: 'custom',
      code: '(x, y, t, s) => s + t',
      softness: 1e6,
    });
    await assert.rejects(request(excessive, 1), /excessive-softness.*Contribution/);
    if (kind === 'sample') {
      assert.equal((await request(excessive))[0][0], 1e6);
      assert.deepEqual(await request(source({ shape: 'custom', code: '() => 1' })), [
        [1, 1],
        [1, 1],
      ]);
    } else {
      assert.equal(await request(excessive), 'excessive-softness');
      assert.equal(await request(source()), 'test');
    }
    assert.equal(h.workers.length, 1);
  });
}

test('actual worker reports compile, runtime, unknown-preset, and sampling errors with recovery', async (t) => {
  const h = threaded();
  t.onTestFinished(() => h.sampler.dispose());
  for (const [overrides, n, expected] of [
    [{ shape: 'custom', code: 'syntax invalid' }, 2, /test.*compile|compile.*test/i],
    [
      { shape: 'custom', code: '() => { throw new Error("formula exploded"); }' },
      2,
      /test.*formula exploded/i,
    ],
    [{ shape: 'missing' }, 2, /test.*missing/i],
    [{}, 1, /grid|size/i],
  ]) {
    await assert.rejects(h.sampler.sample([source(overrides)], n, 'sum'), expected);
  }
  assert.deepEqual(await h.sampler.sample([], 2, 'sum'), [
    [0, 0],
    [0, 0],
  ]);
  assert.equal(h.workers.length, 1);
});

test('actual worker caches custom compilation with bounded eviction', async (t) => {
  const h = threaded();
  t.onTestFinished(() => h.sampler.dispose());
  const code =
    '(() => { globalThis.compiles = (globalThis.compiles || 0) + 1; const count = globalThis.compiles; return () => count; })()';
  const custom = source({ shape: 'custom', code });
  for (let i = 0; i < 2; i++) {
    assert.equal((await h.sampler.sample([custom], 2, 'sum'))[0][0], 1);
  }
  for (let i = 0; i < 34; i++) {
    await h.sampler.sample([source({ shape: 'custom', code: `() => ${i}` })], 2, 'sum');
  }
  assert.equal((await h.sampler.sample([custom], 2, 'sum'))[0][0], 2);
});

test('infinite custom compilation and evaluation time out off-thread and subsequent sampling recovers', async (t) => {
  const h = threaded(200);
  t.onTestFinished(() => h.sampler.dispose());
  for (const code of ['(() => { while (true) {} })()', '() => { while (true) {} }']) {
    await assert.rejects(
      h.sampler.sample([source({ shape: 'custom', code })], 2, 'sum'),
      /timed out|timeout/i,
    );
    assert.equal(h.workers.at(-1).terminated, true);
    assert.deepEqual(await h.sampler.sample([], 2, 'sum'), [
      [0, 0],
      [0, 0],
    ]);
  }
  assert.equal(h.workers.length, 3);
  assert.equal(h.revoked.length, 2);
});

test('newest pending request recovers automatically after actual infinite JavaScript', async (t) => {
  const h = threaded(200);
  t.onTestFinished(() => h.sampler.dispose());
  const hanging = h.sampler.sample(
    [source({ shape: 'custom', code: '() => { while (true) {} }' })],
    2,
    'sum',
  );
  const superseded = h.sampler.sample([], 3, 'sum');
  const latest = h.sampler.sample([source({ shape: 'custom', code: '(_x, _y, t) => t' })], 2, 'sum', 8);
  assert.equal(await hanging, null);
  assert.equal(await superseded, null);
  assert.deepEqual(await latest, [
    [8, 8],
    [8, 8],
  ]);
  assert.equal(h.workers.length, 2);
  assert.equal(h.workers[0].terminated, true);
  assert.equal(h.revoked.length, 1);
});

test('pick forwards coordinates/time without evaluator access and accepts only its matching sourceId result', async (t) => {
  const h = controlled();
  t.onTestFinished(() => h.sampler.dispose());
  const s = source();
  Object.defineProperty(s, 'evaluate', {
    get() {
      throw new Error('Must not read evaluator');
    },
  });
  const picked = h.sampler.pick([s], 0.7, 0.3, 4);
  const worker = h.workers[0],
    message = worker.messages[0];
  assert.equal(message.kind, 'pick');
  assert.equal(message.x, 0.7);
  assert.equal(message.y, 0.3);
  assert.equal(message.t, 4);
  assert.equal('evaluate' in message.sources[0], false);
  s.x = 99;
  assert.equal(message.sources[0].x, 0.5);
  worker.reply({ id: message.id + 1, sourceId: 'wrong' });
  worker.reply({ id: message.id, sourceId: 'test' });
  assert.equal(await picked, 'test');
  const none = h.sampler.pick([], 0, 0);
  assert.equal(worker.messages[1].t, 0);
  worker.reply({ id: worker.messages[1].id, sourceId: null });
  assert.equal(await none, null);
});

test('samples and picks share one newest-pending queue in both directions', async (t) => {
  const h = controlled();
  t.onTestFinished(() => h.sampler.dispose());
  const sample = h.sampler.sample([], 2, 'sum');
  const obsolete = h.sampler.pick([], 0.1, 0.2);
  const pick = h.sampler.pick([], 0.3, 0.4);
  const worker = h.workers[0];
  assert.equal(await sample, null);
  assert.equal(await obsolete, null);
  assert.equal(worker.messages.length, 1);
  worker.reply({ id: worker.messages[0].id, ...sampleReply(2, 1) });
  assert.equal(worker.messages[1].kind, 'pick');
  assert.equal(worker.messages[1].x, 0.3);
  const latestSample = h.sampler.sample([], 3, 'sum');
  assert.equal(await pick, null);
  worker.reply({ id: worker.messages[1].id, sourceId: 'obsolete source' });
  assert.equal(worker.messages.length, 3);
  worker.reply({ id: worker.messages[2].id, ...sampleReply(3, 3) });
  assert.deepEqual(plain(await latestSample), filledField(3, 3));
});

test('pick failures reject, mismatched payloads replace worker, and disposal settles mixed jobs', async (t) => {
  const h = controlled();
  t.onTestFinished(() => h.sampler.dispose());
  const failed = h.sampler.pick([], 0, 0);
  const rejected = assert.rejects(failed, /invalid result/);
  h.workers[0].reply({ id: h.workers[0].messages[0].id, ...sampleReply(2, 0) });
  await rejected;
  assert.equal(h.workers[0].terminated, true);
  assert.equal(h.revoked.length, 1);
  const runtime = h.sampler.pick([], 0, 0);
  const runtimeRejected = assert.rejects(runtime, /pick exploded/);
  h.workers[1].reply({ id: h.workers[1].messages[0].id, error: 'pick exploded' });
  await runtimeRejected;
  const running = h.sampler.pick([], 0, 0),
    pending = h.sampler.sample([], 2, 'sum');
  h.sampler.dispose();
  assert.equal(await running, null);
  assert.equal(await pending, null);
  assert.equal(await h.sampler.pick([], 0, 0), null);
  assert.equal(h.revoked.length, 2);
});

test('actual worker picks visible preset influence by absolute strength, stable ties, and strict cutoff', async (t) => {
  const h = threaded();
  t.onTestFinished(() => h.sampler.dispose());
  const wide = source({ id: 'wide', x: 0.2, radius: 0.5, strength: -2, code: 'invalid ignored preset code' });
  delete wide.evaluate;
  const near = source({ id: 'near', x: 0.6, radius: 0.1, strength: 0.5 });
  assert.equal(await h.sampler.pick([near, wide], 0.6, 0.5), 'wide');
  const equal = source({ id: 'first', strength: -1 });
  assert.equal(await h.sampler.pick([equal, source({ id: 'second' })], 0.5, 0.5), 'first');
  assert.equal(await h.sampler.pick([source({ strength: 1e-6 })], 0.5, 0.5), null);
  assert.equal(await h.sampler.pick([source({ strength: -1.000001e-6 })], 0.5, 0.5), 'test');
  assert.equal(await h.sampler.pick([source({ strength: 0 })], 0.5, 0.5), null);
  assert.equal(await h.sampler.pick([source()], 3, 0.5), null);
  const cone = source({ shape: 'cone' });
  const tail = (await h.sampler.sample([cone], 2, 'sum'))[0][0];
  assert.ok(tail > 1e-6 && tail < 0.001);
  assert.equal(await h.sampler.pick([cone], 0, 0), 'test');
  assert.equal(await h.sampler.pick([cone], 2, 0.5), null);
  assert.equal(await h.sampler.pick([], 0.5, 0.5), null);
});

test('actual custom picks use local coordinates, radius, and simulation time; cache is shared with samples', async (t) => {
  const h = threaded();
  t.onTestFinished(() => h.sampler.dispose());
  const temporal = source({ id: 'temporal', shape: 'custom' });
  const constant = source({ id: 'constant', shape: 'custom', code: '() => .75' });
  assert.equal(await h.sampler.pick([temporal, constant], 0.75, 0.25), 'constant');
  assert.equal(await h.sampler.pick([temporal, constant], 0.75, 0.25, 2), 'temporal');
  const cached = source({
    shape: 'custom',
    code: '(() => { globalThis.pickCompiles = (globalThis.pickCompiles || 0)+1; const count = globalThis.pickCompiles; return () => count; })()',
  });
  assert.equal((await h.sampler.sample([cached], 2, 'sum'))[0][0], 1);
  assert.equal(
    await h.sampler.pick(
      [cached, source({ id: 'competitor', shape: 'custom', code: '() => 1.5' })],
      0.5,
      0.5,
    ),
    'competitor',
  );
});

test('actual picks validate coordinates, time, source state, and contributions with contextual errors and recovery', async (t) => {
  const h = threaded();
  t.onTestFinished(() => h.sampler.dispose());
  for (const [x, y, time] of [
    [NaN, 0, 0],
    [0, Infinity, 0],
    [0, 0, -1],
    [0, 0, Infinity],
  ]) {
    await assert.rejects(h.sampler.pick([], x, y, time), /finite|time|coordinate/i);
  }
  for (const overrides of [
    { x: NaN },
    { y: Infinity },
    { radius: 0 },
    { radius: -1 },
    { strength: Infinity },
    { shape: 'missing' },
    { shape: 'custom', code: 'bad code' },
    { shape: 'custom', code: '() => { throw new Error("pick exploded"); }' },
    { shape: 'custom', code: '() => NaN' },
    { shape: 'custom', code: '() => 1000001' },
  ]) {
    await assert.rejects(h.sampler.pick([source(overrides)], 0.5, 0.5), /test/);
  }
  assert.equal(await h.sampler.pick([source({ strength: 1e6 })], 0.5, 0.5), 'test');
  assert.equal(await h.sampler.pick([source()], 0.5, 0.5), 'test');
  assert.deepEqual(await h.sampler.sample([], 2, 'sum'), [
    [0, 0],
    [0, 0],
  ]);
  assert.equal(h.workers.length, 1);
});

test('actual hanging picks terminate and recover for both latest failure and queued sampling', async (t) => {
  const h = threaded(200);
  t.onTestFinished(() => h.sampler.dispose());
  const hanging = source({ shape: 'custom', code: '() => { while (true) {} }' });
  await assert.rejects(h.sampler.pick([hanging], 0.5, 0.5), /timed out|timeout/i);
  assert.equal(h.workers[0].terminated, true);
  assert.equal(await h.sampler.pick([source()], 0.5, 0.5), 'test');
  const oldPick = h.sampler.pick([hanging], 0.5, 0.5);
  const latestSample = h.sampler.sample([], 2, 'sum');
  assert.equal(await oldPick, null);
  assert.deepEqual(await latestSample, [
    [0, 0],
    [0, 0],
  ]);
  assert.equal(h.workers.length, 3);
  assert.equal(h.revoked.length, 2);
});

test('sample, pick and mix snapshot optional colors without reading evaluators or changing legacy keys', async (t) => {
  const h = controlled();
  t.onTestFinished(() => h.sampler.dispose());
  for (const kind of ['sample', 'pick', 'mix']) {
    const sources = [source(), source({ color: undefined }), source({ color: '#123456', softness: 0.25 })];
    for (const s of sources) {
      Object.defineProperty(s, 'evaluate', {
        get() {
          throw new Error('Must not read evaluator');
        },
      });
    }
    const result =
      kind === 'sample'
        ? h.sampler.sample(sources, 2, 'sum')
        : kind === 'pick'
          ? h.sampler.pick(sources, 0.5, 0.5)
          : h.sampler.mix(sources, 2);
    const worker = h.workers[0],
      message = worker.messages.at(-1);
    const legacyKeys = Object.keys(sources[0])
      .filter((key) => key !== 'evaluate')
      .sort();
    for (const snapshot of message.sources.slice(0, 2)) {
      assert.deepEqual(Object.keys(snapshot).sort(), legacyKeys);
    }
    assert.equal(message.sources[2].color, '#123456');
    assert.equal(message.sources[2].softness, 0.25);
    assert.equal('evaluate' in message.sources[2], false);
    sources[2].color = '#abcdef';
    assert.equal(message.sources[2].color, '#123456');
    if (kind === 'mix') {
      assert.deepEqual(Object.keys(message).sort(), ['id', 'kind', 'mode', 'n', 'sources', 't']);
      assert.equal(message.kind, 'mix');
      assert.equal(message.mode, 'weighted');
      assert.equal(message.n, 2);
      assert.equal(message.t, 0);
      const pixels = new Uint8ClampedArray(16).fill(7);
      worker.reply({ id: message.id + 1, pixels: new Uint8ClampedArray(16).fill(99) });
      worker.reply({ id: message.id, pixels });
      assert.deepEqual(await result, pixels);
    } else {
      worker.reply({ id: message.id, ...(kind === 'sample' ? sampleReply(2, 0) : { sourceId: null }) });
      await result;
    }
  }
});

test('mix shares newest-pending queue with sample and pick, retaining pending color/time/mode snapshots', async (t) => {
  const h = controlled();
  t.onTestFinished(() => h.sampler.dispose());
  const oldSample = h.sampler.sample([], 2, 'sum'),
    oldMix = h.sampler.mix([], 2),
    oldPick = h.sampler.pick([], 0, 0);
  const s = source({ color: '#ff0000' });
  const latestMix = h.sampler.mix([s], 2, 3.5, 'additive');
  s.color = '#0000ff';
  assert.equal(await oldSample, null);
  assert.equal(await oldMix, null);
  assert.equal(await oldPick, null);
  const worker = h.workers[0];
  assert.equal(worker.messages.length, 1);
  worker.reply({ id: worker.messages[0].id, ...sampleReply(2, 1) });
  const message = worker.messages[1];
  assert.equal(message.kind, 'mix');
  assert.equal(message.t, 3.5);
  assert.equal(message.mode, 'additive');
  assert.equal(message.sources[0].color, '#ff0000');
  worker.reply({ id: worker.messages[0].id, error: 'obsolete sample error' });
  worker.reply({ id: message.id, pixels: new Uint8ClampedArray(16).fill(5) });
  assert.equal((await latestMix)[0], 5);
  for (const kind of ['sample', 'pick']) {
    const mix = h.sampler.mix([], 2),
      mixMessage = worker.messages.at(-1);
    const latest = kind === 'sample' ? h.sampler.sample([], 2, 'sum') : h.sampler.pick([], 0, 0);
    assert.equal(await mix, null);
    worker.reply({ id: mixMessage.id, pixels: new Uint8ClampedArray(16) });
    worker.reply({
      id: worker.messages.at(-1).id,
      ...(kind === 'sample' ? sampleReply(2, 2) : { sourceId: 'picked' }),
    });
    assert.deepEqual(plain(await latest), kind === 'sample' ? filledField(2, 2) : 'picked');
  }
});

test('mix rejects malformed result types and dimensions and replaces the worker before recovery', async (t) => {
  const h = controlled();
  t.onTestFinished(() => h.sampler.dispose());
  for (const payload of [
    sampleReply(2, 0),
    { sourceId: null },
    { pixels: new Uint8Array(16) },
    { pixels: new Uint8ClampedArray(4) },
    { pixels: Array(16).fill(0) },
  ]) {
    const result = h.sampler.mix([], 2),
      worker = h.workers.at(-1);
    const rejected = assert.rejects(result, /invalid result/);
    worker.reply({ id: worker.messages[0].id, ...payload });
    await rejected;
    assert.equal(worker.terminated, true);
  }
  const recovered = h.sampler.mix([], 2),
    worker = h.workers.at(-1);
  worker.reply({ id: worker.messages[0].id, pixels: new Uint8ClampedArray(16) });
  assert.equal((await recovered).length, 16);
  assert.equal(h.revoked.length, 5);
});

test('disposal settles mixed mix jobs, releases resources, and leaves mix closed', async () => {
  const h = controlled();
  const first = h.sampler.mix([], 2),
    pending = h.sampler.pick([], 0, 0);
  h.sampler.dispose();
  h.sampler.dispose();
  assert.equal(await first, null);
  assert.equal(await pending, null);
  assert.equal(await h.sampler.mix([], 2), null);
  assert.equal(h.workers[0].terminated, true);
  assert.equal(h.urls.size, 0);
  assert.equal(h.revoked.length, 1);
});

test('actual worker mixes weighted/additive overlaps and negative hues without changing scalar sampling or pick ties', async (t) => {
  const h = threaded();
  t.onTestFinished(() => h.sampler.dispose());
  const red = source({ id: 'red', shape: 'custom', code: '() => 1', color: '#ff0000' });
  const blue = source({ id: 'blue', shape: 'custom', code: '() => 1', color: '#0000ff', strength: -1 });
  const weighted = await h.sampler.mix([red, blue], 2);
  assert.ok(weighted instanceof Uint8ClampedArray);
  assert.deepEqual(Array.from(weighted), Array.from({ length: 4 }, () => [128, 0, 128, 255]).flat());
  assert.deepEqual(await h.sampler.mix([blue, red], 2), weighted);
  assert.deepEqual(
    Array.from((await h.sampler.mix([red, blue], 2, 0, 'additive')).slice(0, 4)),
    [255, 0, 255, 255],
  );
  assert.deepEqual(await h.sampler.sample([red, blue], 2, 'sum'), [
    [0, 0],
    [0, 0],
  ]);
  assert.equal(await h.sampler.pick([red, blue], 0.5, 0.5), 'red');
  const preset = source({ color: '#ff0000' });
  const pixels = await h.sampler.mix([preset], 3);
  assert.deepEqual(Array.from(pixels.slice(16, 20)), [255, 0, 0, 255]);
  assert.deepEqual(Array.from(pixels.slice(0, 4)), [48, 20, 32, 255]);
  const scalarOnly = source({ color: 'invalid color ignored by scalar paths' });
  assert.equal((await h.sampler.sample([scalarOnly], 3, 'sum'))[1][1], 1);
  assert.equal(await h.sampler.pick([scalarOnly], 0.5, 0.5), 'test');
});

test('actual mixes forward per-source softness/time, legacy functions, and ID-stable fallback colors', async (t) => {
  const h = threaded();
  t.onTestFinished(() => h.sampler.dispose());
  const code = '(x, y, t, s) => s + t';
  const red = source({ id: 'red', shape: 'custom', code, softness: 0.25, color: '#ff0000' });
  const blue = source({ id: 'blue', shape: 'custom', code, softness: 0.75, color: '#0000ff' });
  assert.deepEqual(Array.from((await h.sampler.mix([red, blue], 2, 0.5)).slice(0, 4)), [96, 0, 159, 255]);
  assert.deepEqual(
    Array.from((await h.sampler.mix([red, blue], 2, 0.5, 'additive')).slice(0, 4)),
    [191, 0, 255, 255],
  );
  const legacy = source({ shape: 'custom', code: '(x, y, t) => t', color: '#ff0000' });
  assert.deepEqual(Array.from((await h.sampler.mix([legacy], 2, 0.5)).slice(0, 4)), [136, 12, 19, 255]);
  const fallback = source({ shape: 'custom', code: '() => 1' });
  const alone = await h.sampler.mix([fallback], 2);
  const zero = source({ id: 'zero', strength: 0, color: '#000000' });
  assert.deepEqual(await h.sampler.mix([zero, fallback], 2), alone);
  assert.deepEqual(await h.sampler.mix([fallback, zero], 2), alone);
  assert.deepEqual(
    Array.from(await h.sampler.mix([], 2)),
    Array.from({ length: 4 }, () => [16, 23, 37, 255]).flat(),
  );
});

test('actual mixing invokes custom code once per point and reuses only the existing compilation cache', async (t) => {
  const h = threaded();
  t.onTestFinished(() => h.sampler.dispose());
  const s = source({
    shape: 'custom',
    color: '#ff0000',
    code: '(() => { let calls = 0; return () => ++calls / 4; })()',
  });
  assert.deepEqual(
    Array.from(await h.sampler.mix([s], 2)),
    [76, 17, 28, 255, 136, 12, 19, 255, 195, 6, 9, 255, 255, 0, 0, 255],
  );
  assert.deepEqual(await h.sampler.sample([s], 2, 'sum'), [
    [1.25, 1.5],
    [1.75, 2],
  ]);
});

test('actual mix validates modes, grids, times, colors and source contributions with contextual recovery', async (t) => {
  const h = threaded();
  t.onTestFinished(() => h.sampler.dispose());
  await assert.rejects(h.sampler.mix([], 2, 0, 'invalid'), /mode/);
  await assert.rejects(h.sampler.mix([], 1), /grid|size/i);
  await assert.rejects(h.sampler.mix([], 2, -1), /time/i);
  for (const overrides of [
    { color: 'red' },
    { color: null },
    { radius: 0 },
    { softness: NaN },
    { shape: 'missing' },
    { shape: 'custom', code: 'invalid syntax' },
    { shape: 'custom', code: '() => NaN' },
    { shape: 'custom', code: '() => 1000001' },
    { shape: 'custom', code: '() => { throw new Error("mix exploded"); }' },
  ]) {
    await assert.rejects(h.sampler.mix([source(overrides)], 2), /test/);
  }
  assert.deepEqual(
    Array.from((await h.sampler.mix([source({ color: '#ff0000' })], 3)).slice(16, 20)),
    [255, 0, 0, 255],
  );
  assert.equal(h.workers.length, 1);
});

test('actual infinite mix compilation/evaluation time out and mixed pending jobs recover', async (t) => {
  const h = threaded(200);
  t.onTestFinished(() => h.sampler.dispose());
  for (const code of ['(() => { while (true) {} })()', '() => { while (true) {} }']) {
    await assert.rejects(h.sampler.mix([source({ shape: 'custom', code })], 2), /timed out|timeout/i);
    assert.equal(h.workers.at(-1).terminated, true);
    assert.equal(await h.sampler.pick([source()], 0.5, 0.5), 'test');
  }
  const hanging = source({ shape: 'custom', code: '() => { while (true) {} }' });
  const oldMix = h.sampler.mix([hanging], 2),
    pendingPick = h.sampler.pick([], 0, 0),
    latestSample = h.sampler.sample([], 2, 'sum');
  assert.equal(await oldMix, null);
  assert.equal(await pendingPick, null);
  assert.deepEqual(await latestSample, [
    [0, 0],
    [0, 0],
  ]);
  const oldSample = h.sampler.sample([hanging], 2, 'sum'),
    latestMix = h.sampler.mix([], 2);
  assert.equal(await oldSample, null);
  assert.equal((await latestMix)[3], 255);
  assert.equal(h.workers.length, 5);
  assert.equal(h.revoked.length, 4);
});

test('phase snapshots sources/time without evaluator access and accepts only the matching typed result', async (t) => {
  const h = controlled();
  t.onTestFinished(() => h.sampler.dispose());
  const s = source({ shape: 'wave', color: '#123456' });
  Object.defineProperty(s, 'evaluate', {
    get() {
      throw new Error('Must not read evaluator');
    },
  });
  const result = h.sampler.phase([s], 2, 3.25),
    worker = h.workers[0],
    message = worker.messages[0];
  assert.deepEqual(Object.keys(message).sort(), ['id', 'kind', 'n', 'sources', 't']);
  assert.equal(message.kind, 'phase');
  assert.equal(message.n, 2);
  assert.equal(message.t, 3.25);
  s.x = 99;
  s.color = '#abcdef';
  assert.equal(message.sources[0].x, 0.5);
  assert.equal(message.sources[0].color, '#123456');
  assert.equal('evaluate' in message.sources[0], false);
  const phase = { angles: new Float32Array([0, 1, 2, 3]), weights: new Float32Array([1, 0.5, 0, 1]) };
  worker.reply({ id: message.id + 1, phase: { angles: new Float32Array(4), weights: new Float32Array(4) } });
  worker.reply({ id: message.id, phase });
  const actual = await result;
  assert.deepEqual(actual.angles, phase.angles);
  assert.deepEqual(actual.weights, phase.weights);
  const next = h.sampler.phase([], 2);
  assert.equal(worker.messages[1].t, 0);
  worker.reply({ id: worker.messages[1].id, phase });
  await next;
});

test('phase and sample/pick/mix requests share newest-pending supersession in both directions', async (t) => {
  const h = controlled();
  t.onTestFinished(() => h.sampler.dispose());
  const phasePayload = { angles: new Float32Array(4), weights: new Float32Array(4).fill(1) };
  for (const kind of ['sample', 'pick', 'mix']) {
    const first = h.sampler.phase([], 2),
      worker = h.workers[0],
      firstMessage = worker.messages.at(-1);
    const obsolete =
      kind === 'sample'
        ? h.sampler.sample([], 2, 'sum')
        : kind === 'pick'
          ? h.sampler.pick([], 0, 0)
          : h.sampler.mix([], 2);
    const latestPhase = h.sampler.phase([], 2, 5);
    assert.equal(await first, null);
    assert.equal(await obsolete, null);
    worker.reply({ id: firstMessage.id, phase: phasePayload });
    const latestMessage = worker.messages.at(-1);
    assert.equal(latestMessage.kind, 'phase');
    assert.equal(latestMessage.t, 5);
    worker.reply({ id: firstMessage.id, error: 'obsolete phase failure' });
    worker.reply({ id: latestMessage.id, phase: phasePayload });
    assert.equal((await latestPhase).weights[0], 1);
    const oldPhase = h.sampler.phase([], 2),
      oldMessage = worker.messages.at(-1);
    const latest =
      kind === 'sample'
        ? h.sampler.sample([], 2, 'sum')
        : kind === 'pick'
          ? h.sampler.pick([], 0, 0)
          : h.sampler.mix([], 2);
    assert.equal(await oldPhase, null);
    worker.reply({ id: oldMessage.id, phase: phasePayload });
    worker.reply({
      id: worker.messages.at(-1).id,
      ...(kind === 'sample'
        ? sampleReply(2, 1)
        : kind === 'pick'
          ? { sourceId: 'test' }
          : { pixels: new Uint8ClampedArray(16) }),
    });
    await latest;
  }
});

test('malformed phase payloads replace the worker and phase disposal settles mixed jobs', async (t) => {
  const h = controlled();
  t.onTestFinished(() => h.sampler.dispose());
  for (const payload of [
    sampleReply(2, 0),
    { pixels: new Uint8ClampedArray(16) },
    { phase: null },
    { phase: { angles: new Float32Array(4), weights: new Float64Array(4) } },
    { phase: { angles: new Float32Array(3), weights: new Float32Array(4) } },
    { phase: { angles: new Float32Array(4), weights: new Float32Array(3) } },
  ]) {
    const result = h.sampler.phase([], 2),
      worker = h.workers.at(-1),
      rejected = assert.rejects(result, /invalid result/);
    worker.reply({ id: worker.messages[0].id, ...payload });
    await rejected;
    assert.equal(worker.terminated, true);
  }
  const first = h.sampler.phase([], 2),
    second = h.sampler.mix([], 2);
  h.sampler.dispose();
  assert.equal(await first, null);
  assert.equal(await second, null);
  assert.equal(await h.sampler.phase([], 2), null);
  assert.equal(h.urls.size, 0);
});

test('actual worker phase uses native local/time metadata and signed interference coherence', async (t) => {
  const h = threaded();
  t.onTestFinished(() => h.sampler.dispose());
  const wave = source({ shape: 'wave', x: 0, y: 0, radius: 1, code: 'invalid preset code ignored' });
  const phase = await h.sampler.phase([wave], 3, 0.5);
  assert.ok(phase.angles instanceof Float32Array);
  assert.ok(phase.weights instanceof Float32Array);
  for (let y = 0; y < 3; y++) {
    for (let x = 0; x < 3; x++) {
      assert.ok(
        Math.abs(
          Math.atan2(
            Math.sin(phase.angles[y * 3 + x] - (3 * x - 0.5)),
            Math.cos(phase.angles[y * 3 + x] - (3 * x - 0.5)),
          ),
        ) < 1e-6,
      );
      assert.equal(phase.weights[y * 3 + x], 1);
    }
  }
  for (const other of [
    { ...wave, id: 'opposite', x: -Math.PI / 6 },
    { ...wave, id: 'negative', strength: -1 },
  ]) {
    const destructive = await h.sampler.phase([wave, other], 3, 0.5);
    assert.deepEqual(Array.from(destructive.weights), Array(9).fill(0));
    assert.deepEqual(Array.from(destructive.angles), Array(9).fill(0));
  }
  const unequal = await h.sampler.phase(
    [
      { ...wave, strength: 3 },
      { ...wave, strength: -1 },
    ],
    2,
  );
  assert.deepEqual(Array.from(unequal.weights), [0.5, 0.5, 0.5, 0.5]);
  const radial = await h.sampler.phase([{ ...wave, shape: 'radialWave' }], 2, 0.5);
  const expected = 6 * Math.SQRT2 - 0.5;
  assert.ok(
    Math.abs(Math.atan2(Math.sin(radial.angles[3] - expected), Math.cos(radial.angles[3] - expected))) < 1e-6,
  );
});

test('actual phase skips unsupported/custom code entirely and reports grid/time/native geometry errors with recovery', async (t) => {
  const h = threaded();
  t.onTestFinished(() => h.sampler.dispose());
  const unsupported = [
    source(),
    source({ shape: 'custom', code: '(() => { while (true) {} })()' }),
    source({ shape: 'custom', code: 'invalid syntax' }),
  ];
  const empty = await h.sampler.phase(unsupported, 2);
  assert.deepEqual(Array.from(empty.angles), [0, 0, 0, 0]);
  assert.deepEqual(Array.from(empty.weights), [0, 0, 0, 0]);
  await assert.rejects(h.sampler.phase([], 1), /grid|size/i);
  await assert.rejects(h.sampler.phase([], 2, -1), /time/i);
  for (const overrides of [{ x: NaN }, { radius: 0 }, { radius: Number.MIN_VALUE }, { strength: Infinity }]) {
    await assert.rejects(h.sampler.phase([source({ shape: 'wave', ...overrides })], 2), /test/);
  }
  assert.deepEqual(Array.from((await h.sampler.phase([], 2)).weights), [0, 0, 0, 0]);
  assert.equal((await h.sampler.phase([source({ shape: 'wave' })], 2)).weights[0], 1);
  assert.equal(h.workers.length, 1);
});

test('actual phase jobs use the watchdog and mixed queues recover after a blocked metadata helper', async (t) => {
  const code = strip(
    read('field.ts') +
      '\n' +
      read('composition.ts') +
      '\n' +
      read('ranges.ts') +
      '\n' +
      read('colors.ts') +
      '\n' +
      read('field-worker.ts') +
      '\nsourcePhaseAt = () => { while (true) {} };',
  );
  const h = threaded(200, code);
  t.onTestFinished(() => h.sampler.dispose());
  const wave = source({ shape: 'wave' });
  await assert.rejects(h.sampler.phase([wave], 2), /timed out|timeout/i);
  assert.equal(h.workers[0].terminated, true);
  assert.deepEqual(await h.sampler.sample([], 2, 'sum'), [
    [0, 0],
    [0, 0],
  ]);
  const oldPhase = h.sampler.phase([wave], 2),
    latestMix = h.sampler.mix([], 2);
  assert.equal(await oldPhase, null);
  assert.equal((await latestMix)[3], 255);
  const oldMix = h.sampler.mix([source({ shape: 'custom', code: '() => { while (true) {} }' })], 2),
    latestPhase = h.sampler.phase([], 2);
  assert.equal(await oldMix, null);
  assert.deepEqual(Array.from((await latestPhase).weights), [0, 0, 0, 0]);
  assert.equal(h.workers.length, 4);
  assert.equal(h.revoked.length, 3);
});

test('estimate snapshots data without evaluator access and forwards method/time/seed with stable defaults', async (t) => {
  const h = controlled();
  t.onTestFinished(() => h.sampler.dispose());
  const s = source({ color: '#123456', softness: 0.3 });
  Object.defineProperty(s, 'evaluate', {
    get() {
      throw new Error('Must not read evaluator');
    },
  });
  const result = h.sampler.estimate([s], 'rss', 4.5, 0),
    worker = h.workers[0],
    message = worker.messages[0];
  assert.deepEqual(Object.keys(message).sort(), ['id', 'kind', 'method', 'seed', 'sources', 't']);
  assert.equal(message.kind, 'estimate');
  assert.equal(message.method, 'rss');
  assert.equal(message.t, 4.5);
  assert.equal(message.seed, 0);
  assert.equal('evaluate' in message.sources[0], false);
  assert.equal(message.sources[0].softness, 0.3);
  assert.equal(message.sources[0].color, '#123456');
  s.strength = 99;
  s.x = 0.9;
  s.code = 'changed';
  assert.equal(message.sources[0].strength, 1);
  assert.equal(message.sources[0].x, 0.5);
  assert.notEqual(message.sources[0].code, 'changed');
  const estimate = { min: 0, max: 3, snapshots: 100, samples: 96100 };
  worker.reply({ id: message.id + 1, estimate: { ...estimate, max: 999 } });
  worker.reply({ id: message.id, estimate });
  assert.deepEqual(plain(await result), estimate);
  const defaults = h.sampler.estimate([], 'sum');
  assert.equal(worker.messages[1].t, 0);
  assert.equal(worker.messages[1].seed, 7123);
  worker.reply({ id: worker.messages[1].id, estimate });
  await defaults;
});

test('estimate newest-pending requests retain immutable snapshots and ignore stale replies', async (t) => {
  const h = controlled();
  t.onTestFinished(() => h.sampler.dispose());
  const first = h.sampler.estimate([source()], 'sum'),
    obsolete = h.sampler.estimate([], 'mean');
  const s = source({ strength: 3 }),
    latest = h.sampler.estimate([s], 'max', 7, 42);
  s.strength = 5;
  assert.equal(await first, null);
  assert.equal(await obsolete, null);
  const worker = h.workers[0];
  assert.equal(worker.messages.length, 1);
  const estimate = { min: -1, max: 3, snapshots: 100, samples: 96100 };
  worker.reply({ id: worker.messages[0].id, estimate });
  const message = worker.messages[1];
  assert.equal(message.sources[0].strength, 3);
  assert.equal(message.method, 'max');
  assert.equal(message.t, 7);
  assert.equal(message.seed, 42);
  worker.reply({ id: worker.messages[0].id, error: 'obsolete estimator error' });
  worker.reply({ id: message.id, estimate });
  assert.deepEqual(plain(await latest), estimate);
});

test('estimate rejects nonfinite/unordered bounds and invalid fixed-work statistics, then recovers', async (t) => {
  const h = controlled();
  t.onTestFinished(() => h.sampler.dispose());
  const valid = { min: 0, max: 3, snapshots: 100, samples: 96100 };
  for (const estimate of [
    null,
    { ...valid, min: NaN },
    { ...valid, max: Infinity },
    { ...valid, min: 4 },
    { ...valid, snapshots: 99.5 },
    { ...valid, snapshots: 99 },
    { ...valid, samples: 96100.5 },
    { ...valid, samples: 0 },
    { ...valid, samples: '96100' },
  ]) {
    const result = h.sampler.estimate([], 'sum'),
      worker = h.workers.at(-1),
      rejected = assert.rejects(result, /invalid result/);
    worker.reply({ id: worker.messages[0].id, estimate });
    await rejected;
    assert.equal(worker.terminated, true);
  }
  const result = h.sampler.estimate([], 'sum'),
    worker = h.workers.at(-1);
  worker.reply({ id: worker.messages[0].id, estimate: { ...valid, min: 0, max: 0 } });
  assert.equal((await result).max, 0);
});

test('estimate shares queue/disposal semantics with all existing request kinds', async (t) => {
  const h = controlled();
  t.onTestFinished(() => h.sampler.dispose());
  for (const kind of ['sample', 'pick', 'mix', 'phase']) {
    const old = h.sampler.estimate([], 'sum'),
      worker = h.workers[0],
      oldMessage = worker.messages.at(-1);
    const latest =
      kind === 'sample'
        ? h.sampler.sample([], 2, 'sum')
        : kind === 'pick'
          ? h.sampler.pick([], 0, 0)
          : kind === 'mix'
            ? h.sampler.mix([], 2)
            : h.sampler.phase([], 2);
    assert.equal(await old, null);
    worker.reply({ id: oldMessage.id, estimate: { min: 0, max: 0, snapshots: 100, samples: 96100 } });
    worker.reply({
      id: worker.messages.at(-1).id,
      ...(kind === 'sample'
        ? sampleReply(2, 0)
        : kind === 'pick'
          ? { sourceId: null }
          : kind === 'mix'
            ? { pixels: new Uint8ClampedArray(16) }
            : { phase: { angles: new Float32Array(4), weights: new Float32Array(4) } }),
    });
    await latest;
  }
  const first = h.sampler.estimate([], 'sum'),
    pending = h.sampler.estimate([], 'sum');
  h.sampler.dispose();
  assert.equal(await first, null);
  assert.equal(await pending, null);
  assert.equal(await h.sampler.estimate([], 'sum'), null);
  assert.equal(h.urls.size, 0);
});

test('actual estimator samples 100 native Gaussian stress snapshots with deterministic finite bounds', async (t) => {
  const h = threaded();
  t.onTestFinished(() => h.sampler.dispose());
  const sources = [0, 1, 2].map((i) =>
    source({ id: `gaussian-${i}`, code: 'invalid code ignored for native preset' }),
  );
  const before = sources.map((s) => ({ ...s }));
  const estimate = await h.sampler.estimate(sources, 'sum');
  assert.deepEqual(
    { snapshots: estimate.snapshots, samples: estimate.samples },
    { snapshots: 100, samples: 96100 },
  );
  assert.ok(Number.isFinite(estimate.min));
  assert.ok(estimate.min >= 0);
  assert.ok(estimate.min <= estimate.max);
  assert.ok(Math.abs(estimate.max - 3) < 1e-12);
  assert.deepEqual(await h.sampler.estimate(sources, 'sum'), estimate);
  assert.deepEqual(sources, before);
  const rss = await h.sampler.estimate(sources, 'rss');
  assert.ok(Math.abs(rss.max - Math.sqrt(3)) < 1e-12);
  const empty = await h.sampler.estimate([], 'sum');
  assert.deepEqual(empty, { min: 0, max: 0, snapshots: 100, samples: 96100 });
});

test('actual estimator hydrates custom sources off-thread and preserves request snapshots', async (t) => {
  const h = threaded();
  t.onTestFinished(() => h.sampler.dispose());
  const s = source({ shape: 'custom', code: '(x, y, t, softness) => -softness', softness: 0.3, strength: 2 });
  Object.defineProperty(s, 'evaluate', {
    get() {
      throw new Error('Must not read evaluator');
    },
  });
  const pending = h.sampler.estimate([s], 'sum', 5, 123);
  s.strength = 99;
  s.softness = 0.5;
  s.code = '() => NaN';
  s.x = 0.9;
  const estimate = await pending;
  assert.equal(estimate.min, -0.6);
  assert.equal(estimate.max, -0.6);
  assert.equal(estimate.samples, 96100);
  assert.equal(s.strength, 99);
  assert.equal(s.code, '() => NaN');
  assert.equal(await h.sampler.pick([source()], 0.5, 0.5), 'test');
});

test('actual estimator reports compile/runtime/source/parameter errors and accepts a corrected request', async (t) => {
  const h = threaded();
  t.onTestFinished(() => h.sampler.dispose());
  await assert.rejects(h.sampler.estimate([], 'unknown'), /combine|method/i);
  await assert.rejects(h.sampler.estimate([], 'sum', -1), /time/i);
  await assert.rejects(h.sampler.estimate([], 'sum', 0, NaN), /seed/i);
  for (const overrides of [
    { shape: 'missing' },
    { shape: 'custom', code: 'invalid syntax' },
    { shape: 'custom', code: '() => NaN' },
    { shape: 'custom', code: '() => 1000001' },
    { shape: 'custom', code: '() => { throw new Error("estimate exploded"); }' },
    { radius: 0 },
    { strength: Infinity },
  ]) {
    await assert.rejects(h.sampler.estimate([source(overrides)], 'sum'), /test/);
  }
  const corrected = await h.sampler.estimate([source({ shape: 'custom', code: '() => 2' })], 'sum');
  assert.equal(corrected.min, 2);
  assert.equal(corrected.max, 2);
  assert.equal(h.workers.length, 1);
});

test('actual whole-estimate watchdog terminates hanging compilation/evaluation and newest estimates recover', async (t) => {
  const h = threaded(200);
  t.onTestFinished(() => h.sampler.dispose());
  for (const code of ['(() => { while (true) {} })()', '() => { while (true) {} }']) {
    await assert.rejects(
      h.sampler.estimate([source({ shape: 'custom', code })], 'sum'),
      /timed out|timeout/i,
    );
    assert.equal(h.workers.at(-1).terminated, true);
    assert.equal((await h.sampler.estimate([], 'sum')).max, 0);
  }
  const hanging = h.sampler.estimate([source({ shape: 'custom', code: '() => { while (true) {} }' })], 'sum');
  const obsolete = h.sampler.estimate([], 'max'),
    latest = h.sampler.estimate([source({ shape: 'custom', code: '() => 3' })], 'sum');
  assert.equal(await hanging, null);
  assert.equal(await obsolete, null);
  assert.equal((await latest).max, 3);
  assert.equal(h.workers.length, 4);
  assert.equal(h.revoked.length, 3);
});

test('dedicated estimator timeout leaves independent animation sampling and picking usable', async (t) => {
  const estimator = threaded(200),
    animation = threaded(),
    picking = threaded();
  t.onTestFinished(() => {
    estimator.sampler.dispose();
    animation.sampler.dispose();
    picking.sampler.dispose();
  });
  const failed = assert.rejects(
    estimator.sampler.estimate([source({ shape: 'custom', code: '() => { while (true) {} }' })], 'sum'),
    /timed out|timeout/i,
  );
  assert.deepEqual(await animation.sampler.sample([], 2, 'sum'), [
    [0, 0],
    [0, 0],
  ]);
  assert.equal(await picking.sampler.pick([source()], 0.5, 0.5), 'test');
  await failed;
  assert.equal(animation.workers.length, 1);
  assert.equal(animation.workers[0].terminated, undefined);
  assert.equal(picking.workers.length, 1);
  assert.equal(picking.workers[0].terminated, undefined);
  assert.equal((await estimator.sampler.estimate([], 'sum')).min, 0);
});

test('lastWorkerMs is read-only and updates from successful matching results without changing payloads', async (t) => {
  const h = controlled();
  t.onTestFinished(() => h.sampler.dispose());
  assert.equal(h.sampler.lastWorkerMs, null);
  assert.throws(() => {
    h.sampler.lastWorkerMs = 99;
  }, /getter|read.only|Cannot set/i);
  const cases = [
    [() => h.sampler.sample([], 2, 'sum'), sampleReply(2, 1), filledField(2, 1)],
    [() => h.sampler.pick([], 0, 0), { sourceId: 'picked' }, 'picked'],
    [() => h.sampler.mix([], 2), { pixels: new Uint8ClampedArray(16) }, new Uint8ClampedArray(16)],
    [
      () => h.sampler.phase([], 2),
      { phase: { angles: new Float32Array(4), weights: new Float32Array(4) } },
      null,
    ],
    [
      () => h.sampler.estimate([], 'sum'),
      { estimate: { min: 0, max: 0, snapshots: 100, samples: 96100 } },
      null,
    ],
  ];
  for (let i = 0; i < cases.length; i++) {
    const [request, payload, expected] = cases[i],
      result = request(),
      worker = h.workers[0],
      message = worker.messages.at(-1);
    assert.equal('workMs' in message, false);
    const response = { id: message.id, ...payload, workMs: i * 1.25 };
    worker.reply({ ...response, id: message.id + 1, workMs: 999 });
    worker.reply(response);
    response.workMs = 999;
    const actual = await result;
    assert.equal(h.sampler.lastWorkerMs, i * 1.25);
    if (i === 3) {
      assert.deepEqual(actual.angles, payload.phase.angles);
      assert.deepEqual(actual.weights, payload.phase.weights);
    } else if (i === 4) {
      assert.deepEqual(plain(actual), payload.estimate);
    } else if (i === 2) {
      assert.deepEqual(actual, expected);
    } else {
      assert.deepEqual(plain(actual), expected);
    }
  }
});

test('missing or invalid optional workMs becomes null while valid data still resolves', async (t) => {
  const h = controlled();
  t.onTestFinished(() => h.sampler.dispose());
  for (const workMs of [undefined, null, NaN, Infinity, -Infinity, -1, '5', {}]) {
    const prime = h.sampler.sample([], 2, 'sum'),
      worker = h.workers[0];
    worker.reply({ id: worker.messages.at(-1).id, ...sampleReply(2, 1), workMs: 7.5 });
    await prime;
    assert.equal(h.sampler.lastWorkerMs, 7.5);
    const result = h.sampler.sample([], 2, 'sum');
    worker.reply({
      id: worker.messages.at(-1).id,
      ...sampleReply(2, 2),
      ...(workMs === undefined ? {} : { workMs }),
    });
    assert.deepEqual(plain(await result), filledField(2, 2));
    assert.equal(h.sampler.lastWorkerMs, null);
  }
});

test('superseded/stale results, errors and malformed payloads cannot publish worker timing', async (t) => {
  const h = controlled();
  t.onTestFinished(() => h.sampler.dispose());
  const prime = h.sampler.sample([], 2, 'sum'),
    worker = h.workers[0];
  worker.reply({ id: worker.messages[0].id, ...sampleReply(2, 0), workMs: 3 });
  await prime;
  const old = h.sampler.sample([], 2, 'sum'),
    oldId = worker.messages.at(-1).id;
  const latest = h.sampler.pick([], 0, 0);
  assert.equal(await old, null);
  worker.reply({ id: oldId, ...sampleReply(2, 99), workMs: 999 });
  assert.equal(h.sampler.lastWorkerMs, 3);
  worker.reply({ id: oldId, ...sampleReply(2, 99), workMs: 999 });
  assert.equal(h.sampler.lastWorkerMs, 3);
  worker.reply({ id: worker.messages.at(-1).id, sourceId: null, workMs: 4 });
  await latest;
  const failed = h.sampler.sample([], 2, 'sum'),
    rejected = assert.rejects(failed, /formula failed/);
  worker.reply({ id: worker.messages.at(-1).id, error: 'formula failed', workMs: 500 });
  await rejected;
  assert.equal(h.sampler.lastWorkerMs, 4);
  const malformed = h.sampler.pick([], 0, 0),
    invalid = assert.rejects(malformed, /invalid result/);
  const oldCallback = worker.onmessage;
  worker.reply({ id: worker.messages.at(-1).id, ...sampleReply(2, 0), workMs: 600 });
  await invalid;
  assert.equal(h.sampler.lastWorkerMs, 4);
  const recovered = h.sampler.sample([], 2, 'sum'),
    replacement = h.workers[1],
    id = replacement.messages[0].id;
  oldCallback({ data: { id, ...sampleReply(2, 999), workMs: 700 } });
  assert.equal(h.sampler.lastWorkerMs, 4);
  replacement.reply({ id, ...sampleReply(2, 1), workMs: 1 });
  await recovered;
  assert.equal(h.sampler.lastWorkerMs, 1);
});

test('a request superseded by failed serialization cannot later publish its workMs', async (t) => {
  const h = controlled();
  t.onTestFinished(() => h.sampler.dispose());
  const prime = h.sampler.sample([], 2, 'sum'),
    worker = h.workers[0];
  worker.reply({ id: worker.messages[0].id, ...sampleReply(2, 0), workMs: 2 });
  await prime;
  const old = h.sampler.sample([], 2, 'sum'),
    oldId = worker.messages.at(-1).id;
  const invalid = source();
  Object.defineProperty(invalid, 'x', {
    get() {
      throw new Error('cannot serialize');
    },
  });
  await assert.rejects(h.sampler.sample([invalid], 2, 'sum'), /cannot serialize/);
  assert.equal(await old, null);
  worker.reply({ id: oldId, ...sampleReply(2, 9), workMs: 999 });
  assert.equal(h.sampler.lastWorkerMs, 2);
});

test('timeouts and disposal retain the last successful worker timing', async () => {
  const h = controlled(20);
  const prime = h.sampler.sample([], 2, 'sum'),
    worker = h.workers[0];
  worker.reply({ id: worker.messages[0].id, ...sampleReply(2, 0), workMs: 2 });
  await prime;
  await assert.rejects(h.sampler.sample([], 2, 'sum'), /timed out/i);
  assert.equal(h.sampler.lastWorkerMs, 2);
  const pending = h.sampler.sample([], 2, 'sum');
  h.sampler.dispose();
  assert.equal(await pending, null);
  assert.equal(h.sampler.lastWorkerMs, 2);
});

test('worker timing includes hydration and computation for every kind and stops before postMessage', () => {
  const responses = [];
  const environment = {
    workerClock: 0,
    performance: { now: () => environment.workerClock },
    self: {
      postMessage(message, options) {
        responses.push(structuredClone(message, { transfer: options?.transfer ?? [] }));
        environment.workerClock += 1000;
      },
    },
  };
  environment.Float64Array = class extends Float64Array {
    set(...args) {
      environment.workerClock += 5;
      return super.set(...args);
    }
  };
  const code = strip(
    read('field.ts') +
      '\n' +
      read('composition.ts') +
      '\n' +
      read('ranges.ts') +
      '\n' +
      read('colors.ts') +
      '\n' +
      read('field-worker.ts'),
  );
  runInNewContext(
    code +
      `
    const originalSample=sampleLivingField;sampleLivingField=(...args)=>{workerClock+=11;return originalSample(...args);};
    const originalPhase=sourcePhaseField;sourcePhaseField=(...args)=>{workerClock+=17;return originalPhase(...args);};
  `,
    environment,
  );
  const { evaluate, ...s } = source({
    shape: 'custom',
    code: '(() => { globalThis.workerClock += 20; return () => { globalThis.workerClock += 7; return 1; }; })()',
  });
  const requests = [
    [{ id: 1, sources: [s], n: 2, method: 'sum' }, 69],
    [{ id: 2, kind: 'pick', sources: [s], x: 0.5, y: 0.5 }, 7],
    [{ id: 3, kind: 'mix', sources: [s], n: 2, mode: 'weighted' }, 39],
    [{ id: 4, kind: 'phase', sources: [{ ...s, shape: 'wave' }], n: 2 }, 17],
    [{ id: 5, kind: 'estimate', sources: [s], method: 'sum', seed: 7123 }, 673800],
  ];
  for (const [request, expected] of requests) {
    environment.workerClock = 0;
    environment.self.onmessage({ data: request });
    const response = responses.at(-1);
    assert.equal(response.error, undefined);
    assert.equal(response.workMs, expected);
    assert.equal(environment.workerClock, expected + 1000);
  }
  environment.self.onmessage({
    data: { id: 6, sources: [{ ...s, code: '() => NaN' }], n: 2, method: 'sum' },
  });
  assert.match(responses.at(-1).error, /test/);
  assert.equal('workMs' in responses.at(-1), false);
});

test('actual worker timings are finite, nonnegative and bounded by request wall time for every kind', async (t) => {
  const h = threaded();
  t.onTestFinished(() => h.sampler.dispose());
  const requests = [
    () => h.sampler.sample([source()], 31, 'sum'),
    () => h.sampler.pick([source()], 0.5, 0.5),
    () => h.sampler.mix([source()], 31),
    () => h.sampler.phase([source({ shape: 'wave' })], 31),
    () => h.sampler.estimate([source()], 'sum'),
  ];
  for (const request of requests) {
    const started = performance.now();
    assert.notEqual(await request(), null);
    const elapsed = performance.now() - started;
    assert.equal(typeof h.sampler.lastWorkerMs, 'number');
    assert.ok(Number.isFinite(h.sampler.lastWorkerMs));
    assert.ok(h.sampler.lastWorkerMs >= 0);
    assert.ok(h.sampler.lastWorkerMs <= elapsed + 25);
  }
  const previous = h.sampler.lastWorkerMs;
  await assert.rejects(h.sampler.sample([source({ shape: 'custom', code: '() => NaN' })], 2, 'sum'), /test/);
  assert.equal(h.sampler.lastWorkerMs, previous);
});

test('actual latest workMs excludes time queued behind superseded expensive compilation', async (t) => {
  const h = threaded();
  t.onTestFinished(() => h.sampler.dispose());
  const slow = source({
    shape: 'custom',
    code: '(() => { const until = performance.now()+150; while (performance.now()<until) {} return () => 1; })()',
  });
  const old = h.sampler.sample([slow], 2, 'sum'),
    started = performance.now(),
    latest = h.sampler.sample([], 2, 'sum');
  assert.equal(await old, null);
  assert.deepEqual(await latest, [
    [0, 0],
    [0, 0],
  ]);
  const latency = performance.now() - started;
  assert.ok(latency >= 100);
  assert.ok(h.sampler.lastWorkerMs >= 0);
  assert.ok(h.sampler.lastWorkerMs < latency - 80);
});

test('packed fields reconstruct independent ordinary rows with exact double values and byte offsets', async (t) => {
  const h = controlled();
  t.onTestFinished(() => h.sampler.dispose());
  const pending = h.sampler.sample([], 2, 'sum'),
    worker = h.workers[0];
  const values = [Number.MIN_VALUE, -0, 1 / 3, Math.PI],
    storage = new Float64Array(6);
  storage.set(values, 1);
  const packed = storage.subarray(1, 5);
  worker.reply({ id: worker.messages[0].id, field: packed, workMs: 2 });
  const field = await pending;
  assert.ok(Array.isArray(field));
  assert.ok(field.every(Array.isArray));
  assert.notEqual(field[0], field[1]);
  for (let i = 0; i < 4; i++) {
    assert.ok(Object.is(field[Math.floor(i / 2)][i % 2], values[i]));
  }
  packed[0] = 999;
  assert.equal(field[0][0], Number.MIN_VALUE);
  field[0][1] = 4;
  assert.equal(field[1][1], Math.PI);
  assert.equal(h.sampler.lastWorkerMs, 2);
});

test('packed sample protocol rejects wrong types, lengths and nonfinite values without publishing timing', async (t) => {
  const h = controlled();
  t.onTestFinished(() => h.sampler.dispose());
  const prime = h.sampler.sample([], 2, 'sum'),
    firstWorker = h.workers[0];
  firstWorker.reply({ id: firstWorker.messages[0].id, ...sampleReply(2), workMs: 3 });
  await prime;
  for (const field of [
    null,
    [
      [1, 2],
      [3, 4],
    ],
    new Float32Array(4),
    new Float64Array(3),
    new Float64Array(5),
    new Float64Array([0, 0, NaN, 0]),
    new Float64Array([0, 0, 0, Infinity]),
    new Float64Array([-Infinity, 0, 0, 0]),
  ]) {
    const result = h.sampler.sample([], 2, 'sum'),
      worker = h.workers.at(-1),
      rejected = assert.rejects(result, /invalid result/);
    worker.reply({ id: worker.messages.at(-1).id, field, workMs: 999 });
    await rejected;
    assert.equal(worker.terminated, true);
    assert.equal(h.sampler.lastWorkerMs, 3);
  }
  const recovered = h.sampler.sample([], 2, 'sum'),
    worker = h.workers.at(-1);
  worker.reply({ id: worker.messages.at(-1).id, ...sampleReply(2, 4), workMs: 1 });
  assert.deepEqual(plain(await recovered), filledField(2, 4));
  assert.equal(h.sampler.lastWorkerMs, 1);
});

test('actual workers transfer and detach field/pixel/phase buffers while preserving public values', async (t) => {
  const h = threaded();
  t.onTestFinished(() => h.sampler.dispose());
  const inspectTransfers = () =>
    new Promise((resolve) => {
      const thread = h.workers[0].thread;
      const listener = (message) => {
        if (message.transferReport) {
          thread.off('message', listener);
          resolve(message.transferReport);
        }
      };
      thread.on('message', listener);
      thread.postMessage({ inspectTransfers: true });
    });
  const s = source({ shape: 'custom', code: '(x,y,t) => x/7 + y/13 + t' });
  const field = await h.sampler.sample([s], 17, 'sum', 0.123456789);
  const reference = runInNewContext(
    strip(read('field.ts')) +
      `
    sampleLivingField([{id:'test',name:'Test source',x:.5,y:.5,vx:0,vy:0,radius:.5,strength:1,shape:'custom',code:'',evaluate:(x,y,t)=>x/7+y/13+t}],17,'sum',.123456789);
  `,
  );
  assert.deepEqual(plain(field), plain(reference));
  assert.ok(field.every(Array.isArray));
  assert.deepEqual(await inspectTransfers(), [0]);
  const pixels = await h.sampler.mix([source()], 3);
  assert.equal(pixels.length, 36);
  assert.deepEqual(await inspectTransfers(), [0]);
  const phase = await h.sampler.phase([source({ shape: 'wave' })], 3);
  assert.equal(phase.angles.length, 9);
  assert.equal(phase.weights.length, 9);
  assert.notEqual(phase.angles.buffer, phase.weights.buffer);
  assert.deepEqual(await inspectTransfers(), [0, 0]);
  const pixelsBefore = Array.from(pixels),
    phaseBefore = Array.from(phase.angles);
  await h.sampler.sample([], 2, 'sum');
  assert.deepEqual(Array.from(pixels), pixelsBefore);
  assert.deepEqual(Array.from(phase.angles), phaseBefore);
});

const forecastDefaults = runInNewContext(strip(read('field.ts')) + '\ndefaultMotionSettings');
const forecastOptions = (overrides = {}) => ({
  mode: 'typical',
  motion: 'drift',
  speed: 1,
  settings: { ...forecastDefaults },
  ...overrides,
});

test('typical requests snapshot motion settings and nested metadata without reading evaluators', async (t) => {
  const h = controlled();
  t.onTestFinished(() => h.sampler.dispose());
  const options = forecastOptions({ motion: 'orbit', speed: 0.7 });
  const orbit = { cx: 0.5, cy: 0.5, rx: 0.2, ry: 0.1, angle: 0.2, phase: 0.3, speed: 1 };
  const wander = { cx: 0.5, cy: 0.5, inner: 0.1, outer: 0.3, rate: 0.5 };
  const s = source({ orbit, wander });
  Object.defineProperty(s, 'evaluate', {
    get() {
      throw new Error('Must not read evaluator');
    },
  });
  const pending = h.sampler.estimate([s], 'sum', 4, 42, options);
  options.settings.activity = 0.9;
  options.speed = 2;
  orbit.phase = 999;
  wander.outer = 0.9;
  const worker = h.workers[0],
    message = worker.messages[0];
  assert.equal(message.kind, 'estimate');
  assert.equal(message.seed, 42);
  assert.equal(message.t, 4);
  assert.equal(message.options.speed, 0.7);
  assert.equal(message.options.settings.activity, 0.4);
  assert.equal(message.sources[0].orbit.phase, 0.3);
  assert.equal(message.sources[0].wander.outer, 0.3);
  assert.equal('evaluate' in message.sources[0], false);
  worker.reply({ id: message.id, estimate: { min: 0, max: 1, snapshots: 100, samples: 96100 } });
  assert.equal((await pending).max, 1);
});

test('legacy/stress and non-estimate requests omit unused motion metadata without touching it', async (t) => {
  const h = controlled();
  t.onTestFinished(() => h.sampler.dispose());
  const s = source();
  for (const key of ['orbit', 'wander']) {
    Object.defineProperty(s, key, {
      get() {
        throw new Error('Unused motion metadata');
      },
    });
  }
  for (const start of [
    () => h.sampler.estimate([s], 'sum'),
    () => h.sampler.estimate([s], 'sum', 0, 7123, forecastOptions({ mode: 'stress' })),
    () => h.sampler.sample([s], 2, 'sum'),
  ]) {
    const pending = start(),
      worker = h.workers[0],
      message = worker.messages.at(-1);
    assert.equal('orbit' in message.sources[0], false);
    assert.equal('wander' in message.sources[0], false);
    worker.reply({
      id: message.id,
      ...(message.kind === 'estimate'
        ? { estimate: { min: 0, max: 1, snapshots: 100, samples: 96100 } }
        : sampleReply(2)),
    });
    await pending;
  }
});

test('queued typical request retains deep metadata/settings snapshots and stale replies stay ignored', async (t) => {
  const h = controlled();
  t.onTestFinished(() => h.sampler.dispose());
  const first = h.sampler.estimate([], 'sum');
  const options = forecastOptions(),
    s = source({ wander: { cx: 0.5, cy: 0.5, inner: 0, outer: 0.3, rate: 1 } });
  const latest = h.sampler.estimate([s], 'max', 2, 12, options);
  options.settings.flowScale = 8;
  s.wander.outer = 0.4;
  assert.equal(await first, null);
  const worker = h.workers[0],
    old = worker.messages[0];
  worker.reply({ id: old.id, estimate: { min: 0, max: 99, snapshots: 100, samples: 96100 } });
  const message = worker.messages[1];
  assert.equal(message.options.settings.flowScale, 3);
  assert.equal(message.sources[0].wander.outer, 0.3);
  worker.reply({ id: old.id, error: 'obsolete forecast' });
  worker.reply({ id: message.id, estimate: { min: 0, max: 2, snapshots: 100, samples: 96100 } });
  assert.equal((await latest).max, 2);
});

test('actual typical worker matches real Droplets trajectory, preserves stress default and original state', async (t) => {
  const model = runInNewContext(
    strip(
      read('field.ts') + '\n' + read('composition.ts') + '\n' + read('ranges.ts') + '\n' + read('scenes.ts'),
    ) + '\n({createScene,estimateTypicalFieldBounds})',
  );
  const scene = model.createScene('droplets'),
    options = forecastOptions({
      motion: scene.motion,
      settings: plain(scene.motionSettings),
      speed: scene.speed,
    });
  const before = plain(scene.sources);
  const h = threaded();
  t.onTestFinished(() => h.sampler.dispose());
  const expected = plain(model.estimateTypicalFieldBounds(scene.sources, scene.method, 2, options));
  const typical = await h.sampler.estimate(scene.sources, scene.method, 2, 7123, options);
  assert.deepEqual(typical, expected);
  assert.ok(typical.max < 2.9 && typical.max > 0.8);
  const stress = await h.sampler.estimate(scene.sources, scene.method, 2);
  assert.equal(stress.max, 3);
  assert.deepEqual(
    await h.sampler.estimate(scene.sources, scene.method, 2, 7123, { ...options, mode: 'stress' }),
    stress,
  );
  assert.deepEqual(plain(scene.sources), before);
});

test('actual typical worker retains orbit/wander trajectories, speed and settings', async (t) => {
  const model = runInNewContext(
    strip(
      read('field.ts') + '\n' + read('composition.ts') + '\n' + read('ranges.ts') + '\n' + read('scenes.ts'),
    ) + '\n({createScene,estimateTypicalFieldBounds})',
  );
  const h = threaded();
  t.onTestFinished(() => h.sampler.dispose());
  for (const id of ['solar-system', 'nucleus']) {
    const scene = model.createScene(id),
      options = forecastOptions({
        motion: scene.motion,
        settings: plain(scene.motionSettings),
        speed: scene.speed,
      });
    const expected = plain(model.estimateTypicalFieldBounds(scene.sources, scene.method, 1, options));
    assert.deepEqual(await h.sampler.estimate(scene.sources, scene.method, 1, 42, options), expected, id);
  }
  const options = forecastOptions({ motion: 'still', speed: 2 });
  const result = await h.sampler.estimate(
    [source({ shape: 'custom', code: '(x,y,t) => t' })],
    'sum',
    2,
    42,
    options,
  );
  assert.ok(Math.abs(result.min - 4) < 1e-12);
  assert.ok(Math.abs(result.max - 40) < 1e-12);
});

test('actual typical worker rejects malformed forecast parameters and recovers', async (t) => {
  const h = threaded();
  t.onTestFinished(() => h.sampler.dispose());
  for (const options of [
    null,
    forecastOptions({ mode: 'bad' }),
    forecastOptions({ speed: -1 }),
    forecastOptions({ speed: Infinity }),
    forecastOptions({ speed: 1e12 }),
    forecastOptions({ motion: 'bad' }),
    forecastOptions({ settings: {} }),
    forecastOptions({ settings: { ...forecastOptions().settings, activity: 5 } }),
  ]) {
    await assert.rejects(h.sampler.estimate([], 'sum', 0, 1, options), /mode|speed|limit|motion|Motion/);
  }
  await assert.rejects(h.sampler.estimate([], 'sum', -1, 1, forecastOptions()), /time/);
  await assert.rejects(h.sampler.estimate([], 'sum', 0, NaN, forecastOptions()), /seed/);
  await assert.rejects(
    h.sampler.estimate([source({ shape: 'custom', code: '() => NaN' })], 'sum', 0, 1, forecastOptions()),
    /test.*finite/,
  );
  const corrected = await h.sampler.estimate([], 'sum', 0, 1, forecastOptions());
  assert.deepEqual(corrected, { min: 0, max: 0, snapshots: 100, samples: 96100 });
});

test('actual typical watchdog terminates a stale hanging forecast and newest request recovers', async (t) => {
  const h = threaded(200);
  t.onTestFinished(() => h.sampler.dispose());
  const hanging = h.sampler.estimate(
    [source({ shape: 'custom', code: '() => { while (true) {} }' })],
    'sum',
    0,
    1,
    forecastOptions(),
  );
  const obsolete = h.sampler.estimate([], 'sum', 0, 1, forecastOptions());
  const latest = h.sampler.estimate(
    [source({ shape: 'custom', code: '() => 2' })],
    'sum',
    0,
    1,
    forecastOptions(),
  );
  assert.equal(await hanging, null);
  assert.equal(await obsolete, null);
  assert.equal((await latest).max, 2);
  assert.equal(h.workers[0].terminated, true);
  assert.equal(h.workers.length, 2);
  assert.equal(h.revoked.length, 1);
});

test('actual worker subtraction composes with samples and both estimate modes', async (t) => {
  const h = threaded();
  t.onTestFinished(() => h.sampler.dispose());
  const sources = [2, -3, 4].map((strength, i) =>
    source({ id: `subtract-${i}`, shape: 'custom', code: '() => 1', strength }),
  );
  assert.deepEqual(await h.sampler.sample(sources, 2, 'subtract'), [
    [1, 1],
    [1, 1],
  ]);
  const expected = { min: 1, max: 1, snapshots: 100, samples: 96100 };
  assert.deepEqual(await h.sampler.estimate(sources, 'subtract'), expected);
  assert.deepEqual(await h.sampler.estimate(sources, 'subtract', 0, 7123, forecastOptions()), expected);
});

test('all public client requests snapshot optional offset without reading evaluator functions', async (t) => {
  const h = controlled();
  t.onTestFinished(() => h.sampler.dispose());
  const kinds = ['sample', 'pick', 'mix', 'phase', 'stress', 'typical'];
  for (const kind of kinds) {
    const sources = [
      source(),
      source({ offset: undefined }),
      source({ offset: 0 }),
      source({ offset: -0.5 }),
    ];
    for (const s of sources) {
      Object.defineProperty(s, 'evaluate', {
        get() {
          throw new Error('Must not read evaluator');
        },
      });
    }
    const pending =
      kind === 'sample'
        ? h.sampler.sample(sources, 2, 'sum')
        : kind === 'pick'
          ? h.sampler.pick(sources, 0.5, 0.5)
          : kind === 'mix'
            ? h.sampler.mix(sources, 2)
            : kind === 'phase'
              ? h.sampler.phase(sources, 2)
              : h.sampler.estimate(
                  sources,
                  'sum',
                  0,
                  7123,
                  kind === 'typical' ? forecastOptions() : undefined,
                );
    sources[3].offset = 10;
    const worker = h.workers[0],
      message = worker.messages.at(-1);
    assert.equal('offset' in message.sources[0], false);
    assert.equal('offset' in message.sources[1], false);
    assert.equal(message.sources[2].offset, 0);
    assert.equal(message.sources[3].offset, -0.5);
    assert.ok(message.sources.every((s) => !('evaluate' in s)));
    const payload =
      kind === 'sample'
        ? sampleReply(2)
        : kind === 'pick'
          ? { sourceId: null }
          : kind === 'mix'
            ? { pixels: new Uint8ClampedArray(16) }
            : kind === 'phase'
              ? { phase: { angles: new Float32Array(4), weights: new Float32Array(4) } }
              : { estimate: { min: 0, max: 0, snapshots: 100, samples: 96100 } };
    worker.reply({ id: message.id, ...payload });
    await pending;
  }
});

test('queued and in-flight offset changes cannot mutate snapshots or publish obsolete results', async (t) => {
  const h = controlled();
  t.onTestFinished(() => h.sampler.dispose());
  const s = source({ offset: -0.5 });
  const first = h.sampler.sample([s], 2, 'sum');
  s.offset = 0.25;
  const latest = h.sampler.sample([s], 2, 'sum');
  s.offset = 99;
  assert.equal(await first, null);
  const worker = h.workers[0],
    old = worker.messages[0];
  assert.equal(old.sources[0].offset, -0.5);
  worker.reply({ id: old.id, ...sampleReply(2, -99), workMs: 99 });
  const message = worker.messages[1];
  assert.equal(message.sources[0].offset, 0.25);
  assert.equal(h.sampler.lastWorkerMs, null);
  worker.reply({ id: old.id, ...sampleReply(2, 999), workMs: 999 });
  worker.reply({ id: message.id, ...sampleReply(2, 0.5), workMs: 1 });
  assert.deepEqual(plain(await latest), [
    [0.5, 0.5],
    [0.5, 0.5],
  ]);
  assert.equal(h.sampler.lastWorkerMs, 1);
});

test('actual worker samples and mixes offset contributions exactly like the public field/color models', async (t) => {
  const model = runInNewContext(
    strip(read('field.ts') + '\n' + read('colors.ts')) + '\n({sampleLivingField,mixSourceColors})',
  );
  const h = threaded();
  t.onTestFinished(() => h.sampler.dispose());
  const sources = [
    source({
      id: 'red',
      shape: 'custom',
      code: '() => .25',
      evaluate: () => 0.25,
      strength: 2,
      offset: -0.5,
      color: '#ff0000',
    }),
    source({
      id: 'blue',
      shape: 'custom',
      code: '() => .25',
      evaluate: () => 0.25,
      strength: -1,
      offset: -0.5,
      color: '#0000ff',
    }),
  ];
  for (const method of ['sum', 'subtract', 'mean', 'max', 'min', 'product', 'rss']) {
    assert.deepEqual(
      await h.sampler.sample(sources, 3, method),
      plain(model.sampleLivingField(sources, 3, method)),
    );
  }
  for (const mode of ['weighted', 'additive']) {
    assert.deepEqual(
      Array.from(await h.sampler.mix(sources, 3, 0, mode)),
      Array.from(model.mixSourceColors(sources, 3, 0, mode)),
    );
  }
  const frozen = source({ shape: 'custom', code: '() => .25', strength: 2, offset: 0.5 });
  Object.defineProperty(frozen, 'evaluate', {
    get() {
      throw new Error('Client must not evaluate');
    },
  });
  const pending = h.sampler.sample([frozen], 2, 'sum');
  frozen.offset = 99;
  assert.deepEqual(await pending, [
    [1.5, 1.5],
    [1.5, 1.5],
  ]);
});

test('actual pick uses absolute signed offset contributions, zero cancellation, background and stable ties', async (t) => {
  const h = threaded();
  t.onTestFinished(() => h.sampler.dispose());
  const dc = source({ id: 'dc', shape: 'custom', code: '() => 0', offset: -0.6 });
  const other = source({ id: 'other', shape: 'custom', code: '() => .5' });
  assert.equal(await h.sampler.pick([dc, other], 0.5, 0.5), 'dc');
  assert.equal(
    await h.sampler.pick([source({ shape: 'custom', code: '() => 1', offset: -1 })], 0.5, 0.5),
    null,
  );
  assert.equal(
    await h.sampler.pick([source({ id: 'background', radius: 0.001, x: 0, y: 0, offset: 0.1 })], 1, 1),
    'background',
  );
  assert.equal(await h.sampler.pick([source({ offset: 0.5, strength: 0 })], 0.5, 0.5), null);
  assert.equal(await h.sampler.pick([dc, { ...dc, id: 'later' }], 0.5, 0.5), 'dc');
  assert.equal(await h.sampler.pick([{ ...dc, strength: -2 }, other], 0.5, 0.5), 'dc');
});

test('actual estimators retain offset while native phase ignores the DC component', async (t) => {
  const h = threaded();
  t.onTestFinished(() => h.sampler.dispose());
  const s = source({ shape: 'custom', code: '() => .25', strength: 2, offset: -0.5 });
  const expected = { min: -0.5, max: -0.5, snapshots: 100, samples: 96100 };
  assert.deepEqual(await h.sampler.estimate([s], 'sum'), expected);
  assert.deepEqual(await h.sampler.estimate([s], 'sum', 0, 1, forecastOptions()), expected);
  const wave = source({ shape: 'wave', strength: -2 });
  const reference = await h.sampler.phase([wave], 3, 0.7);
  for (const offset of [0, undefined, -0.5, 1e6]) {
    const phase = await h.sampler.phase([{ ...wave, offset }], 3, 0.7);
    assert.deepEqual(phase.angles, reference.angles);
    assert.deepEqual(phase.weights, reference.weights);
  }
});

test('actual offset failures retain canonical safety/context, queue recovery and legacy zero behavior', async (t) => {
  const h = threaded();
  t.onTestFinished(() => h.sampler.dispose());
  for (const offset of [NaN, Infinity, -Infinity, 1e6]) {
    const s = source({ shape: 'custom', code: '() => 1', offset });
    for (const request of [
      () => h.sampler.sample([s], 2, 'sum'),
      () => h.sampler.pick([s], 0.5, 0.5),
      () => h.sampler.mix([s], 2),
      () => h.sampler.estimate([s], 'sum'),
      () => h.sampler.estimate([s], 'sum', 0, 1, forecastOptions()),
    ]) {
      await assert.rejects(request(), /test.*offset|test.*Contribution/i);
    }
  }
  const s = source({ shape: 'custom', code: '() => .25', strength: -2 });
  const field = await h.sampler.sample([s], 2, 'sum'),
    pixels = await h.sampler.mix([s], 2),
    pick = await h.sampler.pick([s], 0.5, 0.5);
  for (const offset of [0, undefined]) {
    assert.deepEqual(await h.sampler.sample([{ ...s, offset }], 2, 'sum'), field);
    assert.deepEqual(await h.sampler.mix([{ ...s, offset }], 2), pixels);
    assert.equal(await h.sampler.pick([{ ...s, offset }], 0.5, 0.5), pick);
  }
});

test('enabled flags are optional immutable snapshots across every public request kind', async (t) => {
  const h = controlled();
  t.onTestFinished(() => h.sampler.dispose());
  for (const kind of ['sample', 'pick', 'mix', 'phase', 'stress', 'typical']) {
    const sources = [
      source(),
      source({ enabled: undefined }),
      source({ enabled: true }),
      source({ enabled: false }),
    ];
    for (const s of sources) {
      Object.defineProperty(s, 'evaluate', {
        get() {
          throw new Error('Must never read evaluator');
        },
      });
    }
    const pending =
      kind === 'sample'
        ? h.sampler.sample(sources, 2, 'sum')
        : kind === 'pick'
          ? h.sampler.pick(sources, 0.5, 0.5)
          : kind === 'mix'
            ? h.sampler.mix(sources, 2)
            : kind === 'phase'
              ? h.sampler.phase(sources, 2)
              : h.sampler.estimate(sources, 'sum', 0, 1, kind === 'typical' ? forecastOptions() : undefined);
    sources[2].enabled = false;
    sources[3].enabled = true;
    const worker = h.workers[0],
      message = worker.messages.at(-1);
    assert.equal('enabled' in message.sources[0], false);
    assert.equal('enabled' in message.sources[1], false);
    assert.equal(message.sources[2].enabled, true);
    assert.equal(message.sources[3].enabled, false);
    const payload =
      kind === 'sample'
        ? sampleReply(2)
        : kind === 'pick'
          ? { sourceId: null }
          : kind === 'mix'
            ? { pixels: new Uint8ClampedArray(16) }
            : kind === 'phase'
              ? { phase: { angles: new Float32Array(4), weights: new Float32Array(4) } }
              : { estimate: { min: 0, max: 0, snapshots: 100, samples: 96100 } };
    worker.reply({ id: message.id, ...payload });
    await pending;
  }
});

test('pending enabled changes retain original slots and stale replies cannot publish fields or timing', async (t) => {
  const h = controlled();
  t.onTestFinished(() => h.sampler.dispose());
  const s = source({ enabled: true });
  const old = h.sampler.sample([s], 2, 'subtract');
  s.enabled = false;
  const latest = h.sampler.sample([s, source({ id: 'rest' })], 2, 'subtract');
  s.enabled = true;
  assert.equal(await old, null);
  const worker = h.workers[0],
    oldMessage = worker.messages[0];
  assert.equal(oldMessage.sources[0].enabled, true);
  worker.reply({ id: oldMessage.id, ...sampleReply(2, 99), workMs: 99 });
  const message = worker.messages[1];
  assert.equal(message.sources[0].enabled, false);
  assert.equal(message.sources[1].id, 'rest');
  worker.reply({ id: oldMessage.id, ...sampleReply(2, 999), workMs: 999 });
  worker.reply({ id: message.id, ...sampleReply(2, -1), workMs: 1 });
  assert.deepEqual(plain(await latest), [
    [-1, -1],
    [-1, -1],
  ]);
  assert.equal(h.sampler.lastWorkerMs, 1);
});

test('actual disabled custom code is never compiled or evaluated by any worker request kind', async (t) => {
  const h = threaded(300);
  t.onTestFinished(() => h.sampler.dispose());
  const badCodes = [
    'invalid syntax',
    '() => NaN',
    '(() => { throw new Error("must not compile"); })()',
    '(() => { while (true) {} })()',
    '() => { while (true) {} }',
  ];
  for (const code of badCodes) {
    const off = source({
      enabled: false,
      shape: 'custom',
      code,
      strength: NaN,
      radius: 0,
      offset: NaN,
      color: 'invalid',
    });
    const active = source({ id: 'active', shape: 'custom', code: '() => 2' });
    assert.deepEqual(await h.sampler.sample([off, active], 2, 'subtract'), [
      [-2, -2],
      [-2, -2],
    ]);
    assert.equal(await h.sampler.pick([off, active], 0.5, 0.5), 'active');
    assert.deepEqual(
      Array.from(await h.sampler.mix([off, active], 2)),
      Array.from(await h.sampler.mix([active], 2)),
    );
    assert.deepEqual(Array.from((await h.sampler.phase([off], 2)).weights), [0, 0, 0, 0]);
    const expected = { min: -2, max: -2, snapshots: 100, samples: 96100 };
    assert.deepEqual(await h.sampler.estimate([off, active], 'subtract'), expected);
    assert.deepEqual(await h.sampler.estimate([off, active], 'subtract', 0, 1, forecastOptions()), expected);
  }
  assert.equal(h.workers.length, 1);
});

test('actual all-disabled sources yield zero in every reducer and omit malformed phase/color metadata', async (t) => {
  const h = threaded();
  t.onTestFinished(() => h.sampler.dispose());
  const sources = [
    source({ enabled: false, shape: 'unknown', strength: NaN, x: NaN }),
    source({ enabled: false, shape: 'wave', color: 'invalid', radius: 0, offset: NaN }),
  ];
  for (const method of ['sum', 'subtract', 'mean', 'min', 'max', 'product', 'rss']) {
    assert.deepEqual(await h.sampler.sample(sources, 2, method), [
      [0, 0],
      [0, 0],
    ]);
    assert.deepEqual(await h.sampler.estimate(sources, method), {
      min: 0,
      max: 0,
      snapshots: 100,
      samples: 96100,
    });
  }
  assert.equal(await h.sampler.pick(sources, 0.5, 0.5), null);
  assert.deepEqual(
    Array.from(await h.sampler.mix(sources, 2)),
    Array.from({ length: 4 }, () => [16, 23, 37, 255]).flat(),
  );
  assert.deepEqual(Array.from((await h.sampler.phase(sources, 2)).weights), [0, 0, 0, 0]);
  const active = source({ shape: 'custom', code: '() => 4' });
  assert.deepEqual(await h.sampler.sample([sources[0], active], 2, 'mean'), [
    [4, 4],
    [4, 4],
  ]);
});

test('reenabling invalid custom code restores errors; hanging compilation retains watchdog and supersession', async (t) => {
  const h = threaded(200);
  t.onTestFinished(() => h.sampler.dispose());
  for (const code of ['invalid syntax', '() => NaN']) {
    const s = source({ shape: 'custom', enabled: false, code });
    assert.deepEqual(await h.sampler.sample([s], 2, 'sum'), [
      [0, 0],
      [0, 0],
    ]);
    await assert.rejects(h.sampler.sample([{ ...s, enabled: true }], 2, 'sum'), /test/);
  }
  const hanging = source({ shape: 'custom', enabled: true, code: '(() => { while (true) {} })()' });
  await assert.rejects(h.sampler.sample([hanging], 2, 'sum'), /timeout|timed out/i);
  assert.equal(h.workers[0].terminated, true);
  assert.deepEqual(await h.sampler.sample([{ ...hanging, enabled: false }], 2, 'sum'), [
    [0, 0],
    [0, 0],
  ]);
  const old = h.sampler.sample([hanging], 2, 'sum');
  const latest = h.sampler.sample([{ ...hanging, enabled: false }], 2, 'sum');
  assert.equal(await old, null);
  assert.deepEqual(await latest, [
    [0, 0],
    [0, 0],
  ]);
  assert.equal(h.workers[1].terminated, true);
  assert.equal(h.workers.length, 3);
});

test('client accepts all six mix modes and rejects unknown modes before starting or superseding work', async (t) => {
  const h = controlled();
  t.onTestFinished(() => h.sampler.dispose());
  for (const mode of ['unknown', '', null, 0]) {
    await assert.rejects(h.sampler.mix([], 2, 0, mode), /mix mode/);
  }
  assert.equal(h.workers.length, 0);
  for (const mode of ['weighted', 'additive', 'linear', 'oklab', 'screen', 'dominant']) {
    const s = source({ enabled: false });
    Object.defineProperty(s, 'evaluate', {
      get() {
        throw new Error('Must not read evaluator');
      },
    });
    const pending = h.sampler.mix([s], 2, 3, mode);
    const worker = h.workers[0],
      message = worker.messages.at(-1);
    assert.equal(message.mode, mode);
    assert.equal(message.t, 3);
    assert.equal(message.sources[0].enabled, false);
    await assert.rejects(h.sampler.mix([], 2, 0, 'bad'), /mix mode/);
    worker.reply({ id: message.id, pixels: new Uint8ClampedArray(16), workMs: 1 });
    assert.equal((await pending).length, 16);
  }
});

test('actual worker new mix modes match reference colors while scalar sampling stays independent', async (t) => {
  const h = threaded();
  t.onTestFinished(() => h.sampler.dispose());
  const off = source({
    enabled: false,
    shape: 'custom',
    code: '(() => { while(true) {} })()',
    color: 'invalid',
  });
  const red = source({ shape: 'custom', code: '() => 1', color: '#ff0000' });
  const blue = source({ id: 'blue', shape: 'custom', code: '() => 1', strength: -1, color: '#0000ff' });
  const expected = {
    weighted: [128, 0, 128, 255],
    additive: [255, 0, 255, 255],
    linear: [188, 0, 188, 255],
    oklab: [140, 83, 162, 255],
    screen: [255, 0, 255, 255],
    dominant: [255, 0, 0, 255],
  };
  for (const mode of Object.keys(expected)) {
    const pixels = await h.sampler.mix([off, red, blue], 2, 0, mode);
    assert.deepEqual(Array.from(pixels), Array.from({ length: 4 }, () => expected[mode]).flat(), mode);
    assert.deepEqual(await h.sampler.sample([off, red, blue], 2, 'sum'), [
      [0, 0],
      [0, 0],
    ]);
  }
  assert.equal(h.workers.length, 1);
});

test('actual worker new modes retain offset scaling, fallback colors, dark background and first ties', async (t) => {
  const h = threaded();
  t.onTestFinished(() => h.sampler.dispose());
  const half = source({ shape: 'custom', code: '() => 0', strength: -2, offset: 0.25, color: '#ff0000' });
  const off = source({ enabled: false, shape: 'custom', code: 'invalid syntax' });
  for (const mode of ['linear', 'oklab', 'screen', 'dominant']) {
    const expected = mode === 'screen' ? [72, 12, 19, 255] : [136, 12, 19, 255];
    assert.deepEqual(Array.from((await h.sampler.mix([off, half], 2, 0, mode)).slice(0, 4)), expected);
    assert.deepEqual(
      Array.from(await h.sampler.mix([off], 2, 0, mode)),
      Array.from({ length: 4 }, () => [16, 23, 37, 255]).flat(),
    );
    const fallback = source({ shape: 'custom', code: '() => 1' });
    assert.deepEqual(
      await h.sampler.mix([fallback], 2, 0, mode),
      await h.sampler.mix([fallback], 2, 0, 'weighted'),
    );
    await assert.rejects(
      h.sampler.mix([source({ shape: 'custom', code: '() => 1', offset: Infinity })], 2, 0, mode),
      /test/,
    );
  }
  const red = source({ shape: 'custom', code: '() => 1', color: '#ff0000', strength: -0.8 });
  const blue = source({ id: 'blue', shape: 'custom', code: '() => 1', color: '#0000ff', strength: 0.2 });
  assert.deepEqual(
    Array.from((await h.sampler.mix([red, blue], 2, 0, 'dominant')).slice(0, 4)),
    [207, 5, 7, 255],
  );
  const strongestBlue = { ...blue, strength: -1 };
  assert.deepEqual(
    Array.from((await h.sampler.mix([strongestBlue, { ...red, strength: 1 }], 2, 0, 'dominant')).slice(0, 4)),
    [0, 0, 255, 255],
  );
});

test('raw worker rejects unknown mixing modes before attempting enabled custom compilation', () => {
  const replies = [];
  const context = {
    self: {
      postMessage(message) {
        replies.push(message);
      },
    },
    performance,
  };
  runInNewContext(
    strip(
      read('field.ts') +
        '\n' +
        read('composition.ts') +
        '\n' +
        read('ranges.ts') +
        '\n' +
        read('colors.ts') +
        '\n' +
        read('field-worker.ts'),
    ),
    context,
  );
  const { evaluate, ...s } = source({ shape: 'custom', code: '(() => { while(true) {} })()' });
  context.self.onmessage({ data: { id: 1, kind: 'mix', sources: [s], n: 2, mode: 'unknown' } });
  assert.match(replies[0].error, /mix mode/);
});

const treeModel = runInNewContext(
  strip(read('field.ts') + '\n' + read('composition.ts')) +
    '\n({sourceNode,groupNode,createComposition,sampleComposition,sourceFormulas,advanceComposition})',
);
const treeLeaf = (id, value = 1, overrides = {}) =>
  treeModel.sourceNode(
    source({ id, shape: 'custom', code: `() => ${value}`, evaluate: () => value, ...overrides }),
  );
const treeRoot = (children = [], options = {}) => treeModel.groupNode('root', children, options);

test('tree clients serialize one canonical root with deep immutable metadata and no evaluator access', async (t) => {
  const h = controlled();
  t.onTestFinished(() => h.sampler.dispose());
  for (const kind of ['sample', 'pick', 'mix', 'phase', 'estimate']) {
    const leaf = treeLeaf('leaf', 1, {
      rotation: 0.3,
      orbit: { cx: 0.5, cy: 0.5, rx: 0.2, ry: 0.1, angle: 0.1, phase: 0.2, speed: 1 },
      wander: { cx: 0.5, cy: 0.5, inner: 0, outer: 0.3, rate: 1 },
      motion: { mode: 'orbit', settings: { ...forecastDefaults } },
      domain: { x: 0.3, y: 0.4, size: 0.5, rotation: 0.2 },
    });
    Object.defineProperty(leaf, 'evaluate', {
      get() {
        throw new Error('Must not read evaluator');
      },
    });
    leaf.extraFunction = () => {
      throw new Error('Must not serialize extra functions');
    };
    const group = treeModel.groupNode('group', [leaf], {
      memberMotion: { mode: 'wander', settings: { ...forecastDefaults } },
    });
    const root = treeRoot([group]),
      before = { activity: root.children[0].memberMotion.settings.activity };
    const pending =
      kind === 'sample'
        ? h.sampler.sampleTree(root, 2, 3, 'group')
        : kind === 'pick'
          ? h.sampler.pickTree(root, 0.2, 0.3, 3, 'group')
          : kind === 'mix'
            ? h.sampler.mixTree(root, 2, 3, 'oklab', 'group')
            : kind === 'phase'
              ? h.sampler.phaseTree(root, 2, 3, 'group')
              : h.sampler.estimateTree(root, 3, 42, { mode: 'typical', speed: 2 }, 'group');
    group.memberMotion.settings.activity = 0.9;
    leaf.orbit.phase = 99;
    leaf.wander.outer = 0.9;
    leaf.motion.settings.activity = 0.9;
    leaf.domain.x = 99;
    group.children.length = 0;
    const worker = h.workers[0],
      message = worker.messages.at(-1),
      saved = message.root.children[0].children[0];
    assert.equal('sources' in message, false);
    assert.equal(message.preview, 'group');
    assert.equal(message.t, 3);
    assert.equal('evaluate' in saved, false);
    assert.equal('extraFunction' in saved, false);
    assert.equal(saved.kind, 'source');
    assert.equal(saved.rotation, 0.3);
    assert.equal(saved.orbit.phase, 0.2);
    assert.equal(saved.wander.outer, 0.3);
    assert.equal(saved.domain.x, 0.3);
    assert.equal(saved.motion.settings.activity, forecastDefaults.activity);
    assert.equal(message.root.children[0].memberMotion.settings.activity, before.activity);
    const payload =
      kind === 'sample'
        ? sampleReply(2)
        : kind === 'pick'
          ? { sourceId: null }
          : kind === 'mix'
            ? { pixels: new Uint8ClampedArray(16) }
            : kind === 'phase'
              ? { phase: { angles: new Float32Array(4), weights: new Float32Array(4) } }
              : { estimate: { min: 0, max: 0, snapshots: 100, samples: 96100 } };
    worker.reply({ id: message.id, ...payload });
    await pending;
  }
});

test('tree and legacy requests share stale cancellation, serialization errors, malformed replies and disposal', async (t) => {
  const h = controlled();
  t.onTestFinished(() => h.sampler.dispose());
  const root = treeRoot([treeLeaf('leaf')]);
  const old = h.sampler.sampleTree(root, 2),
    latest = h.sampler.pick([source()], 0.5, 0.5);
  assert.equal(await old, null);
  const worker = h.workers[0],
    oldMessage = worker.messages[0];
  worker.reply({ id: oldMessage.id, ...sampleReply(2, 99), workMs: 99 });
  worker.reply({ id: worker.messages[1].id, sourceId: 'test', workMs: 1 });
  assert.equal(await latest, 'test');
  assert.equal(h.sampler.lastWorkerMs, 1);
  const invalid = treeRoot();
  invalid.children.push(invalid);
  await assert.rejects(h.sampler.sampleTree(invalid, 2), /cycle|tree/);
  const malformed = h.sampler.sampleTree(root, 2),
    rejected = assert.rejects(malformed, /invalid result/);
  worker.reply({ id: worker.messages.at(-1).id, field: new Float64Array(3) });
  await rejected;
  assert.equal(worker.terminated, true);
  const final = h.sampler.mixTree(root, 2);
  h.sampler.dispose();
  assert.equal(await final, null);
  assert.equal(await h.sampler.sampleTree(root, 2), null);
});

test('actual tree worker samples nested reducers and rotated geometry with isolated subtree preview', async (t) => {
  const h = threaded();
  t.onTestFinished(() => h.sampler.dispose());
  const group = treeModel.groupNode('nested', [treeLeaf('three', 3), treeLeaf('one', 1)], {
    method: 'subtract',
    strength: 2,
    offset: 0.5,
  });
  const root = treeRoot([group, treeLeaf('quarter', 0.25)], { strength: 3, offset: 2 });
  assert.deepEqual(await h.sampler.sampleTree(root, 3), filledField(3, 21.75));
  assert.deepEqual(await h.sampler.sampleTree(root, 3, 0, 'nested'), filledField(3, 5));
  assert.deepEqual(await h.sampler.sampleTree(root, 3, 0, 'three'), filledField(3, 3));
  const leaf = treeLeaf('rotated', 0, {
    code: '(x,y,t)=>x+2*y+t',
    evaluate: (x, y, t) => x + 2 * y + t,
    radius: 0.2,
  });
  const rotated = treeRoot([
    treeModel.groupNode('turn', [leaf], { x: 0.6, y: 0.3, size: 0.5, rotation: Math.PI / 2 }),
  ]);
  const actual = await h.sampler.sampleTree(rotated, 3, 0.7);
  assert.deepEqual(actual, plain(treeModel.sampleComposition(rotated, 3, 0.7)));
  assert.ok(actual.every(Array.isArray));
  assert.equal(await h.sampler.pickTree(rotated, 0.7, 0.4, 0.7), 'rotated');
  await assert.rejects(h.sampler.sampleTree(rotated, 3, 0, 'missing'), /preview/);
});

test('actual tree preview preserves ancestor disabling and never compiles disabled descendants', async (t) => {
  const h = threaded(300);
  t.onTestFinished(() => h.sampler.dispose());
  const off = treeModel.groupNode(
    'off',
    [
      treeLeaf('hang', 1, {
        enabled: true,
        code: '(() => { while(true) {} })()',
        radius: 0,
        color: 'invalid',
      }),
    ],
    { enabled: false },
  );
  const root = treeRoot([off, treeLeaf('active', 2)]);
  assert.deepEqual(await h.sampler.sampleTree(root, 2), filledField(2, 2));
  assert.deepEqual(await h.sampler.sampleTree(root, 2, 0, 'hang'), filledField(2, 0));
  assert.equal(await h.sampler.pickTree(root, 0.5, 0.5, 0, 'hang'), null);
  for (const mode of ['weighted', 'additive', 'linear', 'oklab', 'screen', 'dominant']) {
    assert.deepEqual(
      Array.from(await h.sampler.mixTree(root, 2, 0, mode, 'hang')),
      Array.from({ length: 4 }, () => [16, 23, 37, 255]).flat(),
    );
  }
  assert.deepEqual(Array.from((await h.sampler.phaseTree(root, 2, 0, 'hang')).weights), [0, 0, 0, 0]);
  assert.deepEqual(await h.sampler.estimateTree(root, 0, 1, { mode: 'typical', speed: 1 }, 'hang'), {
    min: 0,
    max: 0,
    snapshots: 100,
    samples: 96100,
  });
  assert.equal(h.workers.length, 1);
});

test('actual tree diagnostics keep local caps separate from large ancestor gains and scalar cancellation', async (t) => {
  const h = threaded();
  t.onTestFinished(() => h.sampler.dispose());
  const red = treeLeaf('red', 1, { strength: 600000, color: '#ff0000' }),
    blue = treeLeaf('blue', 1, { strength: -600000, color: '#0000ff' });
  const root = treeRoot([red, blue], { strength: 2 });
  assert.deepEqual(await h.sampler.sampleTree(root, 2), filledField(2, 0));
  const expected = {
    weighted: [128, 0, 128, 255],
    additive: [255, 0, 255, 255],
    linear: [188, 0, 188, 255],
    oklab: [140, 83, 162, 255],
    screen: [255, 0, 255, 255],
    dominant: [255, 0, 0, 255],
  };
  for (const mode of Object.keys(expected)) {
    assert.deepEqual(
      Array.from((await h.sampler.mixTree(root, 2, 0, mode)).slice(0, 4)),
      expected[mode],
      mode,
    );
  }
  assert.equal(await h.sampler.pickTree(root, 0.5, 0.5), 'red');
  const huge = treeRoot([treeModel.groupNode('huge', [red, blue], { strength: 1e300 })], { strength: 1e300 });
  assert.deepEqual(await h.sampler.sampleTree(huge, 2), filledField(2, 0));
  assert.deepEqual(
    Array.from((await h.sampler.mixTree(huge, 2, 0, 'weighted')).slice(0, 4)),
    [128, 0, 128, 255],
  );
  assert.equal(await h.sampler.pickTree(huge, 0.5, 0.5), 'red');
  const bad = treeRoot([treeLeaf('bad', 1, { strength: 1e6, offset: 1 })], { strength: 0 });
  await assert.rejects(h.sampler.mixTree(bad, 2), /bad.*Contribution/);
});

test('actual tree phase honors rotated geometry and ancestor sign without compiling unsupported custom leaves', async (t) => {
  const h = threaded();
  t.onTestFinished(() => h.sampler.dispose());
  const wave = treeModel.sourceNode(source({ id: 'wave', shape: 'wave', rotation: 0.2, offset: -0.5 }));
  const root = treeRoot([
    treeModel.groupNode('turn', [wave], { rotation: Math.PI / 2, strength: -2, offset: 100 }),
    treeLeaf('unsupported', 1, { code: '(() => { while(true) {} })()' }),
  ]);
  const phase = await h.sampler.phaseTree(root, 3, 0.7),
    preview = await h.sampler.phaseTree(root, 3, 0.7, 'wave');
  assert.deepEqual(Array.from(phase.weights), Array(9).fill(1));
  for (let i = 0; i < 9; i++) {
    assert.ok(
      Math.abs(
        Math.atan2(
          Math.sin(phase.angles[i] - preview.angles[i] - Math.PI),
          Math.cos(phase.angles[i] - preview.angles[i] - Math.PI),
        ),
      ) < 1e-6,
    );
  }
  const native = treeModel.sourceNode(source({ id: 'w', shape: 'wave', strength: 2, offset: -0.5 }));
  const cancel = treeLeaf('cancel', 1, {
    strength: -2,
    offset: -0.5,
    code: '(x,y,t)=>.5+.5*Math.sin(6*x-t)',
  });
  const huge = treeRoot([treeModel.groupNode('huge', [native, cancel], { strength: 1e300 })], {
    strength: -1e300,
  });
  assert.deepEqual(await h.sampler.sampleTree(huge, 3, 0.7), filledField(3, -0));
  assert.deepEqual(Array.from((await h.sampler.phaseTree(huge, 3, 0.7)).weights), Array(9).fill(1));
});

test('actual tree full validation remains explicit before isolated preview and enabled failures keep watchdog recovery', async (t) => {
  const h = threaded(200);
  t.onTestFinished(() => h.sampler.dispose());
  const root = treeRoot([treeLeaf('chosen', 1), treeLeaf('bad', 1, { code: '()=>NaN' })]);
  assert.deepEqual(await h.sampler.sampleTree(root, 2, 0, 'chosen'), filledField(2, 1));
  await assert.rejects(h.sampler.sampleTree(root, 2), /bad/);
  const hanging = treeRoot([treeLeaf('hang', 1, { code: '(() => { while(true) {} })()' })]);
  const old = h.sampler.sampleTree(hanging, 2),
    latest = h.sampler.sampleTree(treeRoot([treeLeaf('ok', 2)]), 2);
  assert.equal(await old, null);
  assert.deepEqual(await latest, filledField(2, 2));
  assert.equal(h.workers[0].terminated, true);
});

test('actual tree estimates preserve default stress, typical function clock and packed-buffer detachment', async (t) => {
  const h = threaded();
  t.onTestFinished(() => h.sampler.dispose());
  const root = treeRoot([treeLeaf('clock', 0, { code: '(x,y,t)=>t', evaluate: (_x, _y, t) => t })]);
  const estimate = await h.sampler.estimateTree(root, 2, 1, { mode: 'typical', speed: 2 });
  assert.ok(Math.abs(estimate.min - 4) < 1e-12);
  assert.ok(Math.abs(estimate.max - 40) < 1e-12);
  assert.equal(estimate.snapshots, 100);
  assert.equal(estimate.samples, 96100);
  assert.deepEqual(await h.sampler.estimateTree(root, 2), { min: 2, max: 2, snapshots: 100, samples: 96100 });
  const inspect = () =>
    new Promise((resolve) => {
      const thread = h.workers[0].thread;
      const listener = (m) => {
        if (m.transferReport) {
          thread.off('message', listener);
          resolve(m.transferReport);
        }
      };
      thread.on('message', listener);
      thread.postMessage({ inspectTransfers: true });
    });
  await h.sampler.sampleTree(root, 3, 2);
  assert.deepEqual(await inspect(), [0]);
  await h.sampler.mixTree(root, 3, 0, 'linear');
  assert.deepEqual(await inspect(), [0]);
  const wave = treeRoot([treeModel.sourceNode(source({ id: 'wave', shape: 'wave' }))]);
  await h.sampler.phaseTree(wave, 3);
  assert.deepEqual(await inspect(), [0, 0]);
});
