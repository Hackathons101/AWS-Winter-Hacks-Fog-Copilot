# Fog Copilot: Low-Level Design (for the implementing agent)

Phone-based PWA. Estimates visibility, detects hazards on-device, warns by voice. AWS serves the app, road context and logs. The safety path never touches the network.

## Hard rules

1. TypeScript `strict`. pnpm workspaces. Vite.
2. Dependency direction: `contracts` <- `core` <- `app`. `backend` imports only `contracts`. Enforce with ESLint import boundaries.
3. `core` is pure logic: no DOM, no network, no globals. Everything in `core` has Vitest unit tests.
4. Every module exposes one interface from `contracts` and is swappable.
5. Workers talk through Comlink. One `ImageBitmap` copy per worker (a transferred bitmap cannot be reused).
6. No generative image models. No UI text or voice line may say or imply the road is clear.
7. No frames leave the device. No secrets in the repo.
8. Apache-2.0/MIT/BSD models only (no Ultralytics YOLO, it is AGPL).

## Repo structure

```
fog-copilot/
├─ AGENTS.md  README.md  ATTRIBUTIONS.md  LICENSE
├─ pnpm-workspace.yaml  package.json  tsconfig.base.json  .eslintrc.cjs
├─ amplify.yml  customHttp.yml            # COOP/COEP headers for threaded WASM
├─ packages/
│  ├─ contracts/src/                      # types + interfaces only, zero deps
│  │   frame.ts detection.ts visibility.ts vehicle.ts road.ts
│  │   risk.ts alert.ts telemetry.ts config.ts api.ts index.ts
│  └─ core/src/                           # pure logic
│      risk/stoppingDistance.ts  risk/riskEngine.ts
│      tracker/tracker.ts  tracker/distance.ts  tracker/pathFilter.ts
│      visibility/features.ts  visibility/classifier.ts  visibility/smoother.ts
│      alerts/arbiter.ts  alerts/messages.ts
│      geo/curvature.ts  geo/speed.ts
├─ app/
│  ├─ index.html
│  ├─ public/  manifest.webmanifest  models/  audio/en/  audio/hi/  demo-clips/
│  └─ src/
│     main.ts
│     sources/    cameraSource.ts videoFileSource.ts gpsLive.ts gpsReplay.ts
│     pipeline/   dispatcher.ts orchestrator.ts
│     workers/    detection.worker.ts visibility.worker.ts dehaze.worker.ts
│     inference/  ortSession.ts preprocess.ts postprocess.ts
│                 detectors/yoloxNano.ts  dehazers/aodNet.ts
│     context/    vehicleState.ts roadContext.ts
│     outputs/    audioEngine.ts hud.ts
│     telemetry/  logger.ts uploader.ts
│     config/     defaults.ts flags.ts store.ts
│     ui/         App.tsx Onboarding.tsx Drive.tsx DemoMode.tsx
│     sw/         service-worker.ts
├─ backend/
│  ├─ template.yaml                       # SAM: HTTP API, 2 Lambdas, DynamoDB, IAM, budget alarm
│  └─ src/ handlers/roadContext.ts  handlers/ingest.ts  lib/validate.ts  lib/geo.ts
│     tests/
├─ models/    export/*.py  requirements.txt  README.md   # PyTorch -> ONNX -> FP16/INT8
├─ eval/      clips/  labels/  run_compare.py  report.md # raw vs dehazed vs CLAHE; band accuracy
├─ scripts/   gen_audio_polly.ts  check_secrets.sh
└─ docs/      architecture.md  limitations.md
```

## Contracts (`packages/contracts`)

```ts
type Ms = number;                                  // epoch ms
type Cls = 'car'|'truck'|'bus'|'two_wheeler'|'person'|'animal'|'auto_rickshaw';
type VisBand = 'low'|'medium'|'high'|'unknown';    // <50 m | 50-150 m | >150 m | cannot assess
type Severity = 'none'|'info'|'caution'|'critical';

interface FrameMeta { id: number; t: Ms; w: number; h: number }
interface Detection { cls: Cls; box: [x: number, y: number, w: number, h: number]; conf: number } // box normalised 0..1
interface DetectionResult { frameId: number; t: Ms; detections: Detection[]; inferMs: number }
interface VisibilityResult { frameId: number; t: Ms; band: VisBand; confidence: number; inferMs: number }
interface VehicleState { t: Ms; lat: number; lon: number; speedMps: number|null; headingDeg: number|null;
                         accuracyM: number; source: 'gps'|'replay'|'derived' }
interface RoadContext { t: Ms; status: 'ok'|'stale'|'unavailable'; nextBend: { distanceM: number; radiusM: number }|null }
interface TrackedObject { id: number; cls: Cls; box: Detection['box']; distM: number|null;
                          closingMps: number|null; ttcS: number|null; inPath: boolean; stopped: boolean }
interface RiskAssessment { t: Ms; severity: Severity;
                           reason: 'speed_vs_visibility'|'hazard_ahead'|'stopped_vehicle'|'bend_ahead'|'sensor_failure';
                           stoppingDistM: number; visibleDistM: number; suggestedSpeedKmh?: number; hazards: TrackedObject[] }
interface Alert { id: string; severity: Severity; messageKey: string; params: Record<string, number|string>; t: Ms; ttlMs: number }
interface TelemetryEvent { t: Ms; type: 'alert'|'perf'|'error'; data: Record<string, unknown> }
interface Config { lang: 'en'|'hi'; sensitivity: number;
                   flags: { dehaze: boolean; roadContext: boolean; telemetry: boolean };
                   thresholds: Thresholds }

// Module interfaces
interface FrameSource         { start(cb: (f: ImageBitmap, m: FrameMeta) => void): Promise<void>; stop(): void }
interface GpsSource           { start(cb: (s: VehicleState) => void): Promise<void>; stop(): void }
interface Detector            { init(model: string): Promise<void>; detect(f: ImageBitmap, m: FrameMeta): Promise<DetectionResult> }
interface VisibilityEstimator { estimate(f: ImageBitmap, m: FrameMeta): Promise<VisibilityResult> }
interface Dehazer             { enhance(f: ImageBitmap): Promise<ImageBitmap> }
interface RoadContextProvider { get(v: VehicleState): Promise<RoadContext> }
interface RiskEngine          { assess(i: { objects: TrackedObject[]; vis: VisibilityResult; vehicle: VehicleState;
                                            road: RoadContext; cfg: Config }): RiskAssessment }
interface AlertArbiter        { push(r: RiskAssessment): Alert | null }
interface AudioEngine         { unlock(): Promise<void>; play(a: Alert): void; stopAll(): void }
interface Hud                 { render(s: { frame?: ImageBitmap; objects: TrackedObject[]; vis: VisBand;
                                            speedKmh: number|null; alert: Alert|null }): void }
interface TelemetrySink       { log(e: TelemetryEvent): void; flush(): Promise<void> }
```

## Modules: input -> output

| Module | Input | Output | Notes / budget |
| --- | --- | --- | --- |
| `cameraSource` | `getUserMedia` stream | `ImageBitmap` + `FrameMeta` | Rear camera, 640x480 target, `requestVideoFrameCallback` |
| `videoFileSource` | video file/URL | same as above | Used for demo mode and tests |
| `gpsLive` | Geolocation `watchPosition` | `VehicleState` | If `speed` is null, derive from distance/time (`source:'derived'`) |
| `gpsReplay` | JSON track | `VehicleState` | Deterministic tests and demo |
| `dispatcher` | frames | latest frame to each worker | Latest-frame-only; drop if worker busy; never queue |
| `detection.worker` | `ImageBitmap` | `DetectionResult` | Letterbox 320x320, conf 0.35, NMS IoU 0.45; p95 <= 150 ms |
| `visibility.worker` | `ImageBitmap` | `VisibilityResult` | 3-5 Hz; works with dehazing off; see below |
| `dehaze.worker` | `ImageBitmap` | `ImageBitmap` | <= 5 FPS; skipped when flag off or band is `high`; display only |
| `tracker` | `DetectionResult[]`, `VehicleState` | `TrackedObject[]` | IoU association, id per object, smoothed `distM`, `closingMps` |
| `pathFilter` | `Detection` | `inPath: boolean` | Trapezoid: bottom 20-80% of width at y=1.0, 40-60% at y=0.5; test box bottom-centre |
| `vehicleState` | `GpsSource` | latest `VehicleState` | Holds last value and its age |
| `roadContext` | `VehicleState` | `RoadContext` | Calls backend at most every 5 s; failure -> `unavailable`, bend warnings off |
| `riskEngine` | objects, vis, vehicle, road, cfg | `RiskAssessment` | Pure function; runs at 10 Hz on latest inputs |
| `arbiter` | `RiskAssessment` | `Alert \| null` | See rules below |
| `audioEngine` | `Alert` | sound | Pre-cached MP3 by `messageKey` + lang; Web Speech fallback; unlocked by "Start trip" tap |
| `hud` | state | canvas/DOM | Speed, band, boxes, alert; text >= 32 px |
| `logger` | events | batched `POST /telemetry` | Flush every 20 s, only online, drop on failure; never frames |
| `config/store` | defaults + localStorage | `Config` | Flags: `dehaze`, `roadContext`, `telemetry` |
| `orchestrator` | all of the above | wires the 10 Hz loop | Only place that knows every module |

## Logic specs

**Stopping distance** (`core/risk`): `d = v * 1.5 + v^2 / (2 * 3.5)` with `v` in m/s. Constants live in `Thresholds`.

**Visible distance by band:** low 40 m, medium 90 m, high 150 m, unknown 40 m (conservative).

**Severity:**
- `critical`: stopping distance > visible distance, or an in-path object with `ttcS < 3`, or sensor failure
- `caution`: stopping distance > 0.7 x visible distance, or a bend within 8 s at current speed with band low/medium
- `info`: band is `low` and speed is within the safe range
- `none`: otherwise (this is *not* announced as "clear")

**Monocular distance:** `dist = focalPx * realHeightM / boxHeightPx`. Heights: car 1.5, truck 3.0, bus 3.0, two_wheeler 1.5, person 1.7. Focal length from config. `stopped = abs(closingMps - egoSpeed) < 0.15 * egoSpeed`.

**Visibility pipeline:**
- `features.ts`: `[lumaStd, edgeDensity, darkChannelMean, darkChannelP95, upperHalfBrightness, meanSaturation]`
- `classifier.ts`: logistic regression, weights in `public/models/visibility.json`. Replaceable by a CNN behind the same interface.
- `smoother.ts`: median over ~15 samples; a band changes only after 3 consecutive agreeing samples; `unknown` if mean luma < 0.1 or > 0.9, or edge density is near zero.

**Arbiter:** priority `critical > caution > info`. Escalate immediately; de-escalate only after 3 s stable. Cooldown 10 s per `messageKey`. Critical interrupts audio in progress. If no `DetectionResult` arrives for > 1 s, emit `sensor_failure` (critical, "Cannot assess road, slow down").

**Road curvature:** Menger curvature over consecutive polyline points; `radiusM` = 1/curvature; bend if radius < 150 m (configurable); warn when `distanceM / speed <= 8 s`.

## Backend (`backend/`)

| Endpoint | Request | Response |
| --- | --- | --- |
| `POST /road-context` | `{lat, lon, headingDeg, lookaheadM}` | `{nextBend: {distanceM, radiusM} \| null, source}` |
| `POST /telemetry` | `{deviceId, events: TelemetryEvent[<=50]}` | `202 {accepted: n}` |

- DynamoDB table `TripLog`: PK `deviceId` (rotating anonymous id), SK `t`, `ttl` (1 day). Check expiry at read time too.
- API Gateway throttling on; payload validation in `lib/validate.ts`; least-privilege IAM per Lambda; everything defined in `template.yaml` (`sam deploy`).

## Build order for the agent

1. `contracts`, then `core` with unit tests (stopping distance, path filter, smoother, arbiter, curvature).
2. `videoFileSource` -> `detection.worker` -> `hud` boxes; show FPS.
3. `visibility.worker` + `smoother`; `dehaze.worker` behind the flag.
4. `gpsReplay`/`gpsLive`, `tracker`, `riskEngine`, `arbiter`, `audioEngine`. Verify an alert in airplane mode.
5. `cameraSource`, onboarding, service worker caching.
6. `backend/` + `roadContext` + `telemetry`.
7. `eval/` scripts, README, ATTRIBUTIONS.

## Acceptance (matches the requirements doc)

- Detection p95 <= 150 ms, >= 10 FPS on the demo phone; frame to alert start p95 <= 500 ms.
- Full single-car loop works offline.
- Each module can be swapped by changing one import in `orchestrator.ts`.
