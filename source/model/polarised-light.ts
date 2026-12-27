/**
 * What comes through clear plastic between two circular filters set to dark: the plastic splits light in two halves,
 * one runs behind the other, and what passes is sin² of half that delay in waves. White light is that for every colour
 * it holds, seen by an eye, so no two rounds look alike.
 */

/** nm of delay from one entry to the next, and how many there are. Past the last, white light has no colours left. */
export const lightTable = { step: 4, count: 2048 } as const;

/** One bump of an eye's answer to light, flatter to one side. */
const bump = (at: number, middle: number, below: number, above: number) =>
  Math.exp(-(((at - middle) * (at < middle ? below : above)) ** 2) / 2);
/** How an eye's three measures answer to a colour in nm (Wyman, Sloan and Shirley's fit to CIE 1931). */
const eye = (nm: number) => [
  1.056 * bump(nm, 599.8, 0.0264, 0.0323) +
    0.362 * bump(nm, 442, 0.0624, 0.0374) -
    0.065 * bump(nm, 501.1, 0.049, 0.0382),
  0.821 * bump(nm, 568.8, 0.0213, 0.0247) + 0.286 * bump(nm, 530.9, 0.0613, 0.0322),
  1.217 * bump(nm, 437, 0.0845, 0.0278) + 0.681 * bump(nm, 459, 0.0385, 0.0725),
];
/** Daylight in those measures, and what they are in a screen's red, green and blue. */
const daylight = [0.9505, 1, 1.089],
  screen = [
    [3.2406, -1.5372, -0.4986],
    [-0.9689, 1.8758, 0.0415],
    [0.0557, -0.204, 1.057],
  ];

/** Red, green and blue of white light by its delay, four numbers an entry; 1 is the lamp itself. */
export function whiteLight(): Float32Array<ArrayBuffer> {
  const table = new Float32Array(4 * lightTable.count),
    colours = Array.from({ length: 63 }, (_, k) => 390 + 5 * k).map((nm) => ({ nm, seen: eye(nm) })),
    whole = [0, 1, 2].map((k) => colours.reduce((sum, { seen }) => sum + seen[k], 0));
  for (let i = 0; i < lightTable.count; i++) {
    const seen = [0, 0, 0];
    for (const colour of colours) {
      const passes = Math.sin((Math.PI * i * lightTable.step) / colour.nm) ** 2;
      for (let k = 0; k < 3; k++) {
        seen[k] += (passes * colour.seen[k] * daylight[k]) / whole[k];
      }
    }
    screen.forEach((row, k) => {
      table[4 * i + k] = Math.max(0, row[0] * seen[0] + row[1] * seen[1] + row[2] * seen[2]);
    });
  }
  return table;
}
