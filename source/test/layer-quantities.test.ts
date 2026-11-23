import { expect, test } from 'vite-plus/test';

import { descendants, outputChoices } from '../app/output-choices';
import { fitLook, layerOf, layerReason, passLook, scaleOf, type Look } from '../looks';
import type { FieldRef } from '../model/field-output';
import { decodeFieldRecipe, encodeFieldRecipe } from '../model/field-recipe';
import { createFieldScene } from '../model/field-scenes';
import { activeViews, validateWorkspaceLook, withSelectedOutput } from '../model/field-workspace';

const flow: FieldRef = { object: 'grid', output: 'velocity', meaning: 'velocity' },
  scalar: FieldRef = { object: 'grid', kind: 'scalar', output: 'named', name: 'pressure' },
  speed = { from: 'view', derive: [{ op: 'magnitude' }] } as const;

test('a Look fitted to another output stores the default reading its drawings need there (Q4)', () => {
  const heatmap: Look = {
    layers: [
      { kind: 'field', draw: 'palette' },
      { kind: 'contours', levels: {} },
    ],
    scales: [{ quantity: { from: 'view' }, palette: 'magma' }],
  };
  const onFlow = fitLook(heatmap, flow);
  expect(layerOf(onFlow, 'field')!.quantity).toEqual(speed);
  expect(layerOf(onFlow, 'contours')!.quantity).toEqual(speed);
  // The scale follows its quantity, so the picked palette stays.
  expect(scaleOf(onFlow, speed)?.palette).toBe('magma');
  expect(layerReason(layerOf(onFlow, 'field')!, flow)).toBeUndefined();
  // Back on a scalar the speed chain is refused, so the value reads the scalar itself again.
  const back = fitLook(onFlow, scalar);
  expect(layerOf(back, 'field')!.quantity).toBeUndefined();
  expect(scaleOf(back, undefined)?.palette).toBe('magma');
  // A cycle on a Flow draws its direction; on a scalar, its slope's.
  const cycle = fitLook({ layers: [{ kind: 'field', draw: 'cyclic' }] }, flow);
  expect(layerOf(cycle, 'field')!.quantity).toEqual({ from: 'view', derive: [{ op: 'direction' }] });
  expect(layerOf(fitLook(cycle, scalar), 'field')!.quantity).toEqual({
    from: 'view',
    derive: [{ op: 'gradient' }, { op: 'direction' }],
  });
});

test('the wind Look colours the Flow by speed and draws levels of pressure on their own scale', () => {
  const wind: Look = {
    layers: [
      { kind: 'field', quantity: speed, draw: 'palette' },
      { kind: 'contours', quantity: scalar, levels: {} },
    ],
    scales: [
      { quantity: speed, palette: 'magma' },
      { quantity: scalar, palette: 'berlin', mapping: 'log' },
    ],
  };
  validateWorkspaceLook(wind);
  const pass = passLook(wind, flow);
  expect(pass.quantities).toEqual({ field: { ...flow, derive: [{ op: 'magnitude' }] }, lines: scalar });
  expect(pass.look.fieldScale).toMatchObject({ palette: 'magma', mapping: 'linear' });
  expect(pass.look.lineScale).toMatchObject({ palette: 'berlin', mapping: 'log' });
  expect(pass.look.coloredLevels).toBe(true);
  // Levels on the heatmap's own quantity would match the colour beneath, so they draw white.
  const same = passLook(
    { ...wind, layers: [wind.layers[0], { kind: 'contours', quantity: speed, levels: {} }] },
    flow,
  );
  expect(same.look.coloredLevels).toBe(false);
  // A third distinct scalar on the lattice has no slot: it stays undrawn with a reason.
  const third: Look = {
    ...wind,
    layers: [...wind.layers, { kind: 'caustics', quantity: { from: 'view', derive: [{ op: 'curl' }] } }],
  };
  expect(layerReason(layerOf(third, 'caustics')!, flow, third)).toBeTruthy();
});

test('a scale refuses an unknown mapping and a gamma out of range', () => {
  const look = (scale: object): Look => ({
    layers: [{ kind: 'field', draw: 'palette' }],
    scales: [{ quantity: { from: 'view' }, ...scale }] as Look['scales'],
  });
  expect(() => validateWorkspaceLook(look({ mapping: 'gamma', gamma: 2, reversed: true }))).not.toThrow();
  expect(() => validateWorkspaceLook(look({ mapping: 'bogus' }))).toThrow();
  expect(() => validateWorkspaceLook(look({ mapping: 'gamma', gamma: 50 }))).toThrow();
  expect(() => validateWorkspaceLook(look({ reversed: false }))).toThrow();
});

test('the wind tunnel opens on the wind Look and its recipe round-trips', () => {
  const scene = createFieldScene('grid-lbm-wind-tunnel');
  const [a] = activeViews(scene.workspace);
  expect(layerOf(a.look, 'field')!.quantity).toEqual(speed);
  expect(layerOf(a.look, 'contours')!.quantity).toMatchObject({ output: 'named', name: 'pressure' });
  const decoded = decodeFieldRecipe(encodeFieldRecipe(scene.document, scene.workspace));
  expect(activeViews(decoded.workspace)[0].look).toEqual(a.look);
  // Showing the pressure keeps the contours on it and colours the pressure itself.
  const pressure = outputChoices(descendants(scene.document.root)).find(
    (choice) => choice.output.output === 'named' && choice.output.name === 'pressure',
  )!.output;
  const shown = activeViews(withSelectedOutput(scene.workspace, [a.id], pressure))[0];
  expect(layerOf(shown.look, 'field')!.quantity).toBeUndefined();
  expect(passLook(shown.look, shown.subject).quantities.lines).toEqual(pressure);
});

test('a named vector takes no reading yet, so a heatmap stays undrawn there with its reason', () => {
  const field: FieldRef = { object: 'grid', kind: 'vector', output: 'named', name: 'field' };
  const fitted = fitLook({ layers: [{ kind: 'field', draw: 'palette' }] }, field);
  expect(layerOf(fitted, 'field')!.quantity).toBeUndefined();
  expect(layerReason(layerOf(fitted, 'field')!, field)).toBeTruthy();
});
