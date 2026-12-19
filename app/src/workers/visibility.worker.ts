import type { VisibilityEstimator, VisibilityResult } from '@fog/contracts';
import {
  classifyVisibility,
  extractVisibilityFeatures,
  VisibilitySmoother,
  type VisibilityFeatures,
} from '@fog/core';
import type { VisibilityWorkerRequest, VisibilityWorkerResponse } from './messages';

const canvas = new OffscreenCanvas(160, 120);
const ctx = canvas.getContext('2d', { willReadFrequently: true });
const smoother = new VisibilitySmoother();

let lastDebug:
  | { fogScore: number; rawBand: VisibilityResult['band']; features: VisibilityFeatures }
  | undefined;

const estimator: VisibilityEstimator = {
  async estimate(frame, meta): Promise<VisibilityResult> {
    const startedAt = performance.now();
    try {
      if (!ctx) {
        throw new Error('Could not initialize 2D OffscreenCanvas context');
      }

      if (canvas.width !== frame.width || canvas.height !== frame.height) {
        canvas.width = frame.width;
        canvas.height = frame.height;
      }

      ctx.drawImage(frame, 0, 0);
      const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);

      const features = extractVisibilityFeatures({
        data: imageData.data,
        width: imageData.width,
        height: imageData.height,
      });
      const raw = classifyVisibility(features);
      const smoothed = smoother.push(raw);

      lastDebug = {
        fogScore: raw.fogScore,
        rawBand: raw.band,
        features,
      };

      return {
        frameId: meta.id,
        t: meta.t,
        band: smoothed.band,
        confidence: smoothed.confidence,
        inferMs: performance.now() - startedAt,
      };
    } finally {
      frame.close();
    }
  },
};

self.onmessage = async (event: MessageEvent<VisibilityWorkerRequest>) => {
  const msg = event.data;

  if (msg.type === 'RESET_VISIBILITY') {
    smoother.reset();
    lastDebug = undefined;
    return;
  }

  const { bitmap, meta } = msg;
  try {
    const result = await estimator.estimate(bitmap, meta);
    const response: VisibilityWorkerResponse = {
      type: 'VISIBILITY_RESULT',
      result,
      debug: lastDebug
        ? {
            fogScore: lastDebug.fogScore,
            rawBand: lastDebug.rawBand,
            features: { ...lastDebug.features },
          }
        : undefined,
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