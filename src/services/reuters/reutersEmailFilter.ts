import dayjs from 'dayjs';
import utc from 'dayjs/plugin/utc';
import timezone from 'dayjs/plugin/timezone';
import customParseFormat from 'dayjs/plugin/customParseFormat';
import type { IReutersEntriesByRegion, IReutersTitleEntry } from './types';

dayjs.extend(utc);
dayjs.extend(timezone);
dayjs.extend(customParseFormat);

export const REUTERS_EMAIL_DATE_FILTER = 'publishedAt:Asia/Shanghai:current-day:v1';

export function filterReutersEmailEntries(entries: IReutersEntriesByRegion, now: Date = new Date()): IReutersEntriesByRegion {
  const today = dayjs(now).tz('Asia/Shanghai').format('YYYY-MM-DD');
  const isToday = (entry: IReutersTitleEntry) => {
    if (typeof entry.publishedAt !== 'string' || !entry.publishedAt) return false;
    // Fetchers normalize publishedAt to Shanghai wall time, without an offset.
    const published = dayjs.utc(entry.publishedAt, 'YYYY-MM-DD HH:mm:ss', true);
    return published.isValid() && published.format('YYYY-MM-DD') === today;
  };
  return {
    us: entries.us.filter(isToday),
    china: entries.china.filter(isToday),
    iran: entries.iran.filter(isToday),
  };
}
