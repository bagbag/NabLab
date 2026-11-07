import { validateVectorVelocity, type VectorVelocityDefinition } from '../fields/vector-field';

/** Family payload; spatial placement and global sample preference belong to the document. */
export type FlowDefinition = Readonly<{
  producer: VectorVelocityDefinition;
}>;

export function validateFlowDefinition(definition: FlowDefinition): void {
  if (!definition || typeof definition !== 'object') {
    throw Error('Flow definition is required');
  }
  validateVectorVelocity(definition.producer);
}

/** Copy only family data, dropping foreign fields, the dot tracer settings of old recipes, and caller aliases. */
export function copyFlowDefinition(definition: FlowDefinition): FlowDefinition {
  validateFlowDefinition(definition);
  const { kind, kernel, strength, scale, seed } = definition.producer;
  return { producer: { kind, kernel, strength, scale, seed } };
}
