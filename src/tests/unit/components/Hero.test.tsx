import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import Hero from '@/components/Hero';

describe('Hero', () => {
  it('renders and calls onExplore when the CTA is clicked', () => {
    const onExplore = vi.fn();
    render(<Hero onExplore={onExplore} />);
    fireEvent.click(screen.getByRole('button', { name: /explore menu/i }));
    expect(onExplore).toHaveBeenCalledTimes(1);
  });
});
