import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

vi.mock('@/app/actions/settingsActions', () => ({ updateAppSettings: vi.fn() }));
vi.mock('@/components/ui/ToastProvider', () => ({ useToast: () => ({ push: vi.fn() }) }));

import DishRatingsPanel from '@/components/admin/DishRatingsPanel';

describe('DishRatingsPanel', () => {
  it('renders per-dish average, count, and recent comment', () => {
    render(
      <DishRatingsPanel
        threshold={3}
        rows={[{
          menuItemId: 'a', menuItemName: 'Paneer Tikka', average: 4.5, count: 12,
          recent: [{ rating: 5, comment: 'Delicious', created_at: '2026-05-01T10:00:00Z' }],
        }]}
      />
    );
    expect(screen.getByText('Paneer Tikka')).toBeInTheDocument();
    expect(screen.getByText(/4\.5/)).toBeInTheDocument();
    expect(screen.getByText(/Delicious/)).toBeInTheDocument();
  });
});
