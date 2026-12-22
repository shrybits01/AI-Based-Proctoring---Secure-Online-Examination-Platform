// Result helpers shared by the student and teacher result pages.
// The server is the source of truth: these only read stored values, with fallbacks for
// submissions saved before per-question marks / pass mark existed.
import { roundMarks } from './negativeMarking';

export const DEFAULT_PASSING_PERCENTAGE = 40;

const firstValidPercentage = (...values) => {
  for (const v of values) {
    const n = Number(v);
    if (v !== null && v !== undefined && v !== '' && Number.isFinite(n) && n >= 0 && n <= 100) return n;
  }
  return DEFAULT_PASSING_PERCENTAGE;
};

// "1.4", "2", "-0.6"
export const formatScore = (value) => String(roundMarks(value));

// Summary of one submission: score, total marks, percentage, pass mark, passed, pending count.
export const getSubmissionResult = (sub) => {
  const answers = Array.isArray(sub?.answers) ? sub.answers : [];
  const score = roundMarks(sub?.score);
  const totalMarks = Number(sub?.totalMarks) > 0 ? roundMarks(sub.totalMarks) : Number(sub?.totalQuestions) || 0;
  const passingPercentage = firstValidPercentage(sub?.passingPercentage, sub?.examId?.passingPercentage);
  const storedPct = Number(sub?.percentage);
  const percentage = Math.max(0, roundMarks(
    sub?.percentage !== undefined && sub?.percentage !== null && Number.isFinite(storedPct)
      ? storedPct
      : totalMarks > 0 ? (Math.max(0, score) / totalMarks) * 100 : 0
  ));
  const passed = typeof sub?.passed === 'boolean' ? sub.passed : percentage >= passingPercentage;
  const pendingReviewCount = Number.isFinite(Number(sub?.pendingReviewCount)) && sub?.pendingReviewCount !== undefined
    ? Number(sub.pendingReviewCount)
    : answers.filter((a) => a.pendingReview).length;
  return { score, totalMarks, percentage, passingPercentage, passed, pendingReviewCount };
};

// unattempted | pending | correct | incorrect
export const getAnswerStatus = (answer) => {
  if (!answer || !answer.isAttempted) return 'unattempted';
  if (answer.pendingReview) return 'pending';
  return answer.isCorrect ? 'correct' : 'incorrect';
};

export const ANSWER_STATUS_LABEL = {
  correct: 'Correct',
  incorrect: 'Incorrect',
  pending: 'Pending review',
  unattempted: 'Unattempted',
};

// Answer for a question, matched by questionId (never by questionIndex = shuffled position).
export const findAnswerForQuestion = (answers, questionId) =>
  (answers || []).find((a) => a.questionId && String(a.questionId) === String(questionId));

// Selected option ids of an answer as strings (objective or multiple-correct).
export const getSelectedOptionIds = (answer) => {
  if (!answer) return [];
  if (Array.isArray(answer.selectedOptionIds) && answer.selectedOptionIds.length > 0) {
    return answer.selectedOptionIds.map(String);
  }
  return answer.selectedOptionId ? [String(answer.selectedOptionId)] : [];
};

// Counts from stored fields, falling back to counting answers for legacy submissions.
export const getAnswerCounts = (sub) => {
  const answers = Array.isArray(sub?.answers) ? sub.answers : [];
  const count = (status) => answers.filter((a) => getAnswerStatus(a) === status).length;
  const hasStored = sub?.totalMarks !== undefined && sub?.totalMarks !== null;
  return {
    correct: hasStored ? Number(sub.correctCount) || 0 : count('correct'),
    incorrect: hasStored ? Number(sub.incorrectCount) || 0 : count('incorrect'),
    unattempted: hasStored ? Number(sub.unattemptedCount) || 0 : count('unattempted'),
    pending: hasStored ? Number(sub.pendingReviewCount) || 0 : count('pending'),
  };
};
