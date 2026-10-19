import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import MenuItemCard from '@/components/MenuItemCard';
import { MenuItem } from '@/types/menu';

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

  it('T-036: renders red indicator for non-veg (is_veg: false)', () => {
    const nonVegItem: MenuItem = {
      ...mockItem,
      name: 'Chicken Tikka',
      is_veg: false,
    };
    const { container } = render(
      <MenuItemCard
        item={nonVegItem}
        quantity={0}
        onAdd={() => {}}
        onRemove={() => {}}
      />
    );

    const redIndicator = container.querySelector('.border-red-600');
    const greenIndicator = container.querySelector('.border-green-600');
    expect(redIndicator).toBeInTheDocument();
    expect(greenIndicator).not.toBeInTheDocument();
  });

  it('T-036: renders green indicator for veg (is_veg: true) and fallback for missing is_veg', () => {
    const vegItem: MenuItem = {
      ...mockItem,
      name: 'Paneer Tikka',
      is_veg: true,
    };
    const { container: vegContainer } = render(
      <MenuItemCard
        item={vegItem}
        quantity={0}
        onAdd={() => {}}
        onRemove={() => {}}
      />
    );
    expect(vegContainer.querySelector('.border-green-600')).toBeInTheDocument();
    expect(vegContainer.querySelector('.border-red-600')).not.toBeInTheDocument();

    const legacyItem: MenuItem = {
      ...mockItem,
      name: 'Roti',
      is_veg: undefined,
    };
    const { container: legacyContainer } = render(
      <MenuItemCard
        item={legacyItem}
        quantity={0}
        onAdd={() => {}}
        onRemove={() => {}}
      />
    );
    expect(legacyContainer.querySelector('.border-green-600')).toBeInTheDocument();
    expect(legacyContainer.querySelector('.border-red-600')).not.toBeInTheDocument();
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
});

