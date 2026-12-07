---
name: go4bite
colors:
  background: '#f8fafc'
  surface: '#ffffff'
  surface-container: '#f8fafc'
  surface-container-high: '#f1f5f9'
  surface-glass: 'rgba(255,255,255,0.7)'
  on-surface: '#0f172a'
  on-surface-variant: '#475569'
  outline: '#cbd5e1'
  outline-variant: '#e2e8f0'
  primary: '#e11d48'
  on-primary: '#ffffff'
  primary-dark: '#be123c'
  primary-light: '#fb7185'
  secondary: '#10b981'
  on-secondary: '#ffffff'
  secondary-dark: '#059669'
  secondary-container: '#ecfdf5'
  tertiary: '#f3c117'
  error: '#e23744'
  on-error: '#ffffff'
  error-container: '#fef2f2'
  on-error-container: '#b91c1c'
  warning: '#f59e0b'
  rider-bg: '#1c1c1c'
  rider-surface: '#252525'
  rider-surface-elevated: '#2c2c2c'
  rider-border: '#363636'
  rider-text: '#ffffff'
  rider-text-muted: '#9c9c9c'
  rider-text-faint: '#696969'
  rider-green: '#3ab757'
  rider-gold: '#e2b93b'
  store-bg: '#f1f1f2'
  store-card: '#ffffff'
  store-ink: '#2b2622'
  store-muted: '#6f6a63'
  store-accent: '#c1440e'
typography:
  display-lg:
    fontFamily: Plus Jakarta Sans
    fontSize: 32px
    fontWeight: '800'
    lineHeight: 38px
    letterSpacing: -0.02em
  headline-md:
    fontFamily: Plus Jakarta Sans
    fontSize: 24px
    fontWeight: '700'
    lineHeight: 32px
    letterSpacing: -0.01em
  title-md:
    fontFamily: Plus Jakarta Sans
    fontSize: 16px
    fontWeight: '700'
    lineHeight: 22px
    letterSpacing: '0'
  body-base:
    fontFamily: Plus Jakarta Sans
    fontSize: 16px
    fontWeight: '500'
    lineHeight: 24px
    letterSpacing: '0'
  body-sm:
    fontFamily: Plus Jakarta Sans
    fontSize: 14px
    fontWeight: '500'
    lineHeight: 20px
    letterSpacing: '0'
  label-caps:
    fontFamily: Fira Code
    fontSize: 10px
    fontWeight: '700'
    lineHeight: 14px
    letterSpacing: 0.08em
  price-mono:
    fontFamily: Fira Code
    fontSize: 14px
    fontWeight: '600'
    lineHeight: 18px
    letterSpacing: 0.02em
rounded:
  sm: 0.25rem
  DEFAULT: 0.5rem
  ctl: 0.75rem
  lg: 1rem
  xl: 1.25rem
  '2xl': 1.5rem
  bento: 2rem
  full: 9999px
spacing:
  unit: 4px
  xs: 4px
  sm: 8px
  md: 16px
  lg: 24px
  xl: 32px
  gutter: 16px
  margin-mobile: 16px
  margin-desktop: 32px
---

# Design System: go4bite

**Template note:** This is the clone-per-restaurant template's default visual
language. Restaurant-specific values (name, copy, coordinates, contact, brand
images) come from `config/restaurant.ts` and `NEXT_PUBLIC_RESTO_*` env vars —
never from this document or from hardcoded UI strings. The palette is the
template default; a clone may override tokens in `src/app/globals.css`.

## 1. Visual Theme & Atmosphere

go4bite is a **bright, high-energy food-delivery surface**. The customer side
sits on a cool near-white canvas (`#f8fafc`) with pure-white cards floating on
whisper-soft layered shadows; the red primary reads as appetite and urgency,
while emerald marks money, success, and "settled". Density is task-first: food
cards, address rows, and money tables are compact, but every tap target is
generous and every section has breathing room.

The operational side (owner/admin and rider) is more utilitarian. Admin uses
the same white glass-card surfaces on a light canvas but packs data into dense
tables with micro uppercase labels. The rider surface is the one deliberate
dark environment — near-black layered greys (`#1c1c1c` → `#2c2c2c`) with white
primary text, emerald for earnings, and a hot red for penalties. Across all
three surfaces the system prefers **micro-labels in mono uppercase** over
decoration: small caps, wide tracking, and clear number alignment do the
hierarchy work, not gradients or heavy chrome.

Motion is restrained: 200–300ms ease-out for hover lift and press feedback,
`translateY(-2px)` on card hover, `scale(0.98)` on button press. Nothing
bounces, nothing floats without purpose.

## 2. Color Palette & Roles

### Primary Foundation

- **Cool Paper Canvas** (`#F8FAFC`) — app background, page gutters.
- **Pure White Surface** (`#FFFFFF`) — cards, sheets, form sections, tables.
- **Slate Mist** (`#F1F5F9`) — muted fills, table zebra, input backgrounds,
  hairline section dividers.
- **Frosted White** (`rgba(255,255,255,0.7)`) — translucent glass surfaces
  where a card sits over imagery or map.
- **Ink Navy** (`#0F172A`) — primary text; also the default `<body>` foreground.
- **Slate Variant** (`#475569`) — secondary text and supporting copy.

### Accent & Interactive

- **Vivid Rose** (`#E11D48`, primary) — primary CTAs, active tabs, selected
  address borders, "Settle" buttons, focus rings, brand accents.
- **Deep Rose** (`#BE123C`, primary-dark) — hover/pressed primary.
- **Soft Rose** (`#FB7185`, primary-light) — tints, secondary emphasis,
  selected-row washes (usually at 4–10% alpha).
- **Fresh Emerald** (`#10B981`, accent) — success, earnings, settled states,
  positive deltas, active toggles.
- **Deep Emerald** (`#059669`) — success text on tinted backgrounds.

### Typography & Text Hierarchy

- **Ink Navy** (`#0F172A`) — headings and primary values.
- **Slate 600** (`#475569`) — supporting copy, table values.
- **Slate 400** (`#94A3B8`) — micro-labels, column headers, captions.
- **Slate 300** (`#CBD5E1`) — disabled metadata only; **never** for readable
  text on white (fails 4.5:1).
- **Rider muted** (`#9C9C9C`) — secondary text on dark rider surfaces.
- **Rider faint** (`#696969`) — tertiary text on dark rider surfaces.

### Functional States

- **Success**: emerald tints — `bg-emerald-50` (`#ECFDF5`) with
  `text-emerald-600` (`#059669`) or `text-emerald-700`.
- **Penalty / Error**: rose-red — `bg-red-50` (`#FEF2F2`) with
  `text-red-700` (`#B91C1C`); rider-facing penalty red is `#E23744`.
- **Warning / Override**: amber — `bg-amber-50` with `text-amber-700`;
  live "Override" action uses solid `amber-500` (`#F59E0B`).
- **Neutral / Cancelled**: `bg-gray-50` with `text-gray-500`.
- **Debt / Owed**: amber text (`text-amber-600`) on normal surface — debt is
  attention, not failure.
- **Rider green**: `#3AB757` — earnings and positive values in the rider app.
- **Rider gold**: `#E2B93B` — partial-payout / attention state.

## 3. Typography Rules

### Hierarchy & Weights

- **Display / page title**: Plus Jakarta Sans, 24–32px, weight 700–800, tight
  letter-spacing (−0.01 to −0.02em), sentence case.
- **Section heading**: Plus Jakarta Sans, 18–20px, weight 700.
- **Card title / rider name**: Plus Jakarta Sans, 14–16px, weight 700–800.
- **Body**: Plus Jakarta Sans, 14–16px, weight 500; line-height ~1.5.
- **Micro-label**: Fira Code, 9–10px, weight 700–900, **uppercase**,
  letter-spacing 0.08em–0.15em, slate-400. Used for form labels, table
  headers, KPI captions, status chips.
- **Money / order IDs**: Fira Code, 12–14px, weight 600; friendly IDs sit in
  a rose-tinted pill (`bg-primary/5 text-primary/60`).
- **Customer surfaces** opt into a 10% smaller type ramp via `.customer-type`;
  admin and rider keep the default scale.
- Weights above 800 are used deliberately for emphasis (extrabold/black);
  avoid ultra-thin weights entirely.

### Spacing Principles

- 4px base unit; typical stack gaps are 8, 12, 16, 24px.
- Micro-labels sit 8px above their field/value.
- Table cells use 12px vertical padding; cards use 16–24px internal padding.
- Uppercase labels always get positive tracking; headings always get
  slightly negative tracking.

## 4. Component Stylings

### Buttons

- **Primary**: solid Vivid Rose, white text, radius 12px (`--radius-ctl`) or
  full pill for compact admin actions, height ~40–44px, weight 600, uppercase
  micro-label on admin actions (`text-[10px] tracking-wide`).
- **Secondary**: white fill, 1px–2px slate-200 border, slate-700 text; hover
  `bg-gray-50`.
- **Success**: emerald-500/green-500 solid or emerald-50 tinted with emerald
  text; used for "Delivered", "Food Ready".
- **Warning / Override**: amber-500 solid with white text — reserved for the
  one live override action.
- **Destructive / Settle**: primary rose pill; confirmation via native
  `confirm()` dialog.
- **Disabled**: reduced opacity (40–50%), no hover change, cursor-not-allowed.
  A disabled action must **not** dominate the live action next to it — keep it
  secondary (white/slate) and keep the live control at full size.
- **Press feedback**: `.btn-press` → `scale(0.98)`; transition 200ms ease-out.

### Cards & Containers

- **glass-card** (owner/admin standard): white background, 20px radius,
  elevation-2 shadow, 24px padding; hover → elevation-3 + `translateY(-2px)`.
- **Customer form section**: white, 32px (`rounded-bento`) radius, 2px
  slate-100 border, medium shadow, 16–24px padding.
- **bento-card** (menu/feature): 2px slate-100 border, medium shadow, 400ms
  cubic-bezier hover that lifts 8px with a large soft shadow.
- **Rider card** (dark): `#252525` surface, 1px `#363636` border, 16–20px
  radius, white text, muted `#9C9C9C` secondary.
- **Tracker sheet**: white, top corners 32px, strong upward shadow
  (`0 -8px 32px rgba(15,23,42,0.12)`), drag handle 48×6px slate-200 pill.

### Navigation

- Customer: sticky/absolute top header with 96px (6rem) content offset via
  `.customer-header-offset`; mobile bottom navigation bar.
- Admin: card-based sections, not a sidebar; horizontal table scroll on
  narrow widths.
- Active state: rose text/background tint; inactive: slate.

### Inputs & Forms

- Fill `bg-gray-50`, 2px slate-100 border, 16px (`rounded-2xl`) radius,
  16px padding, weight 600–700 text.
- Focus: 4px `ring-primary/10` + primary border.
- Labels: uppercase mono micro-label, slate-400, 8px above the field.
- Validation/status: tinted banner (red/amber/emerald 50) with a 200 border
  and an icon; text weight 700.
- Touch targets: rows and buttons ≥44px tall; full row is clickable for radio
  cards, not just the 16px radio.

### Domain-Specific Components

- **Address cards**: 2-column grid on ≥640px, selected card = 2px primary
  border + primary/4% wash + ring; icon tile; radio on the right; distance
  and base fee in the footer separated by a hairline.
- **"Other location" row**: full-width dashed/outlined row below saved
  addresses, map-pin tile, two-line copy, rose "Select on map" chevron.
- **Status pills**: rounded-full, 9–10px uppercase, tinted semantic background
  + matching 200 border (confirmed=red, preparing=yellow, ready=amber,
  out-for-delivery=orange, delivered=green, cancelled=gray).
- **Penalty strip**: 4px left border in rider red on a dark surface; red
  amount, collapsible list.
- **Money table**: 10px uppercase slate-400 headers, right-aligned numbers,
  `text-slate-800` primary names, emerald bonus, amber debt, zebra
  `bg-slate-50/50` on alternate rows, 2px slate-200 top border on totals.
- **Tracking steps**: icon + weight carries state; current step uses filled
  rose icon + bold ink text; completed uses emerald check; pending uses
  slate-500/600 outline — never pale slate-200/300 text.

## 5. Layout Principles

### Grid & Structure

- Mobile-first. Custom `desk` breakpoint at **900px**; Tailwind defaults
  apply elsewhere (sm 640, md 768, lg 1024).
- Customer flows are single-column; saved addresses switch to a 2-column grid
  at ≥640px.
- Admin sections are full-width cards; tables scroll horizontally rather than
  collapsing into cards.
- Rider app is a single column with a 2–3 column KPI row at the top.

### Whitespace Strategy

- 4px base spacing unit.
- Page gutters: 16px mobile, 24–32px desktop.
- Section stacks: 16–24px; card grids: 10–12px.
- Generous internal card padding (16–24px) is preferred over dense borders.

### Alignment & Visual Balance

- Left-aligned text; numbers right-aligned in tables.
- Titles and values align to a consistent left edge per card.
- Icon + label pairs use 8px gaps; badge text is centered in pills.
- Money and order IDs use mono to keep columns visually aligned.

### Responsive Behavior & Touch

- Mobile-first classes; `desk:` for ≥900px only when layout truly changes.
- Full-width primary CTAs on mobile; auto-width on desktop.
- Minimum 44px touch height; rows fully clickable.
- Sticky bottom actions on checkout/tracking must clear safe areas.
- The map is loaded lazily — only when the picker/Detect Location is opened.

### Accessibility Floor

- Body text on white must reach **≥4.5:1**. Slate-200/300 and gray-300 are
  not valid text colors on white.
- Do not flatten hierarchy to pure black; use icon fill, weight, and size.
- Visible focus ring: 2px primary ring with offset; keyboard-operable radio
  cards.
- Status is never conveyed by color alone — pair with icon and/or text.

## 6. Design System Notes for Stitch Generation

### Language to Use

Describe surfaces as "clean white cards on a cool near-white canvas with soft
layered shadows", accents as "vivid rose-red primary and fresh emerald
success", labels as "tiny monospaced uppercase tracking-wide captions". Avoid
gradients, glassmorphism beyond the defined frosted token, neon, or heavy
borders. Rider screens are "matte near-black layered grey with white text,
emerald earnings, and a hot red penalty accent".

### Color References

- Page canvas `#F8FAFC`; card `#FFFFFF`; muted fill `#F1F5F9`.
- Primary `#E11D48`; hover `#BE123C`; light tint `#FB7185`.
- Success/earnings `#10B981`; success text `#059669`.
- Warning/override `#F59E0B`; penalty `#E23744`; debt `#D97706` (amber-600).
- Rider dark: `#1C1C1C` / `#252525` / `#2C2C2C`, border `#363636`, muted
  text `#9C9C9C`.
- Text: ink `#0F172A`, secondary `#475569`, micro-label `#94A3B8`.

### Component Prompts

**Checkout — saved addresses + Other location (mobile, 390×844).**
White checkout card on `#F8FAFC`. Section title "Delivery Address". Two
compact saved-address cards in a single column; the first is selected with a
2px rose border, soft rose wash, check badge, Home icon tile, address line,
distance and emerald base-fee chip. Below them, a full-width outlined "Other
location" row with a map-pin tile, "Drop a pin on the map" subtitle, and a
rose "Select on map" affordance. No map is visible on load. Micro-labels are
monospaced uppercase.

**Map picker (mobile, 390×844).**
Full-bleed map with a centered rose pin and a floating white bottom sheet
(32px top corners). Sheet contains address preview, a "Detect Location"
pill-shaped secondary button kept at 44px height, and a full-width rose
"Confirm location" CTA. Map only appears once this picker is opened.

**Admin payout panel — owed week (desktop, 1440×900).**
White glass-card section on `#F8FAFC` canvas. Title "RIDER PAYOUTS (THIS
WEEK)" in micro uppercase. Dense table with right-aligned numbers; columns
include Orders, Delivery, Pickup, Bonus, Penalty, **Debt**, Balance, **Cash
Paid**, Action. One rider row shows amber debt `₹450`, balance `₹0`, cash paid
`₹0`, and an enabled rose pill "Settle"; another rider shows emerald "Settled"
pill. Totals row separated by a 2px slate border. No negative numbers.

**Rider earnings — owes owner (mobile, 390×844, dark).**
Near-black `#1C1C1C` background; `#252525` cards with `#363636` borders.
Header "Earnings" with a theme toggle. Three KPI tiles. A red-left-bordered
penalty strip. Payout card: large white "Final payable ₹0", rows for Earned,
Penalties (red), Net, Settled, and an explicit red row "**Rider owes owner
₹450**". Bottom chip reads "Rider owes owner ₹450" — never a generic
"Unsettled" that implies money is coming.

**Admin order card — out-for-delivery row (desktop, 1440×900).**
White glass-card with soft shadow. Header row: friendly order ID pill, status
pill "OUT FOR DELIVERY" in orange. Action row at the bottom: "Bill" as a
quiet white/slate secondary button; on a rider order, a solid amber
"Override" button is the live primary action (44px tall, icon + label), and
"Delivered" is a smaller white/slate disabled button — still readable, not
competing. On a non-rider order, "Delivered" is the solid green live action
and "Override" is absent. Accessible names "Override" and "Delivered" are
unchanged.

**Tracking sheet — contrast pass (mobile, 390×844).**
White bottom sheet over a map. Step list with four stages. Completed steps:
filled emerald check icon + ink text. Current step: filled rose icon + bold
ink text + subtle rose tint row. Pending steps: outlined slate-500 icon +
slate-600 text. No slate-200/300 or gray-300 body text. All text ≥4.5:1 on
white; layout and copy otherwise identical.

### Incremental Iteration

Generate one screen at a time, then refine with short edits ("make the debt
column amber and right-aligned", "reduce the disabled Delivered button to a
quiet outline"). Keep the palette locked; do not introduce new hues. For admin
screens, keep density and table alignment; for customer screens, keep card
radius and the 44px touch floor. When a ticket specifies exact copy (for
example "Rider owes owner ₹X"), reproduce that copy verbatim.
