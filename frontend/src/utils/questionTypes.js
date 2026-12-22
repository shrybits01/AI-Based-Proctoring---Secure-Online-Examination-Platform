// Question types each exam type may contain. Mirrors ALLOWED_QUESTION_TYPES in backend/controllers/examController.js.
const ALLOWED_QUESTION_TYPES = {
  objective: ['objective', 'multiple_correct'],
  subjective: ['subjective'],
  both: ['objective', 'multiple_correct', 'subjective'],
};

export const QUESTION_TYPE_LABELS = {
  objective: 'Objective (Single Correct)',
  multiple_correct: 'Multiple Correct (*)',
  subjective: 'Subjective (Text Answer)',
};

export const getAllowedQuestionTypes = (examType) =>
  ALLOWED_QUESTION_TYPES[examType] || ALLOWED_QUESTION_TYPES.objective;

// True when an import response skipped rows for a rule (question limit, exam type, missing options).
export const importHadRuleSkips = (res) =>
  (res?.limitSkippedCount || 0) + (res?.typeSkippedCount || 0) + (res?.invalidSkippedCount || 0) > 0;
