import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.stubGlobal('fetch', vi.fn());

import { getGoogleMapsRouteData, getGoogleMapsTripRouteData } from '@/app/actions/distanceActions';

describe('distanceActions', () => {
  let originalApiKey: string | undefined;

  beforeEach(() => {
    vi.clearAllMocks();
    originalApiKey = process.env.GOOGLE_MAPS_API_KEY;
  });

  afterEach(() => {
    if (originalApiKey !== undefined) {
      process.env.GOOGLE_MAPS_API_KEY = originalApiKey;
    } else {
      delete process.env.GOOGLE_MAPS_API_KEY;
    }
  });

  it('should return null when API key is missing', async () => {
    delete process.env.GOOGLE_MAPS_API_KEY;
    const result = await getGoogleMapsRouteData(24.79, 85.01, 24.80, 85.02);
    expect(result).toBeNull();
  });

  it('should parse valid route response', async () => {
    process.env.GOOGLE_MAPS_API_KEY = 'test-key';
    const mockFetch = vi.fn().mockResolvedValue({
      json: () => Promise.resolve({
        routes: [
          { distanceMeters: 2500, duration: '180s' },
          { distanceMeters: 3200, duration: '300s' },
        ],
      }),
    });
    vi.stubGlobal('fetch', mockFetch);

    const result = await getGoogleMapsRouteData(24.79, 85.01, 24.80, 85.02);

    expect(result).not.toBeNull();
    expect(result!.distanceKm).toBe(2.5);
    expect(result!.durationSeconds).toBe(180);
  });

  it('should choose shortest route when multiple exist', async () => {
    process.env.GOOGLE_MAPS_API_KEY = 'test-key';
    const mockFetch = vi.fn().mockResolvedValue({
      json: () => Promise.resolve({
        routes: [
          { distanceMeters: 5000, duration: '600s' },
          { distanceMeters: 1200, duration: '200s' },
          { distanceMeters: 3500, duration: '450s' },
        ],
      }),
    });
    vi.stubGlobal('fetch', mockFetch);

    const result = await getGoogleMapsRouteData(24.79, 85.01, 24.80, 85.02);

    expect(result).not.toBeNull();
    expect(result!.distanceKm).toBe(1.2);
    expect(result!.durationSeconds).toBe(200);
  });

  it('should return null when routes array is empty', async () => {
    process.env.GOOGLE_MAPS_API_KEY = 'test-key';
    const mockFetch = vi.fn().mockResolvedValue({
      json: () => Promise.resolve({ routes: [] }),
    });
    vi.stubGlobal('fetch', mockFetch);

    const result = await getGoogleMapsRouteData(24.79, 85.01, 24.80, 85.02);

    expect(result).toBeNull();
  });

  it('should return null when response has no routes', async () => {
    process.env.GOOGLE_MAPS_API_KEY = 'test-key';
    const mockFetch = vi.fn().mockResolvedValue({
      json: () => Promise.resolve({}),
    });
    vi.stubGlobal('fetch', mockFetch);

    const result = await getGoogleMapsRouteData(24.79, 85.01, 24.80, 85.02);

    expect(result).toBeNull();
  });

  it('should filter out routes with missing distanceMeters', async () => {
    process.env.GOOGLE_MAPS_API_KEY = 'test-key';
    const mockFetch = vi.fn().mockResolvedValue({
      json: () => Promise.resolve({
        routes: [
          { duration: '180s' },
          { distanceMeters: 2500, duration: '300s' },
        ],
      }),
    });
    vi.stubGlobal('fetch', mockFetch);

    const result = await getGoogleMapsRouteData(24.79, 85.01, 24.80, 85.02);

    expect(result).not.toBeNull();
    expect(result!.distanceKm).toBe(2.5);
  });

  it('should return null on fetch failure', async () => {
    process.env.GOOGLE_MAPS_API_KEY = 'test-key';
    const mockFetch = vi.fn().mockRejectedValue(new Error('Network failure'));
    vi.stubGlobal('fetch', mockFetch);

    const result = await getGoogleMapsRouteData(24.79, 85.01, 24.80, 85.02);

    expect(result).toBeNull();
  });

  it('should handle missing duration field gracefully', async () => {
    process.env.GOOGLE_MAPS_API_KEY = 'test-key';
    const mockFetch = vi.fn().mockResolvedValue({
      json: () => Promise.resolve({
        routes: [
          { distanceMeters: 2500, duration: 'invalid' },
        ],
      }),
    });
    vi.stubGlobal('fetch', mockFetch);

    const result = await getGoogleMapsRouteData(24.79, 85.01, 24.80, 85.02);

    expect(result).not.toBeNull();
    expect(result!.distanceKm).toBe(2.5);
    expect(result!.durationSeconds).toBe(0);
  });

  describe('getGoogleMapsTripRouteData', () => {
    it('should return null when API key is missing', async () => {
      delete process.env.GOOGLE_MAPS_API_KEY;
      const result = await getGoogleMapsTripRouteData(24.79, 85.01, 24.80, 85.02, 24.81, 85.03);
      expect(result).toBeNull();
    });

    it('should send the first stop as an intermediate waypoint and parse legs', async () => {
      process.env.GOOGLE_MAPS_API_KEY = 'test-key';
      const mockFetch = vi.fn().mockResolvedValue({
        json: () => Promise.resolve({
          routes: [
            {
              distanceMeters: 3200,
              duration: '600s',
              legs: [
                { distanceMeters: 1500, duration: '300s' },
                { distanceMeters: 1700, duration: '300s' },
              ],
            },
          ],
        }),
      });
      vi.stubGlobal('fetch', mockFetch);

      const result = await getGoogleMapsTripRouteData(24.79, 85.01, 24.80, 85.02, 24.81, 85.03);

      expect(mockFetch).toHaveBeenCalledOnce();
      const [, init] = mockFetch.mock.calls[0] as [string, { body: string }];
      const body = JSON.parse(init.body) as {
        intermediates: { vehicleStopover: boolean; location: { latLng: { latitude: number; longitude: number } } }[];
      };
      expect(body.intermediates).toHaveLength(1);
      expect(body.intermediates[0].vehicleStopover).toBe(true);
      expect(body.intermediates[0].location.latLng.latitude).toBe(24.80);
      expect(body.intermediates[0].location.latLng.longitude).toBe(85.02);

      expect(result).not.toBeNull();
      expect(result!.distanceKm).toBe(3.2);
      expect(result!.durationSeconds).toBe(600);
      expect(result!.legs).toHaveLength(2);
      expect(result!.legs[0]).toEqual({ distanceKm: 1.5, durationSeconds: 300 });
      expect(result!.legs[1]).toEqual({ distanceKm: 1.7, durationSeconds: 300 });
    });

    it('should fall back to a single leg when the response has no legs', async () => {
      process.env.GOOGLE_MAPS_API_KEY = 'test-key';
      const mockFetch = vi.fn().mockResolvedValue({
        json: () => Promise.resolve({
          routes: [{ distanceMeters: 2500, duration: '180s' }],
        }),
      });
      vi.stubGlobal('fetch', mockFetch);

      const result = await getGoogleMapsTripRouteData(24.79, 85.01, 24.80, 85.02, 24.81, 85.03);

      expect(result).not.toBeNull();
      expect(result!.distanceKm).toBe(2.5);
      expect(result!.legs).toEqual([{ distanceKm: 2.5, durationSeconds: 180 }]);
    });

    it('should choose the shortest route when multiple exist', async () => {
      process.env.GOOGLE_MAPS_API_KEY = 'test-key';
      const mockFetch = vi.fn().mockResolvedValue({
        json: () => Promise.resolve({
          routes: [
            { distanceMeters: 5000, duration: '600s' },
            { distanceMeters: 1200, duration: '200s' },
          ],
        }),
      });
      vi.stubGlobal('fetch', mockFetch);

      const result = await getGoogleMapsTripRouteData(24.79, 85.01, 24.80, 85.02, 24.81, 85.03);

      expect(result).not.toBeNull();
      expect(result!.distanceKm).toBe(1.2);
    });

    it('should return null when routes array is empty', async () => {
      process.env.GOOGLE_MAPS_API_KEY = 'test-key';
      const mockFetch = vi.fn().mockResolvedValue({
        json: () => Promise.resolve({ routes: [] }),
      });
      vi.stubGlobal('fetch', mockFetch);

      const result = await getGoogleMapsTripRouteData(24.79, 85.01, 24.80, 85.02, 24.81, 85.03);

      expect(result).toBeNull();
    });

    it('should return null on fetch failure', async () => {
      process.env.GOOGLE_MAPS_API_KEY = 'test-key';
      const mockFetch = vi.fn().mockRejectedValue(new Error('Network failure'));
      vi.stubGlobal('fetch', mockFetch);

      const result = await getGoogleMapsTripRouteData(24.79, 85.01, 24.80, 85.02, 24.81, 85.03);

      expect(result).toBeNull();
    });
  });
});
