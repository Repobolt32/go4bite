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
    taxEnabled: false,
  },
};

describe('RestaurantInfoForm GST toggle', () => {
  it('renders the GST breakup toggle unchecked when taxEnabled false', async () => {
    mocks.getRestaurantProfile.mockResolvedValue(profileRow);
    render(<RestaurantInfoForm />);
    await waitFor(() =>
      expect(screen.getByLabelText(/show gst breakup on bills/i)).toBeInTheDocument()
    );
    expect(screen.getByLabelText(/show gst breakup on bills/i)).not.toBeChecked();
  });

  it('saves taxEnabled true when toggle is switched on', async () => {
    mocks.getRestaurantProfile.mockResolvedValue(profileRow);
    mocks.saveRestaurantProfile.mockResolvedValue({ success: true });
    render(<RestaurantInfoForm />);
    const toggle = await screen.findByLabelText(/show gst breakup on bills/i);
    fireEvent.click(toggle);
    fireEvent.click(screen.getByRole('button', { name: /save/i }));
    await waitFor(() => expect(mocks.saveRestaurantProfile).toHaveBeenCalled());
    expect(mocks.saveRestaurantProfile.mock.calls[0][0].taxEnabled).toBe(true);
  });
});
