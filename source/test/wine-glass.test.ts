// A wine glass against what was measured on real ones: Skeldon et al., Am. J. Phys. 66 (1998), and arXiv 1801.07514 for water.
import { expect, test } from 'vite-plus/test';

import { glassSwing, loudness, swingOn, wears, wineGlass, type GlassSwing } from '../model/wine-glass';
import { cutBowl, glassPieces, jointsOf, swingOfCells, tableBelow, weakest } from '../model/wine-glass-break';
import { wineSounds, wineTones } from '../model/wine-sound';

const oval = glassSwing(2);

test('its tone is that of a real glass of its size, and the next ones are no multiples of it', () => {
  expect(oval.hertz).toBeGreaterThan(600);
  expect(oval.hertz).toBeLessThan(720);
  const more = glassSwing(3).hertz / oval.hertz;
  expect(more).toBeGreaterThan(2.2);
  expect(more).toBeLessThan(2.9);
});

test('water lowers the tone as measured, and most of it near the rim', () => {
  for (const [filled, measured] of [
    [0.25, 855],
    [0.5, 797],
    [0.75, 610],
    [1, 445],
  ]) {
    const share = glassSwing(2, filled).hertz / oval.hertz;
    expect(Math.abs(share - measured / 865)).toBeLessThan(0.06);
  }
});

/** How far the rim goes at most in some seconds of a tone, and when it breaks. */
function drive(swing: GlassSwing, hertz: number, decibels: number, seconds: number) {
  let motion = { re: 0, im: 0 },
    most = 0,
    worn = 0;
  for (let time = 0; time < seconds; time += 0.005) {
    motion = swingOn(motion, swing, hertz, loudness(decibels), 0.005);
    const far = Math.hypot(motion.re, motion.im);
    most = Math.max(most, far);
    worn += wears(swing, far, 0.005, 150e6);
    if (worn >= 1) {
      return { most, breaks: time };
    }
  }
  return { most, breaks: Infinity };
}

test('it swings at its own tone only, and breaks there only when that is loud', () => {
  const heard = drive(oval, oval.hertz, 120, 20);
  // Measured: 0.25 mm at 120 dB.
  expect(heard.most).toBeGreaterThan(0.15e-3);
  expect(heard.most).toBeLessThan(0.4e-3);
  expect(heard.breaks).toBe(Infinity);
  expect(drive(oval, oval.hertz + 5, 120, 20).most).toBeLessThan(0.1 * heard.most);
  const loud = drive(oval, oval.hertz + 0.2, 138, 20);
  expect(loud.breaks).toBeLessThan(5);
  // Real ones broke 1 to 5 mm out.
  expect(loud.most).toBeGreaterThan(1e-3);
  expect(loud.most).toBeLessThan(5e-3);
  expect(drive(oval, oval.hertz + 5, 138, 20).breaks).toBe(Infinity);
  expect(drive(oval, oval.hertz - 5, 138, 20).breaks).toBe(Infinity);
});

test('left alone it rings out as fast as its quality says', () => {
  const seconds = oval.q / (Math.PI * oval.hertz),
    { re, im } = swingOn({ re: 1e-6, im: 0 }, oval, oval.hertz, 0, seconds);
  expect(Math.hypot(re, im) / 1e-6).toBeCloseTo(Math.exp(-1), 3);
});

test('it first gives way near the rim, and what is cut loose falls onto the table', () => {
  const cut = cutBowl(),
    joints = jointsOf(cut),
    { first } = weakest(joints, swingOfCells(cut, oval), 1);
  expect(joints[first].middle[2]).toBeGreaterThan(0.7 * wineGlass.high);
  const cells = {
      off: new Float32Array(3 * cut.count),
      speed: new Float32Array(3 * cut.count),
      turned: Float32Array.from({ length: 4 * cut.count }, (_, k) => (k % 4 === 3 ? 1 : 0)),
      spin: new Float32Array(3 * cut.count),
    },
    half = (i: number) => cut.places[3 * i] > 0 && cut.places[3 * i + 2] > 0.05,
    { pieces, fall, place } = glassPieces(cut, (k) => half(joints[k].a) === half(joints[k].b), cells);
  expect(pieces.length).toBe(1);
  let hits = 0;
  for (let k = 0; k < 2000; k++) {
    hits += fall(5e-4).length;
  }
  place();
  expect(hits).toBeGreaterThan(0);
  for (let i = 0; i < cut.count; i++) {
    const high = cut.places[3 * i + 2] + cells.off[3 * i + 2];
    expect(high).toBeGreaterThan(-tableBelow - 0.01);
    expect(!half(i) || high < 0.05).toBe(true);
  }
});

test('a tap sounds at the tone of the glass, and no loudspeaker sounds before it is on', () => {
  const rate = 24_000,
    [left] = wineSounds(rate)({ rings: [{ hertz: oval.hertz, fades: 1.9 }] }),
    // How much of a pitch a second of it has.
    share = (hertz: number) => {
      let [re, im] = [0, 0];
      for (let i = 0; i < rate; i++) {
        re += left[i] * Math.cos((2 * Math.PI * hertz * i) / rate);
        im += left[i] * Math.sin((2 * Math.PI * hertz * i) / rate);
      }
      return Math.hypot(re, im);
    };
  expect(share(oval.hertz)).toBeGreaterThan(20 * share(1.2 * oval.hertz));
  expect(left.every((v) => Math.abs(v) < 0.4)).toBe(true);
  const quiet = wineTones(undefined, { hertz: oval.hertz, metres: 0 });
  expect(quiet.every(({ level }) => level === 0)).toBe(true);
});
