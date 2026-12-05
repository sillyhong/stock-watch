import type { NextApiRequest, NextApiResponse } from 'next';
import cron from 'node-cron';
import isEmpty from "lodash/isEmpty";
import { fetchHKRSI } from '@/pages/utils/fetchRSIAndSendEmail';
import dayjs from 'dayjs';
import { EKLT } from '@/pages/interface';
import { EReqType } from '@/pages/utils/config';

export const dynamic = 'force-dynamic';


let HTask: cron.ScheduledTask | null = null;

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method === 'GET') {
    let rsiData: any
    console.log('isEmpty(HTask)',isEmpty(HTask))
    if (isEmpty(HTask)) {
      HTask = cron.schedule('05 */5 9-16 * * 1-5', ()=>{
        fetchHKRSI({
          reqType: EReqType.EASY_MONEY,
          klt: EKLT['5M'],
          currentDate: dayjs(),
          triggerType: 'scheduled',
        })
      }, {
        timezone: "Asia/Shanghai",
        scheduled: true
      });
    }

    res.status(200).json({ message: `Cron job set to check HK RSI every 5 minutes.`, data: rsiData });
  } else if (req.method === 'DELETE') {
    if (HTask) {
      HTask.stop();
      HTask = null;
      res.status(200).json({ message: 'Cron job has been stopped.' });
    } else {
      res.status(400).json({ message: 'Cron job is not running.' });
    }
  } else {
    res.setHeader('Allow', ['GET', 'DELETE']);
    res.status(405).end(`Method ${req.method} Not Allowed`);
  }
}
