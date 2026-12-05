import type { BoardMarket } from '@/config/eastmoneyMarketBoards';

export type BoardDirectoryItem = {
  code: string;
  name: string;
  categories: string[];
  industryLevels?: number[];
  fileName?: string;
};

export type BoardDirectoryCache = {
  version: 1;
  market: BoardMarket;
  fetchedAt: number;
  boards: BoardDirectoryItem[];
  source?: string;
  conceptDate?: string | null;
};

type StorageLike = Pick<Storage, 'getItem' | 'setItem'>;

export const BOARD_DIRECTORY_TTL_MS = 15 * 24 * 60 * 60 * 1000;

const STORAGE_KEY_PREFIX = 'stock-watch:board-directory:v1';

function storageKey(market: BoardMarket): string {
  return `${STORAGE_KEY_PREFIX}:${market}`;
}

function getStorage(storage?: StorageLike): StorageLike | null {
  if (storage) return storage;
  if (typeof window === 'undefined') return null;
  return window.localStorage;
}

function isBoardDirectoryItem(value: unknown, market: BoardMarket): value is BoardDirectoryItem {
  if (!value || typeof value !== 'object') return false;
  const board = value as Partial<BoardDirectoryItem>;
  const codePattern = market === 'A' ? /^BK\d{4}$/ : /^MK\d{4}$/;
  return typeof board.code === 'string'
    && codePattern.test(board.code)
    && typeof board.name === 'string'
    && Boolean(board.name.trim())
    && Array.isArray(board.categories)
    && board.categories.every((category) => typeof category === 'string')
    && (board.industryLevels === undefined || (Array.isArray(board.industryLevels) && board.industryLevels.every(Number.isFinite)))
    && (board.fileName === undefined || typeof board.fileName === 'string');
}

export function readBoardDirectoryCache(market: BoardMarket, storage?: StorageLike): BoardDirectoryCache | null {
  try {
    const target = getStorage(storage);
    const raw = target?.getItem(storageKey(market));
    if (!raw) return null;

    const value: unknown = JSON.parse(raw);
    if (!value || typeof value !== 'object') return null;
    const cache = value as Partial<BoardDirectoryCache>;
    if (cache.version !== 1 || cache.market !== market || !Number.isFinite(cache.fetchedAt) || (cache.fetchedAt ?? 0) <= 0 || !Array.isArray(cache.boards) || !cache.boards.length || cache.boards.length > 10_000) return null;
    if (!cache.boards.every((board) => isBoardDirectoryItem(board, market))) return null;

    return cache as BoardDirectoryCache;
  } catch {
    return null;
  }
}

export function writeBoardDirectoryCache(cache: BoardDirectoryCache, storage?: StorageLike): boolean {
  try {
    if (!cache.boards.length || !cache.boards.every((board) => isBoardDirectoryItem(board, cache.market))) return false;
    const target = getStorage(storage);
    if (!target) return false;
    target.setItem(storageKey(cache.market), JSON.stringify(cache));
    return true;
  } catch {
    return false;
  }
}

export function isBoardDirectoryCacheFresh(cache: BoardDirectoryCache, now = Date.now()): boolean {
  return now >= cache.fetchedAt && now - cache.fetchedAt < BOARD_DIRECTORY_TTL_MS;
}
