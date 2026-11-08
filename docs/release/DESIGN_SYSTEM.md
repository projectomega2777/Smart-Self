# KiranaAssist Design System & UI Specifications
## Document ID: `DESIGN_SYSTEM.md`
**Author:** Lead UI/UX Engineer & Frontend Architect  
**Version:** 2.0.0-production  
**Status:** Approved Specification  

---

## 1. Visual Direction & Brand Identity

KiranaAssist is engineered for Indian Kirana store operators and retail enterprise owners. The aesthetic is **clean, confident, and utilitarian**—reminiscent of professional retail-finance platforms like Zerodha, Khatabook, and modern POS dashboards, rather than consumer social media or flashy landing pages.

### Core Visual Principles
1. **High Contrast First:** Built for visibility under direct sunlight in Indian market storefronts and dim backroom storage.
2. **Intentional Color Assignment:** Colors signify operational status only—never used as arbitrary decoration.
   - 🟢 **Forest Green:** Active, In-Stock, Safe Expiry, Healthy Sync, Profit.
   - 🟡 **Warm Amber:** Warning, Expiring in 7–15 days, Low Stock, Offline Mode.
   - 🔴 **Crimson Red:** Critical Action Required, Expiring in <7 days, Expired, Out of Stock, Mutation Failure.
   - ⚪/⚫ **Neutral Slates:** General structure, cards, backgrounds, secondary text.
3. **Ergonomic Touch Targets:** Minimum $48 \times 48\text{ dp}$ touch targets for all interactive controls, buttons, and steppers to prevent accidental inputs on budget smartphones.
4. **Zero Gimmicks:** Elimination of excessive gradients, blurry glassmorphism, animated confetti, and emoji navigation icons.

---

## 2. Design Tokens

### 2.1 Color Palette
| Token Name | Light Mode Value | Dark Mode Value | Usage / Semantic Meaning |
| :--- | :--- | :--- | :--- |
| **`primary`** | `#14532d` (Green 900) | `#22c55e` (Green 500) | Primary branding, key CTAs, selected states |
| **`primary-hover`** | `#166534` (Green 800) | `#16a34a` (Green 600) | Button hover & active states |
| **`background`** | `#f8fafc` (Slate 50) | `#0b1120` (Slate 950 deep) | Main viewport background |
| **`surface`** | `#ffffff` (White) | `#1e293b` (Slate 800) | Card containers, modal bodies, navigation bar |
| **`surface-subtle`**| `#f1f5f9` (Slate 100) | `#0f172a` (Slate 900) | Input backgrounds, disabled chips, table headers |
| **`border`** | `#e2e8f0` (Slate 200) | `#334155` (Slate 700) | Component borders, divider lines |
| **`border-strong`**| `#cbd5e1` (Slate 300) | `#475569` (Slate 600) | Form input borders, active outlines |
| **`text-primary`** | `#0f172a` (Slate 900) | `#f8fafc` (Slate 50) | Headings, item titles, prices, critical values |
| **`text-secondary`**| `#475569` (Slate 600)| `#94a3b8` (Slate 400) | Subtitles, helper text, units, dates |
| **`text-muted`** | `#94a3b8` (Slate 400) | `#64748b` (Slate 500) | Placeholders, inactive navigation icons |
| **`status-ok`** | `#15803d` (Green 700) | `#4ade80` (Green 400) | Expiry >15 days, fully synced, in-stock |
| **`status-warning`**| `#b45309` (Amber 700)| `#fbbf24` (Amber 400) | Expiry 7–15 days, stock $\le$ threshold |
| **`status-critical`**| `#b91c1c` (Red 700) | `#f87171` (Red 400) | Expiry <7 days, out of stock, sync error |

### 2.2 Typography Scale
- **Display / Metric:** $24\text{px} - 28\text{px}$, Bold / Black (`text-2xl` / `text-3xl`), tracking tight.
- **Heading 1:** $18\text{px} - 20\text{px}$, Bold (`text-lg` / `text-xl`), leading tight.
- **Heading 2:** $15\text{px} - 16\text{px}$, Semi-bold (`text-base`), leading normal.
- **Body:** $13\text{px} - 14\text{px}$, Regular / Medium (`text-sm`), leading normal.
- **Caption / Meta:** $11\text{px} - 12\text{px}$, Medium (`text-xs`), uppercase tracking wider for badges.
- **Micro:** $10\text{px}$, Semi-bold (`text-[10px]`) for timestamps and secondary pills.

### 2.3 Spacing & Radii
- **Border Radius:**
  - `rounded-lg` ($8\text{px}$): Stepper buttons, chips, tags.
  - `rounded-xl` ($12\text{px}$): Inputs, primary action buttons, dialogs.
  - `rounded-2xl` ($16\text{px}$): Cards, urgent banners, bottom navigation dock.
  - `rounded-full`: Notification badges, status pills.
- **Touch Target Rule:** Every clickable button, tab, stepper, and list item has `min-height: 48px` or `min-width: 48px`.

---

## 3. Component Specifications

### 3.1 Button Primitive (`src/components/ui/Button.tsx`)
- Variants:
  - `primary`: Forest green fill, white text, subtle shadow.
  - `secondary`: Slate fill, high-contrast text.
  - `outline`: 2px border, transparent background, active scale feedback.
  - `danger`: Crimson red fill or border for destructive actions.
  - `ghost`: Transparent with hover highlight.
- Built-in `loading` spinner state with `disabled` prop to prevent double submissions.
- Integrated haptic feedback trigger on touch down.

### 3.2 Input Primitive (`src/components/ui/Input.tsx`)
- High-contrast border (`border-slate-300 dark:border-slate-700`, focusing to `border-emerald-600`).
- Minimum height of $48\text{px}$ with clear label and optional helper/error message.
- Full keyboard accommodation on Android.

### 3.3 Card Primitive (`src/components/ui/Card.tsx`)
- Solid surface (`bg-white dark:bg-slate-900`), single crisp border, no harsh drop shadows.
- Composable sub-components: `CardHeader`, `CardTitle`, `CardContent`, `CardFooter`.

### 3.4 Badge Primitive (`src/components/ui/Badge.tsx`)
- Semantic variants: `ok`, `warning`, `critical`, `neutral`.
- WCAG AA compliant contrast ratios in both light and dark themes.
