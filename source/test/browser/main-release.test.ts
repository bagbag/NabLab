import { afterEach, expect, test } from 'vite-plus/test';
import { page, userEvent } from 'vite-plus/test/browser';

import { initialMainRecipe, type MainController } from '../../app/main-controller';
import { mountMainExplorer } from '../../app/main-explorer';
import { planSpatialEdit } from '../../app/spatial-edit-plan';
import { compositionTransformVector } from '../../composition';
import { defaultMotionSettings, type MotionSettings } from '../../field';
import type {
  FieldGroupDefinition,
  FieldObjectDefinition,
  ScalarFieldObject,
} from '../../model/field-document';
import { decodeFieldRecipe, encodeFieldRecipe } from '../../model/field-recipe';
import { scalarObjectDefaults } from '../../model/scalar-document';
import { viewCssToWorld, viewWorldToCss } from '../../model/view-transform';
import { spatialWorldFrames } from '../../runtime/spatial-state';

let host: HTMLDivElement | undefined;
let mounted: ReturnType<typeof mountMainExplorer> | undefined;
afterEach(() => {
  mounted?.dispose();
  mounted = undefined;
  host?.remove();
  host = undefined;
});

function find(node: FieldObjectDefinition, id: string): FieldObjectDefinition | undefined {
  return node.id === id
    ? node
    : node.kind === 'group'
      ? node.children.map((child) => find(child, id)).find(Boolean)
      : undefined;
}
function namedButton(name: string) {
  const button = Array.from(host!.querySelectorAll('button')).find(
    (candidate) => candidate.textContent?.trim() === name,
  );
  if (!button) {
    throw Error(`Missing button '${name}'`);
  }
  return button;
}
const well = (id: string, x: number, y: number, gain: number, motion?: 'still'): ScalarFieldObject => ({
  ...scalarObjectDefaults(id),
  kind: 'field',
  name: id,
  frame: { x, y, size: 0.06, rotation: 0 },
  gain,
  offset: 0,
  producer: { kind: 'influence', formula: 'well', code: '', softness: 0.3 },
  ...(motion ? { motion: { mode: motion } } : {}),
});

/** An authored scene of Gravity wells, paused, so Reset restores what was opened rather than a preset. */
async function mount(children: ScalarFieldObject[], settings: Partial<MotionSettings> = {}) {
  await page.viewport(1280, 900);
  const initial = initialMainRecipe();
  const aggregate = initial.workspace.experiments.scalarAggregate!;
  const retarget = (node: FieldObjectDefinition): FieldObjectDefinition =>
    node.kind !== 'group'
      ? node
      : node.id === aggregate
        ? ({
            ...node,
            // A smaller members group, so every velocity crosses a frame between world and parent units.
            frame: { x: 0.5, y: 0.5, size: 0.8, rotation: 0 },
            motion: { mode: 'still' },
            memberMotion: { mode: 'gravity', settings: { ...defaultMotionSettings, ...settings } },
            children,
          } as FieldGroupDefinition)
        : { ...node, children: node.children.map(retarget) };
  initial.document = { ...initial.document, root: retarget(initial.document.root) as FieldGroupDefinition };
  initial.workspace = {
    ...initial.workspace,
    playback: { playing: false, speed: 1 },
    modes: {
      ...initial.workspace.modes,
      living: { ...initial.workspace.modes.living, provenance: { kind: 'authored', origin: 'authored' } },
    },
  };
  host = document.createElement('div');
  host.style.width = '100%';
  document.body.append(host);
  mounted = mountMainExplorer(host, initial);
  const controller = mounted.controller;
  await controller.ready;
  await expect.poll(() => controller.available.value).toBe(true);
  namedButton('Edit').click();
  await expect.poll(() => controller.acceptedView.workspace.tool).toBe('edit');
  return controller;
}

/** The edit handles as the canvas draws them for `id`, selected. */
async function handles(controller: MainController, id: string) {
  controller.setWorkspace({ ...controller.workspace.value, selection: [id] });
  await expect.poll(() => controller.presentedScene(0)?.workspace.selection).toEqual([id]);
  const scene = controller.presentedScene(0)!;
  const plan = planSpatialEdit({
    document: scene.document,
    spatial: { poses: scene.commit.poses, update: scene.commit.generation.update, time: scene.commit.time },
    livingRootId: scene.workspace.experiments.living,
    active: 'living',
    selection: [id],
    view: scene.view,
  })!;
  return {
    plan,
    view: scene.view,
    handle: (kind: string) => plan.handles.find((item) => item.kind === kind)!,
  };
}

/** Dispatches on view A's stage at a CSS point inside it; returns the event's time stamp. */
function pointer(type: string, css: { x: number; y: number }) {
  const stage = host!.querySelector<HTMLElement>('[aria-label="Field canvas"]')!,
    bounds = stage.getBoundingClientRect(),
    event = new PointerEvent(type, {
      bubbles: true,
      pointerId: 7,
      button: 0,
      clientX: bounds.left + css.x,
      clientY: bounds.top + css.y,
    });
  stage.dispatchEvent(event);
  return event.timeStamp;
}
const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
const pose = (controller: MainController, id: string) => controller.committed.value!.poses[id];
const worldAt = (controller: MainController, id: string) => {
  const commit = controller.committed.value!;
  return spatialWorldFrames(controller.acceptedView.document.root, { ...commit, update: 0 }).get(id)!;
};
const motionSelect = (label: string) =>
  Array.from(host!.querySelectorAll<HTMLLabelElement>('.mc-motion label'))
    .find((candidate) => candidate.textContent?.startsWith(label))
    ?.querySelector('select');

async function playUntilMoved(controller: MainController, id: string) {
  const before = pose(controller, id).frame;
  namedButton('Play').click();
  await expect
    .poll(() => pose(controller, id).frame.x !== before.x || pose(controller, id).frame.y !== before.y)
    .toBe(true);
  namedButton('Pause').click();
  await expect.poll(() => controller.workspace.value.playback.playing).toBe(false);
}

test('a released drag throws the mass at its wall-time speed over Speed, so it looks the same at every Speed', async () => {
  const controller = await mount([well('probe', 0.3, 0.5, 1)]);
  for (const speed of [1, 0.25]) {
    controller.handle({ kind: 'speed', value: speed });
    await expect.poll(() => controller.acceptedView.workspace.playback.speed).toBe(speed);
    const { plan, view, handle } = await handles(controller, 'probe');
    const start = handle('move').css,
      samples: { time: number; world: { x: number; y: number } }[] = [];
    const at = (css: { x: number; y: number }, type: string) =>
      samples.push({ time: pointer(type, css), world: viewCssToWorld(view, css) });
    at(start, 'pointerdown');
    for (let step = 1; step <= 4; step++) {
      await frame();
      at({ x: start.x + 12 * step, y: start.y - 3 * step }, 'pointermove');
    }
    at({ x: start.x + 48, y: start.y - 12 }, 'pointerup');
    await expect.poll(() => controller.canUndo).toBe(true);
    // The pointer's own wall-time velocity over the moves, all inside the 100 ms window.
    const moves = samples.slice(1),
      wall = (moves.at(-1)!.time - moves[0].time) / 1000;
    expect(wall).toBeGreaterThan(0);
    const first = samples.find(({ time }) => time >= samples.at(-1)!.time - 100)!,
      seconds = (samples.at(-1)!.time - first.time) / 1000,
      wallVelocity = {
        x: (samples.at(-1)!.world.x - first.world.x) / seconds,
        y: (samples.at(-1)!.world.y - first.world.y) / seconds,
      },
      wanted = compositionTransformVector(
        plan.targets[0].inverseParentWorldFrame,
        wallVelocity.x / speed,
        wallVelocity.y / speed,
      );
    // A lone mass coasts, so its running velocity is the throw from the first step on.
    await playUntilMoved(controller, 'probe');
    const velocity = pose(controller, 'probe').velocity;
    expect(velocity.x * speed).toBeCloseTo(wanted.x * speed, 3);
    expect(velocity.y * speed).toBeCloseTo(wanted.y * speed, 3);
    expect(velocity.x).toBeGreaterThan(0);
    // Running state: the document's starting velocity stays as authored.
    expect(find(controller.acceptedView.document.root, 'probe')!.initialVelocity).toEqual({ x: 0, y: 0 });
  }
  expect(controller.error.value).toBe('');
});

test('Slingshot, set in the Motion tab, holds the pulled mass, launches it opposite the pull and follows the aim line', async () => {
  const controller = await mount([well('sun', 0.5, 0.5, 0.3, 'still'), well('probe', 0.5, 0.25, 0.001)]);
  const members = () =>
    find(
      controller.acceptedView.document.root,
      controller.workspace.value.experiments.scalarAggregate!,
    ) as FieldGroupDefinition;
  Array.from(host!.querySelectorAll<HTMLElement>('[role="tab"]'))
    .find((tab) => tab.textContent === 'Objects')!
    .click();
  await expect.poll(() => motionSelect('Release')?.getBoundingClientRect().width ?? 0).toBeGreaterThan(0);
  expect(motionSelect('Release')!.value).toBe('throw');
  await userEvent.selectOptions(motionSelect('Release')!, 'slingshot');
  await expect.poll(() => members().memberMotion.settings?.release).toBe('slingshot');

  const { view, handle } = await handles(controller, 'probe');
  const start = handle('move').css,
    pulled = { x: start.x - 40, y: start.y },
    rest = worldAt(controller, 'probe');
  pointer('pointerdown', start);
  pointer('pointermove', pulled);
  // Held while pulled, though the sun pulls it.
  namedButton('Play').click();
  const time = controller.committed.value!.time;
  await expect.poll(() => controller.committed.value!.time).toBeGreaterThan(time + 0.3);
  namedButton('Pause').click();
  await expect.poll(() => controller.workspace.value.playback.playing).toBe(false);
  expect(worldAt(controller, 'probe')).toEqual(rest);
  await expect.poll(() => host!.querySelector('[data-aim-path]')).not.toBeNull();
  const aim = host!
    .querySelector('[data-aim-path]')!
    .getAttribute('points')!
    .split(' ')
    .map((pair) => pair.split(',').map(Number));
  expect(aim.length).toBeGreaterThan(30);
  // The line leaves the mass to the right, away from the leftward pull.
  expect(aim[1][0]).toBeGreaterThan(aim[0][0]);
  pointer('pointerup', pulled);
  await expect.poll(() => host!.querySelector('[data-aim-path]')).toBeNull();
  // Pulling back moves nothing and makes no Undo step beyond the Release setting.
  expect(find(controller.acceptedView.document.root, 'probe')!.frame).toEqual({
    x: 0.5,
    y: 0.25,
    size: 0.06,
    rotation: 0,
  });

  const launchedAt = controller.committed.value!.time;
  namedButton('Play').click();
  await expect.poll(() => controller.committed.value!.time).toBeGreaterThan(launchedAt + 0.6);
  namedButton('Pause').click();
  await expect.poll(() => controller.workspace.value.playback.playing).toBe(false);
  // Launched right, away from the leftward pull.
  const now = worldAt(controller, 'probe');
  expect(now.x).toBeGreaterThan(rest.x + 0.03);
  // On the aim line it was shown, to within the line's 1/30 s chords.
  const at = viewWorldToCss(view, now);
  const distance = Math.min(
    ...aim.slice(1).map(([x, y], index) => {
      const [px, py] = aim[index],
        dx = x - px,
        dy = y - py,
        t = Math.max(0, Math.min(1, ((at.x - px) * dx + (at.y - py) * dy) / (dx * dx + dy * dy || 1)));
      return Math.hypot(at.x - (px + t * dx), at.y - (py + t * dy));
    }),
  );
  expect(distance).toBeLessThan(1.5);
  expect(controller.error.value).toBe('');
});

test('the velocity arrow sets the starting velocity, which saves, reopens and returns on Reset', async () => {
  const controller = await mount([well('sun', 0.5, 0.5, 2, 'still'), well('probe', 0.5, 0.25, 0.001)]);
  const { plan, view, handle } = await handles(controller, 'probe');
  const center = handle('move').css,
    tip = handle('velocity').css;
  // At rest the tip waits on the rim below the grip.
  expect(tip.x).toBeCloseTo(center.x, 6);
  expect(tip.y - center.y).toBeCloseTo(22, 6);
  expect(host!.querySelector('[data-handle-grip="velocity"]')).not.toBeNull();
  pointer('pointerdown', tip);
  pointer('pointermove', { x: center.x + 80, y: center.y });
  pointer('pointerup', { x: center.x + 80, y: center.y });
  // 80 px right of the grip, less the 22 px rim, is the distance covered in a second.
  const world = (80 - 22) / view.pixelsPerWorld,
    wanted = compositionTransformVector(plan.targets[0].inverseParentWorldFrame, world, 0);
  const authored = () => find(controller.acceptedView.document.root, 'probe')!.initialVelocity;
  await expect.poll(() => authored().x).toBeCloseTo(wanted.x, 3);
  expect(authored().y).toBeCloseTo(0, 3);
  expect(pose(controller, 'probe').velocity).toEqual(authored());
  namedButton('Undo').click();
  await expect.poll(() => host!.querySelector('.explorer-toast')?.textContent).toBe('Undo: Velocity');
  await expect.poll(() => authored()).toEqual({ x: 0, y: 0 });
  namedButton('Redo').click();
  await expect.poll(() => authored().x).toBeCloseTo(wanted.x, 3);

  // Save and reopen: the file carries the arrow.
  const snapshot = controller.snapshotForRecipe(),
    reopened = decodeFieldRecipe(encodeFieldRecipe(snapshot.document, snapshot.workspace));
  expect(find(reopened.document.root, 'probe')!.initialVelocity).toEqual(authored());
  controller.replace(reopened.document, reopened.workspace);
  await expect.poll(() => controller.replacementPending.value).toBe(false);
  const saved = authored();
  expect(pose(controller, 'probe').velocity).toEqual(saved);
  // The sun bends the path, so the running velocity leaves the starting one.
  await playUntilMoved(controller, 'probe');
  await expect.poll(() => pose(controller, 'probe').velocity.x !== saved.x).toBe(true);
  namedButton('Reset scene').click();
  await expect.poll(() => pose(controller, 'probe').velocity).toEqual(saved);
  // Reset glides the shown pose to the initial one over Morph time, 1.6 s (fx-kngk2); the velocity is the target's from the
  // first frame, the position lands exactly when the glide finishes.
  await expect.poll(() => pose(controller, 'probe').frame.y, { timeout: 5000 }).toBe(0.25);
  expect(controller.error.value).toBe('');
});
