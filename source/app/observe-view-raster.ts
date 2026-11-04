import { measuredViewRaster, type ViewRaster } from '../model/view-transform';

/** Floating UI over the right of the observed element: watched for size changes, measured on each emit. */
export type ViewOcclusion = Readonly<{ element: HTMLElement; insetRight: (stage: DOMRect) => number }>;

/**
 * One DOM measurement owner for CSS and device-pixel dimensions, including DPR-only changes, and for how far
 * the occluding panel reaches into the element (collapse and resize re-emit).
 */
export function observeViewRaster(
  element: HTMLElement,
  receive: (raster: ViewRaster) => void,
  occlusion?: ViewOcclusion,
): () => void {
  let stageEntry: ResizeObserverEntry | undefined;
  let previous: ViewRaster | undefined,
    deviceBox = false,
    measured = false,
    disposed = false;
  let resolution: MediaQueryList;
  const emit = (entry?: ResizeObserverEntry) => {
    if (disposed) {
      return;
    }
    const css = entry?.contentRect ?? element.getBoundingClientRect();
    if (css.width <= 0 || css.height <= 0) {
      return;
    }
    const physical = entry?.devicePixelContentBoxSize?.[0];
    if (entry) {
      stageEntry = entry;
      deviceBox = !!physical;
      measured = true;
    }
    const raster = measuredViewRaster(
      css.width,
      css.height,
      devicePixelRatio,
      physical ? { width: physical.inlineSize, height: physical.blockSize } : undefined,
      occlusion ? Math.min(css.width, Math.max(0, occlusion.insetRight(element.getBoundingClientRect()))) : 0,
    );
    if (
      !previous ||
      [...new Set([...Object.keys(raster), ...Object.keys(previous)])].some(
        (key) => raster[key as keyof ViewRaster] !== previous![key as keyof ViewRaster],
      )
    ) {
      previous = raster;
      receive(raster);
    }
  };
  const observer = new ResizeObserver((entries) => {
    const entry = entries.find((value) => value.target === element);
    if (entry) {
      emit(entry);
    } else if (occlusion && entries.some((value) => value.target === occlusion.element)) {
      emit(stageEntry);
    }
  });
  const observe = () => {
    // CSS can change while the snapped device-pixel size stays equal.
    observer.observe(element);
    if (occlusion) {
      observer.observe(occlusion.element);
    }
  };
  const refresh = () => {
    if (measured && !deviceBox) {
      emit();
    }
    observer.unobserve(element);
    if (occlusion) {
      observer.unobserve(occlusion.element);
    }
    observe();
  };
  const dprChanged = () => {
    resolution.removeEventListener('change', dprChanged);
    resolution = matchMedia(`(resolution: ${devicePixelRatio}dppx)`);
    resolution.addEventListener('change', dprChanged);
    refresh();
  };
  resolution = matchMedia(`(resolution: ${devicePixelRatio}dppx)`);
  resolution.addEventListener('change', dprChanged);
  window.addEventListener('resize', refresh);
  observe();
  return () => {
    disposed = true;
    observer.disconnect();
    resolution.removeEventListener('change', dprChanged);
    window.removeEventListener('resize', refresh);
  };
}
