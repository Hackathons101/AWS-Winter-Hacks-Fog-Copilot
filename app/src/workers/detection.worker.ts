import * as ort from 'onnxruntime-web/webgpu';
import type { DetectionWorkerRequest, DetectionWorkerResponse } from './messages';
import { FogContrastPreprocessor } from '../inference/webglPreprocess';
import { postprocessYolo } from '../inference/yoloPostprocess';

let session: ort.InferenceSession | null = null;
let preprocessor: FogContrastPreprocessor | null = null;
let inputName = 'images';
let inputSize = 320;
let activeProvider = 'wasm';

// Rolling FPS calculation over recent frames
const frameTimestamps: number[] = [];

function computeRollingFps(now: number): number {
  frameTimestamps.push(now);
  while (frameTimestamps.length > 20) {
    frameTimestamps.shift();
  }
  if (frameTimestamps.length < 2) return 0;
  const elapsed = frameTimestamps[frameTimestamps.length - 1] - frameTimestamps[0];
  if (elapsed <= 0) return 0;
  return ((frameTimestamps.length - 1) * 1000) / elapsed;
}

async function initWorker(
  modelBuffer: ArrayBuffer,
  targetSize: number,
  origin: string,
  crossOriginIsolated: boolean
): Promise<void> {
  const t0 = performance.now();
  inputSize = targetSize;

  ort.env.wasm.wasmPaths = `${origin}/ort/`;
  ort.env.wasm.numThreads = crossOriginIsolated ? 4 : 1;
  ort.env.logLevel = 'error';

  preprocessor = new FogContrastPreprocessor(inputSize);

  const bytes = new Uint8Array(modelBuffer);

  try {
    session = await ort.InferenceSession.create(bytes, {
      executionProviders: ['webgpu', 'wasm'],
      graphOptimizationLevel: 'all',
    });
    activeProvider = 'webgpu' in navigator ? 'webgpu' : 'wasm';
  } catch {
    session = await ort.InferenceSession.create(bytes, {
      executionProviders: ['wasm'],
      graphOptimizationLevel: 'all',
    });
    activeProvider = 'wasm';
  }

  inputName = session.inputNames[0] ?? 'images';

  // Warmup pass so shader/kernel compilation doesn't skew first live frame FPS
  const dummy = new ort.Tensor(
    'float32',
    new Float32Array(3 * inputSize * inputSize),
    [1, 3, inputSize, inputSize]
  );
  await session.run({ [inputName]: dummy });

  const response: DetectionWorkerResponse = {
    type: 'READY',
    executionProvider: activeProvider,
    prepassBackend: preprocessor.backend,
    initMs: performance.now() - t0,
  };
  self.postMessage(response);
}

async function detectFrame(
  req: Extract<DetectionWorkerRequest, { type: 'DETECT' }>
): Promise<void> {
  const { meta, bitmap, contrast, confThreshold, iouThreshold, returnPreview } = req;

  if (!session || !preprocessor) {
    bitmap.close();
    throw new Error('Worker not initialized');
  }

  const frameStart = performance.now();

  // 1. <2 ms WebGL2 Contrast/Gamma Stretch + Letterbox
  const prep = preprocessor.process(bitmap, contrast, returnPreview);
  bitmap.close();

  // 2. YOLO Inference
  const inferStart = performance.now();
  const inputTensor = new ort.Tensor('float32', prep.tensorData, [
    1,
    3,
    inputSize,
    inputSize,
  ]);
  const outputs = await session.run({ [inputName]: inputTensor });
  const inferMs = performance.now() - inferStart;

  // 3. Postprocess (NMS + un-letterbox)
  const postStart = performance.now();
  const outKey = session.outputNames[0];
  const outTensor = outputs[outKey];
  const outData =
    outTensor.data instanceof Float32Array
      ? outTensor.data
      : Float32Array.from(outTensor.data as ArrayLike<number>);

  const detections = postprocessYolo(
    outData,
    outTensor.dims,
    prep.letterbox,
    confThreshold,
    iouThreshold
  );
  const postprocessMs = performance.now() - postStart;
  const totalMs = performance.now() - frameStart;
  const fps = computeRollingFps(performance.now());

  const response: DetectionWorkerResponse = {
    type: 'RESULT',
    frameId: meta.id,
    detections,
    telemetry: {
      prepassMs: prep.prepassMs,
      inferMs,
      postprocessMs,
      totalMs,
      fps,
      executionProvider: activeProvider,
      prepassBackend: prep.backend,
    },
    previewBitmap: prep.previewBitmap,
  };

  const transferables: Transferable[] = [];
  if (prep.previewBitmap) {
    transferables.push(prep.previewBitmap);
  }
  self.postMessage(response, transferables);
}

self.onmessage = async (event: MessageEvent<DetectionWorkerRequest>) => {
  const msg = event.data;
  try {
    if (msg.type === 'INIT') {
      await initWorker(
        msg.modelBuffer,
        msg.inputSize,
        msg.origin,
        msg.crossOriginIsolated
      );
    } else if (msg.type === 'DETECT') {
      await detectFrame(msg);
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const errRes: DetectionWorkerResponse = { type: 'ERROR', message };
    self.postMessage(errRes);
  }
};
