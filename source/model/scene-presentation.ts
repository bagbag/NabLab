import { validateCompositionFrame, type CompositionFrame } from '../composition';

export const objectAppearances = [{ id: 'metal-plate', name: 'Metal plate' }] as const;
export type ObjectAppearance = (typeof objectAppearances)[number]['id'];

export const decorKinds = [
  { id: 'battery', name: 'Battery' },
  { id: 'wires', name: 'Wires' },
] as const;
export type DecorKind = (typeof decorKinds)[number]['id'];
export type DecorProp = Readonly<{ id: string; name: string; kind: DecorKind; frame: CompositionFrame }>;

export function validateObjectAppearance(value: ObjectAppearance): void {
  if (!objectAppearances.some(({ id }) => id === value)) {
    throw Error('Unknown object appearance');
  }
}

export function validateDecorProp(prop: DecorProp): void {
  if (
    !prop ||
    typeof prop.id !== 'string' ||
    prop.id.trim() !== prop.id ||
    !prop.id ||
    prop.id.length > 128 ||
    typeof prop.name !== 'string' ||
    !prop.name.trim() ||
    prop.name.length > 128 ||
    !decorKinds.some(({ id }) => id === prop.kind)
  ) {
    throw Error('Invalid decorative prop');
  }
  validateCompositionFrame(prop.frame);
}

export function validateDecorProps(props: readonly DecorProp[]): void {
  if (!Array.isArray(props)) {
    throw Error('Decorative props must be ordered');
  }
  const ids = new Set<string>();
  for (const prop of props) {
    validateDecorProp(prop);
    if (ids.has(prop.id)) {
      throw Error('Duplicate decorative prop id');
    }
    ids.add(prop.id);
  }
}

export function copyDecorProp({ id, name, kind, frame }: DecorProp): DecorProp {
  const { x, y, size, rotation } = frame;
  return { id, name, kind, frame: { x, y, size, rotation } };
}
