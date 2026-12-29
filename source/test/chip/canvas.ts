/**
 * What a `FieldSession` asks of its canvas, backed by a texture that nobody sees: for tests of what a scene works out and
 * keeps. What is seen is tested on a real canvas, in `source/test/browser/`.
 */
export function textureCanvas(width = 300, height = 150): HTMLCanvasElement {
  let configured: GPUCanvasConfiguration | undefined, texture: GPUTexture | undefined;
  const context = {
      configure: (next: GPUCanvasConfiguration) => {
        texture?.destroy();
        texture = undefined;
        configured = next;
      },
      unconfigure: () => {
        texture?.destroy();
        configured = texture = undefined;
      },
      getCurrentTexture() {
        const { width, height } = canvas;
        if (texture?.width !== width || texture.height !== height) {
          texture?.destroy();
          texture = configured!.device.createTexture({
            size: [width, height],
            format: configured!.format,
            usage: configured!.usage ?? 0x10,
          });
        }
        return texture;
      },
    },
    canvas = { width, height, getContext: (kind: string) => (kind === 'webgpu' ? context : null) };
  return canvas as unknown as HTMLCanvasElement;
}
