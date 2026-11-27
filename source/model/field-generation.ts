/** The numerical publication identity. Authored presentation can change without replacing that publication. */
export type FieldGeneration = Readonly<{ session: number; document: number; update: number }>;

export function sameFieldGeneration(a: FieldGeneration | undefined, b: FieldGeneration): boolean {
  return !!a && a.session === b.session && a.document === b.document && a.update === b.update;
}
