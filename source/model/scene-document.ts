import { sourceColorHex } from '../colors.ts';
import { compositionNodeFrame } from '../composition.ts';
import type { CompositionMotion, CompositionNode } from '../composition.ts';
import { sourceFormulas } from '../field.ts';
import type { SceneDefinition } from '../scenes.ts';
import type { FieldGroupDefinition, FieldObjectDefinition, ScalarFieldObject } from './field-document.ts';
import type { FieldRef, ScalarSelection } from './field-output.ts';

export type SceneScalarOutput = FieldRef<ScalarSelection & Readonly<{ output: 'value' }>>;
export type SceneDocumentConversion = Readonly<{
  root: FieldGroupDefinition;
  scalarOutput: SceneScalarOutput;
}>;

const inheritedMotion: CompositionMotion = { mode: 'inherit' };

function copyMotion(motion: CompositionMotion): CompositionMotion {
  return {
    mode: motion.mode,
    ...(motion.settings === undefined ? {} : { settings: { ...motion.settings } }),
    ...(motion.releaseOverride === undefined ? {} : { releaseOverride: motion.releaseOverride }),
  };
}

/** Convert one legacy scene tree into authored field data without crossing runtime state. */
export function convertSceneDefinition(scene: SceneDefinition): SceneDocumentConversion {
  const convertNode = (node: CompositionNode): FieldObjectDefinition => {
    const spatial = {
      id: node.id,
      ...(node.motionKey === undefined ? {} : { motionKey: node.motionKey }),
      name: node.name,
      enabled: node.enabled ?? true,
      frame: compositionNodeFrame(node),
      initialVelocity: { x: node.vx, y: node.vy },
      motion: copyMotion(node.motion ?? inheritedMotion),
      ...(node.domain === undefined ? {} : { domain: { ...node.domain } }),
      ...(node.orbit === undefined ? {} : { orbit: { ...node.orbit } }),
      ...(node.wander === undefined ? {} : { wander: { ...node.wander } }),
    };

    if (node.kind === 'source') {
      const formula = sourceFormulas.find((candidate) => candidate.id === node.shape);
      if (node.shape !== 'custom' && !formula) {
        throw new Error(`Unknown native formula '${node.shape}' on '${node.id}'`);
      }
      const field: ScalarFieldObject = {
        ...spatial,
        kind: 'field',
        producer: {
          kind: 'influence',
          formula: node.shape,
          // Native code is the legacy display expression. It remains inert document text.
          code: node.code,
          softness: node.softness ?? 0.12,
        },
        gain: node.strength,
        offset: node.offset ?? 0,
        color: sourceColorHex(node),
      };
      return field;
    }

    const group: FieldGroupDefinition = {
      ...spatial,
      kind: 'group',
      children: node.children.map(convertNode),
      aggregate: {
        kind: 'scalar',
        method: node.method,
        units: 'dimensionless',
        gain: node.strength,
        offset: node.offset,
      },
      memberMotion: copyMotion(node.memberMotion),
    };
    return group;
  };

  const root = convertNode(scene.root);
  if (root.kind !== 'group') {
    throw new Error('Legacy scene root must be a group');
  }
  return {
    root,
    scalarOutput: { object: root.id, output: 'value' },
  };
}
