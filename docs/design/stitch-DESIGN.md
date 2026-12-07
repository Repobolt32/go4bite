---
name: Go4bite
colors:
  background: '#F8FAFC'
  on-background: '#0F172A'
  surface: '#FFFFFF'
  surface-container-lowest: '#FFFFFF'
  surface-container-low: '#F8FAFC'
  surface-container: '#F1F5F9'
  on-surface: '#0F172A'
  on-surface-variant: '#475569'
  outline: '#94A3B8'
  outline-variant: '#E2E8F0'
  primary: '#E11D48'
  on-primary: '#FFFFFF'
  primary-container: '#FFE4E6'
  on-primary-container: '#881337'
  secondary: '#10B981'
  on-secondary: '#FFFFFF'
  error: '#DC2626'
  amber: '#F59E0B'
  amber-600: '#D97706'
  emerald-500: '#22C55E'
typography:
  label-caps:
    fontFamily: JetBrains Mono
    fontSize: 10px
    fontWeight: '700'
    lineHeight: 14px
    letterSpacing: 0.08em
  label-button:
    fontFamily: JetBrains Mono
    fontSize: 12px
    fontWeight: '600'
    lineHeight: 16px
    letterSpacing: 0.08em
  price-mono:
    fontFamily: JetBrains Mono
    fontSize: 14px
    fontWeight: '600'
    lineHeight: 18px
    letterSpacing: 0.02em
---

# Go4bite Design System

Restaurant ordering app: customer menu/checkout, owner admin dashboard, rider delivery. Light mode only.

## STRICT TOKENS (generation must follow these exactly)

- Canvas background: `#F8FAFC` — NEVER lavender `#FAF8FF` or any pink/purple-tinted surface.
- Card surface: `#FFFFFF`.
- Border: `#E2E8F0` — NEVER pink `#E5BDBE` or warm brown outlines.
- Primary text: `#0F172A`. Secondary text: `#475569`. Micro-label text: `#94A3B8`.
- on-surface-variant: `#475569` — NEVER warm brown `#5C3F40`.
- Primary accent: `#E11D48` (rose). Success: `#10B981` / live green `#22C55E`. Amber debt/warning: `#D97706` / button `#F59E0B`. Status pill orange: text `#EA580C` on `#FFF7ED` with border `#FFEDD5`.
- Mono label tracking: `0.08em` — NEVER `0.18em`.
- Headline weights: 700–800 Plus Jakarta Sans. Body: 500.
- No decorative gradients. No dark mode.

## Two surface languages

1. **Owner/admin surfaces (glass-card):** white card, `1.25rem` (20px) radius, **no visible border**, soft layered shadow (`0 1px 2px rgb(0 0 0 / 0.04), 0 8px 24px rgb(15 23 42 / 0.06)`). Buttons/controls `0.75rem` (12px) radius. Tables inside glass-cards; zebra rows `#F8FAFC`; totals row `border-t-2` `#E2E8F0` on `#F8FAFC`.
2. **Customer surfaces (bento):** white card, `2rem` (32px) radius, `2px solid #E2E8F0` border, subtle shadow. Address cards `1rem` radius with `2px` border.

Never mix: owner cards do not get 2px borders; customer bento cards do not lose their border.

## Typography usage

- Section headers / table headers: JetBrains Mono uppercase 10px 700 tracking 0.08em, color `#94A3B8`.
- Money amounts: JetBrains Mono 14px 600 tabular.
- Buttons: uppercase JetBrains Mono 12px 600 tracking 0.08em.
- Card titles: Plus Jakarta Sans 700 16–18px.

## Screen briefs

### 1. Admin rider settlements (desktop 1440x900)

Page `max-w-6xl` centered on `#F8FAFC`. H1 "Rider Settlements" (Plus Jakarta 24/700 `#0F172A`), subtitle "Settle this week's payouts and review past settlements." (14px `#475569`). One large white glass-card (20px radius, no border, soft shadow) containing a DENSE desktop table — not mobile cards. Header row mono uppercase 10/700 `#94A3B8`. Columns: Rider | Orders | Delivery | Pickup | Bonus | Penalty | Debt | Balance | Cash Paid | Action. Debt cell `#D97706` when >0. Action = rose pill button "Settle" `#E11D48` white text, or emerald pill "Settled". Zebra `#F8FAFC`. Totals row `border-t-2 #E2E8F0` bg `#F8FAFC`. Below: second glass-card "Settlement History" with past-week rows. No KPI stat row, no charts, no mobile layout.

### 2. Checkout saved addresses (mobile 390x844)

Customer checkout "Delivery" section: white card 32px radius 2px `#E2E8F0` border. Section title "Where should we deliver?" Saved address cards stacked, `1rem` radius `2px` border. Unselected: border `#E2E8F0` bg `#F8FAFC`. Selected: border `#E11D48`, bg `#FFF1F2`, ring `#E11D48`/20, small rose "Selected" badge top-right. Each card: name bold 15px, address 13px `#475569`, phone `#94A3B8`. Below each card a hairline footer with distance e.g. "3.2 km" and emerald chip "₹29 base fee" (`#10B981` on `#ECFDF5`). Below list: full-width button "Detect Location" outlined rose (`border-2 #E11D48/30`, text `#E11D48`, 12px radius). Then solid rose bordered row: title "Other location", subtitle "Choose a new point on the map", right label "Pick on map" — solid `2px #E2E8F0` border, bg `#F8FAFC`, 16px radius, NOT dashed.

### 3. Map picker sheet (mobile 390x844)

Full-bleed map (light grey-beige streets, muted) with a single bottom sheet: white, top corners 24px, drag handle. Sheet title exactly "Choose location" once — do NOT duplicate the heading. Body: rose pin marker centered on map. Sheet rows: detected address line, distance chip, emerald "₹29 base fee" chip, then solid rose button "Deliver here" (`#E11D48`, white, 12px radius, 48px height). No stray blue fragments, no second title, no duplicate "Choose Location" text.

### 4. Admin order card (desktop 1440x900, two states as separate screens)

Single order card in glass-card style (20px radius, no border, soft shadow) on `#F8FAFC`. Top: friendly ID pill rose (`#E11D48` on `#FFF1F2`, mono 12 bold) e.g. "GB-1042", time, status pill. Status pill colors: Pending `#F8FAFC`/`#475569`; Confirmed rose; Cooking amber; Out for delivery ORANGE (`bg #FFF7ED`, text `#EA580C`, border `#FFEDD5`); Delivered green `#22C55E`. Customer block, items list (mono prices), totals. Action row: "Bill" secondary white button with `#E2E8F0` border; "Override" button AMBER `#F59E0B` white text uppercase mono 10/600 — never rose; state A "Mark Delivered" = disabled white/`#94A3B8`/`#E2E8F0` border with rider chip; state B "Mark Delivered" = solid green `#22C55E` white text when no rider. Rider mini-card when assigned.

### 5. Order tracking sheet (mobile 390x844)

Bottom sheet: white, top radius 2rem, top border `#E2E8F0`, shadow `0 -8px 32px rgba(15,23,42,0.12)`. Vertical 5-step tracker, labels EXACTLY: Confirmed | Cooking | Ready | On the Way | Delivered. Current step: icon filled `#E11D48`, label `#E11D48` weight 900. Completed: icon filled `#E11D48`, label `#0F172A` weight 900. Pending: icon outline `#94A3B8`, label `#64748B` weight 500 (slate-500, NOT pale slate-200/300, NOT warm taupe). Connector line `#E2E8F0`, completed segment `#E11D48`. Map fragment above sheet. Exactly five steps — never four.
