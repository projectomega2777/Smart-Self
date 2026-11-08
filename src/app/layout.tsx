import type { Metadata, Viewport } from 'next';
import './globals.css';
import { AuthProvider } from '@/context/AuthContext';
import { InventoryProvider } from '@/context/InventoryContext';
import { ClientShell } from '@/components/ClientShell';

export const metadata: Metadata = {
  title: 'KiranaAssist - Dual-Interface Smart Kirana Ecosystem',
  description: 'Production-ready Kirana ecosystem: Mobile Shopkeeper Floor PWA with Expiry OCR & WhatsApp Deals + Web Owner Executive Portal with Financial Risk Analytics & Supplier Purchase Orders.',
  manifest: '/manifest.webmanifest',
  appleWebApp: {
    capable: true,
    statusBarStyle: 'default',
    title: 'KiranaAssist',
  },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
  themeColor: '#16a34a',
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <body className="bg-slate-100 dark:bg-slate-950 min-h-screen text-slate-900 dark:text-slate-100 antialiased">
        <AuthProvider>
          <InventoryProvider>
            <ClientShell>{children}</ClientShell>
          </InventoryProvider>
        </AuthProvider>
      </body>
    </html>
  );
}
