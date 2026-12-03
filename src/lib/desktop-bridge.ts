export interface DesktopVoiceResult {
  ok: boolean;
  transcript?: string;
  confidence?: number;
  error?: string;
  message?: string;
}

export interface DesktopUpdateStatus {
  state: 'idle' | 'checking' | 'available' | 'not-available' | 'downloading' | 'downloaded' | 'error';
  version?: string;
  percent?: number;
  message?: string;
}

export interface KiranaDesktopBridge {
  isDesktop: boolean;
  platform: string;
  getInfo: () => Promise<{ version: string; platform: string; isPackaged?: boolean }>;
  printReceipt: () => Promise<{ ok: boolean; error?: string }>;
  listenVoice?: (lang?: string) => Promise<DesktopVoiceResult>;
  stopVoice?: () => Promise<{ ok: boolean }>;
  onShortcut: (callback: (action: string) => void) => () => void;
  checkForUpdates?: () => Promise<{ ok: boolean; reason?: string; error?: string }>;
  getUpdateStatus?: () => Promise<DesktopUpdateStatus>;
  installUpdate?: () => Promise<{ ok: boolean }>;
  onUpdateStatus?: (callback: (status: DesktopUpdateStatus) => void) => () => void;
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

export interface DesktopSpeechRecognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  start: () => void;
  stop: () => void;
  abort: () => void;
  onstart: (() => void) | null;
  onend: (() => void) | null;
  onerror: ((event: { error: string; message?: string }) => void) | null;
  onresult:
    | ((event: {
        resultIndex: number;
        results: ArrayLike<
          ArrayLike<{ transcript: string; confidence: number }> & {
            isFinal: boolean;
          }
        >;
      }) => void)
    | null;
}

/**
 * Provides a Web Speech API compatible adapter backed by the Electron main
 * process Windows Speech Recognition engine, because Electron's Chromium
 * lacks Google's proprietary cloud Speech-to-Text API key.
 */
export function createDesktopSpeechRecognition(): DesktopSpeechRecognition | null {
  const bridge = getDesktopBridge();
  if (!bridge?.listenVoice) return null;

  let active = false;

  const adapter: DesktopSpeechRecognition = {
    lang: 'en-IN',
    continuous: false,
    interimResults: false,
    maxAlternatives: 1,
    onstart: null,
    onend: null,
    onerror: null,
    onresult: null,
    start() {
      if (active) return;
      active = true;
      adapter.onstart?.();

      bridge
        .listenVoice!(adapter.lang)
        .then((res) => {
          if (!active) return;
          active = false;
          if (res.ok && res.transcript) {
            const alt = {
              transcript: res.transcript,
              confidence: typeof res.confidence === 'number' ? res.confidence : 0.85,
            };
            const resultEntry = Object.assign([alt], { isFinal: true });
            adapter.onresult?.({
              resultIndex: 0,
              results: [resultEntry],
            });
          } else {
            adapter.onerror?.({
              error: res.error || 'no-speech',
              message: res.message,
            });
          }
          adapter.onend?.();
        })
        .catch(() => {
          if (!active) return;
          active = false;
          adapter.onerror?.({ error: 'audio-capture' });
          adapter.onend?.();
        });
    },
    stop() {
      if (!active) return;
      active = false;
      void bridge.stopVoice?.();
      adapter.onend?.();
    },
    abort() {
      if (!active) return;
      active = false;
      void bridge.stopVoice?.();
      adapter.onerror?.({ error: 'aborted' });
      adapter.onend?.();
    },
  };

  return adapter;
}
