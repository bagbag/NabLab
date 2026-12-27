import { expect, test } from 'vite-plus/test';

import { judge, most, pick, sheet } from '../../tooling/robot.mjs';
import { starts } from '../../tooling/scene-starts.mjs';
import { mainSceneCatalog } from '../app/main-controls.ts';

const ids = mainSceneCatalog.map(({ id }) => id);

/** A dark picture of 100 pixels with one lit where asked. */
const picture = (lit) =>
  Array.from({ length: 100 }, (_, i) => (i === lit ? [200, 200, 200, 255] : [0, 0, 0, 255])).flat();
const played = { clocks: [1, 5], paused: false, text: 't 5.00 s', errors: [], action: 'button Go' };

test('takes scenes by id and by place, and refuses the rest', () => {
  expect(pick(`${ids[5]} 1-2,${ids[0]}`, ids)).toEqual([ids[5], ids[0], ids[1]]);
  expect(() => pick('no-such-scene', ids)).toThrow();
  expect(() => pick('', ids)).toThrow();
  expect(() => pick(`1-${most + 1}`, ids)).toThrow();
});

test('every first action belongs to a scene', () => {
  expect(Object.keys(starts).filter((id) => !ids.includes(id))).toEqual([]);
});

const flags = (change, ...pictures) => judge({ ...played, ...change, pictures }).flags;

test('flags what a person should look at', () => {
  const [a, b, c] = [picture(1), picture(2), picture(3)];
  expect(flags({}, a, a, b, c)).toEqual([]);
  expect(flags({}, a, a, a, a)).toEqual(['nothing changed after the action']);
  expect(flags({}, a, b, b, b)).toEqual([]);
  expect(judge({ ...played, pictures: [a, a, b, b] }).notes).toEqual([
    'picture stood still while the clock ran',
  ]);
  expect(flags({ clocks: [1, 1], paused: true }, a, a, b, b)).toEqual(['stopped: paused']);
  expect(flags({}, a, a, b, picture())).toEqual(['empty picture']);
  expect(flags({ text: 'LoadNaN kg', errors: ['boom'] }, a, a, b, c)).toEqual(['console: boom', 'shows NaN']);
});

test('the sheet lists flagged scenes first and escapes what a page said', () => {
  const page = sheet([
    { id: 'a-fine', flags: [] },
    { id: 'b-bad', flags: ['console: <img>'], shots: ['b-bad-before.jpg'] },
  ]);
  expect(page.indexOf('b-bad')).toBeLessThan(page.indexOf('a-fine'));
  expect(page).toContain('console: &#60;img&#62;');
  expect(page).toContain('src="b-bad-before.jpg"');
});
