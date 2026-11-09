import { useEffect, useRef, useState } from 'preact/hooks';

import { sourceColorHex } from '../colors';
import {
  resolveCompositionMotion,
  type CompositionMotion,
  type ResolvedCompositionMotion,
} from '../composition';
import { defaultMotionSettings, sourceFormulas, type CombineMethod } from '../field';
import { shapeKinds, shapeNames, type BlendProfile } from '../fields/shape-field';
import {
  scalarCombineMethods,
  usesBlend,
  type FieldGroupDefinition,
  type FieldObjectDefinition,
  type ScalarFieldObject,
} from '../model/field-document';
import { combineAmplitudeGroupRefusal, type FieldEditOperation } from '../model/field-edits';
import { formatSampleValue } from '../visuals';
import { CustomSourceEditor } from './custom-source-editor';
import { ComplexFieldEditor, FlowFieldEditor } from './field-family-editors';
import { GainProperty, gainRange } from './gain-property';
import { GridPanel } from './grid-panel';
import type { MainController } from './main-controller';
import { MotionControls } from './motion-panel';
import { SourceName } from './source-name';

type ScalarInfluenceField = ScalarFieldObject & {
  producer: Extract<ScalarFieldObject['producer'], { kind: 'influence' }>;
};
type ScalarShapeField = ScalarFieldObject & {
  producer: Extract<ScalarFieldObject['producer'], { shape: 'box' | 'capsule' }>;
};

/** The source types' names as the Add menu shows them; the marker key reads these too. */
export const addTypes = [
  ['blob', 'Charge'],
  ['sink', 'Sink'],
  ['vortex', 'Vortex'],
  ['wall', 'Wall'],
  ['noiseBlob', 'Noise blob'],
  ['wire', 'Wire'],
  ['dipole', 'Dipole'],
  ['well', 'Mass well'],
  ...shapeKinds.map((shape) => [shape, shapeNames[shape]] as const),
] as const;
export const combineNames: Record<CombineMethod, string> = {
  sum: 'Sum',
  mean: 'Mean',
  max: 'Max',
  min: 'Min',
  product: 'Product',
  rss: 'RSS',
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

/**
 * A row of motion controls for objects' own motion or a group's member motion. A binding that names a mode without
 * settings shows (and on a settings edit stores) the settings it inherits; Inherit stores neither mode nor settings of
 * its own.
 */
function MotionRow({
  label,
  bindings,
  inherited,
  begin,
  end,
  change,
}: {
  label: string;
  bindings: readonly CompositionMotion[];
  inherited: readonly ResolvedCompositionMotion[];
  begin: () => void;
  end: () => void;
  /** One binding per target, in `bindings` order. */
  change: (motions: readonly CompositionMotion[]) => void;
}) {
  const shown = bindings.map((binding, index): CompositionMotion =>
    binding.mode === 'inherit'
      ? { mode: 'inherit' }
      : { ...binding, settings: binding.settings ?? inherited[index].settings },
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
              ? bindings.map(({ settings }) =>
                  motion.mode === 'inherit' || !settings
                    ? { mode: motion.mode }
                    : { mode: motion.mode, settings },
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

function SelectedScalarGainProperty({
  id,
  label,
  values,
  typicalMin,
  typicalMax,
  minValue,
  begin,
  end,
  change,
}: {
  id: string;
  label: string;
  values: readonly number[];
  typicalMin: number;
  typicalMax: number;
  minValue?: number;
  begin: () => void;
  end: () => void;
  change: (value: number) => void;
}) {
  const commonValue = values.length > 0 && values.every((value) => value === values[0]);
  const value = values[0] ?? 0;
  const range = values.reduce(
    (result, item) => gainRange(item, { min: typicalMin, max: typicalMax }, result),
    { min: typicalMin, max: typicalMax },
  );
  const update = (raw: string) => {
    const next = Number(raw);
    if (raw.trim() !== '' && Number.isFinite(next) && (minValue === undefined || next >= minValue)) {
      begin();
      change(next);
    }
  };

  return (
    <div class='explorer-selected-scalar-property'>
      <label>
        {label}
        <output id={`${id}-value`}>{commonValue ? formatSampleValue(value) : 'Mixed values'}</output>
        <input
          id={id}
          type='number'
          step='any'
          min={range.min}
          max={range.max}
          value={commonValue ? value : ''}
          placeholder={commonValue ? undefined : 'Mixed'}
          onFocus={begin}
          onInput={(event) => update(event.currentTarget.value)}
          onBlur={end}
        />
      </label>
      {commonValue && (
        <input
          type='range'
          aria-label={`${label} slider`}
          step='any'
          min={range.min}
          max={range.max}
          value={value}
          onFocus={begin}
          onPointerDown={begin}
          onInput={(event) => update(event.currentTarget.value)}
          onPointerUp={end}
          onPointerCancel={end}
          onBlur={end}
          onChange={end}
        />
      )}
    </div>
  );
}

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
  controller,
  id,
  aggregate,
  edit,
  endUnlessHeld,
}: {
  controller: MainController;
  id: string;
  aggregate: ScalarAggregate;
  edit: (...args: Parameters<MainController['edit']>) => Promise<void>;
  endUnlessHeld: (input: string) => () => void;
}) {
  const patch = (
    key: string,
    value: Extract<FieldEditOperation, { kind: 'patch-scalar-aggregate' }>['patch'],
  ) => edit([{ kind: 'patch-scalar-aggregate', target: id, patch: value }], false, `${key}:${id}`);
  /** A pick is one Undo step under the control's name. */
  const pick = (key: string, label: string, value: Parameters<typeof patch>[1]) => {
    controller.beginPropertyGesture(key, label);
    void patch(key, value);
    controller.endPropertyGesture();
  };
  // A Max or Min without a blend is hard, which shows as width 0 until the first edit.
  const blended = usesBlend(aggregate.method) !== 'never',
    blend = aggregate.blend ?? (blended ? { width: 0, profile: 'cubic' as const } : undefined),
    world = aggregate.units === 'world' ? aggregate.units : undefined;
  return (
    <div class='explorer-scalar-editor' role='group' aria-label='Group'>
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
            <option key={method} value={method}>
              {combineNames[method]}
            </option>
          ))}
        </select>
      </label>
      {blend && (
        <>
          <GainProperty
            id='explorer-group-blend'
            label='Blend width'
            value={blend.width}
            unit={aggregate.units}
            typicalMin={0}
            typicalMax={world ? 0.1 : 1}
            begin={() => controller.beginPropertyGesture('group-blend', 'Blend')}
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
        <GainProperty
          id='explorer-group-level'
          label='Level'
          value={aggregate.level}
          unit={aggregate.units}
          typicalMin={0.05}
          typicalMax={3}
          begin={() => controller.beginPropertyGesture('group-level', 'Level')}
          end={endUnlessHeld('explorer-group-level')}
          change={(level) => {
            if (level > 0) {
              void patch('group-level', { level });
            }
          }}
        />
      )}
      <GainProperty
        id='explorer-group-strength'
        label='Group strength'
        value={aggregate.gain}
        typicalMin={-3}
        typicalMax={3}
        begin={() => controller.beginPropertyGesture('group-strength', 'Strength')}
        end={endUnlessHeld('explorer-group-strength')}
        change={(gain) => void patch('group-strength', { gain })}
      />
      <GainProperty
        id='explorer-group-offset'
        label='Group offset'
        value={aggregate.offset}
        unit={world}
        typicalMin={world ? -0.1 : -1}
        typicalMax={world ? 0.1 : 1}
        begin={() => controller.beginPropertyGesture('group-offset', 'Offset')}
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
    <div class='explorer-scalar-editor' role='group' aria-label='Group'>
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

export function Sources({
  controller,
  nodes,
  replacementPending,
  onIntent,
}: {
  controller: MainController;
  nodes: readonly FieldObjectDefinition[];
  replacementPending: boolean;
  onIntent: () => void;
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
  const selectedIds = new Set(workspace.selection);
  const spatialTargets = selectedObjects.filter((node) => {
    if (
      node.id === acceptedWorkspace.experiments[acceptedWorkspace.experiments.active] ||
      node.id === controller.acceptedView.document.root.id
    ) {
      return false;
    }
    let parent = parentById.get(node.id);
    while (parent) {
      if (selectedIds.has(parent)) {
        return false;
      }
      parent = parentById.get(parent);
    }
    return true;
  });
  const selectedScalarNodes = selectedObjects.filter(
    (node): node is ScalarFieldObject => node.kind === 'field',
  );
  const selectedInfluences = selectedScalarNodes.filter(
    (node): node is ScalarInfluenceField => node.producer.kind === 'influence',
  );
  const selectedNode =
    workspace.selection.length === 1 ? nodes.find((node) => selected.has(node.id)) : undefined;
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
  const provenance = acceptedWorkspace.modes[acceptedWorkspace.experiments.active].provenance;
  const importedSource = provenance.kind === 'authored' && provenance.origin === 'imported';
  const selectionKey = workspace.selection.join('\u0000');
  const propertyPointer = useRef(false);
  /** Ends a row's gesture unless its slider is still held or its input still has focus. */
  const endUnlessHeld = (id: string) => () => {
    if (propertyPointer.current || document.activeElement?.id === id) {
      return;
    }
    controller.endPropertyGesture();
  };
  /** The family editors' value controls hold one gesture from focus to blur, as the Motion panel's do. */
  const familyGesture = (id: string) => ({
    beginGesture: () => controller.beginPropertyGesture(`family:${id}`, 'Edit source'),
    // A press on a slider that takes no focus blurs the box first; the held pointer keeps the drag's gesture open.
    endGesture: () => {
      if (!propertyPointer.current) {
        controller.endPropertyGesture();
      }
    },
  });
  const [addType, setAddType] = useState<string>('blob');
  const activeLiving = workspace.experiments.active === 'living';
  const canAddStructure = controller.available.value && activeLiving;
  // Shapes go into shape groups and influences into the others; the target is the selected group or the scene's.
  const canAddInfluence = canAddStructure && controller.canAddInto('dimensionless'),
    canAddShape = canAddStructure && controller.canAddInto('world'),
    addsShape = shapeKinds.some((shape) => shape === addType);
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
  const selectedShapes = selectedScalarNodes.filter(
    (node): node is ScalarShapeField => node.producer.kind === 'shape' && node.producer.shape !== 'circle',
  );
  const selectedSet = new Set(workspace.selection);
  const designatedAggregate = workspace.experiments.scalarAggregate;
  const containsDesignatedAggregate = (node: FieldObjectDefinition): boolean =>
    node.id === designatedAggregate ||
    (node.kind === 'group' && node.children.some(containsDesignatedAggregate));
  const removableSelection =
    controller.available.value &&
    activeLiving &&
    selectedObjects.length === workspace.selection.length &&
    selectedObjects.every((node) => {
      let parent = parentById.get(node.id);
      while (parent) {
        if (selectedSet.has(parent)) {
          return false;
        }
        parent = parentById.get(parent);
      }
      return !containsDesignatedAggregate(node);
    });
  useEffect(() => () => controller.endPropertyGesture(), [controller, selectionKey]);
  const select = (id: string, checked: boolean) =>
    controller.selectObject(id, { extend: true, selected: checked });
  const runStructural = (action: () => Promise<unknown>) => {
    onIntent();
    void action().catch((error: unknown) => {
      controller.error.value = error instanceof Error ? error.message : String(error);
    });
  };

  return (
    <section class='explorer-panel explorer-sources' aria-label='Sources'>
      <h2>Sources</h2>
      <fieldset
        class='explorer-source-controls'
        disabled={replacementPending}
        onPointerDownCapture={(event) => {
          const target = event.target as HTMLInputElement;
          if (
            target.id === 'explorer-strength' ||
            target.id === 'explorer-offset' ||
            target.id === 'explorer-size' ||
            target.id === 'explorer-rotation' ||
            target.id === 'explorer-softness' ||
            target.id === 'explorer-aspect' ||
            target.id === 'explorer-group-blend' ||
            target.id === 'explorer-group-level' ||
            target.id === 'explorer-group-strength' ||
            target.id === 'explorer-group-offset'
          ) {
            propertyPointer.current = true;
          } else if (target.classList?.contains('ffe-range') && selectedNode) {
            // Family editor sliders: one drag is one Undo step, apart from a value typed before it.
            propertyPointer.current = true;
            controller.endPropertyGesture();
            familyGesture(selectedNode.id).beginGesture();
          }
        }}
        onPointerUpCapture={() => {
          if (propertyPointer.current) {
            propertyPointer.current = false;
            controller.endPropertyGesture();
          }
        }}
        onPointerCancelCapture={() => {
          if (propertyPointer.current) {
            propertyPointer.current = false;
            controller.endPropertyGesture();
          }
        }}
      >
        <div class='explorer-structure-controls' aria-label='Source structure'>
          <button
            type='button'
            disabled={addsShape ? !canAddShape : !canAddInfluence}
            onClick={() => runStructural(() => controller.addSource(addType))}
          >
            Add source
          </button>
          <div class='explorer-add-type' role='group' aria-label='Type of new source'>
            {addTypes.map(([type, label]) => {
              const shape = shapeKinds.some((kind) => kind === type);
              return (
                <button
                  type='button'
                  key={type}
                  aria-pressed={addType === type}
                  disabled={canAddStructure && (shape ? !canAddShape : !canAddInfluence)}
                  title={
                    !canAddStructure
                      ? undefined
                      : shape && !canAddShape
                        ? 'Shapes go in a shape group'
                        : !shape && !canAddInfluence
                          ? 'Shape groups take shapes'
                          : undefined
                  }
                  onClick={() => setAddType(type)}
                >
                  {label}
                </button>
              );
            })}
          </div>
          <button
            type='button'
            disabled={!canAddInfluence}
            onClick={() => runStructural(() => controller.addGroup())}
          >
            Add group
          </button>
          <button
            type='button'
            disabled={!canAddShape}
            title={canAddStructure && !canAddShape ? 'Shape groups go in a shape group' : undefined}
            onClick={() => runStructural(() => controller.addGroup('world'))}
          >
            Add shape group
          </button>
          <button
            type='button'
            disabled={!removableSelection}
            onClick={() => runStructural(() => controller.removeSelection())}
          >
            Remove selected
          </button>
        </div>
        <label>
          <input
            type='checkbox'
            checked={leaves.length > 0 && leaves.every((node) => selected.has(node.id))}
            ref={(input) => {
              if (input) {
                input.indeterminate = selected.size > 0 && !leaves.every((node) => selected.has(node.id));
              }
            }}
            onChange={(event) =>
              controller.setWorkspace({
                ...workspace,
                selection: event.currentTarget.checked ? leaves.map((node) => node.id) : [],
              })
            }
          />
          All sources
        </label>
        <div class='explorer-source-list'>
          {nodes.map((node) => (
            <div class='explorer-source-row' key={node.id}>
              <label>
                <input
                  type='checkbox'
                  checked={selected.has(node.id)}
                  onChange={(event) => select(node.id, event.currentTarget.checked)}
                />
                {node.name}
              </label>
              <label title='Enable source'>
                <input
                  type='checkbox'
                  aria-label={`Enable ${node.name}`}
                  checked={node.enabled}
                  onChange={(event) =>
                    edit([{ kind: 'set-enabled', targets: [node.id], enabled: event.currentTarget.checked }])
                  }
                />
              </label>
            </div>
          ))}
        </div>
        {selectedNode && (
          <SourceName
            key={selectedNode.id}
            value={selectedNode.name}
            onRename={(name) => edit([{ kind: 'rename-object', target: selectedNode.id, name }])}
          />
        )}
        {selectedGroup && (
          <GroupRow
            key={selectedGroup.node.id}
            controller={controller}
            id={selectedGroup.node.id}
            aggregate={selectedGroup.aggregate}
            edit={edit}
            endUnlessHeld={endUnlessHeld}
          />
        )}
        {selectedAmplitudeGroup && (
          <AmplitudeGroupRow
            key={selectedAmplitudeGroup.node.id}
            kind={selectedAmplitudeGroup.kind}
            disabled={!canAddStructure}
            refusal={(kind) =>
              combineAmplitudeGroupRefusal(controller.document.value, selectedAmplitudeGroup.node.id, kind)
            }
            pick={(kind) =>
              runStructural(() => controller.combineAmplitudeGroup(selectedAmplitudeGroup.node.id, kind))
            }
          />
        )}
        {selectedNode?.kind === 'group' && (
          <MotionRow
            key={`member:${selectedNode.id}`}
            label='Member motion'
            bindings={[selectedNode.memberMotion]}
            inherited={[inherited.get(selectedNode.id)!]}
            begin={() => controller.beginPropertyGesture('selection-member-motion', 'Member motion')}
            end={() => controller.endPropertyGesture()}
            change={([motion]) =>
              edit(
                [{ kind: 'patch-motion', targets: [selectedNode.id], patch: { memberMotion: motion } }],
                false,
                `member-motion:${selectedNode.id}`,
              )
            }
          />
        )}
        {spatialTargets.length > 0 && spatialTargets.every((node) => node.kind !== 'grid') && (
          <div class='explorer-size-property'>
            {spatialTargets.length === 1 ? (
              <GainProperty
                key={spatialTargets[0].id}
                id='explorer-size'
                label='Size'
                value={spatialTargets[0].frame.size}
                typicalMin={Number.MIN_VALUE}
                typicalMax={4}
                begin={() => controller.beginPropertyGesture('source-size', 'Size')}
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
              <SelectedScalarGainProperty
                id='explorer-size'
                label={`Size · ${spatialTargets.length} sources`}
                values={spatialTargets.map(({ frame }) => frame.size)}
                typicalMin={Number.MIN_VALUE}
                typicalMax={4}
                minValue={Number.MIN_VALUE}
                begin={() => controller.beginPropertyGesture('source-size', 'Size')}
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
        )}
        {spatialTargets.length > 0 && spatialTargets.every((node) => node.kind !== 'grid') && (
          <div class='explorer-size-property'>
            <SelectedScalarGainProperty
              id='explorer-rotation'
              label='Rotation (degrees)'
              values={spatialTargets.map(({ frame }) => degrees(frame.rotation))}
              typicalMin={-180}
              typicalMax={180}
              begin={() => controller.beginPropertyGesture('source-rotation', 'Rotation')}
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
        )}
        {spatialTargets.length > 0 && spatialTargets.every((node) => node.kind !== 'grid') && (
          <MotionRow
            key={targetIdentity(spatialTargets.map(({ id }) => id))}
            label='Motion'
            bindings={spatialTargets.map(({ motion }) => motion)}
            inherited={spatialTargets.map(({ id }) => inherited.get(id)!)}
            begin={() => controller.beginPropertyGesture('source-motion', 'Motion')}
            end={() => controller.endPropertyGesture()}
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
        )}
        {selectedNode?.kind === 'vector-field' && (
          <FlowFieldEditor
            key={selectedNode.id}
            {...familyGesture(selectedNode.id)}
            selected={{ target: selectedNode.id, producer: selectedNode.producer }}
            onEdit={(operation) => edit([operation], false, `family:${selectedNode.id}`)}
          />
        )}
        {selectedNode?.kind === 'complex-field' && (
          <ComplexFieldEditor
            key={selectedNode.id}
            {...familyGesture(selectedNode.id)}
            selected={{ target: selectedNode.id, producer: selectedNode.producer }}
            onEdit={(operation) => edit([operation], false, `family:${selectedNode.id}`)}
          />
        )}
        {selectedNode?.kind === 'grid' && (
          <GridPanel
            key={selectedNode.id}
            grid={selectedNode}
            root={controller.acceptedView.document.root}
            nodes={nodes}
            onEdit={(operation) => edit([operation], false, `family:${selectedNode.id}`)}
            onRestart={() => controller.restartGrid(selectedNode.id)}
          />
        )}
        {selectedScalarNodes.length > 0 && (
          <div class='explorer-scalar-editor'>
            {workspace.selection.length > 1 && (
              <p aria-label='Selected scalar source summary'>
                {selectedScalarNodes.length} scalar sources selected. Shape changes apply to the{' '}
                {selectedInfluences.length} influence sources.
              </p>
            )}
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
                    controller.activatedCustomCode.value.get(id) !== selectedCustomSources[0].producer.code,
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
              <SelectedScalarGainProperty
                id='explorer-aspect'
                label='Aspect'
                values={selectedShapes.map(({ producer }) => producer.aspect)}
                typicalMin={0.25}
                typicalMax={4}
                minValue={Number.MIN_VALUE}
                begin={() => controller.beginPropertyGesture('source-aspect', 'Shape')}
                end={endUnlessHeld('explorer-aspect')}
                change={(aspect) =>
                  edit(
                    selectedShapes.map(({ id, producer }) => ({
                      kind: 'replace-scalar-producer' as const,
                      target: id,
                      producer: { kind: 'shape' as const, shape: producer.shape, aspect },
                    })),
                    false,
                    `source-aspect:${targetIdentity(selectedShapes.map(({ id }) => id))}`,
                  )
                }
              />
            )}
            {(['gain', 'offset'] as const).map((property) => {
              const targets = selectedScalarNodes.map((node) => node.id);
              const values = selectedScalarNodes.map((node) => node[property]);
              const strength = property === 'gain';
              const label = strength ? 'Strength' : 'Offset';
              const id = strength ? 'explorer-strength' : 'explorer-offset';
              const gestureLabel = strength ? 'source-strength' : 'source-offset';
              // A shape's Offset grows its outline by world units, so it reads at shape scale.
              const worldOffset =
                !strength && selectedScalarNodes.every((node) => node.producer.kind === 'shape');
              const typicalMin = strength ? -3 : worldOffset ? -0.1 : -1;
              const typicalMax = strength ? 3 : worldOffset ? 0.1 : 1;
              const begin = () => controller.beginPropertyGesture(gestureLabel, label);
              const end = endUnlessHeld(id);
              const change = (value: number) =>
                edit(
                  [
                    {
                      kind: 'patch-scalar-values',
                      targets,
                      patch: strength ? { gain: value } : { offset: value },
                    },
                  ],
                  false,
                  `${gestureLabel}:${targetIdentity(targets)}`,
                );
              return selectedScalarNodes.length === 1 ? (
                <GainProperty
                  key={property}
                  id={id}
                  label={label}
                  value={values[0]}
                  unit={worldOffset ? 'world' : undefined}
                  typicalMin={typicalMin}
                  typicalMax={typicalMax}
                  begin={begin}
                  end={end}
                  change={change}
                />
              ) : (
                <SelectedScalarGainProperty
                  key={property}
                  id={id}
                  label={label}
                  values={values}
                  typicalMin={typicalMin}
                  typicalMax={typicalMax}
                  begin={begin}
                  end={end}
                  change={change}
                />
              );
            })}
            {selectedInfluences.length > 0 && (
              <SelectedScalarGainProperty
                id='explorer-softness'
                label='Softness'
                values={selectedInfluences.map(({ producer }) => producer.softness)}
                typicalMin={0.01}
                typicalMax={1}
                minValue={Number.MIN_VALUE}
                begin={() => controller.beginPropertyGesture('source-softness', 'Softness')}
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
            <SourceColor
              colors={selectedScalarNodes.map(sourceColorHex)}
              begin={() => controller.beginPropertyGesture('source-color', 'Color')}
              end={() => controller.endPropertyGesture()}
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
        )}
      </fieldset>
    </section>
  );
}
