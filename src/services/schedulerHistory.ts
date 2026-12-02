import { promises as fs } from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";

export const SCHEDULER_HISTORY_DAYS = 30;
export const SCHEDULER_HISTORY_LIMIT = 100;
const MAX_HISTORY_FILE_BYTES = 1024 * 1024;

type HistoryAction = "start" | "stop" | "immediate" | "manual-run" | "scheduled";
type HistoryOutcome = "started" | "success" | "partial" | "failure" | "skipped";
export type SchedulerHistoryEntry = {
  id: string;
  taskId: string;
  action: HistoryAction;
  outcome: HistoryOutcome;
  timestamp: string;
  durationMs?: number;
  requestStats?: { total: number; successful: number; failed: number };
  reason?: string;
};

type HistoryGlobal = typeof globalThis & {
  __stockWatchHistoryPending?: Promise<void>;
  __stockWatchHistoryLastPrune?: string;
  __stockWatchHistoryLastWriteWarning?: string;
};
const root = globalThis as HistoryGlobal;
const historyDirectory = () => path.join(process.cwd(), "var", "scheduler-history");
const dayMs = 24 * 60 * 60 * 1000;

/** Persist only a bounded, non-sensitive reason; never write raw responses or exceptions. */
export function historyFailureReason(error: unknown): string {
  const text = error instanceof Error ? `${error.name} ${error.message}` : String(error ?? "");
  const code = text.match(/\b(?:ECONNRESET|ECONNREFUSED|ETIMEDOUT|EAI_AGAIN|ENOTFOUND|ECONNABORTED|ER_[A-Z_]+)\b/);
  if (code) return `错误代码：${code[0]}`;
  const http = text.match(/\bHTTP\s*(\d{3})\b/i);
  if (http) return `HTTP ${http[1]}`;
  if (text.includes("所有股票行情请求均失败")) return "所有股票行情请求均失败，请检查数据源";
  if (text.includes("尚未配置股票池") || text.includes("股票池为空")) return "股票池未配置或为空";
  if (/timeout|超时/i.test(text)) return "请求超时";
  return "执行失败，请检查服务端日志";
}

function isEntry(value: unknown): value is SchedulerHistoryEntry {
  if (!value || typeof value !== "object") return false;
  const item = value as Partial<SchedulerHistoryEntry>;
  return typeof item.id === "string" && typeof item.taskId === "string" &&
    typeof item.timestamp === "string" && Number.isFinite(Date.parse(item.timestamp)) &&
    ["start", "stop", "immediate", "manual-run", "scheduled"].includes(item.action || "") &&
    ["started", "success", "partial", "failure", "skipped"].includes(item.outcome || "");
}

async function prune(now: Date): Promise<void> {
  const today = now.toISOString().slice(0, 10);
  if (root.__stockWatchHistoryLastPrune === today) return;
  const cutoff = now.getTime() - SCHEDULER_HISTORY_DAYS * dayMs;
  const directory = historyDirectory();
  for (const item of await fs.readdir(directory, { withFileTypes: true })) {
    if (!item.isFile() || !/^\d{4}-\d{2}-\d{2}\.jsonl$/.test(item.name)) continue;
    const end = Date.parse(`${item.name.slice(0, 10)}T23:59:59.999Z`);
    if (Number.isFinite(end) && end < cutoff) await fs.unlink(path.join(directory, item.name));
  }
  root.__stockWatchHistoryLastPrune = today;
}

export function appendSchedulerHistory(input: Omit<SchedulerHistoryEntry, "id" | "timestamp">): Promise<void> {
  const now = new Date();
  const entry: SchedulerHistoryEntry = { ...input, id: randomUUID(), timestamp: now.toISOString() };
  const previous = root.__stockWatchHistoryPending ?? Promise.resolve();
  const pending = previous.catch(() => {}).then(async () => {
    const directory = historyDirectory();
    await fs.mkdir(directory, { recursive: true, mode: 0o700 });
    await prune(now);
    const file = path.join(directory, `${now.toISOString().slice(0, 10)}.jsonl`);
    const line = `${JSON.stringify(entry)}\n`;
    let size = 0;
    try {
      const stats = await fs.lstat(file);
      if (!stats.isFile() || stats.isSymbolicLink()) throw new Error("invalid history file");
      size = stats.size;
    } catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
    if (size + Buffer.byteLength(line) > MAX_HISTORY_FILE_BYTES) throw new Error("history daily limit reached");
    await fs.appendFile(file, line, { mode: 0o600 });
  });
  root.__stockWatchHistoryPending = pending;
  // History failures must not block or break the business task; avoid logging sensitive values.
  void pending.catch(() => {
    const day = new Date().toISOString().slice(0, 10);
    if (root.__stockWatchHistoryLastWriteWarning !== day) {
      root.__stockWatchHistoryLastWriteWarning = day;
      console.error("[scheduler-history] 写入历史记录失败或达到每日上限。");
    }
  });
  return pending;
}

export async function listSchedulerHistory(taskId: string, now = new Date()): Promise<SchedulerHistoryEntry[]> {
  await root.__stockWatchHistoryPending?.catch(() => {});
  const cutoff = now.getTime() - SCHEDULER_HISTORY_DAYS * dayMs;
  let files: string[];
  try { files = await fs.readdir(historyDirectory()); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return []; throw error; }
  const entries: SchedulerHistoryEntry[] = [];
  for (const name of files.filter((value) => /^\d{4}-\d{2}-\d{2}\.jsonl$/.test(value)).sort().reverse()) {
    const end = Date.parse(`${name.slice(0, 10)}T23:59:59.999Z`);
    if (!Number.isFinite(end) || end < cutoff) continue;
    const file = path.join(historyDirectory(), name);
    const stats = await fs.lstat(file);
    if (!stats.isFile() || stats.isSymbolicLink() || stats.size > MAX_HISTORY_FILE_BYTES) continue;
    const content = await fs.readFile(file, "utf8");
    for (const line of content.split("\n")) {
      try {
        const entry: unknown = JSON.parse(line);
        if (isEntry(entry) && entry.taskId === taskId && Date.parse(entry.timestamp) >= cutoff && Date.parse(entry.timestamp) <= now.getTime()) entries.push(entry);
      } catch { /* Ignore partial or malformed lines. */ }
    }
  }
  return entries.sort((a, b) => b.timestamp.localeCompare(a.timestamp)).slice(0, SCHEDULER_HISTORY_LIMIT);
}
