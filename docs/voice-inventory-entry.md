# Optional Voice Inventory Entry

Status: implemented as an optional enhancement. Manual inventory workflows are unchanged.

## Audit summary (what existed before)

| Area | Existing implementation | Reused by voice feature |
| --- | --- | --- |
| Add / update stock | `QuickAddStockModal` collects product, quantity, cost and optional batch/expiry fields | Voice only fills the existing fields; the same submit handler runs |
| New product | Same modal switches to "create new" when the typed name has no match | Voice transcript becomes an editable search/name value |
| GRN receiving | `GoodsReceivedModal` collects per-line received/damaged quantities and notes | Voice fills the existing numeric receiving field per line |
| Stock movements | `GrnService.recordManualStockMovement` / `recordGoodsReceived` | Untouched |
| Persistence | `StorageService` writes local cache first, then Supabase, with `mutationQueue` fallback | Untouched |
| Access control | Supabase RLS + role checks (`member-permissions`) | Untouched; no new tables, RPCs or policies |
| Store isolation | `store_id` comes from the active store/session | Untouched; voice never chooses a store |
| Localization | `LanguageContext` with English & Hindi dictionaries | New `voice.*` keys in both dictionaries |

## Smallest safe design

```
VoiceMicButton (src/components/voice/VoiceMicButton.tsx)
  │  Web Speech API, in-memory transcript only
  │  states: idle → starting → listening → processing → review
  │           errors: unsupported | denied | no-speech | network | generic
  ▼
"Use this" (explicit review step)
  ▼
Editable form field (existing React state)
  ▼
Existing validation + existing submit handler
  ▼
Existing StorageService / GrnService / mutationQueue
  ▼
Supabase (RLS enforced)
```

Key safety properties:

1. **The speech component cannot write data.** It has no service imports and no
   Supabase access. It returns text to a form field only after the shopkeeper
   reviews it and taps "Use this".
2. **Two confirmation gates.** Speech → review panel ("Use this") → editable
   field → existing form submit. No unconfirmed result is persisted.
3. **No raw audio.** Nothing is recorded, stored, uploaded by this code or
   written to localStorage/IndexedDB. Only the recognizer's text result lives
   in component memory and is discarded on cancel/apply/unmount.
4. **No new business logic.** Quantities and names flow through the existing
   validation, duplicate checks, stock-movement recording and offline queue.
5. **No database changes.** No migrations, tables, policies or RPCs added.

## Language handling

`src/lib/voice/languages.ts` maps app languages to BCP-47 recognition tags:

| App language | Recognition tag | Notes |
| --- | --- | --- |
| English | `en-IN` | Indian English; also carries most Hinglish utterances |
| Hindi | `hi-IN` | Devanagari product names and numbers |

Adding another Indian language later is a single registry entry (plus the app
dictionary for UI strings). Nothing in the mic component hard-codes a language.

`src/lib/voice/spoken-quantity.ts` parses English, Hinglish and Hindi number
words (including `dedh`, `dhai`, `पच्चीस`, `दो सौ पचास`) and common kirana units.
It deliberately returns `null` for unrelated speech instead of guessing.

## Where the mic appears

- Product search / new-product name in Quick Add Stock.
- Quantity to add in Quick Add Stock.
- Each "Receiving Now" quantity in Goods Received (GRN) creation.

## Where to find it (active UI)

The live inventory screen is the dashboard's **Stock Ledger** tab, not the
unlinked `/inventory` route. The entry points wired for this feature are:

| Screen | Navigation | Action |
| --- | --- | --- |
| Dashboard (desktop/tablet) | Open `/` → **Stock Ledger** | **Quick Add Stock** button beside the item search |
| Dashboard (mobile) | Bottom nav **Ledger** → **Quick Add Stock** | Full-width button above the category filters |
| Owner Portal | `/portal` → inventory header | **Quick Add Stock** button next to **Purchase Order** |
| Purchases / GRN | Sidebar **Purchases** → `/purchases` → **Purchase Orders** → **Receive** | Mic beside each **Receiving Now** field |
| Dedicated inventory route | `/inventory` | **Quick Add Stock** (route retained; not in primary navigation) |

Voice remains optional: every field keeps its normal keyboard entry, and the
existing Cancel button discards everything without changing stock.

## Verification (16 Nov 2026)

Verified against the running app at 912 CSS px (tablet), 390×844 (mobile) and
1440×900 (desktop) using a synthetic, browser-local session. The session is not
a real login, all Supabase calls returned 401, and the app used its local
sample/cache data; no database reads or writes occurred.

| Check | Result |
| --- | --- |
| Visible **Quick Add Stock** action | Pass — fully inside the viewport at 390, 912 and 1440 px |
| Modal opens from the action | Pass — `QuickAddStockModal` mounts with Product, Quantity, price and Cancel |
| Product and Quantity mics visible | Pass — two labelled mics at every tested width; Product x=315/917, Quantity x=134/736 |
| Permission requested only on tap | Pass — `SpeechRecognition` constructor/start counters stayed at 0 while the modal was open; the mic is visible while browser permission is `denied` |
| English | Pass — "Amul butter" → review at 94% → **Use this** fills the editable product field |
| Hinglish | Pass — "pachchees packet" → quantity `25`; preview updates to `Add +25 to Stock` |
| Hindi | Pass — UI switches to Hindi, recognizer `lang=hi-IN`, "अमूल बटर" applies to the product field |
| "Use this" only fills fields | Pass — review closes, field remains editable, no service call |
| Cancel leaves stock unchanged | Pass — 15 items / total stock 132 and Amul stock 3 before and after Cancel |
| GRN mic visible per line | Pass — "Received quantity for Amul Taaza Toned Milk 500ml" in the real Receive modal |
| GRN voice input | Pass — "paanch" fills **Receiving Now** with `5`, preview shows partial receipt |
| GRN confirmation updates stock | Pass — stock 3 → 13 for a 10-unit receipt through `GrnService.recordGoodsReceived` |
| No duplicate movements | Pass after fix — three rapid confirm clicks produced exactly 1 GRN and 1 stock movement |
| Denied permission | Pass — inline message: "Microphone permission was denied…" with Try again and manual entry |
| Network error | Pass — inline message: "Voice recognition needs a connection…" |
| Unsupported browser | Pass — inline message: "Voice input is not supported in this browser…" |
| Typecheck / lint / unit tests / build | Pass — `tsc`, targeted ESLint, `npm run test:voice` (5/5), `next build` |

A real duplicate-submit defect was found during this verification: a rapid
double click on **Confirm & Update Inventory Stock** created two GRNs and added
the received quantity twice. `GoodsReceivedModal` now uses a synchronous
`submittingRef` guard in addition to the disabled button, so the handler cannot
re-enter before React re-renders.

Not verified end to end: an actual Supabase-authenticated owner session and
RLS-protected writes, because no test credentials were available. The owner-only
Receive action was rendered by simulating the owner profile lookup in the test
browser; its confirmation path was exercised against the existing local-first
service, not the production database.

### Screenshots

All images are in `docs/screenshots/voice-inventory/`.

- `voice-tablet-912-quick-add-action.png` - visible action at 912 px  
- `voice-desktop-1440-quick-add-action.png` — visible action at 1440 px
- `voice-mobile-390-quick-add-action.png` — full-width action at 390 px
- `voice-tablet-912-modal-mics.png` - Product and Quantity mics       
- `voice-desktop-1440-modal-mics.png` — both mics at 1440 px
- `voice-mobile-390-modal-mics.png` — both mics at 390 px
- `voice-english-review-use-this.jpeg` — English review panel
- `voice-product-filled-after-use-this.jpeg` — applied product text
- `voice-hinglish-quantity-25.jpeg` — Hinglish quantity applied
- `purchases-receive-action.jpeg` — Purchases list with **Receive**
- `grn-modal-voice-mic.jpeg` — GRN row microphone
- `grn-voice-quantity-filled.jpeg` — GRN voice quantity applied

## Failure behaviour

| Condition | Behaviour |
| --- | --- |
| Browser lacks SpeechRecognition | Inline message: use manual entry |
| Microphone permission denied | Inline message: allow access or type |
| No speech detected | Inline message with Retry |
| Network failure | Inline message with Retry; manual entry always available |
| Low confidence (<0.7) | Amber "check before using" warning in the review panel |
| Unparseable quantity | Existing error banner explains and keeps the field unchanged |
| User cancels | Transcript discarded; focus returns to normal typing |

## Tests

```
npm run test:voice
```

Covers English, Hinglish and Hindi numbers, units, and rejection of unrelated
speech. Existing test suite and `next build` were also run; the four failing
tests in the pre-existing suite are member/RLS tests unrelated to this feature.

## Deliberately out of scope

- No full voice-controlled application, command grammar or continuous listening.
- No audio recording or server-side speech processing.
- No dashboard redesign, billing/purchase logic changes or schema migrations.
- No auto-selection of a product from a fuzzy transcript; the shopkeeper
  always reviews the text and picks/creates the product explicitly.
