export function resolvedTimezone(timezone: string | null | undefined): string {
  if (timezone) {
    try {
      new Intl.DateTimeFormat('en', { timeZone: timezone }).format();
      return timezone;
    } catch {
      // Fall through to UTC for an invalid stored or legacy timezone.
    }
  }
  return 'UTC';
}

function zonedParts(date: Date, timezone: string): {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
} {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23'
  }).formatToParts(date);

  const values: Record<string, number> = {};
  for (const part of parts) {
    if (part.type !== 'literal') values[part.type] = Number(part.value);
  }

  return {
    year: values.year,
    month: values.month,
    day: values.day,
    hour: values.hour,
    minute: values.minute,
    second: values.second
  };
}

export function formatProgrammeDate(
  value: string | null | undefined,
  timezone: string | null | undefined
): string {
  if (!value) return 'Schedule unavailable';
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return 'Schedule unavailable';

  return new Intl.DateTimeFormat(undefined, {
    timeZone: resolvedTimezone(timezone),
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    second: '2-digit'
  }).format(date);
}

export function programmeDateToLocalInput(
  value: string,
  timezone: string | null | undefined
): string {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '';

  const zone = resolvedTimezone(timezone);
  const parts = zonedParts(date, zone);
  return [
    String(parts.year).padStart(4, '0'),
    '-',
    String(parts.month).padStart(2, '0'),
    '-',
    String(parts.day).padStart(2, '0'),
    'T',
    String(parts.hour).padStart(2, '0'),
    ':',
    String(parts.minute).padStart(2, '0')
  ].join('');
}

export function localInputToProgrammeIso(
  value: string,
  timezone: string | null | undefined
): Date {
  const match =
    /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(value);
  if (!match) return new Date(NaN);

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6] ?? '0');
  const desired = Date.UTC(year, month - 1, day, hour, minute, second);
  const zone = resolvedTimezone(timezone);
  let candidate = desired;

  for (let iteration = 0; iteration < 4; iteration += 1) {
    const actual = zonedParts(new Date(candidate), zone);
    const represented = Date.UTC(
      actual.year,
      actual.month - 1,
      actual.day,
      actual.hour,
      actual.minute,
      actual.second
    );
    const adjustment = desired - represented;
    if (adjustment === 0) break;
    candidate += adjustment;
  }

  return new Date(candidate);
}
