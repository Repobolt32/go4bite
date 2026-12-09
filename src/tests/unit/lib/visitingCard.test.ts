import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { PNG } from 'pngjs';
import jsQR from 'jsqr';
import {
  buildVisitingCardData,
  generateQrPngBlob,
  generateQrSvg,
} from '@/lib/visitingCard';

describe('buildVisitingCardData', () => {
  beforeEach(() => {
    vi.unstubAllEnvs();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('formats +91 phone, preserves visiting_card_address, and encodes wa.me message with NEXT_PUBLIC_RESTO_APP_URL', () => {
    vi.stubEnv('NEXT_PUBLIC_RESTO_APP_URL', 'https://orders.example.com/');
    vi.stubEnv('NEXT_PUBLIC_RESTO_COUNTRY_CODE', '91');

    const card = buildVisitingCardData({
      name: 'Spice Kitchen',
      phone: '9123456780',
      visitingCardAddress: 'Shop 4, Market Lane\nNear Central Park',
      address: '123 MG Road',
      city: 'Pune',
      state: 'Maharashtra',
      pincode: '411001',
    });

    expect(card.name).toBe('Spice Kitchen');
    expect(card.formattedPhone).toBe('+91 91234 56780');
    expect(card.displayAddress).toBe('Shop 4, Market Lane\nNear Central Park');
    expect(card.websiteUrl).toBe('https://orders.example.com');
    expect(card.waMeUrl).toBe(
      'https://wa.me/919123456780?text=' +
        encodeURIComponent(
          "Hi Spice Kitchen, I'd like to order from our website: https://orders.example.com",
        ),
    );
  });

  it('normalizes +91 91234-56780 and 09123456780 to the same wa.me number', () => {
    vi.stubEnv('NEXT_PUBLIC_RESTO_APP_URL', 'https://orders.example.com');

    const fromIntl = buildVisitingCardData({
      name: 'Spice Kitchen',
      phone: '+91 91234-56780',
      visitingCardAddress: '',
      address: '123 MG Road',
      city: 'Pune',
      state: 'Maharashtra',
      pincode: '411001',
    });

    const fromZeroPrefixed = buildVisitingCardData({
      name: 'Spice Kitchen',
      phone: '09123456780',
      visitingCardAddress: '',
      address: '123 MG Road',
      city: 'Pune',
      state: 'Maharashtra',
      pincode: '411001',
    });

    expect(fromIntl.waMeUrl).toBe(fromZeroPrefixed.waMeUrl);
    expect(fromIntl.waMeUrl.startsWith('https://wa.me/919123456780?text=')).toBe(true);
    expect(fromIntl.formattedPhone).toBe('+91 91234 56780');
    expect(fromZeroPrefixed.formattedPhone).toBe('+91 91234 56780');
  });

  it('falls back to address, city, state - pincode when visiting_card_address is empty', () => {
    vi.stubEnv('NEXT_PUBLIC_RESTO_APP_URL', 'https://orders.example.com');

    const card = buildVisitingCardData({
      name: 'Spice Kitchen',
      phone: '9123456780',
      visitingCardAddress: '   ',
      address: '123 MG Road',
      city: 'Pune',
      state: 'Maharashtra',
      pincode: '411001',
    });

    expect(card.displayAddress).toBe('123 MG Road, Pune, Maharashtra - 411001');
  });

  it('falls back to fallbackOrigin when NEXT_PUBLIC_RESTO_APP_URL is unset', () => {
    vi.stubEnv('NEXT_PUBLIC_RESTO_APP_URL', '');

    const card = buildVisitingCardData(
      {
        name: 'Spice Kitchen',
        phone: '9123456780',
        visitingCardAddress: 'Shop 4',
        address: '',
        city: '',
        state: '',
        pincode: '',
      },
      { fallbackOrigin: 'https://preview.local:3000/' },
    );

    expect(card.websiteUrl).toBe('https://preview.local:3000');
    expect(decodeURIComponent(card.waMeUrl.split('?text=')[1])).toContain(
      'https://preview.local:3000',
    );
  });
});

describe('QR generation and decoding', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('encodes the exact wa.me payload into a real PNG blob that decodes back identically', async () => {
    vi.stubEnv('NEXT_PUBLIC_RESTO_APP_URL', 'https://order.example.com');
    vi.stubEnv('NEXT_PUBLIC_RESTO_COUNTRY_CODE', '91');

    const card = buildVisitingCardData({
      name: 'Spice Kitchen',
      phone: '9123456780',
      visitingCardAddress: 'Shop 4, Market Lane',
    });

    const blob = await generateQrPngBlob(card.waMeUrl);
    expect(blob).toBeInstanceOf(Blob);
    expect(blob.type).toBe('image/png');
    expect(blob.size).toBeGreaterThan(0);

    const bytes = Buffer.from(await blob.arrayBuffer());
    const png = PNG.sync.read(bytes);
    expect(png.width).toBeGreaterThanOrEqual(512);
    expect(png.height).toBe(png.width);

    const decoded = jsQR(new Uint8ClampedArray(png.data), png.width, png.height);
    expect(decoded).not.toBeNull();
    expect(decoded?.data).toBe(
      'https://wa.me/919123456780?text=' +
        encodeURIComponent(
          "Hi Spice Kitchen, I'd like to order from our website: https://order.example.com",
        ),
    );
    const decodedText = decodeURIComponent(decoded!.data.split('?text=')[1]);
    expect(decodedText).toContain('https://order.example.com');
  });

  it('generates a valid SVG string for the QR code', async () => {
    const svg = await generateQrSvg('https://wa.me/919123456780?text=Hello');
    expect(svg).toContain('<svg');
    expect(svg).toContain('</svg>');
    expect(svg).toContain('<path');
  });
});
