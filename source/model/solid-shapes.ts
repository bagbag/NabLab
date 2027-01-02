/**
 * Solid bodies out of a few kinds of work: plates cut to an outline, turned pieces, bars and pipes along a path, rivets,
 * bolts and lumps. Each corner has its place, the way its face looks, and one word: the material, the group that moves it
 * and a number of its own (`chance`), so that no two pieces look alike.
 *
 * Rivets, nuts and lumps are drawn last and throw no shadow: `bold` counts the indices before them.
 *
 * Where a piece ends on `cut`, a plane across z, it was sawn through: that face gets the material `sawn` names for it.
 */
export type Point = readonly [number, number];
export type Place = readonly [number, number, number];
type Frame = Readonly<{ at: Place; x: Place; y: Place; z: Place; scale: number }>;
export type Solids = ReturnType<typeof createSolids>;

/** Bytes a corner: three floats, the normal in 4 signed bytes, the word. */
export const cornerBytes = 20;
const sharp = Math.cos((38 * Math.PI) / 180),
  add = (a: Place, b: Place, k = 1): Place => [a[0] + k * b[0], a[1] + k * b[1], a[2] + k * b[2]],
  cross = (a: Place, b: Place): Place => [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ],
  dot = (a: Place, b: Place) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2],
  unit = (a: Place): Place => {
    const long = Math.hypot(...a) || 1;
    return [a[0] / long, a[1] / long, a[2] / long];
  },
  area = (ring: readonly Point[]) =>
    ring.reduce((sum, [x, y], k) => {
      const [u, v] = ring[(k + 1) % ring.length];
      return sum + (x * v - u * y) / 2;
    }, 0),
  turn = (a: Point, b: Point, c: Point) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]),
  /** The sides of a closed outline that runs to the left: its ends and which way each looks there, soft over small bends. */
  sides = (ring: readonly Point[]) => {
    const flat = ring.map((a, k): Point => {
      const b = ring[(k + 1) % ring.length],
        long = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      return [(b[1] - a[1]) / long, -(b[0] - a[0]) / long];
    });
    return ring.map((a, k) => {
      const count = ring.length,
        own = flat[k],
        soft = (other: Point): Point => {
          if (own[0] * other[0] + own[1] * other[1] < sharp) {
            return own;
          }
          const long = Math.hypot(own[0] + other[0], own[1] + other[1]);
          return [(own[0] + other[0]) / long, (own[1] + other[1]) / long];
        };
      return {
        a,
        b: ring[(k + 1) % count],
        from: soft(flat[(k + count - 1) % count]),
        to: soft(flat[(k + 1) % count]),
      };
    });
  };

/** Three corners at a time that fill an outline with holes (ears are clipped; each hole is first joined to the outline). */
export function filled(outline: readonly Point[], holes: readonly (readonly Point[])[] = []) {
  let ring = area(outline) > 0 ? [...outline] : outline.toReversed();
  for (const hole of holes.toSorted(
    (a, b) => Math.max(...b.map(([x]) => x)) - Math.max(...a.map(([x]) => x)),
  )) {
    const inner = area(hole) < 0 ? [...hole] : hole.toReversed(),
      from = inner.reduce((best, [x], k) => (x > inner[best][0] ? k : best), 0),
      start = inner[from],
      // The way to the outline must cross neither it nor the hole's own rim.
      open = (k: number) =>
        [ring, inner].every((rim) =>
          rim.every((a, n) => {
            const b = rim[(n + 1) % rim.length],
              to = ring[k];
            if ([a, b].some((one) => [to, start].some((end) => one[0] === end[0] && one[1] === end[1]))) {
              return true;
            }
            return turn(start, to, a) * turn(start, to, b) >= 0 || turn(a, b, start) * turn(a, b, to) >= 0;
          }),
        ),
      near = ring
        .map((p, k) => [Math.hypot(p[0] - start[0], p[1] - start[1]), k])
        .sort((a, b) => a[0] - b[0])
        .map(([, k]) => k),
      to = near.find(open) ?? near[0];
    ring = [...ring.slice(0, to + 1), ...inner.slice(from), ...inner.slice(0, from + 1), ...ring.slice(to)];
  }
  const out: Point[][] = [];
  while (ring.length > 3) {
    const count = ring.length,
      ear = ring.findIndex((b, k) => {
        const a = ring[(k + count - 1) % count],
          c = ring[(k + 1) % count];
        return (
          turn(a, b, c) > 1e-12 &&
          !ring.some(
            (p) =>
              // The way to a hole is there twice: its ends may touch, anything else on the edge is in the way.
              ![a, b, c].some((one) => one[0] === p[0] && one[1] === p[1]) &&
              turn(a, b, p) > -1e-12 &&
              turn(b, c, p) > -1e-12 &&
              turn(c, a, p) > -1e-12,
          )
        );
      }),
      k = Math.max(0, ear);
    if (ear >= 0) {
      out.push([ring[(k + count - 1) % count], ring[k], ring[(k + 1) % count]]);
    }
    ring.splice(k, 1);
  }
  return [...out, ring];
}
/** An outline drawn in by `by` on all sides. */
const inset = (ring: readonly Point[], by: number) =>
  ring.map((p, k): Point => {
    const a = ring[(k + ring.length - 1) % ring.length],
      c = ring[(k + 1) % ring.length],
      one = Math.hypot(p[0] - a[0], p[1] - a[1]) || 1,
      two = Math.hypot(c[0] - p[0], c[1] - p[1]) || 1,
      n = [-(p[1] - a[1]) / one - (c[1] - p[1]) / two, (p[0] - a[0]) / one + (c[0] - p[0]) / two],
      size = Math.max(0.5, (n[0] * n[0] + n[1] * n[1]) / 2);
    return [p[0] + (by * n[0]) / size, p[1] + (by * n[1]) / size];
  });

// ---- Outlines
/** Numbers in twos and threes as places. */
export const pairs = (...flat: readonly number[]): Point[] =>
  Array.from({ length: flat.length / 2 }, (_, k): Point => [flat[2 * k], flat[2 * k + 1]]);
export const triples = (...flat: readonly number[]): Place[] =>
  Array.from({ length: flat.length / 3 }, (_, k): Place => [flat[3 * k], flat[3 * k + 1], flat[3 * k + 2]]);
/** A path whose bends start `r` before each corner. */
export const bent = (path: readonly Place[], r: number, steps = 6): Place[] =>
  path.flatMap((p, k): Place[] => {
    const [a, b] = [path[k - 1], path[k + 1]];
    if (!a || !b) {
      return [p];
    }
    const [from, to] = [a, b].map((end) => {
      const way = add(end, p, -1),
        long = Math.hypot(...way);
      return add(p, way, Math.min(0.48, r / long));
    });
    return Array.from({ length: steps }, (_, n) => {
      const t = n / (steps - 1);
      return add(add(add([0, 0, 0], from, (1 - t) ** 2), p, 2 * t * (1 - t)), to, t * t);
    });
  });
export const oblong = (left: number, right: number, low: number, high: number, r = 0, steps = 4): Point[] =>
  r
    ? (
        [
          [right - r, low + r, -0.5],
          [right - r, high - r, 0],
          [left + r, high - r, 0.5],
          [left + r, low + r, 1],
        ] as const
      ).flatMap(([x, y, from]) =>
        Array.from({ length: steps + 1 }, (_, k): Point => {
          const a = Math.PI * (from + k / steps / 2);
          return [x + r * Math.cos(a), y + r * Math.sin(a)];
        }),
      )
    : [
        [left, low],
        [right, low],
        [right, high],
        [left, high],
      ];
export const round = (x: number, y: number, r: number, steps = 24, from = 0, to = 2 * Math.PI): Point[] =>
  Array.from({ length: Math.abs(to - from) < 6.28 ? steps + 1 : steps }, (_, k) => {
    const a = from + ((to - from) * k) / steps;
    return [x + r * Math.cos(a), y + r * Math.sin(a)];
  });
/** A band of this thickness on both sides of a line. */
export const band = (line: readonly Point[], thick: number): Point[] => {
  const beside = line.map((p, k): Point => {
    const a = line[Math.max(0, k - 1)],
      b = line[Math.min(line.length - 1, k + 1)],
      long = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    return [(-(b[1] - a[1]) / long) * (thick / 2), ((b[0] - a[0]) / long) * (thick / 2)];
  });
  return [
    ...line.map((p, k): Point => [p[0] - beside[k][0], p[1] - beside[k][1]]),
    ...line.map((p, k): Point => [p[0] + beside[k][0], p[1] + beside[k][1]]).toReversed(),
  ];
};

export function createSolids(sawn: Readonly<Record<number, number>>) {
  let room = 1 << 16,
    data = new DataView(new ArrayBuffer(room * cornerBytes)),
    corners = 0,
    frame: Frame = { at: [0, 0, 0], x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1], scale: 1 },
    group = 0,
    cut = Number.NaN,
    seed = 1,
    indices: number[];
  const bold: number[] = [],
    small: number[] = [],
    random = () => {
      seed = (seed * 16807) % 2147483647;
      return seed / 2147483647;
    },
    way = ([x, y, z]: Place): Place =>
      add(add(add([0, 0, 0], frame.x, frame.scale * x), frame.y, frame.scale * y), frame.z, frame.scale * z),
    corner = (at: Place, n: Place, material: number, chance: number) => {
      if (corners === room) {
        const old = data;
        room *= 2;
        data = new DataView(new ArrayBuffer(room * cornerBytes));
        new Uint8Array(data.buffer).set(new Uint8Array(old.buffer));
      }
      const byte = corners * cornerBytes;
      at.forEach((v, k) => data.setFloat32(byte + 4 * k, v, true));
      n.forEach((v, k) => data.setInt8(byte + 12 + k, Math.round(127 * v)));
      data.setUint32(byte + 16, material | (group << 8) | (Math.floor(255.9 * chance) << 16), true);
      return corners++;
    },
    /** A flat or bent face: its corners in turn, the way each looks. */
    face = (local: readonly Place[], looks: readonly Place[], material: number, chance = 0.5) => {
      const at = local.map((p) => add(frame.at, way(p))),
        n = looks.map((p) => unit(way(p))),
        flat = cross(add(at[1], at[0], -1), add(at[2], at[0], -1)),
        turned = dot(flat, n[0]) < 0,
        through = at.every((p) => Math.abs(p[2] - cut) < 1e-4),
        made = through ? (sawn[material] ?? material) : material,
        first = at.map((p, k) => corner(p, through ? [0, 0, 1] : n[k], made, chance))[0];
      for (let k = 2; k < at.length; k++) {
        indices.push(first, ...(turned ? [first + k, first + k - 1] : [first + k - 1, first + k]));
      }
    },
    /** What `work` makes is small. */
    slight = (work: () => void) => {
      const before = indices;
      indices = small;
      work();
      indices = before;
    },
    solids = {
      random,
      /** What `work` makes is moved by this group, sits in this frame, is drawn this much larger, and was sawn at this z. */
      within(
        how: Readonly<{ group?: number; at?: Place; x?: Place; y?: Place; cut?: number; scale?: number }>,
        work: () => void,
      ) {
        const before = [frame, group, cut] as const,
          x = how.x ? unit(way(how.x)) : frame.x,
          y = how.y ? unit(way(how.y)) : frame.y;
        const at = how.at ? add(frame.at, way(how.at)) : frame.at;
        frame = { at, x, y, z: cross(x, y), scale: frame.scale * (how.scale ?? 1) };
        group = how.group ?? group;
        cut = how.cut ?? cut;
        work();
        [frame, group, cut] = before;
      },
      /** An outline between two z, its front edges broken by `bevel`. */
      plate(
        outline: readonly Point[],
        from: number,
        to: number,
        material: number,
        {
          bevel = 0,
          holes = [],
          back = true,
        }: Readonly<{ bevel?: number; holes?: readonly (readonly Point[])[]; back?: boolean }> = {},
      ) {
        const chance = random(),
          rings = [outline, ...holes].map((ring, k) => (area(ring) > 0 === !k ? ring : ring.toReversed())),
          fronts = bevel ? rings.map((ring) => inset(ring, bevel)) : rings;
        for (const three of filled(fronts[0], fronts.slice(1))) {
          face(
            three.map(([x, y]): Place => [x, y, to]),
            [0, 1, 2].map((): Place => [0, 0, 1]),
            material,
            chance,
          );
        }
        if (back) {
          for (const three of filled(rings[0], rings.slice(1))) {
            face(
              three.map(([x, y]): Place => [x, y, from]),
              [0, 1, 2].map((): Place => [0, 0, -1]),
              material,
              chance,
            );
          }
        }
        rings.forEach((ring, k) => {
          const front = fronts[k],
            count = ring.length;
          sides(ring).forEach(({ a, b, from: one, to: two }, n) => {
            const high = to - bevel;
            face(
              [
                [...a, from],
                [...b, from],
                [...b, high],
                [...a, high],
              ],
              [
                [...one, 0],
                [...two, 0],
                [...two, 0],
                [...one, 0],
              ],
              material,
              chance,
            );
            if (bevel) {
              face(
                [
                  [...a, high],
                  [...b, high],
                  [...front[(n + 1) % count], to],
                  [...front[n], to],
                ],
                [
                  [...one, 0.8],
                  [...two, 0.8],
                  [...two, 1.2],
                  [...one, 1.2],
                ],
                material,
                chance,
              );
            }
          });
        });
      },
      /** A closed outline of (along x, out from x) turned round the x axis, from an angle to another; 0 is y, a quarter z. */
      turned(
        profile: readonly Point[],
        material: number,
        /** `ends` is what its two faces look like where it does not go all the way round. */
        { from = 0, to = 2 * Math.PI, steps = 40, ends = material } = {},
      ) {
        const chance = random(),
          ring = area(profile) > 0 ? profile : profile.toReversed(),
          spin = (a: number, [s, r]: Point): Place => [s, r * Math.cos(a), r * Math.sin(a)];
        for (const { a, b, from: one, to: two } of sides(ring)) {
          if (a[1] < 1e-6 && b[1] < 1e-6) {
            continue;
          }
          for (let k = 0; k < steps; k++) {
            const u = from + ((to - from) * k) / steps,
              v = from + ((to - from) * (k + 1)) / steps;
            face(
              [spin(u, a), spin(u, b), spin(v, b), spin(v, a)].filter(
                (p, n, all) => !n || Math.hypot(...add(p, all[n - 1], -1)) > 1e-7,
              ),
              [spin(u, one), spin(u, two), spin(v, two), spin(v, one)],
              material,
              chance,
            );
          }
        }
        if (to - from < 6.28) {
          for (const three of filled(ring)) {
            for (const [a, s] of [
              [from, -1],
              [to, 1],
            ] as const) {
              const looks: Place = [0, -s * Math.sin(a), s * Math.cos(a)];
              face(
                three.map((p) => spin(a, p)),
                [looks, looks, looks],
                ends,
                chance,
              );
            }
          }
        }
      },
      /** A thin flat or bent piece that is seen from both sides: its corners in turn, and the way each looks. Those of one
       * surface share their `chance`. */
      leaf(corners: readonly Place[], looks: readonly Place[], material: number, chance = random()) {
        face(corners, looks, material, chance);
      },
      /** A closed outline of (across the path, along z) that follows a path; `stuff` gives its sides materials of their own. */
      swept(
        path: readonly Place[],
        section: readonly Point[],
        material: number,
        ends = true,
        stuff: readonly number[] = [],
      ) {
        const chance = random(),
          ring = area(section) > 0 ? section : section.toReversed(),
          marks = path.map((at, k) => {
            const before = unit(add(at, path[Math.max(0, k - 1)], -1)),
              after = unit(add(path[Math.min(path.length - 1, k + 1)], at, -1)),
              ahead = unit(k === 0 ? after : k === path.length - 1 ? before : add(before, after)),
              // Wider where it bends, so that both arms keep their thickness.
              wide = 1 / Math.max(0.5, k && k < path.length - 1 ? dot(ahead, after) : 1),
              up: Place = Math.abs(ahead[2]) > 0.9 ? [0, 1, 0] : [0, 0, 1],
              across = unit(cross(up, ahead));
            return { at, ahead, across, side: cross(ahead, across), wide };
          }),
          put = (k: number, [u, v]: Point, wide = marks[k].wide) =>
            add(add([0, 0, 0], marks[k].across, u * wide), marks[k].side, v);
        for (const [n, { a, b, from, to }] of sides(ring).entries()) {
          for (let k = 0; k + 1 < path.length; k++) {
            const on = (mark: number, p: Point) => add(marks[mark].at, put(mark, p));
            face(
              [on(k, a), on(k, b), on(k + 1, b), on(k + 1, a)],
              [put(k, from, 1), put(k, to, 1), put(k + 1, to, 1), put(k + 1, from, 1)],
              stuff[n] ?? material,
              chance,
            );
          }
        }
        if (ends) {
          for (const three of filled(ring)) {
            for (const k of [0, path.length - 1]) {
              const looks = add([0, 0, 0], marks[k].ahead, k ? 1 : -1);
              face(
                three.map((p) => add(marks[k].at, put(k, p))),
                [looks, looks, looks],
                material,
                chance,
              );
            }
          }
        }
      },
      pipe(path: readonly Place[], r: number, material: number, steps = 12, ends = true) {
        solids.swept(path, round(0, 0, r, steps), material, ends);
      },
      /** The half of a pipe that lies behind the plane of its path, with its wall sawn through and `inside` on its bore. */
      halfPipe(
        path: readonly Place[],
        inner: number,
        outer: number,
        material: number,
        steps = 12,
        inside = material,
      ) {
        const arc = <T>(value: T) => Array.from({ length: steps }, () => value),
          lip = sawn[material] ?? material;
        solids.swept(
          path,
          [
            ...round(0, 0, outer, steps, Math.PI, 2 * Math.PI),
            ...round(0, 0, inner, steps, 2 * Math.PI, Math.PI),
          ],
          material,
          true,
          [...arc(material), lip, ...arc(inside), lip],
        );
      },
      /** A rugged surface through rows of places, its edges half rounded off; it looks toward +z. */
      sheet(rows: readonly (readonly Place[])[], material: number) {
        const at = (j: number, k: number) =>
          rows[Math.max(0, Math.min(rows.length - 1, j))][Math.max(0, Math.min(rows[0].length - 1, k))];
        const smoothed = rows.map((row, j) =>
          row.map((_, k) =>
            unit(cross(add(at(j, k + 1), at(j, k - 1), -1), add(at(j + 1, k), at(j - 1, k), -1))),
          ),
        );
        for (let j = 0; j + 1 < rows.length; j++) {
          for (let k = 0; k + 1 < rows[j].length; k++) {
            const [p, q, r, s] = [
                [j, k],
                [j, k + 1],
                [j + 1, k + 1],
                [j + 1, k],
              ],
              depth = ([y, x]: number[]) => rows[y][x][2];
            // Cut along the diagonal that stays level, so that no step is cut across its grain into teeth.
            for (const three of Math.abs(depth(p) - depth(r)) <= Math.abs(depth(q) - depth(s))
              ? [
                  [p, q, r],
                  [p, r, s],
                ]
              : [
                  [p, q, s],
                  [q, r, s],
                ]) {
              const [a, b, c] = three.map(([y, x]) => rows[y][x]),
                flat = unit(cross(add(b, a, -1), add(c, a, -1)));
              face(
                [a, b, c],
                three.map(([y, x]) => unit(add(smoothed[y][x], flat))),
                material,
              );
            }
          }
        }
      },
      /** A round head on a face that looks along `out`. */
      rivet(at: Place, out: Place, r: number, material: number, steps = 8) {
        slight(() =>
          solids.within({ at, x: out, y: Math.abs(out[1]) > 0.9 ? [0, 0, 1] : [0, 1, 0] }, () =>
            solids.turned(
              [
                [0, 0],
                [0.7 * r, 0],
                [0.55 * r, 0.55 * r],
                [0, r],
              ],
              material,
              { steps },
            ),
          ),
        );
      },
      /** A hexagon nut with the end of its bolt. */
      nut(at: Place, out: Place, r: number, material: number) {
        const upright: Place = Math.abs(out[1]) > 0.9 ? [0, 0, 1] : [0, 1, 0];
        slight(() =>
          solids.within({ at, x: out, y: upright }, () => {
            solids.turned(
              [
                [0, 0],
                [0.8 * r, 0],
                [0.8 * r, 0.86 * r],
                [0.62 * r, r],
                [0, r],
              ],
              material,
              { steps: 6 },
            );
            solids.turned(
              [
                [0.8 * r, 0],
                [1.25 * r, 0],
                [1.3 * r, 0.42 * r],
                [0.8 * r, 0.5 * r],
              ],
              material,
              { steps: 8 },
            );
          }),
        );
      },
      /** A stone or a piece of coal: a ball knocked flat on some sides. `round` 0 has sharp edges, 1 worn ones. */
      lump(at: Place, size: number, material: number, { fine = 1, round: worn = 0.25 } = {}) {
        const chance = random(),
          flats = Array.from({ length: 9 }, () => {
            const z = 2 * random() - 1,
              a = 2 * Math.PI * random(),
              s = Math.sqrt(1 - z * z);
            return { n: [s * Math.cos(a), z, s * Math.sin(a)] as Place, d: 0.55 + 0.35 * random() };
          }),
          stretch: Place = [0.75 + 0.5 * random(), 0.6 + 0.4 * random(), 0.75 + 0.5 * random()],
          put = (p: Place): Place => {
            const n = unit(p),
              r = flats.reduce((least, one) => Math.min(least, one.d / Math.max(0.01, dot(n, one.n))), 1);
            return [n[0] * r * stretch[0], n[1] * r * stretch[1], n[2] * r * stretch[2]];
          },
          split = (three: readonly Place[], deep: number) => {
            if (!deep) {
              const p = three.map(put),
                n = unit(cross(add(p[1], p[0], -1), add(p[2], p[0], -1))),
                out = dot(n, p[0]) < 0 ? add([0, 0, 0], n, -1) : n;
              face(
                p.map((one) => add(at, one, size)),
                p.map((one) => add(out, unit(one), 0.15 + 1.6 * worn)),
                material,
                chance,
              );
              return;
            }
            const [a, b, c] = three,
              [d, e, f] = [add(a, b), add(b, c), add(c, a)].map(unit);
            [
              [a, d, f],
              [d, b, e],
              [f, e, c],
              [d, e, f],
            ].forEach((one) => split(one, deep - 1));
          };
        slight(() => {
          for (const x of [-1, 1]) {
            for (const y of [-1, 1]) {
              for (const z of [-1, 1]) {
                split(
                  [
                    [x, 0, 0],
                    [0, y, 0],
                    [0, 0, z],
                  ],
                  fine,
                );
              }
            }
          }
        });
      },
      done: () => ({
        corners: new Uint8Array(data.buffer, 0, corners * cornerBytes),
        indices: Uint32Array.from([...bold, ...small]),
        bold: bold.length,
      }),
    };
  indices = bold;
  return solids;
}
