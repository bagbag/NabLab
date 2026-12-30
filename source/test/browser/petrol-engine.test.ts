// The petrol engine's bench: it starts, its levers change what it reads, and it sounds, though nothing is heard in a test.
import { afterEach, expect, test, vi } from 'vite-plus/test';
import { page, userEvent } from 'vite-plus/test/browser';

import { initialMainRecipe } from '../../app/main-controller';
import { mountMainExplorer } from '../../app/main-explorer';
import { applied } from '../fixtures/frame-pump';
import { browserScreenshotPath } from './browser-artifact-path';

let mounted: ReturnType<typeof mountMainExplorer> | undefined;
const host = document.createElement('div');
afterEach(() => {
  mounted?.dispose();
  host.remove();
  localStorage.removeItem('nablab:sound');
  vi.restoreAllMocks();
});

test('the engine starts and idles, and the throttle and the spark change what the bench reads', async () => {
  // Nothing leaves the page: what the engine gives is read before the volume.
  localStorage.setItem('nablab:sound', '{"on":true,"volume":0}');
  let ear: AnalyserNode | undefined;
  const connect = AudioNode.prototype.connect as (this: AudioNode, to: AudioNode) => AudioNode;
  vi.spyOn(AudioNode.prototype, 'connect').mockImplementation(function (this: AudioNode, to: AudioNode) {
    if (this instanceof AudioWorkletNode) {
      ear = new AnalyserNode(this.context, { fftSize: 8192 });
      connect.call(this, ear);
    }
    return connect.call(this, to);
  } as typeof AudioNode.prototype.connect);
  const loud = () => {
    const wave = new Float32Array(8192);
    ear?.getFloatTimeDomainData(wave);
    return Math.max(...wave.map(Math.abs));
  };

  await page.viewport(1440, 900);
  document.body.append(host);
  mounted = mountMainExplorer(host, initialMainRecipe('petrol-engine'));
  const { controller } = mounted;
  await controller.ready;
  await applied(controller);
  const value = (name: string) => host.querySelector(`[data-petrol="${name}"]`)?.textContent ?? '',
    gauge = (name: string) =>
      Number(
        host
          .querySelector(`.petrol-gauges [aria-label^="${name} "]`)
          ?.getAttribute('aria-label')
          ?.split(' ')[1]
          ?.replace('−', '-'),
      ),
    button = (name: string) =>
      [...host.querySelectorAll('.petrol-controls button')].find((one) => one.textContent === name)!,
    lever = (name: string) => host.querySelector<HTMLElement>(`[role="slider"][aria-label="${name}"]`)!,
    push = async (name: string, key: 'ArrowUp' | 'ArrowDown', times: number) => {
      lever(name).focus();
      for (let k = 0; k < times; k++) {
        await userEvent.keyboard(`{${key}}`);
        await applied(controller);
      }
    },
    shot = (name: string) => page.screenshot({ path: browserScreenshotPath(`petrol/${name}.png`) });

  await expect.poll(() => host.querySelector('.petrol-instruments')).not.toBeNull();
  await shot('standing-1440');
  await userEvent.click(button('Start'));
  await expect.poll(() => gauge('Speed'), { timeout: 30_000 }).toBeGreaterThan(700);
  await expect.poll(loud, { timeout: 10_000 }).toBeGreaterThan(0.01);
  await new Promise((resolve) => setTimeout(resolve, 3000));
  const idle = { rpm: gauge('Speed'), torque: gauge('Torque') };
  console.log('idle', idle, value('exhaust'), value('peak'));
  await shot('idle-1440');

  await push('Throttle', 'ArrowUp', 12);
  await expect.poll(() => gauge('Speed'), { timeout: 30_000 }).toBeGreaterThan(2500);
  await new Promise((resolve) => setTimeout(resolve, 4000));
  const open = { rpm: gauge('Speed'), torque: gauge('Torque'), power: gauge('Power') };
  console.log('open', open, value('exhaust'), value('peak'), value('Knock'), value('efficiency'));
  await shot('open-1440');

  // By hand and much too early: it knocks, and the piston suffers.
  await push('Ignition', 'ArrowUp', 8);
  await expect.poll(() => value('Knock'), { timeout: 30_000 }).not.toBe('none');
  await new Promise((resolve) => setTimeout(resolve, 3000));
  console.log(
    'early',
    gauge('Speed'),
    gauge('Torque'),
    lever('Ignition').ariaValueText,
    value('Knock'),
    value('Piston'),
  );
  await shot('knock-1440');
  await page.viewport(2560, 1440);
  await new Promise((resolve) => setTimeout(resolve, 2000));
  await shot('knock-2560');

  await userEvent.click(button('Stop'));
  await expect.poll(() => gauge('Speed'), { timeout: 30_000 }).toBe(0);
});
