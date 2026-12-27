import { afterEach, expect, test, vi } from 'vite-plus/test';
import { page } from 'vite-plus/test/browser';

import { initialMainRecipe } from '../../app/main-controller';
import { mountMainExplorer } from '../../app/main-explorer';
import type { FieldObjectDefinition } from '../../model/field-document';
import { viewWorldToCss } from '../../model/view-transform';
import { fieldSessionOutputFor, type FieldSession } from '../../runtime/field-session';
import { applied } from '../fixtures/frame-pump';

let host: HTMLDivElement | undefined;
let mounted: ReturnType<typeof mountMainExplorer> | undefined;

afterEach(() => {
  mounted?.dispose();
  host?.remove();
  mounted = undefined;
  host = undefined;
});

/** Opens a scene paused, as a visitor finds it: no tool chosen, nothing selected. */
async function open(sceneId: string) {
  await page.viewport(1280, 900);
  const initial = initialMainRecipe(sceneId);
  initial.workspace = { ...initial.workspace, playback: { playing: false, speed: 1 } };
  host = document.createElement('div');
  host.style.width = '100%';
  document.body.append(host);
  mounted = mountMainExplorer(host, initial);
  const { controller } = mounted;
  await controller.ready;
  await applied(controller);
  await expect.poll(() => controller.presentedScene(0)).toBeTruthy();
  expect(controller.workspace.value.tool).toBe('pan');
  return controller;
}

const find = (node: FieldObjectDefinition, id: string): FieldObjectDefinition | undefined =>
  node.id === id
    ? node
    : node.kind === 'group'
      ? node.children.map((child) => find(child, id)).find(Boolean)
      : undefined;
const frameOf = (id: string) => find(mounted!.controller.acceptedView.document.root, id)!.frame;
const stageOf = (surface: number) =>
  host!.querySelectorAll<HTMLElement>('[aria-label^="Field canvas"]')[surface];

/** Client coordinates of a world point in view `surface`. */
function at(x: number, y: number, surface = 0) {
  const { view } = mounted!.controller.presentedScene(surface)!,
    bounds = stageOf(surface).getBoundingClientRect(),
    css = viewWorldToCss(view, { x, y });
  return { x: bounds.left + css.x, y: bounds.top + css.y };
}

type Point = Readonly<{ x: number; y: number }>;
const fire = (type: string, point: Point, options: PointerEventInit = {}, surface = 0) =>
  stageOf(surface).dispatchEvent(
    new PointerEvent(type, {
      bubbles: true,
      pointerId: 7,
      button: 0,
      clientX: point.x,
      clientY: point.y,
      ...options,
    }),
  );
async function drag(from: Point, by: Point, options: PointerEventInit = {}, surface = 0) {
  const to = { x: from.x + by.x, y: from.y + by.y };
  fire('pointerdown', from, options, surface);
  fire('pointermove', to, options, surface);
  fire('pointerup', to, options, surface);
  // Else the app keeps reading the value under the pointer, and a busy GPU leaves a test's own reading no turn.
  fire('pointerleave', to, options, surface);
  await applied(mounted!.controller);
}
const undo = async () => {
  await expect.poll(() => mounted!.controller.canUndo).toBe(true);
  mounted!.controller.undo();
  await applied(mounted!.controller);
};

test('the default tool drags the cylinder by its edge and pans everywhere else', async () => {
  const controller = await open('grid-fluid-cylinder');
  const [disc, wasSelected] = ['cylinder-disc', 'dye-bar-0'];
  controller.selectObject(wasSelected);
  await applied(controller);
  const start = frameOf(disc),
    camera = controller.workspace.value.camera,
    edge = () => at(frameOf(disc).x + 0.9 * start.size, frameOf(disc).y);

  fire('pointermove', edge());
  await expect.poll(() => stageOf(0).dataset.grab).toBe('over');
  expect(host!.querySelector(`[data-grab-target="${disc}"]`)).not.toBeNull();

  // Under the drag threshold it stays a click, which selects and moves nothing.
  await drag(edge(), { x: 2, y: 1 });
  expect(frameOf(disc)).toEqual(start);
  expect(controller.workspace.value.selection).toEqual([disc]);
  controller.selectObject(wasSelected);
  await applied(controller);

  await drag(edge(), { x: 80, y: 40 });
  await expect.poll(() => frameOf(disc).x).toBeGreaterThan(start.x + 0.05);
  expect(frameOf(disc).y).toBeGreaterThan(start.y + 0.02);
  expect(controller.workspace.value.selection).toEqual([wasSelected]);
  expect(controller.workspace.value.camera).toEqual(camera);
  await undo();
  expect(frameOf(disc)).toEqual(start);
  expect(controller.canUndo).toBe(false);

  // Empty space beside the channel pans, and so do Shift and the middle button on the cylinder and in the flow.
  for (const [from, options] of [
    [at(0.7, -0.1), {}],
    [at(0.7, 0.2), { shiftKey: true }],
    [at(0.7, 0.2), { button: 1 }],
    [edge(), { shiftKey: true }],
    [edge(), { button: 1 }],
  ] as const) {
    const before = controller.workspace.value.camera;
    await drag(from, { x: 60, y: 0 }, options);
    expect(controller.workspace.value.camera.x).toBeLessThan(before.x - 0.02);
    controller.setWorkspace({ ...controller.workspace.value, camera });
    await applied(controller);
  }
  expect(frameOf(disc)).toEqual(start);
});

test('a drag in the air stirs it, one on the radiator moves that, and two fingers move the view', async () => {
  const controller = await open('grid-fluid-room'),
    { session } = controller as unknown as { session: FieldSession },
    camera = controller.workspace.value.camera,
    radiator = frameOf('room-radiator');
  /** The air's speed upwards, far from everything that drives it. */
  const rise = async () => {
    const { commit, workspace } = controller.acceptedView,
      output = fieldSessionOutputFor(commit!.outputs, workspace.viewState.views[0].subject)!.descriptor,
      result = await session.observe(
        {
          view: 0,
          kind: 'samples',
          output: output.ref,
          latticeId: output.lattice.id,
          policyRevision: 0,
          geometryRevision: 0,
          points: [[0.55, 0.4]],
        },
        commit!.generation.document,
      );
    return result.kind === 'samples' ? -result.samples[0].components[1] : undefined;
  };
  // Polled: the room's own probe may be reading, and the session takes one capture at a time.
  await expect.poll(async () => Math.abs((await rise())!)).toBeLessThan(0.01);
  await drag(at(0.55, 0.5), { x: 0, y: at(0.55, 0.4).y - at(0.55, 0.5).y });
  controller.handle({ kind: 'step' });
  await expect.poll(rise).toBeGreaterThan(0.05);
  expect(controller.workspace.value.camera).toEqual(camera);

  await drag(at(radiator.x, radiator.y), { x: -60, y: 0 });
  await expect.poll(() => frameOf('room-radiator').x).toBeLessThan(radiator.x - 0.03);
  expect(controller.workspace.value.camera).toEqual(camera);

  // Two fingers spread to twice their distance about a middle that moves right.
  const finger = (type: string, pointerId: number, x: number) =>
    fire(type, { x, y: 400 }, { pointerId, pointerType: 'touch', isPrimary: pointerId === 1 });
  finger('pointerdown', 1, 600);
  finger('pointerdown', 2, 700);
  finger('pointermove', 1, 580);
  finger('pointermove', 2, 780);
  finger('pointerup', 1, 580);
  finger('pointermove', 2, 900);
  finger('pointerup', 2, 900);
  await applied(controller);
  expect(controller.workspace.value.camera.zoom).toBeCloseTo(2 * camera.zoom, 5);
  expect(controller.workspace.value.camera.x).not.toBeCloseTo(camera.x, 2);
});

test('Escape and a scene switch end a drag', async () => {
  const controller = await open('grid-fluid-cylinder');
  const from = at(0.3, 0.5);
  fire('pointerdown', from);
  fire('pointermove', { x: from.x + 40, y: from.y });
  await applied(controller);
  const held = frameOf('cylinder-disc');
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  fire('pointermove', { x: from.x + 120, y: from.y });
  fire('pointerup', { x: from.x + 120, y: from.y });
  await applied(controller);
  expect(frameOf('cylinder-disc')).toEqual(held);
  await undo();
  expect(frameOf('cylinder-disc').x).toBe(0.3);

  // Both double slits name their pieces alike, so a drag that outlived the switch would move the new wall.
  controller.handle({ kind: 'scene', id: 'grid-double-slit' });
  await expect
    .poll(() => controller.acceptedView.workspace.viewState.provenance)
    .toMatchObject({ id: 'grid-double-slit' });
  await applied(controller);
  const wall = at(0.35, 0.5);
  fire('pointerdown', wall);
  fire('pointermove', { x: wall.x + 20, y: wall.y });
  await applied(controller);
  controller.handle({ kind: 'scene', id: 'quantum-double-slit' });
  await expect
    .poll(() => controller.acceptedView.workspace.viewState.provenance)
    .toMatchObject({ id: 'quantum-double-slit' });
  await applied(controller);
  fire('pointermove', { x: wall.x + 120, y: wall.y });
  fire('pointerup', { x: wall.x + 120, y: wall.y });
  await applied(controller);
  // The new scene's morph eases the wall in from where the old one stood.
  await expect.poll(() => frameOf('wall-middle').x, { timeout: 5000 }).toBe(0.4);
  expect(frameOf('wall-middle').y).toBe(0.5);
});

test('a dragged seed restarts its grid on release, and a drag works in the pressed pane', async () => {
  const controller = await open('grid-gray-scott-coral');
  const restarted = vi.spyOn(controller, 'restartGrid');
  await drag(at(0.3, 0.62), { x: 60, y: 0 });
  await expect.poll(() => frameOf('seed-b').x).toBeGreaterThan(0.33);
  expect(restarted.mock.calls).toEqual([['grid-gray-scott-coral-grid', true]]);
  restarted.mockRestore();

  controller.handle({ kind: 'scene', id: 'grid-heat-contact' });
  await expect.poll(() => controller.presentedScene(1), { timeout: 10_000 }).toBeTruthy();
  await applied(controller);
  const before = frameOf('cold-slab');
  await drag(at(before.x, before.y, 1), { x: 30, y: 0 }, {}, 1);
  await expect.poll(() => frameOf('cold-slab').x).toBeGreaterThan(before.x + 0.02);
});

test('a wall that starts on the edge still slides along it, and the battery moves without its wires', async () => {
  const controller = await open('grid-double-slit');
  const wall = frameOf('wall-low');
  // Up is off the field, which used to stop the sideways part too.
  await drag(at(wall.x, 0.15), { x: 60, y: -20 });
  await expect.poll(() => frameOf('wall-low').x).toBeGreaterThan(wall.x + 0.03);
  expect(frameOf('wall-low').y).toBe(wall.y);

  controller.handle({ kind: 'scene', id: 'grid-poisson-capacitor' });
  await expect.poll(() => controller.acceptedView.document.props?.length).toBe(3);
  await applied(controller);
  const battery = () => controller.acceptedView.document.props!.find(({ kind }) => kind === 'battery')!;
  const { frame } = battery();
  await drag(at(frame.x, frame.y), { x: 40, y: 0 });
  await expect.poll(() => battery().frame.x).toBeGreaterThan(frame.x + 0.02);
  expect(controller.selectedProp.value).toBeNull();
  await undo();
  expect(battery().frame).toEqual(frame);
});

test('a cloaked box moves with its ring, also while the cloak is off', async () => {
  const controller = await open('grid-heat-thermal-cloak');
  const box = frameOf('cloaked-box-disc');
  const moved = () => frameOf('cloaked').x - 0.5;
  await drag(at(box.x, box.y), { x: -40, y: 0 });
  await expect.poll(moved).toBeLessThan(-0.02);
  const first = moved();
  host!.querySelector<HTMLInputElement>('[role=switch][aria-label="Cloak"]')!.click();
  await expect.poll(() => find(controller.acceptedView.document.root, 'cloak-ring')!.enabled).toBe(false);
  await applied(controller);
  await drag(at(box.x + first, box.y), { x: -40, y: 0 });
  await expect.poll(moved).toBeLessThan(first - 0.02);
  // The group took both along; neither moved within it.
  expect(frameOf('cloaked-box-disc')).toEqual(box);
  expect(frameOf('cloak-ring-disc')).toMatchObject({ x: box.x, y: box.y });
});

test('a click on the sheet of nuclei starts a neutron there, and a drag does not', async () => {
  const controller = await open('chain-reaction'),
    camera = controller.workspace.value.camera,
    counted = () => controller.presentedScene(0)?.submitted.chain,
    step = async () => {
      controller.handle({ kind: 'step' });
      await applied(controller);
    };
  await drag(at(0.3, 0.3), { x: 60, y: 0 });
  expect(controller.workspace.value.camera.x).toBeLessThan(camera.x - 0.02);
  await step();
  await expect.poll(counted).toMatchObject({ live: 0, split: 0 });
  fire('pointerdown', at(0.3, 0.3));
  fire('pointerup', at(0.3, 0.3));
  await step();
  await expect.poll(() => counted()!.live + counted()!.split).toBeGreaterThan(0);
});

test('a candle moves alone, not the hand that can stand in its place', async () => {
  await open('grid-fluid-schlieren');
  const flame = frameOf('candle-flame'),
    palm = frameOf('hand-palm');
  await drag(at(flame.x, flame.y), { x: -40, y: 0 });
  await expect.poll(() => frameOf('candle-flame').x).toBeLessThan(flame.x - 0.02);
  // The candle's body, well below the flame.
  const once = frameOf('candle-flame').x;
  await drag(at(once, flame.y + 0.2), { x: -40, y: 0 });
  await expect.poll(() => frameOf('candle-flame').x).toBeLessThan(once - 0.02);
  expect(frameOf('hand-palm')).toEqual(palm);
  expect(frameOf('warm-things')).toMatchObject({ x: 0.5, y: 0.5 });
});

test('a click selects and a double-click opens the settings, without moving the object', async () => {
  const controller = await open('grid-gray-scott-coral'),
    start = frameOf('seed-b'),
    point = at(start.x, start.y);
  for (let click = 0; click < 2; click++) {
    fire('pointerdown', point);
    fire('pointerup', point);
  }
  stageOf(0).dispatchEvent(new MouseEvent('dblclick', { bubbles: true, clientX: point.x, clientY: point.y }));
  await expect.poll(() => controller.workspace.value.selection).toEqual(['seed-b']);
  await expect.poll(() => document.querySelector('[role="dialog"][aria-label^="Edit "]')).toBeTruthy();
  expect(frameOf('seed-b')).toEqual(start);
  expect(controller.canUndo).toBe(false);
});

test('Undo and Redo of a dragged seed restart its grid from where the seed then is', async () => {
  const controller = await open('grid-gray-scott-coral'),
    { session } = controller as unknown as { session: FieldSession },
    from = frameOf('seed-b');
  /** The pattern at the seed's first place and at the place it was dragged to. */
  const pattern = async (to: Point) => {
    const { commit, workspace } = controller.acceptedView,
      output = fieldSessionOutputFor(commit!.outputs, workspace.viewState.views[0].subject)!.descriptor,
      controls = controller.getQuantityControls(0, output.ref);
    if (!controls) {
      return undefined;
    }
    const result = await session.observe(
      {
        view: 0,
        kind: 'samples',
        output: output.ref,
        latticeId: output.lattice.id,
        policyRevision: controls.identity.policyRevision,
        geometryRevision: 0,
        points: [from, to].map(({ x, y }) => [x, y] as const),
      },
      commit!.generation.document,
    );
    return result.kind === 'samples'
      ? result.samples.map(({ components }) => components[0] > 0.1)
      : undefined;
  };
  await drag(at(from.x, from.y), { x: 0, y: 90 });
  await expect.poll(() => frameOf('seed-b').y).toBeGreaterThan(from.y + 0.05);
  const to = frameOf('seed-b');
  await expect.poll(() => pattern(to)).toEqual([false, true]);
  await undo();
  await expect.poll(() => pattern(to)).toEqual([true, false]);
  controller.redo();
  await expect.poll(() => pattern(to)).toEqual([false, true]);
});

test('the prism dragged out of the beam takes its rainbow along, and Undo brings it back', async () => {
  const controller = await open('light-prism'),
    { session } = controller as unknown as { session: FieldSession },
    from = frameOf('prism'),
    // Down the right side, where the colours land.
    points = Array.from({ length: 12 }, (_, k) => [1.25, 0.12 + 0.07 * k] as const);
  controller.setWorkspace({
    ...controller.workspace.value,
    playback: { ...controller.workspace.value.playback, playing: true },
  });
  const read = async () => {
    const { commit, workspace } = controller.acceptedView,
      output = fieldSessionOutputFor(commit!.outputs, workspace.viewState.views[0].subject)!.descriptor,
      controls = controller.getQuantityControls(0, output.ref);
    const result =
      controls &&
      (await session.observe(
        {
          view: 0,
          kind: 'samples',
          output: output.ref,
          latticeId: output.lattice.id,
          policyRevision: controls.identity.policyRevision,
          geometryRevision: 0,
          points,
        },
        commit!.generation.document,
      ));
    return result?.kind === 'samples' ? result.samples.map(({ components }) => components[0]) : undefined;
  };
  const apart = (a: readonly number[], b: readonly number[]) =>
    Math.hypot(...a.map((value, k) => value - b[k])) / Math.hypot(...a);
  /** The light once two readings half a second of scene time apart agree. */
  const settled = async () => {
    let last: number[] | undefined,
      time = -Infinity;
    await expect
      .poll(
        async () => {
          const now = controller.acceptedView.commit!.time;
          if (now < time + 0.5) {
            return 1;
          }
          // The app's own readings take turns with this one.
          const next = await read().catch(() => undefined),
            change = last && next && Math.hypot(...next) > 0.05 ? apart(last, next) : 1;
          if (next) {
            last = next;
            time = now;
          }
          return change;
        },
        { timeout: 60_000, interval: 250 },
      )
      .toBeLessThan(0.01);
    return last!;
  };
  const before = await settled();
  /** How far the light is from the settled picture. */
  const off = async () => {
    const now = await read().catch(() => undefined);
    return now && apart(before, now);
  };
  await drag(at(from.x, from.y), { x: 0, y: 270 });
  await expect.poll(() => frameOf('prism').y).toBeGreaterThan(from.y + 0.2);
  await expect.poll(off, { timeout: 30_000 }).toBeGreaterThan(0.5);
  await undo();
  expect(frameOf('prism')).toEqual(from);
  await expect.poll(off, { timeout: 30_000 }).toBeLessThan(0.05);
}, 120_000);
