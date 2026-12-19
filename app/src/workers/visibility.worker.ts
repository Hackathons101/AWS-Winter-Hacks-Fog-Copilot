import type { VisibilityEstimator, VisibilityResult, VisBand } from '@fog/contracts';
import type { VisibilityWorkerRequest, VisibilityWorkerResponse } from './messages';

const estimator: VisibilityEstimator = {
  async estimate(frame, meta): Promise<VisibilityResult> {
    const startedAt = performance.now();
    try {
      return {
        frameId: meta.id,
        t: meta.t,
        band: "low" as VisBand,
        confidence: 0,
        inferMs: performance.now() - startedAt,
      };
    } finally {
      frame.close();
    }
  },
};

self.onmessage = async (event: MessageEvent<VisibilityWorkerRequest>) => {
  const { bitmap, meta } = event.data;
  try {
    const result = await estimator.estimate(bitmap, meta);
    const response: VisibilityWorkerResponse = {
      type: 'VISIBILITY_RESULT',
      result,
    };
    self.postMessage(response);
  } catch (error) {
    const response: VisibilityWorkerResponse = {
      type: 'VISIBILITY_ERROR',
      frameId: meta.id,
      message: error instanceof Error ? error.message : String(error),
    };
    self.postMessage(response);
  }
};
