import assert from 'node:assert/strict';

import { test } from 'vite-plus/test';

import { sourceFormulas } from '../field.ts';
import { validateScalarDocument, decodeScalarRecipe } from '../model/scalar-document.ts';
import { hasRemixableScalarFields, remixScalarDocument } from '../model/scalar-remix.ts';
import { createSpatialState, advanceSpatialState } from '../runtime/spatial-state.ts';
import {
  createGaussianDocument,
  createPaintedSaddleDocument,
  encodeScalarRecipe,
} from './fixtures/scalar-recipe.ts';

const leaf = (document) => document.root.children[0].children[0];
function freeze(value) {
  if (value && typeof value === 'object') {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
  return value;
}
function unchangedFields(document) {
  const copy = structuredClone(document);
  const visit = (node) => {
    if (node.kind === 'group') {
      node.children.forEach(visit);
    } else if (node.producer.kind === 'influence' && node.producer.formula !== 'custom') {
      node.gain = '<native gain>';
      if (sourceFormulas.find((formula) => formula.id === node.producer.formula)?.supportsSoftness) {
        node.producer.softness = '<edge softness>';
      }
    }
  };
  visit(copy.root);
  return copy;
}

test('seeded default Gaussian changes without rounding and reproduces exactly', () => {
  const document = freeze(createGaussianDocument());
  const result = remixScalarDocument(document, 0);
  assert.equal(leaf(result).gain, 0.8 + 0.4 * (1013904223 / 0x100000000));
  assert.notEqual(leaf(result).gain, leaf(document).gain);
  assert.deepEqual(result, remixScalarDocument(document, 0));
  assert.notDeepEqual(result, remixScalarDocument(document, 1));
  assert.doesNotThrow(() => remixScalarDocument(document, 0xffffffff));
});

test('ordinary repeated Remix can strengthen as well as weaken', () => {
  const document = createGaussianDocument();
  assert.ok(leaf(remixScalarDocument(document, 0)).gain < 1);
  assert.ok(leaf(remixScalarDocument(document, 1000)).gain > 1);
  let stronger = document;
  for (let step = 0; step < 6; step++) {
    stronger = remixScalarDocument(stronger, 1000);
  }
  assert.ok(leaf(stronger).gain > 1);
  assert.ok(leaf(remixScalarDocument(stronger, 0)).gain < leaf(stronger).gain);
});

test('ordered nested native leaves receive distinct factors and preserve immutable authored structure', () => {
  const document = createGaussianDocument();
  document.root.children.push({ ...leaf(document), id: 'negative', gain: -2, offset: 0.3 });
  const before = structuredClone(document),
    result = remixScalarDocument(freeze(document), 1000);
  assert.deepEqual(document, before);
  assert.deepEqual(unchangedFields(result), unchangedFields(document));
  assert.notEqual(leaf(result).gain, result.root.children[1].gain / -2);
  assert.deepEqual(
    result.root.children.map((node) => node.id),
    ['moving', 'negative'],
  );
  assert.equal(result.selectedField, document.selectedField);
  assert.equal(result.root.aggregate, document.root.aggregate);
  assert.equal(leaf(result).producer, leaf(document).producer);
});

test('only registered softness-capable formulas vary edges with their native gain', () => {
  for (const formula of sourceFormulas) {
    const document = createGaussianDocument();
    leaf(document).producer.formula = formula.id;
    const result = remixScalarDocument(freeze(document), 1000);
    validateScalarDocument(result);
    assert.deepEqual(unchangedFields(result), unchangedFields(document));
    if (formula.supportsSoftness) {
      assert.equal(leaf(result).producer.softness, 0.12 * leaf(result).gain);
      assert.ok(leaf(result).producer.softness > 0.12);
    } else {
      assert.equal(leaf(result).producer, leaf(document).producer);
    }
  }
});

test('ordinary signed gains and supported softness stay within relative bounds in both directions', () => {
  for (const gain of [0.1, -0.1, 1, -1, 2.5, -2.5]) {
    const document = createGaussianDocument();
    leaf(document).gain = gain;
    leaf(document).producer.formula = 'cone';
    for (const seed of [0, 1, 1000, 4096, 0xffffffff]) {
      const changed = leaf(remixScalarDocument(document, seed));
      assert.equal(Math.sign(changed.gain), Math.sign(gain));
      assert.ok(changed.gain / gain >= 0.8 && changed.gain / gain < 1.2);
      assert.ok(changed.producer.softness / 0.12 >= 0.8 && changed.producer.softness / 0.12 < 1.2);
    }
  }
});

test('positive and negative zero gains retain exact sign and unchanged native identity', () => {
  for (const gain of [0, -0]) {
    const document = createGaussianDocument();
    leaf(document).gain = gain;
    const result = remixScalarDocument(freeze(document), 1000);
    assert.equal(result, document);
    assert.ok(Object.is(leaf(result).gain, gain));
    const shaped = createGaussianDocument();
    leaf(shaped).gain = gain;
    leaf(shaped).producer.formula = 'cone';
    const changed = remixScalarDocument(freeze(shaped), 1000);
    assert.equal(changed, shaped);
    assert.ok(Object.is(leaf(changed).gain, gain));
    assert.equal(hasRemixableScalarFields(shaped), false);
  }
});

test('disabled leaves and ancestors retain their exact objects and consume no native variation', () => {
  const document = createGaussianDocument(),
    native = leaf(document);
  document.root.children.push({ ...native, id: 'enabled' });
  document.root.children[0].enabled = false;
  const result = remixScalarDocument(freeze(document), 0);
  assert.equal(result.root.children[0], document.root.children[0]);
  assert.equal(result.root.children[1].gain, leaf(remixScalarDocument(createGaussianDocument(), 0)).gain);
  for (const disable of [
    (d) => {
      d.root.enabled = false;
    },
    (d) => {
      leaf(d).enabled = false;
    },
  ]) {
    const disabled = createGaussianDocument();
    disable(disabled);
    assert.equal(remixScalarDocument(freeze(disabled), 1), disabled);
  }
});

test('empty, painted-only and custom-only scenes are exact no-ops', () => {
  const empty = createGaussianDocument();
  empty.root.children = [];
  const custom = createGaussianDocument();
  leaf(custom).producer = {
    kind: 'influence',
    formula: 'custom',
    softness: 0.12,
    code: '(()=>{throw Error("not activated")})()',
  };
  for (const document of [empty, createPaintedSaddleDocument(), custom]) {
    assert.equal(hasRemixableScalarFields(document), false);
    assert.equal(remixScalarDocument(freeze(document), 1), document);
  }
});

test('eligibility inspection shares ancestor/native/nonzero rules and leaves the seeded edit untouched', () => {
  const document = createGaussianDocument(),
    zero = structuredClone(leaf(document));
  zero.id = 'zero';
  zero.gain = -0;
  zero.producer.formula = 'cone';
  document.root.children.unshift(zero);
  const before = structuredClone(document);
  freeze(document);
  assert.equal(hasRemixableScalarFields(document), true);
  assert.equal(hasRemixableScalarFields(document), true);
  const result = remixScalarDocument(document, 0);
  assert.equal(result.root.children[0], zero);
  assert.equal(
    result.root.children[1].children[0].gain,
    leaf(remixScalarDocument(createGaussianDocument(), 0)).gain,
  );
  assert.deepEqual(document, before);
  for (const disable of [
    (d) => {
      d.root.enabled = false;
    },
    (d) => {
      d.root.children[0].enabled = false;
    },
    (d) => {
      leaf(d).enabled = false;
    },
  ]) {
    const disabled = createGaussianDocument();
    disable(disabled);
    assert.equal(hasRemixableScalarFields(freeze(disabled)), false);
  }
  const negative = createGaussianDocument();
  leaf(negative).gain = -1;
  assert.equal(hasRemixableScalarFields(freeze(negative)), true);
});

test('mixed imported custom code stays staged and painted authored data stays untouched', () => {
  const document = createGaussianDocument(),
    custom = structuredClone(leaf(document));
  custom.id = 'custom';
  custom.producer = {
    kind: 'influence',
    formula: 'custom',
    softness: 0.12,
    code: '(()=>{throw Error("must remain staged")})()',
  };
  document.root.children.unshift(custom, createPaintedSaddleDocument().root.children[0]);
  const decoded = decodeScalarRecipe(encodeScalarRecipe(document)),
    before = structuredClone(decoded);
  const result = remixScalarDocument(freeze(decoded.document), 1000);
  assert.deepEqual(decoded, before);
  assert.deepEqual(decoded.customCode, [{ id: 'custom', code: custom.producer.code }]);
  assert.equal(result.root.children[0], decoded.document.root.children[0]);
  assert.equal(result.root.children[1], decoded.document.root.children[1]);
  assert.equal(
    result.root.children[2].children[0].gain,
    leaf(remixScalarDocument(createGaussianDocument(), 1000)).gain,
  );
  assert.deepEqual(decodeScalarRecipe(encodeScalarRecipe(result)).document, result);
});

test('frames, domains, initialization, paths and motion trajectories remain unchanged', () => {
  const document = createGaussianDocument(),
    moving = document.root.children[0];
  moving.domain = { x: 0.5, y: 0.5, size: 2, rotation: 0.3 };
  moving.orbit = { cx: 0.4, cy: 0.6, rx: 0.2, ry: 0.1, angle: 0.3, phase: 0.7, speed: 1 };
  moving.wander = { cx: 0.5, cy: 0.5, inner: 0.1, outer: 0.3, rate: 1 };
  const result = remixScalarDocument(freeze(document), 1000);
  assert.deepEqual(unchangedFields(result), unchangedFields(document));
  assert.equal(result.root.children[0].frame, moving.frame);
  assert.equal(result.root.children[0].domain, moving.domain);
  assert.equal(leaf(result).frame, leaf(document).frame);
  let state = createSpatialState(document.root),
    remixedState = createSpatialState(result.root);
  for (let tick = 0; tick < 3; tick++) {
    state = advanceSpatialState(document.root, state, 1 / 60);
    remixedState = advanceSpatialState(result.root, remixedState, 1 / 60);
    assert.deepEqual(remixedState, state);
  }
});

test('all reducers, group modifiers, offsets, selections and organization groups are preserved', () => {
  for (const method of ['sum', 'mean', 'max', 'min', 'product', 'rss', 'subtract', null]) {
    const document = createGaussianDocument();
    document.root.aggregate = method ? { kind: 'scalar', method, gain: -3, offset: 0.2 } : null;
    document.selectedField = { object: 'blob', output: 'value', kind: 'scalar' };
    leaf(document).offset = -0.75;
    const result = remixScalarDocument(freeze(document), 1000);
    assert.deepEqual(unchangedFields(result), unchangedFields(document));
    assert.equal(result.root.aggregate, document.root.aggregate);
  }
});

test('smaller signed leaf gains can break aggregate cancellation: runtime validation is mandatory', () => {
  const document = createGaussianDocument(),
    native = leaf(document);
  document.root.children = [
    { ...native, id: 'positive', gain: 1e6 },
    { ...native, id: 'negative', gain: -1e6 },
  ];
  document.root.aggregate.gain = 100;
  const result = remixScalarDocument(freeze(document), 1);
  validateScalarDocument(result);
  assert.ok(result.root.children.every((node) => Math.abs(node.gain) < 1e6));
  assert.equal(
    document.root.children.reduce((sum, node) => sum + node.gain, 0),
    0,
  );
  // Algebra at coincident Gaussian centers (raw=1), not a CPU field evaluator or GPU acceptance run.
  assert.ok(Math.abs(result.root.children.reduce((sum, node) => sum + node.gain, 0) * 100) > 1e6);
});

test('malformed seeds and documents reject rather than changing authored input', () => {
  const document = freeze(createGaussianDocument());
  for (const seed of [-1, 2 ** 32, 0.5, NaN, Infinity, undefined, '1', null]) {
    assert.throws(() => remixScalarDocument(document, seed), /unsigned 32-bit/);
  }
  for (const change of [
    (d) => {
      leaf(d).gain = Infinity;
    },
    (d) => {
      leaf(d).offset = NaN;
    },
    (d) => {
      leaf(d).frame.size = 0;
    },
    (d) => {
      leaf(d).producer.softness = 0;
    },
    (d) => {
      d.selectedField.object = 'missing';
    },
    (d) => {
      d.root.children.push(d.root.children[0]);
    },
  ]) {
    const invalid = createGaussianDocument();
    change(invalid);
    const before = structuredClone(invalid);
    assert.throws(() => remixScalarDocument(freeze(invalid), 0));
    assert.deepEqual(invalid, before);
  }
});
