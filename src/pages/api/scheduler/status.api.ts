import type { NextApiRequest, NextApiResponse } from "next";
import { apiCatalog } from "@/config/apiCatalog";
import { listSchedulerStates, recordSchedulerAction } from "@/services/schedulerRegistry";
import { appendSchedulerHistory, historyFailureReason } from "@/services/schedulerHistory";

export const dynamic = "force-dynamic";

type StatusResponse = {
  success: boolean;
  data?: {
    tasks: ReturnType<typeof listSchedulerStates>;
    serverTime: string;
  };
  error?: string;
};

export default async function handler(req: NextApiRequest, res: NextApiResponse<StatusResponse>) {
  if (req.method === "GET") {
    return res.status(200).json({
      success: true,
      data: {
        tasks: listSchedulerStates(apiCatalog.map((task) => task.id)),
        serverTime: new Date().toISOString(),
      },
    });
  }

  if (req.method === "POST") {
    const { taskId, action, attemptedAction, historyOnly, message, error, durationMs } = req.body ?? {};
    const validAction = ["immediate", "start", "stop", "failure"].includes(action);

    if (typeof taskId !== "string" || !validAction) {
      return res.status(400).json({ success: false, error: "taskId or action is invalid" });
    }

    if (!apiCatalog.some((task) => task.id === taskId)) {
      return res.status(404).json({ success: false, error: "Unknown task" });
    }

    const state = historyOnly === true ? undefined : recordSchedulerAction({
      taskId,
      action,
      message: typeof message === "string" ? message : undefined,
      error: typeof error === "string" ? error : undefined,
      durationMs: typeof durationMs === "number" ? durationMs : undefined,
    });

    const historyAction = action === "failure" ? attemptedAction : action;
    if (["immediate", "start", "stop"].includes(historyAction)) {
      void appendSchedulerHistory({
        taskId,
        action: historyAction,
        outcome: action === "failure" ? "failure" : "success",
        ...(typeof durationMs === "number" && Number.isFinite(durationMs) && durationMs >= 0 ? { durationMs: Math.min(durationMs, 86_400_000) } : {}),
        ...(action === "failure" ? { reason: historyFailureReason(error) } : {}),
      });
    }

    return res.status(200).json({
      success: true,
      data: {
        tasks: state ? [state] : [],
        serverTime: new Date().toISOString(),
      },
    });
  }

  res.setHeader("Allow", ["GET", "POST"]);
  return res.status(405).json({ success: false, error: `Method ${req.method} Not Allowed` });
}
