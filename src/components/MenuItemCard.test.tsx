import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import MenuItemCard from '@/components/MenuItemCard';
import { useCart } from '@/hooks/useCart';
import { MenuItem } from '@/types/menu';
import { validateMenuItems } from '@/lib/menuValidation';

function CartHarness({ item }: { item: MenuItem }) {
  const { items, addToCart } = useCart();
  const quantity = items.find((i) => i.id === item.id)?.quantity ?? 0;
  return (
    <MenuItemCard
      item={item}
      quantity={quantity}
      onAdd={() => addToCart(item)}
      onRemove={() => {}}
    />
  );
}

const mockItem: MenuItem = {
  id: '1',
  name: 'Butter Chicken',
  price: 350,
  category: 'Main Course',
  image_url: 'https://images.unsplash.com/photo-1234567890',
  tags: ['Recommended'],
  is_available: true,
};

const mockItemLocal: MenuItem = {
  id: '2',
  name: 'Jeera Rice',
  price: 150,
  category: 'Rice',
  image_url: '/images/jeera-rice.png',
  tags: [],
  is_available: true,
};

const mockItemNoImage: MenuItem = {
  id: '3',
  name: 'Masala Chai',
  price: 30,
  category: 'Beverages',
  image_url: undefined,
  tags: [],
  is_available: true,
};

describe('MenuItemCard', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('displays allowlisted external URLs via Next.js optimizer (unoptimized=false)', () => {
    render(
      <MenuItemCard
        item={mockItem}
        quantity={0}
        onAdd={() => {}}
        onRemove={() => {}}
      />
    );
    const img = screen.getByRole('img', { name: /butter chicken/i });
    // images.unsplash.com is allowlisted => canOptimize true => unoptimized false => /_next/image optimizer url
    expect(img.getAttribute('src')).toContain('_next/image');
    expect(img.getAttribute('src')).toContain(encodeURIComponent(mockItem.image_url as string));
  });

  it('uses local image path via Next.js optimizer (unoptimized=false)', () => {
    render(
      <MenuItemCard
        item={mockItemLocal}
        quantity={0}
        onAdd={() => {}}
        onRemove={() => {}}
      />
    );
    const img = screen.getByRole('img', { name: /jeera rice/i });
    expect(img.getAttribute('src')).toContain('_next/image');
    expect(img.getAttribute('src')).toContain(encodeURIComponent('/images/jeera-rice.png'));
  });

  it('non-allowlisted external host renders unoptimized (direct src)', async () => {
    const nonAllowlisted: MenuItem = {
      ...mockItem,
      image_url: 'https://evil.example.com/photo.jpg',
    };
    render(
      <MenuItemCard
        item={nonAllowlisted}
        quantity={0}
        onAdd={() => {}}
        onRemove={() => {}}
      />
    );
    const img = screen.getByRole('img', { name: /butter chicken/i });
    expect(img.getAttribute('src')).toBe('https://evil.example.com/photo.jpg');
  });

  it('does not render image when no image_url', () => {
    render(
      <MenuItemCard
        item={mockItemNoImage}
        quantity={0}
        onAdd={() => {}}
        onRemove={() => {}}
      />
    );
    
    const img = screen.queryByRole('img', { name: /masala chai/i });
    expect(img).not.toBeInTheDocument();
  });

  it('T-036: renders a brown triangle mark for non-veg (is_veg: false)', () => {
    const { container } = render(
      <MenuItemCard item={{ ...mockItem, name: 'Chicken Tikka', is_veg: false }} quantity={0} onAdd={() => {}} onRemove={() => {}} />
    );
    const mark = container.querySelector('[data-testid="veg-mark"]');
    expect(mark).toHaveAttribute('data-veg', 'false');
    expect(container.querySelector('.border-amber-800')).toBeInTheDocument();
    expect(container.querySelector('.border-green-600')).not.toBeInTheDocument();
  });

  it('T-036: renders a green circle mark for veg and for missing is_veg', () => {
    const { container: veg } = render(
      <MenuItemCard item={{ ...mockItem, name: 'Paneer Tikka', is_veg: true }} quantity={0} onAdd={() => {}} onRemove={() => {}} />
    );
    expect(veg.querySelector('[data-testid="veg-mark"]')).toHaveAttribute('data-veg', 'true');
    expect(veg.querySelector('.border-green-600')).toBeInTheDocument();

    const { container: legacy } = render(
      <MenuItemCard item={{ ...mockItem, name: 'Roti', is_veg: undefined }} quantity={0} onAdd={() => {}} onRemove={() => {}} />
    );
    expect(legacy.querySelector('[data-testid="veg-mark"]')).toHaveAttribute('data-veg', 'true');
  });

  it('T-036: DB rows survive validation and render the right veg mark on the card', () => {
    // Raw Postgres-shaped rows (snake_case, NULL nullable columns) — the exact
    // shape useMenu/homeMenu hand to validateMenuItems before the card renders.
    const rows = [
      {
        id: '1',
        name: 'Chicken Tikka',
        price: 320,
        category: 'Starters',
        category_id: null,
        image_url: null,
        description: null,
        tags: [],
        is_available: true,
        is_veg: false,
      },
      {
        id: '2',
        name: 'Paneer Tikka',
        price: 280,
        category: 'Starters',
        category_id: null,
        image_url: null,
        description: null,
        tags: [],
        is_available: true,
        is_veg: true,
      },
      {
        id: '3',
        name: 'Legacy Dish',
        price: 100,
        category: 'Breads',
        category_id: null,
        image_url: null,
        description: null,
        tags: [],
        is_available: true,
      },
    ];

    const validated = validateMenuItems(rows);
    expect(validated.success).toBe(true);
    if (!validated.success) return;

    expect(validated.data.map((item) => item.is_veg)).toEqual([false, true, undefined]);

    const { container } = render(
      <>
        {validated.data.map((item) => (
          <MenuItemCard key={item.id} item={item} quantity={0} onAdd={() => {}} onRemove={() => {}} />
        ))}
      </>
    );

    const marks = container.querySelectorAll('[data-testid="veg-mark"]');
    expect(marks).toHaveLength(3);
    expect(marks[0]).toHaveAttribute('data-veg', 'false');
    expect(marks[0]).toHaveAttribute('aria-label', 'Non-vegetarian');
    expect(marks[1]).toHaveAttribute('data-veg', 'true');
    expect(marks[1]).toHaveAttribute('aria-label', 'Vegetarian');
    expect(marks[2]).toHaveAttribute('data-veg', 'true');
  });

  it('does not render fake chicken order-count hack for chicken items', () => {
    render(
      <MenuItemCard
        item={mockItem}
        quantity={0}
        onAdd={() => {}}
        onRemove={() => {}}
      />
    );
    expect(screen.queryByText(/120\+ orders this week/i)).not.toBeInTheDocument();
  });

  it('shows the aggregate rating badge when a summary is provided', () => {
    render(
      <MenuItemCard item={mockItem} quantity={0} onAdd={() => {}} onRemove={() => {}} rating={{ average: 4.5, count: 12 }} />
    );
    expect(screen.getByTestId('dish-rating')).toHaveTextContent('4.5 (12)');
  });

  it('omits the rating badge when no summary is provided', () => {
    render(<MenuItemCard item={mockItem} quantity={0} onAdd={() => {}} onRemove={() => {}} />);
    expect(screen.queryByTestId('dish-rating')).not.toBeInTheDocument();
  });

  it('CUST-022: the second click of a double-click on Add increments quantity twice', () => {
    render(<CartHarness item={mockItem} />);
    fireEvent.click(screen.getByRole('button', { name: /add butter chicken to cart/i }));

    // The first click swaps the Add pill for the stepper, so the browser's
    // second click in the double-click sequence lands on the quantity label.
    fireEvent.click(screen.getByLabelText('Quantity: 1'), { detail: 2 });

    expect(screen.getByLabelText('Quantity: 2')).toBeInTheDocument();
  });

  it('CUST-022: a single click on the quantity label does not add an item', () => {
    render(<CartHarness item={mockItem} />);
    fireEvent.click(screen.getByRole('button', { name: /add butter chicken to cart/i }));

    fireEvent.click(screen.getByLabelText('Quantity: 1'), { detail: 1 });

    expect(screen.getByLabelText('Quantity: 1')).toBeInTheDocument();
  });
});

