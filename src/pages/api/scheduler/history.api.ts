import type { NextApiRequest, NextApiResponse } from "next";
import { apiCatalog } from "@/config/apiCatalog";
import { listSchedulerHistory, SCHEDULER_HISTORY_DAYS, SCHEDULER_HISTORY_LIMIT } from "@/services/schedulerHistory";

export const dynamic = "force-dynamic";
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== "GET") {
    res.setHeader("Allow", ["GET"]);
    return res.status(405).json({ success: false, error: "Method not allowed" });
  }
  const taskId = req.query.taskId;
  if (typeof taskId !== "string" || !apiCatalog.some(task => task.id === taskId)) {
    return res.status(400).json({ success: false, error: "未知任务" });
  }
  try {
    const entries = await listSchedulerHistory(taskId);
    return res.status(200).json({ success: true, entries, retentionDays: SCHEDULER_HISTORY_DAYS, limit: SCHEDULER_HISTORY_LIMIT });
  } catch {
    return res.status(503).json({ success: false, error: "任务历史暂不可用" });
  }
}
