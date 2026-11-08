import { useEffect, useRef, useState } from 'preact/hooks';

import { sourceColorHex } from '../colors';
import { sourceFormulas } from '../field';
import type { FieldObjectDefinition, ScalarFieldObject } from '../model/field-document';
import { formatSampleValue } from '../visuals';
import { CustomSourceEditor } from './custom-source-editor';
import { ComplexFieldEditor, FlowFieldEditor } from './field-family-editors';
import { GainProperty, gainRange } from './gain-property';
import { GridPanel } from './grid-panel';
import type { MainController } from './main-controller';
import { SourceName } from './source-name';

type ScalarInfluenceField = ScalarFieldObject & {
  producer: Extract<ScalarFieldObject['producer'], { kind: 'influence' }>;
};

const addTypes = [
  ['blob', 'Charge'],
  ['sink', 'Sink'],
  ['vortex', 'Vortex'],
  ['wall', 'Wall'],
  ['noiseBlob', 'Noise blob'],
  ['wire', 'Wire'],
  ['dipole', 'Dipole'],
] as const;

function targetIdentity(targets: readonly string[]) {
  return JSON.stringify(targets);
}

/** Shown without the float noise a trip through radians adds (30, not 29.999999999999996). */
function degrees(radians: number) {
  return Math.round(((radians * 180) / Math.PI) * 1e9) / 1e9;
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
  const [addType, setAddType] = useState('blob');
  const activeLiving = workspace.experiments.active === 'living';
  const canAddStructure = controller.available.value && activeLiving;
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
            target.id === 'explorer-softness'
          ) {
            propertyPointer.current = true;
          } else if (target.classList?.contains('ffe-range') && selectedNode) {
            // Family editor sliders: one drag is one Undo step.
            propertyPointer.current = true;
            controller.beginPropertyGesture(`family:${selectedNode.id}`, 'Edit source');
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
            disabled={!canAddStructure}
            onClick={() => runStructural(() => controller.addSource(addType))}
          >
            Add source
          </button>
          <div class='explorer-add-type' role='group' aria-label='Type of new source'>
            {addTypes.map(([formula, label]) => (
              <button
                type='button'
                key={formula}
                aria-pressed={addType === formula}
                onClick={() => setAddType(formula)}
              >
                {label}
              </button>
            ))}
          </div>
          <button
            type='button'
            disabled={!canAddStructure}
            onClick={() => runStructural(() => controller.addGroup())}
          >
            Add group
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
        {selectedNode?.kind === 'vector-field' && (
          <FlowFieldEditor
            key={selectedNode.id}
            selected={{ target: selectedNode.id, producer: selectedNode.producer }}
            onEdit={(operation) => edit([operation], false, `family:${selectedNode.id}`)}
          />
        )}
        {selectedNode?.kind === 'complex-field' && (
          <ComplexFieldEditor
            key={selectedNode.id}
            selected={{ target: selectedNode.id, producer: selectedNode.producer }}
            onEdit={(operation) => edit([operation], false, `family:${selectedNode.id}`)}
          />
        )}
        {selectedNode?.kind === 'grid' && (
          <GridPanel
            key={selectedNode.id}
            grid={selectedNode}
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
            {(['gain', 'offset'] as const).map((property) => {
              const targets = selectedScalarNodes.map((node) => node.id);
              const values = selectedScalarNodes.map((node) => node[property]);
              const strength = property === 'gain';
              const label = strength ? 'Strength' : 'Offset';
              const id = strength ? 'explorer-strength' : 'explorer-offset';
              const gestureLabel = strength ? 'source-strength' : 'source-offset';
              const typicalMin = strength ? -3 : -1;
              const typicalMax = strength ? 3 : 1;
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
