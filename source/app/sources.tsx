import type { ComponentChildren } from 'preact';
import { useEffect, useId, useMemo, useRef, useState } from 'preact/hooks';

import { sourceColorHex } from '../colors';
import {
  resolveCompositionMotion,
  withMotionRelease,
  type CompositionMotion,
  type ResolvedCompositionMotion,
} from '../composition';
import { defaultMotionSettings, sourceFormulas, type CombineMethod } from '../field';
import { shapeKinds, shapeNames, type BlendProfile } from '../fields/shape-field';
import { orbitalPresets } from '../model/complex-field';
import {
  defaultShapeWarp,
  scalarCombineMethods,
  sceneGrids,
  usesBlend,
  type FieldGroupDefinition,
  type FieldObjectDefinition,
  type ScalarFieldObject,
} from '../model/field-document';
import { combineAmplitudeGroupRefusal, type FieldEditOperation } from '../model/field-edits';
import { fieldRefKey } from '../model/field-output';
import { activeViews, viewScalars, type MainWorkspace } from '../model/field-workspace';
import { gravityOrbitPlan } from '../model/gravity-orbit';
import { emitterUnits, gridLattice, gridSolverRows } from '../model/grid-field';
import { defaultShapeSoftness } from '../model/scalar-document';
import { decorKinds, objectAppearances } from '../model/scene-presentation';
import { waveGlassMaterial } from '../model/wave-glass';
import { formatSampleValue } from '../visuals';
import { Numeric, option, select as selectControl } from './control-fields';
import { CustomSourceEditor } from './custom-source-editor';
import { DrawerBlock, DrawerHelp, DrawerMore } from './drawer-block';
import { ComplexFieldEditor, FlowFieldEditor } from './field-family-editors';
import { GridPanel } from './grid-panel';
import type { MainController } from './main-controller';
import { MotionControls } from './motion-panel';
import { ObjectTree, type ObjectTreeEntry } from './object-tree';
import { outputChoices } from './output-choices';
import { SetupPicker } from './setup-picker';
import { SourceName } from './source-name';

import './objects.css';

type ScalarInfluenceField = ScalarFieldObject & {
  producer: Extract<ScalarFieldObject['producer'], { kind: 'influence' }>;
};
type ScalarShapeField = ScalarFieldObject & {
  producer: Extract<ScalarFieldObject['producer'], { kind: 'shape' }>;
};
type ScalarAspectField = ScalarFieldObject & {
  producer: Extract<ScalarFieldObject['producer'], { shape: 'box' | 'capsule' }>;
};

const addFamilies = [
  {
    name: 'Sources',
    glyph: '●',
    choices: [
      ['blob', 'Charge'],
      ['sink', 'Sink'],
      ['vortex', 'Vortex'],
      ['wall', 'Wall'],
      ['noiseBlob', 'Noise blob'],
      ['wire', 'Wire'],
      ['dipole', 'Dipole'],
      ['well', 'Mass well'],
    ],
  },
  { name: 'Paint', glyph: '▧', choices: [['paint', 'Paint']] },
  { name: 'Shapes', glyph: '◇', choices: shapeKinds.map((shape) => [shape, shapeNames[shape]] as const) },
  {
    name: 'Orbitals',
    glyph: 'ψ',
    choices: Object.entries(orbitalPresets).map(([type, preset]) => [type, preset.name] as const),
  },
  {
    name: 'Waves and flow',
    glyph: '≈',
    choices: [
      ['emitter', 'Emitter'],
      ['idealWave', 'Ideal wave'],
      ['flow', 'Flow'],
    ],
  },
] as const;
/** The source types' names as the Add menu shows them; the marker key reads these too. */
export const addTypes = addFamilies.flatMap<readonly [string, string]>(({ choices }) => choices);
export const combineNames: Record<CombineMethod, string> = {
  sum: 'Sum',
  mean: 'Mean',
  max: 'Max',
  min: 'Min',
  product: 'Product',
  rss: 'Root-sum-square',
  subtract: 'Subtract',
  union: 'Union',
  intersection: 'Intersection',
  cut: 'Cut',
  strongest: 'Strongest',
  saturate: 'Saturating sum',
};

function targetIdentity(targets: readonly string[]) {
  return JSON.stringify(targets);
}

function shapeInfluenceObjects(root: FieldGroupDefinition, workspace: MainWorkspace): ReadonlySet<string> {
  const read = new Set<string>();
  const visit = (group: FieldGroupDefinition) => {
    for (const child of group.children) {
      if (group.aggregate?.childOutputs?.[child.id]?.derive?.[0]?.op === 'shape-influence') {
        read.add(child.id);
      }
      if (child.kind === 'group') {
        visit(child);
      }
    }
  };
  visit(root);
  for (const view of activeViews(workspace)) {
    for (const ref of [view.subject, ...viewScalars(view)]) {
      if (ref.derive?.[0]?.op === 'shape-influence') {
        read.add(ref.object);
      }
    }
  }
  return read;
}

/** Shown without the float noise a trip through radians adds (30, not 29.999999999999996). */
function degrees(radians: number) {
  return Math.round(((radians * 180) / Math.PI) * 1e9) / 1e9;
}

/** What each object inherits: its parent's resolved member motion, down from the Still defaults. */
function inheritedMotions(root: FieldObjectDefinition) {
  const inherited = new Map<string, ResolvedCompositionMotion>();
  const visit = (node: FieldObjectDefinition, from: ResolvedCompositionMotion) => {
    inherited.set(node.id, from);
    if (node.kind === 'group') {
      const members = resolveCompositionMotion(node.memberMotion, from);
      node.children.forEach((child) => visit(child, members));
    }
  };
  visit(root, { mode: 'still', settings: defaultMotionSettings });
  return inherited;
}
function motionStrength(node: FieldObjectDefinition): number {
  return node.kind === 'field'
    ? node.gain
    : node.kind === 'group' && node.aggregate?.kind === 'scalar'
      ? node.aggregate.gain
      : 0;
}

/**
 * A row of motion controls for objects' own motion or a group's member motion. A binding that names a mode without
 * settings shows (and on a settings edit stores) the settings it inherits; Inherit stores neither mode nor settings of
 * its own.
 */
function MotionRow({
  label,
  bindings,
  inherited,
  massStrengths,
  begin,
  end,
  change,
}: {
  label: string;
  bindings: readonly CompositionMotion[];
  inherited: readonly ResolvedCompositionMotion[];
  massStrengths: readonly number[];
  begin: () => void;
  end: () => void;
  /** One binding per target, in `bindings` order. */
  change: (motions: readonly CompositionMotion[]) => void;
}) {
  const resolved = bindings.map((binding, index) => resolveCompositionMotion(binding, inherited[index]));
  const shown = bindings.map((binding, index): CompositionMotion =>
    binding.mode === 'inherit'
      ? { mode: 'inherit' }
      : { mode: binding.mode, settings: resolved[index].settings },
  );
  const gravityRelease = resolved[0]?.settings.release;
  const sharedGravityRelease = resolved.every(
    ({ mode, settings }) => mode === 'gravity' && settings.release === gravityRelease,
  );
  const modeMixed = shown.some(({ mode }) => mode !== shown[0].mode);
  // Settings show only where every target agrees; a mode pick never touches them.
  const settingsAgree = shown.every(
    ({ settings }) => JSON.stringify(settings) === JSON.stringify(shown[0].settings),
  );
  const focused = useRef(false);
  return (
    <div
      class='main-controls explorer-size-property'
      onFocusIn={() => {
        focused.current = true;
        begin();
      }}
      onFocusOut={() => {
        focused.current = false;
        end();
      }}
    >
      <MotionControls
        label={label}
        motion={settingsAgree && !modeMixed ? shown[0] : { mode: shown[0].mode }}
        massStrengths={massStrengths}
        releaseControl={
          sharedGravityRelease && gravityRelease !== undefined
            ? {
                value: gravityRelease,
                change: (release) => {
                  if (!focused.current) {
                    begin();
                  }
                  change(bindings.map((binding) => withMotionRelease(binding, release)));
                  if (!focused.current) {
                    end();
                  }
                },
              }
            : undefined
        }
        mixed={modeMixed}
        disabled={false}
        onChange={(motion) => {
          // Inside the focus bracket the edit joins its gesture; otherwise it is a step of its own.
          if (!focused.current) {
            begin();
          }
          // A mode pick sets only the mode and keeps each target's own settings (Inherit drops them); a settings
          // edit stores the full settings shown.
          change(
            modeMixed || motion.mode !== shown[0].mode
              ? bindings.map((binding) =>
                  motion.mode === 'inherit' ? { mode: motion.mode } : { ...binding, mode: motion.mode },
                )
              : bindings.map(() => motion),
          );
          if (!focused.current) {
            end();
          }
        }}
      />
    </div>
  );
}

/** What a property shows for the values of the selected sources: the first, and whether they disagree. */
const shared = (values: readonly number[]) => ({
  value: values[0] ?? 0,
  mixed: values.length === 0 || values.some((value) => value !== values[0]),
});

/** The picker fires input while open and change once on close: one pick is one Undo step. */
function SourceColor({
  colors,
  begin,
  end,
  change,
}: {
  colors: readonly string[];
  begin: () => void;
  end: () => void;
  change: (color: string) => void;
}) {
  const mixed = colors.some((color) => color !== colors[0]);
  return (
    <label>
      Color
      {mixed && <output>Mixed values</output>}
      <input
        id='explorer-color'
        type='color'
        value={colors[0]}
        onInput={(event) => {
          begin();
          change(event.currentTarget.value);
        }}
        onChange={end}
        onBlur={end}
      />
    </label>
  );
}

type ScalarAggregate = Extract<NonNullable<FieldGroupDefinition['aggregate']>, { kind: 'scalar' }>;

/** A selected scalar group's own reduction: Combine by unit, the blend of shape methods, Strength and Offset. */
function GroupRow({
  beginPropertyGesture,
  endPropertyGesture,
  id,
  aggregate,
  showSoftness,
  edit,
  endUnlessHeld,
}: {
  beginPropertyGesture: (key: string, label: string) => void;
  endPropertyGesture: () => void;
  id: string;
  aggregate: ScalarAggregate;
  showSoftness: boolean;
  edit: (...args: Parameters<MainController['edit']>) => Promise<void>;
  endUnlessHeld: (input: string) => () => void;
}) {
  const patch = (
    key: string,
    value: Extract<FieldEditOperation, { kind: 'patch-scalar-aggregate' }>['patch'],
  ) => edit([{ kind: 'patch-scalar-aggregate', target: id, patch: value }], false, `${key}:${id}`);
  /** A pick is one Undo step under the control's name. */
  const pick = (key: string, label: string, value: Parameters<typeof patch>[1]) => {
    beginPropertyGesture(key, label);
    void patch(key, value);
    endPropertyGesture();
  };
  // A Max or Min without a blend is hard, which shows as width 0 until the first edit.
  const blended = usesBlend(aggregate.method) !== 'never',
    blend = aggregate.blend ?? (blended ? { width: 0, profile: 'cubic' as const } : undefined),
    world = aggregate.units === 'world' ? aggregate.units : undefined,
    warp = aggregate.warp ?? defaultShapeWarp;
  return (
    <div class='main-controls explorer-scalar-editor' role='group' aria-label='Group'>
      <label>
        Combine
        <select
          id='explorer-group-combine'
          value={aggregate.method}
          onChange={(event) =>
            pick('group-combine', 'Combine', { method: event.currentTarget.value as CombineMethod })
          }
        >
          {scalarCombineMethods(aggregate.units).map((method) => (
            <option key={method} value={method} title={method}>
              {combineNames[method]}
            </option>
          ))}
        </select>
      </label>
      <DrawerHelp topic='Combine'>
        <p>
          The rule determines how this group joins its member fields at each point. For example, Sum adds
          their values while Root-sum-square combines their magnitudes.
        </p>
      </DrawerHelp>
      {blend && (
        <>
          <Numeric
            slider
            id='explorer-group-blend'
            label='Blend width'
            value={blend.width}
            unit={aggregate.units}
            min={0}
            sliderRange={{ min: 0, max: world ? 0.1 : 1 }}
            begin={() => beginPropertyGesture('group-blend', 'Blend')}
            end={endUnlessHeld('explorer-group-blend')}
            change={(width) => {
              if (width >= 0) {
                void patch('group-blend', { blend: { width } });
              }
            }}
          />
          <label>
            Profile
            <select
              id='explorer-group-profile'
              value={blend.profile}
              onChange={(event) =>
                pick('group-profile', 'Blend', {
                  blend: { profile: event.currentTarget.value as BlendProfile },
                })
              }
            >
              <option value='cubic'>Cubic</option>
              <option value='circular'>Circular</option>
            </select>
          </label>
          {!world && <small>A band in the group's values: values closer than this blend. 0 is hard.</small>}
        </>
      )}
      {aggregate.level !== undefined && (
        <Numeric
          slider
          id='explorer-group-level'
          label='Level'
          value={aggregate.level}
          unit={aggregate.units}
          min={Number.MIN_VALUE}
          sliderRange={{ min: 0.05, max: 3 }}
          begin={() => beginPropertyGesture('group-level', 'Level')}
          end={endUnlessHeld('explorer-group-level')}
          change={(level) => {
            if (level > 0) {
              void patch('group-level', { level });
            }
          }}
        />
      )}
      {world &&
        (
          [
            { key: 'strength', label: 'Warp strength', min: 0, max: 0.5 },
            { key: 'scale', label: 'Warp scale', min: 0.01, max: 1 },
            { key: 'speed', label: 'Warp speed', min: 0, max: 5 },
          ] as const
        ).map(({ key, label, min, max }) => {
          const gesture = `group-warp-${key}`;
          const input = `explorer-${gesture}`;
          return (
            <Numeric
              key={key}
              slider
              id={input}
              label={label}
              value={warp[key]}
              unit={key === 'speed' ? undefined : 'world'}
              min={min}
              sliderRange={{ min, max }}
              begin={() => beginPropertyGesture(gesture, 'Warp')}
              end={endUnlessHeld(input)}
              change={(value) => {
                if (value >= min) {
                  void patch(gesture, { warp: { [key]: value } });
                }
              }}
            />
          );
        })}
      <Numeric
        slider
        id='explorer-group-strength'
        label='Group strength'
        value={aggregate.gain}
        sliderRange={{ min: -3, max: 3 }}
        begin={() => beginPropertyGesture('group-strength', 'Strength')}
        end={endUnlessHeld('explorer-group-strength')}
        change={(gain) => void patch('group-strength', { gain })}
      />
      {world && showSoftness && (
        <Numeric
          slider
          id='explorer-group-softness'
          label='Softness'
          value={aggregate.softness ?? defaultShapeSoftness}
          unit='world'
          min={Number.MIN_VALUE}
          sliderRange={{ min: 0.001, max: 0.1 }}
          logarithmic
          begin={() => beginPropertyGesture('group-softness', 'Softness')}
          end={endUnlessHeld('explorer-group-softness')}
          change={(softness) => void patch('group-softness', { softness })}
        />
      )}
      <Numeric
        slider
        id='explorer-group-offset'
        label='Group offset'
        value={aggregate.offset}
        unit={world}
        sliderRange={{ min: world ? -0.1 : -1, max: world ? 0.1 : 1 }}
        begin={() => beginPropertyGesture('group-offset', 'Offset')}
        end={endUnlessHeld('explorer-group-offset')}
        change={(offset) => void patch('group-offset', { offset })}
      />
    </div>
  );
}

type AmplitudeKind = 'coherent-amplitude' | 'incoherent-density';
const amplitudeCombines: readonly (readonly [AmplitudeKind, string, string])[] = [
  ['coherent-amplitude', 'Sum amplitudes', 'Coherent: the waves interfere before the density is taken'],
  ['incoherent-density', 'Sum densities', 'Incoherent: no interference, the densities add'],
];

/** A selected amplitude group's Combine: sum its members' amplitudes (interference) or their densities. */
function AmplitudeGroupRow({
  kind,
  disabled,
  refusal,
  pick,
}: {
  kind: AmplitudeKind;
  disabled: boolean;
  refusal: (kind: AmplitudeKind) => string | undefined;
  pick: (kind: AmplitudeKind) => void;
}) {
  return (
    <div class='main-controls explorer-scalar-editor' role='group' aria-label='Group'>
      <label title={amplitudeCombines.find(([value]) => value === kind)![2]}>
        Combine
        <select
          id='explorer-group-combine'
          value={kind}
          disabled={disabled}
          onChange={(event) => pick(event.currentTarget.value as AmplitudeKind)}
        >
          {amplitudeCombines.map(([value, label, tip]) => {
            const reason = value === kind ? undefined : refusal(value);
            return (
              <option key={value} value={value} disabled={!!reason} title={reason ?? tip}>
                {label}
              </option>
            );
          })}
        </select>
      </label>
    </div>
  );
}

function objectDescription(node: FieldObjectDefinition): Pick<ObjectTreeEntry, 'kind' | 'glyph' | 'summary'> {
  switch (node.kind) {
    case 'group': {
      const aggregate = node.aggregate;
      const summary = !aggregate
        ? undefined
        : aggregate.kind === 'scalar'
          ? combineNames[aggregate.method]
          : aggregate.kind === 'velocity-sum'
            ? 'Sum velocities'
            : aggregate.kind === 'coherent-amplitude'
              ? 'Sum amplitudes'
              : 'Sum densities';
      const shape = aggregate?.kind === 'scalar' && aggregate.units === 'world';
      return { kind: shape ? 'Shape group' : 'Group', glyph: shape ? '◇' : '◫', summary };
    }
    case 'grid': {
      const { nx, ny } = gridLattice(node.grid, node.frame);
      return {
        kind: 'Grid',
        glyph: '▣',
        summary: `${gridSolverRows[node.grid.solver].label} · ${nx} × ${ny}`,
      };
    }
    case 'vector-field':
      return { kind: 'Flow field', glyph: '≋', summary: node.producer.kernel };
    case 'complex-field':
      switch (node.producer.kind) {
        case 'orbital':
          return { kind: 'Orbital', glyph: 'ψ', summary: `${node.producer.terms.length} terms` };
        case 'emitter':
          return { kind: 'Emitter', glyph: '≈', summary: node.producer.waveform.kind };
        case 'complex-wave':
          return { kind: 'Ideal wave', glyph: '∥', summary: node.producer.geometry };
      }
    case 'field':
      switch (node.producer.kind) {
        case 'shape':
          return { kind: 'Shape', glyph: '□', summary: shapeNames[node.producer.shape] };
        case 'painted':
          return {
            kind: 'Paint layer',
            glyph: '✎',
            summary: `${node.producer.samples - 1} × ${node.producer.samples - 1}`,
          };
        case 'influence': {
          const formula = node.producer.formula;
          const description =
            formula === 'custom'
              ? { kind: 'Custom JavaScript', glyph: 'ƒ' }
              : formula === 'well'
                ? { kind: 'Mass well', glyph: '•' }
                : { kind: 'Source', glyph: '●' };
          const functionName = sourceFormulas.find(({ id }) => id === formula)?.name;
          return {
            ...description,
            summary: [functionName, formatSampleValue(node.gain)].filter(Boolean).join(' · '),
          };
        }
      }
  }
}

export function Sources({
  controller,
  nodes,
  replacementPending,
  onIntent,
  sceneInspector,
}: {
  controller: MainController;
  nodes: readonly FieldObjectDefinition[];
  replacementPending: boolean;
  onIntent: () => void;
  sceneInspector?: ComponentChildren;
}) {
  const edit = (...args: Parameters<MainController['edit']>) => {
    onIntent();
    return controller.edit(...args);
  };
  const workspace = controller.workspace.value;
  const acceptedWorkspace = controller.acceptedView.workspace;
  const selected = new Set(workspace.selection);
  const leaves = nodes.filter((node) => node.kind !== 'group');
  const selectedObjects = workspace.selection
    .map((id) => nodes.find((node) => node.id === id))
    .filter((node): node is FieldObjectDefinition => node !== undefined);
  const inherited = inheritedMotions(controller.acceptedView.document.root);
  const parentById = new Map<string, string>();
  for (const node of nodes) {
    if (node.kind === 'group') {
      for (const child of node.children) {
        parentById.set(child.id, node.id);
      }
    }
  }
  const spatialTargets = selectedObjects.filter((node) => {
    if (node.id === controller.acceptedView.document.root.id) {
      return false;
    }
    let parent = parentById.get(node.id);
    while (parent) {
      if (selected.has(parent)) {
        return false;
      }
      parent = parentById.get(parent);
    }
    return true;
  });
  const selectedScalarNodes = selectedObjects.filter(
    (node): node is ScalarFieldObject => node.kind === 'field',
  );
  const scalarValueTargets = selectedObjects.flatMap((node) => {
    if (node.kind === 'field') {
      return [
        {
          id: node.id,
          group: false,
          gain: node.gain,
          offset: node.offset,
          units: controller.outputUnits({ object: node.id, output: 'value' }),
        },
      ];
    }
    if (node.kind === 'group' && node.aggregate?.kind === 'scalar') {
      return [
        {
          id: node.id,
          group: true,
          gain: node.aggregate.gain,
          offset: node.aggregate.offset,
          units: node.aggregate.units,
        },
      ];
    }
    return [];
  });
  const scalarValueUnits = scalarValueTargets[0]?.units;
  const sharedScalarValues =
    scalarValueUnits !== undefined &&
    scalarValueTargets.length === selectedObjects.length &&
    scalarValueTargets.every(({ units }) => units === scalarValueUnits);
  const selectedInfluences = selectedScalarNodes.filter(
    (node): node is ScalarInfluenceField => node.producer.kind === 'influence',
  );
  const selectedNode =
    workspace.selection.length === 1 ? nodes.find((node) => selected.has(node.id)) : undefined;
  const acceptedRoot = controller.acceptedView.document.root;
  const orbitTarget =
    selectedNode?.kind === 'field' &&
    resolveCompositionMotion(selectedNode.motion, inherited.get(selectedNode.id)!).mode === 'gravity'
      ? selectedNode.id
      : undefined;
  const glass = useMemo(
    () => selectedNode && waveGlassMaterial(controller.acceptedView.document, selectedNode),
    [controller.acceptedView.document, selectedNode],
  );
  const orbitSpeed = useMemo(
    () => orbitTarget && gravityOrbitPlan(acceptedRoot, orbitTarget),
    [acceptedRoot, orbitTarget],
  );
  const sharedInfluenceCode =
    selectedInfluences.length > 0 &&
    selectedInfluences.every(({ producer }) => producer.code === selectedInfluences[0].producer.code);
  const selectedCustomSources =
    selectedInfluences.length > 0 &&
    sharedInfluenceCode &&
    selectedInfluences.every(({ producer }) => producer.formula === 'custom')
      ? selectedInfluences
      : [];
  const selectedCustomSourceIds = selectedCustomSources.map(({ id }) => id);
  const customSourceIdentity = targetIdentity(selectedCustomSourceIds);
  const provenance = acceptedWorkspace.viewState.provenance;
  const importedSource = provenance.kind === 'authored' && provenance.origin === 'imported';
  const selectionKey = workspace.selection.join('\u0000');
  const propertyPointer = useRef(false);
  const propertyOwner = useRef({}).current;
  const beginPropertyGesture = (key: string, label: string) =>
    controller.beginPropertyGesture(key, label, propertyOwner);
  const endPropertyGesture = () => controller.endPropertyGesture(propertyOwner);
  /** Ends a row's gesture unless its slider is still held or its input still has focus. */
  const endUnlessHeld = (id: string) => () => {
    // The row's box and slider share one Numeric: focus on either holds it.
    if (
      propertyPointer.current ||
      document.getElementById(id)?.closest('.mc-number')?.contains(document.activeElement)
    ) {
      return;
    }
    endPropertyGesture();
  };
  /** The family editors' value controls hold one gesture from focus to blur, as the Motion panel's do. */
  const familyGesture = (id: string) => ({
    beginGesture: () => beginPropertyGesture(`family:${id}`, 'Edit source'),
    // A press on a slider that takes no focus blurs the box first; the held pointer keeps the drag's gesture open.
    endGesture: () => {
      if (!propertyPointer.current) {
        endPropertyGesture();
      }
    },
  });
  const [addType, setAddType] = useState<string>('blob');
  const inspector = useRef<HTMLDivElement>(null);
  const enterInspector = () => {
    requestAnimationFrame(() => {
      const controls = inspector.current?.querySelectorAll<HTMLElement>(
        'input:not(:disabled), select:not(:disabled), button:not(:disabled), textarea:not(:disabled), summary',
      );
      for (const control of controls ?? []) {
        control.focus();
        if (document.activeElement === control) {
          break;
        }
      }
    });
  };
  const addMenu = useRef<HTMLDetailsElement>(null);
  const addMenuId = useId();
  const [addOpen, setAddOpen] = useState(false);
  const [setupEmitter, setSetupEmitter] = useState<Readonly<{ grid: string; emitter: string }>>();
  useEffect(() => {
    if (replacementPending) {
      setSetupEmitter(undefined);
    }
  }, [replacementPending]);
  const emitter = setupEmitter && setupEmitter.grid === selectedNode?.id ? setupEmitter.emitter : undefined;
  const setup = selectedNode ? controller.inspectedSetup(selectedNode.id, emitter) : undefined;
  const props = controller.document.value.props;
  const selectedProp = props?.find(({ id }) => id === controller.selectedProp.value);
  const canAddStructure = controller.available.value;
  // One placement rule decides where each type goes, or that no group takes it (`addPlacement`).
  const canAddType = (type: string) => canAddStructure && controller.canAddInto(type),
    canAddGroup = canAddStructure && controller.canAddGroup('dimensionless'),
    canAddShapeGroup = canAddStructure && controller.canAddGroup('world'),
    canAddFlowGroup = canAddStructure && controller.canAddFlowGroup();
  const selectedGroup =
    selectedNode?.kind === 'group' && selectedNode.aggregate?.kind === 'scalar'
      ? { node: selectedNode, aggregate: selectedNode.aggregate }
      : undefined;
  const selectedAmplitudeGroup =
    selectedNode?.kind === 'group' &&
    (selectedNode.aggregate?.kind === 'coherent-amplitude' ||
      selectedNode.aggregate?.kind === 'incoherent-density')
      ? { node: selectedNode, kind: selectedNode.aggregate.kind }
      : undefined;
  const selectedShapeFields = selectedScalarNodes.filter(
      (node): node is ScalarShapeField => node.producer.kind === 'shape',
    ),
    selectedShapes = selectedShapeFields.filter(
      (node): node is ScalarAspectField => node.producer.shape !== 'circle',
    );
  const shapeInfluenceReads = shapeInfluenceObjects(controller.document.value.root, workspace);
  const selectedInfluenceShapes = selectedShapeFields.filter(({ id }) => shapeInfluenceReads.has(id));
  const removableSelection = controller.canRemoveSelection();
  useEffect(
    () => () => controller.endPropertyGesture(propertyOwner),
    [controller, propertyOwner, selectionKey],
  );
  const runStructural = (action: () => Promise<unknown>) => {
    onIntent();
    void action().catch((error: unknown) => {
      controller.error.value = error instanceof Error ? error.message : String(error);
    });
  };

  const closeAdd = () => {
    if (addMenu.current) {
      addMenu.current.open = false;
      addMenu.current.querySelector('summary')?.focus();
    }
  };
  const branch = controller.document.value.root;
  const soloObject = controller.soloName.value === null ? undefined : controller.soloObject;
  const objectRow = (node: FieldObjectDefinition): ObjectTreeEntry => {
    const output = outputChoices([node])[0]?.output;
    const description = objectDescription(node);
    return {
      ...description,
      id: `object:${node.id}`,
      name: node.name,
      ...(node.id === controller.customTimeoutSourceId.value
        ? { summary: `Running at timeout · ${description.summary ?? ''}` }
        : {}),
      ...(node.kind === 'group' && { children: node.children.map(objectRow) }),
      selected: selected.has(node.id),
      select: (extend, fromTreeKeyboard) => controller.selectObject(node.id, { extend, fromTreeKeyboard }),
      enabled: node.enabled,
      toggleEnabled: () => void edit([{ kind: 'set-enabled', targets: [node.id], enabled: !node.enabled }]),
      solo: soloObject === node.id,
      toggleSolo: output
        ? () => (soloObject === node.id ? controller.endSolo() : controller.startSolo(output, node.name))
        : undefined,
    };
  };
  const sceneSelected = selectedObjects.length === 0 && !selectedProp;
  const root: ObjectTreeEntry = {
    id: `scene:${branch.id}`,
    name: 'Scene',
    glyph: '◎',
    kind: 'Scene',
    selected: sceneSelected,
    select: (_extend, fromTreeKeyboard) =>
      branch && controller.selectObject(branch.id, { selected: false, fromTreeKeyboard }),
    children: [
      ...(branch?.kind === 'group' ? branch.children : nodes).map(objectRow),
      ...(props?.length
        ? [
            {
              id: 'props',
              name: 'Props',
              kind: 'Props',
              glyph: '◈',
              summary: String(props.length),
              children: props.map((prop) => ({
                id: `prop:${prop.id}`,
                name: prop.name,
                glyph: '◈',
                kind: 'Decorative prop',
                selected: prop.id === selectedProp?.id,
                select: () => controller.selectProp(prop.id),
              })),
            },
          ]
        : []),
    ],
  };
  const inspected = selectedProp
    ? { name: selectedProp.name, kind: 'Decorative prop', glyph: '◈' }
    : selectedNode
      ? { name: selectedNode.name, ...objectDescription(selectedNode) }
      : sceneSelected
        ? root
        : { name: `${selectedObjects.length} objects`, kind: 'Mixed', glyph: '◫' };
  const inspectedGrid = selectedNode?.kind === 'grid' ? selectedNode : undefined;
  const gridStatus = inspectedGrid
    ? !sceneGrids(controller.document.value).find(({ node }) => node.id === inspectedGrid.id)?.running
      ? 'Off'
      : controller.haltedGrids.value.has(inspectedGrid.id)
        ? 'Halted'
        : workspace.playback.playing
          ? 'Running'
          : 'Paused'
    : undefined;
  const targetViews = controller.viewSelection;
  const shownOutputs = activeViews(workspace)
    .filter(({ id }) => targetViews.includes(id))
    .map(({ subject }) => fieldRefKey(subject));
  const allSelected = leaves.length > 0 && leaves.every(({ id }) => selected.has(id));
  const canTransform = spatialTargets.length > 0 && spatialTargets.every((node) => node.kind !== 'grid');
  const scalarTitle = selectedNode ? 'Shape and strength' : 'Common settings';
  const scalarBlock = `object-${selectedNode?.kind === 'field' ? selectedNode.producer.kind : 'common'}`;
  const scalarAdvanced = Number(canTransform) + Number(selectedInfluences.length > 0);

  const sizeEditor = canTransform ? (
    <div class='main-controls explorer-size-property'>
      {spatialTargets.length === 1 ? (
        <Numeric
          slider
          key={spatialTargets[0].id}
          id='explorer-size'
          label='Size'
          value={spatialTargets[0].frame.size}
          sliderRange={{ min: 0.01, max: 4 }}
          logarithmic
          min={Number.MIN_VALUE}
          begin={() => beginPropertyGesture('source-size', 'Size')}
          end={endUnlessHeld('explorer-size')}
          change={(value) =>
            edit(
              [
                {
                  kind: 'patch-spatial-transform',
                  target: spatialTargets[0].id,
                  patch: { frame: { size: value } },
                },
              ],
              false,
              `source-size:${targetIdentity([spatialTargets[0].id])}`,
            )
          }
        />
      ) : (
        <Numeric
          slider
          id='explorer-size'
          label={`Size · ${spatialTargets.length} sources`}
          {...shared(spatialTargets.map(({ frame }) => frame.size))}
          sliderRange={{ min: 0.01, max: 4 }}
          logarithmic
          min={Number.MIN_VALUE}
          begin={() => beginPropertyGesture('source-size', 'Size')}
          end={endUnlessHeld('explorer-size')}
          change={(value) =>
            edit(
              spatialTargets.map(({ id }) => ({
                kind: 'patch-spatial-transform' as const,
                target: id,
                patch: { frame: { size: value } },
              })),
              false,
              `source-size:${targetIdentity(spatialTargets.map(({ id }) => id))}`,
            )
          }
        />
      )}
    </div>
  ) : null;
  const rotationEditor = canTransform ? (
    <div class='main-controls explorer-size-property'>
      <Numeric
        slider
        id='explorer-rotation'
        label='Rotation (degrees)'
        {...shared(spatialTargets.map(({ frame }) => degrees(frame.rotation)))}
        sliderRange={{ min: -180, max: 180 }}
        begin={() => beginPropertyGesture('source-rotation', 'Rotation')}
        end={endUnlessHeld('explorer-rotation')}
        change={(value) =>
          edit(
            spatialTargets.map(({ id }) => ({
              kind: 'patch-spatial-transform' as const,
              target: id,
              patch: { frame: { rotation: (value * Math.PI) / 180 } },
            })),
            false,
            `source-rotation:${targetIdentity(spatialTargets.map(({ id }) => id))}`,
          )
        }
      />
    </div>
  ) : null;
  return (
    <section class='explorer-sources' aria-label='Sources'>
      <fieldset
        class='explorer-source-controls'
        disabled={replacementPending}
        onPointerDownCapture={(event) => {
          const target = event.target as HTMLInputElement;
          // A slider has no id of its own: its row's number box has.
          const owner = target.id || target.closest?.('.mc-number')?.querySelector('input[type=number]')?.id;
          if (
            owner === 'explorer-strength' ||
            owner === 'explorer-offset' ||
            owner === 'explorer-size' ||
            owner === 'explorer-rotation' ||
            owner === 'explorer-softness' ||
            owner === 'explorer-aspect' ||
            owner === 'explorer-group-blend' ||
            owner === 'explorer-group-level' ||
            owner === 'explorer-group-strength' ||
            owner === 'explorer-group-offset'
          ) {
            propertyPointer.current = true;
          } else if (target.type === 'range' && selectedNode) {
            // Family editor sliders: one drag is one Undo step, apart from a value typed before it.
            propertyPointer.current = true;
            endPropertyGesture();
            familyGesture(selectedNode.id).beginGesture();
          }
        }}
        onPointerUpCapture={() => {
          if (propertyPointer.current) {
            propertyPointer.current = false;
            endPropertyGesture();
          }
        }}
        onPointerCancelCapture={() => {
          if (propertyPointer.current) {
            propertyPointer.current = false;
            endPropertyGesture();
          }
        }}
      >
        <div class='explorer-object-actions' aria-label='Source structure'>
          <details
            ref={addMenu}
            class='explorer-object-add-disclosure'
            onToggle={(event) => setAddOpen(event.currentTarget.open)}
            onKeyDown={(event) => {
              if (event.currentTarget.open && event.key === 'Escape') {
                event.preventDefault();
                event.stopPropagation();
                closeAdd();
              }
            }}
          >
            <summary
              class='explorer-object-add'
              role='button'
              aria-label='Add objects'
              aria-controls={addMenuId}
              aria-expanded={addOpen}
              aria-disabled={!canAddStructure}
              onClick={(event) => {
                if (!canAddStructure) {
                  event.preventDefault();
                }
              }}
            >
              + Add ▾
            </summary>
            <div id={addMenuId} class='explorer-object-add-menu' role='group' aria-label='Add object types'>
              {addFamilies.map(({ name, glyph, choices }) => (
                <div key={name} class='explorer-object-add-family' role='group' aria-label={name}>
                  <strong>{name}</strong>
                  {choices.map(([type, label]) => {
                    const available = canAddType(type);
                    return (
                      <button
                        type='button'
                        key={type}
                        aria-pressed={addType === type && controller.placement.value === type}
                        aria-label={label}
                        data-glyph={glyph}
                        disabled={!available}
                        title={!available ? `Not here: ${controller.addRefusal(type)}` : undefined}
                        onClick={() => {
                          setAddType(type);
                          controller.placement.value = type;
                          closeAdd();
                        }}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>
              ))}
              <div class='explorer-object-add-family' role='group' aria-label='Groups'>
                <strong>Groups</strong>
                <button
                  type='button'
                  disabled={!canAddGroup}
                  onClick={() => {
                    runStructural(() => controller.addGroup());
                    closeAdd();
                  }}
                >
                  Add group
                </button>
                <button
                  type='button'
                  disabled={!canAddShapeGroup}
                  title={!canAddShapeGroup ? 'Shape groups go in a shape group' : undefined}
                  onClick={() => {
                    runStructural(() => controller.addGroup('world'));
                    closeAdd();
                  }}
                >
                  Add shape group
                </button>
                <button
                  type='button'
                  disabled={!canAddFlowGroup}
                  onClick={() => {
                    runStructural(() => controller.addFlowGroup());
                    closeAdd();
                  }}
                >
                  Add Flow group
                </button>
              </div>
              <div class='explorer-object-add-family' role='group' aria-label='Props'>
                <strong>Props</strong>
                {decorKinds.map(({ id, name }) => (
                  <button
                    key={id}
                    type='button'
                    disabled={!canAddStructure}
                    onClick={() => {
                      controller.placement.value = { prop: id };
                      closeAdd();
                    }}
                  >
                    {name}
                  </button>
                ))}
              </div>
              <div class='explorer-object-add-footer'>
                <p>Choose a type, then click the stage to place it. Press Esc to cancel.</p>
                <button
                  type='button'
                  disabled={!canAddType(addType)}
                  title={`Place ${addTypes.find(([type]) => type === addType)?.[1]} at the centre`}
                  onClick={() => {
                    runStructural(() => controller.addSource(addType));
                    closeAdd();
                  }}
                >
                  Add source at centre
                </button>
              </div>
            </div>
          </details>
          <span>{nodes.length + (props?.length ?? 0)} objects</span>
        </div>

        <ObjectTree root={root} disabled={replacementPending} enterInspector={enterInspector} />
        <div class='explorer-object-tree-footer'>
          <span>Shift-click selects several.</span>
          <button
            type='button'
            disabled={leaves.length === 0}
            onClick={() =>
              controller.setWorkspace({
                ...workspace,
                selection: allSelected ? [] : leaves.map(({ id }) => id),
              })
            }
          >
            {allSelected ? 'Clear selection' : 'Select all sources'}
          </button>
        </div>

        <div ref={inspector} class='explorer-object-inspector' role='group' aria-label='Object inspector'>
          <header class='explorer-object-heading' data-kind={inspected.kind}>
            <span class='explorer-object-glyph' aria-hidden='true'>
              {inspected.glyph}
            </span>
            <strong>{inspected.name}</strong>
            <small>{inspected.kind}</small>
            {setup && selectedNode && (
              <div class='main-controls explorer-object-setup'>
                {setup.emitters &&
                  setup.emitters.length > 1 &&
                  selectControl(
                    'Setup emitter',
                    setup.emitters.find(({ id }) => id === emitter)?.id ?? '',
                    (id) => setSetupEmitter({ grid: selectedNode.id, emitter: id }),
                    [
                      option('', 'Choose an emitter', 'Select an enabled emitter'),
                      ...setup.emitters.map(({ id, name }) => option(id, name)),
                    ],
                    replacementPending,
                  )}
                <SetupPicker
                  choices={setup.choices}
                  context={selectedNode.id}
                  applied={setup.applied}
                  otherEmitter={setup.otherEmitter}
                  disabled={replacementPending}
                  apply={(id, reset) => {
                    onIntent();
                    controller.handle({
                      kind: 'setup-preset',
                      id,
                      object: setup.object,
                      inspected: { selected: selectedNode.id, emitter },
                      reset,
                    });
                  }}
                />
              </div>
            )}
          </header>
          <details
            class='explorer-scene-inspector'
            open={sceneSelected}
            onToggle={(event) => {
              // Find opens enclosing disclosures before it focuses a scene control.
              if (event.currentTarget.open && !sceneSelected) {
                root.select?.(false);
              }
            }}
          >
            <summary hidden>Scene settings</summary>
            {sceneInspector}
          </details>
          {selectedProp && (
            <div role='group' class='explorer-prop-inspector' aria-label='Decorative prop'>
              <SourceName
                key={selectedProp.id}
                value={selectedProp.name}
                onRename={(name) =>
                  edit([{ kind: 'patch-decor-prop', propId: selectedProp.id, patch: { name } }])
                }
              />
              <Numeric
                label='Prop size'
                value={selectedProp.frame.size}
                valid={(value) => value > 0}
                change={(size) =>
                  void edit([
                    {
                      kind: 'patch-decor-prop',
                      propId: selectedProp.id,
                      patch: { frame: { size } },
                    },
                  ])
                }
              />
              <button
                type='button'
                onClick={() => void edit([{ kind: 'remove-decor-prop', propId: selectedProp.id }])}
              >
                Remove prop
              </button>
            </div>
          )}
          {selectedNode && (
            <SourceName
              key={selectedNode.id}
              value={selectedNode.name}
              onRename={(name) => edit([{ kind: 'rename-object', target: selectedNode.id, name }])}
            />
          )}
          {selectedNode &&
            selectControl(
              'Looks like',
              glass && 'applied' in glass && glass.applied
                ? 'wave-glass'
                : (selectedNode.appearance ?? 'auto'),
              (value) => {
                if (value === 'wave-glass') {
                  if (glass && 'grid' in glass) {
                    void edit([{ kind: 'apply-wave-glass', targets: [selectedNode.id, glass.grid.id] }]);
                  }
                  return;
                }
                if (value === 'field-index') {
                  void edit([{ kind: 'set-wave-material', target: selectedNode.id, material: null }]);
                  return;
                }
                const appearance = objectAppearances.find(({ id }) => id === value)?.id ?? null;
                void edit([{ kind: 'set-object-appearance', target: selectedNode.id, appearance }]);
              },
              [
                option('auto', 'Auto'),
                ...(glass
                  ? [
                      option(
                        'wave-glass',
                        'Glass material · n = 1.5',
                        'reason' in glass ? glass.reason : null,
                      ),
                    ]
                  : []),
                ...(selectedNode.waveMaterial === 'glass' ? [option('field-index', 'Use field index')] : []),
                ...objectAppearances.map(({ id, name }) => option(id, name)),
              ],
              replacementPending,
            )}
          {glass && 'reason' in glass && <small>{glass.reason}</small>}
          {selectedGroup && (
            <DrawerBlock title='Combine' name='object-scalar-combine'>
              <GroupRow
                key={selectedGroup.node.id}
                beginPropertyGesture={beginPropertyGesture}
                endPropertyGesture={endPropertyGesture}
                id={selectedGroup.node.id}
                aggregate={selectedGroup.aggregate}
                showSoftness={shapeInfluenceReads.has(selectedGroup.node.id)}
                edit={edit}
                endUnlessHeld={endUnlessHeld}
              />
            </DrawerBlock>
          )}
          {selectedAmplitudeGroup && (
            <DrawerBlock title='Combine' name='object-amplitude-combine'>
              <AmplitudeGroupRow
                key={selectedAmplitudeGroup.node.id}
                kind={selectedAmplitudeGroup.kind}
                disabled={!canAddStructure}
                refusal={(kind) =>
                  combineAmplitudeGroupRefusal(
                    controller.document.value,
                    selectedAmplitudeGroup.node.id,
                    kind,
                  )
                }
                pick={(kind) =>
                  runStructural(() => controller.combineAmplitudeGroup(selectedAmplitudeGroup.node.id, kind))
                }
              />
            </DrawerBlock>
          )}
          {selectedNode?.kind === 'group' && (
            <DrawerBlock title='Member motion' name='object-member-motion'>
              <MotionRow
                key={`member:${selectedNode.id}`}
                label='Member motion'
                bindings={[selectedNode.memberMotion]}
                inherited={[inherited.get(selectedNode.id)!]}
                massStrengths={selectedNode.children.map(motionStrength)}
                begin={() => beginPropertyGesture('selection-member-motion', 'Member motion')}
                end={() => endPropertyGesture()}
                change={([motion]) =>
                  edit(
                    [{ kind: 'patch-motion', targets: [selectedNode.id], patch: { memberMotion: motion } }],
                    false,
                    `member-motion:${selectedNode.id}`,
                  )
                }
              />
            </DrawerBlock>
          )}
          {canTransform && selectedScalarNodes.length === 0 && (
            <DrawerBlock title='Transform' name='object-transform'>
              {sizeEditor}
              {rotationEditor}
            </DrawerBlock>
          )}
          {selectedNode?.kind === 'vector-field' && (
            <DrawerBlock title='Velocity' name='object-flow'>
              <FlowFieldEditor
                key={selectedNode.id}
                {...familyGesture(selectedNode.id)}
                selected={{ target: selectedNode.id, producer: selectedNode.producer }}
                onEdit={(operation) => edit([operation], false, `family:${selectedNode.id}`)}
              />
            </DrawerBlock>
          )}
          {selectedNode?.kind === 'complex-field' && (
            <DrawerBlock title='Field' name='object-complex'>
              <ComplexFieldEditor
                key={selectedNode.id}
                {...familyGesture(selectedNode.id)}
                selected={{
                  target: selectedNode.id,
                  producer: selectedNode.producer,
                  frameRotation: selectedNode.frame.rotation,
                }}
                units={emitterUnits(controller.acceptedView.document.root, selectedNode.id)}
                onEdit={(operation) => edit([operation].flat(), false, `family:${selectedNode.id}`)}
              />
            </DrawerBlock>
          )}
          {inspectedGrid && (
            <>
              <GridPanel
                key={inspectedGrid.id}
                grid={inspectedGrid}
                root={controller.acceptedView.document.root}
                nodes={nodes}
                status={gridStatus}
                sizeRefusal={
                  controller.gridSizeRefusal.value?.gridId === inspectedGrid.id
                    ? controller.gridSizeRefusal.value
                    : undefined
                }
                onEdit={(operation) => edit([operation], false, `family:${inspectedGrid.id}`)}
                onRestart={() => controller.restartGrid(inspectedGrid.id)}
                recordPlate={{
                  arm: (target) => controller.armRecordPlate(target),
                  cancel: () => {
                    controller.cancelRecordPlate();
                  },
                  armed: controller.recordPlateArmed.value?.grid === inspectedGrid.id,
                  pending: controller.recordPlateProgress.value?.pending ?? false,
                  message:
                    controller.recordPlateProgress.value?.grid === inspectedGrid.id
                      ? controller.recordPlateProgress.value.message
                      : undefined,
                }}
              />
              <DrawerBlock title='Outputs' name='object-grid-outputs'>
                <div class='mc-buttons explorer-grid-outputs'>
                  {gridSolverRows[inspectedGrid.grid.solver].outputs.map(({ selection, label }) => {
                    const output = { ...selection, object: inspectedGrid.id };
                    const key = fieldRefKey(output);
                    return (
                      <button
                        key={key}
                        type='button'
                        disabled={gridStatus === 'Off'}
                        aria-pressed={shownOutputs.every((shown) => shown === key)}
                        onClick={() => {
                          onIntent();
                          controller.handle({ kind: 'select-output', views: targetViews, output });
                        }}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>
              </DrawerBlock>
            </>
          )}
          {selectedScalarNodes.length > 0 && (
            <DrawerBlock title={scalarTitle} name={scalarBlock}>
              <div class='main-controls explorer-scalar-editor'>
                {workspace.selection.length > 1 && (
                  <p aria-label='Selected scalar source summary'>
                    {selectedScalarNodes.length} scalar sources selected. Shape changes apply to the{' '}
                    {selectedInfluences.length} influence sources.
                  </p>
                )}
                {sizeEditor}
                {selectedInfluences.length > 0 && (
                  <label>
                    Shape function
                    <select
                      value={
                        selectedInfluences.every(
                          ({ producer }) =>
                            producer.formula === selectedInfluences[0].producer.formula &&
                            (producer.formula !== 'custom' ||
                              producer.code === selectedInfluences[0].producer.code),
                        )
                          ? selectedInfluences[0].producer.formula
                          : ''
                      }
                      onChange={(event) => {
                        const formula = event.currentTarget.value;
                        const custom = formula === 'custom';
                        const targets = selectedInfluences.map((node) => node.id);
                        if (custom) {
                          if (selectedInfluences.length > 1 && !sharedInfluenceCode) {
                            return;
                          }
                          const source = selectedInfluences[0];
                          const activatedCode = controller.activatedCustomCode.value.get(source.id);
                          const code =
                            selectedInfluences.length > 1
                              ? source.producer.code
                              : activatedCode === source.producer.code
                                ? activatedCode
                                : (sourceFormulas.find((item) => item.id === source.producer.formula)
                                    ?.expression ?? sourceFormulas[0].expression);
                          void edit(
                            [
                              {
                                kind: 'patch-scalar-influence',
                                targets,
                                patch: { formula, customCode: code },
                              },
                            ],
                            true,
                            `custom:${targetIdentity(targets)}`,
                          );
                        } else {
                          void edit(
                            [{ kind: 'patch-scalar-influence', targets, patch: { formula } }],
                            false,
                            `shape:${targetIdentity(targets)}`,
                          );
                        }
                      }}
                    >
                      <option value='' disabled>
                        Multiple values
                      </option>
                      {sourceFormulas.map((formula) => (
                        <option key={formula.id} value={formula.id}>
                          {formula.name}
                        </option>
                      ))}
                      <option value='custom' disabled={selectedInfluences.length > 1 && !sharedInfluenceCode}>
                        Custom JavaScript
                        {selectedInfluences.length > 1 && !sharedInfluenceCode
                          ? ' (select sources with matching code)'
                          : ''}
                      </option>
                    </select>
                  </label>
                )}
                {selectedCustomSources.length > 0 && (
                  <CustomSourceEditor
                    key={customSourceIdentity}
                    sourceId={customSourceIdentity}
                    acceptedCode={selectedCustomSources[0].producer.code}
                    imported={importedSource}
                    activationRequired={selectedCustomSources.some(
                      ({ id }) =>
                        controller.activatedCustomCode.value.get(id) !==
                        selectedCustomSources[0].producer.code,
                    )}
                    onCodeEdit={(code) => {
                      void edit(
                        [
                          {
                            kind: 'patch-scalar-influence',
                            targets: selectedCustomSources.map(({ id }) => id),
                            patch: { customCode: code },
                          },
                        ],
                        true,
                        `custom:${customSourceIdentity}`,
                      );
                    }}
                    onActivate={(code) => {
                      void edit(
                        [
                          {
                            kind: 'patch-scalar-influence',
                            targets: selectedCustomSources.map(({ id }) => id),
                            patch: { customCode: code },
                          },
                        ],
                        true,
                        `custom:${customSourceIdentity}`,
                      );
                    }}
                  />
                )}
                {selectedShapes.length > 0 && (
                  <Numeric
                    slider
                    id='explorer-aspect'
                    label='Aspect'
                    {...shared(selectedShapes.map(({ producer }) => producer.aspect))}
                    sliderRange={{ min: 0.25, max: 4 }}
                    logarithmic
                    min={Number.MIN_VALUE}
                    begin={() => beginPropertyGesture('source-aspect', 'Shape')}
                    end={endUnlessHeld('explorer-aspect')}
                    change={(aspect) =>
                      edit(
                        selectedShapes.map(({ id, producer }) => ({
                          kind: 'replace-scalar-producer' as const,
                          target: id,
                          producer: {
                            kind: 'shape' as const,
                            shape: producer.shape,
                            aspect,
                            ...(producer.softness === undefined ? {} : { softness: producer.softness }),
                          },
                        })),
                        false,
                        `source-aspect:${targetIdentity(selectedShapes.map(({ id }) => id))}`,
                      )
                    }
                  />
                )}
                {selectedInfluenceShapes.length > 0 && (
                  <Numeric
                    slider
                    id='explorer-shape-softness'
                    label='Softness'
                    {...shared(
                      selectedInfluenceShapes.map(
                        ({ producer }) => producer.softness ?? defaultShapeSoftness,
                      ),
                    )}
                    unit='world'
                    min={Number.MIN_VALUE}
                    sliderRange={{ min: 0.001, max: 0.1 }}
                    logarithmic
                    begin={() => beginPropertyGesture('shape-softness', 'Softness')}
                    end={endUnlessHeld('explorer-shape-softness')}
                    change={(softness) =>
                      edit(
                        selectedInfluenceShapes.map(({ id, producer }) => ({
                          kind: 'replace-scalar-producer' as const,
                          target: id,
                          producer: {
                            ...producer,
                            softness,
                          },
                        })),
                        false,
                        `shape-softness:${targetIdentity(selectedInfluenceShapes.map(({ id }) => id))}`,
                      )
                    }
                  />
                )}
                {sharedScalarValues &&
                  (['gain', 'offset'] as const).map((property) => {
                    const targets = selectedScalarNodes.map((node) => node.id);
                    const values = scalarValueTargets.map((node) => node[property]);
                    const strength = property === 'gain';
                    const label = strength ? 'Strength' : 'Offset';
                    const id = strength ? 'explorer-strength' : 'explorer-offset';
                    const gestureLabel = strength ? 'source-strength' : 'source-offset';
                    // A shape's Offset grows its outline by world units, so it reads at shape scale.
                    const worldOffset = !strength && scalarValueUnits === 'world';
                    const typicalMin = strength ? -3 : worldOffset ? -0.1 : -1;
                    const typicalMax = strength ? 3 : worldOffset ? 0.1 : 1;
                    const change = (value: number) => {
                      const patch = { [property]: value };
                      return edit(
                        [
                          { kind: 'patch-scalar-values', targets, patch },
                          ...scalarValueTargets
                            .filter(({ group }) => group)
                            .map(({ id: target }) => ({
                              kind: 'patch-scalar-aggregate' as const,
                              target,
                              patch,
                            })),
                        ],
                        false,
                        `${gestureLabel}:${targetIdentity(scalarValueTargets.map((target) => target.id))}`,
                      );
                    };
                    return (
                      <Numeric
                        slider
                        key={property}
                        id={id}
                        label={label}
                        {...shared(values)}
                        unit={worldOffset ? 'world' : undefined}
                        sliderRange={{ min: typicalMin, max: typicalMax }}
                        begin={() => beginPropertyGesture(gestureLabel, label)}
                        end={endUnlessHeld(id)}
                        change={change}
                      />
                    );
                  })}
                {scalarAdvanced > 0 && (
                  <DrawerMore name={scalarBlock} count={scalarAdvanced}>
                    {rotationEditor}
                    {selectedInfluences.length > 0 && (
                      <Numeric
                        slider
                        id='explorer-softness'
                        label='Softness'
                        {...shared(selectedInfluences.map(({ producer }) => producer.softness))}
                        sliderRange={{ min: 0.01, max: 1 }}
                        min={Number.MIN_VALUE}
                        begin={() => beginPropertyGesture('source-softness', 'Softness')}
                        end={endUnlessHeld('explorer-softness')}
                        change={(value) => {
                          const targets = selectedInfluences.map(({ id }) => id);
                          return edit(
                            [{ kind: 'patch-scalar-influence', targets, patch: { softness: value } }],
                            false,
                            `source-softness:${targetIdentity(targets)}`,
                          );
                        }}
                      />
                    )}
                  </DrawerMore>
                )}
                <SourceColor
                  colors={selectedScalarNodes.map(sourceColorHex)}
                  begin={() => beginPropertyGesture('source-color', 'Color')}
                  end={() => endPropertyGesture()}
                  change={(color) => {
                    const targets = selectedScalarNodes.map(({ id }) => id);
                    return edit(
                      [{ kind: 'patch-scalar-values', targets, patch: { color } }],
                      false,
                      `source-color:${targetIdentity(targets)}`,
                    );
                  }}
                />
              </div>
            </DrawerBlock>
          )}
          {canTransform && (
            <DrawerBlock title='Motion' name='object-motion'>
              <MotionRow
                key={targetIdentity(spatialTargets.map(({ id }) => id))}
                label='Motion'
                bindings={spatialTargets.map(({ motion }) => motion)}
                inherited={spatialTargets.map(({ id }) => inherited.get(id)!)}
                massStrengths={spatialTargets.map(motionStrength)}
                begin={() => beginPropertyGesture('source-motion', 'Motion')}
                end={() => endPropertyGesture()}
                change={(motions) =>
                  edit(
                    spatialTargets.map(({ id }, index) => ({
                      kind: 'patch-motion' as const,
                      targets: [id],
                      patch: { motion: motions[index] },
                    })),
                    false,
                    `source-motion:${targetIdentity(spatialTargets.map(({ id }) => id))}`,
                  )
                }
              />
              {orbitTarget && orbitSpeed && (
                <>
                  <div class='mc-buttons'>
                    {(['circular', 'escape'] as const).map((speed) => (
                      <button
                        key={speed}
                        type='button'
                        disabled={replacementPending || 'reason' in orbitSpeed}
                        onClick={() => {
                          onIntent();
                          controller.applyGravityOrbitSpeed(orbitTarget, speed);
                        }}
                      >
                        {speed === 'circular' ? 'Orbit speed' : 'Escape speed'}
                      </button>
                    ))}
                  </div>
                  <small class='mc-hint'>
                    {'reason' in orbitSpeed
                      ? orbitSpeed.reason
                      : `Uses the starting positions relative to ${orbitSpeed.center}.`}
                  </small>
                </>
              )}
            </DrawerBlock>
          )}
          {selectedObjects.length > 0 && (
            <DrawerBlock title='Actions' name='object-actions'>
              <div class='mc-buttons'>
                <button
                  type='button'
                  disabled={!controller.canDuplicateSelection()}
                  onClick={() => runStructural(() => controller.duplicateSelection())}
                >
                  Duplicate selected
                </button>
                <button
                  type='button'
                  disabled={!removableSelection}
                  onClick={() => runStructural(() => controller.removeSelection())}
                >
                  Remove selected
                </button>
              </div>
            </DrawerBlock>
          )}
        </div>
      </fieldset>
    </section>
  );
}
