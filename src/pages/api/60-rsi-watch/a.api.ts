import type { NextApiRequest, NextApiResponse } from 'next';
import cron from 'node-cron';
import isEmpty from "lodash/isEmpty";
import { fetchARSI } from '@/pages/utils/fetchRSIAndSendEmail';
import dayjs from 'dayjs';
import { EKLT, type IRequestStats } from '@/pages/interface';
import { EReqType } from '@/pages/utils/config';
import { appendSchedulerHistory, historyFailureReason } from '@/services/schedulerHistory';
import { saveManualRsiResult } from '@/services/manualRsiResult';

export const dynamic = 'force-dynamic';

// 单只股票的请求失败时由数据获取层处理兜底，空信号不代表请求失败。
const executeRSIWithFallback = (klt: EKLT, currentDate: dayjs.Dayjs, onRequestStats: (stats: IRequestStats) => void) =>
  fetchARSI({ reqType: EReqType.EASY_MONEY, klt, currentDate, sendEmail: true, onRequestStats, triggerType: 'scheduled' });

let ATask: cron.ScheduledTask | null = null;
let AMorningTask: cron.ScheduledTask | null = null;
let rsiData: unknown;
let activeRun: "scheduled" | "manual" | null = null;

async function runScheduledRSI() {
  const taskId = "rsi-watch-60m-a";
  if (activeRun) {
    console.warn("[60-rsi-watch:a] 已有任务正在执行，跳过本次重叠触发。");
    void appendSchedulerHistory({ taskId, action: "scheduled", outcome: "skipped" });
    return;
  }
  activeRun = "scheduled";
  const startedAt = Date.now();
  let requestStats: IRequestStats | undefined;
  void appendSchedulerHistory({ taskId, action: "scheduled", outcome: "started" });
  console.info("[60-rsi-watch:a] 定时执行开始。");
  try {
    await executeRSIWithFallback(EKLT['60M'], dayjs(), (stats) => { requestStats = stats; });
    void appendSchedulerHistory({ taskId, action: "scheduled", outcome: requestStats?.failed ? "partial" : "success", durationMs: Date.now() - startedAt, ...(requestStats ? { requestStats } : {}) });
  } catch (error) {
    void appendSchedulerHistory({ taskId, action: "scheduled", outcome: "failure", durationMs: Date.now() - startedAt, reason: historyFailureReason(error), ...(requestStats ? { requestStats } : {}) });
    throw error;
  } finally {
    activeRun = null;
  }
}


function startBackgroundImmediate(): boolean {
  if (activeRun) return false;
  activeRun = "manual";
  const taskId = "rsi-watch-60m-a";
  const startedAt = Date.now();
  void appendSchedulerHistory({ taskId, action: "manual-run", outcome: "started" });
  void (async () => {
    let requestStats: IRequestStats | undefined;
    try {
      const data = await fetchARSI({ reqType: EReqType.EASY_MONEY, klt: EKLT['60M'], sendEmail: false, onRequestStats: (stats) => { requestStats = stats; }, triggerType: 'manual' });
      let resultSaved = true;
      try { await saveManualRsiResult(taskId, data); } catch { resultSaved = false; console.error("[60-rsi-watch:a] 无法保存手动结果。"); }
      void appendSchedulerHistory({ taskId, action: "manual-run", outcome: requestStats?.failed ? "partial" : "success", durationMs: Date.now() - startedAt, ...(requestStats ? { requestStats } : {}), ...(!resultSaved ? { reason: "行情已处理，但结果保存失败，请检查服务端日志" } : {}) });
    } catch (error) {
      const reason = historyFailureReason(error);
      void appendSchedulerHistory({ taskId, action: "manual-run", outcome: "failure", durationMs: Date.now() - startedAt, reason, ...(requestStats ? { requestStats } : {}) });
      console.error(`[60-rsi-watch:a] 手动任务失败：${reason}`);
    } finally {
      activeRun = null;
    }
  })();
  return true;
}

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method === 'GET') {
    const immediateValue = Array.isArray(req.query?.isImmediately) ? req.query.isImmediately[0] : req.query?.isImmediately;
    const isImmediately = immediateValue === 'true' || immediateValue === '1';
    if (isEmpty(ATask)) {
      ATask = cron.schedule('*/30 10-15 * * 1-5', async ()=>{
        try {
          await runScheduledRSI();
        } catch (error) {
          console.error(`[${dayjs().format('YYYY-MM-DD HH:mm:ss')}] 60分钟RSI任务执行失败:`, error);
        }
      }, {
        timezone: "Asia/Shanghai",
        scheduled: true
      });
    }

    if(isEmpty(AMorningTask)) {
      AMorningTask = cron.schedule('25 9 * * 1-5', async ()=>{
        try {
          await runScheduledRSI();
        } catch (error) {
          console.error(`[${dayjs().format('YYYY-MM-DD HH:mm:ss')}] 早盘RSI任务执行失败:`, error);
        }
      }, {
        timezone: "Asia/Shanghai",
        scheduled: true
      }); 
    }
    const backgroundValue = Array.isArray(req.query?.background) ? req.query.background[0] : req.query?.background;
    if (isImmediately && (backgroundValue === 'true' || backgroundValue === '1')) {
      if (!startBackgroundImmediate()) return res.status(409).json({ message: '该任务正在执行，请稍后查看任务历史。' });
      return res.status(202).json({ accepted: true, message: '任务已在后台启动，不发送邮件；请在任务历史中查看结果。' });
    }
    if(isImmediately) {
       rsiData = await fetchARSI({ reqType: EReqType.EASY_MONEY, klt: EKLT['60M'], sendEmail: false, triggerType: 'manual' })
      // const rsiData2 = await fetchARSI({ reqType: EReqType.FU_TU, klt: EKLT['30M'], sendEmail: false})
    }


    res.status(200).json({ message: 'Cron job set to check A RSI every 30 minutes.', data: rsiData });
  } else if (req.method === 'DELETE') {
    if (ATask || AMorningTask) {
      ATask?.stop();
      AMorningTask?.stop();
      ATask = null;
      AMorningTask = null;
      res.status(200).json({ message: 'Cron job has been stopped.' });
    } else {
      res.status(400).json({ message: 'Cron job is not running.' });
    }
  } else {
    res.setHeader('Allow', ['GET', 'DELETE']);
    res.status(405).end(`Method ${req.method} Not Allowed`);
  }
}
