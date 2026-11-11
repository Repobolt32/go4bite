import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import AdminCancelledOrdersPage from '@/app/admin/cancelled-orders/page';

const authMocks = vi.hoisted(() => ({ verifyAdminSession: vi.fn() }));
const db = vi.hoisted(() => ({ from: vi.fn() }));

vi.mock('@/lib/auth', () => ({ verifyAdminSession: authMocks.verifyAdminSession }));
vi.mock('@/lib/supabaseAdmin', () => ({ supabaseAdmin: { from: db.from } }));

describe('/admin/cancelled-orders page auth', () => {
  beforeEach(() => vi.clearAllMocks());

  it('denies an unauthenticated visitor before any DB read', async () => {
    authMocks.verifyAdminSession.mockResolvedValue({ success: false, error: 'Unauthorized' });
    const page = await AdminCancelledOrdersPage();
    render(page);
    expect(screen.getByText('Access Denied')).toBeInTheDocument();
    expect(db.from).not.toHaveBeenCalled();
  });

  it('denies a rider session (role !== admin)', async () => {
    authMocks.verifyAdminSession.mockResolvedValue({ success: true, session: { role: 'rider' } });
    const page = await AdminCancelledOrdersPage();
    render(page);
    expect(screen.getByText('Access Denied')).toBeInTheDocument();
    expect(db.from).not.toHaveBeenCalled();
  });
});

