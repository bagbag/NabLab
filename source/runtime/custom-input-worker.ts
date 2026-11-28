import { createCustomInputProcessor, type CustomInputReply, type CustomInputRequest } from './custom-input';

const owner = self as unknown as DedicatedWorkerGlobalScope;
const processor = createCustomInputProcessor();
let inputPort: MessagePort | null = null;

owner.onmessage = (event: MessageEvent<{ kind: 'connect'; port: MessagePort }>) => {
  if (event.data?.kind !== 'connect' || !(event.data.port instanceof MessagePort) || inputPort) {
    owner.postMessage({ kind: 'connection-error', message: 'Custom evaluator requires one execution port' });
    return;
  }
  inputPort = event.data.port;
  inputPort.onmessage = (job: MessageEvent<CustomInputRequest>) => {
    const request = job.data;
    owner.postMessage({ kind: 'started', id: request?.id, generation: request?.generation });
    let reply: CustomInputReply;
    try {
      reply = processor.sample(
        request,
        (sourceId) => {
          owner.postMessage({
            kind: 'source-started',
            id: request.id,
            generation: request.generation,
            sourceId,
          });
        },
        (sourceId) => {
          owner.postMessage({
            kind: 'source-finished',
            id: request.id,
            generation: request.generation,
            sourceId,
          });
        },
      );
    } catch (error) {
      reply = {
        kind: 'error',
        id: request?.id,
        generation: request?.generation,
        message: error instanceof Error ? error.message : String(error),
      };
    }
    inputPort!.postMessage(
      reply,
      reply.kind === 'result' ? reply.inputs.map((input) => input.values.buffer) : [],
    );
    owner.postMessage({ kind: 'finished', id: request?.id, generation: request?.generation });
  };
  inputPort.start();
  owner.postMessage({ kind: 'connected' });
};
