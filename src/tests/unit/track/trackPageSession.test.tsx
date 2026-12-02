import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import React from 'react';
import type { ReactNode } from 'react';

const navMocks = vi.hoisted(() => ({ redirect: vi.fn(), refresh: vi.fn() }));
const trackMocks = vi.hoisted(() => ({
  getRecentOrdersForSession: vi.fn(),
}));
const authMocks = vi.hoisted(() => ({ verifyCustomerSession: vi.fn() }));

vi.mock('next/navigation', () => ({
  redirect: (url: string) => {
    navMocks.redirect(url);
    const err = new Error('NEXT_REDIRECT');
    (err as unknown as { digest: string }).digest = `NEXT_REDIRECT;replace;${url};307;`;
    throw err;
  },
  useRouter: () => ({ refresh: navMocks.refresh }),
}));

vi.mock('@/app/actions/trackActions', () => ({
  getRecentOrdersForSession: trackMocks.getRecentOrdersForSession,
}));

vi.mock('@/lib/auth', () => ({
  verifyCustomerSession: authMocks.verifyCustomerSession,
}));

vi.mock('@/components/Header', () => ({
  default: () => <header data-testid="mock-header" />,
}));

vi.mock('framer-motion', () => ({
  motion: new Proxy(
    {},
    {
      get: () =>
        ({ children, ...rest }: { children?: ReactNode } & Record<string, unknown>) =>
          <div {...rest}>{children}</div>,
    },
  ),
  AnimatePresence: ({ children }: { children?: ReactNode }) => <>{children}</>,
}));

vi.mock('next/link', () => ({
  default: ({ children, href, className }: { children: ReactNode; href?: string; className?: string }) => (
    <a href={href} className={className}>
      {children}
    </a>
  ),
}));

import TrackPage from '@/app/track/page';

describe('GAP-4 [C4.5, C4.6]: /track session-driven page', () => {
  let savedRecoveryOtpEnabled: string | undefined;
  let savedResendCooldownSeconds: string | undefined;

  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    savedRecoveryOtpEnabled = process.env.RECOVERY_OTP_ENABLED;
    savedResendCooldownSeconds = process.env.RECOVERY_OTP_RESEND_COOLDOWN_SECONDS;
    delete process.env.RECOVERY_OTP_ENABLED;
    delete process.env.RECOVERY_OTP_RESEND_COOLDOWN_SECONDS;
    trackMocks.getRecentOrdersForSession.mockReset();
    navMocks.redirect.mockClear();
    navMocks.refresh.mockClear();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    if (savedRecoveryOtpEnabled !== undefined) {
      process.env.RECOVERY_OTP_ENABLED = savedRecoveryOtpEnabled;
    } else {
      delete process.env.RECOVERY_OTP_ENABLED;
    }
    if (savedResendCooldownSeconds !== undefined) {
      process.env.RECOVERY_OTP_RESEND_COOLDOWN_SECONDS = savedResendCooldownSeconds;
    } else {
      delete process.env.RECOVERY_OTP_RESEND_COOLDOWN_SECONDS;
    }
  });

  it('redirects to /track/{phone} when valid customer session exists', async () => {
    authMocks.verifyCustomerSession.mockResolvedValue({
      success: true,
      session: {
        phone: '9876543210',
        orderIds: ['ord-1', 'ord-2'],
        phoneVerified: true,
      },
    });

    await expect(TrackPage()).rejects.toThrow('NEXT_REDIRECT');
    expect(navMocks.redirect).toHaveBeenCalledTimes(1);
    expect(navMocks.redirect).toHaveBeenCalledWith('/track/9876543210');
  });

  it('guest session with orderIds.length > 0 → getRecentOrdersForSession called; order renders; no phone input; heading Recent Orders', async () => {
    authMocks.verifyCustomerSession.mockResolvedValue({
      success: true,
      session: {
        phone: '',
        orderIds: ['11111111-1111-1111-1111-111111111111'],
        phoneVerified: false,
      },
    });

    const fakeOrder = {
      id: '11111111-1111-1111-1111-111111111111',
      friendly_id: 'GO-1234',
      order_status: 'preparing',
      created_at: '2026-10-17T05:00:00Z',
      total_amount: 450,
      items: [{ name: 'Paneer', quantity: 1 }],
    };
    trackMocks.getRecentOrdersForSession.mockResolvedValue([fakeOrder]);

    const pageElement = await TrackPage();
    const { container } = render(pageElement);

    expect(trackMocks.getRecentOrdersForSession).toHaveBeenCalledTimes(1);

    // friendly id rendered as #GO-1234, status, amount
    expect(await screen.findByText('#GO-1234')).toBeInTheDocument();
    expect(screen.getByText(/preparing/i)).toBeInTheDocument();
    expect(screen.getByText(/Rs 450/)).toBeInTheDocument();

    // heading is Recent Orders
    expect(screen.getByRole('heading', { name: /Recent Orders/i })).toBeInTheDocument();

    // no phone input / recovery form
    expect(container.querySelectorAll('input[type="tel"]').length).toBe(0);
    expect(container.querySelectorAll('input').length).toBe(0);
  });

  it('no session → empty state h1 "No orders to track yet", Browse Menu link to /, session-only guidance, no inputs', async () => {
    authMocks.verifyCustomerSession.mockResolvedValue({
      success: false,
      error: 'Unauthorized',
    });

    const pageElement = await TrackPage();
    const { container } = render(pageElement);

    const heading = screen.getByRole('heading', { level: 1 });
    expect(heading).toBeInTheDocument();
    expect(heading.textContent).toBe('No orders to track yet');

    const browseLink = screen.getByRole('link', { name: /Browse Menu/i });
    expect(browseLink).toBeInTheDocument();
    expect(browseLink).toHaveAttribute('href', '/');

    expect(screen.getByText(/device you ordered from/i)).toBeInTheDocument();
    expect(container.querySelectorAll('input').length).toBe(0);
  });

  it('session { phone: "", orderIds: [] } → empty + session-only guidance, no redirect, action not called', async () => {
    authMocks.verifyCustomerSession.mockResolvedValue({
      success: true,
      session: {
        phone: '',
        orderIds: [],
        phoneVerified: false,
      },
    });

    const pageElement = await TrackPage();
    const { container } = render(pageElement);

    expect(navMocks.redirect).not.toHaveBeenCalled();
    expect(trackMocks.getRecentOrdersForSession).not.toHaveBeenCalled();

    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('No orders to track yet');
    expect(screen.getByText(/device you ordered from/i)).toBeInTheDocument();
    expect(container.querySelectorAll('input').length).toBe(0);
  });

  it('no auth-leak copy in rendered text', async () => {
    authMocks.verifyCustomerSession.mockResolvedValue({
      success: false,
      error: 'Unauthorized',
    });

    const pageElement = await TrackPage();
    const { container } = render(pageElement);

    // ensure the recovery guidance is mounted before reading text
    expect(screen.getByText(/device you ordered from/i)).toBeInTheDocument();

    expect(container.textContent).not.toMatch(/unauthorized|session|cookie|jwt|token|login|missing/i);
  });

  it('VC-S2: session with deleted orderIds (getRecentOrdersForSession returns []) → empty state + TrackRecoveryForm, no Recent Orders', async () => {
    authMocks.verifyCustomerSession.mockResolvedValue({
      success: true,
      session: {
        phone: '',
        orderIds: ['deleted-id'],
        phoneVerified: false,
      },
    });
    trackMocks.getRecentOrdersForSession.mockResolvedValue([]);

    const pageElement = await TrackPage();
    const { container } = render(pageElement);

    expect(trackMocks.getRecentOrdersForSession).toHaveBeenCalledTimes(1);
    expect(navMocks.redirect).not.toHaveBeenCalled();

    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('No orders to track yet');
    expect(screen.queryByRole('heading', { name: /Recent Orders/i })).not.toBeInTheDocument();
    expect(screen.getByText(/can't see your order\?/i)).toBeInTheDocument();
    expect(screen.getByText(/device you ordered from/i)).toBeInTheDocument();
    expect(container.querySelectorAll('input')).toHaveLength(0);
  });

  it('VC-S3: RECOVERY_OTP_ENABLED=true and no session → renders "Find my orders" button with zero inputs until tapped; clicking reveals tel input', async () => {
    vi.stubEnv('RECOVERY_OTP_ENABLED', 'true');
    authMocks.verifyCustomerSession.mockResolvedValue({
      success: false,
      error: 'Unauthorized',
    });

    const pageElement = await TrackPage();
    const { container } = render(pageElement);

    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('No orders to track yet');
    const findBtn = screen.getByRole('button', { name: /find my orders/i });
    expect(findBtn).toBeInTheDocument();
    expect(container.querySelectorAll('input')).toHaveLength(0);

    fireEvent.click(findBtn);

    const telInput = screen.getByLabelText(/phone number/i);
    expect(telInput).toBeInTheDocument();
    expect(telInput).toHaveAttribute('type', 'tel');
    expect(container.textContent).not.toMatch(/unauthorized|session|cookie|jwt|token|login|missing/i);
  });

  it('VC-S2 + VC-S3: RECOVERY_OTP_ENABLED=true and deleted orderIds (orders=[]) → empty state + "Find my orders" button, no Recent Orders', async () => {
    vi.stubEnv('RECOVERY_OTP_ENABLED', 'true');
    authMocks.verifyCustomerSession.mockResolvedValue({
      success: true,
      session: {
        phone: '',
        orderIds: ['deleted-id'],
        phoneVerified: false,
      },
    });
    trackMocks.getRecentOrdersForSession.mockResolvedValue([]);

    const pageElement = await TrackPage();
    const { container } = render(pageElement);

    expect(trackMocks.getRecentOrdersForSession).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('No orders to track yet');
    expect(screen.queryByRole('heading', { name: /Recent Orders/i })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /find my orders/i })).toBeInTheDocument();
    expect(container.querySelectorAll('input')).toHaveLength(0);
  });

  it('VC-S1 with flag on: RECOVERY_OTP_ENABLED=true and orders returned → renders orders and NO "Find my orders" button / NO phone input', async () => {
    vi.stubEnv('RECOVERY_OTP_ENABLED', 'true');
    authMocks.verifyCustomerSession.mockResolvedValue({
      success: true,
      session: {
        phone: '',
        orderIds: ['11111111-1111-1111-1111-111111111111'],
        phoneVerified: false,
      },
    });
    trackMocks.getRecentOrdersForSession.mockResolvedValue([
      {
        id: '11111111-1111-1111-1111-111111111111',
        friendly_id: 'GO-5678',
        order_status: 'ready',
        created_at: '2026-10-17T05:00:00Z',
        total_amount: 320,
        items: [{ name: 'Biryani', quantity: 1 }],
      },
    ]);

    const pageElement = await TrackPage();
    const { container } = render(pageElement);

    expect(await screen.findByText('#GO-5678')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /Recent Orders/i })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /find my orders/i })).not.toBeInTheDocument();
    expect(container.querySelectorAll('input')).toHaveLength(0);
  });
});
