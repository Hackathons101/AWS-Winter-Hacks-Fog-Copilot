# `@fog/contracts` — Shared Data & Interface Contracts

> **Location:** `packages/contracts`  
> **Purpose:** Defines the shared TypeScript types, data shapes, and component interfaces that connect every part of **Fog Copilot**—the browser app, workers, core algorithms, and backend APIs—without containing any runtime logic.

---

## Why This Package Exists

Fog Copilot combines several independent modules (camera input, object detection, visibility estimation, GPS, road-bend lookup, tracking, risk assessment, alerts, HUD, and audio). `@fog/contracts` acts as the **single source of truth** for how those modules talk to each other.

Because it only exports types and interfaces:
- Modules can be built, tested, and swapped independently (for example, replacing live GPS with a virtual drive replay, or swapping `LiteTracker` for a full distance-estimating tracker).
- Changes to data shapes are caught at compile time across the entire workspace.
- Zero runtime bundle weight is added to the app.

---

## High-Level Architecture

The diagram below shows how `@fog/contracts` sits at the boundary between every stage of the Fog Copilot pipeline.

```mermaid
flowchart LR
    subgraph Inputs["Inputs"]
        FS["FrameSource\n(frame.ts)"]
        GPS["GpsSource\n(vehicle.ts)"]
        RCP["RoadContextProvider\n(road.ts)"]
        CFG["Config\n(config.ts)"]
    end

    subgraph Perception["Perception"]
        DH["Dehazer\n(frame.ts)"]
        DET["Detector\n(detection.ts)"]
        VIS["VisibilityEstimator\n(visibility.ts)"]
    end

    subgraph Brain["Tracking & Decision"]
        TRK["Tracker\n(tracker.ts)"]
        RSK["RiskEngine\n(risk.ts)"]
        ARB["AlertArbiter\n(alert.ts)"]
    end

    subgraph Outputs["Outputs & Cloud"]
        HUD["Hud\n(hud.ts)"]
        AUD["AudioEngine\n(alert.ts)"]
        TEL["TelemetrySink\n(telemetry.ts)"]
        API["Road & Telemetry APIs\n(api.ts)"]
    end

    FS -->|"ImageBitmap + FrameMeta"| DH
    DH -->|"ImageBitmap"| DET
    FS -->|"ImageBitmap + FrameMeta"| VIS
    DET -->|"DetectionResult"| TRK
    GPS -->|"VehicleState"| TRK
    GPS -->|"VehicleState"| RCP
    TRK -->|"TrackedObject[]"| RSK
    VIS -->|"VisibilityResult"| RSK
    GPS -->|"VehicleState"| RSK
    RCP -->|"RoadContext"| RSK
    CFG -->|"Config"| RSK
    RSK -->|"RiskAssessment"| ARB
    ARB -->|"Alert"| AUD
    ARB -->|"Alert"| HUD
    TRK -->|"TrackedObject[]"| HUD
    VIS -->|"VisBand"| HUD
    TEL -.->|"TelemetryEvent[]"| API
    RCP -.->|"RoadContextRequest / Response"| API
```

---

## Module Breakdown

All 12 contract modules are re-exported from a single entry point: `src/index.ts`.

| File | Category | Main Exports | What It Represents |
| :--- | :--- | :--- | :--- |
| `src/index.ts` | Entry point | Re-exports all modules | Single import surface (`@fog/contracts`) |
| `src/frame.ts` | Inputs | `Ms`, `FrameMeta`, `FrameSource`, `Dehazer` | Timestamps, video frame metadata, camera stream, and optional frame dehazing |
| `src/detection.ts` | Perception | `Cls`, `Detection`, `DetectionResult`, `Detector` | Object classes, normalized bounding boxes, and detector interface |
| `src/visibility.ts` | Perception | `VisBand`, `VisibilityResult`, `VisibilityEstimator` | Visibility severity bands (`low`, `medium`, `high`, `unknown`) and estimator interface |
| `src/vehicle.ts` | Inputs | `VehicleState`, `GpsSource` | Ego vehicle location, speed, heading, accuracy, and data source |
| `src/road.ts` | Inputs | `RoadContext`, `RoadContextProvider` | Upcoming road curvature status and next bend info |
| `src/tracker.ts` | Decision | `Tracker` | Turns per-frame detections into persistent tracked objects for the 10 Hz risk loop |
| `src/risk.ts` | Decision | `Severity`, `TrackedObject`, `RiskAssessment`, `RiskEngine` | Risk levels, enriched hazard objects, safety assessments, and risk engine interface |
| `src/alert.ts` | Outputs | `Alert`, `AlertArbiter`, `AudioEngine` | Actionable user alerts, deduplication/priority gatekeeper, and audio playback |
| `src/hud.ts` | Outputs | `Hud` | Snapshot of everything the visual heads-up display renders |
| `src/config.ts` | Settings | `Thresholds`, `Config` | Language, sensitivity, feature flags, and safety math thresholds |
| `src/telemetry.ts` | Observability | `TelemetryEvent`, `TelemetrySink` | Structured alert, performance, and error events |
| `src/api.ts` | Cloud API | `RoadContextRequest`, `RoadContextResponse`, `TelemetryRequest`, `TelemetryResponse` | Request/response payloads shared with the backend services |

---

## Core Data Flows

### 1. Frame, Detection & Visibility (`frame.ts`, `detection.ts`, `visibility.ts`)
- **`Ms`**: Plain millisecond timestamp type (`number`) used consistently across all events.
- **`FrameMeta`**: Attaches a sequential `id`, timestamp `t`, and pixel dimensions (`w`, `h`) to each camera frame.
- **`FrameSource` / `Dehazer`**: Standard hooks for starting/stopping a frame stream and optionally enhancing hazy frames before detection.
- **`Cls`**: Tailored for Indian road conditions — `car`, `truck`, `bus`, `two_wheeler`, `person`, `animal`, and `auto_rickshaw`.
- **`Detection`**: Stores a class label, a **normalized `0..1` bounding box** (`[x, y, w, h]`), confidence score (`conf`), and an optional `isRoadHazard` flag. Keeping boxes normalized lets downstream code stay independent of camera resolution.
- **`VisBand`**: Classifies current visibility into `'low' | 'medium' | 'high' | 'unknown'`. Using `'unknown'` explicitly lets the system fail safe whenever the camera view cannot be trusted (e.g., night, glare, or covered lens).

### 2. Vehicle & Road Context (`vehicle.ts`, `road.ts`, `api.ts`)
- **`VehicleState`**: Captures position (`lat`, `lon`), optional `speedMps` and `headingDeg`, GPS `accuracyM`, and a `source` tag (`'gps' | 'replay' | 'derived'`). Having `source` makes it clear whether motion came directly from hardware GPS, a simulated replay, or displacement math.
- **`RoadContext`**: Reports `status` (`'ok' | 'stale' | 'unavailable'`) and the upcoming `nextBend` (`{ distanceM, radiusM } | null`), so the risk engine knows whether road geometry data is fresh enough to trust.
- **`api.ts`**: Defines the exact JSON wire contracts used by the backend (such as `services/road-api`):
  - `RoadContextRequest` (`lat`, `lon`, `headingDeg`, `lookaheadM`) → `RoadContextResponse` (`nextBend`, `source`)
  - `TelemetryRequest` (`deviceId`, `events`) → `TelemetryResponse` (`accepted`)

### 3. Tracking & Risk Assessment (`tracker.ts`, `risk.ts`)
- **`Tracker`**: Exposes `update(res, vehicle)` (called when a new detection frame finishes), `latest()` (read synchronously by the 10 Hz risk loop), and `reset()` (called between trips).
- **`TrackedObject`**: Extends a detection with driving-context fields:
  - Currently populated by `LiteTracker`: `id`, `cls`, `box`, `inPath`, `approaching`.
  - Contract-ready for future depth/velocity tracking: `distM`, `closingMps`, `ttcS`, `stopped` (currently left `null` / `false` in the lite implementation).
- **`RiskAssessment`**: Summarizes a single safety evaluation tick:
  - `severity`: `'none' | 'info' | 'caution' | 'critical'`
  - `reason`: `'speed_vs_visibility' | 'hazard_ahead' | 'stopped_vehicle' | 'bend_ahead' | 'sensor_failure' | 'nominal'`
  - `stoppingDistM`, `visibleDistM`, optional `suggestedSpeedKmh`, and triggering `hazards`.

### 4. Alerts, Audio & HUD (`alert.ts`, `hud.ts`)
- **`Alert`**: A ready-to-announce event with a unique `id`, `severity`, `messageKey` (for localized text and pre-recorded audio lookup), `params` (numeric values like stopping distance or suggested speed for the UI), timestamp `t`, and display lifetime `ttlMs`.
- **`AlertArbiter`**: Decides whether a `RiskAssessment` should actually trigger a new alert (handles priority, cooldowns, and de-escalation) and provides an optional `reset()`.
- **`AudioEngine`**: Abstracts browser audio unlocking (`unlock()`), playback (`play(alert)`), and immediate cutoff (`stopAll()`).
- **`Hud`**: Defines a single `render(...)` contract taking the optional frame, tracked objects, visibility band, speed in km/h, and active alert.

---

## Configuration Reference (`config.ts`)

`Config` controls runtime behavior across languages, feature toggles, and safety thresholds.

| Field | Type | Noted Default / Options | Meaning |
| :--- | :--- | :--- | :--- |
| `lang` | `'en' \| 'hi'` | English or Hindi | Output language for banners and audio |
| `sensitivity` | `number` | Multiplier (higher = earlier caution) | Tunes the speed-vs-visibility caution threshold |
| `flags.dehaze` | `boolean` | `true` / `false` | Enables or disables optional frame dehazing |
| `flags.roadContext` | `boolean` | `true` / `false` | Enables or disables upcoming bend lookups |
| `flags.telemetry` | `boolean` | `true` / `false` | Enables or disables telemetry event logging |
| `thresholds.reactionTimeS` | `number` | `1.5` s | Driver reaction time used in stopping-distance math |
| `thresholds.decelMps2` | `number` | `3.5` m/s² | Comfortable/safe deceleration rate |
| `thresholds.visibleDistM` | `Record<VisBand, number>` | `low: 40`, `medium: 90`, `high: 150`, `unknown: 40` m | Assumed sight distance for each visibility band |
| `thresholds.cautionRatio` | `number` | `0.7` | Triggers caution when stopping distance exceeds this fraction of visible distance |
| `thresholds.ttcCriticalS` | `number` | `3` s | Time-to-collision threshold reserved for critical hazard warnings |
| `thresholds.bendRadiusM` | `number` | `150` m | Curves tighter than this radius count as sharp bends |
| `thresholds.bendWarnS` | `number` | `8` s | Time-to-bend lead window for warnings |
| `thresholds.focalPx` | `number` | Camera-specific (px) | Camera focal length in pixels (reserved for monocular distance estimation) |

---

## Interface Dependency Map

```mermaid
classDiagram
    class FrameMeta {
        +number id
        +Ms t
        +number w
        +number h
    }
    class DetectionResult {
        +number frameId
        +Ms t
        +Detection[] detections
        +number inferMs
    }
    class VisibilityResult {
        +number frameId
        +Ms t
        +VisBand band
        +number confidence
        +number inferMs
    }
    class VehicleState {
        +Ms t
        +number lat
        +number lon
        +number|null speedMps
        +number|null headingDeg
        +number accuracyM
        +string source
    }
    class RoadContext {
        +Ms t
        +string status
        +object|null nextBend
    }
    class TrackedObject {
        +number id
        +Cls cls
        +box
        +number|null distM
        +number|null closingMps
        +number|null ttcS
        +boolean inPath
        +boolean stopped
        +boolean? approaching
    }
    class RiskAssessment {
        +Ms t
        +Severity severity
        +string reason
        +number stoppingDistM
        +number visibleDistM
        +number? suggestedSpeedKmh
        +TrackedObject[] hazards
    }
    class Alert {
        +string id
        +Severity severity
        +string messageKey
        +Record params
        +Ms t
        +number ttlMs
    }

    DetectionResult --> TrackedObject : Tracker.update
    VehicleState --> RoadContext : RoadContextProvider.get
    TrackedObject --> RiskAssessment : RiskEngine.assess
    VisibilityResult --> RiskAssessment : RiskEngine.assess
    VehicleState --> RiskAssessment : RiskEngine.assess
    RoadContext --> RiskAssessment : RiskEngine.assess
    RiskAssessment --> Alert : AlertArbiter.push
```

---

## Where It Is Used

- **`@fog/core`**: Implements `Tracker`, `RiskEngine`, and `AlertArbiter`, and uses the core types across all modules.
- **`app/`**: Implements `FrameSource`, `Detector`, `VisibilityEstimator`, `GpsSource`, `RoadContextProvider`, `AudioEngine`, `Hud`, and wires everything together in the pipeline orchestrator and UI.
- **`services/road-api/`**: Mirrors `RoadContextRequest` and `RoadContextResponse` over HTTP.
