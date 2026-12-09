import { calculateDeliveryFee, DEFAULT_DELIVERY_FEE_CONFIG } from '@/lib/deliveryFee';

export const DELIVERY_FLAT_UPTO_2KM = DEFAULT_DELIVERY_FEE_CONFIG.flatUpTo2Km;
export const DELIVERY_PER_KM_ABOVE_2 = DEFAULT_DELIVERY_FEE_CONFIG.perKmAbove2;

export { calculateDeliveryFee };
