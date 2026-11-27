import { layerOf, on } from '../looks';
import { activeView } from '../model/field-workspace';
import { createViewTransform } from '../model/view-transform';
import type { FieldCaptureView, FieldLensFocusObservation } from '../runtime/field-session';
import { emptyStageBackground, isEmptyStage, usesEmptyStageBackground } from './empty-scene';
import { smokeRake } from './hatchback-skin';
import { isingInstrumentGrid, paintIsingInstruments } from './ising-instruments';
import { acceptedLensFocus } from './lens-focus-plan';
import { paintObjectPaths } from './object-path-overlay';
import { planOrbitPaths } from './orbit-path-plan';
import type { LineReading } from './probe-coordinator';
import { planSceneCallouts, scenePresentationObjects } from './scene-callout-plan';
import { paintScenePresentation } from './scene-presentation-overlay';
import { acceptedLineProfile } from './sod-front-plan';
import { planSourceMarkers } from './source-marker-plan';

/** Compose the accepted pane in the same task that copied its field pixels. */
export function paintCapturedPresentation(
  context: CanvasRenderingContext2D,
  basis: FieldCaptureView,
  reading?: LineReading | null,
  focus?: FieldLensFocusObservation,
): void {
  const { submitted, document, workspace, poses, time } = basis;
  const viewSettings = activeView(workspace, submitted.surface);
  if (
    viewSettings &&
    usesEmptyStageBackground(viewSettings) &&
    isEmptyStage(document, workspace.experiments)
  ) {
    context.fillStyle = emptyStageBackground;
    context.fillRect(0, 0, submitted.raster.cssWidth, submitted.raster.cssHeight);
    return;
  }
  const look = viewSettings?.look;
  const mode = look?.frame?.objects;
  if (!look || workspace.experiments.active !== 'living') {
    return;
  }
  const view = createViewTransform(submitted.camera, submitted.raster);
  const living = workspace.experiments.living;
  const state = { poses, time, update: submitted.generation.update };
  const trailLayer = layerOf(look, 'trails');
  paintObjectPaths(context, {
    paths: look.frame?.orbitPaths
      ? planOrbitPaths({ document, spatial: state, experiments: { active: 'living', living } })
      : undefined,
    trails: on(trailLayer) ? basis.trails : undefined,
    look: trailLayer,
    time,
    view,
  });
  if (!mode) {
    return;
  }
  const skins = mode === 'skins';
  const objects = skins ? scenePresentationObjects(document, living, state) : undefined;
  const markers = planSourceMarkers(document, state, living, [], view, false, skins, objects);
  paintScenePresentation(context, markers, {
    props: skins ? (document.props ?? []) : [],
    callouts: objects
      ? planSceneCallouts(
          document,
          state,
          view,
          objects,
          acceptedLineProfile(basis, reading),
          acceptedLensFocus(submitted, time, focus),
          submitted.beachDepths,
        )
      : [],
    view,
    poolDepth: look && layerOf(look, 'caustics')?.depth,
    sodPressure: submitted.sodPressure,
    hatchbackDrag: submitted.hatchbackDrag,
    smokeRake: smokeRake(look),
    skins,
    handles: false,
  });
  const instruments = isingInstrumentGrid(objects?.enabled.get(submitted.output.object));
  if (instruments) {
    paintIsingInstruments(context, instruments, view);
  }
}
