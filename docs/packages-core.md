# `@fog/core` — Pure Algorithms & Safety Logic

> **Location:** `packages/core`  
> **Depends on:** `@fog/contracts` only  
> **Tested with:** Vitest (`pnpm test`)  
> **Purpose:** Contains all browser-independent perception helpers, geometry math, visibility estimation, object tracking, risk scoring, and alert arbitration logic for **Fog Copilot**.

---

## Design Principles

`@fog/core` is intentionally **pure TypeScript with zero DOM, network, or camera dependencies**:
- Every algorithm accepts plain numbers, arrays, or typed arrays (for example, `RgbaFrame` uses `Uint8ClampedArray` instead of browser `ImageData`).
- Time-sensitive components (`DefaultRiskEngine`, `DefaultAlertArbiter`) take explicit timestamps rather than calling `Date.now()`, making them deterministic and easy to unit test.
- When data is missing, stale, or unsafe, modules **fail safe** (for example, dark/glare frames become `'unknown'` → conservative 40 m visibility, and no alert text ever implies the road is clear).

---

## High-Level Architecture

```mermaid
flowchart TD
    subgraph Detection["1. Detection Helpers (detection/)"]
        LB["letterbox.ts\ncomputeLetterbox / unletterbox"]
        NMS["nms.ts\niou / nms"]
    end

    subgraph Visibility["2. Visibility Pipeline (visibility/)"]
        FE["features.ts\nextractVisibilityFeatures"]
        CL["classifier.ts\nclassifyVisibility"]
        SM["smoother.ts\nVisibilitySmoother"]
        FE --> CL --> SM
    end

    subgraph Geo["3. Geo & Road Math (geo/)"]
        KIN["kinematics.ts\nhaversine / bearing / deriveMotion"]
        BD["bendDetector.ts\nfindNextBendFromWays"]
        KIN --> BD
    end

    subgraph Tracking["4. Lead Tracking (tracker/)"]
        PF["pathFilter.ts\nisInPath"]
        GR["growth.ts\nisGrowing"]
        LT["liteTracker.ts\nLiteTracker"]
        PF --> LT
        GR --> LT
    end

    subgraph Risk["5. Risk Engine (risk/)"]
        SD["stoppingDistance.ts\nstoppingDistM / maxSafeSpeedMps"]
        VD["visibleDistance.ts\nvisibleDistM"]
        RU["rules.ts\n4 Safety Rules"]
        RE["riskEngine.ts\nDefaultRiskEngine"]
        SD --> RE
        VD --> RE
        RU --> RE
    end

    subgraph Alerts["6. Alert System (alerts/)"]
        MSG["messages.ts\ndescribeRisk / formatMessage"]
        ARB["arbiter.ts\nDefaultAlertArbiter"]
        MSG --> ARB
    end

    LB --> NMS
    NMS -.->|"DetectionResult"| LT
    SM -->|"VisBand + confidence"| RE
    KIN -.->|"VehicleState"| RE
    BD -.->|"NextBend"| RE
    LT -->|"TrackedObject[]"| RE
    RE -->|"RiskAssessment"| ARB
    ARB -->|"Alert"| OUT["HUD & Audio Engine (in app/)"]
```

---

## Module Overview

All public symbols are re-exported from `src/index.ts`.

| Subfolder | Files | Role |
| :--- | :--- | :--- |
| `src/detection/` | `letterbox.ts`, `nms.ts` | Prepare coordinates for YOLO input/output and remove duplicate bounding boxes |
| `src/visibility/` | `types.ts`, `constants.ts`, `features.ts`, `classifier.ts`, `smoother.ts`, `index.ts` | Estimate fog severity from raw RGBA frames with safety guards and temporal smoothing |
| `src/geo/` | `kinematics.ts`, `bendDetector.ts` | GPS distance/bearing math, motion fallback derivation, and upcoming road-bend detection |
| `src/tracker/` | `constants.ts`, `pathFilter.ts`, `growth.ts`, `liteTracker.ts`, `index.ts` | Identify the closest in-path lead object and flag rapid bounding-box growth |
| `src/risk/` | `stoppingDistance.ts`, `visibleDistance.ts`, `rules.ts`, `riskEngine.ts`, `index.ts`, `testFixtures.ts` | Evaluate stopping distance vs. sight distance and combine four safety rules |
| `src/alerts/` | `messages.ts`, `arbiter.ts` | Map risk assessments to English/Hindi alerts with priority, hysteresis, and cooldowns |

*(Each subfolder also contains corresponding Vitest `*.test.ts` files verifying edge cases and invariants.)*

---

## 1. Detection Helpers (`src/detection/`)

Used by the YOLO preprocessing and postprocessing pipeline in `app/src/inference/`.

- **`letterbox.ts`**
  - `computeLetterbox(srcW, srcH, N)`: Calculates uniform scale and symmetric integer padding (`padX`, `padY`) to fit a camera frame into an `N × N` model square without stretching objects.
  - `unletterbox(box, meta)`: Reverses the padding and scaling to map model pixel boxes back to clamped, normalized `0..1` coordinates in the original camera frame.
- **`nms.ts`**
  - `iou(a, b)`: Computes Intersection-over-Union overlap between two candidate boxes.
  - `nms(candidates, iouThreshold, maxKeep = 40)`: Performs **class-aware greedy Non-Maximum Suppression** without mutating the input array, keeping up to `40` highest-scoring non-overlapping detections per frame.

---

## 2. Visibility Estimation (`src/visibility/`)

Estimates fog density using lightweight, physics-inspired image statistics — no heavy neural network required.

```mermaid
flowchart LR
    RAW["RgbaFrame\n(cropped ROI: top 20% to bottom 85%)"] --> FEAT["Extract 6 cues + meanLuma"]
    FEAT --> GUARD{"Safety Guards\nmeanLuma < 0.10 or > 0.90\nor edgeDensity < 0.005?"}
    GUARD -->|"Yes"| UNK["band: 'unknown'\nconfidence: 0, fogScore: 1"]
    GUARD -->|"No"| SCORE["Weighted fogScore [0..1]\n(6 normalized cues)"]
    SCORE --> BAND["Band + margin confidence\nlow >= 0.62 | medium >= 0.36 | high < 0.36"]
    UNK --> SMOOTH["VisibilitySmoother\n15-sample window, 3-hit confirm,\nconservative tie-break"]
    BAND --> SMOOTH
```

### Files
- **`types.ts`**: Defines `RgbaFrame`, `VisibilityFeatures`, and `RawVisibilityEstimate`.
- **`constants.ts`**: Centralizes `VISIBILITY_DEFAULTS` (ROI crop, Sobel threshold, patch size, safety bounds, clear/fog anchors, weights, band thresholds, and smoother parameters).
- **`features.ts`** — `extractVisibilityFeatures(frame, params)`:
  - Crops the sky/stickers (top 20%) and hood/dashboard (bottom 15%).
  - Computes 6 fog cues plus `meanLuma`:

  | Feature | Weight | Clear → Fog Anchor | Why It Signals Fog |
  | :--- | :---: | :---: | :--- |
  | `edgeDensity` | `0.24` | `0.20` → `0.03` | Fog washes out sharp 3×3 Sobel edges |
  | `lumaStd` | `0.22` | `0.24` → `0.07` | Fog compresses global contrast |
  | `darkChannelMean` | `0.22` | `0.12` → `0.62` | Dark Channel Prior rises in haze (5×5 px patches) |
  | `meanSaturation` | `0.15` | `0.35` → `0.08` | Fog desaturates colors toward grey/white |
  | `darkChannelP95` | `0.12` | `0.35` → `0.85` | Captures widespread milky haze across patches |
  | `upperHalfBrightness` | `0.05` | `0.45` → `0.80` | Bright upper half indicates haze (kept low so sunny skies don't false-trigger) |

- **`classifier.ts`** — `classifyVisibility(features, params)`:
  - **Safety guard runs first**: Dark/night frames (`meanLuma < 0.1`), whiteout glare (`meanLuma > 0.9`), or blank/smeared lenses (`edgeDensity < 0.005`) immediately return `'unknown'` so night frames are never mistaken for clear air.
  - Otherwise computes a weighted `fogScore` in `[0..1]`, maps it to `'low'` (`≥ 0.62`), `'medium'` (`≥ 0.36`), or `'high'` (`< 0.36`), and computes a distance-to-threshold confidence score.
- **`smoother.ts`** — `VisibilitySmoother`:
  - Stabilizes frame-to-frame flicker using a sliding window of **15 samples** (~3.75 s at 4 Hz).
  - Requires **3 consecutive majority confirmations** (`confirmCount`) before changing away from the currently committed band (the very first sample is emitted immediately so the UI is responsive).
  - Tie-breaks conservatively in fail-safe order: `unknown` > `low` > `medium` > `high`.

---

## 3. Geo & Road Math (`src/geo/`)

Supports both live GPS preprocessing on the device and road-bend detection over OpenStreetMap geometry.

- **`kinematics.ts`**
  - `haversineDistanceM(lat1, lon1, lat2, lon2)`: Great-circle distance in meters between two WGS84 coordinates.
  - `bearingDeg(lat1, lon1, lat2, lon2)`: Initial compass bearing in `[0..360)`.
  - `deriveMotion(prev, next, minDistanceM = 3)`: Fills missing GPS speed or heading using displacement from a previous fix. Ignores tiny jitter smaller than `max(minDistanceM, accuracyM * 0.5)` and gaps under `0.3 s`, rejects unrealistic speeds above `70 m/s`, and tags filled outputs with `source: 'derived'`.
  - `speedMpsToKmh(speedMps)`: Simple unit conversion helper (`× 3.6`, preserving `null`).
- **`bendDetector.ts`**
  - `angleDiffDeg(a, b)`: Shortest angular difference (`0..180°`) between two compass bearings.
  - `circumcircleRadiusM(p1, p2, p3)`: Local tangent-plane circumcircle radius (meters) through three points; returns `Infinity` if collinear or closer than `1 m`.
  - `findNextBendFromWays(ways, lat, lon, headingDeg, opts)`:
    1. Snaps the vehicle to the best-aligned road way within `maxSnapDistanceM` (default `40 m`) and `maxHeadingDiffDeg` (default `65°`), checking **both forward and reverse** vertex order because OSM ways may run opposite to travel direction.
    2. Ranks candidates by `closestDist + headingDiff * 0.5`.
    3. Resamples points forward at `sampleSpacingM` (default `20 m`) up to `lookaheadM` (default `400 m`) to smooth GPS/map jitter.
    4. Returns the first curve with radius `≤ maxBendRadiusM` (default `250 m`) as `{ distanceM, radiusM }`.

---

## 4. Lead Object Tracker (`src/tracker/`)

A lightweight, monocular tracker that determines whether a vehicle directly ahead is getting closer — without needing depth sensors or camera calibration.

```mermaid
flowchart LR
    DET["DetectionResult\n(normalized boxes)"] --> PATH["isInPath(box)\nBottom-center inside\nego-lane trapezoid"]
    PATH --> PICK["pickLead()\nTallest in-path object\nin vehicleClasses"]
    PICK --> HIST["Rolling Window\nLast 5 detection frames\n(box height or null)"]
    HIST --> GROW["isGrowing()\nPresent >= 4/5, all >= 0.05,\nmean(last 2) >= 1.1x mean(first 2)"]
    GROW --> OUT["TrackedObject[]\n(lead.approaching = true)"]
```

### Files & Rules
- **`constants.ts`** (`LITE_DEFAULTS`):
  - `windowFrames: 5` (measured in detection frames, not wall-clock time)
  - `minPresent: 4` (lead object must appear in at least 4 of the 5 entries)
  - `growthRatio: 1.1` (recent height ≥ 110% of earlier height)
  - `minBoxH: 0.05` (ignores tiny, noisy boxes)
  - `vehicleClasses`: `['car', 'truck', 'bus', 'two_wheeler', 'auto_rickshaw', 'person']` *(Note: `'animal'` is not currently in this list.)*
- **`pathFilter.ts`** — `isInPath(box)`: Tests whether the box's **bottom-center** point falls inside an inclusive ego-lane trapezoid narrowing from `x ∈ [0.2, 0.8]` at the bottom (`y = 1.0`) to `x ∈ [0.4, 0.6]` at the horizon (`y = 0.5`).
- **`growth.ts`** — `isGrowing(heights, params)`: Confirms approach when the object is consistently present, tall enough (`≥ minBoxH`), and `mean(last 2 non-null) ≥ growthRatio × mean(first 2 non-null)`.
- **`liteTracker.ts`** — `LiteTracker`: Implements the `Tracker` contract (`update`, `latest`, `reset`). Stores the latest `TrackedObject[]` so the 10 Hz risk loop can read it synchronously.

> **Current Lite Tracker Scope:** `distM`, `closingMps`, and `ttcS` are left `null`, `stopped` is `false`, and `vehicle` input is currently unused. Hazard detection relies on `inPath` + `approaching`.

---

## 5. Risk Engine (`src/risk/`)

Combines physics-based stopping distance with four independent safety rules on every assessment tick.

### Physics Helpers
- **`stoppingDistance.ts`**
  - Stopping distance: `stoppingDistM(v, tr, a) = v · tr + v² / (2a)`
  - Inverse max safe speed: `maxSafeSpeedMps(visibleM, tr, a) = max(0, -k + √(k² + 2a · visibleM))`, where `k = a · tr`
- **`visibleDistance.ts`**
  - Looks up sight distance for the active `VisBand` from `cfg.thresholds.visibleDistM`.

### Safety Rules (`src/risk/rules.ts`)

`DefaultRiskEngine` evaluates all four rules and picks the **highest severity** candidate. Ties are broken in the exact priority order shown below:

| Priority | Rule Function | Trigger Condition | Severity | Reason |
| :---: | :--- | :--- | :--- | :--- |
| 1 | `ruleSensorFailure` | `now - lastDetectionTime > 1000 ms` | `critical` | `sensor_failure` |
| 2 | `ruleApproachingLead` | Any tracked object has `approaching && inPath` | `caution` | `hazard_ahead` |
| 3 | `ruleSpeedVsVisibility` | `stopM > visM` | `critical` | `speed_vs_visibility` |
| 3 | `ruleSpeedVsVisibility` | `stopM > (cautionRatio / sensitivity) × visM` | `caution` | `speed_vs_visibility` |
| 3 | `ruleSpeedVsVisibility` | `vis.band === 'low'` | `info` | `speed_vs_visibility` |
| 4 | `ruleBendAhead` | `road.status === 'ok'`, `vis.band !== 'high'`, `radiusM < bendRadiusM`, and `distanceM / speed <= bendWarnS` | `caution` | `bend_ahead` |

### Additional Safeguards (`riskEngine.ts`)
- **Stale Speed Guard:** If GPS speed is `null` or older than `3000 ms` (`STALE_SPEED_MS`), speed is treated as unavailable (`null`), `stoppingDistM` is reported as `0`, and speed/bend rules are skipped (sensor failure and approaching lead rules still run).
- **Suggested Speed:** Whenever `ruleSpeedVsVisibility` evaluates to `caution` or `critical`, `suggestedSpeedKmh` is populated using `maxSafeSpeedMps(visM, reactionTimeS, decelMps2) × 3.6`.
- **`testFixtures.ts`**: Shared test builders (`makeCfg`, `makeVis`, `makeVehicle`, `makeRoad`, `makeObj`) for risk engine unit tests.

---

## 6. Alerts & Arbitration (`src/alerts/`)

Prevents alert spam while ensuring urgent hazards break through immediately.

- **`messages.ts`**
  - **Safety rule:** No text or voice line ever says or implies the road is clear.
  - Pre-recorded audio files are keyed by `MessageKey`, so spoken texts intentionally omit numbers (dynamic numbers like `stoppingM`, `visibleM`, and `suggestedKmh` are passed in `Alert.params` for the HUD).
  - Supports **English (`en`)** and **Hindi (`hi`)** across 8 message keys:
    `sensor_failure`, `speed_too_high`, `speed_caution`, `low_visibility`, `lead_vehicle_closing`, `stopped_vehicle`, `hazard_ahead_critical`, and `bend_ahead`.
  - Exports `MESSAGE_KEYS` (also used by `scripts/gen_audio_polly.ts` to pre-generate MP3 clips via AWS Polly), `formatMessage(key, lang)`, and `describeRisk(assessment)`.
- **`arbiter.ts`** — `DefaultAlertArbiter`:
  - Priority order: `critical (3)` > `caution (2)` > `info (1)` > `none (0)`.
  - **Instant escalation:** A higher-severity alert immediately overrides a lower one.
  - **Delayed de-escalation:** Lower-severity alerts are suppressed for **`deescalateMs` (`3000 ms`)** after the last higher-severity risk was seen.
  - **Per-key cooldown:** Identical `messageKey` alerts are suppressed for **`cooldownMs` (`10000 ms`)**.
  - **Display TTL:** `info: 3000 ms`, `caution: 4000 ms`, `critical: 6000 ms`.
  - Call `reset()` between trips so old cooldowns do not carry over.

```mermaid
flowchart TD
    IN["RiskAssessment"] --> MAP["describeRisk(r)"]
    MAP -->|"severity = none or nominal"| REL["Release active state\nafter 3s quiet -> return null"]
    MAP -->|"has messageKey"| DEESC{"Lower rank than active\nand < 3s since active?"}
    DEESC -->|"Yes"| SUP1["Suppress -> return null"]
    DEESC -->|"No"| ACT["Update active rank & seenT"]
    ACT --> COOL{"Same messageKey spoken\nwithin last 10s?"}
    COOL -->|"Yes"| SUP2["Suppress -> return null"]
    COOL -->|"No"| EMIT["Record timestamp &\nreturn Alert (with TTL)"]
```

---

## Where It Is Used

| Consumer | Imports from `@fog/core` |
| :--- | :--- |
| `app/src/inference/` | `computeLetterbox`, `unletterbox`, `nms` |
| `app/src/workers/visibility.worker.ts` | Visibility feature extraction, classifier, smoother, defaults |
| `app/src/inputs/` | `haversineDistanceM`, `deriveMotion`, `angleDiffDeg`, bend geometry helpers |
| `app/src/pipeline/orchestrator.ts` | `LiteTracker`, `DefaultRiskEngine` |
| `app/src/outputs/audioEngine.ts` | `MESSAGE_KEYS`, `formatMessage`, `Lang` |
| `app/src/ui/App.tsx` | `DefaultAlertArbiter`, `formatMessage`, `speedMpsToKmh` |
