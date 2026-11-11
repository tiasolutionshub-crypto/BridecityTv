import {
  InvalidProgrammeInputError,
  validateProgrammeDraft,
  type ProgrammeDraftInput
} from './programme-validation';

export type ProgrammeEditInput = Partial<{
  title: string;
  description: string;
  category: string | null;
  startsAt: string;
  endsAt: string;
  timezone: string;
  capacity: number | null;
  visibility: 'public' | 'private';
  accessPolicy: 'open_guest' | 'registration' | 'invite_only';
  admissionPolicy: 'automatic' | 'waiting_room';
}>;

const editableFields = new Set([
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

export function validateProgrammeEdit(
  existing: ProgrammeDraftInput,
  changes: unknown
): ProgrammeDraftInput {
  if (
    typeof changes !== 'object' ||
    changes === null ||
    Array.isArray(changes)
  ) {
    throw new InvalidProgrammeInputError(
      'Programme changes must be an object'
    );
  }

  const patch = changes as Record<string, unknown>;
  const keys = Object.keys(patch);

  if (keys.length === 0) {
    throw new InvalidProgrammeInputError(
      'At least one programme field must be supplied'
    );
  }

  for (const key of keys) {
    if (!editableFields.has(key)) {
      throw new InvalidProgrammeInputError(
        `Programme field cannot be edited: ${key}`
      );
    }
  }

  const original = {
    title: existing.title,
    description: existing.description,
    category: existing.category,
    startsAt: existing.startsAt.toISOString(),
    endsAt: existing.endsAt.toISOString(),
    timezone: existing.timezone,
    capacity: existing.capacity,
    visibility: existing.visibility,
    accessPolicy: existing.accessPolicy,
    admissionPolicy: existing.admissionPolicy
  };

  return validateProgrammeDraft({
    ...original,
    ...patch
  });
}
