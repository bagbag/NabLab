export type FieldGeneration = Readonly<{ session: number; document: number; tick: number }>;

export function sameFieldGeneration(a: FieldGeneration | undefined, b: FieldGeneration): boolean {
  return !!a && a.session === b.session && a.document === b.document && a.tick === b.tick;
}
