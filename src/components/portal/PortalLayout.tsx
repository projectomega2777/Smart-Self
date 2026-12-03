'use client';

import React, { useState } from 'react';
import { PortalSidebar } from './PortalSidebar';
import { DesktopTitleBar } from '../desktop/DesktopTitleBar';
import { RemoteStatusBanner } from '../RemoteStatusBanner';
import { AuthGate } from '../AuthGate';
import { isDesktopApp } from '@/lib/desktop-bridge';

interface PortalLayoutProps {
  children: React.ReactNode;
}

export function PortalLayout({ children }: PortalLayoutProps) {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [desktopMode, setDesktopMode] = useState(false);

  React.useEffect(() => {
    setDesktopMode(isDesktopApp());
  }, []);

  return (
    <div className="min-h-screen bg-slate-100 dark:bg-slate-950 flex flex-col">
      <DesktopTitleBar />
      <RemoteStatusBanner />

      <div className="flex-1 flex">
        {/* Sidebar */}
        <PortalSidebar
          isOpen={sidebarOpen}
          onClose={() => setSidebarOpen(false)}
        />

        {/* Main Content Area */}
        <div className={`flex-1 flex flex-col min-w-0 lg:pl-64 ${desktopMode ? 'pt-0' : ''}`}>
          <header className="sticky top-0 z-30 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 px-4 sm:px-6 py-3 shadow-2xs lg:hidden">
            <div className="max-w-7xl mx-auto flex items-center justify-between">
              <button
                type="button"
                onClick={() => setSidebarOpen(true)}
                className="p-2 rounded-lg text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                aria-label="Open navigation menu"
              >
                <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 6h16M4 12h16M4 18h16" />
                </svg>
              </button>
              <span className="text-sm font-semibold text-[#1E293B] dark:text-white">
                Smart Self Portal
              </span>
              <div className="w-10" />
            </div>
          </header>

          <main className="flex-1 w-full max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-4 sm:py-6">
            <AuthGate>{children}</AuthGate>
          </main>
        </div>
      </div>
    </div>
  );
}