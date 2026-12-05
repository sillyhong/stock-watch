import { promises as fs } from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";

const resultTasks = new Set(["rsi-watch-30m-a", "rsi-watch-60m-a", "rsi-watch-60m-us"]);
const ttlMs = 24 * 60 * 60 * 1000;
const maxBytes = 512 * 1024;
type ManualResult = { finishedAt: string; data: string[]; totalCount: number; truncated: boolean };
const directory = () => path.join(process.cwd(), "var", "scheduler-results");

function resultFile(taskId: string): string {
  if (!resultTasks.has(taskId)) throw new Error("Unknown result task");
  return path.join(directory(), `${taskId}.json`);
}

function sanitize(line: string): string {
  let text = line.slice(0, 1000).replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[已隐藏]");
  for (const [key, value] of Object.entries(process.env)) {
    if (/(?:SMTP|EMAIL|PASSWORD|SECRET|TOKEN)/i.test(key) && value && value.length >= 4) text = text.split(value).join("[已隐藏]");
  }
  return text;
}

export async function saveManualRsiResult(taskId: string, value: unknown): Promise<void> {
  const file = resultFile(taskId);
  if (!Array.isArray(value) || !value.every(item => typeof item === "string")) throw new Error("Unexpected RSI result");
  const data: string[] = [];
  let used = 0;
  let lineTruncated = false;
  for (const item of value) {
    if (item.length > 1000) lineTruncated = true;
    const safe = sanitize(item);
    const size = Buffer.byteLength(JSON.stringify(safe)) + 1;
    if (used + size > maxBytes - 2048) break;
    data.push(safe); used += size;
  }
  const record: ManualResult = { finishedAt: new Date().toISOString(), data, totalCount: value.length, truncated: lineTruncated || data.length < value.length };
  await fs.mkdir(directory(), { recursive: true, mode: 0o700 });
  const temporary = `${file}.${randomUUID()}.tmp`;
  try {
    await fs.writeFile(temporary, JSON.stringify(record), { mode: 0o600, flag: "wx" });
    await fs.rename(temporary, file);
  } finally { await fs.unlink(temporary).catch(() => {}); }
}

export async function readManualRsiResult(taskId: string): Promise<ManualResult | null> {
  const file = resultFile(taskId);
  try {
    const stat = await fs.lstat(file);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > maxBytes) throw new Error("Invalid result file");
    const record: ManualResult = JSON.parse(await fs.readFile(file, "utf8"));
    const time = Date.parse(record.finishedAt);
    if (!Number.isFinite(time) || time > Date.now() || Date.now() - time > ttlMs) return null;
    if (!Array.isArray(record.data) || !record.data.every(item => typeof item === "string") || !Number.isSafeInteger(record.totalCount) || typeof record.truncated !== "boolean") throw new Error("Invalid result data");
    return record;
  } catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return null; throw error; }
}
