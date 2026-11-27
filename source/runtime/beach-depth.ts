import type { BeachDepths } from '../model/scene-presentation';

/** Pick measured wet sites for the beach labels in one native transect. */
export function beachDepthSites(depths: Float32Array): Pick<BeachDepths, 'deep' | 'shallow'> {
  let deep: BeachDepths['deep'];
  let shallow: BeachDepths['shallow'];
  let deepScore = Infinity;
  let shallowScore = Infinity;
  const preferredDeep = (depths.length - 1) * 0.28;
  for (const [column, depth] of depths.entries()) {
    const score = Math.abs(column - preferredDeep);
    if (depth >= 0.04 && Number.isFinite(depth) && score < deepScore) {
      deep = { column, depth };
      deepScore = score;
    }
    const shallowDistance = Math.abs(depth - 0.014);
    if (depth >= 0.004 && depth <= 0.025 && shallowDistance < shallowScore) {
      shallow = { column, depth };
      shallowScore = shallowDistance;
    }
  }
  return { ...(deep && { deep }), ...(shallow && { shallow }) };
}
