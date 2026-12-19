import { describe, expect, it } from 'vitest';
import {
  classifyVisibility,
  extractVisibilityFeatures,
  VisibilitySmoother,
  type RgbaFrame,
} from './index';

function makeSolidFrame(width: number, height: number, r: number, g: number, b: number): RgbaFrame {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = r;
    data[i + 1] = g;
    data[i + 2] = b;
    data[i + 3] = 255;
  }
  return { data, width, height };
}

/** Colorful high-contrast checkerboard blended with white fog via transmission t in [0..1]. */
function makeCheckerboard(width: number, height: number, transmission: number): RgbaFrame {
  const data = new Uint8ClampedArray(width * height * 4);
  const airlight = 225;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const dark = ((Math.floor(x / 8) + Math.floor(y / 8)) % 2) === 0;
      const jr = dark ? 20 : 200;
      const jg = dark ? 25 : 40;
      const jb = dark ? 20 : 180;
      const i = (y * width + x) * 4;
      data[i] = Math.round(jr * transmission + airlight * (1 - transmission));
      data[i + 1] = Math.round(jg * transmission + airlight * (1 - transmission));
      data[i + 2] = Math.round(jb * transmission + airlight * (1 - transmission));
      data[i + 3] = 255;
    }
  }
  return { data, width, height };
}

describe('extractVisibilityFeatures', () => {
  it('handles solid black and solid white frames', () => {
    const black = extractVisibilityFeatures(makeSolidFrame(40, 40, 0, 0, 0));
    expect(black.meanLuma).toBeCloseTo(0);
    expect(black.lumaStd).toBeCloseTo(0);
    expect(black.edgeDensity).toBeCloseTo(0);
    expect(black.darkChannelMean).toBeCloseTo(0);

    const white = extractVisibilityFeatures(makeSolidFrame(40, 40, 255, 255, 255));
    expect(white.meanLuma).toBeCloseTo(1);
    expect(white.lumaStd).toBeCloseTo(0);
    expect(white.edgeDensity).toBeCloseTo(0);
    expect(white.darkChannelMean).toBeCloseTo(1);
    expect(white.meanSaturation).toBeCloseTo(0);
  });

  it('moves all fog cues in the expected direction under Koschmieder blending', () => {
    const clear = extractVisibilityFeatures(makeCheckerboard(80, 60, 1.0));
    const foggy = extractVisibilityFeatures(makeCheckerboard(80, 60, 0.25));

    expect(foggy.lumaStd).toBeLessThan(clear.lumaStd);
    expect(foggy.edgeDensity).toBeLessThan(clear.edgeDensity);
    expect(foggy.meanSaturation).toBeLessThan(clear.meanSaturation);
    expect(foggy.darkChannelMean).toBeGreaterThan(clear.darkChannelMean);
    expect(foggy.darkChannelP95).toBeGreaterThan(clear.darkChannelP95);
  });
});

describe('classifyVisibility', () => {
  it('returns unknown for pitch-black, whiteout, and flat frames', () => {
    expect(classifyVisibility(extractVisibilityFeatures(makeSolidFrame(40, 40, 0, 0, 0))).band).toBe('unknown');
    expect(classifyVisibility(extractVisibilityFeatures(makeSolidFrame(40, 40, 255, 255, 255))).band).toBe('unknown');
    expect(classifyVisibility(extractVisibilityFeatures(makeSolidFrame(40, 40, 128, 128, 128))).band).toBe('unknown');
  });

  it('classifies clear vs dense-fog synthetic scenes', () => {
    const clearRes = classifyVisibility(extractVisibilityFeatures(makeCheckerboard(80, 60, 1.0)));
    const fogRes = classifyVisibility(extractVisibilityFeatures(makeCheckerboard(80, 60, 0.2)));
    expect(clearRes.band).toBe('high');
    expect(fogRes.band).toBe('low');
    expect(fogRes.fogScore).toBeGreaterThan(clearRes.fogScore);
  });
});

describe('VisibilitySmoother', () => {
  it('ignores brief glitches and switches after sustained change', () => {
    const s = new VisibilitySmoother({ windowSize: 5, confirmCount: 3 });
    expect(s.push({ band: 'high', confidence: 0.8, fogScore: 0.1, isUnsafe: false }).band).toBe('high');
    s.push({ band: 'high', confidence: 0.8, fogScore: 0.1, isUnsafe: false });
    s.push({ band: 'high', confidence: 0.8, fogScore: 0.1, isUnsafe: false });

    // 1 stray low frame should not flip the output
    expect(s.push({ band: 'low', confidence: 0.8, fogScore: 0.9, isUnsafe: false }).band).toBe('high');

    // Sustained low frames should eventually commit 'low'
    let last = 'high';
    for (let i = 0; i < 6; i++) {
      last = s.push({ band: 'low', confidence: 0.8, fogScore: 0.9, isUnsafe: false }).band;
    }
    expect(last).toBe('low');

    s.reset();
    expect(s.push({ band: 'high', confidence: 0.9, fogScore: 0.1, isUnsafe: false }).band).toBe('high');
  });

  it('breaks ties conservatively toward worse visibility', () => {
    const s = new VisibilitySmoother({ windowSize: 2, confirmCount: 1 });
    s.push({ band: 'high', confidence: 0.8, fogScore: 0.1, isUnsafe: false });
    expect(s.push({ band: 'low', confidence: 0.8, fogScore: 0.9, isUnsafe: false }).band).toBe('low');
  });
});