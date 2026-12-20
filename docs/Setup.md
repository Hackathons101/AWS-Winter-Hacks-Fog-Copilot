# Setup Guide

Everything needed to run Fog Copilot locally, test it on a phone, and optionally deploy it to AWS.

For architecture and design details, see the [Design Document](./DESIGN.md).

---

## Prerequisites

- **Node.js** 20+ (22.x recommended—matches the Lambda runtime)
- **pnpm** (`corepack enable`)
- **Python 3** (only if you want to re-export the YOLO ONNX model)
- **AWS CLI** (only if deploying to AWS or regenerating Polly voice clips)

---

## 1. Run Locally

```bash
pnpm install
pnpm dev
```

The dev server starts with HTTPS on port `5173` (required for camera and GPS access).

### Test on Your Phone
1. Connect your phone and computer to the **same Wi-Fi**.
2. Open `https://<YOUR-PC-IP>:5173` in Chrome on your phone.
3. Accept the local certificate warning once.
4. Tap **Load & Cache Model**, allow Camera/GPS permissions, and tap **Start Detection**.

> No camera handy? Switch the video source to **Demo Fog Clip** or **Upload Clip**, and try **Virtual Road** mode to simulate driving on real Indian roads.

---

## 2. Build, Test & Lint

```bash
pnpm build      # Build the web app into app/dist
pnpm preview    # Preview the production build locally
pnpm test       # Run automated unit tests (packages/core)
pnpm lint       # Run ESLint across .ts / .tsx files
```

---

## 3. Environment Variables (Optional)

Set these in a root `.env` / `.env.local` file (or in Amplify environment variables):

| Variable | Purpose | Default |
| :--- | :--- | :--- |
| `VITE_MODEL_URL` | URL to `yolo11n_320.onnx` (S3, CloudFront, or `/models/yolo11n_320.onnx`) | Default S3 URL in `ap-south-1` |
| `VITE_ROAD_API_URL` | Deployed Road Bend API endpoint (`POST /road`) | Empty (bend API disabled) |
| `VITE_DEMO_VIDEO_URL` | URL for the Demo Fog Clip | `/videos/fog_demo.mp4` |

---

## 4. Regenerate the AI Model (Optional)

Only needed if you want to export your own YOLO weights to `app/public/models/yolo11n_320.onnx`:

```bash
pip install ultralytics onnx onnxslim
python scripts/export_yolo_onnx.py
```

---

## 5. Regenerate Voice Alerts with Amazon Polly (Optional)

All 16 English and Hindi clips are already stored in `app/public/audio/en/` and `app/public/audio/hi/`. To rebuild them after editing alert text:

1. Sign in to AWS CLI (`aws login`).
2. Run:

```bash
pnpm dlx tsx scripts/gen_audio_polly.ts
```

Uses `ap-south-1` by default (override with `AWS_REGION`).

---

## 6. Deploy to AWS (Optional, PowerShell)

All scripts default to Mumbai (`ap-south-1`). Sign in first with `aws login`.

### A. Deploy the Road Bend API (Lambda + API Gateway + CloudWatch)
```powershell
.\scripts\deploy_road_api.ps1
```
Copy the `VITE_ROAD_API_URL=...` value printed at the end.

### B. Deploy the Web App & Model (S3 + Amplify Gen 3)
```powershell
.\scripts\deploy_aws.ps1 -RoadApiUrl "<VITE_ROAD_API_URL>"
```
Useful flags:
- `-UploadModel` — force re-uploading `app/public/models/yolo11n_320.onnx` to S3.
- `-SkipS3Config` — skip updating bucket policy and CORS.
- Leave off `-RoadApiUrl` to deploy without the road-bend API.

---

## Troubleshooting

- **Camera won't open:** Make sure you opened the app over `https://` (not `http://`) and granted browser camera permission.
- **No sound on mobile:** Audio unlocks on the **Start Detection** tap—check that your phone isn't muted.
- **Model fails to download:** Check that `VITE_MODEL_URL` is reachable and returns an ONNX binary (not an HTML error page), or place `yolo11n_320.onnx` in `app/public/models/` and point `VITE_MODEL_URL` to `/models/yolo11n_320.onnx`.
- **Slow detection after deploy:** Open browser DevTools console on the live site and run `window.crossOriginIsolated`. It should print `true` for 4-thread WASM fallback (configured via `customhttp.yml`).
- **Demo clip missing:** Ensure `app/public/videos/fog_demo.mp4` exists, or set `VITE_DEMO_VIDEO_URL`.
