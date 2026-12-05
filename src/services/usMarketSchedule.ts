import Holidays from 'date-holidays';

export const US_MARKET_TIMEZONE = 'America/New_York';
// Nasdaq 23/5 starts Sunday, December 6, 2026 at 21:00 ET (Monday 02:00 UTC).
export const US_23_HOUR_START_AT = Date.UTC(2026, 11, 7, 2, 0, 0);

export type USMarketSession = {
  marketDate: string;
  isTradingDay: boolean;
  isEarlyClose: boolean;
  openMinute: number;
  closeMinute: number;
};

type LocalMarketParts = {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  weekday: number;
  dateKey: string;
};

const exchangeCalendar = new Holidays('US');
const exchangeHolidayNames = new Set([
  "New Year's Day",
  'Martin Luther King Jr. Day',
  "Washington's Birthday",
  'Memorial Day',
  'Juneteenth National Independence Day',
  'Independence Day',
  'Labor Day',
  'Thanksgiving Day',
  'Christmas Day',
]);
const holidayDatesByYear = new Map<number, Set<string>>();

function getLocalParts(date: Date): LocalMarketParts {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: US_MARKET_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    weekday: 'short',
    hourCycle: 'h23',
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  const year = Number(values.year);
  const month = Number(values.month);
  const day = Number(values.day);
  const weekday = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(values.weekday);
  return {
    year,
    month,
    day,
    hour: Number(values.hour),
    minute: Number(values.minute),
    weekday,
    dateKey: `${values.year}-${values.month}-${values.day}`,
  };
}

function dateKey(year: number, month: number, day: number): string {
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function weekdayOf(date: string): number {
  return new Date(`${date}T00:00:00.000Z`).getUTCDay();
}

function addDays(date: string, days: number): string {
  const value = new Date(`${date}T00:00:00.000Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return dateKey(value.getUTCFullYear(), value.getUTCMonth() + 1, value.getUTCDate());
}

function easterSunday(year: number): string {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return dateKey(year, month, day);
}

function getExchangeHolidayDates(year: number): Set<string> {
  const cached = holidayDatesByYear.get(year);
  if (cached) return cached;

  const dates = new Set(
    exchangeCalendar.getHolidays(year)
      .filter((holiday) => holiday.type === 'public' && exchangeHolidayNames.has(holiday.name.replace(/ \(substitute day\)$/, '')))
      .map((holiday) => holiday.date.slice(0, 10)),
  );
  dates.add(addDays(easterSunday(year), -2));
  holidayDatesByYear.set(year, dates);
  return dates;
}

function nthWeekdayOfMonth(year: number, month: number, weekday: number, occurrence: number): string {
  const firstWeekday = weekdayOf(dateKey(year, month, 1));
  const firstOccurrence = 1 + ((weekday - firstWeekday + 7) % 7);
  return dateKey(year, month, firstOccurrence + (occurrence - 1) * 7);
}

function isEarlyCloseDate(parts: LocalMarketParts): boolean {
  const thanksgiving = nthWeekdayOfMonth(parts.year, 11, 4, 4);
  const date = parts.dateKey;
  const isWeekday = parts.weekday >= 1 && parts.weekday <= 5;

  const julyFourthWeekday = weekdayOf(dateKey(parts.year, 7, 4));
  const observedIndependenceDay = julyFourthWeekday === 6
    ? dateKey(parts.year, 7, 3)
    : julyFourthWeekday === 0
      ? dateKey(parts.year, 7, 5)
      : dateKey(parts.year, 7, 4);
  let dayBeforeIndependenceDay = addDays(observedIndependenceDay, -1);
  while (weekdayOf(dayBeforeIndependenceDay) === 0 || weekdayOf(dayBeforeIndependenceDay) === 6) {
    dayBeforeIndependenceDay = addDays(dayBeforeIndependenceDay, -1);
  }

  return isWeekday && (
    date === addDays(thanksgiving, 1)
    || (parts.month === 12 && parts.day === 24)
    || date === dayBeforeIndependenceDay
  );
}

export function getUSMarketSession(date: Date = new Date()): USMarketSession {
  const parts = getLocalParts(date);
  const isWeekday = parts.weekday >= 1 && parts.weekday <= 5;
  const isTradingDay = isWeekday && !getExchangeHolidayDates(parts.year).has(parts.dateKey);
  const isEarlyClose = isTradingDay && isEarlyCloseDate(parts);
  return {
    marketDate: parts.dateKey,
    isTradingDay,
    isEarlyClose,
    openMinute: 9 * 60 + 30,
    closeMinute: isEarlyClose ? 13 * 60 : 16 * 60,
  };
}

export function isUSMarketTradingDay(date: Date = new Date()): boolean {
  return getUSMarketSession(date).isTradingDay;
}

export function isUSRegularSessionOpen(date: Date = new Date()): boolean {
  const parts = getLocalParts(date);
  const session = getUSMarketSession(date);
  const currentMinute = parts.hour * 60 + parts.minute;
  return session.isTradingDay && currentMinute >= session.openMinute && currentMinute < session.closeMinute;
}

export function isUS23HourSessionOpen(date: Date = new Date()): boolean {
  if (date.getTime() < US_23_HOUR_START_AT) return false;

  const parts = getLocalParts(date);
  const currentMinute = parts.hour * 60 + parts.minute;
  const inTradingWindow = currentMinute < 20 * 60 || currentMinute >= 21 * 60;
  if (!inTradingWindow) return false;

  const tradeDate = currentMinute >= 21 * 60 ? addDays(parts.dateKey, 1) : parts.dateKey;
  const tradeWeekday = weekdayOf(tradeDate);
  return tradeWeekday >= 1 && tradeWeekday <= 5 && !getExchangeHolidayDates(Number(tradeDate.slice(0, 4))).has(tradeDate);
}

export function isUS30Or60MonitorOpen(date: Date = new Date()): boolean {
  return date.getTime() < US_23_HOUR_START_AT
    ? isUSRegularSessionOpen(date)
    : isUS23HourSessionOpen(date);
}

export function shouldRequestUSAllSessions(market: number, klt: number, date: Date = new Date(Date.now())): boolean {
  return date.getTime() >= US_23_HOUR_START_AT
    && [105, 106, 107].includes(market)
    && [30, 60].includes(klt);
}
