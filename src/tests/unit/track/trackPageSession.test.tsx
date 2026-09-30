import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import React from 'react';
import TrackPage from '@/app/track/page';

const mockRedirect = vi.fn();
vi.mock('next/navigation', () => ({
  redirect: (url: string) => {
    mockRedirect(url);
    // In Next.js, redirect throws a NEXT_REDIRECT digest error
    const err = new Error('NEXT_REDIRECT');
    (err as unknown as { digest: string }).digest = `NEXT_REDIRECT;replace;${url};307;`;
    throw err;
  },
}));

const mockVerifyCustomerSession = vi.fn();
vi.mock('@/lib/auth', () => ({
  verifyCustomerSession: () => mockVerifyCustomerSession(),
}));

vi.mock('@/components/Header', () => ({
  default: () => <header data-testid="mock-header" />,
}));

describe('GAP-4 [C4.5, C4.6]: /track session-driven page', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('redirects to /track/{phone} when valid customer session exists', async () => {
    mockVerifyCustomerSession.mockResolvedValue({
      success: true,
      session: {
        phone: '9876543210',
        orderIds: ['ord-1', 'ord-2'],
      },
    });

    await expect(TrackPage()).rejects.toThrow('NEXT_REDIRECT');
    expect(mockRedirect).toHaveBeenCalledTimes(1);
    expect(mockRedirect).toHaveBeenCalledWith('/track/9876543210');
  });

  it('renders friendly empty state with zero phone inputs when no session exists', async () => {
    mockVerifyCustomerSession.mockResolvedValue({
      success: false,
      error: 'Unauthorized',
    });

    const pageElement = await TrackPage();
    const { container } = render(pageElement);

    // Assert zero telephone inputs and zero form inputs
    const telInputs = container.querySelectorAll('input[type="tel"]');
    expect(telInputs.length).toBe(0);
    const allInputs = container.querySelectorAll('input');
    expect(allInputs.length).toBe(0);

    // Assert key heading exists for accessibility and route-audit
    const heading = screen.getByRole('heading', { level: 1 });
    expect(heading).toBeInTheDocument();
    expect(heading.textContent).toBe('No orders to track yet');

    // Assert Browse Menu button links to home "/"
    const browseLink = screen.getByRole('link', { name: /Browse Menu/i });
    expect(browseLink).toBeInTheDocument();
    expect(browseLink).toHaveAttribute('href', '/');

    // Assert copy does not leak auth details (session, cookie, unauthorized, JWT)
    expect(container.textContent).not.toMatch(/unauthorized|session|cookie|jwt|token|login|missing/i);
  });

  it('renders friendly empty state when session has invalid/empty phone', async () => {
    mockVerifyCustomerSession.mockResolvedValue({
      success: true,
      session: {
        phone: '',
        orderIds: [],
      },
    });

    const pageElement = await TrackPage();
    const { container } = render(pageElement);

    expect(mockRedirect).not.toHaveBeenCalled();
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('No orders to track yet');
    expect(container.querySelectorAll('input[type="tel"]').length).toBe(0);
  });
});
