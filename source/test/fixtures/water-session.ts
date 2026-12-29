import { createWaterScene } from '../../model/field-scenes';
import { FieldSession } from '../../runtime/field-session';

/** Opens a water scene in a real session and returns a sampler of its surface at world points and the clock. */
export async function openWater(
  canvas: HTMLCanvasElement,
  sessions: FieldSession[],
  id: Parameters<typeof createWaterScene>[0],
) {
  const scene = createWaterScene(id),
    gridId = `${id}-grid`;
  const session = new FieldSession(canvas, {});
  sessions.push(session);
  await session.ready;
  let commit = await session.replace(scene.document, scene.workspace);
  return {
    async advance(seconds: number) {
      for (let t = 0; t < seconds; t += 0.25) {
        commit = await session.advance(0.25);
      }
    },
    session,
    scene,
    gridId,
    get time() {
      return commit.time;
    },
    async edit(edits: Parameters<FieldSession['edit']>[0]) {
      commit = await session.edit(edits, scene.workspace);
    },
    async surface(points: readonly (readonly [number, number])[]) {
      return (await this.read(points)).map((sample) => sample.components[0]);
    },
    /** Whether each point has a value: dry land reads as no value. */
    async valid(points: readonly (readonly [number, number])[]) {
      return (await this.read(points)).map((sample) => sample.nativeValid);
    },
    async read(points: readonly (readonly [number, number])[]) {
      const descriptor = commit.outputs.find((item) => item.descriptor.ref.object === gridId)!.descriptor;
      const observed = await session.observe(
        {
          view: 0,
          kind: 'samples',
          output: descriptor.ref,
          latticeId: descriptor.lattice.id,
          policyRevision: 0,
          geometryRevision: 0,
          points,
        },
        commit.generation.document,
      );
      if (observed.kind !== 'samples') {
        throw Error('Missing samples');
      }
      return observed.samples;
    },
  };
}
