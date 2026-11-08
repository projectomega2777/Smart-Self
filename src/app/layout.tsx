import type { Metadata, Viewport } from 'next';
import './globals.css';
import { ThemeProvider } from '@/context/ThemeContext';
import { LanguageProvider } from '@/context/LanguageContext';
import { AuthProvider } from '@/context/AuthContext';
import { InventoryProvider } from '@/context/InventoryContext';
import { ClientShell } from '@/components/ClientShell';

export const metadata: Metadata = {
  title: 'KiranaAssist - Dual-Interface Smart Kirana Ecosystem',
  description:
    'Production-ready Kirana ecosystem: Mobile Shopkeeper Floor PWA with Expiry OCR & WhatsApp Deals + Web Owner Executive Portal with Financial Risk Analytics & Supplier Purchase Orders.',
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
  themeColor: '#14532d',
};

// Inline zero-flash script executed synchronously before DOM paint
const themeBootstrapScript = `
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
`;

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeBootstrapScript }} />
      </head>
      <body className="bg-slate-50 dark:bg-slate-950 min-h-screen text-slate-900 dark:text-slate-100 antialiased font-sans">
        <ThemeProvider>
          <LanguageProvider>
            <AuthProvider>
              <InventoryProvider>
                <ClientShell>{children}</ClientShell>
              </InventoryProvider>
            </AuthProvider>
          </LanguageProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
