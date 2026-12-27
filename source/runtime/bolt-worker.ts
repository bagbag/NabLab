import { growBolt } from '../model/bolt';

/** Grows bolts beside the page, which draws on meanwhile. */
self.onmessage = ({ data }: MessageEvent<number>) => self.postMessage(growBolt(data));
