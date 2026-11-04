import { expect, expectTypeOf, test } from 'vite-plus/test';

import { sourceSrgbToLinear } from '../colors';
import { identityCompositionFrame } from '../composition';
import { createLook } from '../looks';
import {
  createViewTransform,
  packViewTransform,
  viewCssToWorld,
  viewWorldToCss,
} from '../model/view-transform';
import { fieldPalettes, paletteIndex } from '../palettes';
import {
  FIELD_GPU_SAMPLE_ABI,
  FIELD_GPU_SCALAR_FRAME_ABI,
  type FieldGpuRootSpan,
} from '../runtime/field-gpu-layout';
import { FIELD_GPU_SAMPLING_PROJECTION } from '../runtime/field-gpu-sampling';
import type { FieldGpuScalarFrame } from '../runtime/field-webgpu-queries';
import {
  fieldContourBudget,
  FieldViewCapabilityError,
  fieldViewCapabilities,
  prepareFieldView as prepareView,
  type FieldAnalyticDisplay,
  type FieldViewRequest,
  type FieldViewRoot,
} from '../runtime/field-webgpu-view';
import type { FlowWebGpuParticleSpan } from '../runtime/flow-webgpu';
import { createScene } from '../scenes';

// Metadata-only stand-in. Pure preparation can inspect size, never read/map GPU values.
const root = {
  buffer: { size: (289 + 1024 ** 2) * 16 } as GPUBuffer,
  sampleOffset: 3,
  n: 3,
  kind: FIELD_GPU_SAMPLE_ABI.scalarKind,
  frame: identityCompositionFrame,
};
// Preparation reads only the display's layout and loan sizes, so its metadata stands in for a real one.
const display = (spanRoot: FieldViewRoot, output: FieldViewRequest['output']) =>
  ({
    root: spanRoot,
    preparation: {
      root: {
        object: output.object,
        sampleOffset: spanRoot.sampleOffset,
        samples: spanRoot.n,
        frame: spanRoot.frame,
      },
      params: new Float32Array(4),
      inputBufferByteLength: 4,
    },
    parameters: { size: 16, usage: 0x80 } as GPUBuffer,
    sources: [],
  }) as unknown as FieldAnalyticDisplay;
const prepareFieldView = (spanRoot: FieldViewRoot, input: Omit<FieldViewRequest, 'analyticDisplay'>) =>
  prepareView(spanRoot, { ...input, analyticDisplay: display(spanRoot, input.output) });
const request = (): Omit<FieldViewRequest, 'analyticDisplay'> => ({
  output: { object: 'a', kind: 'scalar', output: 'value' },
  look: createLook('color-field', createScene('droplets', 1)),
  colorBounds: { min: -2, max: 3 },
  scalarPolicy: {
    output: { object: 'a', kind: 'scalar', output: 'value' },
    threshold: 0.2,
    bounds: { min: -1, max: 1 },
    ambiguity: 'center',
  },
  numericBounds: { min: -2, max: 3 },
  camera: { x: 0.5, y: 0.5, zoom: 1 },
  raster: { cssWidth: 253, cssHeight: 171, width: 506, height: 342 },
});

test('shared view transform matches the main equation and round-trips coarse/odd rasters, DPR, zoom and pan', () => {
  for (const cssWidth of [1, 17, 253, 1024]) {
    for (const dpr of [1, 1.5, 2, 3]) {
      for (const zoom of [0.25, 1, 2, 32]) {
        const raster = {
          cssWidth,
          cssHeight: 171,
          width: Math.max(1, Math.round(cssWidth * dpr)),
          height: Math.round(171 * dpr),
        };
        const camera = { x: 0.43, y: 0.58, zoom },
          transform = createViewTransform(camera, raster),
          packed = packViewTransform(transform);
        for (const point of [
          { x: 0, y: 0 },
          { x: 1, y: 1 },
          { x: 0.43, y: 0.58 },
        ]) {
          const css = viewWorldToCss(transform, point),
            world = viewCssToWorld(transform, css);
          const scale = Math.min(cssWidth, 171) * zoom;
          expect(css.x).toBe(cssWidth / 2 + (point.x - camera.x) * scale);
          expect(css.y).toBe(171 / 2 + (point.y - camera.y) * scale);
          expect(world.x).toBeCloseTo(point.x, 12);
          expect(world.y).toBeCloseTo(point.y, 12);
          const gpuCss = packed[7] / 2 + (point.x - packed[2]) * packed[0];
          expect(Math.abs((gpuCss - css.x) * (raster.width / cssWidth))).toBeLessThan(0.004);
        }
      }
    }
  }
});

test('one scale serves both axes on wide and tall rasters, and zoom 1 fits the shorter side', () => {
  for (const [cssWidth, cssHeight] of [
    [2560, 1440],
    [600, 1400],
  ]) {
    const raster = { cssWidth, cssHeight, width: cssWidth * 2, height: cssHeight * 2 };
    const view = createViewTransform({ x: 0.5, y: 0.5, zoom: 1 }, raster),
      low = viewWorldToCss(view, { x: 0, y: 0 }),
      high = viewWorldToCss(view, { x: 1, y: 1 });
    expect(view.pixelsPerWorld).toBe(Math.min(cssWidth, cssHeight));
    expect(high.x - low.x).toBe(high.y - low.y);
    expect(high.x - low.x).toBe(Math.min(cssWidth, cssHeight));
    expect((low.x + high.x) / 2).toBe(cssWidth / 2);
    expect((low.y + high.y) / 2).toBe(cssHeight / 2);
  }
});

test('transform rejects invalid zoom/raster and copies caller metadata', () => {
  const input = request(),
    transform = createViewTransform(input.camera, input.raster);
  expect(transform.camera).not.toBe(input.camera);
  expect(transform.raster).not.toBe(input.raster);
  for (const zoom of [0, 0.2, 33, NaN]) {
    expect(() => createViewTransform({ ...input.camera, zoom }, input.raster)).toThrow();
  }
  for (const width of [0, 0.5, Infinity]) {
    expect(() => createViewTransform(input.camera, { ...input.raster, width })).toThrow();
  }
});

test('whole-buffer odd root offset is packed in sample records, never rounded to a binding boundary', () => {
  expectTypeOf<FieldViewRoot>().toEqualTypeOf<FieldGpuRootSpan>();
  expectTypeOf<Extract<keyof FieldViewRequest, 'tick' | 'time' | 'generation'>>().toEqualTypeOf<never>();
  for (const n of [2, 3, 17, 1024]) {
    const prepared = prepareFieldView({ ...root, n, sampleOffset: 17 ** 2 }, request());
    expect(Array.from(prepared.sampling.uniformWords.slice(0, 4))).toEqual([
      289,
      n,
      1,
      FIELD_GPU_SAMPLING_PROJECTION.native,
    ]);
    expect(prepared.fieldBytesRequired).toBe((289 + n * n) * 16);
    expect(prepared.parameters.byteLength).toBe(176);
  }
  expect(() => prepareFieldView({ ...root, sampleOffset: -1 }, request())).toThrow();
  const frame = { x: 0.4, y: 0.6, size: 0.7, rotation: Math.PI / 2 };
  const transformed = prepareFieldView({ ...root, frame }, request());
  expect(transformed.sampling.uniformWords).not.toEqual(
    prepareFieldView(root, request()).sampling.uniformWords,
  );
  const f = new Float32Array(transformed.parameters);
  expect(f[36]).toBeCloseTo(0, 6);
  expect(f[37]).toBeCloseTo(-0.7, 6);
  expect(f[40]).toBeCloseTo(0.7, 6);
  expect(transformed.geometryKey).not.toBe(prepareFieldView(root, request()).geometryKey);
});

test('complex phase-density uses the common phase/density projection codes after component reconstruction', () => {
  const input: Omit<FieldViewRequest, 'analyticDisplay'> = {
    ...request(),
    output: { object: 'psi', kind: 'complex', output: 'amplitude' },
    scalarPolicy: undefined,
    phaseDensityBounds: [0, 2],
  };
  const prepared = prepareFieldView({ ...root, kind: FIELD_GPU_SAMPLE_ABI.complexKind }, input);
  expect(prepared.mode).toBe(3);
  expect(prepared.sampling.projection).toBe(FIELD_GPU_SAMPLING_PROJECTION.phase);
  expect(prepared.numericSampling.projection).toBe(FIELD_GPU_SAMPLING_PROJECTION.density);
  expect(() => prepareFieldView({ ...root, kind: FIELD_GPU_SAMPLE_ABI.scalarKind }, input)).toThrow();
  const magnitude: Omit<FieldViewRequest, 'analyticDisplay'> = {
    ...request(),
    output: { object: 'v', kind: 'scalar', output: 'velocity', projection: { kind: 'magnitude' } },
    scalarPolicy: undefined,
  };
  expect(
    prepareFieldView({ ...root, kind: FIELD_GPU_SAMPLE_ABI.vectorKind }, magnitude).sampling.projection,
  ).toBe(FIELD_GPU_SAMPLING_PROJECTION.magnitude);
});

test('the cyclic and linear palette LUTs survive preparation without palette substitutions', () => {
  const twilight = fieldPalettes.find((p) => p.id === 'twilight')!;
  for (const palette of fieldPalettes) {
    const prepared = prepareFieldView(root, {
      ...request(),
      look: { ...request().look, palette: palette.id },
    });
    for (let i = 0; i < 1024; i++) {
      expect(prepared.lut[i]).toBe(Math.fround(twilight.rgba[i] / 255));
      expect(prepared.lut[1024 + i]).toBe(
        Math.fround(i % 4 === 3 ? palette.rgba[i] / 255 : sourceSrgbToLinear(palette.rgba[i])),
      );
    }
  }
});

test('packed normalization retains existing Berlin zero pivot, one-sided halves and boost policy', () => {
  // TEST ONLY arithmetic reference for packed policy. It does not execute or certify WGSL.
  const index = (parameters: ArrayBuffer, value: number) => {
    const f = new Float32Array(parameters),
      u = new Uint32Array(parameters);
    const stretch = (p: number) => (f[18] === 0 ? p : Math.asinh(f[18] * p) / f[19]);
    let p = 0.5;
    if (u[15] === 1) {
      if (value < 0 && f[16] < 0) {
        p = 0.5 * (1 - stretch(Math.min(1, value / f[16])));
      }
      if (value >= 0 && f[17] > 0) {
        p = 0.5 + 0.5 * stretch(Math.min(1, value / f[17]));
      }
    } else {
      p = stretch(Math.max(0, Math.min(1, (value / 2 - f[16] / 2) / (f[17] / 2 - f[16] / 2))));
    }
    return Math.max(0, Math.min(255, Math.floor(p * 255 + 0.5)));
  };
  for (const palette of fieldPalettes) {
    for (const [min, max] of [
      [-2, 3],
      [1, 3],
      [-3, -1],
    ]) {
      for (const boost of palette.kind === 'cyclic' ? [0] : [0, 0.5, 1]) {
        const input = request();
        const prepared = prepareFieldView(root, {
          ...input,
          colorBounds: { min, max },
          look: { ...input.look, palette: palette.id, colorBoost: boost },
        });
        for (const value of [-4, -2, -0.2, 0, 0.3, 1, 2, 4]) {
          expect(
            Math.abs(index(prepared.parameters, value) - paletteIndex(value, min, max, palette.id, boost)),
          ).toBeLessThanOrEqual(1);
        }
        if (palette.id === 'berlin') {
          expect(index(prepared.parameters, 0)).toBe(128);
        }
      }
    }
  }
});

test('camera/look redraw plans reuse classic geometry keys and never request field compute/materialization', () => {
  const a = request(),
    first = prepareFieldView(root, a);
  const cameraOnly = prepareFieldView(root, {
    ...a,
    camera: { x: 0.4, y: 0.7, zoom: 32 },
    raster: { ...a.raster, width: 759, height: 513 },
  });
  expect(cameraOnly.geometryKey).toBe(first.geometryKey);
  const colorsOnly = prepareFieldView(root, {
    ...a,
    colorBounds: { min: -7, max: 9 },
    look: { ...a.look, palette: 'berlin', levels: true, coloredLevels: true },
  });
  expect(colorsOnly.geometryKey).toBe(first.geometryKey);
  expect(
    prepareFieldView(root, { ...a, scalarPolicy: { ...a.scalarPolicy!, threshold: 0.3 } }).geometryKey,
  ).not.toBe(first.geometryKey);
  expect(
    prepareFieldView(root, { ...a, scalarPolicy: { ...a.scalarPolicy!, bounds: { min: -3, max: 4 } } }).lut,
  ).toEqual(first.lut);
  expect([...first.sampling.uniformWords]).toEqual([...cameraOnly.sampling.uniformWords]);
  expect([...new Float32Array(colorsOnly.parameters).slice(16, 18)]).toEqual([-7, 9]);
  const fixed = prepareFieldView(root, {
    ...a,
    look: { ...a.look, colorRange: 'fixed', fixedColorBounds: { min: -9, max: 11 } },
  });
  expect([...new Float32Array(fixed.parameters).slice(16, 18)]).toEqual([-9, 11]);
});

test('resident scalar frame admits classic geometry without CPU extrema and keys it by loan revision', () => {
  const output = { object: 'a', kind: 'scalar', output: 'value' } as const,
    input = { ...request(), output },
    scalarFrame: FieldGpuScalarFrame = {
      input: {
        root,
        selection: { kind: 'scalar', output: 'value' },
      },
      effective: { size: FIELD_GPU_SCALAR_FRAME_ABI.effectiveBytes } as GPUBuffer,
      statistics: { size: FIELD_GPU_SCALAR_FRAME_ABI.statisticsBytes } as GPUBuffer,
      revision: 7,
      identity: {
        generation: { session: 1, document: 1, tick: 2 },
        time: 1 / 30,
        output,
        latticeId: 1,
        policyRevision: 3,
      },
    },
    look = {
      ...input.look,
      overlays: { ...input.look.overlays, contour: true },
    },
    prepare = (revision: number) =>
      prepareFieldView(root, {
        ...input,
        numericBounds: undefined,
        scalarFrame: { ...scalarFrame, revision },
        look,
      });
  const first = prepare(7),
    next = prepare(8);
  expect(next.geometryKey).not.toBe(first.geometryKey);
  expect(() =>
    prepareFieldView(root, {
      ...input,
      numericBounds: undefined,
      look,
    }),
  ).toThrow(/actual finite projected-lattice bounds/);
  expect(() =>
    prepareFieldView(root, {
      ...input,
      numericBounds: undefined,
      scalarFrame: {
        ...scalarFrame,
        input: {
          ...scalarFrame.input,
          selection: { kind: 'scalar', output: 'amplitude', projection: 'phase' },
        },
      },
      look,
    }),
  ).toThrow(/does not match/);
});

test('full levels/grid/point coverage and bounded compact classic geometry have separate costs', () => {
  const a = request(),
    look = {
      ...a.look,
      levels: true,
      levelCount: 16,
      overlays: { ...a.look.overlays, contour: true, grid: true, points: true },
    };
  const p = prepareFieldView({ ...root, n: 1024 }, { ...a, look });
  expect([...new Uint32Array(p.parameters).slice(12, 15)]).toEqual([2, 16, 15]);
  expect(fieldContourBudget(1024)).toEqual({
    cells: 1046529,
    segments: 2093058,
    bytes: 33488928,
    indirectBytes: 16,
    workgroups: 16353,
  });
  expect(fieldContourBudget(1024).bytes + 16).toBeLessThanOrEqual(32 * 1024 ** 2);
  expect(() => prepareFieldView(root, { ...a, look, numericBounds: undefined })).toThrow(
    FieldViewCapabilityError,
  );
  expect(() => prepareFieldView(root, { ...a, look, numericBounds: { min: -1e38, max: 1e38 } })).toThrow(
    FieldViewCapabilityError,
  );
});

test('phase requires a selected wave source while scalar gradient glyphs prepare bounded resident sampling', () => {
  const a = request();
  expect(() => prepareFieldView(root, { ...a, look: { ...a.look, shading: 'mix' } })).toThrow(
    FieldViewCapabilityError,
  );
  expect(() => prepareFieldView(root, { ...a, look: { ...a.look, shading: 'phase' } })).toThrow(
    /enabled wave source in this scalar field/,
  );
  expect(fieldViewCapabilities.supported).toContain('native-wave-phase/coherence');
  expect(fieldViewCapabilities.unsupported).not.toContain('legacy-wave-phasor/compiler-hook');
  const gradient = prepareFieldView(root, { ...a, look: { ...a.look, gradient: true } });
  expect(gradient.gradient).toEqual({ columns: 8, rows: 5 });
  expect(gradient.sampling.uniformWords[0]).toBe(root.sampleOffset);
  expect(fieldViewCapabilities.supported).toContain('gradient-arrow-glyphs');
  expect(fieldViewCapabilities.unsupported).not.toContain('gradient-arrow-glyphs/activation');
  expect(fieldViewCapabilities.unsupported).toContain('phase-gradient-direction/wrap-aware-activation');
  expect(fieldViewCapabilities.unsupported).toContain('phase-gradient-arrow-glyphs/wrap-aware-activation');
  expect(() =>
    prepareFieldView(root, {
      ...a,
      look: { ...a.look, gradient: true },
      scalarPolicy: undefined,
    }),
  ).toThrow(/matching committed scalar policy/);
  expect(() =>
    prepareFieldView(root, {
      ...a,
      look: { ...a.look, gradient: true },
      numericBounds: undefined,
    }),
  ).toThrow(/actual projected-lattice bounds/);
  expect(() =>
    prepareFieldView(
      { ...root, kind: FIELD_GPU_SAMPLE_ABI.vectorKind },
      {
        ...a,
        output: { object: 'v', kind: 'vector', output: 'velocity', meaning: 'velocity' },
        scalarPolicy: undefined,
        look: { ...a.look, gradient: true },
      },
    ),
  ).toThrow(/native scalar output/);
  for (const [cssWidth, cssHeight] of [
    [1200, a.raster.cssHeight],
    [2560, 1440],
    [5120, 2880],
    [8000, 200],
  ]) {
    for (const arrowDensity of [1, 3, 5]) {
      const { columns, rows } = prepareFieldView(root, {
        ...a,
        look: { ...a.look, gradient: true, arrowDensity },
        raster: { ...a.raster, cssWidth, cssHeight },
      }).gradient!;
      expect(columns * rows).toBeLessThanOrEqual(4096 + 2 * Math.sqrt(4096 * (cssWidth / cssHeight)) + 2);
      expect(columns * rows).toBeGreaterThan(0);
    }
  }
  expect(() =>
    prepareFieldView(root, { ...a, look: { ...a.look, shading: 'solid' }, scalarPolicy: undefined }),
  ).toThrow();
  expect(() =>
    prepareFieldView(root, {
      ...a,
      scalarPolicy: { ...a.scalarPolicy!, output: { object: 'other', kind: 'scalar', output: 'value' } },
    }),
  ).toThrow();
  expect(() => prepareFieldView(root, { ...a, colorBounds: { min: 0, max: 1e-40 } })).toThrow(
    FieldViewCapabilityError,
  );
  expect(() =>
    prepareFieldView(root, { ...a, look: { ...a.look, shading: 'direction' }, numericBounds: undefined }),
  ).toThrow(FieldViewCapabilityError);
});

test('flow view preparation retains appearance, scales the established 18×12 density baseline and permits no tracers', () => {
  const input = request(),
    appearance = {
      arrows: true,
      tracers: true,
      arrowDensity: 3,
      arrowColor: '#ff2400',
      tracerColor: '#38c8aa',
      tracerRadiusCss: 2.25,
    };
  const prepared = prepareFieldView(
    { ...root, kind: FIELD_GPU_SAMPLE_ABI.vectorKind },
    {
      ...input,
      output: { object: 'v', kind: 'vector', output: 'velocity', meaning: 'velocity' },
      scalarPolicy: undefined,
      look: { ...input.look, shading: 'shadingNone' },
      flow: { appearance },
    },
  );
  expect(prepared.flow).toMatchObject({
    appearance,
    columns: 18,
    rows: 12,
    arrowColor: [1, 36 / 255, 0, 1],
    tracerColor: [56 / 255, 200 / 255, 170 / 255, 1],
  });
  expect(prepared.flow!.particles).toBeUndefined();
  expect(() =>
    prepareFieldView(root, {
      ...input,
      flow: { appearance },
    }),
  ).toThrow(/native velocity/);
});

test('flow view validates density, color, radius and borrowed committed particle span metadata', () => {
  const input = request(),
    appearance = {
      arrows: true,
      tracers: true,
      arrowDensity: 3,
      arrowColor: '#ff2400',
      tracerColor: '#38c8aa',
      tracerRadiusCss: 2,
    },
    vectorRoot = { ...root, kind: FIELD_GPU_SAMPLE_ABI.vectorKind },
    vectorRequest = {
      ...input,
      output: {
        object: 'v',
        kind: 'vector' as const,
        output: 'velocity' as const,
        meaning: 'velocity' as const,
      },
      scalarPolicy: undefined,
      look: { ...input.look, shading: 'shadingNone' as const },
      flow: { appearance },
    };
  expect(() =>
    prepareFieldView(vectorRoot, {
      ...vectorRequest,
      flow: { appearance: { ...appearance, arrowDensity: 100 } },
    }),
  ).toThrow(/64×64/);
  expect(() =>
    prepareFieldView(vectorRoot, {
      ...vectorRequest,
      flow: { appearance: { ...appearance, arrowColor: 'red' } },
    }),
  ).toThrow(/#rrggbb/);
  expect(() =>
    prepareFieldView(vectorRoot, {
      ...vectorRequest,
      flow: { appearance: { ...appearance, tracerRadiusCss: 1e100 } },
    }),
  ).toThrow(/Float32/);
  const particles = {
    buffer: { size: 16, usage: 0x80 } as GPUBuffer,
    byteOffset: 0,
    byteLength: 16,
    count: 1,
    strideBytes: 16,
    coordinates: 'world-x-right-y-down',
    bounds: 'unit-square',
    layout: 'xy-age-flags',
  } satisfies FlowWebGpuParticleSpan;
  expect(
    prepareFieldView(vectorRoot, {
      ...vectorRequest,
      flow: { appearance, particles },
    }).flow!.particles,
  ).toBe(particles);
  expect(() =>
    prepareFieldView(vectorRoot, {
      ...vectorRequest,
      flow: { appearance, particles: { ...particles, byteLength: 8 } },
    }),
  ).toThrow(/particle span/);
});
