import { render, screen } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import SettlementHistory from './SettlementHistory';

const mocks = vi.hoisted(() => ({
  getSettlementHistory: vi.fn(),
}));

vi.mock('@/app/actions/settlementActions', () => ({
  getSettlementHistory: mocks.getSettlementHistory,
}));

vi.mock('lucide-react', async (importOriginal) => {
  const actual = await importOriginal() as Record<string, unknown>;
  return {
    ...actual,
    History: () => null,
    Search: () => null,
    Inbox: () => null,
  };
});

describe('SettlementHistory', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('shows cash paid and carried debt as separate values', async () => {
    mocks.getSettlementHistory.mockResolvedValue({
      success: true,
      data: [{
        id: 's1',
        rider_id: 'r1',
        week_start: '2026-01-05',
        week_end: '2026-01-11',
        total_deliveries: 1,
        total_earnings: 265,
        total_bonus: 0,
        total_amount: 0,
        settled_at: '2026-01-11T10:00:00.000Z',
        notes: null,
        riders: { name: 'Rider One', phone: '1' },
        cash_paid: 0,
        penalties_applied: 410,
        debt_carried: 145,
      }],
    });

    render(<SettlementHistory />);

    expect(await screen.findByTestId('settlement-penalties-s1')).toHaveTextContent('₹410');
    expect(screen.getByTestId('settlement-paid-s1')).toHaveTextContent('₹0');
    expect(screen.getByTestId('settlement-debt-s1')).toHaveTextContent('₹145');
  });

  it('shows the carried debt being absorbed by a later week', async () => {
    mocks.getSettlementHistory.mockResolvedValue({
      success: true,
      data: [{
        id: 's2',
        rider_id: 'r1',
        week_start: '2026-01-12',
        week_end: '2026-01-18',
        total_deliveries: 2,
        total_earnings: 200,
        total_bonus: 0,
        total_amount: 55,
        settled_at: '2026-01-18T10:00:00.000Z',
        notes: null,
        riders: { name: 'Rider One', phone: '1' },
        cash_paid: 55,
        penalties_applied: 0,
        debt_carried: 0,
      }],
    });

    render(<SettlementHistory />);

    expect(await screen.findByTestId('settlement-paid-s2')).toHaveTextContent('₹55');
    expect(screen.getByTestId('settlement-debt-s2')).toHaveTextContent('₹0');
  });
});
