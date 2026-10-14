import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render } from '@testing-library/react';

const mocks = vi.hoisted(() => ({ loadGoogleMaps: vi.fn() }));

vi.mock('@/lib/googleMapsLoader', () => ({ loadGoogleMaps: mocks.loadGoogleMaps }));

import LiveRiderMap from '@/components/LiveRiderMap';

const polylineMock = vi.fn();
const directionsServiceMock = vi.fn();
const directionsRendererMock = vi.fn();

class MockPolyline {
  opts: unknown;
  constructor(opts: unknown) {
    this.opts = opts;
    polylineMock(opts);
  }
  setMap = vi.fn();
  setPath = vi.fn();
}

class MockMap {
  fitBounds = vi.fn();
}

class MockMarker {
  setPosition = vi.fn();
  setMap = vi.fn();
}

const g = {
  Map: vi.fn(function () { return new MockMap(); }),
  DirectionsService: vi.fn(function () { directionsServiceMock(); return { route: vi.fn() }; }),
  DirectionsRenderer: vi.fn(function () { directionsRendererMock(); return { setDirections: vi.fn() }; }),
  Polyline: MockPolyline,
  SymbolPath: { DASHED: 'DASHED' },
  Marker: vi.fn(function () { return new MockMarker(); }),
};

describe('LiveRiderMap', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    (window as unknown as { google: unknown }).google = { maps: g };
    mocks.loadGoogleMaps.mockResolvedValue(undefined);
  });

  it('never constructs DirectionsService (zero billable calls)', async () => {
    render(<LiveRiderMap riderLat={24.77} riderLng={85.0} orderLat={24.75} orderLng={85.02} />);
    await vi.waitFor(() => expect(polylineMock).toHaveBeenCalled());
    expect(directionsServiceMock).not.toHaveBeenCalled();
    expect(directionsRendererMock).not.toHaveBeenCalled();
  });

  it('draws a dashed polyline between rider and destination', async () => {
    render(<LiveRiderMap riderLat={24.77} riderLng={85.0} orderLat={24.75} orderLng={85.02} />);
    await vi.waitFor(() => {
      const opts = polylineMock.mock.calls[0][0] as { path: { lat: number; lng: number }[] };
      expect(opts.path[0]).toMatchObject({ lat: 24.77, lng: 85.0 });
      expect(opts.path[1]).toMatchObject({ lat: 24.75, lng: 85.02 });
    });
  });
});
