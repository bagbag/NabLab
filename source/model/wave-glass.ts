import {
  livingGrids,
  type FieldDocument,
  type FieldObjectDefinition,
  type GridFieldObject,
} from './field-document';

export const glassIndexIncrement = 0.5;
export const glassAppearance = 'glass-lens';

/** The shapes the Glass skin can follow from the accepted spatial poses. */
function glassFootprint(node: FieldObjectDefinition): boolean {
  if (node.kind === 'field') {
    return node.producer.kind === 'shape' && node.gain > 0;
  }
  return (
    node.kind === 'group' &&
    node.aggregate?.kind === 'scalar' &&
    node.aggregate.method === 'intersection' &&
    node.aggregate.gain > 0 &&
    node.children.length === 2 &&
    node.children.every(
      (child) =>
        child.enabled &&
        child.kind === 'field' &&
        child.gain > 0 &&
        child.producer.kind === 'shape' &&
        child.producer.shape === 'circle',
    )
  );
}

export function waveGlassMaterial(
  document: FieldDocument,
  living: string,
  target: FieldObjectDefinition,
): Readonly<{ grid: GridFieldObject; applied: boolean }> | Readonly<{ reason: string }> | undefined {
  const bindings = livingGrids(document, living).filter(
    ({ running, node }) =>
      running && node.grid.solver === 'wave' && node.grid.inputs.index?.object === target.id,
  );
  if (bindings.length === 0) {
    return;
  }
  if (bindings.length > 1) {
    return { reason: 'Glass needs one enabled Wave grid using this object as Index.' };
  }
  const grid = bindings[0].node;
  if (grid.grid.inputs.walls?.object === target.id) {
    return { reason: 'The same Wave grid also uses this object as an impermeable Wall.' };
  }
  if (document.symmetry) {
    return { reason: 'The Glass skin needs a footprint without scene mirrors.' };
  }
  // An enabled grid can bind a disabled object. Its disabled ancestors disable the input as well.
  function enabled(node: FieldObjectDefinition): boolean {
    return node.enabled && (node.id === target.id || (node.kind === 'group' && node.children.some(enabled)));
  }
  if (!enabled(document.root)) {
    return { reason: 'Enable the Index object and its parent groups first.' };
  }
  if (!glassFootprint(target)) {
    return { reason: 'Glass needs a positive shape or an intersection of two enabled circles.' };
  }
  return {
    grid,
    applied: target.waveMaterial === 'glass' && target.appearance === glassAppearance,
  };
}
