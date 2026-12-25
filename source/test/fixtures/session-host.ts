/** A canvas that satisfies `FieldSession`'s presentation calls; the unit tests mock everything behind it. */
export function presentationCanvas(size = 96): HTMLCanvasElement {
  const canvas = { width: size, height: size };
  return Object.assign(canvas, {
    getContext() {
      return {
        configure() {},
        unconfigure() {},
        getCurrentTexture: () => ({ width: canvas.width, height: canvas.height }),
      };
    },
  }) as unknown as HTMLCanvasElement;
}
