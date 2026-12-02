import type { NextApiRequest, NextApiResponse } from "next";
import { readManualRsiResult } from "@/services/manualRsiResult";

export const dynamic = "force-dynamic";
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== "GET") { res.setHeader("Allow", ["GET"]); return res.status(405).json({ success: false }); }
  const taskId = req.query.taskId;
  if (typeof taskId !== "string" || !["rsi-watch-30m-a", "rsi-watch-60m-a"].includes(taskId)) return res.status(400).json({ success: false, error: "未知任务" });
  try { return res.status(200).json({ success: true, result: await readManualRsiResult(taskId) }); }
  catch { return res.status(503).json({ success: false, error: "任务结果暂不可用" }); }
}
