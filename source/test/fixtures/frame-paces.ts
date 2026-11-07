/** Frame durations in seconds covering two simulated seconds at speed 1, for the paces a display can deliver. */
export const framePaces: Record<string, readonly number[]> = {
  '60 Hz': Array.from({ length: 120 }, () => 1 / 60),
  '120 Hz': Array.from({ length: 240 }, () => 1 / 120),
  // Firefox at 60 Hz: 16.66, 16.66, 16.68 ms, which once landed 0, 2, 1 steps per frame.
  'jittered 60 Hz': Array.from({ length: 120 }, (_, frame) => [0.01666, 0.01666, 0.01668][frame % 3]),
  // A display that does not divide the 60 steps per second.
  '144 Hz': Array.from({ length: 288 }, () => 1 / 144),
};
