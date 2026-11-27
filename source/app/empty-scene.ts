import { layerOf, on } from '../looks';
import type { FieldDocument, FieldObjectDefinition } from '../model/field-document';
import type { MainWorkspace, WorkspaceView } from '../model/field-workspace';

export const emptyStageBackground = '#08090d';

function hasFieldContent(node: FieldObjectDefinition): boolean {
  return (
    node.kind !== 'group' ||
    (node.aggregate?.kind === 'scalar' && node.aggregate.offset !== 0) ||
    node.children.some(hasFieldContent)
  );
}

/** A shared presentation decision for the live stage and its captured field. */
export function isEmptyStage(document: FieldDocument, experiments: MainWorkspace['experiments']): boolean {
  const { active } = experiments;
  const branch = document.root.children.find(({ id }) => id === experiments[active]);
  if (active === 'painted') {
    return (
      branch?.kind === 'field' &&
      branch.producer.kind === 'painted' &&
      branch.offset === 0 &&
      branch.producer.values.every((sample) => sample === 0)
    );
  }
  return !!branch && !document.props?.length && !hasFieldContent(branch);
}

export function usesEmptyStageBackground(view: WorkspaceView): boolean {
  return !view.xray && !on(layerOf(view.look, 'analysis'));
}
