import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { runInNewContext } from 'node:vm';

import { test } from 'vite-plus/test';

import { readLegacySource } from './legacy-source.mjs';

const paletteCode = stripTypeScriptTypes(
  readLegacySource(new URL('../palettes.ts', import.meta.url), 'utf8'),
  { mode: 'strip' },
);
import {
  fieldPalettes,
  fieldPalette,
  paletteIndexer,
  paletteIndex,
  paletteColor,
  paletteGradient,
  paletteNotices,
} from '../palettes.ts';
const hex = (id, index) =>
  '#' + Buffer.from(fieldPalette(id).rgba.slice(index * 4, index * 4 + 3)).toString('hex');

// Independent fixtures: original rows in Matplotlib v3.10.7 _cm_listed.py and
// Crameri's ScientificColourMaps8.zip (8.0.1), round(255*c), opaque alpha.
// Twilight samples source rows 0,2,...,508,0: 255 periodic intervals plus closure.
const references = {
  viridis: [
    '3f712e85e75bbbbe5003a91ff6f038f1287255270b6e22fd888e28499cb1cfd2',
    '#440154',
    '#3b528b',
    '#21918c',
    '#5ec962',
    '#fde725',
  ],
  magma: [
    '50dd52589b2b2ce6e30e3d3e65aefedf4acf43bd099bb66b4582b39864ca6df5',
    '#000004',
    '#51127c',
    '#b73779',
    '#fc8961',
    '#fcfdbf',
  ],
  inferno: [
    '720934ec00e79a0a60c6c63c4cb8f82c91a8e6565ee1ecbfd4716f47125b897b',
    '#000004',
    '#57106e',
    '#bc3754',
    '#f98e09',
    '#fcffa4',
  ],
  plasma: [
    '5b3cb4f2491d7e867e0c6bf3509dcd90b4896518750d23c5d644fbd41500ec1f',
    '#0d0887',
    '#7e03a8',
    '#cc4778',
    '#f89540',
    '#f0f921',
  ],
  cividis: [
    'fa34e03df2aac0396eb738bdb39bdecb652c180a7bd1ad740248fef10e263fae',
    '#00224e',
    '#434e6c',
    '#7d7c78',
    '#bcae6c',
    '#fee838',
  ],
  batlow: [
    'bd134badeb1f6957bd1cf1b09a2997080c1b80581d8e40a63fe0dca8b3b66ba4',
    '#011959',
    '#226061',
    '#828231',
    '#f29d6d',
    '#faccfa',
  ],
  berlin: [
    'ef7d3ef0de0b5b85188a835f1fb13c84a4de48878903198e2810d0f461032116',
    '#9eb0ff',
    '#286886',
    '#190c09',
    '#7d341e',
    '#ffadad',
  ],
  twilight: [
    '190b6dad780526cc436050dbf03c619744db6ab06ab7479a4478e43e7614d1b1',
    '#e2d9e2',
    '#6275ba',
    '#301437',
    '#b35953',
    '#e2d9e2',
  ],
};

test('exact authorized catalog has 256 fully opaque entries per palette', () => {
  assert.deepEqual(
    Array.from(fieldPalettes, (p) => p.id).toSorted(),
    [...Object.keys(references), 'gray', 'classic'].toSorted(),
  );
  for (const palette of fieldPalettes) {
    assert.equal(fieldPalette(palette.id), palette);
    assert.ok(palette.rgba instanceof Uint8ClampedArray);
    assert.equal(palette.rgba.length, 256 * 4);
    assert.ok(palette.name.length > 0);
    assert.equal(
      palette.kind,
      palette.id === 'berlin' ? 'diverging' : palette.id === 'twilight' ? 'cyclic' : 'sequential',
    );
    for (let i = 3; i < palette.rgba.length; i += 4) {
      assert.equal(palette.rgba[i], 255);
    }
  }
});

test('all scientific samples and complete LUT fingerprints match the primary source data', () => {
  for (const [id, [digest, ...samples]] of Object.entries(references)) {
    assert.equal(createHash('sha256').update(fieldPalette(id).rgba).digest('hex'), digest, id);
    [0, 64, 128, 192, 255].forEach((index, i) => assert.equal(hex(id, index), samples[i], `${id}[${index}]`));
  }
});

test('gray is a linear byte ramp and classic is explicitly artistic blue to amber', () => {
  for (let i = 0; i < 256; i++) {
    assert.equal(hex('gray', i), '#' + i.toString(16).padStart(2, '0').repeat(3));
  }
  assert.equal(hex('classic', 0), '#141e3c');
  assert.equal(hex('classic', 255), '#f5b455');
  assert.match(fieldPalette('classic').name, /classic blue.amb.*artistic/i);
  assert.doesNotMatch(fieldPalette('classic').name, /uniform/i);
});

test('twilight closes the periodic wrap with identical endpoints and smooth neighboring colors', () => {
  assert.equal(hex('twilight', 0), hex('twilight', 255));
  assert.equal(hex('twilight', 254), '#e2d9e1');
  assert.equal(
    paletteColor(-Math.PI, -Math.PI, Math.PI, 'twilight'),
    paletteColor(Math.PI, -Math.PI, Math.PI, 'twilight'),
  );
  const rgba = fieldPalette('twilight').rgba;
  for (let i = 0; i < 255; i++) {
    for (let c = 0; c < 3; c++) {
      assert.ok(Math.abs(rgba[i * 4 + c] - rgba[(i + 1) * 4 + c]) <= 5, `twilight discontinuity at ${i}`);
    }
  }
});

test('fixed bounds, rounding and clamping produce integer indices and corresponding hex colors', () => {
  for (const { id } of fieldPalettes) {
    if (id === 'berlin') {
      continue;
    }
    assert.equal(paletteIndex(-100, 2, 6, id), 0);
    assert.equal(paletteIndex(100, 2, 6, id), 255);
    assert.equal(paletteIndex(2, 2, 6, id), 0);
    assert.equal(paletteIndex(4, 2, 6, id), 128);
    assert.equal(paletteIndex(6, 2, 6, id), 255);
    for (let i = 0; i <= 256; i++) {
      const value = 2 + i / 64,
        index = paletteIndex(value, 2, 6, id);
      assert.equal(index, Math.round((i / 256) * 255));
      assert.equal(paletteColor(value, 2, 6, id), hex(id, index));
    }
  }
});

test('Berlin uses two slopes about zero for asymmetric signed ranges', () => {
  for (const [min, max] of [
    [-2, 6],
    [-6, 2],
    [-1e308, 1e308],
  ]) {
    assert.equal(paletteIndex(min, min, max, 'berlin'), 0);
    assert.equal(paletteIndex(min / 2, min, max, 'berlin'), 64);
    assert.equal(paletteIndex(0, min, max, 'berlin'), 128);
    assert.equal(paletteIndex(max / 2, min, max, 'berlin'), 191);
    assert.equal(paletteIndex(max, min, max, 'berlin'), 255);
  }
  assert.equal(paletteIndex(0, -2, 6, 'viridis'), 64);
});

test('Berlin keeps zero neutral outside one-sided bounds and uses only the relevant half', () => {
  for (const [min, max] of [
    [2, 6],
    [0, 6],
  ]) {
    assert.equal(paletteIndex(0, min, max, 'berlin'), 128);
    assert.equal(paletteIndex(-100, min, max, 'berlin'), 128);
    assert.equal(paletteIndex(2, min, max, 'berlin'), 170);
    assert.equal(paletteIndex(3, min, max, 'berlin'), 191);
    assert.equal(paletteIndex(6, min, max, 'berlin'), 255);
    assert.equal(paletteIndex(100, min, max, 'berlin'), 255);
    for (let i = 0; i <= 256; i++) {
      const value = min * (1 - i / 256) + (max * i) / 256;
      const index = paletteIndex(value, min, max, 'berlin');
      assert.equal(index, Math.round((0.5 + 0.5 * (value / max)) * 255));
      assert.equal(paletteColor(value, min, max, 'berlin'), hex('berlin', index));
    }
  }
  for (const [min, max] of [
    [-6, -2],
    [-6, 0],
  ]) {
    assert.equal(paletteIndex(0, min, max, 'berlin'), 128);
    assert.equal(paletteIndex(100, min, max, 'berlin'), 128);
    assert.equal(paletteIndex(-2, min, max, 'berlin'), 85);
    assert.equal(paletteIndex(-3, min, max, 'berlin'), 64);
    assert.equal(paletteIndex(-6, min, max, 'berlin'), 0);
    assert.equal(paletteIndex(-100, min, max, 'berlin'), 0);
    for (let i = 0; i <= 256; i++) {
      const value = min * (1 - i / 256) + (max * i) / 256;
      const index = paletteIndex(value, min, max, 'berlin');
      assert.equal(index, Math.round(0.5 * (1 - value / min) * 255));
      assert.equal(paletteColor(value, min, max, 'berlin'), hex('berlin', index));
    }
  }
});

test('finite extreme ranges avoid overflowing normalization', () => {
  for (const { id } of fieldPalettes) {
    for (const [value, expected] of [
      [-1e308, 0],
      [0, 128],
      [1e308, 255],
    ]) {
      assert.equal(paletteIndex(value, -1e308, 1e308, id), expected);
    }
    assert.equal(paletteIndex(1e-320, 0, 2e-320, id), id === 'berlin' ? 191 : 128);
  }
});

test('cached indexers retain scalar semantics and validate each sample for every palette', () => {
  for (const { id } of fieldPalettes) {
    for (const [min, max] of [
      [-2, 6],
      [-6, 2],
      [2, 6],
      [-6, -2],
      [0, 6],
      [-6, 0],
      [-1e308, 1e308],
      [0, 2e-320],
    ]) {
      const index = paletteIndexer(min, max, id);
      assert.equal(typeof index, 'function');
      for (const value of [
        -Number.MAX_VALUE,
        min,
        min * 0.75 + max * 0.25,
        0,
        min * 0.25 + max * 0.75,
        max,
        Number.MAX_VALUE,
      ]) {
        assert.equal(index(value), paletteIndex(value, min, max, id));
        assert.ok(Number.isInteger(index(value)) && index(value) >= 0 && index(value) <= 255);
      }
      for (const bad of [NaN, Infinity, -Infinity, null, undefined, '1']) {
        assert.throws(() => index(bad), /finite/i);
      }
    }
  }
});

test('30,000 cached raster samples do not repeat palette lookup or range validation', () => {
  const results = runInNewContext(
    paletteCode +
      `
    const indices = ['berlin', 'viridis', 'twilight'].map(id => paletteIndexer(-2, 6, id));
    fieldPalette = () => { throw new Error('repeated palette lookup'); };
    paletteValidateRange = () => { throw new Error('repeated range validation'); };
    indices.map(index => Array.from({length: 30000}, (_, i) => index(i % 9 - 2)));
  `,
    { Uint8ClampedArray },
  );
  assert.equal(results.length, 3);
  assert.deepEqual(
    Array.from(results, (row) => row.length),
    [30000, 30000, 30000],
  );
  assert.deepEqual(
    Array.from(results, (row) => row.slice(0, 9)).map((row) => Array.from(row)),
    [
      [0, 64, 128, 149, 170, 191, 212, 234, 255],
      [0, 32, 64, 96, 128, 159, 191, 223, 255],
      [0, 32, 64, 96, 128, 159, 191, 223, 255],
    ],
  );
});

test('legend stops use the field mapping, with Berlin neutral at the physical zero offset', () => {
  for (const { id } of fieldPalettes) {
    for (const [min, max] of [
      [-2, 6],
      [-6, 2],
      [2, 6],
      [-6, -2],
      [0, 6],
      [-6, 0],
      [-1e308, 1e308],
    ]) {
      const gradient = paletteGradient(id, min, max);
      assert.match(gradient, /^linear-gradient\(to right, /);
      const stops = [...gradient.matchAll(/(#[0-9a-f]{6}) ([\d.e+-]+)%/g)];
      assert.equal(stops.length, 33);
      assert.equal(Number(stops[0][2]), 0);
      assert.equal(Number(stops.at(-1)[2]), 100);
      assert.equal(stops[0][1], paletteColor(min, min, max, id));
      assert.equal(stops.at(-1)[1], paletteColor(max, min, max, id));
      let previous = -1;
      for (const [, color, percent] of stops) {
        const position = Number(percent) / 100;
        assert.ok(position >= previous);
        previous = position;
        const value = min * (1 - position) + max * position;
        assert.equal(color, paletteColor(value, min, max, id), `${id} at ${percent}%`);
      }
      if (id === 'berlin' && min < 0 && max > 0) {
        const offset = (min / (min - max)) * 100;
        // The extreme range overflows min-max; its zero offset is still 50%.
        const center = stops.find(([, , p]) => Number(p) === (Number.isFinite(min - max) ? offset : 50));
        assert.ok(center);
        assert.equal(center[1], paletteColor(0, min, max, id));
      }
      if (id === 'berlin' && (min > 0 || max < 0)) {
        assert.ok(
          stops.every(([, color]) => color !== hex('berlin', 128)),
          'zero outside the legend must not appear as its midpoint',
        );
      }
    }
  }
});

test('omitted and zero boost preserve baseline indices, colors and legends exactly', () => {
  for (const { id } of fieldPalettes) {
    for (const [min, max] of [
      [-2, 6],
      [2, 6],
      [-6, -2],
      [-1e308, 1e308],
    ]) {
      const baseline = paletteIndexer(min, max, id),
        identity = paletteIndexer(min, max, id, 0);
      assert.equal(paletteGradient(id, min, max, 0), paletteGradient(id, min, max));
      for (let i = 0; i <= 32; i++) {
        const value = min * (1 - i / 32) + max * (i / 32);
        assert.equal(identity(value), baseline(value));
        assert.equal(paletteIndex(value, min, max, id, 0), baseline(value));
        assert.equal(paletteColor(value, min, max, id, 0), paletteColor(value, min, max, id));
      }
    }
  }
});

test('sequential boost lifts weak values while keeping fixed bounds and clamped endpoints', () => {
  for (const { id, kind } of fieldPalettes) {
    if (kind === 'sequential') {
      for (const boost of [0.5, 1]) {
        const index = paletteIndexer(2, 6, id, boost);
        assert.equal(index(-100), 0);
        assert.equal(index(2), 0);
        assert.equal(index(6), 255);
        assert.equal(index(100), 255);
        assert.equal(index(2.4), boost === 1 ? 144 : 71);
        assert.equal(index(4), boost === 1 ? 222 : 195);
        let previous = -1;
        for (let i = 0; i <= 256; i++) {
          const value = 2 + (4 * i) / 256,
            actual = index(value);
          assert.ok(actual >= previous && actual >= paletteIndex(value, 2, 6, id));
          assert.equal(paletteColor(value, 2, 6, id, boost), hex(id, actual));
          previous = actual;
        }
      }
    }
  }
});

test('Berlin boost stretches each magnitude independently with zero fixed for all signed and one-sided bounds', () => {
  for (const boost of [0.5, 1]) {
    const signed = paletteIndexer(-2, 6, 'berlin', boost);
    assert.equal(signed(-2), 0);
    assert.equal(signed(6), 255);
    assert.equal(signed(0), 128);
    assert.equal(signed(-0.2), boost === 1 ? 55 : 92);
    assert.equal(signed(0.6), boost === 1 ? 200 : 163);
    for (const [min, max] of [
      [2, 6],
      [0, 6],
      [-6, -2],
      [-6, 0],
    ]) {
      const index = paletteIndexer(min, max, 'berlin', boost);
      assert.equal(index(0), 128);
      if (min >= 0) {
        assert.equal(index(-100), 128);
        assert.equal(index(6), 255);
        assert.equal(index(3), boost === 1 ? 238 : 225);
        assert.ok(index(min) >= 128);
      } else {
        assert.equal(index(100), 128);
        assert.equal(index(-6), 0);
        assert.equal(index(-3), boost === 1 ? 17 : 30);
        assert.ok(index(max) <= 128);
      }
      for (let i = 0; i <= 32; i++) {
        const value = min * (1 - i / 32) + (max * i) / 32;
        assert.equal(index(value), paletteIndexer(-6, 6, 'berlin', boost)(value));
      }
    }
  }
});

test('boosted legend colors match the cached raster and contour mapping at unchanged value offsets', () => {
  for (const { id, kind } of fieldPalettes) {
    if (kind !== 'cyclic') {
      for (const [min, max] of [
        [-2, 6],
        [-6, 2],
        [2, 6],
        [-6, -2],
      ]) {
        for (const boost of [0.35, 1]) {
          const index = paletteIndexer(min, max, id, boost);
          const stops = [...paletteGradient(id, min, max, boost).matchAll(/(#[0-9a-f]{6}) ([\d.e+-]+)%/g)];
          const baseline = [...paletteGradient(id, min, max).matchAll(/(#[0-9a-f]{6}) ([\d.e+-]+)%/g)];
          assert.equal(stops.length, 33);
          assert.deepEqual(
            stops.map((stop) => stop[2]),
            baseline.map((stop) => stop[2]),
          );
          for (const [, color, percent] of stops) {
            const p = Number(percent) / 100,
              value = min * (1 - p) + max * p;
            assert.equal(color, hex(id, index(value)));
            assert.equal(color, paletteColor(value, min, max, id, boost));
          }
          if (id === 'berlin' && min < 0 && max > 0) {
            const zero = stops.find((stop) => Number(stop[2]) === (-min / (max - min)) * 100);
            assert.equal(zero?.[1], hex(id, 128));
          }
        }
      }
    }
  }
});

test('boost validation rejects invalid inputs and nonzero cyclic boosts, retaining per-sample finite guards', () => {
  for (const boost of [NaN, Infinity, -Infinity, -0.01, 1.01, null, '0.5']) {
    for (const id of ['viridis', 'berlin', 'twilight']) {
      assert.throws(() => paletteIndexer(-2, 6, id, boost), /boost/i);
      assert.throws(() => paletteIndex(0, -2, 6, id, boost), /boost/i);
      assert.throws(() => paletteColor(0, -2, 6, id, boost), /boost/i);
      assert.throws(() => paletteGradient(id, -2, 6, boost), /boost/i);
    }
  }
  for (const boost of [Number.MIN_VALUE, 0.5, 1]) {
    assert.throws(() => paletteIndexer(0, 1, 'twilight', boost), /cyclic.*boost|boost.*cyclic/i);
    assert.throws(() => paletteIndex(0, 0, 1, 'twilight', boost), /cyclic.*boost|boost.*cyclic/i);
    assert.throws(() => paletteColor(0, 0, 1, 'twilight', boost), /cyclic.*boost|boost.*cyclic/i);
    assert.throws(() => paletteGradient('twilight', 0, 1, boost), /cyclic.*boost|boost.*cyclic/i);
  }
  for (const id of ['viridis', 'berlin']) {
    const index = paletteIndexer(-2, 6, id, 1);
    for (const value of [NaN, Infinity, -Infinity, null, '1']) {
      assert.throws(() => index(value), /finite/i);
    }
    assert.equal(paletteIndex(1, -2, 6, id, Number.MIN_VALUE), paletteIndex(1, -2, 6, id));
  }
});

test('unknown palettes and invalid scalar inputs fail explicitly across the API', () => {
  for (const id of ['unknown', '', 'toString', '__proto__', null, 42]) {
    assert.throws(() => fieldPalette(id), /unknown.*palette/i);
    assert.throws(() => paletteIndexer(-1, 1, id), /unknown.*palette/i);
    assert.throws(() => paletteIndex(0, -1, 1, id), /unknown.*palette/i);
    assert.throws(() => paletteColor(0, -1, 1, id), /unknown.*palette/i);
    assert.throws(() => paletteGradient(id, -1, 1), /unknown.*palette/i);
  }
  for (const bad of [NaN, Infinity, -Infinity, null, undefined, '1']) {
    assert.throws(() => paletteIndex(bad, -1, 1, 'viridis'), /finite/i);
    assert.throws(() => paletteColor(bad, -1, 1, 'viridis'), /finite/i);
    for (const [min, max] of [
      [bad, 1],
      [-1, bad],
    ]) {
      assert.throws(() => paletteIndexer(min, max, 'viridis'), /finite|range/i);
      assert.throws(() => paletteIndex(0, min, max, 'viridis'), /finite|range/i);
      assert.throws(() => paletteColor(0, min, max, 'viridis'), /finite|range/i);
      assert.throws(() => paletteGradient('viridis', min, max), /finite|range/i);
    }
  }
  for (const [min, max] of [
    [0, 0],
    [1, -1],
  ]) {
    assert.throws(() => paletteIndexer(min, max, 'berlin'), /range|min|max/i);
    assert.throws(() => paletteIndex(0, min, max, 'berlin'), /range|min|max/i);
    assert.throws(() => paletteColor(0, min, max, 'berlin'), /range|min|max/i);
    assert.throws(() => paletteGradient('berlin', min, max), /range|min|max/i);
  }
});

test('standalone notice includes the exact full text shipped beside the source', () => {
  assert.equal(
    paletteNotices,
    readFileSync(new URL('../../THIRD-PARTY-NOTICES.txt', import.meta.url), 'utf8'),
  );
  for (const text of [
    'Matplotlib',
    'Copyright (c) 2012-',
    'Fabio Crameri',
    'Copyright (c) 2023',
    'Permission is hereby granted',
    'twilight',
    '510',
    '255',
    'artistic',
  ]) {
    assert.ok(paletteNotices.includes(text), `missing attribution or change note: ${text}`);
  }
});
