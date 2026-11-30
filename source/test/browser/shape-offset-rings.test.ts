import { expect, test } from 'vite-plus/test';
import { page } from 'vite-plus/test/browser';

import { initialMainRecipe } from '../../app/main-controller';
import { mountMainExplorer } from '../../app/main-explorer';
import { createLook, passLook, patchLook } from '../../looks';
import { validateFieldDocument } from '../../model/field-document';
import { createShapeUnionScene } from '../../model/field-scenes';
import { withPolicy, subjectPolicy } from '../../model/field-workspace';
import { squareLattice } from '../../model/lattice';
import { createViewTransform, viewCssToWorld } from '../../model/view-transform';
import { createOrderedFieldProgram, prepareFieldProgram } from '../../runtime/field-plan';
import { createFieldWebGpu } from '../../runtime/field-webgpu';
import { createFieldWebGpuQueries } from '../../runtime/field-webgpu-queries';
import { createFieldWebGpuView, type FieldViewRequest } from '../../runtime/field-webgpu-view';
import { prepareFieldDisplayWgsl, prepareFieldWgsl } from '../../runtime/field-wgsl';
import { createSpatialState } from '../../runtime/spatial-state';
import { createWebGpuContext } from '../../runtime/webgpu-context';
import { applied } from '../fixtures/frame-pump';
import { browserScreenshotPath } from './browser-artifact-path';

const boxRef = { object: 'box', output: 'value' } as const;
const unionRef = { object: 'shapes', output: 'value' } as const;
const spacing = 0.04;
const bounds = { min: -0.5, max: 0.5 };

function shapedDocument() {
  const { document } = createShapeUnionScene();
  const shapes = document.root.children[0];
  if (shapes.kind !== 'group') {
    throw Error('Shape fixture needs its group');
  }
  const children = shapes.children.map((node) =>
    node.kind === 'field' && node.id === boxRef.object
      ? {
          ...node,
          frame: { x: 0.5, y: 0.5, rotation: 0, size: 0.25 },
          producer: { kind: 'shape' as const, shape: 'box' as const, aspect: 1 },
          offset: 0.025,
        }
      : node,
  );
  return { ...document, root: { ...document.root, children: [{ ...shapes, children }] } };
}

test('exact rings read the native Lines slot and its GPU threshold, including real inset box corners', async () => {
  const context = await createWebGpuContext();
  try {
    const view = await createFieldWebGpuView(context);
    const evaluator = createFieldWebGpu(context);
    const query = await createFieldWebGpuQueries(context);
    const size = 161;
    const target = context.device.createTexture({
      kind: '2d',
      size: [size, size],
      format: context.capabilities.canvasFormat,
      usage: ['render_attachment', 'copy_src'],
    });
    try {
      const document = shapedDocument();
      const lattice = squareLattice(23);
      const program = createOrderedFieldProgram(document, validateFieldDocument(document), [
        { ref: unionRef, lattice },
        { ref: boxRef, lattice },
      ]);
      const prepared = prepareFieldProgram(program, document, createSpatialState(document.root), []);
      await evaluator.evaluate(prepareFieldWgsl(prepared));
      const root = evaluator.output(0);
      const box = evaluator.output(1);
      const boxDisplay = prepareFieldDisplayWgsl(prepared, 1);
      const gpuFrame = await query.updateScalarFrame(
        { root: box, selection: boxDisplay.root.nativeSelection },
        {
          rule: 'relative',
          fraction: 0.5,
          autoRange: false,
          autoLevel: false,
          threshold: 0.075,
          bounds,
          applyManualBounds: true,
          applyManualThreshold: true,
          sceneSeconds: 0,
          attackSeconds: 0,
          holdSeconds: 0,
          memorySeconds: 0,
        },
        {
          channel: '0/box',
          generation: { session: 1, document: 1, update: 0 },
          time: 0,
          output: boxRef,
          latticeId: 1,
          policyRevision: 1,
        },
      );
      const look = passLook(createLook('outline'), unionRef).look;
      const request: FieldViewRequest = {
        output: unionRef,
        analyticDisplay: {
          root,
          preparation: prepareFieldDisplayWgsl(prepared, 0),
          parameters: evaluator.parameters(),
          sources: [],
        },
        lines: { root: box, display: boxDisplay },
        look: {
          ...look,
          shading: 'shadingNone',
          overlays: { ...look.overlays, contour: false },
          offsetRings: true,
          offsetRingCount: 3,
          offsetRingSpacing: spacing,
        },
        // Deliberately stale host value. The accepted GPU scalar frame owns the line.
        scalarPolicy: { output: boxRef, threshold: 0, bounds, ambiguity: 'center' },
        scalarFrame: gpuFrame,
        colorBounds: bounds,
        camera: { x: 0.5, y: 0.5, zoom: 1 },
        raster: { width: size, height: size, cssWidth: size, cssHeight: size },
      };
      const render = async (changed: Partial<FieldViewRequest> = {}) => {
        await view.render(root, { ...request, ...changed }, () => target.gpu);
        expect(context.failure?.message).toBeUndefined();
        return target.read({ mipLevel: 0, region: 'all' });
      };
      const blank = await render({ look: { ...request.look, offsetRings: false } });
      const checkSquare = (bytes: Uint8Array, half: number) => {
        const transform = createViewTransform(request.camera, request.raster);
        let hits = 0,
          misses = 0;
        for (let y = 0; y < size; y++) {
          for (let x = 0; x < size; x++) {
            const world = viewCssToWorld(transform, { x: x + 0.5, y: y + 0.5 });
            const dx = Math.abs(world.x - 0.5) - half;
            const dy = Math.abs(world.y - 0.5) - half;
            const distance = Math.hypot(Math.max(0, dx), Math.max(0, dy)) + Math.min(0, Math.max(dx, dy));
            const ring = Math.round(Math.abs(distance) / spacing);
            const away = Math.abs(Math.abs(distance) - ring * spacing) * transform.pixelsPerWorld;
            const at = 4 * (y * size + x);
            const lit = [0, 1, 2].some((channel) => Math.abs(bytes[at + channel] - blank[at + channel]) > 12);
            if (ring > 0 && ring <= 3 && away < 0.2) {
              hits++;
              misses += lit ? 0 : 1;
            } else if (away > 1.4 || ring === 0 || ring > 3) {
              misses += lit ? 1 : 0;
            }
          }
        }
        expect(hits).toBeGreaterThan(100);
        expect(misses).toBe(0);
      };
      checkSquare(await render(), 0.2);
      checkSquare(await render({ contourAt: 0.025 }), 0.25);
      expect(await render({ contourAt: 0.275 })).toEqual(blank);
      expect(await render({ contourAt: 0.3 })).toEqual(blank);
      expect(view.stats).toMatchObject({ contourComputeCount: 0, ringFloodCount: 0 });
      await render({ xray: true });
      expect(view.stats).toMatchObject({ contourComputeCount: 1, ringFloodCount: 0 });
      await render({ contourMode: 'marching-squares' });
      expect(view.stats).toMatchObject({ contourComputeCount: 1, ringFloodCount: 1 });
      await render({
        lines: undefined,
        scalarFrame: undefined,
        scalarPolicy: { output: unionRef, threshold: 0, bounds, ambiguity: 'center' },
      });
      expect(view.stats).toMatchObject({ contourComputeCount: 2, ringFloodCount: 2 });
    } finally {
      target.destroy();
      query.dispose();
      evaluator.dispose();
      view.dispose();
    }
  } finally {
    context.dispose();
  }
});

test('Explorer mounts independent Shape rings and updates them when the Lines threshold changes', async () => {
  await page.viewport(1440, 900);
  const initial = initialMainRecipe('shape-union');
  initial.document = shapedDocument();
  const view = initial.workspace.viewState.views[0]!;
  const setup = withPolicy(view, boxRef, {
    ...subjectPolicy(view)!,
    threshold: 0.075,
    autoThreshold: false,
    rangeMode: 'manual',
    bounds,
  });
  initial.workspace = {
    ...initial.workspace,
    playback: { playing: false, speed: 1 },
    viewState: {
      ...initial.workspace.viewState,
      views: [
        {
          ...setup,
          look: patchLook(setup.look, {
            layers: {
              field: { hidden: true },
              contours: {
                quantity: boxRef,
                levels: undefined,
                threshold: { color: '#ffffff' },
                rings: { spacing, count: 3, width: 2, glow: 0 },
              },
            },
          }),
        },
      ],
    },
  };
  const host = document.createElement('div');
  document.body.append(host);
  const mounted = mountMainExplorer(host, initial);
  const { controller } = mounted;
  try {
    await controller.ready;
    await applied(controller);
    const read = () => controller.getQuantityControls(view.id, boxRef)?.threshold;
    await expect.poll(read).toBeCloseTo(0.075, 4);
    const canvas = host.querySelector('canvas')!;
    const before = await page.screenshot({ element: canvas, base64: true, save: false });
    controller.setScalarThreshold([view.id], 0.025, boxRef);
    await expect.poll(read).toBeCloseTo(0.025, 4);
    await applied(controller);
    expect(await page.screenshot({ element: canvas, base64: true, save: false })).not.toBe(before);
    expect(controller.acceptedView.workspace.viewState.views[0]?.subject.object).toBe(unionRef.object);
    expect(controller.error.value).toBe('');
    await page.screenshot({ path: browserScreenshotPath('shape-offset-rings.png'), element: host });
  } finally {
    mounted.dispose();
    host.remove();
  }
});
