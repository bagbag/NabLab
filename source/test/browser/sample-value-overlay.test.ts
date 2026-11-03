import { h, render } from 'preact';
import { afterEach, expect, test, vi } from 'vite-plus/test';

import { SampleValueOverlay, type SampleValueOverlayProps } from '../../app/sample-value-overlay';

let host: HTMLDivElement | undefined;
afterEach(() => {
  if (host) {
    render(null, host);
    host.remove();
    host = undefined;
  }
  vi.restoreAllMocks();
});

function mount(props: SampleValueOverlayProps) {
  host = document.createElement('div');
  host.style.cssText = `position:relative;width:${props.cssWidth}px;height:${props.cssHeight}px`;
  document.body.append(host);
  render(h(SampleValueOverlay, props), host);
  const canvas = host.querySelector('canvas')!;
  const stageCanvas = document.createElement('canvas');
  stageCanvas.width = 73;
  stageCanvas.height = 51;
  stageCanvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%';
  host.prepend(stageCanvas);
  return {
    canvas,
    stageCanvas,
    update(next: SampleValueOverlayProps) {
      host!.style.width = `${next.cssWidth}px`;
      host!.style.height = `${next.cssHeight}px`;
      render(h(SampleValueOverlay, next), host!);
    },
  };
}

function captureText() {
  const calls: {
    text: string;
    x: number;
    y: number;
    font: string;
    align: CanvasTextAlign;
    baseline: CanvasTextBaseline;
    transform: DOMMatrix;
  }[] = [];
  const fillText = CanvasRenderingContext2D.prototype.fillText;
  vi.spyOn(CanvasRenderingContext2D.prototype, 'fillText').mockImplementation(function (
    this: CanvasRenderingContext2D,
    ...args: Parameters<CanvasRenderingContext2D['fillText']>
  ) {
    calls.push({
      text: args[0],
      x: args[1],
      y: args[2],
      font: this.font,
      align: this.textAlign,
      baseline: this.textBaseline,
      transform: this.getTransform(),
    });
    Reflect.apply(fillText, this, args);
  });
  return calls;
}

test('formats finite negative and tiny samples, skips unavailable values, and redraws changed props', async () => {
  const calls = captureText();
  const props: SampleValueOverlayProps = {
    cssWidth: 240,
    cssHeight: 160,
    dpr: 1,
    labels: [
      { x: 40, y: 30, value: -0.123456789 },
      { x: 80, y: 30, value: -0.00001 },
      { x: 120, y: 30, value: 0.00001 },
      { x: 160, y: 30, value: 0 },
      { x: 40, y: 60, value: NaN },
      { x: 80, y: 60, value: Infinity },
      { x: 120, y: 60, value: -Infinity },
      { x: 160, y: 60, value: undefined as unknown as number },
    ],
  };
  const { canvas, update } = mount(props);
  await expect.poll(() => calls.length).toBe(4);
  expect(calls.map(({ text, x, y }) => [text, x, y])).toEqual([
    ['-0.12', 40, 30],
    ['0.00', 80, 30],
    ['0.00', 120, 30],
    ['0.00', 160, 30],
  ]);
  calls.length = 0;
  update({ ...props, labels: [{ x: 75.25, y: 42.5, value: 1.23456789 }] });
  await expect.poll(() => calls.length).toBe(1);
  expect(calls[0]).toMatchObject({ text: '1.23', x: 75.25, y: 42.5 });
  expect(host!.querySelectorAll('canvas')).toHaveLength(2);
  expect(host!.lastElementChild).toBe(canvas);
});

test('DPR and size updates keep a 12 CSS pixel font and exact CSS coordinates after backing-size rounding', async () => {
  const calls = captureText();
  const transforms = vi.spyOn(CanvasRenderingContext2D.prototype, 'setTransform');
  const props: SampleValueOverlayProps = {
    cssWidth: 240,
    cssHeight: 160,
    dpr: 2,
    labels: [{ x: 80, y: 40, value: 1 }],
  };
  const { canvas, update } = mount(props);
  await expect.poll(() => calls.length).toBe(1);
  expect(canvas.width).toBe(480);
  expect(canvas.height).toBe(320);
  expect(calls[0]).toMatchObject({
    font: '12px system-ui',
    align: 'center',
    baseline: 'middle',
    x: 80,
    y: 40,
  });
  expect(calls[0].transform.a).toBe(2);
  expect(calls[0].transform.d).toBe(2);
  calls.length = 0;
  update({ cssWidth: 101.25, cssHeight: 65.5, dpr: 1.5, labels: [{ x: 20.25, y: 30.5, value: 2 }] });
  await expect.poll(() => calls.length).toBe(1);
  expect(canvas.width).toBe(152);
  expect(canvas.height).toBe(98);
  const bounds = canvas.getBoundingClientRect();
  expect(bounds.width).toBe(101.25);
  expect(bounds.height).toBe(65.5);
  expect(calls[0]).toMatchObject({ font: '12px system-ui', x: 20.25, y: 30.5 });
  expect(transforms).toHaveBeenLastCalledWith(152 / 101.25, 0, 0, 98 / 65.5, 0, 0);
  // Native canvases can store the requested matrix at Float32 precision.
  expect((calls[0].transform.a * bounds.width) / canvas.width).toBeCloseTo(1, 6);
  expect((calls[0].transform.d * bounds.height) / canvas.height).toBeCloseTo(1, 6);
});

test('edge labels stay centered at the absolute anchors and clip instead of being moved inward', async () => {
  const calls = captureText();
  const { canvas } = mount({
    cssWidth: 240,
    cssHeight: 160,
    dpr: 2,
    labels: [
      { x: 0, y: 0, value: -1.23 },
      { x: 240, y: 160, value: 4.56 },
      { x: -2, y: 80, value: 7.89 },
    ],
  });
  await expect.poll(() => calls.length).toBe(3);
  expect(calls.map(({ x, y }) => [x, y])).toEqual([
    [0, 0],
    [240, 160],
    [-2, 80],
  ]);
  expect(calls.every(({ align, baseline }) => align === 'center' && baseline === 'middle')).toBe(true);
  const context = canvas.getContext('2d')!;
  expect(context.measureText(calls[0].text).width).toBeGreaterThan(0);
  expect(context.measureText(calls[1].text).width).toBeGreaterThan(0);
  expect(context.getImageData(0, 0, canvas.width, canvas.height).data.some((byte) => byte !== 0)).toBe(true);
});

test('empty-label toggles clear to transparency without changing layout or the unmanaged stage canvas', async () => {
  const props: SampleValueOverlayProps = {
    cssWidth: 240,
    cssHeight: 160,
    dpr: 1,
    labels: [{ x: 120, y: 80, value: -0.25 }],
  };
  const { canvas, stageCanvas, update } = mount(props);
  const context = canvas.getContext('2d')!;
  const alpha = () =>
    context.getImageData(0, 0, canvas.width, canvas.height).data.filter((_, i) => i % 4 === 3);
  await expect.poll(() => alpha().some((byte) => byte !== 0)).toBe(true);
  const bounds = host!.getBoundingClientRect().toJSON();
  const style = getComputedStyle(canvas);
  expect(style.position).toBe('absolute');
  expect(style.pointerEvents).toBe('none');
  expect(style.backgroundColor).toBe('rgba(0, 0, 0, 0)');
  expect(canvas.getBoundingClientRect().x).toBe(bounds.x);
  expect(canvas.getBoundingClientRect().y).toBe(bounds.y);
  update({ ...props, labels: [] });
  await expect.poll(() => alpha().every((byte) => byte === 0)).toBe(true);
  expect(host!.getBoundingClientRect().toJSON()).toEqual(bounds);
  expect(host!.childElementCount).toBe(2);
  expect(host!.firstElementChild).toBe(stageCanvas);
  expect(host!.lastElementChild).toBe(canvas);
  expect(stageCanvas.width).toBe(73);
  expect(stageCanvas.height).toBe(51);
  update(props);
  await expect.poll(() => alpha().some((byte) => byte !== 0)).toBe(true);
  expect(host!.lastElementChild).toBe(canvas);
});
