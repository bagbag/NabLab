import { afterEach, expect, test } from 'vite-plus/test';

let frame: HTMLIFrameElement | undefined;

afterEach(() => {
  frame?.remove();
  frame = undefined;
});

async function openExplorer() {
  frame = document.createElement('iframe');
  frame.style.cssText = 'width:1200px;height:800px;border:0';
  const loaded = new Promise<void>((resolve) =>
    frame!.addEventListener('load', () => resolve(), { once: true }),
  );
  frame.src = '/index.html';
  document.body.append(frame);
  await loaded;
  const app = frame.contentDocument!;
  const element = <T extends HTMLElement>(id: string) => {
    const result = app.getElementById(id);
    if (!result) {
      throw new Error(`Missing explorer control: ${id}`);
    }
    return result as T;
  };
  await expect.poll(() => element('performance').textContent).toContain('compute');
  element('play').click();
  await expect.poll(() => element('play').textContent).toBe('Play');
  const select = (id: string, value: string) => {
    element<HTMLSelectElement>(id).value = value;
    element(id).dispatchEvent(new Event('change', { bubbles: true }));
  };
  return { element, select };
}

test('the packaged explorer retains painted inspection across mode changes', async () => {
  const { element, select } = await openExplorer();
  select('experiment', 'painted');
  await expect.poll(() => element('paintPanel').hidden).toBe(false);
  select('preset', 'saddle');
  element('inspect').click();
  await expect.poll(() => element('inspection').textContent).toContain('case 5');
  expect(element<HTMLCanvasElement>('cellCanvas').width).toBeGreaterThan(0);
  expect(element('cellCanvas').hidden).toBe(false);
  select('experiment', 'living');
  await expect.poll(() => element('paintPanel').hidden).toBe(true);
  select('experiment', 'painted');
  await expect.poll(() => element('inspection').textContent).toContain('case 5');
  expect(element<HTMLSelectElement>('preset').value).toBe('saddle');
});

test('linked views retain the selected scene through pause and a single step', async () => {
  const { element, select } = await openExplorer();
  select('scenePreset', 'ring');
  await expect.poll(() => element('sceneDescription').textContent).toContain('annular');
  if (element('play').textContent === 'Pause') {
    element('play').click();
  }
  await expect.poll(() => element<HTMLButtonElement>('step').disabled).toBe(false);
  element<HTMLInputElement>('compare').click();
  await expect.poll(() => element('comparisonWrap').hidden).toBe(false);
  expect(element<HTMLCanvasElement>('comparisonCanvas').width).toBeGreaterThan(0);
  element('step').click();
  expect(element<HTMLSelectElement>('scenePreset').value).toBe('ring');
  expect(element('play').textContent).toBe('Play');
  element('restart').click();
  await expect.poll(() => element<HTMLSelectElement>('scenePreset').value).toBe('ring');
  expect(element('sceneError').hidden).toBe(true);
});
