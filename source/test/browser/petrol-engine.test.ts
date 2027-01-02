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

/** The bench's desk as a hand and an eye have it. */
function desk(controller: ReturnType<typeof mountMainExplorer>['controller']) {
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
      [...host.querySelectorAll('.petrol-panel button')].find((one) => one.textContent === name)!,
    lever = (name: string) => host.querySelector<HTMLElement>(`[role="slider"][aria-label="${name}"]`)!,
    push = async (name: string, key: 'ArrowUp' | 'ArrowDown', times: number) => {
      lever(name).focus();
      for (let k = 0; k < times; k++) {
        await userEvent.keyboard(`{${key}}`);
        await applied(controller);
      }
    },
    shot = (name: string) => page.screenshot({ path: browserScreenshotPath(`petrol/${name}.png`) });
  return { value, gauge, button, lever, push, shot };
}
/** Both panels hold all that is theirs at every size, and cover neither each other nor the page's own. */
async function fits(what: string) {
  for (const [wide, high] of [
    [1280, 720],
    [1440, 900],
    [2560, 1440],
  ] as const) {
    await page.viewport(wide, high);
    await new Promise((resolve) => setTimeout(resolve, 300));
    const panels = [...host.querySelectorAll<HTMLElement>('.petrol-panel')];
    expect(panels.length).toBe(2);
    for (const panel of panels) {
      const box = panel.getBoundingClientRect(),
        at = `${what} ${wide}×${high}`;
      expect(panel.scrollHeight - panel.clientHeight, at).toBeLessThanOrEqual(1);
      // Nothing sticks out sideways.
      for (const part of panel.querySelectorAll<HTMLElement>(
        'button, input, select, output, td, th, p, span',
      )) {
        const { left, right, width } = part.getBoundingClientRect();
        if (!width) {
          continue;
        }
        expect(left, `${at}: ${part.textContent}`).toBeGreaterThanOrEqual(box.left - 1);
        expect(right, `${at}: ${part.textContent}`).toBeLessThanOrEqual(box.right + 1);
      }
      for (const bar of [
        ...panels.filter((one) => one !== panel),
        ...host.querySelectorAll(
          '.explorer-transport, .explorer-playback, .explorer-rail, .explorer-toolbar',
        ),
      ]) {
        const other = bar.getBoundingClientRect();
        expect(
          other.left >= box.right ||
            other.right <= box.left ||
            other.top >= box.bottom ||
            other.bottom <= box.top,
          `${at}: ${panel.className} under ${bar.className}`,
        ).toBe(true);
      }
    }
    if (wide === 1280) {
      await page.screenshot({
        path: browserScreenshotPath(`petrol/fits-${what.replaceAll(' ', '-')}-1280.png`),
      });
    }
  }
  await page.viewport(1440, 900);
}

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
  const { value, gauge, button, push, shot } = desk(controller);

  await expect.poll(() => host.querySelector('.petrol-instruments')).not.toBeNull();
  await shot('standing-1440');
  await userEvent.click(button('Start'));
  await expect.poll(() => gauge('Speed'), { timeout: 30_000 }).toBeGreaterThan(700);
  await expect.poll(loud, { timeout: 10_000 }).toBeGreaterThan(0.01);
  await new Promise((resolve) => setTimeout(resolve, 3000));
  await shot('idle-1440');

  await push('Throttle', 'ArrowUp', 12);
  await expect.poll(() => gauge('Speed'), { timeout: 30_000 }).toBeGreaterThan(2500);
  await new Promise((resolve) => setTimeout(resolve, 4000));
  await shot('open-1440');

  // By hand and much too early: it knocks, and the piston suffers.
  await push('Ignition', 'ArrowUp', 8);
  await expect.poll(() => value('Knock'), { timeout: 30_000 }).not.toBe('none');
  await new Promise((resolve) => setTimeout(resolve, 3000));
  await shot('knock-1440');
  await page.viewport(2560, 1440);
  await new Promise((resolve) => setTimeout(resolve, 2000));
  await shot('knock-2560');

  await userEvent.click(button('Stop'));
  await expect.poll(() => gauge('Speed'), { timeout: 30_000 }).toBe(0);
});

test(
  'the same bench takes the diesel: fuel, a cold start that needs the glow plug, and back to petrol',
  { timeout: 240_000 },
  async () => {
    await page.viewport(1440, 900);
    document.body.append(host);
    mounted = mountMainExplorer(host, initialMainRecipe('petrol-engine'));
    const { controller } = mounted;
    await controller.ready;
    await applied(controller);
    const { value, gauge, button, push, shot } = desk(controller),
      press = async (name: string) => {
        await userEvent.click(button(name));
        await applied(controller);
      },
      choose = async (task: string) => {
        await userEvent.selectOptions(host.querySelector('[aria-label="Task"]')!, task);
        await applied(controller);
      },
      wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
    await expect.poll(() => host.querySelector('.petrol-instruments')).not.toBeNull();
    await fits('petrol free');
    await press('holds speed');
    await fits('petrol held');
    await press('free');

    await press('diesel');
    expect(gauge('Speed')).toBe(0);
    await shot('diesel-standing-1440');
    await push('Fuel', 'ArrowDown', 18);
    await press('Start');
    await expect.poll(() => gauge('Speed'), { timeout: 30_000 }).toBeGreaterThan(600);
    await wait(12_000);
    expect(gauge('Speed')).toBeLessThan(1300);
    await shot('diesel-idle-1440');
    await push('Fuel', 'ArrowUp', 24);
    await expect.poll(() => gauge('Speed'), { timeout: 30_000 }).toBeGreaterThan(2000);
    await wait(5000);
    await expect.poll(() => gauge('Torque')).toBeGreaterThan(18);
    await shot('diesel-load-1440');
    await fits('diesel free');
    await page.viewport(2560, 1440);
    await wait(2000);
    await shot('diesel-load-2560');
    await page.viewport(1440, 900);
    await press('holds speed');
    await fits('diesel held');
    await press('free');
    await press('Stop');
    await expect.poll(() => gauge('Speed'), { timeout: 30_000 }).toBe(0);

    // The cold start: without the glow plug it does not catch, with it it runs, and the task counts.
    await choose('1');
    await press('Start');
    await expect.poll(() => value('task'), { timeout: 30_000 }).toContain('No start');
    await shot('diesel-cold-1440');
    await fits('diesel no start');
    await press('glow plug');
    await press('Start');
    await expect.poll(() => value('task'), { timeout: 30_000 }).toContain('It caught');
    await shot('diesel-cold-glow-1440');
    // Once the fire has warmed it, the desk says that the plug can go off, also while the governor idles it.
    await expect
      .poll(() => host.querySelector('.petrol-says')?.textContent, { timeout: 30_000 })
      .toContain('glow plug can go off');
    await press('Stop');

    await choose('2');
    await press('Start');
    await expect.poll(() => value('task'), { timeout: 30_000 }).toContain('Measured');
    await shot('diesel-torque-1440');
    await fits('diesel task');

    await press('injector');
    expect(gauge('Speed')).toBe(0);
    expect(host.querySelector('[role="slider"][aria-label="Throttle"]')).not.toBeNull();
    await press('Start');
    await expect.poll(() => gauge('Speed'), { timeout: 30_000 }).toBeGreaterThan(700);
    await wait(2000);
    await shot('diesel-back-to-petrol-1440');

    // A settled run is kept, and stays beside what the big engine then does.
    const tasks = () =>
      [...host.querySelectorAll('[aria-label="Task"] option')].map((one) => one.textContent);
    await expect
      .poll(() => button('Keep as before').hasAttribute('disabled'), { timeout: 60_000 })
      .toBe(false);
    await press('Keep as before');
    await press('big 9.1 l');
    expect(tasks()).toContain('Task: Slowest idle');
    expect(tasks()).not.toContain('Task: Idle under load');
    expect(button('Forget')).toBeDefined();
    await press('Start');
    await expect.poll(() => gauge('Speed'), { timeout: 30_000 }).toBeGreaterThan(70);
    await fits('big kept');
    await choose('5');
    await fits('big task');
    await press('diesel');
    await fits('big diesel');
  },
);

test(
  'the dyno pull: one button starts the engine and draws torque and power, and the next stands before it',
  { timeout: 180_000 },
  async () => {
    await page.viewport(1440, 900);
    document.body.append(host);
    mounted = mountMainExplorer(host, initialMainRecipe('petrol-engine'));
    const { controller } = mounted;
    await controller.ready;
    await applied(controller);
    const { value, button, lever, shot } = desk(controller),
      press = async (name: string) => {
        await userEvent.click(button(name));
        await applied(controller);
      },
      lines = () => host.querySelectorAll('.petrol-pull .petrol-line').length;
    await expect.poll(() => host.querySelector('.petrol-instruments')).not.toBeNull();
    await press('Dyno pull');
    await expect.poll(lines, { timeout: 30_000 }).toBe(2);
    expect(lever('Throttle').getAttribute('aria-valuetext')).toBe('100 %');
    await expect.poll(() => button('Dyno pull'), { timeout: 60_000 }).toBeDefined();
    expect(lever('Throttle').getAttribute('aria-valuetext')).toBe('0 %');
    expect(Number.parseFloat(value('pulled-power'))).toBeGreaterThan(9);
    // Another boost keeps the curve to compare with.
    await press('turbo');
    expect(lines()).toBe(2);
    await press('Dyno pull');
    await expect.poll(lines, { timeout: 30_000 }).toBe(4);
    await shot('pull-1440');
    await fits('pull');
    await press('big 9.1 l');
    await expect.poll(lines).toBe(0);
    await press('pressure');
    expect(host.querySelectorAll('.petrol-curve').length).toBe(2);
  },
);

test('fuelled by a carburettor it starts with the choke and reads the mixture it makes', async () => {
  await page.viewport(1440, 900);
  document.body.append(host);
  mounted = mountMainExplorer(host, initialMainRecipe('petrol-engine'));
  const { controller } = mounted;
  await controller.ready;
  await applied(controller);
  const { value, gauge, button, lever, push, shot } = desk(controller),
    press = async (name: string) => {
      await userEvent.click(button(name));
      await applied(controller);
    };
  await expect.poll(() => host.querySelector('.petrol-instruments')).not.toBeNull();
  // Direct injection brings two sliders of its own.
  await press('direct');
  expect(host.querySelector('.petrol-controls')!.textContent).toContain('280° early');
  await fits('direct');
  // The boost's rows are the most that the desk holds; the line under them says what the model knows.
  await press('turbo');
  await fits('direct turbo');
  // One's own turbo: the ready-made ones set its sizes, and the exhaust's group stands in the same place.
  const group = (name: string) => host.querySelector(`.petrol-controls [aria-label="${name}"]`)?.textContent;
  expect(group('Turbo')).toContain('32 mm');
  await press('huge');
  await expect.poll(() => group('Turbo')).toContain('48 mm');
  await press('to air');
  await press('gate pipe');
  await shot('turbo-huge-1440');
  await press('Exhaust');
  expect(group('Turbo')).toBeUndefined();
  expect(group('Exhaust')).toContain('Silencer');
  await fits('turbo exhaust');
  await press('Turbo');
  await press('Start');
  await expect
    .poll(() => host.querySelector('[data-petrol="boost"]')?.textContent)
    .toContain('the lever is shut');
  expect(value('boost-bar')).not.toBe('');
  await press('Stop');
  await press('carburettor');
  expect(button('turbo')).toBeUndefined();
  expect(host.querySelector('[data-petrol="boost"]')).toBeNull();
  await expect.poll(() => host.querySelector('.petrol-says')?.textContent).toContain('shut the choke');
  const choke = [...host.querySelectorAll('.petrol-slider')].find((one) =>
    one.textContent!.startsWith('Choke'),
  )!;
  await userEvent.fill(choke.querySelector('input')!, '0.75');
  await applied(controller);
  await press('Start');
  await expect.poll(() => gauge('Speed'), { timeout: 30_000 }).toBeGreaterThan(700);
  await expect.poll(() => lever('Mixture').getAttribute('aria-valuetext')).toMatch(/rich|lean|exact/);
  expect(value('Bowl')).toContain('%');
  await shot('carburettor-1440');
  await fits('carburettor free');

  // Opening the throttle works the pump, and past the idle screw the screw says that it does nothing.
  await push('Throttle', 'ArrowUp', 4);
  await expect.poll(() => host.querySelector('.petrol-squirt')?.textContent).toBe('squirts');
  expect(
    [...host.querySelectorAll('.petrol-slider')].find((one) => one.textContent!.startsWith('Idle screw'))!
      .textContent,
  ).toContain('no effect');
});

test('the two-stroke: the blowlamp heats the bulb, the hand starts it, and the desk holds it all', async () => {
  await page.viewport(1440, 900);
  document.body.append(host);
  mounted = mountMainExplorer(host, initialMainRecipe('petrol-engine'));
  const { controller } = mounted;
  await controller.ready;
  await applied(controller);
  const { value, gauge, button, shot } = desk(controller),
    press = async (name: string) => {
      await userEvent.click(button(name));
      await applied(controller);
    },
    bulb = () => Number(/\d+/.exec(value('bulb'))?.[0]);
  await expect.poll(() => host.querySelector('.petrol-instruments')).not.toBeNull();
  await press('hot bulb 10.3 l');
  await press('light it');
  // Into the range that the desk names for a start.
  await expect.poll(bulb, { timeout: 60_000 }).toBeGreaterThan(435);
  await press('Start');
  await expect.poll(() => gauge('Speed'), { timeout: 30_000 }).toBeGreaterThan(300);
  await expect.poll(() => value('turns')).toBe('fwd');
  // The lamp goes out once it runs, as the desk says.
  await press('burning');
  await shot('two-stroke-1440');
  await fits('two-stroke');
});

// Its picture needs more pipelines than the pistons' and they compile while the desk is already there.
test('the Wankel: it starts, idles on its rotor, shows three chambers and the desk holds it all', async () => {
  await page.viewport(1440, 900);
  document.body.append(host);
  mounted = mountMainExplorer(host, initialMainRecipe('petrol-engine'));
  const { controller } = mounted;
  await controller.ready;
  await applied(controller);
  const { gauge, value, button, shot } = desk(controller),
    press = async (name: string) => {
      await userEvent.click(button(name));
      await applied(controller);
    };
  await expect.poll(() => host.querySelector('.petrol-instruments')).not.toBeNull();
  await press('Wankel 0.5 l');
  await press('Start');
  await expect.poll(() => gauge('Speed'), { timeout: 30_000 }).toBeGreaterThan(700);
  // It has no piston to mend, and of the tasks only the power to beat.
  expect(host.querySelector('.petrol-health')).toBeNull();
  expect([...host.querySelectorAll('[aria-label="Task"] option')].map((one) => one.textContent)).toEqual([
    'Free run',
    'Task: Beat 60 kW',
  ]);
  // The other two chambers' pressures stand beside the shown one's.
  await expect
    .poll(() => host.querySelectorAll('.petrol-line[data-other]').length, { timeout: 30_000 })
    .toBe(2);
  await shot('wankel-1440');
  await fits('wankel');
  // It takes a turbo, which one can look at, and no belt; without it again it is as it was.
  expect(button('belt')).toBeUndefined();
  await press('turbo');
  await press('Start');
  await expect.poll(() => value('boost-bar'), { timeout: 30_000 }).not.toBe('');
  expect(host.querySelector('[aria-label="Look at"]')!.textContent).toContain('turbo');
  await shot('wankel-turbo-1440');
  await fits('wankel turbo');
  await press('small 0.5 l');
  expect(button('belt')).toBeDefined();
  await press('Wankel 0.5 l');
  await expect.poll(() => host.querySelector('[aria-label="Look at"]')!.textContent).not.toContain('turbo');
});
