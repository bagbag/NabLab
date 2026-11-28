import type { FieldGeneration } from '../model/field-generation';

type Read<T> = {
  basis: string;
  update: number;
  time: number;
  value?: T;
  pending: boolean;
  ready: Promise<void>;
};

export function createPresentationReads<T>({ keepWhilePending = false } = {}) {
  let document = -1;
  const slots = new Map<string, { reading?: Read<T>; current?: Read<T> }>();
  return {
    forget: (id: string) => slots.delete(id),
    async get(
      id: string,
      basis: string,
      { document: revision, update }: FieldGeneration,
      time: number,
      exact: boolean,
      capture: () => Promise<T | undefined>,
    ): Promise<T | undefined> {
      if (revision !== document) {
        slots.clear();
        document = revision;
      }
      const slot = slots.get(id) ?? {};
      slots.set(id, slot);
      if (
        (slot.reading?.basis !== basis || slot.reading.update !== update) &&
        (exact ||
          !slot.reading ||
          (!slot.reading.pending && (time < slot.reading.time || time - slot.reading.time >= 0.12)))
      ) {
        const read: Read<T> = {
          basis,
          update,
          time,
          pending: true,
          ready: Promise.resolve()
            .then(capture)
            .then((value) => {
              if (
                (value !== undefined || keepWhilePending) &&
                (!slot.current || slot.current.update <= update)
              ) {
                read.value = value;
                slot.current = read;
              }
            })
            .catch(() => {
              // Artwork can be submitted when its optional instrument is unavailable.
              if (keepWhilePending && (!slot.current || slot.current.update <= update)) {
                slot.current = read;
              }
            })
            .finally(() => {
              read.pending = false;
            }),
        };
        slot.reading = read;
      }
      if (exact) {
        await slot.reading?.ready;
      }
      const read = slot.current;
      return read?.basis === basis &&
        (exact ? read.update === update : read.time <= time && (keepWhilePending || time - read.time <= 0.25))
        ? read.value
        : undefined;
    },
  };
}
