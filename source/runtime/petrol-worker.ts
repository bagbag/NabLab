import { createPetrolDrive, type PetrolDrive, type PetrolDriveSettings } from '../model/petrol-drive';
import { createPetrolRun, type PetrolCycle, type PetrolMoment, type PetrolOrder, type PetrolRun, type PetrolSettings } from '../model/petrol-run'; // prettier-ignore

/** What the page tells. Each answer carries the `run` of the last start, so that one from before a restart can be told. */
export type PetrolAsk = Readonly<
  | { do: 'start'; run: number; settings: PetrolSettings; drive: PetrolDriveSettings | undefined }
  | { do: 'order'; order: PetrolOrder }
  | { do: 'advance'; seconds: number; settings: PetrolSettings; drive: PetrolDriveSettings | undefined }
>;
/** `cycle`: the last whole one, if a new one ran meanwhile. */
export type PetrolAnswer = Readonly<{ run: number; moment: PetrolMoment; cycle: PetrolCycle | undefined }>;

let run: PetrolRun | undefined, drive: PetrolDrive | undefined, number: number;
/** Puts the vehicle behind the crank, sets it or takes it away. */
function couple(settings: PetrolDriveSettings | undefined) {
  if (!settings) {
    drive = undefined;
  } else if (drive) {
    drive.set(settings);
  } else {
    drive = createPetrolDrive(settings);
  }
  run!.couple(drive);
}
/** Runs the engine beside the page, at its true speed: at 6000 turns a minute a tenth of a second's work a second. */
self.onmessage = ({ data }: MessageEvent<PetrolAsk>) => {
  if (data.do === 'order') {
    run!.order(data.order);
    return;
  }
  if (data.do === 'start') {
    number = data.run;
    run = createPetrolRun(data.settings);
    drive = undefined;
    couple(data.drive);
    return;
  }
  run!.set(data.settings);
  couple(data.drive);
  run!.advance(data.seconds);
  const cycle = run!.take();
  self.postMessage({ run: number, moment: run!.moment, cycle } satisfies PetrolAnswer, {
    transfer: cycle ? [cycle.samples.buffer, ...(cycle.carburettor ? [cycle.carburettor.buffer] : [])] : [],
  });
};
