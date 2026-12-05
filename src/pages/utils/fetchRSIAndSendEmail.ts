/**
 * RSI数据获取和邮件发送主协调器 - fetchRSIAndSendEmail.ts
 * 
 * =========================== 重构说明 ===========================
 * 
 * 📅 重构时间: 2025-01-27
 * 🎯 重构目的: 将原本433行的单体文件重构为模块化架构，提升代码质量和可维护性
 * 
 * 🔄 主要改动:
 * 1. 代码行数: 433行 → 140行 (减少67%)
 * 2. 移除了大量未使用的导入 (原第1-16行)
 * 3. 提取了批量数据获取逻辑 → dataFetcher.ts
 * 4. 提取了RSI处理逻辑 → rsiProcessor.ts  
 * 5. 提取了邮件通知逻辑 → emailNotifier.ts
 * 6. 保留核心协调功能和公共API接口
 * 
 * 📈 重构前后对比:
 * 
 * 重构前 (433行):
 * ├── 数据获取 (139-267行) ❌ 复杂批处理逻辑
 * ├── RSI处理 (269-391行) ❌ 复杂业务逻辑  
 * ├── 邮件发送 (392-425行) ❌ 通知功能混杂
 * └── 协调逻辑 (剩余部分) ❌ 职责不清晰
 * 
 * 重构后 (140行):
 * ├── 核心协调功能 ✅ 职责清晰
 * ├── 公共API接口 ✅ 向后兼容
 * ├── 错误处理 ✅ 统一处理
 * └── 模块集成 ✅ 松耦合设计
 * 
 * 📦 新的模块架构:
 * 
 * fetchRSIAndSendEmail.ts (主协调器)
 * ├── dataFetcher.ts (数据获取)
 * ├── rsiProcessor.ts (RSI处理)  
 * ├── emailNotifier.ts (邮件通知)
 * └── rsiDatabaseSaver.ts (数据库保存) ⭐ 新增
 * 
 * 🚀 重构收益:
 * - 可维护性: 模块化设计，便于理解和修改
 * - 可测试性: 各模块独立，便于单元测试
 * - 可复用性: 模块可被其他功能复用
 * - 扩展性: 便于添加新功能或修改现有逻辑
 * - 类型安全: 改善了类型定义和错误处理
 * - 数据持久化: 新增RSI数据库存储功能 ⭐
 * 
 * 🔗 API兼容性:
 * - fetchUSRSI: 获取美股RSI数据 (保持不变)
 * - fetchARSI: 获取A股RSI数据 (保持不变)  
 * - fetchHKRSI: 获取港股RSI数据 (保持不变)
 * - fetchRSIAndSendEmail: 主要处理函数 (保持接口不变)
 * 
 * 🔄 数据库集成:
 * - 自动保存RSI分析结果到数据库
 * - 支持历史数据查询和统计分析
 * - 异步保存，不影响原有流程性能
 * 
 * =============================================================
 */

import dayjs, { Dayjs } from "dayjs";
import { EStockType, EKLT, IFetchUSRSIParams, IRequestStats } from "../interface";
import { IFutuStockInfo } from "../interface/futu";
import { FutuStockLists } from "./stockList";
import { getTaskStockSnapshot } from "@/services/stockPoolService";
import { BATCH_DELAY_RANGE, EReqType, PrePullDayConfig } from "./config";
import { sortByStockName } from "./sort";
import { batchFetchStockData, logRequestStatistics } from "./dataFetcher";
import { processRSIDataAsync } from "./rsiProcessor";
import { sendRSIEmailNotification } from "./emailNotifier";
import { finishTaskExecution, saveStockTaskResults, startTaskExecution } from '@/services/taskDataStore';
import { withTaskDataContext } from '@/services/taskDataContext';
import { getTaskTriggerType } from '@/services/taskTriggerContext';

// ================================= 核心函数 =================================

/**
 * 预处理函数：统一处理不同股票类型的RSI数据获取
 * @param params 请求参数
 * @returns RSI数据结果
 */
const prehandleFetch = async ({
  reqType = EReqType.EASY_MONEY,
  stockType,
  currentDate = dayjs(),
  sendEmail = true,
  klt,
  isBacktesting = false,
  onRequestStats,
  triggerType,
}: {
  reqType?: EReqType;
  stockType: EStockType;
  klt: number;
  currentDate?: Dayjs;
  sendEmail?: boolean;
  isBacktesting?: boolean;
  onRequestStats?: (stats: IRequestStats) => void;
  triggerType?: 'scheduled' | 'manual' | 'api';
}) => {
  const interval = klt === EKLT.DAY ? 'day' : `${klt}m`;
  const taskId = isBacktesting ? `backtrend-${interval}-${stockType.toLowerCase()}` : klt === EKLT.DAY ? `day-rsi-watch-${stockType.toLowerCase()}` : `rsi-watch-${interval}-${stockType.toLowerCase()}`;
  const taskType = isBacktesting ? 'BACKTREND' : 'RSI';
  const resolvedTriggerType = triggerType ?? getTaskTriggerType() ?? 'api';
  let executionStartedByProcessor = false;
  try {
    // 根据请求类型选择对应的股票列表
    const poolSnapshot = await getTaskStockSnapshot(taskId);
    const configuredStocks = poolSnapshot.stocks;
    if (!configuredStocks.length) throw new Error(`任务股票池为空: ${taskId}`);
    let stockLists: (string | IFutuStockInfo)[] = configuredStocks;
    if (reqType === EReqType.FU_TU) {
      const configuredCodes = new Set(configuredStocks.map((stock) => stock.split('.')[1]));
      const configuredCodeBySymbol = new Map(configuredStocks.map((stock) => [stock.split('.')[1].toUpperCase(), stock]));
      const legacyStocks = FutuStockLists[klt as keyof typeof FutuStockLists]?.[stockType] ?? [];
      stockLists = legacyStocks.flat().filter((stock) =>
        !!stock && typeof stock === 'object' && 'stockCode' in stock &&
        configuredCodes.has(String(stock.stockCode)) && !!stock.stockId && !!stock.quoteToken,
      ).map((stock) => ({
        ...stock,
        stockCode: configuredCodeBySymbol.get(String(stock.stockCode).toUpperCase()) ?? stock.stockCode,
        stockId: String(stock.stockId),
      }));
      console.log(`[${stockType}][${klt}] 富途旧映射匹配 ${stockLists.length}/${configuredCodes.size} 只；未匹配股票无法使用富途`);
      if (!stockLists.length) throw new Error(`富途没有可用的股票映射: ${taskId}`);
    }

    if (!stockLists) {
      throw new Error(`未找到对应的股票列表: reqType=${reqType}, klt=${klt}, stockType=${stockType}`);
    }

    executionStartedByProcessor = true;
    return await fetchRSIAndSendEmail({
      reqType,
      stockLists: stockLists as (string | IFutuStockInfo)[],
      currentDate,
      sendEmail,
      stockType,
      klt,
      isBacktesting,
      onRequestStats,
      taskContext: poolSnapshot,
      triggerType: resolvedTriggerType,
    });
  } catch (error) {
    if (!executionStartedByProcessor) {
      const executionId = await startTaskExecution({
        taskId,
        taskType,
        marketType: stockType,
        intervalCode: klt === EKLT.DAY ? 'DAY' : `${klt}M`,
        triggerType: resolvedTriggerType,
        requestedCount: 0,
      });
      await finishTaskExecution({
        executionId,
        status: 'FAILED',
        failureCount: 1,
        errorSummary: error instanceof Error ? error.message : String(error),
      });
    }
    console.error(`[${dayjs().format('YYYY-MM-DD HH:mm:ss')}][${stockType}][${klt}] 预处理失败:`, error);
    throw error;
  }
};

/**
 * 获取美股RSI数据
 */
export const fetchUSRSI = async (params: IFetchUSRSIParams) => {
  return prehandleFetch({ stockType: EStockType.US, ...params });
};

/**
 * 获取A股RSI数据
 */
export const fetchARSI = async (params: IFetchUSRSIParams) => {
  return prehandleFetch({ stockType: EStockType.A, ...params });
};

/**
 * 获取港股RSI数据
 */
export const fetchHKRSI = async (params: IFetchUSRSIParams) => {
  return prehandleFetch({ stockType: EStockType.HK, ...params });
};

/**
 * 主函数：获取RSI数据并发送邮件通知
 * 
 * 功能说明：
 * 1. 批量获取股票的K线数据
 * 2. 计算RSI指标
 * 3. 根据RSI阈值生成买卖建议
 * 4. 发送邮件通知
 * 5. 保存RSI数据到数据库 ⭐ 新增
 * 6. 支持回测模式
 * 
 * @param params 请求参数
 * @returns RSI分析结果数组
 */
export const fetchRSIAndSendEmail = async ({
  reqType,
  stockLists = [],
  currentDate = dayjs(),
  sendEmail = true,
  stockType,
  klt = EKLT['15M'],
  isBacktesting = false,
  batchDelayRange = BATCH_DELAY_RANGE,
  onRequestStats,
  taskContext,
  triggerType = getTaskTriggerType() ?? 'api',
}: {
  reqType: EReqType;
  stockLists: (string | IFutuStockInfo)[];
  stockType: EStockType;
  klt: EKLT;
  currentDate?: Dayjs;
  sendEmail?: boolean;
  isBacktesting?: boolean;
  batchDelayRange?: { min: number, max: number}
  onRequestStats?: (stats: IRequestStats) => void;
  taskContext?: { taskId: string; market: 'A' | 'HK' | 'US'; sources: string[]; version: number; categoriesByCode: Record<string, string[]> };
  triggerType?: 'scheduled' | 'manual' | 'api';
}) => {
  let executionId: number | null = null;
  let successCount = 0;
  let failureCount = 0;
  let resultCount = 0;
  let emailSent = false;
  try {
    // ================================= 数据获取 =================================
    const prePullDay = PrePullDayConfig[stockType][klt];
    const startFormatDay = dayjs(currentDate).subtract(prePullDay, 'day').format('YYYYMMDD');

    const taskId = taskContext?.taskId ?? `${isBacktesting ? 'backtrend' : klt === EKLT.DAY ? 'day-rsi-watch' : 'rsi-watch'}-${klt === EKLT.DAY ? 'day' : `${klt}m`}-${stockType.toLowerCase()}`;
    const taskType = isBacktesting ? 'BACKTREND' : 'RSI';
    executionId = await startTaskExecution({
      taskId,
      taskType,
      marketType: stockType,
      intervalCode: klt === EKLT.DAY ? 'DAY' : `${klt}M`,
      triggerType,
      poolSources: taskContext?.sources,
      poolVersion: taskContext?.version,
      requestedCount: stockLists.length,
    });
    const runContext = {
      executionId,
      taskId,
      taskType,
      marketType: stockType,
      intervalCode: klt === EKLT.DAY ? 'DAY' : `${klt}M`,
      categoriesByCode: taskContext?.categoriesByCode,
      persistenceErrors: [],
      persistenceFailureCount: { count: 0 },
    };

    const fetchResult = await withTaskDataContext(runContext, () => batchFetchStockData({
      reqType,
      stockLists,
      stockType: stockType.toString(),
      klt,
      startFormatDay,
      endFormatDay: dayjs(currentDate).format('YYYY-MM-DD'),
      batchDelayRange
    }));
    successCount = fetchResult.successfulRequestCount;
    failureCount = fetchResult.requestFailures.length;

    // 打印请求统计
    logRequestStatistics(reqType, fetchResult, stockType.toString(), klt);
    if (onRequestStats) {
      try { onRequestStats({ total: fetchResult.totalRequestCount, successful: fetchResult.successfulRequestCount, failed: fetchResult.requestFailures.length }); }
      catch { console.error("[rsi] 记录请求统计失败。"); }
    }
    if (fetchResult.totalRequestCount > 0 && fetchResult.successfulRequestCount === 0) {
      throw new Error('所有股票行情请求均失败，请检查东方财富和富途兜底日志');
    }

    // ================================= RSI数据处理 =================================
    const processResult = await withTaskDataContext(runContext, () => processRSIDataAsync({
      allResults: fetchResult.results,
      reqType,
      stockLists,
      stockType,
      klt,
      currentDate,
      isBacktesting
    }));

    const { rsiDataList, buyList, sellList } = processResult;
    const requestFailureCount = failureCount;
    const processingFailureCount = processResult.processingFailureCount ?? 0;
    const processingPartialCount = processResult.processingPartialCount ?? 0;
    successCount = Math.max(0, successCount - processingFailureCount - processingPartialCount);
    failureCount += processingFailureCount + processingPartialCount;
    resultCount = processResult.stockResults.length;
    await withTaskDataContext(runContext, () => saveStockTaskResults({
      executionId,
      taskId,
      taskType,
      marketType: stockType,
      intervalCode: klt === EKLT.DAY ? 'DAY' : `${klt}M`,
      categoriesByCode: taskContext?.categoriesByCode,
      rows: processResult.stockResults.map((row) => ({
        ...row,
        resultData: { ...row.resultData, isBacktesting, klt, reqType },
      })),
    }));


    // ================================= 邮件发送 =================================
    let emailError: string | null = null;
    if (sendEmail && (buyList.length > 0 || sellList.length > 0)) {
      try {
        await sendRSIEmailNotification({
          buyList,
          sellList,
          stockType,
          reqType,
          klt,
          currentDate,
          isBacktesting,
        });
        emailSent = true;
      } catch (caughtEmailError) {
        emailError = caughtEmailError instanceof Error ? caughtEmailError.message : String(caughtEmailError);
        console.error(`[${dayjs().format('YYYY-MM-DD HH:mm:ss')}] 邮件发送失败:`, emailError);
      }
    }

    await finishTaskExecution({
      executionId,
      status: emailError || failureCount ? (successCount > 0 || processingPartialCount > 0 ? 'PARTIAL' : 'FAILED') : 'SUCCESS',
      successCount,
      failureCount,
      resultCount,
      emailSent,
      sourceSummary: fetchResult.results.reduce<Record<string, number>>((summary, item) => {
        const source = (item as { source?: string })?.source ?? 'unknown';
        summary[source] = (summary[source] ?? 0) + 1;
        return summary;
      }, {} as Record<string, number>),
      errorSummary: [
        emailError ? `Email send failed: ${emailError}` : null,
        requestFailureCount ? fetchResult.requestFailures.slice(0, 10).map((failure) => `${failure.stockId}: ${failure.errorMessage}`).join('\n') : null,
        processResult.processingErrorSummary,
      ].filter(Boolean).join('\n') || null,
      persistenceErrors: runContext.persistenceErrors,
      persistenceFailureCount: runContext.persistenceFailureCount.count,
    });

    // ================================= 结果返回 =================================
    let finalRSIData = rsiDataList;
    if (isBacktesting) {
      finalRSIData = sortByStockName(rsiDataList);
    }

  console.log(`[${dayjs().format('YYYY-MM-DD HH:mm:ss')}][${stockType}][${klt}] 处理完成，返回${finalRSIData.length}条RSI数据`);
  return finalRSIData;

} catch (error) {
  await finishTaskExecution({ executionId, status: 'FAILED', successCount, failureCount: Math.max(1, failureCount), resultCount, errorSummary: error instanceof Error ? error.message : String(error), emailSent });
  console.error(`[${dayjs().format('YYYY-MM-DD HH:mm:ss')}][${stockType}][${klt}] 主流程执行失败:`, error);
  throw error;
}
};

/**
 * 获取RSI数据的完整处理结果（用于批量处理场景）
 * 
 * 🔄 **新数据流程设计**（2025-01-27 优化）:
 * 股票代码 → RSI处理 → HTML格式化（含真实代码） → 直接使用
 * 
 * 与 fetchRSIAndSendEmail 的区别：
 * - ✅ 返回完整的 { rsiDataList, buyList, sellList } 结构
 * - ✅ buyList 和 sellList 已包含真实的股票代码和完整HTML格式
 * - ✅ 适用于需要分别处理买入和卖出数据的场景（如 a-all.ts 批量处理）
 * - ✅ 避免数据丢失和重复解析，提高性能和可靠性
 * 
 * 📋 **使用场景**：
 * - a-all.ts: 全市场股票批量处理，需要收集多批次的买卖建议
 * - 其他需要直接访问格式化HTML数据的场景
 * 
 * @param params 请求参数（与 fetchRSIAndSendEmail 相同）
 * @returns 完整的RSI处理结果 { rsiDataList, buyList, sellList }
 */
export const fetchRSIDataWithDetails = async ({
  reqType,
  stockLists = [],
  currentDate = dayjs(),
  stockType,
  klt = EKLT['15M'],
  isBacktesting = false,
  batchDelayRange = BATCH_DELAY_RANGE,
  triggerType = getTaskTriggerType() ?? 'api',
  taskContext,
}: {
  reqType: EReqType;
  stockLists: (string | IFutuStockInfo)[];
  stockType: EStockType;
  klt: EKLT;
  currentDate?: Dayjs;
  isBacktesting?: boolean;
  batchDelayRange?: { min: number, max: number};
  triggerType?: 'scheduled' | 'manual' | 'api';
  taskContext?: {
    taskId: string;
    market: 'A' | 'HK' | 'US';
    sources: string[];
    version?: number;
    categoriesByCode: Record<string, string[]>;
    executionId?: number | null;
    manageExecution?: boolean;
    persistenceErrors?: string[];
    persistenceFailureCount?: { count: number };
    invalidKlineSummary?: { total: number; byKind: Record<string, number>; sampleStocks: string[]; logged?: boolean };
  };
}) => {
  const taskId = taskContext?.taskId ?? `${isBacktesting ? 'backtrend' : klt === EKLT.DAY ? 'day-rsi-watch' : 'rsi-watch'}-${klt === EKLT.DAY ? 'day' : `${klt}m`}-${stockType.toLowerCase()}`;
  const taskType = isBacktesting ? 'BACKTREND' : 'RSI';
  const intervalCode = klt === EKLT.DAY ? 'DAY' : `${klt}M`;
  const managesExecution = taskContext?.manageExecution !== false;
  const executionId = managesExecution
    ? await startTaskExecution({ taskId, taskType, marketType: stockType, intervalCode, triggerType, poolSources: taskContext?.sources, poolVersion: taskContext?.version, requestedCount: stockLists.length })
    : taskContext?.executionId ?? null;
  let successCount = 0;
  let failureCount = 0;
  try {
    // ================================= 数据获取 =================================
    const prePullDay = PrePullDayConfig[stockType][klt];
    const startFormatDay = dayjs(currentDate).subtract(prePullDay, 'day').format('YYYYMMDD');

    const runContext = {
      executionId,
      taskId,
      taskType,
      marketType: stockType,
      intervalCode,
      categoriesByCode: taskContext?.categoriesByCode,
      persistenceErrors: taskContext?.persistenceErrors ?? [],
      persistenceFailureCount: taskContext?.persistenceFailureCount ?? { count: 0 },
      invalidKlineSummary: taskContext?.invalidKlineSummary,
    };
    const fetchResult = await withTaskDataContext(runContext, () => batchFetchStockData({
      reqType,
      stockLists,
      stockType: stockType.toString(),
      klt,
      startFormatDay,
      endFormatDay: dayjs(currentDate).format('YYYY-MM-DD'),
      batchDelayRange
    }));

    // 打印请求统计
    logRequestStatistics(reqType, fetchResult, stockType.toString(), klt);
    successCount = fetchResult.successfulRequestCount;
    failureCount = fetchResult.requestFailures.length;
    if (fetchResult.totalRequestCount > 0 && fetchResult.successfulRequestCount === 0) {
      throw new Error('所有股票行情请求均失败，请检查东方财富和富途兜底日志');
    }

    // ================================= RSI数据处理 =================================
    const processResult = await withTaskDataContext(runContext, () => processRSIDataAsync({
      allResults: fetchResult.results,
      reqType,
      stockLists,
      stockType,
      klt,
      currentDate,
      isBacktesting
    }));
    const processingFailureCount = processResult.processingFailureCount ?? 0;
    const processingPartialCount = processResult.processingPartialCount ?? 0;
    successCount = Math.max(0, fetchResult.successfulRequestCount - processingFailureCount - processingPartialCount);
    failureCount += processingFailureCount + processingPartialCount;
    await withTaskDataContext(runContext, () => saveStockTaskResults({
      executionId,
      taskId,
      taskType,
      marketType: stockType,
      intervalCode,
      categoriesByCode: taskContext?.categoriesByCode,
      rows: processResult.stockResults.map((row) => ({ ...row, resultData: { ...row.resultData, isBacktesting, reqType } })),
    }));
    const sourceSummary = fetchResult.results.reduce<Record<string, number>>((summary, item) => {
      const source = (item as { source?: string })?.source ?? 'unknown';
      summary[source] = (summary[source] ?? 0) + 1;
      return summary;
    }, {});
    const errorSummary = [
      fetchResult.requestFailures.length ? fetchResult.requestFailures.slice(0, 10).map((failure) => `${failure.stockId}: ${failure.errorMessage}`).join('\n') : null,
      processResult.processingErrorSummary,
    ].filter(Boolean).join('\n') || null;
    if (managesExecution) {
      await finishTaskExecution({
        executionId,
        status: failureCount ? (successCount > 0 || processingPartialCount > 0 ? 'PARTIAL' : 'FAILED') : 'SUCCESS',
        successCount,
        failureCount,
        resultCount: processResult.stockResults.length,
        sourceSummary,
        errorSummary,
        persistenceErrors: runContext.persistenceErrors,
        persistenceFailureCount: runContext.persistenceFailureCount.count,
      });
    }

    console.log(`[${dayjs().format('YYYY-MM-DD HH:mm:ss')}][${stockType}][${klt}] 完整处理结果: rsiData=${processResult.rsiDataList.length}, buy=${processResult.buyList.length}, sell=${processResult.sellList.length}`);
    
    return {
      ...processResult,
      taskMetrics: {
        successCount,
        failureCount,
        partialCount: processingPartialCount,
        resultCount: processResult.stockResults.length,
        sourceSummary,
        errorSummary,
      },
    };

  } catch (error) {
    if (managesExecution) {
      await finishTaskExecution({ executionId, status: 'FAILED', successCount, failureCount: Math.max(1, failureCount), errorSummary: error instanceof Error ? error.message : String(error) });
    }
    console.error(`[${dayjs().format('YYYY-MM-DD HH:mm:ss')}][${stockType}][${klt}] RSI详细数据获取失败:`, error);
    throw error;
  }
};
