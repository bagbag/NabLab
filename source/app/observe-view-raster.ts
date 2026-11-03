import { measuredViewRaster, type ViewRaster } from '../model/view-transform';

/** One DOM measurement owner for CSS and device-pixel dimensions, including DPR-only changes. */
export function observeViewRaster(element: HTMLElement, receive: (raster: ViewRaster) => void): () => void {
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
      deviceBox = !!physical;
      measured = true;
    }
    const raster = measuredViewRaster(
      css.width,
      css.height,
      devicePixelRatio,
      physical ? { width: physical.inlineSize, height: physical.blockSize } : undefined,
    );
    if (
      !previous ||
      Object.keys(raster).some(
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
    }
  });
  const observe = () => {
    // CSS can change while the snapped device-pixel size stays equal.
    observer.observe(element);
  };
  const refresh = () => {
    if (measured && !deviceBox) {
      emit();
    }
    observer.unobserve(element);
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
