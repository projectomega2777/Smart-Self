'use client';

import React, { useEffect, useState } from 'react';
import { isDesktopApp } from '@/lib/desktop-bridge';

/**
 * Custom frameless draggable titlebar rendered only inside the Electron PC app.
 * Pairs with Electron's `titleBarStyle: 'hidden'` + `titleBarOverlay` (right-side
 * native Windows minimize/maximize/close controls) and removes the legacy File/Edit menu bar.
 */
export function DesktopTitleBar() {
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(isDesktopApp());
  }, []);

  if (!mounted) return null;

  return (
    <div
      style={{ WebkitAppRegion: 'drag' } as React.CSSProperties}
      className="sticky top-0 z-[60] h-[34px] w-full bg-[#1E3A8A] text-slate-100 border-b border-blue-900/90 flex items-center justify-between px-3 pr-[142px] select-none shrink-0"
    >
      <div className="flex items-center gap-2 min-w-0">
        <img
          src="/images/smartself-pc-icon.png"
          alt="SmartSelf"
          className="w-5 h-5 rounded-md object-contain shrink-0"
        />
        <span className="text-xs font-semibold tracking-tight text-white truncate">
          Smart Self POS
        </span>
        <span className="hidden sm:inline-block text-[10px] font-mono px-1.5 py-0.2 rounded bg-orange-500/20 text-orange-300 border border-orange-400/40">
          Desktop
        </span>
      </div>

      <div className="hidden md:flex items-center gap-3 text-[10px] text-slate-400 font-mono">
        <span>F1 Bill</span>
        <span>Ctrl+K Search</span>
        <span>Ctrl+B Scan</span>
        <span>Ctrl+P Print</span>
      </div>
    </div>
  );
}
