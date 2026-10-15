import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import AddressPicker from '@/components/AddressPicker';
import type { SavedAddress } from '@/lib/addressBook';

const addr: SavedAddress = { id: 'a1', label: 'Home', address: 'Flat 402, Sector 15', lat: 28.7041, lng: 77.1025, distanceKm: 4.6, savedAt: 1 };

it('renders radios and fires onSelect', () => {
  const onSelect = vi.fn();
  render(<AddressPicker addresses={[addr]} selectedId={null} onSelect={onSelect} onRemove={vi.fn()} canSave={false} saving={false} saveError={null} label="" onLabelChange={vi.fn()} onSave={vi.fn()} />);
  fireEvent.click(screen.getByTestId('address-radio-a1'));
  expect(onSelect).toHaveBeenCalledWith(addr);
});

it('shows save row only when canSave and fires onSave', () => {
  const onSave = vi.fn();
  render(<AddressPicker addresses={[]} selectedId={null} onSelect={vi.fn()} onRemove={vi.fn()} canSave saving={false} saveError={null} label="Work" onLabelChange={vi.fn()} onSave={onSave} />);
  fireEvent.change(screen.getByLabelText(/Save this pin as/i), { target: { value: 'Work' } });
  fireEvent.click(screen.getByTestId('save-address-row'));
  expect(onSave).toHaveBeenCalled();
});

it('surfaces saveError', () => {
  render(<AddressPicker addresses={[]} selectedId={null} onSelect={vi.fn()} onRemove={vi.fn()} canSave saving={false} saveError="Could not reach pricing" label="" onLabelChange={vi.fn()} onSave={vi.fn()} />);
  expect(screen.getByText('Could not reach pricing')).toBeInTheDocument();
});
