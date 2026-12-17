import { MODEL_CACHE_NAME } from '../config/modelConfig';

export interface ModelLoadProgress {
  loadedBytes: number;
  totalBytes: number | null;
  status: 'checking-cache' | 'downloading' | 'cached' | 'storing';
}

export interface LoadedModelResult {
  buffer: ArrayBuffer;
  source: 'cache' | 'network';
  byteLength: number;
  loadMs: number;
}

export async function isModelCached(modelUrl: string): Promise<boolean> {
  if (!('caches' in window)) return false;
  const cache = await caches.open(MODEL_CACHE_NAME);
  const match = await cache.match(modelUrl);
  return Boolean(match);
}

export async function clearModelCache(): Promise<void> {
  if (!('caches' in window)) return;
  await caches.delete(MODEL_CACHE_NAME);
}

/**
 * Fetches ONNX model weights from AWS S3 / CloudFront (or fallback URL),
 * persists them in browser CacheStorage, and serves subsequent runs offline.
 */
export async function loadModelWithCache(
  modelUrl: string,
  onProgress?: (p: ModelLoadProgress) => void
): Promise<LoadedModelResult> {
  const t0 = performance.now();
  onProgress?.({ loadedBytes: 0, totalBytes: null, status: 'checking-cache' });

  const hasCacheApi = 'caches' in window;
  if (hasCacheApi) {
    const cache = await caches.open(MODEL_CACHE_NAME);
    const cachedRes = await cache.match(modelUrl);
    if (cachedRes) {
      const buffer = await cachedRes.arrayBuffer();
      if (buffer.byteLength > 1024) {
        onProgress?.({
          loadedBytes: buffer.byteLength,
          totalBytes: buffer.byteLength,
          status: 'cached',
        });
        return {
          buffer,
          source: 'cache',
          byteLength: buffer.byteLength,
          loadMs: performance.now() - t0,
        };
      }
    }
  }

  onProgress?.({ loadedBytes: 0, totalBytes: null, status: 'downloading' });
  const response = await fetch(modelUrl, { mode: 'cors', cache: 'no-store' });

  if (!response.ok) {
    throw new Error(
      `Failed to fetch model (${response.status} ${response.statusText}) from ${modelUrl}`
    );
  }

  const contentType = response.headers.get('content-type') ?? '';
  if (contentType.includes('text/html')) {
    throw new Error(
      `Model URL returned HTML instead of ONNX binary (${modelUrl}). Verify S3/local file exists.`
    );
  }

  const totalHeader = response.headers.get('content-length');
  const totalBytes = totalHeader ? parseInt(totalHeader, 10) : null;

  let buffer: ArrayBuffer;
  if (response.body) {
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let loadedBytes = 0;

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        chunks.push(value);
        loadedBytes += value.byteLength;
        onProgress?.({ loadedBytes, totalBytes, status: 'downloading' });
      }
    }

    const merged = new Uint8Array(loadedBytes);
    let offset = 0;
    for (const chunk of chunks) {
      merged.set(chunk, offset);
      offset += chunk.byteLength;
    }
    buffer = merged.buffer;
  } else {
    buffer = await response.arrayBuffer();
  }

  if (hasCacheApi) {
    onProgress?.({
      loadedBytes: buffer.byteLength,
      totalBytes: buffer.byteLength,
      status: 'storing',
    });
    const cache = await caches.open(MODEL_CACHE_NAME);
    const cacheResponse = new Response(buffer.slice(0), {
      headers: {
        'Content-Type': 'application/octet-stream',
        'Content-Length': String(buffer.byteLength),
      },
    });
    await cache.put(modelUrl, cacheResponse);
    await navigator.storage?.persist?.().catch(() => false);
  }

  return {
    buffer,
    source: 'network',
    byteLength: buffer.byteLength,
    loadMs: performance.now() - t0,
  };
}
