import { expect, test, vi } from 'vite-plus/test';
import { page, userEvent } from 'vite-plus/test/browser';

import type { MainController } from '../../app/main-controller';
import { mountMainExplorer } from '../../app/main-explorer';
import { descendants } from '../../app/output-choices';
import type { FieldDocument } from '../../model/field-document';
import { sameFieldGeneration } from '../../model/field-generation';
import { decodeFieldRecipe } from '../../model/field-recipe';
import { createFieldScene } from '../../model/field-scenes';
import { activeView, viewQuantities, withViewSamples } from '../../model/field-workspace';
import type { LoopProbe } from '../../model/loop-probe';
import { viewWorldToCss } from '../../model/view-transform';
import { openMoreTools, openPanel } from '../fixtures/explorer-shell';
import { applied } from '../fixtures/frame-pump';
import { browserScreenshotPath } from './browser-artifact-path';

type Vertices = LoopProbe['vertices'];

const velocity = { object: 'vortex-flow', output: 'velocity', meaning: 'velocity' } as const;
const magnitude = {
  object: velocity.object,
  output: velocity.output,
  derive: [{ op: 'magnitude' }],
} as const;
const button = (name: string) => page.getByRole('button', { name, exact: true });
const loopPanel = () => page.getByRole('region', { name: 'Loop probe readout' });

const cases = [
  {
    name: 'Stokes',
    vertices: [
      [0.176, 0.423],
      [0.245, 0.367],
      [0.388, 0.392],
      [0.431, 0.501],
      [0.367, 0.629],
      [0.207, 0.601],
    ],
    boundary: 'circulation',
    enclosed: 'curl',
    expected: 0.307,
  },
  {
    name: 'Gauss',
    vertices: [
      [0.13, 0.4],
      [0.33, 0.4],
      [0.33, 0.6],
      [0.13, 0.6],
    ],
    boundary: 'flux',
    enclosed: 'divergence',
    expected: 0.296,
  },
] as const;

// Test files share the browser's storage: a setting changed here must not reach another file.
function mount(host: HTMLDivElement, scene: ReturnType<typeof createFieldScene>, samples = 64) {
  return mountMainExplorer(
    host,
    {
      ...scene,
      workspace: withViewSamples(
        {
          ...scene.workspace,
          camera: { x: 0.5, y: 0.5, zoom: 1 },
          playback: { ...scene.workspace.playback, playing: false },
          probes: { point: null, line: null, recording: false },
        },
        [0],
        samples,
      ),
    },
    { getItem: () => null, setItem: () => {} },
  );
}

async function draw(controller: MainController, host: HTMLElement, vertices: Vertices) {
  const stage = page.elementLocator(host.querySelector<HTMLElement>('.explorer-stage[data-view="0"]')!);
  const { view } = controller.presentedScene(0)!;
  for (const [index, [x, y]] of vertices.entries()) {
    const position = viewWorldToCss(view, { x, y });
    if (index === vertices.length - 1) {
      await stage.dblClick({ position });
    } else {
      await stage.click({ position });
    }
  }
  await expect.poll(() => controller.workspace.value.probes.loop?.vertices.length).toBe(vertices.length);
}

async function vector(controller: MainController, fixture: (typeof cases)[number], samples: number) {
  await expect
    .poll(
      () => {
        const reading = controller.loopReading.value;
        const current = controller.presentedScene(0);
        return reading?.kind === 'vector' &&
          current &&
          reading.generation.session === current.commit.generation.session &&
          reading.generation.document === current.commit.generation.document &&
          reading.generation.update === current.commit.generation.update
          ? reading.lattice.h
          : undefined;
      },
      { timeout: 8_000 },
    )
    .toBe(1 / samples);
  const reading = controller.loopReading.value!;
  if (reading.kind !== 'vector') {
    throw Error('Expected a stamped vector Loop reading.');
  }
  expect(reading.output).toEqual(velocity);
  expect(reading.view).toBe(0);
  expect(reading.time).toBe(controller.presentedScene(0)!.commit.time);
  const boundary = reading[fixture.boundary],
    area = reading[fixture.enclosed];
  expect(boundary).not.toBeNull();
  expect(area).not.toBeNull();
  console.info('loop theorem', { name: fixture.name, h: reading.lattice.h, boundary, area });
  expect(Math.abs(boundary! - fixture.expected)).toBeLessThan(0.01);
  expect(Math.abs(boundary! - area!) / Math.abs(boundary!)).toBeLessThan(0.02);
  return reading;
}

for (const fixture of cases) {
  test(`desktop Loop reads ${fixture.name} on both accepted lattice steps`, { timeout: 45_000 }, async () => {
    await page.viewport(1440, 900);
    const scene = createFieldScene('field-vortex');
    const document: FieldDocument =
      fixture.name === 'Stokes'
        ? structuredClone(scene.document)
        : JSON.parse(JSON.stringify(scene.document).replace('"kernel":"vortex"', '"kernel":"dipole"'));
    if (fixture.name === 'Stokes') {
      descendants(document.root).find((node) => node.id === velocity.object)!.frame.x = 0.3;
    }
    const host = window.document.createElement('div');
    window.document.body.append(host);
    const mounted = mount(host, {
      ...scene,
      document:
        fixture.name === 'Stokes' ? { ...document, symmetry: { mirrors: 1, twins: 'same' } } : document,
      workspace: {
        ...scene.workspace,
        viewState: {
          ...scene.workspace.viewState,
          views: [{ ...scene.workspace.viewState.views[0], ...viewQuantities(velocity) }],
        },
      },
    });
    const { controller } = mounted;
    try {
      await controller.ready;
      controller.setDisplay({ ...controller.display.value, analysisCells: 12_500, morphSeconds: 0 });
      await applied(controller);
      if (fixture.name === 'Stokes') {
        await userEvent.keyboard('l');
        await expect.poll(() => controller.workspace.value.tool).toBe('line');
      }
      await userEvent.keyboard('{Shift>}L{/Shift}');
      await expect.poll(() => controller.workspace.value.tool).toBe('loop');
      await draw(controller, host, fixture.vertices);
      const geometry = controller.workspace.value.probes.loop!;
      const fine = await vector(controller, fixture, 64);
      if (fixture.name === 'Stokes') {
        await expect
          .poll(() => loopPanel().element().textContent, { timeout: 2_000 })
          .toContain('Enclosed curl');
        await page.screenshot({ path: browserScreenshotPath('loop-desktop-stokes.png') });

        controller.handle({ kind: 'select-output', views: [0], output: magnitude });
        await expect
          .poll(() => activeView(controller.acceptedView.workspace, 0)?.subject, { timeout: 8_000 })
          .toEqual(magnitude);
        await expect
          .poll(
            () => {
              const reading = controller.loopReading.value;
              const scene = controller.presentedScene(0);
              return {
                reading,
                current:
                  !!reading && !!scene && sameFieldGeneration(reading.generation, scene.commit.generation),
                failure: controller.loopFailure.value,
                acceptedSubject: activeView(controller.acceptedView.workspace, 0)?.subject,
                status: controller.status.value,
                controllerError: controller.error.value,
              };
            },
            { timeout: 8_000 },
          )
          .toMatchObject({
            reading: { kind: 'scalar', output: magnitude, gradient: 0, lattice: { h: 1 / 64 } },
            current: true,
            failure: null,
            acceptedSubject: magnitude,
          });
        expect(controller.workspace.value.probes.loop).toEqual(geometry);
        await expect
          .poll(() => loopPanel().element().textContent, { timeout: 2_000 })
          .toContain('Gradient line integral');
        controller.handle({ kind: 'select-output', views: [0], output: velocity });
        await vector(controller, fixture, 64);
      }
      openPanel('Measure');
      openMoreTools();
      await button('Zoom out').click();
      const coarse = await vector(controller, fixture, 32);
      expect(coarse.geometryRevision).toBeGreaterThan(fine.geometryRevision);
      expect(controller.workspace.value.probes.loop).toEqual(geometry);

      if (fixture.name === 'Gauss') {
        await expect
          .poll(() => loopPanel().element().textContent, { timeout: 2_000 })
          .toContain('Enclosed divergence');
        await button('Refresh readings').click();
        await expect
          .poll(
            () => {
              const reading = controller.loopReading.value;
              return reading !== coarse ? reading : null;
            },
            { timeout: 8_000 },
          )
          .toMatchObject({
            generation: coarse.generation,
            geometryRevision: coarse.geometryRevision,
            lattice: coarse.lattice,
            time: coarse.time,
            flux: coarse.flux,
            divergence: coarse.divergence,
          });
        await page.screenshot({ path: browserScreenshotPath('loop-desktop-gauss.png') });
        return;
      }

      const stage = page.elementLocator(host.querySelector<HTMLElement>('.explorer-stage[data-view="0"]')!);
      const pending = host.querySelector('.explorer-probe-overlay')!;
      await stage.click({
        position: viewWorldToCss(controller.presentedScene(0)!.view, { x: 0.5, y: 0.66 }),
      });
      expect(pending.getAttribute('data-loop-draft')).toBe('true');
      await userEvent.keyboard('{Escape}');
      await expect.poll(() => pending.getAttribute('data-loop-draft')).toBeNull();
      expect(controller.workspace.value.probes.loop).toEqual(geometry);

      const handle = button('Move loop vertex 1');
      await handle.dropTo(stage, {
        targetPosition: viewWorldToCss(controller.presentedScene(0)!.view, { x: 0.19, y: 0.43 }),
      });
      await expect
        .poll(() => controller.workspace.value.probes.loop?.vertices[0])
        .not.toEqual(geometry.vertices[0]);

      let saved: Blob | undefined;
      const nativeObjectUrl = URL.createObjectURL;
      const save = vi.spyOn(URL, 'createObjectURL').mockImplementation((blob) => {
        if (blob instanceof Blob && blob.type === 'application/json') {
          saved = blob;
        }
        return nativeObjectUrl(blob);
      });
      try {
        const edited = controller.workspace.value.probes.loop;
        openPanel('Physics');
        const recipes = page.getByRole('region', { name: 'Recipes', exact: true });
        await recipes.getByRole('button', { name: 'Save JSON', exact: true }).click();
        await expect.poll(() => saved).toBeDefined();
        const data = await saved!.text();
        expect(decodeFieldRecipe(data).workspace.probes.loop).toEqual(edited);
        await button('Remove loop probe').click();
        expect(controller.workspace.value.probes.loop).toBeUndefined();
        await recipes
          .getByLabelText('Recipe JSON file', { exact: true })
          .upload(new File([data], 'loop.json', { type: 'application/json' }));
        await recipes.getByRole('button', { name: 'Open recipe', exact: true }).click();
        await expect.poll(() => controller.workspace.value.probes.loop).toEqual(edited);
      } finally {
        save.mockRestore();
      }

      controller.setDisplay({ ...controller.display.value, analysisCells: 500_000 });
      const workspace = withViewSamples(controller.workspace.value, [0], 256);
      controller.setWorkspace({
        ...workspace,
        probes: {
          ...workspace.probes,
          loop: {
            view: 0,
            vertices: [
              [0.08, 0.1],
              [0.9, 0.1],
              [0.9, 0.9],
              [0.08, 0.9],
            ],
          },
        },
      });
      await applied(controller);
      await expect.poll(() => controller.loopReading.value?.lattice.h).toBe(1 / 256);
      const frames = new Set<number>(),
        reads = new Set<number>();
      const offFrame = controller.presentedScenes.subscribe((presented) => {
        const frame = presented.get(0)?.commit;
        if (frame && frame.time > 0) {
          frames.add(frame.generation.update);
        }
      });
      const offRead = controller.loopReading.subscribe((reading) => {
        if (reading?.kind === 'vector' && reading.time > 0 && reading.lattice.h === 1 / 256) {
          reads.add(reading.generation.update);
        }
      });
      try {
        const started = performance.now();
        await button('Play').click();
        await expect.poll(() => frames.size >= 12 && reads.size >= 2, { timeout: 4_000 }).toBe(true);
        console.info('loop live cadence', {
          frames: frames.size,
          reads: reads.size,
          milliseconds: performance.now() - started,
        });
        await button('Pause').click();
      } finally {
        offFrame();
        offRead();
      }
    } finally {
      mounted.dispose();
      host.remove();
    }
  });
}

test(
  'desktop Loop distinguishes valid uniform scalar and masked Wave boundaries',
  { timeout: 35_000 },
  async () => {
    await page.viewport(1440, 900);
    const host = document.createElement('div');
    document.body.append(host);
    try {
      for (const scene of ['paint-empty', 'grid-double-slit'] as const) {
        const mounted = mount(host, createFieldScene(scene), 128);
        const { controller } = mounted;
        try {
          await controller.ready;
          await applied(controller);
          controller.setProbes({
            point: null,
            line: null,
            recording: false,
            loop: {
              view: 0,
              vertices: [
                [0.35, 0.2],
                [0.53, 0.2],
                [0.49, 0.29],
              ],
            },
          });
          await expect
            .poll(() => controller.loopReading.value, { timeout: 8_000 })
            .toMatchObject({ kind: 'scalar', gradient: scene === 'paint-empty' ? 0 : null });
          await expect
            .element(loopPanel().getByRole('status'))
            .toHaveTextContent(scene === 'paint-empty' ? '0' : 'Unavailable');
        } finally {
          mounted.dispose();
        }
      }
    } finally {
      host.remove();
    }
  },
);
