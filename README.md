# KiranaAssist 🛒📱💻

> **Production-Ready Dual-Interface Software Ecosystem for Indian Kirana Store Owners.**
> Built with Next.js 14+ (App Router), Tailwind CSS, TypeScript, Supabase, and Offline-First Local IndexedDB Sync.

---

## 🏛️ System Architecture

KiranaAssist consists of **two tightly linked applications** sharing a single synchronized state engine:

```
                                  ┌────────────────────────┐
                                  │   KiranaAssist Core    │
                                  │   (Shared State Engine)│
                                  └───────────┬────────────┘
                                              │
                      ┌───────────────────────┴───────────────────────┐
                      ▼                                               ▼
         📱 Mobile Shopkeeper PWA                        💻 Web Owner Portal
         (Floor Operations App)                         (Desktop Executive Dashboard)
     ─────────────────────────────────               ─────────────────────────────────
     • Sunlight-friendly high-contrast UI            • Executive Financial Valuation
     • 48px+ touch targets with haptic feedback      • Expiry Loss Prevention Risk Meter
     • Urgent Expiry Alerts (<7d, <15d)              • Dead Stock / Trapped Capital Meter
     • 1-Tap Expiry Steppers (+3d, +7d, +14d)        • Enterprise Multi-Column Inventory Table
     • Live Camera OCR Scanner (FMCG & Bills)        • Automated Wholesale Supplier PO Generator
     • 1-Tap WhatsApp Promotional Deal Builder       • 1-Click WhatsApp & Print/PDF PO Export
```

### ⚡ Real-Time Sync Engine
- Powered by `BroadcastChannel('kirana_assist_realtime_sync')` + `window.addEventListener('storage')`.
- Modifying stock, scanning package labels, or creating items on the **Mobile Floor App** triggers instantaneous real-time updates on the **Web Owner Portal** with a live visual pulse indicator (`⚡ Synced Just Now`).

---

## 🌟 Modules & Core Features

### 1. 🔐 Unified Auth & Multi-Store Context (`/auth`)
- **Dual Sign-In Simulation:**
  - **Google Account (OAuth):** 1-click login with profile name and email.
  - **Phone Number OTP:** 10-digit Indian phone verification with 6-digit OTP (`482910` demo 1-tap autofill).
- **Multi-Branch Store Switcher:**
  - Switch seamlessly between branch stores (e.g., `Sharma General Store - Branch #1 (Station Road)` and `Sharma Super Mart - Branch #2 (Market Complex)`).
  - Edit branch profile, UPI ID, locality, and wholesaler contact.

### 2. 📱 Mobile Shopkeeper PWA (`/mobile` or `/`)
- **Floor-Optimized Dashboard:**
  - **Urgent Alerts Banner:** Counts items expiring in <7 days (Critical Red) and items below `min_stock_threshold` (Amber).
  - **Color-Coded Status Badges:**
    - 🔴 **Red:** Expiry < 7 days (`CRITICAL / EXPIRED`)
    - 🟡 **Yellow:** Expiry < 15 days (`NEAR EXPIRED`)
    - 🟢 **Green:** Expiry $\ge$ 15 days (`SAFE`)
  - **48px+ Touch Buttons:** High-contrast `+` and `-` stock counters with vibration tactile feedback (`navigator.vibrate`).
  - **1-Tap Expiry Add Steppers:** Fast buttons (`+3d`, `+7d`, `+14d`) to update expiry when receiving fresh bread, milk, or curd.
- **Camera OCR Scanner (`/mobile/scan` or `/scan`):**
  - Live video stream camera viewfinder with back/front camera toggle.
  - 64px shutter button and photo gallery upload.
  - Google Cloud Vision API integration (`/api/scan`) with Kirana FMCG regex heuristics.
  - 1-Tap Demo Samples (Amul Milk, Whole Wheat Bread, Fortune Oil, Tax Invoice) for instant testing without hardware camera permissions.
- **1-Tap WhatsApp Deal Builder (`/mobile/deals` or `/deal-generator`):**
  - Filter near-expiry (<15 days) and slow-moving excess stock.
  - Quick discount presets: **10% OFF**, **20% OFF**, **30% OFF**, **50% OFF**.
  - Formatted promotional WhatsApp text with bold highlights, strikethrough MRPs, and total customer savings.
  - 1-Tap `wa.me` direct launch button and confetti celebration.

### 3. 💻 Web Owner Portal (`/portal`)
- **Executive Metrics Row:**
  - **Total Active Inventory Valuation:** Total wholesale capital locked and retail realization with gross margin %.
  - **Capital at Risk (Near-Expiry Loss Prevention):** Financial value of goods expiring within 7 days and 15 days.
  - **Dead Stock Value:** Trapped capital in slow-moving excess stock.
  - **Reorder Urgency:** Real-time count of SKUs needing distributor replenishment.
- **Master Inventory Grid:**
  - Search by Product Name, Barcode, or Batch Lot.
  - Multi-column sort: Expiry Date, Current Stock, Valuation, Profit Margin %.
  - Inline stock adjustment steppers (+/-) directly on the table.
  - Filter by Critical Expiry, Warning, Low Stock, or Category.
  - Export to CSV / Spreadsheet with 1 click.
- **Automated Supplier Purchase Order (PO) Generator:**
  - Auto-populates all items where `current_stock <= min_stock_threshold`.
  - Calculates suggested order quantities: `(min_threshold * 2) - current_stock`.
  - Select wholesaler from directory (*M/s Metro Cash & Carry*, *Mahalaxmi FMCG Distributors*, *Kalyan Grocers*).
  - **1-Click WhatsApp PO Dispatch:** Generates formatted purchase order and opens distributor's WhatsApp.
  - **Print / PDF Formal PO:** Clean printable invoice layout with GSTIN, PO number, timestamp, and itemized table.

---

## 🚀 Running Locally

```bash
# 1. Install dependencies
npm install

# 2. Build production bundle (JS shared bundle is only 87.3 kB)
npm run build

# 3. Start production server
npm start
```

Open [http://localhost:3000](http://localhost:3000) in your browser.

- Use the top **Dual-Mode Header** to switch between **📱 Mobile PWA** and **💻 Owner Portal** anytime.
- Open two windows side-by-side to experience the **real-time cross-tab sync**!
