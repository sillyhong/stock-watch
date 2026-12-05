import type { NextApiRequest, NextApiResponse } from 'next';
import cron from 'node-cron';
import isEmpty from "lodash/isEmpty";
import { fetchUSRSI } from '@/pages/utils/fetchRSIAndSendEmail';
import dayjs from 'dayjs';
import { EKLT } from '@/pages/interface';
import { isUS30Or60MonitorOpen, US_MARKET_TIMEZONE } from '@/services/usMarketSchedule';

export const dynamic = 'force-dynamic';


let USTask: cron.ScheduledTask | null = null;
let scheduledRunInFlight = false;

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method === 'GET') {
    let rsiData: unknown;
    const immediateValue = Array.isArray(req.query?.isImmediately) ? req.query.isImmediately[0] : req.query?.isImmediately;
    const isImmediately = immediateValue === 'true' || immediateValue === '1';

    if (isEmpty(USTask)) {
      USTask = cron.schedule('*/30 * * * *', async () => {
        if (!isUS30Or60MonitorOpen()) return;
        if (scheduledRunInFlight) { console.warn('[30-rsi-watch:us] 上次任务仍在执行，跳过本次重叠触发。'); return; }
        scheduledRunInFlight = true;
        try { await fetchUSRSI({ klt: EKLT['30M'], currentDate: dayjs(), triggerType: 'scheduled' }); }
        catch { console.error('[30-rsi-watch:us] 定时任务执行失败。'); }
        finally { scheduledRunInFlight = false; }
      }, {
        timezone: US_MARKET_TIMEZONE,
        scheduled: true
      });

    }
    if(isImmediately) {
      rsiData = await fetchUSRSI({ klt: EKLT['30M'], sendEmail: false, triggerType: 'manual' });
    }
    res.status(200).json({
      message: 'US 30-minute RSI monitor ready.',
      schedule: '美东核心盘；2026-12-06 21:00 ET起按23/5时段运行（每日20:00-21:00暂停）',
      timezone: US_MARKET_TIMEZONE,
      data: rsiData,
    });
  } else if (req.method === 'DELETE') {
    if (USTask) {
      USTask.stop();
      USTask = null;
      res.status(200).json({ message: 'Cron job has been stopped.' });
    } else {
      res.status(400).json({ message: 'Cron job is not running.' });
    }
  } else {
    res.setHeader('Allow', ['GET', 'DELETE']);
    res.status(405).end(`Method ${req.method} Not Allowed`);
  }
}
