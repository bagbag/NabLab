import { h, render } from 'preact';
import { afterEach, expect, test } from 'vite-plus/test';

import { OrbitPathOverlay, type OrbitPathOverlayProps } from '../../app/orbit-path-overlay';
import { planOrbitPaths, type PlannedOrbitPath } from '../../app/orbit-path-plan';
import type {
  FieldDocument,
  FieldGroupDefinition,
  FieldObjectDefinition,
  ScalarFieldObject,
} from '../../model/field-document';
import { scalarObjectDefaults } from '../../model/scalar-document';
import { createViewTransform, viewWorldToCss } from '../../model/view-transform';
import { createSpatialState } from '../../runtime/spatial-state';

let host: HTMLDivElement | undefined;
afterEach(() => {
  if (host) {
    render(null, host);
    host.remove();
    host = undefined;
  }
});

function mount(props: OrbitPathOverlayProps) {
  host = document.createElement('div');
  host.style.cssText = `position:relative;width:${props.view.raster.cssWidth}px;height:${props.view.raster.cssHeight}px`;
  document.body.append(host);
  render(h(OrbitPathOverlay, props), host);
  const svg = host.querySelector('svg')!;
  const stage = document.createElement('canvas');
  stage.width = 73;
  stage.height = 51;
  stage.style.cssText = 'position:absolute;inset:0;width:100%;height:100%';
  host.prepend(stage);
  return {
    svg,
    stage,
    update(next: OrbitPathOverlayProps) {
      host!.style.width = `${next.view.raster.cssWidth}px`;
      host!.style.height = `${next.view.raster.cssHeight}px`;
      render(h(OrbitPathOverlay, next), host!);
    },
  };
}

function nestedPath(): PlannedOrbitPath {
  const leaf: ScalarFieldObject = {
    ...scalarObjectDefaults('source'),
    kind: 'field',
    producer: { kind: 'influence', formula: 'blob', code: '', softness: 0.2 },
    gain: 1,
    offset: 0,
    color: '#64b5f6',
    orbit: { cx: 0.6, cy: 0.4, rx: 0.2, ry: 0.1, angle: 0.3, phase: 0, speed: 1 },
  };
  const group = (id: string, children: readonly FieldObjectDefinition[]): FieldGroupDefinition => ({
    ...scalarObjectDefaults(id),
    kind: 'group',
    children,
    aggregate: null,
    memberMotion: { mode: 'inherit' },
  });
  const inner = { ...group('inner', [leaf]), frame: { x: 0.45, y: 0.55, size: 0.75, rotation: -0.2 } };
  const outer = { ...group('outer', [inner]), frame: { x: 0.6, y: 0.4, size: 0.5, rotation: 0.8 } };
  const living = {
    ...group('living', [outer]),
    motion: { mode: 'still' as const },
    memberMotion: { mode: 'orbit' as const },
  };
  const painted: ScalarFieldObject = {
    ...leaf,
    id: 'painted',
    producer: { kind: 'painted', samples: 2, values: [0, 0, 0, 0] },
  };
  const document: FieldDocument = {
    format: 'field-explorer',
    version: 2,
    root: { ...group('root', [painted, living]), motion: { mode: 'still' }, memberMotion: { mode: 'still' } },
  };
  return planOrbitPaths({
    document,
    spatial: createSpatialState(document.root),
    experiments: { active: 'living', living: 'living' },
  })[0];
}

async function rasterize(svg: SVGSVGElement) {
  const image = new Image();
  const snapshot = svg.cloneNode(true) as SVGSVGElement;
  const bounds = svg.getBoundingClientRect();
  snapshot.style.width = `${bounds.width}px`;
  snapshot.style.height = `${bounds.height}px`;
  const url = URL.createObjectURL(
    new Blob([new XMLSerializer().serializeToString(snapshot)], { type: 'image/svg+xml' }),
  );
  try {
    image.src = url;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(svg.width.baseVal.value);
    canvas.height = Math.round(svg.height.baseVal.value);
    const context = canvas.getContext('2d')!;
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    return {
      width: canvas.width,
      height: canvas.height,
      data: context.getImageData(0, 0, canvas.width, canvas.height).data,
    };
  } finally {
    URL.revokeObjectURL(url);
  }
}

function rowAlphaProfile(pixels: Awaited<ReturnType<typeof rasterize>>, edge: number, row: number): number[] {
  return Array.from({ length: 9 }, (_, index) => {
    const x = Math.floor(edge) - 4 + index;
    return pixels.data[(row * pixels.width + x) * 4 + 3];
  });
}

function referenceEllipse(center: { x: number; y: number }, rx: number, ry: number): SVGSVGElement {
  const reference = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  reference.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  reference.setAttribute('width', '240');
  reference.setAttribute('height', '240');
  reference.setAttribute('viewBox', '0 0 240 240');
  reference.style.cssText = 'position:absolute;inset:0;width:240px;height:240px';
  const ellipse = document.createElementNS('http://www.w3.org/2000/svg', 'ellipse');
  ellipse.setAttribute('cx', String(center.x));
  ellipse.setAttribute('cy', String(center.y));
  ellipse.setAttribute('rx', String(rx));
  ellipse.setAttribute('ry', String(ry));
  ellipse.setAttribute('fill', 'none');
  ellipse.setAttribute('stroke', path.color);
  ellipse.setAttribute('stroke-width', '1');
  reference.append(ellipse);
  host!.append(reference);
  return reference;
}

const path: PlannedOrbitPath = {
  id: 'a',
  color: '#ff000070',
  orbit: { cx: 0.5, cy: 0.5, rx: 0.2, ry: 0.1, angle: 0, phase: 0, speed: 1 },
};
const view = createViewTransform(
  { x: 0.5, y: 0.5, zoom: 1 },
  { cssWidth: 240, cssHeight: 240, width: 240, height: 240 },
);

test('native ellipse geometry matches nested rotated/scaled parents and the shared pan/zoom on a non-square view', () => {
  const planned = nestedPath();
  expect(planned.orbit.rx).toBeCloseTo(0.075, 12);
  expect(planned.orbit.ry).toBeCloseTo(0.0375, 12);
  expect(planned.orbit.angle).toBeCloseTo(0.9, 12);
  const cameraView = createViewTransform(
    { x: 0.58, y: 0.42, zoom: 2.25 },
    { cssWidth: 240, cssHeight: 160, width: 480, height: 320 },
  );
  const { svg } = mount({ paths: [planned], view: cameraView });
  const ellipse = svg.querySelector('ellipse')!;
  const matrix = ellipse.getCTM()!;
  for (const angle of [0, Math.PI / 3, Math.PI, Math.PI * 1.7]) {
    const local = new DOMPoint(planned.orbit.rx * Math.cos(angle), planned.orbit.ry * Math.sin(angle));
    const actual = local.matrixTransform(matrix);
    const cosine = Math.cos(planned.orbit.angle),
      sine = Math.sin(planned.orbit.angle);
    const expected = viewWorldToCss(cameraView, {
      x: planned.orbit.cx + local.x * cosine - local.y * sine,
      y: planned.orbit.cy + local.x * sine + local.y * cosine,
    });
    expect(actual.x).toBeCloseTo(expected.x, 4);
    expect(actual.y).toBeCloseTo(expected.y, 4);
  }
  expect(ellipse.getAttribute('stroke')).toBe('#64b5f670');
  expect(ellipse.getAttribute('fill')).toBe('none');
  expect(ellipse.getAttribute('vector-effect')).toBe('non-scaling-stroke');
  expect(svg.querySelectorAll('ellipse')).toHaveLength(1);
});

test('DPI/camera updates retain SVG and ellipse identity and a one CSS pixel translucent stroke', async () => {
  const { svg, stage, update } = mount({ paths: [path], view });
  const ellipse = svg.querySelector('ellipse')!;
  const transform = ellipse.getAttribute('transform');
  update({ paths: [path], view: { ...view, raster: { ...view.raster, width: 480, height: 480 } } });
  expect(ellipse.getAttribute('transform')).toBe(transform);
  expect([svg.width.baseVal.value, svg.height.baseVal.value]).toEqual([240, 240]);
  const targetEdge = 165.5,
    row = 120,
    normalizedEdge = (targetEdge / view.raster.cssWidth - view.origin) / view.span;
  for (const ratio of [1, 2]) {
    const cameraX = 0.5 + path.orbit.rx - (normalizedEdge - 0.5) / ratio,
      nextView = createViewTransform(
        { x: cameraX, y: 0.5, zoom: ratio },
        { ...view.raster, width: 240 * ratio, height: 240 * ratio },
      );
    update({ paths: [path], view: nextView });
    expect(svg.querySelector('ellipse')).toBe(ellipse);
    expect(ellipse.getAttribute('stroke-width')).toBe('1');
    expect(ellipse.getAttribute('vector-effect')).toBe('non-scaling-stroke');
    // Align the tangent to the same pixel phase at both zooms.
    const center = viewWorldToCss(nextView, { x: path.orbit.cx, y: path.orbit.cy }),
      scaleX = nextView.span * nextView.camera.zoom * nextView.raster.cssWidth,
      scaleY = nextView.span * nextView.camera.zoom * nextView.raster.cssHeight,
      edge = center.x + scaleX * path.orbit.rx;
    const pixels = await rasterize(svg);
    const reference = referenceEllipse(center, scaleX * path.orbit.rx, scaleY * path.orbit.ry);
    try {
      const referencePixels = await rasterize(reference),
        actualProfile = rowAlphaProfile(pixels, edge, row),
        nextReferenceProfile = rowAlphaProfile(referencePixels, edge, row);
      expect(actualProfile).toEqual(nextReferenceProfile);
    } finally {
      reference.remove();
    }
    expect(Array.from(pixels.data.slice(0, 4))).toEqual([0, 0, 0, 0]);
  }
  expect(host!.firstElementChild).toBe(stage);
  expect(host!.lastElementChild).toBe(svg);
  expect([stage.width, stage.height]).toEqual([73, 51]);
});

test('clips at the canonical plot without relocating paths and empty toggles preserve layout and pointer pass-through', async () => {
  const edgePath = { ...path, orbit: { ...path.orbit, cx: -0.05, cy: 0.5 } };
  const { svg, stage, update } = mount({ paths: [edgePath], view });
  const ellipse = svg.querySelector('ellipse')!;
  expect(ellipse.getCTM()!.e).toBeCloseTo(-3.2, 5);
  const bounds = host!.getBoundingClientRect().toJSON();
  const style = getComputedStyle(svg);
  expect(style.position).toBe('absolute');
  expect(style.pointerEvents).toBe('none');
  expect(style.backgroundColor).toBe('rgba(0, 0, 0, 0)');
  expect(style.clipPath).toBe('inset(3.33333%)');
  expect(svg.getAttribute('aria-hidden')).toBe('true');
  expect(document.elementFromPoint(bounds.x + 20, bounds.y + 120)).toBe(stage);
  const pixels = await rasterize(svg);
  let inside = 0,
    outside = 0;
  for (let y = 0; y < pixels.height; y++) {
    for (let x = 0; x < pixels.width; x++) {
      const alpha = pixels.data[(y * pixels.width + x) * 4 + 3];
      if (x < 8 || x >= 232 || y < 8 || y >= 232) {
        outside += alpha;
      } else {
        inside += alpha;
      }
    }
  }
  expect(inside).toBeGreaterThan(0);
  expect(outside).toBe(0);
  update({ paths: [], view });
  expect(svg.querySelectorAll('ellipse')).toHaveLength(0);
  const empty = await rasterize(svg);
  expect(empty.data.every((value) => value === 0)).toBe(true);
  expect(host!.getBoundingClientRect().toJSON()).toEqual(bounds);
  expect(host!.lastElementChild).toBe(svg);
  expect(host!.firstElementChild).toBe(stage);
  update({ paths: [path], view });
  expect(svg.querySelectorAll('ellipse')).toHaveLength(1);
});

test('separate overlay roots have local clips without shared fragment identities', () => {
  const { svg } = mount({ paths: [path], view });
  const other = document.createElement('div');
  host!.append(other);
  try {
    const otherView = createViewTransform(view.camera, {
      cssWidth: 120,
      cssHeight: 60,
      width: 240,
      height: 120,
    });
    other.style.cssText = 'position:relative;width:120px;height:60px';
    render(h(OrbitPathOverlay, { paths: [path], view: otherView }), other);
    expect(getComputedStyle(other.querySelector('svg')!).clipPath).toBe('inset(6.66667%)');
    expect(getComputedStyle(svg).clipPath).toBe('inset(3.33333%)');
    expect(host!.querySelectorAll('[id], [clip-path]')).toHaveLength(0);
  } finally {
    render(null, other);
    other.remove();
  }
});
