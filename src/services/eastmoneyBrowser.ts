import type { Browser } from 'playwright-core';

const IDLE_CLOSE_MS = 15_000;
type BrowserState = {
  tail: Promise<void>;
  browser: Browser | null;
  executablePath: string | null;
  idleTimer: ReturnType<typeof setTimeout> | null;
};
type BrowserGlobal = typeof globalThis & { __stockWatchEastmoneyBrowser?: BrowserState };
const root = globalThis as BrowserGlobal;
const state = root.__stockWatchEastmoneyBrowser ?? {
  tail: Promise.resolve(), browser: null, executablePath: null, idleTimer: null,
};
root.__stockWatchEastmoneyBrowser = state;

function enqueue<T>(work: () => Promise<T>): Promise<T> {
  const current = state.tail.then(work, work);
  state.tail = current.then(() => undefined, () => undefined);
  return current;
}

async function closeBrowser(): Promise<void> {
  const browser = state.browser;
  state.browser = null;
  state.executablePath = null;
  if (browser) await browser.close().catch(() => undefined);
}

/** Reuse one browser per stock-watch process, but isolate and serialize each operation. */
export function withEastmoneyBrowser<T>(executablePath: string, work: (browser: Browser) => Promise<T>): Promise<T> {
  if (state.idleTimer) clearTimeout(state.idleTimer);
  state.idleTimer = null;
  return enqueue(async () => {
    if (state.idleTimer) clearTimeout(state.idleTimer);
    state.idleTimer = null;
    if (state.browser && (!state.browser.isConnected() || state.executablePath !== executablePath)) {
      await closeBrowser();
    }
    if (!state.browser) {
      const { chromium } = await import(/* webpackIgnore: true */ 'playwright-core');
      const browser = await chromium.launch({
        headless: true, executablePath, args: ['--no-sandbox', '--disable-dev-shm-usage'],
      });
      state.browser = browser;
      state.executablePath = executablePath;
      browser.on('disconnected', () => {
        if (state.browser === browser) { state.browser = null; state.executablePath = null; }
      });
    }
    try {
      return await work(state.browser);
    } finally {
      state.idleTimer = setTimeout(() => {
        state.idleTimer = null;
        void enqueue(closeBrowser);
      }, IDLE_CLOSE_MS);
      state.idleTimer.unref?.();
    }
  });
}
