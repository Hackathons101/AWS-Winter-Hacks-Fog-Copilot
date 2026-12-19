# Tracker (lite) and Risk Engine

Pure logic for `packages/core/src`. No DOM, no network. It imports `@fog/contracts` only.

## What it does

Each camera frame produces detections. The **tracker** decides which detections are in our lane and whether the nearest in-lane vehicle is getting closer. The **risk engine** combines that with speed, visibility, road bends and sensor health, and returns one risk level that the alert arbiter turns into a warning.

There is no real tracking. "Getting closer" means the lead vehicle's box height has grown over the last 5 detection results.

## Big picture

```mermaid
flowchart LR
  D[Detector] -->|DetectionResult| T[LiteTracker]
  GPS[GpsSource] -->|VehicleState| T
  T -->|"TrackedObject[] via latest()"| R[DefaultRiskEngine]
  V[VisibilityEstimator] -->|VisibilityResult| R
  GPS -->|VehicleState| R
  RC[RoadContextProvider] -->|RoadContext| R
  CFG[Config] --> R
  R -->|RiskAssessment| A[AlertArbiter]
  A -->|Alert| AU[AudioEngine / HUD]
```

- The **tracker** runs whenever a detection result arrives (`update`).
- The **risk engine** runs on the 10 Hz tick. It reads `tracker.latest()` and calls `assess`.
- Both implement contracts from `@fog/contracts` (`Tracker`, `RiskEngine`), so either can be swapped by changing one import in `orchestrator.ts`.

## Tracker: how the files connect

```mermaid
flowchart TD
  C[constants.ts<br/>LITE_DEFAULTS] --> L[liteTracker.ts]
  C --> G[growth.ts<br/>isGrowing]
  P[pathFilter.ts<br/>isInPath] --> L
  G --> L
  L --> I[index.ts]
```

| File | Role |
| --- | --- |
| `constants.ts` | Tunable defaults: window of 5 results, min 4 present, growth ratio 1.10, min box height 0.05, vehicle classes. |
| `pathFilter.ts` | `isInPath(box)`: is the box's bottom-centre inside the lane trapezoid (x 20-80% at the bottom, 40-60% at mid-height)? |
| `growth.ts` | `isGrowing(heights)`: pure check on the last 5 lead heights (nulls where no lead was present). |
| `liteTracker.ts` | `LiteTracker implements Tracker`. Glues the above together and keeps the 5-entry history buffer. |
| `index.ts` | Public exports. |

`LiteTracker.update(res, vehicle)`:

1. Map each detection to a `TrackedObject` (`id` = index, `inPath` from `isInPath`, distance fields `null`, `stopped: false`).
2. `pickLead`: tallest in-lane vehicle (car, truck, bus, two-wheeler, auto-rickshaw). Persons and animals are ignored.
3. Push the lead's height (or `null`) into the ring buffer.
4. If `isGrowing(buffer)` and a lead exists, set `lead.approaching = true`.
5. Store as `latest()` and return every object, so the HUD can still draw all boxes.

## Risk engine: how the files connect

```mermaid
flowchart TD
  SD[stoppingDistance.ts<br/>stoppingDistM / maxSafeSpeedMps] --> E[riskEngine.ts]
  VD[visibleDistance.ts<br/>visibleDistM] --> E
  RU[rules.ts<br/>4 pure rules] --> E
  E --> I2[index.ts]
```

| File | Role |
| --- | --- |
| `stoppingDistance.ts` | `v*tr + v^2/(2a)` and its inverse (the fastest speed that still stops within the visible distance). |
| `visibleDistance.ts` | Looks up the visible distance (metres) for a visibility band from `Thresholds`. |
| `rules.ts` | Four pure rules. Each returns a `Candidate` (severity, reason, hazards) or `null`. |
| `riskEngine.ts` | `DefaultRiskEngine implements RiskEngine`. Prepares inputs, runs the rules, picks the winner. |
| `index.ts` | Public exports. |

### The rules

| Rule | Result | Fires when |
| --- | --- | --- |
| `ruleSensorFailure` | critical, `sensor_failure` | No detection for more than 1000 ms |
| `ruleApproachingLead` | caution, `hazard_ahead` | An in-path object has `approaching` set by the tracker |
| `ruleSpeedVsVisibility` | critical / caution / info, `speed_vs_visibility` | Stopping distance exceeds visibility (critical), exceeds `cautionRatio / sensitivity` of it (caution), or visibility is low (info) |
| `ruleBendAhead` | caution, `bend_ahead` | Tight bend within `bendWarnS` seconds at current speed, and visibility is not high |

### What `assess` does

1. **Setup.** Speed is `null` if missing or older than 3 s. Stopping distance is `null` when speed is `null`. Visible distance comes from the band.
2. **Run all rules.** The highest severity wins. Ties go in this order: sensor failure, approaching lead, speed vs. visibility, bend. If nothing fires, the result is `none` / `nominal`.
3. **Fill numbers.** `stoppingDistM` (0 if speed unknown) and `visibleDistM` are always set. `suggestedSpeedKmh` is set whenever the speed rule gives caution or critical.

An approaching lead stays at caution. It becomes critical only when the speed rule is also critical, because the tracker has no distance or time-to-collision.

## Data flow for one example

```
Frame -> Detector -> DetectionResult
  -> LiteTracker.update  : lead box height has grown over 5 results -> approaching = true
  -> (10 Hz tick) tracker.latest() + vis + vehicle + road + cfg + timestamps
  -> DefaultRiskEngine.assess
       ruleApproachingLead -> caution
       ruleSpeedVsVisibility -> critical (speed too high for fog)
     highest wins -> critical, reason speed_vs_visibility, hazards [], suggestedSpeedKmh
  -> AlertArbiter -> HUD + audio
```

## Tests

Each file has a colocated `*.test.ts` (vitest). `risk/testFixtures.ts` holds shared builders for config, vehicle, visibility, road and objects.

## Limits

See `docs/limitations.md`. In short: no distance or time-to-collision, about 0.5 s delay before a new lead can be flagged, and growth detection depends on a stable detector. A full tracker can replace `LiteTracker` later without changing the risk engine's inputs.
