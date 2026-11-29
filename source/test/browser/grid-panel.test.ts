// The grid panel's input pickers and lock-in reference: each role offers exactly the targets the binding rule allows,
// binds with the role's mapping values, unbinds with None, and the reference offers the bound group's enabled steady
// emitters. Each mounts as Sources does: the whole document for the rule, the shown branch's objects as `nodes`.
import { createElement, render } from 'preact';
import { afterEach, expect, test } from 'vite-plus/test';

import { GridPanel } from '../../app/grid-panel';
import type { FieldObjectDefinition, GridFieldObject } from '../../model/field-document';
import type { FieldEditOperation } from '../../model/field-edits';
import { createFieldScene, createGridScene } from '../../model/field-scenes';
import type { GridDefinition } from '../../model/grid-field';

const hosts: HTMLElement[] = [];
afterEach(() =>
  hosts.splice(0).forEach((host) => {
    render(null, host);
    host.remove();
  }),
);

function flatten(node: FieldObjectDefinition): FieldObjectDefinition[] {
  return [node, ...(node.kind === 'group' ? node.children.flatMap(flatten) : [])];
}
/** The scene's objects, as main-explorer passes them to Sources. */
const living = (root: FieldObjectDefinition) => (root.kind === 'group' ? root.children.flatMap(flatten) : []);
/** The document root with the node `target` replaced by `change(target)`. */
function patched(
  root: FieldObjectDefinition,
  target: string,
  change: (node: FieldObjectDefinition) => FieldObjectDefinition,
): FieldObjectDefinition {
  const next = root.id === target ? change(root) : root;
  return next.kind === 'group'
    ? { ...next, children: next.children.map((child) => patched(child, target, change)) }
    : next;
}
function mount(grid: GridFieldObject, root: FieldObjectDefinition) {
  const nodes = living(root);
  const edits: FieldEditOperation[] = [],
    host = document.createElement('div');
  document.body.append(host);
  hosts.push(host);
  render(
    createElement(GridPanel, {
      grid,
      root,
      nodes,
      onEdit: (operation) => edits.push(operation),
      onRestart: () => {},
    }),
    host,
  );
  const labelled = (text: string) =>
    Array.from(host.querySelectorAll('label')).find((label) => label.textContent?.startsWith(text));
  const picker = (text: string) => labelled(text)?.querySelector('select') ?? undefined;
  const choose = (text: string, value: string) => {
    const select = picker(text)!;
    select.value = value;
    select.dispatchEvent(new Event('change', { bubbles: true }));
  };
  const last = () => (edits.at(-1) as Extract<FieldEditOperation, { kind: 'replace-grid' }>).grid;
  return { labelled, picker, choose, last, edits };
}

test('each role picks from the targets its binding rule allows, keeps its mapping and unbinds with None', () => {
  const { root } = createGridScene('grid-double-slit').document,
    grid = flatten(root).find((node): node is GridFieldObject => node.kind === 'grid')!;
  const { labelled, picker, choose, last } = mount(grid, root);
  const options = (text: string) => Array.from(picker(text)!.options, (option) => option.value);
  // Living's scalar fields and groups, never the grid, Living itself, the Painted branch or the coherent emitters.
  expect(options('Walls input')).toEqual(['', 'walls', 'wall-low', 'wall-middle', 'wall-high']);
  expect(options('Emitters input')).toEqual(['', 'grid-double-slit-emitters']);
  expect(picker('Walls input')!.value).toBe('walls');
  expect(picker('Index input')!.value).toBe('');
  // Bound roles show their mapping values; unbound ones do not.
  expect(Number(labelled('Walls level')?.querySelector('input')!.value)).toBe(0);
  expect(labelled('Loss scale')).toBeUndefined();

  choose('Loss input', 'wall-middle');
  expect(last().inputs.loss).toEqual({ object: 'wall-middle', mapping: { scale: 1 } });
  // Rebinding keeps the role's mapping values; None unbinds.
  choose('Walls input', 'wall-low');
  expect(last().inputs.walls).toEqual({ object: 'wall-low', mapping: { level: 0 } });
  choose('Walls input', '');
  expect(Object.keys(last().inputs)).toEqual(['emitters']);
});

test('the lock-in reference offers the enabled steady emitters of the bound group, and Strongest unsets it', () => {
  const { root } = createGridScene('grid-glass-lens').document,
    grid = flatten(root).find((node): node is GridFieldObject => node.kind === 'grid')!;
  const { picker, choose, last } = mount(grid, root);
  const reference = picker('Lock-in reference')!;
  expect(reference.value).toBe('');
  expect(reference.options).toHaveLength(26);
  choose('Lock-in reference', 'front-13');
  expect(last().reference).toBe('front-13');

  // A dangling reference stays shown; Strongest removes it.
  const dangling: GridDefinition = { ...grid.grid, reference: 'gone' };
  const again = mount({ ...grid, grid: dangling }, root);
  const shown = Array.from(again.picker('Lock-in reference')!.options).at(-1)!;
  expect([shown.value, shown.textContent]).toEqual(['gone', 'gone (off or not steady; strongest used)']);
  again.choose('Lock-in reference', '');
  expect('reference' in again.last()).toBe(false);

  // Without a bound emitters group there is nothing to pick.
  const { emitters: _emitters, ...unbound } = grid.grid.inputs;
  expect(
    mount({ ...grid, grid: { ...grid.grid, inputs: unbound } }, root).picker('Lock-in reference'),
  ).toBeUndefined();

  // A disabled emitter drives nothing, so it is no normal choice; named as the reference it reads as the runtime uses it.
  const off = patched(root, 'front-13', (node) => ({ ...node, enabled: false }));
  const disabled = mount({ ...grid, grid: { ...grid.grid, reference: 'front-13' } }, off);
  const choices = Array.from(disabled.picker('Lock-in reference')!.options);
  expect(choices).toHaveLength(26);
  expect(choices.filter((item) => item.value === 'front-13').map((item) => item.textContent)).toEqual([
    'Element 13 (off or not steady; strongest used)',
  ]);
});

test('a Lattice Boltzmann grid reads and edits its authored Reynolds length', () => {
  // The Kármán scene is Re 100 at its 0.07 cylinder: ν = 0.46875 · 0.07 / 100.
  const { root } = createFieldScene('grid-lbm-karman').document,
    grid = flatten(root).find((node): node is GridFieldObject => node.kind === 'grid')!;
  const { labelled, last } = mount(grid, root);
  expect(labelled('Reynolds length')?.textContent).toContain('Re 100');
  // Read-only: the lattice speed 0.06 at inflow 0.46875 on 384 nodes is 3000 steps a second.
  expect(document.querySelector('.grid-steps')?.textContent).toBe('3000 steps/s');
  const input = labelled('Reynolds length')!.querySelector('input')!;
  input.value = '0.14';
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.dispatchEvent(new Event('change', { bubbles: true }));
  expect(last()).toEqual({ ...grid.grid, reynoldsLength: 0.14 });
  const accepted = mount({ ...grid, grid: last() }, root);
  expect(accepted.labelled('Reynolds length')?.textContent).toContain('Re 200');
});

test('an under-resolved emitter frequency shows the size it needs in the grid Units, and clears once raised', () => {
  const { root } = createGridScene('grid-double-slit').document,
    grid = flatten(root).find((node): node is GridFieldObject => node.kind === 'grid')!,
    emitter = flatten(root).find(
      (node) => node.kind === 'complex-field' && node.producer.kind === 'emitter',
    )!;
  const at = (hz: number, size: number, units?: GridDefinition['units']) => {
    hosts.splice(0).forEach((host) => {
      render(null, host);
      host.remove();
    });
    const loud = patched(root, emitter.id, (node) =>
      node.kind === 'complex-field' && node.producer.kind === 'emitter'
        ? { ...node, producer: { ...node.producer, frequency: hz } }
        : node,
    );
    return mount({ ...grid, grid: { ...grid.grid, size, ...(units && { units }) } }, loud);
  };
  const notice = () => document.querySelector('[aria-label="Under-resolved frequency"]')?.textContent;
  // 6 GHz is 5 scene Hz: 120 nodes per metre.
  at(5, 64);
  expect(notice()).toContain('6 GHz');
  expect(notice()).toContain('raise Size to 120');
  at(5, 120);
  expect(notice()).toBeUndefined();
  // A Sound grid reads the same model in Hz: 8000 Hz is 5.83 scene Hz, which needs 140 nodes per metre.
  at(8000 / 1372, 64, 'sound');
  expect(notice()).toContain('8000 Hz');
  expect(notice()).toContain('raise Size to 140');
  at(8000 / 1372, 140, 'sound');
  expect(notice()).toBeUndefined();
});

test('the spectral size edits report the snapped extent and commit both axes with Refine', () => {
  const { root } = createFieldScene('grid-oil-and-water').document,
    grid = flatten(root).find((node): node is GridFieldObject => node.kind === 'grid')!;
  const set = (panel: ReturnType<typeof mount>, label: string, value: string) => {
    const input = panel.labelled(label)!.querySelector('input')!;
    input.value = value;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  };
  const initial = mount(grid, root);
  set(initial, 'Width', '0.7');
  const narrower = initial.last();
  expect(narrower.extent).toEqual({ width: 0.5, height: 0.5 });
  const accepted = mount({ ...grid, grid: narrower }, root);
  expect(Number(accepted.labelled('Width')!.querySelector('input')!.value)).toBe(0.5);
  set(accepted, 'Size', '384');
  expect(accepted.last().size).toBe(384);
  expect(accepted.last().extent).toEqual({ width: 2 / 3, height: 2 / 3 });
  expect(accepted.edits).toHaveLength(1);
});

test('the Units select saves a preset and drops it for Radio', () => {
  const { root } = createGridScene('grid-double-slit').document,
    grid = flatten(root).find((node): node is GridFieldObject => node.kind === 'grid')!;
  const first = mount(grid, root);
  expect(first.picker('Units')!.value).toBe('radio');
  first.choose('Units', 'sound');
  expect(first.last().units).toBe('sound');
  const second = mount({ ...grid, grid: first.last() }, root);
  expect(second.labelled('Width (m)')).toBeDefined();
  second.choose('Units', 'radio');
  expect('units' in second.last()).toBe(false);
});
