import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { PNG } from 'pngjs';
import jsQR from 'jsqr';

const mocks = vi.hoisted(() => ({
  getRestaurantProfile: vi.fn(),
  saveRestaurantProfile: vi.fn(),
  toBlob: vi.fn(),
}));

vi.mock('@/app/actions/restaurantProfileActions', () => mocks);
vi.mock('@/components/ui/ToastProvider', () => ({
  useToast: () => ({ push: vi.fn() }),
}));
vi.mock('html-to-image', () => ({
  toBlob: mocks.toBlob,
}));

import RestaurantInfoForm from '@/components/admin/RestaurantInfoForm';

const profileRow = {
  success: true,
  data: {
    name: 'Test Hotel', email: 'a@b.com', phone: '9876543210',
    address: '123 MG Road', city: 'Pune', state: 'Maharashtra',
    pincode: '411001', gstin: '07ABCDE1234F1Z5', fssai_license: '', iso_license: '',
    taxEnabled: false, gstRate: 12, billFooter: 'Visit again',
    visiting_card_address: 'Unit 4, Example Lane\nNear City Centre',
  },
};

describe('RestaurantInfoForm GST toggle', () => {
  it('renders the GST breakup toggle unchecked when taxEnabled false', async () => {
    mocks.getRestaurantProfile.mockResolvedValue(profileRow);
    render(<RestaurantInfoForm />);
    await waitFor(() =>
      expect(screen.getByLabelText(/add gst at checkout/i)).toBeInTheDocument()
    );
    expect(screen.getByLabelText(/add gst at checkout/i)).not.toBeChecked();
  });

  it('saves taxEnabled true when toggle is switched on', async () => {
    mocks.getRestaurantProfile.mockResolvedValue(profileRow);
    mocks.saveRestaurantProfile.mockResolvedValue({ success: true });
    render(<RestaurantInfoForm />);
    const toggle = await screen.findByLabelText(/add gst at checkout/i);
    fireEvent.click(toggle);
    fireEvent.click(screen.getByRole('button', { name: /save/i }));
    await waitFor(() => expect(mocks.saveRestaurantProfile).toHaveBeenCalled());
    expect(mocks.saveRestaurantProfile.mock.calls[0][0].taxEnabled).toBe(true);
  });
});

describe('RestaurantInfoForm billing settings', () => {
  it('renders the GST rate and bill footer from the profile', async () => {
    mocks.getRestaurantProfile.mockResolvedValue(profileRow);
    render(<RestaurantInfoForm />);
    expect(await screen.findByLabelText(/gst rate/i)).toHaveValue(12);
    expect(screen.getByLabelText(/bill footer/i)).toHaveValue('Visit again');
  });

  it('saves gstRate and billFooter on submit', async () => {
    mocks.getRestaurantProfile.mockResolvedValue(profileRow);
    mocks.saveRestaurantProfile.mockResolvedValue({ success: true });
    render(<RestaurantInfoForm />);
    await screen.findByLabelText(/gst rate/i);
    fireEvent.change(screen.getByLabelText(/bill footer/i), { target: { value: 'Hello' } });
    fireEvent.click(screen.getByRole('button', { name: /save/i }));
    await waitFor(() => expect(mocks.saveRestaurantProfile).toHaveBeenCalled());
    const payload = mocks.saveRestaurantProfile.mock.calls[0][0];
    expect(payload.gstRate).toBe(12);
    expect(payload.billFooter).toBe('Hello');
  });
});

describe('RestaurantInfoForm layout', () => {
  it('renders the two labelled parts and a single save button', async () => {
    mocks.getRestaurantProfile.mockResolvedValue(profileRow);
    render(<RestaurantInfoForm />);
    expect(
      await screen.findByRole('heading', { name: 'Business identity' })
    ).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Tax & billing' })).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /save information/i })).toHaveLength(1);
  });

  it('keeps every existing Information field on the tab', async () => {
    mocks.getRestaurantProfile.mockResolvedValue(profileRow);
    render(<RestaurantInfoForm />);
    await screen.findByLabelText('Business name');
    for (const label of [
      'Business name', 'Email', 'Phone', 'Address', 'City', 'State', 'Pincode',
      'GSTIN', 'Add GST at checkout', 'GST rate', 'Bill footer', 'FSSAI licence', 'ISO licence',
    ]) {
      expect(screen.getByLabelText(label)).toBeInTheDocument();
    }
  });

  it('saves every Information field in one payload', async () => {
    mocks.getRestaurantProfile.mockResolvedValue(profileRow);
    mocks.saveRestaurantProfile.mockResolvedValue({ success: true });
    render(<RestaurantInfoForm />);
    await screen.findByLabelText('Business name');
    fireEvent.click(screen.getByRole('button', { name: /save information/i }));
    await waitFor(() => expect(mocks.saveRestaurantProfile).toHaveBeenCalled());
    expect(mocks.saveRestaurantProfile.mock.calls[0][0]).toMatchObject({
      name: 'Test Hotel',
      email: 'a@b.com',
      phone: '9876543210',
      address: '123 MG Road',
      city: 'Pune',
      state: 'Maharashtra',
      pincode: '411001',
      gstin: '07ABCDE1234F1Z5',
      fssai_license: '',
      iso_license: '',
      gstRate: 12,
      billFooter: 'Visit again',
      taxEnabled: false,
      visiting_card_address: 'Unit 4, Example Lane\nNear City Centre',
    });
  });
});

describe('RestaurantInfoForm visiting card address', () => {
  it('renders the saved card address in a multiline field', async () => {
    mocks.getRestaurantProfile.mockResolvedValue(profileRow);
    render(<RestaurantInfoForm />);
    const field = await screen.findByLabelText('Address on visiting card');
    expect(field.tagName).toBe('TEXTAREA');
    expect(field).toHaveValue('Unit 4, Example Lane\nNear City Centre');
  });

  it('pre-fills the business address when no card address is saved', async () => {
    mocks.getRestaurantProfile.mockResolvedValue({
      success: true,
      data: { ...profileRow.data, visiting_card_address: null },
    });
    render(<RestaurantInfoForm />);
    expect(await screen.findByLabelText('Address on visiting card')).toHaveValue('123 MG Road');
  });

  it('saves the card address verbatim, including newlines', async () => {
    mocks.getRestaurantProfile.mockResolvedValue(profileRow);
    mocks.saveRestaurantProfile.mockResolvedValue({ success: true });
    render(<RestaurantInfoForm />);
    const field = await screen.findByLabelText('Address on visiting card');
    fireEvent.change(field, { target: { value: 'Unit 7\nSecond line' } });
    fireEvent.click(screen.getByRole('button', { name: /save information/i }));
    await waitFor(() => expect(mocks.saveRestaurantProfile).toHaveBeenCalled());
    expect(mocks.saveRestaurantProfile.mock.calls[0][0].visiting_card_address).toBe(
      'Unit 7\nSecond line',
    );
  });
});

describe('RestaurantInfoForm visiting card live preview', () => {
  it('renders the visiting card preview inside Business identity and live-updates without saving', async () => {
    mocks.getRestaurantProfile.mockResolvedValue({
      success: true,
      data: { ...profileRow.data, phone: '9123456780' },
    });
    render(<RestaurantInfoForm />);

    const identitySection = (await screen.findByRole('heading', { name: 'Business identity' }))
      .closest('section')!;
    const cardRegion = await within(identitySection).findByRole('region', {
      name: /visiting card preview/i,
    });

    expect(within(cardRegion).getByText('Test Hotel')).toBeInTheDocument();
    expect(within(cardRegion).getByText('+91 91234 56780')).toBeInTheDocument();
    expect(within(cardRegion).getByText(/Unit 4, Example Lane/)).toBeInTheDocument();
    expect(
      within(cardRegion).getByRole('img', { name: /whatsapp order qr/i }),
    ).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Business name'), {
      target: { value: 'Spice House' },
    });
    fireEvent.change(screen.getByLabelText('Phone'), {
      target: { value: '+91 91234-56789' },
    });
    fireEvent.change(screen.getByLabelText('Address on visiting card'), {
      target: { value: '' },
    });

    expect(within(cardRegion).getByText('Spice House')).toBeInTheDocument();
    expect(within(cardRegion).getByText('+91 91234 56789')).toBeInTheDocument();
    expect(
      within(cardRegion).getByText('123 MG Road, Pune, Maharashtra - 411001'),
    ).toBeInTheDocument();
    expect(mocks.saveRestaurantProfile).not.toHaveBeenCalled();
  });
});

describe('RestaurantInfoForm visiting card and QR downloads', () => {
  beforeEach(() => {
    vi.stubEnv('NEXT_PUBLIC_RESTO_APP_URL', 'https://order.example.com');
    vi.stubEnv('NEXT_PUBLIC_RESTO_COUNTRY_CODE', '91');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('downloads the visiting card as a 2x PNG blob (2100x1200) without submitting the form', async () => {
    const samplePng = PNG.sync.write(new PNG({ width: 2100, height: 1200 }));
    mocks.toBlob.mockResolvedValue(
      new Blob([new Uint8Array(samplePng)], { type: 'image/png' }),
    );
    mocks.getRestaurantProfile.mockResolvedValue(profileRow);

    const capturedBlobs: Blob[] = [];
    const createObjectUrlSpy = vi
      .spyOn(URL, 'createObjectURL')
      .mockImplementation((obj: Blob | MediaSource) => {
        if (obj instanceof Blob) capturedBlobs.push(obj);
        return 'blob:card-download';
      });
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    const anchorClickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => {});

    render(<RestaurantInfoForm />);
    await screen.findByRole('region', { name: /visiting card preview/i });

    fireEvent.click(screen.getByRole('button', { name: /^download card$/i }));

    await waitFor(() => expect(createObjectUrlSpy).toHaveBeenCalledTimes(1));
    expect(anchorClickSpy).toHaveBeenCalledTimes(1);
    expect(mocks.saveRestaurantProfile).not.toHaveBeenCalled();

    const [, exportOptions] = mocks.toBlob.mock.calls[0];
    expect(exportOptions).toMatchObject({
      width: 1050,
      height: 600,
      pixelRatio: 2,
      skipFonts: true,
    });

    const blob = capturedBlobs[0];
    expect(blob).toBeInstanceOf(Blob);
    expect(blob.type).toBe('image/png');
    expect(blob.size).toBeGreaterThan(0);

    const parsed = PNG.sync.read(Buffer.from(await blob.arrayBuffer()));
    expect(parsed.width).toBe(2100);
    expect(parsed.height).toBe(1200);
  });

  it('downloads the standalone QR as a decodable PNG blob and an SVG blob', async () => {
    mocks.getRestaurantProfile.mockResolvedValue({
      success: true,
      data: { ...profileRow.data, phone: '9123456780' },
    });

    const capturedBlobs: Blob[] = [];
    const createObjectUrlSpy = vi
      .spyOn(URL, 'createObjectURL')
      .mockImplementation((obj: Blob | MediaSource) => {
        if (obj instanceof Blob) capturedBlobs.push(obj);
        return 'blob:qr-download';
      });
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

    render(<RestaurantInfoForm />);
    await screen.findByRole('region', { name: /visiting card preview/i });

    fireEvent.click(screen.getByRole('button', { name: /^download qr$/i }));
    await waitFor(() => expect(createObjectUrlSpy).toHaveBeenCalledTimes(1));

    const pngBlob = capturedBlobs[0];
    expect(pngBlob.type).toBe('image/png');
    expect(pngBlob.size).toBeGreaterThan(0);

    const parsed = PNG.sync.read(Buffer.from(await pngBlob.arrayBuffer()));
    const decoded = jsQR(new Uint8ClampedArray(parsed.data), parsed.width, parsed.height);
    expect(decoded?.data).toBe(
      'https://wa.me/919123456780?text=' +
        encodeURIComponent(
          "Hi Test Hotel, I'd like to order from our website: https://order.example.com",
        ),
    );

    fireEvent.click(screen.getByRole('button', { name: /download qr \(svg\)/i }));
    await waitFor(() => expect(createObjectUrlSpy).toHaveBeenCalledTimes(2));

    const svgBlob = capturedBlobs[1];
    expect(svgBlob.type).toBe('image/svg+xml');
    expect(svgBlob.size).toBeGreaterThan(0);
    const svgText = await svgBlob.text();
    expect(svgText).toContain('<svg');
    expect(svgText).toContain('<path');
    expect(mocks.saveRestaurantProfile).not.toHaveBeenCalled();
  });
});
