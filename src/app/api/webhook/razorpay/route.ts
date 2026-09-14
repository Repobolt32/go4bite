import { NextRequest, NextResponse } from "next/server";
import Razorpay from "razorpay";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { rateLimit } from "@/lib/rateLimit";
import { getClientIp } from "@/lib/clientIp";

export async function POST(req: NextRequest) {
  try {
    // Rate limit by trusted IP (BUG-008: shared helper, forged-header immune)
    const ip = getClientIp(req.headers);
    const maxLimit = ip === 'untrusted' ? 120 : 30;
    const limitResult = rateLimit(`webhook_razorpay_${ip}`, maxLimit);
    if (!limitResult.allowed) {
      console.warn(`[Webhook] Rate limit exceeded for IP: ${ip}`);
      return NextResponse.json({ error: "Too many requests" }, { status: 429 });
    }

    const body = await req.text();
    const signature = req.headers.get("x-razorpay-signature");
    const webhookSecret = process.env.RAZORPAY_WEBHOOK_SECRET;

    if (!webhookSecret) {
      console.error("[Webhook] RAZORPAY_WEBHOOK_SECRET is not configured");
      return NextResponse.json({ error: "Webhook secret not configured" }, { status: 500 });
    }

    if (!signature) {
      return NextResponse.json({ error: "Missing x-razorpay-signature header" }, { status: 400 });
    }

    // 1. Verify signature using SDK utility (Context7: validateWebhookSignature is the correct method)
    const isValid = Razorpay.validateWebhookSignature(body, signature, webhookSecret);
    if (!isValid) {
      console.warn("[Webhook] Invalid signature detected");
      return NextResponse.json({ error: "Invalid signature" }, { status: 400 });
    }

    let event: RazorpayWebhookEvent;
    try {
      event = JSON.parse(body) as RazorpayWebhookEvent;
    } catch {
      console.error("[Webhook] Malformed JSON payload");
      return NextResponse.json({ error: "Malformed JSON" }, { status: 400 });
    }
    console.log(`[Webhook] Received event: ${event.event}`);

    // 2. Route to the correct event handler
    switch (event.event) {
      case "payment.captured": {
        // Context7: payment.captured fires when payment is captured (auto or manual)
        const razorpay_order_id = event.payload.payment?.entity?.order_id;
        const razorpay_payment_id = event.payload.payment?.entity?.id;

        if (!razorpay_order_id || !razorpay_payment_id) {
          console.error("[Webhook] payment.captured: missing order_id or payment_id");
          return NextResponse.json({ error: "Invalid payload" }, { status: 400 });
        }

        const handlerStatus = await handlePaymentCaptured(razorpay_order_id, razorpay_payment_id);
        if (handlerStatus !== 200) {
          return NextResponse.json({ error: "Webhook processing failed" }, { status: handlerStatus });
        }
        break;
      }

      case "payment.failed": {
        // Context7: payment.failed fires when a payment attempt fails
        const razorpay_order_id = event.payload.payment?.entity?.order_id;
        const razorpay_payment_id = event.payload.payment?.entity?.id;
        const error_description = event.payload.payment?.entity?.error_description ?? "Payment failed";

        if (!razorpay_order_id) {
          console.error("[Webhook] payment.failed: missing order_id");
          return NextResponse.json({ error: "Invalid payload" }, { status: 400 });
        }

        const handlerStatus = await handlePaymentFailed(razorpay_order_id, razorpay_payment_id, error_description);
        if (handlerStatus !== 200) {
          return NextResponse.json({ error: "Webhook processing failed" }, { status: handlerStatus });
        }
        break;
      }

      default:
        console.log(`[Webhook] Unhandled event type: ${event.event} — acknowledged.`);
    }

    return NextResponse.json({ received: true });
  } catch (err) {
    console.error("[Webhook] Internal error:", err);
    return NextResponse.json({ error: "Internal Server Error" }, { status: 500 });
  }
}

// --- Handlers ---

/** Returns HTTP status the webhook should respond with (200 = ack, 5xx = Razorpay should retry). */
async function handlePaymentCaptured(razorpay_order_id: string, razorpay_payment_id: string): Promise<number> {
  const { data: order, error } = await supabaseAdmin
    .from("orders")
    .select("id, payment_status, order_status, cancelled_by")
    .eq("razorpay_order_id", razorpay_order_id)
    .single();

  if (error || !order) {
    console.error(`[Webhook] payment.captured: Order not found for razorpay_order_id=${razorpay_order_id}`);
    return 500;
  }

  if (order.payment_status === "paid") {
    console.log(`[Webhook] payment.captured: Order ${order.id} already marked paid — skipping (idempotent).`);
    return 200;
  }

  // Refund already in motion or completed (e.g. owner cancelled + refunded before capture landed)
  if (order.payment_status === "refund_processing" || order.payment_status === "refunded") {
    console.log(`[Webhook] payment.captured: Order ${order.id} refund already ${order.payment_status} — skipping (idempotent).`);
    return 200;
  }

  if (order.order_status === "cancelled") {
    // Auto-cancel race: cron cancelled the order before the payment landed.
    // Revive it as confirmed so the customer keeps their food; if revival is
    // refused (e.g. owner already processed a refund), flag for manual refund.
    if (order.cancelled_by === "auto") {
      const { data: revived, error: reviveError } = await supabaseAdmin
        .from("orders")
        .update({
          payment_status: "paid",
          order_status: "confirmed",
          razorpay_payment_id,
          cancelled_by: null,
          cancel_reason: null,
        })
        .eq("id", order.id)
        .eq("cancelled_by", "auto")
        .in("payment_status", ["failed", "pending", "requires_refund"])
        .select()
        .single();

      if (reviveError) {
        console.error(`[Webhook] payment.captured: Revive failed for auto-cancelled order ${order.id}:`, reviveError);
      }

      if (revived) {
        console.log(`[Webhook] payment.captured: Order ${order.id} was auto-cancelled before payment landed — revived as confirmed.`);
        return 200;
      }
    }

    // Money captured for a cancelled order we cannot revive — flag for refund.
    // This covers owner-cancelled orders too (customer paid after cancellation).
    const { error: refundError, count: refundCount } = await supabaseAdmin
      .from("orders")
      .update({ payment_status: "requires_refund", razorpay_payment_id }, { count: "exact" })
      .eq("id", order.id)
      .in("payment_status", ["failed", "pending", "requires_refund"]);

    if (refundError) {
      console.error(`[Webhook] payment.captured: Failed to flag requires_refund for order ${order.id}:`, refundError);
      return 500;
    }

    if (refundCount === 0) {
      console.error(`[Webhook] payment.captured: requires_refund flag matched 0 rows for order ${order.id} (payment_status=${order.payment_status})`);
      return 500;
    }

    console.log(`[Webhook] payment.captured: Payment captured for cancelled order ${order.id} — flagged requires_refund.`);
    return 200;
  }

  const { error: updateError, count: updateCount } = await supabaseAdmin
    .from("orders")
    .update(
      {
        payment_status: "paid",
        order_status: "confirmed",
        razorpay_payment_id,
      },
      { count: "exact" }
    )
    .eq("id", order.id)
    .in("payment_status", ["pending", "failed"])
    .neq("order_status", "cancelled");

  if (updateError) {
    console.error(`[Webhook] payment.captured: Failed to update order ${order.id}:`, updateError);
    return 500;
  }

  if (updateCount === 0) {
    console.error(`[Webhook] payment.captured: Update matched 0 rows for order ${order.id} (payment_status=${order.payment_status}, order_status=${order.order_status})`);
    return 500;
  }

  console.log(`[Webhook] payment.captured: Order ${order.id} marked as paid.`);
  return 200;
}

async function handlePaymentFailed(
  razorpay_order_id: string,
  razorpay_payment_id: string | undefined,
  error_description: string
): Promise<number> {
  const { data: order, error } = await supabaseAdmin
    .from("orders")
    .select("id, payment_status")
    .eq("razorpay_order_id", razorpay_order_id)
    .single();

  if (error || !order) {
    console.error(`[Webhook] payment.failed: Order not found for razorpay_order_id=${razorpay_order_id}`);
    return 500;
  }

  // Only mark failed if not already paid (idempotent — don't overwrite a successful payment)
  if (order.payment_status === "paid") {
    console.log(`[Webhook] payment.failed: Order ${order.id} already paid — ignoring failure event.`);
    return 200;
  }

  const { error: updateError, count: updateCount } = await supabaseAdmin
    .from("orders")
    .update(
      {
        payment_status: "failed",
        order_status: "created",
        ...(razorpay_payment_id && { razorpay_payment_id }),
      },
      { count: "exact" }
    )
    .eq("id", order.id)
    .in("payment_status", ["pending", "failed"])
    .neq("order_status", "cancelled");

  if (updateError) {
    console.error(`[Webhook] payment.failed: Failed to update order ${order.id}:`, updateError);
    return 500;
  }

  if (updateCount === 0) {
    console.error(`[Webhook] payment.failed: Update matched 0 rows for order ${order.id} (payment_status=${order.payment_status})`);
    return 500;
  }

  console.log(`[Webhook] payment.failed: Order ${order.id} marked as failed. Reason: ${error_description}`);
  return 200;
}

// --- Types for Razorpay Webhook Event ---

interface RazorpayWebhookEvent {
  entity: string;
  account_id: string;
  event: "payment.captured" | "payment.failed" | "payment.authorized" | string;
  contains: string[];
  payload: {
    payment?: {
      entity: {
        id: string;
        order_id: string;
        status: string;
        amount: number;
        currency: string;
        error_description?: string;
        error_code?: string;
      };
    };
    order?: {
      entity: {
        id: string;
        status: string;
      };
    };
  };
  created_at: number;
}
