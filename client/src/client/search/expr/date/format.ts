import {
  dateTimeParts,
  timezoneOffset,
  type DateTimeParts,
} from './time';

const FORMAT_PATTERN = /%[YmdHMSLz%]/g;

export function formatDate(
  date: Date,
  format: string,
  timezone: string,
): string {
  const parts = dateTimeParts(date, timezone);
  return format.replace(FORMAT_PATTERN, token =>
    formatToken(token, parts, date, timezone),
  );
}

export function parseDate(
  value: string,
  format: string,
  timezone: string,
): Date | null {
  const { pattern, groups } = parsePattern(format);
  const match = new RegExp(`^${pattern}$`).exec(value);
  if (!match) return null;

  const values: Partial<DateTimeParts> = {};
  groups.forEach((name, index) => {
    assignPart(values, name, Number(match[index + 1]));
  });
  return dateFromParsedParts(values, timezone);
}

function formatToken(
  token: string,
  parts: DateTimeParts,
  date: Date,
  timezone: string,
): string {
  if (token === '%%') return '%';
  if (token === '%z') return formatOffset(timezoneOffset(date, timezone));
  const value = {
    '%Y': parts.year,
    '%m': parts.month,
    '%d': parts.day,
    '%H': parts.hour,
    '%M': parts.minute,
    '%S': parts.second,
    '%L': parts.millisecond,
  }[token];
  const width = token === '%Y' ? 4 : token === '%L' ? 3 : 2;
  return String(value).padStart(width, '0');
}

function assignPart(
  values: Partial<DateTimeParts>,
  token: string,
  value: number,
): void {
  const field = {
    Y: 'year',
    m: 'month',
    d: 'day',
    H: 'hour',
    M: 'minute',
    S: 'second',
    L: 'millisecond',
  }[token];
  if (field !== undefined) {
    values[field as keyof DateTimeParts] = value;
  }
}

function dateFromParsedParts(
  parts: Partial<DateTimeParts>,
  timezone: string,
): Date | null {
  if (parts.year === undefined || parts.month === undefined ||
      parts.day === undefined) return null;
  const wallClock = Date.UTC(
    parts.year,
    parts.month - 1,
    parts.day,
    parts.hour ?? 0,
    parts.minute ?? 0,
    parts.second ?? 0,
    parts.millisecond ?? 0,
  );
  const asUtc = new Date(wallClock);
  let timestamp = wallClock;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    timestamp = wallClock - timezoneOffset(new Date(timestamp), timezone);
  }
  const result = new Date(timestamp);
  if (
    Number.isNaN(result.getTime()) ||
    (parts.month !== undefined && (
      parts.month < 1 || parts.month > 12
    )) ||
    (asUtc.getUTCMonth() + 1) !== parts.month ||
    asUtc.getUTCDate() !== parts.day
  ) return null;
  return result;
}

function formatOffset(offset: number): string {
  const sign = offset < 0 ? '-' : '+';
  const minutes = Math.abs(offset) / (60 * 1000);
  return `${sign}${String(Math.floor(minutes / 60)).padStart(2, '0')}${
    String(minutes % 60).padStart(2, '0')
  }`;
}

function parsePattern(format: string): {
  pattern: string;
  groups: string[];
} {
  let pattern = '';
  const groups: string[] = [];
  for (let index = 0; index < format.length; index += 1) {
    if (format[index] === '%' && index + 1 < format.length &&
        /[YmdHMSLz%]/.test(format[index + 1])) {
      const token = format[index + 1];
      index += 1;
      if (token === '%') pattern += '%';
      else if (token === 'z') pattern += '[+-]\\d{4}|Z';
      else {
        groups.push(token);
        pattern += token === 'Y'
          ? '(\\d{4})'
          : token === 'L'
            ? '(\\d{3})'
            : '(\\d{2})';
      }
    } else {
      pattern += format[index].replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    }
  }
  return { pattern, groups };
}
