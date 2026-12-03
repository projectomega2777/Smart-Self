export interface KiranaDesktopBridge {
  isDesktop: boolean;
  platform: string;
  getInfo: () => Promise<{ version: string; platform: string }>;
  printReceipt: () => Promise<{ ok: boolean; error?: string }>;
  onShortcut: (callback: (action: string) => void) => () => void;
}

declare global {
  interface Window {
    kiranaDesktop?: KiranaDesktopBridge;
  }
}

export function isDesktopApp(): boolean {
  return typeof window !== 'undefined' && Boolean(window.kiranaDesktop?.isDesktop);
}

export function getDesktopBridge(): KiranaDesktopBridge | null {
  if (typeof window === 'undefined') return null;
  return window.kiranaDesktop ?? null;
}

export async function printPosReceipt(): Promise<{ ok: boolean; error?: string }> {
  const bridge = getDesktopBridge();
  if (bridge?.printReceipt) {
    return bridge.printReceipt();
  }
  if (typeof window !== 'undefined' && typeof window.print === 'function') {
    window.print();
    return { ok: true };
  }
  return { ok: false, error: 'Print unavailable' };
}
