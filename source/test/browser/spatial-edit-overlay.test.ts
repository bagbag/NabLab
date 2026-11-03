import { h, render } from 'preact';
import { afterEach, expect, test } from 'vite-plus/test';

import { SpatialEditOverlay } from '../../app/spatial-edit-overlay';
import { planSpatialEdit } from '../../app/spatial-edit-plan';
import type {
  FieldDocument,
  FieldGroupDefinition,
  FieldObjectDefinition,
  ScalarFieldObject,
} from '../../model/field-document';
import { scalarObjectDefaults } from '../../model/scalar-document';
import { createViewTransform } from '../../model/view-transform';
import { createSpatialState } from '../../runtime/spatial-state';

let host: HTMLDivElement | undefined;
afterEach(() => {
  if (host) {
    render(null, host);
    host.remove();
    host = undefined;
  }
});

function scalar(id: string, patch: Partial<ScalarFieldObject> = {}): ScalarFieldObject {
  return {
    ...scalarObjectDefaults(id),
    kind: 'field',
    producer: { kind: 'influence', formula: 'blob', code: '', softness: 0.2 },
    gain: 1,
    offset: 0,
    ...patch,
  };
}
function group(
  id: string,
  children: readonly FieldObjectDefinition[],
  patch: Partial<FieldGroupDefinition> = {},
): FieldGroupDefinition {
  return {
    ...scalarObjectDefaults(id),
    kind: 'group',
    aggregate: null,
    memberMotion: { mode: 'inherit' },
    children,
    ...patch,
  };
}
function planForDpr(dpr: number) {
  const document: FieldDocument = {
      format: 'field-explorer',
      version: 2,
      root: group('root', [
        scalar('painted', {
          producer: { kind: 'painted', samples: 2, values: [0, 0, 0, 0] },
          motion: { mode: 'still' },
        }),
        group('living', [
          group(
            'selected',
            [
              scalar('a', { frame: { x: 0.4, y: 0.45, size: 0.04, rotation: 0 } }),
              scalar('b', { frame: { x: 0.6, y: 0.45, size: 0.04, rotation: 0 } }),
            ],
            { frame: { x: 0.52, y: 0.5, size: 0.8, rotation: Math.PI / 2 } },
          ),
        ]),
      ]),
    },
    view = createViewTransform(
      { x: 0.5, y: 0.5, zoom: 1 },
      { cssWidth: 240, cssHeight: 200, width: 240 * dpr, height: 200 * dpr },
    );
  return {
    view,
    plan: planSpatialEdit({
      document,
      spatial: createSpatialState(document.root),
      livingRootId: 'living',
      active: 'living',
      selection: ['selected'],
      view,
    })!,
  };
}
function mount(
  plan: ReturnType<typeof planForDpr>['plan'] | undefined,
  view: ReturnType<typeof planForDpr>['view'],
) {
  host = document.createElement('div');
  host.style.cssText = 'position:relative;width:240px;height:200px';
  document.body.append(host);
  const stage = document.createElement('div');
  stage.style.cssText = 'position:absolute;inset:0';
  host.append(stage);
  render(h(SpatialEditOverlay, { plan, view }), host);
  return {
    stage,
    overlay: host.querySelector('svg')!,
    update(nextPlan: ReturnType<typeof planForDpr>['plan'] | undefined) {
      render(h(SpatialEditOverlay, { plan: nextPlan, view }), host!);
    },
  };
}

test('renders current group bounds, child highlights, and rotated handles as passive SVG', () => {
  const { plan, view } = planForDpr(2),
    { overlay } = mount(plan, view);
  expect(overlay.getAttribute('aria-hidden')).toBe('true');
  expect(overlay.querySelectorAll('[data-spatial-bounds]')).toHaveLength(1);
  expect(overlay.querySelectorAll('[data-member-id]')).toHaveLength(2);
  expect(
    [...overlay.querySelectorAll('[data-handle-grip]')].map((node) => node.getAttribute('data-handle-grip')),
  ).toEqual(['move', 'size', 'rotate']);
  expect(overlay.querySelector('[data-handle="size"]')?.getAttribute('data-targets')).toBe('selected');
  expect(overlay.querySelector('[data-handle-line="size"]')?.getAttribute('data-line-length-css')).toBe('64');
  expect(overlay.querySelector('[data-handle-line="rotate"]')?.getAttribute('data-line-length-css')).toBe(
    '84',
  );
  expect(getComputedStyle(overlay).pointerEvents).toBe('none');
  expect(getComputedStyle(overlay).position).toBe('absolute');
  expect(overlay.getAttribute('width')).toBe('240');
});

test('CSS handle locations are DPR independent and an absent plan draws no controls', () => {
  const first = planForDpr(1),
    second = planForDpr(3),
    firstHandle = first.plan.handles[0];
  expect(first.plan.handles.map(({ css }) => css)).toEqual(second.plan.handles.map(({ css }) => css));
  const { stage, overlay, update } = mount(first.plan, first.view);
  const bounds = host!.getBoundingClientRect();
  expect(document.elementFromPoint(bounds.left + firstHandle.css.x, bounds.top + firstHandle.css.y)).toBe(
    stage,
  );
  update(undefined);
  expect(overlay.querySelectorAll('[data-handle-grip]')).toHaveLength(0);
});
