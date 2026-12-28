import { bzRange, motionSettingBounds, type MotionSettings } from '../field';
import { vectorVelocityStrengthRange } from '../fields/vector-field';
import {
  bloomSettings,
  causticSettings,
  schlierenSettings,
  layerOf,
  levelDefaults,
  on,
  ribbonSettings,
  trailSettings,
  type LookPatch,
  type OutputAvailable,
} from '../looks';
import { orbitalSetupAngles } from './analytic-setup-preset';
import { carriesRoad, weakBridge } from './bridge';
import { emitterAt, type EmitterProducer, type OrbitalProducer } from './complex-field';
import {
  drivingEmitters,
  fieldGroupMemberMotion,
  sceneGrids,
  type ComplexFieldObject,
  type FieldDocument,
  type FieldObjectDefinition,
  type GridFieldObject,
} from './field-document';
import type { FieldEditOperation } from './field-edits';
import { policyOf, viewThresholdQuantity, type WorkspaceView } from './field-workspace';
import { flybySystem, setFlybySpeed } from './flyby';
import { emitterUnits, gridNeededSize } from './grid-field';
import { gridDial, gridPresetDials } from './grid-setup-preset';
import { compressorKinds } from './heat-pump';
import { indoorsOf, injectionWaits, simplified, turnsOf, type Indoors } from './heat-pump-scene';
import { lagrangeSystem, setPlanetRatio } from './lagrange';
import {
  level,
  lines,
  ribbons,
  startEvent,
  trails,
  waves,
  type GridRole,
  type MotionKey,
  type ObjectRole,
  type ScenePlay,
  type SceneChoice,
  type SceneStart,
  type SceneSlider,
  type SceneSwitch,
  type SceneWhen,
  type ViewRole,
} from './scene-play';
import { moonStart, nearestMoon, setMoon, tidalSystem } from './tide';
import { fibreBends, fibreGlass, fibreOf, setSlits, slitCount, slitRow } from './wave-shapes';
import { windLatticeSpeed, windSpeed } from './wind-scenes';

export type SceneControlChange = Readonly<
  { operations: readonly FieldEditOperation[] } | { look: LookPatch } | { threshold: number }
>;
export type ResolvedSlider = Readonly<{
  value: number;
  min: number;
  max: number;
  integer?: boolean;
  /** Its grid starts again, so a drag commits on release. */
  restart?: boolean;
  /** The physical value and its unit, where the setting is held in another measure. */
  shown?: Readonly<{ of?: (value: number) => number; unit?: string }>;
  /** Shown value per unit of the setting, where that hangs on another setting: in place of the slider's own. */
  times?: number;
  /** Something else moves it now: these words stand in place of its value, and taking hold of it ends that. */
  itself?: string;
  /** Why it does nothing now, and what would change that. */
  waits?: string;
  change: (value: number) => SceneControlChange;
}>;

const list = (of: string | readonly string[]) => (typeof of === 'string' ? [of] : of);

type Placed = Readonly<{ node: FieldObjectDefinition; path: readonly FieldObjectDefinition[] }>;
function place(document: FieldDocument, id: string): Placed | undefined {
  const visit = (node: FieldObjectDefinition, path: readonly FieldObjectDefinition[]): Placed | undefined => {
    if (node.id === id) {
      return { node, path };
    }
    if (node.kind === 'group') {
      for (const child of node.children) {
        const found = visit(child, [...path, node]);
        if (found) {
          return found;
        }
      }
    }
  };
  return visit(document.root, []);
}

/** The grid a scene's `@grid` and `@input` settings belong to: the one shown first, else the only one. */
/** The grid a scene is about: the one in view, or its only one. */
export function sceneGrid(document: FieldDocument, view: WorkspaceView): GridFieldObject | undefined {
  const grids = sceneGrids(document).flatMap(({ node, running }) => (running ? [node] : []));
  return grids.find(({ id }) => id === view.subject.object) ?? (grids.length === 1 ? grids[0] : undefined);
}

/** Puts a stirred bowl's drops back, with its crank at 0 turns. */
export function freshDrops(document: FieldDocument, view: WorkspaceView): readonly FieldEditOperation[] {
  const grid = sceneGrid(document, view);
  return grid?.grid.solver === 'vessel'
    ? [
        { kind: 'patch-grid-parameter', target: grid.id, parameter: 'turns', value: 0 },
        {
          kind: 'patch-grid-parameter',
          target: grid.id,
          parameter: 'drops',
          value: grid.grid.params.drops + 1,
        },
      ]
    : [];
}

/** Takes a bridge's beams away, up to those of its road, which becomes whole. */
export function onlyRoad(document: FieldDocument, view: WorkspaceView): readonly FieldEditOperation[] {
  const grid = sceneGrid(document, view);
  return grid?.grid.solver === 'bridge'
    ? [
        {
          kind: 'replace-grid',
          target: grid.id,
          grid: { ...grid.grid, beams: weakBridge.filter(carriesRoad) },
        },
      ]
    : [];
}

type Emitter = ComplexFieldObject & Readonly<{ producer: EmitterProducer }>;
const isEmitter = (node: FieldObjectDefinition): node is Emitter =>
  node.kind === 'complex-field' && node.producer.kind === 'emitter';
const emittersIn = (node: FieldObjectDefinition): readonly Emitter[] =>
  node.kind === 'group' ? node.children.flatMap(emittersIn) : isEmitter(node) ? [node] : [];

/** One number of one object, and the edit that writes it. */
type Setting = Readonly<{ value: number; write: (value: number) => FieldEditOperation }>;

function settingsOf(node: FieldObjectDefinition, role: ObjectRole): readonly Setting[] {
  const target = node.id;
  if (role === 'size') {
    return node.kind === 'grid'
      ? []
      : [
          {
            value: node.frame.size,
            write: (size) => ({ kind: 'patch-spatial-transform', target, patch: { frame: { size } } }),
          },
        ];
  }
  if (role === 'strength' || role === 'frequency' || role === 'phaseRate') {
    const emitters = emittersIn(node);
    if (emitters.length) {
      return emitters.map(({ id, producer }): Setting => {
        const { amplitude } = producer;
        const peak = Math.hypot(...amplitude);
        const write = (patch: Partial<EmitterProducer>): FieldEditOperation => ({
          kind: 'replace-complex-producer',
          target: id,
          producer: { ...producer, ...patch },
        });
        return role === 'strength'
          ? {
              value: peak,
              write: (value) =>
                write({
                  amplitude: peak
                    ? [(amplitude[0] * value) / peak, (amplitude[1] * value) / peak]
                    : amplitude,
                }),
            }
          : {
              value: producer[role],
              write: (value) =>
                write(role === 'frequency' ? emitterAt(producer, value) : { phaseRate: value }),
            };
      });
    }
  }
  if (role === 'strength') {
    if (node.kind === 'field') {
      return [
        {
          value: node.gain,
          write: (gain) => ({ kind: 'patch-scalar-values', targets: [target], patch: { gain } }),
        },
      ];
    }
    if (node.kind === 'vector-field') {
      const { producer } = node;
      return [
        {
          value: producer.strength,
          write: (strength) => ({
            kind: 'replace-vector-producer',
            target,
            producer: { ...producer, strength },
          }),
        },
      ];
    }
    if (node.kind === 'group' && node.aggregate?.kind === 'scalar') {
      return [
        {
          value: node.aggregate.gain,
          write: (gain) => ({ kind: 'patch-scalar-aggregate', target, patch: { gain } }),
        },
      ];
    }
  }
  if (role === 'softness' && node.kind === 'field' && node.producer.kind === 'influence') {
    return [
      {
        value: node.producer.softness,
        write: (softness) => ({ kind: 'patch-scalar-influence', targets: [target], patch: { softness } }),
      },
    ];
  }
  if (role === 'rate' && node.kind === 'complex-field') {
    const { producer } = node;
    if (producer.kind === 'orbital') {
      return [
        {
          value: producer.modelTimeRate,
          write: (modelTimeRate) => ({
            kind: 'replace-complex-producer',
            target,
            producer: { ...producer, modelTimeRate },
          }),
        },
      ];
    }
    if (producer.kind === 'complex-wave') {
      return [
        {
          value: producer.angularFrequency,
          write: (angularFrequency) => ({
            kind: 'replace-complex-producer',
            target,
            producer: { ...producer, angularFrequency },
          }),
        },
      ];
    }
  }
  return [];
}

/** The highest frequency the grids fed by these emitters still resolve. */
function frequencyLimit(document: FieldDocument, nodes: readonly FieldObjectDefinition[], value: number) {
  const emitters = nodes.flatMap(emittersIn);
  const needed = gridNeededSize(emitters.map(({ producer }) => producer));
  return Math.min(
    20,
    ...sceneGrids(document).flatMap(({ node }) =>
      drivingEmitters(document.root, node.grid.inputs.emitters?.object).some(({ id }) =>
        emitters.some((emitter) => emitter.id === id),
      )
        ? [(value * node.grid.size) / needed]
        : [],
    ),
  );
}

function emitterShown(document: FieldDocument, nodes: readonly FieldObjectDefinition[]) {
  const { frequency, frequencyScale } = emitterUnits(document.root, nodes.flatMap(emittersIn)[0].id);
  return { of: (value: number) => value * frequencyScale, unit: frequency };
}

function resolveObject(
  document: FieldDocument,
  ids: readonly string[],
  role: ObjectRole,
): ResolvedSlider | undefined {
  const nodes = ids.map((id) => place(document, id)?.node);
  if (!nodes.length || !nodes.every((node) => node !== undefined)) {
    return;
  }
  const first = nodes[0];
  if (role.startsWith('motion.')) {
    const key = role.slice('motion.'.length) as MotionKey;
    const motion = first.kind === 'group' ? fieldGroupMemberMotion(document.root, first.id) : undefined;
    const bounds = motionSettingBounds.find(([name]) => name === key);
    return (
      motion && {
        value: motion.settings[key as keyof MotionSettings & MotionKey] ?? 0,
        min: bounds ? bounds[1] : bzRange.min,
        max: bounds ? bounds[2] : bzRange.max,
        change: (value) => ({
          operations: [{ kind: 'patch-motion', targets: ids, patch: { memberSettings: { [key]: value } } }],
        }),
      }
    );
  }
  if (role === 'slits') {
    return first.kind === 'group'
      ? {
          value: slitCount(first),
          min: 1,
          max: slitRow.most,
          integer: true,
          change: (count) => ({ operations: setSlits(count) }),
        }
      : undefined;
  }
  if (role === 'bend') {
    const value = fibreOf(first);
    return value === undefined
      ? undefined
      : {
          value,
          min: fibreBends.tight,
          max: fibreBends.gentle,
          change: (radius) => ({
            operations: [{ kind: 'replace-scalar-producer', target: first.id, producer: fibreGlass(radius) }],
          }),
        };
  }
  if (role === 'planetRatio') {
    const system = lagrangeSystem(document.root);
    return (
      system && {
        value: system.planet.gain / system.sun.gain,
        min: 1e-4,
        max: 1,
        change: (ratio) => ({ operations: setPlanetRatio(document.root, ratio) }),
      }
    );
  }
  if (role === 'flybySpeed') {
    const flight = flybySystem(document.root);
    return (
      flight && {
        value: Math.hypot(flight.planet.initialVelocity.x, flight.planet.initialVelocity.y),
        min: 0,
        max: 1,
        change: (speed) => ({ operations: setFlybySpeed(flight, speed) }),
      }
    );
  }
  if (role === 'moonDistance' || role === 'moonPlanet') {
    const system = tidalSystem(document.root);
    return (
      system &&
      (role === 'moonDistance'
        ? {
            value: moonStart(system).distance,
            min: nearestMoon,
            max: 1,
            change: (distance) => ({ operations: setMoon(system, { distance }) }),
          }
        : {
            value: system.planet.gain,
            min: 0.01,
            max: 100,
            change: (mass) => ({
              operations: [
                { kind: 'patch-scalar-values', targets: [system.planet.id], patch: { gain: mass } },
                ...setMoon(system, { mass }),
              ],
            }),
          })
    );
  }
  if (role === 'fall') {
    return {
      value: first.initialVelocity.y,
      min: -1,
      max: 1,
      change: (y) => ({
        operations: ids.map((target) => ({
          kind: 'patch-spatial-transform',
          target,
          patch: { initialVelocity: { x: 0, y } },
        })),
      }),
    };
  }
  if (role === 'rotation') {
    return nodes.some(({ kind }) => kind === 'grid')
      ? undefined
      : {
          value: (((((first.frame.rotation * 180) / Math.PI + 180) % 360) + 360) % 360) - 180,
          min: -180,
          max: 180,
          change: (degrees) => ({
            operations: ids.map((target) => ({
              kind: 'patch-spatial-transform',
              target,
              patch: { frame: { rotation: (degrees * Math.PI) / 180 } },
            })),
          }),
        };
  }
  if (role === 'tilt' || role === 'turn') {
    const orbitals = nodes.filter(
      (node): node is ComplexFieldObject & { producer: OrbitalProducer } =>
        node.kind === 'complex-field' && node.producer.kind === 'orbital',
    );
    return orbitals.length === nodes.length
      ? {
          value: orbitalSetupAngles(orbitals[0])[role],
          min: role === 'tilt' ? 0 : -180,
          max: 180,
          change: (degrees) => ({
            operations: ids.map((target) => ({ kind: 'set-orbital-angle', target, angle: role, degrees })),
          }),
        }
      : undefined;
  }
  const settings = nodes.map((node) => settingsOf(node, role));
  if (settings.some((own) => !own.length)) {
    return;
  }
  // Several values move together and keep their proportions, such as the soft edges of a beam.
  const all = settings.flat();
  const value = Math.max(...all.map((setting) => Math.abs(setting.value)));
  const together = all.length > 1 || all[0].value < 0;
  if (together && value === 0) {
    return;
  }
  // At 0 the proportions or the sign would be lost.
  const floor = together || role !== 'strength' ? 1e-4 : 0;
  return {
    value,
    min: floor,
    max:
      role === 'frequency'
        ? frequencyLimit(document, nodes, value)
        : role === 'strength' && first.kind === 'vector-field'
          ? vectorVelocityStrengthRange(first.producer.kernel).max
          : 1000,
    shown: role === 'frequency' ? emitterShown(document, nodes) : undefined,
    change: (next) => ({
      operations: all.map((setting) => setting.write(together ? (setting.value * next) / value : next)),
    }),
  };
}

function resolveView(
  view: WorkspaceView,
  role: ViewRole,
  available?: OutputAvailable,
): ResolvedSlider | undefined {
  const { look } = view;
  switch (role) {
    case '@view.threshold': {
      const quantity = viewThresholdQuantity(view, available);
      const drawn = on(layerOf(look, 'contours')) || layerOf(look, 'field')?.draw === 'threshold-fill';
      if (!quantity || !drawn) {
        return;
      }
      const {
        threshold,
        bounds: { min, max },
      } = policyOf(view, quantity);
      return max > min
        ? {
            value: Math.min(1, Math.max(0, (threshold - min) / (max - min))),
            min: 0,
            max: 1,
            shown: { of: (share) => min + share * (max - min) },
            change: (share) => ({ threshold: min + share * (max - min) }),
          }
        : undefined;
    }
    case '@look.contours.levels.count': {
      const contours = layerOf(look, 'contours');
      return on(contours) && on(contours?.levels)
        ? {
            value: contours?.levels?.count ?? levelDefaults.count,
            min: 2,
            max: 64,
            integer: true,
            change: (count) => ({ look: { layers: { contours: { levels: { count } } } } }),
          }
        : undefined;
    }
    case '@look.ribbons.count': {
      const ribbons = layerOf(look, 'ribbons');
      return on(ribbons)
        ? {
            value: ribbons?.count ?? ribbonSettings.count.value,
            min: ribbonSettings.count.min,
            max: ribbonSettings.count.max,
            integer: true,
            change: (count) => ({ look: { layers: { ribbons: { count } } } }),
          }
        : undefined;
    }
    case '@look.trails.seconds': {
      const trails = layerOf(look, 'trails');
      return on(trails)
        ? {
            value: trails?.seconds ?? trailSettings.seconds.value,
            min: trailSettings.seconds.min,
            max: trailSettings.seconds.max,
            shown: { unit: 's' },
            change: (seconds) => ({ look: { layers: { trails: { seconds } } } }),
          }
        : undefined;
    }
    case '@look.caustics.depth':
    case '@look.caustics.strength': {
      const key = role === '@look.caustics.depth' ? 'depth' : 'strength';
      const caustics = layerOf(look, 'caustics');
      return on(caustics)
        ? {
            value: caustics?.[key] ?? causticSettings[key].value,
            min: causticSettings[key].min,
            max: causticSettings[key].max,
            change: (value) => ({ look: { layers: { caustics: { [key]: value } } } }),
          }
        : undefined;
    }
    case '@look.schlieren.filter':
    case '@look.schlieren.angle':
    case '@look.schlieren.cut': {
      const key = role.slice('@look.schlieren.'.length) as keyof typeof schlierenSettings;
      const field = layerOf(look, 'field');
      const filter = field?.schlieren?.filter ?? schlierenSettings.filter.value;
      // The colours only turn, and without either there is nothing to set.
      const set = key === 'filter' || (key === 'angle' ? filter > 0 : filter === 1);
      return on(field) && field?.draw === 'schlieren' && set
        ? {
            value: field.schlieren?.[key] ?? schlierenSettings[key].value,
            min: schlierenSettings[key].min,
            max: schlierenSettings[key].max,
            change: (value) => ({ look: { layers: { field: { schlieren: { [key]: value } } } } }),
          }
        : undefined;
    }
    case '@look.brightness':
      return {
        value: look.effects?.brightness?.value ?? bloomSettings.brightness.value,
        min: bloomSettings.brightness.min,
        max: bloomSettings.brightness.max,
        change: (value) => ({ look: { effects: { brightness: { value } } } }),
      };
  }
}

function resolveWind({ id, grid }: GridFieldObject): ResolvedSlider | undefined {
  const inflow = gridDial(grid, '@grid.params.inflow');
  const lattice = gridDial(grid, '@grid.params.latticeSpeed');
  if (!inflow || inflow.reason !== undefined || !lattice || lattice.reason !== undefined) {
    return;
  }
  // The scene's own steps a second stay; in still air there are none to keep.
  const share = inflow.value > 0 ? lattice.value / inflow.value : windLatticeSpeed / windSpeed;
  return {
    value: inflow.value,
    min: Math.max(inflow.min, lattice.min / share),
    max: Math.min(inflow.max, lattice.max / share),
    change: (value) => ({
      operations: [
        { kind: 'patch-grid-parameter', target: id, parameter: 'inflow', value },
        { kind: 'patch-grid-parameter', target: id, parameter: 'latticeSpeed', value: value * share },
      ],
    }),
  };
}

const waterOutRole = '@grid.params.waterOut';
const turnsRole = '@grid.params.speed';
/** Whether a part of a heat pump sets itself, or stays as the hand left it. */
export const setsItself = (
  target: string,
  parameter: 'auto' | 'pump',
  itself: boolean,
): FieldEditOperation => ({
  kind: 'patch-grid-parameter',
  target,
  parameter,
  value: +itself,
});
/** Which of a heat pump's settings mean nothing with what it has indoors: its tank's water is as warm as it gets. */
const idle: Readonly<Record<Indoors, readonly string[]>> = {
  floor: ['room'],
  radiator: ['room'],
  air: ['waterIn', 'waterOut'],
  tank: ['room', 'waterIn', 'waterOut'],
};

/** What a slider sets in this scene now, or undefined where the scene has nothing for it to set. */
export function resolveSlider(
  slider: SceneSlider,
  document: FieldDocument,
  view: WorkspaceView,
  available?: OutputAvailable,
  /** Set along with another setting, which may be the one that gives it a meaning. */
  also = false,
): ResolvedSlider | undefined {
  if (slider.of !== undefined) {
    return resolveObject(document, list(slider.of), slider.role);
  }
  const { role } = slider;
  if (!role.startsWith('@grid.') && !role.startsWith('@input:')) {
    return resolveView(view, role as ViewRole, available);
  }
  const grid = sceneGrid(document, view);
  if (role === '@grid.wind') {
    return grid && resolveWind(grid);
  }
  const dial = grid && gridDial(grid.grid, role);
  if (!grid || !dial || dial.reason !== undefined) {
    return;
  }
  const machine = grid.grid.solver === 'heat-pump' ? simplified(grid.grid.params) : undefined;
  if (machine && !also && idle[indoorsOf(machine)].some((key) => role === `@grid.params.${key}`)) {
    return;
  }
  return {
    value: dial.value,
    min: dial.min,
    max: dial.max,
    integer: dial.setting.integer,
    restart: dial.restart,
    ...(machine && role === turnsRole && { times: turnsOf(compressorKinds[machine.compressor], 1) }),
    ...(machine && role === '@grid.params.injection' && { waits: injectionWaits(machine) }),
    // With the hand on the pump the outlet follows its flow, until it is asked for again.
    ...(machine && role === waterOutRole && machine.pump === 0 && { itself: 'by the pump' }),
    change: (value) => ({
      operations: [
        { kind: 'patch-grid-preset-dial', target: grid.id, role, value },
        ...(machine?.pump === 0 && role === waterOutRole ? [setsItself(grid.id, 'pump', true)] : []),
      ],
    }),
  };
}

/** Whether the setting has this value, or each of several has its own. */
export const isSet = (when: SceneWhen | undefined, document: FieldDocument, view: WorkspaceView) =>
  !when ||
  [when]
    .flat()
    .every(({ role, value }) => resolveSlider({ label: role, role }, document, view)?.value === value);
/** What else was changed by hand, so that none of the choice's options holds. */
export const changedApart = (item: SceneChoice, document: FieldDocument, view: WorkspaceView) =>
  item.apart?.find(({ when }) => isSet(when, document, view));

export function resolveChoice(
  item: SceneChoice,
  document: FieldDocument,
  view: WorkspaceView,
): Readonly<{ picked?: string; pick: (of: string) => SceneControlChange }> | undefined {
  if (item.role !== undefined) {
    const slider = resolveSlider({ label: item.label, role: item.role }, document, view);
    return (
      slider && {
        ...(!changedApart(item, document, view) && { picked: String(slider.value) }),
        pick: (value) => {
          const change = slider.change(Number(value)),
            sets = item.options.find((option) => String(option.value) === value)?.sets;
          return sets && 'operations' in change
            ? {
                operations: [
                  ...change.operations,
                  ...Object.entries(sets).flatMap(([role, other]) => {
                    const setting = { label: role, role: role as GridRole },
                      set = resolveSlider(setting, document, view, undefined, true)?.change(other);
                    return set && 'operations' in set ? set.operations : [];
                  }),
                ],
              }
            : change;
        },
      }
    );
  }
  if (item.among !== undefined) {
    return resolveStart(item.among, item.options, document, view);
  }
  const { options } = item;
  const nodes = options.map(({ of }) => place(document, of)?.node);
  return nodes.every((node) => node !== undefined)
    ? {
        picked: nodes.find(({ enabled }) => enabled)?.id,
        pick: (of) => ({
          operations: [
            { kind: 'set-enabled', targets: [of], enabled: true },
            {
              kind: 'set-enabled',
              targets: options.flatMap((option) => (option.of === of ? [] : [option.of])),
              enabled: false,
            },
          ],
        }),
      }
    : undefined;
}

function resolveStart(
  among: readonly string[],
  options: readonly SceneStart[],
  document: FieldDocument,
  view: WorkspaceView,
) {
  const dial = (role: string) => resolveSlider({ label: role, role: role as GridRole }, document, view);
  const set = (targets: readonly string[], enabled: boolean) =>
    targets.length ? [{ kind: 'set-enabled' as const, targets, enabled }] : [];
  return {
    picked: options.find(
      ({ on, sets }) =>
        among.every((id) => place(document, id)?.node.enabled === on.includes(id)) &&
        Object.entries(sets).every(([role, value]) => dial(role)?.value === value),
    )?.label,
    pick: (label: string): SceneControlChange => {
      const { on, sets } = options.find((option) => option.label === label)!;
      return {
        operations: [
          ...set(on, true),
          ...set(
            among.filter((id) => !on.includes(id)),
            false,
          ),
          ...Object.entries(sets).flatMap(([role, value]) => {
            const change = dial(role)?.change(value);
            return change && 'operations' in change ? change.operations : [];
          }),
        ],
      };
    },
  };
}

export function resolveSwitch(
  item: SceneSwitch,
  document: FieldDocument,
  view: WorkspaceView,
): Readonly<{ on: boolean; waits?: string; change: (on: boolean) => SceneControlChange }> | undefined {
  if (item.role !== undefined) {
    const slider = resolveSlider({ label: item.label, role: item.role }, document, view);
    return (
      slider && { on: slider.value > 0, waits: slider.waits, change: (value) => slider.change(value ? 1 : 0) }
    );
  }
  if (item.reverse !== undefined) {
    const node = place(document, item.reverse)?.node;
    if (!node || !isEmitter(node)) {
      return;
    }
    const { producer } = node;
    const flipped = producer.amplitude[0] < 0;
    return {
      on: flipped,
      change: (value) => ({
        operations:
          value === flipped
            ? []
            : [
                {
                  kind: 'replace-complex-producer',
                  target: node.id,
                  producer: { ...producer, amplitude: [-producer.amplitude[0], -producer.amplitude[1]] },
                },
              ],
      }),
    };
  }
  const targets = list(item.of);
  const nodes = targets.map((id) => place(document, id)?.node);
  return nodes.every((node) => node !== undefined)
    ? {
        on: nodes.every(({ enabled }) => enabled),
        change: (enabled) => ({ operations: [{ kind: 'set-enabled', targets, enabled }] }),
      }
    : undefined;
}

const amount = ['less', 'more'] as const;

/** The first settings of the scene's own kind, for a scene without a `play` record and for an opened recipe. */
export function familyPlay(document: FieldDocument, view: WorkspaceView): ScenePlay {
  const grid = sceneGrid(document, view);
  const shown = place(document, view.subject.object);
  const nodes = shown ? [...shown.path, shown.node].toReversed() : [];
  const sliders: SceneSlider[] = [];
  if (grid) {
    const { solver, inputs, edges } = grid.grid;
    if (inputs.emitters) {
      sliders.push(waves(inputs.emitters.object));
    }
    for (const { label, role, range, scale, celsius, reason } of gridPresetDials(grid.grid)) {
      // A drop width shows only where one lands, and a closed box takes no inflow.
      if (
        reason !== undefined ||
        (role === '@grid.params.dropWidth' && solver !== 'elastic') ||
        (role === '@grid.params.inflowPressure' && edges !== 'open')
      ) {
        continue;
      }
      sliders.push({
        label: label.replace(' (°C)', ''),
        role: role as GridRole,
        ...(range && { range }),
        ...(scale === 'log' && { scale }),
        ...(celsius ? { unit: '°C' } : { ends: amount }),
      });
    }
  }
  const group = nodes.find((node) => node.kind === 'group' && !!node.aggregate);
  const motion = group && fieldGroupMemberMotion(document.root, group.id);
  if (group && motion) {
    const push = (label: string, key: MotionKey, ends: readonly [string, string]) =>
      sliders.push({ label, role: `motion.${key}`, of: group.id, ends });
    if (motion.mode === 'gravity') {
      push('Gravity', 'forceStrength', ['weak', 'strong']);
      sliders.push(trails());
    } else if (motion.mode === 'coulomb') {
      push('Force', 'forceStrength', ['weak', 'strong']);
      push('Magnet', 'bz', ['one way', 'other way']);
    } else if (motion.mode === 'drift' || motion.mode === 'attract') {
      push('Liveliness', 'activity', ['calm', 'lively']);
    }
  }
  const orbitals = nodes[0] ? leaves(nodes[0]).filter((node) => node.kind === 'complex-field') : [];
  if (orbitals.length === 1 && orbitals[0].producer.kind === 'orbital') {
    const of = orbitals[0].id;
    sliders.push(
      { label: 'Lean the atom', role: 'tilt', of, unit: '°' },
      { label: 'Turn the atom', role: 'turn', of, unit: '°' },
    );
  }
  if (!grid) {
    sliders.push(level(), lines());
  }
  sliders.push(ribbons());
  return {
    sliders: sliders.filter((slider) => resolveSlider(slider, document, view)).slice(0, 4),
    ...(grid?.grid.waits && { events: [{ buttons: [{ label: 'Start', event: startEvent }] }] }),
  };
}

const leaves = (node: FieldObjectDefinition): readonly FieldObjectDefinition[] =>
  node.kind === 'group' ? node.children.flatMap(leaves) : [node];

/** The few settings that matter for one object's kind. */
function objectSliders(document: FieldDocument, { node, path }: Placed): readonly SceneSlider[] {
  const of = node.id;
  const size: SceneSlider = {
    label: 'Size',
    role: 'size',
    of,
    range: [0.02, 0.5],
    scale: 'log',
    ends: ['small', 'big'],
  };
  const rotation: SceneSlider = { label: 'Turn', role: 'rotation', of, unit: '°' };
  const strength: SceneSlider = {
    label: 'Strength',
    role: 'strength',
    of,
    range: [0, 2],
    ends: ['weak', 'strong'],
  };
  // What the object does in its grid comes first: an air conditioner's fan before its size.
  const bound = sceneGrids(document).flatMap(({ node: owner }) =>
    gridPresetDials(owner.grid).flatMap((dial): SceneSlider[] => {
      const input = dial.role.match(/^@input:(\w+)[.]mapping/)?.[1];
      const object = input && owner.grid.inputs[input]?.object;
      return dial.reason === undefined && (object === of || path.some(({ id }) => id === object))
        ? [
            {
              label: dial.label.replace(' (°C)', ''),
              role: dial.role as GridRole,
              ...(dial.range && { range: dial.range }),
              ...(dial.celsius ? { unit: '°C' } : { ends: amount }),
            },
          ]
        : [];
    }),
  );
  if (bound.length) {
    return node.kind === 'field' && node.producer.kind === 'painted' ? bound : [...bound, size];
  }
  if (emittersIn(node).length) {
    const { frequency, frequencyScale } = emitterUnits(document.root, emittersIn(node)[0].id);
    return [
      frequency === 'scene Hz'
        ? waves(of)
        : { ...waves(of), label: 'Frequency', ends: undefined, unit: frequency, times: frequencyScale },
      { ...strength, range: [0.01, 0.5], scale: 'log' },
    ];
  }
  if (node.kind === 'complex-field') {
    return node.producer.kind === 'orbital'
      ? [
          { label: 'Lean the atom', role: 'tilt', of, unit: '°' },
          { label: 'Turn the atom', role: 'turn', of, unit: '°' },
        ]
      : [rotation];
  }
  if (node.kind === 'vector-field') {
    return [strength, size];
  }
  if (node.kind === 'field') {
    switch (node.producer.kind) {
      case 'shape':
        return node.producer.shape === 'circle' ? [size] : [size, rotation];
      case 'painted':
        return [];
      default: {
        const parent = path.at(-1);
        const attracts =
          parent?.kind === 'group' && fieldGroupMemberMotion(document.root, parent.id)?.mode === 'gravity';
        return [
          attracts || node.producer.formula === 'well'
            ? { ...strength, label: 'Mass', range: [0, 5], ends: ['light', 'heavy'] }
            : strength,
          size,
        ];
      }
    }
  }
  if (node.kind === 'group') {
    return node.aggregate?.kind === 'scalar' && node.aggregate.units !== 'world'
      ? [strength, size]
      : [size, rotation];
  }
  return [];
}

export type SelectedObject = Readonly<{
  name: string;
  /** Absent for a grid, whose picture would go with it. */
  onOff?: SceneSwitch;
  sliders: readonly SceneSlider[];
}>;

/** The card's block for the selection. A wave front is one thing, whichever of its emitters is selected. */
/** The objects a slider writes, so a front's slider covers that of the emitters in it. */
function writes(
  slider: SceneSlider,
  document: FieldDocument,
  view: WorkspaceView,
): readonly string[] | undefined {
  const resolved = resolveSlider(slider, document, view);
  const change = resolved?.change(resolved.value);
  return (
    change &&
    ('operations' in change
      ? change.operations.flatMap((operation) =>
          'targets' in operation ? operation.targets : 'target' in operation ? [operation.target] : [],
        )
      : [])
  );
}

export function selectedObject(
  document: FieldDocument,
  view: WorkspaceView,
  selection: readonly string[],
  shown: readonly SceneSlider[] = [],
): SelectedObject | undefined {
  const picked = new Map<string, Placed>();
  // Many scenes open with the whole picture selected; only a thing in it brings its settings to the card.
  const picture = place(document, view.subject.object);
  const whole = picture && [...picture.path, picture.node].map(({ id }) => id);
  for (const id of selection) {
    let found = whole?.includes(id) ? undefined : place(document, id);
    const parent = found?.path.at(-1);
    if (
      found &&
      isEmitter(found.node) &&
      parent?.kind === 'group' &&
      parent.children.filter(isEmitter).length > 4
    ) {
      found = { node: parent, path: found.path.slice(0, -1) };
    }
    if (found) {
      picked.set(found.node.id, found);
    }
  }
  const objects = [...picked.values()];
  if (!objects.length) {
    return;
  }
  const ids = [...picked.keys()];
  const own = objects.map((object) => objectSliders(document, object));
  const sliders =
    own.length === 1
      ? own[0]
      : own[0].flatMap((slider): SceneSlider[] =>
          slider.of !== undefined && own.every((other) => other.some(({ role }) => role === slider.role))
            ? [{ ...slider, of: ids }]
            : [],
        );
  return {
    name: objects.length === 1 ? objects[0].node.name : `${objects.length} objects`,
    ...(objects.some(({ node }) => node.kind === 'grid') ? {} : { onOff: { label: 'On', of: ids } }),
    sliders: sliders
      .filter((slider) => {
        const own = writes(slider, document, view);
        return (
          own &&
          !shown.some((other) => {
            const theirs = other.role === slider.role && writes(other, document, view);
            return theirs && own.every((target) => theirs.includes(target));
          })
        );
      })
      .slice(0, 2),
  };
}

/** The value as the card prints it, such as `33 °C` or `3.75 GHz`; without a unit it is a plain number. */
export function sliderText(slider: SceneSlider, resolved: ResolvedSlider, value: number): string {
  if (resolved.itself) {
    return resolved.itself;
  }
  if (slider.words) {
    return slider.words.findLast(([from]) => value >= from)?.[1] ?? '';
  }
  // The slider's own unit goes with its own scale.
  const own = slider.unit !== undefined || slider.times !== undefined;
  const { unit, times = 1 } = own
    ? { ...slider, ...(resolved.times && { times: resolved.times }) }
    : { unit: resolved.shown?.unit };
  const shown = own ? value * times : (resolved.shown?.of?.(value) ?? value);
  const text = String(Number(Math.abs(shown) >= 100 ? shown.toFixed(0) : shown.toPrecision(3)));
  const full = unit === undefined ? text : unit === '°' ? `${text}°` : `${text} ${unit}`;
  return slider.swing ? `${full} · ${Number((1 / value).toPrecision(2))} Hz` : full;
}
