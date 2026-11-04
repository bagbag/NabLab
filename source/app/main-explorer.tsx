import { useSignal } from '@preact/signals';
import { render, type ComponentChildren } from 'preact';
import { useContext, useEffect, useLayoutEffect, useMemo, useRef } from 'preact/hooks';

import { sourceFormulas } from '../field';
import { createLook, type FieldView } from '../looks';
import type { FieldObjectDefinition, ScalarFieldObject } from '../model/field-document';
import { fieldRefKey, type FieldRef } from '../model/field-output';
import { sceneLookReference } from '../model/field-scenes';
import type {
  MainWorkspace,
  ProbeWorkspace,
  ScalarOutputPolicy,
  ViewBinding,
} from '../model/field-workspace';
import { paintedPatterns } from '../model/painted-patterns';
import type { ProbePoint } from '../model/scalar-probes';
import { clampViewCenter, viewCssToWorld, viewWorldToCss, type ViewTransform } from '../model/view-transform';
import type { FieldSessionOutput } from '../runtime/field-session-protocol';
import { formatSampleValue } from '../visuals';
import { CellDiagram } from './cell-diagram';
import { CustomSourceEditor } from './custom-source-editor';
import {
  ExplorerPanelContext,
  ExplorerShell,
  floatingPanelOcclusion,
  SceneTitle,
  useToast,
  XRayEngineSection,
  type DrawerTab,
} from './explorer-shell';
import { ComplexFieldEditor, FlowFieldEditor } from './field-family-editors';
import { FieldProbePanel } from './field-probe-panel';
import { GainProperty, gainRange } from './gain-property';
import { MainController, initialMainRecipe } from './main-controller';
import {
  activeScalarPolicy,
  DiagnosticsReadout,
  FieldPanel,
  LayersPanel,
  LookPanel,
  mainSceneCatalog,
  MotionPanel,
  SceneLookControls,
  ThresholdDock,
  ToolStrip,
  toolShortcuts,
  type OutputChoice,
} from './main-controls';
import { observeViewRaster } from './observe-view-raster';
import { OrbitPathOverlay } from './orbit-path-overlay';
import { planOrbitPaths, type PlannedOrbitPath } from './orbit-path-plan';
import { RecipeActions } from './recipe-actions';
import { RecipeOpen } from './recipe-open';
import { RuntimeDiagnostics } from './runtime-diagnostics';
import { SampleValueOverlay } from './sample-value-overlay';
import { SourceMarkerOverlay, type SourceMarker } from './source-marker-overlay';
import { hitSourceMarker, planSourceMarkers } from './source-marker-plan';
import { SourceName } from './source-name';
import { materializeSpatialDrag, type SpatialDragIntent } from './spatial-drag-plan';
import { SpatialEditOverlay } from './spatial-edit-overlay';
import { hitSpatialEditHandle, planSpatialEdit, type SpatialEditPlanRequest } from './spatial-edit-plan';
import { SideTag, SplitViewControls, useSplitLayout } from './split-view';
import { WebGpuRequired } from './webgpu-required';

import './main-explorer.css';

type ScalarInfluenceField = ScalarFieldObject & {
  producer: Extract<ScalarFieldObject['producer'], { kind: 'influence' }>;
};

type SpatialCanvasGesture = {
  kind: 'spatial';
  pointer: number;
  targets: readonly string[];
  handle: 'move' | 'size' | 'rotate';
  contextKey: string;
  view: ViewTransform;
  centerCss: { x: number; y: number };
  startCss: { x: number; y: number };
  initialDistance: number;
  minimumSizeProgress: number;
  previousAngle: number;
  sampleVersion: number;
  latestProgress: { moveX: number; moveY: number; ratio: number; angle: number };
  consumed: { moveX: number; moveY: number; ratio: number; angle: number };
  processing: boolean;
  closing: boolean;
  cancelled: boolean;
};

function updateSpatialProgress(gesture: SpatialCanvasGesture, css: { x: number; y: number }): void {
  gesture.sampleVersion += 1;
  if (gesture.handle === 'move') {
    const start = viewCssToWorld(gesture.view, gesture.startCss),
      current = viewCssToWorld(gesture.view, css),
      totalX = current.x - start.x,
      totalY = current.y - start.y;
    gesture.latestProgress.moveX = totalX;
    gesture.latestProgress.moveY = totalY;
  } else if (gesture.handle === 'size') {
    const radius = Math.hypot(css.x - gesture.centerCss.x, css.y - gesture.centerCss.y);
    gesture.latestProgress.ratio = Math.max(gesture.minimumSizeProgress, radius / gesture.initialDistance);
  } else {
    const center = viewCssToWorld(gesture.view, gesture.centerCss),
      point = viewCssToWorld(gesture.view, css),
      angle = Math.atan2(point.y - center.y, point.x - center.x),
      step = Math.atan2(Math.sin(angle - gesture.previousAngle), Math.cos(angle - gesture.previousAngle));
    gesture.latestProgress.angle += step;
    gesture.previousAngle = angle;
  }
}

function spatialIntent(
  gesture: SpatialCanvasGesture,
  progress: SpatialCanvasGesture['latestProgress'],
): SpatialDragIntent | undefined {
  if (gesture.handle === 'move') {
    const worldDelta = {
      x: progress.moveX - gesture.consumed.moveX,
      y: progress.moveY - gesture.consumed.moveY,
    };
    return worldDelta.x === 0 && worldDelta.y === 0 ? undefined : { kind: 'move', worldDelta };
  }
  if (gesture.handle === 'size') {
    const ratio = progress.ratio / gesture.consumed.ratio;
    return ratio === 1 ? undefined : { kind: 'size', ratio };
  }
  const angleDelta = progress.angle - gesture.consumed.angle;
  return angleDelta === 0 ? undefined : { kind: 'rotate', angleDelta };
}

function targetIdentity(targets: readonly string[]) {
  return JSON.stringify(targets);
}

function appearanceAvailability(
  outputs: readonly FieldSessionOutput[],
  output: FieldRef,
  appearance: 'sourceColors' | 'wavePhase',
): string | null {
  const accepted = outputs.find(({ descriptor }) => fieldRefKey(descriptor.ref) === fieldRefKey(output));
  if (!accepted) {
    return appearance === 'sourceColors'
      ? 'Source colors require an available accepted output.'
      : 'Wave phase shading requires an available accepted output.';
  }
  if (accepted.appearanceAvailability) {
    return accepted.appearanceAvailability[appearance];
  }
  return appearance === 'sourceColors'
    ? 'Source-color availability is missing for the accepted output.'
    : 'Wave-phase availability is missing for the accepted output.';
}

function isWebGpuUnavailableStartup(error: unknown): boolean {
  return error instanceof Error && 'code' in error && error.code === 'webgpu-unavailable';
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

function descendants(node: FieldObjectDefinition): FieldObjectDefinition[] {
  return [node, ...(node.kind === 'group' ? node.children.flatMap(descendants) : [])];
}

function outputChoices(nodes: readonly FieldObjectDefinition[]): OutputChoice[] {
  return nodes.flatMap((node) => {
    const add = (output: FieldRef, suffix = ''): OutputChoice => ({ label: `${node.name}${suffix}`, output });
    if (node.kind === 'field') {
      return [add({ object: node.id, kind: 'scalar', output: 'value' })];
    }
    if (node.kind === 'vector-field') {
      return [
        add({ object: node.id, kind: 'vector', output: 'velocity', meaning: 'velocity' }, ' · velocity'),
        add(
          { object: node.id, kind: 'scalar', output: 'velocity', projection: { kind: 'magnitude' } },
          ' · speed',
        ),
      ];
    }
    if (node.kind === 'group' && node.aggregate === null) {
      return [];
    }
    if (node.kind === 'group' && node.aggregate?.kind !== 'coherent-amplitude') {
      return [
        add({
          object: node.id,
          kind: 'scalar',
          output: node.aggregate?.kind === 'incoherent-density' ? 'density' : 'value',
        }),
      ];
    }
    return [
      add({ object: node.id, kind: 'complex', output: 'amplitude' }, ' · phase × density'),
      add(
        { object: node.id, kind: 'scalar', output: 'amplitude', projection: { kind: 'density' } },
        ' · density',
      ),
      add(
        { object: node.id, kind: 'scalar', output: 'amplitude', projection: { kind: 'phase' } },
        ' · phase',
      ),
      add(
        {
          object: node.id,
          kind: 'scalar',
          output: 'amplitude',
          projection: { kind: 'signed-amplitude', referencePhase: 0 },
        },
        ' · signed amplitude',
      ),
    ];
  });
}

function Sources({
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
            target.id === 'explorer-size'
          ) {
            propertyPointer.current = true;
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
            onClick={() => runStructural(() => controller.addSource())}
          >
            Add source
          </button>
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
        {spatialTargets.length > 0 && (
          <div class='explorer-size-property'>
            {spatialTargets.length === 1 ? (
              <GainProperty
                key={spatialTargets[0].id}
                id='explorer-size'
                label='Size'
                value={spatialTargets[0].frame.size}
                typicalMin={Number.MIN_VALUE}
                typicalMax={4}
                begin={() => controller.beginPropertyGesture('source-size')}
                end={() => {
                  if (propertyPointer.current || document.activeElement?.id === 'explorer-size') {
                    return;
                  }
                  controller.endPropertyGesture();
                }}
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
                begin={() => controller.beginPropertyGesture('source-size')}
                end={() => {
                  if (propertyPointer.current || document.activeElement?.id === 'explorer-size') {
                    return;
                  }
                  controller.endPropertyGesture();
                }}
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
        {selectedNode?.kind === 'vector-field' && (
          <FlowFieldEditor
            key={selectedNode.id}
            selected={{
              target: selectedNode.id,
              producer: selectedNode.producer,
              tracers: selectedNode.tracers,
            }}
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
              const begin = () => controller.beginPropertyGesture(gestureLabel);
              const end = () => {
                if (propertyPointer.current || document.activeElement?.id === id) {
                  return;
                }
                controller.endPropertyGesture();
              };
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
          </div>
        )}
      </fieldset>
    </section>
  );
}

function CanvasStage({
  canvas,
  controller,
  spatialGestureOwner,
  markers,
  spatialRequest,
  orbitPaths,
  view,
  onIntent,
  surface = 'primary',
  binding,
  attachReady,
  tag,
}: {
  canvas: HTMLCanvasElement;
  controller: MainController;
  spatialGestureOwner: { current: SpatialCanvasGesture | undefined };
  markers?: readonly SourceMarker[];
  spatialRequest?: Omit<SpatialEditPlanRequest, 'view'>;
  orbitPaths?: readonly PlannedOrbitPath[];
  view?: ViewTransform;
  onIntent: () => void;
  surface?: 'primary' | 'comparison';
  binding?: ViewBinding;
  attachReady?: Promise<void>;
  tag?: ComponentChildren;
}) {
  const host = useRef<HTMLDivElement>(null);
  const panel = useContext(ExplorerPanelContext);
  const surfaceReady = useSignal(surface === 'primary');
  const lineStart = useSignal<ProbePoint | null>(null);
  const lineStartKey = useRef<string | undefined>(undefined);
  const measureText = useMemo(() => {
    if (surface === 'comparison') {
      return undefined;
    }
    const measurementContext = document.createElement('canvas').getContext('2d');
    if (measurementContext) {
      measurementContext.font = '12px system-ui';
    }
    return (text: string) => measurementContext?.measureText(text).width ?? 0;
  }, [surface]);
  const gesture = useRef<
    | { kind: 'pan'; pointer: number; x: number; y: number; cameraX: number; cameraY: number }
    | { kind: 'paint'; pointer: number; latest: ReturnType<typeof viewCssToWorld> }
    | SpatialCanvasGesture
    | undefined
  >(undefined);
  const presented = controller.presentedScene(surface);
  const activeWorkspace = presented?.workspace ?? controller.acceptedView.workspace;
  const activeMode = activeWorkspace.experiments.active;
  const selectedOutput = presented
    ? surface === 'primary'
      ? activeWorkspace.modes[activeMode].primary
      : (activeWorkspace.modes[activeMode].comparison ?? activeWorkspace.modes[activeMode].primary)
    : (binding ?? activeWorkspace.modes[activeMode].primary);
  const selectedOutputKey = fieldRefKey(selectedOutput.output);
  const replacementPending = controller.replacementPending.value;
  const currentTool = controller.workspace.value.tool;
  const sceneKey = `${activeMode}:${activeWorkspace.experiments[activeMode]}:${JSON.stringify(activeWorkspace.modes[activeMode].provenance)}`;
  const interactionKey = `${sceneKey}:${selectedOutputKey}:${currentTool}:${replacementPending}`;
  const surfaceView = presented?.view;
  const displayedSpatialRequest =
    surface === 'comparison' && presented
      ? {
          document: presented.document,
          spatial: {
            poses: presented.commit.poses,
            tick: presented.commit.generation.tick,
            time: presented.commit.time,
          },
          livingRootId: presented.workspace.experiments.living,
          active: presented.workspace.experiments.active,
          selection: presented.workspace.selection,
        }
      : spatialRequest;
  const spatialPlan =
    displayedSpatialRequest && currentTool === 'edit' && surfaceView
      ? planSpatialEdit({ ...displayedSpatialRequest, view: surfaceView })
      : undefined;
  const spatialContextKey = JSON.stringify([
    activeWorkspace.experiments.active,
    activeWorkspace.experiments.living,
    activeWorkspace.selection,
    currentTool,
    replacementPending,
    surfaceView?.camera,
    surfaceView?.raster,
  ]);
  useLayoutEffect(() => {
    if (lineStartKey.current !== interactionKey) {
      lineStart.value = null;
      lineStartKey.current = interactionKey;
    }
  }, [interactionKey]);
  useEffect(() => {
    if (measureText) {
      controller.setValueLabelMeasure(measureText);
    }
  }, [controller, measureText]);

  useEffect(() => {
    const element = host.current!;
    element.prepend(canvas);
    let disposed = false;
    let stopObserving: (() => void) | undefined;
    const observe = () => {
      if (disposed) {
        return;
      }
      stopObserving = observeViewRaster(
        element,
        (raster) => {
          if (surface === 'primary') {
            controller.resize(raster);
          } else {
            void controller.resizeComparison(raster).catch((error: unknown) => {
              if (!disposed) {
                controller.error.value = error instanceof Error ? error.message : String(error);
              }
            });
          }
        },
        panel?.current ? floatingPanelOcclusion(panel.current) : undefined,
      );
    };
    if (surface === 'primary') {
      observe();
    } else {
      const attach = async () => {
        if (disposed) {
          return;
        }
        await (attachReady ?? controller.attachComparison(canvas));
        if (!disposed) {
          surfaceReady.value = true;
          observe();
        }
      };
      void attach().catch((error: unknown) => {
        if (!disposed) {
          controller.error.value = error instanceof Error ? error.message : String(error);
        }
      });
    }
    return () => {
      disposed = true;
      stopObserving?.();
    };
  }, [attachReady, canvas, controller, panel, surface, surfaceReady]);

  const logicalPoint = (clientX: number, clientY: number, logical = surfaceView) => {
    const bounds = host.current!.getBoundingClientRect();
    const scaleX = (logical?.raster.cssWidth ?? bounds.width) / bounds.width;
    const scaleY = (logical?.raster.cssHeight ?? bounds.height) / bounds.height;
    return {
      x: (clientX - bounds.left) * scaleX,
      y: (clientY - bounds.top) * scaleY,
    };
  };
  const point = (clientX: number, clientY: number, camera = surfaceView!.camera) => {
    return viewCssToWorld({ ...surfaceView!, camera }, logicalPoint(clientX, clientY));
  };
  const finishSpatialGesture = (active: SpatialCanvasGesture) => {
    if (gesture.current === active) {
      gesture.current = undefined;
    }
    if (spatialGestureOwner.current === active) {
      spatialGestureOwner.current = undefined;
      controller.endPropertyGesture();
    }
  };
  const pumpSpatialGesture = async (active: SpatialCanvasGesture): Promise<void> => {
    if (active.processing) {
      return;
    }
    active.processing = true;
    let lastAttemptedVersion = active.sampleVersion;
    try {
      while (!active.cancelled) {
        const sampleVersion = active.sampleVersion;
        const progress = { ...active.latestProgress },
          intent = spatialIntent(active, progress);
        if (!intent) {
          break;
        }
        lastAttemptedVersion = sampleVersion;
        const accepted = controller.acceptedView,
          commit = accepted.commit,
          rootId = accepted.workspace.experiments.living;
        if (
          !commit ||
          accepted.workspace.experiments.active !== 'living' ||
          controller.workspace.value.tool !== 'edit' ||
          controller.replacementPending.value
        ) {
          active.cancelled = true;
          break;
        }
        const request: SpatialEditPlanRequest = {
          document: accepted.document,
          spatial: { poses: commit.poses, tick: commit.generation.tick, time: commit.time },
          livingRootId: rootId,
          active: 'living',
          selection: active.targets,
          view: active.view,
        };
        const result = materializeSpatialDrag(request, intent);
        if (result.operations.length) {
          await controller.editSpatialTransform(result.operations);
        }
        let madeProgress = true;
        if (result.acceptedPointerProgress.kind === 'move') {
          madeProgress =
            result.acceptedPointerProgress.worldDelta.x !== 0 ||
            result.acceptedPointerProgress.worldDelta.y !== 0;
          active.consumed.moveX += result.acceptedPointerProgress.worldDelta.x;
          active.consumed.moveY += result.acceptedPointerProgress.worldDelta.y;
        } else if (result.acceptedPointerProgress.kind === 'size') {
          madeProgress = result.acceptedPointerProgress.ratio !== 1;
          active.consumed.ratio *= result.acceptedPointerProgress.ratio;
        } else {
          madeProgress = result.acceptedPointerProgress.angleDelta !== 0;
          active.consumed.angle += result.acceptedPointerProgress.angleDelta;
        }
        if (!madeProgress && active.sampleVersion === sampleVersion) {
          break;
        }
        if (active.cancelled) {
          break;
        }
      }
    } catch (error) {
      active.cancelled = true;
      controller.error.value = error instanceof Error ? error.message : String(error);
    } finally {
      active.processing = false;
      if (active.closing || active.cancelled) {
        finishSpatialGesture(active);
      } else if (
        active.sampleVersion !== lastAttemptedVersion &&
        spatialIntent(active, active.latestProgress)
      ) {
        void pumpSpatialGesture(active);
      }
    }
  };
  const closeSpatialGesture = (active: SpatialCanvasGesture, cancelled: boolean) => {
    active.closing = true;
    active.cancelled ||= cancelled;
    if (cancelled && host.current?.hasPointerCapture(active.pointer)) {
      host.current.releasePointerCapture(active.pointer);
    }
    if (!active.processing) {
      if (active.cancelled) {
        finishSpatialGesture(active);
      } else {
        void pumpSpatialGesture(active);
      }
    }
  };
  useLayoutEffect(() => {
    const active = gesture.current;
    if (active?.kind === 'spatial' && active.contextKey !== spatialContextKey && !active.closing) {
      closeSpatialGesture(active, true);
    }
  }, [spatialContextKey]);
  useEffect(
    () => () => {
      const active = gesture.current;
      if (active?.kind === 'spatial') {
        closeSpatialGesture(active, true);
      }
    },
    [controller],
  );

  return (
    <div
      class='explorer-stage'
      ref={host}
      aria-label={surface === 'primary' ? 'Field canvas' : 'Comparison field canvas'}
      data-surface-ready={surfaceReady.value}
      onPointerDown={(event) => {
        if (gesture.current || !surfaceView) {
          return;
        }
        const workspace = controller.workspace.value;
        const latestInteractionKey = `${sceneKey}:${selectedOutputKey}:${workspace.tool}:${controller.replacementPending.value}`;
        if (lineStartKey.current !== latestInteractionKey) {
          lineStart.value = null;
          lineStartKey.current = latestInteractionKey;
        }
        if (surface === 'primary' && (workspace.tool === 'point' || workspace.tool === 'line')) {
          if (
            event.button !== 0 ||
            event.altKey ||
            event.ctrlKey ||
            event.metaKey ||
            event.shiftKey ||
            replacementPending
          ) {
            return;
          }
          if (selectedOutput.output.kind !== 'scalar') {
            return;
          }
          const outputAvailable = controller.committed.value?.outputs.some(
            (candidate) => fieldRefKey(candidate.descriptor.ref) === selectedOutputKey,
          );
          if (!outputAvailable) {
            return;
          }
          const world = point(event.clientX, event.clientY);
          const probePoint: ProbePoint = [
            Math.max(0, Math.min(1, world.x)),
            Math.max(0, Math.min(1, world.y)),
          ];
          const probes = workspace.probes;
          if (workspace.tool === 'point') {
            controller.setWorkspace({
              ...workspace,
              probes: { ...probes, point: { output: selectedOutput.output, position: probePoint } },
            });
            lineStart.value = null;
          } else if (!lineStart.value) {
            lineStart.value = probePoint;
          } else {
            controller.setWorkspace({
              ...workspace,
              probes: {
                ...probes,
                line: { output: selectedOutput.output, start: lineStart.value, end: probePoint },
              },
            });
            lineStart.value = null;
          }
        } else if (workspace.tool === 'pan') {
          const world = point(event.clientX, event.clientY);
          const camera = surfaceView.camera;
          gesture.current = {
            kind: 'pan',
            pointer: event.pointerId,
            x: world.x,
            y: world.y,
            cameraX: camera.x,
            cameraY: camera.y,
          };
          if (event.isTrusted) {
            event.currentTarget.setPointerCapture(event.pointerId);
          }
        } else if (workspace.tool === 'inspect') {
          const view =
            binding ??
            controller.acceptedView.workspace.modes[controller.acceptedView.workspace.experiments.active]
              .primary;
          if (view.output.kind !== 'scalar') {
            return;
          }
          const output = controller.committed.value?.outputs.find(
            (output) => fieldRefKey(output.descriptor.ref) === fieldRefKey(view.output),
          );
          if (!output) {
            return;
          }
          const world = point(event.clientX, event.clientY),
            n = output.descriptor.lattice.samples;
          controller.inspectCell(
            [
              Math.max(0, Math.min(n - 2, Math.floor(world.x * (n - 1)))),
              Math.max(0, Math.min(n - 2, Math.floor(world.y * (n - 1)))),
            ],
            surface === 'comparison' ? view.output : undefined,
          );
        } else if (
          workspace.tool === 'edit' &&
          activeMode === 'living' &&
          event.button === 0 &&
          !spatialGestureOwner.current &&
          !event.altKey &&
          !event.ctrlKey &&
          !event.metaKey &&
          !event.shiftKey &&
          spatialPlan &&
          surfaceView &&
          !controller.replacementPending.value
        ) {
          const css = logicalPoint(event.clientX, event.clientY),
            hit = hitSpatialEditHandle(spatialPlan, css);
          if (hit) {
            const centerCss = spatialPlan.centerCss ?? hit.handle.css,
              initialDistance = Math.hypot(css.x - centerCss.x, css.y - centerCss.y);
            if (initialDistance === 0 && hit.kind !== 'move') {
              return;
            }
            const centerWorld = viewCssToWorld(surfaceView, centerCss),
              pointerWorld = viewCssToWorld(surfaceView, css),
              initialAngle = Math.atan2(pointerWorld.y - centerWorld.y, pointerWorld.x - centerWorld.x),
              targetSize = spatialPlan.targets[0].authoredFrame.size;
            controller.beginPropertyGesture('canvas-spatial-transform');
            onIntent();
            const active: SpatialCanvasGesture = {
              kind: 'spatial',
              pointer: event.pointerId,
              targets: spatialPlan.targets.map(({ id }) => id),
              handle: hit.kind,
              contextKey: spatialContextKey,
              view: surfaceView,
              centerCss,
              startCss: css,
              initialDistance: initialDistance || 1,
              minimumSizeProgress: 0.02 / targetSize,
              previousAngle: initialAngle,
              sampleVersion: 0,
              latestProgress: { moveX: 0, moveY: 0, ratio: 1, angle: 0 },
              consumed: { moveX: 0, moveY: 0, ratio: 1, angle: 0 },
              processing: false,
              closing: false,
              cancelled: false,
            };
            gesture.current = active;
            spatialGestureOwner.current = active;
            if (event.isTrusted) {
              event.currentTarget.setPointerCapture(event.pointerId);
            }
            return;
          }
        } else if (
          workspace.tool === 'edit' &&
          surface === 'primary' &&
          event.button === 0 &&
          markers &&
          view &&
          !controller.replacementPending.value
        ) {
          const selected = hitSourceMarker(markers, view, logicalPoint(event.clientX, event.clientY));
          if (selected) {
            controller.selectObject(selected, {
              extend: event.shiftKey || event.ctrlKey || event.metaKey,
            });
          }
        } else if (
          controller.acceptedView.workspace.experiments.active === 'painted' &&
          workspace.tool === 'edit' &&
          event.button === 0 &&
          !event.altKey &&
          !event.ctrlKey &&
          !event.metaKey &&
          !event.shiftKey
        ) {
          const world = point(event.clientX, event.clientY);
          onIntent();
          if (controller.beginPaint(world)) {
            gesture.current = { kind: 'paint', pointer: event.pointerId, latest: world };
            if (event.isTrusted) {
              event.currentTarget.setPointerCapture(event.pointerId);
            }
          }
        }
      }}
      onPointerMove={(event) => {
        const active = gesture.current;
        if (!active || active.pointer !== event.pointerId) {
          return;
        }
        if (active.kind === 'paint') {
          active.latest = point(event.clientX, event.clientY);
          controller.movePaint(active.latest);
          return;
        }
        if (active.kind === 'spatial') {
          updateSpatialProgress(active, logicalPoint(event.clientX, event.clientY, active.view));
          void pumpSpatialGesture(active);
          return;
        }
        const workspace = controller.workspace.value;
        const world = point(event.clientX, event.clientY, {
          ...controller.acceptedView.workspace.camera,
          x: active.cameraX,
          y: active.cameraY,
        });
        controller.setWorkspace({
          ...workspace,
          camera: {
            ...controller.acceptedView.workspace.camera,
            x: clampViewCenter(active.cameraX + active.x - world.x),
            y: clampViewCenter(active.cameraY + active.y - world.y),
          },
        });
      }}
      onPointerUp={(event) => {
        const active = gesture.current;
        if (!active || active.pointer !== event.pointerId) {
          return;
        }
        if (active.kind !== 'spatial') {
          gesture.current = undefined;
        }
        if (active.kind === 'paint') {
          void controller.endPaint(point(event.clientX, event.clientY));
        } else if (active.kind === 'spatial') {
          updateSpatialProgress(active, logicalPoint(event.clientX, event.clientY, active.view));
          closeSpatialGesture(active, false);
        }
        if (event.currentTarget.hasPointerCapture(event.pointerId)) {
          event.currentTarget.releasePointerCapture(event.pointerId);
        }
      }}
      onPointerCancel={(event) => {
        const active = gesture.current;
        if (!active || active.pointer !== event.pointerId) {
          return;
        }
        if (active.kind === 'spatial' && active.closing) {
          return;
        }
        if (active.kind !== 'spatial') {
          gesture.current = undefined;
        }
        if (active.kind === 'paint') {
          void controller.endPaint(active.latest);
        } else if (active.kind === 'spatial') {
          closeSpatialGesture(active, true);
        }
        if (event.currentTarget.hasPointerCapture(event.pointerId)) {
          event.currentTarget.releasePointerCapture(event.pointerId);
        }
      }}
      onLostPointerCapture={(event) => {
        const active = gesture.current;
        if (!active || active.pointer !== event.pointerId || (active.kind === 'spatial' && active.closing)) {
          return;
        }
        if (active.kind !== 'spatial') {
          gesture.current = undefined;
        }
        if (active.kind === 'paint') {
          void controller.endPaint(active.latest);
        } else if (active.kind === 'spatial') {
          closeSpatialGesture(active, true);
        }
      }}
    >
      {surface === 'primary' && surfaceView && (
        <SampleValueOverlay {...controller.raster.value} labels={controller.valueLabels.value} />
      )}
      {surface === 'primary' && view && (
        <ProbeGeometryOverlay
          probes={controller.workspace.value.probes}
          lineStart={lineStart.value}
          view={view}
        />
      )}
      {surface === 'primary' && orbitPaths && view && <OrbitPathOverlay paths={orbitPaths} view={view} />}
      {surface === 'primary' && markers && (
        <SourceMarkerOverlay {...controller.raster.value} markers={markers} />
      )}
      {currentTool === 'edit' &&
        activeMode === 'living' &&
        !replacementPending &&
        surfaceView &&
        spatialPlan && <SpatialEditOverlay plan={spatialPlan} view={surfaceView} />}
      {tag}
    </div>
  );
}

function ProbeGeometryOverlay({
  probes,
  lineStart,
  view,
}: {
  probes: ProbeWorkspace;
  lineStart: ProbePoint | null;
  view: ViewTransform;
}) {
  const point = probes.point
    ? viewWorldToCss(view, { x: probes.point.position[0], y: probes.point.position[1] })
    : null;
  const start = probes.line
    ? viewWorldToCss(view, { x: probes.line.start[0], y: probes.line.start[1] })
    : null;
  const end = probes.line ? viewWorldToCss(view, { x: probes.line.end[0], y: probes.line.end[1] }) : null;
  const pending = lineStart ? viewWorldToCss(view, { x: lineStart[0], y: lineStart[1] }) : null;
  const { cssWidth, cssHeight } = view.raster;
  return (
    <svg
      class='explorer-probe-overlay'
      aria-hidden='true'
      width={cssWidth}
      height={cssHeight}
      viewBox={`0 0 ${cssWidth} ${cssHeight}`}
      preserveAspectRatio='none'
      data-line-start={lineStart ? 'true' : 'false'}
      style={{ width: '100%', height: '100%' }}
    >
      {start && end && <line x1={start.x} y1={start.y} x2={end.x} y2={end.y} class='explorer-probe-line' />}
      {start && <circle cx={start.x} cy={start.y} r='5' class='explorer-probe-line-point' />}
      {end && <circle cx={end.x} cy={end.y} r='5' class='explorer-probe-line-point' />}
      {point && <circle cx={point.x} cy={point.y} r='5' class='explorer-probe-point' />}
      {pending && <circle cx={pending.x} cy={pending.y} r='6' class='explorer-probe-pending' />}
    </svg>
  );
}
function MainExplorer({
  controller,
  canvas,
  locationNavigation,
}: {
  controller: MainController;
  canvas: HTMLCanvasElement;
  locationNavigation: boolean;
}) {
  const recipeError = useSignal<string | null>(null);
  const recipeIntentRevision = useSignal(0);
  const markRecipeIntent = () => {
    recipeIntentRevision.value++;
  };
  const locationHash = useSignal<string | null>(locationNavigation ? window.location.hash : null);
  const locationRevision = useSignal(0);
  const comparisonCanvas = useSignal<HTMLCanvasElement | null>(null);
  const spatialGestureOwner = useRef<SpatialCanvasGesture | undefined>(undefined);
  const comparisonAttach = useRef<Promise<void> | undefined>(undefined);
  const startupUnavailable = useSignal(false);
  const tab = useSignal('look');
  const { message: toast, flash } = useToast();
  useEffect(() => {
    let mounted = true;
    void controller.ready.catch((error: unknown) => {
      if (mounted && isWebGpuUnavailableStartup(error)) {
        startupUnavailable.value = true;
      }
    });
    return () => {
      mounted = false;
    };
  }, [controller, startupUnavailable]);
  useEffect(() => {
    if (!locationNavigation) {
      return;
    }
    const updateHash = () => {
      locationRevision.value++;
      locationHash.value = window.location.hash;
    };
    window.addEventListener('hashchange', updateHash);
    return () => window.removeEventListener('hashchange', updateHash);
  }, [locationNavigation, locationHash]);
  const workspace = controller.workspace.value;
  const primary = workspace.modes[workspace.experiments.active].primary;
  const accepted = controller.acceptedView;
  const acceptedWorkspace = accepted.workspace;
  const document = accepted.document;
  const commit = accepted.commit;
  const displayWorkspace = controller.displayWorkspace;
  const requestedPolicy = activeScalarPolicy(workspace);
  const capturedControls = requestedPolicy
    ? controller.getEffectiveControls(requestedPolicy.output)
    : undefined;
  const capturedStatistics = capturedControls?.statistics;
  const activeMode = acceptedWorkspace.experiments.active;
  const branch = document.root.children.find((node) => node.id === acceptedWorkspace.experiments[activeMode]);
  const nodes = branch?.kind === 'group' ? branch.children.flatMap(descendants) : branch ? [branch] : [];
  const aggregate =
    acceptedWorkspace.experiments.scalarAggregate === null
      ? undefined
      : nodes.find((node) => node.id === acceptedWorkspace.experiments.scalarAggregate);
  const cell = controller.cell.value;
  const comparisonBinding = acceptedWorkspace.modes[activeMode].comparison;
  const split = useSplitLayout(controller, comparisonBinding !== null);
  const provenance = acceptedWorkspace.modes[activeMode].provenance;
  const presetId = provenance.kind === 'preset' ? provenance.id : 'droplets';
  const presetSeed = provenance.kind === 'preset' ? provenance.seed : 17;
  const catalogScene = useMemo(() => sceneLookReference(presetId, presetSeed), [presetId, presetSeed]);
  let markers: readonly SourceMarker[] | undefined;
  let spatialRequest: Omit<SpatialEditPlanRequest, 'view'> | undefined;
  let orbitPaths: readonly PlannedOrbitPath[] | undefined;
  const presented = controller.presentedScene('primary');
  const view = presented?.view;
  if (presented && presented.workspace.experiments.active === 'living') {
    const displayedWorkspace = presented.workspace;
    const displayedDocument = presented.document;
    const displayedCommit = presented.commit;
    const displayedLook = displayedWorkspace.modes.living.look;
    const spatial = {
      poses: displayedCommit.poses,
      tick: displayedCommit.generation.tick,
      time: displayedCommit.time,
    };
    if (workspace.tool === 'edit') {
      spatialRequest = {
        document: displayedDocument,
        spatial,
        livingRootId: displayedWorkspace.experiments.living,
        active: 'living',
        selection: displayedWorkspace.selection,
      };
    }
    if (displayedLook.overlays.markers) {
      markers = planSourceMarkers(
        displayedDocument,
        spatial,
        displayedWorkspace.experiments.living,
        displayedWorkspace.selection,
        presented.view,
      );
    }
    if (displayedLook.overlays.orbitPaths) {
      orbitPaths = planOrbitPaths({
        document: displayedDocument,
        spatial,
        experiments: { active: 'living', living: displayedWorkspace.experiments.living },
      });
    }
  }
  const lookAvailability = (id: string) => {
    if (id === 'custom') {
      return null;
    }
    const look = createLook(id, catalogScene);
    if (look.shading === 'mix') {
      return appearanceAvailability(
        commit?.outputs ?? [],
        workspace.modes[workspace.experiments.active].primary.output,
        'sourceColors',
      );
    }
    return look.shading === 'phase'
      ? appearanceAvailability(
          commit?.outputs ?? [],
          workspace.modes[workspace.experiments.active].primary.output,
          'wavePhase',
        )
      : null;
  };
  const createComparisonCanvas = () => {
    const next = globalThis.document.createElement('canvas');
    next.setAttribute('aria-label', 'Rendered comparison field');
    return next;
  };
  const handleIntent = async (intent: Parameters<MainController['handle']>[0]) => {
    markRecipeIntent();
    if (intent.kind === 'scalar-threshold') {
      controller.setScalarThreshold(intent.output, intent.threshold);
      return;
    }
    if (intent.kind === 'scalar-bounds') {
      controller.setScalarBounds(intent.output, intent.bounds);
      return;
    }
    if (intent.kind === 'tool' && (intent.tool === 'point' || intent.tool === 'line')) {
      const desired = controller.workspace.value;
      const acceptedWorkspace = controller.acceptedView.workspace;
      const mode = acceptedWorkspace.experiments.active;
      const output = acceptedWorkspace.modes[mode].primary.output;
      if (
        controller.replacementPending.value ||
        output.kind !== 'scalar' ||
        !controller.committed.value?.outputs.some(
          (item) => fieldRefKey(item.descriptor.ref) === fieldRefKey(output),
        )
      ) {
        return;
      }
      const probes = desired.probes;
      controller.setWorkspace({
        ...desired,
        tool: intent.tool,
        probes:
          intent.tool === 'point'
            ? {
                ...probes,
                point: probes.point ?? { output, position: [0.5, 0.5] },
              }
            : {
                ...probes,
                line: probes.line ?? { output, start: [0, 0.5], end: [1, 0.5] },
              },
      });
      return;
    }
    if (intent.kind === 'comparison' && intent.enabled) {
      if (!comparisonCanvas.value) {
        const next = createComparisonCanvas();
        comparisonAttach.current = controller.attachComparison(next);
        comparisonCanvas.value = next;
      }
      try {
        await comparisonAttach.current;
      } catch (error) {
        controller.error.value = error instanceof Error ? error.message : String(error);
        return;
      }
    }
    const before = controller.workspace.value;
    controller.handle(intent);
    if (intent.kind === 'tool' && intent.tool !== before.tool) {
      // The tool's own panel lives in a drawer tab; bring that tab forward (a collapsed drawer stays collapsed).
      if (intent.tool === 'edit') {
        tab.value = 'field';
      } else if (intent.tool === 'inspect') {
        tab.value = 'xray';
      }
    }
    const message = {
      playing: intent.kind === 'playing' && (intent.value ? 'Playing' : 'Paused'),
      reset: intent.kind === 'reset' && (intent.mode === 'painted' ? 'Pattern reset' : 'Scene reset'),
      'random-scene': 'Random scene',
      scene: 'Scene loaded',
    }[intent.kind as string];
    if (message) {
      flash(message);
    }
  };
  useEffect(() => {
    if (comparisonBinding !== null && comparisonCanvas.value === null) {
      const next = createComparisonCanvas();
      comparisonAttach.current = controller.attachComparison(next);
      comparisonCanvas.value = next;
    }
  }, [comparisonBinding, comparisonCanvas, controller]);

  useEffect(() => {
    let handle: number;
    const frame = (now: number) => {
      controller.pulse(now);
      handle = requestAnimationFrame(frame);
    };
    handle = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(handle);
  }, [controller]);

  const sceneName =
    activeMode === 'painted'
      ? `Painted · ${paintedPatterns.find((pattern) => pattern.id === workspace.modes.painted.preset)?.label ?? 'Pattern'}`
      : provenance.kind === 'preset'
        ? (mainSceneCatalog.find((scene) => scene.id === provenance.id)?.name ?? provenance.id)
        : provenance.origin === 'imported'
          ? 'Imported setup'
          : 'Authored setup';
  const busy = !controller.available.value;
  const toolReason = (tool: MainWorkspace['tool']) => {
    if (tool !== 'point' && tool !== 'line') {
      return null;
    }
    if (controller.replacementPending.value) {
      return 'Probe placement is unavailable while a replacement is pending.';
    }
    const selected = acceptedWorkspace.modes[activeMode].primary.output;
    if (selected.kind !== 'scalar') {
      return 'Choose an explicit scalar projection before placing probes.';
    }
    const available = commit?.outputs.some(
      (candidate) => fieldRefKey(candidate.descriptor.ref) === fieldRefKey(selected),
    );
    return available ? null : 'The selected scalar output is not available in the accepted field.';
  };
  const undo = () => {
    if (controller.canUndo) {
      controller.undo();
      flash('Undo');
    }
  };
  const redo = () => {
    if (controller.canRedo) {
      controller.redo();
      flash('Redo');
    }
  };
  // The listener is installed once and reads the latest render's closures through this ref.
  const keydown = useRef<(event: KeyboardEvent) => void>(() => {});
  keydown.current = (event) => {
    const target = event.target instanceof Element ? event.target : null;
    if (
      event.defaultPrevented ||
      event.isComposing ||
      event.repeat ||
      target?.closest(
        'input:not([type=range]):not([type=checkbox]):not([type=radio]), textarea, select, [contenteditable]:not([contenteditable=false])',
      )
    ) {
      return;
    }
    const key = event.key.toLowerCase();
    if ((event.metaKey || event.ctrlKey) && !event.altKey && key === 'z') {
      event.preventDefault();
      if (event.shiftKey) {
        redo();
      } else {
        undo();
      }
      return;
    }
    if (event.metaKey || event.ctrlKey || event.altKey) {
      return;
    }
    if (key === ' ') {
      // On a focused button, tab or checkbox, Space belongs to its own activation.
      if (!target?.closest('button, a[href], summary, [role=tab], input[type=checkbox], input[type=radio]')) {
        event.preventDefault();
        if (!busy && activeMode === 'living') {
          void handleIntent({ kind: 'playing', value: !workspace.playback.playing });
        }
      }
      return;
    }
    const tool = toolShortcuts[key];
    if (tool === 'flip') {
      if (!busy && comparisonBinding) {
        flash(`Showing ${split.flip()}`);
      }
    } else if (tool && !busy && !toolReason(tool)) {
      void handleIntent({ kind: 'tool', tool });
    }
  };
  useEffect(() => {
    const listen = (event: KeyboardEvent) => keydown.current(event);
    window.addEventListener('keydown', listen);
    return () => window.removeEventListener('keydown', listen);
  }, []);

  const panelProps = {
    workspace,
    displayWorkspace,
    capturedControls,
    capturedStatistics,
    onIntent: handleIntent,
    outputs: outputChoices(nodes),
    shadingAvailability: (shading: FieldView, output: FieldRef) =>
      shading === 'mix'
        ? appearanceAvailability(commit?.outputs ?? [], output, 'sourceColors')
        : shading === 'phase'
          ? appearanceAvailability(commit?.outputs ?? [], output, 'wavePhase')
          : null,
    rangeAvailability: (range: ScalarOutputPolicy['rangeMode']) =>
      ['full', 'estimated', 'stress'].includes(range) ? 'GPU range estimate integration is pending' : null,
    aggregate:
      aggregate?.kind === 'group' && aggregate.aggregate?.kind === 'scalar'
        ? { method: aggregate.aggregate.method, memberMotion: aggregate.memberMotion }
        : undefined,
    paintDataSamples:
      branch?.kind === 'field' && branch.producer.kind === 'painted' ? branch.producer.samples : undefined,
    busy,
  };
  const tabs: readonly DrawerTab[] = [
    {
      id: 'scene',
      label: 'Scene',
      content: (
        <>
          <SceneLookControls
            workspace={workspace}
            onIntent={handleIntent}
            lookAvailability={lookAvailability}
            paintPatterns={paintedPatterns.map((pattern) => ({ id: pattern.id, name: pattern.label }))}
            canRemix={controller.canRemix}
            remixStatus={controller.remixStatus.value}
            busy={busy}
          />
          <section class='main-controls mc-group' aria-label='Recipes'>
            <h3>Recipes</h3>
            <RecipeOpen
              getSnapshot={() => controller.snapshotForRecipe()}
              onReplace={(document, nextWorkspace, activateCustomCode) =>
                controller.replace(document, nextWorkspace, activateCustomCode)
              }
              onError={(message) => {
                recipeError.value = message;
              }}
              locationHash={locationNavigation ? locationHash.value : undefined}
              locationRevision={locationNavigation ? locationRevision.value : undefined}
              intentRevision={recipeIntentRevision.value}
              disabled={busy}
            />
            <RecipeActions
              getSnapshot={() => controller.snapshotForRecipe()}
              onError={(message) => {
                recipeError.value = message;
              }}
              disabled={busy}
            />
          </section>
        </>
      ),
    },
    { id: 'look', label: 'Look', content: <LookPanel {...panelProps} /> },
    { id: 'layers', label: 'Layers', content: <LayersPanel {...panelProps} /> },
    { id: 'motion', label: 'Motion', content: <MotionPanel {...panelProps} /> },
    {
      id: 'field',
      label: 'Field',
      content: (
        <>
          <FieldPanel {...panelProps} />
          {workspace.tool === 'edit' && (
            <Sources
              controller={controller}
              nodes={nodes}
              replacementPending={controller.replacementPending.value}
              onIntent={markRecipeIntent}
            />
          )}
        </>
      ),
    },
    {
      id: 'xray',
      label: 'X-ray',
      content: (
        <>
          {workspace.tool === 'inspect' && (
            <section class='explorer-panel' aria-label='Cell inspector'>
              <h2>Cell inspector</h2>
              {workspace.diagram && <CellDiagram cell={cell} />}
              {cell ? (
                <div>
                  <p>
                    {comparisonBinding && fieldRefKey(cell.output) === fieldRefKey(comparisonBinding.output)
                      ? 'Comparison output'
                      : 'Primary output'}{' '}
                    · {nodes.find((node) => node.id === cell.output.object)?.name ?? cell.output.object}
                  </p>
                  <p>
                    Cell {cell.cell.join(', ')} · case {cell.observation.code}
                    {' · threshold '}
                    {formatSampleValue(cell.threshold)}
                  </p>
                  <p>{cell.observation.corners?.map(formatSampleValue).join(' · ')}</p>
                  <p>{cell.observation.segmentCount} contour segments</p>
                </div>
              ) : (
                <p>Select a cell.</p>
              )}
              <fieldset class='explorer-probe-fieldset' disabled={controller.replacementPending.value}>
                <FieldProbePanel
                  probes={workspace.probes}
                  pointReading={controller.pointReading.value}
                  lineReading={controller.lineReading.value}
                  pointHistory={controller.pointHistory.value}
                  currentGeneration={commit?.generation ?? null}
                  canCapture={controller.canCaptureProbes}
                  onPointChange={(point) =>
                    controller.setProbes({ ...controller.workspace.value.probes, point })
                  }
                  onLineChange={(line) =>
                    controller.setProbes({ ...controller.workspace.value.probes, line })
                  }
                  onRecordingChange={(recording) =>
                    controller.setProbes({ ...controller.workspace.value.probes, recording })
                  }
                  onCapture={() => controller.captureProbes()}
                  onClear={() => controller.clearProbes()}
                />
              </fieldset>
            </section>
          )}
          <XRayEngineSection>
            <SplitViewControls
              primary={primary}
              comparison={workspace.modes[workspace.experiments.active].comparison}
              layout={split.layout}
              onLayout={split.show}
              busy={busy}
              onIntent={(intent) => controller.handle(intent)}
            />
            <RuntimeDiagnostics
              value={commit?.diagnostics}
              readback={controller.lastReadback.value}
              gpu={{
                supported: controller.gpuTimingSupported.value,
                enabled: controller.gpuProfiling.value,
                passes: [...controller.gpuPassTimings.value].map(([label, pass]) => ({
                  label,
                  milliseconds: pass.milliseconds,
                  sequence: pass.sequence,
                  time: pass.stamp.time,
                })),
                status: controller.gpuTimingStatus.value,
                onToggle: (enabled) => controller.setGpuProfiling(enabled),
              }}
            />
          </XRayEngineSection>
        </>
      ),
    },
  ];

  return startupUnavailable.value ? (
    <WebGpuRequired />
  ) : (
    <ExplorerShell
      stage={
        <div
          class={`explorer-view-grid${comparisonBinding ? ' explorer-view-grid--comparison' : ''}`}
          data-layout={comparisonBinding ? split.layout : undefined}
        >
          <CanvasStage
            canvas={canvas}
            controller={controller}
            spatialGestureOwner={spatialGestureOwner}
            markers={markers}
            spatialRequest={spatialRequest}
            orbitPaths={orbitPaths}
            view={view}
            onIntent={markRecipeIntent}
            binding={acceptedWorkspace.modes[activeMode].primary}
            tag={comparisonBinding && <SideTag controller={controller} surface='primary' />}
          />
          {comparisonCanvas.value && (
            <div hidden={comparisonBinding === null}>
              <CanvasStage
                canvas={comparisonCanvas.value}
                controller={controller}
                spatialGestureOwner={spatialGestureOwner}
                surface='comparison'
                spatialRequest={spatialRequest}
                onIntent={markRecipeIntent}
                attachReady={comparisonAttach.current}
                binding={comparisonBinding ?? acceptedWorkspace.modes[activeMode].primary}
                tag={<SideTag controller={controller} surface='comparison' />}
              />
            </div>
          )}
        </div>
      }
      alerts={
        <>
          {controller.error.value && (
            <p role='alert' class='explorer-error'>
              {controller.error.value}
            </p>
          )}
          {recipeError.value && (
            <p role='alert' class='explorer-error'>
              {recipeError.value}
            </p>
          )}
        </>
      }
      strip={
        <>
          <SceneTitle scene={sceneName} seed={provenance.kind === 'preset' ? provenance.seed : undefined} />
          <ToolStrip workspace={workspace} onIntent={handleIntent} toolAvailability={toolReason} busy={busy}>
            <div class='mc-buttons' role='group' aria-label='Edit history'>
              <button type='button' disabled={!controller.canUndo} onClick={undo}>
                Undo
              </button>
              <button type='button' disabled={!controller.canRedo} onClick={redo}>
                Redo
              </button>
            </div>
          </ToolStrip>
        </>
      }
      dock={
        <>
          <ThresholdDock {...panelProps} />
          <DiagnosticsReadout
            diagnostics={{
              fps: controller.fps.value,
              timings: commit
                ? `${formatSampleValue(commit.diagnostics.updateMs)} ms/update${
                    controller.valueLabelCapture.value
                      ? ` · values t=${formatSampleValue(controller.valueLabelCapture.value.time)}`
                      : ''
                  }`
                : undefined,
              status: controller.status.value,
            }}
          />
        </>
      }
      tabs={tabs}
      tab={tab.value}
      onTab={(id) => {
        tab.value = id;
      }}
      toast={toast}
    />
  );
}

/** The eventual index entry uses this mount; integration tests exercise the same controller and UI. */
export function mountMainExplorer(element: HTMLElement, initial?: ReturnType<typeof initialMainRecipe>) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 320;
  canvas.setAttribute('aria-label', 'Rendered field');
  const controller = new MainController(canvas, initial ?? initialMainRecipe());
  render(
    <MainExplorer controller={controller} canvas={canvas} locationNavigation={initial === undefined} />,
    element,
  );
  return {
    controller,
    dispose() {
      render(null, element);
      controller.dispose();
    },
  };
}
