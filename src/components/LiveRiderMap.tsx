'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { loadGoogleMaps } from '@/lib/googleMapsLoader';
import { decodePolyline } from '@/lib/polyline';

interface MapObj {
  fitBounds: (bounds: { east: number; north: number; south: number; west: number }) => void;
}
interface MarkerObj {
  setPosition: (pos: { lat: number; lng: number }) => void;
}
interface PolylineObj {
  setMap: (m: unknown) => void;
  setPath: (p: { lat: number; lng: number }[]) => void;
}
type MapsApi = {
  Map: new (el: HTMLElement, opts: Record<string, unknown>) => MapObj;
  Marker: new (opts: Record<string, unknown>) => MarkerObj;
  Polyline: new (opts: {
    path: { lat: number; lng: number }[];
    strokeColor: string;
    strokeOpacity: number;
    strokeWeight: number;
    map: unknown;
    icons?: { icon: { path: string; strokeOpacity: number; repeat: string } }[];
  }) => PolylineObj;
  SymbolPath: { DASHED: string };
};

function mapsApi(): MapsApi | undefined {
  const w = window as unknown as { google?: { maps?: MapsApi } | undefined };
  return w.google?.maps;
}

/**
 * Live rider map on the Google Maps JS API. The rider marker slides in place
 * on every accepted fix — no document reload, no white flash (the previous
 * directions <iframe> remounted itself every ~10s poll and could die
 * mid-navigation, freezing the customer view).
 */
export default function LiveRiderMap({
  riderLat,
  riderLng,
  orderLat,
  orderLng,
  routePolyline = null,
}: {
  riderLat: number;
  riderLng: number;
  orderLat: number;
  orderLng: number;
  routePolyline?: string | null;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<MapObj | null>(null);
  const riderRef = useRef<MarkerObj | null>(null);
  const destRef = useRef<MarkerObj | null>(null);
  const lineRef = useRef<PolylineObj | null>(null);
  const routeRef = useRef<PolylineObj | null>(null);
  const [failed, setFailed] = useState(false);
  const [mapReady, setMapReady] = useState(false);

  const routePoints = useMemo(
    () => (routePolyline ? decodePolyline(routePolyline) : null),
    [routePolyline],
  );

  // Mount-only init. Later coordinate changes flow through the update effect
  // below — marker positions and the route mutate in place.
  useEffect(() => {
    let cancelled = false;
    loadGoogleMaps(process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY || '')
      .then(() => {
        if (cancelled || !containerRef.current) return;
        const g = mapsApi();
        if (!g) {
          setFailed(true);
          return;
        }
        const map = new g.Map(containerRef.current, {
          center: { lat: (riderLat + orderLat) / 2, lng: (riderLng + orderLng) / 2 },
          zoom: 14,
          mapTypeControl: false,
          streetViewControl: false,
          fullscreenControl: false,
        });
        mapRef.current = map;
        riderRef.current = new g.Marker({
          map,
          position: { lat: riderLat, lng: riderLng },
          title: 'Your rider',
        });
        destRef.current = new g.Marker({
          map,
          position: { lat: orderLat, lng: orderLng },
          title: 'Delivery location',
        });
        lineRef.current = new g.Polyline({
          path: [{ lat: riderLat, lng: riderLng }, { lat: orderLat, lng: orderLng }],
          strokeColor: '#F59E0B',
          strokeOpacity: 0.9,
          strokeWeight: 3,
          map,
          icons: [{ icon: { path: g.SymbolPath.DASHED, strokeOpacity: 0, repeat: '12px' } }],
        });
        setMapReady(true);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const g = mapsApi();
    if (!g || !mapRef.current) return;
    riderRef.current?.setPosition({ lat: riderLat, lng: riderLng });
    destRef.current?.setPosition({ lat: orderLat, lng: orderLng });

    if (routePoints && routePoints.length >= 2) {
      lineRef.current?.setMap(null);
      if (!routeRef.current) {
        routeRef.current = new g.Polyline({
          path: routePoints,
          strokeColor: '#F59E0B',
          strokeOpacity: 0.9,
          strokeWeight: 4,
          map: mapRef.current,
        });
      } else {
        routeRef.current.setMap(mapRef.current);
        routeRef.current.setPath(routePoints);
      }
    } else {
      routeRef.current?.setMap(null);
      lineRef.current?.setMap(mapRef.current);
      lineRef.current?.setPath([
        { lat: riderLat, lng: riderLng },
        { lat: orderLat, lng: orderLng },
      ]);
    }

    const lats = [riderLat, orderLat, ...(routePoints ?? []).map((p) => p.lat)];
    const lngs = [riderLng, orderLng, ...(routePoints ?? []).map((p) => p.lng)];
    const pad = 0.002;
    mapRef.current.fitBounds({
      north: Math.max(...lats) + pad,
      south: Math.min(...lats) - pad,
      east: Math.max(...lngs) + pad,
      west: Math.min(...lngs) - pad,
    });
  }, [riderLat, riderLng, orderLat, orderLng, routePoints, mapReady]);

  if (failed) {
    return (
      <div className="h-full w-full bg-slate-900 flex flex-col items-center justify-center gap-3 px-8 text-center">
        <p className="text-xs font-bold text-white/60 uppercase tracking-widest">
          Map unavailable right now
        </p>
      </div>
    );
  }
  return <div ref={containerRef} data-testid="live-rider-map" className="h-full w-full" />;
}
