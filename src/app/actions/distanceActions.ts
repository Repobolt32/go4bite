'use server';

import { RouteData, TripRouteData } from '@/lib/distance';
import { logger } from '@/lib/logger';
import { isValidLatLng } from '@/lib/validation';
import { headers } from 'next/headers';
import { getClientIp } from '@/lib/clientIp';
import { rateLimit } from '@/lib/rateLimit';

const getGoogleMapsApiKey = () => process.env.GOOGLE_MAPS_API_KEY;

interface GoogleRouteLeg {
  distanceMeters?: number;
  duration?: string;
}

interface GoogleRoute {
  distanceMeters?: number;
  duration?: string;
  legs?: GoogleRouteLeg[];
}

type ValidRoute = GoogleRoute & { distanceMeters: number; duration: string };

function parseDurationSeconds(duration: string): number {
  return parseInt(duration.replace('s', ''), 10) || 0;
}

function pickShortestRoute(routes: GoogleRoute[]): ValidRoute | null {
  const validRoutes = routes.filter(
    (r): r is ValidRoute => r.distanceMeters != null && r.duration != null
  );
  if (validRoutes.length === 0) return null;
  // Choose the route with the shortest physical distance
  return validRoutes.reduce((prev, curr) =>
    curr.distanceMeters < prev.distanceMeters ? curr : prev
  );
}

async function postComputeRoutes(
  apiKey: string,
  body: unknown,
  fieldMask: string
): Promise<GoogleRoute[] | null> {
  try {
    const url = 'https://routes.googleapis.com/directions/v2:computeRoutes';
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Goog-Api-Key': apiKey,
        'X-Goog-FieldMask': fieldMask,
      },
      body: JSON.stringify(body),
      next: { revalidate: 0 },
      // Without this, a slow/hanging Google response (quota throttling,
      // billing issues, network blips) stalls the whole caller — acceptOrder,
      // dispatch, and checkout all await this directly with no other
      // safeguard, so a hang here reads as "the Accept button does nothing."
      // Fail fast instead so callers get a clear null → clear error message.
      signal: AbortSignal.timeout(8000),
    });
    const data = await res.json();
    const routes = (data as { routes?: GoogleRoute[] }).routes;
    return Array.isArray(routes) ? routes : null;
  } catch (err) {
    if (err instanceof Error && err.name === 'TimeoutError') {
      logger.error('[postComputeRoutes] Google Routes API timed out after 8s');
    } else {
      logger.error('[postComputeRoutes] API error:', err);
    }
    return null;
  }
}

export async function getGoogleMapsRouteData(
  originLat: number,
  originLng: number,
  destLat: number,
  destLng: number
): Promise<RouteData | null> {
  // BUG-002: this action proxies a billable Google Routes call — rate limit
  // per client IP before any validation or upstream request.
  const clientHeaders = await headers();
  const ip = getClientIp(clientHeaders);
  const limit = rateLimit(`gmaps_route_${ip}`, 60);
  if (!limit.allowed) {
    logger.warn('[getGoogleMapsRouteData] Rate limit exceeded');
    return null;
  }
  // BUG-040: per-IP limiting is in-memory per instance and collapses to one
  // shared bucket when the IP cannot be trusted. A global backstop caps total
  // spend regardless of how the caller spreads across IPs/instances.
  const globalLimit = rateLimit('gmaps_route_global', 240);
  if (!globalLimit.allowed) {
    logger.warn('[getGoogleMapsRouteData] Global rate limit exceeded');
    return null;
  }

  if (!isValidLatLng(originLat, originLng) || !isValidLatLng(destLat, destLng)) {
    logger.warn('[getGoogleMapsRouteData] Invalid coordinates provided');
    return null;
  }
  // Proximity coordinates check (BUG-18) — ~22 meters threshold in decimal degrees
  const latDiff = Math.abs(originLat - destLat);
  const lngDiff = Math.abs(originLng - destLng);
  if (latDiff < 0.0002 && lngDiff < 0.0002) {
    logger.log('[getGoogleMapsRouteData] PROXIMITY OVERRIDE: Coordinates are virtually identical.');
    return { distanceKm: 0.01, durationSeconds: 60 };
  }

  const apiKey = getGoogleMapsApiKey();
  if (!apiKey) {
    logger.warn('[getGoogleMapsRouteData] GOOGLE_MAPS_API_KEY not set');
    return null;
  }
  const routes = await postComputeRoutes(
    apiKey,
    {
      origin: { location: { latLng: { latitude: originLat, longitude: originLng } } },
      destination: { location: { latLng: { latitude: destLat, longitude: destLng } } },
      travelMode: 'TWO_WHEELER',
      requestedReferenceRoutes: ['SHORTER_DISTANCE'],
    },
    'routes.distanceMeters,routes.duration,routes.routeLabels'
  );
  if (!routes || routes.length === 0) return null;
  const shortestRoute = pickShortestRoute(routes);
  if (!shortestRoute) return null;
  const distanceKm = shortestRoute.distanceMeters / 1000;
  // duration comes as "337s" — parse to seconds
  const durationSeconds = parseDurationSeconds(shortestRoute.duration);
  return { distanceKm, durationSeconds };
}

/**
 * Multi-stop trip route: origin → stop → destination (single waypoint).
 * Returns total distance/duration plus per-leg breakdown.
 * Returns null on ANY API failure — callers MUST treat null as "block combine".
 */
export async function getGoogleMapsTripRouteData(
  originLat: number,
  originLng: number,
  stopLat: number,
  stopLng: number,
  destLat: number,
  destLng: number
): Promise<TripRouteData | null> {
  // BUG-002: billable Google Routes proxy — per-IP rate limit first.
  const clientHeaders = await headers();
  const ip = getClientIp(clientHeaders);
  const limit = rateLimit(`gmaps_trip_${ip}`, 30);
  if (!limit.allowed) {
    logger.warn('[getGoogleMapsTripRouteData] Rate limit exceeded');
    return null;
  }
  // BUG-040: global backstop on the billable trip proxy (see getGoogleMapsRouteData).
  const globalLimit = rateLimit('gmaps_trip_global', 120);
  if (!globalLimit.allowed) {
    logger.warn('[getGoogleMapsTripRouteData] Global rate limit exceeded');
    return null;
  }

  if (
    !isValidLatLng(originLat, originLng) ||
    !isValidLatLng(stopLat, stopLng) ||
    !isValidLatLng(destLat, destLng)
  ) {
    logger.warn('[getGoogleMapsTripRouteData] Invalid coordinates provided');
    return null;
  }
  const apiKey = getGoogleMapsApiKey();
  if (!apiKey) {
    logger.warn('[getGoogleMapsTripRouteData] GOOGLE_MAPS_API_KEY not set');
    return null;
  }
  const routes = await postComputeRoutes(
    apiKey,
    {
      origin: { location: { latLng: { latitude: originLat, longitude: originLng } } },
      destination: { location: { latLng: { latitude: destLat, longitude: destLng } } },
      intermediates: [
        {
          vehicleStopover: true,
          location: { latLng: { latitude: stopLat, longitude: stopLng } },
        },
      ],
      travelMode: 'TWO_WHEELER',
      requestedReferenceRoutes: ['SHORTER_DISTANCE'],
    },
    'routes.distanceMeters,routes.duration,routes.legs.distanceMeters,routes.legs.duration,routes.routeLabels'
  );
  if (!routes || routes.length === 0) return null;
  const shortestRoute = pickShortestRoute(routes);
  if (!shortestRoute) return null;
  const distanceKm = shortestRoute.distanceMeters / 1000;
  const durationSeconds = parseDurationSeconds(shortestRoute.duration);
  const legs =
    Array.isArray(shortestRoute.legs) && shortestRoute.legs.length > 0
      ? shortestRoute.legs.map((leg) => ({
          distanceKm: (leg.distanceMeters ?? 0) / 1000,
          durationSeconds: leg.duration ? parseDurationSeconds(leg.duration) : 0,
        }))
      : [{ distanceKm, durationSeconds }];
  return { distanceKm, durationSeconds, legs };
}
