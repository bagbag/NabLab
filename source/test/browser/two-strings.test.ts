// Two strings swing under a hand, are heard as they swing, and fall silent when the sound or the scene is left.
import { afterEach, expect, test, vi } from 'vite-plus/test';
import { userEvent } from 'vite-plus/test/browser';

import { initialMainRecipe } from '../../app/main-controller';
import { mountMainExplorer } from '../../app/main-explorer';
import { stringsSite } from '../../model/strings-scene';
import { applied } from '../fixtures/frame-pump';

let mounted: ReturnType<typeof mountMainExplorer> | undefined;
const host = document.createElement('div');
afterEach(() => {
  mounted?.dispose();
  host.remove();
  localStorage.removeItem('nablab:sound');
  vi.restoreAllMocks();
});

const seconds = (count: number) => new Promise((resolve) => setTimeout(resolve, 1000 * count));

test('a pulled string sounds and wakes the other; muted it swings on in silence; another scene ends it', async () => {
  // Nothing leaves the page: what the strings give is read before the volume.
  localStorage.setItem('nablab:sound', '{"on":true,"volume":0}');
  let ear: AnalyserNode | undefined,
    said = 0,
    last: unknown;
  const connect = AudioNode.prototype.connect as (this: AudioNode, to: AudioNode) => AudioNode;
  vi.spyOn(AudioNode.prototype, 'connect').mockImplementation(function (this: AudioNode, to: AudioNode) {
    if (this instanceof AudioWorkletNode) {
      ear = new AnalyserNode(this.context, { fftSize: 8192 });
      connect.call(this, ear);
      const { port } = this,
        post = port.postMessage.bind(port);
      port.postMessage = (message: unknown) => {
        said++;
        last = message;
        post(message);
      };
    }
    return connect.call(this, to);
  } as typeof AudioNode.prototype.connect);
  const loud = () => {
    const wave = new Float32Array(8192);
    ear?.getFloatTimeDomainData(wave);
    return Math.max(...wave.map(Math.abs));
  };

  document.body.append(host);
  mounted = mountMainExplorer(host, initialMainRecipe('two-strings'));
  const { controller } = mounted,
    swings = () => controller.presentedScene(0)!.submitted.strings!.swings,
    hold = (x: number, y: number, holds: boolean) =>
      controller.holdBall(
        'two-strings-grid',
        [0.5 + x / stringsSite.width, 0.5 - y / stringsSite.width],
        holds,
      ),
    pull = async () => {
      hold(0.1, stringsSite.y[0] - 0.03, true);
      await seconds(0.2);
      hold(0, 0, false);
    },
    sound = () => userEvent.click(host.querySelector('.explorer-sound button')!);
  await controller.ready;
  await applied(controller);
  await expect.poll(() => controller.hearing?.strings, { timeout: 20_000 }).toBeDefined();
  expect(swings()).toEqual([0, 0]);

  // Before a first press the page may not sound, but the strings swing.
  await pull();
  await expect.poll(() => swings()[0]).toBeGreaterThan(5e-4);
  expect(ear).toBeUndefined();

  await sound();
  await expect.poll(() => ear).toBeDefined();
  await pull();
  await expect.poll(loud).toBeGreaterThan(0.02);
  await expect.poll(() => swings()[1]).toBeGreaterThan(1e-4);

  await sound();
  await seconds(0.4);
  expect(loud()).toBe(0);
  await pull();
  await expect.poll(() => swings()[0]).toBeGreaterThan(5e-4);
  expect(loud()).toBe(0);

  await sound();
  await expect.poll(loud).toBeGreaterThan(0.001);
  controller.handle({ kind: 'scene', id: 'cyclotron' });
  await expect.poll(() => last, { timeout: 20_000 }).toEqual({ ends: true });
  const before = said;
  await seconds(0.5);
  expect(said).toBe(before);
  expect(loud()).toBe(0);
});
