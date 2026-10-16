import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import type { MenuItem, CartItem } from '@/types/menu';

const h = vi.hoisted(() => {
  const menuItems = [
    { id: '1', name: 'Butter Chicken', price: 350, category: 'Main Course', tags: ['Most Ordered'], is_available: true },
    { id: '2', name: 'Jeera Rice', price: 150, category: 'Rice', tags: [], is_available: true, image_url: '/images/jeera-rice.png' },
  ] as MenuItem[];
  const cart = {
    items: [] as CartItem[],
    addToCart: () => {},
    removeFromCart: () => {},
    totalItems: 0,
    totalPrice: 0,
    mounted: true,
    reconcileCart: () => {},
  };
  return { menuItems, cart };
});

vi.mock('@/hooks/useMenu', () => ({
  useMenu: () => ({ menuItems: h.menuItems, categories: ['Main Course', 'Rice'], loading: false, loaded: true }),
}));

vi.mock('@/hooks/useCart', () => ({ useCart: () => h.cart }));

vi.mock('@/app/actions/licenseActions', () => ({
  getPublicLicenseState: () => Promise.resolve({ locked: false }),
}));

vi.mock('@/components/LiveOrderBanner', () => ({ default: () => null }));

import Home from '@/app/page';

describe('customer tab shell', () => {
  beforeEach(() => {
    h.cart.totalItems = 0;
    h.cart.totalPrice = 0;
    h.cart.items = [];
  });

  it('defaults to the Home feed with the Home tab active', () => {
    render(<Home />);
    expect(screen.getByRole('heading', { name: 'Highly Ordered' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /home/i })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('main')).toBeInTheDocument();
  });

  it('switches to the Menu view and Cart view', () => {
    render(<Home />);
    fireEvent.click(screen.getByRole('button', { name: /^menu$/i }));
    expect(screen.getAllByRole('button', { name: 'Main Course' }).length).toBeGreaterThanOrEqual(1);

    fireEvent.click(screen.getByRole('button', { name: /^cart$/i }));
    expect(screen.getByText('Your cart is empty.')).toBeInTheDocument();
  });

  it('shows the checkout bar once the cart has items', () => {
    h.cart.totalItems = 1;
    h.cart.totalPrice = 350;
    render(<Home />);
    expect(screen.getByRole('link', { name: /checkout/i })).toHaveAttribute('href', '/checkout');
  });

  it('shows the Hero on the home tab and its CTA switches to the Menu tab', () => {
    render(<Home />);
    fireEvent.click(screen.getByRole('button', { name: /explore menu/i }));
    expect(screen.getAllByRole('button', { name: 'Main Course' }).length).toBeGreaterThanOrEqual(1);
  });
});

