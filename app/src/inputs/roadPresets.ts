import {
  bearingDeg,
  circumcircleRadiusM,
  haversineDistanceM,
  type GeoPoint,
} from '@fog/core';

export type RoadCategory = 'hairpin' | 'mountain' | 'highway' | 'straight';

export interface RoadPreset {
  id: string;
  name: string;
  location: string;
  category: RoadCategory;
  categoryLabel: string;
  description: string;
  defaultSpeedKmh: number;
  from: GeoPoint;
  to: GeoPoint;
  /** Optional slice window (meters from fetched route start) to skip entry ramps. */
  sliceStartM?: number;
  sliceEndM?: number;
}

export interface LoadedRoute {
  preset: RoadPreset;
  points: GeoPoint[];
  cumDistM: number[];
  totalLengthM: number;
  source: 'osm-osrm';
}

export interface RouteBend {
  distanceM: number;
  radiusM: number;
  point: GeoPoint;
}

export interface RouteSample {
  lat: number;
  lon: number;
  headingDeg: number;
  segmentIndex: number;
}

/**
 * Verified real Indian roads fetched live from OpenStreetMap (via OSRM).
 * Curvature profiles verified against circumcircle radius math in @fog/core.
 */
export const ROAD_PRESETS: readonly RoadPreset[] = [
  {
    id: 'kolli-hills',
    name: 'Kolli Hills Ghat Road',
    location: 'Namakkal, Tamil Nadu',
    category: 'hairpin',
    categoryLabel: 'Sharp Hairpin (R < 100 m)',
    description: 'Famous 70-hairpin-bend ghat climb with tight blind curves.',
    defaultSpeedKmh: 30,
    from: { lat: 11.298, lon: 78.327 },
    to: { lat: 11.275, lon: 78.348 },
  },
  {
    id: 'mussoorie-dehradun',
    name: 'Mussoorie–Dehradun Road',
    location: 'Uttarakhand',
    category: 'mountain',
    categoryLabel: 'Mountain Bends (R < 100 m)',
    description: 'Winding Himalayan hill highway prone to dense winter fog.',
    defaultSpeedKmh: 40,
    from: { lat: 30.4025, lon: 78.0815 },
    to: { lat: 30.433, lon: 78.084 },
  },
  {
    id: 'mumbai-pune-exp',
    name: 'Mumbai–Pune Expressway',
    location: 'Khopoli–Khandala, Maharashtra',
    category: 'highway',
    categoryLabel: 'Highway Curves (R 100–250 m)',
    description: 'Sweeping expressway bends climbing through the Western Ghats.',
    defaultSpeedKmh: 65,
    from: { lat: 18.803447, lon: 73.284607 },
    to: { lat: 18.784995, lon: 73.320065 },
  },
  {
    id: 'yamuna-expressway',
    name: 'Yamuna Expressway',
    location: 'Noida–Agra, Uttar Pradesh',
    category: 'straight',
    categoryLabel: 'Straight Expressway',
    description: 'Long straight carriageway proving zero false bend alarms.',
    defaultSpeedKmh: 90,
    from: { lat: 27.81135, lon: 77.71367 },
    to: { lat: 27.768984, lon: 77.724063 },
  },
];

export function computeCumulativeDistances(points: readonly GeoPoint[]): number[] {
  const cum: number[] = [0];
  let total = 0;
  for (let i = 1; i < points.length; i++) {
    total += haversineDistanceM(
      points[i - 1].lat,
      points[i - 1].lon,
      points[i].lat,
      points[i].lon
    );
    cum.push(total);
  }
  return cum;
}

/** Fetches legitimate OpenStreetMap road geometry for the selected Indian preset. */
export async function fetchPresetRoute(
  preset: RoadPreset,
  signal?: AbortSignal
): Promise<LoadedRoute> {
  const url =
    `https://router.project-osrm.org/route/v1/driving/` +
    `${preset.from.lon},${preset.from.lat};${preset.to.lon},${preset.to.lat}` +
    `?overview=full&geometries=geojson`;

  const res = await fetch(url, { signal });
  if (!res.ok) {
    throw new Error(`OpenStreetMap route fetch failed (HTTP ${res.status})`);
  }

  const data = (await res.json()) as {
    routes?: Array<{ geometry?: { coordinates?: Array<[number, number]> } }>;
  };
  const coords = data.routes?.[0]?.geometry?.coordinates;
  if (!coords || coords.length < 3) {
    throw new Error(`No OpenStreetMap road geometry returned for ${preset.name}`);
  }

  let points: GeoPoint[] = coords.map(([lon, lat]) => ({ lat, lon }));

  if (preset.sliceStartM !== undefined || preset.sliceEndM !== undefined) {
    const rawCum = computeCumulativeDistances(points);
    const startM = preset.sliceStartM ?? 0;
    const endM = preset.sliceEndM ?? rawCum[rawCum.length - 1];
    const sliced = points.filter((_, idx) => rawCum[idx] >= startM && rawCum[idx] <= endM);
    if (sliced.length >= 3) {
      points = sliced;
    }
  }

  const cumDistM = computeCumulativeDistances(points);
  const totalLengthM = cumDistM[cumDistM.length - 1] ?? 0;
  if (totalLengthM < 50) {
    throw new Error(`Fetched route for ${preset.name} is too short`);
  }

  return {
    preset,
    points,
    cumDistM,
    totalLengthM,
    source: 'osm-osrm',
  };
}

/** Smoothly interpolates exact lat/lon/heading at any distance along the route. */
export function sampleRouteAtDistance(
  points: readonly GeoPoint[],
  cumDistM: readonly number[],
  distanceM: number
): RouteSample {
  const total = cumDistM[cumDistM.length - 1] ?? 0;
  if (points.length < 2 || total <= 0) {
    return {
      lat: points[0]?.lat ?? 0,
      lon: points[0]?.lon ?? 0,
      headingDeg: 0,
      segmentIndex: 0,
    };
  }

  const d = ((distanceM % total) + total) % total;

  // Binary search for segment [lo, lo + 1] containing d
  let lo = 0;
  let hi = cumDistM.length - 2;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (cumDistM[mid] <= d) {
      lo = mid;
    } else {
      hi = mid - 1;
    }
  }

  const segStart = cumDistM[lo];
  const segEnd = cumDistM[lo + 1];
  const segLen = Math.max(segEnd - segStart, 1e-6);
  const t = Math.min(1, Math.max(0, (d - segStart) / segLen));

  const p1 = points[lo];
  const p2 = points[lo + 1];
  return {
    lat: p1.lat + (p2.lat - p1.lat) * t,
    lon: p1.lon + (p2.lon - p1.lon) * t,
    headingDeg: bearingDeg(p1.lat, p1.lon, p2.lat, p2.lon),
    segmentIndex: lo,
  };
}

/**
 * Finds the next curve within lookaheadM ahead along the fetched OSM route
 * (wraps seamlessly across the end of the stretch so continuous driving always
 * shows the upcoming bend).
 */
export function findNextBendAlongRoute(
  points: readonly GeoPoint[],
  cumDistM: readonly number[],
  currentDistanceM: number,
  lookaheadM = 450,
  maxBendRadiusM = 250,
  sampleSpacingM = 20
): RouteBend | null {
  const total = cumDistM[cumDistM.length - 1] ?? 0;
  if (total < sampleSpacingM * 3 || points.length < 3) return null;

  const steps = Math.floor(lookaheadM / sampleSpacingM);
  const samples: Array<{ distAheadM: number; point: GeoPoint }> = [];
  for (let i = 0; i <= steps; i++) {
    const ahead = i * sampleSpacingM;
    const s = sampleRouteAtDistance(points, cumDistM, currentDistanceM + ahead);
    samples.push({ distAheadM: ahead, point: { lat: s.lat, lon: s.lon } });
  }

  for (let i = 1; i < samples.length - 1; i++) {
    const r = circumcircleRadiusM(
      samples[i - 1].point,
      samples[i].point,
      samples[i + 1].point
    );
    if (r <= maxBendRadiusM) {
      return {
        distanceM: Math.round(samples[i].distAheadM),
        radiusM: Math.round(r),
        point: samples[i].point,
      };
    }
  }

  return null;
}
