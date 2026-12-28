import { layerOf, on } from '../looks';
import { activeView } from '../model/field-workspace';
import { planFlyby } from '../model/flyby';
import { tiltedView } from '../model/view-tilt';
import { createViewTransform } from '../model/view-transform';
import { waterLens } from '../model/water-lens';
import type { FieldCaptureView, FieldLensFocusObservation } from '../runtime/field-session';
import { spatialWorldFrames } from '../runtime/spatial-state';
import { windWing } from '../runtime/wind-bodies';
import { emptyStageBackground, isEmptyStage, usesEmptyStageBackground } from './empty-scene';
import { planFlybySkin } from './flyby-skin';
import { turnTrails } from './lagrange-skin';
import { acceptedLensFocus } from './lens-focus-plan';
import { paintObjectPaths } from './object-path-overlay';
import { planOrbitPaths } from './orbit-path-plan';
import { planSceneCallouts, scenePresentationObjects } from './scene-callout-plan';
import { paintScenePresentation } from './scene-presentation-overlay';
import { planSourceMarkers } from './source-marker-plan';
import { planWaterLens } from './water-lens-skin';
import { paintWindMarks, roomMarks, skinMarks } from './wind-marks';
import { paintWindArrows, projectWindBody, windArrows, windTunnelGrid } from './wind-skin';

/** Compose the accepted pane in the same task that copied its field pixels. */
export function paintCapturedPresentation(
  context: CanvasRenderingContext2D,
  basis: FieldCaptureView,
  focus?: FieldLensFocusObservation,
): void {
  const { submitted, document, workspace, poses, time } = basis;
  const viewSettings = activeView(workspace, submitted.surface);
  if (viewSettings && usesEmptyStageBackground(viewSettings) && isEmptyStage(document)) {
    context.fillStyle = emptyStageBackground;
    context.fillRect(0, 0, submitted.raster.cssWidth, submitted.raster.cssHeight);
    return;
  }
  const look = viewSettings?.look;
  const mode = look?.frame?.objects;
  if (!look) {
    return;
  }
  const view = tiltedView(createViewTransform(submitted.camera, submitted.raster), submitted.relief?.());
  const rootId = document.root.id;
  const state = { poses, time, update: submitted.generation.update };
  const trailLayer = layerOf(look, 'trails');
  paintObjectPaths(context, {
    paths: look.frame?.orbitPaths ? planOrbitPaths({ document, spatial: state }) : undefined,
    trails: on(trailLayer) ? turnTrails(document.root, state, basis.trails) : undefined,
    look: trailLayer,
    time,
    view,
  });
  if (!mode) {
    return;
  }
  const skins = mode === 'skins';
  const objects = skins ? scenePresentationObjects(document, rootId, state) : undefined;
  const markers = planSourceMarkers(document, state, rootId, [], view, false, skins, objects);
  const flyby = objects && planFlyby(document, workspace.playback.loop),
    flybySkin = flyby && planFlybySkin(document.root, state, view, flyby);
  const lens = objects && waterLens(document.root, look);
  paintScenePresentation(context, markers, {
    props: skins ? (document.props ?? []) : [],
    callouts: objects
      ? [
          ...planSceneCallouts(
            document,
            state,
            view,
            objects,
            acceptedLensFocus(submitted, time, focus),
            submitted.beachDepths,
            submitted,
            look,
          ),
          ...(flybySkin ? [{ flyby: flybySkin }] : []),
          ...(lens ? [{ waterLens: planWaterLens(lens, time, view) }] : []),
        ]
      : [],
    view,
    poolDepth: look && layerOf(look, 'caustics')?.depth,
    skins,
    handles: false,
  });
  const tunnel = windTunnelGrid(objects?.enabled.get(submitted.output.object));
  for (const { id, wind } of markers) {
    const reading = tunnel && submitted.wind?.find((body) => body.id === id);
    if (wind && reading) {
      paintWindArrows(context, windArrows(wind, reading, tunnel.grid.params.inflow));
    }
  }
  const place = tunnel && !document.symmetry && spatialWorldFrames(document.root, state).get(tunnel.id);
  if (tunnel && place) {
    if (!on(layerOf(look, 'field'))) {
      paintWindMarks(context, roomMarks(tunnel, place, view));
    }
    const forces = submitted.wind?.find(({ id }) => id === tunnel.id),
      wing = forces && windWing(tunnel, place, forces.setting);
    if (wing) {
      if (submitted.wingSkin) {
        paintWindMarks(context, skinMarks(tunnel, place, view, forces.setting, submitted.wingSkin));
      }
      paintWindArrows(
        context,
        windArrows(projectWindBody(wing, view, false), forces, tunnel.grid.params.inflow),
      );
    }
  }
}
