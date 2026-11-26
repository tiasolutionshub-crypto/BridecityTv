export interface ProgrammeDraftInput {
  title: string;
  description: string;
  category: string | null;
  startsAt: Date;
  endsAt: Date;
  timezone: string;
  capacity: number | null;
  visibility: 'public' | 'private';
  accessPolicy: 'open_guest' | 'registration' | 'invite_only';
  admissionPolicy: 'automatic' | 'waiting_room';
}

export class InvalidProgrammeInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidProgrammeInputError';
  }
}

export function validateProgrammeDraft(
  input: unknown
): ProgrammeDraftInput {
  if (
    typeof input !== 'object' ||
    input === null ||
    Array.isArray(input)
  ) {
    throw new InvalidProgrammeInputError(
      'Programme details must be an object'
    );
  }

  const body = input as Record<string, unknown>;

  const allowedFields = new Set([
    'title',
    'description',
    'category',
    'startsAt',
    'endsAt',
    'timezone',
    'capacity',
    'visibility',
    'accessPolicy',
    'admissionPolicy'
  ]);

  for (const key of Object.keys(body)) {
    if (!allowedFields.has(key)) {
      throw new InvalidProgrammeInputError(
        `Unsupported programme field: ${key}`
      );
    }
  }

  if (typeof body.title !== 'string') {
    throw new InvalidProgrammeInputError(
      'Programme title is required'
    );
  }

  const title = body.title.trim();

  if (title.length < 3 || title.length > 200) {
    throw new InvalidProgrammeInputError(
      'Programme title must contain 3 to 200 characters'
    );
  }

  const description =
    body.description === undefined
      ? ''
      : body.description;

  if (
    typeof description !== 'string' ||
    description.length > 10000
  ) {
    throw new InvalidProgrammeInputError(
      'Invalid programme description'
    );
  }

  const category =
    body.category === undefined || body.category === null
      ? null
      : body.category;

  if (
    category !== null &&
    (
      typeof category !== 'string' ||
      category.length > 100
    )
  ) {
    throw new InvalidProgrammeInputError(
      'Invalid programme category'
    );
  }

  function parseDate(value: unknown, field: string): Date {
    if (
      typeof value !== 'string' ||
      !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(value)
    ) {
      throw new InvalidProgrammeInputError(
        `${field} must be an ISO 8601 timestamp with timezone`
      );
    }

    const [yearPart, monthPart, dayPart] = value.split('T')[0]!.split('-');
    const year = Number(yearPart);
    const month = Number(monthPart);
    const day = Number(dayPart);
    const leapYear =
      year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
    const daysInMonth = [
      31, leapYear ? 29 : 28, 31, 30, 31, 30,
      31, 31, 30, 31, 30, 31
    ][month - 1];

    if (!daysInMonth || day < 1 || day > daysInMonth) {
      throw new InvalidProgrammeInputError(
        `Invalid ${field}`
      );
    }

    const date = new Date(value);

    if (Number.isNaN(date.getTime())) {
      throw new InvalidProgrammeInputError(
        `Invalid ${field}`
      );
    }

    return date;
  }

  const startsAt = parseDate(body.startsAt, 'startsAt');
  const endsAt = parseDate(body.endsAt, 'endsAt');

  if (endsAt.getTime() <= startsAt.getTime()) {
    throw new InvalidProgrammeInputError(
      'Programme end time must follow start time'
    );
  }

  const timezone =
    body.timezone === undefined
      ? 'Africa/Lagos'
      : body.timezone;

  if (
    typeof timezone !== 'string' ||
    timezone.length > 100
  ) {
    throw new InvalidProgrammeInputError(
      'Invalid programme timezone'
    );
  }

  try {
    new Intl.DateTimeFormat('en', {
      timeZone: timezone
    });
  } catch {
    throw new InvalidProgrammeInputError(
      'Unsupported programme timezone'
    );
  }

  const capacity =
    body.capacity === undefined || body.capacity === null
      ? null
      : body.capacity;

  if (
    capacity !== null &&
    (
      typeof capacity !== 'number' ||
      !Number.isSafeInteger(capacity) ||
      capacity <= 0 ||
      capacity > 2147483647
    )
  ) {
    throw new InvalidProgrammeInputError(
      'Invalid programme capacity'
    );
  }

  const visibility =
    body.visibility === undefined
      ? 'private'
      : body.visibility;

  if (
    visibility !== 'public' &&
    visibility !== 'private'
  ) {
    throw new InvalidProgrammeInputError(
      'Invalid programme visibility'
    );
  }

  const accessPolicy =
    body.accessPolicy === undefined
      ? 'invite_only'
      : body.accessPolicy;

  if (
    accessPolicy !== 'open_guest' &&
    accessPolicy !== 'registration' &&
    accessPolicy !== 'invite_only'
  ) {
    throw new InvalidProgrammeInputError(
      'Invalid programme access policy'
    );
  }

  const admissionPolicy =
    body.admissionPolicy === undefined
      ? 'waiting_room'
      : body.admissionPolicy;

  if (
    admissionPolicy !== 'automatic' &&
    admissionPolicy !== 'waiting_room'
  ) {
    throw new InvalidProgrammeInputError(
      'Invalid programme admission policy'
    );
  }

  if (
    visibility === 'private' &&
    accessPolicy !== 'invite_only'
  ) {
    throw new InvalidProgrammeInputError(
      'Private programmes must be invitation-only'
    );
  }

  if (
    visibility !== 'public' &&
    (
      accessPolicy === 'open_guest' ||
      accessPolicy === 'registration'
    )
  ) {
    throw new InvalidProgrammeInputError(
      'Open and registration access require public visibility'
    );
  }

  return {
    title,
    description,
    category,
    startsAt,
    endsAt,
    timezone,
    capacity,
    visibility,
    accessPolicy,
    admissionPolicy
  };
}
