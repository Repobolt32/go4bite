import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const mocks = vi.hoisted(() => ({
  getRestaurantProfile: vi.fn(),
  saveRestaurantProfile: vi.fn(),
}));

vi.mock('@/app/actions/restaurantProfileActions', () => mocks);
vi.mock('@/components/ui/ToastProvider', () => ({
  useToast: () => ({ push: vi.fn() }),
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
