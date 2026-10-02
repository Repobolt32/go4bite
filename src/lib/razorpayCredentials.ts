import { supabaseAdmin } from '@/lib/supabaseAdmin';

export class PaymentTenantError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PaymentTenantError';
  }
}

export interface RazorpayCredentials {
  keyId: string;
  keySecret: string;
  webhookSecret: string;
}

const TENANT_CACHE_TTL_MS = 6 * 60 * 60 * 1000;

let tenantCache: { tenantId: string; expiresAt: number } | null = null;

export function resetRazorpayTenantCache(): void {
  tenantCache = null;
}

export async function getDeploymentTenantId(): Promise<string | null> {
  const restoId = process.env.NEXT_PUBLIC_RESTO_ID?.trim();
  if (!restoId) return null;

  if (tenantCache && tenantCache.expiresAt > Date.now()) {
    return tenantCache.tenantId;
  }

  const { data, error } = await supabaseAdmin
    .from('restaurants')
    .select('id')
    .eq('restaurant_id', restoId)
    .maybeSingle();

  if (error) {
    throw new PaymentTenantError(
      `Failed to resolve deployment tenant for NEXT_PUBLIC_RESTO_ID=${restoId}: ${error.message}`
    );
  }
  if (!data) {
    throw new PaymentTenantError(
      `NEXT_PUBLIC_RESTO_ID=${restoId} has no matching restaurants row. Run docs/clone-config.sql step 3.`
    );
  }

  tenantCache = { tenantId: data.id, expiresAt: Date.now() + TENANT_CACHE_TTL_MS };
  return tenantCache.tenantId;
}

export async function resolveRazorpayCredentials(
  tenantId: string | null
): Promise<RazorpayCredentials> {
  if (!tenantId?.trim()) {
    throw new PaymentTenantError(
      'Payment tenant not configured. Set NEXT_PUBLIC_RESTO_ID and run docs/clone-config.sql step 3.'
    );
  }

  const deploymentTenantId = await getDeploymentTenantId();
  if (!deploymentTenantId || tenantId !== deploymentTenantId) {
    throw new PaymentTenantError(
      `Payment tenant mismatch: order tenant ${tenantId} does not match deployment tenant ${deploymentTenantId ?? 'unset'}`
    );
  }

  const keyId = process.env.RAZORPAY_KEY_ID;
  const keySecret = process.env.RAZORPAY_KEY_SECRET;
  if (!keyId) {
    throw new PaymentTenantError('RAZORPAY_KEY_ID is not configured in environment variables');
  }
  if (!keySecret) {
    throw new PaymentTenantError('RAZORPAY_KEY_SECRET is not configured in environment variables');
  }

  return { keyId, keySecret, webhookSecret: process.env.RAZORPAY_WEBHOOK_SECRET ?? '' };
}
