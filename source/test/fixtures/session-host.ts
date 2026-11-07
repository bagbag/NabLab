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

/** Every supervisor a session creates; replacing one after a drop shows as a new entry. */
export const customSupervisors: { connects: number; disposed: boolean }[] = [];

/**
 * Module factory for `vi.mock('../runtime/custom-supervisor', ...)`: no custom worker is ever started. With
 * `answering`, the port it hands out replies to every request with zeroed inputs, as the custom worker would.
 */
export function mockCustomSupervisorModule(answering = false) {
  return {
    CustomInputSupervisor: class {
      readonly state = { connects: 0, disposed: false };
      constructor() {
        customSupervisors.push(this.state);
      }
      connect() {
        this.state.connects++;
        const channel = new MessageChannel();
        if (answering) {
          channel.port2.onmessage = (event) => {
            const request = event.data;
            channel.port2.postMessage({
              kind: 'result',
              id: request.id,
              generation: request.generation,
              inputs: request.inputs.map(({ id }: { id: string }) => ({
                id,
                values: new Float32Array(request.samples ** 2),
              })),
              elapsedMs: 0,
            });
          };
          channel.port2.start();
        }
        return channel.port1;
      }
      dispose() {
        this.state.disposed = true;
      }
    },
  };
}
