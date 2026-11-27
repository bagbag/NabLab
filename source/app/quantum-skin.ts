import type { ViewPoint } from '../model/view-transform';

type OrientedPoint = ViewPoint & Readonly<{ rotation: number }>;
type Detector = OrientedPoint & Readonly<{ halfWidth: number; halfHeight: number }>;
export type QuantumSkin = Readonly<{
  gun: OrientedPoint & Readonly<{ repeats: boolean }>;
  detector: Detector;
}>;

const gunReach = 46;
const nozzleReach = 12;
const gunHalfHeight = 12;
const nozzleHalfHeight = 4;

function localPoint(point: ViewPoint, origin: OrientedPoint) {
  const dx = point.x - origin.x;
  const dy = point.y - origin.y;
  const cos = Math.cos(origin.rotation);
  const sin = Math.sin(origin.rotation);
  return { x: dx * cos + dy * sin, y: -dx * sin + dy * cos };
}

export function hitsOrientedBox(point: ViewPoint, box: Detector) {
  const { x, y } = localPoint(point, box);
  return Math.abs(x) <= box.halfWidth && Math.abs(y) <= box.halfHeight;
}

export function hitQuantumSkin(point: ViewPoint, { gun, detector }: QuantumSkin): boolean {
  const { x, y } = localPoint(point, gun);
  return (
    (x >= -gunReach && x <= 0 && Math.abs(y) <= (x <= -nozzleReach ? gunHalfHeight : nozzleHalfHeight)) ||
    hitsOrientedBox(point, detector)
  );
}

export function paintQuantumGun(
  context: CanvasRenderingContext2D,
  gun: QuantumSkin['gun'],
  selected: boolean,
): void {
  context.save();
  context.translate(gun.x, gun.y);
  context.rotate(gun.rotation);
  const metal = context.createLinearGradient(0, -gunHalfHeight, 0, gunHalfHeight);
  metal.addColorStop(0, '#4a5265');
  metal.addColorStop(0.45, '#bdc7d7');
  metal.addColorStop(1, '#4a5265');
  context.fillStyle = metal;
  context.fillRect(-nozzleReach, -nozzleHalfHeight, nozzleReach, nozzleHalfHeight * 2);
  context.beginPath();
  context.roundRect(-gunReach, -gunHalfHeight, gunReach - nozzleReach, gunHalfHeight * 2, 4);
  context.fill();
  context.strokeStyle = selected ? '#fff' : '#8292ac';
  context.lineWidth = selected ? 2 : 1;
  context.stroke();
  context.beginPath();
  context.arc(-gunReach + 12, 0, 3, 0, 2 * Math.PI);
  context.fillStyle = gun.repeats ? '#f8bf68' : '#787d87';
  context.fill();
  context.restore();
}

export function paintQuantumDetector(
  context: CanvasRenderingContext2D,
  detector: QuantumSkin['detector'],
  selected: boolean,
): void {
  context.save();
  context.translate(detector.x, detector.y);
  context.rotate(detector.rotation);
  // Leave the detector column clear so the native Hits field is visible through the frame.
  context.strokeStyle = selected ? '#fff' : '#81c1a3';
  context.lineWidth = selected ? 2 : 1;
  context.strokeRect(
    -detector.halfWidth,
    -detector.halfHeight,
    detector.halfWidth * 2,
    detector.halfHeight * 2,
  );
  context.restore();
}

/** Reserve the detector interior for native field pixels, even when an edited source crosses it. */
export function clipAroundDetector(
  context: CanvasRenderingContext2D,
  detector: QuantumSkin['detector'],
  width: number,
  height: number,
): void {
  context.beginPath();
  context.rect(0, 0, width, height);
  const transform = context.getTransform();
  context.translate(detector.x, detector.y);
  context.rotate(detector.rotation);
  context.rect(-detector.halfWidth, -detector.halfHeight, 2 * detector.halfWidth, 2 * detector.halfHeight);
  context.setTransform(transform);
  context.clip('evenodd');
}
