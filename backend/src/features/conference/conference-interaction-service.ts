export type InteractionKind = 'vote' | 'judging';
export type ResponseMode = 'single_choice' | 'multiple_choice' | 'score';
export type AnonymityMode = 'named' | 'anonymous';

export type VoteExercise = {
  id: string;
  kind: 'vote';
  responseMode: 'single_choice' | 'multiple_choice';
  anonymityMode: AnonymityMode;
  choices: string[];
  eligibleAdmissionIds: string[];
};

export type JudgingExercise = {
  id: string;
  kind: 'judging';
  responseMode: 'score';
  criteria: Array<{
    id: string;
    title: string;
    minimum: number;
    maximum: number;
    weight: number;
  }>;
  eligibleAdmissionIds: string[];
};

export type VotingChoiceResponse = {
  exerciseId: string;
  admissionId: string;
  choices: string[];
};

export type JudgingScoreResponse = {
  exerciseId: string;
  admissionId: string;
  scores: Array<{ criterionId: string; value: number }>;
};

export class ConferenceInteractionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConferenceInteractionError';
  }
}

export function validateVoteResponse(
  exercise: VoteExercise,
  response: VotingChoiceResponse
): void {
  if (exercise.id !== response.exerciseId) {
    throw new ConferenceInteractionError('Vote response exercise mismatch');
  }
  if (!exercise.eligibleAdmissionIds.includes(response.admissionId)) {
    throw new ConferenceInteractionError('Participant is not eligible to vote');
  }
  if (new Set(response.choices).size !== response.choices.length) {
    throw new ConferenceInteractionError('Duplicate choices are not allowed');
  }
  if (
    exercise.responseMode === 'single_choice' &&
    response.choices.length !== 1
  ) {
    throw new ConferenceInteractionError(
      'Single-choice voting requires exactly one choice'
    );
  }
  if (
    exercise.responseMode === 'multiple_choice' &&
    response.choices.length < 1
  ) {
    throw new ConferenceInteractionError(
      'Multiple-choice voting requires at least one choice'
    );
  }
  if (response.choices.some(choice => !exercise.choices.includes(choice))) {
    throw new ConferenceInteractionError('Vote choice is not available');
  }
}

export function validateJudgingResponse(
  exercise: JudgingExercise,
  response: JudgingScoreResponse
): void {
  if (exercise.id !== response.exerciseId) {
    throw new ConferenceInteractionError('Judging exercise mismatch');
  }
  if (!exercise.eligibleAdmissionIds.includes(response.admissionId)) {
    throw new ConferenceInteractionError('Participant is not eligible to judge');
  }

  const ids = new Set(response.scores.map(score => score.criterionId));
  if (ids.size !== response.scores.length) {
    throw new ConferenceInteractionError('Duplicate judging criteria are not allowed');
  }
  if (ids.size !== exercise.criteria.length) {
    throw new ConferenceInteractionError(
      'Every judging criterion requires exactly one score'
    );
  }

  for (const score of response.scores) {
    const criterion = exercise.criteria.find(
      candidate => candidate.id === score.criterionId
    );
    if (!criterion) {
      throw new ConferenceInteractionError('Judging criterion is not available');
    }
    if (
      !Number.isFinite(score.value) ||
      score.value < criterion.minimum ||
      score.value > criterion.maximum
    ) {
      throw new ConferenceInteractionError(
        'Judging score is outside the approved range'
      );
    }
  }
}

export function calculateJudgingTotal(
  exercise: JudgingExercise,
  response: JudgingScoreResponse
): number {
  validateJudgingResponse(exercise, response);

  return exercise.criteria.reduce((total, criterion) => {
    const score = response.scores.find(
      candidate => candidate.criterionId === criterion.id
    );
    if (!score) return total;
    const range = criterion.maximum - criterion.minimum;
    const normalized = range === 0
      ? 0
      : (score.value - criterion.minimum) / range;
    return total + normalized * criterion.weight;
  }, 0);
}
