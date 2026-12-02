import { promises as fs } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import type { FallbackBoard } from './eastmoneyBoardFallback';

export type BoardCache = { boards: FallbackBoard[]; fetchedAt: number; source: 'live' | 'datacenter'; conceptDate?: string | null };
const cacheFile = () => path.join(process.cwd(), 'var', 'eastmoney-boards-cache.json');

export async function readBoardCache(): Promise<BoardCache | undefined> {
  try {
    const stat = await fs.lstat(cacheFile());
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 5 * 1024 * 1024) return undefined;
    const value: unknown = JSON.parse(await fs.readFile(cacheFile(), 'utf8'));
    if (!value || typeof value !== 'object') return undefined;
    const obj = value as Partial<BoardCache>;
    if (!Array.isArray(obj.boards) || !obj.boards.length || obj.boards.length > 10_000 || !Number.isFinite(obj.fetchedAt) || (obj.fetchedAt ?? 0) <= 0 || (obj.fetchedAt ?? 0) > Date.now() + 86_400_000 || !['live', 'datacenter'].includes(obj.source ?? '')) return undefined;
    if (!obj.boards.every(board => board && /^BK\d{4}$/.test(board.code) && typeof board.name === 'string' && !!board.name.trim() && Array.isArray(board.categories) && board.categories.every(c => ['行业', '地域', '概念'].includes(c)) && Array.isArray(board.industryLevels) && board.industryLevels.every(n => [1, 2, 3].includes(n)))) return undefined;
    const conceptDate = typeof obj.conceptDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(obj.conceptDate) ? obj.conceptDate : null;
    return { boards: obj.boards, fetchedAt: obj.fetchedAt!, source: obj.source!, conceptDate };
  } catch { return undefined; }
}

export async function writeBoardCache(value: BoardCache): Promise<void> {
  const target = cacheFile(); const temporary = `${target}.${randomUUID()}.tmp`;
  await fs.mkdir(path.dirname(target), { recursive: true, mode: 0o700 });
  try {
    await fs.writeFile(temporary, JSON.stringify(value), { encoding: 'utf8', mode: 0o600, flag: 'wx' });
    await fs.rename(temporary, target);
  } finally { await fs.unlink(temporary).catch(() => undefined); }
}
