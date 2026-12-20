# Fog Copilot — System Design Document

**Phone-only winter fog driving assistant for Indian roads — combining on-device computer vision, physics-based stopping-distance math, and lean AWS cloud services.**

| Field               | Details                                                                                   |
| :------------------ | :---------------------------------------------------------------------------------------- |
| **Event**           | WeMakeDevs × AWS Winter Hacks (EVENT 03 Bharat Builds Tour)                               |
| **Team**            | **peaky-blinders :** Lakshya Singhal (@freestyler) & Pranjal Kabra (@proline) **KB9VNJ** |
| **Repository**      | **[Fog-Copilot](https://github.com/lakshyasinghal25/AWS-Winter-Hacks-Fog-Copilot)**       |
| **Live Demo**       | [Fog-Copilot WebApp](https://preview-w7uz--fog-copilot.amplify.app/) [TODO update this link]                                  |
| **Demo Video**      | > **TODO(author):** Add walkthrough / demo video URL.                                     |
| **Setup & Running** | See [Setup Guide](./SETUP.md) for installation and run instructions.                      |
| **Status**          | Working hackathon prototype (advisory-only; **not** a certified safety system).           |

---

## 1. Introduction

**Fog Copilot** turns a smartphone browser into a real-time, advisory-only driving assistant. 

All video analysis stays on the phone:  Two lips that sharpens the frames before an on-device detector spots vehicles and pedestrians and a separate background loop estimates fog severity. [What does this line mean?]

A deterministic safety engine compares stopping distance against visible distance, approaching lead vehicles, and sharp road bends ahead. 
Short English  and Hindi audio clips warn drivers hands-free.

A lean **AWS** stack in Mumbai (`ap-south-1`) hosts the web app (Amplify Gen 3), serves cached AI model weights (S3), runs serverless road-bend lookups (Lambda, API Gateway, CloudWatch Logs), and generates offline alert audio (Polly). 

---

## 2. Motivation

### The Problem
In winters, when drivers cannot see past a short wall of white haze, they often underestimate how far their vehicle will travel before stopping—leading to rear-end collisions. According to *MoRTH's [Road Accidents](https://morth.gov.in/backend/documents/uploaded/Road%20Accidents%20in%20India%20-%202024.pdf) in India* 2024 report, India recorded **33,955** accidents and **15,115** deaths in foggy/misty conditions in 2024.


### What do current options miss?
- **Factory ADAS is expensive:** Advanced Driver Assistance Systems (radar, LiDAR, forward cameras) is out of reach for most commuters and commercial drivers.
- **Map apps miss live fog:** Navigation apps track traffic and turns, not how thick the fog actually is in front of your windshield relative to your braking distance.
- **Visual-only tools distract drivers:** Drivers need brief, hands-free audio cues - available in **Hindi and English**.
- **Indian conditions are underserved:** Standard datasets rarely cover mixed traffic (two-wheelers, auto-rickshaws, stray animals).
- **Cloud video fails on highways and mountains:** Streaming live video adds latency, drains mobile data, compromises privacy, and breaks in rural dead zones.

### Our Solution

- **Affordable & Accessible:** Runs inside a standard mobile web browser on an existing smartphone—no custom sensor box, no app-store barrier.
- **Low Latency, On-Device Privacy:** Runs video preprocessing, object detection, and visibility estimation locally in background browser threads; raw camera frames never leave the device.
- **Fail-Safe by Default:** Missing detection frames are treated as unsafe (`unknown` visibility) rather than "clear." No alert ever implies the road is clear.
- **Hands-Free Audio First:** Short, pre-recorded voice warnings break through on urgent hazards while cooldowns prevent nagging spam.
- **Lean, Resilient Cloud:** Offloads only what the phone genuinely benefits from—initial model weight delivery, static hosting, pre-generated voice clips, and lightweight road-geometry queries with graceful offline fallback.
---

## 3. Product Walkthrough [Move this after section 7?]

### 3.1 Loading & Caching the Model Weights
The app points to the ONNX (Open Neural Network Exchange—a portable AI model format) model hosted on Amazon S3 (with a local fallback).

<!-- SCREENSHOT: 02_model_cache_panel.png | Close-up of Section 1 panel showing model URL, Load & Cache Model button, and CACHED ON DEVICE state -->
*Figure 1: One-time model download and on-device caching status.*

### 3.2 Starting Detection, Permissions & Audio Unlock
Under **Video Input & Start**, pick **Rear Camera**, **Upload Clip** (local MP4/WebM), or **Demo Fog Clip** (bundled test video). Tapping **Start Detection** (or **Start Drive + Detection**) starts video playback, keeps the phone screen awake, and **unlocks browser audio** in one gesture—required on mobile browsers so spoken warnings play later without another tap.

<!-- SCREENSHOT: 03_input_modes_and_start.png | Controls showing Navigation/GPS Mode pills (Live GPS / Virtual Road / Off), Video Frame Source buttons, and Start Detection button -->
*Figure 3: Input selection and one-tap start (which also unlocks audio alerts).*

### 3.3 Live Status Pills & Heads-Up Display (HUD)
- **Detection Overlay:** Cyan boxes mark priority road hazards (vehicles, pedestrians, dogs, cows, traffic lights, stop signs) with class and confidence %.
- **Visibility Band:** Shows `HIGH` (clear), `MEDIUM`, `LOW` (dense fog), or `UNKNOWN`, plus confidence %.
- **Speed, Heading & Bend:** Shows speed (`km/h`), compass heading, and the next curve's distance and radius (amber under 150 m; `Straight` when clear).
- **Diagnostics:** Shows live frames per second (FPS), enhancement time, detector time, processing mode (phone graphics chip vs. CPU fallback), object count, total frame time, dropped frames, GPS source/accuracy, and Road API status.

<!-- SCREENSHOT: 04_live_hud_detections.png | Active driving frame with cyan bounding boxes on vehicles, Visibility pill showing LOW or MEDIUM, and bottom HUD bar visible -->
*Figure 4: Live camera view with bounding boxes, visibility band, and diagnostic pills.*

### 3.4 Alert Banners & Hands-Free Voice Warnings
Risk warnings appear as bold banners—**blue** (info), **amber** (caution), or **red** (critical)—paired with spoken audio. Speed warnings append a suggested maximum speed (e.g., `· ≤44 km/h`). Banners auto-clear after 3–6 s.

<!-- SCREENSHOT: 05_critical_alert_banner.png | Red critical alert banner visible over the video feed alongside suggested max speed -->
*Figure 5: Critical alert banner with spoken warning and speed guidance.*

### 3.5 Contrast-Boost Controls & Preview Window
Section 3 of the control panel lets users tune the **contrast and brightness boost** that cuts through flat white fog haze before object detection runs. You can switch it on or off for side-by-side comparison, toggle a small **preview window** showing the exact enhanced square frame fed to the detector, and slide **Contrast** (`1.0–2.5`), **Gamma** (`0.6–2.0`), **Black Point** (`0.0–0.35`), and **Confidence** (`0.15–0.75`). Changes take effect immediately without restarting the camera. These are then given input to the **Object Detection Model YOLOv11n**

<!-- SCREENSHOT: 06_pip_contrast_ab.png | Side-by-side comparison or frame showing the YOLO Input PiP preview window with WebGL Fog-Cut ON vs raw video -->
*Figure 6: Picture-in-picture preview showing what the object detector actually receives after GPU contrast stretching.*

### 3.6 Virtual Road Mode & Bend-Ahead Warnings
Because you cannot easily drive a hill road in dense fog during a demo, switching **Navigation / GPS Mode** to **Virtual Road** splits the screen with an interactive OpenStreetMap view. Judges can pick from four **real Indian roads** fetched live from OpenStreetMap's routing service:
1. **Kolli Hills Ghat Road** (Namakkal, Tamil Nadu) — tight hairpin bends (`R < 100 m`, default 30 km/h)
2. **Mussoorie–Dehradun Road** (Uttarakhand) — winding Himalayan highway (`R < 100 m`, default 40 km/h)
3. **Mumbai–Pune Expressway** (Khopoli–Khandala, Maharashtra) — sweeping ghat expressway curves (`R 100–250 m`, default 65 km/h)
4. **Yamuna Expressway** (Noida–Agra, Uttar Pradesh) — long straight stretch to verify zero false bend alarms (default 90 km/h)

A live speed slider (`20–120 km/h`) and quick chips (`30, 50, 70, 90, 110`) let judges simulate driving faster into curves while watching the **AWS Lambda** road-geometry status pill, bend distance countdown, and curve markers update in real time—with video/YOLO detection running side by side.

<!-- SCREENSHOT: 07_virtual_road_split.png | Split-screen mode showing fog video + detections on the left and the Leaflet Indian road map with bend pin and speed badge on the right -->
*Figure 7: Virtual Road split-screen mode pairing live fog detection with real OpenStreetMap road curvature.*

### 3.7 Sensor-Failure State
If camera/video detection stalls for more than **1 second** while vision mode is active (for example, a frozen worker or severely overloaded phone), Fog Copilot immediately escalates to a **critical** red alert: *"Cannot assess road. Slow down."*

<!-- SCREENSHOT: 08_sensor_failure_state.png | Screenshot showing the red sensor-failure alert banner or error panel (if reproducible) -->
*Figure 8: Fail-safe alert triggered when object detections stop arriving for over 1 second.*

---

## 4. Requirements

### 4.1 Functional Requirements

| ID  | Requirement                               | How We Meet It                                                                                                                                                                      |
| --- | ----------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| F1  | Capture live video or replay test clips   | Supports the phone's rear camera, an uploaded video file, or the built-in foggy demo clip.                                                                                          |
| F2  | Clear up hazy video before detection      | Boosts contrast and brightness in real time to cut through fog glare.                                                                                                               |
| F3  | Spot road hazards directly on the phone   | Runs a lightweight AI detector locally to outline vehicles, pedestrians, and animals.                                                                                               |
| F4  | Estimate how thick the fog is             | Checks visual cues like contrast, edge sharpness, haze, and color fade—then estimates the visibility level (`Low`, `Medium`, `High`, or `Unknown`).                                 |
| F5  | Track vehicle speed and direction         | Reads live GPS data, and calculates speed and heading from position changes whenever a phone doesn't report them directly.                                                          |
| F6  | Warn about sharp curves ahead             | Uses a lightweight cloud service to look up OpenStreetMap road shapes and measure the distance and tightness of the next bend.                                                      |
| F7  | Notice a vehicle getting closer ahead     | Focuses on the lane directly in front of you and watches if the lead object grows noticeably larger over 5 consecutive frames.                                                      |
| F8  | Deliver clear  visual & voice alerts      | Urgent warnings interrupt immediately, lower-priority ones wait briefly before repeating, and banners auto-clear; uses pre-recorded audio with built-in browser speech as a backup. |
| F9  | Test safely without driving into real fog | Virtual Road mode that simulates driving on four real Indian roads from OpenStreetMap alongside live object detection.                                                              |


### 4.2 Non-Functional Requirements

| ID  | Requirement                          | How We Meet It                                                                                                                                                                  |
| --- | ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| NF1 | Fast & smooth screen                 | Always processes the newest camera frame instead of letting old frames;                                                                                                         |
| NF2 | Runs on a regular smartphone         | Uses a compact object detection model(YOLO) right inside the browser, falling back to CPU mode if GPU isn't available on user's device.                                         |
| NF3 | Works with weak or lost signal       | Saves the app, YOLO model, and voice clips on the phone after first load; if road-bend lookup loses internet, the warning data safely expires while vision alerts keep running. |
| NF4 | Privacy-first (video stays on phone) | Camera frames never leave the device; only location and direction are sent online when road-bend warnings are turned on.                                                        |
| NF5 | Fail-safe behaviour                  | Night, glare, or a blocked lens is treated conservatively as poor visibility (40 m); outdated speed data (over 3 s) is ignored; no alert ever claims the road is clear.         |
| NF6 | Bilingual alerts (English & Hindi)   | Pre-recorded voice clips and alert text exist for both English and Hindi.                                                                                                       |

---

## 5. Architecture and Design Principles

### 5.1 System Overview

Fog Copilot splits cleanly into **on-device real-time processing** (everything latency-sensitive or privacy-sensitive) and a **minimal AWS cloud layer** (static hosting, one-time model delivery, pre-generated voice clips, and infrequent road-bend lookups).


![Fig : System Overview](diagrams/fog-copilot-architecture.jpg)

- The app splits camera video into two background lanes so a slow AI model never freezes the screen. 
- Lane 1 sharpens contrast and detects vehicles; 
- Lane 2 checks fog thickness four times a second on a tiny thumbnail. 
- GPS tracks speed and asks an AWS function about sharp curves ahead. 
- The risk engine compares stopping distance against visible distance and plays a short warning if needed.

[LATENCY]
### 5.2 Pipeline & Timing

![Fig : System Overview](diagrams/fog-copilot-pipeline.jpg)

- **Frame Capture (`frameDispatcher.ts`):** Grabs the newest camera frame and skips frames instead of queuing them.
- **Detection Lane (`detection.worker.ts` & `yoloPostprocess.ts`):** Runs off the main thread—sharpens contrast & letterboxes to `320×320` on WebGL2, runs **YOLO11n** (WebGPU or WASM fallback), and c**leans up duplicate boxes** (via NMS - Non-Maximum Suppression).
- **Visibility Lane (`visibility.worker.ts`):** Runs independently at **4 Hz** (`250 ms`) on a tiny `160×120` frame to classify fog (`Low`, `Medium`, `High`, or `Unknown`).
- **Virtual Drive (`virtualDriveSource.ts`):** Smooths the map arrow and emits vehicle position updates. _(In live mode, GPS replaces this.)_
- **Road Bend Lookup (`roadContextProvider.ts` → `index.mjs`):** Calls AWS Lambda only when you move **≥ 50 m**, turn **≥ 25°**, or after **12 s** (4.5 s timeout);
- **Lead Tracking (`liteTracker.ts`):** Runs on each detection result inside `orchestrator.ts` to watch if the closest in-lane vehicle is growing across a frame window.
- **Risk Engine (`riskEngine.ts`):** Ticks independently combining detections, fog level, speed, and upcoming bends into a single prioritized risk warning.

### 5.3 Key Components

#### Perception: Object Detection & WebGL2 Prepass
- **WebGL2 Contrast Stretch (Why not a dehazing AI?):** Running a second AI model for dehazing in a mobile browser alongside YOLO would double memory usage and hurt frame rate.
- **Single-Pass Shader:** A lightweight WebGL2 GLSL shader inside **Worker 1** to improve frame clarity.
- **YOLO11n Postprocessing**:  Removes overlapping duplicate boxes using class-aware greedy **Non-Maximum Suppression (NMS)** with an **Intersection-over-Union (IoU)** threshold of `0.45` (capped at `40` boxes).

#### Visibility & Fog Estimation
- **Koschmieder's atmospheric scattering model:**  $I = J \cdot t + A(1 - t)$, where transmission $t$ drops in thick fog and airlight $A$ washes out contrast.
- **Weighted** `fogScore` : Combines six normalized cues (*edgeDensity, Luminance, Dark Channel Prior, Mean color saturation, Dark Channel 95th percentile, Upper-half brightness*).
- **Band Mapping(*low, medium, high*):** High Fog Score implies *low visibility* and vice - versa.    
- **Temporal Smoothing:** Prevents flicker from wiper blades or tree shadows by buffering the last 15 samples and requiring **3 consecutive confirmations** before switching bands.

#### Vehicle & Road Context
- **Speed & Direction:** When a phone's browser only shares location without speed or direction, it automatically calculates them from your movement—while filtering out minor GPS drift.
- **Sharp Bend Detection:** Matches your car's position and direction to the nearest road ahead, measures upcoming curves along the route.

#### Tracking
Without stereo cameras or LiDAR, `LiteTracker` uses a lightweight monocular heuristic:
- **In-Path Detection:** Checks whether an object's base falls inside the lane area directly ahead of your car.
- **Approaching Alert:** Tracks the closest vehicle or pedestrian in your lane and flags it as approaching if it steadily looks bigger over a few consecutive frames.

#### Risk Engine
On every 10 Hz tick, the risk engine computes stopping distance using standard kinematics:

$$d_{\text{stop}} = v \cdot t_r + \frac{v^2}{2a}$$

It evaluates four independent rules and picks the **highest severity** and applies ties break in the priority order below:
1. Sensor Failure
2. Closing Vehicle
3. Speed vs Visbility
4. Sharp Bend Ahead

#### Alerts & Arbitration
- **Pre-recorded Voice Clips:** Uses a set of 16 pre-recorded English and Hindi audio warnings.
- **Smart Alert Timing:** Prioritizes urgent warnings immediately while pausing lower-priority alerts and repeating messages.
- **Reliable Audio Playback:** Automatically switches to the browser's built-in text-to-speech if a clip fails to load.

### 5.4 Contracts-First Design (`@fog/contracts`)
All 12 shared data shapes and component interfaces plus API payloads live in `packages/contracts` with **zero runtime code**. That single boundary lets the team:
- Swap `BrowserGpsSource` with `VirtualDriveSource` with no change in UI
- Replace `LiteTracker` with a Time-to-Collision (TTC) tracker later by changing one import in `orchestrator.ts`.
- Keep `@fog/core`, `app/`, and `services/road-api` aligned at compile time.

### 5.5 Safety by Design
- **Never claim the road is clear:** No alert text or audio line ever says or implies the road is safe.
- **Conservative unknowns:** Night, glare, smeared lenses, and uninitialized visibility all map to `unknown`.
- **Advisory only:** Fog Copilot assists driver awareness.
- **Resilient failure modes:** Stale GPS expires after 3 s; stale road context expires after 15–30 s; stalled detection triggers a critical sensor-failure alert after 1 s.

---

## 6. Why AWS ?

Fog Copilot intentionally uses a **lean, serverless AWS footprint** in the Mumbai region (**`ap-south-1`**) to keep latency low for Indian users, privacy intact, and operating costs minimal. Every camera frame stays on the phone; AWS handles only what belongs in the cloud.

![Fig : System Overview](diagrams/fog-copilot-aws-setup.jpg)

| AWS Service                          | Why It Fits                                                                                                                                  |
| :----------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------- |
| **AWS Amplify Gen 3**                | Mobile cameras, GPS, and Service Workers require HTTPS; zero server management; clean SPA fallback                                           |
| **Amazon S3**                        | Keeps large binary weights out of the app bundle; `ap-south-1` minimizes initial download time; downloaded once per device into CacheStorage |
| **AWS Lambda**                       | Stateless, pay-per-request, warms cache of ~110 m grid cells for 10 min (max 200 entries) to shield OpenStreetMap from repeated calls        |
| **Amazon API Gateway (HTTP API v2)** | Simple, lower-cost alternative to REST API Gateway; built-in abuse protection for a public hackathon endpoint                                |
| **Amazon CloudWatch Logs**           | Easy debugging with a **7-day retention cap** to avoid runaway storage                                                                       |
| **AWS IAM**                          | Lambda can only write logs—no access to S3 or other account resources                                                                        |
| **Amazon Polly**                     | Pre-generated at build time (16 clips, ~10–26 KB each) so runtime audio has **zero latency, zero network calls, and zero per-drive cost**    |


### Cost & Scale Profile (Derived from Architecture)
- **Near-zero idle cost:** Every runtime service (Amplify static hosting, S3 object reads, Lambda + HTTP API) scales to zero when nobody is driving.
- **Minimal per-user traffic:** A phone downloads the ONNX model **once** and caches it locally; Polly clips are static assets bundled with the app. During a drive, `AwsRoadContextProvider` sends a tiny JSON request only every **50 m moved, 25° turned, or 12 s elapsed**, and Lambda caches each ~110 m grid cell in memory for 10 minutes.
- **Built-in cost guardrails:** HTTP API throttling (`5 req/s` steady, `10` burst) and 7-day CloudWatch log retention keep hackathon usage safely bounded.

### How We Would Extend on AWS (Future Work — Not Yet Built)
- **Amazon CloudFront** in front of S3/Amplify for faster edge caching across India.
- **DynamoDB + Telemetry API (`POST /telemetry`)** to store anonymized fog-sighting pings and crowdsource regional fog alerts.
- **Amazon SageMaker / S3 training pipeline** to fine-tune YOLO on Indian foggy road datasets including `auto_rickshaw`, stray cattle, and unlit trucks.

---

## 7. Automated Safety Checks(Vitest)

**Vitest** is an automated testing tool that checks our core driving logic in seconds to confirm every rule works as expected before the app runs on the road.

All **111 checks across 13 test suites passed**, verifying:
- **Visibility checks:** Correctly spotting fog levels and failing safe in darkness or glare.
- **Detection cleanup:** Removing duplicate object boxes and mapping them accurately to the screen.
- **GPS & road curves:** Calculating speed, direction, and sharp bends ahead.
- **Lane tracking:** Spotting when a vehicle in your lane is getting closer.
- **Risk & stopping math:** Checking stopping distances, safe speeds, and all four safety rules.
- **Alerts & wording:** Ensuring urgent warnings interrupt immediately, avoid spam, and never claim the road is clear.

---

## 8. Challenges Faced & Decisions

| Challenge                                                           | Options Considered                                                     | Decision                                                                                     | Trade-off                                                                                                   |
| ------------------------------------------------------------------- | ---------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| Clearing fog without slowing detection                              | Full AI dehazing; skip enhancement; fast contrast boost                | Single-pass WebGL2 contrast/gamma stretch on the detector's input.                           | Not photorealistic video, but keeps detection fast                                                          |
| Keeping the UI smooth during object detection                       | Run on main thread; offload to background workers; send video to cloud | Move heavy work to background workers and skip old frames instead of queuing                 | Slightly fewer frames processed, but always sees the newest view                                            |
| Estimating fog without a second AI model                            | Second neural net; weather API; visual cues                            | physics heuristic smoothed over 15 frames                                                    | Hand-tuned bands instead of exact meters, but tiny and fast                                                 |
| Spotting closing vehicles with one camera                           | Guess distance from uncalibrated lens; skip tracking; box-growth check | Flag a vehicle in your lane if its box height grows `≥ 10%` across 4/5 frames                | No metric distance/TTC and ~0.5 s delay, but needs no calibration                                           |
| Preventing alert spam while staying urgent                          | Simple timeout; priority manager with cooldowns                        | Instant escalation, 3 s hold before stepping down, 10 s repeat cooldown, offline audio clips | Delays repeat reminders for the same issue, but emergencies break through immediately                       |
| Missing GPS speed/heading & reversed map roads                      | Require hardware readings; derive motion & check both directions       | Estimate speed  from position deltas and scan roads forward & reverse                        | Slightly noisier motion at low speeds, but works on more phones and roads                                   |
| **1 vs. 2 background threads (clarity + detection vs. visibility)** | One shared worker for everything; two separate workers                 | **2 threads:** clarity + detection in Worker 1 (full speed); fog check in Worker 2           | Slight extra setup/memory, but fog checks never wait on heavy detection and each runs at its own ideal rate |

---
## 9. Impact & Future Work

### Who Benefits
- **Daily commuters & intercity drivers** on fog-prone corridors (Delhi–Agra, Haryana, Punjab, UP, Uttarakhand) who lack factory ADAS.
- **Commercial / logistics / cab operators** seeking low-cost safety aids across mixed fleets.
- **Two-wheeler and rural road users**, indirectly protected when approaching vehicles slow down earlier.

### Long-Term Vision
- **Indian-Road AI Training:** Train the detector specifically on foggy Indian roads so it reliably spots auto-rickshaws, tractors, stray cattle, and unlit rear ends.
- **True Distance & Stopped-Vehicle Warnings:** Upgrade tracking to estimate real distance in meters, closing speed, time-to-collision, and stopped vehicles ahead—not just box growth.
- **Night & Glare Support:** Improve low-light visibility and hazard detection so Fog Copilot stays useful after dark and against oncoming headlight glare, instead of falling back to "unknown."
- **More Regional Languages:** Add ready-to-play voice packs in Punjabi, Marathi, Bengali, Tamil, and other regional languages—no internet needed while driving.
- **Shared Live Fog Map (AWS):** Combine optional, anonymous fog sightings from drivers on the cloud so approaching vehicles get warned about dense fog _before_ entering it, even around blind bends.
- **Preloaded Rural Road Maps:** Store pre-calculated curve data by state on fast cloud storage for quicker, more reliable bend warnings across rural and highway corridors.
- **Hands-Free Dashboard Mode & Fleet Insights:** Add simple voice controls and optional safety summaries (never raw video) to help commercial fleets and cab operators spot high-risk fog routes.

---