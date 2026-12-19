# Visibility Estimator

Pure logic for `packages/core/src/visibility` (planned/in-progress). No DOM, no network. Runs inside `app/src/workers/visibility.worker.ts` at ~4 Hz on a downscaled `160x120` frame and emits a `VisibilityResult` (`low` | `medium` | `high` | `unknown`).

## 1. Mathematical Intuition: Koschmieder's Model

A camera pixel $I(x)$ viewing a scene point at distance $d(x)$ obeys the atmospheric scattering model:

$$I(x) = J(x)\,t(x) + A\bigl(1 - t(x)\bigr), \qquad t(x) = e^{-\beta\,d(x)}$$

- $I(x)$: observed RGB pixel from the camera
- $J(x)$: true haze-free scene color
- $A$: global atmospheric light (the white/gray fog veil)
- $t(x) \in (0, 1]$: transmission (fraction of scene light that survives)
- $\beta$: scattering/extinction coefficient (larger $\beta$ = thicker fog)

Meteorological visibility $V$ (the distance at which contrast drops to 2%) is $V \approx \frac{3.912}{\beta}$ (or $\frac{2.996}{\beta}$ at 5%).

**Why we don't solve for $\beta$ directly:** A single RGB frame does not give metric depth $d(x)$ or exact airlight $A$. Instead, we measure **6 observable physical consequences** of $t(x)$ shrinking and $A(1 - t(x))$ growing — all on normalized RGB values $r, g, b \in [0, 1]$.

## 2. The 6 Features

First, convert each pixel to perceptual luminance (Rec. 601):

$$Y = 0.299r + 0.587g + 0.114b$$

Crop to the **road-to-horizon ROI** (e.g., `y ∈ [0.20 H, 0.85 H]`) for the main features so the car hood/dashboard and extreme top sky do not bias the estimate.

| Feature | Formula / Computation | As fog thickens | Why we include it |
| :--- | :--- | :--- | :--- |
| **`lumaStd`** (RMS contrast) | $\sigma_Y = \sqrt{\frac{1}{N}\sum (Y_i - \mu_Y)^2}$ | **Drops ↓** | Adding a uniform veil $A$ compresses all pixel intensities toward a narrow gray band. |
| **`edgeDensity`** | Fraction of pixels where gradient magnitude $\sqrt{g_x^2 + g_y^2} > \tau_e$ (Sobel 3×3 on $Y$) | **Drops ↓** | Since $\nabla I \approx t\,\nabla J$, fog erases lane markings, silhouettes, and far edges. |
| **`darkChannelMean`** | For small patches $\Omega$ (e.g., 5×5): $D(\Omega) = \min_{p \in \Omega}\min(r_p, g_p, b_p)$; average over patches | **Rises ↑** | Clear outdoor scenes almost always contain dark pixels (shadows, asphalt, foliage), so $D \approx 0$. Fog lifts $D$ toward $A(1 - t)$. Patch min avoids single-pixel noise. |
| **`darkChannelP95`** | 95th percentile of patch values $D(\Omega)$ | **Rises ↑** | Catches dense haze in the upper/distant portion of the scene even when foreground asphalt right in front of the bumper is still dark. |
| **`upperHalfBrightness`** | Mean of $Y$ in the upper half ($y < 0.5 H$) | **Rises ↑** | Tracks veiling glare / bright horizon washout in daytime fog. |
| **`meanSaturation`** | Mean of $S = \frac{\max(r, g, b) - \min(r, g, b)}{\max(r, g, b)}$ ($0$ if $\max < 10^{-4}$) | **Drops ↓** | Adding neutral fog $(A, A, A)$ pulls all channels together, washing color out toward gray/white. |

We also compute **`meanLuma`** ($\mu_Y$) for the safety guard below.

## 3. Scoring, Bands & Safety Guard

### Safety guard (runs FIRST, before scoring)
Emit `band = 'unknown'`, `confidence = 0` if any of these hold:

- `meanLuma < 0.10` — night, tunnel, or covered lens *(critical: at night the dark channel is near 0 even in thick fog, so without this guard the estimator would falsely predict `'high'`)*
- `meanLuma > 0.90` — pure whiteout, blinding headlight glare, or overexposure
- `edgeDensity < 0.005` — blank, fogged-over, smeared lens, or uniform wall

Because `app/src/config/riskConfig.ts` maps `'unknown'` to **40 m** (same conservative value as `'low'`), failing safe prevents blindly treating unassessable frames as clear.

### Feature normalization
Define `clamp01(x) = Math.min(1, Math.max(0, x))`. Map each feature into a "fogginess" sub-score $s_i \in [0, 1]$:

- For features that **rise** in fog (`darkChannelMean`, `darkChannelP95`, `upperHalfBrightness`):

  $$s_i = \operatorname{clamp}_{0,1}\!\left(\frac{f_i - \text{clear}_i}{\text{fog}_i - \text{clear}_i}\right)$$

- For features that **drop** in fog (`lumaStd`, `edgeDensity`, `meanSaturation`):

  $$s_i = 1 - \operatorname{clamp}_{0,1}\!\left(\frac{f_i - \text{fog}_i}{\text{clear}_i - \text{fog}_i}\right)$$

### Weighted score & band thresholds

$$\text{fogScore} = \sum_i w_i\,s_i \qquad \left(\sum_i w_i = 1\right)$$

- `fogScore >= T_low` (e.g., `0.62`) → **`'low'`** (< 50 m)
- `fogScore >= T_med` (e.g., `0.36`) → **`'medium'`** (50–150 m)
- otherwise → **`'high'`** (> 150 m)

Give `upperHalfBrightness` a small weight (e.g., `0.05–0.08`) because a sunny clear sky can also be bright. Let `lumaStd`, `edgeDensity`, `darkChannelMean`, `darkChannelP95`, and `meanSaturation` carry the majority of the weight.

### Confidence score (margin from nearest boundary)
- `'low'`: distance above `T_low`, scaled to `[0, 1]`
- `'high'`: distance below `T_med`, scaled to `[0, 1]`
- `'medium'`: distance to the closer of `T_med` and `T_low`, scaled to `[0, 1]`

Borderline frames naturally report low confidence (`~0.1–0.3`), while unmistakably clear or foggy frames report high confidence (`~0.8–1.0`).

## 4. Temporal Smoothing & Hysteresis

Single frames flicker due to wiper swipes, passing bright vehicles, tree shadows, or auto-exposure jumps. Stabilize predictions in three steps:

1. **Ring buffer** of the last `15` raw predictions (~3.75 s at 4 Hz).
2. **Candidate selection:** majority vote over the 15 bands in the window (including `'unknown'`, so a real blackout can take over). Break ties conservatively: `unknown > low > medium > high`.
3. **Hysteresis (`confirmCount = 3`):** only switch `committedBand` after the candidate band agrees for **3 consecutive** updates (~0.75 s at 4 Hz). Commit the very first sample immediately on startup so the UI does not stay blank.

## 5. End-to-End Flow

```mermaid
flowchart LR
  V["Video / Camera Frame"] -->|"~4 Hz, resize 160x120"| FD["frameDispatcher.ts"]
  FD -->|"transfer ImageBitmap"| VW["visibility.worker.ts"]
  VW -->|"OffscreenCanvas getImageData"| F["features.ts (ROI + 6 features)"]
  F -->|"VisibilityFeatures"| C["classifier.ts (guard + fogScore)"]
  C -->|"raw VisBand + conf"| S["smoother.ts (15-win + 3x hyst)"]
  S -->|"VisibilityResult"| O["orchestrator.ts"]
  O --> R["DefaultRiskEngine (visibleDistM)"]
  O --> UI["App.tsx HUD pill"]
```

## 6. Known Limits & Upgrade Path

- **No nighttime fog classification:** Dark frames safely return `'unknown'` (conservative 40 m in `riskConfig.ts`).
- **Overcast bright skies:** Clear overcast days can nudge `fogScore` slightly upward (mitigated by keeping `upperHalfBrightness` low-weight).
- **Non-metric output:** Classifies into 3 bands (`low` / `medium` / `high`) rather than predicting exact visibility in metres.
- **Upgrade path:** Keep `features.ts` and `smoother.ts` unchanged and replace only `classifier.ts` with a 3-class logistic regression (`softmax(W z + b)`) loaded from `public/models/visibility.json` trained on labeled clips.
