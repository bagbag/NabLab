// Draws the pictures of source/app/home-pictures.ts on the processor, from the machine room's set and homes.wgsl:
// `node tooling/home-pictures/draw.mjs [name...]`. Needs clang++ and ImageMagick. DENSE scales the pixels, for drafts.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { homeBoxes, lounge } from '../../source/app/home-boxes.ts';
import { translate } from './wgsl-to-cpp.mjs';

const here = import.meta.dirname,
  read = (path) => readFileSync(join(here, path), 'utf8'),
  float = (value) => value.toFixed(6),
  { inside, set } = split(read('../../source/fields/machine-room-set.wgsl')),
  homes = read('homes.wgsl');
/** The machine room's set without its own furnishing. */
function split(text) {
  const from = text.indexOf('fn inside('),
    to = text.indexOf('\nfn machine(');
  return { inside: text.slice(from, to), set: text.slice(0, from) + text.slice(to) };
}
if (!inside) {
  throw Error('machine-room-set.wgsl no longer has `inside` before `machine`');
}
const swap = (text, pairs) =>
  pairs.reduce((all, [from, to]) => {
    if (!all.includes(from)) {
      throw Error(`machine-room-set.wgsl no longer has: ${from}`);
    }
    return all.replace(from, to);
  }, text);
const space = (name, { wide, high, deep, pane, table, sill = 0.9, head = 2.15, summer = true }) => {
  const consts = `const WIDE = ${float(wide)};
const HIGH = ${float(high)};
const THIN = ${float(lounge.wall)};
const UNIT_AT = 1.45;
const SUMMER = ${summer};
const PERSON = 3.25;
const SILL = ${float(sill)};
const HEAD = ${float(head)};
const TABLE_AT = vec3f(${table.map(float).join(', ')});
const EYE = vec3f(0.0, 0.0, -1.0);
`;
  const own = swap(set, [
    ['const DEEP = 4.0;', `const DEEP = ${float(deep)};`],
    ['const PANE = vec2f(0.7, 3.5);', `const PANE = vec2f(${pane.map(float).join(', ')});`],
    ['3.4 * sun *', '3.4 * sunny * sun *'],
    ['0.66 * max', '0.66 * sunny * max'],
  ]);
  return translate(
    `${consts}${own}\n${homes}`.replace(/\bloop \{/g, 'while (true) {').replace(/\b(far|near)\b/g, '$1_'),
    name,
  );
};
const scratch = mkdtempSync(join(tmpdir(), 'home-pictures-'));
try {
  writeFileSync(
    join(scratch, 'sets.h'),
    [
      ...Object.entries(homeBoxes).map(
        ([name, { left, right, low, high }]) =>
          `#define BOX_${name} ${[left, right, low, high].map((value) => `${float(value)}f`).join(', ')}`,
      ),
      space('Lounge', { ...lounge, deep: 4, pane: [0.7, 3.5], table: [1.95, 0, 2.05] }),
      space('Frost', { ...lounge, deep: 4, pane: [0.7, 3.5], table: [1.95, 0, 2.05], summer: false }),
      space('Floors', {
        wide: 4.25,
        high: 2.5,
        deep: 3,
        pane: [0.35, 2.2],
        table: [1.8, 0, 1.6],
        sill: 1,
        head: 2.25,
      }),
      space('Stairs', { wide: 1.5, high: 5.25, deep: 3, pane: [0.35, 2.2], table: [1.8, 0, 1.6] }),
    ].join('\n'),
  );
  execFileSync(
    'clang++',
    [
      '-std=c++20',
      '-O2',
      '-ffast-math',
      '-w',
      `-I${here}`,
      `-I${scratch}`,
      join(here, 'main.cpp'),
      '-o',
      join(scratch, 'draw'),
    ],
    { stdio: 'inherit' },
  );
  const wanted = process.argv.slice(2),
    dense = Number(process.env.DENSE ?? 1),
    out = process.env.OUT ?? join(here, '../../source/app/home-pictures');
  for (const [name, { pixels }] of Object.entries({ ...homeBoxes, 'garden-snow': homeBoxes.garden })) {
    if (!wanted.length || wanted.includes(name)) {
      const raw = join(scratch, 'picture.pam');
      execFileSync(join(scratch, 'draw'), [name, String(pixels * dense), raw]);
      execFileSync('magick', [raw, '-quality', '82', join(out, `${name}.webp`)]);
    }
  }
} finally {
  rmSync(scratch, { recursive: true });
}
