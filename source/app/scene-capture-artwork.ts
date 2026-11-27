import { layerOf } from '../looks';
import { activeView } from '../model/field-workspace';
import { createViewTransform } from '../model/view-transform';
import type { FieldCaptureView, FieldLensFocusObservation } from '../runtime/field-session';
import { smokeRake } from './hatchback-skin';
import { acceptedLensFocus } from './lens-focus-plan';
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
  const look = activeView(workspace, submitted.surface)?.look;
  const mode = look?.frame?.objects;
  if (!mode || workspace.experiments.active !== 'living') {
    return;
  }
  const view = createViewTransform(submitted.camera, submitted.raster);
  const living = workspace.experiments.living;
  const state = { poses, time, update: submitted.generation.update };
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
}
