// Zero-dependency AWS Lambda (Node.js 22.x, HTTP API payload v2.0)
// Matches @fog/contracts RoadContextRequest -> RoadContextResponse

const EARTH_RADIUS_M = 6_371_000;
const OVERPASS_URLS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
];
const CACHE_TTL_MS = 10 * 60 * 1000;
const CACHE_MAX_ENTRIES = 200;

/** Warm-instance cache keyed by ~110 m rounded grid cell + lookahead */
const wayCache = new Map();

const toRad = (d) => (d * Math.PI) / 180;
const toDeg = (r) => (r * 180) / Math.PI;

function haversineDistanceM(lat1, lon1, lat2, lon2) {
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(a)));
}

function bearingDeg(lat1, lon1, lat2, lon2) {
  const phi1 = toRad(lat1);
  const phi2 = toRad(lat2);
  const dLon = toRad(lon2 - lon1);
  const y = Math.sin(dLon) * Math.cos(phi2);
  const x =
    Math.cos(phi1) * Math.sin(phi2) -
    Math.sin(phi1) * Math.cos(phi2) * Math.cos(dLon);
  return (toDeg(Math.atan2(y, x)) + 360) % 360;
}

function angleDiffDeg(a, b) {
  return Math.abs(((((a - b) % 360) + 540) % 360) - 180);
}

function circumcircleRadiusM(p1, p2, p3) {
  const cosLat = Math.cos(toRad(p2.lat));
  const aX = (p1.lon - p2.lon) * 111_320 * cosLat;
  const aY = (p1.lat - p2.lat) * 110_540;
  const cX = (p3.lon - p2.lon) * 111_320 * cosLat;
  const cY = (p3.lat - p2.lat) * 110_540;
  const a = Math.hypot(aX, aY);
  const b = Math.hypot(cX, cY);
  const c = Math.hypot(cX - aX, cY - aY);
  const twiceArea = Math.abs(aX * cY - aY * cX);
  if (twiceArea < 1e-3 || a < 1 || b < 1 || c < 1) return Infinity;
  return (a * b * c) / (2 * twiceArea);
}

function findNextBendFromWays(ways, lat, lon, headingDeg, lookaheadM) {
  const maxBendRadiusM = 250;
  const sampleSpacingM = 20;
  const maxHeadingDiffDeg = 65;
  const maxSnapDistanceM = 40;

  let bestScore = Infinity;
  let bestOrdered = null;

  for (const way of ways) {
    if (way.length < 3) continue;
    let closestIdx = 0;
    let closestDist = Infinity;
    for (let i = 0; i < way.length; i++) {
      const d = haversineDistanceM(lat, lon, way[i].lat, way[i].lon);
      if (d < closestDist) {
        closestDist = d;
        closestIdx = i;
      }
    }
    if (closestDist > maxSnapDistanceM) continue;

    if (closestIdx < way.length - 1) {
      const fwd = bearingDeg(
        way[closestIdx].lat,
        way[closestIdx].lon,
        way[closestIdx + 1].lat,
        way[closestIdx + 1].lon
      );
      const diff = angleDiffDeg(headingDeg, fwd);
      if (diff <= maxHeadingDiffDeg && closestDist + diff * 0.5 < bestScore) {
        bestScore = closestDist + diff * 0.5;
        bestOrdered = way.slice(closestIdx);
      }
    }

    if (closestIdx > 0) {
      const rev = bearingDeg(
        way[closestIdx].lat,
        way[closestIdx].lon,
        way[closestIdx - 1].lat,
        way[closestIdx - 1].lon
      );
      const diff = angleDiffDeg(headingDeg, rev);
      if (diff <= maxHeadingDiffDeg && closestDist + diff * 0.5 < bestScore) {
        bestScore = closestDist + diff * 0.5;
        bestOrdered = way.slice(0, closestIdx + 1).reverse();
      }
    }
  }

  if (!bestOrdered || bestOrdered.length < 3) return { nextBend: null, geometry: bestOrdered ?? [] };

  const samples = [{ point: bestOrdered[0], distM: 0 }];
  let totalDistM = 0;
  let lastSampleDistM = 0;
  const geometry = [bestOrdered[0]];
  for (let i = 1; i < bestOrdered.length; i++) {
    const prev = bestOrdered[i - 1];
    const curr = bestOrdered[i];
    totalDistM += haversineDistanceM(prev.lat, prev.lon, curr.lat, curr.lon);
    geometry.push(curr);
    if (totalDistM - lastSampleDistM >= sampleSpacingM) {
      samples.push({ point: curr, distM: totalDistM });
      lastSampleDistM = totalDistM;
    }
    if (totalDistM >= lookaheadM) break;
  }

  for (let i = 1; i < samples.length - 1; i++) {
    const r = circumcircleRadiusM(
      samples[i - 1].point,
      samples[i].point,
      samples[i + 1].point
    );
    if (r <= maxBendRadiusM) {
      return {
        nextBend: {
          distanceM: Math.round(samples[i].distM),
          radiusM: Math.round(r),
        },
        geometry,
      };
    }
  }
  return { nextBend: null, geometry };
}

function jsonResponse(statusCode, body) {
  return {
    statusCode,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  };
}

function parseBody(event) {
  const raw = event.isBase64Encoded
    ? Buffer.from(event.body ?? '', 'base64').toString('utf8')
    : event.body ?? '{}';
  return JSON.parse(raw);
}

async function fetchWaysFromOverpass(lat, lon, radiusM) {
  const key = `${lat.toFixed(3)},${lon.toFixed(3)},${Math.round(radiusM / 100)}`;
  const cached = wayCache.get(key);
  if (cached && Date.now() - cached.ts < CACHE_TTL_MS) {
    return { ways: cached.ways, cacheHit: true };
  }

  const query = `[out:json][timeout:4];way["highway"~"^(motorway|trunk|primary|secondary|tertiary|unclassified|residential|motorway_link|trunk_link|primary_link|secondary_link)$"](around:${radiusM},${lat},${lon});out geom;`;

  let lastError = null;
  for (const url of OVERPASS_URLS) {
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          'User-Agent': 'FogCopilot-RoadContext/0.1 (AWS Lambda)',
        },
        body: `data=${encodeURIComponent(query)}`,
        signal: AbortSignal.timeout(3500),
      });

      if (!res.ok) {
        lastError = new Error(`${url} HTTP ${res.status}`);
        continue;
      }

      const data = await res.json();
      const ways = (data.elements ?? [])
        .filter((el) => el.type === 'way' && Array.isArray(el.geometry))
        .map((el) => el.geometry.map((p) => ({ lat: p.lat, lon: p.lon })));

      if (wayCache.size >= CACHE_MAX_ENTRIES) {
        const oldestKey = wayCache.keys().next().value;
        wayCache.delete(oldestKey);
      }
      wayCache.set(key, { ts: Date.now(), ways });
      return { ways, cacheHit: false };
    } catch (err) {
      lastError = err;
    }
  }
  throw lastError ?? new Error('All Overpass endpoints failed');
}

async function fetchWaysFromOsrm(lat, lon, headingDeg, lookaheadM) {
  // Project a destination point lookaheadM meters ahead along headingDeg
  const angDist = lookaheadM / EARTH_RADIUS_M;
  const brng = toRad(headingDeg);
  const lat1 = toRad(lat);
  const lon1 = toRad(lon);
  const lat2 = Math.asin(
    Math.sin(lat1) * Math.cos(angDist) +
      Math.cos(lat1) * Math.sin(angDist) * Math.cos(brng)
  );
  const lon2 =
    lon1 +
    Math.atan2(
      Math.sin(brng) * Math.sin(angDist) * Math.cos(lat1),
      Math.cos(angDist) - Math.sin(lat1) * Math.sin(lat2)
    );

  const url =
    `https://router.project-osrm.org/route/v1/driving/` +
    `${lon},${lat};${toDeg(lon2)},${toDeg(lat2)}?overview=full&geometries=geojson`;
  const res = await fetch(url, {
    headers: { 'User-Agent': 'FogCopilot-RoadContext/0.1 (AWS Lambda)' },
    signal: AbortSignal.timeout(3000),
  });
  if (!res.ok) throw new Error(`OSRM HTTP ${res.status}`);
  const data = await res.json();
  const coords = data.routes?.[0]?.geometry?.coordinates;
  if (!Array.isArray(coords) || coords.length < 3) {
    throw new Error('OSRM returned insufficient geometry');
  }
  return [coords.map(([cLon, cLat]) => ({ lat: cLat, lon: cLon }))];
}

export async function handler(event) {
  const t0 = Date.now();
  try {
    const body = parseBody(event);
    const { lat, lon, headingDeg, lookaheadM = 400, includeGeometry = false } = body;

    if (
      typeof lat !== 'number' || !Number.isFinite(lat) || lat < -90 || lat > 90 ||
      typeof lon !== 'number' || !Number.isFinite(lon) || lon < -180 || lon > 180 ||
      typeof headingDeg !== 'number' || !Number.isFinite(headingDeg) || headingDeg < 0 || headingDeg >= 360 ||
      typeof lookaheadM !== 'number' || !Number.isFinite(lookaheadM) || lookaheadM < 50 || lookaheadM > 1000
    ) {
      return jsonResponse(400, { error: 'Invalid lat/lon/headingDeg/lookaheadM' });
    }

    let ways;
    let source;
    try {
      const overpass = await fetchWaysFromOverpass(lat, lon, lookaheadM);
      ways = overpass.ways;
      source = overpass.cacheHit ? 'osm-overpass-cache' : 'osm-overpass';
    } catch {
      ways = await fetchWaysFromOsrm(lat, lon, headingDeg, lookaheadM);
      source = 'osm-osrm';
    }

    const { nextBend, geometry } = findNextBendFromWays(ways, lat, lon, headingDeg, lookaheadM);
    const latencyMs = Date.now() - t0;

    console.log(JSON.stringify({
      msg: 'road_context_ok',
      latencyMs,
      source,
      waysCount: ways.length,
      hasBend: Boolean(nextBend),
    }));

    const payload = {
      nextBend,
      source,
    };
    if (includeGeometry) {
      payload.geometry = geometry;
    }

    return jsonResponse(200, payload);
  } catch (err) {
    console.error(JSON.stringify({
      msg: 'road_context_error',
      latencyMs: Date.now() - t0,
      error: err instanceof Error ? err.message : String(err),
    }));
    return jsonResponse(502, { error: 'Upstream road geometry lookup failed' });
  }
}