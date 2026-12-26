import { h, render } from 'preact';
import { afterEach, expect, test, vi } from 'vite-plus/test';

import {
  ScenePresentationOverlay,
  type SourceMarker,
  type ScenePresentationOverlayProps,
} from '../../app/scene-presentation-overlay';

let host: HTMLDivElement | undefined;
afterEach(() => {
  if (host) {
    render(null, host);
    host.remove();
    host = undefined;
  }
  vi.restoreAllMocks();
});

function mount(props: ScenePresentationOverlayProps) {
  host = document.createElement('div');
  host.style.cssText = `position:relative;width:${props.cssWidth}px;height:${props.cssHeight}px`;
  document.body.append(host);
  render(h(ScenePresentationOverlay, props), host);
  const canvas = host.querySelector('canvas')!;
  const stage = document.createElement('canvas');
  stage.width = 73;
  stage.height = 51;
  stage.style.cssText = 'position:absolute;inset:0;width:100%;height:100%';
  host.prepend(stage);
  return {
    canvas,
    stage,
    update(next: ScenePresentationOverlayProps) {
      host!.style.width = `${next.cssWidth}px`;
      host!.style.height = `${next.cssHeight}px`;
      render(h(ScenePresentationOverlay, next), host!);
    },
  };
}

function captureDrawing() {
  const text: {
      label: string;
      x: number;
      y: number;
      font: string;
      color: string | CanvasGradient | CanvasPattern;
      align: CanvasTextAlign;
      baseline: CanvasTextBaseline;
      transform: DOMMatrix;
    }[] = [],
    strokes: { color: string | CanvasGradient | CanvasPattern; width: number }[] = [];
  const nativeText = CanvasRenderingContext2D.prototype.fillText,
    nativeStroke = CanvasRenderingContext2D.prototype.stroke;
  vi.spyOn(CanvasRenderingContext2D.prototype, 'fillText').mockImplementation(function (
    this: CanvasRenderingContext2D,
    ...args: Parameters<CanvasRenderingContext2D['fillText']>
  ) {
    text.push({
      label: args[0],
      x: args[1],
      y: args[2],
      font: this.font,
      color: this.fillStyle,
      align: this.textAlign,
      baseline: this.textBaseline,
      transform: this.getTransform(),
    });
    Reflect.apply(nativeText, this, args);
  });
  vi.spyOn(CanvasRenderingContext2D.prototype, 'stroke').mockImplementation(function (
    this: CanvasRenderingContext2D,
    ...args: Parameters<CanvasRenderingContext2D['stroke']>
  ) {
    strokes.push({ color: this.strokeStyle, width: this.lineWidth });
    Reflect.apply(nativeStroke, this, args);
  });
  const arcs = vi.spyOn(CanvasRenderingContext2D.prototype, 'arc');
  return { text, strokes, arcs };
}

const marker: SourceMarker = { id: 'a', x: 60, y: 50, color: '#ffcc00', selected: false, label: '1' };
const props: ScenePresentationOverlayProps = {
  cssWidth: 240,
  cssHeight: 160,
  dpr: 1,
  markers: [marker],
  badges: true,
};

test('matches legacy circle, selected outline, supplied numbering and bright/dark label contrast', async () => {
  const { text, strokes, arcs } = captureDrawing();
  const { canvas } = mount({
    ...props,
    markers: [
      marker,
      { ...marker, id: 'b', x: 100, color: '#112233', selected: true, label: '8' },
      { ...marker, id: 'c', x: 140, color: '#919191', label: '3' },
      { ...marker, id: 'd', x: 180, color: '#929292', label: '12' },
    ],
  });
  await expect.poll(() => text.length).toBe(4);
  expect(arcs.mock.calls).toEqual([60, 100, 140, 180].map((x) => [x, 50, 11, 0, Math.PI * 2]));
  expect(strokes).toEqual([
    { color: '#ffcc00', width: 1 },
    { color: '#ffffff', width: 2.5 },
    { color: '#919191', width: 1 },
    { color: '#929292', width: 1 },
  ]);
  expect(text.map(({ label, x, y, color }) => ({ label, x, y, color }))).toEqual([
    { label: '1', x: 60, y: 54, color: '#101725' },
    { label: '8', x: 100, y: 54, color: '#ffffff' },
    { label: '3', x: 140, y: 54, color: '#ffffff' },
    { label: '12', x: 180, y: 54, color: '#101725' },
  ]);
  expect(
    text.every(
      (call) => call.font === '12px system-ui' && call.align === 'center' && call.baseline === 'alphabetic',
    ),
  ).toBe(true);
  const context = canvas.getContext('2d')!;
  expect([...context.getImageData(60, 42, 1, 1).data]).toEqual([255, 204, 0, 255]);
  expect([...context.getImageData(100, 42, 1, 1).data]).toEqual([17, 34, 51, 255]);
});

test('DPR and fractional size updates preserve CSS radius/font, canvas identity and unmanaged stage', async () => {
  const { text, arcs } = captureDrawing();
  const transforms = vi.spyOn(CanvasRenderingContext2D.prototype, 'setTransform');
  const { canvas, stage, update } = mount({ ...props, dpr: 2 });
  await expect.poll(() => text.length).toBe(1);
  expect([canvas.width, canvas.height]).toEqual([480, 320]);
  expect(text[0].transform.a).toBe(2);
  expect(text[0].transform.d).toBe(2);
  text.length = 0;
  arcs.mockClear();
  update({
    cssWidth: 101.25,
    cssHeight: 65.5,
    dpr: 1.5,
    badges: true,
    markers: [{ ...marker, x: 20.25, y: 30.5, selected: true, label: '2' }],
  });
  await expect.poll(() => text.length).toBe(1);
  expect([canvas.width, canvas.height]).toEqual([152, 98]);
  expect(transforms).toHaveBeenLastCalledWith(152 / 101.25, 0, 0, 98 / 65.5, 0, 0);
  expect(arcs).toHaveBeenLastCalledWith(20.25, 30.5, 11, 0, Math.PI * 2);
  expect(text[0]).toMatchObject({ label: '2', x: 20.25, y: 34.5, font: '12px system-ui' });
  const bounds = canvas.getBoundingClientRect();
  expect([bounds.width, bounds.height]).toEqual([101.25, 65.5]);
  expect((text[0].transform.a * bounds.width) / canvas.width).toBeCloseTo(1, 6);
  expect((text[0].transform.d * bounds.height) / canvas.height).toBeCloseTo(1, 6);
  expect(host!.firstElementChild).toBe(stage);
  expect(host!.lastElementChild).toBe(canvas);
  expect([stage.width, stage.height]).toEqual([73, 51]);
});

test('draws to the window edge without moving edge or offscreen marker anchors', async () => {
  const { arcs, text } = captureDrawing();
  const { canvas, update } = mount({
    ...props,
    cssHeight: 240,
    dpr: 2,
    markers: [
      { ...marker, x: 5.25, y: 120, color: '#ff0000', label: '' },
      { ...marker, x: 234.75, y: 120, color: '#ff0000', label: '' },
      { ...marker, x: 120, y: 5.25, color: '#ff0000', label: '' },
      { ...marker, x: 120, y: 234.75, color: '#ff0000', label: '' },
      { ...marker, x: -30, y: 120, label: '9' },
    ],
  });
  await expect.poll(() => text.length).toBe(5);
  expect(arcs.mock.calls.map(([x, y]) => [x, y])).toEqual([
    [5.25, 120],
    [234.75, 120],
    [120, 5.25],
    [120, 234.75],
    [-30, 120],
  ]);
  const context = canvas.getContext('2d')!;
  const alpha = (x: number, y: number) => context.getImageData(x * 2, y * 2, 1, 1).data[3];
  expect(
    [
      [7, 120],
      [233, 120],
      [120, 7],
      [120, 233],
    ].map(([x, y]) => alpha(x, y)),
  ).toEqual([255, 255, 255, 255]);
  expect(
    [
      [8, 120],
      [231, 120],
      [120, 8],
      [120, 231],
    ].map(([x, y]) => alpha(x, y)),
  ).toEqual([255, 255, 255, 255]);
  text.length = 0;
  update({ ...props, cssHeight: 240, dpr: 2, markers: [{ ...marker, x: 7, y: 120, label: '' }] });
  await expect.poll(() => text.length).toBe(1);
  expect(alpha(7, 120)).toBe(255);
  expect(alpha(8, 120)).toBe(255);
});

test('updates and empty toggles clear pixels to transparency without layout or hit regions', async () => {
  const { canvas, stage, update } = mount(props);
  const context = canvas.getContext('2d')!;
  const alpha = () =>
    context.getImageData(0, 0, canvas.width, canvas.height).data.filter((_, i) => i % 4 === 3);
  await expect.poll(() => alpha().some((byte) => byte !== 0)).toBe(true);
  const bounds = host!.getBoundingClientRect().toJSON(),
    style = getComputedStyle(canvas);
  expect(style.position).toBe('absolute');
  expect(style.pointerEvents).toBe('none');
  expect(style.backgroundColor).toBe('rgba(0, 0, 0, 0)');
  expect(canvas.getAttribute('aria-hidden')).toBe('true');
  expect(canvas.getBoundingClientRect().x).toBe(bounds.x);
  expect(canvas.getBoundingClientRect().y).toBe(bounds.y);
  expect(document.elementFromPoint(bounds.x + marker.x, bounds.y + marker.y)).toBe(stage);
  expect([...context.getImageData(0, 0, 1, 1).data]).toEqual([0, 0, 0, 0]);
  update({ ...props, markers: [{ ...marker, x: 150, color: '#112233', selected: true, label: '5' }] });
  await expect.poll(() => context.getImageData(150, 42, 1, 1).data[3]).toBe(255);
  expect(context.getImageData(60, 42, 1, 1).data[3]).toBe(0);
  update({ ...props, markers: [] });
  await expect.poll(() => alpha().every((byte) => byte === 0)).toBe(true);
  expect(host!.getBoundingClientRect().toJSON()).toEqual(bounds);
  expect(host!.childElementCount).toBe(2);
  expect(host!.firstElementChild).toBe(stage);
  expect(host!.lastElementChild).toBe(canvas);
  update(props);
  await expect.poll(() => alpha().some((byte) => byte !== 0)).toBe(true);
  expect(host!.lastElementChild).toBe(canvas);
});
