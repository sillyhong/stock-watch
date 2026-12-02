import type { Browser } from 'playwright-core';
import { getEastmoneyBrowserSettings, refreshEastmoneySettings } from './eastmoneyConfig';

type QueueItem = {
  executablePath: string;
  work: (browser: Browser) => Promise<unknown>;
  resolve: (value: unknown) => void;
  reject: (reason: unknown) => void;
  timer: ReturnType<typeof setTimeout>;
};
type BrowserState = {
  pending: QueueItem[];
  active: number;
  activePath: string | null;
  browser: Browser | null;
  executablePath: string | null;
  starting: Promise<Browser> | null;
  closing: Promise<void> | null;
  idleTimer: ReturnType<typeof setTimeout> | null;
};
type BrowserGlobal = typeof globalThis & { __stockWatchEastmoneyBrowser?: BrowserState };
const root = globalThis as BrowserGlobal;
const state = root.__stockWatchEastmoneyBrowser ?? {
  pending: [], active: 0, activePath: null, browser: null, executablePath: null,
  starting: null, closing: null, idleTimer: null,
};
root.__stockWatchEastmoneyBrowser = state;

async function closeBrowser(): Promise<void> {
  const browser = state.browser;
  const executablePath = state.executablePath;
  state.browser = null;
  state.executablePath = null;
  if (!browser) return;
  try { await browser.close(); }
  catch (error) {
    if (browser.isConnected()) {
      state.browser = browser;
      state.executablePath = executablePath;
      throw error;
    }
  }
}

async function getBrowser(executablePath: string): Promise<Browser> {
  if (state.starting) return state.starting;
  const start = (async () => {
    if (state.closing) await state.closing;
    if (state.browser && (!state.browser.isConnected() || state.executablePath !== executablePath)) {
      await closeBrowser();
    }
    if (state.browser) return state.browser;
    const { chromium } = await import(/* webpackIgnore: true */ 'playwright-core');
    const browser = await chromium.launch({
      headless: true, executablePath, args: ['--no-sandbox', '--disable-dev-shm-usage'],
    });
    state.browser = browser;
    state.executablePath = executablePath;
    browser.on('disconnected', () => {
      if (state.browser === browser) { state.browser = null; state.executablePath = null; }
    });
    return browser;
  })();
  state.starting = start;
  try { return await start; }
  finally { if (state.starting === start) state.starting = null; }
}

function scheduleIdleClose(): void {
  if (state.active || state.pending.length || state.idleTimer || !state.browser) return;
  state.idleTimer = setTimeout(() => {
    state.idleTimer = null;
    if (state.active || state.pending.length) return;
    const closing = closeBrowser();
    state.closing = closing;
    void closing.catch(() => { console.warn('[eastmoney] Browser idle close failed.'); }).finally(() => {
      if (state.closing === closing) state.closing = null;
      scheduleIdleClose();
    });
  }, getEastmoneyBrowserSettings().idleMs);
  state.idleTimer.unref?.();
}

function drain(): void {
  const limit = getEastmoneyBrowserSettings().pageConcurrency;
  while (state.pending.length && state.active < limit) {
    const next = state.pending[0];
    // Never close or replace a browser while another operation is using it.
    if (state.active && state.activePath !== next.executablePath) break;
    state.pending.shift();
    clearTimeout(next.timer);
    state.active++;
    state.activePath = next.executablePath;
    void (async () => {
      try { next.resolve(await next.work(await getBrowser(next.executablePath))); }
      catch (error) { next.reject(error); }
      finally {
        state.active--;
        if (!state.active) state.activePath = null;
        drain();
        scheduleIdleClose();
      }
    })();
  }
  scheduleIdleClose();
}

/** One shared browser; each queued operation owns a slot and its own browser context. */
export async function withEastmoneyBrowser<T>(executablePath: string, work: (browser: Browser) => Promise<T>): Promise<T> {
  await refreshEastmoneySettings();
  if (state.idleTimer) clearTimeout(state.idleTimer);
  state.idleTimer = null;
  return new Promise<T>((resolve, reject) => {
    const item: QueueItem = {
      executablePath, work, resolve: value => resolve(value as T), reject,
      timer: setTimeout(() => {
        const index = state.pending.indexOf(item);
        if (index < 0) return;
        state.pending.splice(index, 1);
        reject(new Error('EASTMONEY_BROWSER_QUEUE_TIMEOUT'));
        drain();
      }, getEastmoneyBrowserSettings().queueTimeoutMs),
    };
    state.pending.push(item);
    drain();
  });
}
