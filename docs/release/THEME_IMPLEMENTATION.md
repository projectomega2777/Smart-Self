# KiranaAssist Theme Architecture & Implementation
## Document ID: `THEME_IMPLEMENTATION.md`
**Author:** Lead UI/UX Engineer & Frontend Architect  
**Version:** 2.0.0-production  
**Status:** Implemented & Verified  

---

## 1. Executive Summary

KiranaAssist features a complete, zero-flash theme engine supporting **System Default**, **Light Mode**, and **Dark Mode**. The theme engine is decoupled from device reloads, reacts instantaneously to user input, and persists across application restarts in both web browsers and the compiled Android APK.

---

## 2. Technical Architecture

### 2.1 Class-Based Theme Strategy
Tailwind CSS is configured with `darkMode: 'class'`. When dark mode is active:
- The `dark` class is attached to the root `<html>` element (`<html class="dark">`).
- All Tailwind utility styles prefixed with `dark:` automatically activate across all descendants.
- Removing the class restores Light Mode instantaneously.

### 2.2 Theme Modes
1. **System Default (`system`):**
   Listens to the operating system / Android device preference via `window.matchMedia('(prefers-color-scheme: dark)')`. If the shopkeeper switches their Android device to Dark Mode at sunset, KiranaAssist automatically synchronizes without needing manual intervention.
2. **Light Mode (`light`):**
   Forces a clean, warm retail-finance light palette (`#f8fafc` background, `#ffffff` surface, `#14532d` deep forest green accents).
3. **Dark Mode (`dark`):**
   Forces an eye-friendly, deep charcoal palette (`#0b1120` deep slate background, `#1e293b` surface cards, `#22c55e` vibrant emerald accents, `#f8fafc` high-contrast typography).

### 2.3 Elimination of White Flash on Startup
In standard Single Page Applications (SPAs), reading theme preference in a React `useEffect` causes a white flash if the stored preference is dark mode.
KiranaAssist eliminates this by injecting an inline, zero-dependency bootstrap script in `src/app/layout.tsx`:
```javascript
(function() {
  try {
    var stored = localStorage.getItem('kirana_theme_preference');
    var isDark = stored === 'dark' || (stored !== 'light' && window.matchMedia('(prefers-color-scheme: dark)').matches);
    if (isDark) {
      document.documentElement.classList.add('dark');
    } else {
      document.documentElement.classList.remove('dark');
    }
  } catch(e) {}
})();
```
This script executes synchronously prior to DOM rendering, guaranteeing that the Android WebView paints the dark surface immediately on cold boot.

### 2.4 Android Status & Navigation Bar Sync
The `theme-color` meta tag dynamically updates to match the resolved theme:
- Light Mode: `#14532d` (Deep Kirana Green).
- Dark Mode: `#0f172a` (Deep Slate Charcoal).
