import type { NextApiRequest, NextApiResponse } from 'next';
import cron from 'node-cron';
import isEmpty from "lodash/isEmpty";
import { fetchARSI } from '@/pages/utils/fetchRSIAndSendEmail';
import dayjs from 'dayjs';
import { EKLT, type IRequestStats } from '@/pages/interface';
import { EReqType } from '@/pages/utils/config';
import { appendSchedulerHistory, historyFailureReason } from '@/services/schedulerHistory';

export const dynamic = 'force-dynamic';

// 单只股票的请求失败时由数据获取层处理兜底，空信号不代表请求失败。
const executeRSIWithFallback = (klt: EKLT, currentDate: dayjs.Dayjs, onRequestStats: (stats: IRequestStats) => void) =>
  fetchARSI({ reqType: EReqType.EASY_MONEY, klt, currentDate, sendEmail: true, onRequestStats });

let ATask: cron.ScheduledTask | null = null;
let AMorningTask: cron.ScheduledTask | null = null;
let rsiData: unknown;
let scheduledRunInFlight = false;

async function runScheduledRSI() {
  const taskId = "rsi-watch-60m-a";
  if (scheduledRunInFlight) {
    console.warn("[60-rsi-watch:a] 上次任务仍在执行，跳过本次重叠触发。");
    void appendSchedulerHistory({ taskId, action: "scheduled", outcome: "skipped" });
    return;
  }
  scheduledRunInFlight = true;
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
    scheduledRunInFlight = false;
  }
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
    if(isImmediately) {
       rsiData = await fetchARSI({ reqType: EReqType.EASY_MONEY, klt: EKLT['60M'], sendEmail: false})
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
