import type { NextApiRequest, NextApiResponse } from 'next';
import cron from 'node-cron';
import isEmpty from "lodash/isEmpty";
import { fetchUSRSI } from '@/pages/utils/fetchRSIAndSendEmail';
import dayjs from 'dayjs';
import { EKLT } from '@/pages/interface';

export const dynamic = 'force-dynamic';


let USTask: cron.ScheduledTask | null = null;
let scheduledRunInFlight = false;

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method === 'GET') {
    let rsiData: unknown;
    const immediateValue = Array.isArray(req.query?.isImmediately) ? req.query.isImmediately[0] : req.query?.isImmediately;
    const isImmediately = immediateValue === 'true' || immediateValue === '1';

    if (isEmpty(USTask)) {
      USTask = cron.schedule('*/30 22-23,0-4 * * 1-5', async () => {
        if (scheduledRunInFlight) { console.warn('[30-rsi-watch:us] 上次任务仍在执行，跳过本次重叠触发。'); return; }
        scheduledRunInFlight = true;
        try { await fetchUSRSI({ klt: EKLT['30M'], currentDate: dayjs() }); }
        catch { console.error('[30-rsi-watch:us] 定时任务执行失败。'); }
        finally { scheduledRunInFlight = false; }
      }, {
        timezone: "Asia/Shanghai",
        scheduled: true
      });

      if(isImmediately) {
        rsiData = await fetchUSRSI({ klt: EKLT['30M'], sendEmail: false})
      }
    }
    res.status(200).json({ message: 'Cron job set to check US RSI every 30 minutes.',data: rsiData });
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
