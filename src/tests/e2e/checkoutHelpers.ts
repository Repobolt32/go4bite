import { expect, type Page } from '@playwright/test';

/**
 * Adds the menu item whose Add button currently sits at `index`.
 *
 * The menu is server-rendered but the cart is client state, so a click that
 * lands before hydration is silently dropped. Poll the item's own Add button:
 * once the quantity is set React replaces it with a stepper, so `count() === 0`
 * is proof this specific item was added (not just that some cart link exists).
 */
export async function addMenuItemToCart(page: Page, index = 0) {
  const addButton = page.locator('button[aria-label^="Add"]').nth(index);
  await expect(addButton).toBeVisible({ timeout: 30000 });
  const label = await addButton.getAttribute('aria-label');
  if (!label) throw new Error('Menu item Add button is missing its aria-label');
  const itemAdd = page.locator(`button[aria-label="${label}"]`);

  await expect
    .poll(
      async () => {
        if ((await itemAdd.count()) === 0) return true;
        if (await itemAdd.first().isVisible().catch(() => false)) {
          await itemAdd.first().click({ timeout: 5000 }).catch(() => {});
        }
        return (await itemAdd.count()) === 0;
      },
      { timeout: 30000, intervals: [500] },
    )
    .toBe(true);
}

/**
 * Menu -> checkout with one item in the cart. Shared by the Razorpay specs so
 * the pre-hydration click race is fixed once instead of per spec.
 *
 * `itemIndex` selects which currently-unadded item to add; pass a different
 * value when a spec needs to change the cart between attempts.
 */
export async function openCheckout(page: Page, options: { itemIndex?: number } = {}) {
  await page.goto('/');
  await addMenuItemToCart(page, options.itemIndex ?? 0);

  const cartLink = page.locator('a[href="/checkout"]');
  await expect(cartLink).toBeVisible({ timeout: 30000 });
  await cartLink.click();
  await expect(page).toHaveURL(/\/checkout$/, { timeout: 15000 });
  await expect(page.locator('#customer-name')).toBeVisible({ timeout: 15000 });
}
