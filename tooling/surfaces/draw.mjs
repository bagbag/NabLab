// Makes the pictures in source/runtime/surfaces from photographs: `node tooling/surfaces/draw.mjs <folder>`,
// where <folder>/<source>/ holds Diffuse.jpg and Displacement.jpg of each source in source/model/surfaces.ts, 1k,
// from https://polyhaven.com/a/<source>. Needs ImageMagick.
//
// Above, a picture holds the color as a multiple of its own surroundings, a quarter of it in sRGB: the shader colors it, no
// large spot gives away where it repeats, and from afar it is even. Below, it holds the height.
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';

import { surfaces } from '../../source/model/surfaces.ts';

const size = Number(process.env.SIZE ?? 512),
  quality = process.env.QUALITY ?? '78',
  folder = process.argv[2],
  out = process.env.OUT ?? join(import.meta.dirname, '../../source/runtime/surfaces'),
  linear = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4),
  encoded = (v) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);
if (!folder) {
  throw Error('name the folder that holds the photographs');
}
/** One color of a photograph, 0 to 1. */
function read(path) {
  const raw = execFileSync(
      'magick',
      [path, '-resize', `${size}x${size}!`, '-type', 'TrueColor', '-depth', '16', '-endian', 'LSB', 'rgb:-'],
      { maxBuffer: 1 << 28 },
    ),
    all = new Uint16Array(new Uint8Array(raw).buffer);
  return [0, 1, 2].map((k) => Float32Array.from({ length: size * size }, (_, i) => all[3 * i + k] / 65535));
}
/** The mean of a wide square round each place, twice; the picture goes on beyond its edges. */
function surroundings(picture, reach) {
  let from = picture;
  for (let turn = 0; turn < 4; turn++) {
    const to = new Float32Array(size * size),
      [step, line] = turn % 2 ? [size, 1] : [1, size];
    for (let j = 0; j < size; j++) {
      let sum = 0;
      for (let i = -reach; i <= reach; i++) {
        sum += from[line * j + step * ((i + size) % size)];
      }
      for (let i = 0; i < size; i++) {
        to[line * j + step * i] = sum / (2 * reach + 1);
        sum +=
          from[line * j + step * ((i + reach + 1) % size)] -
          from[line * j + step * ((i - reach + size) % size)];
      }
    }
    from = to;
  }
  return from;
}
const mean = (picture) => picture.reduce((sum, v) => sum + v, 0) / picture.length;
for (const { name, source, hue } of surfaces) {
  const pixels = new Uint8Array(3 * 2 * size * size),
    colors = read(join(folder, source, 'Diffuse.jpg')).map((one) => one.map(linear)),
    [height] = read(join(folder, source, 'Displacement.jpg')),
    even = colors.map((one) => {
      const whole = mean(one),
        near = surroundings(one, size >> 4);
      return one.map((v, i) => v / (0.25 * whole + 0.75 * near[i]));
    }),
    level = surroundings(height, size >> 3),
    flat = height.map((v, i) => v - 0.8 * level[i]),
    sorted = flat.toSorted(),
    low = sorted[Math.floor(0.002 * sorted.length)],
    high = sorted[Math.floor(0.998 * sorted.length)],
    byte = (v) => Math.round(255 * Math.min(1, Math.max(0, v)));
  const owns = even.map(mean);
  for (let k = 0; k < 3; k++) {
    for (let i = 0; i < size * size; i++) {
      const [red, green, blue] = even.map((one, c) => one[i] / owns[c]),
        grey = 0.3 * red + 0.6 * green + 0.1 * blue;
      pixels[3 * i + k] = byte(encoded((grey + hue * ([red, green, blue][k] - grey)) / 4));
      pixels[3 * (size * size + i) + k] = byte((flat[i] - low) / (high - low));
    }
  }
  execFileSync(
    'magick',
    [
      '-size',
      `${size}x${2 * size}`,
      '-depth',
      '8',
      'rgb:-',
      '-quality',
      quality,
      '-define',
      'webp:method=6',
      join(out, `${name}.webp`),
    ],
    { input: pixels },
  );
}
