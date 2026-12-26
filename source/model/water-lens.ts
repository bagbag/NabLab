import { causticSettings, layerOf, on, type Look } from '../looks';
import type { FieldGroupDefinition, ScalarFieldObject } from './field-document';

/** The floor's line in the cut, in the world: the water stands on it, and below it one looks down on the floor. */
export const floorLine = 0.6;
/** A world unit is a metre. */
export const centimetres = 100;

export type WaterLens = Readonly<{ bump: ScalarFieldObject; depth: number; index: number }>;

/** The scene's hump of water, over the floor its Look sets; none while the light is off. */
export function waterLens(root: FieldGroupDefinition, look: Look): WaterLens | undefined {
  for (const group of root.children) {
    if (group.kind === 'group' && group.appearance === 'water-lens') {
      const bump = group.children.find(
          (node): node is ScalarFieldObject => node.kind === 'field' && node.enabled,
        ),
        light = layerOf(look, 'caustics');
      return bump && on(light)
        ? {
            bump,
            depth: light?.depth ?? causticSettings.depth.value,
            index: light?.index ?? causticSettings.index.value,
          }
        : undefined;
    }
  }
  return undefined;
}

/** How high the water stands `out` from the middle of the hump, above the flat water. */
export const waterHeight = ({ bump }: WaterLens, out: number): number =>
  bump.gain * Math.exp(-((out / bump.frame.size) ** 2));

/** Where sunlight from straight above, `out` from the middle of the hump, meets the floor (Snell's law). */
export function landsAt(lens: WaterLens, out: number): number {
  const { bump, depth, index } = lens,
    height = waterHeight(lens, out),
    slope = (-2 * out * height) / bump.frame.size ** 2,
    // The light turns from the vertical towards the surface's own upright.
    steep = Math.atan(slope),
    turned = steep - Math.asin(Math.sin(steep) / index);
  return out + (depth + height) * Math.tan(turned);
}

/** The radius of the round spot on the floor the light is measured in: a fingertip. */
const spot = 0.01;
/** The light in the spot under the middle of the hump, in plain sunlight: the light that falls in through all rings that land in it. */
export function lightInSpot(lens: WaterLens): number {
  const step = spot / 40,
    reach = 4 * lens.bump.frame.size;
  let light = 0;
  for (let out = step / 2; out < reach; out += step) {
    if (Math.abs(landsAt(lens, out)) < spot) {
      light += 2 * out * step;
    }
  }
  return light / spot ** 2;
}
