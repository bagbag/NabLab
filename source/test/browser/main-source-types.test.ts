import { afterEach, expect, test } from 'vite-plus/test';
import { page } from 'vite-plus/test/browser';

import { initialMainRecipe } from '../../app/main-controller';
import { mountMainExplorer } from '../../app/main-explorer';
import { compositionTransformPoint, inverseCompositionFrame } from '../../composition';
import { influenceSizeGain, sourceFormulas } from '../../field';
import type {
  FieldGroupDefinition,
  FieldObjectDefinition,
  ScalarFieldObject,
} from '../../model/field-document';
import { scalarObjectDefaults } from '../../model/scalar-document';
import { openPanel, pickTool } from '../fixtures/explorer-shell';
import { applied } from '../fixtures/frame-pump';

let host: HTMLDivElement | undefined;
let mounted: ReturnType<typeof mountMainExplorer> | undefined;
afterEach(() => {
  mounted?.dispose();
  host?.remove();
  mounted = undefined;
  host = undefined;
});

const leafId = 'nap-source';
const frame = { x: 0.5, y: 0.5, size: 0.25, rotation: 0.6 };
const gain = 1.3;
const offset = 0.1;
// World positions chosen to land on the rotated wall, the vortex arms and the noise lobes.
// Probe readings interpolate the 64-sample analysis grid, so probes sit on grid nodes to compare exactly.
const node = (world: number) => Math.round(world * 63) / 63;
const probes = (
  [
    [0.5, 0.5],
    [0.58, 0.54],
    [0.41, 0.6],
    [0.66, 0.43],
  ] as const
).map(([x, y]) => [node(x), node(y)] as const);

function find(node: FieldObjectDefinition, id: string): FieldObjectDefinition | undefined {
  return node.id === id
    ? node
    : node.kind === 'group'
      ? node.children.map((child) => find(child, id)).find(Boolean)
      : undefined;
}
function oneSourceRecipe() {
  const initial = initialMainRecipe();
  initial.workspace = { ...initial.workspace, playback: { playing: false, speed: 1 } };
  const aggregate = initial.workspace.scalarAggregate!;
  const leaf: ScalarFieldObject = {
    ...scalarObjectDefaults(leafId),
    kind: 'field',
    name: 'Nap source',
    frame,
    gain,
    offset,
    motion: { mode: 'still' },
    producer: { kind: 'influence', formula: 'blob', softness: 0.12 },
  };
  const retarget = (node: FieldObjectDefinition): FieldObjectDefinition =>
    node.kind !== 'group'
      ? node
      : node.id === aggregate
        ? ({
            ...node,
            frame: scalarObjectDefaults(node.id).frame,
            motion: { mode: 'still' },
            memberMotion: { mode: 'still' },
            children: [leaf],
          } as FieldGroupDefinition)
        : { ...node, children: node.children.map(retarget) };
  initial.document = { ...initial.document, root: retarget(initial.document.root) as FieldGroupDefinition };
  initial.workspace = { ...initial.workspace, selection: [leafId] };
  return initial;
}
function labelSelect(name: string) {
  const label = Array.from(host!.querySelectorAll('label')).find((item) =>
    item.textContent?.startsWith(name),
  );
  const select = label?.querySelector('select');
  if (!select) {
    throw Error(`Missing select '${name}'`);
  }
  return select;
}
function namedButton(name: string) {
  const button = Array.from(host!.querySelectorAll('button')).find(
    (item) => item.getAttribute('aria-label') === name || item.textContent === name,
  );
  if (!button) {
    throw Error(`Missing button '${name}'`);
  }
  return button;
}

test('sink, vortex, wall and noise blob are selectable, evaluate like their CPU formulas on the GPU path and undo', async () => {
  await page.viewport(1280, 900);
  host = document.createElement('div');
  host.style.width = '100%';
  document.body.append(host);
  mounted = mountMainExplorer(host, oneSourceRecipe());
  const controller = mounted.controller;
  await controller.ready;
  await applied(controller);
  controller.setWorkspace({ ...controller.workspace.value, selection: [leafId] });
  await expect.poll(() => controller.workspace.value.selection).toEqual([leafId]);

  const accepted = () => {
    const node = find(controller.acceptedView.document.root, leafId);
    if (node?.kind !== 'field' || node.producer.kind !== 'influence') {
      throw Error('Missing influence source');
    }
    return node.producer;
  };
  const choose = async (formula: string) => {
    pickTool('e');
    openPanel('Objects');
    await expect.poll(() => controller.workspace.value.tool).toBe('edit');
    await applied(controller);
    const select = labelSelect('Shape function');
    select.value = formula;
    select.dispatchEvent(new Event('change', { bubbles: true }));
    await expect.poll(() => accepted().formula).toBe(formula);
    await applied(controller);
  };

  const read = async (position: readonly [number, number]) => {
    controller.setProbes({ point: { view: 0, position: [...position] }, line: null, recording: false });
    controller.clearProbes();
    await expect.poll(() => controller.pointReading.value).toBeNull();
    await expect.poll(() => controller.canCaptureProbes).toBe(true);
    controller.captureProbes();
    await expect.poll(() => controller.pointReading.value).not.toBeNull();
    return controller.pointReading.value!.value!;
  };
  const inverse = inverseCompositionFrame(frame);
  const cpu = (formula: string, [wx, wy]: readonly [number, number]) => {
    const local = compositionTransformPoint(inverse, wx, wy);
    const preset = sourceFormulas.find((item) => item.id === formula)!;
    return (
      gain *
      (influenceSizeGain(formula, frame.size) * preset.evaluate(local.x - 0.5, local.y - 0.5, 0, 0.12) +
        offset)
    );
  };

  const distinct = new Set<number>();
  for (const formula of ['sink', 'vortex', 'wall', 'noiseBlob', 'wire', 'dipole', 'well', 'charge']) {
    await choose(formula);
    for (const position of probes) {
      const actual = await read(position);
      const expected = cpu(formula, position);
      expect(actual, `${formula} at ${position}`).toBeCloseTo(expected, 3);
      distinct.add(Math.round(actual * 1e4));
    }

    controller.undo();
    await expect.poll(() => accepted().formula).toBe('blob');
    await applied(controller);
    controller.redo();
    await expect.poll(() => accepted().formula).toBe(formula);
    await applied(controller);
    // Each source type changes the picture, not only the label.
    controller.undo();
    await expect.poll(() => accepted().formula).toBe('blob');
    await applied(controller);
  }
  expect(distinct.size).toBeGreaterThan(8);
});

test('Add source adds the chosen type', async () => {
  await page.viewport(1280, 900);
  host = document.createElement('div');
  host.style.width = '100%';
  document.body.append(host);
  mounted = mountMainExplorer(host, oneSourceRecipe());
  const controller = mounted.controller;
  await controller.ready;
  await applied(controller);
  pickTool('e');
  openPanel('Objects');
  await expect.poll(() => controller.workspace.value.tool).toBe('edit');

  const formulas = () => {
    const found: string[] = [];
    const visit = (node: FieldObjectDefinition) => {
      if (node.kind === 'group') {
        node.children.forEach(visit);
      } else if (node.kind !== 'grid' && node.producer.kind === 'influence') {
        found.push(node.producer.formula);
      }
    };
    visit(controller.acceptedView.document.root);
    return found;
  };
  for (const [label, formula] of [
    ['Wall', 'wall'],
    ['Sink', 'sink'],
    ['Wire', 'wire'],
    ['Dipole', 'dipole'],
    ['Mass well', 'well'],
    ['Point charge', 'charge'],
  ] as const) {
    const before = formulas().filter((item) => item === formula).length;
    host!.querySelector<HTMLElement>('.explorer-object-add')!.click();
    namedButton(label).click();
    await expect.poll(() => namedButton(label).getAttribute('aria-pressed')).toBe('true');
    host!.querySelector<HTMLElement>('.explorer-object-add')!.click();
    namedButton('Add source at centre').click();
    await expect.poll(() => formulas().filter((item) => item === formula).length).toBe(before + 1);
    await applied(controller);
  }
});
