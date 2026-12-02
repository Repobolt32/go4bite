# WhatsApp Confirmation & Signed Tracking Link Setup Guide

**Phase 3 — Operational Manual & Integration Guide**

This guide covers Meta WhatsApp Cloud API setup, template approval, environment configuration, daily cron operations, and dark-launch verification.

---

## 1. Overview

Phase 3 introduces automated, out-of-band WhatsApp order confirmations and cross-device tracking:
- **Zero Checkout Coupling:** Order creation and payment confirmation insert rows into `public.whatsapp_outbox` via database triggers. Network or Meta API failures can **never** fail or delay customer checkout.
- **Explicit Consent:** A non-mandatory opt-in checkbox at checkout records timestamped consent (`whatsapp_opt_in = true`, `whatsapp_opt_in_at = now()`). Unconsenting orders produce no outbox rows.
- **Read-Only Capability Links:** Customers receive a 30-day cryptographically signed tracking link (`/t/{jwt}`). The link opens in any browser context without requiring a customer session or cookies, revealing live order progress and delivery codes while disallowing mutations (cancel, help, ratings).
- **Dark Shipping:** The code ships safely with `WHATSAPP_ENABLED=false` until Meta template approval is finalized.

---

## 2. Meta Cloud API Configuration

### Step 2.1: Create Meta App & Phone Number ID
1. Log in to [Meta for Developers](https://developers.facebook.com/).
2. Create an App with type **Business** and select **WhatsApp**.
3. Under **WhatsApp → API Setup**, note:
   - **Phone Number ID** (e.g. `104857692837465`)
   - **WhatsApp Business Account ID (WABA ID)**
4. In **Business Settings → System Users**, create a System User with Admin access:
   - Generate a **Permanent System User Access Token** with permissions:
     - `whatsapp_business_messaging`
     - `whatsapp_business_management`
   - Store this token securely as `WHATSAPP_ACCESS_TOKEN`. **Never log or share this token.**

### Step 2.2: Register the Approved WhatsApp Template
In **WhatsApp Manager → Message Templates**, create a **Utility** template with the following specifications:

- **Template Name:** `order_confirmation` (or your chosen identifier matching `WHATSAPP_TEMPLATE_NAME`)
- **Category:** Utility
- **Language:** English (`en` or matching `WHATSAPP_TEMPLATE_LANG`)
- **Body Text (Exact Contract):**
  ```text
  Hi {{1}}, your order {{2}} is confirmed. Items: {{3}}. Total: {{4}}. Track live here: {{5}}. Thank you!
  ```
- **Positional Body Parameters:**
  - `{{1}}`: Customer first name (fallback: `there`)
  - `{{2}}`: Order reference (`friendly_id`, e.g. `F-102`, fallback: last 6 alphanumeric characters of UUID)
  - `{{3}}`: Item summary (`Item x Qty`, joined by commas, capped at 200 chars)
  - `{{4}}`: Total formatted in INR (e.g. `₹450`)
  - `{{5}}`: Absolute signed tracking link (e.g. `https://your-domain.com/t/...`)

### Sample Values for Meta Review
When Meta prompts for sample variable values during template creation, provide:
- `{{1}}`: `Rahul`
- `{{2}}`: `F-101`
- `{{3}}`: `Veg Burger x 2, French Fries x 1`
- `{{4}}`: `₹340`
- `{{5}}`: `https://example.com/t/sample-tracking-token`

> [!IMPORTANT]
> - **Webhooks are NOT required:** This integration performs outbound one-way notifications only (order confirmations via Cloud API). You do **not** need to configure webhook endpoints, verify tokens, or subscribe to message events in Meta App dashboard.
> - **Ending with Static Text:** The template body ends with static text (`Thank you!`). This prevents common Meta template review rejections caused by ending variable parameters.

---

## 3. Environment Variables Reference

Add the following variables to your deployment environment (e.g. Vercel Project Settings):

| Variable | Required | Default | Description |
|---|---|---|---|
| `WHATSAPP_ENABLED` | Yes | `false` | Set to `true` once your Meta template is approved. |
| `WHATSAPP_PHONE_NUMBER_ID` | When enabled | — | Meta Cloud API Phone Number ID. |
| `WHATSAPP_ACCESS_TOKEN` | When enabled | — | Meta System-User permanent bearer token. |
| `WHATSAPP_TEMPLATE_NAME` | When enabled | `order_confirmation` | Name of the approved utility template. |
| `WHATSAPP_TEMPLATE_LANG` | When enabled | `en` | Language code of the approved template. |
| `WHATSAPP_GRAPH_VERSION` | No | `v23.0` | Meta Graph API version. |
| `WHATSAPP_API_BASE_URL` | No | `https://graph.facebook.com` | Base URL for Graph API calls. |
| `NEXT_PUBLIC_RESTO_APP_URL` | Yes | `NEXT_PUBLIC_ALLOWED_ORIGINS` | Absolute public domain for generating `/t/{token}` links. |
| `NEXT_PUBLIC_RESTO_COUNTRY_CODE`| No | `+91` | Default country code for phone normalization. |
| `JWT_TRACKING_SECRET` | No | HKDF-derived | Dedicated secret for tracking JWTs. Rotating invalidates issued tracking links. |

---

## 4. Scheduling & Cron Delivery

Confirmation messages are processed through two complimentary layers:
1. **Immediate Non-blocking Kick:** When an order is created (COD) or marked paid (online), a server-side `after()` hook triggers a 1-message worker sweep immediately following the HTTP response.
2. **Cron Safety Net:** A scheduled route `/api/cron/whatsapp-outbox` runs periodically:
   - On **Vercel Hobby**: Configured in `vercel.json` at `0 4 * * *` (daily safety sweep).
   - On **Vercel Pro**: Can be tuned to `*/2 * * * *` (every 2 minutes) if faster retries of transient failures are required.
   - Protected by `CRON_SECRET` authorization header and heartbeats recorded to `public.cron_heartbeats`.

---

## 5. Testing & Verification

### Dry-Run Local Test (Dark Shipping Verification)
1. Verify `WHATSAPP_ENABLED=false` in `.env`.
2. Place a COD order with the opt-in checkbox checked.
3. Check the database:
   ```sql
   SELECT id, order_id, status, attempts FROM public.whatsapp_outbox;
   ```
   Confirm row status is `pending`.
4. Trigger the cron route locally:
   ```bash
   curl -H "Authorization: Bearer <CRON_SECRET>" http://localhost:3000/api/cron/whatsapp-outbox
   ```
   Output: `{"skipped":"not_configured"}`. The outbox row remains safely queued and untouched.

### Live Production Verification
1. Set `WHATSAPP_ENABLED=true` and provide valid Meta credentials.
2. Place a test order using your own phone number.
3. Observe WhatsApp delivery within seconds via the post-response kick.
4. Tap the tracking link on another device or private window to verify cross-device tracking.

---

## 6. Verified Order Recovery (Authentication OTP Template)

When a customer visits `/track` on a new device or without an active order cookie, they can recover their recent orders by verifying a one-time code delivered via a Meta WhatsApp **Authentication** template.

### Step 6.1: Register the Authentication Template in WhatsApp Manager
In **WhatsApp Manager → Message Templates**, create a new template with the following settings:
- **Category:** **Authentication**
- **Language:** English (`en`, or matching `WHATSAPP_OTP_TEMPLATE_LANG`)
- **Code Parameter:** `{{1}}` (Meta-fixed body `<CODE> is your verification code.`; custom body text or tracking links are not permitted in Authentication templates)
- **Expiry Warning:** `5 minutes` (matches `RECOVERY_OTP_TTL_SECONDS=300`)
- **Security Disclaimer:** Optional Meta security disclaimer enabled
- **Button:** **Copy code** (works across Android and iOS; the send payload passes the code in both the body parameter and the `url` button component at index `0`)

### Step 6.2: Environment Variables
Order recovery reuses the existing Meta Cloud API transport configuration:
- `WHATSAPP_PHONE_NUMBER_ID`
- `WHATSAPP_ACCESS_TOKEN`
- `WHATSAPP_GRAPH_VERSION` (default `v23.0`)
- `WHATSAPP_API_BASE_URL` (default `https://graph.facebook.com`)

Add these server-only variables to your deployment environment:

| Variable | Required | Default | Description |
|---|---|---|---|
| `RECOVERY_OTP_ENABLED` | Yes | `false` | Keep `false` until the Meta Authentication template is approved and staging verification passes. |
| `RECOVERY_OTP_SECRET` | When enabled | — | 32+ random bytes (`openssl rand -hex 32`), unique per deployment. Never reuse `JWT_SECRET` or `PICKUP_OTP_SECRET`. |
| `WHATSAPP_OTP_TEMPLATE_NAME` | When enabled | — | Name of the approved Meta Authentication template. Fails closed if unset. |
| `WHATSAPP_OTP_TEMPLATE_LANG` | No | `en` | Language code of the approved Authentication template. |
| `RECOVERY_OTP_TTL_SECONDS` | No | `300` | OTP validity window in seconds (5 minutes). |
| `RECOVERY_OTP_MAX_ATTEMPTS` | No | `3` | Maximum incorrect verification attempts per issued code. |
| `RECOVERY_OTP_RESEND_COOLDOWN_SECONDS` | No | `60` | Minimum cooldown in seconds between OTP send requests per phone. |
| `RECOVERY_SESSION_TTL_SECONDS` | No | `1800` | Verified recovery session lifetime in seconds (30 minutes). |
| `RECOVERY_PHONE_COUNTRY_CODE` | No | `91` | Default numeric country dialing code used to normalize 10-digit phone numbers to E.164. |

> [!NOTE]
> **Per-Message Billing & Delivery Coverage:** Meta bills Authentication templates **per delivered message** (India is a separately priced market). Recipient numbers must have an active WhatsApp account — delivery to numbers without WhatsApp fails closed with no alternate channel fallback.
