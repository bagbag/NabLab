import { afterEach, expect, test } from 'vite-plus/test';
import { page } from 'vite-plus/test/browser';

import { initialMainRecipe } from '../../app/main-controller';
import { mountMainExplorer } from '../../app/main-explorer';
import { planSpatialEdit } from '../../app/spatial-edit-plan';
import type { FieldObjectDefinition } from '../../model/field-document';
import { createViewTransform } from '../../model/view-transform';
import { applied } from '../fixtures/frame-pump';

let host: HTMLDivElement | undefined;
let mounted: ReturnType<typeof mountMainExplorer> | undefined;

afterEach(() => {
  mounted?.dispose();
  host?.remove();
  mounted = undefined;
  host = undefined;
});

const nodes = (node: FieldObjectDefinition): FieldObjectDefinition[] => [
  node,
  ...(node.kind === 'group' ? node.children.flatMap(nodes) : []),
];

function authored(id: string) {
  return nodes(mounted!.controller.acceptedView.document.root).find((node) => node.id === id)!.frame;
}

/** The leaf's marker position in client pixels. */
function leafPoint(id: string) {
  const controller = mounted!.controller,
    stage = host!.querySelector<HTMLElement>('[aria-label^="Field canvas"]')!,
    canvas = stage.querySelector<HTMLCanvasElement>('canvas')!,
    bounds = stage.getBoundingClientRect(),
    accepted = controller.acceptedView,
    view = createViewTransform(accepted.workspace.camera, {
      cssWidth: bounds.width,
      cssHeight: bounds.height,
      width: canvas.width,
      height: canvas.height,
      insetRight: controller.presentedScene(0)?.view.raster.insetRight,
    }),
    plan = planSpatialEdit({
      document: accepted.document,
      spatial: {
        poses: accepted.commit!.poses,
        update: accepted.commit!.generation.update,
        time: accepted.commit!.time,
      },
      livingRootId: accepted.workspace.experiments.living,
      active: 'living',
      selection: [id],
      view,
    })!;
  return { stage, x: bounds.left + plan.centerCss!.x, y: bounds.top + plan.centerCss!.y };
}

let nextPointer = 60;
function press(stage: HTMLElement, from: { x: number; y: number }, to = from) {
  const pointerId = nextPointer++,
    fire = (type: string, at: { x: number; y: number }) =>
      stage.dispatchEvent(
        new PointerEvent(type, { bubbles: true, pointerId, button: 0, clientX: at.x, clientY: at.y }),
      );
  fire('pointerdown', from);
  if (to !== from) {
    fire('pointermove', to);
  }
  fire('pointerup', to);
}

test('a click on a covered piece climbs to the next group, loops back, and a covered press drags the group', async () => {
  await page.viewport(1280, 900);
  const initial = initialMainRecipe('grid-lbm-wind-tunnel');
  initial.workspace = {
    ...initial.workspace,
    experiments: { ...initial.workspace.experiments, active: 'living' },
    playback: { playing: false, speed: 1 },
  };
  host = document.createElement('div');
  host.style.width = '100%';
  document.body.append(host);
  mounted = mountMainExplorer(host, initial);
  const controller = mounted.controller;
  await controller.ready;
  await applied(controller);
  Array.from(host.querySelectorAll('button'))
    .find(({ textContent }) => textContent === 'Edit')!
    .click();
  await expect.poll(() => controller.acceptedView.workspace.tool).toBe('edit');

  // The wing's upper surface takes three clicks to reach the whole wing, a fourth the obstacles group.
  const [piece, group, wing, obstacles] = ['wing-upper', 'wing-body', 'wing', 'obstacles'];
  const selection = () => controller.workspace.value.selection;
  const click = async () => {
    const at = leafPoint(piece);
    press(at.stage, at);
    await applied(controller);
  };

  await click();
  expect(selection()).toEqual([piece]);
  await click();
  expect(selection()).toEqual([group]);
  await click();
  expect(selection()).toEqual([wing]);
  await click();
  expect(selection()).toEqual([obstacles]);
  await click();
  expect(selection()).toEqual([piece]);

  // A press-drag on a covered piece moves the selected group, not the piece.
  await click();
  expect(selection()).toEqual([group]);
  const pieceBefore = authored(piece),
    groupBefore = authored(group),
    at = leafPoint(piece);
  press(at.stage, at, { x: at.x + 30, y: at.y + 12 });
  await applied(controller);
  expect(selection()).toEqual([group]);
  expect(authored(group)).not.toEqual(groupBefore);
  expect(authored(piece)).toEqual(pieceBefore);
});
