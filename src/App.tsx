import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  DEFAULT_CONTRAST_SETTINGS,
  DEFAULT_MODEL_URL,
  MODEL_INPUT_SIZE,
  type ContrastSettings,
} from './config/modelConfig';
import { FrameDispatcher } from './services/frameDispatcher';
import {
  clearModelCache,
  isModelCached,
  loadModelWithCache,
  type ModelLoadProgress,
} from './services/modelCache';
import type {
  DetectionBox,
  WorkerInitRequest,
  WorkerResponse,
  WorkerTelemetry,
} from './types/messages';

type InputSourceMode = 'camera' | 'video';

export function App() {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const overlayCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const workerRef = useRef<Worker | null>(null);
  const dispatcherRef = useRef<FrameDispatcher | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const wakeLockRef = useRef<WakeLockSentinel | null>(null);

  const [modelUrl, setModelUrl] = useState(DEFAULT_MODEL_URL);
  const [modelStatus, setModelStatus] = useState<string>('Not loaded');
  const [modelSource, setModelSource] = useState<'none' | 'cache' | 'network'>('none');
  const [modelProgress, setModelProgress] = useState<ModelLoadProgress | null>(null);
  const [isCachedLocally, setIsCachedLocally] = useState(false);
  const [workerReady, setWorkerReady] = useState(false);
  const [isInitializing, setIsInitializing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [inputMode, setInputMode] = useState<InputSourceMode>('camera');
  const [isRunning, setIsRunning] = useState(false);
  const [videoFileUrl, setVideoFileUrl] = useState<string | null>(null);

  const [contrast, setContrast] = useState<ContrastSettings>(DEFAULT_CONTRAST_SETTINGS);
  const [confThreshold, setConfThreshold] = useState(0.35);
  const [showPrepassPreview, setShowPrepassPreview] = useState(true);

  const [telemetry, setTelemetry] = useState<WorkerTelemetry | null>(null);
  const [detections, setDetections] = useState<DetectionBox[]>([]);
  const [droppedFrames, setDroppedFrames] = useState(0);

  // Refs read by FrameDispatcher without restarting the loop
  const contrastRef = useRef(contrast);
  contrastRef.current = contrast;
  const confRef = useRef(confThreshold);
  confRef.current = confThreshold;
  const showPreviewRef = useRef(showPrepassPreview);
  showPreviewRef.current = showPrepassPreview;
  const videoFileUrlRef = useRef<string | null>(null);
  videoFileUrlRef.current = videoFileUrl;

  useEffect(() => {
    void isModelCached(modelUrl).then(setIsCachedLocally);
  }, [modelUrl]);

  const drawDetections = useCallback((boxes: DetectionBox[]) => {
    const canvas = overlayCanvasRef.current;
    const video = videoRef.current;
    if (!canvas || !video) return;

    const vw = video.videoWidth || 1280;
    const vh = video.videoHeight || 720;
    if (canvas.width !== vw || canvas.height !== vh) {
      canvas.width = vw;
      canvas.height = vh;
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    ctx.lineWidth = Math.max(2, Math.round(vw / 320));
    ctx.font = `600 ${Math.max(14, Math.round(vw / 42))}px system-ui, sans-serif`;

    for (const box of boxes) {
      const x = box.x * vw;
      const y = box.y * vh;
      const w = box.width * vw;
      const h = box.height * vh;

      const color = box.isRoadHazard ? '#22d3ee' : '#a3e635';
      ctx.strokeStyle = color;
      ctx.strokeRect(x, y, w, h);

      const text = `${box.label} ${Math.round(box.score * 100)}%`;
      const textWidth = ctx.measureText(text).width;
      const pad = 6;
      const labelH = Math.max(20, Math.round(vw / 34));
      const labelY = Math.max(0, y - labelH);

      ctx.fillStyle = 'rgba(7, 11, 18, 0.82)';
      ctx.fillRect(x, labelY, textWidth + pad * 2, labelH);

      ctx.fillStyle = color;
      ctx.fillText(text, x + pad, labelY + labelH - 6);
    }
  }, []);

  const drawPrepassPreview = useCallback((bitmap: ImageBitmap) => {
    const canvas = previewCanvasRef.current;
    if (!canvas) {
      bitmap.close();
      return;
    }
    if (canvas.width !== bitmap.width || canvas.height !== bitmap.height) {
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
    }
    const ctx = canvas.getContext('2d');
    ctx?.drawImage(bitmap, 0, 0);
    bitmap.close();
  }, []);

  const initializeWorkerAndModel = useCallback(async () => {
    setErrorMsg(null);
    setIsInitializing(true);
    setWorkerReady(false);

    try {
      workerRef.current?.terminate();
      const worker = new Worker(
        new URL('./workers/detection.worker.ts', import.meta.url),
        { type: 'module' }
      );
      workerRef.current = worker;

      const loaded = await loadModelWithCache(modelUrl, (prog) => {
        setModelProgress(prog);
      });

      setModelSource(loaded.source);
      setIsCachedLocally(true);
      setModelStatus(
        `${(loaded.byteLength / (1024 * 1024)).toFixed(2)} MB (${
          loaded.source === 'cache' ? 'Local Cache Hit' : 'Downloaded from AWS'
        } in ${loaded.loadMs.toFixed(0)} ms)`
      );

      await new Promise<void>((resolve, reject) => {
        worker.onmessage = (event: MessageEvent<WorkerResponse>) => {
          const msg = event.data;
          if (msg.type === 'READY') {
            setWorkerReady(true);
            setTelemetry((prev) => ({
              prepassMs: prev?.prepassMs ?? 0,
              inferMs: prev?.inferMs ?? 0,
              postprocessMs: prev?.postprocessMs ?? 0,
              totalMs: prev?.totalMs ?? 0,
              fps: prev?.fps ?? 0,
              executionProvider: msg.executionProvider,
              prepassBackend: msg.prepassBackend,
            }));
            resolve();
          } else if (msg.type === 'RESULT') {
            dispatcherRef.current?.markWorkerIdle();
            setTelemetry(msg.telemetry);
            setDetections(msg.detections);
            setDroppedFrames(dispatcherRef.current?.getDroppedFrames() ?? 0);
            drawDetections(msg.detections);
            if (msg.previewBitmap) {
              drawPrepassPreview(msg.previewBitmap);
            }
          } else if (msg.type === 'ERROR') {
            dispatcherRef.current?.markWorkerIdle();
            setErrorMsg(msg.message);
            reject(new Error(msg.message));
          }
        };

        worker.onerror = (err) => {
          const message = err.message || 'Worker crashed';
          setErrorMsg(message);
          reject(new Error(message));
        };

        const initMsg: WorkerInitRequest = {
          type: 'INIT',
          modelBuffer: loaded.buffer,
          inputSize: MODEL_INPUT_SIZE,
          origin: window.location.origin,
          crossOriginIsolated: window.crossOriginIsolated,
        };
        worker.postMessage(initMsg, [loaded.buffer]);
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setIsInitializing(false);
    }
  }, [drawDetections, drawPrepassPreview, modelUrl]);

  const stopPipeline = useCallback(() => {
    dispatcherRef.current?.stop();
    dispatcherRef.current = null;
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (wakeLockRef.current) {
      void wakeLockRef.current.release().catch(() => undefined);
      wakeLockRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.pause();
      videoRef.current.srcObject = null;
    }
    setIsRunning(false);
  }, []);

  const startPipeline = useCallback(async () => {
    setErrorMsg(null);
    if (!workerReady || !workerRef.current) {
      await initializeWorkerAndModel();
    }
    if (!workerRef.current || !videoRef.current) return;

    const video = videoRef.current;

    try {
      if (inputMode === 'camera') {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: {
            facingMode: { ideal: 'environment' },
            width: { ideal: 1280 },
            height: { ideal: 720 },
            frameRate: { ideal: 30, min: 15 },
          },
        });
        streamRef.current = stream;
        video.removeAttribute('src');
        video.load();
        video.srcObject = stream;
        await video.play();
      } else {
        if (!videoFileUrl) {
          setErrorMsg('Please select a foggy dashcam MP4/WebM video file first.');
          return;
        }
        video.srcObject = null;
        video.src = videoFileUrl;
        video.loop = true;
        video.muted = true;
        await video.play();
      }

      if ('wakeLock' in navigator) {
        wakeLockRef.current = await navigator.wakeLock
          .request('screen')
          .catch(() => null);
      }

      const dispatcher = new FrameDispatcher({
        video,
        worker: workerRef.current,
        getContrast: () => contrastRef.current,
        getThresholds: () => ({ conf: confRef.current, iou: 0.45 }),
        getReturnPreview: () => showPreviewRef.current,
      });
      dispatcherRef.current = dispatcher;
      dispatcher.start();
      setIsRunning(true);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
      stopPipeline();
    }
  }, [
    initializeWorkerAndModel,
    inputMode,
    stopPipeline,
    videoFileUrl,
    workerReady,
  ]);

  const handleVideoUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (videoFileUrl) URL.revokeObjectURL(videoFileUrl);
    setVideoFileUrl(URL.createObjectURL(file));
    setInputMode('video');
    e.target.value = '';
  };

  const handleClearCache = async () => {
    await clearModelCache();
    setIsCachedLocally(false);
    setModelSource('none');
    setModelStatus('Cache cleared — next load will fetch from AWS/origin');
  };

  useEffect(() => {
    return () => {
      stopPipeline();
      workerRef.current?.terminate();
      workerRef.current = null;
      if (videoFileUrlRef.current) {
        URL.revokeObjectURL(videoFileUrlRef.current);
      }
    };
  }, [stopPipeline]);

  const fpsOk = (telemetry?.fps ?? 0) >= 10;
  const prepassOk = (telemetry?.prepassMs ?? 0) <= 2.5;

  return (
    <div className="app-shell">
      <header className="hud-header">
        <div>
          <h1>Fog Copilot · Phase 0</h1>
          <p className="subtitle">
            Worker 1: WebGL2 Contrast/Gamma Stretch → YOLOv11n/v8n ({MODEL_INPUT_SIZE}px)
          </p>
        </div>
        <div className="status-pills">
          <span className={`pill ${fpsOk ? 'ok' : 'warn'}`}>
            FPS: {telemetry ? telemetry.fps.toFixed(1) : '--'}
          </span>
          <span className={`pill ${prepassOk ? 'ok' : 'warn'}`}>
            WebGL Prepass: {telemetry ? `${telemetry.prepassMs.toFixed(2)} ms` : '--'}
          </span>
          <span className="pill neutral">
            YOLO: {telemetry ? `${telemetry.inferMs.toFixed(1)} ms` : '--'}
          </span>
          <span className="pill neutral">
            EP: {telemetry?.executionProvider ?? '--'} / {telemetry?.prepassBackend ?? '--'}
          </span>
        </div>
      </header>

      <main className="stage-grid">
        <section className="viewport-card">
          <div className="video-wrapper">
            <video ref={videoRef} playsInline muted className="video-feed" />
            <canvas ref={overlayCanvasRef} className="overlay-canvas" />

            {showPrepassPreview && (
              <div className="pip-preview">
                <div className="pip-label">
                  YOLO Input ({contrast.enabled ? 'WebGL Fog-Cut ON' : 'RAW'})
                </div>
                <canvas ref={previewCanvasRef} className="pip-canvas" />
              </div>
            )}

            <div className="hud-bottom-bar">
              <span>Objects: {detections.length}</span>
              <span>
                Total Frame: {telemetry ? `${telemetry.totalMs.toFixed(1)} ms` : '--'}
              </span>
              <span>Dropped (Mailbox): {droppedFrames}</span>
            </div>
          </div>
        </section>

        <aside className="controls-card">
          <div className="panel-section">
            <h2>1. AWS Model Weights & Cache</h2>
            <label className="field-label" htmlFor="model-url">
              ONNX Model URL (S3 / CloudFront or local)
            </label>
            <input
              id="model-url"
              className="text-input"
              type="url"
              value={modelUrl}
              onChange={(e) => setModelUrl(e.target.value)}
              disabled={isRunning || isInitializing}
            />
            <div className="row-gap">
              <button
                className="btn secondary"
                onClick={initializeWorkerAndModel}
                disabled={isInitializing || isRunning}
              >
                {isInitializing ? 'Loading Model...' : workerReady ? 'Reload Model' : 'Load & Cache Model'}
              </button>
              <button
                className="btn ghost"
                onClick={handleClearCache}
                disabled={isInitializing || isRunning}
              >
                Clear Cache
              </button>
            </div>
            <div className="meta-text">
              Cache State:{' '}
              <strong className={isCachedLocally ? 'text-ok' : 'text-warn'}>
                {isCachedLocally ? 'CACHED ON DEVICE' : 'NOT CACHED'}
              </strong>
              {modelSource !== 'none' && ` · Last load: ${modelSource.toUpperCase()}`}
            </div>
            {modelProgress && modelProgress.status === 'downloading' && (
              <div className="meta-text">
                Downloading: {(modelProgress.loadedBytes / (1024 * 1024)).toFixed(2)} MB
                {modelProgress.totalBytes
                  ? ` / ${(modelProgress.totalBytes / (1024 * 1024)).toFixed(2)} MB`
                  : ''}
              </div>
            )}
            <div className="meta-text">{modelStatus}</div>
          </div>

          <div className="panel-section">
            <h2>2. Video Input & Start</h2>
            <div className="row-gap">
              <button
                className={`btn ${inputMode === 'camera' ? 'primary' : 'ghost'}`}
                onClick={() => setInputMode('camera')}
                disabled={isRunning}
              >
                Rear Camera
              </button>
              <label className={`btn ${inputMode === 'video' ? 'primary' : 'ghost'}`}>
                Upload Fog Clip
                <input
                  type="file"
                  accept="video/*"
                  onChange={handleVideoUpload}
                  hidden
                  disabled={isRunning}
                />
              </label>
            </div>
            <div className="row-gap">
              {!isRunning ? (
                <button
                  className="btn start"
                  onClick={startPipeline}
                  disabled={isInitializing}
                >
                  Start Detection
                </button>
              ) : (
                <button className="btn stop" onClick={stopPipeline}>
                  Stop
                </button>
              )}
            </div>
          </div>

          <div className="panel-section">
            <h2>3. WebGL2 Fog Contrast / Gamma Stretch</h2>
            <label className="checkbox-row">
              <input
                type="checkbox"
                checked={contrast.enabled}
                onChange={(e) =>
                  setContrast((c) => ({ ...c, enabled: e.target.checked }))
                }
              />
              Enable WebGL2 Contrast Prepass (A/B Test)
            </label>
            <label className="checkbox-row">
              <input
                type="checkbox"
                checked={showPrepassPreview}
                onChange={(e) => setShowPrepassPreview(e.target.checked)}
              />
              Show YOLO Input PiP Preview
            </label>

            <label className="slider-row">
              <span>Contrast ({contrast.contrast.toFixed(2)})</span>
              <input
                type="range"
                min="1.0"
                max="2.5"
                step="0.05"
                value={contrast.contrast}
                onChange={(e) =>
                  setContrast((c) => ({ ...c, contrast: parseFloat(e.target.value) }))
                }
              />
            </label>

            <label className="slider-row">
              <span>Gamma ({contrast.gamma.toFixed(2)})</span>
              <input
                type="range"
                min="0.6"
                max="2.0"
                step="0.05"
                value={contrast.gamma}
                onChange={(e) =>
                  setContrast((c) => ({ ...c, gamma: parseFloat(e.target.value) }))
                }
              />
            </label>

            <label className="slider-row">
              <span>Black Point ({contrast.blackPoint.toFixed(2)})</span>
              <input
                type="range"
                min="0.0"
                max="0.35"
                step="0.01"
                value={contrast.blackPoint}
                onChange={(e) =>
                  setContrast((c) => ({ ...c, blackPoint: parseFloat(e.target.value) }))
                }
              />
            </label>

            <label className="slider-row">
              <span>Confidence ({confThreshold.toFixed(2)})</span>
              <input
                type="range"
                min="0.15"
                max="0.75"
                step="0.05"
                value={confThreshold}
                onChange={(e) => setConfThreshold(parseFloat(e.target.value))}
              />
            </label>
          </div>

          {errorMsg && <div className="error-box">{errorMsg}</div>}
        </aside>
      </main>
    </div>
  );
}
export default App;
