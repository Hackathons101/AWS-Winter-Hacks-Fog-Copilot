import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Alert, Detection, VisibilityResult } from '@fog/contracts';
import {
  DEFAULT_CONTRAST_SETTINGS,
  DEFAULT_MODEL_URL,
  MODEL_INPUT_SIZE,
  type ContrastSettings,
} from '../config/modelConfig';
import {
  DEFAULT_CONF_THRESHOLD,
  DEFAULT_ROAD_CONTEXT_ENABLED,
  DEFAULT_SHOW_PREPASS_PREVIEW,
  IOU_THRESHOLD,
} from '../config/store';
import {
  clearModelCache,
  isModelCached,
  type ModelLoadProgress,
} from '../inference/modelCache';
import { drawDetections, drawPrepassPreview } from '../outputs/hud';
import {
  fetchPresetRoute,
  ROAD_PRESETS,
  type LoadedRoute,
  type RouteBend,
} from '../inputs/roadPresets';
import {
  Orchestrator,
  type GpsMode,
  type InputSourceMode,
  type RuntimeSettings,
} from '../pipeline/orchestrator';
import type { WorkerTelemetry } from '../workers/messages';
import type { RoadContext, VehicleState } from '@fog/contracts';
import { DefaultAlertArbiter, formatMessage, speedMpsToKmh, type Lang } from '@fog/core';
import { WebAudioEngine } from '../outputs/audioEngine';
import { DEFAULT_RISK_CONFIG } from '../config/riskConfig';
import {
  VirtualDriveMap,
  type VirtualDriveMapHandle,
} from './VirtualDriveMap';

export function App() {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const overlayCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const virtualMapRef = useRef<VirtualDriveMapHandle | null>(null);

  const [modelUrl] = useState(DEFAULT_MODEL_URL);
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
  const [confThreshold, setConfThreshold] = useState(DEFAULT_CONF_THRESHOLD);
  const [showPrepassPreview, setShowPrepassPreview] = useState(DEFAULT_SHOW_PREPASS_PREVIEW);

  const [telemetry, setTelemetry] = useState<WorkerTelemetry | null>(null);
  const [detections, setDetections] = useState<Detection[]>([]);
  const [droppedFrames, setDroppedFrames] = useState(0);
  const [visibilityResult, setVisibilityResult] = useState<VisibilityResult | null>(null);
  const [gpsMode, setGpsMode] = useState<GpsMode>('gps');
  const [vehicleState, setVehicleState] = useState<VehicleState | null>(null);
  const [roadContextEnabled, setRoadContextEnabled] = useState(
    DEFAULT_ROAD_CONTEXT_ENABLED
  );
  const [roadContext, setRoadContext] = useState<RoadContext | null>(null);
  const [selectedPresetId, setSelectedPresetId] = useState<string>(ROAD_PRESETS[0].id);
  const [virtualSpeedKmh, setVirtualSpeedKmh] = useState<number>(ROAD_PRESETS[0].defaultSpeedKmh);
  const [virtualRoute, setVirtualRoute] = useState<LoadedRoute | null>(null);
  const [isLoadingRoute, setIsLoadingRoute] = useState(false);
  const [activeAlert, setActiveAlert] = useState<Alert | null>(null);
  const [audioLang, setAudioLang] = useState<Lang>(DEFAULT_RISK_CONFIG.lang);
  const audioLangRef = useRef(audioLang);
  audioLangRef.current = audioLang;
  // Next bend computed from the OSM route by the map; used when AWS data isn't available
  const [osmBend, setOsmBend] = useState<RouteBend | null>(null);
  const handleOsmBend = useCallback((next: RouteBend | null) => {
    setOsmBend((prev) =>
      prev?.distanceM === next?.distanceM && prev?.radiusM === next?.radiusM ? prev : next
    );
  }, []);

  // Latest settings, read by the orchestrator on every frame without restarting the loop
  const settingsRef = useRef<RuntimeSettings>({
    contrast,
    confThreshold,
    iouThreshold: IOU_THRESHOLD,
    returnPreview: showPrepassPreview,
    roadContextEnabled,
  });
  settingsRef.current = {
    contrast,
    confThreshold,
    iouThreshold: IOU_THRESHOLD,
    returnPreview: showPrepassPreview,
    roadContextEnabled,
  };
  const videoFileUrlRef = useRef<string | null>(null);
  videoFileUrlRef.current = videoFileUrl;

  const audio = useMemo(
    () => new WebAudioEngine({ getLang: () => audioLangRef.current }),
    []
  );

  useEffect(() => {
    void audio.preload(audioLang);
  }, [audio, audioLang]);

  const orchestrator = useMemo(
    () =>
      new Orchestrator(
        {
          onReady: (info) => {
            setWorkerReady(true);
            setTelemetry((prev) => ({
              prepassMs: prev?.prepassMs ?? 0,
              inferMs: prev?.inferMs ?? 0,
              postprocessMs: prev?.postprocessMs ?? 0,
              totalMs: prev?.totalMs ?? 0,
              fps: prev?.fps ?? 0,
              executionProvider: info.executionProvider,
              prepassBackend: info.prepassBackend,
            }));
          },
          onDetectionResult: (result) => {
            setTelemetry(result.telemetry);
            setDetections(result.detections);
            setDroppedFrames(result.droppedFrames);
            drawDetections(overlayCanvasRef.current, videoRef.current, result.detections);
            if (result.previewBitmap) {
              drawPrepassPreview(previewCanvasRef.current, result.previewBitmap);
            }
          },
          onVisibilityResult: setVisibilityResult,
          onVehicleState: setVehicleState,
          onRoadContext: setRoadContext,
          onError: setErrorMsg,
          onAlert: setActiveAlert,
        },
        () => settingsRef.current,
        new DefaultAlertArbiter(),
        audio
      ),
    [audio]
  );

  // Hide the banner when the alert's ttl runs out
  useEffect(() => {
    if (!activeAlert) return;
    const left = Math.max(0, activeAlert.ttlMs - (performance.now() - activeAlert.t));
    const id = window.setTimeout(() => setActiveAlert((a) => (a === activeAlert ? null : a)), left);
    return () => window.clearTimeout(id);
  }, [activeAlert]);

  useEffect(() => {
    void isModelCached(modelUrl).then(setIsCachedLocally);
  }, [modelUrl]);

  // Fetch genuine OpenStreetMap road geometry when Virtual Drive mode or preset changes
  useEffect(() => {
    if (gpsMode !== 'virtual') return;
    const preset = ROAD_PRESETS.find((p) => p.id === selectedPresetId) ?? ROAD_PRESETS[0];
    const controller = new AbortController();
    setIsLoadingRoute(true);
    setErrorMsg(null);
    setRoadContext(null);

    void fetchPresetRoute(preset, controller.signal)
      .then((loaded) => {
        if (!controller.signal.aborted) {
          setVirtualRoute(loaded);
        }
      })
      .catch((err) => {
        if (!controller.signal.aborted) {
          setVirtualRoute(null);
          setErrorMsg(err instanceof Error ? err.message : String(err));
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setIsLoadingRoute(false);
        }
      });

    return () => controller.abort();
  }, [gpsMode, selectedPresetId]);

  const initializeWorkerAndModel = useCallback(async () => {
    setErrorMsg(null);
    setIsInitializing(true);
    setWorkerReady(false);
    try {
      await orchestrator.loadWorkerAndModel(modelUrl, {
        onProgress: setModelProgress,
        onLoaded: (loaded) => {
          setModelSource(loaded.source);
          setIsCachedLocally(true);
          setModelStatus(
            `${(loaded.byteLength / (1024 * 1024)).toFixed(2)} MB (${
              loaded.source === 'cache' ? 'Local Cache Hit' : 'Downloaded from AWS'
            } in ${loaded.loadMs.toFixed(0)} ms)`
          );
        },
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setIsInitializing(false);
    }
  }, [orchestrator, modelUrl]);

  const stopPipeline = useCallback(() => {
    orchestrator.stop();
    setVehicleState(null);
    setRoadContext(null);
    setActiveAlert(null);
    // Clear stale detection state so the HUD doesn't show the last run's results
    setDetections([]);
    setVisibilityResult(null);
    setDroppedFrames(0);
    const overlay = overlayCanvasRef.current;
    overlay?.getContext('2d')?.clearRect(0, 0, overlay.width, overlay.height);
    setIsRunning(false);
  }, [orchestrator]);

  const startPipeline = useCallback(async () => {
    void audio.unlock(); // must run inside the tap, before any await
    setErrorMsg(null);
    if (gpsMode === 'virtual') {
      if (!virtualRoute) {
        setErrorMsg('Please wait for the OpenStreetMap road to finish loading.');
        return;
      }
      if (!orchestrator.isReady()) {
        await initializeWorkerAndModel();
      }
      const video = videoRef.current;
      try {
        await orchestrator.startVirtual(
          virtualRoute,
          virtualSpeedKmh,
          (snap) => {
            virtualMapRef.current?.updateMotion(snap);
          },
          video
            ? { video, mode: inputMode, videoFileUrl }
            : undefined
        );
        setIsRunning(true);
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : String(err));
        stopPipeline();
      }
      return;
    }

    if (!orchestrator.isReady()) {
      await initializeWorkerAndModel();
    }
    const video = videoRef.current;
    if (!video || !orchestrator.isReady()) return; // load failed; error is already shown

    try {
      await orchestrator.start(video, inputMode, videoFileUrl, gpsMode);
      setIsRunning(true);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
      stopPipeline();
    }
  }, [
    orchestrator,
    initializeWorkerAndModel,
    inputMode,
    videoFileUrl,
    gpsMode,
    virtualRoute,
    virtualSpeedKmh,
    stopPipeline,
    audio,
  ]);

  const handleSelectPreset = (presetId: string) => {
    const preset = ROAD_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    if (isRunning) stopPipeline();
    setSelectedPresetId(preset.id);
    setVirtualSpeedKmh(preset.defaultSpeedKmh);
  };

  const handleVirtualSpeedChange = (kmh: number) => {
    setVirtualSpeedKmh(kmh);
    orchestrator.setVirtualSpeedKmh(kmh);
  };

  const handleGpsModeChange = (mode: GpsMode) => {
    if (isRunning) stopPipeline();
    setGpsMode(mode);
  };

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
      orchestrator.dispose();
      if (videoFileUrlRef.current) {
        URL.revokeObjectURL(videoFileUrlRef.current);
      }
    };
  }, [orchestrator]);

  const fpsOk = (telemetry?.fps ?? 0) >= 10;
  const prepassOk = (telemetry?.prepassMs ?? 0) <= 2.5;
  const speedKmh = vehicleState ? speedMpsToKmh(vehicleState.speedMps) : null;
  // Same source rule as the map banner: live AWS data first, otherwise the OSM route bend
  const useLambdaBend =
    roadContext !== null && (roadContext.status === 'ok' || roadContext.status === 'stale');
  const osmActive = gpsMode === 'virtual' && virtualRoute !== null;
  const nextBend = useLambdaBend ? roadContext.nextBend : osmActive ? osmBend : null;
  const bendSource = useLambdaBend ? 'AWS' : 'OSM';
  const bendKnown = useLambdaBend || osmActive;
  const isSharpBend = nextBend !== null && nextBend.radiusM < 150;
  const alertTone =
    activeAlert?.severity === 'critical'
      ? 'critical'
      : activeAlert?.severity === 'caution'
        ? 'caution'
        : 'info';

  return (
    <div className="app-shell">
      <header className="hud-header">
        <div className="hud-title">
          <h1>
            Fog Copilot 
          </h1>
          <p className="subtitle">
            WebGL2 contrast stretch → YOLO ({MODEL_INPUT_SIZE}px) · Visibility estimator (4 Hz)
          </p>
        </div>

        {/* Live readouts live in a dropdown; every cell has a fixed size */}
        <div className="hud-header-actions">
          <div className="audio-language-control">
            <span className="audio-language-label">Audio</span>
            <div className="seg audio-language-toggle" role="group" aria-label="Alert audio language">
              <button
                type="button"
                className={`btn ${audioLang === 'en' ? 'primary' : ''}`}
                aria-pressed={audioLang === 'en'}
                onClick={() => setAudioLang('en')}
              >
                EN
              </button>
              <button
                type="button"
                className={`btn ${audioLang === 'hi' ? 'primary' : ''}`}
                aria-pressed={audioLang === 'hi'}
                onClick={() => setAudioLang('hi')}
              >
                हिन्दी
              </button>
            </div>
          </div>
          <details className="stats-menu">
            <summary>Live stats</summary>
            <div className="stats-panel">
              <div className={`stat-cell ${fpsOk ? 'ok' : 'warn'}`}>
                <span className="stat-label">FPS</span>
                <span className="stat-value">{telemetry ? telemetry.fps.toFixed(1) : '--'}</span>
              </div>
              <div className={`stat-cell ${prepassOk ? 'ok' : 'warn'}`}>
                <span className="stat-label">WebGL prepass</span>
                <span className="stat-value">
                  {telemetry ? `${telemetry.prepassMs.toFixed(2)} ms` : '--'}
                </span>
              </div>
              <div className="stat-cell neutral">
                <span className="stat-label">YOLO</span>
                <span className="stat-value">
                  {telemetry ? `${telemetry.inferMs.toFixed(1)} ms` : '--'}
                </span>
              </div>
              <div className="stat-cell neutral">
                <span className="stat-label">Execution provider</span>
                <span className="stat-value">
                  {telemetry?.executionProvider ?? '--'} / {telemetry?.prepassBackend ?? '--'}
                </span>
              </div>
              <div
                className={`stat-cell ${
                  visibilityResult?.band === 'high'
                    ? 'ok'
                    : visibilityResult?.band === 'low' ||
                        visibilityResult?.band === 'medium' ||
                        visibilityResult?.band === 'unknown'
                      ? 'warn'
                      : 'neutral'
                }`}
              >
                <span className="stat-label">Visibility</span>
                <span className="stat-value">
                  {visibilityResult?.band.toUpperCase() ?? 'UNKNOWN'}
                  {visibilityResult && visibilityResult.band !== 'unknown'
                    ? ` (${Math.round(visibilityResult.confidence * 100)}%)`
                    : ''}
                </span>
              </div>
              <div className="stat-cell neutral">
                <span className="stat-label">Speed</span>
                <span className="stat-value">
                  {speedKmh !== null ? `${speedKmh.toFixed(0)} km/h` : '--'}
                </span>
              </div>
              <div className="stat-cell neutral">
                <span className="stat-label">Heading</span>
                <span className="stat-value">
                  {vehicleState?.headingDeg != null ? `${Math.round(vehicleState.headingDeg)}°` : '--'}
                </span>
              </div>
              <div
                className={`stat-cell ${
                  isSharpBend ? 'warn' : bendKnown ? 'ok' : 'neutral'
                }`}
              >
                <span className="stat-label">{bendKnown ? `Next bend · ${bendSource}` : 'Next bend'}</span>
                <span className="stat-value">
                  {nextBend
                    ? `${nextBend.distanceM}m (R${nextBend.radiusM}m)`
                    : bendKnown
                      ? 'Straight'
                      : !roadContextEnabled
                        ? 'AWS off'
                        : 'Waiting'}
                </span>
              </div>
            </div>
          </details>
        </div>
      </header>

      <main className="stage-grid">
        <section className={`viewport-card ${gpsMode === 'virtual' ? 'split-mode' : ''}`}>
          <div className={gpsMode === 'virtual' ? 'split-stage' : 'single-stage'}>
            <div className="video-wrapper">
              <video ref={videoRef} playsInline muted className="video-feed" />
              <canvas ref={overlayCanvasRef} className="overlay-canvas" />

              {activeAlert && (
                <div role="alert" className={`alert-banner ${alertTone}`}>
                  {formatMessage(activeAlert.messageKey, audioLang)}
                  {activeAlert.params.suggestedKmh != null &&
                    ` · ≤${activeAlert.params.suggestedKmh} km/h`}
                </div>
              )}

              {showPrepassPreview && (
                <div className="pip-preview">
                  <div className="pip-label">
                    YOLO input · {contrast.enabled ? 'Fog-cut on' : 'Raw'}
                  </div>
                  <canvas ref={previewCanvasRef} className="pip-canvas" />
                </div>
              )}

              <div className="hud-bottom-bar">
                <span className="hud-item">
                  <em>Objects</em> {detections.length}
                </span>
                <span className="hud-item">
                  <em>Total</em> {telemetry ? `${telemetry.totalMs.toFixed(1)} ms` : '--'}
                </span>
                <span className="hud-item">
                  <em>Dropped</em> {droppedFrames}
                </span>
                <span className="hud-item wide">
                  <em>GPS</em>{' '}
                  {vehicleState
                    ? `${vehicleState.source.toUpperCase()} ±${Math.round(vehicleState.accuracyM)}m`
                    : gpsMode.toUpperCase()}
                </span>
                <span className="hud-item">
                  <em>Road</em>{' '}
                  {roadContext
                    ? roadContext.status.toUpperCase()
                    : roadContextEnabled
                      ? 'WAIT'
                      : 'OFF'}
                </span>
              </div>
            </div>

            {gpsMode === 'virtual' && (
              <VirtualDriveMap
                ref={virtualMapRef}
                route={virtualRoute}
                isLoading={isLoadingRoute}
                isRunning={isRunning}
                speedKmh={virtualSpeedKmh}
                roadContext={roadContext}
                roadContextEnabled={roadContextEnabled}
                onBendChange={handleOsmBend}
              />
            )}
          </div>
        </section>

        <aside className="controls-card">
          <div className="controls-scroll">
            {/* Model */}
            <details className="panel">
              <summary>
                <span className="panel-title">Model</span>
                <span className={`chip ${isCachedLocally ? 'ok' : 'warn'}`}>
                  {isCachedLocally ? 'Cached' : 'Not cached'}
                </span>
              </summary>
              <div className="panel-body">
                <label className="field-label" htmlFor="model-url">
                  ONNX model URL
                </label>
                <input
                  id="model-url"
                  className="text-input"
                  type="url"
                  value={modelUrl}
                  readOnly
                />
                <div className="row-gap">
                  <button
                    className="btn secondary"
                    onClick={initializeWorkerAndModel}
                    disabled={isInitializing || isRunning}
                  >
                    {isInitializing ? 'Loading model...' : workerReady ? 'Reload model' : 'Load & cache model'}
                  </button>
                  <button
                    className="btn ghost"
                    onClick={handleClearCache}
                    disabled={isInitializing || isRunning}
                  >
                    Clear cache
                  </button>
                </div>
                <div className="meta-text">
                  Cache state:{' '}
                  <strong className={isCachedLocally ? 'text-ok' : 'text-warn'}>
                    {isCachedLocally ? 'Cached on device' : 'Not cached'}
                  </strong>
                  {modelSource !== 'none' && ` · Last load: ${modelSource}`}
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
            </details>

            {/* Source */}
            <section className="panel open-panel">
              <h2 className="panel-title">
                {gpsMode === 'virtual' ? 'Virtual road & speed' : 'Input'}
              </h2>
              <div className="panel-body">
                <span className="field-label">Location source</span>
                <div className="seg">
                  {(['gps', 'virtual', 'off'] as const).map((mode) => (
                    <button
                      key={mode}
                      className={`btn ${gpsMode === mode ? 'primary' : 'ghost'}`}
                      onClick={() => handleGpsModeChange(mode)}
                      disabled={isRunning}
                    >
                      {mode === 'gps' ? 'Live GPS' : mode === 'virtual' ? 'Virtual road' : 'Off'}
                    </button>
                  ))}
                </div>
                <label className="checkbox-row">
                  <input
                    type="checkbox"
                    checked={roadContextEnabled}
                    onChange={(e) => {
                      setRoadContextEnabled(e.target.checked);
                      if (!e.target.checked) setRoadContext(null);
                    }}
                  />
                  Road geometry from AWS (bends ahead)
                </label>

                <span className="field-label">Video source</span>
                <div className="seg">
                  <button
                    className={`btn ${inputMode === 'camera' ? 'primary' : 'ghost'}`}
                    onClick={() => setInputMode('camera')}
                    disabled={isRunning}
                  >
                    Rear camera
                  </button>
                  <label className={`btn ${inputMode === 'video' ? 'primary' : 'ghost'}`}>
                    Upload clip
                    <input
                      type="file"
                      accept="video/*"
                      onChange={handleVideoUpload}
                      hidden
                      disabled={isRunning}
                    />
                  </label>
                  <button
                    className={`btn ${inputMode === 'demo' ? 'primary' : 'ghost'}`}
                    onClick={() => setInputMode('demo')}
                    disabled={isRunning}
                  >
                    Demo clip
                  </button>
                </div>
                {inputMode === 'demo' && (
                  <div className="meta-text">
                    Plays <code>/videos/fog_demo.mp4</code>. Add the file at{' '}
                    <code>app/public/videos/fog_demo.mp4</code> or set{' '}
                    <code>VITE_DEMO_VIDEO_URL</code>.
                  </div>
                )}

                {gpsMode === 'virtual' && (
                  <>
                    <span className="field-label">Road (OpenStreetMap)</span>
                    <div className="preset-list">
                      {ROAD_PRESETS.map((preset) => (
                        <button
                          key={preset.id}
                          type="button"
                          className={`preset-card ${selectedPresetId === preset.id ? 'active' : ''}`}
                          onClick={() => handleSelectPreset(preset.id)}
                          disabled={isRunning}
                        >
                          <div className="preset-title-row">
                            <span className="preset-name">{preset.name}</span>
                            <span className={`preset-tag ${preset.category}`}>
                              {preset.categoryLabel}
                            </span>
                          </div>
                          <span className="preset-sub">
                            {preset.location} — {preset.description}
                          </span>
                        </button>
                      ))}
                    </div>

                    <label className="slider-row">
                      <span>
                        Virtual speed <b>{virtualSpeedKmh} km/h</b>
                      </span>
                      <input
                        type="range"
                        min="20"
                        max="120"
                        step="5"
                        value={virtualSpeedKmh}
                        onChange={(e) => handleVirtualSpeedChange(parseInt(e.target.value, 10))}
                      />
                    </label>
                    <div className="speed-chips">
                      {[30, 50, 70, 90, 110].map((spd) => (
                        <button
                          key={spd}
                          type="button"
                          className={`speed-chip ${virtualSpeedKmh === spd ? 'active' : ''}`}
                          onClick={() => handleVirtualSpeedChange(spd)}
                        >
                          {spd}
                        </button>
                      ))}
                    </div>
                  </>
                )}
              </div>
            </section>

            {/* Fog tuning */}
            <details className="panel" open>
              <summary>
                <span className="panel-title">Fog tuning</span>
              </summary>
              <div className="panel-body">
                <label className="checkbox-row">
                  <input
                    type="checkbox"
                    checked={contrast.enabled}
                    onChange={(e) =>
                      setContrast((c) => ({ ...c, enabled: e.target.checked }))
                    }
                  />
                  WebGL2 contrast prepass (A/B test)
                </label>
                <label className="checkbox-row">
                  <input
                    type="checkbox"
                    checked={showPrepassPreview}
                    onChange={(e) => setShowPrepassPreview(e.target.checked)}
                  />
                  Show YOLO input preview
                </label>

                <label className="slider-row">
                  <span>
                    Contrast <b>{contrast.contrast.toFixed(2)}</b>
                  </span>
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
                  <span>
                    Gamma <b>{contrast.gamma.toFixed(2)}</b>
                  </span>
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
                  <span>
                    Black point <b>{contrast.blackPoint.toFixed(2)}</b>
                  </span>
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
                  <span>
                    Confidence <b>{confThreshold.toFixed(2)}</b>
                  </span>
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
            </details>
          </div>

          {/* Always-visible action area: errors + start/stop */}
          <div className="controls-footer">
            {errorMsg && <div className="error-box">{errorMsg}</div>}
            {!isRunning ? (
              <button
                className="btn start"
                onClick={startPipeline}
                disabled={
                  isInitializing || (gpsMode === 'virtual' && (isLoadingRoute || !virtualRoute))
                }
              >
                {isInitializing
                  ? 'Loading model...'
                  : gpsMode === 'virtual'
                    ? isLoadingRoute
                      ? 'Loading OSM road...'
                      : 'Start drive + detection'
                    : 'Start detection'}
              </button>
            ) : (
              <button className="btn stop" onClick={stopPipeline}>
                Stop
              </button>
            )}
          </div>
        </aside>
      </main>
    </div>
  );
}
export default App;
