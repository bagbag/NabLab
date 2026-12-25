import type { MainWorkspace } from '../model/field-workspace';
import { viewCssToWorld, type ViewPoint, type ViewTransform } from '../model/view-transform';
import type { PointerSample } from './release-plan';
import type { SpatialDragIntent } from './spatial-drag-plan';
import { velocityAtArrowTip, type SpatialEditTarget } from './spatial-edit-plan';

export type SpatialCanvasGesture = {
  kind: 'spatial';
  pointer: number;
  /** The tool that started it: another one ends it. */
  tool: MainWorkspace['tool'];
  targets: readonly string[];
  handle: 'move' | 'size' | 'rotate' | 'velocity';
  contextKey: string;
  view: ViewTransform;
  centerCss: { x: number; y: number };
  startCss: { x: number; y: number };
  initialDistance: number;
  minimumSizeProgress: number;
  previousAngle: number;
  sampleVersion: number;
  latestProgress: { moveX: number; moveY: number; ratio: number; angle: number; velocity: ViewPoint };
  consumed: { moveX: number; moveY: number; ratio: number; angle: number; velocity: ViewPoint };
  /** The targets as pressed, which say how each lets go, and a move's pointer path for the throw. */
  release: readonly SpatialEditTarget[];
  samples: PointerSample[];
  processing: boolean;
  closing: boolean;
  cancelled: boolean;
};

export function updateSpatialProgress(gesture: SpatialCanvasGesture, css: { x: number; y: number }): void {
  gesture.sampleVersion += 1;
  if (gesture.handle === 'move') {
    const start = viewCssToWorld(gesture.view, gesture.startCss),
      current = viewCssToWorld(gesture.view, css),
      totalX = current.x - start.x,
      totalY = current.y - start.y;
    gesture.latestProgress.moveX = totalX;
    gesture.latestProgress.moveY = totalY;
  } else if (gesture.handle === 'velocity') {
    gesture.latestProgress.velocity = velocityAtArrowTip(gesture.view, gesture.centerCss, css);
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

export function spatialIntent(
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
  if (gesture.handle === 'velocity') {
    const { velocity } = progress;
    return velocity.x === gesture.consumed.velocity.x && velocity.y === gesture.consumed.velocity.y
      ? undefined
      : { kind: 'velocity', velocity: { ...velocity } };
  }
  if (gesture.handle === 'size') {
    const ratio = progress.ratio / gesture.consumed.ratio;
    return ratio === 1 ? undefined : { kind: 'size', ratio };
  }
  const angleDelta = progress.angle - gesture.consumed.angle;
  return angleDelta === 0 ? undefined : { kind: 'rotate', angleDelta };
}
