import { afterEach, expect, test } from 'vite-plus/test';
import { page } from 'vite-plus/test/browser';

import { initialMainRecipe } from '../../app/main-controller';
import { mountMainExplorer } from '../../app/main-explorer';
import { planSpatialEdit } from '../../app/spatial-edit-plan';
import { patchLook } from '../../looks';
import type { FieldObjectDefinition } from '../../model/field-document';
import { applyFieldEdits } from '../../model/field-edits';
import { pickTool } from '../fixtures/explorer-shell';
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
    bounds = stage.getBoundingClientRect(),
    accepted = controller.acceptedView,
    view = controller.presentedScene(0)!.view,
    plan = planSpatialEdit({
      document: accepted.document,
      spatial: {
        poses: accepted.commit!.poses,
        update: accepted.commit!.generation.update,
        time: accepted.commit!.time,
      },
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
  const initial = initialMainRecipe('grid-lbm-karman');
  initial.document = applyFieldEdits(initial.document, [
    { kind: 'set-enabled', targets: ['post-circle'], enabled: false },
    { kind: 'set-enabled', targets: ['post-wing'], enabled: true },
  ]).document;
  const { viewState } = initial.workspace;
  const [view] = viewState.views;
  initial.workspace = {
    ...initial.workspace,
    playback: { playing: false, speed: 1 },
    // A drawn wing is picked whole; as markers its pieces are picked one by one.
    viewState: {
      ...viewState,
      views: [{ ...view, look: patchLook(view.look, { frame: { objects: 'markers' } }) }],
    },
  };
  host = document.createElement('div');
  host.style.width = '100%';
  document.body.append(host);
  mounted = mountMainExplorer(host, initial);
  const controller = mounted.controller;
  await controller.ready;
  await applied(controller);
  pickTool('e');
  await expect.poll(() => controller.acceptedView.workspace.tool).toBe('edit');

  // The wing's lower surface takes three clicks to reach the whole wing, a fourth the post it stands for, a fifth all obstacles.
  const [piece, group, ...outer] = ['post-wing-lower', 'post-wing-body', 'post-wing', 'post', 'obstacles'];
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
  for (const next of outer) {
    await click();
    expect(selection()).toEqual([next]);
  }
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
