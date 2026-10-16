import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import CartItems from '@/components/CartItems';
import type { CartItem } from '@/types/menu';

const items: CartItem[] = [
  {
    id: '1',
    name: 'Butter Chicken',
    price: 350,
    category: 'Main Course',
    tags: [],
    is_available: true,
    quantity: 2,
  },
];

describe('CartItems', () => {
  it('renders each line item with quantity-extended total', () => {
    render(<CartItems items={items} onRemove={() => {}} />);
    expect(screen.getByText('Butter Chicken')).toBeInTheDocument();
    expect(screen.getByText('Rs 700')).toBeInTheDocument();
  });

  it('calls onRemove with the item id', () => {
    const onRemove = vi.fn();
    render(<CartItems items={items} onRemove={onRemove} />);
    fireEvent.click(screen.getByLabelText('Remove Butter Chicken from cart'));
    expect(onRemove).toHaveBeenCalledWith('1');
  });
});
