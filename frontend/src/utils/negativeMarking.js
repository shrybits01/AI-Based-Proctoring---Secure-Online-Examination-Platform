// Negative-marking helpers shared by the student pages.
// The configured value (e.g. 0.2) is always shown as-is; there is no fallback to 1.

// Penalty per wrong answer for an exam. Disabled, missing or invalid → 0.
export const getNegativeMarks = (exam) => {
  if (!exam?.allowNegativeMarking) return 0;
  const value = Number(exam.negativeMarks);
  return Number.isFinite(value) && value > 0 ? value : 0;
};

// Round to 2 decimals to avoid float drift (3 * 0.2 = 0.6000000000000001).
export const roundMarks = (value) => Math.round((Number(value) || 0) * 100) / 100;

// "0.2 marks", "1 mark", "0.25 marks"
export const formatMarks = (value) => {
  const rounded = roundMarks(value);
  return `${rounded} ${rounded === 1 ? 'mark' : 'marks'}`;
};
