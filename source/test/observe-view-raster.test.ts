import { afterEach, expect, test, vi } from 'vite-plus/test';

import { observeViewRaster } from '../app/observe-view-raster';
import type { ViewRaster } from '../model/view-transform';

afterEach(() => {
  vi.unstubAllGlobals();
});
function setup() {
  let callback!: ResizeObserverCallback, change!: () => void;
  const observer = { observe: vi.fn(), unobserve: vi.fn(), disconnect: vi.fn() };
  const media = {
    addEventListener: vi.fn((_event: string, listener: () => void) => {
      change = listener;
    }),
    removeEventListener: vi.fn(),
  };
  const queries: string[] = [],
    resizeListeners = new Set<() => void>();
  vi.stubGlobal('devicePixelRatio', 1);
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(fn: ResizeObserverCallback) {
        callback = fn;
        return observer;
      }
    },
  );
  vi.stubGlobal('matchMedia', (query: string) => {
    queries.push(query);
    return media;
  });
  vi.stubGlobal('window', {
    addEventListener: (_event: string, fn: () => void) => resizeListeners.add(fn),
    removeEventListener: (_event: string, fn: () => void) => resizeListeners.delete(fn),
  });
  const element = { getBoundingClientRect: () => ({ width: 307.4, height: 229.6 }) } as HTMLElement;
  const values: ViewRaster[] = [];
  const { stop } = observeViewRaster(element, (value) => values.push(value));
  const deliver = (cssWidth: number, physical?: { inlineSize: number; blockSize: number }) =>
    callback(
      [
        {
          target: element,
          contentRect: { width: cssWidth, height: 229.6 },
          devicePixelContentBoxSize: physical ? [physical] : [],
        } as unknown as ResizeObserverEntry,
      ],
      observer as unknown as ResizeObserver,
    );
  const deliverPanel = (target: HTMLElement) =>
    callback(
      [{ target, contentRect: { width: 1, height: 1 } } as unknown as ResizeObserverEntry],
      observer as unknown as ResizeObserver,
    );
  return {
    element,
    deliverPanel,
    deliver,
    stop,
    values,
    observer,
    queries,
    resizeListeners,
    dprChanged: () => change(),
  };
}

test('device-pixel measurement is immutable and never reconstructed from exposed DPR', () => {
  const result = setup();
  result.deliver(307.4, { inlineSize: 615, blockSize: 459 });
  expect(result.values).toEqual([{ cssWidth: 307.4, cssHeight: 229.6, width: 615, height: 459 }]);
  expect(Object.isFrozen(result.values[0])).toBe(true);
  result.deliver(307.6, { inlineSize: 615, blockSize: 459 });
  expect(result.values).toHaveLength(2);
  result.deliver(307.6, { inlineSize: 615, blockSize: 459 });
  expect(result.values).toHaveLength(2);
  result.stop();
});

test('DPR-only fallback changes rearm resolution observation and cleanup prevents late publication', () => {
  const result = setup();
  result.deliver(307.4);
  expect(result.values[0]).toMatchObject({ width: 307, height: 230 });
  vi.stubGlobal('devicePixelRatio', 1.25);
  result.dprChanged();
  expect(result.queries).toEqual(['(resolution: 1dppx)', '(resolution: 1.25dppx)']);
  expect(result.values.at(-1)).toMatchObject({ width: 384, height: 287 });
  expect(result.observer.unobserve).toHaveBeenCalledTimes(1);
  result.stop();
  expect(result.resizeListeners.size).toBe(0);
  const count = result.values.length;
  result.deliver(400, { inlineSize: 500, blockSize: 287 });
  expect(result.values).toHaveLength(count);
});

test('an occluding panel contributes its cover, and its size changes re-emit without a stage resize', () => {
  const result = setup();
  let covered = 400;
  const panel = {} as HTMLElement;
  const { stop, synchronize } = observeViewRaster(result.element, (value) => result.values.push(value), {
    elements: [panel],
    cover: () => ({ left: 0, right: covered, top: 0, bottom: 0 }),
  });
  result.deliver(1600, { inlineSize: 1600, blockSize: 459 });
  expect(result.values.at(-1)).toMatchObject({ cssWidth: 1600, cover: { right: 400 } });
  expect(result.observer.observe).toHaveBeenCalledWith(panel);
  const count = result.values.length;
  covered = 0;
  result.deliverPanel(panel);
  expect(result.values).toHaveLength(count + 1);
  expect(result.values.at(-1)).toEqual({ cssWidth: 1600, cssHeight: 229.6, width: 1600, height: 459 });
  result.element.getBoundingClientRect = () => ({ width: 800, height: 229.6 }) as DOMRect;
  synchronize();
  expect(result.values.at(-1)).toMatchObject({ cssWidth: 800, width: 800 });
  covered = 200;
  result.deliverPanel(panel);
  expect(result.values.at(-1)).toMatchObject({ cssWidth: 800, width: 800, cover: { right: 200 } });
  stop();
  result.stop();
});
