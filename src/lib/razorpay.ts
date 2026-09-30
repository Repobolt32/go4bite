import Razorpay from "razorpay";
import { resolveRazorpayCredentials } from "@/lib/razorpayCredentials";

if (!process.env.RAZORPAY_KEY_ID) {
  throw new Error("RAZORPAY_KEY_ID is not defined in environment variables");
}

if (!process.env.RAZORPAY_KEY_SECRET) {
  throw new Error("RAZORPAY_KEY_SECRET is not defined in environment variables");
}

export const razorpay = new Razorpay({
  key_id: process.env.RAZORPAY_KEY_ID,
  key_secret: process.env.RAZORPAY_KEY_SECRET,
});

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
