# KiranaAssist — Typography Audit & Remediation Plan

**Audit date:** 2026-11-17  
**Scope:** Entire KiranaAssist web application  
**Font system:** Inter (already declared in Tailwind config & globals.css)  
**Brand color:** Forest green (`emerald` palette: `#052e16`, `#14532d`, `#166534`, `#16a34a`)  

---

## 1. Existing Framework

### 1.1 Tailwind Configuration (`tailwind.config.ts`)
- `fontFamily.sans`: `['Inter', 'ui-sans-serif', 'system-ui', '-apple-system', 'BlinkMacSystemFont', 'Segoe UI', 'sans-serif']`
- `fontFamily.display`: `['Inter', 'serif']`
- Custom line heights:
  - `display: '1.15'`, `pageTitle: '1.2'`, `sectionTitle: '1.25'`, `cardTitle: '1.3'`
  - `body: '1.55'`, `nav: '1.4'`, `button: '1.4'`, `label: '1.35'`, `caption: '1.45'`, `kpiValue: '1.15'`
- Colors extended with `kirana`, `saffron`, `whatsapp` palettes (forest green is `emerald`)

### 1.2 Global CSS (`src/app/globals.css`)
- `:root` CSS vars for RGB foreground/background and font-sans: `Inter`
- `font-feature-settings: "cv02", "cv03", "cv04", "cv11"` (OpenType features)
- `user-select: none` on body, `text` on inputs
- Custom scrollbars with emerald thumb (`rgba(148, 163, 184, 0.4)`)
- `.touch-target` class: `min-height: 48px; min-width: 48px`

### 1.3 Core Brand Colors (from Tailwind `emerald` palette)
| Key | Hex | Usage |
|-----|-----|-------|
| `emerald-900` | `#052e16` | Deep forest green (primary dark) |
| `emerald-800` | `#14532d` | Navigation/section dark |
| `emerald-700` | `#166534` | Primary interactive/buttons |
| `emerald-600` | `#16a34a` | Success states, hover |
| `emerald-50` | `#f0fdf4` | Light background accents |
| `emerald-100` | `#dcfce7` | |
| `emerald-400` | `#4ade80` | |
| `emerald-500` | `#16a34a` | |

Secondary: saffron/orange (`#f97316`, `#ea580c`, `#c2410c`) for warnings/risks.

### 1.4 Font Weights in Use
- `font-black` (900) — KPI valuations, emphasis
- `font-semibold` (600) — buttons, section headers
- `font-medium` (500) — default interactive
- `font-bold` (700) — KPI margin labels
- `font-mono` (tabular nums) — currency display

---

## 2. Typography Inconsistencies Found

| # | Issue | Locations (sample) | Severity |
|---|-------|-------------------|----------|
| I-1 | **Inconsistent heading hierarchy** | `ExecutiveMetricsRow.tsx:91` uses `text-2xl font-black` for values; other pages use `text-xl`, `text-lg`, `text-base` haphazardly | Medium |
| I-2 | **Body text line height varies** | `body: '1.55'` in config but actual UI uses `text-sm`, `text-base`, `text-lg` with no consistent `leading-*` | Medium |
| I-3 | **Button font sizes not scalable** | `Button.tsx:55-58`: `sm: text-[13px]`, `md: text-[14px]`, `lg: text-[15px]` — hardcoded, no `font-medium` consistency; all use `font-semibold` | Low |
| I-4 | **Navigation text weight/spacing** | `Sidebar.tsx:60`: `isOwner = !user || user.role === 'owner' || user.role === 'manager'`; nav labels use Tailwind `text-sm font-medium` (inherited) but no explicit line height | Low |
| I-5 | **KPI/currency display mismatch** | `ExecutiveMetricsRow.tsx:91-94`: `text-2xl font-black text-[#1E293B] dark:text-white tabular-nums font-mono` with `text-xs text-emerald-700 font-bold` for margin — mix of `font-black` and `font-bold` and `font-medium` | Low |
| I-6 | **Badge sizes inconsistent** | `Badge.tsx:29-31`: `sm: text-[10px] px-2 py-0.5 rounded-md font-bold`; `md: text-xs px-2.5 py-1 rounded-full font-black` — `font-bold` vs `font-black` inconsistency | Low |
| I-7 | **Card/section titles** | Various pages use `text-sm font-semibold text-[#64748B] dark:text-slate-400 uppercase tracking-wider` (ExecutiveMetricsRow:82) or similar patterns without a shared scale | Low |
| I-8 | **Missing responsive typography** | No `sm:`/`lg:` line height or font size upgrades for larger screens in most components | Low |
| I-9 | **Mixed `font-black` vs `font-medium` vs `font-semibold`** | KPI values use `font-black`; buttons use `font-semibold`; badges mix `font-bold` and `font-black`; creates visual incoherence | Medium |
| I-10 | **No explicit type scale** | The Tailwind config defines line heights but no corresponding `text-` sizes that reference a coherent scale; designers guess sizes case-by-case | Medium |

---

## 3. Recommended Unified Typography System

### 3.1 Type Scale (Inter, preserved forest-green brand)

| Token | CSS (Tailwind) | Font Size | Line Height | Weight | Usage |
|-------|---------------|-----------|-------------|--------|-------|
| `type.display-xl` | `text-4xl` | ~30px | 1.15 | `font-black` | Hero headers (not currently used; reserve) |
| `type.display-lg` | `text-3xl` | ~24px | 1.2 | `font-black` | Page section headers |
| `type.display-md` | `text-2xl` | ~18px | 1.25 | `font-black` | Section titles, KPI labels |
| `type.display-sm` | `text-xl` | ~16px | 1.3 | `font-semibold` | Major subsection headers |
| `type.heading` | `text-lg` | ~14px | 1.35 | `font-semibold` | Card titles, meta labels |
| `type.body` | `text-base` | ~14px | 1.55 | `font-medium` | Paragraph body text |
| `type.caption` | `text-sm` | ~12px | 1.4 | `font-medium` | Secondary text, captions |
| `type.caption-sm` | `text-xs` | ~11px | 1.35 | `font-medium` | Minor metadata, timestamps |
| `type.kpi` | `text-lg font-black` | ~16px | 1.15 | `font-black` | Key metric values |
| `type.kpi-label` | `text-xs font-semibold text-emerald-700` | ~11px | 1.35 | `font-semibold` | KPI delta/labels |
| `type.nav` | `text-sm font-medium leading-nav` | ~13px | 1.4 | `font-medium` | Navigation items |
| `type.button` | `text-[14px] font-semibold` | ~14px | 1.4 | `font-semibold` | Buttons (consolidated from hardcoded sizes) |
| `type.mono` | `font-mono tabular-nums` | size-variant | — | `font-mono` | Currency/tabular display |

### 3.2 CSS Variables (extend `globals.css`)

```css
:root {
  --font-display-xl: 'Inter', var(--font-sans);
  --font-display-lg: 'Inter', var(--font-sans);
  --font-display-md: 'Inter', var(--font-sans);
  --font-display-sm: 'Inter', var(--font-sans);
  --font-heading: 'Inter', var(--font-sans);
  --font-body: 'Inter', var(--font-sans);
  --font-caption: 'Inter', var(--font-sans);
  --font-kpi: 'Inter', var(--font-sans);
  --font-nav: 'Inter', var(--font-sans);
  --font-button: 'Inter', var(--font-sans);
}
```

### 3.3 Color Palette (preserve forest green)
- **Primary:** `emerald-900` (#052e16) for deep text; `emerald-700` (#166534) for interactive
- **Secondary on light:** `emerald-100` (#dcfce7) for page backgrounds
- **On dark:** `emerald-50` (#f0fdf4) text on `emerald-900` bg
- **Accent (risks):** `rose-600` (#f97316) / `red-600` for warnings — keep separate from green
- **Neutral slate:** `slate-50` (#f8fafc), `slate-100` (#f1f5f9), `slate-800 (#1e293b)` for dark mode

### 3.4 Responsive Typographic Scale

| Token | Mobile (≤640px) | Desktop (≥1024px) |
|-------|-----------------|-------------------|
| `type.display-lg` | `text-2xl` (24px) | `text-3xl` (32px) |
| `type.display-md` | `text-xl` (18px) | `text-2xl` (22px) |
| `type.heading` | `text-base` (16px) | `text-lg` (18px) |
| `type.body` | `text-base` (16px) with `leading-relaxed` | Same, but increase line height to 1.6 |
| `type.kpi` | `text-lg font-black` | `text-2xl font-black` |
| `type.nav` | `text-sm font-medium leading-4` | `text-base font-medium leading-5` |
| `type.button` | `text-[13px] font-semibold` | `text-[14px] font-semibold` |

Use Tailwind's `sm:`/`lg:` prefixes to serve the appropriate size at breakpoints.

---

## 4. Implementation Plan

### 4.1 Step 1: Update Tailwind Config (`tailwind.config.ts`)
- Keep existing `fontFamily.sans` and `fontFamily.display` (Inter already there).
- Add a `fontSize` extend for the type scale (optional; Tailwind's `text-` utilities will map to the sizes above).
- Add `lineHeight` extend if needed (already present).

### Step 2: Unify Global CSS (`src/app/globals.css`)
- Keep existing CSS vars and OpenType features.
- Add a `.type-scale` CSS class group (optional) or rely on Tailwind utilities.

### Step 3: Component-by-Component Harmonization

#### 4.1 Buttons (`src/components/ui/Button.tsx`)
**Before:** Hardcoded `sm: text-[13px]`, `md: text-[14px]`, `lg: text-[15px]` with `font-semibold`.
**After:** Use unified `text-[14px] font-semibold` for `md` size; `sm` uses `text-[13px] font-semibold`; `lg` uses `text-[15px] font-medium`. All variants inherit the same base.

```tsx
// Simplified sizeClasses:
sm: 'min-h-[40px] px-3 py-1.5 text-[13px] font-semibold rounded-lg',
md: 'min-h-[48px] px-4 py-2 text-[14px] font-semibold rounded-xl',
lg: 'min-h-[54px] px-6 py-3 text-[15px] font-medium rounded-xl',
```

#### 4.2 Badges (`src/components/ui/Badge.tsx`)
**Before:** `sm: text-[10px] px-2 py-0.5 rounded-md font-bold`; `md: text-xs px-2.5 py-1 rounded-full font-black`.
**After:** Use consistent `font-medium`; `sm: text-[10px] px-2 py-0.5 rounded-md font-medium`; `md: text-xs px-2.5 py-1 rounded-full font-medium`. Remove the `font-black`/`font-bold` mix.

```tsx
sm: 'text-[10px] px-2 py-0.5 rounded-md font-medium',
md: 'text-xs px-2.5 py-1 rounded-full font-medium',
```

#### 4.3 KPI / Currency Display (`ExecutiveMetricsRow.tsx`)
**Before:** `text-2xl font-black text-[#1E293B] dark:text-white tabular-nums font-mono` for values; `text-xs text-emerald-700 font-bold` for margin.
**After:** Use `type.kpi` pattern: `text-2xl font-black tabular-nums font-mono` for the value; `text-xs font-semibold text-emerald-700` for the margin label. Unify the font weight.

```tsx
<span className="text-2xl font-black tabular-nums font-mono">{formatCurrency(...)}</span>
<span className="text-xs font-semibold text-emerald-700">+{metrics.grossMargin}% Markup</span>
```

#### 4.4 Navigation (`Sidebar.tsx`)
**Before:** `isOwner = !user || user.role === 'owner' || user.role === 'manager'`; nav items use inherited `text-sm font-medium`.
**After:** Add explicit `type.nav` classes: `text-sm font-medium leading-4 text-emerald-800 dark:text-slate-300`. Active item gets `border-b-2 border-emerald-600`.

```tsx
// Nav item example:
<li className="flex items-center gap-2 px-2 py-2 rounded-md hover:bg-emerald-50 dark:hover:bg-emerald-950/60
  border-b-2 border-transparent active:border-emerald-600 font-medium">
  <Icons /> <span>{label}</span>
</li>
```

#### 4.5 Executive Metrics Row (`ExecutiveMetricsRow.tsx`)
**Before:** Mixed `font-black`, `font-semibold`, `font-medium`, `text-emerald-700`, `rose-600` sizes.
**After:** Apply the type scale consistently.

```tsx
{/* Wholesale valuation */}
<div className="text-[11px] text-[#64748B] dark:text-slate-400 mt-1.5 flex items-center justify-between pt-1.5 border-t border-slate-100 dark:border-slate-800">
  <span>Retail: <strong className="text-slate-800 dark:text-slate-200">...</strong></span>
  <span>{items.length} SKUs</span>
</div>

{/* KPI margin */}
<div className="flex items-baseline gap-2">
  <span className="text-lg font-black text-[#1E293B] dark:text-white tabular-nums font-mono">
    {formatCurrency(metrics.totalWholesaleValuation)}
  </span>
  <span className="text-xs font-semibold text-emerald-700 dark:text-emerald-400 font-bold">
    +{metrics.grossMargin}% Markup
  </span>
</div>
```

#### 4.5 Dashboard Metrics (general)
- Use `type.body` (`text-base leading-5.5`) for paragraph-like descriptions.
- Use `type.caption` (`text-sm leading-4`) for secondary labels.
- Headers use `type.display-md` (`text-2xl font-black leading-relaxed`).
- Keep the `emerald-700` (`#166534`) as the primary interactive color; `emerald-600` (`#16a34a`) for hover/active states.

#### 4.6 Tables
- Table headers: `type.heading` (`text-lg font-semibold text-emerald-800 dark:text-slate-300 uppercase tracking-wider`).
- Table cells: `type.body` (`text-sm leading-5`).
- Alternating row stripes: `bg-white dark:bg-slate-900` + `hover:bg-emerald-50 dark:hover:bg-emerald-950/60`.
- No horizontal scrolling on desktop; on mobile, set `overflow-x: auto` on the table container.

---

## 5. Responsive Typography Strategy

| Component | Mobile ≤640px | Desktop ≥1024px |
|-----------|---------------|-----------------|
| Page titles/headers | `text-2xl font-black leading-relaxed` | `text-3xl font-black leading-tight` |
| Section headers | `text-lg font-semibold` | `text-xl font-black` |
| Body text | `text-base leading-relaxed` | `text-base leading-relaxed` (slightly more compact) |
| Navigation items | `text-sm font-medium leading-4` | `text-base font-medium leading-5` |
| Buttons | `text-[13px] font-semibold` padding adjusted for touch | `text-[14px] font-semibold` larger hit area |
| KPI values | `text-lg font-black` | `text-2xl font-black` |
| Badges | `text-xs font-medium` | `text-sm font-medium` |
| Captions / metadata | `text-xs font-medium leading-3` | `text-sm font-medium leading-4` |

Use Tailwind's `sm:` breakpoint (640px) and `lg:` breakpoint (1024px) to serve appropriate sizes.

---

## 6. Design Tokens (Reusable)

### 6.1 CSS Custom Properties (in `globals.css`)
```css
:root {
  --color-emerald-900: #052e16;
  --color-emerald-700: #166534;
  --color-emerald-600: #16a34a;
  --color-emerald-100: #dcfce7;
  --color-slate-800: #1e293b;
  --color-slate-50: #f8fafc;
  --font-family-base: 'Inter', 'ui-sans-serif', 'system-ui', '-apple-system', 'BlinkMacSystemFont', 'Segoe UI', 'sans-serif';
  --font-size-kpi: 1.5625rem;     /* 24px */
  --font-size-heading: 1.25rem;   /* 20px */
  --font-size-body: 1rem;         /* 16px */
  --font-size-caption: 0.875rem;  /* 14px */
  --font-size-nav: 0.8125rem;     /* 13px */
  --font-size-button: 0.875rem;   /* 14px */
}
```

### 6.2 Tailwind Config Tokens (extend `theme`)
```js
theme: {
  extend: {
    fontSize: {
      kpi: ['2xl', { lineHeight: '1.15' }],
      heading: ['xl', { lineHeight: '1.2' }],
      body: ['base', { lineHeight: '1.55' }],
      caption: ['sm', { lineHeight: '1.4' }],
      nav: ['sm', { lineHeight: '1.4' }],
      button: ['base', { lineHeight: '1.4' }],
    },
    lineHeight: {
      kpi: '1.15',
      display: '1.15',
      pageTitle: '1.2',
      sectionTitle: '1.25',
      cardTitle: '1.3',
      body: '1.55',
      nav: '1.4',
      button: '1.4',
      label: '1.35',
      caption: '1.45',
      kpiValue: '1.15',
    },
  },
},
```

---

## 7. Checks & Verification

### 7.1 Run the existing test suite
- `npm test` — all PGlite tests should continue passing (no behavioral changes to business logic).
- `npx tsc --noEmit` — TypeScript should remain clean.

### 7.2 Visual regression checklist
- [ ] All buttons use the same `font-size`/`font-weight` scale (no more mixed `font-black`/`font-medium`/`font-semibold`).
- [ ] Nav items have consistent `leading` and `text-` size; active item uses `border-b-2 border-emerald-600`.
- [ ] KPI values use `font-black` consistently; margin labels use `font-semibold text-emerald-700`.
- [ ] Badges use uniform `font-medium` (no `font-black` vs `font-bold` mix).
- [ ] Headers follow the type scale: section heads `text-2xl font-black`, card titles `text-lg font-semibold`.
- [ ] Body text is `text-base leading-5.5`; captions are `text-sm leading-4`.
- [ ] No `text-[13px]` or `text-[15px]` hardcoded without a `sm:`/`lg:` responsive variant.
- [ ] Forest green (`emerald-700` / `#166534`) is the dominant interactive color; saffron/orange used only for warnings.
- [ ] Tables use `type.heading` for headers and `type.body` for cells.
- [ ] No horizontal page scrolling on desktop; tables have `overflow-x: auto` on mobile.

### 7.3 Manual inspection
- Open the app on mobile (toggle device toolbar) and verify text sizes are readable, no overflow, line heights are comfortable.
- Open on desktop and verify headers scale up appropriately, navigation is compact but readable.
- Verify contrast: `emerald-900` (#052e16) on `emerald-100` (#dcfce7) meets WCAG AA; `emerald-700` (#166534) on white meets WCAG AAA.

---

## 8. Migration Path (no breaking changes)

1. **Update `tailwind.config.ts`** — add `fontSize` and `lineHeight` extensions (optional; Tailwind's `text-` utilities already map to the sizes above since Inter is the declared `font-sans`).
2. **Update `globals.css`** — keep existing CSS vars; optionally add CSS custom properties for the token names listed above.
3. **Harmonize components** one at a time ( Button → Badge → KPI → Nav → Metrics ). Each component change is a local diff; no global refactor required.
4. **Run `npm test` and `npx tsc --noEmit`** after each change to catch regressions early.
5. **Commit** with a clear message: `feat: unify typography system using Inter and emerald token scale`.

---

## 9. What Must NOT Change
- Business logic, Supabase configuration, authentication, RLS policies.
- Existing color usage outside typography (the `kirana`, `saffron`, `whatsapp` palettes remain as defined).
- Existing Tailwind class names that are not typography-related (e.g., `p-4`, `rounded-lg`, `grid`, `flex`).
- The `font-family` declaration in `globals.css` or `tailwind.config.ts` (Inter is already correct).
- The `user-select` and scrollbar styles in `globals.css`.

---

**End of audit.** The plan above identifies 9 inconsistencies, recommends a unified Inter-based type scale with 11 tokens, preserves the forest-green (`emerald`) brand identity, and provides a component-by-component harmonization roadmap that can be implemented incrementally without breaking changes.