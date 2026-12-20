# Fog Copilot: Local Setup Guide

How to install, configure and run Fog Copilot on your own machine. The core app runs entirely locally. The AWS pieces (road-bend API, Polly voice clips, hosting) are optional and covered at the end.

---

## 1. What you need

| Tool | Version | Needed for |
| :-- | :-- | :-- |
| **Node.js** | 20 LTS or 22 LTS | Everything |
| **pnpm** | 9 or newer | Everything (the repo is a pnpm workspace) |
| **Git** | any recent | Cloning |
| **A modern browser** | Chrome or Edge (recommended), Safari 16.4+ | WebGL2 and WebGPU in Web Workers, camera, GPS |
| **Python** | 3.9 to 3.12 | *Optional:* re-exporting the YOLO model |
| **AWS CLI v2** + an AWS account | latest | *Optional:* Polly audio, Road API, deployment |
| **PowerShell** (Windows) or `pwsh` (macOS/Linux) | 5.1+ / 7+ | *Optional:* the `deploy_*.ps1` scripts |

Enable pnpm through Node's bundled Corepack if you don't have it:

```bash
corepack enable
pnpm --version
```

---

## 2. Get the code and install

```bash
git clone https://github.com/lakshyasinghal25/AWS-Winter-Hacks-Fog-Copilot.git Fog-Copilot
cd Fog-Copilot
pnpm install
```

Project layout (the parts you will touch):

```
Fog-Copilot/
├── app/                      Vite + React web app (the UI you run)
│   └── public/
│       ├── models/           best_320.onnx            (detector)
│       ├── audio/{en,hi}/    <messageKey>.mp3            (alert voice clips)
│       └── videos/           fog_demo.mp4                (optional demo clip)
├── packages/
│   ├── contracts/            shared types and interfaces (no runtime code)
│   └── core/                 risk engine, arbiter, tracker, geometry (+ tests)
├── services/road-api/        index.mjs, the AWS Lambda for road-bend lookups
└── scripts/                  export_yolo_onnx.py, gen_audio_polly.ts, deploy_*.ps1
```

---

## 3. Add the required assets

The app needs the detector model. Audio clips and the demo video are optional.

### 3.1 YOLO model (required)

The app expects `app/public/models/best_320.onnx`. If it is already in the repo, skip ahead. Otherwise export it:

```bash
pip install ultralytics onnx onnxslim
python scripts/export_yolo_onnx.py            # YOLO11n, 320x320
```

Run it from the **repo root**, because the script writes to `app/public/models/` relative to the current folder.

Options:

- `--model yolov8n.pt` exports YOLOv8n instead of YOLO11n.
- `--half` exports FP16 weights. Use it only if you run on WebGPU.
- `--imgsz 480` exports at a different size. Note that the script **always saves the file as `best_320.onnx`**, whatever the size. If you change the size, also change `MODEL_INPUT_SIZE` in `app/src/config/modelConfig.ts` to match, because the exported model has a fixed input size.

### 3.2 Alert audio (optional)

The app plays pre-recorded English and Hindi clips from `app/public/audio/{en,hi}/<key>.mp3`. If a clip is missing or fails to load, it falls back to the browser's built-in speech, so you can skip this step for local testing.

To generate the clips with Amazon Polly (voice *Kajal*, neural, `en-IN` and `hi-IN`):

```bash
aws login                      # or: aws configure   (needs polly:SynthesizeSpeech)
pnpm dlx tsx scripts/gen_audio_polly.ts
```

The region defaults to `ap-south-1`. Set `AWS_REGION` to change it. The script imports `@aws-sdk/client-polly`, so make sure it is installed in the workspace (`pnpm add -D -w @aws-sdk/client-polly` if it is not).

### 3.3 Demo video (optional)

The **Demo clip** input plays `/videos/fog_demo.mp4`. Either:

- put a foggy dashcam clip at `app/public/videos/fog_demo.mp4`, or
- set `VITE_DEMO_VIDEO_URL` (see below), or
- skip it and use **Upload clip** in the UI to pick any MP4 or WebM from your computer.

---

## 4. Configuration (environment variables)

Everything is optional for a basic local run. Create a file named `.env.local` in the folder that holds the Vite config (normally `app/`). If your Vite config sets `envDir` to the repo root, put it there instead.

```ini
# Where the app downloads the ONNX model from.
# Leave unset to use the app's default, or force the local file:
VITE_MODEL_URL=/models/best_320.onnx

# Road-bend API (AWS Lambda behind API Gateway). Leave unset to run without it.
VITE_ROAD_API_URL=https://<api-id>.execute-api.ap-south-1.amazonaws.com/road

# Demo clip location, if you don't want to use /videos/fog_demo.mp4
VITE_DEMO_VIDEO_URL=/videos/fog_demo.mp4
```

Without `VITE_ROAD_API_URL`, the AWS road-context status stays "unavailable". Virtual Road mode still works, because bends are then read from the OpenStreetMap route itself. Live GPS mode has no bend warnings without the API.

Restart the dev server after changing any `VITE_*` value.

---

## 5. Run it

```bash
pnpm dev
```

Open the URL it prints (Vite's default is <http://localhost:5173>). The exact script name comes from the root `package.json`. If `pnpm dev` is not defined, run `pnpm --filter app dev`.

### First run, step by step

1. **Model:** open the **Model** section in the right-hand panel and press **Load & cache model**. The chip changes to **Cached**. It downloads once and is then cached in the browser.
2. **Location source:** pick **Virtual road** (no GPS needed) and choose one of the four Indian road presets, or pick **Live GPS** (needs location permission).
3. **Video source:** choose **Upload clip**, **Demo clip**, or **Rear camera** (needs camera permission).
4. Press **Start drive + detection** (or **Start detection**). This click also unlocks browser audio, which is why alerts can play without another tap later.
5. Open **Live stats** in the header for FPS, prepass time, YOLO time, visibility, speed, heading and the next bend. Tune contrast, gamma, black point and confidence under **Fog tuning**.

Virtual Road mode needs an internet connection. It loads the route from the public OSRM service and the map tiles from OpenStreetMap.

---

## 6. Test on a phone

Browsers only allow camera and location on **HTTPS** pages (and on `localhost`). A plain `http://192.168.x.x:5173` address from your laptop will not work on a phone. Two ways around it:

- **Tunnel:** expose the dev server over HTTPS with a tunnelling tool (for example Cloudflare Tunnel or ngrok) and open that URL on the phone.
- **Deploy a preview:** use the Amplify deployment in section 8, which is HTTPS by default.

---

## 7. Run the tests

```bash
pnpm test
```

This runs the Vitest suites (risk engine, alert arbiter, tracker, geometry, visibility and more) across the workspace. Run it from the repo root.

---

## 8. Optional: deploy to AWS

All scripts are PowerShell and expect to be run **from the repo root**, after `aws login`. If Windows blocks them, allow scripts for the current session first:

```powershell
Set-ExecutionPolicy -Scope Process Bypass
```

### 8.1 Road-bend API (Lambda + HTTP API)

```powershell
.\scripts\deploy_road_api.ps1
```

This creates the IAM role, packages `services/road-api/index.mjs`, creates the `fog-copilot-road` Lambda (Node 22, 7-day log retention), and an HTTP API with a `POST /road` route (throttled to 5 requests per second, burst 10). When it finishes it prints:

```
VITE_ROAD_API_URL=https://<api-id>.execute-api.ap-south-1.amazonaws.com/road
```

Copy that line into your `.env.local` to use it locally.

### 8.2 Web app and model hosting (S3 + Amplify Gen 3)

```powershell
.\scripts\deploy_aws.ps1 -RoadApiUrl "<the URL from 8.1>"
```

This ensures the S3 bucket (CORS and public read on `models/*`), uploads the ONNX model if it is missing (add `-UploadModel` to force a re-upload), sets `VITE_MODEL_URL` on the Amplify app, runs `pnpm build`, and deploys a preview.

S3 bucket names are global. If you are working from a fork, pass your own: `-BucketName <your-unique-bucket>`. Other parameters (`-Region`, `-AppName`, `-ModelKey`) are documented at the top of the script.

---

## 9. Troubleshooting

| Symptom | Likely cause and fix |
| :-- | :-- |
| Camera or location prompt never appears | The page is not on HTTPS or `localhost`. See section 6. |
| Model fails to load or shows a 404 | `best_320.onnx` is missing from `app/public/models/`, or `VITE_MODEL_URL` points to the wrong place. Press **Clear cache**, then **Load & cache model**. |
| Model loads but detections look random or the page errors | The ONNX input size does not match `MODEL_INPUT_SIZE`. Re-export at the size you configured (section 3.1). |
| "Demo fog clip not found" | `app/public/videos/fog_demo.mp4` is missing and `VITE_DEMO_VIDEO_URL` is not set. Add the file or use **Upload clip**. |
| No sound | Press Start at least once (it unlocks audio) and check the tab is not muted. Missing MP3s fall back to browser speech. |
| Road API shows "unavailable" | `VITE_ROAD_API_URL` is unset, or the call is failing. Open the browser console and look for `[RoadContext]` warnings (timeouts, CORS or HTTP errors). Restart the dev server after changing the variable. |
| Processing mode says `cpu-fallback` | WebGL2 is not available in workers on this browser or device. It still works, but the prepass is slower. |
| Map is blank or the route will not load | Virtual Road needs internet for OSRM and OpenStreetMap tiles. The public OSRM server can rate-limit, so wait a moment and retry. |
| Low FPS | The detector is the bottleneck (the **YOLO** time in **Live stats**). Use Chrome or Edge, close other heavy tabs, and keep the model at 320. |

---

> Fog Copilot is an advisory prototype. It is **not** a certified safety system.
