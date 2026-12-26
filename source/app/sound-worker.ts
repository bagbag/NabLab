import { heardThunder, soundRate, thunder } from '../model/thunder';
import type { ThunderPlaces } from '../model/thunder-scene';

/** Works a strike out beside the page, which draws on meanwhile. */
self.onmessage = ({ data }: MessageEvent<ThunderPlaces>) => {
  const ears = heardThunder(thunder(data, soundRate), soundRate);
  self.postMessage(ears, { transfer: ears.map(({ buffer }) => buffer) });
};
