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
import { loopVerticesValid, maxLoopVertices, type LoopProbe } from '../model/loop-probe';
import { typeOf } from '../model/quantity';
import type { ProbePoint } from '../model/scalar-probes';
import { decorKinds, type DecorProp } from '../model/scene-presentation';
import {
  clampViewCenter,
  createViewTransform,
  viewCssToWorld,
  viewWorldToCss,
  viewZoomRange,
  type ViewPoint,
  type ViewTransform,
} from '../model/view-transform';
import { ContextPopover } from './context-popover';
import { CursorReadout } from './cursor-readout';
import { radioStrengthOutputs } from './emitter-skin';
import { ExplorerPanelContext, floatingPanelOcclusion } from './explorer-shell';
import { publishedViewOutput } from './field-probe-plan';
import { smokeRake } from './hatchback-skin';
import { IsingInstruments, isingInstrumentGrid } from './ising-instruments';
import { acceptedLensFocus } from './lens-focus-plan';
import type { MainController, PresentedFieldScene } from './main-controller';
import { quantityLabel } from './main-controls';
import { numberStep } from './number-step';
import { ObjectPathOverlay } from './object-path-overlay';
import { observeViewRaster } from './observe-view-raster';
import { planOrbitPaths } from './orbit-path-plan';
import { outputChoices } from './output-choices';
import { paintBrushRadius } from './paint-stroke';
import { ProbeGeometryOverlay } from './probe-geometry-overlay';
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
import { SampleValueOverlay, type SampleValueLabel } from './sample-value-overlay';
import { planSceneCallouts, scenePresentationObjects } from './scene-callout-plan';
import { hitDecorProp } from './scene-decor-paint';
import { ScenePresentationOverlay } from './scene-presentation-overlay';
import { acceptedLineProfile } from './sod-front-plan';
import { climbSelection, hitSourceMarker, planSourceMarkers } from './source-marker-plan';
import { SourceName } from './source-name';
import { addTypes } from './sources';
import { spatialIntent, updateSpatialProgress, type SpatialCanvasGesture } from './spatial-canvas-gesture';
import { materializeSpatialDrag } from './spatial-drag-plan';
import { SpatialEditOverlay } from './spatial-edit-overlay';
import {
  hitSpatialEditHandle,
  planSpatialEdit,
  type SpatialEditHandleHit,
  type SpatialEditPlan,
  type SpatialEditPlanRequest,
  type SpatialEditTarget,
} from './spatial-edit-plan';

/** A press on an unselected object becomes a drag after this much pointer travel, else it stays a click. */
const dragStartCss = 4;
const noLabels: readonly SampleValueLabel[] = [];
type StrengthTarget = Readonly<{ id: string; kind: 'field' | 'group'; gain: number }>;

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
  onIntent,
  objects,
  primary,
  overview,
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
  onIntent: () => void;
  objects: readonly FieldObjectDefinition[];
  primary: boolean;
  overview: HTMLElement | null;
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
  const panel = useContext(ExplorerPanelContext);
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
      }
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
        strength?: { target: StrengthTarget; last: number };
      }
    | SpatialCanvasGesture
    | { kind: 'press'; pointer: number; startCss: ViewPoint; timeStamp: number; climb?: string }
    | {
        kind: 'slingshot';
        pointer: number;
        targets: readonly SpatialEditTarget[];
        centerWorld: ViewPoint;
        pullWorld: ViewPoint;
      }
    | undefined
  >(undefined);
  const propPreview = useSignal<DecorProp | null>(null);
  const strengthWheel = useRef<
    | {
        target: StrengthTarget;
        gain: number;
        timer?: ReturnType<typeof setTimeout>;
      }
    | undefined
  >(undefined);
  /** The slingshot being pulled, as world points: drawn with its aim line until let go. */
  const pull = useSignal<{
    center: ViewPoint;
    pointer: ViewPoint;
    targets: readonly SpatialEditTarget[];
  } | null>(null);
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
  const spatial = presented && {
    poses: presented.commit.poses,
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
        )
      : undefined;
  const isingGrid = isingInstrumentGrid(presentationObjects?.enabled.get(shownView.subject.object));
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
  const profile =
    presented?.document.callouts?.some(({ anchor }) => anchor.kind === 'sod-front') &&
    !replacementPending &&
    presented
      ? acceptedLineProfile(
          {
            submitted: presented.submitted,
            workspace: presented.workspace,
            outputs: presented.commit.outputs,
            time: presented.commit.time,
          },
          controller.lineReading.value,
          workspace,
        )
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
  const callouts =
    presentationObjects && presented && spatial && markers
      ? planSceneCallouts(
          presented.document,
          spatial,
          presented.view,
          presentationObjects,
          profile,
          focus,
          replacementPending ? undefined : presented.submitted.beachDepths,
        )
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
  const trails = on(trailLayer) ? presented?.commit.trails : undefined;
  const orbitPaths =
    presented && spatial && presentedLook?.frame?.orbitPaths
      ? planOrbitPaths({
          document: presented.document,
          spatial,
        })
      : undefined;
  const displayedSpatialRequest =
    presented && currentTool === 'edit'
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
  const spatialPlan =
    displayedSpatialRequest && currentTool === 'edit' && surfaceView
      ? planSpatialEdit({ ...displayedSpatialRequest, view: surfaceView })
      : undefined;
  const pulled = pull.value;
  const aim = useMemo(() => {
    if (!pulled || !presented || !spatial || !surfaceView) {
      return undefined;
    }
    const launch = releaseLaunch(
      pulled.targets,
      slingshotVelocity({ x: pulled.pointer.x - pulled.center.x, y: pulled.pointer.y - pulled.center.y }),
      'slingshot',
    );
    const paths = planAimPaths(presented.document, spatial, presented.document.root.id, launch);
    return {
      from: viewWorldToCss(surfaceView, pulled.center),
      to: viewWorldToCss(surfaceView, pulled.pointer),
      paths: [...paths.values()].map((path) => path.map((world) => viewWorldToCss(surfaceView, world))),
    };
    // The ghost restarts from each accepted commit: the rest of the scene keeps moving while the pull is held.
  }, [pulled, presented?.commit, surfaceView]);
  const contextKeyFor = (selection: readonly string[]) =>
    JSON.stringify([selection, currentTool, replacementPending, surfaceView?.camera, surfaceView?.raster]);
  const spatialContextKey = contextKeyFor(activeWorkspace.selection);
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
    if (gesture.current?.kind === 'prop') {
      gesture.current = undefined;
      propPreview.value = null;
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
        panel?.current ? floatingPanelOcclusion(panel.current) : undefined,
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
  }, [canvas, controller, panel, surface, surfaceReady]);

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
    if (target.kind === 'field') {
      return { id: target.id, kind: 'field', gain: target.gain };
    }
    if (target.kind === 'group' && target.aggregate?.kind === 'scalar') {
      return { id: target.id, kind: 'group', gain: target.aggregate.gain };
    }
  };
  const setStrength = (target: StrengthTarget, gain: number) => {
    if (Number.isFinite(gain) && !controller.replacementPending.value) {
      onIntent();
      void controller.edit(
        [
          target.kind === 'field'
            ? { kind: 'patch-scalar-values', targets: [target.id], patch: { gain } }
            : { kind: 'patch-scalar-aggregate', target: target.id, patch: { gain } },
        ],
        false,
        `stage-strength:${target.id}`,
      );
    }
  };
  const endStrengthWheel = () => {
    const wheel = strengthWheel.current;
    if (wheel) {
      clearTimeout(wheel.timer);
      strengthWheel.current = undefined;
      controller.endPropertyGesture(wheel);
    }
  };
  useEffect(
    () => () => {
      endStrengthWheel();
      const active = gesture.current;
      if (active?.kind === 'threshold' && active.strength) {
        gesture.current = undefined;
        controller.endPropertyGesture(active);
      }
    },
    [controller, interactionKey],
  );

  // Wheel and trackpad pinch (ctrl plus wheel) zoom about the cursor. Re-assigned every render so the
  // listener below, which must be non-passive to stop the page scrolling, sees the latest view.
  const zoomAtCursor = useRef<(event: WheelEvent) => void>(undefined);
  zoomAtCursor.current = (event) => {
    event.preventDefault();
    if (!surfaceView) {
      return;
    }
    const pixels = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 400 : 1;
    const hit =
      !gesture.current &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.shiftKey &&
      event.deltaY &&
      (event.target === host.current || event.target === canvas)
        ? strengthTarget(event.clientX, event.clientY)
        : undefined;
    if (hit) {
      let wheel = strengthWheel.current;
      if (!wheel || wheel.target.id !== hit.id) {
        endStrengthWheel();
        wheel = { target: hit, gain: hit.gain };
        strengthWheel.current = wheel;
        controller.beginPropertyGesture(`stage-strength:${hit.id}`, 'Strength', wheel);
      }
      clearTimeout(wheel.timer);
      wheel.gain -= ((event.deltaY * pixels) / 60) * numberStep({}, wheel.target.gain).step;
      setStrength(wheel.target, wheel.gain);
      wheel.timer = setTimeout(endStrengthWheel, 160);
      return;
    }
    endStrengthWheel();
    controller.finishGlideForCameraInput();
    const currentView = controller.presentedScene(surface)?.view;
    if (!currentView) {
      return;
    }
    const workspace = controller.workspace.value,
      camera = workspace.camera,
      zoom = Math.max(
        viewZoomRange.min,
        Math.min(viewZoomRange.max, camera.zoom * Math.exp(-event.deltaY * pixels * 0.0015)),
      );
    const css = logicalPoint(event.clientX, event.clientY),
      under = viewCssToWorld(createViewTransform(camera, currentView.raster), css),
      after = viewCssToWorld(createViewTransform({ ...camera, zoom }, currentView.raster), css);
    controller.setWorkspace({
      ...workspace,
      camera: {
        x: clampViewCenter(camera.x + under.x - after.x),
        y: clampViewCenter(camera.y + under.y - after.y),
        zoom,
      },
    });
  };
  useEffect(() => {
    const element = host.current!,
      onWheel = (event: WheelEvent) => zoomAtCursor.current!(event);
    element.addEventListener('wheel', onWheel, { passive: false });
    return () => element.removeEventListener('wheel', onWheel);
  }, []);
  /** Starts a canvas drag on `plan`'s targets from the handle `hit`, pressed at `css`. */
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
    const centerWorld = viewCssToWorld(surfaceView!, centerCss),
      pointerWorld = viewCssToWorld(surfaceView!, css),
      initialAngle = Math.atan2(pointerWorld.y - centerWorld.y, pointerWorld.x - centerWorld.x),
      primary = plan.targets[0],
      targetSize = primary.authoredFrame.size;
    onIntent();
    if (hit.kind === 'move' && slingshotTargets(plan.targets)) {
      // Pulling back launches rather than moves: no edit, so no Undo step.
      controller.holdObjects(heldTargets(plan.targets));
      gesture.current = {
        kind: 'slingshot',
        pointer: press.pointerId,
        targets: plan.targets,
        centerWorld,
        pullWorld: { x: 0, y: 0 },
      };
      pull.value = { center: centerWorld, pointer: centerWorld, targets: plan.targets };
      if (press.isTrusted) {
        host.current!.setPointerCapture(press.pointerId);
      }
      return;
    }
    controller.beginPropertyGesture(
      'canvas-spatial-transform',
      hit.kind === 'velocity' ? 'Velocity' : 'Move',
      spatialGestureOwner,
    );
    const velocity = compositionTransformVector(
      primary.parentWorldFrame,
      primary.authored.initialVelocity.x,
      primary.authored.initialVelocity.y,
    );
    const active: SpatialCanvasGesture = {
      kind: 'spatial',
      pointer: press.pointerId,
      targets: plan.targets.map(({ id }) => id),
      handle: hit.kind,
      contextKey: contextKeyFor(selection),
      view: surfaceView!,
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
    if (hit.kind === 'move' || hit.kind === 'velocity') {
      controller.holdObjects(heldTargets(plan.targets));
    }
    gesture.current = active;
    spatialGestureOwner.current = active;
    if (press.isTrusted) {
      host.current!.setPointerCapture(press.pointerId);
    }
  };
  const finishSpatialGesture = (active: SpatialCanvasGesture) => {
    if (gesture.current === active) {
      gesture.current = undefined;
    }
    if (active.handle === 'move' || active.handle === 'velocity') {
      // A finished move throws or stops each target by its Release setting; the arrow already set its velocity.
      controller.releaseObjects(
        active.handle === 'move' && !active.cancelled
          ? releaseLaunch(active.release, throwVelocity(active.samples, controller.speed), 'throw')
          : {},
      );
    }
    if (spatialGestureOwner.current === active) {
      spatialGestureOwner.current = undefined;
      controller.endPropertyGesture(spatialGestureOwner);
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
          commit = accepted.commit;
        if (!commit || controller.workspace.value.tool !== 'edit' || controller.replacementPending.value) {
          active.cancelled = true;
          break;
        }
        const request: SpatialEditPlanRequest = {
          document: accepted.document,
          spatial: { poses: commit.poses, update: commit.generation.update, time: commit.time },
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
    const panView = createViewTransform(controller.workspace.value.camera, currentView.raster);
    const world = viewCssToWorld(panView, logicalPoint(clientX, clientY, currentView));
    return { kind: 'pan' as const, pointer, x: world.x, y: world.y, view: panView };
  };

  return (
    <div
      class={
        controller.placement.value || plateArmed ? 'explorer-stage explorer-stage-placing' : 'explorer-stage'
      }
      ref={host}
      aria-label={touchReady ? `${label}. Press Enter to drop at the pane center.` : label}
      aria-keyshortcuts={touchReady ? 'Enter' : undefined}
      tabIndex={touchReady ? 0 : undefined}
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
            onIntent();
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
        const id = hitSourceMarker(markers, view, logicalPoint(event.clientX, event.clientY));
        if (id) {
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
      onPointerDown={(event) => {
        if (gesture.current || !surfaceView) {
          return;
        }
        endStrengthWheel();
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
            onIntent();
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
        const workspace = controller.workspace.value;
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
            strength: strength && { target: strength, last: strength.gain },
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
            onIntent();
            controller.handle({
              kind: 'look-settings',
              views: [surface],
              changes: { layers: { ribbons: { start: 'point', point: placed } } },
            });
            lineStart.value = null;
          } else if (!lineStart.value) {
            lineStart.value = placed;
          } else {
            onIntent();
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
          const world = point(event.clientX, event.clientY);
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
          gesture.current = startPan(event.pointerId, event.clientX, event.clientY);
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
          onIntent();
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
        if (!active || active.pointer !== event.pointerId) {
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
            plan =
              commit && surfaceView
                ? planSpatialEdit({
                    document: accepted.document,
                    spatial: { poses: commit.poses, update: commit.generation.update, time: commit.time },
                    selection,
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
            { kind: 'move', targets: selection, handle: move },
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
          const wasMoved = active.moved;
          active.moved ||= Math.hypot(css.x - active.startCss.x, css.y - active.startCss.y) >= dragStartCss;
          if (active.strength && active.moved) {
            const { target } = active.strength;
            if (!wasMoved) {
              controller.beginPropertyGesture(`stage-strength:${target.id}`, 'Strength', active);
            }
            const gain =
              target.gain +
              ((css.x - active.startCss.x) / (event.shiftKey ? 60 : 6)) * numberStep({}, target.gain).step;
            if (gain !== active.strength.last) {
              active.strength.last = gain;
              setStrength(target, gain);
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
        const workspace = controller.workspace.value;
        const world = viewCssToWorld(active.view, logicalPoint(event.clientX, event.clientY, active.view));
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
          if (next && editProps && controller.document.value.props?.some(({ id }) => id === next.id)) {
            onIntent();
            const { x, y } = next.frame;
            void controller.edit([{ kind: 'patch-decor-prop', propId: next.id, patch: { frame: { x, y } } }]);
          }
        } else if (active.kind === 'threshold') {
          if (active.strength && active.moved) {
            controller.endPropertyGesture(active);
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
                onIntent();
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
          if (active.climb) {
            controller.selectObject(active.climb);
          }
        } else if (active.kind === 'spatial') {
          const css = logicalPoint(event.clientX, event.clientY, active.view);
          active.samples.push({ time: event.timeStamp, world: viewCssToWorld(active.view, css) });
          updateSpatialProgress(active, css);
          closeSpatialGesture(active, false);
        } else if (active.kind === 'slingshot') {
          controller.releaseObjects(
            releaseLaunch(active.targets, slingshotVelocity(active.pullWorld), 'slingshot'),
          );
          pull.value = null;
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
        if (active.kind === 'record-plate') {
          cancelPlateGesture(active.target);
        } else if (active.kind === 'paint') {
          void controller.finishPaint(false);
        } else if (active.kind === 'threshold' && active.strength && active.moved) {
          controller.endPropertyGesture(active);
        } else if (active.kind === 'prop') {
          propPreview.value = null;
        } else if (active.kind === 'spatial') {
          closeSpatialGesture(active, true);
        } else if (active.kind === 'slingshot') {
          controller.releaseObjects();
          pull.value = null;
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
        if (active.kind === 'record-plate') {
          cancelPlateGesture(active.target);
        } else if (active.kind === 'paint') {
          void controller.finishPaint(false);
        } else if (active.kind === 'threshold' && active.strength && active.moved) {
          controller.endPropertyGesture(active);
        } else if (active.kind === 'prop') {
          propPreview.value = null;
        } else if (active.kind === 'spatial') {
          closeSpatialGesture(active, true);
        } else if (active.kind === 'slingshot') {
          controller.releaseObjects();
          pull.value = null;
        }
      }}
    >
      {view && isingGrid && (
        <IsingInstruments
          key={isingGrid.id}
          controller={controller}
          grid={isingGrid}
          overview={overview}
          wipe={wipe}
        />
      )}
      {surfaceView && (
        <SampleValueOverlay
          {...overlayRaster(surfaceView.raster)}
          labels={controller.valueLabels.value.get(surface) ?? noLabels}
          unit={controller.outputUnits(presented && activeView(presented.workspace, surface)?.subject)}
        />
      )}
      {view && (
        <ProbeGeometryOverlay
          controller={controller}
          surface={surface}
          labelOf={labelProbeOutput}
          lineStart={lineStart.value}
          loopDraft={loopDraft.value?.view === surface ? loopDraft.value.vertices : undefined}
          view={view}
          dyeGrids={markers?.flatMap(({ heaterRoom, id }) => (heaterRoom ? [id] : []))}
          seismographGrids={markers?.flatMap(({ elastic, id }) => (elastic?.layered ? [id] : []))}
          radioSignal={radioSignal}
          overview={overview}
          wipe={wipe}
        />
      )}
      <CursorReadout
        controller={controller}
        surface={surface}
        host={host}
        view={view}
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
      {view &&
      (markers ||
        (props?.length && (showSkins || editProps)) ||
        callouts.length ||
        presented?.submitted.lbmWingCoefficients) ? (
        <ScenePresentationOverlay
          {...overlayRaster(view.raster)}
          markers={markers ?? []}
          decor={{
            props: (showSkins || editProps ? (props ?? []) : []).map((prop) => {
              const preview = propPreview.value;
              return preview?.id === prop.id
                ? { ...prop, frame: { ...prop.frame, x: preview.frame.x, y: preview.frame.y } }
                : prop;
            }),
            view,
            poolDepth: presentedLook && layerOf(presentedLook, 'caustics')?.depth,
            sodPressure: presented?.submitted.sodPressure,
            hatchbackDrag: presented?.submitted.hatchbackDrag,
            lbmWingCoefficients: presented?.submitted.lbmWingCoefficients,
            smokeRake: smokeRake(presentedLook),
            skins: showSkins,
            handles: editProps,
            selected: editProps ? (controller.selectedProp.value ?? undefined) : undefined,
            callouts,
          }}
        />
      ) : null}
      {currentTool === 'edit' && !replacementPending && surfaceView && spatialPlan && (
        <SpatialEditOverlay plan={spatialPlan} view={surfaceView} aim={aim} />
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
          onWheel={(event) => event.stopPropagation()}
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
                onIntent();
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
  const dx = pointer.x - start.x,
    dy = pointer.y - start.y;
  if (Math.hypot(dx, dy) < dragStartCss) {
    return null;
  }
  return {
    ...prop,
    frame: {
      ...prop.frame,
      x: prop.frame.x + dx / view.pixelsPerWorld,
      y: prop.frame.y + dy / view.pixelsPerWorld,
    },
  };
}
