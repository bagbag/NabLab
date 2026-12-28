import treeWgsl from '../fields/field-tree.wgsl?raw';
import fringesWgsl from '../fields/fringes.wgsl?raw';
import hashWgsl from '../fields/hash.wgsl?raw';
import noiseWgsl from '../fields/noise.wgsl?raw';
import placedWgsl from '../fields/placed.wgsl?raw';
import sheetWgsl from '../fields/sheet.wgsl?raw';
import type { SkinView } from '../looks';
import { grounds, groundKinds, plateTilt, type Tree } from '../model/tree';
import { leavesEach, moteSeconds, mostLeaves, motes as moteCount } from '../model/tree-leaves';
import { treeSite } from '../model/tree-scene';
import { viewWorldToCss, type ViewPoint, type ViewTransform } from '../model/view-transform';
import { composeSceneFormat } from './field-compose';
import { treeAir } from './tree-air';
import type { TreePicture } from './tree-grid';
import type { WebGpuContext } from './webgpu-context';

/** The tree to draw: its grid's first node in the world and the steps to the next one along x and y. */
export type FieldTree = TreePicture &
  Readonly<{
    origin: ViewPoint;
    column: ViewPoint;
    row: ViewPoint;
    nodes: readonly [number, number];
    shown: SkinView | undefined;
  }>;

const mostBeams = 1800,
  beamWords = 16,
  mostTwigs = 1000,
  roots = 10,
  rootletsEach = 11,
  /** Points along the root plate, the trunk's among them. */
  platePoints = roots + 1;

/** What of a tree stays as it grew: how it is told from others, and where it stands. */
function skinOf(tree: Tree) {
  const twigs: number[] = [],
    stems: number[] = [],
    along = new Float32Array(mostBeams);
  for (let i = 1; i < tree.wood + tree.roots; i++) {
    const p = tree.from[i];
    // Bark runs on along a branch.
    along[i] = p >= 0 && tree.next[p] === i ? along[p] + tree.long[p] : 7.3 * i;
    if (tree.grown[i] > 0 && twigs.length < mostTwigs) {
      twigs.push(i);
      // The trunk as high up as this.
      let stem = 0;
      while (tree.next[stem] >= 0 && tree.y[stem] < tree.y[i]) {
        stem = tree.next[stem];
      }
      stems.push(stem);
    }
  }
  return { twigs, stems, along };
}

/** Built on first use. */
export async function createFieldTree(shared: WebGpuContext) {
  const gpu = shared.device.gpu,
    constants = [
      `const AIR = vec2u(${treeAir.across}u, ${treeAir.up}u);`,
      `const AIR_LEFT = ${treeAir.left}.0;`,
      `const AIR_CELL = ${treeAir.cell};`,
      `const LEAVES = ${leavesEach}u;`,
      `const TWIGS = ${mostTwigs}u;`,
      `const ROOTLETS = ${rootletsEach}u;`,
      `const MOTE_SECONDS = ${moteSeconds};`,
    ].join('\n'),
    module = shared.device.createShader(
      `${constants}\n${fringesWgsl}\n${hashWgsl}\n${noiseWgsl}\n${sheetWgsl}\n${placedWgsl}\n${treeWgsl}`,
    ).gpu,
    // GPUShaderStage and GPUBufferUsage values as numbers: the globals are not in this build's types.
    layout = gpu.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: 3, buffer: { type: 'uniform' } },
        ...[1, 2, 3, 4, 5].map((binding) => ({
          binding,
          visibility: 1,
          buffer: { type: 'read-only-storage' as const },
        })),
        { binding: 6, visibility: 3, buffer: { type: 'read-only-storage' } },
      ],
    }),
    blend = { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' } as const,
    pipeline = (vertex: string, fragment: string, topology: GPUPrimitiveTopology = 'triangle-strip') =>
      gpu.createRenderPipelineAsync({
        layout: gpu.createPipelineLayout({ bindGroupLayouts: [layout] }),
        vertex: { module, entryPoint: `${vertex}_vertex` },
        fragment: {
          module,
          entryPoint: `${fragment}_fragment`,
          targets: [{ format: composeSceneFormat, blend: { color: blend, alpha: blend } }],
        },
        primitive: { topology },
      });
  const [sheet, plate, rootlet, beam, behind, before, torn, mote] = await Promise.all([
    pipeline('sheet', 'sheet', 'triangle-list'),
    pipeline('plate', 'plate'),
    pipeline('rootlet', 'wood'),
    pipeline('beam', 'wood'),
    pipeline('behind', 'leaf'),
    pipeline('before', 'leaf'),
    pipeline('torn', 'leaf'),
    pipeline('mote', 'mote'),
  ]);
  const words = new Float32Array(20),
    beams = new Float32Array(beamWords * mostBeams),
    // After the last the middle of the crown, from which its light is told.
    twigs = new Float32Array(8 * (mostTwigs + 1)),
    // Which piece of the tree a node is in, by the first node of that.
    pieces = new Int32Array(mostBeams),
    drops = new Float32Array(8 * moteCount),
    slab = new Float32Array(4 * platePoints),
    params = gpu.createBuffer({ size: words.byteLength, usage: 0x40 | 0x08 }),
    buffers = [beams.byteLength, twigs.byteLength, 16 * mostLeaves, drops.byteLength, slab.byteLength].map(
      (size) => gpu.createBuffer({ size, usage: 0x80 | 0x08 }),
    ),
    groups = new WeakMap<GPUBuffer, GPUBindGroup>();
  let skin: ReturnType<typeof skinOf> | undefined,
    planted = -1,
    group: GPUBindGroup | undefined,
    beamCount = 0,
    lifted = false,
    shown: SkinView | undefined;
  shared.assertAlive();
  const groupOf = (wind: GPUBuffer) => {
    let made = groups.get(wind);
    if (!made) {
      made = gpu.createBindGroup({
        layout,
        entries: [params, ...buffers, wind].map((buffer, binding) => ({ binding, resource: { buffer } })),
      });
      groups.set(wind, made);
    }
    return made;
  };
  return {
    /** Writes what `draw` reads. */
    prepare(picture: FieldTree, view: ViewTransform) {
      const { tree, nodes, column, row, origin, reading, leaves, motes } = picture,
        { width, height, cssWidth } = view.raster,
        dense = width / cssWidth,
        scale = dense * view.pixelsPerWorld,
        perMetre = nodes[0] / treeSite.width,
        // The foot of the trunk, in nodes.
        foot = treeSite.trunk * perMetre - 0.5,
        level = nodes[1] - 0.5 - treeSite.ground * perMetre,
        start = viewWorldToCss(view, origin),
        { x, y, turned, thick, from, next, heads, wood, roots: rootCount } = tree,
        grown = wood + rootCount,
        ground = grounds[tree.kind];
      if (planted !== picture.planted || !skin) {
        planted = picture.planted;
        skin = skinOf(tree);
      }
      shown = picture.shown;
      group = groupOf(picture.wind);
      // How far the higher side of the root plate has risen.
      let lifts = 0;
      for (const { node, y: lay } of tree.holds) {
        lifts = Math.max(lifts, y[node] - lay);
      }
      lifted = lifts > 0.006 || Math.abs(plateTilt(tree)) > 0.5;
      words.set([
        scale * perMetre * column.x,
        scale * perMetre * column.y,
        -scale * perMetre * row.x,
        -scale * perMetre * row.y,
        dense * start.x + scale * (foot * column.x + level * row.x),
        dense * start.y + scale * (foot * column.y + level * row.y),
        width,
        height,
        picture.time % 3600,
        picture.dark,
        shown === 'forces' ? 1 : shown === 'wind' ? 2 : 0,
        groundKinds.indexOf(tree.kind),
        picture.gone,
        lifts,
        ground.reach,
        ground.depth,
        reading.gust,
        Math.max(1, picture.free),
      ]);
      beamCount = 0;
      const put = (i: number) => {
        const p = from[i];
        if (p < 0) {
          return;
        }
        const root = i >= wood && i < grown,
          grew = p < grown,
          main = grew && next[p] === i,
          // Where it broke off it starts as it grew.
          way = main && p !== 0 ? heads[p] : tree.angle[i],
          low = main
            ? thick[p]
            : grew && p > 0 && !root
              ? Math.min(0.85 * thick[p], 1.4 * thick[i])
              : thick[i],
          on = next[i],
          hold = root ? tree.holds[i - wood].load : 0,
          strained = root && Math.abs(hold) > tree.load[i];
        beams.set(
          [
            x[p],
            y[p],
            way + turned[p],
            low,
            x[i],
            y[i],
            heads[i] + turned[i],
            on < 0 && !root ? 0.45 * thick[i] : thick[i],
            strained ? hold : tree.pull[i],
            strained ? 0 : tree.bendLow[i],
            strained ? 0 : tree.bendHigh[i],
            Number(root),
            skin!.along[i],
            (i * 7.31) % 89,
            Number(!grew),
            Number(on >= 0 && from[on] !== i),
          ],
          beamWords * beamCount++,
        );
      };
      // Roots first, then the wood from the twigs to the trunk, which covers where they join it.
      for (let i = wood; i < grown; i++) {
        put(i);
      }
      for (let i = wood - 1; i > 0; i--) {
        put(i);
      }
      let middleX = 0,
        middleY = 0;
      for (let i = 1; i < wood; i++) {
        pieces[i] = from[i] >= grown ? i : pieces[from[i]];
      }
      skin.twigs.forEach((i, k) => {
        const stem = skin!.stems[k],
          beside = pieces[stem] === pieces[i] ? stem : i;
        twigs.set([x[i], y[i], turned[i], tree.leaf[i] / tree.grown[i], x[beside], y[beside]], 8 * k);
        middleX += x[i];
        middleY += y[i];
      });
      twigs.set([middleX / skin.twigs.length, middleY / skin.twigs.length], 8 * mostTwigs);
      // Only the view of the wind shows them.
      for (let k = 0; shown === 'wind' && k < moteCount; k++) {
        drops.set(motes.at.subarray(4 * k, 4 * k + 4), 8 * k);
        drops.set(motes.speed.subarray(2 * k, 2 * k + 2), 8 * k + 4);
      }
      if (lifted) {
        const half = roots / 2,
          order = [
            ...Array.from({ length: half }, (_, k) => wood + half - 1 - k),
            0,
            ...Array.from({ length: half }, (_, k) => wood + half + k),
          ];
        order.forEach((i, k) => {
          const hold = i ? tree.holds[i - wood] : { x: 0, y: 0 },
            turn = turned[i];
          // From the node up to where the grass over it was.
          slab.set([x[i] + Math.sin(turn) * hold.y, y[i] - Math.cos(turn) * hold.y, turn, hold.x], 4 * k);
        });
        gpu.queue.writeBuffer(buffers[4], 0, slab);
      }
      gpu.queue.writeBuffer(params, 0, words);
      gpu.queue.writeBuffer(buffers[0], 0, beams, 0, beamWords * beamCount);
      gpu.queue.writeBuffer(buffers[1], 0, twigs);
      gpu.queue.writeBuffer(buffers[2], 0, leaves.at as Float32Array<ArrayBuffer>);
      if (shown === 'wind') {
        gpu.queue.writeBuffer(buffers[3], 0, drops);
      }
    },
    draw(pass: GPURenderPassEncoder) {
      pass.setBindGroup(0, group!);
      const each = leavesEach * skin!.twigs.length;
      for (const [what, vertices, instances, first = 0] of [
        [sheet, 3, 1],
        [plate, 2 * platePoints, Number(lifted)],
        [rootlet, 12, roots * rootletsEach],
        [beam, 12, roots],
        [behind, 4, each],
        [beam, 12, beamCount - roots, roots],
        // What is before the wood would hide its colours.
        [before, 4, shown === 'forces' ? 0 : each],
        [torn, 4, mostLeaves],
        [mote, 4, shown === 'wind' ? moteCount : 0],
      ] as const) {
        if (instances) {
          pass.setPipeline(what);
          pass.draw(vertices, instances, 0, first);
        }
      }
    },
    dispose() {
      [params, ...buffers].forEach((buffer) => buffer.destroy());
    },
  };
}
