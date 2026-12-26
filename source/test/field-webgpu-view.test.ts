import { expect, expectTypeOf, test } from 'vite-plus/test';

import { sourceSrgbToLinear } from '../colors';
import { createLook, passLook, type PassLook, type PassScale } from '../looks';
import { sceneLookReference } from '../model/field-scenes';
import { squareLattice } from '../model/lattice';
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
  packViewPalettes,
  prepareFieldView as prepareView,
  type FieldAnalyticDisplay,
  type FieldViewRequest,
  type FieldViewRoot,
} from '../runtime/field-webgpu-view';

// Metadata-only stand-in. Pure preparation can inspect size, never read/map GPU values.
const root = {
  buffer: { size: (289 + 1024 ** 2) * 16 } as GPUBuffer,
  sampleOffset: 3,
  lattice: squareLattice(3),
  kind: FIELD_GPU_SAMPLE_ABI.scalarKind,
};
// Preparation reads only the display's layout and loan sizes, so its metadata stands in for a real one.
const display = (spanRoot: FieldViewRoot, output: FieldViewRequest['output'], rootIndex = 0) =>
  ({
    root: spanRoot,
    preparation: {
      rootIndex,
      ownArt:
        rootIndex === 0
          ? ''
          : `fn fp_art_r${rootIndex}(world:vec2<f32>)->FpValue { return FpValue(vec2f(0.0),0u,0.0); }`,
      root: {
        object: output.object,
        sampleOffset: spanRoot.sampleOffset,
        lattice: spanRoot.lattice,
      },
      params: new Float32Array(4),
      inputBufferByteLength: 4,
    },
    parameters: { size: 16, usage: 0x80 } as GPUBuffer,
    sources: [],
  }) as unknown as FieldAnalyticDisplay;
const prepareFieldView = (spanRoot: FieldViewRoot, input: Omit<FieldViewRequest, 'analyticDisplay'>) =>
  prepareView(spanRoot, { ...input, analyticDisplay: display(spanRoot, input.output) });
/** `look` with both scales (the Field's and the lines') changed alike. */
const scaled = (look: PassLook, scale: Partial<PassScale>): PassLook => ({
  ...look,
  fieldScale: { ...look.fieldScale, ...scale },
  lineScale: { ...look.lineScale, ...scale },
});
const request = (): Omit<FieldViewRequest, 'analyticDisplay'> => ({
  output: { object: 'a', output: 'value' },
  look: passLook(createLook('color-field', sceneLookReference('droplets', 1)), {
    object: 'a',
    output: 'value',
  }).look,
  colorBounds: { min: -2, max: 3 },
  scalarPolicy: {
    output: { object: 'a', output: 'value' },
    threshold: 0.2,
    bounds: { min: -1, max: 1 },
    ambiguity: 'center',
  },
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
    const prepared = prepareFieldView(
      { ...root, lattice: squareLattice(n), sampleOffset: 17 ** 2 },
      request(),
    );
    expect(Array.from(prepared.sampling.uniformWords.slice(0, 4))).toEqual([
      289,
      n,
      1,
      FIELD_GPU_SAMPLING_PROJECTION.native,
    ]);
    expect(prepared.fieldBytesRequired).toBe((289 + n * n) * 16);
    expect(prepared.parameters.byteLength).toBe(288);
  }
  expect(() => prepareFieldView({ ...root, sampleOffset: -1 }, request())).toThrow();
  const shifted = { i0: 2, j0: 3, nx: 3, ny: 3, h: 0.35 };
  const transformed = prepareFieldView({ ...root, lattice: shifted }, request());
  expect(transformed.sampling.uniformWords).not.toEqual(
    prepareFieldView(root, request()).sampling.uniformWords,
  );
  const f = new Float32Array(transformed.parameters);
  expect(f[36]).toBeCloseTo(0.35, 6);
  expect(f[38]).toBeCloseTo(0.7, 6);
  expect(f[41]).toBeCloseTo(0.35, 6);
  expect(f[42]).toBeCloseTo(1.05, 6);
  expect(transformed.geometryKey).not.toBe(prepareFieldView(root, request()).geometryKey);
});

test('complex phase-density uses the common phase/density projection codes after component reconstruction', () => {
  const input: Omit<FieldViewRequest, 'analyticDisplay'> = {
    ...request(),
    output: { object: 'psi', output: 'amplitude' },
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
    output: { object: 'v', output: 'velocity', derive: [{ op: 'magnitude' }] },
    scalarPolicy: undefined,
  };
  expect(
    prepareFieldView({ ...root, kind: FIELD_GPU_SAMPLE_ABI.vectorKind }, magnitude).sampling.projection,
  ).toBe(FIELD_GPU_SAMPLING_PROJECTION.magnitude);
});

test('an explicit sibling phase uses its projected samples and validity in the existing Field slot', () => {
  const subject = { object: 'subject', output: 'amplitude' } as const,
    sibling = { object: 'sibling', output: 'amplitude' } as const,
    phase = { ...sibling, derive: [{ op: 'phase' }] } as const,
    subjectRoot = { ...root, kind: FIELD_GPU_SAMPLE_ABI.complexKind },
    siblingRoot = { ...subjectRoot, sampleOffset: root.sampleOffset + 9 },
    siblingDisplay = display(siblingRoot, sibling, 1),
    look = passLook(
      {
        layers: [{ kind: 'field', quantity: phase, draw: 'cyclic' }],
        scales: [],
      },
      subject,
    ).look,
    prepared = prepareFieldView(subjectRoot, {
      ...request(),
      output: subject,
      scalarPolicy: undefined,
      field: { root: siblingRoot, display: siblingDisplay.preparation, ref: phase },
      look,
    });

  expect(prepared.mode).toBe(7);
  expect(prepared.look.shading).toBe('cyclic');
  expect(prepared.look.fieldScale.palette).toBe('twilight');
  expect(prepared.fieldSampling.projection).toBe(FIELD_GPU_SAMPLING_PROJECTION.phase);
  expect(prepared.analytic.code).toContain(
    'fg_project(art_slot_sample(fp_art_r1(world),viewField),viewField)',
  );
  expect(prepared.analytic.code).toContain('var meanValid=v_valid(fv);');
  expect(prepared.fieldBytesRequired).toBe(
    Math.max(
      subjectRoot.sampleOffset + subjectRoot.lattice.nx ** 2,
      siblingRoot.sampleOffset + siblingRoot.lattice.nx ** 2,
    ) * FIELD_GPU_SAMPLE_ABI.sampleStrideBytes,
  );
});

test('the native scalar Field slot exposes its validity as a WGSL bool', () => {
  const output = request().output,
    payload = display(root, output),
    prepared = prepareFieldView(root, {
      ...request(),
      field: {
        root,
        display: payload.preparation,
        ref: output,
        threshold: 0,
        colorBounds: { min: -1, max: 1 },
      },
    });
  expect(prepared.analytic.code).toContain('var meanValid=fv.valid!=0u;');
});

test('the cyclic and linear palette LUTs survive preparation without palette substitutions', () => {
  const twilight = fieldPalettes.find((p) => p.id === 'twilight')!;
  for (const palette of fieldPalettes) {
    const prepared = prepareFieldView(root, {
      ...request(),
      look: scaled(request().look, { palette: palette.id }),
    });
    // The cycle, then the Field's scale, then the lines'.
    const lut = packViewPalettes(prepared.palettes);
    for (let i = 0; i < 1024; i++) {
      const linear = Math.fround(i % 4 === 3 ? palette.rgba[i] / 255 : sourceSrgbToLinear(palette.rgba[i]));
      expect(lut[i]).toBe(Math.fround(twilight.rgba[i] / 255));
      expect(lut[1024 + i]).toBe(linear);
      expect(lut[2048 + i]).toBe(linear);
    }
  }
});

test('packed normalization retains existing Berlin zero pivot, one-sided halves and boost policy', () => {
  // TEST ONLY arithmetic reference for packed policy. It does not execute or certify WGSL.
  const index = (parameters: ArrayBuffer, value: number) => {
    const f = new Float32Array(parameters);
    const stretch = (p: number) => (f[18] === 0 ? p : Math.asinh(f[18] * p) / f[19]);
    let p = 0.5;
    // The lines' scale: colours at words 16-19, mapping and flags (1 diverging) at 52-55, as floats.
    if ((f[55] & 1) === 1) {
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
          look: scaled(input.look, { palette: palette.id, boost }),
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
    look: { ...scaled(a.look, { palette: 'berlin' }), levels: true, coloredLevels: true },
  });
  expect(colorsOnly.geometryKey).toBe(first.geometryKey);
  expect(
    prepareFieldView(root, { ...a, scalarPolicy: { ...a.scalarPolicy!, threshold: 0.3 } }).geometryKey,
  ).not.toBe(first.geometryKey);
  expect(
    prepareFieldView(root, { ...a, scalarPolicy: { ...a.scalarPolicy!, bounds: { min: -3, max: 4 } } })
      .palettes,
  ).toEqual(first.palettes);
  expect([...first.sampling.uniformWords]).toEqual([...cameraOnly.sampling.uniformWords]);
  expect([...new Float32Array(colorsOnly.parameters).slice(16, 18)]).toEqual([-7, 9]);
  const fixed = prepareFieldView(root, {
    ...a,
    look: scaled(a.look, { colorRange: 'fixed', fixedBounds: { min: -9, max: 11 } }),
  });
  expect([...new Float32Array(fixed.parameters).slice(16, 18)]).toEqual([-9, 11]);
});

test('resident scalar frame admits classic geometry without CPU extrema and keys it by loan revision', () => {
  const output = { object: 'a', output: 'value' } as const,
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
        channel: 'living/0/a',
        generation: { session: 1, document: 1, update: 2 },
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
        scalarFrame: { ...scalarFrame, revision },
        look,
      });
  const first = prepare(7),
    next = prepare(8);
  expect(next.geometryKey).not.toBe(first.geometryKey);
  expect(() =>
    prepareFieldView(root, {
      ...input,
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
  const p = prepareFieldView({ ...root, lattice: squareLattice(1024) }, { ...a, look });
  // Coloured levels (bit 8) do not apply on heatmap; Fade unresolved (bit 4096) is on when the Look leaves it out.
  expect([...new Uint32Array(p.parameters).slice(12, 15)]).toEqual([2, 16, 4096 | 7]);
  expect(fieldContourBudget(1024)).toEqual({
    cells: 1046529,
    segments: 2093058,
    bytes: 33488928,
    indirectBytes: 16,
    workgroups: 16353,
  });
  expect(fieldContourBudget(1024).bytes + 16).toBeLessThanOrEqual(32 * 1024 ** 2);
});

test('Fade unresolved follows the Look, and supersampling packs its samples per axis or is refused', () => {
  const a = request(),
    bits = (extra: Partial<FieldViewRequest>) =>
      new Uint32Array(prepareFieldView(root, { ...a, ...extra }).parameters)[14] & ~2047;
  expect(bits({})).toBe(4096);
  expect(bits({ look: { ...a.look, fadeUnresolved: false } })).toBe(0);
  expect(bits({ look: { ...a.look, fadeUnresolved: false }, supersampling: 2 })).toBe(1 << 13);
  expect(bits({ supersampling: 4 })).toBe(4096 | (2 << 13));
  expect(() => bits({ supersampling: 3 as never })).toThrow(/Supersampling/);
});

test('phase requires a selected wave source while scalar gradient glyphs prepare bounded resident sampling', () => {
  const a = request();
  expect(() => prepareFieldView(root, { ...a, look: { ...a.look, shading: 'mix' } })).toThrow();
  expect(() => prepareFieldView(root, { ...a, look: { ...a.look, shading: 'phase' } })).toThrow(
    /enabled wave source in this scalar field/,
  );
  const gradient = prepareFieldView(root, { ...a, look: { ...a.look, gradient: true } });
  expect(gradient.gradient!.grid).toMatchObject({ columns: 10, rows: 7 });
  expect(gradient.sampling.uniformWords[0]).toBe(root.sampleOffset);
  expect(() =>
    prepareFieldView(root, {
      ...a,
      look: { ...a.look, gradient: true },
      scalarPolicy: undefined,
    }),
  ).toThrow(/matching committed scalar policy/);
  expect(() =>
    prepareFieldView(
      { ...root, kind: FIELD_GPU_SAMPLE_ABI.vectorKind },
      {
        ...a,
        output: { object: 'v', output: 'velocity', meaning: 'velocity' },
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
      }).gradient!.grid;
      // One spare column and row cover the edges, so thin windows run a little over.
      expect(columns * rows).toBeLessThanOrEqual(
        (4096 + 2 * Math.sqrt(4096 * (cssWidth / cssHeight)) + 2) * 1.25,
      );
      expect(columns * rows).toBeGreaterThan(0);
    }
  }
  expect(() =>
    prepareFieldView(root, { ...a, look: { ...a.look, shading: 'solid' }, scalarPolicy: undefined }),
  ).toThrow();
  expect(() => prepareFieldView(root, { ...a, colorBounds: { min: 0, max: 1e-40 } })).toThrow();
});

test('flow view preparation retains appearance and scales the established 18×12 density baseline', () => {
  const input = request(),
    appearance = { arrows: true, arrowDensity: 3, arrowColor: '#ff2400' };
  const prepared = prepareFieldView(
    { ...root, kind: FIELD_GPU_SAMPLE_ABI.vectorKind },
    {
      ...input,
      output: { object: 'v', output: 'velocity', meaning: 'velocity' },
      scalarPolicy: undefined,
      look: { ...input.look, shading: 'shadingNone' },
      flow: { appearance },
    },
  );
  expect(prepared.flow).toMatchObject({
    appearance,
    grid: { columns: 20, rows: 14 },
    arrowColor: [1, 36 / 255, 0, 1],
  });
  expect(() =>
    prepareFieldView(root, {
      ...input,
      flow: { appearance },
    }),
  ).toThrow(/native velocity/);
});

test('flow view validates arrow density and color', () => {
  const input = request(),
    appearance = { arrows: true, arrowDensity: 3, arrowColor: '#ff2400' },
    vectorRoot = { ...root, kind: FIELD_GPU_SAMPLE_ABI.vectorKind },
    vectorRequest = {
      ...input,
      output: {
        object: 'v',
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
});
