import { batch, computed, signal, type ReadonlySignal, type Signal } from '@preact/signals';

import {
  compositionTransformPoint,
  inverseCompositionFrame,
  sameCompositionValue,
  type CompositionFrame,
} from '../composition';
import {
  browserStorage,
  clampDisplay,
  loadDisplay,
  saveDisplay,
  type DisplaySettings,
  type DisplayStorage,
} from '../display';
import {
  clampFastForward,
  loadFastForward,
  saveFastForward,
  type FastForwardSettings,
} from '../fast-forward';
import { sourceFormulas } from '../field';
import { shapeKinds, shapeNames } from '../fields/shape-field';
import {
  copyLook,
  createLook,
  fitLook,
  remapLookFieldRefs,
  withoutUnavailableRefs,
  resolve as resolveQuantity,
  type LookReference,
} from '../looks';
import { analyticSetupOverview } from '../model/analytic-setup-preset';
import { cityShakesSoil, wholeCity } from '../model/city-block';
import {
  defaultOrbitalModelTimeRate,
  newOrbitalScale,
  orbitalPresets,
  defaultOrbitalSlice,
  type Axes3,
} from '../model/complex-field';
import {
  desktopComparePairs,
  desktopPresetFamilies,
  desktopShowPresets,
  openingPresetId,
  globalLookPreset,
  gravitySetupChoices,
  scalarSetup,
  scalarSetupBaseline,
  scalarSetupTarget,
  scalarShowLook,
} from '../model/desktop-preset-catalogue';
import { defaultEmitterDetail, openSpaceSpeed } from '../model/emitter';
import {
  fieldGroupMemberMotion,
  fieldDocumentVersion,
  fieldOutputDistanceAccuracy,
  fieldOutputAvailable,
  fieldOutputUnits,
  hasWetShoreline,
  sceneGrids,
  type FieldDocument,
  type FieldGroupDefinition,
  type FieldObjectDefinition,
  type GridFieldObject,
} from '../model/field-document';
import {
  addGroupPlacement,
  addPlacement,
  applyFieldEdits,
  isPresentationEdit,
  combineAmplitudeGroupOperations,
  duplicateObjectsOperations,
  fieldEditTargets,
  type AddPlacement,
  type FieldEditOperation,
} from '../model/field-edits';
import { allocateFieldSubtreeIds, remapFieldRef, remapFieldSubtree } from '../model/field-ids';
import { fieldRefKey, type AmplitudeUnit, type FieldRef, type ScalarUnit } from '../model/field-output';
import { hasRemixableFieldScalars, remixFieldDocument } from '../model/field-remix';
import {
  createFieldScene,
  fieldScenePresets,
  sceneLookReference as createSceneLookReference,
} from '../model/field-scenes';
import {
  activeView,
  activeViews,
  copyScalarPolicy,
  defaultMainWorkspace,
  defaultScalarPolicy,
  policyOf,
  subjectPolicy,
  viewQuantities,
  copySceneViewState,
  copyWorkspaceView,
  editedScalarPolicy,
  removableView,
  scalarChannelKey,
  viewGridKey,
  withAddedView,
  withBrushValue,
  withArtContourMode,
  withDiagram,
  withEditHandles,
  withFittedCamera,
  withKeepCurrentLook,
  withPlaying,
  withReferencePhase,
  withRetainedViews,
  withSelectedOutput,
  withViewFixedGrid,
  withViewLook,
  withViewLookChanges,
  withViewSamples,
  withViewXray,
  withViewThresholdQuantity,
  withEligibleThreshold,
  withEligibleLineProbe,
  speedRange,
  withLoop,
  withSpeed,
  withTool,
  withZoom,
  viewScalars,
  viewScalarPolicyQuantities,
  withPolicy,
  type MainWorkspace,
  type SceneViewState,
  type ProbeWorkspace,
  type ScalarPolicy,
  type ViewQuantities,
  type WorkspaceView,
} from '../model/field-workspace';
import { tubeLayout } from '../model/gas-tube-scene';
import { dropPlanet, sandboxSystem, type GravityOrbitSpeed } from '../model/gravity-orbit';
import { gasInflows, gridCellTransform, gridLattice, gridSolverRows } from '../model/grid-field';
import { gridSetupChoices } from '../model/grid-setup-preset';
import { harbourMiddle } from '../model/harbour-scene';
import { dropTestBody, isTestBody, lagrangeSystem, startTurning } from '../model/lagrange';
import { barMagnet } from '../model/magnet-scenes';
import { createPaintedPattern, resamplePaintedProducer } from '../model/painted-patterns';
import { plasticRoom, plasticView } from '../model/plastic';
import { kindOf, typeOf } from '../model/quantity';
import { quantumSetupOverview } from '../model/quantum-setup-preset';
import { radarAim, radarScreen } from '../model/radar-scene';
import { rainReach, rainScreen, slantedKm } from '../model/rain';
import { addShower } from '../model/rain-scene';
import { scalarObjectDefaults } from '../model/scalar-document';
import type { ProbePoint } from '../model/scalar-probes';
import { mutateAmountPercent } from '../model/scalar-remix';
import { openingSceneId, sceneLeads } from '../model/scene-catalog';
import { convertSceneDefinition } from '../model/scene-document';
import type { SceneHearing } from '../model/scene-hearing';
import { planMorph, type MorphShowing, type MorphStep } from '../model/scene-morph';
import { startEvent } from '../model/scene-play';
import { copySceneCallout, decorKinds, type DecorKind } from '../model/scene-presentation';
import { needsFlat, sceneTilt } from '../model/scene-relief';
import { shipClear, shipView } from '../model/ship';
import { SlowMotion } from '../model/slow-motion';
import { windSpace } from '../model/solar-wind-scene';
import type { FieldSymmetry } from '../model/symmetry';
import { setMoon, tidalSystem } from '../model/tide';
import { tiltEye, tiltedView, tiltPitchLimit, type TiltedCloud, type ViewTilt } from '../model/view-tilt';
import {
  createViewTransform,
  measuredViewRaster,
  type ViewPoint,
  type ViewTransform,
  type ViewRaster,
  type ViewFrame,
} from '../model/view-transform';
import { waveOverviewGrid, waveSetupOverview } from '../model/wave-setup-preset';
import {
  FieldSession,
  FieldSessionError,
  type AutoSnap,
  type FieldCapturePanes,
  type FieldCaptureView,
  type FieldLensFocusObservation,
  type FieldFrame,
  type FieldLookPreview,
  type FieldSessionCommit,
  type FieldSessionCompiling,
  type FieldSessionDiagnostics,
  type FieldSessionObserveSpec,
  type FieldSessionUpdateTimings,
  type FieldSubmittedView,
  type FieldSurfaceId,
  type FieldSessionOutput,
  type FieldSessionWorkspaceResult,
  type FieldScalarPolicyUpdate,
  type RestartMode,
  type WaveRectangle,
} from '../runtime/field-session';
import type {
  FieldGpuScalarFrameIdentity,
  FieldGpuScalarFrameObservation,
} from '../runtime/field-webgpu-queries';
import { fixedStepsPerSecond } from '../runtime/fixed-steps';
import { magnetPieceLimit } from '../runtime/magnet-table';
import {
  createSpatialState,
  resolvedMotions,
  spatialWorldFrames,
  type MotionGroup,
} from '../runtime/spatial-state';
import type { OutputReport } from '../runtime/webgpu-context';
import type { WebGpuProfilerSample, WebGpuProfilerStamp } from '../runtime/webgpu-profiler';
import { createScene } from '../scenes';
import { captureCanvas, captureCanvasPane } from './canvas-capture';
import { currentEditOrigin, flashRefusedEditOrigins } from './edit-origin';
import {
  FieldCommandQueue,
  rejectEdits,
  resolveEdits,
  type PendingEdit,
  type PendingHistory,
  type PropertyGesture,
  type Replacement,
} from './field-command-queue';
import { canCollectFieldEdit } from './field-edit-gesture';
import { FieldHistory } from './field-history';
import { publishedViewOutput } from './field-probe-plan';
import { gridSizeRefusal, type GridSizeRefusal } from './grid-size-refusal';
import { lookDifferences } from './look-preset-differences';
import type { MainControlIntent } from './main-controls';
import { descendants, withFollowedOutputs } from './output-choices';
import { PaintController, type PaintedProducer } from './paint-controller';
import type { PaintPoint } from './paint-stroke';
import { ProbeCoordinator } from './probe-coordinator';
import { PropertyGestureRecorder } from './property-gesture-recorder';
import {
  prepareRecordPlate,
  recordPlateFits,
  recordPlateGrid,
  recordPlateOperations,
  recordPlatePlacement,
  type RecordPlateDraft,
  type RecordPlateTarget,
} from './record-plate';
import { paintCapturedPresentation } from './scene-capture-artwork';
import { bubblesMovedBy, gridsStartedBy } from './source-marker-plan';
import { ValueLabelCoordinator } from './value-label-coordinator';

/** Probes on a view the active mode no longer has go, with the recording on the point. */
function withoutDanglingProbes(workspace: MainWorkspace): MainWorkspace {
  const ids = activeViews(workspace).map((view) => view.id);
  const { point, line, loop } = workspace.probes;
  const keptPoint = point && ids.includes(point.view) ? point : null,
    keptLine = line && ids.includes(line.view) ? line : null,
    keptLoop = loop && ids.includes(loop.view) ? loop : undefined;
  return keptPoint === point && keptLine === line && keptLoop === loop
    ? workspace
    : {
        ...workspace,
        probes: {
          point: keptPoint,
          line: keptLine,
          ...(keptLoop && { loop: keptLoop }),
          recording: keptPoint ? workspace.probes.recording : false,
        },
      };
}
function objectIn(root: FieldObjectDefinition, id: string): FieldObjectDefinition | undefined {
  return root.id === id
    ? root
    : root.kind === 'group'
      ? root.children.map((child) => objectIn(child, id)).find(Boolean)
      : undefined;
}
export function sceneReplacesViewLayout(scene: { carriesViews?: true }, keepCurrentLook: boolean) {
  return scene.carriesViews === true && !keepCurrentLook;
}

export function initialMainRecipe(
  sceneId = openingSceneId,
  seed = 17,
): { document: FieldDocument; workspace: MainWorkspace; carriesViews?: true } {
  const fieldPreset = fieldScenePresets.find((preset) => preset.id === sceneId);
  if (fieldPreset) {
    return createFieldScene(fieldPreset.id, seed);
  }
  const scene = createScene(sceneId, seed),
    converted = convertSceneDefinition(scene);
  const group = (id: string, children: readonly FieldObjectDefinition[]): FieldGroupDefinition => ({
    ...scalarObjectDefaults(id),
    kind: 'group',
    motion: { mode: 'still' },
    memberMotion: { mode: 'still' },
    aggregate: null,
    children,
  });
  const document: FieldDocument = {
    format: 'nablab',
    version: fieldDocumentVersion,
    ...(sceneId === 'kaleido-droplets' ? { symmetry: { mirrors: 6, twins: 'same' as const } } : {}),
    root: group('$document', [converted.root]),
  };
  const look = createLook('color-field', scene);
  const scalar = desktopPresetFamilies.scalar;
  const openingShow =
    sceneId === openingSceneId
      ? scalarShowLook(scalar.views.find((preset) => preset.default)!.id, scene, sceneId)
      : undefined;
  const openingSetup =
    sceneId === openingSceneId
      ? scalarSetup(scalar.setups.find((preset) => preset.default)!.id, converted.root)
      : undefined;
  const base = defaultMainWorkspace(converted.root.id, openingShow?.look ?? look);
  return {
    document: openingSetup ? applyFieldEdits(document, openingSetup.operations).document : document,
    workspace: {
      ...base,
      playback: {
        playing: scene.running,
        speed: scene.speed,
        ...(scene.loop ? { loop: scene.loop } : {}),
      },
      ...(sceneId === 'contour-lab'
        ? {
            analysisPresetOverride: { preset: 'contour-lab' as const, samples: 16 as const },
          }
        : {}),
      viewState: {
        ...base.viewState,
        views: base.viewState.views.map((view) => ({
          ...view,
          lookId: openingShow?.existing ?? 'color-field',
          ...(openingShow ? { showPresetId: openingShow.key } : {}),
          ...viewQuantities(view.subject, {
            ...(subjectPolicy(view) ?? defaultScalarPolicy()),
            threshold: scene.threshold,
            autoThreshold: scene.autoThreshold,
            rangeMode: scene.autoThreshold ? ('auto' as const) : ('manual' as const),
            autoRule: scene.autoRule,
            autoFraction: scene.autoFraction,
            bounds: { ...scene.bounds },
            ambiguity: scene.ambiguity,
            ...(scene.breathe ? { breathe: { ...scene.breathe } } : {}),
          }),
        })),
        provenance: { kind: 'preset', id: sceneId, seed },
      },
    },
  };
}
function findFieldObject(node: FieldObjectDefinition, id: string): FieldObjectDefinition | undefined {
  if (node.id === id) {
    return node;
  }
  if (node.kind === 'group') {
    for (const child of node.children) {
      const found = findFieldObject(child, id);
      if (found) {
        return found;
      }
    }
  }
  return undefined;
}
function findEnabledFieldObject(
  node: FieldObjectDefinition,
  id: string,
  ancestorsEnabled = true,
): Readonly<{ node: FieldObjectDefinition; enabled: boolean }> | undefined {
  const enabled = ancestorsEnabled && node.enabled;
  if (node.id === id) {
    return { node, enabled };
  }
  if (node.kind === 'group') {
    for (const child of node.children) {
      const found = findEnabledFieldObject(child, id, enabled);
      if (found) {
        return found;
      }
    }
  }
  return undefined;
}
/** The setup that picking a catalogue scene gives, from the setup it is picked over. */
export function sceneOpening(
  id: string,
  seed: number,
  retainedDocument: FieldDocument,
  previous: MainWorkspace,
) {
  const incoming = initialMainRecipe(id, seed);
  const source = incoming.document.root;
  const ids = allocateFieldSubtreeIds(source.children, new Set([retainedDocument.root.id]));
  // The scene's mirror lines and slice rate replace the retained ones: present sets them, absent removes them.
  const {
    symmetry: _retainedSymmetry,
    sliceRate: _retainedSliceRate,
    props: _retainedProps,
    callouts: _retainedCallouts,
    ...retainedBase
  } = retainedDocument;
  const document: FieldDocument = {
    ...retainedBase,
    ...(incoming.document.symmetry ? { symmetry: incoming.document.symmetry } : {}),
    ...(incoming.document.sliceRate === undefined ? {} : { sliceRate: incoming.document.sliceRate }),
    ...(incoming.document.props === undefined ? {} : { props: incoming.document.props }),
    ...(incoming.document.callouts === undefined
      ? {}
      : { callouts: incoming.document.callouts.map((callout) => copySceneCallout(callout, ids)) }),
    root: {
      ...retainedDocument.root,
      children: source.children.map((child) => remapFieldSubtree(child, ids)),
    },
  };
  const remap = (view: WorkspaceView) => ({
    subject: remapFieldRef(view.subject, ids),
    thresholdQuantity: view.thresholdQuantity && remapFieldRef(view.thresholdQuantity, ids),
    policies: view.policies.map(({ quantity, policy }) => ({
      quantity: remapFieldRef(quantity, ids),
      policy: copyScalarPolicy(policy),
    })),
  });
  const { analysisPresetOverride: _override, ...retained } = previous;
  const incomingSceneViews = incoming.workspace.viewState.views;
  const sceneViews = incomingSceneViews.map((view) => ({
      ...view,
      look: remapLookFieldRefs(view.look, ids),
    })),
    sceneQuantities = remap(sceneViews[0]),
    reference = createSceneLookReference(id, seed, retainedDocument.root.id);
  const incomingIndex = new Map(descendants(document.root).map((node) => [node.id, node]));
  const prior = previous.viewState.provenance;
  const priorScene = prior.kind === 'preset' ? prior.id : undefined;
  const priorReference = createSceneLookReference(
    priorScene ?? openingSceneId,
    prior.kind === 'preset' ? prior.seed : 17,
    retainedDocument.root.id,
  );
  const priorIndex = new Map(descendants(retainedDocument.root).map((node) => [node.id, node]));
  const recommended = {
    look: createLook('recommended', reference),
    lookId: 'recommended',
    showPresetId: openingPresetId,
  };
  const keepsEditedLook = (view: WorkspaceView) => {
    if (view.lookId !== 'custom') {
      return false;
    }
    const object = priorIndex.get(view.subject.object);
    const preset =
      globalLookPreset(view.showPresetId, priorReference) ??
      (object &&
        view.showPresetId &&
        desktopShowPresets({
          root: retainedDocument.root,
          subject: view.subject,
          object,
          available: (ref) => fieldOutputAvailable(priorIndex, ref),
          reference: priorReference,
          sceneId: priorScene,
        }).find(({ key }) => key === view.showPresetId));
    return !preset || lookDifferences(fitLook(preset.look, view.subject), view.look, view.subject).length > 0;
  };
  const rebuilt = (view: WorkspaceView, subject: FieldRef) => {
    const global = globalLookPreset(view.showPresetId ?? `look/${view.lookId}`, reference);
    if (global) {
      return { look: global.look, lookId: global.lookId, showPresetId: global.key };
    }
    if (view.showPresetId) {
      const object = incomingIndex.get(subject.object);
      const preset =
        object &&
        desktopShowPresets({
          root: document.root,
          subject,
          object,
          available: (ref) => fieldOutputAvailable(incomingIndex, ref),
          reference,
          sceneId: id,
        }).find(({ key }) => key === view.showPresetId);
      return preset ? { look: preset.look, lookId: preset.lookId, showPresetId: preset.key } : recommended;
    }
    return { look: view.look, lookId: view.lookId };
  };
  // A scene carrying views sets them, each with its output and Look, unless Keep current look is on (fx-4udlg).
  // Otherwise views keep their count, contour mode, density, Fix grid and X-ray, and show the scene's output with
  // its policy; without Keep current look, A takes the scene's Look and preset Looks are rebuilt (fx-042zc).
  // Views the scene left behind brought along leave with it; adding or removing one makes the layout yours.
  const priorRecipe = priorScene === undefined ? undefined : initialMainRecipe(priorScene);
  const leavesSceneViews =
    priorRecipe !== undefined &&
    sceneReplacesViewLayout(priorRecipe, previous.keepCurrentLook) &&
    sameCompositionValue(
      previous.viewState.views.map((view) => view.id),
      priorRecipe.workspace.viewState.views.map((view) => view.id),
    );
  const setsViews = leavesSceneViews || sceneReplacesViewLayout(incoming, previous.keepCurrentLook);
  const views = (
    setsViews
      ? sceneViews.map(({ showPresetId, ...view }) => {
          const quantities = remap(view);
          const look =
            showPresetId || incoming.carriesViews
              ? rebuilt({ ...view, showPresetId }, quantities.subject)
              : recommended;
          return { ...view, ...quantities, ...look };
        })
      : previous.viewState.views.map((sourceView, index) => {
          const { showPresetId, ...view } = sourceView;
          const keep = previous.keepCurrentLook || (index > 0 && keepsEditedLook(sourceView));
          const look = keep
            ? { look: view.look, lookId: view.lookId }
            : index === 0
              ? sceneViews[0].showPresetId
                ? rebuilt(sceneViews[0], sceneQuantities.subject)
                : recommended
              : rebuilt({ ...view, showPresetId }, sceneQuantities.subject);
          return {
            ...view,
            ...sceneQuantities,
            ...look,
            ...(keep && showPresetId ? { showPresetId } : {}),
          };
        })
  )
    // Each view's Look is fitted to the output it now shows (Q4), so a kept or rebuilt Look draws there. A kept
    // Look may name an object of the scene left behind; the session refuses a Look it cannot resolve.
    .map((view) => {
      const look = withoutUnavailableRefs(view.look, (ref) => fieldOutputAvailable(incomingIndex, ref));
      return withEligibleThreshold({ ...view, look: fitLook(look, view.subject) });
    });
  const mode: SceneViewState = {
    provenance: incoming.workspace.viewState.provenance,
    views,
    inspectedCell: null,
  };
  const aggregate = incoming.workspace.scalarAggregate;
  // Views a scene couldn't set don't take its probe either.
  const authoredPoint = incoming.carriesViews && !setsViews ? null : incoming.workspace.probes.point;
  const pointView = authoredPoint && views[sceneViews.findIndex(({ id }) => id === authoredPoint.view)];
  const authoredLoop = incoming.workspace.probes.loop;
  const loopView = authoredLoop && views[sceneViews.findIndex(({ id }) => id === authoredLoop.view)];
  const authoredLine = incoming.workspace.probes.line;
  const lineView = authoredLine && views[sceneViews.findIndex(({ id }) => id === authoredLine.view)];
  const workspace = withEligibleLineProbe({
    ...retained,
    camera: incoming.workspace.camera,
    scalarAggregate: aggregate === null ? null : (ids.get(aggregate) ?? aggregate),
    viewState: mode,
    selection: incoming.workspace.selection.map((id) => ids.get(id) ?? id),
    probes: {
      point: authoredPoint && pointView ? { ...authoredPoint, view: pointView.id } : null,
      ...(authoredLoop && loopView && { loop: { ...authoredLoop, view: loopView.id } }),
      line:
        authoredLine && lineView
          ? {
              ...authoredLine,
              view: lineView.id,
              ...(authoredLine.quantity ? { quantity: remapFieldRef(authoredLine.quantity, ids) } : {}),
            }
          : null,
      recording: !!pointView && incoming.workspace.probes.recording,
    },
    playback: incoming.workspace.playback,
    tool: 'pan',
    ...(incoming.workspace.analysisPresetOverride
      ? { analysisPresetOverride: incoming.workspace.analysisPresetOverride }
      : {}),
  });
  return { document, workspace, setsViews };
}
type OpeningView = Readonly<{ camera: MainWorkspace['camera']; frame: ViewFrame }>;
/** How long the picture takes to lie down or get up. */
const tiltMoveMs = 600;
const openCloud = (cloud: TiltedCloud): TiltedCloud => {
  const { opened: _, ...open } = cloud;
  return open;
};
/** The camera a scene opens with, and how far its running grids (else the scene square) reach from it. */
export function openingView(document: FieldDocument, { camera }: MainWorkspace): OpeningView {
  const frames = spatialWorldFrames(document.root, createSpatialState(document.root));
  const boxes = sceneGrids(document).flatMap(({ node, running }) => {
    const frame = running && frames.get(node.id);
    if (!frame) {
      return [];
    }
    // A wind tunnel and open air run past the picture on purpose, so only the middle with its bodies has to stay clear.
    const middle: readonly (string | undefined)[] = [
        'wind-tunnel',
        'blast-field',
        'district',
        'flight',
        'boom-field',
        'shock-tube-window',
      ],
      extent =
        node.appearance === 'storm-valley'
          ? { width: 2, height: 1 }
          : node.appearance === 'harbour'
            ? harbourMiddle
            : middle.includes(node.appearance)
              ? { width: 1, height: 0.6 }
              : node.appearance === 'storm-land'
                ? // Its clouds stand higher than the land goes back.
                  { width: 1, height: 0.68 }
                : node.appearance === 'plates'
                  ? // The fault creeps along at both ends of the grid, which stay out of sight.
                    { width: 0.69, height: 0.38 }
                  : node.grid.extent;
    const width = (frame.size * extent.width) / 2,
      height = (frame.size * extent.height) / 2;
    if (node.appearance === 'blast-field') {
      // From the charge to the house.
      const x = (at: number) => frame.x + frame.size * (at - 0.5);
      return [{ left: x(0.17), right: x(1.25), top: frame.y, bottom: frame.y + height }];
    }
    if (node.appearance === 'glass-tube') {
      // The gauges stand above the tube and the screen below it.
      const y = (at: number) => frame.y + frame.size * (at - 0.5);
      return [
        {
          left: frame.x - 1.06 * width,
          right: frame.x + 1.06 * width,
          top: y(tubeLayout.top),
          bottom: y(tubeLayout.bottom),
        },
      ];
    }
    if (node.appearance === 'stressed-plastic') {
      // The light table round it, and the bench below.
      const { left, right, top, bottom } = plasticRoom;
      return [
        {
          left: frame.x + frame.size * (left - 0.5),
          right: frame.x + frame.size * (right - 0.5),
          top: frame.y - frame.size * (top - plasticView.ny / plasticView.nx / 2),
          bottom: frame.y - frame.size * (bottom - plasticView.ny / plasticView.nx / 2),
        },
      ];
    }
    if (node.appearance === 'earth-in-wind') {
      // The wind comes from beyond the grid; above, below and behind it the grid's edges stay out of sight.
      const unit = frame.size / (windSpace.right - windSpace.left),
        earth = frame.x - width - windSpace.left * unit;
      return [
        {
          left: earth - 9 * unit,
          right: earth + (windSpace.right - 0.5) * unit,
          top: frame.y - windSpace.clear * unit,
          bottom: frame.y + windSpace.clear * unit,
        },
      ];
    }
    if (node.appearance === 'ship') {
      const place = (at: number, middle: number) => (frame.size * (at - middle)) / shipView.width,
        x = (at: number) => frame.x + place(at, shipView.width / 2),
        y = (at: number) => frame.y + place(at, shipView.height / 2);
      return [
        {
          left: x(shipClear.left),
          right: x(shipClear.right),
          top: y(shipClear.top),
          bottom: y(shipClear.bottom),
        },
      ];
    }
    // The two gauges of a gas stand on its box.
    const gauges = node.grid.solver === 'gas' && node.appearance === 'gas-box' ? 0.2 * frame.size : 0,
      // A radar's screen stands beside its air.
      screen =
        (node.appearance === 'radar-range' ? radarScreen : node.appearance === 'weather' ? rainScreen : 0) *
        frame.size,
      // The brass frame around a cloud chamber; its coil may go behind the controls.
      rim = node.appearance === 'cloud-chamber' ? 0.066 * frame.size : 0;
    return [
      {
        left: frame.x - width - rim,
        right: frame.x + width + screen + rim,
        top: frame.y - height - gauges - rim,
        bottom: frame.y + height + rim,
      },
    ];
  });
  const box = boxes.length
    ? {
        left: Math.min(...boxes.map(({ left }) => left)),
        right: Math.max(...boxes.map(({ right }) => right)),
        top: Math.min(...boxes.map(({ top }) => top)),
        bottom: Math.max(...boxes.map(({ bottom }) => bottom)),
      }
    : { left: 0, right: 1, top: 0, bottom: 1 };
  return {
    camera,
    frame: {
      left: (camera.x - box.left) * camera.zoom,
      right: (box.right - camera.x) * camera.zoom,
      top: (camera.y - box.top) * camera.zoom,
      bottom: (box.bottom - camera.y) * camera.zoom,
      // An open sea, open space or the land over a fault goes on past the window.
      ...(sceneGrids(document).some(
        ({ node, running }) =>
          running &&
          (node.appearance === 'open-space' ||
            node.appearance === 'plates' ||
            node.appearance === 'earth-in-wind' ||
            (node.grid.solver === 'shallow-water' && node.grid.edges === 'open')),
      ) && { fills: true as const }),
    },
  };
}
type AuthoredSceneBaseline = {
  opening: OpeningView;
  origin: Replacement['origin'];
  root: FieldGroupDefinition;
  props: FieldDocument['props'];
  callouts: FieldDocument['callouts'];
  viewState: SceneViewState;
  scalarAggregate: string | null;
  playback: MainWorkspace['playback'];
  analysisPresetOverride: MainWorkspace['analysisPresetOverride'];
};
/** A view's subject and policies, copied from `scene` (a view keeps its own contour mode). */
function quantitiesOf(scene: ViewQuantities): ViewQuantities {
  return viewQuantities(scene.subject, subjectPolicy(scene));
}
export type EffectiveScalarControls = Readonly<{
  identity: FieldGpuScalarFrameIdentity;
  queryRevision: number;
  threshold: number;
  /** The threshold swept by Breathe, as drawn; equals `threshold` with Breathe off. */
  level: number;
  bounds: Readonly<{ min: number; max: number }>;
  step: number;
  fieldRange?: Readonly<{ min: number; max: number }>;
  statistics: FieldGpuScalarFrameObservation['statistics'];
}>;
type PendingScalarPolicy = {
  revision: number;
  threshold?: { revision: number; value: number };
  bounds?: { revision: number; value: Readonly<{ min: number; max: number }> };
};
type SentScalarPolicy = { revision: number; thresholdRevision?: number; boundsRevision?: number };
export type RecipeSnapshot = Readonly<{ document: FieldDocument; workspace: MainWorkspace }>;
export type RendererRecoverySetup = RecipeSnapshot &
  Readonly<{
    baseline: AuthoredSceneBaseline | undefined;
    history: FieldHistory;
    selectedViews: readonly number[];
    carriedViewLoads: number;
  }>;
type DepartureCapture = Readonly<{ still: string | null; morph: boolean }>;
type SceneDeparture = {
  setup: RecipeSnapshot;
  showing: MorphShowing;
  capture: Promise<DepartureCapture>;
  accepted: boolean;
};
type SceneGlide = {
  step: (e: number) => MorphStep;
  document: FieldDocument;
  landing: MorphStep;
  landedEdits: boolean;
  landingCameraRevision?: number;
};
type ExecutedScalarOutput = Readonly<{
  session: number;
  document: number;
  latticeId: number;
}>;
export type PresentedFieldScene = Readonly<{
  document: FieldDocument;
  workspace: MainWorkspace;
  commit: FieldSessionCommit;
  view: ViewTransform;
  submitted: FieldSubmittedView;
}>;

/** A computed that keeps its value while the next one equals it, so its readers re-render only on a real change. */
function steady<T>(read: () => T): ReadonlySignal<T> {
  let last: T;
  return computed(() => {
    const next = read();
    return (last = sameCompositionValue(last, next) ? last : next);
  });
}

/** One bounded intent pump, separate from the session's sole simulation clock/publication. */
const READOUT_WINDOW_MS = 2000;
/** Wall time one frame may measure: a stall slips instead of catching up. */
const MAX_FRAME_SECONDS = 0.1;
/** Scene time one frame may carry, so a frame stays responsive at any Speed. */
const MAX_SCENE_SECONDS_PER_FRAME = 2;
/** How much faster than its Speed a scene runs through its lead (model/scene-catalog.ts). */
const LEAD_FACTOR = 4;
/** The rate reached is shown only under this share of Speed, so jitter does not flash it. */
const REACHED_SHOWN_BELOW = 0.9;

/** How far a duplicate sits from its original, in its parent's frame. */
const duplicateOffset = { x: 0.03, y: 0.03 };
/** The Emitter and Ideal wave Add defaults share one wavelength. */
const defaultAddedWaveLength = 0.1;

type ReplacedLook = Pick<WorkspaceView, 'look' | 'lookId' | 'showPresetId'>;
type ReplacedLooks = ReadonlyMap<number, ReplacedLook>;

export class MainController {
  private readonly outputIndex = computed(
    () => new Map(descendants(this.document.value.root).map((node) => [node.id, node])),
  );
  private sceneLookCache?: Readonly<{
    id: string;
    seed: number;
    rootId: string;
    reference: LookReference;
  }>;
  readonly outputAvailable = (ref: FieldRef) => this.outputUnits(ref) !== undefined;
  get activeSceneLookReference(): LookReference {
    const document = this.document.value;
    const provenance = this.acceptedWorkspace.viewState.provenance,
      id = provenance.kind === 'preset' ? provenance.id : openingSceneId,
      seed = provenance.kind === 'preset' ? provenance.seed : 17,
      rootId = document.root.id;
    if (
      this.sceneLookCache?.id === id &&
      this.sceneLookCache.seed === seed &&
      this.sceneLookCache.rootId === rootId
    ) {
      return this.sceneLookCache.reference;
    }
    const reference = createSceneLookReference(id, seed, rootId);
    this.sceneLookCache = { id, seed, rootId, reference };
    return reference;
  }
  showPresetsFor(view: WorkspaceView, reference: LookReference, sceneId?: string) {
    const object = this.outputIndex.value.get(view.subject.object);
    if (!object) {
      return [];
    }
    return desktopShowPresets({
      root: this.document.value.root,
      subject: view.subject,
      object,
      available: this.outputAvailable,
      reference,
      sceneId,
    });
  }
  private comparisonWorkspace() {
    const workspace = this.workspace.value;
    return this.solo ? this.withoutSolo(workspace, this.solo) : workspace;
  }
  comparePairs(workspace = this.comparisonWorkspace()) {
    if (this.replacementPending.value || this.commands.replacementQueued) {
      return [];
    }
    const targets = activeViews(workspace).filter(({ id }) => this.viewSelection.includes(id));
    if (targets.length > 2) {
      return [];
    }
    const document = this.document.value;
    const provenance = this.acceptedWorkspace.viewState.provenance;
    const sceneId = provenance.kind === 'preset' ? provenance.id : undefined;
    const reference = this.activeSceneLookReference;
    const objectById = (id: string) => this.outputIndex.value.get(id);
    const context = (view: WorkspaceView) => {
      const subject = view.subject;
      const object = objectById(subject.object);
      return (
        object && {
          root: document.root,
          subject,
          object,
          available: this.outputAvailable,
          reference,
          sceneId,
        }
      );
    };
    const first = context(targets[0]);
    const second = targets[1] ? context(targets[1]) : first;
    return first && second ? desktopComparePairs(document, first, second, objectById) : [];
  }
  inspectedSetup(id: string, emitter?: string) {
    const document = this.document.value;
    const { root } = document;
    const found = id !== root.id && findEnabledFieldObject(root, id);
    if (!found || !found.enabled) {
      return;
    }
    const target = found.node;
    if (target.kind === 'grid') {
      if (target.grid.solver === 'wave') {
        const overview = waveSetupOverview(root, target, emitter);
        return {
          object: id,
          choices: overview.choices,
          applied: overview.applied,
          emitters: overview.emitters,
          otherEmitter:
            target.setupBoundTargetId !== undefined && target.setupBoundTargetId !== overview.emitter?.id,
        };
      }
      if (target.grid.solver === 'quantum') {
        const { choices, applied } = quantumSetupOverview(document, target);
        return { object: id, choices, applied };
      }
      const choices = gridSetupChoices(target.grid);
      return choices.length
        ? { object: id, choices, applied: choices.find((choice) => choice.id === target.setupPresetId) }
        : undefined;
    }
    const analytic = analyticSetupOverview(root, id);
    if (analytic) {
      return {
        object: analytic.anchor.id,
        choices: analytic.choices,
        applied: analytic.applied,
      };
    }
    const gravity = gravitySetupChoices(root, id);
    if (gravity) {
      return { object: id, choices: gravity.choices, applied: gravity.setup };
    }
    const group = scalarSetupTarget(root, target);
    const motion = group && fieldGroupMemberMotion(root, id);
    if (group && motion) {
      return {
        object: id,
        choices: desktopPresetFamilies.scalar.setups,
        applied: scalarSetupBaseline(group, motion),
      };
    }
  }
  applyComparePair(id: string): boolean {
    const workspace = this.comparisonWorkspace();
    const pair = this.comparePairs(workspace).find((choice) => choice.id === id);
    if (!pair) {
      return false;
    }
    const [first, second] = this.viewSelection;
    const added = second === undefined ? withAddedView(workspace, first) : undefined;
    const other = second ?? added?.id;
    if (other === undefined) {
      return false;
    }
    let next = added?.workspace ?? workspace;
    if (added) {
      next = withArtContourMode(next, [other], activeView(workspace, first)?.contourMode ?? 'field');
    }
    for (const [target, { subject, preset }] of [
      [first, pair.a],
      [other, pair.b],
    ] as const) {
      next = withSelectedOutput(next, [target], subject);
      next = withViewLook(next, [target], preset.look, preset.lookId, preset.key);
    }
    batch(() => {
      this.dropSolo();
      this.replaceViewLooks(workspace, next);
      this.selectViews([first, other]);
    });
    return true;
  }
  readonly hasWetShoreline = (ref: FieldRef) => hasWetShoreline(this.outputIndex.value, ref);
  readonly hasGasInlet = (ref: FieldRef) => {
    const object = this.outputIndex.value.get(ref.object);
    return kindOf(ref) === 'vector' && object?.kind === 'grid' && gasInflows(object.grid);
  };
  readonly document;
  readonly workspace;
  private readonly labels = new ValueLabelCoordinator({
    ...this.observationHost(),
    presented: (view) => this.presentedScene(view),
    effectiveStatistics: (view, output) => this.getQuantityControls(view, output)?.statistics,
    analysisCells: () => clampDisplay(this.display.value, this.maxAnalysisCells.value).analysisCells,
    replacementOutstanding: () => this.commands.replacementQueued || this.replacementPending.value,
    probeReading: () => this.probes.reading,
    captureProbes: () => {
      void this.captureLensFocus();
      void this.probes.capture();
    },
  });
  private readonly probes = new ProbeCoordinator({
    ...this.observationHost(),
    observeLoop: (probe, revision) =>
      this.session.observeLoop(probe, revision, this.committed.value?.generation.document ?? -1),
    loopLattice: (view) => this.session.loopProbeLattice(view),
    available: () => this.available.value,
    replacementPending: () => this.replacementPending.value,
    pumping: () => this.draining,
    valueLabelsReading: () => this.labels.reading,
    captureValueLabels: () => {
      void this.captureLensFocus();
      void this.labels.captureLabels();
    },
  });
  readonly committed = signal<FieldSessionCommit | null>(null);
  /**
   * What the accepted field publishes. Every played frame commits, so a component that reads `committed` renders
   * once a frame; this changes only when the scene does.
   */
  readonly published = steady(() => {
    const commit = this.committed.value;
    return (
      commit && {
        session: commit.generation.session,
        document: commit.generation.document,
        outputs: commit.outputs,
        hasTrails: !!commit.trails?.length,
        /** The poses of merged-away objects only. */
        poses: Object.fromEntries(Object.entries(commit.poses).filter(([, pose]) => pose.removed)),
      }
    );
  });
  readonly effectiveControls = signal<ReadonlyMap<string, EffectiveScalarControls>>(new Map());
  readonly cell = this.probes.cell;
  readonly error = signal('');
  readonly gridSizeRefusal = signal<GridSizeRefusal | null>(null);
  readonly status = signal('Starting GPU…');
  readonly available = signal(false);
  readonly busy = signal(false);
  /** Frames drawn per second over the last 2 s; 'idle' when none was drawn in that time. */
  readonly fps = signal<number | 'idle' | null>(null);
  /** Scene seconds taken per real second over the last 2 s, when clearly under Speed (any cause); null otherwise. */
  readonly reachedSpeed = signal<number | null>(null);
  /** The Speed it is slowed to so that the picture stays smooth, else null. */
  readonly slowedTo = signal<number | null>(null);
  readonly drawMs = signal<number | null>(null);
  readonly updateMs = signal<number | null>(null);
  /** Each update stage's mean over the same window; an update where a stage did not run counts 0 for it. */
  readonly stageMs = signal<Readonly<Record<string, number>>>({});
  readonly lastReadback = signal<Readonly<{ kind: string; milliseconds: number; time: number }> | null>(null);
  readonly gpuTimingSupported = signal<boolean | null>(null);
  readonly gpuTimingWithheld = signal(false);
  readonly gpuProfiling = signal(false);
  /** How this browser shows the picture: kept in its storage, never in a Look, scene or recipe. */
  readonly display: Signal<DisplaySettings>;
  /** The device's cap on the analysis grid; unbounded until the session reports it. */
  readonly maxAnalysisCells = signal(Infinity);
  /** The density each view's analysis grid is drawn at, per view; below its Grid density when the budget coarsened it. */
  readonly drawnSamples = signal<ReadonlyMap<number, number>>(new Map());
  /** How the canvas is configured now; undefined until the session first says. */
  readonly output = signal<OutputReport | undefined>(undefined);
  /** The last grid whose values ran away and that started again by itself, and when on the wall clock. */
  readonly startedAgain = signal<Readonly<{ id: string; at: number }> | undefined>(undefined);
  /** Grids that ran away once more right after that, by id, until Restart, a scene load or the grid's removal; the notice offers Restart. */
  readonly haltedGrids = signal<ReadonlySet<string>>(new Set());
  /** Grid ids whose Restart waits for the next pass. */
  /** The grids to restart, and whether that sets off one that waits. */
  private readonly pendingGridRestarts = new Map<string, boolean>();
  private readonly pendingBubbles = new Set<string>();
  private pendingEvents: Readonly<{ grid: string; event: string }>[] = [];
  private pendingRestartTime: RestartMode | undefined;
  private pendingStir?: { surface: FieldSurfaceId; point: ProbePoint; velocity: ViewPoint };
  private pendingHold?: { grid: string; point: ProbePoint; holds: boolean };
  /** Objects a canvas drag holds, and released velocities the next advance sets (fx-oi6xf): running state only. */
  private heldObjects: readonly string[] = [];
  private pendingLaunch: Record<string, Readonly<{ x: number; y: number }>> = {};
  private readonly displayStorage: DisplayStorage | undefined;
  /** How the fast-forward key behaves: kept in this browser like `display`. */
  readonly fastForward: Signal<FastForwardSettings>;
  /** The Speed a boost drives the Speed control to, or null. Never in the workspace, so it is never saved. */
  readonly boost = signal<number | null>(null);
  /** The key press in progress; `afterBurst` when it began while a tap's burst was running. */
  private pressed: { at: number; afterBurst: boolean } | null = null;
  private burstTimer: ReturnType<typeof setTimeout> | undefined;
  readonly gpuTimingStatus = signal<WebGpuProfilerSample | null>(null);
  readonly gpuPassTimings = signal<
    ReadonlyMap<string, Readonly<{ milliseconds: number; sequence: number; stamp: WebGpuProfilerStamp }>>
  >(new Map());
  readonly painting = signal(false);
  readonly replacementPending = signal(false);
  /** The incoming workspace while its actual replacement program is compiling. */
  readonly preparingReplacement = signal<MainWorkspace | null>(null);
  /** The canvas over the stage that holds the old picture while a replacement dissolves in; the explorer mounts it. */
  morphOverlay: HTMLCanvasElement | undefined;
  /** The explorer supplies the displayed pane and receives the outgoing setup after a replacement commits. */
  slotSurface: (() => FieldSurfaceId) | undefined;
  morphPanes: (() => FieldCapturePanes | undefined) | undefined;
  onLeave: ((setup: RecipeSnapshot, still: Promise<string | null>) => void) | undefined;
  /** What the outstanding replacements leave, captured by the first of them: the setup and its still for the back
   * slot, and what is showing for the glide. */
  private leaving: SceneDeparture | undefined;
  /**
   * The dissolve in progress: from the capture to the end of the fade. `accepted` once its scene is committed.
   * `glide` runs beneath it (fx-kngk2): paired objects travel from where they showed to the target's places while the
   * scene clock holds. The target is the accepted document; `document.value` and the camera are intermediates until
   * the glide finishes.
   */
  private fade:
    | {
        revision: number;
        accepted: boolean;
        running: boolean;
        frame?: number;
        glide?: SceneGlide;
      }
    | undefined;
  /** The authored destination survives the fade until the final edit and camera are accepted. */
  private acceptedGlide: SceneGlide | undefined;
  /** The source type a click on a view will place (armed by picking a type in Add); runtime-only, never in history. */
  readonly placement = signal<string | { prop: DecorKind } | null>(null);
  readonly recordPlateArmed = signal<RecordPlateTarget | null>(null);
  readonly recordPlateProgress = signal<Readonly<{ grid: string; pending: boolean; message: string }> | null>(
    null,
  );
  private recordingPlate?: Readonly<{ grid: string; abort: AbortController }>;
  readonly selectedProp = signal<string | null>(null);
  /** A tree keyboard selection keeps focus in the drawer. The stage still offers its edit anchor. */
  readonly keyboardInspectedObject = signal<string | undefined>(undefined);
  /** The soloed object's name while S shows only its field (fx-7pag4); runtime-only like ripples. */
  readonly soloName = signal<string | null>(null);
  private solo: {
    output: FieldRef;
    originals: ReadonlyMap<number, ViewQuantities>;
    inspectedCell: SceneViewState['inspectedCell'];
  } | null = null;
  /** Solo belongs to the workspace that carried it, even after a newer intent ends it. */
  private readonly workspaceSolos = new WeakMap<MainWorkspace, NonNullable<MainController['solo']>>();
  readonly mutateStatus = signal('');
  /** Mutate's Amount in percent (5 to 100); a view setting, never in history or a recipe. */
  readonly mutateAmount = signal<number>(mutateAmountPercent.default);
  private readonly pendingMutate = signal<{ seed: number } | null>(null);
  readonly pointReading = this.probes.pointReading;
  readonly pointReadings = this.probes.pointReadings;
  readonly cursorValue = this.probes.cursorValue;
  readonly lineReading = this.probes.lineReading;
  readonly loopReading = this.probes.loopReading;
  readonly loopFailure = this.probes.loopFailure;
  readonly lineHistory = this.probes.lineHistory;
  readonly lensReadings = signal<ReadonlyMap<number, FieldLensFocusObservation>>(new Map());
  private lensReadingPending = false;
  private readonly lensAttempts = new Map<
    number,
    Readonly<{
      region: string;
      generation: FieldLensFocusObservation['generation'];
      time: number;
      playing: boolean;
    }>
  >();
  readonly pointHistory = this.probes.pointHistory;
  readonly pointContributions = this.probes.pointContributions;
  readonly valueLabels = this.labels.labels;
  readonly valueLabelCapture = this.labels.captureStamp;
  readonly presentedScenes = signal<ReadonlyMap<FieldSurfaceId, PresentedFieldScene>>(new Map());
  /**
   * Selected view ids, explorer state never saved or in history; read it through `viewSelection`, which keeps
   * only the active mode's views and falls back to A.
   */
  private readonly selectedViews = signal<readonly number[]>([0]);
  private readonly replacedLooks = signal<ReplacedLooks>(new Map());
  private acceptedReplacedLooks: ReplacedLooks = new Map();
  private readonly pendingReplacedLooks = new Map<number, ReplacedLooks>();
  /** Counts scene loads that set carried views; the stage layout returns to the grid on each (fx-4jjjf). */
  readonly carriedViewLoads = signal(0);
  private readonly viewOwners = new Map<FieldSurfaceId, { synchronizeRaster: () => void }>();
  private initialViewAdopted = false;
  private viewChanges: Promise<unknown> = Promise.resolve();
  private readonly history: FieldHistory;
  private readonly historyRevision = signal(0);
  private propertyGesture: PropertyGesture | undefined;
  private readonly gestures: PropertyGestureRecorder;
  /** A finished edit is waiting to re-fit Auto's memory to the field; it runs once no gesture is open. */
  private autoSnapDue = false;
  /** Scalar channels Fit colors now asked to re-fit. */
  private readonly autoSnapChannels = new Set<string>();
  private paint:
    | {
        controller: PaintController;
        frame: CompositionFrame;
        target: string;
        samples: number;
        completion?: Promise<boolean>;
        interrupted?: true;
        failureReported?: true;
        moving: boolean;
        latest: { point: PaintPoint; brush: number };
        finishing: boolean;
      }
    | undefined;
  readonly ready: Promise<void>;
  readonly rendererRecovery = signal<Promise<RendererRecoverySetup> | null>(null);
  private readonly session: FieldSession;
  private lookPreview: FieldLookPreview | undefined;
  private readonly acceptedWorkspaceState: Signal<MainWorkspace>;
  private authoredSceneBaseline: AuthoredSceneBaseline | undefined;
  private workspaceRevision = 0;
  private acceptedWorkspaceRevision = 0;
  private nextStructuralId = { source: 1, group: 1 };
  private readonly commands = new FieldCommandQueue();
  /** Simulated time owed to the scene: playing adds each frame's share, Step adds 1/60 s, and an advance takes all of it. */
  private pendingSeconds = 0;
  private readonly slowMotion = new SlowMotion();
  /** When the last picture of a playing scene was, and until when the note about slow motion stays. */
  private playedAt?: number;
  private slowNoteUntil = 0;
  /** Scene seconds each advance took, stamped with the frame that took them; the window behind `reachedSpeed`. */
  private recentAdvances: { at: number; seconds: number }[] = [];
  private draining = false;
  private applyingEdit = false;
  /**
   * The command whose shaders are compiling: the queued edit batch, the history request, the replacement or the
   * workspace. The scene keeps advancing and drawing as it is; the command commits in the first pass after they are
   * ready, or fails with the error that refused them.
   */
  private compiling:
    | ({ done: boolean; error?: unknown } & (
        | { edits: readonly PendingEdit[] }
        | { history: PendingHistory }
        | { replacement: Replacement }
        | { workspace: true }
      ))
    | undefined;
  private disposed = false;
  private terminalError: Error | undefined;
  private lastFrame: number | undefined;
  private readonly recentCommits: { at: number; updateMs: number; timings?: FieldSessionUpdateTimings }[] =
    [];
  private readonly recentFrames: number[] = [];
  /** The draw-error text acceptFrame last showed; commits leave it alone and a clean frame clears it. */
  private shownDrawError = '';
  private readonly scalarPolicyRevisions = new Map<string, number>();
  private readonly pendingScalarPolicies = new Map<string, PendingScalarPolicy>();
  private readonly sentScalarPolicies = new Map<string, SentScalarPolicy[]>();
  private readonly scalarControlRevisions = new Map<string, number>();
  private readonly executedScalarOutputs = new Map<string, ExecutedScalarOutput>();

  constructor(
    canvas: HTMLCanvasElement,
    initial: RecipeSnapshot | RendererRecoverySetup = initialMainRecipe(),
    displayStorage: DisplayStorage | undefined = browserStorage(),
  ) {
    const recovery = 'history' in initial ? initial : undefined;
    this.history = recovery?.history.copy() ?? new FieldHistory();
    this.gestures = new PropertyGestureRecorder({
      history: this.history,
      recorded: () => this.historyRevision.value++,
      finished: () => (this.autoSnapDue = true),
    });
    if (recovery) {
      this.selectedViews.value = recovery.selectedViews;
      this.carriedViewLoads.value = recovery.carriedViewLoads;
    }
    this.displayStorage = displayStorage;
    this.display = signal(loadDisplay(displayStorage));
    this.fastForward = signal(loadFastForward(displayStorage));
    this.document = signal(initial.document);
    this.workspace = signal(initial.workspace);
    this.acceptedWorkspaceState = signal(initial.workspace);
    const session = (this.session = new FieldSession(canvas, {
      readLookPreview: () => this.lookPreview,
      onEvent: (event) => {
        if (this.disposed || this.terminalError) {
          return;
        }
        if (event.kind === 'output') {
          this.output.value = event.output;
        } else if (event.kind === 'gpu-timing') {
          this.acceptGpuTiming(event.sample);
        } else if (event.kind === 'recording-batch' || event.kind === 'recording-error') {
          if (event.kind === 'recording-batch' && event.observations.length) {
            this.recordReadback(
              'recording',
              event.readbackMs,
              event.observations[event.observations.length - 1].time,
            );
          }
          this.probes.acceptRecordingEvent(event);
        } else if (event.kind === 'scalar-controls') {
          this.recordReadback('controls', event.readbackMs, event.observation.identity.time);
          this.acceptScalarControls(event.observation);
        } else if (event.kind === 'scalar-controls-error') {
          this.acceptScalarControlsError(event.identity, event.revision, event.failure.message);
        } else if (event.kind === 'analysis-grid') {
          this.drawnSamples.value = event.drawnSamples;
        } else if (event.kind === 'grid-halted') {
          const last = this.startedAgain.value,
            now = performance.now();
          if (last?.id === event.id && now - last.at < 5000) {
            this.haltedGrids.value = new Set([...this.haltedGrids.value, event.id]);
          } else {
            this.restartGrid(event.id);
            this.startedAgain.value = { id: event.id, at: now };
          }
        } else if (event.kind === 'context-lost') {
          this.retireGateway(new Error(event.failure.message), event.cause);
        } else if (event.kind === 'error') {
          this.retireGateway(new Error(event.failure.message));
        }
      },
    }));
    session.setDisplay(this.display.value);
    this.openAt(recovery?.baseline?.opening ?? openingView(initial.document, initial.workspace));
    const initialRevision = this.workspaceRevision;
    this.ready = (async () => {
      try {
        const capabilities = await session.ready;
        if (this.terminalError) {
          throw this.terminalError;
        }
        this.gpuTimingSupported.value = capabilities.gpuTimingSupported === true;
        this.gpuTimingWithheld.value = capabilities.gpuTimingWithheld === true;
        this.maxAnalysisCells.value = capabilities.maxAnalysisCells;
        const result = await session.replace(initial.document, initial.workspace);
        if (this.disposed) {
          return;
        }
        this.assertExecutionOpen();
        this.accept(result, initial.document, initial.workspace, initialRevision);
        if (recovery) {
          this.authoredSceneBaseline = recovery.baseline;
        } else {
          this.captureAuthoredSceneBaseline(
            initial.document,
            initial.workspace,
            initial.workspace.viewState.provenance.kind === 'preset' ? 'preset' : 'file',
          );
        }
        this.available.value = true;
      } catch (error) {
        this.retireGateway(error);
        throw error;
      }
    })();
    void this.ready.catch(() => undefined);
  }
  private rejectionPending = false;
  private reportError(error: unknown) {
    this.rejectionPending = true;
    this.error.value = error instanceof Error ? error.message : String(error);
    this.status.value = 'Paused after rejected intent';
    const workspace = this.workspace.value;
    this.workspace.value = this.withWorkspaceSolo(workspace, {
      ...workspace,
      playback: { ...workspace.playback, playing: false },
    });
    this.workspaceRevision++;
    this.pendingSeconds = 0;
    this.labels.reconcile();
  }
  private observationHost() {
    return {
      workspace: () => this.workspace.value,
      acceptedWorkspace: () => this.acceptedWorkspace,
      outputAvailable: this.outputAvailable,
      commit: () => this.committed.value,
      observationsAdmitted: () => !this.lensReadingPending && this.observationsAdmitted(),
      disposed: () => this.disposed || this.terminalError !== undefined,
      policyRevision: (view: number, output: FieldRef) =>
        this.scalarPolicyRevisions.get(this.channel(view, output)) ?? 0,
      observe: (spec: FieldSessionObserveSpec) =>
        this.session.observe(spec, this.committed.value?.generation.document ?? -1),
      recordReadback: (kind: string, milliseconds: number | undefined, time: number) =>
        this.recordReadback(kind, milliseconds, time),
      reportFailure: (message: string, status: string) => this.reportFailure(message, status),
    };
  }
  private reportFailure(message: string, status: string) {
    if (this.disposed || this.terminalError) {
      return;
    }
    this.error.value = message;
    this.status.value = status;
  }
  private async captureLensFocus() {
    if (
      !this.observationsAdmitted() ||
      this.lensReadingPending ||
      this.probes.reading ||
      this.labels.reading
    ) {
      return;
    }
    const commit = this.committed.peek();
    if (!commit) {
      return;
    }
    const views = this.presentedScenes.peek();
    for (const view of this.lensAttempts.keys()) {
      if (!views.get(view)?.submitted.lensFocus) {
        this.lensAttempts.delete(view);
      }
    }
    for (const [view, scene] of views) {
      const basis = scene.submitted.lensFocus;
      if (
        !basis ||
        scene.commit.generation.update !== commit.generation.update ||
        scene.commit.generation.document !== commit.generation.document
      ) {
        continue;
      }
      const previous = this.lensAttempts.get(view);
      if (
        previous?.region === basis.region &&
        previous.generation.document === commit.generation.document &&
        ((previous.generation.update === commit.generation.update &&
          previous.playing === scene.workspace.playback.playing) ||
          (scene.workspace.playback.playing &&
            commit.time >= previous.time &&
            commit.time - previous.time < 0.16))
      ) {
        continue;
      }
      this.lensAttempts.set(view, {
        region: basis.region,
        time: commit.time,
        generation: commit.generation,
        playing: scene.workspace.playback.playing,
      });
      this.lensReadingPending = true;
      try {
        const reading = await this.session.observeLensFocus(view, commit.generation.document);
        if (!this.disposed && !this.terminalError) {
          const accepted = this.presentedScenes.peek().get(view);
          const next = new Map(this.lensReadings.peek());
          if (
            reading &&
            accepted?.submitted.lensFocus?.region === reading.region &&
            accepted.commit.generation.document === reading.generation.document
          ) {
            next.set(view, reading);
          } else {
            next.delete(view);
          }
          this.lensReadings.value = next;
        }
      } catch (error) {
        if (error instanceof FieldSessionError && error.code === 'busy') {
          this.lensAttempts.delete(view);
          return;
        }
        if (!(error instanceof FieldSessionError) || error.code !== 'stale-basis') {
          this.reportFailure(error instanceof Error ? error.message : String(error), 'Focus unavailable');
        }
      } finally {
        this.lensReadingPending = false;
        if (!this.disposed && !this.terminalError) {
          void this.probes.capture();
          void this.labels.captureLabels();
        }
      }
      // Paused panes have no next simulation tick. Give another pane a turn if the other readers have no work.
      void this.captureLensFocus();
      break;
    }
  }
  private recordReadback(kind: string, milliseconds: number | undefined, time: number) {
    if (!this.disposed && !this.terminalError && milliseconds !== undefined) {
      this.lastReadback.value = { kind, milliseconds, time };
    }
  }
  setDisplay(next: DisplaySettings): void {
    if (this.disposed || this.terminalError) {
      return;
    }
    const display = clampDisplay(next, this.maxAnalysisCells.value);
    saveDisplay(this.displayStorage, display);
    this.session.setDisplay(display);
    this.display.value = display;
  }
  setFastForward(next: FastForwardSettings): void {
    const settings = clampFastForward(next);
    saveFastForward(this.displayStorage, settings);
    this.fastForward.value = settings;
  }
  /** The Speed the frame loop runs at: a boost's, else the workspace's. */
  /** The Speed the scene runs at now: a boost's, else the Speed setting. */
  get speed(): number {
    return this.boost.value ?? this.workspace.value.playback.speed;
  }
  private setBoost(speed: number | null) {
    clearTimeout(this.burstTimer);
    this.burstTimer = undefined;
    if (this.boost.value !== speed) {
      this.recentAdvances.length = 0;
      this.boost.value = speed;
    }
  }
  /** Key down: the boost starts at once. Pressing during a tap's burst takes it over until release. */
  boostPress() {
    if (this.pressed || this.disposed) {
      return;
    }
    const afterBurst = this.burstTimer !== undefined;
    this.pressed = { at: performance.now(), afterBurst };
    if (!afterBurst) {
      this.setBoost(speedRange.max);
    }
  }
  /** Key up: before the hold threshold it continues as a timed burst; after it, or ending a burst, it stops. */
  boostRelease() {
    const pressed = this.pressed;
    if (!pressed) {
      return;
    }
    this.pressed = null;
    if (!pressed.afterBurst && performance.now() - pressed.at < this.fastForward.value.holdSeconds * 1000) {
      this.burstTimer = setTimeout(() => {
        this.burstTimer = undefined;
        if (!this.pressed) {
          this.setBoost(null);
        }
      }, this.fastForward.value.burstSeconds * 1000);
    } else {
      this.setBoost(null);
    }
  }
  /** Blur: a press still down ends, starting no burst; a running burst runs out its time. */
  boostCancel() {
    const held = this.pressed;
    this.pressed = null;
    if (held && this.burstTimer === undefined) {
      this.setBoost(null);
    }
  }
  freshFood(): void {
    this.session.freshFood();
  }
  setGpuProfiling(enabled: boolean): void {
    if (this.disposed || this.terminalError || this.gpuTimingSupported.value !== true) {
      return;
    }
    this.session.setProfiling(enabled);
    batch(() => {
      this.gpuProfiling.value = enabled;
      this.gpuPassTimings.value = new Map();
      this.gpuTimingStatus.value = null;
    });
  }
  private acceptGpuTiming(sample: WebGpuProfilerSample): void {
    if (this.disposed || !this.gpuProfiling.value) {
      return;
    }
    const passes = new Map(this.gpuPassTimings.peek());
    const captured = new Map<string, number>();
    for (const span of sample.spans) {
      captured.set(span.label, (captured.get(span.label) ?? 0) + span.milliseconds);
    }
    if (sample.stamp) {
      for (const [label, milliseconds] of captured) {
        if ((passes.get(label)?.sequence ?? -1) < sample.sequence) {
          passes.set(label, { milliseconds, sequence: sample.sequence, stamp: sample.stamp });
        }
      }
    }
    batch(() => {
      this.gpuPassTimings.value = passes;
      if ((this.gpuTimingStatus.peek()?.sequence ?? -1) < sample.sequence) {
        this.gpuTimingStatus.value = sample;
      }
    });
  }
  private retireGateway(error: unknown, cause?: 'device-lost' | 'context-error') {
    if (this.terminalError) {
      return;
    }
    this.terminalError = error instanceof Error ? error : new Error(String(error));
    const terminalError = this.terminalError;
    batch(() => {
      if (cause === 'device-lost' && this.committed.peek()) {
        const recovery = this.captureRendererRecovery();
        this.rendererRecovery.value = recovery;
        void recovery.catch(() => undefined);
        this.commands.takeReplacement();
        this.commands.setRunningReplacement(undefined);
        this.replacementPending.value = false;
        this.leaving = undefined;
        this.endFade();
      }
      this.gpuTimingSupported.value = false;
      this.gpuTimingWithheld.value = false;
      this.gpuProfiling.value = false;
      this.available.value = false;
      this.rejectPendingEdits(terminalError);
      this.reportError(terminalError);
      this.status.value = cause ? 'GPU unavailable' : 'Execution unavailable';
    });
  }
  private assertExecutionOpen() {
    if (this.terminalError || this.disposed) {
      throw this.terminalError ?? new Error('Controller is disposed');
    }
  }
  private async captureRendererRecovery(): Promise<RendererRecoverySetup> {
    if (this.paint) {
      await this.finishPaint(false);
    }
    const glide = this.acceptedGlide;
    const document =
      glide && !glide.landedEdits
        ? applyFieldEdits(this.document.peek(), glide.landing.operations).document
        : this.document.peek();
    const solo = this.workspaceSolos.get(this.acceptedWorkspace);
    const accepted = solo ? this.withoutSolo(this.acceptedWorkspace, solo) : this.acceptedWorkspace;
    const workspace: MainWorkspace = {
      ...accepted,
      camera:
        glide &&
        (glide.landingCameraRevision === undefined ||
          this.acceptedWorkspaceRevision < glide.landingCameraRevision)
          ? glide.landing.camera
          : accepted.camera,
      playback: { ...accepted.playback, playing: false },
      probes: { ...accepted.probes, recording: false },
      tool: 'pan',
    };
    const baseline = this.authoredSceneBaseline;
    const selectedViews = this.selectedViews.peek();
    const carriedViewLoads = this.carriedViewLoads.peek();
    this.propertyGesture = undefined;
    this.gestures.finish();
    return {
      document,
      workspace,
      baseline,
      history: this.history.copy(),
      selectedViews,
      carriedViewLoads,
    };
  }
  /** Lays the picture down as a relief, or opens it into a cloud, or goes back to the flat view, with a short move. */
  setTilted(on: boolean) {
    const { camera, tool } = this.workspace.value,
      opening = sceneTilt(this.workspace.value);
    if (this.replacementPending.value || !opening || on === !!camera.tilt) {
      return;
    }
    this.finishGlideForCameraInput();
    if (needsFlat({ camera: { ...camera, tilt: opening } }, tool)) {
      this.handle({ kind: 'tool', tool: 'pan' });
    }
    const flat = (tilt: ViewTilt): ViewTilt => ({
        ...tilt,
        turn: 0,
        // A scene that stands in the round on its own place looks level without the tilt.
        pitch: tilt.round === 0 ? tiltPitchLimit : 0,
        ...(tilt.cloud && { cloud: { ...tilt.cloud, opened: 0 } }),
      }),
      // Its own object, so that a move still under way sees it was taken over.
      from = { ...(camera.tilt ?? flat(opening)) },
      to = on ? opening : flat(from),
      openedAt = ({ cloud }: ViewTilt) => cloud?.opened ?? 1,
      milliseconds = matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : tiltMoveMs,
      started = performance.now();
    let last = from;
    const step = (now: number) => {
      const workspace = this.workspace.value,
        t = milliseconds ? Math.min(1, Math.max(0, now - started) / milliseconds) : 1,
        eased = t * t * (3 - 2 * t);
      // Another scene, or a hand on the picture, takes over.
      if (this.disposed || workspace.camera.tilt !== last) {
        return;
      }
      const { tilt: _, ...flat } = workspace.camera;
      last = {
        ...from,
        turn: from.turn + (to.turn - from.turn) * eased,
        pitch: from.pitch + (to.pitch - from.pitch) * eased,
        ...(from.cloud && {
          cloud:
            on && t === 1
              ? opening.cloud
              : { ...from.cloud, opened: openedAt(from) + (openedAt(to) - openedAt(from)) * eased },
        }),
      };
      this.updateWorkspace({ ...workspace, camera: t === 1 && !on ? flat : { ...flat, tilt: last } });
      if (t < 1) {
        requestAnimationFrame(step);
      }
    };
    this.updateWorkspace({ ...this.workspace.value, camera: { ...camera, tilt: from } });
    requestAnimationFrame(step);
  }
  /** Turns the tilted picture, tips it, or sets its height. */
  changeTilt(change: (tilt: ViewTilt) => Partial<ViewTilt>) {
    const workspace = this.workspace.value,
      { tilt } = workspace.camera;
    if (!tilt) {
      return;
    }
    const next = { ...tilt, ...change(tilt) };
    this.updateWorkspace({
      ...workspace,
      camera: {
        ...workspace.camera,
        tilt: {
          turn: Math.atan2(Math.sin(next.turn), Math.cos(next.turn)),
          pitch: Math.max(0, Math.min(tiltPitchLimit, next.pitch)),
          height: next.height,
          // A hand on it ends its opening.
          ...(next.cloud && { cloud: openCloud(next.cloud) }),
          ...(next.round !== undefined && { round: next.round }),
        },
      },
    });
  }
  /** Returns the camera to the view the scene opened with, tilted or flat as it is. */
  showOpeningView() {
    const camera = this.openingCamera.value;
    if (camera && !this.replacementPending.value) {
      this.finishGlideForCameraInput();
      const workspace = this.workspace.value,
        { x, y, zoom } = camera;
      this.updateWorkspace({ ...workspace, camera: { ...workspace.camera, x, y, zoom } });
    }
  }
  private updateWorkspace(next: MainWorkspace) {
    const armed = this.recordPlateArmed.peek();
    if (
      armed &&
      (next.selection.length !== 1 ||
        next.selection[0] !== armed.grid ||
        next.tool !== this.workspace.peek().tool)
    ) {
      this.cancelRecordPlate();
    }
    this.lookPreview = undefined;
    const previous = this.workspace.value;
    if (this.probes.recordedPointMoved(previous.probes, next.probes)) {
      this.queueRecordingReset();
    }
    this.captureScalarPolicyChanges(this.workspace.value, next);
    this.probes.noteInspectionIntent(this.workspace.value, next);
    if (next.tool !== previous.tool) {
      this.placement.value = null;
    }
    if (next.selection.length > 0) {
      this.selectedProp.value = null;
    }
    if (this.solo) {
      this.workspaceSolos.set(next, this.solo);
    }
    this.workspace.value = next;
    this.workspaceRevision++;
    this.labels.reconcile();
    this.probes.reconcile();
  }
  setWorkspace(next: MainWorkspace) {
    this.updateWorkspace(next);
  }
  get soloObject(): string | undefined {
    return this.solo?.output.object;
  }

  /** Shows only `output` in the selected views until `endSolo`; it is never in history or a saved recipe. */
  startSolo(output: FieldRef, name: string) {
    this.endSolo();
    const w = this.workspace.value,
      views = this.viewSelection,
      originals = new Map<number, ViewQuantities>();
    for (const id of views) {
      const view = activeView(w, id);
      if (view) {
        originals.set(id, quantitiesOf(view));
      }
    }
    this.solo = { output, originals, inspectedCell: w.viewState.inspectedCell };
    this.soloName.value = name;
    this.updateView(withSelectedOutput(w, views, output));
  }
  /** Returns every soloed view to the output it had. */
  endSolo() {
    const solo = this.solo;
    if (!solo) {
      return;
    }
    this.solo = null;
    this.soloName.value = null;
    this.updateView(this.withoutSolo(this.workspace.value, solo));
  }
  /** Ends the solo without restoring: the workspace is being replaced as a whole. */
  private dropSolo() {
    this.solo = null;
    this.soloName.value = null;
  }
  private withoutSolo(w: MainWorkspace, solo: NonNullable<MainController['solo']>): MainWorkspace {
    const mode = w.viewState;
    // The subject and its policy go back; a view the user pointed elsewhere keeps their choice.
    const views = mode.views.map((view) => {
      const original = solo.originals.get(view.id);
      return original && fieldRefKey(view.subject) === fieldRefKey(solo.output)
        ? { ...view, ...original }
        : view;
    });
    const inspectedCell =
      mode.inspectedCell === null &&
      solo.inspectedCell &&
      views.some((v) => v.id === solo.inspectedCell?.view)
        ? solo.inspectedCell
        : mode.inspectedCell;
    return { ...w, viewState: { ...mode, views, inspectedCell } };
  }
  private withWorkspaceSolo(from: MainWorkspace, to: MainWorkspace): MainWorkspace {
    const solo = this.workspaceSolos.get(from);
    if (solo) {
      this.workspaceSolos.set(to, solo);
    }
    return to;
  }
  /** The active mode's scalar channel of a view showing `output`. */
  private channel(view: number, output: FieldRef): string {
    return scalarChannelKey(view, output);
  }
  /** The selected views of the active mode, in view order; A when none of them is still there. */
  get viewSelection(): readonly number[] {
    const views = activeViews(this.workspace.value),
      selected = views.filter((view) => this.selectedViews.value.includes(view.id)).map((view) => view.id);
    return selected.length ? selected : [views[0].id];
  }
  selectViews(views: readonly number[]) {
    this.lookPreview = undefined;
    this.selectedViews.value = [...views];
  }
  previewLook = (preview?: FieldLookPreview) => {
    this.lookPreview =
      this.workspaceRevision === this.acceptedWorkspaceRevision && !this.replacementPending.value
        ? preview
        : undefined;
  };
  /** Each targeted scalar view's policy becomes `edit` of the policy it shows (fx-94gme: whatever its output). */
  private editShownPolicies(
    views: readonly number[],
    edit: (shown: ScalarPolicy) => ScalarPolicy,
    quantity?: FieldRef,
  ) {
    const display = this.displayWorkspace;
    const workspace = this.workspace.value,
      mode = workspace.viewState,
      next = quantity
        ? {
            ...workspace,
            viewState: {
              ...mode,
              views: mode.views.map((view) => {
                if (!views.includes(view.id)) {
                  return view;
                }
                const target = viewScalars(view, this.outputAvailable).find(
                  (ref) => fieldRefKey(ref) === fieldRefKey(quantity),
                );
                if (!target) {
                  return view;
                }
                const shown = activeView(display, view.id),
                  policy = policyOf(shown ?? view, target);
                return withPolicy(view, target, edit(policy));
              }),
            },
          }
        : {
            ...workspace,
            viewState: {
              ...mode,
              views: mode.views.map((view) => {
                if (!views.includes(view.id) || kindOf(view.subject) !== 'scalar') {
                  return view;
                }
                const shown = activeView(display, view.id),
                  policy = policyOf(shown ?? view, view.subject);
                return withPolicy(view, view.subject, edit(policy));
              }),
            },
          };
    if (next !== this.workspace.value) {
      this.updateWorkspace(next);
    }
  }
  /** Dragging freezes level and range at what's shown; a typed range widens just enough to hold the level (fx-m11pm). */
  setScalarThreshold(views: readonly number[], threshold: number, quantity?: FieldRef) {
    this.editShownPolicies(
      views,
      (shown) => ({
        ...shown,
        threshold,
        bounds:
          shown.rangeMode === 'manual'
            ? { min: Math.min(shown.bounds.min, threshold), max: Math.max(shown.bounds.max, threshold) }
            : { ...shown.bounds },
        rangeMode: 'manual',
        autoThreshold: false,
      }),
      quantity,
    );
  }
  /** A typed range keeps Auto level; the GPU clamps the level into it. */
  setScalarBounds(
    views: readonly number[],
    bounds: Readonly<{ min: number; max: number }>,
    quantity?: FieldRef,
  ) {
    this.editShownPolicies(
      views,
      (shown) => ({
        ...shown,
        bounds: { ...bounds },
        threshold: Math.max(bounds.min, Math.min(bounds.max, shown.threshold)),
        rangeMode: 'manual',
      }),
      quantity,
    );
  }
  /** Snapshot each selected quantity's current observed range into manual bounds, leaving Auto level independent. */
  private fitCurrentScalarRanges(views: readonly number[], quantity?: FieldRef) {
    if (this.fitCurrentRangeUnavailable(views, quantity)) {
      return;
    }
    for (const id of views) {
      const view = activeView(this.workspace.value, id),
        output = quantity
          ? view &&
            viewScalars(view, this.outputAvailable).find((ref) => fieldRefKey(ref) === fieldRefKey(quantity))
          : view && kindOf(view.subject) === 'scalar'
            ? view.subject
            : undefined;
      if (!view || !output || kindOf(output) !== 'scalar') {
        continue;
      }
      const statistics = this.getQuantityControls(id, output)?.statistics;
      if (
        !statistics?.available ||
        statistics.validCount === 0 ||
        statistics.min === undefined ||
        statistics.max === undefined ||
        !Number.isFinite(statistics.min) ||
        !Number.isFinite(statistics.max) ||
        statistics.min > statistics.max
      ) {
        continue;
      }
      const span = statistics.max - statistics.min,
        padding = span > 0 ? span * 0.1 : Math.abs(statistics.min) * 0.1 || 1;
      this.setScalarBounds([id], { min: statistics.min - padding, max: statistics.max + padding }, quantity);
    }
  }
  /**
   * What the workspace holds: every Threshold edit stores the values shown, so nothing waits on the GPU. A
   * scene load sets the workspace at once but the document at commit, so the newest replacement's wins.
   */
  snapshotForRecipe(): RecipeSnapshot {
    const glide = this.fade?.glide,
      workspace = this.solo ? this.withoutSolo(this.workspace.value, this.solo) : this.workspace.value;
    // Mid-glide the target is what is saved or pinned, not the intermediate on screen.
    return {
      document: glide?.document ?? this.commands.latestReplacement?.document ?? this.document.value,
      workspace: glide ? { ...workspace, camera: glide.landing.camera } : workspace,
    };
  }
  private captureMatchesSetup({ document, workspace, submitted }: FieldCaptureView, setup: RecipeSnapshot) {
    const expected = activeView(setup.workspace, submitted.surface);
    return (
      sameCompositionValue(submitted.camera, setup.workspace.camera) &&
      expected !== undefined &&
      sameCompositionValue(activeView(workspace, submitted.surface), copyWorkspaceView(expected)) &&
      sameCompositionValue(document, setup.document)
    );
  }
  private captureMatches(
    basis: FieldCaptureView,
    setup: RecipeSnapshot,
    pane: FieldSubmittedView | undefined,
  ) {
    const { submitted } = basis;
    return (
      pane !== undefined &&
      submitted.revision === pane.revision &&
      sameCompositionValue(submitted.raster, pane.raster) &&
      submitted.generation.document === pane.generation.document &&
      this.captureMatchesSetup(basis, setup)
    );
  }
  private captureSlotPane(setup: RecipeSnapshot, surface: FieldSurfaceId): Promise<string | null> {
    const overlay = document.createElement('canvas');
    const focus = this.lensReadings.peek().get(surface);
    return this.session
      .captureNextDraw(overlay, {
        surface,
        // The session protects this draw's pane revision. The previous presentation can still have the
        // raster from before a layout change even though the saved view and camera are already current.
        accept: (basis) => this.captureMatchesSetup(basis, setup),
        compose: (context, basis) => paintCapturedPresentation(context, basis, focus),
      })
      .then(
        (captured) => (captured ? captureCanvas(overlay) : null),
        () => null,
      );
  }
  captureSlotStill(setup: RecipeSnapshot, surface: FieldSurfaceId): Promise<string | null> {
    if (!this.committed.value || this.replacementPending.value) {
      return Promise.resolve(null);
    }
    this.viewOwners.get(surface)?.synchronizeRaster();
    return this.captureSlotPane(setup, surface);
  }
  get displayWorkspace(): MainWorkspace {
    const workspace = this.workspace.value;
    if (!this.published.value) {
      return workspace;
    }
    const mode = workspace.viewState;
    const views = mode.views.map((view) => {
      let displayed = view;
      for (const quantity of viewScalars(view, this.outputAvailable)) {
        const policy = policyOf(view, quantity);
        if (!policy.autoThreshold && policy.rangeMode !== 'auto') {
          continue;
        }
        const effective = this.getQuantityControls(view.id, quantity);
        if (!effective) {
          continue;
        }
        displayed = withPolicy(displayed, quantity, {
          ...policy,
          threshold: effective.threshold,
          ...(policy.rangeMode === 'auto' ? { bounds: effective.bounds } : {}),
        });
      }
      return displayed;
    });
    return views.every((view, index) => view === mode.views[index])
      ? workspace
      : { ...workspace, viewState: { ...mode, views } };
  }
  /**
   * What the dock, Observed line and value labels show: the view's last controls, kept across edits while the
   * lattice matches. A read takes a GPU round trip (about 107 ms in Firefox), so without this each edit would
   * blank the Observed line and drop the display back to the stored values. Only what Auto owns is taken for
   * the policy (`displayWorkspace`), so a stale read of a frozen value is never shown.
   */
  getDisplayControls(id: number): EffectiveScalarControls | undefined {
    const view = activeView(this.workspace.value, id);
    return view && kindOf(view.subject) === 'scalar' ? this.getQuantityControls(id, view.subject) : undefined;
  }
  /** `getDisplayControls` for any scalar quantity view `id` draws: its channel's last controls (the legend's ranges). */
  getQuantityControls(id: number, output: FieldRef): EffectiveScalarControls | undefined {
    const workspace = this.workspace.value,
      view = activeView(workspace, id),
      publication = this.published.value;
    if (!view || !publication) {
      return undefined;
    }
    const grid = viewGridKey(workspace, view),
      effective = this.effectiveControls.value.get(this.channel(id, output)),
      descriptor = publication.outputs.find(
        (entry) => entry.grid === grid && fieldRefKey(entry.descriptor.ref) === fieldRefKey(output),
      )?.descriptor;
    return effective &&
      descriptor &&
      effective.identity.generation.session === publication.session &&
      effective.identity.latticeId === descriptor.lattice.id
      ? effective
      : undefined;
  }
  /** Whether Fit current range has measurements from the currently accepted document for every target. */
  fitCurrentRangeUnavailable(views: readonly number[], quantity?: FieldRef): string | null {
    if (this.replacementPending.value || this.commands.replacementQueued) {
      return 'Waiting for the scene replacement to finish.';
    }
    const publication = this.published.value;
    let targets = 0;
    for (const id of views) {
      const view = activeView(this.workspace.value, id),
        output = quantity
          ? view &&
            viewScalars(view, this.outputAvailable).find((ref) => fieldRefKey(ref) === fieldRefKey(quantity))
          : view && kindOf(view.subject) === 'scalar'
            ? view.subject
            : undefined;
      if (!view || !output || kindOf(output) !== 'scalar') {
        continue;
      }
      targets++;
      const controls = this.getQuantityControls(id, output),
        statistics = controls?.statistics;
      if (
        !publication ||
        !controls ||
        controls.identity.generation.session !== publication.session ||
        controls.identity.generation.document !== publication.document ||
        controls.identity.channel !== this.channel(id, output) ||
        fieldRefKey(controls.identity.output) !== fieldRefKey(output)
      ) {
        return 'Waiting for current field observations.';
      }
      if (
        !statistics?.available ||
        statistics.validCount === 0 ||
        statistics.min === undefined ||
        statistics.max === undefined ||
        !Number.isFinite(statistics.min) ||
        !Number.isFinite(statistics.max) ||
        statistics.min > statistics.max
      ) {
        return 'Current field values are unavailable to fit.';
      }
    }
    return targets ? null : 'Fit current range needs a scalar quantity.';
  }
  /** The policies of the scalar quantities the session evaluates, keyed by channel. */
  private policyChannels(workspace: MainWorkspace): ReadonlyMap<string, ScalarPolicy> {
    return new Map(
      workspace.viewState.views.flatMap((view) =>
        viewScalarPolicyQuantities(view, this.outputAvailable).map(
          (ref) => [scalarChannelKey(view.id, ref), policyOf(view, ref)] as const,
        ),
      ),
    );
  }
  private captureScalarPolicyChanges(previous: MainWorkspace, next: MainWorkspace) {
    const prior = this.policyChannels(previous),
      current = this.policyChannels(next);
    for (const key of this.pendingScalarPolicies.keys()) {
      if (!current.has(key)) {
        this.pendingScalarPolicies.delete(key);
        this.sentScalarPolicies.delete(key);
      }
    }
    // Drop controls for quantities the view stops evaluating.
    const gone = [...prior.keys()].filter((key) => !current.has(key));
    if (gone.some((key) => this.effectiveControls.value.has(key))) {
      const kept = new Map(this.effectiveControls.value);
      gone.forEach((key) => kept.delete(key));
      this.effectiveControls.value = kept;
    }
    for (const key of gone) {
      this.executedScalarOutputs.delete(key);
    }
    for (const [key, policy] of current) {
      const before = prior.get(key);
      if (before && JSON.stringify(before) === JSON.stringify(policy)) {
        continue;
      }
      const revision = (this.scalarPolicyRevisions.get(key) ?? 0) + 1;
      this.scalarPolicyRevisions.set(key, revision);
      const pending = this.pendingScalarPolicies.get(key) ?? { revision };
      pending.revision = revision;
      // Auto owns a channel again: a value still waiting to be sent would pin it.
      if (policy.autoThreshold) {
        delete pending.threshold;
      }
      if (policy.rangeMode === 'auto') {
        delete pending.bounds;
      }
      // A value goes to the GPU only when Auto doesn't own it, and then when it is new or Auto just let go.
      if (
        before &&
        !policy.autoThreshold &&
        (before.autoThreshold || policy.threshold !== before.threshold)
      ) {
        pending.threshold = { revision, value: policy.threshold };
      }
      if (
        before &&
        policy.rangeMode !== 'auto' &&
        (before.rangeMode === 'auto' ||
          policy.bounds.min !== before.bounds.min ||
          policy.bounds.max !== before.bounds.max)
      ) {
        pending.bounds = { revision, value: { ...policy.bounds } };
      }
      this.pendingScalarPolicies.set(key, pending);
    }
  }
  /**
   * The pending updates for a command that leaves the session on `dispatched`. The session rejects an update for a
   * channel its workspace lacks, so one `dispatched` doesn't have yet (an edit sent on the accepted workspace right
   * after Add view, fx-463rp) waits for the follow-up workspace.
   */
  private scalarPolicyUpdatesForDispatch(dispatched: MainWorkspace): readonly FieldScalarPolicyUpdate[] {
    const updates: FieldScalarPolicyUpdate[] = [];
    const current = this.policyChannels(this.workspace.value),
      target = this.policyChannels(dispatched);
    for (const [key, pending] of this.pendingScalarPolicies) {
      if (!current.has(key) || !target.has(key)) {
        continue;
      }
      const update: FieldScalarPolicyUpdate = {
        channel: key,
        revision: pending.revision,
        ...(pending.threshold ? { threshold: pending.threshold.value } : {}),
        ...(pending.bounds ? { bounds: pending.bounds.value } : {}),
      };
      updates.push(update);
      const sent = this.sentScalarPolicies.get(key) ?? [];
      sent.push({
        revision: pending.revision,
        ...(pending.threshold ? { thresholdRevision: pending.threshold.revision } : {}),
        ...(pending.bounds ? { boundsRevision: pending.bounds.revision } : {}),
      });
      this.sentScalarPolicies.set(key, sent);
    }
    return updates;
  }
  private acceptScalarControls(observation: FieldGpuScalarFrameObservation) {
    const identity = observation.identity;
    const key = identity.channel,
      publication = this.committed.value;
    const executed = this.executedScalarOutputs.get(key),
      latticeId = executed?.latticeId;
    if (
      !publication ||
      !executed ||
      latticeId === undefined ||
      executed.session !== publication.generation.session ||
      executed.document !== publication.generation.document ||
      identity.generation.session !== publication.generation.session ||
      identity.generation.document !== publication.generation.document ||
      identity.generation.update > publication.generation.update ||
      latticeId !== identity.latticeId ||
      identity.policyRevision !== (this.scalarPolicyRevisions.get(key) ?? 0) ||
      observation.revision <= (this.scalarControlRevisions.get(key) ?? 0)
    ) {
      return;
    }
    this.scalarControlRevisions.set(key, observation.revision);
    const effective: EffectiveScalarControls = {
      identity,
      queryRevision: observation.revision,
      threshold: observation.effective.threshold,
      level: observation.effective.level,
      bounds: { ...observation.effective.bounds },
      step: observation.effective.step,
      ...(observation.effective.fieldRange ? { fieldRange: { ...observation.effective.fieldRange } } : {}),
      statistics: {
        ...observation.statistics,
        ...(observation.statistics.histogram ? { histogram: observation.statistics.histogram.slice() } : {}),
      },
    };
    this.effectiveControls.value = new Map(this.effectiveControls.value).set(key, effective);
    const pending = this.pendingScalarPolicies.get(key);
    const sent =
      this.sentScalarPolicies.get(key)?.filter((entry) => entry.revision === identity.policyRevision) ?? [];
    const ack = sent.find((entry) => entry.revision === identity.policyRevision);
    if (pending && ack) {
      if (pending.threshold?.revision === ack.thresholdRevision) {
        delete pending.threshold;
      }
      if (pending.bounds?.revision === ack.boundsRevision) {
        delete pending.bounds;
      }
      if (pending.revision === identity.policyRevision && !pending.threshold && !pending.bounds) {
        this.pendingScalarPolicies.delete(key);
      }
      this.sentScalarPolicies.delete(key);
    }
    this.labels.reconcile();
    void this.labels.captureLabels();
  }
  private acceptScalarControlsError(
    identity: FieldGpuScalarFrameIdentity,
    revision: number,
    message: string,
  ) {
    const key = identity.channel,
      publication = this.committed.value;
    const executed = this.executedScalarOutputs.get(key),
      latticeId = executed?.latticeId;
    if (
      !publication ||
      !executed ||
      latticeId === undefined ||
      executed.session !== publication.generation.session ||
      executed.document !== publication.generation.document ||
      identity.generation.session !== publication.generation.session ||
      identity.generation.document !== publication.generation.document ||
      identity.generation.update > publication.generation.update ||
      latticeId !== identity.latticeId ||
      identity.policyRevision !== (this.scalarPolicyRevisions.get(key) ?? 0) ||
      revision <= (this.scalarControlRevisions.get(key) ?? 0)
    ) {
      return;
    }
    this.scalarControlRevisions.set(key, revision);
    this.error.value = message;
    this.status.value = 'Field accepted; scalar controls unavailable';
  }
  setProbes(probes: ProbeWorkspace) {
    this.probes.noteProbesIntent(this.workspace.value.probes, probes);
    this.updateWorkspace(withEligibleLineProbe({ ...this.workspace.value, probes }));
  }
  removeProbe(role: 'point' | 'line' | 'loop', surface?: FieldSurfaceId): void {
    const probes = this.workspace.value.probes;
    const probe = probes[role];
    if (probe && (surface === undefined || probe.view === surface)) {
      if (role === 'loop') {
        const { loop: _loop, ...remaining } = probes;
        this.setProbes(remaining);
      } else {
        this.setProbes({ ...probes, [role]: null, ...(role === 'point' ? { recording: false } : {}) });
      }
    }
  }
  /** Whether the Contributions panel can be seen, which is what makes the rows worth reading. */
  setContributionsWanted(wanted: boolean) {
    this.probes.setContributionsWanted(wanted);
    void this.probes.capture();
  }
  get canCaptureProbes(): boolean {
    return this.probes.canCapture;
  }
  get canCaptureLoop(): boolean {
    return this.probes.canCaptureLoop;
  }
  captureProbes() {
    if (!this.canCaptureProbes) {
      return;
    }
    this.probes.requestCapture();
  }
  clearProbes() {
    this.probes.clear();
    this.queueRecordingReset();
  }
  private queueRecordingReset() {
    if (this.commands.full) {
      this.probes.recordingResetRefused();
      return;
    }
    this.probes.recordingResetQueued();
    this.commands.push({ kind: 'recording-reset' });
  }
  private resetProbeContext() {
    this.clearProbes();
    this.probes.forgetContext();
  }
  get acceptedWorkspace(): MainWorkspace {
    return this.acceptedWorkspaceState.value;
  }
  get acceptedView() {
    return { document: this.document.value, workspace: this.acceptedWorkspace, commit: this.committed.value };
  }
  presentedScene(surface: FieldSurfaceId): PresentedFieldScene | undefined {
    return this.presentedScenes.value.get(surface);
  }
  /** What the shown picture sounds like, for the sound to run beside it. */
  get hearing(): SceneHearing | undefined {
    return [...this.presentedScenes.peek().values()].find(({ submitted }) => submitted.hearing)?.submitted
      .hearing;
  }
  /** The speed that the scene is meant to run at, 0 while it is paused. */
  get playingSpeed(): number {
    return this.workspace.peek().playback.playing ? this.speed : 0;
  }
  /** Why this visible pane cannot receive a runtime ripple, or null when it can. */
  rippleReason(surface: FieldSurfaceId): string | null {
    if (this.replacementPending.value || this.commands.replacementQueued) {
      return 'Drop is unavailable while a scene is replacing.';
    }
    return this.rippleTarget(surface)
      ? null
      : 'Choose an enabled, directly shown Wave value, Water Surface/Depth, Composition, Crystal atoms, City block, Building, Glass pane, Fault, Steam locomotive, or stormy valley.';
  }
  /**
   * The views a runtime ripple can land in now, for the tool strip. An edit still waiting for its frame counts as
   * drawn, or every step of a drag would switch the tool off and on.
   */
  readonly rippleViews = steady(() =>
    this.acceptedWorkspace.viewState.views
      .filter(({ id }) => this.rippleTarget(id, false) !== undefined)
      .map(({ id }) => id),
  );
  /** Queues one ephemeral drop against the pane the player actually saw. */
  dropRipple(surface: FieldSurfaceId, point: ProbePoint): boolean {
    const target = this.rippleTarget(surface),
      accepted = this.acceptedView;
    if (
      !target ||
      this.replacementPending.value ||
      this.commands.replacementQueued ||
      !accepted.commit ||
      this.commands.full ||
      !this.takesPoke(accepted.document, target.node, accepted.commit, point)
    ) {
      return false;
    }
    const { tilt } = accepted.workspace.camera;
    this.commands.push({
      kind: 'grid-poke',
      surface,
      session: accepted.commit.generation.session,
      document: accepted.commit.generation.document,
      output: target.output,
      grid: target.node.id,
      point,
      ...(tilt && { eye: tiltEye(tilt) }),
    });
    return true;
  }
  /** Whether a drag from `point` on this pane stirs the air or water it shows, or knocks out what is built there. */
  canStir(surface: FieldSurfaceId, point: ProbePoint): boolean {
    const node = this.shownGrid(surface)?.node,
      { commit, document } = this.acceptedView;
    return (
      (node?.grid.solver === 'two-liquids' ||
        // Water that waits to be let go keeps the drag for the view, so a stir never sets it off.
        ((node?.grid.solver === 'splash' || node?.grid.solver === 'shallow-water') && !commit?.waiting) ||
        node?.grid.solver === 'fluid' ||
        node?.grid.solver === 'house' ||
        // Along a whole city a drag moves the view.
        (node?.grid.solver === 'city' && !wholeCity(node.grid.params))) &&
      !!commit &&
      !this.replacementPending.value &&
      this.pointFitsGrid(document, node, commit, point)
    );
  }
  /** Pushes the air or liquid at `point` along with the hand, `velocity` in world units per second; the next step takes the last. */
  stir(surface: FieldSurfaceId, point: ProbePoint, velocity: ViewPoint) {
    this.pendingStir = { surface, point, velocity };
  }
  /** The hand on the wrecking ball or the stone of `grid`: takes it towards `point`, or lets go. The next step takes the last. */
  holdBall(grid: string, point: ProbePoint, holds: boolean) {
    this.pendingHold = { grid, point, holds };
  }
  private takesClicks({ grid }: GridFieldObject) {
    return (
      grid.solver === 'chain' ||
      grid.solver === 'city' ||
      grid.solver === 'glass' ||
      grid.solver === 'wine' ||
      grid.solver === 'drop' ||
      grid.solver === 'building' ||
      grid.solver === 'fault' ||
      grid.solver === 'steam' ||
      grid.solver === 'sound' ||
      grid.solver === 'radar' ||
      grid.solver === 'rain' ||
      grid.solver === 'tornado' ||
      (grid.solver === 'gas-dynamics' && grid.params.burstPressure > 0)
    );
  }
  /**
   * Sets off a charge, hits glass or starts a neutron at `point` where this pane shows a grid that takes them, or lets a small body
   * go beside a planet or a planet beside the sandbox's star; whether it did.
   */
  dropByClick(surface: FieldSurfaceId, point: ProbePoint): boolean {
    const { document, commit } = this.acceptedView,
      bodies = commit && !this.replacementPending.value && lagrangeSystem(document.root);
    if (bodies) {
      const [x, y] = point,
        operations = dropTestBody(document.root, commit.poses, { x, y }, this.allocateStructuralId('source'));
      this.queueStructuralEdit(operations, 'Small body').catch((error: unknown) => {
        this.error.value = error instanceof Error ? error.message : String(error);
      });
      return true;
    }
    const moon = commit && !this.replacementPending.value && tidalSystem(document.root);
    if (moon) {
      const x = point[0] - moon.planet.frame.x,
        y = point[1] - moon.planet.frame.y;
      this.beginPropertyGesture('place-moon', 'Moon');
      void this.edit(setMoon(moon, { distance: Math.hypot(x, y), angle: Math.atan2(y, x) }), 'place-moon');
      this.endPropertyGesture();
      this.restartTime();
      return true;
    }
    const sandbox = commit && !this.replacementPending.value && sandboxSystem(document.root);
    if (sandbox) {
      const [x, y] = point,
        operations = dropPlanet(
          document.root,
          sandbox,
          this.worldToGroupFrame(sandbox.id, { x, y }),
          this.allocateStructuralId('source'),
        );
      if (!operations.length) {
        return false;
      }
      this.queueStructuralEdit(operations, 'Planet').catch((error: unknown) => {
        this.error.value = error instanceof Error ? error.message : String(error);
      });
      return true;
    }
    const target = this.rippleTarget(surface);
    if (target?.node.grid.solver === 'radar') {
      return this.aimRadar(target.node, point);
    }
    if (target?.node.grid.solver === 'rain') {
      return this.makeShower(target.node, point);
    }
    return !!target && this.takesClicks(target.node) && this.dropRipple(surface, point);
  }
  /** Lets it rain at `point`, where the radar can see. */
  private makeShower({ frame, grid, appearance }: GridFieldObject, [x, y]: ProbePoint): boolean {
    const km = slantedKm(frame, { x, y }),
      heard =
        appearance === 'storm-land'
          ? Math.hypot(km.x, km.y) <= rainReach
          : Math.hypot(x - frame.x, y - frame.y) <= frame.size / 2;
    const showers = findEnabledFieldObject(
      this.acceptedView.document.root,
      grid.inputs.showers?.object ?? '',
    )?.node;
    if (this.replacementPending.value || showers?.kind !== 'group' || !heard) {
      return false;
    }
    this.queueStructuralEdit(
      addShower(showers, this.worldToGroupFrame(showers.id, { x, y }), this.allocateStructuralId('source')),
      'Shower',
    ).catch((error: unknown) => {
      this.error.value = error instanceof Error ? error.message : String(error);
    });
    return true;
  }
  /** Turns a radar's beam towards `point` and sends a pulse there; a sweep ends with that. */
  private aimRadar({ id, frame, grid }: GridFieldObject, [x, y]: ProbePoint): boolean {
    if (this.replacementPending.value) {
      return false;
    }
    const value = radarAim(frame, grid, { x, y });
    this.beginPropertyGesture('aim-radar', 'Beam');
    const edited = this.edit(
      [{ kind: 'patch-grid-parameter', target: id, parameter: 'aim', value }],
      'aim-radar',
    );
    this.endPropertyGesture();
    edited.then(
      () => this.triggerGrid(id, 'pulse'),
      (error: unknown) => (this.error.value = error instanceof Error ? error.message : String(error)),
    );
    return true;
  }
  private rippleTarget(surface: FieldSurfaceId, drawn = true) {
    const target = this.shownGrid(surface, drawn);
    if (!target) {
      return undefined;
    }
    const { node, output } = target;
    // Every output of a crystal shows the same atoms, which a drop heats.
    const supported =
      node.grid.solver === 'crystal' ||
      this.takesClicks(node) ||
      ((node.grid.solver === 'wave' ||
        node.grid.solver === 'cahn-hilliard' ||
        node.grid.solver === 'lenia') &&
        output.output === 'value') ||
      (node.grid.solver === 'shallow-water' &&
        (output.output === 'value' || (output.output === 'named' && output.name === 'depth')));
    return supported ? target : undefined;
  }
  /** The running grid this pane shows directly, with the output it shows; `drawn` wants the last edit on screen. */
  private shownGrid(surface: FieldSurfaceId, drawn = true) {
    const accepted = this.acceptedView,
      presented = this.presentedScene(surface);
    if (
      !accepted.commit ||
      !presented ||
      presented.commit.generation.session !== accepted.commit.generation.session ||
      (drawn && presented.commit.generation.document !== accepted.commit.generation.document)
    ) {
      return undefined;
    }
    const shown = publishedViewOutput(accepted.workspace, accepted.commit.outputs, surface),
      presentedShown = publishedViewOutput(presented.workspace, presented.commit.outputs, surface);
    if (
      !shown?.descriptor ||
      !presentedShown?.descriptor ||
      fieldRefKey(shown.output) !== fieldRefKey(presentedShown.output) ||
      fieldRefKey(shown.output) !== fieldRefKey(shown.descriptor.ref)
    ) {
      return undefined;
    }
    const found = findEnabledFieldObject(accepted.document.root, shown.output.object),
      node = found?.node;
    if (
      !found?.enabled ||
      node?.kind !== 'grid' ||
      accepted.commit.poses[node.id]?.removed ||
      this.haltedGrids.value.has(node.id) ||
      shown.output.derive
    ) {
      return undefined;
    }
    return { node, output: shown.output };
  }
  /**
   * A fault slips deeper in the rock than its grid shows, the ground behind a house in the round is far off, and in a whole city, which is small in the picture, a click under
   * the street sets a charge off on it.
   */
  private takesPoke(
    document: FieldDocument,
    node: GridFieldObject,
    commit: FieldSessionCommit,
    point: ProbePoint,
  ): boolean {
    return (
      node.grid.solver === 'building' ||
      (node.grid.solver === 'city' && (cityShakesSoil(node.grid.params) || wholeCity(node.grid.params))) ||
      this.pointFitsGrid(document, node, commit, point)
    );
  }
  private pointFitsGrid(
    document: FieldDocument,
    node: Extract<FieldObjectDefinition, { kind: 'grid' }>,
    commit: FieldSessionCommit,
    point: ProbePoint,
  ): boolean {
    const frames = spatialWorldFrames(document.root as unknown as MotionGroup, {
      update: commit.generation.update,
      time: commit.time,
      poses: commit.poses,
    });
    const world = frames.get(node.id);
    if (!world || !Number.isFinite(point[0]) || !Number.isFinite(point[1])) {
      return false;
    }
    const [a, b, c, d, e, f] = gridCellTransform(node, world),
      x = a * point[0] + b * point[1] + c,
      y = d * point[0] + e * point[1] + f,
      { nx, ny } = gridLattice(node.grid, node.frame);
    return Number.isFinite(x) && Number.isFinite(y) && x >= 0 && y <= ny - 1 && x <= nx - 1 && y >= 0;
  }
  selectObject(
    id: string,
    options: { extend?: boolean; selected?: boolean; fromTreeKeyboard?: boolean } = {},
  ): boolean {
    if (this.paint) {
      void this.finishPaint().then((completed) => {
        if (completed) {
          this.selectObject(id, options);
        }
      });
      return true;
    }
    const workspace = this.workspace.value;
    const branch = this.document.value.root;
    const nodes = new Map<string, FieldObjectDefinition>(),
      parents = new Map<string, string>();
    const visit = (node: FieldObjectDefinition, parent?: string) => {
      nodes.set(node.id, node);
      if (parent) {
        parents.set(node.id, parent);
      }
      if (node.kind === 'group') {
        node.children.forEach((child) => visit(child, node.id));
      }
    };
    if (!branch) {
      return false;
    }
    visit(branch);
    const node = nodes.get(id);
    if (!node) {
      return false;
    }
    this.keyboardInspectedObject.value = options.fromTreeKeyboard ? id : undefined;
    this.selectedProp.value = null;
    const excluded = new Set<string>();
    const descendants = (node: FieldObjectDefinition) => {
      excluded.add(node.id);
      if (node.kind === 'group') {
        node.children.forEach(descendants);
      }
    };
    descendants(node);
    for (let ancestor = parents.get(id); ancestor; ancestor = parents.get(ancestor)) {
      excluded.add(ancestor);
    }
    const selected = options.selected ?? (!options.extend || !workspace.selection.includes(id));
    const selection = options.extend ? workspace.selection.filter((other) => !excluded.has(other)) : [];
    if (selected) {
      selection.push(id);
    }
    if (
      selection.length !== workspace.selection.length ||
      selection.some((other, index) => other !== workspace.selection[index])
    ) {
      this.updateWorkspace({ ...workspace, selection });
    }
    return true;
  }
  selectProp(id: string): void {
    const workspace = this.workspace.value;
    if (this.replacementPending.value || !this.document.value.props?.some((prop) => prop.id === id)) {
      return;
    }
    this.endPropertyGesture();
    if (workspace.selection.length) {
      this.updateWorkspace({ ...workspace, selection: [] });
    }
    this.selectedProp.value = id;
  }

  clearSelection(): void {
    this.selectedProp.value = null;
    const workspace = this.workspace.value;
    if (workspace.selection.length) {
      this.updateWorkspace({ ...workspace, selection: [] });
    }
  }

  async addProp(kind: DecorKind, point: ViewPoint): Promise<void> {
    this.placement.value = null;
    const name = decorKinds.find(({ id }) => id === kind)!.name;
    const id = crypto.randomUUID();
    await this.edit([
      { kind: 'put-decor-prop', prop: { id, kind, name, frame: { ...point, size: 0.04, rotation: 0 } } },
    ]);
    this.selectProp(id);
  }

  edit(
    operations: readonly FieldEditOperation[],
    key?: string,
    history: PendingEdit['history'] = 'record',
    details?: Pick<PendingEdit, 'inspectedSetup'>,
  ): Promise<void> {
    const originControlId = currentEditOrigin();
    if (this.paint && history !== 'preserve') {
      const completion = this.finishPaint().then((completed) => {
        if (!completed) {
          throw Error('Paint stroke was interrupted');
        }
        return this.enqueueEdit(operations, key, history, details, originControlId);
      });
      void completion.catch(() => undefined);
      return completion;
    }
    return this.enqueueEdit(operations, key, history, details, originControlId);
  }

  private enqueueEdit(
    operations: readonly FieldEditOperation[],
    key: string | undefined,
    history: PendingEdit['history'],
    details?: Pick<PendingEdit, 'inspectedSetup'>,
    originControlId?: string,
  ): Promise<void> {
    this.gridSizeRefusal.value = null;
    if (history !== 'preserve') {
      this.finishGlide();
    }
    let resolve!: () => void;
    let reject!: (error: unknown) => void;
    const completion = new Promise<void>((accepted, failed) => {
      resolve = accepted;
      reject = failed;
    });
    void completion.catch(() => undefined);
    if (this.disposed || this.terminalError) {
      reject(this.terminalError ?? new Error('Controller is disposed'));
      return completion;
    }
    const entry: PendingEdit = {
      kind: 'edit',
      operations,
      ...(originControlId ? { originControlIds: [originControlId] } : {}),
      history,
      ...details,
      ...(history === 'record' && this.propertyGesture ? { gesture: this.propertyGesture } : {}),
      workspace: this.workspace.value,
      revision: this.workspaceRevision,
      ...(key ? { key } : {}),
      waiters: [{ resolve, reject }],
    };
    if (!this.commands.enqueueEdit(entry)) {
      this.error.value = 'Too many pending edits; wait for the current edit to finish';
      if (originControlId) {
        flashRefusedEditOrigins([originControlId]);
      }
      reject(new Error(this.error.value));
      return completion;
    }
    return completion;
  }
  /**
   * `type` is an influence formula, shape, orbital, emitter or Ideal wave; the placement rule picks its group
   * (`addPlacement`). `at` is the world point to place it on; without one it lands at the scene centre.
   */
  async addSource(type: string = 'blob', at?: ViewPoint): Promise<FieldSessionCommit> {
    this.placement.value = null;
    if (type === 'paint') {
      const object = this.newSource(type, this.allocateStructuralId('source'));
      const commit = await this.queueStructuralEdit(
        [{ kind: 'insert-object', parent: this.document.value.root.id, object }],
        'Add Paint',
      );
      this.updateWorkspace({ ...this.workspace.value, selection: [object.id], tool: 'paint' });
      return commit;
    }
    let object = this.newSource(type, this.allocateStructuralId('source'));
    const placed = this.placementOf(object);
    if (!placed) {
      throw Error(`No group takes ${object.name}: ${this.addRefusal(type)}`);
    }
    const parent = objectIn(this.document.value.root, placed.parent) as FieldGroupDefinition;
    if (object.kind === 'complex-field' && object.producer.kind === 'orbital') {
      const { bohrPerLocalUnit, size } = newOrbitalScale(object.producer.terms, parent);
      object = {
        ...object,
        frame: { ...object.frame, size },
        producer: { ...object.producer, slice: { ...object.producer.slice, bohrPerLocalUnit } },
      };
    }
    if (at) {
      object = { ...object, frame: { ...object.frame, ...this.worldToGroupFrame(placed.parent, at) } };
    }
    return this.queueStructuralEdit(
      [
        {
          kind: 'insert-object',
          parent: placed.parent,
          object,
          ...(placed.childOutput && { childOutput: placed.childOutput }),
        },
      ],
      object.kind === 'complex-field' && object.producer.kind === 'orbital'
        ? 'Add orbital'
        : `Add ${object.name}`,
    );
  }
  /** What `type` is as a new object, before it has a group (an orbital's scale waits for its neighbours). */
  private newSource(type: string, id: string): FieldObjectDefinition {
    if (type === 'paint') {
      return {
        ...scalarObjectDefaults(id),
        name: 'Paint',
        kind: 'field',
        motion: { mode: 'still' },
        gain: 1,
        offset: 0,
        producer: createPaintedPattern('empty', 65),
      };
    }
    if (type === 'barMagnet') {
      return barMagnet(id);
    }
    const frequency = openSpaceSpeed / defaultAddedWaveLength;
    if (type === 'flow') {
      return {
        ...scalarObjectDefaults(id),
        kind: 'vector-field',
        name: 'Flow',
        producer: { kind: 'velocity', kernel: 'uniform', strength: 0.25, scale: 1, seed: 17 },
      };
    }
    if (type === 'emitter') {
      return {
        ...scalarObjectDefaults(id),
        kind: 'complex-field',
        name: 'Emitter',
        producer: {
          kind: 'emitter',
          waveform: { kind: 'steady' },
          frequency,
          amplitude: [0.25, 0],
          phaseRate: 0,
          start: 0,
          detail: defaultEmitterDetail,
        },
      };
    }
    if (type === 'idealWave') {
      return {
        ...scalarObjectDefaults(id),
        kind: 'complex-field',
        name: 'Ideal wave',
        producer: {
          kind: 'complex-wave',
          geometry: 'plane',
          coefficient: [0.25, 0],
          wavenumber: (2 * Math.PI) / defaultAddedWaveLength,
          angularFrequency: 2 * Math.PI * frequency,
        },
      };
    }
    const shape = shapeKinds.find((kind) => kind === type);
    if (shape) {
      return {
        ...scalarObjectDefaults(id),
        kind: 'field',
        name: shapeNames[shape],
        frame: { x: 0.5, y: 0.5, size: 0.08, rotation: 0 },
        gain: 1,
        offset: 0,
        producer: shape === 'circle' ? { kind: 'shape', shape } : { kind: 'shape', shape, aspect: 1.6 },
      };
    }
    if (type in orbitalPresets) {
      const preset = orbitalPresets[type as keyof typeof orbitalPresets];
      return {
        ...scalarObjectDefaults(id),
        kind: 'complex-field',
        name: preset.name,
        producer: {
          kind: 'orbital',
          terms: preset.terms.map((term) => ({ ...term, coefficient: [...term.coefficient] as const })),
          slice: { ...defaultOrbitalSlice },
          orientation: preset.orientation.map((axis) => [...axis]) as unknown as Axes3,
          modelTimeRate: defaultOrbitalModelTimeRate,
        },
      };
    }
    const preset = sourceFormulas.find((item) => item.id === type)!;
    return {
      ...scalarObjectDefaults(id),
      kind: 'field',
      name: type === 'blob' ? 'Source' : preset.name,
      frame: { x: 0.5, y: 0.5, size: 0.18, rotation: 0 },
      gain: 1,
      offset: 0,
      producer: { kind: 'influence', formula: type, softness: 0.12 },
    };
  }
  private designatedGroup(): FieldGroupDefinition | undefined {
    const scalarAggregate = this.workspace.value.scalarAggregate;
    const designated = scalarAggregate ? objectIn(this.document.value.root, scalarAggregate) : undefined;
    return designated?.kind === 'group' ? designated : undefined;
  }
  private placementOf(object: FieldObjectDefinition): AddPlacement | undefined {
    if (object.kind === 'vector-field') {
      return addPlacement(this.document.value.root, this.workspace.value.selection, object);
    }
    if (
      object.kind === 'complex-field' &&
      (object.producer.kind === 'emitter' || object.producer.kind === 'complex-wave')
    ) {
      const workspace = this.workspace.value,
        root = this.document.value.root;
      const eligible = this.waveSourcePlacementGroups(root, object.producer.kind === 'emitter');
      return addPlacement(root, workspace.selection, object, eligible);
    }
    if (object.appearance === 'bar-magnet') {
      const root = this.document.value.root,
        pieces = sceneGrids(this.document.value)
          .flatMap(({ node }) => objectIn(root, node.grid.inputs.pieces?.object ?? '') ?? [])
          .filter(
            (group) => descendants(group).filter(({ kind }) => kind === 'field').length < magnetPieceLimit,
          )
          .map(({ id }) => id);
      return addPlacement(root, [], object, new Set(pieces));
    }
    const designated = this.designatedGroup();
    return designated && addPlacement(designated, this.workspace.value.selection, object);
  }
  /** Groups actually read by exact outputs, plus enabled grids' native Emitters input. */
  private waveSourcePlacementGroups(
    root: FieldGroupDefinition,
    includeGridEmitters: boolean,
  ): ReadonlySet<string> {
    const eligibleGroups = new Set<string>(),
      enabled = new Map<string, boolean>();
    const index = (node: FieldObjectDefinition, ancestorsEnabled: boolean) => {
      const active = ancestorsEnabled && node.enabled;
      enabled.set(node.id, active);
      if (node.kind === 'group') {
        node.children.forEach((child) => index(child, active));
      }
    };
    index(root, true);
    const addEnabledSubtree = (node: FieldObjectDefinition | undefined) => {
      if (!node || !enabled.get(node.id)) {
        return;
      }
      if (node.kind === 'group') {
        eligibleGroups.add(node.id);
        node.children.forEach(addEnabledSubtree);
      }
    };
    const exactConsumers = this.workspace.value.viewState.views;
    for (const view of exactConsumers) {
      for (const ref of [view.subject, ...viewScalars(view, this.outputAvailable)]) {
        const target = objectIn(root, ref.object);
        if (target?.kind === 'group') {
          addEnabledSubtree(target);
        }
      }
    }
    if (includeGridEmitters) {
      const visit = (node: FieldObjectDefinition) => {
        if (node.kind === 'grid' && enabled.get(node.id)) {
          const role = gridSolverRows[node.grid.solver].roles.find((item) => item.kind === 'emitters');
          const target = role && objectIn(root, node.grid.inputs[role.key]?.object ?? '');
          if (target?.kind === 'group') {
            addEnabledSubtree(target);
          }
        } else if (node.kind === 'group') {
          node.children.forEach(visit);
        }
      };
      visit(root);
    }
    return eligibleGroups;
  }
  /** Whether a new `type` has a group to go into, by the rule Add itself follows. */
  canAddInto(type: string): boolean {
    if (type === 'paint') {
      return this.available.value;
    }
    try {
      return this.placementOf(this.newSource(type, 'probe')) !== undefined;
    } catch {
      return false;
    }
  }
  /** Why no group takes `type`, for the type row's title. */
  addRefusal(type: string): string {
    if (type === 'flow') {
      return 'Flow needs a Flow group first';
    }
    if (type === 'barMagnet') {
      return `magnets go on a magnet table, which takes ${magnetPieceLimit} pieces`;
    }
    if (type === 'emitter') {
      return 'emitters need an enabled compatible group read by an exact view or an enabled grid Emitters input';
    }
    if (type === 'idealWave') {
      return 'Ideal waves need an enabled compatible group read by an exact view';
    }
    return type in orbitalPresets
      ? 'orbitals need an orbital group, a physical-density group or a dimensionless influence group'
      : shapeKinds.some((kind) => kind === type)
        ? 'shapes go in a shape group'
        : 'sources need a group of plain values; shape groups take shapes';
  }
  /** `world` in the frame objects of group `parent` are authored in, as the group stands now. */
  private worldToGroupFrame(parent: string, world: ViewPoint): ViewPoint {
    const committed = this.committed.value;
    if (!committed) {
      return world;
    }
    const frames = spatialWorldFrames(this.document.value.root, {
      poses: committed.poses,
      update: committed.generation.update,
      time: committed.time,
    });
    return compositionTransformPoint(inverseCompositionFrame(frames.get(parent)!), world.x, world.y);
  }
  /**
   * A group copies its parent's kind: a sum in the parent's units under a value group, an amplitude group under an
   * amplitude or density group. A shape group starts as a hard Union; adding one inside a shape group nests it.
   */
  async addGroup(units: 'dimensionless' | 'world' = 'dimensionless'): Promise<FieldSessionCommit> {
    const id = this.allocateStructuralId('group'),
      base = {
        ...scalarObjectDefaults(id),
        kind: 'group' as const,
        memberMotion: { mode: 'still' as const },
        children: [],
      };
    if (units === 'world') {
      const object = this.emptyShapeGroup(id),
        placed = this.placementOf(object);
      if (!placed) {
        throw Error('No group takes a shape group: shape groups go in a shape group');
      }
      return this.queueStructuralEdit(
        [
          {
            kind: 'insert-object',
            parent: placed.parent,
            object,
            ...(placed.childOutput && { childOutput: placed.childOutput }),
          },
        ],
        'Add shape group',
      );
    }
    const placed = this.groupPlacement();
    if (!placed) {
      throw Error('No group here can hold another group');
    }
    return this.queueStructuralEdit(
      [
        {
          kind: 'insert-object',
          parent: placed.parent,
          object: { ...base, name: 'Group', aggregate: placed.aggregate },
        },
      ],
      'Add group',
    );
  }
  /** Add an explicit vector sum under the selected Flow sum, or directly under the scene root. */
  async addFlowGroup(): Promise<FieldSessionCommit> {
    const placement = this.flowGroupPlacement();
    const id = this.allocateStructuralId('group');
    return this.queueStructuralEdit(
      [
        {
          kind: 'insert-object',
          parent: placement.parent,
          object: {
            ...scalarObjectDefaults(id),
            kind: 'group',
            name: 'Flow group',
            aggregate: { kind: 'velocity-sum' },
            memberMotion: { mode: 'still' },
            children: [],
          },
        },
      ],
      'Add Flow group',
    );
  }
  /** Availability and insertion share this resolver: selected compatible Flow sum, otherwise the scene root. */
  private flowGroupPlacement(): Readonly<{ parent: string }> {
    const root = this.document.value.root;
    for (const id of this.workspace.value.selection) {
      const selected = objectIn(root, id);
      if (selected?.kind === 'group' && selected.aggregate?.kind === 'velocity-sum') {
        return { parent: selected.id };
      }
    }
    return { parent: root.id };
  }
  canAddFlowGroup(): boolean {
    return this.available.value;
  }
  private emptyShapeGroup(id: string): FieldGroupDefinition {
    return {
      ...scalarObjectDefaults(id),
      kind: 'group',
      name: 'Shape group',
      memberMotion: { mode: 'still' },
      aggregate: {
        kind: 'scalar',
        method: 'union',
        units: 'world',
        gain: 1,
        offset: 0,
        blend: { width: 0, profile: 'cubic' },
      },
      children: [],
    };
  }
  private groupPlacement() {
    const designated = this.designatedGroup();
    return designated && addGroupPlacement(designated, this.workspace.value.selection);
  }
  /** Whether Add group has a parent that can hold one (the selected group, else the designated one). */
  canAddGroup(units: 'dimensionless' | 'world'): boolean {
    try {
      return units === 'world'
        ? this.placementOf(this.emptyShapeGroup('probe')) !== undefined
        : this.groupPlacement() !== undefined;
    } catch {
      return false;
    }
  }
  /** What a value of `output` reads in, for labels; undefined where the output is not admitted. */
  outputUnits(output: FieldRef | undefined): ScalarUnit | AmplitudeUnit | undefined {
    if (!output) {
      return undefined;
    }
    try {
      return fieldOutputUnits(this.outputIndex.value, output);
    } catch {
      return undefined;
    }
  }
  /** Whether a signed-depth output remains an exact distance in the committed scene. */
  outputDistanceAccuracy(output: FieldRef | undefined) {
    // Only a signed depth has an accuracy, and only its answer follows the running poses.
    if (!output || this.outputUnits(output) !== 'world') {
      return undefined;
    }
    const commit = this.committed.value;
    return fieldOutputDistanceAccuracy(
      this.outputIndex.value,
      this.document.value.root,
      output,
      commit?.poses,
      this.document.value.symmetry,
    );
  }
  /** Switches an amplitude group between summing amplitudes and summing densities, with its parent's read. */
  combineAmplitudeGroup(
    id: string,
    kind: 'coherent-amplitude' | 'incoherent-density',
  ): Promise<FieldSessionCommit | undefined> {
    const operations = combineAmplitudeGroupOperations(this.document.value, id, kind);
    return operations.length ? this.queueStructuralEdit(operations, 'Combine') : Promise.resolve(undefined);
  }
  /** Sets the scene's mirror lines (null removes them) as one Undo step named Symmetry. */
  setSymmetry(symmetry: FieldSymmetry | null): Promise<FieldSessionCommit> {
    return this.queueStructuralEdit([{ kind: 'set-symmetry', symmetry }], 'Symmetry');
  }
  /**
   * A Quality edit that sets the scene's slice rate: one Undo step named `label`. The rate has no target for a
   * property gesture to collect, so this is a step of its own, as Symmetry.
   */
  editQualityWithRate(operations: readonly FieldEditOperation[], label: string): void {
    this.queueStructuralEdit(operations, label).catch((error: unknown) => {
      this.error.value = error instanceof Error ? error.message : String(error);
    });
  }
  /** The selected scene objects with their parents, or undefined if no complete selection is available. */
  private selectedObjects(): Map<string, FieldObjectDefinition> | undefined {
    const workspace = this.workspace.value,
      selected = new Map<string, FieldObjectDefinition>();
    if (!this.available.value) {
      return undefined;
    }
    const wanted = new Set(workspace.selection);
    const visit = (node: FieldObjectDefinition): void => {
      if (wanted.has(node.id)) {
        selected.set(node.id, node);
      }
      if (node.kind === 'group') {
        node.children.forEach(visit);
      }
    };
    this.document.value.root.children.forEach(visit);
    return selected.size > 0 && selected.size === wanted.size ? selected : undefined;
  }
  /** Whether Remove selected (and Delete) applies: scene objects, none inside another selected one, none holding the designated aggregate. */
  canRemoveSelection(): boolean {
    const selected = this.selectedObjects();
    if (!selected) {
      return false;
    }
    const designated = this.workspace.value.scalarAggregate;
    const holds = (node: FieldObjectDefinition): boolean =>
      node.id === designated || (node.kind === 'group' && node.children.some(holds));
    const nested = (node: FieldObjectDefinition): boolean =>
      node.kind === 'group' && node.children.some((child) => selected.has(child.id) || nested(child));
    return [...selected.values()].every((node) => !holds(node) && !nested(node));
  }
  /** Whether Duplicate selected (and D) applies: any selection of scene objects. */
  canDuplicateSelection(): boolean {
    return this.selectedObjects() !== undefined;
  }
  removeSelection(): Promise<FieldSessionCommit> {
    this.endPropertyGesture();
    this.endSolo();
    const workspace = this.workspace.value;
    if (!workspace.selection.length) {
      return Promise.reject(Error('Select an object to remove'));
    }
    const operations = workspace.selection.map((target) => ({ kind: 'remove-object' as const, target }));
    return this.queueStructuralEdit(operations, 'Remove objects', workspace);
  }
  /** Copies the selection (D) a small step aside as one Undo step; the selection moves to the copies. */
  async duplicateSelection(): Promise<FieldSessionCommit> {
    this.endPropertyGesture();
    this.endSolo();
    const workspace = this.workspace.value;
    if (!workspace.selection.length) {
      throw Error('Select an object to duplicate');
    }
    const { operations, copies } = duplicateObjectsOperations(
      this.document.value,
      workspace.selection,
      (kind) => this.allocateStructuralId(kind),
      duplicateOffset,
    );
    const commit = await this.queueStructuralEdit(operations, 'Duplicate', workspace);
    this.setWorkspace({ ...this.workspace.value, selection: copies });
    return commit;
  }
  private allocateStructuralId(base: 'source' | 'group'): string {
    const reserved = new Set<string>();
    const collect = (node: FieldObjectDefinition): void => {
      reserved.add(node.id);
      if (node.kind === 'group') {
        node.children.forEach(collect);
      }
    };
    collect(this.document.value.root);
    this.commands.queuedInsertions(this.history).forEach(collect);
    while (true) {
      const candidate = `${base}-${this.nextStructuralId[base]++}`;
      if (!reserved.has(candidate)) {
        return candidate;
      }
    }
  }
  armRecordPlate(target: RecordPlateTarget) {
    if (this.recordingPlate || this.replacementPending.value || !this.available.value) {
      return;
    }
    this.placement.value = null;
    this.recordPlateProgress.value = null;
    if (!recordPlatePlacement(this.acceptedView.document, target)) {
      this.recordPlateProgress.value = {
        grid: target.grid,
        pending: false,
        message: 'No vacant, motion-neutral placement for this plate.',
      };
      return;
    }
    this.recordPlateArmed.value = target;
  }

  cancelRecordPlate(message?: string): boolean {
    const armed = this.recordPlateArmed.peek();
    this.recordPlateArmed.value = null;
    if (armed && message) {
      this.recordPlateProgress.value = { grid: armed.grid, pending: false, message };
    }
    return armed !== null;
  }

  private cancelPlateForRestart(grid?: string) {
    if (!grid || this.recordPlateArmed.peek()?.grid === grid) {
      this.cancelRecordPlate();
    }
    if (!grid || this.recordingPlate?.grid === grid) {
      this.recordingPlate?.abort.abort();
    }
  }

  async recordPlate(target: RecordPlateTarget, scene: PresentedFieldScene, rectangle?: WaveRectangle) {
    if (target !== this.recordPlateArmed.peek()) {
      return;
    }
    this.cancelRecordPlate();
    const progress = (message: string, pending = false) => {
      this.recordPlateProgress.value = { grid: target.grid, pending, message };
    };
    if (!rectangle || rectangle.width * rectangle.height < 2) {
      progress('Select at least two Wave samples inside the grid.');
      return;
    }
    const placement = recordPlatePlacement(scene.document, target);
    const grid = recordPlateGrid(scene, target.grid);
    if (!placement || !grid || this.replacementPending.value) {
      progress('The recording target changed. Select the area again.');
      return;
    }
    if (!recordPlateFits(scene.document.root, Math.max(rectangle.width, rectangle.height))) {
      progress('The recording is too large to save and undo. Select a smaller area.');
      return;
    }
    const abort = new AbortController();
    this.recordingPlate = { grid: target.grid, abort };
    progress('Recording plate…', true);
    try {
      const capture = await this.session.captureWaveRectangle({
        grid: target.grid,
        output: target.output,
        basis: scene.commit.generation,
        axes: grid.axes,
        rectangle,
        receiver: placement.receiver,
        signal: abort.signal,
      });
      if (abort.signal.aborted) {
        throw Error('The recording was canceled.');
      }
      const draft = prepareRecordPlate(target, placement, capture, crypto.randomUUID(), abort.signal);
      if (!draft) {
        progress('The selected area has no varying finite Wave signal.');
        return;
      }
      await this.queueStructuralEdit([], 'Record plate', this.workspace.value, draft);
      progress('Recorded plate added to the grid.');
    } catch (error) {
      if (!this.disposed && !this.replacementPending.value) {
        progress(error instanceof Error ? error.message : String(error));
      }
    } finally {
      this.recordingPlate = undefined;
      if (this.recordPlateProgress.peek()?.pending) {
        this.recordPlateProgress.value = null;
      }
      void this.probes.capture();
    }
  }

  private queueStructuralEdit(
    operations: readonly FieldEditOperation[],
    label: string,
    requestedWorkspace = this.workspace.value,
    recordPlate?: RecordPlateDraft,
  ): Promise<FieldSessionCommit> {
    if (this.paint) {
      return this.finishPaint().then((completed) => {
        if (!completed) {
          throw Error('Paint stroke was interrupted');
        }
        return this.queueStructuralEdit(operations, label, requestedWorkspace, recordPlate);
      });
    }
    this.endPropertyGesture();
    if (!this.available.value || this.commands.full) {
      return Promise.reject(Error('The field session cannot accept a structural edit right now'));
    }
    const workspace = requestedWorkspace;
    return new Promise<FieldSessionCommit>((resolve, reject) => {
      const entry: PendingEdit = {
        kind: 'edit',
        operations,
        history: 'structural',
        historyLabel: label,
        ...(recordPlate ? { recordPlate } : {}),
        workspace,
        revision: this.workspaceRevision,
        waiters: [{ resolve: () => {}, reject, acceptResult: resolve }],
      };
      this.commands.push(entry);
    });
  }
  /** Blows a bubble in each ring that moved with `id`, as a click blows one. */
  blowBubbles(id: string) {
    this.pendingBubbles.add(id);
  }
  /** Makes something happen in a grid at the next pass, even while paused; never a history entry. */
  triggerGrid(grid: string, event: string) {
    if (event === startEvent) {
      this.restartTime('start');
      return;
    }
    this.pendingEvents.push({ grid, event });
  }
  /**
   * Restarts a scene grid from the current document at the next pass: rest state, grid time at scene time plus one
   * slice, the halt cleared. With `start` one that waits goes off. Never a history entry.
   */
  restartGrid(id: string, start = false) {
    this.cancelPlateForRestart(id);
    this.pendingGridRestarts.set(id, start);
    this.haltedGrids.value = new Set([...this.haltedGrids.value].filter((halted) => halted !== id));
  }
  /** Restarts the scene from time 0 at the next pass with its edits kept; never a history entry. */
  restartTime(mode: RestartMode = 'wait') {
    this.cancelPlateForRestart();
    this.afterMovingPaint(() => {
      this.pendingRestartTime = mode;
      this.pendingEvents = [];
    });
  }
  /** A removed grid's halt goes with it: Undo restores the grid at rest. */
  private forgetHaltedGrids(removedIds: readonly string[]) {
    this.haltedGrids.value = new Set([...this.haltedGrids.value].filter((id) => !removedIds.includes(id)));
  }
  /** A canvas drag holds these objects still until `releaseObjects`. */
  holdObjects(ids: readonly string[]) {
    this.heldObjects = [...ids];
  }
  /** Lets the held objects go; `launch` sets running velocities (parent units) from the next step on. */
  releaseObjects(launch: Readonly<Record<string, Readonly<{ x: number; y: number }>>> = {}) {
    this.heldObjects = [];
    this.pendingLaunch = { ...this.pendingLaunch, ...launch };
  }
  /** Gives an object the velocity it starts every lap with, and starts the lap again. */
  aimStart(target: string, initialVelocity: Readonly<{ x: number; y: number }>) {
    this.beginPropertyGesture('aim-start', 'Aim');
    void this.edit([{ kind: 'patch-spatial-transform', target, patch: { initialVelocity } }], 'aim-start');
    this.endPropertyGesture();
    this.restartTime();
  }
  /** Small bodies let go beside a planet go round with it from where the drag ended; returns which these are. */
  settleTestBodies(ids: readonly string[]): readonly string[] {
    const { document, commit } = this.acceptedView,
      system = lagrangeSystem(document.root),
      bodies = system && commit ? ids.filter((id) => isTestBody(system, id)) : [];
    if (bodies.length) {
      void this.edit(
        bodies.map((target) => ({
          kind: 'patch-spatial-transform',
          target,
          patch: startTurning(system!, commit!.poses, commit!.poses[target].frame),
        })),
        'canvas-spatial-transform',
      );
    }
    return bodies;
  }
  editSpatialTransform(operations: readonly FieldEditOperation[]): Promise<void> {
    if (operations.some((operation) => operation.kind !== 'patch-spatial-transform')) {
      return Promise.reject(new Error('Canvas spatial gestures require spatial transform operations'));
    }
    return this.edit(operations, 'canvas-spatial-transform');
  }
  applyGravityOrbitSpeed(id: string, speed: GravityOrbitSpeed): void {
    if (this.replacementPending.value || this.commands.replacementQueued) {
      return;
    }
    this.beginPropertyGesture('gravity-orbit-speed', speed === 'circular' ? 'Orbit speed' : 'Escape speed');
    void this.edit([{ kind: 'set-gravity-orbit-speed', target: id, speed }]);
    this.endPropertyGesture();
  }
  beginPropertyGesture(key: string, label = key, owner?: object) {
    if (this.propertyGesture?.key === key && this.propertyGesture.owner === owner) {
      return;
    }
    this.endPropertyGesture();
    this.propertyGesture = { key, label, owner };
    this.historyRevision.value++;
  }
  get gestureActive(): boolean {
    void this.historyRevision.value;
    return this.propertyGesture !== undefined;
  }
  ownsPropertyGesture(owner: object): boolean {
    return this.propertyGesture?.owner === owner;
  }
  endPropertyGesture(owner?: object) {
    if (owner !== undefined && this.propertyGesture?.owner !== owner) {
      return;
    }
    this.propertyGesture = undefined;
    const accepted = this.gestures.acceptedGesture;
    // The pump may still be rendering after accepting the last edit. Only authored edits can extend the gesture.
    if (accepted && !this.applyingEdit && !this.commands.hasEditInGesture(accepted)) {
      this.gestures.finish();
    }
    this.historyRevision.value++;
  }
  private cleanRemovedWorkspaceReferences(
    workspace: MainWorkspace,
    removedIds: readonly string[],
  ): MainWorkspace {
    const removed = new Set(removedIds);
    return this.withWorkspaceSolo(workspace, {
      ...workspace,
      selection: workspace.selection.filter((id) => !removed.has(id)),
    });
  }
  /** Views an accepted edit left on an output the document no longer offers move with it (`withFollowedOutputs`). */
  private followLiveOutputs(document: FieldDocument) {
    const followed = withFollowedOutputs(this.workspace.value, document);
    if (followed !== this.workspace.value) {
      this.workspace.value = this.withWorkspaceSolo(this.workspace.value, followed);
      this.workspaceRevision++;
      this.labels.reconcile();
      this.probes.reconcile();
    }
  }
  private rejectPendingEdits(error: unknown) {
    this.compiling = undefined;
    this.preparingReplacement.value = null;
    this.commands.rejectAll(error, () => this.probes.recordingResetDropped());
  }
  /** Where Back to full view returns, and the box the stage keeps clear of floating controls. */
  readonly openingCamera = signal<MainWorkspace['camera'] | undefined>(undefined);
  private openingFrame!: ViewFrame;
  private readonly rasters = new Map<FieldSurfaceId, ViewRaster>();
  private openAt({ camera, frame }: OpeningView) {
    this.openingCamera.value = camera;
    if (!sameCompositionValue(frame, this.openingFrame)) {
      this.openingFrame = frame;
      for (const [surface, raster] of this.rasters) {
        this.session.resizeView(surface, { ...raster, frame });
      }
    }
  }
  private captureAuthoredSceneBaseline(
    document: FieldDocument,
    workspace: MainWorkspace,
    origin: AuthoredSceneBaseline['origin'],
  ) {
    const opening = openingView(document, workspace);
    this.openAt(opening);
    this.authoredSceneBaseline = {
      opening,
      origin,
      root: structuredClone(document.root),
      props: structuredClone(document.props),
      callouts: structuredClone(document.callouts),
      viewState: copySceneViewState(workspace.viewState),
      scalarAggregate: workspace.scalarAggregate,
      analysisPresetOverride: workspace.analysisPresetOverride,
      playback: { ...workspace.playback },
    };
  }
  private resetAuthoredScene() {
    this.endSolo();
    const baseline = this.authoredSceneBaseline,
      workspace = this.workspace.value,
      currentDocument = this.document.value;
    if (!baseline) {
      this.error.value = 'No accepted scene baseline is available';
      return;
    }
    const { props: _props, callouts: _callouts, ...currentScene } = currentDocument;
    const document: FieldDocument = {
      ...currentScene,
      ...(baseline.props === undefined ? {} : { props: structuredClone(baseline.props) }),
      ...(baseline.callouts === undefined ? {} : { callouts: structuredClone(baseline.callouts) }),
      root: structuredClone(baseline.root),
    };
    // As on a scene load (fx-042zc, fx-00j9n): views keep their count, contour mode, density, Fix grid and X-ray;
    // the scene's output and policy, its density override and (without Keep current look) the saved Looks return,
    // by view id. A view the file never had takes A's output and keeps its own Look.
    const saved = baseline.viewState.views,
      { analysisPresetOverride: _override, ...retained } = workspace;
    const views = workspace.viewState.views.map(({ showPresetId, ...view }) => {
      const file = saved.find((candidate) => candidate.id === view.id);
      const scene = file ?? saved[0];
      const restoreLook = file && !workspace.keepCurrentLook;
      const savedShow = restoreLook ? file.showPresetId : showPresetId;
      return {
        ...view,
        ...quantitiesOf(scene),
        ...(restoreLook ? { look: copyLook(file.look), lookId: file.lookId } : {}),
        ...(savedShow === undefined ? {} : { showPresetId: savedShow }),
      };
    });
    const restoredWorkspace: MainWorkspace = withoutDanglingProbes({
      ...retained,
      selection: workspace.selection.filter((id) => findFieldObject(document.root, id)),
      scalarAggregate: baseline.scalarAggregate,
      viewState: { provenance: baseline.viewState.provenance, views, inspectedCell: null },
      playback: { ...baseline.playback },
      tool: 'pan',
      ...(baseline.analysisPresetOverride ? { analysisPresetOverride: baseline.analysisPresetOverride } : {}),
    });
    this.queueReplacement(document, restoredWorkspace, baseline.origin);
  }
  replace(document: FieldDocument, workspace: MainWorkspace): Promise<void> | undefined {
    this.dropSolo();
    return this.queueReplacement(document, workspace, 'file');
  }
  /** Opens what the page's address names; as at the page's start, Reset of a catalogue scene loads it again. */
  openAddress(document: FieldDocument, workspace: MainWorkspace): Promise<void> | undefined {
    this.dropSolo();
    const origin = workspace.viewState.provenance.kind === 'preset' ? 'preset' : 'file';
    return this.queueReplacement(document, workspace, origin, { carriedViews: true });
  }
  private queueReplacement(
    document: FieldDocument,
    workspace: MainWorkspace,
    origin: Replacement['origin'],
    options: Pick<Replacement, 'carriedViews'> = {},
  ): Promise<void> | undefined {
    if (this.disposed || this.terminalError) {
      return;
    }
    if (this.paint) {
      return this.finishPaint(false).then(() => this.queueReplacement(document, workspace, origin, options));
    }
    this.lookPreview = undefined;
    // The one hook for every scene change (fx-ntrs3): the setup left goes to the back slot once a replacement is
    // committed (fx-d18eq), the showing picture dissolves into the new scene. Only the first outstanding replacement
    // captures: a later one would capture a target never shown. Before the first commit there is nothing to leave.
    const committed = this.committed.value;
    if (committed && !this.leaving) {
      this.leaving = this.captureDeparture(committed);
    }
    const captured = this.beginFade(this.workspaceRevision + 1);
    this.pendingMutate.value = null;
    this.mutateStatus.value = '';
    this.endPropertyGesture();
    this.cancelPlateForRestart();
    this.recordPlateProgress.value = null;
    this.placement.value = null;
    this.selectedProp.value = null;
    this.replacementPending.value = true;
    this.commands.queueReplacement({
      document,
      workspace,
      ...options,
      revision: this.workspaceRevision + 1,
      origin,
    });
    this.rejectPendingEdits(new Error('Edit superseded by scene replacement'));
    this.pendingSeconds = 0;
    this.probes.dropPendingCell();
    this.updateWorkspace(workspace);
    return captured;
  }
  private captureDeparture(commit: FieldSessionCommit): SceneDeparture {
    const setup = this.snapshotForRecipe();
    const accepted = { document: this.document.value, workspace: this.acceptedWorkspace };
    let showing: MorphShowing = {
      document: accepted.document,
      poses: commit.poses,
      camera: accepted.workspace.camera,
    };
    const surface = this.slotSurface?.();
    const panes = this.presentedScenes.peek();
    const focus = this.lensReadings.peek();
    const overlay = this.display.value.morphSeconds > 0 ? this.morphOverlay : undefined;
    const morphPanes = overlay ? this.morphPanes?.() : undefined;
    const separateStill = !overlay || (morphPanes?.size ?? 0) > 1;
    let still: string | null = null;
    const morph = overlay
      ? this.session
          .captureNextDraw(overlay, {
            panes: morphPanes,
            accept: (basis) =>
              this.captureMatches(basis, accepted, panes.get(basis.submitted.surface)?.submitted),
            compose: (context, basis) => {
              paintCapturedPresentation(context, basis, focus.get(basis.submitted.surface));
              showing = { document: basis.document, poses: basis.poses, camera: basis.submitted.camera };
              if (
                !separateStill &&
                basis.submitted.surface === surface &&
                this.captureMatches(basis, setup, panes.get(surface)?.submitted) &&
                sameCompositionValue(basis.workspace.probes.line, setup.workspace.probes.line)
              ) {
                const { cssWidth, cssHeight } = basis.submitted.raster;
                still = captureCanvasPane(context, cssWidth, cssHeight);
              }
            },
          })
          .catch(() => false)
      : Promise.resolve(false);
    // A clipped composite cannot supply a full slot image. Queue both draws before the replacement.
    const fullStill =
      separateStill && surface !== undefined ? this.captureSlotPane(setup, surface) : Promise.resolve(null);
    const capture = Promise.all([morph, fullStill]).then(([morph, fullStill]) => ({
      morph,
      still: separateStill ? fullStill : morph ? still : null,
    }));
    return {
      setup,
      get showing() {
        return showing;
      },
      capture,
      accepted: false,
    };
  }

  /** Superseding requests reuse the first outgoing image. Layout changes wait for its copy. */
  private beginFade(revision: number): Promise<void> | undefined {
    this.endFade();
    const departure = this.leaving;
    if (!departure) {
      return;
    }
    const overlay = this.morphOverlay;
    const fade =
      overlay && this.display.value.morphSeconds > 0
        ? (this.fade = { revision, accepted: false, running: false })
        : undefined;
    return departure.capture.then(({ morph }) => {
      if (!overlay || !fade || this.fade !== fade) {
        return;
      }
      if (morph) {
        overlay.style.opacity = '1';
        overlay.dataset.morph = '';
      } else {
        this.endFade();
      }
    });
  }
  private publishDeparture(departure: SceneDeparture) {
    this.leaving = undefined;
    if (departure.accepted) {
      this.onLeave?.(
        departure.setup,
        departure.capture.then(({ still }) => still),
      );
    }
  }
  /** From the new scene's first frame the old picture eases out over Morph time. */
  private runFade() {
    const fade = this.fade,
      overlay = this.morphOverlay;
    if (!fade?.accepted || fade.running || !overlay) {
      return;
    }
    fade.running = true;
    const started = performance.now(),
      milliseconds = this.display.value.morphSeconds * 1000;
    const step = (now: number) => {
      const t = Math.min(1, Math.max(0, now - started) / milliseconds);
      if (t >= 1) {
        this.finishGlide();
        this.endFade();
        return;
      }
      // Ease-in-out quadratic.
      const eased = t < 0.5 ? 2 * t * t : 1 - 2 * (1 - t) * (1 - t);
      overlay.style.opacity = String(1 - eased);
      this.applyGlide(eased);
      fade.frame = requestAnimationFrame(step);
    };
    fade.frame = requestAnimationFrame(step);
  }
  /** From acceptance, paired objects sit where they showed (`step(0)`); the fade's frames then ease them to the target. */
  private startGlide(showing: MorphShowing, replacement: Replacement) {
    const camera = replacement.workspace.camera,
      step = planMorph(showing, { document: replacement.document, camera });
    if (!this.fade || !step) {
      return;
    }
    const landing = step(1);
    this.acceptedGlide = this.fade.glide = {
      step,
      document: replacement.document,
      landing,
      landedEdits: landing.operations.length === 0,
    };
    this.pendingSeconds = 0;
    this.applyGlide(0);
  }
  private applyGlide(e: number, glide = this.fade?.glide, preserveWorkspaceCamera = false) {
    if (!glide) {
      return;
    }
    const { operations, camera: landingCamera } = e === 1 ? glide.landing : glide.step(e),
      camera = preserveWorkspaceCamera ? this.workspace.value.camera : landingCamera;
    if (operations.length) {
      // Preserved edits keep no history and coalesce under their key; a refused one lands the target.
      this.edit(operations, 'glide', 'preserve').catch(() => {
        if (this.fade?.glide === glide) {
          this.finishGlide();
        }
      });
    }
    const current = this.workspace.value.camera;
    if (camera.x !== current.x || camera.y !== current.y || camera.zoom !== current.zoom) {
      this.updateWorkspace({ ...this.workspace.value, camera });
    }
    if (e === 1) {
      glide.landingCameraRevision = this.workspaceRevision;
    }
  }
  /**
   * Lands the target at once and drops the dissolve: the end of the glide, and the first step of anything that acts on
   * the document (an edit, Undo or Redo). A successful scene change drops it; a final refused replacement can land its
   * accepted target after rejection.
   */
  private finishGlide(glide = this.fade?.glide, preserveWorkspaceCamera = false) {
    if (!glide) {
      return;
    }
    this.applyGlide(1, glide, preserveWorkspaceCamera);
    this.endFade();
    this.autoSnapDue = true;
  }
  /** Camera input starts from the landed target, so later glide frames cannot overwrite it. */
  finishGlideForCameraInput() {
    this.finishGlide();
  }
  private endFade() {
    if (this.fade?.frame !== undefined) {
      cancelAnimationFrame(this.fade.frame);
    }
    this.fade = undefined;
    if (this.morphOverlay) {
      delete this.morphOverlay.dataset.morph;
    }
  }
  get canMutate(): boolean {
    void this.historyRevision.value;
    return (
      this.available.value &&
      !this.replacementPending.value &&
      !this.pendingMutate.value &&
      !this.painting.value &&
      !this.propertyGesture &&
      hasRemixableFieldScalars(this.document.value, this.workspace.value.selection)
    );
  }
  private mutate() {
    if (!this.canMutate) {
      return;
    }
    try {
      const seed = crypto.getRandomValues(new Uint32Array(1))[0];
      const before = this.document.value;
      const workspace = this.acceptedWorkspace;
      const amount = this.mutateAmount.value;
      const after = remixFieldDocument(before, workspace, seed, {
        amount: amount / 100,
        selection: this.workspace.value.selection,
      });
      if (after === before) {
        return;
      }
      const operations: FieldEditOperation[] = [];
      const visit = (previous: FieldObjectDefinition, next: FieldObjectDefinition): void => {
        if (previous === next) {
          return;
        }
        if (previous.kind === 'group' && next.kind === 'group') {
          previous.children.forEach((child, index) => visit(child, next.children[index]));
        } else if (previous.kind === 'field' && next.kind === 'field') {
          if (previous.frame !== next.frame) {
            operations.push({
              kind: 'patch-spatial-transform',
              target: previous.id,
              patch: { frame: { x: next.frame.x, y: next.frame.y, size: next.frame.size } },
            });
          }
          if (previous.gain !== next.gain) {
            operations.push({
              kind: 'patch-scalar-values',
              targets: [previous.id],
              patch: { gain: next.gain },
            });
          }
          if (
            previous.producer.kind === 'influence' &&
            next.producer.kind === 'influence' &&
            previous.producer.softness !== next.producer.softness
          ) {
            operations.push({
              kind: 'patch-scalar-influence',
              targets: [previous.id],
              patch: { softness: next.producer.softness },
            });
          }
        }
      };
      visit(before.root, after.root);
      const pending = { seed };
      this.pendingMutate.value = pending;
      this.mutateStatus.value = `Applying Mutate ${amount}% · Seed ${seed}`;
      void this.edit(operations).then(
        () => {
          if (this.pendingMutate.value === pending) {
            this.pendingMutate.value = null;
            this.mutateStatus.value = `Applied Mutate ${amount}% · Seed ${seed}`;
          }
        },
        () => {
          if (this.pendingMutate.value === pending) {
            this.pendingMutate.value = null;
            this.mutateStatus.value = `Mutate ${amount}% rejected · Seed ${seed}`;
          }
        },
      );
    } catch (error) {
      this.error.value = error instanceof Error ? error.message : String(error);
    }
  }
  get canUndo(): boolean {
    void this.historyRevision.value;
    return (
      this.available.value && !this.propertyGesture && (this.painting.value || !!this.history.peekUndo())
    );
  }
  get canRedo(): boolean {
    void this.historyRevision.value;
    return (
      this.available.value && !this.propertyGesture && (this.painting.value || !!this.history.peekRedo())
    );
  }
  /** The name of the step Undo would revert. */
  get undoLabel(): string | undefined {
    return this.canUndo ? this.history.peekUndo()?.entry.label : undefined;
  }
  /** The name of the step Redo would reapply. */
  get redoLabel(): string | undefined {
    return this.canRedo ? this.history.peekRedo()?.entry.label : undefined;
  }
  undo() {
    if (this.canUndo) {
      this.endSolo();
      this.requestHistory('undo');
    }
  }
  redo() {
    if (this.canRedo) {
      this.endSolo();
      this.requestHistory('redo');
    }
  }
  private requestHistory(direction: PendingHistory['direction']) {
    if (this.paint) {
      void this.finishPaint().then((completed) => {
        if (completed) {
          this.requestHistory(direction);
        }
      });
      return;
    }
    if (this.commands.full) {
      this.error.value = 'Too many pending edits; wait for the current edit to finish';
      return;
    }
    this.commands.enqueueHistory({
      direction,
      workspace: this.workspace.value,
      revision: this.workspaceRevision,
    });
  }
  private paintedProducer(target: string): PaintedProducer {
    const node = findFieldObject(this.document.value.root, target);
    if (node?.kind !== 'field' || node.producer.kind !== 'painted') {
      throw Error('The paint target no longer has authored samples');
    }
    return node.producer;
  }

  private paintTargetMoves(root: FieldGroupDefinition, target: string): boolean {
    const motions = resolvedMotions(root);
    const still = (node: FieldObjectDefinition): boolean =>
      (!motions.has(node.id) || motions.get(node.id)?.mode === 'still') &&
      (node.id === target || (node.kind === 'group' && node.children.some(still)));
    return !still(root);
  }

  /** Settle a paused moving target before another action can advance or reset its accepted frame. */
  private afterMovingPaint(action: () => void) {
    if (!this.paint?.moving) {
      action();
      return;
    }
    void this.finishPaint().then((completed) => {
      if (completed) {
        action();
      }
    });
  }

  get paintTarget() {
    const workspace = this.workspace.value;
    const selected = workspace.selection[0];
    const commit = this.committed.value;
    if (!commit || !selected || workspace.selection.length !== 1 || this.replacementPending.value) {
      return undefined;
    }
    const root = this.document.value.root;
    const result = findEnabledFieldObject(root, selected);
    if (!result?.enabled || result.node.kind !== 'field' || result.node.producer.kind !== 'painted') {
      return undefined;
    }
    const frame = spatialWorldFrames(root, {
      poses: commit.poses,
      update: commit.generation.update,
      time: commit.time,
    }).get(selected);
    if (!frame) {
      return undefined;
    }
    return {
      id: selected,
      name: result.node.name,
      frame,
      samples: result.node.producer.samples,
      ready: !workspace.playback.playing || !this.paintTargetMoves(root, selected),
    };
  }

  /** `paintTarget` without its running frame, for the panels. */
  readonly paintSubject = steady(() => {
    const target = this.paintTarget;
    return target && { name: target.name, samples: target.samples, ready: target.ready };
  });

  beginPaint(point: PaintPoint): boolean {
    const target = this.paintTarget;
    if (
      !this.available.value ||
      !target?.ready ||
      this.paint ||
      this.commands.length ||
      this.applyingEdit ||
      this.commands.outstandingHistory().length ||
      this.workspace.value.tool !== 'paint'
    ) {
      return false;
    }
    this.endPropertyGesture();
    const frame = inverseCompositionFrame(target.frame);
    const controller = new PaintController(
      { target: target.id, producer: this.paintedProducer(target.id) },
      async (edit) => {
        await this.enqueueEdit([edit], undefined, 'preserve');
        return this.paintedProducer(target.id);
      },
      (stroke) => {
        this.history.record({
          label: 'Paint stroke',
          forward: [stroke.forward],
          inverse: [stroke.inverse],
        });
        this.historyRevision.value++;
      },
    );
    const paint: NonNullable<MainController['paint']> = {
      controller,
      frame,
      target: target.id,
      samples: target.samples,
      moving:
        !this.workspace.value.playback.playing && this.paintTargetMoves(this.document.value.root, target.id),
      latest: { point, brush: this.workspace.value.brushValue },
      finishing: false,
    };
    this.paint = paint;
    this.painting.value = true;
    const started = controller.beginStroke(
      compositionTransformPoint(frame, point.x, point.y),
      paint.latest.brush,
    );
    void started.catch((error) => this.reportError(error));
    return true;
  }

  movePaint(point: PaintPoint) {
    const paint = this.paint;
    if (!paint || paint.finishing) {
      return;
    }
    const target = this.paintTarget;
    if (
      !target?.ready ||
      target.id !== paint.target ||
      target.samples !== paint.samples ||
      !sameCompositionValue(inverseCompositionFrame(target.frame), paint.frame)
    ) {
      void this.finishPaint(false);
      return;
    }
    paint.latest = { point, brush: this.workspace.value.brushValue };
    void paint.controller
      .moveStroke(compositionTransformPoint(paint.frame, point.x, point.y), paint.latest.brush)
      .catch((error) => this.reportError(error));
  }

  endPaint(point: PaintPoint): Promise<boolean> {
    return this.finishPaint(true, point);
  }

  async finishPaint(complete = true, point?: PaintPoint): Promise<boolean> {
    const paint = this.paint;
    if (!paint) {
      return true;
    }
    if (!complete) {
      paint.interrupted = true;
      if (paint.completion) {
        await paint.controller.sealAcceptedPrefix();
      }
    }
    const controller = paint.controller;
    if (!paint.completion) {
      paint.finishing = true;
      if (point) {
        paint.latest = { point, brush: this.workspace.value.brushValue };
      }
      const target = this.paintTarget;
      const canFinish =
        complete &&
        target?.ready &&
        target.id === paint.target &&
        target.samples === paint.samples &&
        sameCompositionValue(inverseCompositionFrame(target.frame), paint.frame);
      paint.completion = (async () => {
        try {
          if (!canFinish) {
            await controller.sealAcceptedPrefix();
            return false;
          }
          const { point, brush } = paint.latest;
          await controller.finishStroke(compositionTransformPoint(paint.frame, point.x, point.y), brush);
          return !paint.interrupted;
        } catch (error) {
          await controller.sealAcceptedPrefix();
          paint.failureReported = true;
          this.reportError(error);
          return false;
        } finally {
          if (this.paint === paint) {
            this.paint = undefined;
            this.painting.value = false;
            this.autoSnapDue = true;
          }
        }
      })();
    }
    const completed = await paint.completion;
    if (complete && !completed && !paint.failureReported && !this.terminalError && !this.disposed) {
      paint.failureReported = true;
      this.reportError('Paint stroke was interrupted. Only the accepted part was kept.');
    }
    return completed;
  }

  /** Feeds the cursor chip: reads the view's output under the cursor, or stops with null (see ProbeCoordinator.watchCursor). */
  watchCursor(target: { view: number; position: ProbePoint } | null) {
    this.probes.watchCursor(target);
  }
  stopWatchingCursor(view: number) {
    this.probes.stopWatchingCursor(view);
  }
  /** One GPU reading of a view's scalar output at a world point; moves no probe (see ProbeCoordinator.readValueAt). */
  readValueAt(view: number, position: ProbePoint, source?: 'threshold'): Promise<number | null> {
    return this.probes.readValueAt(view, position, source);
  }
  /** Inspects a cell of the view clicked, in that view's grid. */
  inspectCell(cell: readonly [number, number], view: number) {
    const workspace = this.workspace.value;
    const mode = workspace.viewState;
    const inspected = activeView(workspace, view);
    if (!inspected || typeOf(inspected.subject) !== 'scalar') {
      this.error.value = 'Cell inspection needs an explicit scalar output';
      return;
    }
    this.probes.inspect(cell);
    this.updateWorkspace({
      ...workspace,
      viewState: { ...mode, inspectedCell: { view, cell } },
    });
  }
  /**
   * Gives a view its canvas. The session starts with the constructor's canvas attached as view 0, so the first claim
   * on view 0 adopts that attachment; once view 0 is removed, a later view 0 attaches like any other. The latest
   * claim on a surface owns it: a stage can mount before the one it replaces has released the surface (seen in
   * Firefox on a quick remove and add), so a release by a superseded owner does nothing.
   */
  attachView(
    surface: FieldSurfaceId,
    canvas: HTMLCanvasElement,
    owner: { synchronizeRaster: () => void },
  ): Promise<void> {
    this.viewOwners.set(surface, owner);
    if (surface === 0 && !this.initialViewAdopted) {
      this.initialViewAdopted = true;
      return Promise.resolve();
    }
    return this.queueViewChange(async () => {
      if (this.viewOwners.get(surface) === owner) {
        // A superseded owner may still hold the surface; detaching first makes this claim's canvas the attached one.
        await this.session.detachView(surface);
        await this.session.attachView(surface, canvas);
      }
    });
  }
  detachView(surface: FieldSurfaceId, owner: object): Promise<void> {
    if (this.viewOwners.get(surface) !== owner) {
      return Promise.resolve();
    }
    this.viewOwners.delete(surface);
    this.rasters.delete(surface);
    return this.queueViewChange(async () => {
      if (this.viewOwners.has(surface)) {
        return;
      }
      await this.session.detachView(surface);
      const next = new Map(this.presentedScenes.value);
      next.delete(surface);
      this.presentedScenes.value = next;
    });
  }
  /** Attaches and detaches run in call order, after startup. */
  private queueViewChange(change: () => Promise<void>): Promise<void> {
    const result = this.viewChanges.then(() => this.ready).then(change);
    this.viewChanges = result.catch(() => undefined);
    return result;
  }
  setViewVisible(surface: FieldSurfaceId, visible: boolean): void {
    this.session.setViewVisible(surface, visible);
  }
  setViewCoverage(surface: FieldSurfaceId, requestedCovered: boolean, displayedCovered: boolean): void {
    this.session.setViewCoverage(surface, requestedCovered, displayedCovered);
  }
  synchronizeViewRaster(surface: FieldSurfaceId): number {
    this.viewOwners.get(surface)?.synchronizeRaster();
    return this.session.viewRevision(surface);
  }
  resizeView(surface: FieldSurfaceId, size: ViewRaster | number, height?: number, dpr?: number): void {
    const raster = typeof size === 'number' ? measuredViewRaster(size, height!, dpr!) : size;
    this.rasters.set(surface, raster);
    this.session.resizeView(surface, { ...raster, frame: this.openingFrame });
  }
  setValueLabelMeasure(measureText: (text: string) => number) {
    this.labels.setMeasure(measureText);
  }
  /** The display frame: counts the time owed, reads FPS as idle when nothing was drawn, and runs one pass. */
  frame(now: number): Promise<void> {
    if (this.disposed || this.terminalError) {
      return Promise.resolve();
    }
    const elapsed =
      this.lastFrame === undefined
        ? 0
        : Math.max(0, Math.min(MAX_FRAME_SECONDS, (now - this.lastFrame) / 1000));
    // A stall (resumed tab, long compile) is bounded, not reported: it leaves the rate window empty.
    if (this.lastFrame !== undefined && now - this.lastFrame >= MAX_FRAME_SECONDS * 1000) {
      this.recentAdvances.length = 0;
    }
    this.lastFrame = now;
    const workspace = this.workspace.value;
    // The clock holds while objects glide (fx-54phg); the new setup then plays from time 0.
    const gliding = !!this.fade?.glide?.landing.operations.length;
    if (gliding) {
      this.pendingSeconds = 0;
    }
    if (workspace.playback.playing && this.available.value && !gliding) {
      // A pass still running (a compile, a readback) lets at most MAX_FRAME_SECONDS of wall time pile up, so a
      // stall slips instead of landing as one long advance.
      const { provenance } = workspace.viewState,
        lead = provenance.kind === 'preset' ? (sceneLeads.get(provenance.id) ?? 0) : 0,
        rate = this.speed * ((this.committed.value?.time ?? 0) < lead ? LEAD_FACTOR : 1);
      this.pendingSeconds = Math.min(
        MAX_SCENE_SECONDS_PER_FRAME,
        this.slowMotion.covers(MAX_FRAME_SECONDS) * rate,
        this.pendingSeconds + this.slowMotion.covers(elapsed) * rate,
      );
      this.reachedSpeed.value = this.measureReachedSpeed(now, this.speed);
      this.noteSlowMotion(now);
    } else {
      this.playedAt = undefined;
      this.slowedTo.value = null;
      this.recentAdvances.length = 0;
      this.reachedSpeed.value = null;
    }
    if (
      this.recentFrames.length &&
      performance.now() - this.recentFrames[this.recentFrames.length - 1] > READOUT_WINDOW_MS
    ) {
      this.recentFrames.length = 0;
      this.fps.value = 'idle';
    }
    return this.drain();
  }
  /** Said for at least a second, as nobody can read a flash. */
  private noteSlowMotion(now: number) {
    const { share } = this.slowMotion;
    if (share < REACHED_SHOWN_BELOW) {
      this.slowNoteUntil = now + 1000;
      this.slowedTo.value = Number((this.speed * share).toPrecision(1));
    } else if (now > this.slowNoteUntil) {
      this.slowedTo.value = null;
    }
  }
  /** Scene seconds taken per real second over the readout window, when that is clearly under Speed. */
  private measureReachedSpeed(now: number, speed: number): number | null {
    while (this.recentAdvances.length && this.recentAdvances[0].at < now - READOUT_WINDOW_MS) {
      this.recentAdvances.shift();
    }
    const first = this.recentAdvances[0],
      last = this.recentAdvances[this.recentAdvances.length - 1];
    if (!first || last.at - first.at < READOUT_WINDOW_MS / 2) {
      return null;
    }
    // The first advance covers time before the window, as in the FPS count.
    const rate =
      (this.recentAdvances.reduce((sum, advance) => sum + advance.seconds, 0) - first.seconds) /
      ((last.at - first.at) / 1000);
    return rate < speed * REACHED_SHOWN_BELOW ? rate : null;
  }
  private accept(
    result: FieldSessionCommit,
    document: FieldDocument,
    workspace: MainWorkspace,
    revision: number,
    replacement = false,
  ) {
    batch(() => {
      this.acceptLookReplacements(revision, replacement);
      // Time running back inside one document is a Restart time or a lap, which restart every grid.
      if (
        this.committed.value &&
        this.committed.value.generation.document === result.generation.document &&
        result.time < this.committed.value.time &&
        this.haltedGrids.value.size
      ) {
        this.haltedGrids.value = new Set();
      }
      if (this.committed.value && this.committed.value.generation.document !== result.generation.document) {
        // effectiveControls survives for display; getDisplayControls matches session and lattice.
        this.scalarControlRevisions.clear();
        this.executedScalarOutputs.clear();
      }
      this.document.value = document;
      this.recordExecutedScalarOutputs(
        workspace,
        result.outputs,
        result.generation.session,
        result.generation.document,
      );
      if (this.selectedProp.value && !document.props?.some(({ id }) => id === this.selectedProp.value)) {
        this.selectedProp.value = null;
      }
      this.acceptedWorkspaceState.value = workspace;
      this.acceptedWorkspaceRevision = revision;
      this.clearLandedGlide();
      this.committed.value = result;
      this.rejectionPending = false;
      this.clearRefusal();
      this.updateReadouts(result.diagnostics);
      this.probes.reconcileInspection();
      this.probes.reconcile();
    });
  }
  /** Averaged because Firefox's clock moves in whole milliseconds: one update reads 0 or 1, many read true. */
  private updateReadouts({ updateMs, timings }: FieldSessionDiagnostics) {
    const now = performance.now();
    this.recentCommits.push({ at: now, updateMs, timings });
    while (this.recentCommits[0].at < now - READOUT_WINDOW_MS) {
      this.recentCommits.shift();
    }
    this.updateMs.value =
      this.recentCommits.reduce((sum, commit) => sum + commit.updateMs, 0) / this.recentCommits.length;
    const sums: Record<string, number> = {};
    for (const { timings: stages } of this.recentCommits) {
      for (const [key, ms] of Object.entries(stages ?? {})) {
        if (typeof ms === 'number') {
          sums[key] = (sums[key] ?? 0) + ms;
        }
      }
    }
    this.stageMs.value = Object.fromEntries(
      Object.entries(sums).map(([key, sum]) => [key, sum / this.recentCommits.length]),
    );
  }
  /** A success clears a shown refusal; a draw error stays until a frame draws clean (`acceptFrame` owns it). */
  private clearRefusal() {
    if (!this.drawErrorShown()) {
      this.error.value = '';
      this.gridSizeRefusal.value = null;
      this.status.value = 'Ready';
    }
  }
  private drawErrorShown() {
    return this.shownDrawError !== '' && this.error.value === this.shownDrawError;
  }
  /** The single owner of what a drawn frame changes: the presented scene, draw errors, FPS and render time. */
  private acceptFrame(frame: FieldFrame | undefined) {
    const commit = this.committed.value;
    if (!frame || this.disposed || !commit) {
      return;
    }
    batch(() => {
      const next = new Map(this.presentedScenes.value);
      for (const submitted of frame.views) {
        next.set(submitted.surface, {
          document: this.document.value,
          workspace: this.acceptedWorkspace,
          commit,
          view: tiltedView(createViewTransform(submitted.camera, submitted.raster), submitted.relief?.()),
          submitted,
        });
      }
      this.presentedScenes.value = next;
      const message = frame.drawErrors.map((error) => error.message).join('; ');
      if (message) {
        this.error.value = this.shownDrawError = message;
        this.status.value = 'Field accepted; view needs attention';
      } else {
        if (this.drawErrorShown()) {
          this.error.value = '';
          this.status.value = 'Ready';
        }
        this.shownDrawError = '';
      }
      this.drawMs.value = frame.drawMs;
      const now = performance.now();
      this.recentFrames.push(now);
      while (this.recentFrames[0] < now - READOUT_WINDOW_MS) {
        this.recentFrames.shift();
      }
      if (this.recentFrames.length > 1) {
        this.fps.value = ((this.recentFrames.length - 1) * 1000) / (now - this.recentFrames[0]);
      }
      this.labels.reconcile();
    });
  }
  private acceptWorkspace(result: FieldSessionWorkspaceResult, workspace: MainWorkspace, revision: number) {
    batch(() => {
      const changed = revision !== this.acceptedWorkspaceRevision;
      this.acceptLookReplacements(revision);
      const generation = this.committed.value?.generation;
      if (generation) {
        this.recordExecutedScalarOutputs(workspace, result.outputs, generation.session, generation.document);
      }
      this.acceptedWorkspaceState.value = workspace;
      this.acceptedWorkspaceRevision = revision;
      this.clearLandedGlide();
      const current = this.committed.value;
      if (current) {
        this.committed.value = { ...current, outputs: result.outputs };
      }
      // The automatic snap and pause following a refusal leave its message visible.
      if (changed) {
        if (!this.rejectionPending) {
          this.clearRefusal();
        }
        this.rejectionPending = false;
      }
      this.probes.reconcileInspection();
      this.probes.reconcile();
    });
  }
  private recordExecutedScalarOutputs(
    workspace: MainWorkspace,
    outputs: readonly FieldSessionOutput[],
    session: number,
    document: number,
  ) {
    // Every scalar a view draws has a channel: its subject, and the Field's or the lines' other quantity.
    for (const view of workspace.viewState.views) {
      const grid = viewGridKey(workspace, view);
      for (const ref of viewScalars(view, this.outputAvailable)) {
        const descriptor = outputs.find(
          (item) => item.grid === grid && fieldRefKey(item.descriptor.ref) === fieldRefKey(ref),
        )?.descriptor;
        if (descriptor) {
          this.executedScalarOutputs.set(scalarChannelKey(view.id, ref), {
            session,
            document,
            latticeId: descriptor.lattice.id,
          });
        }
      }
    }
  }
  /** Observation reads run only against the accepted intent, with no command queued ahead of them. */
  private observationsAdmitted(): boolean {
    return (
      !this.disposed &&
      !this.recordingPlate &&
      this.available.value &&
      !this.replacementPending.value &&
      !this.commands.length &&
      this.workspaceRevision === this.acceptedWorkspaceRevision
    );
  }
  private acceptReplacement(replacement: Replacement, result: FieldSessionCommit) {
    const { document, workspace, revision } = replacement;
    this.acceptedGlide = undefined;
    this.keyboardInspectedObject.value = undefined;
    this.slowMotion.reset();
    // A replacement recreates every grid at rest.
    this.haltedGrids.value = new Set();
    this.startedAgain.value = undefined;
    this.pendingGridRestarts.clear();
    this.pendingBubbles.clear();
    this.pendingEvents = [];
    this.pendingRestartTime = undefined;
    this.pendingLaunch = {};
    this.gestures.finish();
    this.resetProbeContext();
    this.history.clear();
    this.paint = undefined;
    this.painting.value = false;
    this.historyRevision.value++;
    this.autoSnapDue = false;
    this.autoSnapChannels.clear();
    this.scalarPolicyRevisions.clear();
    this.pendingScalarPolicies.clear();
    this.sentScalarPolicies.clear();
    this.effectiveControls.value = new Map();
    this.probes.cell.value = null;
    this.recentCommits.length = 0;
    batch(() => {
      this.accept(result, document, workspace, revision, true);
      if (replacement.carriedViews || replacement.origin === 'file') {
        this.selectViews([workspace.viewState.views[0].id]);
        this.carriedViewLoads.value += 1;
      }
    });
    // An edit made while the scene loaded is stored but was never sent; send it with the follow-up workspace.
    this.captureScalarPolicyChanges(workspace, this.workspace.value);
    this.captureAuthoredSceneBaseline(document, workspace, replacement.origin);
  }
  private planEditBatch(edits: readonly PendingEdit[], recordOperations?: readonly FieldEditOperation[]) {
    const { history } = edits[0];
    for (const { inspectedSetup } of edits) {
      if (inspectedSetup && this.inspectedSetup(inspectedSetup.selected)?.object !== inspectedSetup.anchor) {
        throw Error('The inspected Setup target changed or is disabled.');
      }
    }
    const operations = recordOperations ?? edits.flatMap((edit) => edit.operations);
    const presentationOnly = operations.length > 0 && operations.every(isPresentationEdit);
    const structural = history === 'structural';
    const recordsPaint =
      history === 'record' && operations.length === 1 && operations[0].kind === 'patch-painted-values';
    const before = this.document.value;
    const applied = applyFieldEdits(before, operations);
    const workspace = structural
      ? this.withWorkspaceSolo(
          edits[0].workspace,
          withFollowedOutputs(
            this.cleanRemovedWorkspaceReferences(edits[0].workspace, applied.removedIds),
            applied.document,
          ),
        )
      : this.acceptedWorkspace;
    const sendsWorkspace = structural;
    const revision = structural ? edits[0].revision : this.acceptedWorkspaceRevision;
    return {
      edits,
      operations,
      presentationOnly,
      history,
      structural,
      recordsPaint,
      before,
      applied,
      workspace,
      sendsWorkspace,
      revision,
    };
  }
  private acceptEditBatch(plan: ReturnType<MainController['planEditBatch']>, result: FieldSessionCommit) {
    const { edits, operations, history, structural, recordsPaint, before, applied } = plan;
    if (structural && applied.removedIds.length) {
      this.workspace.value = this.cleanRemovedWorkspaceReferences(this.workspace.value, applied.removedIds);
      this.forgetHaltedGrids(applied.removedIds);
      this.workspaceRevision++;
      this.labels.reconcile();
      this.probes.reconcile();
    }
    if (structural) {
      this.followLiveOutputs(applied.document);
    }
    if (applied.gridRestartIds.length) {
      this.forgetHaltedGrids(applied.gridRestartIds);
    }
    const glide = this.acceptedGlide;
    if (glide && operations.includes(glide.landing.operations[0])) {
      glide.landedEdits = true;
      // A grid that travels fills its new cells from what it starts from, which travels too. Now that all have arrived
      // it starts again, before the clock does.
      sceneGrids(applied.document).forEach(({ node }) => this.pendingGridRestarts.set(node.id, false));
    }
    this.accept(result, applied.document, plan.workspace, plan.revision);
    if (recordsPaint) {
      this.gestures.finish();
      if (applied.inverse.length) {
        this.history.record({ label: 'Paint edit', forward: operations, inverse: applied.inverse });
        this.historyRevision.value++;
      }
    } else if (history === 'record') {
      this.gestures.record(edits[0], before, applied.document, applied.inverse);
    } else if (structural) {
      const forward = operations.map((operation): FieldEditOperation => {
        if (operation.kind !== 'insert-object' || operation.index !== undefined) {
          return operation;
        }
        const parent = findFieldObject(applied.document.root, operation.parent);
        if (parent?.kind !== 'group') {
          throw Error('Accepted insert lost its parent');
        }
        const index = parent.children.findIndex((child) => child.id === operation.object.id);
        if (index < 0) {
          throw Error('Accepted insert lost its ordinal');
        }
        return { ...operation, index };
      });
      this.history.record({
        label: edits[0].historyLabel ?? 'Edit structure',
        forward,
        inverse: applied.inverse,
      });
      this.historyRevision.value++;
    } else if (history === 'baseline') {
      this.gestures.finish();
      this.history.clear();
      this.historyRevision.value++;
    }
    if (history === 'structural' || history === 'baseline') {
      this.autoSnapDue = true;
    }
    resolveEdits(edits, result);
  }
  private clearLandedGlide() {
    const glide = this.acceptedGlide;
    if (
      glide?.landedEdits &&
      glide.landingCameraRevision !== undefined &&
      this.acceptedWorkspaceRevision >= glide.landingCameraRevision
    ) {
      this.acceptedGlide = undefined;
    }
  }
  // Session awaits stay in this one loop: an async helper's extra microtask hops would let waiters
  // and observation captures run between a command's acceptance and the next pump decision.
  private async drain() {
    if (this.draining || this.disposed || !this.available.value) {
      return;
    }
    this.draining = true;
    this.busy.value = true;
    let attemptedRevision = this.acceptedWorkspaceRevision;
    let activeEdits: PendingEdit[] = [];
    let rejectedFinalReplacement = false;
    // An edit waiting for its shaders holds back the stages that must follow it in order; advance and draw go on.
    let held = false;
    try {
      // One bounded pass: each stage looks at the queue once, then the frame draws once. Work that arrives
      // while a stage awaits waits for the next frame, so a long queue cannot starve the draw.
      const queued = this.commands.takeReplacement(),
        waitingReplacement =
          !queued && this.compiling && 'replacement' in this.compiling ? this.compiling : undefined;
      if (waitingReplacement && !waitingReplacement.done) {
        held = true;
      } else if (queued || waitingReplacement) {
        const candidate = queued ?? waitingReplacement!.replacement,
          refused = waitingReplacement?.error;
        attemptedRevision = candidate.revision;
        this.compiling = undefined;
        this.commands.setRunningReplacement(candidate);
        let result: FieldSessionCommit | FieldSessionCompiling | undefined;
        try {
          if (refused !== undefined) {
            throw refused;
          }
          result = await this.session.replaceAhead(candidate.document, candidate.workspace);
        } finally {
          if (result?.kind !== 'compiling') {
            this.preparingReplacement.value = null;
            this.commands.setRunningReplacement(undefined);
            this.replacementPending.value = this.commands.replacementQueued;
            // Rejected and nothing queued behind it: the setup shown was never left.
            if (!result && !this.disposed && !this.terminalError && !this.commands.replacementQueued) {
              rejectedFinalReplacement = true;
              if (this.leaving) {
                this.publishDeparture(this.leaving);
              }
            }
          }
        }
        this.assertExecutionOpen();
        if (result.kind === 'compiling') {
          // The old scene keeps drawing; the replacement stays the running one until it commits or is superseded.
          this.compiling = this.awaitCompile({ replacement: candidate }, result.ready);
          if (!this.commands.replacementQueued) {
            this.preparingReplacement.value = candidate.workspace;
          }
          held = true;
        } else {
          this.acceptReplacement(candidate, result);
          const left = this.leaving;
          if (left) {
            left.accepted = true;
            if (this.commands.replacementQueued) {
              return;
            }
            this.publishDeparture(left);
          }
          if (this.fade?.revision === candidate.revision) {
            this.fade.accepted = true;
            if (left) {
              this.startGlide(left.showing, candidate);
            }
          }
        }
      }
      if (this.commands.head?.kind === 'recording-reset') {
        this.commands.shift();
        const failureRevision = this.probes.recordingResetStarted();
        try {
          const result = await this.session.resetRecording();
          this.assertExecutionOpen();
          this.probes.recordingResetAccepted(result.retiredThroughStreamId, failureRevision);
        } catch (error) {
          this.assertExecutionOpen();
          this.probes.recordingResetRejected(error);
        }
      }
      if (!held && this.commands.head?.kind === 'edit') {
        // The compile belongs to these very entries: a coalesced replacement or a longer batch asks again.
        const edits = this.commands.peekEditBatch(),
          waiting = this.compiling && 'edits' in this.compiling ? this.compiling : undefined,
          compiling =
            waiting?.edits.length === edits.length &&
            waiting.edits.every((edit, index) => edit === edits[index])
              ? waiting
              : undefined;
        this.compiling = compiling;
        const plate = edits[0].recordPlate;
        const recordOperations =
          plate && recordPlateOperations(this.document.value, this.committed.value?.generation, plate);
        if (plate && !recordOperations) {
          this.compiling = undefined;
          rejectEdits(
            this.commands.takeEditBatch(),
            Error('The recording target changed. Select the area again.'),
          );
        } else if (compiling?.error !== undefined) {
          this.compiling = undefined;
          activeEdits = this.commands.takeEditBatch();
          throw compiling.error;
        } else if (compiling && !compiling.done) {
          held = true;
        } else {
          this.compiling = undefined;
          const plan = this.planEditBatch((activeEdits = this.commands.takeEditBatch()), recordOperations);
          attemptedRevision = plan.revision;
          if (
            plan.history === 'record' &&
            !plan.recordsPaint &&
            plan.applied.inverse.length &&
            !canCollectFieldEdit(plan.before, plan.operations)
          ) {
            throw Error('This edit requires its own history owner');
          }
          this.applyingEdit = true;
          const result = await this.session.editAhead(
            plan.operations,
            plan.sendsWorkspace ? plan.workspace : undefined,
            // Forward edits keep motion running: transforms move the running pose, and a motion edit lets the
            // affected objects continue under the new settings (fx-9khvq).
            undefined,
            plan.presentationOnly ? undefined : this.scalarPolicyUpdatesForDispatch(plan.workspace),
          );
          this.assertExecutionOpen();
          if (result.kind === 'compiling') {
            this.compiling = this.awaitCompile({ edits }, result.ready);
            if (this.disposed || this.commands.replacementQueued) {
              // The scene these edits were planned on is going away: they must not run on the next one.
              this.compiling = undefined;
              rejectEdits(
                activeEdits,
                new Error(this.disposed ? 'Controller is disposed' : 'Scene replaced'),
              );
            } else {
              this.commands.putBack(activeEdits);
              held = true;
            }
            activeEdits = [];
          } else {
            this.acceptEditBatch(plan, result);
            activeEdits = [];
          }
          this.applyingEdit = false;
        }
      }
      if (this.gestures.acceptedGesture && this.gestures.acceptedGesture !== this.propertyGesture) {
        this.gestures.finish();
      }
      const historyHead = this.commands.head;
      const waitingHistory =
        historyHead?.kind === 'history' &&
        this.compiling &&
        'history' in this.compiling &&
        this.compiling.history === historyHead
          ? this.compiling
          : undefined;
      if (!held && waitingHistory && !waitingHistory.done) {
        held = true;
      } else if (!held && historyHead?.kind === 'history') {
        const request = historyHead;
        this.compiling = undefined;
        this.commands.shift();
        this.commands.startHistory(request);
        this.gestures.finish();
        // Undo and Redo steps commit one after another, each when its shaders are ready (fx-pewd3): a request that
        // must wait goes back to the head, and its own step is not taken until it commits.
        let putBack = false;
        try {
          const token = request.direction === 'undo' ? this.history.peekUndo() : this.history.peekRedo();
          if (token) {
            const operations = request.direction === 'undo' ? token.entry.inverse : token.entry.forward;
            const presentationOnly = operations.length > 0 && operations.every(isPresentationEdit);
            const applied = applyFieldEdits(this.document.value, operations);
            // Removing objects (Undo of an add, Redo of a removal) drops selections and bindings to them.
            const removes = applied.removedIds.length > 0;
            const base = removes
              ? this.cleanRemovedWorkspaceReferences(request.workspace, applied.removedIds)
              : request.workspace;
            // Undo or Redo of a Combine changes the outputs a view may show: the views move with it.
            const followed = this.withWorkspaceSolo(base, withFollowedOutputs(base, applied.document));
            const sendsWorkspace = removes || followed !== base;
            const workspace = sendsWorkspace ? followed : this.acceptedWorkspace;
            const revision = sendsWorkspace ? request.revision : this.acceptedWorkspaceRevision;
            attemptedRevision = revision;
            // Pose Undo and Redo restart from the authored setup, since inverse pose deltas go stale; motion
            // settings without a pose edit continue like the original edit (fx-9khvq). A Gravity Setup may
            // change the release behavior and the authored velocity together.
            const spatialReplay = operations.some((operation) => operation.kind === 'patch-spatial-transform')
              ? 'restart-affected'
              : undefined;
            if (waitingHistory?.error !== undefined) {
              throw waitingHistory.error;
            }
            const result = await this.session.editAhead(
              operations,
              sendsWorkspace ? workspace : undefined,
              spatialReplay,
              presentationOnly ? undefined : this.scalarPolicyUpdatesForDispatch(workspace),
              true,
            );
            this.assertExecutionOpen();
            if (result.kind === 'compiling') {
              // A replay planned on a scene that is going away is dropped.
              if (!this.disposed && !this.commands.replacementQueued) {
                this.compiling = this.awaitCompile({ history: request }, result.ready);
                this.commands.putBackHistory(request);
                putBack = held = true;
              }
            } else {
              if (removes) {
                this.workspace.value = this.cleanRemovedWorkspaceReferences(
                  this.workspace.value,
                  applied.removedIds,
                );
                this.forgetHaltedGrids(applied.removedIds);
                this.workspaceRevision++;
                this.labels.reconcile();
                this.probes.reconcile();
              }
              this.followLiveOutputs(applied.document);
              if (applied.gridRestartIds.length) {
                this.forgetHaltedGrids(applied.gridRestartIds);
              }
              this.accept(result, applied.document, workspace, revision);
              const accepted =
                request.direction === 'undo'
                  ? this.history.acceptUndo(token)
                  : this.history.acceptRedo(token);
              if (!accepted) {
                throw Error('History changed before its accepted edit');
              }
              this.historyRevision.value++;
              // A pattern grown from the old place would no longer match the thing that moved back.
              operations.forEach((operation) => {
                if (operation.kind === 'patch-spatial-transform' && operation.patch.frame) {
                  gridsStartedBy(applied.document, operation.target).forEach((id) => this.restartGrid(id));
                }
              });
            }
          }
        } finally {
          if (!putBack) {
            this.commands.settleHistory(request);
          }
        }
      }
      // A replacement queued during an earlier stage carries its own workspace: wait for the next pass.
      const waitingWorkspace = this.compiling && 'workspace' in this.compiling ? this.compiling : undefined;
      if (waitingWorkspace && !waitingWorkspace.done) {
        held = true;
      } else if (waitingWorkspace) {
        this.compiling = undefined;
        if (waitingWorkspace.error !== undefined) {
          attemptedRevision = this.workspaceRevision;
          throw waitingWorkspace.error;
        }
      }
      const snap = held ? undefined : this.takeAutoSnap();
      if (
        !held &&
        !this.commands.replacementQueued &&
        (snap || this.acceptedWorkspaceRevision !== this.workspaceRevision)
      ) {
        const target = this.workspace.value,
          revision = this.workspaceRevision;
        attemptedRevision = revision;
        const result = await this.session.setWorkspaceAhead(
          target,
          this.scalarPolicyUpdatesForDispatch(target),
          snap,
        );
        this.assertExecutionOpen();
        if (result.kind === 'compiling') {
          // A Look that needs a new display compiles while the picture goes on; the Auto snap is still owed.
          this.autoSnapDue ||= snap === 'all';
          if (typeof snap === 'object') {
            snap.forEach((key) => this.autoSnapChannels.add(key));
          }
          this.compiling = this.awaitCompile({ workspace: true as const }, result.ready);
          held = true;
        } else {
          this.acceptWorkspace(result, target, revision);
        }
      }
      for (const [id, start] of held ? [] : this.pendingGridRestarts) {
        this.pendingGridRestarts.delete(id);
        const result = await this.session.gridInput(id, { restart: true, ...(start && { start }) });
        this.assertExecutionOpen();
        this.accept(result, this.document.value, this.acceptedWorkspace, this.acceptedWorkspaceRevision);
      }
      for (const id of held ? [] : this.pendingBubbles) {
        this.pendingBubbles.delete(id);
        for (const { grid, pokes } of bubblesMovedBy(this.document.value, id)) {
          const result = await this.session.gridInput(grid, { pokes });
          this.assertExecutionOpen();
          this.accept(result, this.document.value, this.acceptedWorkspace, this.acceptedWorkspaceRevision);
        }
      }
      if (!held && this.commands.head?.kind === 'grid-poke') {
        const poke = this.commands.head;
        this.commands.shift();
        const accepted = this.acceptedView,
          target = this.rippleTarget(poke.surface),
          revision = this.acceptedWorkspaceRevision;
        if (
          target &&
          accepted.commit &&
          !this.commands.replacementQueued &&
          accepted.commit.generation.session === poke.session &&
          accepted.commit.generation.document === poke.document &&
          target.node.id === poke.grid &&
          fieldRefKey(target.output) === fieldRefKey(poke.output) &&
          this.takesPoke(accepted.document, target.node, accepted.commit, poke.point)
        ) {
          const amplitude =
            target.node.grid.solver === 'shallow-water'
              ? Math.min(0.04, target.node.grid.params.depthMargin)
              : 1;
          const result = await this.session.gridInput(target.node.id, {
            pokes: [{ x: poke.point[0], y: poke.point[1], amplitude, ...(poke.eye && { eye: poke.eye }) }],
          });
          this.assertExecutionOpen();
          this.accept(result, accepted.document, accepted.workspace, revision);
        }
      }
      if (this.pendingStir && !held) {
        const { surface, point, velocity } = this.pendingStir;
        this.pendingStir = undefined;
        const { document, workspace } = this.acceptedView,
          node = this.canStir(surface, point) ? this.shownGrid(surface)?.node : undefined,
          revision = this.acceptedWorkspaceRevision;
        if (node) {
          const result = await this.session.gridInput(node.id, {
            pokes: [{ x: point[0], y: point[1], amplitude: 0, velocity }],
          });
          this.assertExecutionOpen();
          this.accept(result, document, workspace, revision);
        }
      }
      if (this.pendingHold && !held) {
        const { grid, point, holds } = this.pendingHold;
        this.pendingHold = undefined;
        const { document, workspace } = this.acceptedView,
          revision = this.acceptedWorkspaceRevision;
        if (findEnabledFieldObject(document.root, grid)?.node.kind === 'grid') {
          const result = await this.session.gridInput(grid, {
            pokes: [{ x: point[0], y: point[1], amplitude: 0, holds }],
          });
          this.assertExecutionOpen();
          this.accept(result, document, workspace, revision);
        }
      }
      if (this.pendingRestartTime && !held) {
        const mode = this.pendingRestartTime;
        this.pendingRestartTime = undefined;
        this.slowMotion.reset();
        const result = await this.session.restartTime(mode);
        this.assertExecutionOpen();
        this.accept(result, this.document.value, this.acceptedWorkspace, this.acceptedWorkspaceRevision);
      }
      // After a Restart, as what is pressed next belongs to the new run.
      for (const { grid, event } of held ? [] : this.pendingEvents.splice(0)) {
        if (findEnabledFieldObject(this.acceptedView.document.root, grid)?.node.kind === 'grid') {
          const result = await this.session.gridInput(grid, { event });
          this.assertExecutionOpen();
          this.accept(result, this.document.value, this.acceptedWorkspace, this.acceptedWorkspaceRevision);
        }
      }
      if (this.pendingSeconds > 0) {
        const seconds = this.pendingSeconds;
        this.pendingSeconds = 0;
        const at = this.lastFrame ?? 0;
        this.recentAdvances.push({ at, seconds });
        if (this.playedAt !== undefined) {
          this.slowMotion.picture((at - this.playedAt) / 1000);
        }
        this.playedAt = at;
        const launch = this.pendingLaunch;
        this.pendingLaunch = {};
        const result = await this.session.advance(seconds, undefined, {
          held: this.heldObjects,
          ...(Object.keys(launch).length ? { launch } : {}),
        });
        this.assertExecutionOpen();
        this.accept(result, this.document.value, this.acceptedWorkspace, this.acceptedWorkspaceRevision);
      }
      const frame = await this.session.draw();
      this.assertExecutionOpen();
      this.acceptFrame(frame);
      this.runFade();
    } catch (error) {
      flashRefusedEditOrigins(activeEdits.flatMap((edit) => edit.originControlIds ?? []));
      rejectEdits(activeEdits, error);
      if (this.disposed || this.terminalError) {
        return;
      }
      let restoredAcceptedWorkspaceBeforeGlide = false;
      const restoreAcceptedWorkspace = () =>
        batch(() => {
          this.pendingReplacedLooks.clear();
          this.replacedLooks.value = this.acceptedReplacedLooks;
          this.workspace.value = this.acceptedWorkspace;
          this.workspaceRevision = this.acceptedWorkspaceRevision;
        });
      const rejectedGlide =
        rejectedFinalReplacement && !this.fade?.running && !this.commands.replacementQueued
          ? this.acceptedGlide
          : undefined;
      if (rejectedGlide && this.workspaceRevision <= attemptedRevision) {
        restoreAcceptedWorkspace();
        restoredAcceptedWorkspaceBeforeGlide = true;
      }
      if (!this.fade?.running && !this.commands.replacementQueued) {
        if (rejectedGlide) {
          this.finishGlide(rejectedGlide, !restoredAcceptedWorkspaceBeforeGlide);
        } else {
          this.finishGlide();
        }
        this.endFade();
      }
      this.pendingSeconds = 0;
      this.probes.dropPendingCell();
      if (!restoredAcceptedWorkspaceBeforeGlide && this.workspaceRevision <= attemptedRevision) {
        restoreAcceptedWorkspace();
      }
      const message = error instanceof Error ? error.message : String(error);
      for (const operation of activeEdits.flatMap((edit) => edit.operations)) {
        if (operation.kind !== 'replace-grid') {
          continue;
        }
        const current = findFieldObject(this.document.value.root, operation.target);
        const refusal =
          current?.kind === 'grid'
            ? gridSizeRefusal(message, current.id, operation.grid.size, current.grid.size)
            : null;
        if (refusal) {
          this.gridSizeRefusal.value = refusal;
          break;
        }
      }
      this.reportError(error);
    } finally {
      this.draining = false;
      this.applyingEdit = false;
      if (
        this.gestures.acceptedGesture &&
        this.gestures.acceptedGesture !== this.propertyGesture &&
        !this.commands.hasEditInGesture(this.gestures.acceptedGesture)
      ) {
        this.gestures.finish();
      }
      // Busy until the waiting edit commits, as it was while the pass itself waited for the shaders.
      this.busy.value = held && !this.disposed && !this.terminalError;
      if (!this.disposed && !this.terminalError) {
        this.probes.frame();
        void this.captureLensFocus();
        void this.probes.capture();
        void this.labels.captureLabels();
      }
    }
  }
  /** Tracks a compile the session started for `owner`: the pump asks again once `done`, or throws `error`. */
  private awaitCompile<Owner extends object>(owner: Owner, ready: Promise<void>) {
    const waiting: Owner & { done: boolean; error?: unknown } = { ...owner, done: false };
    ready.then(
      () => {
        waiting.done = true;
      },
      (error) => {
        waiting.done = true;
        waiting.error = error ?? new Error('Shader compilation failed');
      },
    );
    return waiting;
  }
  /** What to re-fit now: everything after a finished edit with no gesture open, plus what Fit colors now named. */
  private takeAutoSnap(): AutoSnap | undefined {
    const all = this.autoSnapDue && !this.gestures.acceptedGesture;
    const named = [...this.autoSnapChannels];
    if (all) {
      this.autoSnapDue = false;
    }
    this.autoSnapChannels.clear();
    return all ? 'all' : named.length ? named : undefined;
  }
  private loadScene(id: string, seed: number) {
    this.endSolo();
    const { document, workspace, setsViews } = sceneOpening(
      id,
      seed,
      this.commands.latestReplacement?.document ?? this.document.value,
      this.workspace.value,
    );
    this.queueReplacement(document, workspace, 'preset', setsViews ? { carriedViews: true } : undefined);
  }
  canRestoreLook(view: number): boolean {
    return this.replacedLooks.value.has(view);
  }
  private updateLookReplacements(next: MainWorkspace, saved: ReadonlyMap<number, ReplacedLook>) {
    batch(() => {
      this.updateView(next);
      this.pendingReplacedLooks.set(this.workspaceRevision, saved);
      this.replacedLooks.value = saved;
    });
  }
  /** A refusal restores the saved Looks from the same workspace revision it restores on the stage. */
  private acceptLookReplacements(revision: number, replacement = false) {
    for (const [pending, looks] of this.pendingReplacedLooks) {
      if (pending > revision) {
        break;
      }
      this.acceptedReplacedLooks = looks;
      this.pendingReplacedLooks.delete(pending);
    }
    if (replacement) {
      this.acceptedReplacedLooks = new Map();
      this.replacedLooks.value = this.acceptedReplacedLooks;
    }
  }
  private replaceViewLooks(before: MainWorkspace, next: MainWorkspace) {
    const provenance = before.viewState.provenance;
    const sceneId = provenance.kind === 'preset' ? provenance.id : undefined;
    const reference = this.activeSceneLookReference;
    const saved = new Map(this.replacedLooks.peek());
    let changed = false;
    for (const view of before.viewState.views) {
      const replacement = activeView(next, view.id);
      if (
        !replacement ||
        (sameCompositionValue(view.look, replacement.look) &&
          view.lookId === replacement.lookId &&
          view.showPresetId === replacement.showPresetId)
      ) {
        continue;
      }
      const baseline =
        view.showPresetId &&
        (globalLookPreset(view.showPresetId, reference) ??
          this.showPresetsFor(view, reference, sceneId).find(({ key }) => key === view.showPresetId));
      if (
        baseline
          ? lookDifferences(fitLook(baseline.look, view.subject), view.look, view.subject).length > 0
          : view.lookId === 'custom'
      ) {
        saved.set(view.id, { look: view.look, lookId: view.lookId, showPresetId: view.showPresetId });
        changed = true;
      } else {
        changed = saved.delete(view.id) || changed;
      }
    }
    if (changed) {
      this.updateLookReplacements(next, saved);
    } else {
      this.updateView(next);
    }
  }
  /** Applies a view reducer's result, skipping one that changed nothing. */
  private updateView(next: MainWorkspace) {
    if (next !== this.workspace.value) {
      this.updateWorkspace(next);
    }
  }
  handle(intent: MainControlIntent) {
    if (intent.kind === 'zoom' || intent.kind === 'fit-camera') {
      this.finishGlideForCameraInput();
    }
    const w = this.workspace.value,
      mode = w.viewState;
    switch (intent.kind) {
      case 'mutate':
        this.mutate();
        return;
      case 'mutate-amount':
        this.mutateAmount.value = Math.min(
          mutateAmountPercent.max,
          Math.max(mutateAmountPercent.min, intent.percent),
        );
        return;
      case 'scene':
        this.loadScene(intent.id, crypto.getRandomValues(new Uint32Array(1))[0]);
        return;
      case 'scene-seed':
        if (mode.provenance.kind === 'preset') {
          this.loadScene(mode.provenance.id, intent.seed);
        }
        return;
      case 'random-scene':
        if (mode.provenance.kind === 'preset') {
          this.loadScene(mode.provenance.id, crypto.getRandomValues(new Uint32Array(1))[0]);
        }
        return;
      case 'playing': {
        const play = () => {
          this.pendingSeconds = 0;
          this.recentAdvances.length = 0;
          this.updateWorkspace(withPlaying(this.workspace.value, intent.value));
        };
        if (intent.value) {
          this.afterMovingPaint(play);
        } else {
          play();
        }
        return;
      }
      case 'step':
        this.afterMovingPaint(() => {
          this.pendingSeconds = Math.min(
            MAX_SCENE_SECONDS_PER_FRAME,
            this.pendingSeconds + 1 / fixedStepsPerSecond,
          );
        });
        return;
      case 'restart-time':
        this.restartTime(intent.mode);
        return;
      case 'loop':
        this.updateWorkspace(withLoop(w, intent.value));
        return;
      case 'speed':
        this.pressed = null;
        this.setBoost(null);
        this.recentAdvances.length = 0;
        this.updateWorkspace(withSpeed(w, intent.value));
        return;
      case 'tool':
        if (this.paint && intent.tool !== 'paint') {
          void this.finishPaint().then((completed) => {
            if (completed) {
              this.updateWorkspace(withTool(this.workspace.value, intent.tool));
            }
          });
        } else {
          this.updateWorkspace(withTool(w, intent.tool));
        }
        return;
      case 'zoom':
        this.updateWorkspace(withZoom(w, intent.value));
        return;
      case 'fit-camera':
        this.updateWorkspace(withFittedCamera(w));
        return;
      case 'add-view': {
        this.endSolo();
        const added = withAddedView(this.workspace.value, this.viewSelection[0]);
        if (added) {
          this.updateWorkspace(added.workspace);
          this.selectViews([added.id]);
        }
        return;
      }
      case 'remove-view': {
        if (this.replacementPending.value || this.commands.replacementQueued) {
          return;
        }
        this.endSolo();
        const current = this.workspace.value,
          views = current.viewState.views;
        const removed = removableView(views, this.viewSelection);
        if (removed !== undefined) {
          const kept = views.flatMap(({ id }) => (id === removed ? [] : id)),
            at = views.findIndex(({ id }) => id === removed);
          const next = withRetainedViews(current, kept);
          const saved = this.replacedLooks.peek();
          if (saved?.has(removed)) {
            const retained = new Map(saved);
            retained.delete(removed);
            this.updateLookReplacements(next, retained);
          } else {
            this.updateWorkspace(next);
          }
          // The next view, or the previous when the last went, as closing a browser tab does (fx-506xf).
          this.selectViews([kept[Math.min(at, kept.length - 1)]]);
        }
        return;
      }
      case 'art-contour-mode':
        this.updateView(withArtContourMode(w, intent.views, intent.mode));
        return;
      case 'keep-look':
        this.updateWorkspace(withKeepCurrentLook(w, intent.value));
        return;
      case 'analysis-samples':
        this.updateView(withViewSamples(w, intent.views, intent.samples));
        return;
      case 'fixed-grid':
        this.updateView(withViewFixedGrid(w, intent.views, intent.value));
        return;
      case 'edit-handles':
        this.updateWorkspace(withEditHandles(w, intent.value));
        return;
      case 'diagram':
        this.updateWorkspace(withDiagram(w, intent.value));
        return;
      case 'xray':
        this.updateView(withViewXray(w, intent.views, intent.value));
        return;
      case 'brush':
        this.updateWorkspace(withBrushValue(w, intent.value));
        return;
      case 'paint-grid-samples': {
        const target = this.paintTarget;
        if (target && target.samples !== intent.samples) {
          const resize = () =>
            this.queueStructuralEdit(
              [
                {
                  kind: 'replace-scalar-producer',
                  target: target.id,
                  producer: resamplePaintedProducer(this.paintedProducer(target.id), intent.samples),
                },
              ],
              'Paint grid size',
            );
          void this.finishPaint()
            .then((completed) => (completed ? resize() : undefined))
            .catch((error) => this.reportError(error));
        }
        return;
      }
      case 'combine':
        this.edit(
          [{ kind: 'patch-scalar-aggregate', target: intent.object, patch: { method: intent.method } }],
          'combine',
        );
        return;
      case 'symmetry':
        void this.setSymmetry(intent.symmetry).catch((error: unknown) => {
          this.error.value = error instanceof Error ? error.message : String(error);
        });
        return;
      case 'member-motion': {
        // Inside the Motion panel's focus bracket the edit joins its gesture, so a typed value is one Undo step;
        // otherwise it is a step of its own. Either way the step has the control's name.
        const held = this.propertyGesture?.key === 'member-motion';
        if (!held) {
          this.beginPropertyGesture('member-motion', 'Field member motion');
        }
        const patch =
          'motion' in intent
            ? { memberMotion: intent.motion }
            : { memberSettings: { activity: intent.activity } };
        void this.edit([{ kind: 'patch-motion', targets: [intent.object], patch }], 'member-motion');
        if (!held) {
          this.endPropertyGesture();
        }
        return;
      }
      case 'look-settings':
        this.updateView(withViewLookChanges(w, intent.views, intent.changes));
        return;
      case 'reset-look-setting':
        this.updateView(
          intent.byView.reduce((next, { view, changes }) => withViewLookChanges(next, [view], changes), w),
        );
        return;
      case 'scalar-policy':
        this.editShownPolicies(
          intent.views,
          (shown) => editedScalarPolicy(shown, intent.changes),
          intent.quantity,
        );
        return;
      case 'scalar-threshold':
        this.setScalarThreshold(intent.views, intent.threshold, intent.quantity);
        return;
      case 'scalar-bounds':
        this.setScalarBounds(intent.views, intent.bounds, intent.quantity);
        return;
      case 'restore-look': {
        if (this.replacementPending.value || this.commands.replacementQueued) {
          return;
        }
        const saved = new Map(this.replacedLooks.peek());
        let next = w;
        for (const id of intent.views) {
          const previous = saved.get(id);
          if (previous) {
            next = withViewLook(next, [id], previous.look, previous.lookId, previous.showPresetId);
            saved.delete(id);
          }
        }
        if (next !== w) {
          this.updateLookReplacements(next, saved);
        }
        return;
      }
      case 'look': {
        if (this.replacementPending.value || this.commands.replacementQueued) {
          return;
        }
        const reference = this.activeSceneLookReference;
        const preset = globalLookPreset(`look/${intent.id}`, reference);
        if (preset) {
          this.replaceViewLooks(w, withViewLook(w, intent.views, preset.look, preset.lookId, preset.key));
        }
        return;
      }
      case 'show-preset': {
        if (this.replacementPending.value || this.commands.replacementQueued) {
          return;
        }
        const provenance = this.acceptedView.workspace.viewState.provenance;
        const sceneId = provenance.kind === 'preset' ? provenance.id : undefined;
        const reference = this.activeSceneLookReference;
        let next = w;
        for (const view of mode.views) {
          if (intent.views.includes(view.id)) {
            const preset = this.showPresetsFor(view, reference, sceneId).find(({ key }) => key === intent.id);
            if (preset) {
              // The opening look is the same look by whichever button, so the scene's own address stays.
              const key = preset.opening ? openingPresetId : preset.key;
              next = withViewLook(next, [view.id], preset.look, preset.lookId, key);
            }
          }
        }
        if (next !== w) {
          this.replaceViewLooks(w, next);
        }
        return;
      }
      case 'setup-preset': {
        const accepted = this.acceptedView;
        const acceptedWorkspace = accepted.workspace;
        if (this.replacementPending.value || this.commands.replacementQueued) {
          return;
        }
        if (
          intent.inspected !== undefined &&
          (w.selection.length !== 1 ||
            w.selection[0] !== intent.inspected.selected ||
            this.inspectedSetup(intent.inspected.selected, intent.inspected.emitter)?.object !==
              intent.object)
        ) {
          return;
        }
        const target = findFieldObject(accepted.document.root, intent.object);
        const subject = intent.inspected?.selected ?? activeViews(acceptedWorkspace)[0].subject.object;
        const scalarTarget = target?.id === subject && scalarSetupTarget(accepted.document.root, target);
        const waveGrid =
          target?.kind === 'grid' && target.grid.solver === 'wave'
            ? waveOverviewGrid(accepted.document, subject)
            : undefined;
        const wave =
          waveGrid?.id === intent.object
            ? waveSetupOverview(
                accepted.document.root,
                waveGrid,
                intent.inspected?.emitter ?? (w.selection.length === 1 ? w.selection[0] : undefined),
              )
            : undefined;
        const bound =
          wave ??
          (target?.kind === 'grid' && target.grid.solver === 'quantum' && target.id === subject
            ? quantumSetupOverview(accepted.document, target)
            : undefined);
        const boundChoice = intent.reset
          ? bound?.applied?.id === intent.id
            ? bound.applied
            : undefined
          : bound?.choices.find(({ id }) => id === intent.id);
        const analytic = analyticSetupOverview(accepted.document.root, subject);
        const analyticChoice =
          analytic?.anchor.id === intent.object
            ? analytic.choices.find(({ id }) => id === intent.id)
            : undefined;
        const setup =
          boundChoice ??
          analyticChoice ??
          (target?.kind === 'grid' && subject === target.id
            ? gridSetupChoices(target.grid).find(({ id }) => id === intent.id)
            : scalarTarget
              ? scalarSetup(intent.id, scalarTarget)
              : w.selection.length === 1 && w.selection[0] === intent.object
                ? gravitySetupChoices(accepted.document.root, intent.object)?.choices.find(
                    ({ id }) => id === intent.id,
                  )
                : undefined);
        if (setup && !('reason' in setup && setup.reason)) {
          const operations: readonly FieldEditOperation[] =
            'operations' in setup
              ? analyticChoice === setup
                ? [
                    {
                      kind: 'apply-analytic-setup',
                      targets: [...new Set([intent.object, ...fieldEditTargets(setup.operations), subject])],
                      subject,
                      preset: setup.id,
                    },
                  ]
                : setup.operations
              : 'edits' in setup
                ? [
                    {
                      kind: 'restart' in setup ? 'apply-quantum-setup' : 'apply-wave-setup',
                      targets:
                        'target' in setup && setup.target
                          ? [intent.object, setup.target]
                          : 'emitter' in setup && setup.emitter
                            ? [intent.object, setup.emitter]
                            : [intent.object],
                      preset: setup.id,
                    },
                  ]
                : [{ kind: 'apply-grid-setup', target: intent.object, preset: setup.id }];
          this.endPropertyGesture();
          this.beginPropertyGesture('setup-preset', `Setup · ${setup.label}`);
          const inspectedSetup =
            intent.inspected === undefined
              ? undefined
              : { selected: intent.inspected.selected, anchor: intent.object };
          void this.edit(operations, 'setup-preset', 'record', { inspectedSetup });
          this.endPropertyGesture();
        }
        return;
      }
      case 'select-output':
        this.updateView(withSelectedOutput(w, intent.views, intent.output));
        return;
      case 'threshold-quantity':
        this.updateView(withViewThresholdQuantity(w, intent.views, intent.quantity));
        return;
      case 'reference-phase':
        this.updateView(withReferencePhase(w, intent.views, intent.referencePhase));
        return;
      case 'fit-colors':
        // Snaps the Auto range of the scale's quantity, the subject where the intent names none.
        for (const view of mode.views) {
          const ref = intent.views.includes(view.id)
            ? resolveQuantity(view.subject, intent.quantity)?.ref
            : undefined;
          if (ref && kindOf(ref) === 'scalar') {
            this.autoSnapChannels.add(this.channel(view.id, ref));
          }
        }
        return;
      case 'fit-threshold':
        this.fitCurrentScalarRanges(intent.views, intent.quantity);
        return;
      case 'reset': {
        const origin = this.authoredSceneBaseline?.origin,
          { provenance } = this.authoredSceneBaseline?.viewState ?? {};
        if (origin === 'preset' && provenance?.kind === 'preset') {
          this.loadScene(provenance.id, provenance.seed);
          return;
        }
        this.resetAuthoredScene();
        return;
      }
      default:
        this.error.value = `${intent.kind} is awaiting main-page integration`;
        return;
    }
  }
  dispose() {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.pressed = null;
    this.setBoost(null);
    this.rejectPendingEdits(new Error('Controller is disposed'));
    this.endFade();
    this.available.value = false;
    this.session.dispose();
  }
}
