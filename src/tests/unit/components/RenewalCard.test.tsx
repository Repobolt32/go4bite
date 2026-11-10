import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import RenewalCard from '@/components/admin/RenewalCard';

describe('RenewalCard', () => {
  it('asks for the known price with a UPI deep link when UPI is configured', () => {
    render(<RenewalCard upiId="owner@upi" platformWhatsApp="919999999999" priceINR={1499} />);
    expect(screen.getAllByText(/₹1499/).length).toBeGreaterThan(0);
    const upi = screen.getByTestId('upi-link');
    const href = upi.getAttribute('href') ?? '';
    expect(href).toContain('upi://pay?pa=');
    expect(href).toContain('am=1499');
    expect(href).toContain('owner');
    const wa = screen.getByTestId('wa-link');
    expect(wa.getAttribute('href')).toContain(encodeURIComponent('₹1499'));
    expect(screen.queryByText(/₹999/)).not.toBeInTheDocument();
  });

  it('omits the amount from UPI and WhatsApp when the price is unknown', () => {
    render(<RenewalCard upiId="owner@upi" platformWhatsApp="919999999999" priceINR={null} />);
    const upi = screen.getByTestId('upi-link');
    expect(upi.getAttribute('href')).not.toContain('am=');
    const wa = screen.getByTestId('wa-link');
    expect(wa.getAttribute('href') ?? '').not.toContain(encodeURIComponent('₹'));
    expect(screen.queryByText(/₹\s*\d/)).not.toBeInTheDocument();
  });

  it('offers WhatsApp renewal when platform whatsapp is set', () => {
    render(<RenewalCard upiId="" platformWhatsApp="919999999999" priceINR={1499} />);
    const wa = screen.getByTestId('wa-link');
    expect(wa.getAttribute('href')).toContain('https://wa.me/919999999999');
    expect(wa.getAttribute('href')).toContain(encodeURIComponent('renew'));
  });

  it('renders without links when neither is configured', () => {
    render(<RenewalCard upiId="" platformWhatsApp="" priceINR={null} />);
    expect(screen.getAllByText(/trial (has )?ended|subscription/i).length).toBeGreaterThan(0);
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
  });
});
