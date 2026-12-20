import React, { useEffect, useImperativeHandle, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import type { RoadContext } from '@fog/contracts';
import {
  findNextBendAlongRoute,
  type LoadedRoute,
  type RouteBend,
} from '../inputs/roadPresets';
import type { VirtualMotionSnapshot } from '../inputs/virtualDriveSource';

export interface VirtualDriveMapHandle {
  updateMotion(snap: VirtualMotionSnapshot): void;
}

interface VirtualDriveMapProps {
  route: LoadedRoute | null;
  isLoading: boolean;
  isRunning: boolean;
  speedKmh: number;
  roadContext: RoadContext | null;
  roadContextEnabled: boolean;
  /** Reports the next bend found on the OSM route so the page header can show it too. */
  onBendChange?: (bend: RouteBend | null) => void;
}

function compassLabel(deg: number): string {
  const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  return dirs[Math.round((((deg % 360) + 360) % 360) / 45) % 8];
}

function createArrowIcon(): L.DivIcon {
  return L.divIcon({
    className: 'nav-arrow-icon',
    iconSize: [48, 48],
    iconAnchor: [24, 24],
    html: `
      <div class="nav-arrow-wrap">
        <span class="nav-arrow-pulse"></span>
        <svg class="nav-arrow-svg" viewBox="0 0 40 40" width="38" height="38">
          <defs>
            <filter id="navShadow" x="-30%" y="-30%" width="160%" height="160%">
              <feDropShadow dx="0" dy="2" stdDeviation="2.5" flood-color="#000" flood-opacity="0.65"/>
            </filter>
          </defs>
          <path
            d="M20 4 L32 33 L20 26.5 L8 33 Z"
            fill="#38bdf8"
            stroke="#ffffff"
            stroke-width="2.6"
            stroke-linejoin="round"
            filter="url(#navShadow)"
          />
        </svg>
      </div>
    `,
  });
}

function createBendIcon(isSharp: boolean): L.DivIcon {
  const cls = isSharp ? 'sharp' : 'moderate';
  return L.divIcon({
    className: 'bend-pin-icon',
    iconSize: [34, 34],
    iconAnchor: [17, 17],
    html: `<div class="bend-pin ${cls}"><span class="bend-pin-ring"></span><span class="bend-pin-dot"></span></div>`,
  });
}

export const VirtualDriveMap = React.forwardRef<
  VirtualDriveMapHandle,
  VirtualDriveMapProps
>(function VirtualDriveMap(
  {
    route,
    isLoading,
    isRunning,
    speedKmh,
    roadContext,
    roadContextEnabled,
    onBendChange,
  },
  ref
) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const routeLayerRef = useRef<L.LayerGroup | null>(null);
  const arrowMarkerRef = useRef<L.Marker | null>(null);
  const bendMarkerRef = useRef<L.Marker | null>(null);
  const followRef = useRef(true);
  const lastPanTsRef = useRef(0);
  const lastHudTsRef = useRef(0);
  const lastBendKeyRef = useRef<string>('');
  const routeRef = useRef<LoadedRoute | null>(route);
  routeRef.current = route;

  const [isFollowing, setIsFollowing] = useState(true);
  const [liveSnap, setLiveSnap] = useState<VirtualMotionSnapshot | null>(null);
  const [routeBend, setRouteBend] = useState<RouteBend | null>(null);

  useEffect(() => {
    onBendChange?.(routeBend);
  }, [routeBend, onBendChange]);

  // Initialize Leaflet map once
  useEffect(() => {
    const el = containerRef.current;
    if (!el || mapRef.current) return;

    const map = L.map(el, {
      center: [28.4595, 77.0266],
      zoom: 16,
      zoomControl: false,
      attributionControl: true,
    });

    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      className: 'virtual-dark-tiles',
      attribution: '&copy; OpenStreetMap contributors',
    }).addTo(map);

    L.control.zoom({ position: 'bottomright' }).addTo(map);

    const routeLayer = L.layerGroup().addTo(map);
    routeLayerRef.current = routeLayer;

    map.on('dragstart', () => {
      followRef.current = false;
      setIsFollowing(false);
    });

    mapRef.current = map;

    const observer = new ResizeObserver(() => {
      map.invalidateSize();
    });
    observer.observe(el);

    return () => {
      observer.disconnect();
      map.remove();
      mapRef.current = null;
      routeLayerRef.current = null;
      arrowMarkerRef.current = null;
      bendMarkerRef.current = null;
    };
  }, []);

  // Draw fetched OSM road polyline & place starting arrow whenever preset changes
  useEffect(() => {
    const map = mapRef.current;
    const layer = routeLayerRef.current;
    if (!map || !layer) return;

    layer.clearLayers();
    arrowMarkerRef.current?.remove();
    arrowMarkerRef.current = null;
    bendMarkerRef.current?.remove();
    bendMarkerRef.current = null;
    lastBendKeyRef.current = '';
    setLiveSnap(null);

    if (!route || route.points.length < 2) {
      setRouteBend(null);
      return;
    }

    const latLngs: L.LatLngExpression[] = route.points.map((p) => [p.lat, p.lon]);

    // Dark outer casing + bright cyan route line (Google Maps navigation styling)
    L.polyline(latLngs, {
      color: '#082f49',
      weight: 11,
      opacity: 0.9,
      lineCap: 'round',
      lineJoin: 'round',
    }).addTo(layer);

    const innerLine = L.polyline(latLngs, {
      color: '#38bdf8',
      weight: 5,
      opacity: 0.98,
      lineCap: 'round',
      lineJoin: 'round',
    }).addTo(layer);

    // Start marker dot
    L.circleMarker(latLngs[0], {
      radius: 5,
      color: '#ffffff',
      weight: 2,
      fillColor: '#22c55e',
      fillOpacity: 1,
    }).addTo(layer);

    const initialBend = findNextBendAlongRoute(route.points, route.cumDistM, 0);
    setRouteBend(initialBend);
    if (initialBend) {
      bendMarkerRef.current = L.marker(
        [initialBend.point.lat, initialBend.point.lon],
        {
          icon: createBendIcon(initialBend.radiusM < 100),
          interactive: false,
          zIndexOffset: 500,
        }
      ).addTo(map);
      lastBendKeyRef.current = `${initialBend.point.lat.toFixed(5)},${initialBend.point.lon.toFixed(5)},${initialBend.radiusM < 100}`;
    }

    const startPt = route.points[0];
    const arrow = L.marker([startPt.lat, startPt.lon], {
      icon: createArrowIcon(),
      zIndexOffset: 1000,
      interactive: false,
    }).addTo(map);
    arrowMarkerRef.current = arrow;

    followRef.current = true;
    setIsFollowing(true);
    map.fitBounds(innerLine.getBounds(), { padding: [55, 55], maxZoom: 16 });
  }, [route]);

  // Imperative 60 FPS update handle called directly from requestAnimationFrame
  useImperativeHandle(ref, () => ({
    updateMotion(snap: VirtualMotionSnapshot) {
      const map = mapRef.current;
      const arrow = arrowMarkerRef.current;
      const activeRoute = routeRef.current;
      if (!map || !arrow || !activeRoute) return;

      arrow.setLatLng([snap.lat, snap.lon]);
      const iconEl = arrow.getElement();
      const svg = iconEl?.querySelector('.nav-arrow-svg') as HTMLElement | null;
      if (svg) {
        svg.style.transform = `rotate(${snap.headingDeg}deg)`;
      }

      const now = performance.now();
      if (followRef.current && now - lastPanTsRef.current >= 120) {
        lastPanTsRef.current = now;
        const targetZoom = Math.max(map.getZoom(), 16);
        map.setView([snap.lat, snap.lon], targetZoom, {
          animate: true,
          duration: 0.25,
        });
      }

      if (now - lastHudTsRef.current >= 140) {
        lastHudTsRef.current = now;
        setLiveSnap(snap);

        const next = findNextBendAlongRoute(
          activeRoute.points,
          activeRoute.cumDistM,
          snap.distanceM
        );
        setRouteBend(next);

        if (next) {
          const isSharp = next.radiusM < 100;
          const key = `${next.point.lat.toFixed(5)},${next.point.lon.toFixed(5)},${isSharp}`;
          if (key !== lastBendKeyRef.current) {
            lastBendKeyRef.current = key;
            bendMarkerRef.current?.remove();
            bendMarkerRef.current = L.marker([next.point.lat, next.point.lon], {
              icon: createBendIcon(isSharp),
              interactive: false,
              zIndexOffset: 500,
            }).addTo(map);
          }
        } else if (bendMarkerRef.current) {
          bendMarkerRef.current.remove();
          bendMarkerRef.current = null;
          lastBendKeyRef.current = '';
        }
      }
    },
  }));

  const handleRecenter = () => {
    const map = mapRef.current;
    followRef.current = true;
    setIsFollowing(true);
    if (map && liveSnap) {
      map.setView([liveSnap.lat, liveSnap.lon], 16, { animate: true });
    } else if (map && route?.points[0]) {
      map.setView([route.points[0].lat, route.points[0].lon], 16, { animate: true });
    }
  };

  // Prefer live AWS Lambda roadContext when available; otherwise show real OSM route bend
  const useLambdaBend =
    roadContext !== null &&
    (roadContext.status === 'ok' || roadContext.status === 'stale');
  const displayBend = useLambdaBend ? roadContext.nextBend : routeBend;
  const bendSourceLabel = useLambdaBend
    ? roadContext.status === 'stale'
      ? 'AWS Lambda (stale)'
      : 'AWS Lambda'
    : 'OSM Route';

  const isSharp = displayBend !== null && displayBend.radiusM < 100;
  const isMedium =
    displayBend !== null && displayBend.radiusM >= 100 && displayBend.radiusM <= 250;
  const bannerClass = isSharp ? 'sharp' : isMedium ? 'moderate' : 'straight';

  const activeSpeed = Math.round(isRunning ? (liveSnap?.speedKmh ?? speedKmh) : speedKmh);
  const distanceKm = ((liveSnap?.distanceM ?? 0) / 1000).toFixed(2);
  const headingDeg = liveSnap?.headingDeg ?? 0;
  const loopCount = liveSnap?.loopCount ?? 1;

  return (
    <div className="virtual-map-shell">
      <div ref={containerRef} className="virtual-map-canvas" />

      {/* Top-left stack: bend banner + road identity (never overlap) */}
      <div className="nav-top">
        <div className={`nav-banner ${bannerClass}`}>
          <div className="nav-banner-icon" aria-hidden="true">
            {displayBend ? (
              <svg viewBox="0 0 36 36" width="30" height="30">
                <path
                  d="M11 30 L11 19 C11 12 16 9 23 9 L26 9"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="3.6"
                  strokeLinecap="round"
                />
                <path
                  d="M21 4 L27.5 9 L21 14"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="3.2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            ) : (
              <svg viewBox="0 0 36 36" width="30" height="30">
                <path
                  d="M18 30 L18 8"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="3.6"
                  strokeLinecap="round"
                />
                <path
                  d="M11 14 L18 6.5 L25 14"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="3.2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            )}
          </div>
          <div className="nav-banner-copy">
            <div className="nav-banner-title">
              {isLoading
                ? 'Loading OpenStreetMap road...'
                : displayBend
                  ? `${displayBend.distanceM} m · ${isSharp ? 'Sharp Bend' : 'Curve Ahead'}`
                  : 'Straight Road Ahead'}
            </div>
            <div className="nav-banner-sub">
              {displayBend
                ? `Radius R=${displayBend.radiusM} m · ${bendSourceLabel}`
                : route
                  ? `No sharp curves in 400 m · ${bendSourceLabel}`
                  : 'Select an Indian road preset'}
            </div>
          </div>
        </div>

        {route && (
          <div className="nav-route-card">
            <div className="nav-route-name">{route.preset.name}</div>
            <div className="nav-route-meta">
              {route.preset.location} · {distanceKm} km driven
              {loopCount > 1 ? ` · Loop ${loopCount}` : ''}
            </div>
          </div>
        )}
      </div>

      {/* Bottom-left: speedometer + status */}
      <div className="nav-bottom-left">
        <div className="nav-speed-badge">
          <span className="nav-speed-val">{activeSpeed}</span>
          <span className="nav-speed-unit">km/h</span>
        </div>
        <div className="nav-meta-pills">
          <span className="nav-mini-pill">
            {compassLabel(headingDeg)} {Math.round(headingDeg)}°
          </span>
          <span
            className={`nav-mini-pill ${
              roadContext?.status === 'ok'
                ? 'ok'
                : roadContext?.status === 'stale'
                  ? 'warn'
                  : ''
            }`}
          >
            Lambda:{' '}
            {!roadContextEnabled
              ? 'OFF'
              : roadContext
                ? roadContext.status.toUpperCase()
                : isRunning
                  ? 'WAIT'
                  : 'READY'}
          </span>
        </div>
      </div>

      {/* Recenter button when the user pans away */}
      {!isFollowing && (
        <button className="nav-recenter-btn" onClick={handleRecenter}>
          Recenter
        </button>
      )}
    </div>
  );
});
