# KiranaAssist — Google Play Store Submission Checklist

This document provides a step-by-step submission checklist and deployment guide for uploading the signed release artifact to the Google Play Console.

---

## 1. Release Artifact Specifications

| Attribute | Value |
| :--- | :--- |
| **Package Name / Application ID** | `com.kiranaassist.app` |
| **Version Name** | `1.1.0` |
| **Version Code** | `1` |
| **Target SDK** | `34` (Android 14 — Fully compliant with Play Store requirements) |
| **Minimum SDK** | `23` (Android 6.0 Marshmallow) |
| **Bundle Format** | Android App Bundle (`.aab`) |
| **Bundle Location** | `android/app/build/outputs/bundle/release/app-release.aab` |
| **Bundle Size** | `6.09 MB` (`6,386,131` bytes) |
| **Keystore File** | `android/app/release.keystore` |
| **Key Alias** | `kiranaassist` |
| **Certificate SHA-256 Fingerprint** | `71:24:79:8D:2D:B0:61:E3:EC:A7:64:C8:21:64:7A:58:DF:24:AB:3A:9A:92:57:2B:BF:A0:8C:C8:59:17:7D:5E` |

---

## 2. Pre-Submission Checklist

### A. Asset & Metadata Verification
- [x] High-resolution app icon ($512 \times 512$ PNG) configured in `android/app/src/main/res/mipmap-*`
- [x] Adaptive launcher icon support (`ic_launcher_round`, `ic_launcher_foreground`)
- [x] Splash screen configured with dark/light mode background (`@style/AppTheme.NoActionBarLaunch`)
- [x] Cleartext traffic disabled (`android:usesCleartextTraffic="false"`)
- [x] Hardware back button lifecycle implemented with double-tap exit prevention
- [x] Production build generated without debug logs or service-role keys

### B. Play Console Account & App Setup
- [ ] Log in to [Google Play Console](https://play.google.com/console).
- [ ] Select or create application: **KiranaAssist - Kirana Store Manager**.
- [ ] Set Default Language: **English (India)** with secondary translation in **Hindi**.
- [ ] Category: **Business** / **Productivity**.
- [ ] Tags: *Retail Management*, *Inventory Tracker*, *POS*, *Barcode Scanner*.

---

## 3. Data Safety Declaration (Google Play Requirement)

When completing the **Data Safety** questionnaire in Google Play Console, use the following audited disclosures:

### 3.1 Data Collection & Sharing Summary
- **Does your app collect or share any user data?**  
  Select **Yes** (Offline-first with optional cloud synchronization).
- **Is all user data encrypted in transit?**  
  Select **Yes** (All cloud synchronization utilizes HTTPS / TLS 1.3).
- **Do you provide a way for users to request that their data be deleted?**  
  Select **Yes** (Store owners can delete inventory or their entire store profile in Settings).

### 3.2 Data Types Collected
1. **Personal Info (Optional):**
   - *Name / Phone Number*: Collected for store owner identification and purchase order receipts.
   - *Sharing*: Not shared with third parties.
2. **Financial Info:**
   - *UPI ID*: Stored locally for payment receipt generation. Not shared with third-party advertising or analytics networks.
3. **Photos and Videos (Camera):**
   - *Camera Access*: Used in real-time exclusively on-device for decoding 1D/2D barcodes and OCR packaging labels. Images are not stored on external servers without merchant consent.
4. **App Activity / Device Identifiers:**
   - None collected. No third-party ad SDKs or trackers (e.g. Firebase Analytics, Facebook SDK) are installed.

---

## 4. App Content Declarations

| Policy Area | Declaration Value | Notes |
| :--- | :--- | :--- |
| **Privacy Policy** | `https://kiranaassist.app/privacy` | Privacy policy covers offline storage, camera access, and UPI generation. |
| **Ads** | **No** ("My app does not contain ads") | App is an ad-free retail utility. |
| **Target Audience** | **18 and over** | Commercial store management utility. |
| **Government Apps** | **No** | KiranaAssist is not a government entity. |
| **Financial Features** | **Yes — Store Management & Receipt Generation** | Kirana store inventory management and customer UPI invoice generation. |

---

## 5. Step-by-Step Upload Instructions

1. **Open Release Management:**
   - In Google Play Console, navigate to **Testing** $\rightarrow$ **Internal testing** (recommended for initial verification) or **Production**.
2. **Create New Release:**
   - Click **Create new release**.
   - Under **App bundles**, upload:
     ```
     android/app/build/outputs/bundle/release/app-release.aab
     ```
3. **Release Name:**
   - Enter `1.1.0 (Build 1)`.
4. **Release Notes (en-IN & hi-IN):**
   ```
   • Initial production release of KiranaAssist for Indian Kirana store owners.
   • High-speed 1D/2D barcode scanning with verified FMCG catalog matching.
   • Inventory valuation, dead stock identification, and expiry tracking.
   • Automated WhatsApp discount deal generator.
   • Full bilingual support (English and Hindi) with offline-first persistence.
   ```
5. **Review & Rollout:**
   - Click **Next** to run Google Play automated pre-launch checks.
   - Address any warnings in the pre-launch report.
   - Click **Start rollout to Internal testing** (or **Production**).
