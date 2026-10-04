import { z } from 'zod';

// Postgres returns NULL (not undefined) for nullable columns such as
// menu_items.image_url / category_id, so optional fields must be nullish or
// the whole menu fails validation on any item saved without an image.
const MenuItemSchema = z.object({
  id: z.string(),
  name: z.string(),
  price: z.number().finite().nonnegative(),
  category: z.string(),
  category_id: z
    .string()
    .nullish()
    .transform((v) => v ?? undefined),
  image_url: z
    .string()
    .nullish()
    .transform((v) => v ?? undefined),
  tags: z.array(z.string()),
  is_available: z.boolean(),
  is_veg: z
    .boolean()
    .nullish()
    .transform((v) => v ?? undefined),
});

const CategorySchema = z.object({
  id: z.string(),
  name: z.string(),
  display_order: z.number().finite().int(),
  is_active: z.boolean(),
});

export type ValidatedMenuItem = z.infer<typeof MenuItemSchema>;
export type ValidatedCategory = z.infer<typeof CategorySchema>;

export function validateMenuItems(data: unknown[]): { success: true; data: ValidatedMenuItem[] } | { success: false; error: string } {
  const result = z.array(MenuItemSchema).safeParse(data);
  if (result.success) {
    return { success: true, data: result.data };
  }
  return { success: false, error: result.error.message };
}

export function validateCategories(data: unknown[]): { success: true; data: ValidatedCategory[] } | { success: false; error: string } {
  const result = z.array(CategorySchema).safeParse(data);
  if (result.success) {
    return { success: true, data: result.data };
  }
  return { success: false, error: result.error.message };
}
