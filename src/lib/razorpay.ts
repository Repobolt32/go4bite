import Razorpay from "razorpay";
import { resolveRazorpayCredentials } from "@/lib/razorpayCredentials";

const clients = new Map<string, Razorpay>();

export async function getRazorpayClient(tenantId: string | null): Promise<Razorpay> {
  const { keyId, keySecret } = await resolveRazorpayCredentials(tenantId);
  // resolveRazorpayCredentials guarantees a non-null tenant or it throws.
  const cacheKey = tenantId as string;
  const cached = clients.get(cacheKey);
  if (cached) return cached;
  const client = new Razorpay({ key_id: keyId, key_secret: keySecret });
  clients.set(cacheKey, client);
  return client;
}
