import { useSignal } from '@preact/signals';
import { render } from 'preact';
import { useEffect, useMemo, useRef } from 'preact/hooks';

import type { DisplayStorage } from '../display';
import { createLook, lookPresets, type FieldView } from '../looks';
import type { FieldObjectDefinition } from '../model/field-document';
import { fieldRefKey, type FieldRef } from '../model/field-output';
import { sceneLookReference } from '../model/field-scenes';
import type { MainWorkspace, ScalarOutputPolicy } from '../model/field-workspace';
import { paintedPatterns } from '../model/painted-patterns';
import type { FieldSessionOutput } from '../runtime/field-session';
import { formatSampleValue } from '../visuals';
import { CanvasStage } from './canvas-stage';
import { CellDiagram } from './cell-diagram';
import { ColorScale } from './color-scale';
import { check } from './control-fields';
import { DisplayControls } from './display-controls';
import { useExplorerHotkeys } from './explorer-hotkeys';
import { ExplorerShell, SceneTitle, useToast, XRaySection, type DrawerTab } from './explorer-shell';
import { FastForwardControls } from './fast-forward-controls';
import { FieldPanel } from './field-panel';
import { FieldProbePanel } from './field-probe-panel';
import { LayersPanel } from './layers-panel';
import { LookPanel } from './look-panel';
import { MainController, initialMainRecipe } from './main-controller';
import { activeScalarPolicy, mainSceneCatalog, type OutputChoice } from './main-controls';
import { MotionPanel } from './motion-panel';
import { planOrbitPaths, type PlannedOrbitPath } from './orbit-path-plan';
import { RecipeActions } from './recipe-actions';
import { RecipeOpen } from './recipe-open';
import { RuntimeDiagnostics } from './runtime-diagnostics';
import { SceneLookControls } from './scene-look-controls';
import type { SourceMarker } from './source-marker-overlay';
import { planSourceMarkers } from './source-marker-plan';
import { Sources } from './sources';
import type { SpatialCanvasGesture } from './spatial-canvas-gesture';
import type { SpatialEditPlanRequest } from './spatial-edit-plan';
import { SideTag, SplitViewControls, useSplitLayout } from './split-view';
import { DiagnosticsReadout, ThresholdDock } from './threshold-dock';
import { ToolStrip } from './tool-strip';
import { WebGpuRequired } from './webgpu-required';
import { FieldHistogram } from './xray-panels';

import './main-explorer.css';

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
  return accepted.appearanceAvailability[appearance];
}

function isWebGpuUnavailableStartup(error: unknown): boolean {
  return error instanceof Error && 'code' in error && error.code === 'webgpu-unavailable';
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
    ? controller.getDisplayControls(requestedPolicy.output)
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
      update: displayedCommit.generation.update,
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
    // 'custom' and ids of presets since removed (old saves) name no preset: a Custom look with its own settings.
    if (!lookPresets.some((item) => item.id === id)) {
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
      controller.frame(now);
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
      const step = controller.undoLabel;
      controller.undo();
      flash(step ? `Undo: ${step}` : 'Undo');
    }
  };
  const redo = () => {
    if (controller.canRedo) {
      const step = controller.redoLabel;
      controller.redo();
      flash(step ? `Redo: ${step}` : 'Redo');
    }
  };
  useExplorerHotkeys({
    busy,
    living: activeMode === 'living',
    comparing: comparisonBinding !== null,
    toolReason,
    undo,
    redo,
    togglePlaying: () => void handleIntent({ kind: 'playing', value: !workspace.playback.playing }),
    flip: () => flash(`Showing ${split.flip()}`),
    selectTool: (tool) => void handleIntent({ kind: 'tool', tool }),
    boostPress: () => controller.boostPress(),
    boostRelease: () => controller.boostRelease(),
    boostCancel: () => controller.boostCancel(),
  });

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
    {
      id: 'look',
      label: 'Look',
      content: (
        <>
          <LookPanel {...panelProps} />
          <DisplayControls
            display={controller.display.value}
            onChange={(display) => controller.setDisplay(display)}
          />
          <FastForwardControls
            settings={controller.fastForward.value}
            onChange={(settings) => controller.setFastForward(settings)}
          />
        </>
      ),
    },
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
                  {cell.observation.available ? (
                    <>
                      <p>
                        Cell {cell.cell.join(', ')} · case {cell.observation.code}
                        {' · threshold '}
                        {formatSampleValue(cell.threshold)}
                      </p>
                      <p>{cell.observation.corners?.map(formatSampleValue).join(' · ')}</p>
                      <p>{cell.observation.segmentCount} marching-squares segments</p>
                    </>
                  ) : (
                    <p>
                      Cell {cell.cell.join(', ')}{' '}
                      {cell.observation.offScreen ? 'is off-screen' : 'has no value here'}
                    </p>
                  )}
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
          <XRaySection
            toggle={check(
              'Show X-ray over the art',
              workspace.xray === true,
              (value) => controller.handle({ kind: 'xray', value }),
              busy,
              'Grid, point classes, sample values and the real marching squares threshold line, on scalar views',
            )}
            panels={<FieldHistogram {...panelProps} />}
          >
            {check(
              'Fix grid to zoom 1 area',
              workspace.fixedGrid === true,
              (value) => controller.handle({ kind: 'fixed-grid', value }),
              busy,
            )}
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
              output={controller.output.value}
              drawMs={controller.drawMs.value}
              average={{ updateMs: controller.updateMs.value, stages: controller.stageMs.value }}
              readback={controller.lastReadback.value}
              gpu={{
                supported: controller.gpuTimingSupported.value,
                withheld: controller.gpuTimingWithheld.value,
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
          </XRaySection>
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
          <ToolStrip
            workspace={workspace}
            onIntent={handleIntent}
            toolAvailability={toolReason}
            busy={busy}
            reachedSpeed={controller.reachedSpeed.value}
            boostSpeed={controller.boost.value}
          >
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
          <ColorScale {...panelProps} />
          <DiagnosticsReadout
            diagnostics={{
              fps: controller.fps.value,
              timings:
                controller.updateMs.value !== null
                  ? `${formatSampleValue(controller.updateMs.value)} ms/update${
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
export function mountMainExplorer(
  element: HTMLElement,
  initial?: ReturnType<typeof initialMainRecipe>,
  displayStorage?: DisplayStorage,
) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 320;
  canvas.setAttribute('aria-label', 'Rendered field');
  const controller = new MainController(canvas, initial ?? initialMainRecipe(), displayStorage);
  render(
    <MainExplorer controller={controller} canvas={canvas} locationNavigation={initial === undefined} />,
    element,
  );
  return {
    controller,
    dispose() {
      // Stop the session first: it unconfigures the canvas, which must still be in the document then.
      controller.dispose();
      render(null, element);
    },
  };
}
