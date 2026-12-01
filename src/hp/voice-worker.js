import { recognize } from './voice.js';
import bank from './voice-bank.json' with { type: 'json' };

self.onmessage = ({ data: { id, pcm, start, submittedAt } }) => {
  const began = performance.now();
  const result = recognize(pcm, bank);
  self.postMessage({ ...result, attemptId: id, endAt: start + (result.voicedEndMs ?? 0), submittedAt, inferenceMs: performance.now() - began });
};
