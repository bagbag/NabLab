import { useSignal } from '@preact/signals';
import type { ComponentChildren } from 'preact';
import { useContext, useEffect, useLayoutEffect, useMemo, useRef } from 'preact/hooks';

import { fieldRefKey } from '../model/field-output';
import type { ViewBinding } from '../model/field-workspace';
import type { ProbePoint } from '../model/scalar-probes';
import {
  clampViewCenter,
  createViewTransform,
  viewCssToWorld,
  viewZoomRange,
  type ViewTransform,
} from '../model/view-transform';
import { ExplorerPanelContext, floatingPanelOcclusion } from './explorer-shell';
import type { MainController } from './main-controller';
import { observeViewRaster } from './observe-view-raster';
import { OrbitPathOverlay } from './orbit-path-overlay';
import type { PlannedOrbitPath } from './orbit-path-plan';
import { ProbeGeometryOverlay } from './probe-geometry-overlay';
import { SampleValueOverlay } from './sample-value-overlay';
import { SourceMarkerOverlay, type SourceMarker } from './source-marker-overlay';
import { hitSourceMarker } from './source-marker-plan';
import { spatialIntent, updateSpatialProgress, type SpatialCanvasGesture } from './spatial-canvas-gesture';
import { materializeSpatialDrag } from './spatial-drag-plan';
import { SpatialEditOverlay } from './spatial-edit-overlay';
import { hitSpatialEditHandle, planSpatialEdit, type SpatialEditPlanRequest } from './spatial-edit-plan';

export function CanvasStage({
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
            update: presented.commit.generation.update,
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
  // Wheel and trackpad pinch (ctrl plus wheel) zoom about the cursor. Re-assigned every render so the
  // listener below, which must be non-passive to stop the page scrolling, sees the latest view.
  const zoomAtCursor = useRef<(event: WheelEvent) => void>(undefined);
  zoomAtCursor.current = (event) => {
    event.preventDefault();
    if (!surfaceView) {
      return;
    }
    const workspace = controller.workspace.value,
      camera = workspace.camera,
      lines = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 400 : 1,
      zoom = Math.max(
        viewZoomRange.min,
        Math.min(viewZoomRange.max, camera.zoom * Math.exp(-event.deltaY * lines * 0.0015)),
      );
    const css = logicalPoint(event.clientX, event.clientY),
      under = viewCssToWorld(createViewTransform(camera, surfaceView.raster), css),
      after = viewCssToWorld(createViewTransform({ ...camera, zoom }, surfaceView.raster), css);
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
          spatial: { poses: commit.poses, update: commit.generation.update, time: commit.time },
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
        const selectMarkerAt = (pointer: {
          clientX: number;
          clientY: number;
          shiftKey: boolean;
          ctrlKey: boolean;
          metaKey: boolean;
        }) => {
          const selected = hitSourceMarker(markers!, view!, logicalPoint(pointer.clientX, pointer.clientY));
          if (selected) {
            controller.selectObject(selected, {
              extend: pointer.shiftKey || pointer.ctrlKey || pointer.metaKey,
            });
          }
        };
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
          const probePoint: ProbePoint = [world.x, world.y];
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
            h = output.descriptor.lattice.h;
          controller.inspectCell(
            [Math.floor(world.x / h), Math.floor(world.y / h)],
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
            controller.beginPropertyGesture('canvas-spatial-transform', 'Move');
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
          // A selection makes the handle plan exist, so a press that misses every handle still picks a marker.
          if (surface === 'primary' && markers && view) {
            selectMarkerAt(event);
          }
        } else if (
          workspace.tool === 'edit' &&
          surface === 'primary' &&
          event.button === 0 &&
          markers &&
          view &&
          !controller.replacementPending.value
        ) {
          selectMarkerAt(event);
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
