/** Host wiring stub only; actual numeric buffers/Auto/retention are exercised on WebGPU. */
export function workerScalarFrameMock(events: string[]) {
  let revision = 0;
  const loan = (input: any, config: any, identity: any, previous?: any) => ({
    input,
    identity: structuredClone(identity),
    revision: ++revision,
    effective: previous?.effective ?? {},
    statistics: previous?.statistics ?? {},
    config,
  });
  return {
    stats: { readbackBytes: 0, parameterUploadBytes: 0, liveBuffers: 0 },
    async summarize() {
      events.push('query-summary');
      return { available: false };
    },
    async stageScalarFrame(input: any, config: any, identity: any, prior?: any) {
      events.push('scalar-stage');
      return { frame: loan(input, config, identity), prior };
    },
    candidateScalarFrame(token: any) {
      return token.frame;
    },
    acceptScalarFrame(token: any) {
      events.push('scalar-accept');
      return { ...token.frame };
    },
    abortScalarFrame() {
      events.push('scalar-abort');
    },
    releaseScalarFrame() {
      events.push('scalar-release');
    },
    detachScalarPolicy(frame: any) {
      events.push('scalar-detach');
      return { kind: 'dormant', frame };
    },
    releaseScalarPolicy() {
      events.push('scalar-policy-release');
    },
    async updateNativeScalarFrame(prior: any, input: any, config: any, identity: any) {
      events.push('scalar-native');
      return loan(input, config, identity, prior);
    },
    async captureScalarFrame(frame: any) {
      events.push('controls-copy');
      return { ...frame, byteLength: 36 };
    },
    async readCapture(capture: any) {
      events.push('controls-read');
      return {
        identity: capture.identity,
        revision: capture.revision,
        effective: { threshold: capture.config.threshold, bounds: capture.config.bounds, step: 0.01 },
        statistics: { available: false, validCount: 0, unavailableCount: 0, numericRejectCount: 0 },
      };
    },
    dispose() {},
  };
}
