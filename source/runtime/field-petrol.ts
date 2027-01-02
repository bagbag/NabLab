import hashWgsl from '../fields/hash.wgsl?raw';
import hotBulbWgsl from '../fields/hot-bulb.wgsl?raw';
import boostWgsl from '../fields/petrol-boost.wgsl?raw';
import dotsWgsl from '../fields/petrol-dots.wgsl?raw';
import hazeWgsl from '../fields/petrol-haze.wgsl?raw';
import lookWgsl from '../fields/petrol-look.wgsl?raw';
import roomWgsl from '../fields/wankel-room.wgsl?raw';
import { createHotBulbGas } from '../model/hot-bulb-gas';
import { hotBulbAt, hotBulbPlaces, hotBulbWords } from '../model/hot-bulb-parts';
import { boostPlaces, boostWords } from '../model/petrol-boost-parts';
import { gapOf, petrol } from '../model/petrol-engine';
import { createPetrolGas } from '../model/petrol-gas';
import {
  petrolCrown,
  petrolGroups,
  petrolPlaces,
  petrolJets,
  petrolWords,
  type EngineShape,
} from '../model/petrol-parts';
import {
  buildShape,
  engineKey,
  petrolBuild,
  petrolPieces,
  type PetrolBuild,
  type PetrolPiece,
  type PetrolPieceName,
} from '../model/petrol-pieces';
import type { PetrolShown } from '../model/petrol-shown';
import { petrolEye, petrolStand } from '../model/petrol-view';
import { petrolGrid, type GasWalls } from '../model/petrol-walls';
import { solidEyeWords } from '../model/solid-camera';
import type { SurfaceName } from '../model/surfaces';
import type { ViewTransform } from '../model/view-transform';
import { createWankelGas } from '../model/wankel-gas';
import { wankelPlaces, wankelWords } from '../model/wankel-parts';
import { createPetrolFlow, kindlesOf, petrolFlow, petrolFlowShader, type PetrolFlow } from './petrol-flow';
import type { PetrolLayAnswer, PetrolLayAsk } from './petrol-lay-worker';
import { createSolidScene, solidShader } from './solid-scene';
import type { WebGpuContext } from './webgpu-context';

const surfaces: readonly SurfaceName[] = ['brick', 'boards'];
/** The grid that the haze reads (fields/petrol-haze.wgsl); how deep behind the cut it goes, and
 * how much of what is behind it a head unit of air as in the room hides: of half a bore the same in every engine. */
function gasWords(shape: EngineShape) {
  const deep = shape.kind === 'bulb' ? hotBulbAt.half : shape.half,
    { low, size, cell, planes } = petrolGrid(shape);
  return [
    'struct GasGrid { low: vec2f, size: vec2u, cell: f32, room: u32, petrol: u32, seen: u32, trails: u32 }',
    `const GAS = GasGrid(vec2f(${low.map((v) => v.toFixed(4)).join(', ')}), vec2u(${size.join('u, ')}u), ${cell.toFixed(6)}, ${planes.room}u, ${planes.petrol}u, ${planes.seen}u, ${planes.trails}u);`,
    `const KINDLES = vec2f(${kindlesOf(shape)
      .map((v) => v.toFixed(4))
      .join(', ')});`,
    `const GAS_DEEP = ${(2 * deep).toFixed(4)}; const GAS_HIDES = ${(0.3 / deep).toFixed(4)};`,
  ].join('\n');
}
export const petrolShader = (shape: EngineShape) =>
  [
    'diagnostic(off, derivative_uniformity);',
    petrolWords(shape),
    petrolJets,
    `const TRAIL = ${petrolFlow.trail}u;`,
    'const SUNLIGHT = vec3f(3.9, 3.05, 2.15);',
    hashWgsl,
    solidShader(surfaces),
    boostWords(shape),
    `const LAID_RIM = ${(shape.top + (10 * gapOf(shape.machine.begins.compression, shape.machine)) / shape.unit).toFixed(4)};`, // prettier-ignore
    hotBulbWords,
    wankelWords,
    roomWgsl,
    lookWgsl,
    dotsWgsl,
    boostWgsl,
    gasWords(shape),
    hazeWgsl,
    hotBulbWgsl,
  ].join('\n');

/** The petrol engine to draw. */
export type FieldPetrol = PetrolShown;

/** Lays the pieces of an engine beside the page: its walls in one worker and its bodies, which take as long, in another. */
function createLayer() {
  type Waiting = Readonly<{ resolve: (laid: PetrolLayAnswer) => void; reject: (error: Error) => void }>;
  const open = () => {
      const worker = new Worker(new URL('./petrol-lay-worker.ts', import.meta.url), { type: 'module' }),
        waiting: Waiting[] = [];
      worker.onmessage = ({ data }: MessageEvent<PetrolLayAnswer>) => waiting.shift()!.resolve(data);
      worker.onerror = ({ message }) =>
        waiting.splice(0).forEach(({ reject }) => reject(Error(`Laying the engine failed: ${message}`)));
      return { worker, waiting };
    },
    [first, second] = [open(), open()];
  return {
    lay<Name extends PetrolPieceName>(name: Name, build: PetrolBuild) {
      const { worker, waiting } = name === 'walls' ? first : second;
      return new Promise<PetrolLayAnswer>((resolve, reject) => {
        waiting.push({ resolve, reject });
        worker.postMessage({ name, build } satisfies PetrolLayAsk);
      }) as Promise<PetrolPiece<Name>>;
    },
    dispose: () => [first, second].forEach(({ worker }) => worker.terminate()),
  };
}

/** All that is drawn with an engine's shader. */
async function createPaint(shared: WebGpuContext, code: string, own: GPUBindGroupLayout) {
  const scene = await createSolidScene(shared, code, own, surfaces),
    [front, solid, haze, grain, bulb, veil, torch] = await Promise.all([
      scene.pipeline('solid', 'front', { bodies: true, unpainted: true }),
      scene.pipeline('solid', 'solid', { bodies: true, again: true }),
      scene.finish('haze', 'haze'),
      scene.finish('grain', 'grain'),
      scene.finish('bulb', 'bulb'),
      scene.finish('veil', 'grain'),
      scene.finish('torch', 'torch'),
    ]),
    picture = scene.picture();
  return {
    code, scene, picture, front, solid, haze, grain, bulb, veil, torch,
    dispose: () => [picture, scene].forEach((one) => one.dispose()),
  }; // prettier-ignore
}
type Paint = Awaited<ReturnType<typeof createPaint>>;
/** What tells the flow of an engine where its gas goes. */
const tellerOf = (shape: EngineShape) =>
  shape.kind === 'bulb'
    ? createHotBulbGas()
    : shape.kind === 'wankel'
      ? createWankelGas()
      : createPetrolGas(shape);
type Gas = Readonly<{
  key: string;
  flow: PetrolFlow;
  tell: ReturnType<typeof tellerOf>;
  /** The walls that the flow is still to be given once this engine is shown: it is the one before's, too. */
  walls?: GasWalls | undefined;
}>;
type Body = Readonly<{ key: string; bodies: ReturnType<Paint['scene']['bodies']> | undefined }>;
/** An engine on its bench, ready to be drawn. */
type Standing = Readonly<{
  build: PetrolBuild;
  key: string;
  shape: EngineShape;
  paint: Paint;
  gas: Gas;
  bodies: Readonly<Record<Exclude<PetrolPieceName, 'walls'>, Body>>;
  group: GPUBindGroup;
}>;
/** All of it that is to be thrown away. */
const partsOf = ({ paint, gas, bodies }: Standing): readonly Readonly<{ dispose: () => void }>[] => [
  paint,
  gas.flow,
  ...Object.values(bodies).flatMap((one) => one.bodies ?? []),
];

/** Gets an engine ready beside the page and the picture. What is the same as of the one `before` is taken from there. */
async function stand(
  shared: WebGpuContext,
  own: GPUBindGroupLayout,
  buffers: readonly GPUBuffer[],
  { lay }: ReturnType<typeof createLayer>,
  build: PetrolBuild,
  before?: Standing,
): Promise<Standing> {
  const shape = buildShape(build),
    code = petrolShader(shape),
    flowing = async (): Promise<Gas> => {
      const key = petrolPieces.walls.by(build);
      if (key === before?.gas.key) {
        return { ...before.gas, walls: undefined };
      }
      const walls = await lay('walls', build);
      return before?.gas.flow.code === petrolFlowShader(shape, walls)
        ? { ...before.gas, key, walls }
        : {
            key,
            flow: await createPetrolFlow(shared, shape, walls),
            tell: tellerOf(shape),
          };
    },
    painting = code === before?.paint.code ? before.paint : createPaint(shared, code, own),
    solid = async (name: keyof Standing['bodies']): Promise<Body> => {
      const key = petrolPieces[name].by(build),
        was = before?.bodies[name];
      if (key === was?.key) {
        return was;
      }
      const [laid, { scene }] = await Promise.all([lay(name, build), painting]);
      return { key, bodies: laid && scene.bodies(laid) };
    },
    [paint, gas, engine, beside, drive] = await Promise.all([
      painting,
      flowing(),
      solid('engine'),
      solid('beside'),
      solid('drive'),
    ]),
    { flow } = gas;
  return {
    build,
    key: standingKey(build),
    shape,
    paint,
    gas,
    bodies: { engine, beside, drive },
    group: shared.device.gpu.createBindGroup({
      layout: own,
      entries: [...buffers, flow.dots, flow.grid, flow.boosted].map((buffer, binding) => ({
        binding,
        resource: { buffer },
      })),
    }),
  };
}
/** What tells one engine on the bench from another that has to be made ready first. */
const standingKey = (build: PetrolBuild) =>
  Object.values(petrolPieces)
    .map((piece) => piece.by(build))
    .join();

/** An engine that is being made ready, and what came of it. */
type Coming = { made?: Standing; failed?: { error: unknown } };
/**
 * Draws the engine, and another one or one with other pipes once it is ready: until then what stood there stays in the
 * picture.
 */
export async function createFieldPetrol(shared: WebGpuContext, first: PetrolShown) {
  const { gpu } = shared.device,
    storage = { type: 'read-only-storage' } as const,
    own = gpu.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: 3, buffer: { type: 'uniform' } },
        { binding: 1, visibility: 1, buffer: storage },
        { binding: 2, visibility: 2, buffer: storage },
        { binding: 3, visibility: 1, buffer: storage },
        { binding: 4, visibility: 2, buffer: storage },
        { binding: 5, visibility: 3, buffer: { type: 'uniform' } },
      ],
    }),
    engine = gpu.createBuffer({ size: 4 * 40, usage: 0x40 | 0x08 }),
    places = gpu.createBuffer({ size: 16 * petrolGroups.length, usage: 0x80 | 0x08 }),
    field = gpu.createBuffer({ size: 8 * 64 * 32, usage: 0x80 | 0x08 }),
    layer = createLayer(),
    ready = (build: PetrolBuild, before?: Standing) =>
      stand(shared, own, [engine, places, field], layer, build, before),
    /** Throws an engine away, but for what another still has of it. */
    leave = (one: Standing, other?: Standing) =>
      shared.deferCleanup(() =>
        partsOf(one)
          .filter((part) => !other || !partsOf(other).includes(part))
          .forEach((part) => part.dispose()),
      );
  let now: Standing;
  try {
    now = await ready(petrolBuild(first));
    shared.assertAlive();
  } catch (error) {
    layer.dispose();
    throw error;
  }
  /** ms at the last picture. */
  let drawn = 0,
    /** What was last told of the engine that stands there. */
    last = first,
    /** The one that is being made ready, and what came of it. */
    next: Coming | undefined,
    /** Its gas has just been given other walls. */
    walled = false,
    gone = false;
  /** Takes the next engine in if it is ready, and begins with another if that is not what is asked for. */
  const turnTo = (shown: PetrolShown) => {
    const build = petrolBuild(shown),
      same = (one: Standing) => engineKey(one.build) === engineKey(build);
    if (next?.failed) {
      const { error } = next.failed;
      next = undefined;
      throw error;
    }
    if (next?.made) {
      const { made } = next;
      next = undefined;
      // While a slider moves, each that gets ready is shown, though the slider is further by then.
      if (same(made)) {
        leave(now, made);
        // (The same gas may have begun anew since.)
        now = made.gas.flow === now.gas.flow ? { ...made, gas: { ...made.gas, tell: now.gas.tell } } : made;
        if (made.gas.walls) {
          made.gas.flow.lay(made.gas.walls, made.shape);
          walled = true;
        }
      } else {
        leave(made, now);
      }
    }
    if (!next && standingKey(build) !== now.key) {
      const mine: Coming = {};
      next = mine;
      ready(build, now)
        .then(
          (made) => (gone ? leave(made, now) : (mine.made = made)),
          (error: unknown) => (mine.failed = { error }),
        )
        .finally(() => gone && layer.dispose());
    }
    if (same(now)) {
      last = shown;
    }
  };
  /** Bytes of the places before those of a boosted engine's groups. */
  const petrolPlaced = 16 * petrolGroups.indexOf('turbo');
  return {
    /** Whether another engine than the one shown last is asked for and will be there soon. */
    get late() {
      return next !== undefined;
    },
    prepare(encoder: GPUCommandEncoder, asked: PetrolShown, view: ViewTransform) {
      turnTo(asked);
      // (The engine that still stands there knows nothing of the next.)
      const shown = last,
        { shape, paint, gas, group } = now,
        solids = [now.bodies.engine, now.bodies.drive, now.bodies.beside].flatMap(
          ({ bodies }) => bodies ?? [],
        ),
        { half, unit } = shape,
        { angle, flame: fire } = shown,
        rim = shape.top + (10 * shown.gap) / unit,
        units = 10 / unit,
        jets = shown.diesel,
        mixes = shown.carburettor,
        crown = petrolCrown(shape, angle),
        stand = petrolStand(shown.stand, shape, shown.boost?.kind),
        /** How brightly the burnt gas glows, also once the flame has reached all of it; less where strokes only flash by. */
        glows = (1 - 0.7 * shown.blur) * Math.min(1, Math.max(0, (shown.burntHeat - 1150) / 1250) ** 2),
        /** All but burnt out, the gas glows as far as the walls, which its ball no longer reaches as the piston sinks. */
        filled = fire.radius ? Math.max(0, Math.min(1, (fire.burnt - 0.9) / 0.08)) : +(glows > 0);
      // By the clock before the screen, so the gas moves alike at any frame rate. Since the gas last moved: a hand's crank
      // is told less often than the screen draws, and what it went in that time took all of it.
      const at = performance.now(),
        passed = Math.max(0.004, Math.min(0.034, (at - drawn) / 1000));
      let asks = gas.tell.next(shown, passed);
      if (!asks && walled) {
        // While time stands, gas comes between other walls only if it begins anew.
        const tell = tellerOf(shape);
        asks = tell.next(shown, passed);
        now = { ...now, gas: { ...gas, tell } };
      }
      walled = false;
      if (asks) {
        drawn = at;
        gas.flow.step(encoder, asks);
      }
      if (shape.kind === 'wankel') {
        // (It has places for all groups.)
        gpu.queue.writeBuffer(places, 0, wankelPlaces(shape, shown));
        if (shown.boost) {
          gpu.queue.writeBuffer(places, petrolPlaced, boostPlaces(shape, shown.boost, shown.gap));
        }
      } else if (shape.kind === 'bulb') {
        gpu.queue.writeBuffer(places, 0, hotBulbPlaces(shape, shown));
      } else {
        gpu.queue.writeBuffer(places, petrolPlaced, boostPlaces(shape, shown.boost, shown.gap));
        gpu.queue.writeBuffer(places, 0, petrolPlaces(shape, shown));
      }
      gpu.queue.writeBuffer(
        engine,
        0,
        new Float32Array([
          shown.seconds, crown, rim, units * fire.radius + 4 * half * filled,
          glows, Math.max(0.03, units * fire.fine), shown.field ? (shown.rings ? 1 : 2) : 0,
          +(shown.boost?.kind === 'turbo' && shown.boost.smeared), shown.pressure / petrol.air.pressure * 300 / shown.heat, shown.exhaustHeat,
          shown.damage, +shown.spark, shown.blur,
          jets ? Math.tan(jets.cone / 2) : 0, jets?.glow ?? shown.bulb?.heat ?? 293,
          // The bowl's level over its floor, what flows from its jets, and how wet the pipe's wall is.
          units * (mixes?.level ?? 0), +((mixes?.main ?? 0) > 0), +((mixes?.idle ?? 0) > 0), Math.min(1, (mixes?.film ?? 0) / 3e-4),
          jets && (jets.injecting || jets.gone > 0) ? units * jets.tips : 0,
          ['turbo', 'belt'].indexOf(shown.boost?.kind ?? '') + 1, +(shown.bulb?.lamp ?? false), shown.boost?.angle ?? 0,
          // Padded to the next four.
          shown.bulb?.film ?? 0, shown.bulb?.vapor ?? 0, 0, 0, 0,
          // Ten coils, the bulb and the switches, in three vectors of four.
          ...shown.bank.coils, shown.bank.bulb, shown.bank.on,
        ]),
      ); // prettier-ignore
      if (shown.field) {
        gpu.queue.writeBuffer(field, 0, shown.field as Float32Array<ArrayBuffer>);
      }
      paint.picture.prepare(
        encoder,
        group,
        solidEyeWords(petrolEye(stand, view), view.raster, stand, shown.seconds),
        (pass) => {
          for (const what of [paint.front, paint.solid]) {
            pass.setPipeline(what);
            solids.forEach((one) => one.draw(pass));
          }
        },
        (pass) => solids.forEach((one) => one.draw(pass, 1, false)),
      );
    },
    draw(pass: GPURenderPassEncoder) {
      const { paint, gas, group, shape } = now;
      paint.picture.show(pass, group);
      pass.setPipeline(paint.haze);
      pass.draw(4);
      if (shape.kind === 'bulb') {
        pass.setPipeline(paint.torch);
        pass.draw(4);
      }
      pass.setPipeline(paint.grain);
      pass.draw(2 * (petrolFlow.trail + 2), gas.flow.gases + petrolFlow.drops);
      if (shape.boost === 'turbo') {
        // Its two wheels too fast to be seen: eight bands round each.
        pass.setPipeline(paint.veil);
        pass.draw(2 * 65, 16);
      }
      pass.setPipeline(paint.bulb);
      pass.draw(4);
    },
    dispose() {
      gone = true;
      partsOf(now).forEach((one) => one.dispose());
      if (next?.made) {
        leave(next.made, now);
      }
      // (One that is still being made ready lets go of it then.)
      if (!next || next.made || next.failed) {
        layer.dispose();
      }
      [engine, places, field].forEach((one) => one.destroy());
    },
  };
}
export type FieldPetrolArt = Awaited<ReturnType<typeof createFieldPetrol>>;
