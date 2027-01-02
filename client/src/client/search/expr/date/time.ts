import { isRecord } from '../array/operator';

const DAY_MILLISECONDS = 24 * 60 * 60 * 1000;

export type DateTimeParts = {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  millisecond: number;
};

export type DateOperatorOptions = {
  date: unknown;
  timezone?: unknown;
};

const partNames = [
  'year',
  'month',
  'day',
  'hour',
  'minute',
  'second',
] as const;

export function isRecordOperand(
  value: unknown,
): value is Record<string, unknown> {
  return isRecord(value);
}

export function dateFromUnknown(value: unknown): Date | null {
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value;
  }
  if (value === null || value === undefined) return null;
  if (typeof value === 'number' && Number.isFinite(value)) {
    return new Date(value);
  }
  if (typeof value === 'string') {
    const milliseconds = Date.parse(value);
    return Number.isNaN(milliseconds) ? null : new Date(milliseconds);
  }
  return null;
}

export function timezoneString(value: unknown): string {
  if (value === undefined) return 'UTC';
  if (typeof value !== 'string') {
    throw new Error('timezone must be a string');
  }
  return value === 'UTC' ? value : value;
}

export function timezoneOffset(
  date: Date,
  timezone: string,
): number {
  const fixed = fixedTimezoneOffset(timezone);
  if (fixed !== undefined) return fixed;

  const parts = dateTimeParts(date, timezone);
  const asUtc = Date.UTC(
    parts.year,
    parts.month - 1,
    parts.day,
    parts.hour,
    parts.minute,
    parts.second,
    parts.millisecond,
  );
  return asUtc - date.getTime();
}

export function dateTimeParts(
  date: Date,
  timezone = 'UTC',
): DateTimeParts {
  const fixed = fixedTimezoneOffset(timezone);
  if (fixed !== undefined) {
    return utcParts(new Date(date.getTime() + fixed));
  }

  const values: Record<string, number> = {};
  const formatter = new Intl.DateTimeFormat('en-US-u-ca-gregory-nu-latn', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  });
  for (const part of formatter.formatToParts(date)) {
    if (partNames.includes(part.type as typeof partNames[number])) {
      values[part.type] = Number(part.value);
    }
  }
  return {
    year: values.year,
    month: values.month,
    day: values.day,
    hour: values.hour,
    minute: values.minute,
    second: values.second,
    millisecond: date.getUTCMilliseconds(),
  };
}

export function dateFromTimeParts(
  parts: DateTimeParts,
  timezone = 'UTC',
): Date {
  const wallClock = Date.UTC(
    parts.year,
    parts.month - 1,
    parts.day,
    parts.hour,
    parts.minute,
    parts.second,
    parts.millisecond,
  );
  const fixed = fixedTimezoneOffset(timezone);
  if (fixed !== undefined) return new Date(wallClock - fixed);

  let timestamp = wallClock;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const next = wallClock - timezoneOffset(new Date(timestamp), timezone);
    if (next === timestamp) break;
    timestamp = next;
  }
  return new Date(timestamp);
}

export function addCalendar(
  date: Date,
  unit: string,
  amount: number,
  timezone = 'UTC',
): Date {
  if (unit === 'millisecond' || unit === 'second' || unit === 'minute' ||
      unit === 'hour') {
    const scale = {
      millisecond: 1,
      second: 1000,
      minute: 60 * 1000,
      hour: 60 * 60 * 1000,
    }[unit];
    return new Date(date.getTime() + amount * scale);
  }

  const parts = dateTimeParts(date, timezone);
  if (unit === 'day') parts.day += amount;
  else if (unit === 'week') parts.day += amount * 7;
  else if (unit === 'month') parts.month += amount;
  else if (unit === 'quarter') parts.month += amount * 3;
  else if (unit === 'year') parts.year += amount;
  else throw new Error(`invalid unit ${unit}`);
  return dateFromTimeParts(parts, timezone);
}

export function truncateCalendar(
  date: Date,
  unit: string,
  binSize: number,
  timezone: string,
  startOfWeek: string,
): Date {
  if (!Number.isInteger(binSize) || binSize <= 0) {
    throw new Error('binSize must be a positive integer');
  }

  const parts = dateTimeParts(date, timezone);
  if (unit === 'week') {
    const day = new Date(Date.UTC(parts.year, parts.month - 1, parts.day))
      .getUTCDay();
    const start = startOfWeekNumber(startOfWeek);
    parts.day -= (day - start + 7) % 7;
    parts.hour = 0;
    parts.minute = 0;
    parts.second = 0;
    parts.millisecond = 0;
  } else if (unit === 'day') {
    parts.hour = 0;
    parts.minute = 0;
    parts.second = 0;
    parts.millisecond = 0;
  } else if (unit === 'month') {
    parts.day = 1;
    parts.hour = 0;
    parts.minute = 0;
    parts.second = 0;
    parts.millisecond = 0;
  } else if (unit === 'hour') {
    parts.minute = 0;
    parts.second = 0;
    parts.millisecond = 0;
  } else if (unit === 'minute') {
    parts.second = 0;
    parts.millisecond = 0;
  } else if (unit === 'second') {
    parts.millisecond = 0;
  } else if (unit === 'millisecond') {
    // Already the smallest supported unit.
  } else {
    throw new Error(`invalid unit ${unit}`);
  }

  if (binSize > 1 && unit !== 'week') {
    const epoch = Date.UTC(1970, 0, 1);
    const value = dateFromTimeParts(parts, timezone).getTime();
    const unitSize = unitMilliseconds(unit);
    return new Date(value - ((value - epoch) % (unitSize * binSize)));
  }
  return dateFromTimeParts(parts, timezone);
}

export function differenceInUnit(
  start: Date,
  end: Date,
  unit: string,
  timezone = 'UTC',
): number {
  if (unit === 'millisecond' || unit === 'second' || unit === 'minute' ||
      unit === 'hour' || unit === 'week') {
    const scale = unitMilliseconds(unit);
    const difference = end.getTime() - start.getTime();
    return Math.trunc(difference / scale);
  }
  if (unit === 'day') {
    const startParts = dateTimeParts(start, timezone);
    const endParts = dateTimeParts(end, timezone);
    if (
      timezone !== 'UTC' &&
      timezoneOffset(start, timezone) === timezoneOffset(end, timezone)
    ) return 0;
    if (
      timezoneOffset(start, timezone) === timezoneOffset(end, timezone)
    ) {
      const utcStart = Date.UTC(
        start.getUTCFullYear(),
        start.getUTCMonth(),
        start.getUTCDate(),
      );
      const utcEnd = Date.UTC(
        end.getUTCFullYear(),
        end.getUTCMonth(),
        end.getUTCDate(),
      );
      return Math.trunc((utcEnd - utcStart) / DAY_MILLISECONDS);
    }
    const startDay = Date.UTC(
      startParts.year,
      startParts.month - 1,
      startParts.day,
    );
    const endDay = Date.UTC(
      endParts.year,
      endParts.month - 1,
      endParts.day,
    );
    return Math.trunc((endDay - startDay) / DAY_MILLISECONDS);
  }
  if (unit === 'month' || unit === 'quarter' || unit === 'year') {
    const startParts = dateTimeParts(start, timezone);
    const endParts = dateTimeParts(end, timezone);
    const months = (endParts.year - startParts.year) * 12 +
      endParts.month - startParts.month;
    return unit === 'year'
      ? Math.trunc(months / 12)
      : unit === 'quarter'
        ? Math.trunc(months / 3)
        : months;
  }
  throw new Error(`invalid unit ${unit}`);
}

export function isoParts(date: Date, timezone = 'UTC'): {
  isoWeekYear: number;
  isoWeek: number;
  isoDayOfWeek: number;
} {
  const parts = dateTimeParts(date, timezone);
  const local = new Date(Date.UTC(parts.year, parts.month - 1, parts.day));
  const day = local.getUTCDay() || 7;
  local.setUTCDate(local.getUTCDate() + 4 - day);
  const isoWeekYear = local.getUTCFullYear();
  const yearStart = new Date(Date.UTC(isoWeekYear, 0, 1));
  const isoWeek = Math.ceil(
    ((local.getTime() - yearStart.getTime()) / DAY_MILLISECONDS + 1) / 7,
  );
  return { isoWeekYear, isoWeek, isoDayOfWeek: day };
}

export function calendarWeek(date: Date, timezone = 'UTC'): number {
  const parts = dateTimeParts(date, timezone);
  const yearStart = new Date(Date.UTC(parts.year, 0, 1));
  const current = new Date(Date.UTC(parts.year, parts.month - 1, parts.day));
  return Math.floor(
    (
      Math.floor((current.getTime() - yearStart.getTime()) / DAY_MILLISECONDS) +
      yearStart.getUTCDay()
    ) / 7,
  );
}

export function dayOfYear(date: Date, timezone = 'UTC'): number {
  const parts = dateTimeParts(date, timezone);
  return Math.floor(
    (
      Date.UTC(parts.year, parts.month - 1, parts.day) -
      Date.UTC(parts.year, 0, 1)
    ) / DAY_MILLISECONDS,
  ) + 1;
}

export function calendarDateFromParts(
  parts: Partial<DateTimeParts>,
  timezone = 'UTC',
): Date {
  return dateFromTimeParts({
    year: parts.year!,
    month: parts.month ?? 1,
    day: parts.day ?? 1,
    hour: parts.hour ?? 0,
    minute: parts.minute ?? 0,
    second: parts.second ?? 0,
    millisecond: parts.millisecond ?? 0,
  }, timezone);
}

export function isoDateFromParts(
  year: number,
  week: number,
  dayOfWeek: number,
  rest: Partial<DateTimeParts>,
  timezone = 'UTC',
): Date {
  const januaryFourth = Date.UTC(year, 0, 4);
  const januaryFourthDay = new Date(januaryFourth).getUTCDay() || 7;
  const monday = new Date(
    januaryFourth - (januaryFourthDay - 1) * DAY_MILLISECONDS,
  );
  monday.setUTCDate(monday.getUTCDate() + (week - 1) * 7 + (dayOfWeek - 1));
  return dateFromTimeParts({
    year: monday.getUTCFullYear(),
    month: monday.getUTCMonth() + 1,
    day: monday.getUTCDate(),
    hour: rest.hour ?? 0,
    minute: rest.minute ?? 0,
    second: rest.second ?? 0,
    millisecond: rest.millisecond ?? 0,
  }, timezone);
}

export function evaluateChildren(
  operand: Record<string, unknown>,
): string[] {
  return Object.keys(operand);
}

function utcParts(date: Date): DateTimeParts {
  return {
    year: date.getUTCFullYear(),
    month: date.getUTCMonth() + 1,
    day: date.getUTCDate(),
    hour: date.getUTCHours(),
    minute: date.getUTCMinutes(),
    second: date.getUTCSeconds(),
    millisecond: date.getUTCMilliseconds(),
  };
}

function fixedTimezoneOffset(timezone: string): number | undefined {
  if (timezone === 'Z') return 0;
  const match = /^([+-])(\d{2}):?(\d{2})$/.exec(timezone);
  if (!match) return undefined;
  const hours = Number(match[2]);
  const minutes = Number(match[3]);
  if (hours > 23 || minutes > 59) {
    throw new Error(`invalid timezone ${timezone}`);
  }
  return (match[1] === '-' ? -1 : 1) *
    (hours * 60 + minutes) * 60 * 1000;
}

function startOfWeekNumber(value: string): number {
  const days = [
    'sunday',
    'monday',
    'tuesday',
    'wednesday',
    'thursday',
    'friday',
    'saturday',
  ];
  const index = days.indexOf(value);
  if (index < 0) throw new Error(`invalid startOfWeek ${value}`);
  return index;
}

function unitMilliseconds(unit: string): number {
  const values: Record<string, number> = {
    millisecond: 1,
    second: 1000,
    minute: 60 * 1000,
    hour: 60 * 60 * 1000,
    week: 7 * DAY_MILLISECONDS,
  };
  const value = values[unit];
  if (value === undefined) throw new Error(`invalid unit ${unit}`);
  return value;
}
