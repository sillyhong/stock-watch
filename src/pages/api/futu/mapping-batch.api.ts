import type { NextApiRequest, NextApiResponse } from 'next';
import cron from 'node-cron';
import { spawn } from 'child_process';
import { promises as fs, openSync, closeSync } from 'fs';
import path from 'path';
import { setPriority } from 'os';
import type { FutuBatchRun, FutuBatchStatus } from '@/services/futuBatchTypes';

export const dynamic = 'force-dynamic';
const directory = path.join(process.cwd(), 'src/pages/data/futu-mappings');
const lock = path.join(directory, '.bulk.lock');
const stateFile = path.join(directory, '.batch-state.json');
let timer: cron.ScheduledTask | null = null;

async function readJson<T>(file: string): Promise<T | null> {
  try { return JSON.parse(await fs.readFile(file, 'utf8')) as T; }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

function isAlive(pid: number): boolean {
  if (!Number.isSafeInteger(pid) || pid < 1) return false;
  try { process.kill(pid, 0); return true; }
  catch (error) { return (error as NodeJS.ErrnoException).code === 'EPERM'; }
}

async function getStatus(): Promise<FutuBatchStatus> {
  const owner = await readJson<{ pid: number }>(path.join(lock, 'owner.json'));
  const lockPresent = await fs.stat(lock).then(() => true, (error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return false;
    throw error;
  });
  const running = !!owner && isAlive(owner.pid);
  const state = await readJson<FutuBatchRun>(stateFile);
  const lastRun = state?.status === 'running' && !running ? { ...state, status: 'interrupted' as const } : state;
  return { initialized: !!timer, running, lockPresent, lastRun };
}

async function startBatch(): Promise<void> {
  await fs.mkdir(directory, { recursive: true });
  if ((await getStatus()).lockPresent) throw new Error('已有任务运行或锁残留，请检查任务状态');
  const log = openSync(path.join(directory, '.batch.log'), 'a', 0o600);
  let child;
  try {
    child = spawn(process.execPath, [path.join(process.cwd(), 'scripts/futu-map-boards.cjs')], {
      cwd: process.cwd(), detached: true, stdio: ['ignore', log, log],
      env: { ...process.env, FUTU_MAPPING_INTERVAL_MS: '3000' },
    });
  } finally { closeSync(log); }
  let spawnError: Error | undefined;
  child.once('error', (error) => { spawnError = error; });
  const pid = child.pid;
  if (!pid) throw new Error('无法创建富途映射进程');
  try { setPriority(pid, 10); } catch { /* Priority adjustment is optional. */ }
  child.unref();
  for (let i = 0; i < 50; i++) {
    if (spawnError) throw spawnError;
    const owner = await readJson<{ pid: number }>(path.join(lock, 'owner.json'));
    if (owner?.pid === pid) return;
    const state = await readJson<FutuBatchRun>(stateFile);
    if (state?.pid === pid) return;
    if (owner && owner.pid !== pid) throw new Error('已有富途映射任务正在执行');
    if (!isAlive(pid)) throw new Error('富途映射进程启动失败，请查看 .batch.log');
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error('富途映射进程启动超时，请查看任务状态');
}

function startTimer(): void {
  if (timer) return;
  timer = cron.schedule('0 3 * * 0', () => {
    void startBatch().catch((error) => console.error('[futu-mapping-batch] 定时任务未启动:', error instanceof Error ? error.message : String(error)));
  }, { timezone: 'Asia/Shanghai' });
}

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  res.setHeader('Cache-Control', 'no-store');
  try {
    if (req.method === 'GET') {
      if (req.query.status === 'true') return res.status(200).json({ success: true, ...(await getStatus()) });
      if (req.query.isImmediately === 'true') {
        await startBatch();
        return res.status(202).json({ success: true, message: '富途映射增量任务已启动，请查看运行进度', ...(await getStatus()) });
      }
      startTimer();
      return res.status(200).json({ success: true, message: '富途映射定时任务已启动', ...(await getStatus()) });
    }
    if (req.method === 'DELETE') {
      if (timer) { timer.stop(); timer = null; }
      return res.status(200).json({ success: true, message: '定时任务已停止；正在执行的批次不受影响', ...(await getStatus()) });
    }
    res.setHeader('Allow', ['GET', 'DELETE']);
    return res.status(405).json({ success: false, message: 'Method not allowed' });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error('[futu-mapping-batch]', message);
    return res.status(message.includes('已有') ? 409 : 500).json({ success: false, message });
  }
}
