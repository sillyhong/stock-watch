import type { NextApiRequest, NextApiResponse } from 'next';
import cron from 'node-cron';
import dayjs from 'dayjs';
import { EKLT, type IRequestStats } from '@/pages/interface';
import { EReqType } from '@/pages/utils/config';
import { fetchUSRSI } from '@/pages/utils/fetchRSIAndSendEmail';
import { appendSchedulerHistory, historyFailureReason } from '@/services/schedulerHistory';
import { saveManualRsiResult } from '@/services/manualRsiResult';
import { isUS23HourSessionOpen, US_MARKET_TIMEZONE } from '@/services/usMarketSchedule';

export const dynamic = 'force-dynamic';

const taskId = 'rsi-watch-60m-us';
let USTask: cron.ScheduledTask | null = null;
let activeRun: 'scheduled' | 'manual' | null = null;

async function runScheduledRSI(): Promise<void> {
  if (activeRun) {
    console.warn('[60-rsi-watch:us] 已有任务执行中，跳过本次触发。');
    void appendSchedulerHistory({ taskId, action: 'scheduled', outcome: 'skipped' });
    return;
  }

  activeRun = 'scheduled';
  const startedAt = Date.now();
  let requestStats: IRequestStats | undefined;
  void appendSchedulerHistory({ taskId, action: 'scheduled', outcome: 'started' });
  console.info('[60-rsi-watch:us] 定时执行开始。');
  try {
    await fetchUSRSI({
      reqType: EReqType.EASY_MONEY,
      klt: EKLT['60M'],
      currentDate: dayjs(),
      sendEmail: true,
      triggerType: 'scheduled',
      onRequestStats: (stats) => { requestStats = stats; },
    });
    void appendSchedulerHistory({
      taskId,
      action: 'scheduled',
      outcome: requestStats?.failed ? 'partial' : 'success',
      durationMs: Date.now() - startedAt,
      ...(requestStats ? { requestStats } : {}),
    });
  } catch (error) {
    const reason = historyFailureReason(error);
    void appendSchedulerHistory({ taskId, action: 'scheduled', outcome: 'failure', durationMs: Date.now() - startedAt, reason, ...(requestStats ? { requestStats } : {}) });
    console.error(`[60-rsi-watch:us] 定时任务失败：${reason}`);
  } finally {
    activeRun = null;
  }
}

function startBackgroundImmediate(): boolean {
  if (activeRun) return false;
  activeRun = 'manual';
  const startedAt = Date.now();
  void appendSchedulerHistory({ taskId, action: 'manual-run', outcome: 'started' });
  void (async () => {
    let requestStats: IRequestStats | undefined;
    try {
      const data = await fetchUSRSI({
        reqType: EReqType.EASY_MONEY,
        klt: EKLT['60M'],
        sendEmail: false,
        triggerType: 'manual',
        onRequestStats: (stats) => { requestStats = stats; },
      });
      try { await saveManualRsiResult(taskId, data); }
      catch { console.error('[60-rsi-watch:us] 手动结果保存失败。'); }
      void appendSchedulerHistory({ taskId, action: 'manual-run', outcome: requestStats?.failed ? 'partial' : 'success', durationMs: Date.now() - startedAt, ...(requestStats ? { requestStats } : {}) });
    } catch (error) {
      const reason = historyFailureReason(error);
      void appendSchedulerHistory({ taskId, action: 'manual-run', outcome: 'failure', durationMs: Date.now() - startedAt, reason, ...(requestStats ? { requestStats } : {}) });
      console.error(`[60-rsi-watch:us] 手动任务失败：${reason}`);
    } finally {
      activeRun = null;
    }
  })();
  return true;
}

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method === 'GET') {
    const immediateValue = Array.isArray(req.query.isImmediately) ? req.query.isImmediately[0] : req.query.isImmediately;
    const backgroundValue = Array.isArray(req.query.background) ? req.query.background[0] : req.query.background;
    const isImmediately = immediateValue === 'true' || immediateValue === '1';

    if (!USTask) {
      USTask = cron.schedule('5 * * * *', async () => {
        if (!isUS23HourSessionOpen()) return;
        await runScheduledRSI();
      }, { timezone: US_MARKET_TIMEZONE, scheduled: true });
    }

    if (isImmediately && (backgroundValue === 'true' || backgroundValue === '1')) {
      if (!startBackgroundImmediate()) return res.status(409).json({ message: '该任务正在执行，请稍后查看任务历史。' });
      return res.status(202).json({ accepted: true, message: '任务已在后台启动，不发送邮件；请在任务历史中查看结果。' });
    }

    const data = isImmediately
      ? await fetchUSRSI({ reqType: EReqType.EASY_MONEY, klt: EKLT['60M'], sendEmail: false, triggerType: 'manual' })
      : undefined;
    if (isImmediately) {
      try { await saveManualRsiResult(taskId, data); } catch { console.error('[60-rsi-watch:us] 手动结果保存失败。'); }
      void appendSchedulerHistory({ taskId, action: 'immediate', outcome: 'success' });
    }
    return res.status(200).json({
      message: 'US 60-minute RSI monitor ready.',
      schedule: '美东每小时第5分钟；2026-12-06 21:00 ET起按23/5时段运行',
      timezone: US_MARKET_TIMEZONE,
      activationAt: '2026-12-06T21:00:00-05:00',
      data,
    });
  }

  if (req.method === 'DELETE') {
    if (!USTask) return res.status(400).json({ message: 'Cron job is not running.' });
    USTask.stop();
    USTask = null;
    void appendSchedulerHistory({ taskId, action: 'stop', outcome: 'success' });
    return res.status(200).json({ message: 'US 60-minute RSI monitor stopped.' });
  }

  res.setHeader('Allow', ['GET', 'DELETE']);
  return res.status(405).end(`Method ${req.method} Not Allowed`);
}
