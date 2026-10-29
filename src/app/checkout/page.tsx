import CheckoutPageClient from './CheckoutPageClient';
import { getRestoCoordinatesFromDb } from '@/lib/restoLocation';

export const dynamic = 'force-dynamic';

export default async function CheckoutPage() {
  const restoCoords = await getRestoCoordinatesFromDb().catch(() => null);
  return <CheckoutPageClient restoCoords={restoCoords} />;
}
