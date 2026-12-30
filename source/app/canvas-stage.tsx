import { useSignal, type Signal } from '@preact/signals';
import type { ComponentChildren } from 'preact';
import { useContext, useEffect, useLayoutEffect, useMemo, useRef } from 'preact/hooks';

import { compositionTransformPoint, compositionTransformVector, sameCompositionValue } from '../composition';
import { layerOf, on, passLook } from '../looks';
import type { FieldObjectDefinition } from '../model/field-document';
import { fieldRefKey, type FieldRef } from '../model/field-output';
import {
  activeView,
  drawnNumericReadings,
  viewThresholdQuantity,
  type WorkspaceView,
} from '../model/field-workspace';
import { flybySystem, planFlyby } from '../model/flyby';
import { loopVerticesValid, maxLoopVertices, type LoopProbe } from '../model/loop-probe';
import { onMagnetTable } from '../model/magnet-scenes';
import { microphoneLabel, microphoneMove, microphoneOf, microphonePlaced } from '../model/microphone-object';
import { isQuakeOrigin } from '../model/quake-ground';
import { typeOf } from '../model/quantity';
import type { ProbePoint } from '../model/scalar-probes';
import { decorKinds, type DecorProp } from '../model/scene-presentation';
import { steamAxes, steamProbeView, steamSlope } from '../model/steam-view';
import { valleyMove } from '../model/thunder-scene';
import { biggestLump, tidalSystem, tideAtStart } from '../model/tide';
import { levelView, tiltedView } from '../model/view-tilt';
import {
  clampViewCenter,
  createViewTransform,
  viewCssToWorld,
  viewWorldToCss,
  viewZoomRange,
  type ViewPoint,
  type ViewTransform,
} from '../model/view-transform';
import { lightInSpot, waterLens } from '../model/water-lens';
import { airKind } from '../runtime/air-pictures';
import { spatialWorldFrames } from '../runtime/spatial-state';
import { AirInstruments } from './air-instruments';
import { AvalancheInstrument, shownAvalanche } from './avalanche-instrument';
import { BridgeInstrument, shownBridge } from './bridge-instrument';
import { BuildingInstrument } from './building-instrument';
import { ChainInstrument } from './chain-instrument';
import { cityBlockGrid, CityInstrument, CityGrip } from './city-instrument';
import { CloudChamberInstrument, shownCloudChamber } from './cloud-chamber-instrument';
import { ContextPopover } from './context-popover';
import { CursorReadout } from './cursor-readout';
import { DropInstrument, shownDrop } from './drop-instrument';
import { radioStrengthOutputs } from './emitter-skin';
import { StageOcclusionContext } from './explorer-shell';
import { FaultInstrument } from './fault-instrument';
import { publishedViewOutput } from './field-probe-plan';
import { FlumeInstrument } from './flume-instrument';
import { FlybyInstrument } from './flyby-instrument';
import { grabFlybyStart, planFlybySkin } from './flyby-skin';
import { HarbourInstrument, shownHarbour } from './harbour-instrument';
import { HeatPumpInstrument, shownCircuit } from './heat-pump-instrument';
import { HouseFlows } from './house-flows';
import { HouseOpenings } from './house-openings';
import { HouseUnitFlow } from './house-unit-flow';
import { turnTrails } from './lagrange-skin';
import { LaneWatches } from './lane-watches';
import { acceptedLensFocus } from './lens-focus-plan';
import { MachineRoomInstrument, shownMachineRoom } from './machine-room-instrument';
import { MagnetInstrument } from './magnet-instrument';
import type { MainController, PresentedFieldScene } from './main-controller';
import { mainSceneCatalog, quantityLabel } from './main-controls';
import { MotorInstrument, shownMotor } from './motor-instrument';
import { numberStep } from './number-step';
import { ObjectPathOverlay } from './object-path-overlay';
import { observeViewRaster } from './observe-view-raster';
import { planOrbitPaths } from './orbit-path-plan';
import { descendants, outputChoices } from './output-choices';
import { paintBrushRadius } from './paint-stroke';
import { PistonInstrument, shownPiston } from './piston-instrument';
import { PlasticInstrument, shownPlastic } from './plastic-instrument';
import { ProbeGeometryOverlay } from './probe-geometry-overlay';
import { RainInstrument } from './rain-instrument';
import { ReactorInstrument, shownReactor } from './reactor-instrument';
import {
  recordPlateCorners,
  recordPlateGrid,
  recordPlateRectangle,
  type RecordPlateTarget,
} from './record-plate';
import {
  heldTargets,
  planAimPaths,
  releaseLaunch,
  slingshotTargets,
  slingshotVelocity,
  throwVelocity,
} from './release-plan';
import { RoomUnit, roomAirOf } from './room-instrument';
import { grabRoom } from './room-skin';
import { SampleValueOverlay, type SampleValueLabel } from './sample-value-overlay';
import { SandInstrument, shownSand } from './sand-instrument';
import { planSceneCallouts, scenePresentationObjects } from './scene-callout-plan';
import { hitDecorProp } from './scene-decor-paint';
import { SceneMicrophone } from './scene-microphone';
import { ScenePresentationOverlay } from './scene-presentation-overlay';
import { SceneReading } from './scene-reading';
import { grabSchlieren } from './schlieren-skin';
import { ScreenInstrument } from './screen-instrument';
import { ShipInstrument, shownShip } from './ship-instrument';
import { SkinLegend } from './skin-legend';
import { shownSolarWind, SolarWindInstrument } from './solar-wind-instrument';
import {
  climbSelection,
  grabAt,
  gridsStartedBy,
  hitSourceMarker,
  planSourceMarkers,
  type Grab,
  type GrabRules,
} from './source-marker-plan';
import { SourceName } from './source-name';
import { addTypes } from './sources';
import { spatialIntent, updateSpatialProgress, type SpatialCanvasGesture } from './spatial-canvas-gesture';
import { materializeSpatialDrag } from './spatial-drag-plan';
import { GrabOverlay, SpatialEditOverlay } from './spatial-edit-overlay';
import {
  hitSpatialEditHandle,
  planSpatialEdit,
  type SpatialEditHandleHit,
  type SpatialEditPlan,
  type SpatialEditPlanRequest,
  type SpatialEditTarget,
} from './spatial-edit-plan';
import { SteamInstrument } from './steam-instrument';
import { StirlingInstrument, shownStirling } from './stirling-instrument';
import { StormInstrument } from './storm-instrument';
import { shownStrings, StringsInstrument } from './strings-instrument';
import { TokamakInstrument, shownTokamak } from './tokamak-instrument';
import { shownTornado, TornadoInstrument } from './tornado-instrument';
import { shownTowers, TowerInstrument } from './tower-instrument';
import { shownTree, TreeInstrument } from './tree-instrument';
import { TunnelInstrument } from './tunnel-instrument';
import { stirredBowl, VesselInstrument } from './vessel-instrument';
import { planWaterLens } from './water-lens-skin';
import { WindInstruments } from './wind-instruments';
import { windTunnelGrid } from './wind-skin';
import { WineInstrument, shownWine } from './wine-instrument';

/** Radians a tilted picture turns per CSS pixel the hand moves. */
const turnPerCss = 0.006;
/** A press on an unselected object becomes a drag after this much pointer travel, else it stays a click. */
const dragStartCss = 4;
const noLabels: readonly SampleValueLabel[] = [];
type StrengthTarget = Readonly<{ id: string; kind: 'field' | 'group'; gain: number }>;
const adjustmentLabels = { move: 'Move', rotate: 'Rotate', strength: 'Strength' } as const;
const selectionNudges: Readonly<Record<string, ViewPoint | undefined>> = {
  ArrowLeft: { x: -1, y: 0 },
  ArrowRight: { x: 1, y: 0 },
  ArrowUp: { x: 0, y: -1 },
  ArrowDown: { x: 0, y: 1 },
};
type AdjustmentKind = keyof typeof adjustmentLabels;
type AdjustmentBurst = {
  kind: AdjustmentKind;
  targets: readonly string[];
  context: string;
  view: ViewTransform;
  pending: { x: number; y: number };
  strengthStep?: number;
  queued: boolean;
  started: boolean;
  cancelled: boolean;
  finish: () => void;
  timer?: ReturnType<typeof setTimeout>;
};
export type CanvasAdjustmentQueue = {
  active?: AdjustmentBurst;
  work?: Promise<void>;
};

function scalarStrength(object: FieldObjectDefinition | undefined): StrengthTarget | undefined {
  if (object?.kind === 'field') {
    return { id: object.id, kind: 'field', gain: object.gain };
  }
  if (object?.kind === 'group' && object.aggregate?.kind === 'scalar') {
    return { id: object.id, kind: 'group', gain: object.aggregate.gain };
  }
}

function strengthEdit(target: StrengthTarget, gain: number) {
  return target.kind === 'field'
    ? { kind: 'patch-scalar-values' as const, targets: [target.id], patch: { gain } }
    : { kind: 'patch-scalar-aggregate' as const, target: target.id, patch: { gain } };
}

type RecordPlateGesture = {
  kind: 'record-plate';
  pointer: number;
  target: RecordPlateTarget;
  scene: PresentedFieldScene;
  grid: NonNullable<ReturnType<typeof recordPlateGrid>>;
  start: ViewPoint;
  bounds: DOMRect;
};
const changedPlatePane = 'The view changed. Select the recording area again.';

const overlayRaster = (
  raster: Readonly<{ cssWidth: number; cssHeight: number; width: number; height: number }>,
) => ({
  ...raster,
  dpr: raster.width / raster.cssWidth,
});

/**
 * One view's canvas (`surface` is the view id; view 0's is the controller's own canvas). Tools act on the canvas
 * clicked, and its overlays draw from its own presented scene.
 */
export function CanvasStage({
  canvas,
  controller,
  spatialGestureOwner,
  adjustmentQueue,
  objects,
  primary,
  overview,
  badges,
  onOpenObjects,
  surface,
  loopDraft,
  probePaneVisible,
  label,
  tag,
  wipe,
}: {
  canvas: HTMLCanvasElement;
  controller: MainController;
  spatialGestureOwner: { current: SpatialCanvasGesture | undefined };
  adjustmentQueue: CanvasAdjustmentQueue;
  objects: readonly FieldObjectDefinition[];
  primary: boolean;
  overview: HTMLElement | null;
  /** Numbered object badges, shown in Edit too; the other tools show the objects alone. */
  badges: boolean;
  onOpenObjects: () => void;
  surface: number;
  loopDraft: Signal<LoopProbe | null>;
  probePaneVisible: boolean;
  label: string;
  tag?: ComponentChildren;
  wipe?: Readonly<{
    letter: string;
    minX: number;
    maxX: number;
    onDropBehindWipe: () => void;
    onFocusCovered?: () => void;
  }>;
}) {
  const host = useRef<HTMLDivElement>(null);
  const editAnchor = useRef<HTMLDivElement>(null);
  const occlusion = useContext(StageOcclusionContext);
  const surfaceReady = useSignal(false);
  const lineStart = useSignal<ProbePoint | null>(null);
  const lineStartKey = useRef<string | undefined>(undefined);
  /** The latest Alt-click read; an older one that resolves late is dropped. */
  const altRead = useRef(0);
  /** The pointer over this view in host pixels while a placement is armed: where the ghost is drawn. */
  const ghost = useSignal<ViewPoint | null>(null);
  const measureText = useMemo(() => {
    const measurementContext = document.createElement('canvas').getContext('2d');
    if (measurementContext) {
      measurementContext.font = '12px system-ui';
    }
    return (text: string) => measurementContext?.measureText(text).width ?? 0;
  }, []);
  const platePreview = useSignal<readonly ViewPoint[] | undefined>(undefined);
  const gesture = useRef<
    | {
        kind: 'pan';
        pointer: number;
        x: number;
        y: number;
        view: ViewTransform;
        /** Where the hand is. */
        css: ViewPoint;
        /** A Hand press on nothing that moves: until it travels it is a click on `id`, or on empty stage. */
        click?: Readonly<{ id?: string }>;
        /** The press is in air or a liquid, so the drag stirs it instead: where the hand was last, and when. */
        stir?: { world: ViewPoint; time: number };
      }
    /** Two fingers move and zoom the view: where each is, in CSS px. */
    | { kind: 'two-finger'; pointer: number; fingers: Map<number, ViewPoint> }
    /** The right button turns and tips a tilted picture: where the hand was last. */
    | { kind: 'turn'; pointer: number; css: ViewPoint }
    | { kind: 'paint'; pointer: number; latest: ReturnType<typeof viewCssToWorld> }
    | RecordPlateGesture
    | { kind: 'shift-pan'; pointer: number; startCss: ViewPoint; startClient: ViewPoint; marker?: string }
    | { kind: 'prop'; pointer: number; prop: DecorProp; start: ViewPoint; view: ViewTransform }
    | {
        kind: 'threshold';
        pointer: number;
        view: WorkspaceView | undefined;
        startCss: ViewPoint;
        startClient: ViewPoint;
        canPan: boolean;
        moved: boolean;
        strength?: { id: string; step: number; steps: number };
      }
    | SpatialCanvasGesture
    | {
        kind: 'press';
        pointer: number;
        startCss: ViewPoint;
        timeStamp: number;
        climb?: string;
        /** What a Hand drag moves; a click selects it instead. */
        grab?: string;
      }
    | {
        kind: 'slingshot';
        pointer: number;
        targets: readonly SpatialEditTarget[];
        centerWorld: ViewPoint;
        pullWorld: ViewPoint;
        /** The object whose start this aims, where the scene repeats from it. */
        starts?: string;
      }
    | undefined
  >(undefined);
  const propPreview = useSignal<DecorProp | null>(null);
  const adjustment = useRef<AdjustmentBurst>(undefined);
  /** Whether the last click on an empty spot dropped something there. */
  const clickDropped = useRef(false);
  const adjustmentKeys = useRef(new Set<string>());
  /** The slingshot being pulled, as world points: drawn with its aim line until let go. */
  const pull = useSignal<{
    center: ViewPoint;
    pointer: ViewPoint;
    targets: readonly SpatialEditTarget[];
  } | null>(null);
  /** Lets the pulled objects go as they were; where the pull aimed a start, the lap begins again. */
  const cancelPull = ({ starts }: Readonly<{ starts?: string }>) => {
    controller.releaseObjects();
    if (starts !== undefined) {
      controller.restartTime();
    }
    pull.value = null;
  };
  const plateArmed = controller.recordPlateArmed.value;
  const cancelPlateGesture = (target: RecordPlateTarget, message?: string) => {
    platePreview.value = undefined;
    if (target === controller.recordPlateArmed.peek()) {
      controller.cancelRecordPlate(message);
    }
  };
  useEffect(
    () => () => {
      if (gesture.current?.kind === 'record-plate') {
        cancelPlateGesture(gesture.current.target);
      }
    },
    [controller],
  );
  const presented = controller.presentedScene(surface);
  const activeWorkspace = presented?.workspace ?? controller.acceptedView.workspace;
  const shownView = activeView(activeWorkspace, surface) ?? activeWorkspace.viewState.views[0];
  const selectedOutputKey = fieldRefKey(shownView.subject);
  const replacementPending = controller.replacementPending.value;
  const currentTool = controller.workspace.value.tool;
  const sceneKey = `${controller.document.value.root.id}:${JSON.stringify(activeWorkspace.viewState.provenance)}`;
  const interactionKey = `${sceneKey}:${selectedOutputKey}:${currentTool}:${replacementPending}`;
  const surfaceView = presented?.view;
  useLayoutEffect(() => {
    if (loopDraft.peek()?.view === surface) {
      loopDraft.value = null;
    }
    return () => {
      if (loopDraft.peek()?.view === surface) {
        loopDraft.value = null;
      }
    };
  }, [loopDraft, surface, interactionKey, probePaneVisible, !!surfaceView]);
  const platePaneUnchanged = (active: RecordPlateGesture): boolean => {
    const current = host.current?.getBoundingClientRect();
    const bounds = active.bounds;
    return (
      !!current &&
      current.left === bounds.left &&
      current.top === bounds.top &&
      current.width === bounds.width &&
      current.height === bounds.height &&
      sameCompositionValue(active.scene.view, controller.presentedScene(surface)?.view)
    );
  };
  useLayoutEffect(() => {
    const active = gesture.current;
    if (active?.kind === 'record-plate' && !platePaneUnchanged(active)) {
      gesture.current = undefined;
      cancelPlateGesture(active.target, changedPlatePane);
      if (host.current?.hasPointerCapture(active.pointer)) {
        host.current.releasePointerCapture(active.pointer);
      }
    }
  }, [surfaceView]);
  const touchCursor = useSignal<ViewPoint | null>(null);
  const explicitObject = useSignal<{ id: string; interaction: string; count: number } | null>(null);
  const touchReady =
    currentTool === 'touch' &&
    !plateArmed &&
    !controller.placement.value &&
    !!surfaceView &&
    controller.rippleReason(surface) === null;
  const view = surfaceView;
  const paintTarget = currentTool === 'paint' && controller.paintTarget;
  const paintCursor = useSignal<ViewPoint | null>(null);
  const paintBounds =
    paintTarget && view
      ? [
          { x: 0, y: 0 },
          { x: 1, y: 0 },
          { x: 1, y: 1 },
          { x: 0, y: 1 },
        ].map((edge) => viewWorldToCss(view, compositionTransformPoint(paintTarget.frame, edge.x, edge.y)))
      : undefined;
  const paintRadius =
    paintTarget && view
      ? (Math.hypot(paintBounds![1].x - paintBounds![0].x, paintBounds![1].y - paintBounds![0].y) *
          paintBrushRadius) /
        (paintTarget.samples - 1)
      : undefined;
  const presentedLook =
    presented && (presented.submitted.previewLook ?? activeView(presented.workspace, surface)?.look);
  const props = presented?.document.props;
  const showSkins = presentedLook?.frame?.objects === 'skins';
  const editProps = currentTool === 'edit' && !!presented && !replacementPending;
  const propPlacement = controller.placement.value;
  const placementName =
    typeof propPlacement === 'string'
      ? addTypes.find(([type]) => type === propPlacement)?.[1]
      : decorKinds.find(({ id }) => id === propPlacement?.prop)?.name;
  const root = presented?.document.root,
    microphone = root && microphoneOf(root),
    placed = useMemo(() => root && microphonePlaced(root), [root]),
    // Under a jet it has run on with the town.
    ran = presented?.submitted.boom?.microphone,
    heardAt = placed && (ran === undefined ? placed : { x: ran, y: placed.y });
  const spatial = presented && {
    poses:
      microphone && heardAt
        ? {
            ...presented.commit.poses,
            [microphone.id]: {
              ...presented.commit.poses[microphone.id],
              frame: { ...microphone.frame, ...heardAt },
            },
          }
        : presented.commit.poses,
    update: presented.commit.generation.update,
    time: presented.commit.time,
  };
  const presentationObjects =
    showSkins && presented && spatial
      ? scenePresentationObjects(presented.document, presented.document.root.id, spatial)
      : undefined;
  const markers =
    // In Edit every grabbable object shows, faint when the Look's Objects setting is Off.
    presented &&
    spatial &&
    presentedLook &&
    (presentedLook.frame?.objects !== undefined || currentTool === 'edit')
      ? planSourceMarkers(
          presented.document,
          spatial,
          presented.document.root.id,
          presented.workspace.selection,
          presented.view,
          presentedLook.frame?.objects === undefined,
          showSkins,
          presentationObjects,
          presented.submitted.town,
          presentedLook.frame?.skinView === 'forces',
        )
      : undefined;
  const { provenance } = activeWorkspace.viewState;
  const sceneId = provenance.kind === 'preset' ? provenance.id : undefined;
  const grabRules = useMemo(
    () =>
      mainSceneCatalog.find(
        (scene): scene is typeof scene & GrabRules =>
          scene.id === sceneId && ('fixed' in scene || 'whole' in scene),
      ),
    [sceneId],
  );
  /**
   * What a Hand drag from `css` would move, or the object `held` that one is moving. A click may also select what
   * the scene keeps in place, so it passes `rules` without that.
   */
  const stageGrab = (
    css: ViewPoint,
    held?: string,
    rules: GrabRules | undefined = grabRules,
  ): (Grab & { prop?: DecorProp }) | undefined => {
    if (
      currentTool !== 'pan' ||
      !presented ||
      !spatial ||
      replacementPending ||
      plateArmed ||
      controller.placement.value
    ) {
      return undefined;
    }
    // Wires are drawn between things, so only the things move.
    const things = showSkins ? props?.filter(({ kind }) => kind !== 'wires') : undefined;
    const prop =
      held === undefined
        ? things && hitDecorProp(things, presented.view, css, true)
        : things?.find(({ id }) => id === held);
    if (!prop) {
      const table = callouts.find((sprite) => 'schlieren' in sprite);
      const room = callouts.find((sprite) => 'room' in sprite);
      return (
        (table && grabSchlieren(table.schlieren, css, held)) ??
        (room && grabRoom(room.room, css, held)) ??
        (flybySkin && held === undefined
          ? grabFlybyStart(presented.document.root, flybySkin, css)
          : undefined) ??
        grabAt(presented.document, spatial, presented.view, css, markers, rules, held)
      );
    }
    const { frame } = propPreview.value ?? prop;
    const size = frame.size * presented.view.pixelsPerWorld;
    return {
      id: prop.id,
      prop,
      ring: {
        kind: 'box',
        ...viewWorldToCss(presented.view, frame),
        halfWidth: size + 5,
        halfHeight: size * 0.45 + 5,
        rotation: frame.rotation,
        cornerRadius: 8,
      },
    };
  };
  /** The object a Hand click at `css` selects. */
  const objectAt = (css: ViewPoint): string | undefined => {
    const hit = stageGrab(css, undefined, { ...grabRules, fixed: [] });
    return hit?.prop ? undefined : hit?.id;
  };
  const tunnel = wipe
    ? undefined
    : windTunnelGrid(presentationObjects?.enabled.get(shownView.subject.object));
  const tunnelFrame =
    tunnel && presented && spatial && spatialWorldFrames(presented.document.root, spatial).get(tunnel.id);
  const city = wipe ? undefined : cityBlockGrid(presentationObjects?.enabled.get(shownView.subject.object));
  const bridge = wipe ? undefined : shownBridge(presentationObjects?.enabled.get(shownView.subject.object));
  const towers = wipe ? undefined : shownTowers(presentationObjects?.enabled.get(shownView.subject.object));
  const strings = wipe ? undefined : shownStrings(presentationObjects?.enabled.get(shownView.subject.object));
  const tornado = wipe ? undefined : shownTornado(presentationObjects?.enabled.get(shownView.subject.object));
  const reactor = wipe ? undefined : shownReactor(presentationObjects?.enabled.get(shownView.subject.object));
  const tree = wipe ? undefined : shownTree(presentationObjects?.enabled.get(shownView.subject.object));
  const avalanche = wipe
    ? undefined
    : shownAvalanche(presentationObjects?.enabled.get(shownView.subject.object));
  const harbour = wipe ? undefined : shownHarbour(presentationObjects?.enabled.get(shownView.subject.object));
  const solarWind = wipe
    ? undefined
    : shownSolarWind(presentationObjects?.enabled.get(shownView.subject.object));
  const sand = wipe ? undefined : shownSand(presentationObjects?.enabled.get(shownView.subject.object));
  const wine = wipe ? undefined : shownWine(presentationObjects?.enabled.get(shownView.subject.object));
  const cloudChamber = wipe
    ? undefined
    : shownCloudChamber(presentationObjects?.enabled.get(shownView.subject.object));
  const drop = wipe ? undefined : shownDrop(presentationObjects?.enabled.get(shownView.subject.object));
  const ship = wipe ? undefined : shownShip(presentationObjects?.enabled.get(shownView.subject.object));
  const plastic = wipe ? undefined : shownPlastic(presentationObjects?.enabled.get(shownView.subject.object));
  const tokamak = wipe ? undefined : shownTokamak(presentationObjects?.enabled.get(shownView.subject.object));
  const stirling = wipe
    ? undefined
    : shownStirling(presentationObjects?.enabled.get(shownView.subject.object));
  const motor = wipe ? undefined : shownMotor(presentationObjects?.enabled.get(shownView.subject.object));
  const circuit = wipe ? undefined : shownCircuit(presentationObjects?.enabled.get(shownView.subject.object));
  const machines = wipe
    ? undefined
    : shownMachineRoom(presentationObjects?.enabled.get(shownView.subject.object));
  const bowl = wipe ? undefined : stirredBowl(presentationObjects?.enabled.get(shownView.subject.object));
  const cylinder = wipe ? undefined : shownPiston(presentationObjects?.enabled.get(shownView.subject.object));
  const shownNode = wipe ? undefined : presentationObjects?.enabled.get(shownView.subject.object),
    shownRoom = shownNode && roomAirOf(controller.document.value, shownNode.id),
    valley = shownNode?.kind === 'grid' && shownNode.grid.solver === 'sound',
    glass = shownNode?.kind === 'grid' && shownNode.grid.solver === 'glass',
    building = shownNode?.kind === 'grid' && shownNode.grid.solver === 'building',
    plates = shownNode?.kind === 'grid' && shownNode.grid.solver === 'fault',
    train = shownNode?.kind === 'grid' && shownNode.grid.solver === 'steam' ? shownNode : undefined,
    probeView =
      surfaceView && train && presented?.submitted.steam
        ? steamProbeView(surfaceView, steamAxes(train), steamSlope(presented.submitted.steam.reading))
        : surfaceView,
    rain = shownNode?.kind === 'grid' && shownNode.grid.solver === 'rain' ? shownNode : undefined,
    air =
      shownNode?.kind === 'grid' && (airKind(shownNode.appearance) || shownNode.grid.solver === 'gas')
        ? shownNode
        : undefined,
    airFrame =
      air && presented && spatial && spatialWorldFrames(presented.document.root, spatial).get(air.id);
  const workspace = controller.workspace.value;
  const radios =
    workspace.probes.point?.view === surface
      ? markers?.flatMap(({ device, id }) => (device?.kind === 'router' ? [id] : []))
      : undefined;
  const radioSignal =
    radios?.length && presentationObjects && presented
      ? {
          outputs: radioStrengthOutputs(presentationObjects.enabled, new Set(radios)),
          generation: presented.commit.generation,
          time: presented.commit.time,
          playing: presented.workspace.playback.playing && workspace.playback.playing,
        }
      : undefined;
  const focus =
    presented?.submitted.lensFocus && !replacementPending
      ? acceptedLensFocus(
          presented.submitted,
          presented.commit.time,
          controller.lensReadings.value.get(presented.submitted.surface),
          presented.workspace.playback.playing && workspace.playback.playing,
        )
      : undefined;
  const flybyRoot = presented?.document.root,
    flybyLoop = presented?.workspace.playback.loop,
    pulled = pull.value;
  const flyby = useMemo(
    () =>
      presented &&
      planFlyby(
        presented.document,
        flybyLoop,
        pulled
          ? slingshotVelocity({
              x: pulled.pointer.x - pulled.center.x,
              y: pulled.pointer.y - pulled.center.y,
            })
          : undefined,
      ),
    [flybyRoot, flybyLoop, pulled],
  );
  const flybySkin =
    flyby && presented && spatial
      ? planFlybySkin(presented.document.root, spatial, presented.view, flyby, pulled !== null)
      : undefined;
  const lens = presentationObjects && presentedLook && waterLens(presented!.document.root, presentedLook),
    lensSkin = lens && planWaterLens(lens, presented!.commit.time, presented!.view);
  const screen = markers?.find(({ quantum }) => quantum)?.quantum;
  const moon = presentationObjects && tidalSystem(presented!.document.root);
  const callouts =
    presentationObjects && presented && spatial && markers
      ? planSceneCallouts(
          presented.document,
          spatial,
          presented.view,
          presentationObjects,
          focus,
          replacementPending ? undefined : presented.submitted.beachDepths,
          presented.submitted,
          presentedLook,
        ).concat(flybySkin ? { flyby: flybySkin } : [], lensSkin ? { waterLens: lensSkin } : [])
      : [];
  const selectedObject = workspace.selection.length === 1 ? workspace.selection[0] : undefined;
  const requestedObject = explicitObject.value;
  const explicitEdit =
    requestedObject?.interaction === interactionKey && requestedObject.id === selectedObject
      ? requestedObject
      : null;
  const editId =
    !replacementPending &&
    !controller.placement.value &&
    (explicitEdit?.id ?? (primary && currentTool === 'edit' ? selectedObject : undefined));
  const editObject = editId ? objects.find(({ id }) => id === editId) : undefined;
  const editMarker =
    editObject &&
    view &&
    markers?.find(
      ({ id, x, y }) =>
        id === editObject.id && x >= 0 && y >= 0 && x <= view.raster.cssWidth && y <= view.raster.cssHeight,
    );
  const hasEditMarker = !!editMarker;
  const editClipped = !!(
    wipe &&
    editMarker &&
    (wipe.maxX - wipe.minX < 28 || editMarker.x < wipe.minX || editMarker.x > wipe.maxX)
  );
  const wantsEditor = explicitEdit !== null || controller.keyboardInspectedObject.value !== editObject?.id;
  // A new Edit request can open the popover. Revealing an old anchor with the divider must not reopen it.
  const openEditor = useMemo(
    () => wantsEditor && !editClipped,
    [editObject?.id, explicitEdit?.count, hasEditMarker, wantsEditor],
  );
  const focusedBeforeClip =
    wipe && host.current?.contains(document.activeElement) ? document.activeElement : null;
  useLayoutEffect(() => {
    if (!wipe) {
      return;
    }
    if (editClipped) {
      editAnchor.current?.querySelector<HTMLElement>('[popover]:popover-open')?.hidePopover();
    }
    // The native inert attribute may have already blurred the covered control. Keep any newly chosen focus.
    const covered = focusedBeforeClip?.closest('[inert]');
    const active = document.activeElement;
    if (covered && (active === document.body || active?.closest('[inert]') === covered)) {
      wipe.onFocusCovered?.();
    }
  });
  const trailLayer = presentedLook && layerOf(presentedLook, 'trails');
  const trails =
    on(trailLayer) && presented && spatial
      ? turnTrails(presented.document.root, spatial, presented.commit.trails)
      : undefined;
  const orbitPaths =
    presented && spatial && presentedLook?.frame?.orbitPaths
      ? planOrbitPaths({
          document: presented.document,
          spatial,
        })
      : undefined;
  // The Hand turns what lies on a magnet table: there, which way a thing points is what there is to play with.
  const handTurns =
    currentTool === 'pan' &&
    presented?.workspace.selection.length === 1 &&
    onMagnetTable(presented.document, presented.workspace.selection[0]);
  const displayedSpatialRequest =
    presented && (currentTool === 'edit' || handTurns)
      ? {
          document: presented.document,
          spatial: {
            poses: presented.commit.poses,
            update: presented.commit.generation.update,
            time: presented.commit.time,
          },
          selection: presented.workspace.selection,
        }
      : undefined;
  const editPlan =
    displayedSpatialRequest && surfaceView
      ? planSpatialEdit({ ...displayedSpatialRequest, view: surfaceView })
      : undefined;
  const spatialPlan =
    editPlan && handTurns
      ? { ...editPlan, members: [], handles: editPlan.handles.filter(({ kind }) => kind === 'rotate') }
      : editPlan;
  const aim = useMemo(() => {
    if (!pulled || !presented || !spatial || !surfaceView) {
      return undefined;
    }
    const launch = releaseLaunch(
      pulled.targets,
      slingshotVelocity({ x: pulled.pointer.x - pulled.center.x, y: pulled.pointer.y - pulled.center.y }),
      'slingshot',
    );
    // A flyby draws its whole flight itself.
    const paths = flyby
      ? new Map<string, ViewPoint[]>()
      : planAimPaths(presented.document, spatial, presented.document.root.id, launch);
    return {
      from: viewWorldToCss(surfaceView, pulled.center),
      to: viewWorldToCss(surfaceView, pulled.pointer),
      paths: [...paths.values()].map((path) => path.map((world) => viewWorldToCss(surfaceView, world))),
    };
    // The ghost restarts from each accepted commit: the rest of the scene keeps moving while the pull is held.
  }, [pulled, presented?.commit, surfaceView]);
  const contextKeyFor = (selection: readonly string[]) =>
    JSON.stringify([
      sceneKey,
      selection,
      currentTool,
      replacementPending,
      surfaceView?.camera,
      // Not what the panels cover: a gesture keeps the view it began with, and a bar that grows by a pixel must not end it.
      surfaceView?.raster.cssWidth,
      surfaceView?.raster.cssHeight,
    ]);
  const spatialContextKey = contextKeyFor(activeWorkspace.selection);
  const latestSpatialContext = useRef(spatialContextKey);
  latestSpatialContext.current = spatialContextKey;
  useLayoutEffect(() => {
    if (lineStartKey.current !== interactionKey) {
      lineStart.value = null;
      lineStartKey.current = interactionKey;
    }
  }, [interactionKey]);
  useLayoutEffect(() => {
    touchCursor.value = null;
  }, [interactionKey, touchReady]);
  useLayoutEffect(() => {
    const active = gesture.current;
    if (active?.kind === 'prop' || (active?.kind === 'press' && active.grab)) {
      gesture.current = undefined;
      propPreview.value = null;
    } else if (active?.kind === 'slingshot') {
      gesture.current = undefined;
      cancelPull(active);
    }
  }, [interactionKey]);
  useLayoutEffect(() => {
    const requested = explicitObject.peek();
    if (requested && (requested.interaction !== interactionKey || requested.id !== selectedObject)) {
      explicitObject.value = null;
    }
  }, [interactionKey, selectedObject]);
  useEffect(() => {
    if (measureText) {
      controller.setValueLabelMeasure(measureText);
    }
  }, [controller, measureText]);

  useEffect(() => {
    const element = host.current!;
    canvas.classList.add('explorer-field-canvas');
    element.prepend(canvas);
    let disposed = false;
    let rasterObserver: ReturnType<typeof observeViewRaster> | undefined;
    const owner = { synchronizeRaster: () => rasterObserver?.synchronize() };
    const observe = () => {
      if (disposed) {
        return;
      }
      rasterObserver = observeViewRaster(
        element,
        (raster) => {
          try {
            controller.resizeView(surface, raster);
          } catch (error) {
            if (!disposed) {
              controller.error.value = error instanceof Error ? error.message : String(error);
            }
          }
        },
        occlusion?.(),
      );
    };
    controller.attachView(surface, canvas, owner).then(
      () => {
        if (!disposed) {
          surfaceReady.value = true;
          observe();
        }
      },
      (error: unknown) => {
        if (!disposed) {
          controller.error.value = error instanceof Error ? error.message : String(error);
        }
      },
    );
    return () => {
      disposed = true;
      rasterObserver?.stop();
      void controller.detachView(surface, owner).catch(() => undefined);
    };
  }, [canvas, controller, occlusion, surface, surfaceReady]);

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
  const strengthTarget = (clientX: number, clientY: number): StrengthTarget | undefined => {
    if (
      !view ||
      !markers ||
      replacementPending ||
      controller.placement.value ||
      spatialGestureOwner.current
    ) {
      return;
    }
    const id = hitSourceMarker(markers, view, logicalPoint(clientX, clientY));
    const target = id && objects.find((object) => object.id === id);
    const current = controller.workspace.value;
    if (!target || (current.tool !== 'edit' && !current.selection.includes(target.id))) {
      return;
    }
    return scalarStrength(target);
  };
  const endAdjustment = (cancelled = false) => {
    const burst = adjustment.current;
    if (burst) {
      clearTimeout(burst.timer);
      adjustment.current = undefined;
      if (adjustmentQueue.active === burst) {
        adjustmentQueue.active = undefined;
      }
      burst.cancelled ||= cancelled;
      if (!burst.queued) {
        controller.endPropertyGesture(burst);
      }
    }
  };
  const expireAdjustment = () => {
    const burst = adjustment.current;
    if (burst) {
      clearTimeout(burst.timer);
      burst.timer = setTimeout(endAdjustment, 160);
    }
  };
  const endKeyboardAdjustment = () => {
    adjustmentKeys.current.clear();
    endAdjustment();
  };
  const applyAdjustment = (
    kind: AdjustmentKind,
    targets: readonly string[],
    view: ViewTransform,
    delta: ViewPoint,
    strengthStep?: number,
  ) => {
    const context = contextKeyFor(controller.workspace.value.selection);
    let active = adjustment.current;
    if (
      active?.kind !== kind ||
      active.context !== context ||
      !sameCompositionValue(active.targets, targets)
    ) {
      endAdjustment(active !== undefined && active.context !== context);
      adjustmentQueue.active?.finish();
      active = {
        kind,
        targets,
        context,
        view,
        pending: { x: 0, y: 0 },
        strengthStep,
        queued: false,
        started: false,
        cancelled: false,
        finish: endAdjustment,
      };
      adjustmentQueue.active = adjustment.current = active;
    }
    const burst = active;
    burst.pending.x += delta.x;
    burst.pending.y += delta.y;
    if (burst.queued) {
      return;
    }
    burst.queued = true;
    const work = (adjustmentQueue.work ?? Promise.resolve()).then(async () => {
      try {
        while (!burst.cancelled && (burst.pending.x !== 0 || burst.pending.y !== 0)) {
          const current = controller.workspace.value;
          const accepted = controller.acceptedView;
          const commit = accepted.commit;
          if (
            !commit ||
            (burst.kind !== 'strength' && current.tool !== 'edit') ||
            controller.replacementPending.value ||
            controller.placement.value ||
            controller.recordPlateArmed.peek() ||
            !sameCompositionValue(current.selection, accepted.workspace.selection) ||
            latestSpatialContext.current !== burst.context ||
            (burst.started && !controller.ownsPropertyGesture(burst))
          ) {
            burst.cancelled = true;
            break;
          }
          const pending = burst.pending;
          burst.pending = { x: 0, y: 0 };
          const key = `stage-${burst.kind}:${JSON.stringify(burst.targets)}`;
          const operations =
            burst.kind === 'strength'
              ? (() => {
                  const target = scalarStrength(
                    descendants(accepted.document.root).find(({ id }) => id === burst.targets[0]),
                  );
                  if (!target) {
                    return [];
                  }
                  const step = (burst.strengthStep ??= numberStep({}, target.gain).step);
                  const gain = target.gain + pending.x * step;
                  return Number.isFinite(gain) ? [strengthEdit(target, gain)] : [];
                })()
              : materializeSpatialDrag(
                  {
                    document: accepted.document,
                    spatial: { poses: commit.poses, update: commit.generation.update, time: commit.time },
                    selection: burst.targets,
                    view: burst.view,
                  },
                  burst.kind === 'move'
                    ? {
                        kind: 'move',
                        worldDelta:
                          burst.targets.length === 1
                            ? microphoneMove(accepted.document.root, burst.targets[0], pending)
                            : pending,
                      }
                    : { kind: 'rotate', angleDelta: pending.x },
                ).operations;
          if (operations.length) {
            if (!burst.started) {
              controller.beginPropertyGesture(key, adjustmentLabels[burst.kind], burst);
              burst.started = true;
            }
            await controller.edit(operations, key);
          }
        }
      } catch (error) {
        burst.cancelled = true;
        controller.error.value = error instanceof Error ? error.message : String(error);
      } finally {
        burst.queued = false;
        if (adjustment.current !== burst || burst.cancelled) {
          if (adjustment.current === burst) {
            endAdjustment(true);
          } else {
            controller.endPropertyGesture(burst);
          }
        }
      }
    });
    adjustmentQueue.work = work;
    void work.then(() => {
      if (adjustmentQueue.work === work) {
        adjustmentQueue.work = undefined;
      }
    });
  };
  useLayoutEffect(() => {
    adjustmentKeys.current.clear();
    endAdjustment(true);
  }, [spatialContextKey]);
  useEffect(() => {
    window.addEventListener('blur', endKeyboardAdjustment);
    return () => {
      window.removeEventListener('blur', endKeyboardAdjustment);
      endAdjustment(true);
      const active = gesture.current;
      if (active?.kind === 'threshold' && active.strength) {
        gesture.current = undefined;
        controller.endPropertyGesture(active);
      }
    };
  }, [controller, interactionKey]);

  /** Lifting either finger ends a two-finger move; the one still down does nothing more. */
  const endTwoFinger = (pointer: number): boolean => {
    const active = gesture.current;
    if (active?.kind !== 'two-finger') {
      return false;
    }
    if (active.fingers.has(pointer)) {
      gesture.current = undefined;
    }
    return true;
  };
  /** Zooms the camera by `factor` so that what is at `from` comes to lie at `to`. */
  const zoomBy = (factor: number, from: ViewPoint, to: ViewPoint, shown: ViewTransform) => {
    const { tilt } = levelView(shown, from),
      viewWith = (camera: ViewTransform['camera']): ViewTransform => {
        const view = tiltedView(createViewTransform(camera, shown.raster));
        return view.tilt ? { ...view, tilt: { ...view.tilt, level: tilt?.level } } : view;
      };
    const workspace = controller.workspace.value,
      camera = workspace.camera,
      zoom = Math.max(viewZoomRange.min, Math.min(viewZoomRange.max, camera.zoom * factor)),
      under = viewCssToWorld(viewWith(camera), from),
      after = viewCssToWorld(viewWith({ ...camera, zoom }), to);
    controller.setWorkspace({
      ...workspace,
      camera: {
        ...camera,
        x: clampViewCenter(camera.x + under.x - after.x),
        y: clampViewCenter(camera.y + under.y - after.y),
        zoom,
      },
    });
  };
  // Wheel and trackpad pinch (ctrl plus wheel) zoom about the cursor. Re-assigned every render so the
  // listener below, which must be non-passive to stop the page scrolling, sees the latest view.
  const zoomAtCursor = useRef<(event: WheelEvent) => void>(undefined);
  zoomAtCursor.current = (event) => {
    event.preventDefault();
    if (!surfaceView) {
      return;
    }
    const pixels = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 400 : 1;
    endAdjustment();
    controller.finishGlideForCameraInput();
    const currentView = controller.presentedScene(surface)?.view;
    if (!currentView) {
      return;
    }
    const css = logicalPoint(event.clientX, event.clientY);
    zoomBy(Math.exp(-event.deltaY * pixels * 0.0015), css, css, currentView);
  };
  useEffect(() => {
    const element = host.current!,
      onWheel = (event: WheelEvent) => zoomAtCursor.current!(event);
    element.addEventListener('wheel', onWheel, { passive: false });
    return () => element.removeEventListener('wheel', onWheel);
  }, []);
  /** Starts a canvas drag on `plan`'s targets from the handle `hit`, pressed at `css`. */
  /** Whether a drag of this handle takes the object in the hand, so that nothing else moves it meanwhile. */
  const holds = (handle: SpatialCanvasGesture['handle'], id: string) =>
    handle === 'move' ||
    handle === 'velocity' ||
    (handle === 'rotate' && onMagnetTable(controller.acceptedView.document, id));
  const beginSpatialDrag = (
    press: { pointerId: number; isTrusted: boolean; timeStamp: number },
    plan: SpatialEditPlan,
    hit: SpatialEditHandleHit,
    css: ViewPoint,
    /** The selection the drag is for; a press drags before the presented scene shows its selection. */
    selection: readonly string[] = activeWorkspace.selection,
  ): void => {
    const centerCss = plan.centerCss ?? hit.handle.css,
      initialDistance = Math.hypot(css.x - centerCss.x, css.y - centerCss.y);
    if (initialDistance === 0 && hit.kind !== 'move') {
      return;
    }
    const dragView = levelView(surfaceView!, css),
      centerWorld = viewCssToWorld(dragView, centerCss),
      pointerWorld = viewCssToWorld(dragView, css),
      initialAngle = Math.atan2(pointerWorld.y - centerWorld.y, pointerWorld.x - centerWorld.x),
      primary = plan.targets[0],
      targetSize = primary.authoredFrame.size;
    if (hit.kind === 'move' && slingshotTargets(plan.targets)) {
      const flight = flybySystem(controller.acceptedView.document.root),
        aimed = flight?.probe.id === primary.id ? flight : undefined,
        from = aimed ? { x: aimed.probe.frame.x, y: aimed.probe.frame.y } : centerWorld;
      if (aimed) {
        // A flyby repeats, so its start is what is aimed: everything waits there until let go.
        controller.restartTime();
        controller.holdObjects([aimed.planet.id, aimed.probe.id]);
      } else {
        // Pulling back launches rather than moves: no edit, so no Undo step.
        controller.holdObjects(heldTargets(plan.targets));
      }
      gesture.current = {
        kind: 'slingshot',
        pointer: press.pointerId,
        targets: plan.targets,
        centerWorld: from,
        pullWorld: { x: 0, y: 0 },
        ...(aimed && { starts: aimed.probe.id }),
      };
      pull.value = { center: from, pointer: from, targets: plan.targets };
      if (press.isTrusted) {
        host.current!.setPointerCapture(press.pointerId);
      }
      return;
    }
    if (!adjustmentQueue.work) {
      controller.beginPropertyGesture(
        'canvas-spatial-transform',
        hit.kind === 'velocity' ? 'Velocity' : 'Move',
        spatialGestureOwner,
      );
    }
    const velocity = compositionTransformVector(
      primary.parentWorldFrame,
      primary.authored.initialVelocity.x,
      primary.authored.initialVelocity.y,
    );
    const active: SpatialCanvasGesture = {
      kind: 'spatial',
      pointer: press.pointerId,
      tool: controller.workspace.value.tool,
      targets: plan.targets.map(({ id }) => id),
      handle: hit.kind,
      contextKey: contextKeyFor(selection),
      view: dragView,
      // The arrow measures from the centre shifted by where the tip was grabbed, so a press changes nothing.
      centerCss:
        hit.kind === 'velocity'
          ? { x: centerCss.x + css.x - hit.handle.css.x, y: centerCss.y + css.y - hit.handle.css.y }
          : centerCss,
      startCss: css,
      initialDistance: initialDistance || 1,
      minimumSizeProgress: 0.02 / targetSize,
      previousAngle: initialAngle,
      sampleVersion: 0,
      latestProgress: { moveX: 0, moveY: 0, ratio: 1, angle: 0, velocity },
      consumed: { moveX: 0, moveY: 0, ratio: 1, angle: 0, velocity },
      processing: false,
      closing: false,
      cancelled: false,
      release: plan.targets,
      samples: [{ time: press.timeStamp, world: pointerWorld }],
    };
    if (holds(hit.kind, primary.id)) {
      controller.holdObjects(heldTargets(plan.targets));
    }
    gesture.current = active;
    spatialGestureOwner.current = active;
    if (press.isTrusted) {
      host.current!.setPointerCapture(press.pointerId);
    }
  };
  const startGrids = (id: string) => {
    gridsStartedBy(controller.acceptedView.document, id).forEach((grid) =>
      controller.restartGrid(grid, true),
    );
    controller.blowBubbles(id);
  };
  /** A plain click on a quake's star starts the quake. */
  const setOffQuake = (id: string) => {
    if (isQuakeOrigin(controller.acceptedView.document.root, id)) {
      startGrids(id);
    }
  };
  const finishSpatialGesture = (active: SpatialCanvasGesture) => {
    if (gesture.current === active) {
      gesture.current = undefined;
    }
    if (holds(active.handle, active.targets[0])) {
      // A finished move throws or stops each target by its Release setting; the arrow already set its velocity.
      // A small body beside a planet goes round with it instead.
      const moved = active.handle === 'move' && !active.cancelled,
        settled =
          moved && (active.consumed.moveX || active.consumed.moveY)
            ? controller.settleTestBodies(active.targets)
            : [];
      controller.releaseObjects(
        moved
          ? releaseLaunch(
              active.release.filter(({ id }) => !settled.includes(id)),
              throwVelocity(active.samples, controller.speed),
              'throw',
            )
          : {},
      );
    }
    if (spatialGestureOwner.current === active) {
      spatialGestureOwner.current = undefined;
      controller.endPropertyGesture(spatialGestureOwner);
    }
    if (active.tool === 'pan') {
      if (active.consumed.moveX || active.consumed.moveY) {
        startGrids(active.targets[0]);
      } else if (!active.cancelled) {
        setOffQuake(active.targets[0]);
      }
    }
  };
  const pumpSpatialGesture = async (active: SpatialCanvasGesture): Promise<void> => {
    if (active.processing) {
      return;
    }
    active.processing = true;
    let lastAttemptedVersion = active.sampleVersion;
    try {
      // The pointer already owns capture, but earlier adjustments must finish their edits and history first.
      if (adjustmentQueue.work) {
        await adjustmentQueue.work;
      }
      while (!active.cancelled) {
        const sampleVersion = active.sampleVersion;
        const progress = { ...active.latestProgress },
          accepted = controller.acceptedView,
          commit = accepted.commit;
        let intent = spatialIntent(active, progress);
        if (!intent) {
          break;
        }
        if (intent.kind === 'move' && active.targets.length === 1) {
          const { root } = accepted.document;
          const worldDelta = valleyMove(root, active.targets[0], intent.worldDelta);
          intent = { ...intent, worldDelta: microphoneMove(root, active.targets[0], worldDelta) };
        }
        lastAttemptedVersion = sampleVersion;
        if (
          !commit ||
          controller.workspace.value.tool !== active.tool ||
          controller.replacementPending.value
        ) {
          active.cancelled = true;
          break;
        }
        const request: SpatialEditPlanRequest = {
          document: accepted.document,
          spatial: { poses: commit.poses, update: commit.generation.update, time: commit.time },
          selection: active.targets,
          view: active.view,
        };
        let result = materializeSpatialDrag(request, intent);
        if (result.limited && active.tool === 'pan' && intent.kind === 'move') {
          // One limit stops both directions; a thing pushed against an edge slides along it instead.
          const { x, y } = intent.worldDelta;
          const alongX = materializeSpatialDrag(request, { kind: 'move', worldDelta: { x, y: 0 } }),
            alongY = materializeSpatialDrag(request, { kind: 'move', worldDelta: { x: 0, y } });
          result = [alongX, alongY].reduce(
            (far, slide) =>
              Math.hypot(slide.appliedWorldDelta.x, slide.appliedWorldDelta.y) >
              Math.hypot(far.appliedWorldDelta.x, far.appliedWorldDelta.y)
                ? slide
                : far,
            result,
          );
        }
        if (result.operations.length) {
          controller.beginPropertyGesture(
            'canvas-spatial-transform',
            active.handle === 'velocity' ? 'Velocity' : 'Move',
            spatialGestureOwner,
          );
          await controller.editSpatialTransform(result.operations);
        }
        let madeProgress = true;
        if (result.acceptedPointerProgress.kind === 'move') {
          madeProgress =
            result.acceptedPointerProgress.worldDelta.x !== 0 ||
            result.acceptedPointerProgress.worldDelta.y !== 0;
          active.consumed.moveX += result.acceptedPointerProgress.worldDelta.x;
          active.consumed.moveY += result.acceptedPointerProgress.worldDelta.y;
        } else if (result.acceptedPointerProgress.kind === 'velocity') {
          active.consumed.velocity = result.acceptedPointerProgress.velocity;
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
      } else if (active?.kind === 'slingshot') {
        controller.releaseObjects();
      }
    },
    [controller],
  );

  const cancelGrab = useRef<(event: KeyboardEvent) => void>(undefined);
  cancelGrab.current = (event) => {
    const active = gesture.current;
    if (event.key !== 'Escape' || controller.workspace.value.tool !== 'pan' || !active) {
      return;
    }
    if (active.kind === 'spatial') {
      closeSpatialGesture(active, true);
    } else if (active.kind === 'press' || active.kind === 'prop') {
      gesture.current = undefined;
      propPreview.value = null;
    } else if (active.kind === 'slingshot') {
      gesture.current = undefined;
      cancelPull(active);
    } else {
      return;
    }
    event.preventDefault();
  };
  useEffect(() => {
    // Capture runs before the hotkeys, whose Escape would also leave Zen.
    const onKeyDown = (event: KeyboardEvent) => cancelGrab.current!(event);
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, []);
  /** The object a Hand press or drag has hold of. */
  const heldGrab = () => {
    const active = gesture.current;
    return active?.kind === 'press'
      ? active.grab
      : active?.kind === 'prop'
        ? active.prop.id
        : active?.kind === 'slingshot'
          ? active.targets[0].id
          : active?.kind === 'spatial' && !active.closing
            ? active.targets[0]
            : undefined;
  };
  useEffect(() => {
    const cancelLine = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && lineStart.peek()) {
        lineStart.value = null;
      }
    };
    window.addEventListener('keydown', cancelLine);
    return () => window.removeEventListener('keydown', cancelLine);
  }, [lineStart]);
  const availableOutputs = useMemo(() => outputChoices(objects), [objects]);
  const labelProbeOutput = (ref: FieldRef) => {
    const label = quantityLabel(availableOutputs, ref, ref);
    const separator = label.lastIndexOf(' · ');
    if (ref.object !== shownView.subject.object || separator < 0) {
      return label;
    }
    const short = label.slice(separator + 3);
    return short.charAt(0).toUpperCase() + short.slice(1);
  };
  const startPan = (pointer: number, clientX: number, clientY: number) => {
    const currentView = controller.presentedScene(surface)?.view ?? surfaceView;
    if (!currentView) {
      return undefined;
    }
    controller.finishGlideForCameraInput();
    const css = logicalPoint(clientX, clientY, currentView),
      panView = levelView(
        tiltedView(
          createViewTransform(controller.workspace.value.camera, currentView.raster),
          currentView.tilt?.map?.(),
        ),
        css,
      ),
      world = viewCssToWorld(panView, css);
    return { kind: 'pan' as const, pointer, x: world.x, y: world.y, view: panView, css };
  };

  return (
    <div
      class={
        controller.placement.value || plateArmed ? 'explorer-stage explorer-stage-placing' : 'explorer-stage'
      }
      ref={host}
      aria-label={touchReady ? `${label}. Press Enter to drop at the pane center.` : label}
      aria-keyshortcuts={touchReady ? 'Enter' : undefined}
      tabIndex={touchReady || (currentTool === 'edit' && !editClipped) ? 0 : undefined}
      data-view={surface}
      data-surface-ready={surfaceReady.value}
      onClick={(event) => {
        if (
          controller.workspace.value.tool !== 'loop' ||
          !probePaneVisible ||
          !surfaceView ||
          replacementPending ||
          controller.placement.value ||
          controller.recordPlateArmed.peek() ||
          event.button !== 0 ||
          event.altKey ||
          event.ctrlKey ||
          event.metaKey ||
          event.shiftKey ||
          (event.target instanceof Element &&
            event.target.closest('button, input, select, a, .explorer-probe-readout'))
        ) {
          return;
        }
        const css = logicalPoint(event.clientX, event.clientY);
        if (wipe && (css.x < wipe.minX || css.x > wipe.maxX)) {
          return;
        }
        const draft = loopDraft.peek();
        const vertices = draft?.view === surface ? draft.vertices : [];
        if (event.detail === 2) {
          if (loopVerticesValid(vertices)) {
            const { probes } = controller.workspace.value;
            controller.setProbes({ ...probes, loop: { view: surface, vertices } });
            loopDraft.value = null;
          } else {
            controller.error.value = 'Close a simple loop with at least three distinct vertices.';
          }
        } else if (event.detail === 1 && vertices.length < maxLoopVertices) {
          const world = viewCssToWorld(surfaceView, css);
          const last = vertices.at(-1);
          if (!last || last[0] !== world.x || last[1] !== world.y) {
            loopDraft.value = { view: surface, vertices: [...vertices, [world.x, world.y]] };
          }
        }
      }}
      onContextMenu={(event) => {
        // The right button turns the tilted picture.
        if (surfaceView?.tilt) {
          event.preventDefault();
        }
      }}
      onDblClick={(event) => {
        if (
          !view ||
          !markers ||
          replacementPending ||
          controller.placement.value ||
          (currentTool !== 'edit' && currentTool !== 'pan') ||
          event.altKey ||
          event.ctrlKey ||
          event.metaKey ||
          event.shiftKey
        ) {
          return;
        }
        const css = logicalPoint(event.clientX, event.clientY);
        const id = currentTool === 'edit' ? hitSourceMarker(markers, view, css) : objectAt(css);
        if (!id) {
          // Where a click drops something, two quick ones drop two.
          if (!clickDropped.current) {
            controller.setTilted(false);
          }
        } else {
          controller.selectObject(id);
          explicitObject.value = {
            id,
            interaction: interactionKey,
            count: (explicitObject.value?.count ?? 0) + 1,
          };
        }
      }}
      onKeyDown={(event) => {
        if (
          event.target === event.currentTarget &&
          !event.defaultPrevented &&
          !event.isComposing &&
          !event.altKey &&
          !event.ctrlKey &&
          !event.metaKey &&
          !event.shiftKey &&
          controller.workspace.value.tool === 'edit' &&
          !editClipped &&
          !replacementPending &&
          !controller.placement.value &&
          !controller.recordPlateArmed.peek() &&
          !gesture.current &&
          !spatialGestureOwner.current &&
          spatialPlan &&
          surfaceView
        ) {
          const move = selectionNudges[event.key];
          const angle = event.key === '[' ? -1 : event.key === ']' ? 1 : 0;
          const kind = move ? 'move' : 'rotate';
          if ((move || angle) && spatialPlan.handles.some((handle) => handle.kind === kind)) {
            event.preventDefault();
            adjustmentKeys.current.add(event.key);
            const nudge = 4 / surfaceView.pixelsPerWorld;
            applyAdjustment(
              kind,
              spatialPlan.targets.map(({ id }) => id),
              surfaceView,
              move ? { x: move.x * nudge, y: move.y * nudge } : { x: (angle * Math.PI) / 36, y: 0 },
            );
            clearTimeout(adjustment.current?.timer);
            return;
          }
        }
        if (
          event.target !== event.currentTarget ||
          event.key !== 'Enter' ||
          event.repeat ||
          event.altKey ||
          event.ctrlKey ||
          event.metaKey ||
          event.shiftKey ||
          !touchReady ||
          !surfaceView
        ) {
          return;
        }
        event.preventDefault();
        const world = viewCssToWorld(surfaceView, surfaceView.center);
        if (controller.dropRipple(surface, [world.x, world.y]) && wipe) {
          const centerX =
            (surfaceView.center.x * event.currentTarget.getBoundingClientRect().width) /
            surfaceView.raster.cssWidth;
          if (centerX < wipe.minX || centerX > wipe.maxX) {
            wipe.onDropBehindWipe();
          }
        }
      }}
      onKeyUp={(event) => {
        if (adjustmentKeys.current.delete(event.key) && !adjustmentKeys.current.size) {
          expireAdjustment();
        }
      }}
      onBlur={endKeyboardAdjustment}
      onPointerDown={(event) => {
        const held = gesture.current;
        if (
          surfaceView &&
          event.pointerType === 'touch' &&
          (held?.kind === 'pan' || held?.kind === 'press') &&
          held.pointer !== event.pointerId
        ) {
          controller.finishGlideForCameraInput();
          gesture.current = {
            kind: 'two-finger',
            pointer: held.pointer,
            fingers: new Map([
              [held.pointer, held.kind === 'pan' ? held.css : held.startCss],
              [event.pointerId, logicalPoint(event.clientX, event.clientY)],
            ]),
          };
          if (event.isTrusted) {
            event.currentTarget.setPointerCapture(event.pointerId);
          }
          return;
        }
        if (held || !surfaceView) {
          return;
        }
        if (surfaceView.tilt && event.button === 2) {
          controller.finishGlideForCameraInput();
          gesture.current = {
            kind: 'turn',
            pointer: event.pointerId,
            css: logicalPoint(event.clientX, event.clientY),
          };
          if (event.isTrusted) {
            event.currentTarget.setPointerCapture(event.pointerId);
          }
          return;
        }
        adjustmentKeys.current.clear();
        adjustmentQueue.active?.finish();
        const thresholdPress =
          event.button === 0 && event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey;
        const plateTarget = controller.recordPlateArmed.peek();
        if (plateTarget && event.button === 0 && !thresholdPress && !event.shiftKey) {
          const scene = controller.presentedScene(surface);
          const grid = scene && recordPlateGrid(scene, plateTarget.grid);
          if (scene && grid && surfaceReady.value && !replacementPending) {
            const start = viewCssToWorld(scene.view, logicalPoint(event.clientX, event.clientY, scene.view));
            gesture.current = {
              kind: 'record-plate',
              pointer: event.pointerId,
              target: plateTarget,
              scene,
              grid,
              start,
              bounds: event.currentTarget.getBoundingClientRect(),
            };
            const rectangle = recordPlateRectangle(grid, start, start);
            platePreview.value = rectangle && recordPlateCorners(grid, rectangle);
            event.currentTarget.setPointerCapture(event.pointerId);
            event.preventDefault();
          }
          return;
        }
        const placing = controller.placement.value;
        if (placing && event.button === 0 && !thresholdPress && !event.shiftKey) {
          // An armed Add places on the click, in any tool; a pending replacement would drop the edit.
          if (!replacementPending) {
            const world = point(event.clientX, event.clientY);
            const addition =
              typeof placing === 'string'
                ? controller.addSource(placing, world)
                : controller.addProp(placing.prop, world);
            void addition.catch((error: unknown) => {
              controller.error.value = error instanceof Error ? error.message : String(error);
            });
          }
          ghost.value = null;
          return;
        }
        const workspace = controller.workspace.value,
          bare = event.target === event.currentTarget || event.target === canvas,
          onMicrophone = event.target instanceof Element && !!event.target.closest('[data-microphone]');
        if (workspace.tool === 'edit' && (bare || onMicrophone)) {
          event.currentTarget.focus({ preventScroll: true });
        }
        type Pointer = {
          clientX: number;
          clientY: number;
          altKey: boolean;
          shiftKey: boolean;
          ctrlKey: boolean;
          metaKey: boolean;
        };
        // The marker under a press and what a click on it would climb to (the climb rule: docs/architecture.md).
        const markerPress = (pointer: Pointer) => {
          const selected = hitSourceMarker(markers!, view!, logicalPoint(pointer.clientX, pointer.clientY));
          const current = controller.workspace.value;
          return {
            selected,
            climb:
              selected &&
              !(pointer.shiftKey || pointer.ctrlKey || pointer.metaKey || pointer.altKey) &&
              !spatialGestureOwner.current
                ? climbSelection(controller.acceptedView.document, selected, current.selection)
                : undefined,
          };
        };
        const selectMarkerAt = (pointer: Pointer, { selected, climb } = markerPress(pointer)) => {
          if (selected) {
            const extend = pointer.shiftKey || pointer.ctrlKey || pointer.metaKey;
            if (!climb?.covered) {
              controller.selectObject(selected, { extend });
            }
            if (!extend && !pointer.altKey && !spatialGestureOwner.current) {
              // The press stays a click until it moves past dragStartCss, then it drags what it selected.
              gesture.current = {
                kind: 'press',
                pointer: event.pointerId,
                startCss: logicalPoint(pointer.clientX, pointer.clientY),
                timeStamp: event.timeStamp,
                ...(climb?.covered ? { climb: climb.next } : {}),
              };
              if (event.isTrusted) {
                event.currentTarget.setPointerCapture(event.pointerId);
              }
            }
          }
        };
        if (
          event.button === 0 &&
          event.shiftKey &&
          !event.altKey &&
          !event.ctrlKey &&
          !event.metaKey &&
          !replacementPending
        ) {
          gesture.current = {
            kind: 'shift-pan',
            pointer: event.pointerId,
            startCss: logicalPoint(event.clientX, event.clientY),
            startClient: { x: event.clientX, y: event.clientY },
            ...(workspace.tool === 'edit' && markers && view ? { marker: markerPress(event).selected } : {}),
          };
          if (event.isTrusted) {
            event.currentTarget.setPointerCapture(event.pointerId);
          }
          return;
        }
        if (
          editProps &&
          props?.length &&
          event.button === 0 &&
          !event.altKey &&
          !event.ctrlKey &&
          !event.metaKey &&
          !event.shiftKey &&
          !spatialGestureOwner.current
        ) {
          const css = logicalPoint(event.clientX, event.clientY);
          const prop = hitDecorProp(props, surfaceView, css, showSkins);
          if (prop && controller.document.value.props?.some(({ id }) => id === prop.id)) {
            controller.selectProp(prop.id);
            gesture.current = { kind: 'prop', pointer: event.pointerId, prop, start: css, view: surfaceView };
            if (event.isTrusted) {
              event.currentTarget.setPointerCapture(event.pointerId);
            }
            return;
          }
        }
        if (
          workspace.tool === 'touch' &&
          event.isPrimary &&
          event.button === 0 &&
          !event.altKey &&
          !event.ctrlKey &&
          !event.metaKey &&
          !event.shiftKey &&
          !replacementPending &&
          controller.rippleReason(surface) === null
        ) {
          const world = point(event.clientX, event.clientY);
          controller.dropRipple(surface, [world.x, world.y]);
          return;
        }
        const latestInteractionKey = `${sceneKey}:${selectedOutputKey}:${workspace.tool}:${controller.replacementPending.value}`;
        if (lineStartKey.current !== latestInteractionKey) {
          lineStart.value = null;
          lineStartKey.current = latestInteractionKey;
        }
        const thresholdView = thresholdPress ? activeView(workspace, surface) : undefined;
        const strength = thresholdPress ? strengthTarget(event.clientX, event.clientY) : undefined;
        if ((strength || (thresholdView && viewThresholdQuantity(thresholdView))) && !replacementPending) {
          gesture.current = {
            kind: 'threshold',
            pointer: event.pointerId,
            view: thresholdView,
            startCss: logicalPoint(event.clientX, event.clientY),
            startClient: { x: event.clientX, y: event.clientY },
            canPan: workspace.tool === 'pan' && !placing,
            moved: false,
            strength: strength && { id: strength.id, step: numberStep({}, strength.gain).step, steps: 0 },
          };
          if (event.isTrusted) {
            event.currentTarget.setPointerCapture(event.pointerId);
          }
        } else if (workspace.tool === 'ribbon-point' || workspace.tool === 'ribbon-line') {
          if (
            event.button !== 0 ||
            event.altKey ||
            event.ctrlKey ||
            event.metaKey ||
            event.shiftKey ||
            replacementPending ||
            passLook(shownView.look, shownView.subject, controller.outputAvailable).look.particles !== true
          ) {
            return;
          }
          // The click sets this view's Look, so undo, presets and recipes treat it like any ribbon setting.
          const world = point(event.clientX, event.clientY);
          const placed: ProbePoint = [world.x, world.y];
          if (workspace.tool === 'ribbon-point') {
            controller.handle({
              kind: 'look-settings',
              views: [surface],
              changes: { layers: { ribbons: { start: 'point', point: placed } } },
            });
            lineStart.value = null;
          } else if (!lineStart.value) {
            lineStart.value = placed;
          } else {
            controller.handle({
              kind: 'look-settings',
              views: [surface],
              changes: { layers: { ribbons: { start: 'line', line: [lineStart.value, placed] } } },
            });
            lineStart.value = null;
          }
        } else if (workspace.tool === 'point' || workspace.tool === 'line') {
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
          const outputAvailable = drawnNumericReadings(shownView, controller.outputAvailable).some(
            (quantity) =>
              publishedViewOutput(
                controller.acceptedView.workspace,
                controller.committed.value?.outputs,
                surface,
                quantity,
              )?.descriptor,
          );
          if (!outputAvailable) {
            return;
          }
          const world = viewCssToWorld(probeView!, logicalPoint(event.clientX, event.clientY));
          const probePoint: ProbePoint = [world.x, world.y];
          const probes = workspace.probes;
          if (workspace.tool === 'point') {
            controller.setWorkspace({
              ...workspace,
              probes: { ...probes, point: { view: surface, position: probePoint } },
            });
            lineStart.value = null;
          } else if (!lineStart.value) {
            lineStart.value = probePoint;
          } else {
            controller.setWorkspace({
              ...workspace,
              probes: {
                ...probes,
                line: { view: surface, start: lineStart.value, end: probePoint },
              },
            });
            lineStart.value = null;
          }
        } else if (workspace.tool === 'pan' && !placing) {
          const css = logicalPoint(event.clientX, event.clientY);
          const turning =
            event.button === 0 && !spatialGestureOwner.current && !replacementPending
              ? hitSpatialEditHandle(spatialPlan, css)
              : undefined;
          if (turning) {
            beginSpatialDrag(event, spatialPlan!, turning, css);
            return;
          }
          const grab =
            event.button === 0 &&
            !event.altKey &&
            !event.ctrlKey &&
            !event.metaKey &&
            !spatialGestureOwner.current &&
            (bare || onMicrophone)
              ? stageGrab(css, onMicrophone ? microphone?.id : undefined)
              : undefined;
          if (grab) {
            controller.finishGlideForCameraInput();
          }
          gesture.current = grab?.prop
            ? { kind: 'prop', pointer: event.pointerId, prop: grab.prop, start: css, view: surfaceView }
            : grab
              ? {
                  kind: 'press',
                  pointer: event.pointerId,
                  startCss: css,
                  timeStamp: event.timeStamp,
                  grab: grab.id,
                }
              : startPan(event.pointerId, event.clientX, event.clientY);
          if (
            gesture.current?.kind === 'pan' &&
            event.button === 0 &&
            !(event.altKey || event.ctrlKey || event.metaKey) &&
            bare
          ) {
            gesture.current.click = { id: objectAt(css) };
            const world = viewCssToWorld(surfaceView, css);
            if (controller.canStir(surface, [world.x, world.y])) {
              gesture.current.stir = { world, time: event.timeStamp };
            }
          }
          if (event.isTrusted) {
            event.currentTarget.setPointerCapture(event.pointerId);
          }
        } else if (workspace.tool === 'inspect') {
          const shown = publishedViewOutput(
            controller.acceptedView.workspace,
            controller.committed.value?.outputs,
            surface,
          );
          if (!shown || typeOf(shown.output) !== 'scalar' || !shown.descriptor) {
            return;
          }
          const world = point(event.clientX, event.clientY),
            h = shown.descriptor.lattice.h;
          controller.inspectCell([Math.floor(world.x / h), Math.floor(world.y / h)], surface);
        } else if (
          workspace.tool === 'edit' &&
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
          // The move grip sits on a selected piece's own marker; a press there is still a click on a covered piece.
          const press = hit?.kind === 'move' && markers && view ? markerPress(event) : undefined;
          if (hit && !press?.climb?.covered) {
            beginSpatialDrag(event, spatialPlan, hit, css);
            return;
          }
          // A selection makes the handle plan exist, so a press that misses every handle still picks a marker.
          if (markers && view) {
            selectMarkerAt(event, press);
          }
        } else if (
          workspace.tool === 'edit' &&
          event.button === 0 &&
          markers &&
          view &&
          !controller.replacementPending.value
        ) {
          selectMarkerAt(event);
        } else if (
          workspace.tool === 'paint' &&
          surfaceView &&
          event.button === 0 &&
          !event.altKey &&
          !event.ctrlKey &&
          !event.metaKey &&
          !event.shiftKey
        ) {
          const world = point(event.clientX, event.clientY);
          if (controller.beginPaint(world)) {
            gesture.current = { kind: 'paint', pointer: event.pointerId, latest: world };
            if (event.isTrusted) {
              event.currentTarget.setPointerCapture(event.pointerId);
            }
          }
        }
      }}
      onPointerLeave={() => {
        paintCursor.value = null;
        ghost.value = null;
        touchCursor.value = null;
      }}
      onPointerMove={(event) => {
        if (paintTarget && view) {
          paintCursor.value = logicalPoint(event.clientX, event.clientY);
        }
        if (touchReady) {
          const bounds = event.currentTarget.getBoundingClientRect();
          touchCursor.value =
            event.shiftKey || gesture.current
              ? null
              : { x: event.clientX - bounds.left, y: event.clientY - bounds.top };
        }
        if (controller.placement.value) {
          const bounds = host.current!.getBoundingClientRect();
          ghost.value = { x: event.clientX - bounds.left, y: event.clientY - bounds.top };
        }
        let active = gesture.current;
        if (active?.kind === 'two-finger') {
          const { fingers } = active,
            currentView = controller.presentedScene(surface)?.view ?? surfaceView;
          if (!currentView || !fingers.has(event.pointerId)) {
            return;
          }
          const spread = () => {
            const [a, b] = [...fingers.values()];
            return {
              middle: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
              apart: Math.hypot(a.x - b.x, a.y - b.y),
              angle: Math.atan2(b.y - a.y, b.x - a.x),
            };
          };
          const before = spread();
          fingers.set(event.pointerId, logicalPoint(event.clientX, event.clientY, currentView));
          const after = spread();
          zoomBy(
            before.apart > 0 && after.apart > 0 ? after.apart / before.apart : 1,
            before.middle,
            after.middle,
            currentView,
          );
          controller.changeTilt(({ turn }) => ({ turn: turn + after.angle - before.angle }));
          return;
        }
        if (!active || active.pointer !== event.pointerId) {
          return;
        }
        if (active.kind === 'turn') {
          const css = logicalPoint(event.clientX, event.clientY),
            { x, y } = active.css;
          active.css = css;
          controller.changeTilt(({ turn, pitch }) => ({
            turn: turn - (css.x - x) * turnPerCss,
            pitch: pitch - (css.y - y) * turnPerCss,
          }));
          return;
        }
        if (active.kind === 'record-plate') {
          if (!platePaneUnchanged(active)) {
            cancelPlateGesture(active.target, changedPlatePane);
            gesture.current = undefined;
            event.currentTarget.releasePointerCapture(event.pointerId);
            return;
          }
          const pose = active.scene.view;
          const end = viewCssToWorld(pose, logicalPoint(event.clientX, event.clientY, pose));
          const rectangle = recordPlateRectangle(active.grid, active.start, end);
          platePreview.value = rectangle && recordPlateCorners(active.grid, rectangle);
          return;
        }
        if (active.kind === 'press') {
          const css = logicalPoint(event.clientX, event.clientY),
            { selection } = controller.workspace.value;
          if (Math.hypot(css.x - active.startCss.x, css.y - active.startCss.y) < dragStartCss) {
            return;
          }
          // The plan comes from the accepted scene and the press's new selection, not the presented one, which
          // shows that selection only a pump pass and a render later.
          const accepted = controller.acceptedView,
            commit = accepted.commit,
            targets = active.grab ? [active.grab] : selection,
            plan =
              commit && surfaceView
                ? planSpatialEdit({
                    document: accepted.document,
                    spatial: { poses: commit.poses, update: commit.generation.update, time: commit.time },
                    selection: targets,
                    view: surfaceView,
                  })
                : undefined,
            move = plan?.handles.find(({ kind }) => kind === 'move');
          if (!plan || !move) {
            return;
          }
          gesture.current = undefined;
          beginSpatialDrag(
            { pointerId: active.pointer, isTrusted: event.isTrusted, timeStamp: active.timeStamp },
            plan,
            { kind: 'move', targets, handle: move },
            active.startCss,
            selection,
          );
          // beginSpatialDrag set a new gesture; reading through an alias skips the narrowing to the cleared value.
          const current: typeof gesture = gesture;
          active = current.current;
          if (!active || active.pointer !== event.pointerId) {
            return;
          }
        }
        if (active.kind === 'shift-pan') {
          const css = logicalPoint(event.clientX, event.clientY);
          if (Math.hypot(css.x - active.startCss.x, css.y - active.startCss.y) < dragStartCss) {
            return;
          }
          active = gesture.current = startPan(active.pointer, active.startClient.x, active.startClient.y);
          if (!active) {
            return;
          }
        }
        if (active.kind === 'threshold') {
          const css = logicalPoint(event.clientX, event.clientY);
          active.moved ||= Math.hypot(css.x - active.startCss.x, css.y - active.startCss.y) >= dragStartCss;
          if (active.strength && active.moved) {
            const strength = active.strength;
            const steps = (css.x - active.startCss.x) / (event.shiftKey ? 60 : 6);
            if (surfaceView && steps !== strength.steps) {
              applyAdjustment(
                'strength',
                [strength.id],
                surfaceView,
                { x: steps - strength.steps, y: 0 },
                strength.step,
              );
              strength.steps = steps;
            }
            return;
          }
          if (!active.moved || !active.canPan || controller.workspace.value.tool !== 'pan') {
            return;
          }
          active = gesture.current = startPan(active.pointer, active.startClient.x, active.startClient.y);
          if (!active) {
            return;
          }
        }
        if (active.kind === 'paint') {
          active.latest = point(event.clientX, event.clientY);
          controller.movePaint(active.latest);
          return;
        }
        if (active.kind === 'prop') {
          const css = logicalPoint(event.clientX, event.clientY, active.view);
          propPreview.value = movedProp(active, css);
          return;
        }
        if (active.kind === 'spatial') {
          const css = logicalPoint(event.clientX, event.clientY, active.view);
          active.samples.push({ time: event.timeStamp, world: viewCssToWorld(active.view, css) });
          updateSpatialProgress(active, css);
          void pumpSpatialGesture(active);
          return;
        }
        if (active.kind === 'slingshot') {
          const world = point(event.clientX, event.clientY);
          active.pullWorld = { x: world.x - active.centerWorld.x, y: world.y - active.centerWorld.y };
          pull.value = { ...pull.value!, pointer: world };
          return;
        }
        if (active.kind !== 'pan') {
          return;
        }
        const css = logicalPoint(event.clientX, event.clientY, active.view);
        if (active.click && Math.hypot(css.x - active.css.x, css.y - active.css.y) < dragStartCss) {
          return;
        }
        active.click = undefined;
        active.css = css;
        if (active.stir) {
          const world = point(event.clientX, event.clientY),
            seconds = (event.timeStamp - active.stir.time) / 1000;
          if (seconds > 0) {
            controller.stir(surface, [world.x, world.y], {
              x: (world.x - active.stir.world.x) / seconds,
              y: (world.y - active.stir.world.y) / seconds,
            });
            active.stir = { world, time: event.timeStamp };
          }
          return;
        }
        const workspace = controller.workspace.value;
        const world = viewCssToWorld(active.view, css);
        controller.setWorkspace({
          ...workspace,
          camera: {
            ...workspace.camera,
            x: clampViewCenter(active.view.camera.x + active.x - world.x),
            y: clampViewCenter(active.view.camera.y + active.y - world.y),
          },
        });
      }}
      onPointerUp={(event) => {
        const active = gesture.current;
        if (endTwoFinger(event.pointerId)) {
          return;
        }
        if (!active || active.pointer !== event.pointerId) {
          return;
        }
        if (active.kind !== 'spatial') {
          gesture.current = undefined;
        }
        if (active.kind === 'record-plate') {
          platePreview.value = undefined;
          if (surfaceReady.value && platePaneUnchanged(active)) {
            const pose = active.scene.view;
            const end = viewCssToWorld(pose, logicalPoint(event.clientX, event.clientY, pose));
            void controller.recordPlate(
              active.target,
              active.scene,
              recordPlateRectangle(active.grid, active.start, end),
            );
          } else {
            cancelPlateGesture(active.target, changedPlatePane);
          }
        } else if (active.kind === 'paint') {
          void controller.endPaint(point(event.clientX, event.clientY));
        } else if (active.kind === 'prop') {
          propPreview.value = null;
          const next = movedProp(active, logicalPoint(event.clientX, event.clientY, active.view));
          if (
            next &&
            !replacementPending &&
            controller.document.value.props?.some(({ id }) => id === next.id)
          ) {
            const { x, y } = next.frame;
            void controller.edit([{ kind: 'patch-decor-prop', propId: next.id, patch: { frame: { x, y } } }]);
          } else if (!next) {
            controller.selectProp(active.prop.id);
          }
        } else if (active.kind === 'threshold') {
          if (active.strength && active.moved) {
            endAdjustment();
            return;
          }
          const current = activeView(controller.workspace.value, surface);
          const quantity = current && viewThresholdQuantity(current);
          const css = logicalPoint(event.clientX, event.clientY);
          if (
            !active.moved &&
            Math.hypot(css.x - active.startCss.x, css.y - active.startCss.y) < dragStartCss &&
            current === active.view &&
            quantity &&
            !replacementPending
          ) {
            const world = point(event.clientX, event.clientY);
            const read = ++altRead.current;
            void controller.readValueAt(surface, [world.x, world.y], 'threshold').then((value) => {
              if (
                value !== null &&
                read === altRead.current &&
                current === activeView(controller.workspace.value, surface)
              ) {
                controller.handle({ kind: 'scalar-threshold', views: [surface], quantity, threshold: value });
              }
            });
          }
        } else if (active.kind === 'shift-pan') {
          const css = logicalPoint(event.clientX, event.clientY);
          if (
            active.marker &&
            Math.hypot(css.x - active.startCss.x, css.y - active.startCss.y) < dragStartCss
          ) {
            controller.selectObject(active.marker, { extend: true });
          }
        } else if (active.kind === 'press') {
          const clicked = active.climb ?? active.grab,
            world = point(event.clientX, event.clientY);
          if (valley && controller.dropByClick(surface, [world.x, world.y])) {
            // Lightning strikes a mountain and the house too.
          } else if (clicked) {
            controller.selectObject(clicked);
            setOffQuake(clicked);
          }
        } else if (active.kind === 'pan' && active.click) {
          const world = viewCssToWorld(active.view, active.css);
          if (
            (city || valley || glass || drop || wine || building || plates || harbour || train) &&
            controller.dropByClick(surface, [world.x, world.y])
          ) {
            // A click among the buildings sets off a charge, one in the valley a strike, one on glass a blow, one on a wine glass a tap, one on a fault a jolt, one into the fog a pulse, one on the glass drop is what comes next.
            clickDropped.current = true;
          } else if (active.click.id) {
            controller.selectObject(active.click.id);
          } else {
            controller.clearSelection();
            clickDropped.current = controller.dropByClick(surface, [world.x, world.y]);
          }
        } else if (active.kind === 'spatial') {
          const css = logicalPoint(event.clientX, event.clientY, active.view);
          active.samples.push({ time: event.timeStamp, world: viewCssToWorld(active.view, css) });
          updateSpatialProgress(active, css);
          closeSpatialGesture(active, false);
          if (active.tool === 'pan' && onMagnetTable(controller.acceptedView.document, active.targets[0])) {
            // Its handle to turn it by shows on what was moved last.
            controller.selectObject(active.targets[0]);
          }
        } else if (active.kind === 'slingshot') {
          if (active.starts === undefined) {
            controller.releaseObjects(
              releaseLaunch(active.targets, slingshotVelocity(active.pullWorld), 'slingshot'),
            );
          } else {
            const { x, y } = active.pullWorld;
            // Ends the hold and starts the lap again, with the new aim if there is one.
            cancelPull(active);
            if (surfaceView && Math.hypot(x, y) * surfaceView.pixelsPerWorld >= dragStartCss) {
              controller.aimStart(active.starts, slingshotVelocity(active.pullWorld));
            }
          }
          pull.value = null;
        }
        if (event.currentTarget.hasPointerCapture(event.pointerId)) {
          event.currentTarget.releasePointerCapture(event.pointerId);
        }
      }}
      onPointerCancel={(event) => {
        const active = gesture.current;
        if (endTwoFinger(event.pointerId)) {
          return;
        }
        if (!active || active.pointer !== event.pointerId) {
          return;
        }
        if (active.kind === 'spatial' && active.closing) {
          return;
        }
        if (active.kind !== 'spatial') {
          gesture.current = undefined;
        }
        if (active.kind === 'record-plate') {
          cancelPlateGesture(active.target);
        } else if (active.kind === 'paint') {
          void controller.finishPaint(false);
        } else if (active.kind === 'threshold' && active.strength && active.moved) {
          endAdjustment();
        } else if (active.kind === 'prop') {
          propPreview.value = null;
        } else if (active.kind === 'spatial') {
          closeSpatialGesture(active, true);
        } else if (active.kind === 'slingshot') {
          cancelPull(active);
        }
        if (event.currentTarget.hasPointerCapture(event.pointerId)) {
          event.currentTarget.releasePointerCapture(event.pointerId);
        }
      }}
      onLostPointerCapture={(event) => {
        const active = gesture.current;
        if (endTwoFinger(event.pointerId)) {
          return;
        }
        if (!active || active.pointer !== event.pointerId || (active.kind === 'spatial' && active.closing)) {
          return;
        }
        if (active.kind !== 'spatial') {
          gesture.current = undefined;
        }
        if (active.kind === 'record-plate') {
          cancelPlateGesture(active.target);
        } else if (active.kind === 'paint') {
          void controller.finishPaint(false);
        } else if (active.kind === 'threshold' && active.strength && active.moved) {
          endAdjustment();
        } else if (active.kind === 'prop') {
          propPreview.value = null;
        } else if (active.kind === 'spatial') {
          closeSpatialGesture(active, true);
        } else if (active.kind === 'slingshot') {
          cancelPull(active);
        }
      }}
    >
      {view && tunnel && tunnelFrame && presented && (
        <WindInstruments
          key={tunnel.id}
          controller={controller}
          grid={tunnel}
          frame={tunnelFrame}
          objects={presentationObjects!.enabled}
          markers={markers ?? []}
          readings={presented.submitted.wind ?? []}
          skin={presented.submitted.wingSkin}
          view={view}
          fieldShown={!!presentedLook && on(layerOf(presentedLook, 'field'))}
          pressure={presentedLook?.frame?.skinView === 'pressure'}
        />
      )}
      {view && !wipe && presented && air && airFrame && (
        <AirInstruments readings={presented.submitted} grid={air} frame={airFrame} view={view} />
      )}
      {view && !wipe && flyby && flybySkin && (
        <FlybyInstrument flyby={flyby} time={presented!.commit.time} aiming={pulled !== null} />
      )}
      {view && !wipe && lens && (
        <SceneReading
          rows={[
            {
              label: 'Light in the middle',
              value: `${lightInSpot(lens).toFixed(lightInSpot(lens) < 10 ? 1 : 0)} × sunlight`,
              color: '#ffe08a',
            },
          ]}
          note='On a spot 2 cm wide. The same light falls on less floor.'
        />
      )}
      {view && !wipe && presented?.submitted.tunnel && <TunnelInstrument {...presented.submitted.tunnel} />}
      {view && !wipe && presented?.submitted.magnet && shownNode?.kind === 'grid' && (
        <MagnetInstrument
          reading={presented.submitted.magnet}
          against={shownNode.grid.inputs.field ? 'push' : 'temperature'}
        />
      )}
      {view && !wipe && screen && presented?.submitted.electrons && (
        <ScreenInstrument detector={screen.detector} {...presented.submitted.electrons} />
      )}
      {view && !wipe && moon && spatial && (
        <SceneReading
          rows={[
            {
              label: 'Biggest piece left',
              value: `${biggestLump(moon.moon, spatial.poses)} of ${moon.moon.length}`,
              color: '#efe6d6',
            },
            {
              label: 'Planet pulls it apart',
              value: `${tideAtStart(moon).toFixed(1)} ×`,
              color: tideAtStart(moon) > 1 ? '#ff9b6b' : '#9df0a8',
            },
          ]}
          note='As hard as the moon holds itself together: above 1 it comes apart.'
        />
      )}
      {view && !wipe && presented?.submitted.chain && <ChainInstrument reading={presented.submitted.chain} />}
      {view && city && presented?.submitted.cityStanding && (
        <CityInstrument
          standing={presented.submitted.cityStanding}
          street={city.grid.params.street}
          ground={city.grid.params.ground}
          shown={presentedLook?.frame?.skinView}
        />
      )}
      {view && presented?.submitted.buildingStanding && (
        <BuildingInstrument
          {...presented.submitted.buildingStanding}
          shown={presentedLook?.frame?.skinView}
        />
      )}
      {view && bridge && presented?.submitted.bridgeCrossing && (
        <BridgeInstrument
          key={bridge.id}
          controller={controller}
          grid={bridge}
          crossing={presented.submitted.bridgeCrossing}
          hand={currentTool === 'pan'}
          shown={presentedLook?.frame?.skinView}
          view={view}
        />
      )}
      {view &&
        shownNode?.kind === 'grid' &&
        shownNode.grid.solver === 'elastic' &&
        presentedLook?.frame?.skinView === 'forces' && <SkinLegend shown='forces' alone />}
      {view &&
        shownNode?.kind === 'grid' &&
        shownNode.grid.solver === 'gas-dynamics' &&
        presentedLook?.frame?.skinView === 'pressure' && <SkinLegend shown='pressure' alone />}
      {view &&
        shownNode?.kind === 'grid' &&
        (shownNode.grid.solver === 'glass' || shownNode.grid.solver === 'drop') &&
        presentedLook?.frame?.skinView && <SkinLegend shown={presentedLook.frame.skinView} alone />}
      {view && circuit && presented?.submitted.heatPump && (
        <HeatPumpInstrument
          key={circuit.id}
          controller={controller}
          grid={circuit}
          state={presented.submitted.heatPump}
          pressure={presentedLook?.frame?.skinView === 'pressure'}
          hand={currentTool === 'pan'}
          view={view}
        />
      )}
      {view && towers && presented?.submitted.towers && (
        <TowerInstrument
          key={towers.id}
          controller={controller}
          grid={towers}
          reading={presented.submitted.towers}
          hand={currentTool === 'pan'}
          shown={presentedLook?.frame?.skinView}
          view={view}
        />
      )}
      {view && strings && presented?.submitted.strings && (
        <StringsInstrument
          key={strings.id}
          controller={controller}
          grid={strings}
          reading={presented.submitted.strings}
          hand={currentTool === 'pan'}
          view={view}
        />
      )}
      {view && tornado && presented?.submitted.tornado && (
        <TornadoInstrument
          key={tornado.id}
          controller={controller}
          grid={tornado}
          reading={presented.submitted.tornado}
          surface={surface}
          hand={currentTool === 'pan'}
          view={view}
        />
      )}
      {view && reactor && presented?.submitted.reactor && (
        <ReactorInstrument
          key={reactor.id}
          controller={controller}
          grid={reactor}
          live={presented.submitted.reactor}
          hand={currentTool === 'pan' && !shownView.look.layers.length}
          view={view}
        />
      )}
      {view && tree && presented?.submitted.tree && (
        <TreeInstrument
          key={tree.id}
          controller={controller}
          grid={tree}
          reading={presented.submitted.tree}
          hand={currentTool === 'pan'}
          shown={presentedLook?.frame?.skinView}
          view={view}
        />
      )}
      {view && harbour && presented?.submitted.harbour && (
        <HarbourInstrument
          key={harbour.id}
          controller={controller}
          grid={harbour}
          reading={presented.submitted.harbour}
          hand={currentTool === 'pan'}
          view={view}
        />
      )}
      {view &&
        rain &&
        presented?.submitted.rain &&
        (presented.submitted.rain.storm ? (
          <StormInstrument
            key={rain.id}
            controller={controller}
            grid={rain}
            reading={presented.submitted.rain.storm}
            close={presented.submitted.rain.close}
            inside={presented.submitted.rain.inside}
            hand={currentTool === 'pan'}
            view={view}
          />
        ) : (
          <RainInstrument
            frame={rain.frame}
            params={rain.grid.params}
            view={view}
            {...presented.submitted.rain}
          />
        ))}
      {view && wine && presented?.submitted.wine && (
        <WineInstrument grid={wine} reading={presented.submitted.wine} view={view} />
      )}
      {view && solarWind && presented?.submitted.solarWind && (
        <SolarWindInstrument
          key={solarWind.id}
          controller={controller}
          grid={solarWind}
          reading={presented.submitted.solarWind}
          hand={currentTool === 'pan'}
          shown={presentedLook?.frame?.skinView}
          view={view}
        />
      )}
      {view && presented?.submitted.fault && (
        <FaultInstrument reading={presented.submitted.fault} shown={presentedLook?.frame?.skinView} />
      )}
      {view && machines && presented?.submitted.machineRoom && (
        <MachineRoomInstrument
          controller={controller}
          grid={machines}
          reading={presented.submitted.machineRoom}
          shown={presentedLook?.frame?.skinView}
          view={view}
        />
      )}
      {view && drop && presented?.submitted.drop && <DropInstrument reading={presented.submitted.drop} />}
      {view && train && presented?.submitted.steam && (
        <SteamInstrument
          key={train.id}
          controller={controller}
          grid={train}
          state={presented.submitted.steam}
          shown={presentedLook?.frame?.skinView}
          view={view}
        />
      )}
      {view && plastic && presented?.submitted.plastic && (
        <PlasticInstrument
          key={plastic.id}
          controller={controller}
          grid={plastic}
          reading={presented.submitted.plastic}
          hand={currentTool === 'pan'}
          alone={presentedLook?.frame?.skinView === 'stripes'}
          view={view}
        />
      )}
      {view && avalanche && presented?.submitted.avalanche && (
        <AvalancheInstrument
          key={avalanche.id}
          controller={controller}
          grid={avalanche}
          reading={presented.submitted.avalanche}
          hand={currentTool === 'pan'}
          view={view}
        />
      )}
      {view && cloudChamber && presented?.submitted.cloudChamber && (
        <CloudChamberInstrument
          key={cloudChamber.id}
          controller={controller}
          grid={cloudChamber}
          reading={presented.submitted.cloudChamber}
          hand={currentTool === 'pan'}
          view={view}
        />
      )}
      {view && tokamak && presented?.submitted.tokamak && (
        <TokamakInstrument
          key={tokamak.id}
          controller={controller}
          grid={tokamak}
          moment={presented.submitted.tokamak}
          hand={currentTool === 'pan'}
          view={view}
        />
      )}
      {view && stirling && presented?.submitted.stirling && (
        <StirlingInstrument
          key={stirling.id}
          controller={controller}
          grid={stirling}
          reading={presented.submitted.stirling}
          hand={currentTool === 'pan'}
          view={view}
        />
      )}
      {view && motor && presented?.submitted.motor && (
        <MotorInstrument
          key={motor.id}
          controller={controller}
          grid={motor}
          reading={presented.submitted.motor}
          hand={currentTool === 'pan'}
          view={view}
        />
      )}
      {view && sand && presented?.submitted.sand && (
        <SandInstrument
          key={sand.id}
          controller={controller}
          grid={sand}
          reading={presented.submitted.sand}
          shown={presentedLook?.frame?.skinView}
          hand={currentTool === 'pan'}
          view={view}
        />
      )}
      {view && ship && presented?.submitted.ship && (
        <ShipInstrument
          key={ship.id}
          controller={controller}
          grid={ship}
          reading={presented.submitted.ship}
          shown={presentedLook?.frame?.skinView}
          hand={currentTool === 'pan'}
          view={view}
        />
      )}
      {view && microphone && heardAt && showSkins && (
        <SceneMicrophone
          at={heardAt}
          size={microphone.frame.size}
          label={microphoneLabel(root, heardAt)}
          indoors={(presented?.submitted.hearing?.room?.room ?? 0) > 0.5}
          view={view}
        />
      )}
      {view && city && presented?.submitted.cityBall && currentTool === 'pan' && (
        <CityGrip
          key={`${city.id}:${presented.submitted.cityBall.stone}`}
          controller={controller}
          grid={city}
          ball={presented.submitted.cityBall}
          view={view}
        />
      )}
      {view && bowl && presented?.submitted.crankTurns !== undefined && (
        <VesselInstrument
          key={bowl.id}
          controller={controller}
          grid={bowl}
          turns={presented.submitted.crankTurns}
          grip={currentTool === 'pan'}
          view={view}
        />
      )}
      {view && shownNode?.kind === 'grid' && presented?.submitted.flume && (
        <FlumeInstrument grid={shownNode} reading={presented.submitted.flume} view={view} />
      )}
      {view && shownRoom && showSkins && presented?.submitted.room?.unit && (
        <RoomUnit view={view} air={shownRoom} unit={presented.submitted.room.unit} />
      )}
      {view && cylinder && presented?.submitted.piston && (
        <PistonInstrument
          key={cylinder.id}
          controller={controller}
          grid={cylinder}
          piston={presented.submitted.piston}
          hand={currentTool === 'pan'}
          view={view}
        />
      )}
      {view && presented?.submitted.lanes && <LaneWatches lanes={presented.submitted.lanes} view={view} />}
      {surfaceView && (
        <SampleValueOverlay
          {...overlayRaster(surfaceView.raster)}
          labels={controller.valueLabels.value.get(surface) ?? noLabels}
          unit={controller.outputUnits(presented && activeView(presented.workspace, surface)?.subject)}
        />
      )}
      {view && shownNode?.kind === 'grid' && showSkins && presented?.submitted.house && (
        <HouseFlows
          document={controller.document.value}
          view={view}
          flows={presented.submitted.house.flows}
        />
      )}
      {view && !wipe && shownNode?.kind === 'grid' && shownNode.appearance === 'house' && (
        <HouseOpenings
          document={controller.document.value}
          view={view}
          steaming={(setting) => !!shownNode.grid.params[setting]}
          onSwitch={(id, enabled) => void controller.edit([{ kind: 'set-enabled', targets: [id], enabled }])}
          onSteam={(parameter, on) =>
            void controller.edit([
              { kind: 'patch-grid-parameter', target: shownNode.id, parameter, value: +on },
            ])
          }
        />
      )}
      {view && !view.camera.tilt?.cloud && (
        <ProbeGeometryOverlay
          controller={controller}
          surface={surface}
          labelOf={labelProbeOutput}
          lineStart={lineStart.value}
          loopDraft={loopDraft.value?.view === surface ? loopDraft.value.vertices : undefined}
          view={probeView!}
          dyeGrids={markers?.flatMap(({ heaterRoom, id }) => (heaterRoom ? [id] : []))}
          seismographGrids={markers?.flatMap(({ quake, id }) => (quake ? [id] : []))}
          radioSignal={radioSignal}
          seat={presented?.submitted.room}
          overview={overview}
          wipe={wipe}
        />
      )}
      <CursorReadout
        controller={controller}
        surface={surface}
        host={host}
        view={probeView}
        quiet={pulled !== null || !!lens}
        labelOf={labelProbeOutput}
        wipe={wipe}
      />
      {(orbitPaths || trails?.length) && view && (
        <ObjectPathOverlay
          paths={orbitPaths}
          trails={trails}
          view={view}
          look={trailLayer}
          time={spatial && spatial.time}
        />
      )}
      {view && (markers || (props?.length && (showSkins || editProps)) || callouts.length) ? (
        <ScenePresentationOverlay
          {...overlayRaster(view.raster)}
          markers={markers ?? []}
          badges={badges || currentTool === 'edit'}
          decor={{
            props: (showSkins || editProps ? (props ?? []) : []).map((prop) => {
              const preview = propPreview.value;
              return preview?.id === prop.id
                ? { ...prop, frame: { ...prop.frame, x: preview.frame.x, y: preview.frame.y } }
                : prop;
            }),
            view,
            poolDepth: presentedLook && layerOf(presentedLook, 'caustics')?.depth,
            skins: showSkins,
            handles: editProps,
            selected: editProps ? (controller.selectedProp.value ?? undefined) : undefined,
            callouts,
          }}
        />
      ) : null}
      {!replacementPending && surfaceView && (spatialPlan || aim) && (
        <SpatialEditOverlay plan={spatialPlan} view={surfaceView} aim={aim} />
      )}
      {view && presented && shownNode?.kind === 'grid' && !!shownNode.grid.params.unit && (
        <HouseUnitFlow view={view} fan={shownNode.grid.params.fan} time={presented.commit.time} />
      )}
      {currentTool === 'pan' && surfaceView && (
        <GrabOverlay
          host={host}
          view={surfaceView}
          selected={[...workspace.selection, controller.selectedProp.value ?? []].flat()}
          ringOf={(id) => stageGrab({ x: 0, y: 0 }, id, { ...grabRules, fixed: [] })?.ring}
          grab={(client) => {
            const held = heldGrab();
            return held === undefined && gesture.current
              ? undefined
              : stageGrab(logicalPoint(client.x, client.y), held);
          }}
          held={() => heldGrab() !== undefined}
        />
      )}
      {paintTarget && view && paintBounds && (
        <svg
          class='explorer-paint-overlay'
          style={{ position: 'absolute', inset: 0, pointerEvents: 'none', width: '100%', height: '100%' }}
          viewBox={`0 0 ${view.raster.cssWidth} ${view.raster.cssHeight}`}
          aria-label={`Paint target: ${paintTarget.name}`}
        >
          <polygon
            points={paintBounds.map(({ x, y }) => `${x},${y}`).join(' ')}
            fill='none'
            stroke='#d6f1ff'
            stroke-dasharray='5 4'
          />
          {paintCursor.value && paintRadius !== undefined && (
            <circle
              cx={paintCursor.value.x}
              cy={paintCursor.value.y}
              r={paintRadius}
              fill='none'
              stroke='#fff'
            />
          )}
        </svg>
      )}
      {touchReady && touchCursor.value && (
        <span
          class='explorer-touch-ring'
          aria-hidden='true'
          style={{ left: `${touchCursor.value.x}px`, top: `${touchCursor.value.y}px` }}
        />
      )}
      {editObject && editMarker && view && (
        <div
          key={`${editObject.id}:${explicitEdit?.count ?? 0}`}
          ref={editAnchor}
          class='explorer-object-edit-anchor'
          data-wipe={wipe ? true : undefined}
          inert={editClipped || undefined}
          style={{
            display: editClipped ? 'none' : undefined,
            ...(wipe
              ? {
                  '--wipe-anchor-min': `${wipe.minX - 13}px`,
                  '--wipe-anchor-x': `${editMarker.x}px`,
                  '--wipe-anchor-max': `${wipe.maxX}px`,
                }
              : { left: `${(100 * editMarker.x) / view.raster.cssWidth}%` }),
            top: `${(100 * editMarker.y) / view.raster.cssHeight}%`,
          }}
          onPointerDown={(event) => event.stopPropagation()}
          onDblClick={(event) => event.stopPropagation()}
          onWheel={(event) => {
            // The open popover scrolls; its button lets the wheel zoom like the rest of the stage.
            if (event.target instanceof Element && event.target.closest('[popover]')) {
              event.stopPropagation();
            }
          }}
        >
          <ContextPopover
            label={`Edit ${editObject.name}`}
            tool={currentTool}
            openInitially={openEditor}
            anchor='✎'
          >
            <SourceName
              key={editObject.id}
              value={editObject.name}
              onRename={(name) => {
                return controller.edit([{ kind: 'rename-object', target: editObject.id, name }]);
              }}
            />
            <button
              type='button'
              onClick={(event) => {
                event.currentTarget.closest<HTMLElement>('[popover]')?.hidePopover();
                onOpenObjects();
              }}
            >
              Open in Objects
            </button>
          </ContextPopover>
        </div>
      )}
      {plateArmed && platePreview.value && surfaceView && (
        <svg
          class='record-plate-preview'
          aria-hidden='true'
          viewBox={`0 0 ${surfaceView.raster.cssWidth} ${surfaceView.raster.cssHeight}`}
        >
          <polygon
            points={platePreview.value
              .map((world) => {
                const css = viewWorldToCss(surfaceView, world);
                return `${css.x},${css.y}`;
              })
              .join(' ')}
          />
        </svg>
      )}
      {controller.placement.value && ghost.value && (
        <div
          class='explorer-placement-ghost'
          data-type={typeof propPlacement === 'string' ? propPlacement : propPlacement?.prop}
          style={{ left: `${ghost.value.x}px`, top: `${ghost.value.y}px` }}
        >
          {placementName}
        </div>
      )}
      {tag}
    </div>
  );
}

function movedProp(
  { prop, start, view }: { prop: DecorProp; start: ViewPoint; view: ViewTransform },
  pointer: ViewPoint,
): DecorProp | null {
  if (Math.hypot(pointer.x - start.x, pointer.y - start.y) < dragStartCss) {
    return null;
  }
  const level = levelView(view, start),
    from = viewCssToWorld(level, start),
    to = viewCssToWorld(level, pointer);
  return {
    ...prop,
    frame: { ...prop.frame, x: prop.frame.x + to.x - from.x, y: prop.frame.y + to.y - from.y },
  };
}
