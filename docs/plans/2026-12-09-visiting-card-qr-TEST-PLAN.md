# Visiting card & WhatsApp order QR — manual verification plan

- **Date:** 2026-12-09
- **Ticket:** #70 (`Blocked by: #69`)
- **Status:** Automated unit/component/build checks running in PR; **owner phone scan pending**
- **Goal:** Verify on a physical phone that scanning the downloaded WhatsApp order QR (both standalone and on the downloaded visiting card PNG) opens WhatsApp to the owner's number with the website URL in the prefilled message.
- **Canonical sources:**
  - `src/lib/visitingCard.ts` (`buildVisitingCardData`, `generateQrPngBlob`, `generateQrSvg`)
  - `src/components/admin/VisitingCardPreview.tsx` (`VisitingCardPreview`)
  - `src/components/admin/RestaurantInfoForm.tsx`

## 1. Invariants

- QR payload is `https://wa.me/<country><phone>?text=<encodeURIComponent(message)>`.
- `<country>` defaults to `91` (`NEXT_PUBLIC_RESTO_COUNTRY_CODE`), `<phone>` is the normalized 10-digit profile phone.
- `<message>` is `Hi <name>, I'd like to order from our website: <url>` where `<url>` is `NEXT_PUBLIC_RESTO_APP_URL` (or `window.location.origin` when unset).
- Downloading the card exports a 2× PNG (`2100 × 1200` from `1050 × 600`) with zero external font fetches.
- Downloading the QR exports a standalone PNG (and SVG) encoding the exact same `wa.me` payload.
- No live database write is required for previewing or downloading; saving Settings → Information uses the existing single form Save button.

## 2. Fixture

- **Owner environment:** Admin session on `/admin/settings?tab=info` against the configured clone's profile (`restaurant_profile`).
- **Write risk:** None (read-only preview and client-side PNG/SVG downloads unless the owner chooses to edit and click `Save information`).
- **Cleanup:** None (delete the downloaded PNG/SVG files from the test device after verifying).

## 3. Steps & observations (owner device)

| Step | Action | Expected result | Observation / Pass-Fail |
| --- | --- | --- | --- |
| 1 | Open `/admin/settings?tab=info` and locate **Visiting card preview** inside **Business identity**. | Landscape maroon/gold card shows saved name, `+91 XXXXX XXXXX` phone, visiting card address (or business address fallback), and QR square. | _Pending owner device check_ |
| 2 | Type a temporary change into Business name or Address on visiting card (without clicking Save). | Preview updates immediately as you type; no network save occurs. | _Pending owner device check_ |
| 3 | Click **Download card** and open the downloaded `*-visiting-card.png`. | Valid `2100 × 1200` crisp PNG, no missing text, borders/ornaments intact. | _Pending owner device check_ |
| 4 | Click **Download QR** and open `*-whatsapp-qr.png`. | Valid crisp square QR PNG. | _Pending owner device check_ |
| 5 | Scan both the card PNG QR and standalone QR PNG using a phone camera / WhatsApp scanner. | WhatsApp opens chat with `+<country><phone>` and prefilled text `Hi <name>, I'd like to order from our website: <url>` containing the live site URL. | _Pending owner device check_ |
