import hashWgsl from '../fields/hash.wgsl?raw';
import hotBulbWgsl from '../fields/hot-bulb.wgsl?raw';
import boostWgsl from '../fields/petrol-boost.wgsl?raw';
import flameWgsl from '../fields/petrol-flame.wgsl?raw';
import hazeWgsl from '../fields/petrol-haze.wgsl?raw';
import lookWgsl from '../fields/petrol-look.wgsl?raw';
import chambersWgsl from '../fields/wankel-flame.wgsl?raw';
import meanWgsl from '../fields/wankel-mean.wgsl?raw';
import roomWgsl from '../fields/wankel-room.wgsl?raw';
import type { MachineName } from '../model/engine-machine';
import { tankAsks } from '../model/gas-asks';
import { createHotBulbGas } from '../model/hot-bulb-gas';
import { hotBulbAt, hotBulbPlaces, hotBulbWords, layHotBulb } from '../model/hot-bulb-parts';
import {
  acrossWay,
  boostLayout,
  boostPlaces,
  boostTank,
  boostTurns,
  boostWays,
  layBoost,
  turbineFrom,
} from '../model/petrol-boost-parts';
import { gapOf, petrol } from '../model/petrol-engine';
import { createPetrolGas } from '../model/petrol-gas';
import {
  layDrive,
  layPetrol,
  petrolCrown,
  petrolGroups,
  petrolPlaces,
  petrolJets,
  petrolWords,
  engineShapes,
  type EngineShape,
} from '../model/petrol-parts';
import { chambersAt } from '../model/petrol-playback';
import type { PetrolShown } from '../model/petrol-shown';
import { petrolEye, petrolStand } from '../model/petrol-view';
import { solidEyeWords } from '../model/solid-camera';
import type { SurfaceName } from '../model/surfaces';
import type { ViewTransform } from '../model/view-transform';
import { createWankelGas, flameIn } from '../model/wankel-gas';
import { layWankel, wankelPlaces, wankelWords } from '../model/wankel-parts';
import { createPetrolFlow, petrolFlow, petrolGrid, seenSpeed, type PetrolFlow } from './petrol-flow';
import { createSolidScene, solidShader } from './solid-scene';
import type { WebGpuContext } from './webgpu-context';

const surfaces: readonly SurfaceName[] = ['brick', 'boards'];
/** Dots on each way that gas goes outside a boosted engine. */
const wayDots = 2400;
/** Places that a way has at most. */
const wayMost = 128;
/** The ways (model/petrol-boost-parts.ts) for the dots' shader: in, on to the tank, to the throttle and out, of turbo and
 * of belt, each as so many ways round a scroll; the tank; and the blower's two rotors. */
function wayWords(shape: EngineShape) {
  const ways = (['turbo', 'belt'] as const).flatMap((kind) =>
      boostWays(shape, kind).flatMap((turns) =>
        turns.length ? turns : Array.from({ length: boostTurns }, () => []),
      ),
    ),
    places = ways.flat(),
    starts = ways.reduce<number[]>((all, way) => [...all, all.at(-1)! + way.length], [0]),
    { blower, apart, lobe, deep } = boostLayout(shape),
    tank = boostTank(shape),
    vec = (values: readonly number[]) => `vec4f(${values.map((v) => v.toFixed(4)).join(', ')})`;
  return [
    `const WAY_DOTS = ${wayDots}u; const WAY_TURNS = ${boostTurns}u; const WAY_MOST = ${wayMost}u;`,
    // The radius of the narrow pipe of the ways in, and of the way out: a wider place holds more gas and lets it go slower.
    `const WAY_BORE = ${vec([boostLayout(shape).bore, boostLayout(shape).exhaust]).replace('vec4f', 'vec2f')};`,
    // The wheels: where each is on the shaft and how far out it reaches, and the shaft's height.
    `const WHEELS = ${vec((({ cold, compressor, hot, driven }) => [cold, compressor, hot, driven])(boostLayout(shape)))}; const SHAFT = ${boostLayout(shape).shaft.toFixed(4)};`,
    `const WAY_RIM = ${(shape.top + (10 * gapOf(shape.machine.begins.compression, shape.machine)) / shape.unit).toFixed(4)};`,
    `const TANK_ROUND = vec2f(${tank.x.toFixed(4)}, ${tank.r.toFixed(4)});`,
    `const TANK_TOP = ${tank.high.toFixed(4)};`,
    `const TURBINE_FROM = ${turbineFrom.toFixed(4)};`,
    // How many dots a dm of way has: as the head's grid has them in its pipes.
    `const WAY_DENSE = ${(300 / shape.unit ** 2).toFixed(2)};`,
    `const BLOWER = ${vec([...blower, apart, lobe])}; const BLOWER_DEEP = ${deep.toFixed(4)};`,
    `const WAY_AT = array<u32, ${starts.length}>(${starts.map((n) => `${n}u`).join(', ')});`,
    `const WAY = array<vec4f, ${places.length}>(${places.map(vec).join(', ')});`,
    `const WAY_ACROSS = array<vec3f, ${places.length}>(${ways
      .flatMap(acrossWay)
      .map((at) => `vec3f(${at.map((v) => v.toFixed(4)).join(', ')})`)
      .join(', ')});`,
  ].join('\n');
}
/** The grids that the haze reads (fields/petrol-haze.wgsl), the head's and the tank's; how deep behind the cut it goes, and
 * how much of what is behind it a head unit of air as in the room hides: of half a bore the same in every engine. */
function gasWords(shape: EngineShape) {
  const deep = shape.kind === 'bulb' ? hotBulbAt.half : shape.half,
    grids = [petrolGrid(shape), petrolGrid(shape, boostTank(shape))];
  return [
    'struct GasGrid { low: vec2f, size: vec2u, cell: f32, thick: u32, burnt: u32 }',
    `const GAS = array<GasGrid, 2>(${grids.map(({ low, size, cell, planes }) => `GasGrid(vec2f(${low.map((v) => v.toFixed(4)).join(', ')}), vec2u(${size.join('u, ')}u), ${cell.toFixed(6)}, ${planes.thick}u, ${planes.burnt}u)`).join(', ')});`,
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
    wayWords(shape),
    hotBulbWords,
    wankelWords,
    roomWgsl,
    lookWgsl,
    flameWgsl,
    chambersWgsl,
    boostWgsl,
    gasWords(shape),
    hazeWgsl,
    hotBulbWgsl,
  ].join('\n');

/** The petrol engine to draw. */
export type FieldPetrol = PetrolShown;

/** Cells a side of the Wankel's mean over a turn, and where in `field` it lies, as fields/wankel-room.wgsl has them. */
const meanCells = 192,
  meanAt = 128;
/** ms at least between two workings out of the mean: a run's cycles differ little, and it takes a moment. */
const meanEvery = 250;
/** Works out what the Wankel's chambers show at speed (fields/wankel-mean.wgsl), from the table in `field` into it. */
async function createWankelMean({ gpu }: WebGpuContext['device'], field: GPUBuffer) {
  const module = gpu.createShaderModule({
      label: 'wankel-mean',
      code: [wankelWords, roomWgsl, meanWgsl].join('\n'),
    }),
    pipeline = await gpu.createComputePipelineAsync({
      layout: 'auto',
      compute: { module, entryPoint: 'mean_gas' },
    }),
    group = gpu.createBindGroup({
      layout: pipeline.getBindGroupLayout(0),
      entries: [{ binding: 0, resource: { buffer: field } }],
    });
  let last: Float32Array | undefined,
    /** ms at it. */
    at = 0;
  return (encoder: GPUCommandEncoder, { blur, rotary }: PetrolShown) => {
    const kept = blur > 0.5 ? rotary?.kept : undefined,
      now = performance.now();
    if (!kept || (last && (kept === last || now - at < meanEvery))) {
      last = kept && last;
      return;
    }
    last = kept;
    at = now;
    const pass = encoder.beginComputePass();
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, group);
    pass.dispatchWorkgroups(meanCells / 8, meanCells / 8);
    pass.end();
  };
}
/** Angles of its cycle that the Wankel's mean is taken over (fields/wankel-flame.wgsl). */
const meanAngles = 36;
/** What fields/wankel-flame.wgsl reads: the shaft's angle and whether single strokes are too fast to be seen; each
 * chamber's flame, heat, density, pressure and burnt share; and the same of a chamber over its whole cycle. */
function wankelField({ angle, blur, rotary }: PetrolShown) {
  const { chambers, kept } = rotary!,
    of = (one: (typeof chambers)[number]) => [
      ...flameIn(one),
      Math.max(one.hot, one.heat),
      one.pressure / 287 / (one.burnt > 0.5 ? one.hot : one.heat) / 1.18,
      one.pressure / 1e5,
      1 - one.fresh,
    ];
  return [
    angle,
    +(blur > 0.5 && !!kept),
    ...chambers.flatMap(of),
    ...Array.from({ length: meanAngles }, (_, k) =>
      of(chambersAt(kept, (6 * Math.PI * k) / meanAngles)[0]!),
    ).flat(),
  ];
}

export async function createFieldPetrol(
  shared: WebGpuContext,
  machine: MachineName,
  kind: EngineShape['kind'],
  boosted: boolean,
) {
  const shape: EngineShape = { ...engineShapes[machine][kind], boosted },
    { half, unit } = shape,
    /** The two-stroke has its own bodies and its own flows of gas. */
    bulbous = kind === 'bulb',
    /** So has the Wankel. */
    rotary = kind === 'wankel',
    { gpu } = shared.device,
    storage = { type: 'read-only-storage' } as const,
    own = gpu.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: 3, buffer: { type: 'uniform' } },
        { binding: 1, visibility: 1, buffer: storage },
        { binding: 2, visibility: 2, buffer: storage },
        { binding: 3, visibility: 1, buffer: storage },
        { binding: 4, visibility: 2, buffer: storage },
      ],
    }),
    scene = await createSolidScene(shared, petrolShader(shape), own, surfaces),
    [front, solid, haze, pipes, flame, grain, glow, bulb, stream, stored, veil, torch, chambers] =
      await Promise.all([
        scene.pipeline('solid', 'front', { bodies: true, unpainted: true }),
        scene.pipeline('solid', 'solid', { bodies: true, again: true }),
        scene.finish('haze', 'haze'),
        scene.finish('pipes', 'pipes'),
        scene.finish('flame', 'flame'),
        scene.finish('grain', 'grain'),
        scene.finish('glow', 'glow'),
        scene.finish('bulb', 'bulb'),
        scene.finish('way', 'grain'),
        scene.finish('tank', 'grain'),
        scene.finish('veil', 'grain'),
        scene.finish('torch', 'torch'),
        scene.finish('chambers', 'chambers'),
      ]),
    bodies = scene.bodies(bulbous ? layHotBulb(shape) : rotary ? layWankel(shape) : layPetrol(shape)),
    engine = gpu.createBuffer({ size: 240, usage: 0x40 | 0x08 }),
    places = gpu.createBuffer({ size: 16 * petrolGroups.length, usage: 0x80 | 0x08 }),
    field = gpu.createBuffer({
      size: rotary ? 8 * (meanAt + 2 * meanCells ** 2) : 8 * 64 * 32,
      usage: 0x80 | 0x08,
    }),
    mean = rotary ? await createWankelMean(shared.device, field) : undefined,
    flow = await createPetrolFlow(shared, shape),
    gas = bulbous ? createHotBulbGas() : rotary ? createWankelGas() : createPetrolGas(shape),
    /** With the dots and the grid of one of the flows. */
    bound = ({ dots, grid }: PetrolFlow) =>
      gpu.createBindGroup({
        layout: own,
        entries: [engine, places, field, dots, grid].map((buffer, binding) => ({
          binding,
          resource: { buffer },
        })),
      }),
    group = bound(flow),
    /** The gas in a boosted engine's tank. */
    stock = boosted ? await createPetrolFlow(shared, shape, boostTank(shape)) : undefined,
    tank = stock && { flow: stock, group: bound(stock) },
    picture = scene.picture();
  /** ms at the last picture. */
  let drawn = 0,
    /** The flywheel and belt, laid for so many kg m². */
    drive: Readonly<{ inertia: number; bodies: ReturnType<typeof scene.bodies> }> | undefined,
    /** The exhaust beyond its cut and what boosts the engine, laid for one kind of it. */
    beside:
      | Readonly<{
          /** The kind, and with one the gap that its head stands over the crown. */
          laid: string;
          bodies: ReturnType<typeof scene.bodies>;
        }>
      | undefined,
    /** Whether a blower boosts it. */
    blown = false;
  /** dm that the gas outside has gone on its ways, and from one place of its trail to the next. */
  const gone = [0, 0, 0, 0],
    marks = [0, 0, 0, 0],
    dense = [1, 1, 1, 1];
  /** Bytes of the places before those of a boosted engine's groups. */
  const petrolPlaced = 16 * petrolGroups.indexOf('turbo');
  const all = (pass: GPURenderPassEncoder) => {
    picture.show(pass, group);
    pass.setPipeline(haze);
    pass.draw(4);
    if (tank) {
      pass.setBindGroup(0, tank.group);
      pass.draw(4, 1, 0, 1);
      pass.setBindGroup(0, group);
      pass.setPipeline(pipes);
      pass.draw(4, 4 * wayMost);
    }
    if (bulbous) {
      pass.setPipeline(torch);
      pass.draw(4);
    } else {
      pass.setPipeline(rotary ? chambers : flame);
      pass.draw(4);
    }
    pass.setPipeline(glow);
    pass.draw(4, petrolFlow.gases);
    pass.setPipeline(grain);
    pass.draw(2 * (petrolFlow.trail + 2), petrolFlow.gases + petrolFlow.drops);
    if (boosted) {
      pass.setPipeline(stream);
      // Four ways, and what a blower's rotors carry.
      pass.draw(2 * (petrolFlow.trail + 2), (blown ? 5 : 4) * wayDots);
      // A turbo's two wheels too fast to be seen: eight bands round each.
      pass.setPipeline(veil);
      pass.draw(2 * 65, 16);
      if (tank) {
        pass.setBindGroup(0, tank.group);
        pass.setPipeline(stored);
        pass.draw(2 * (petrolFlow.trail + 2), tank.flow.gases);
        pass.setBindGroup(0, group);
      }
    }
    pass.setPipeline(bulb);
    pass.draw(4);
  };
  shared.assertAlive();
  return {
    machine,
    kind,
    boosted,
    prepare(encoder: GPUCommandEncoder, shown: PetrolShown, view: ViewTransform) {
      const { angle, flame: fire } = shown,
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
        passed = Math.max(0.004, Math.min(0.034, (at - drawn) / 1000)),
        asks = gas.next(shown, passed);
      let calm: number = petrolFlow.calm;
      if (asks) {
        drawn = at;
        calm = flow.step(encoder, asks);
      }
      if (asks && shown.boost) {
        const { intake, exhaust } = shape.machine.pipes;
        asks.beside.forEach((on, k) => {
          // Shown as fast as the gas in the grid's pipe would be that is as wide, and by the same rule.
          const fast = Math.abs(on.flat) / (units * (k === 3 ? exhaust.bore : intake.port)),
            { mark, markLong } = petrolFlow,
            seen = seenSpeed(fast, calm),
            way = Math.sign(on.flat) * shape.unit;
          gone[k]! += way * seen * passed;
          dense[k] = on.dense;
          marks[k] = way * Math.min(seen, markLong / mark) * mark;
        });
        tank?.flow.step(encoder, tankAsks(asks));
      }
      if (drive?.inertia !== shown.flywheel) {
        const old = drive;
        shared.deferCleanup(() => old?.bodies.dispose());
        drive = { inertia: shown.flywheel, bodies: scene.bodies(layDrive(shape, shown.flywheel)) };
      }
      const wheels = drive.bodies,
        kind = shown.boost?.kind ?? 'none';
      const laid = kind === 'none' ? kind : `${kind} ${shown.gap}`;
      if (!bulbous && !rotary && beside?.laid !== laid) {
        const old = beside;
        shared.deferCleanup(() => old?.bodies.dispose());
        beside = { laid, bodies: scene.bodies(layBoost(shape, kind, shown.gap)) };
      }
      const around = beside?.bodies;
      blown = shown.boost?.kind === 'belt';
      if (rotary) {
        gpu.queue.writeBuffer(places, 0, wankelPlaces(shape, shown));
      } else if (bulbous) {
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
          glows, Math.max(fire.burnt, filled), Math.max(0.03, units * fire.fine), shown.field ? (shown.rings ? 1 : 2) : 0,
          +(shown.boost?.kind === 'turbo' && shown.boost.smeared), shown.pressure / petrol.air.pressure * 300 / shown.heat, shown.heat, shown.exhaustHeat,
          shown.damage, +shown.spark, shown.blur, +fire.burning,
          units * (jets?.reach ?? 0), jets ? Math.tan(jets.cone / 2) : 0, jets ? (jets.injecting ? 1 : jets.injected && Math.max(0, 1 - jets.evaporated / jets.injected)) : 0, (jets?.rate ?? shown.bulb?.rate ?? 0) / 1e5,
          jets?.burnt ?? shown.bulb?.burnt ?? 0, jets?.soot ?? 0, jets?.glow ?? shown.bulb?.heat ?? 293, jets?.injected ?? 0,
          // The bowl's level over its floor, what flows from its jets, and how wet the pipe's wall is.
          units * (mixes?.level ?? 0), +((mixes?.main ?? 0) > 0), +((mixes?.idle ?? 0) > 0), Math.min(1, (mixes?.film ?? 0) / 3e-4),
          jets && (jets.injecting || jets.gone > 0) ? units * jets.tips : 0,
          ['turbo', 'belt'].indexOf(shown.boost?.kind ?? '') + 1, +(shown.bulb?.lamp ?? false), shown.boost?.angle ?? 0,
          // The gas outside a boosted engine on its ways.
          ...gone, ...marks, ...dense,
          // Padded to the next four.
          +(shown.boost?.kind === 'belt' && shown.boost.smeared), shown.bulb?.film ?? 0, shown.bulb?.vapor ?? 0, 0,
          // Ten coils, the bulb and the switches, in three vectors of four.
          ...shown.bank.coils, shown.bank.bulb, shown.bank.on,
        ]),
      ); // prettier-ignore
      if (shown.rotary) {
        gpu.queue.writeBuffer(field, 0, new Float32Array(wankelField(shown)));
        mean!(encoder, shown);
      }
      if (shown.field) {
        gpu.queue.writeBuffer(field, 0, shown.field as Float32Array<ArrayBuffer>);
      }
      picture.prepare(
        encoder,
        group,
        solidEyeWords(petrolEye(stand, view), view.raster, stand, shown.seconds),
        (pass) => {
          for (const what of [front, solid]) {
            pass.setPipeline(what);
            bodies.draw(pass);
            wheels.draw(pass);
            around?.draw(pass);
          }
        },
        (pass) => {
          bodies.draw(pass, 1, false);
          wheels.draw(pass, 1, false);
          around?.draw(pass, 1, false);
        },
      );
    },
    draw(pass: GPURenderPassEncoder) {
      all(pass);
    },
    dispose() {
      tank?.flow.dispose();
      [
        scene,
        picture,
        bodies,
        flow,
        ...(drive ? [drive.bodies] : []),
        ...(beside ? [beside.bodies] : []),
      ].forEach((one) => one.dispose());
      [engine, places, field].forEach((one) => one.destroy());
    },
  };
}
export type FieldPetrolArt = Awaited<ReturnType<typeof createFieldPetrol>>;
