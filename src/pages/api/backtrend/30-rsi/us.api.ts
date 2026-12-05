import type { NextApiRequest, NextApiResponse } from 'next';
import cron from 'node-cron';
import { runScheduledSerial } from '@/services/scheduledWorkQueue';
import isEmpty from "lodash/isEmpty";
import { fetchUSRSI } from '@/pages/utils/fetchRSIAndSendEmail';
import dayjs from 'dayjs';
import { EKLT } from '@/pages/interface';
import SchedulerService, { ISchedulerContext } from '@/services/schedulerService';
import { EJobType, EMarketType } from '@/services/models/SchedulerLog';
import { isUSMarketTradingDay, US_MARKET_TIMEZONE } from '@/services/usMarketSchedule';

export const dynamic = 'force-dynamic';

let USBacktrendTask: cron.ScheduledTask | null = null;

// 定时器执行函数（30分钟RSI回测）
async function executeScheduledUSBacktrendTask(): Promise<unknown[] | null> {
  const context: ISchedulerContext = {
    jobName: SchedulerService.generateJobName(EJobType.BACKTREND_30RSI, EMarketType.US),
    jobType: EJobType.BACKTREND_30RSI,
    marketType: EMarketType.US,
    apiPath: '/api/backtrend/30-rsi/us',
    cronExpression: '14 4 * * 1-5',
    isManual: false,
  };

  return await SchedulerService.executeWithLogging(context, async () => {
    console.log('🚀 开始执行美股30分钟RSI回测定时任务...');
    
    const results: unknown[] = [];
    
    try {
      // 执行美股30分钟RSI回测请求
      const usResult = await fetchUSRSI({
        klt: EKLT['30M'],
        currentDate: dayjs(),
        isBacktesting: true,
      });
      if (usResult) results.push(usResult);
    } catch (error) {
      console.error('美股30分钟RSI回测请求失败:', error);
      throw error;
    }

    console.log('✅ 美股30分钟RSI回测定时任务执行完成');
    return results;
  });
}

// 手动执行函数（带监控）
async function executeManualUSBacktrendTask(triggeredBy?: string): Promise<unknown> {
  const context: ISchedulerContext = {
    jobName: SchedulerService.generateJobName(EJobType.BACKTREND_30RSI, EMarketType.US),
    jobType: EJobType.BACKTREND_30RSI,
    marketType: EMarketType.US,
    apiPath: '/api/backtrend/30-rsi/us',
    cronExpression: '14 4 * * 1-5',
    isManual: true,
    triggeredBy,
  };

  return await SchedulerService.executeWithLogging(context, async () => {
    console.log('🔧 开始手动执行美股30分钟RSI回测任务...');
    
    const result = await fetchUSRSI({
      klt: EKLT['30M'],
      sendEmail: false,
      isBacktesting: true
    });

    console.log('✅ 美股30分钟RSI回测手动任务执行完成');
    return result;
  });
}

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const clientIP = req.headers['x-forwarded-for'] || req.connection.remoteAddress || 'unknown';
  const immediateValue = Array.isArray(req.query?.isImmediately) ? req.query.isImmediately[0] : req.query?.isImmediately;
  const isImmediately = immediateValue === 'true' || immediateValue === '1';
  
  if (req.method === 'GET') {
    let rsiData: unknown;
    console.log('isEmpty(USBacktrendTask)', isEmpty(USBacktrendTask));
    
    try {
      // 创建定时任务（如果不存在）
      if (isEmpty(USBacktrendTask)) {
        console.log('📅 创建美股30分钟RSI回测定时任务...');
        
        USBacktrendTask = cron.schedule('14 4 * * 1-5', async () => {
          if (!isUSMarketTradingDay()) return;
          try {
            await runScheduledSerial('backtest:US', executeScheduledUSBacktrendTask);
          } catch (error) {
            console.error('❌ 美股30分钟RSI回测定时任务执行失败:', error);
          }
        }, {
          timezone: US_MARKET_TIMEZONE,
          scheduled: true
        });

        console.log('✅ 美股30分钟RSI回测定时任务创建成功，将在美东工作日04:14执行');
      }
      
      // 执行手动任务
      if(isImmediately) {
        rsiData = await executeManualUSBacktrendTask(clientIP as string);
      }

      res.status(200).json({ 
        message: 'Cron job set to US [30]RSI backtrend every workday',
        schedule: '美东工作日 04:14',
        market: '美股',
        task_type: '30分钟RSI回测',
        data: rsiData,
        monitoring: {
          enabled: true,
          job_name: SchedulerService.generateJobName(EJobType.BACKTREND_30RSI, EMarketType.US),
          cron_description: SchedulerService.getCronDescription('14 4 * * 1-5'),
          timezone: US_MARKET_TIMEZONE,
        }
      });

    } catch (error) {
      console.error('❌ 美股30分钟RSI回测API执行失败:', error);
      res.status(500).json({ 
        message: 'Failed to execute US 30RSI backtrend task',
        error: error instanceof Error ? error.message : String(error)
      });
    }

  } else if (req.method === 'DELETE') {
    if (USBacktrendTask) {
      USBacktrendTask.stop();
      USBacktrendTask = null;
      console.log('🛑 美股30分钟RSI回测定时任务已停止');
      res.status(200).json({ message: 'Cron job has been stopped.' });
    } else {
      res.status(400).json({ message: 'Cron job is not running.' });
    }
  } else {
    res.setHeader('Allow', ['GET', 'DELETE']);
    res.status(405).end(`Method ${req.method} Not Allowed`);
  }
}
