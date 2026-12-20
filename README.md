# Fog Copilot

A phone-browser driving assistant for foggy Indian roads. It spots hazards ahead, estimates fog visibility, checks upcoming sharp bends, and plays hands-free voice alerts—while keeping all camera video on your device.

> **Demo Video:** [Demo Video](https://www.youtube.com/watch?v=Ziv8sWFkb-s)  
> **Live App:** [Fog-Copilot](https://preview-w7uz--fog-copilot.amplify.app/)  
> **Docs:** [Design Document](./docs/Fog-Copilot.md)  ;  [Setup Guide](./docs/Setup.md)

---

## What It Does

- **On-device hazard detection:** Uses a fine-tuned 5-class YOLO11n model (`person`, `bicycle`, `car`, `motorcycle`, `bus`) trained on RTTS fog + 25% clear COCO vehicle images ([benchmark & training notebook](./notebooks/fog_yolo11n_benchmark.ipynb))—no video is uploaded.
- **Fog-cut contrast boost:** Sharpens washed-out hazy frames before detection, with a live on/off toggle and preview window.
- **Visibility check:** Estimates fog level (`High`, `Medium`, `Low`, or `Unknown`) and fails safe in darkness, glare, or a blocked lens.
- **GPS & sharp-bend alerts:** Uses live speed/direction plus OpenStreetMap road shapes to warn before tight curves in poor visibility.
- **Hands-free audio alerts:** Speaks short, spam-free warnings (English active; Hindi clips pre-generated and ready).
- **Virtual Road demo mode:** Test safely on four real Indian roads (Kolli Hills, Mussoorie–Dehradun, Mumbai–Pune Expressway, Yamuna Expressway) alongside video playback.

## How It Works

1. Your phone grabs frames from the rear camera (or a demo/uploaded clip).
2. Two background lanes run in parallel: one sharpens fog and detects hazards; the other checks visibility 4 times a second.
3. Ten times a second, a safety engine compares stopping distance against visible distance and plays a clear banner + voice warning when needed.

![Fog Copilot — How It Works](./docs/diagrams/fog-copilot-architecture.jpg)

## AWS Services Used (`ap-south-1`, Mumbai)

- **AWS Amplify Gen 3** — Hosts the web app over HTTPS.
- **Amazon S3** — Stores the AI model (downloaded once and cached on the phone).
- **AWS Lambda + API Gateway** — Finds upcoming sharp road bends from OpenStreetMap.
- **Amazon CloudWatch Logs** — Keeps timing/health logs for 7 days.
- **AWS IAM** — Minimal permissions for the road-bend Lambda.
- **Amazon Polly** — Used at build time to generate the 16 English & Hindi voice clips (played offline).

## Quick Start

```bash
pnpm install
pnpm dev
```

Open `https://<YOUR-PC-IP>:5173` on your phone (same Wi-Fi), accept the local HTTPS warning once, tap **Load & Cache Model**, then **Start Detection**.

For full local setup, ONNX export, audio generation, and AWS deployment steps, see the [Setup Guide](./docs/Setup.md).

## Repo Layout

| Folder | What's Inside |
| :--- | :--- |
| `app/` | Browser web app (camera, HUD, audio, Virtual Road map, background workers) |
| `packages/core/` | Pure safety logic (visibility, tracking, bend math, risk rules, alert filtering, tests) |
| `packages/contracts/` | Shared TypeScript types connecting every module |
| `services/road-api/` | Zero-dependency AWS Lambda for road-bend lookups |
| `scripts/` | Model export, Polly voice generation, and AWS deploy scripts |
| `docs/` | Design document and technical notes |

## Disclaimer

Fog Copilot is an **advisory-only hackathon prototype**, not a certified automotive safety system. Never rely on it as your sole source of awareness, and always drive according to road conditions.

## Hackathon & Team

Built for **WeMakeDevs × AWS Winter Hacks**.

- Team: **peaky-blinders ->** Lakshya Singhal (@freestyler) & Pranjal Kabra (@proline) **KB9VNJ**
