import Exam from "../models/Exam.js";
import ExamSubmission from "../models/ExamSubmission.js";
import User from "../models/User.js";
import CheatingLog, { summarizeAttemptViolations } from "../models/CheatingLog.js";
import mongoose from "mongoose";
import asyncHandler from "../middleware/asyncHandler.js";
import { GoogleGenerativeAI } from "@google/generative-ai";
import { assertThirdEyeReadyForQuestions, assertThirdEyeVerifiedForSubmit } from "../utils/thirdEye.js";
import { isExamOwner, assertExamOwner } from "../utils/examOwner.js";

// --- Seeded Shuffle Helpers (Fisher-Yates + Mulberry32) ---
function getSeedFromString(str) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h = Math.imul(h ^ str.charCodeAt(i), 16777619);
  }
  return h >>> 0;
}

function mulberry32(seed) {
  return function() {
    let t = seed += 0x6D2B79F5;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
}

function seededShuffle(array, seedString) {
  const seed = getSeedFromString(seedString);
  const prng = mulberry32(seed);
  const shuffled = [...array];
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(prng() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  return shuffled;
}

// --- Negative marking helpers ---
// Validates the teacher-entered penalty. Returns the number to store, or null when invalid.
// Disabled → 0. Enabled → must be a finite number > 0 (e.g. 0.2), stored exactly as entered.
function parseNegativeMarks(allowNegativeMarking, negativeMarks) {
  if (!allowNegativeMarking) return 0;
  const value = Number(negativeMarks);
  return Number.isFinite(value) && value > 0 ? value : null;
}

// Penalty per wrong answer for grading. No silent fallback to 1: a missing/invalid value deducts 0.
function getNegativeMarks(exam) {
  if (!exam?.allowNegativeMarking) return 0;
  const value = Number(exam.negativeMarks);
  return Number.isFinite(value) && value > 0 ? value : 0;
}

// Round marks to 2 decimals to avoid float drift (e.g. 2 - 3 * 0.2 = 1.4000000000000001).
const roundMarks = (value) => Math.round((Number(value) || 0) * 100) / 100;

// --- Grading helpers ---
const idStr = (value) => (value === null || value === undefined ? "" : String(value));
const isCorrectOption = (opt) => opt?.isCorrect === true || opt?.isCorrect === "true";
const DEFAULT_PASSING_PERCENTAGE = 40;
// Exam fields populated on submissions so result pages can show marks / pass mark / penalty.
const SUBMISSION_EXAM_FIELDS = "examName totalQuestions duration allowNegativeMarking negativeMarks passingPercentage";

// Marks available for a question (default 1 when missing/invalid).
const questionMaxMarks = (question) => {
  const marks = Number(question?.marks);
  return Number.isFinite(marks) && marks > 0 ? marks : 1;
};

const getPassingPercentage = (...candidates) => {
  for (const value of candidates) {
    const n = Number(value);
    if (value !== null && value !== undefined && value !== "" && Number.isFinite(n) && n >= 0 && n <= 100) return n;
  }
  return DEFAULT_PASSING_PERCENTAGE;
};

// Sets correctness + marks on one answer. Wrong answers lose the exam's penalty.
function applyVerdict(answer, isCorrect, penaltyPerWrong) {
  answer.isCorrect = !!isCorrect;
  answer.pendingReview = false;
  answer.marksAwarded = isCorrect ? questionMaxMarks({ marks: answer.maxMarks }) : -penaltyPerWrong;
}

// Status of a stored answer: unattempted | pending | correct | incorrect.
const answerStatus = (answer) => {
  if (!answer.isAttempted) return "unattempted";
  if (answer.pendingReview) return "pending";
  return answer.isCorrect ? "correct" : "incorrect";
};

// Recomputes submission totals from the per-answer marks (single source for submit + teacher grading).
function summarizeAnswers(answers, passingPercentage) {
  let score = 0, totalMarks = 0, negative = 0;
  const counts = { correct: 0, incorrect: 0, unattempted: 0, pending: 0 };
  for (const answer of answers) {
    totalMarks += Number(answer.maxMarks) || 0;
    const marks = Number(answer.marksAwarded) || 0;
    score += marks;
    if (marks < 0) negative -= marks;
    counts[answerStatus(answer)]++;
  }
  score = roundMarks(score);
  totalMarks = roundMarks(totalMarks);
  const percentage = totalMarks > 0 ? roundMarks((Math.max(0, score) / totalMarks) * 100) : 0;
  const pass = getPassingPercentage(passingPercentage);
  return {
    score,
    totalMarks,
    percentage,
    passingPercentage: pass,
    passed: percentage >= pass,
    correctCount: counts.correct,
    incorrectCount: counts.incorrect,
    unattemptedCount: counts.unattempted,
    pendingReviewCount: counts.pending,
    negativeMarksApplied: roundMarks(negative),
  };
}

// Gemini verdict for a subjective answer: true / false, or null when unavailable (no key, error, unclear reply).
async function aiGradeSubjective(questionText, expected, given) {
  if (!process.env.GEMINI_API_KEY) return null;
  try {
    const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY);
    const model = genAI.getGenerativeModel({
      model: "gemini-2.5-flash",
      systemInstruction: "You are a rigid Exam AI Grader. Evaluate if the student's answer accurately captures the core concept of the expected answer. Be fairly strict but accept synonyms. Output EXACTLY 'TRUE' if correct or 'FALSE' if incorrect.",
    });
    const result = await model.generateContent(`Question: ${questionText}\nExpected Answer: ${expected}\nStudent Answer: ${given}`);
    const reply = (result.response.text() || "").trim().toUpperCase();
    if (reply.startsWith("TRUE")) return true;
    if (reply.startsWith("FALSE")) return false;
    return null;
  } catch (error) {
    console.error("AI auto-grader failed:", error.message);
    return null;
  }
}

// --- Question limit / ownership helpers ---
// `totalQuestions` is the maximum size of the exam's question bank. Returns a whole number >= 1, or null when invalid.
const parseQuestionLimit = (value) => {
  const n = Number(value);
  return Number.isInteger(n) && n >= 1 ? n : null;
};

// Optional "questions per student": undefined → not sent; null → all questions; a whole number >= 1; NaN → invalid.
const parseQuestionsPerStudent = (value) => {
  if (value === undefined) return undefined;
  if (value === null || value === "") return null;
  const n = Number(value);
  return Number.isInteger(n) && n >= 1 ? n : NaN;
};

// Validates questionsPerStudent against the question limit (400 otherwise). Returns null or the number.
function validateQuestionsPerStudent(parsed, limit, res) {
  if (parsed === null || parsed === undefined) return parsed;
  if (Number.isNaN(parsed)) {
    res.status(400);
    throw new Error("Questions per student must be a whole number of at least 1, or empty for all questions");
  }
  if (limit !== null && parsed > limit) {
    res.status(400);
    throw new Error(`Questions per student (${parsed}) can't be more than the question bank size (${limit})`);
  }
  return parsed;
}

// Number of questions on one student's paper: the whole bank, capped by the bank limit (legacy banks
// can be above it) and by the optional questionsPerStudent. Shared by getQuestions, submitExam and counts.
const paperSize = (exam, bankSize) =>
  Math.min(bankSize, parseQuestionLimit(exam.totalQuestions) ?? bankSize, parseQuestionLimit(exam.questionsPerStudent) ?? bankSize);

// Free slots in the question bank (Infinity when the exam has no valid limit, e.g. legacy data).
const availableQuestionSlots = (exam) => {
  const limit = parseQuestionLimit(exam.totalQuestions);
  return limit === null ? Infinity : Math.max(0, limit - (exam.questions?.length || 0));
};

// Only the exam's creator (or an admin) may change its questions or settings, or read its
// answer key, submissions and analytics: isExamOwner / assertExamOwner in utils/examOwner.js.

// Teacher read endpoints: load the exam (fields in `select`) and require ownership (404 / 403).
async function findOwnedExamForRead(examId, req, res, select = "createdBy") {
  const exam = await Exam.findById(examId).select(select).lean();
  if (!exam) {
    res.status(404);
    throw new Error("Exam not found");
  }
  assertExamOwner(exam, req, res, "view");
  return exam;
}

// Message part for questions dropped because the bank is full.
const limitSkipNote = (count, exam) =>
  count > 0 ? ` ${count} skipped: question limit of ${exam.totalQuestions} reached.` : "";

// --- Exam type / question type helpers ---
// objective exam → choice questions only (single or multiple correct); subjective exam → text answers only; both → any.
const EXAM_TYPES = ["objective", "subjective", "both"];
const QUESTION_TYPES = ["objective", "multiple_correct", "subjective"];
const ALLOWED_QUESTION_TYPES = {
  objective: ["objective", "multiple_correct"],
  subjective: ["subjective"],
  both: QUESTION_TYPES,
};
const EXAM_TYPE_LABELS = { objective: "objective-only", subjective: "subjective-only", both: "objective + subjective" };
const QUESTION_TYPE_LABELS = { objective: "objective", multiple_correct: "multiple-correct", subjective: "subjective" };

const examTypeOf = (examOrType) => {
  const t = typeof examOrType === "string" ? examOrType : examOrType?.examType;
  return EXAM_TYPES.includes(t) ? t : "objective";
};
const isQuestionTypeAllowed = (exam, type) => ALLOWED_QUESTION_TYPES[examTypeOf(exam)].includes(type);
const storedQuestionType = (question) => (QUESTION_TYPES.includes(question?.type) ? question.type : "objective");

// "an objective-only exam" / "a subjective-only exam"
const examTypePhrase = (examType) => {
  const label = EXAM_TYPE_LABELS[examTypeOf(examType)];
  return `${/^[aeiou]/.test(label) ? "an" : "a"} ${label} exam`;
};
const questionTypeError = (exam, type) =>
  `${QUESTION_TYPE_LABELS[type] || type} questions are not allowed in ${examTypePhrase(exam)}.`;

// Free-form type text from CSV/JSON/AI imports. Untyped rows: with choices → objective (multiple-correct when
// the answer key marks several options), without → subjective.
function resolveImportType(rawType, options) {
  const t = (rawType ?? "").toString().toLowerCase().trim();
  if (t.includes("sub") || t.includes("theory") || t.includes("essay")) return "subjective";
  if (t.includes("multi") || t.includes("checkbox")) return "multiple_correct";
  if (t) return "objective";
  if (options.length === 0) return "subjective";
  return options.filter(isCorrectOption).length > 1 ? "multiple_correct" : "objective";
}

const filledOptions = (options) =>
  (Array.isArray(options) ? options : []).filter((o) => typeof o?.optionText === "string" && o.optionText.trim());
const countFilledOptions = (options) => filledOptions(options).length;

// Import answer key → option positions (0-based). Accepts a letter ("B"), a number ("2"), a list
// ("A,C", "1 and 3", ["A","C"]) or the option's own text. Returns [] when nothing in it matches an option.
function parseAnswerKey(raw, optionTexts) {
  const whole = (Array.isArray(raw) ? raw.join(",") : String(raw ?? "")).trim();
  if (!whole) return [];
  const tokens = whole.split(/\s*(?:[,;/|&+]|\band\b)\s*|\s+/i).filter(Boolean);
  const positions = tokens.map((token) => {
    const letter = token.toUpperCase();
    if (/^[A-Z]$/.test(letter)) return letter.charCodeAt(0) - 65;
    if (/^\d+$/.test(token)) return parseInt(token, 10) - 1;
    return -1;
  });
  if (positions.length > 0 && positions.every((p) => p >= 0 && p < optionTexts.length)) {
    return [...new Set(positions)];
  }
  // Not a letter/number key: the answer may be the option text itself.
  const byText = optionTexts.findIndex((text) => text.trim().toLowerCase() === whole.toLowerCase());
  return byText >= 0 ? [byText] : [];
}

// Answer-key check shared by manual add and every import. Returns null when the question is gradable.
// Single-answer (objective) questions need exactly one correct option, multiple-correct at least one.
function answerKeyProblem(type, options) {
  if (type === "subjective") return null;
  const correct = filledOptions(options).filter(isCorrectOption).length;
  if (correct === 0) return "noAnswer";
  if (type === "objective" && correct > 1) return "severalCorrect";
  return null;
}
const ANSWER_KEY_ERRORS = {
  noAnswer: "Mark the correct option (choice questions need an answer key).",
  severalCorrect: "A single-answer question can have only one correct option. Use the multiple-correct type for several.",
};

// Splits parsed import rows into ones the exam accepts and per-reason skip counts.
function filterImportByExamType(exam, rows) {
  const accepted = [];
  const typeSkipped = {};
  const invalid = { fewOptions: 0, noAnswer: 0, severalCorrect: 0 };
  for (const row of rows) {
    if (!isQuestionTypeAllowed(exam, row.type)) {
      typeSkipped[row.type] = (typeSkipped[row.type] || 0) + 1;
      continue;
    }
    if (row.type !== "subjective") {
      if (countFilledOptions(row.options) < 2) { invalid.fewOptions++; continue; }
      const problem = answerKeyProblem(row.type, row.options);
      if (problem) { invalid[problem]++; continue; }
      row.options = filledOptions(row.options);
    }
    accepted.push(row);
  }
  const typeSkippedCount = Object.values(typeSkipped).reduce((a, b) => a + b, 0);
  const invalidSkipped = invalid.fewOptions + invalid.noAnswer + invalid.severalCorrect;
  const parts = Object.entries(typeSkipped).map(([type, n]) => `${n} ${QUESTION_TYPE_LABELS[type] || type}`);
  let note = "";
  if (typeSkippedCount) note += ` ${parts.join(" + ")} question(s) skipped: this exam is ${EXAM_TYPE_LABELS[examTypeOf(exam)]}.`;
  if (invalid.fewOptions) note += ` ${invalid.fewOptions} skipped: choice questions need at least 2 options.`;
  if (invalid.noAnswer) note += ` ${invalid.noAnswer} skipped: no correct option (missing answer, or the answer matches no option).`;
  if (invalid.severalCorrect) note += ` ${invalid.severalCorrect} skipped: single-answer question with several correct options (use type "multiple_correct").`;
  return { accepted, typeSkippedCount, invalidSkippedCount: invalidSkipped, note };
}

// --- Student assignment helpers ---
// allowedUsers: [] = all students (incl. future registrations). Otherwise lowercase emails / university IDs / user IDs.
// Legacy data may contain "all"/"ALL", which also means all students.
const ALL_STUDENTS_TOKENS = new Set(["all", "*"]);
const normalizeAssignee = (value) =>
  typeof value === "string" || typeof value === "number" ? String(value).trim().toLowerCase() : "";

// Parses the teacher's list (array, or a comma / semicolon / newline separated string): trimmed, lowercase, deduped.
function parseAllowedUsers(raw) {
  const list = Array.isArray(raw) ? raw : typeof raw === "string" ? raw.split(/[,;\n]/) : [];
  return [...new Set(list.map(normalizeAssignee).filter(Boolean))];
}

// Validates the assignment from a create/update body. Returns { list, mode }: the list to store
// ([] = all students) and the mode to store on the exam.
// studentAccess: "all" | "registered" | "custom" | undefined (older clients: empty list = all).
// "registered" = every student registered right now (stored as user IDs, so later registrations get no
// access). When an exam that is already "registered" is saved again, its list is kept as it was.
const STUDENT_ACCESS_MODES = ["all", "registered", "custom"];
const MAX_ASSIGNEES = 2000;

async function resolveAssignment(body, res, existingExam = null) {
  const { studentAccess } = body;
  if (studentAccess !== undefined && !STUDENT_ACCESS_MODES.includes(studentAccess)) {
    res.status(400);
    throw new Error("studentAccess must be 'all', 'registered' or 'custom'");
  }
  if (studentAccess === "all") return { list: [], mode: "all" };

  if (studentAccess === "registered") {
    if (existingExam?.studentAccess === "registered" && (existingExam.allowedUsers || []).length > 0) {
      return { list: parseAllowedUsers(existingExam.allowedUsers), mode: "registered" };
    }
    const students = await User.find({ role: "student" }).select("_id").lean();
    if (students.length === 0) {
      res.status(400);
      throw new Error("No students are registered yet. Choose 'All Students (including future registrations)' instead.");
    }
    if (students.length > MAX_ASSIGNEES) {
      res.status(400);
      throw new Error(`Too many students (maximum ${MAX_ASSIGNEES}). Choose 'All Students' instead.`);
    }
    return { list: students.map((s) => String(s._id)), mode: "registered" };
  }

  const list = parseAllowedUsers(body.allowedUsers);
  if (list.some((v) => ALL_STUDENTS_TOKENS.has(v))) return { list: [], mode: "all" };
  if (studentAccess === "custom" && list.length === 0) {
    res.status(400);
    throw new Error("Select at least one student, or choose 'All Students'.");
  }
  if (list.length > MAX_ASSIGNEES) {
    res.status(400);
    throw new Error(`Too many students in the list (maximum ${MAX_ASSIGNEES}).`);
  }
  return { list, mode: list.length ? "custom" : "all" };
}

const isAssignedToAll = (exam) => {
  const list = (exam.allowedUsers || []).map(normalizeAssignee).filter(Boolean);
  return list.length === 0 || list.some((v) => ALL_STUDENTS_TOKENS.has(v));
};

// Case-insensitive match on email, university ID or user ID (never on name: names are not unique).
function isExamAssignedTo(exam, student) {
  if (isAssignedToAll(exam)) return true;
  if (!student) return false;
  const list = new Set((exam.allowedUsers || []).map(normalizeAssignee));
  return [student.email, student.universityId, student._id]
    .map((v) => normalizeAssignee(v === null || v === undefined ? "" : String(v)))
    .some((key) => key && list.has(key));
}

export function assertStudentAssigned(exam, req, res) {
  if (req.user?.role === "student" && !isExamAssignedTo(exam, req.user)) {
    res.status(403);
    throw new Error("You are not authorized to take this exam");
  }
}

// Exam time window (students only). Questions are served only between liveDate and deadDate.
// A student who starts just before deadDate still gets the full duration, so submissions are
// accepted until deadDate + duration + a short network grace period.
const SUBMIT_GRACE_MS = 5 * 60 * 1000;
// Third Eye exams: after the phone first connects the student gets up to 5 min to position it,
// with the exam timer paused (TestPage), so the last submission can come that much later.
const THIRD_EYE_SETUP_MS = 5 * 60 * 1000;

// Last moment a submission is accepted (null = no end date).
const submissionClosesAt = (exam) => {
  const end = toTime(exam.deadDate);
  if (end === null) return null;
  const durationMs = Math.max(0, Number(exam.duration) || 0) * 60 * 1000;
  return end + durationMs + SUBMIT_GRACE_MS + (exam.requiresThirdEye ? THIRD_EYE_SETUP_MS : 0);
};

const toTime = (value) => {
  const time = value ? new Date(value).getTime() : NaN;
  return Number.isFinite(time) ? time : null;
};

export function assertExamWindow(exam, req, res, { forSubmit = false } = {}) {
  if (req.user?.role !== "student") return;
  const now = Date.now();
  const start = toTime(exam.liveDate);
  const end = toTime(exam.deadDate);

  if (start !== null && now < start) {
    res.status(403);
    throw new Error(`This exam has not started yet. It opens at ${new Date(start).toISOString()}.`);
  }
  if (end === null) return;

  const closesAt = forSubmit ? submissionClosesAt(exam) : end;
  if (now > closesAt) {
    res.status(403);
    throw new Error(forSubmit ? "The submission window for this exam has closed." : "This exam has ended.");
  }
}

// Registered students matching a custom list, plus the entries that match nobody (typos or not registered yet).
async function findAssignedStudents(list) {
  const ids = list.filter((v) => /^[0-9a-f]{24}$/.test(v));
  const students = await User.find({
    role: "student",
    $or: [{ email: { $in: list } }, { universityId: { $in: list } }, { _id: { $in: ids } }],
  })
    .collation({ locale: "en", strength: 2 }) // case-insensitive universityId match
    .select("_id email universityId")
    .lean();
  const matchedKeys = new Set(
    students.flatMap((s) => [s.email, s.universityId, s._id].filter(Boolean).map((v) => normalizeAssignee(String(v))))
  );
  return { students, unmatched: list.filter((v) => !matchedKeys.has(v)) };
}

// Number of questions a student is served (paperSize). Lets pages show the count
// without fetching the questions (ExamDetails must not load them before Third Eye is connected).
async function attachQuestionCounts(exams) {
  if (exams.length === 0) return exams;
  const counts = await Exam.aggregate([
    { $match: { _id: { $in: exams.map((e) => e._id) } } },
    { $project: { bank: { $size: { $ifNull: ["$questions", []] } } } },
  ]);
  const bankById = new Map(counts.map((c) => [String(c._id), c.bank]));
  return exams.map((exam) => ({ ...exam, questionCount: paperSize(exam, bankById.get(String(exam._id)) || 0) }));
}

// Removes the answer key from questions sent to students.
const stripAnswerKey = (question) => {
  const { correctAnswerText, ...rest } = question;
  return {
    ...rest,
    options: (question.options || []).map(({ isCorrect, ...opt }) => opt),
  };
};

// The question bank can't change while students may be taking the exam: from liveDate until the
// last submission is accepted (same window as assertExamWindow's submit check). submitExam rebuilds
// each student's paper from the bank, so adding/deleting questions (or changing the question limit)
// would change or break attempts in progress. Before and after that window, edits are free (past
// submissions keep their own question copies).
function assertQuestionBankEditable(exam, res, action = "Questions can't be added or deleted") {
  const now = Date.now();
  const start = toTime(exam.liveDate);
  if (start === null || now < start) return;
  const closesAt = submissionClosesAt(exam);
  if (closesAt !== null && now > closesAt) return;
  const margin = exam.requiresThirdEye ? "10 min" : "5 min";
  const until = closesAt === null
    ? ""
    : ` You can change them again after ${new Date(closesAt).toISOString().replace("T", " ").slice(0, 16)} UTC (end date + exam duration + ${margin}).`;
  res.status(409);
  throw new Error(`${action} while the exam is live: students may be taking it.${until}`);
}

// --- Question copies on submissions (answers[].snapshot) ---
const questionSnapshot = (question) => ({
  question: question.question,
  type: storedQuestionType(question),
  options: (question.options || []).map((opt) => ({
    _id: opt._id,
    optionText: opt.optionText,
    isCorrect: isCorrectOption(opt),
  })),
  correctAnswerText: question.correctAnswerText,
  marks: questionMaxMarks(question),
});

// Question object (same shape as a bank question) rebuilt from an answer's stored copy.
const snapshotQuestion = (answer) => ({ _id: answer.questionId, ...answer.snapshot });

// Answers without their question copies (the copies carry the answer key; pages get questions via examId.questions).
const withoutSnapshots = (answers = []) => answers.map(({ snapshot, ...answer }) => answer);

const byQuestionIndex = (answers = []) => [...answers].sort((a, b) => (a.questionIndex ?? 0) - (b.questionIndex ?? 0));

// Teacher view of a submission: the exam's current bank (answered questions shown as the student got them),
// plus questions deleted from the bank since, taken from the stored copies.
function teacherSubmissionView(submission) {
  const answers = submission.answers || [];
  const exam = submission.examId;
  if (!exam) return { ...submission, answers: withoutSnapshots(answers) };

  const copies = new Map(answers.filter((a) => a.snapshot).map((a) => [idStr(a.questionId), a]));
  const bank = (exam.questions || []).map((q) => {
    const answer = copies.get(idStr(q._id));
    return answer ? snapshotQuestion(answer) : q;
  });
  const inBank = new Set((exam.questions || []).map((q) => idStr(q._id)));
  const removed = byQuestionIndex(answers)
    .filter((a) => a.snapshot && !inBank.has(idStr(a.questionId)))
    .map((a) => ({ ...snapshotQuestion(a), removedFromBank: true }));

  return { ...submission, answers: withoutSnapshots(answers), examId: { ...exam, questions: [...bank, ...removed] } };
}

export const createExam = asyncHandler(async (req, res) => {
  const { examName, examType, allowedAttempts, totalQuestions, duration, liveDate, deadDate, requiresThirdEye, violationLimit, allowNegativeMarking, negativeMarks, description } = req.body;

  if (!examName || !totalQuestions || !duration || !liveDate || !deadDate) {
    res.status(400);
    throw new Error("All fields are required");
  }
  if (parseQuestionLimit(totalQuestions) === null) {
    res.status(400);
    throw new Error("Total questions must be a whole number of at least 1");
  }
  if (examType !== undefined && examType !== "" && !EXAM_TYPES.includes(examType)) {
    res.status(400);
    throw new Error("Exam type must be objective, subjective or both");
  }
  const parsedViolationLimit = violationLimit === undefined ? 3 : Number(violationLimit);
  if (!Number.isInteger(parsedViolationLimit) || parsedViolationLimit < 1 || parsedViolationLimit > 20) {
    res.status(400);
    throw new Error("Violation limit must be a whole number between 1 and 20");
  }
  const parsedNegativeMarks = parseNegativeMarks(allowNegativeMarking, negativeMarks);
  if (parsedNegativeMarks === null) {
    res.status(400);
    throw new Error("Negative marks must be a number greater than 0 (e.g. 0.25)");
  }
  const parsedQuestionsPerStudent = validateQuestionsPerStudent(
    parseQuestionsPerStudent(req.body.questionsPerStudent), parseQuestionLimit(totalQuestions), res
  ) ?? null;

  const { list: parsedAllowedUsers, mode: accessMode } = await resolveAssignment(req.body, res);
  const assignment = parsedAllowedUsers.length ? await findAssignedStudents(parsedAllowedUsers) : null;

  const exam = await Exam.create({
    examName,
    examType: examType || 'objective',
    allowedAttempts: allowedAttempts ? Number(allowedAttempts) : 1,
    totalQuestions: parseQuestionLimit(totalQuestions),
    questionsPerStudent: parsedQuestionsPerStudent,
    duration,
    liveDate,
    deadDate,
    requiresThirdEye: !!requiresThirdEye,
    violationLimit: parsedViolationLimit,
    allowNegativeMarking: !!allowNegativeMarking,
    negativeMarks: parsedNegativeMarks,
    description: description || "",
    allowedUsers: parsedAllowedUsers,
    studentAccess: accessMode,
    createdBy: req.user.id
  });

  // Notify only the students the exam is assigned to (all students when the list is empty).
  const notifyFilter = assignment
    ? { _id: { $in: assignment.students.map((s) => s._id) } }
    : { role: "student" };
  if (!assignment || assignment.students.length > 0) {
    await User.updateMany(notifyFilter, {
      $push: {
        notifications: {
          message: `New Exam: ${examName}`,
          examId: exam._id,
          read: false,
          createdAt: new Date(),
        },
      },
    });
  }

  res.status(201).json({
    message: "Exam created successfully",
    exam,
    assignedCount: assignment ? assignment.students.length : null,
    unmatchedAssignees: assignment ? assignment.unmatched : [],
  });
});

export const deleteExam = asyncHandler(async (req, res) => {
  if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
    res.status(400);
    throw new Error("Invalid Exam ID format");
  }

  const exam = await Exam.findById(req.params.id).lean();

  if (!exam) {
    res.status(404);
    throw new Error("Exam not found");
  }

  if (exam.createdBy.toString() !== req.user.id.toString() && req.user.role !== "admin") {
    res.status(401);
    throw new Error("Not authorized to delete this exam");
  }

  await Exam.findByIdAndDelete(req.params.id);
  await ExamSubmission.deleteMany({ examId: req.params.id });

  res.status(200).json({ message: "Exam deleted successfully" });
});

export const getExamById = asyncHandler(async (req, res) => {
  if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
    res.status(400);
    throw new Error("Invalid Exam ID format");
  }

  const exam = await Exam.findById(req.params.id).select("-questions").lean();
  if (!exam) {
    res.status(404);
    throw new Error("Exam not found");
  }
  if (req.user.role === "student") {
    assertStudentAssigned(exam, req, res);
    const { allowedUsers, ...studentView } = exam;
    const [withCount] = await attachQuestionCounts([studentView]);
    return res.status(200).json(withCount);
  }
  // Full settings (incl. the assignment list) only for the exam's owner; used by the edit page.
  assertExamOwner(exam, req, res, "view");

  res.status(200).json(exam);
});

export const updateExam = asyncHandler(async (req, res) => {
  const { id } = req.params;
  
  if (!mongoose.Types.ObjectId.isValid(id)) {
    res.status(400);
    throw new Error("Invalid Exam ID format");
  }

  const { examName, examType, allowedAttempts, totalQuestions, duration, liveDate, deadDate, requiresThirdEye, violationLimit, allowNegativeMarking, negativeMarks, description } = req.body;

  const parsedViolationLimit = violationLimit === undefined ? 3 : Number(violationLimit);
  if (!Number.isInteger(parsedViolationLimit) || parsedViolationLimit < 1 || parsedViolationLimit > 20) {
    res.status(400);
    throw new Error("Violation limit must be a whole number between 1 and 20");
  }
  const parsedNegativeMarks = parseNegativeMarks(allowNegativeMarking, negativeMarks);
  if (parsedNegativeMarks === null) {
    res.status(400);
    throw new Error("Negative marks must be a number greater than 0 (e.g. 0.25)");
  }

  const existingExam = await Exam.findById(id)
    .select("createdBy allowedUsers studentAccess examType totalQuestions questionsPerStudent liveDate deadDate duration requiresThirdEye questions._id questions.type")
    .lean();
  if (!existingExam) {
    res.status(404);
    throw new Error("Exam not found");
  }
  assertExamOwner(existingExam, req, res);

  const { list: parsedAllowedUsers, mode: accessMode } = await resolveAssignment(req.body, res, existingExam);

  // Omitted exam type keeps the current one; a new type must still fit every question in the bank.
  const nextExamType = examType === undefined || examType === "" ? examTypeOf(existingExam) : examType;
  if (!EXAM_TYPES.includes(nextExamType)) {
    res.status(400);
    throw new Error("Exam type must be objective, subjective or both");
  }
  const misfits = {};
  for (const q of existingExam.questions || []) {
    const type = storedQuestionType(q);
    if (!ALLOWED_QUESTION_TYPES[nextExamType].includes(type)) misfits[type] = (misfits[type] || 0) + 1;
  }
  if (Object.keys(misfits).length > 0) {
    const list = Object.entries(misfits).map(([type, n]) => `${n} ${QUESTION_TYPE_LABELS[type]}`).join(" and ");
    res.status(400);
    throw new Error(`This exam has ${list} question(s), which ${examTypePhrase(nextExamType)} cannot contain. Delete them first or choose "Both".`);
  }

  const parsedTotalQuestions = parseQuestionLimit(totalQuestions);
  if (parsedTotalQuestions === null) {
    res.status(400);
    throw new Error("Total questions must be a whole number of at least 1");
  }
  const bankSize = existingExam.questions?.length || 0;
  if (parsedTotalQuestions < bankSize) {
    res.status(400);
    throw new Error(`This exam already has ${bankSize} questions. Delete questions first or set the limit to at least ${bankSize}.`);
  }
  // Omitted → keep the current value; empty → all questions.
  const sentQuestionsPerStudent = parseQuestionsPerStudent(req.body.questionsPerStudent);
  const nextQuestionsPerStudent = validateQuestionsPerStudent(
    sentQuestionsPerStudent === undefined ? existingExam.questionsPerStudent ?? null : sentQuestionsPerStudent,
    parsedTotalQuestions,
    res
  );
  // Both values set the paper size: changing them while live would change papers being answered.
  if (parsedTotalQuestions !== Number(existingExam.totalQuestions) ||
      nextQuestionsPerStudent !== (existingExam.questionsPerStudent ?? null)) {
    assertQuestionBankEditable(existingExam, res, "The number of questions can't be changed");
  }

  const updatedExam = await Exam.findByIdAndUpdate(
    id,
    {
      $set: {
        examName,
        examType: nextExamType,
        allowedAttempts: allowedAttempts ? Number(allowedAttempts) : 1,
        totalQuestions: parsedTotalQuestions,
        questionsPerStudent: nextQuestionsPerStudent,
        duration,
        liveDate,
        deadDate,
        requiresThirdEye: !!requiresThirdEye,
        violationLimit: parsedViolationLimit,
        allowNegativeMarking: !!allowNegativeMarking,
        negativeMarks: parsedNegativeMarks,
        description: description || "",
        allowedUsers: parsedAllowedUsers,
        studentAccess: accessMode
      }
    },
    { new: true, runValidators: true }
  ).select("-questions");

  if (!updatedExam) {
    res.status(404);
    throw new Error("Exam not found");
  }

  // Notify students who can see the exam now but could not before.
  const assignment = parsedAllowedUsers.length ? await findAssignedStudents(parsedAllowedUsers) : null;
  if (!isAssignedToAll(existingExam)) {
    const previous = await findAssignedStudents(parseAllowedUsers(existingExam.allowedUsers));
    const previousIds = previous.students.map((s) => s._id);
    const newFilter = assignment
      ? { _id: { $in: assignment.students.map((s) => s._id), $nin: previousIds } }
      : { role: "student", _id: { $nin: previousIds } };
    await User.updateMany(newFilter, {
      $push: {
        notifications: {
          message: `New Exam: ${updatedExam.examName}`,
          examId: updatedExam._id,
          read: false,
          createdAt: new Date(),
        },
      },
    });
  }

  res.status(200).json({
    message: "Exam updated successfully",
    exam: updatedExam,
    assignedCount: assignment ? assignment.students.length : null,
    unmatchedAssignees: assignment ? assignment.unmatched : [],
  });
});

export const getNotifications = asyncHandler(async (req, res) => {
  const user = await User.findById(req.user.id).select("notifications").lean();
  if (!user) {
    res.status(404);
    throw new Error("User not found");
  }

  // Sort newest first
  const sorted = [...user.notifications].sort(
    (a, b) => new Date(b.createdAt) - new Date(a.createdAt)
  );
  res.status(200).json({ notifications: sorted });
});

export const markNotificationsRead = asyncHandler(async (req, res) => {
  await User.updateOne(
    { _id: req.user.id },
    { $set: { "notifications.$[].read": true } }
  );
  res.status(200).json({ message: "Notifications marked as read" });
});

export const getAllExams = asyncHandler(async (req, res) => {
  const exams = await Exam.find()
    .select("-questions")
    .populate("createdBy", "name email")
    .lean();

  if (req.user.role === "student") {
    // Only assigned exams, and never the assignment list itself (it holds other students' emails).
    const filteredExams = exams
      .filter((e) => isExamAssignedTo(e, req.user))
      .map(({ allowedUsers, ...exam }) => exam);
    return res.status(200).json({ exams: await attachQuestionCounts(filteredExams) });
  }

  // Teachers still see every exam in the list, but another teacher's assignment list
  // (student emails / IDs) only goes to that exam's owner.
  res.status(200).json({
    exams: exams.map((e) => {
      if (isExamOwner(e, req.user)) return e;
      const { allowedUsers, ...rest } = e;
      return rest;
    }),
  });
});

// Return questions array for a given exam
export const getQuestions = asyncHandler(async (req, res) => {
  const { examId } = req.params;
  
  if (!mongoose.Types.ObjectId.isValid(examId)) {
    res.status(400);
    throw new Error("Invalid Exam ID format");
  }

  const exam = await Exam.findById(examId).select("createdBy questions allowedUsers allowedAttempts totalQuestions questionsPerStudent liveDate deadDate duration requiresThirdEye").lean();
  if (!exam) {
    res.status(404);
    throw new Error("Exam not found");
  }
  // Teachers get the whole bank with the answer key: only for their own exams.
  if (req.user.role !== "student") assertExamOwner(exam, req, res, "view");

  let activeQuestions = exam.questions || [];

  if (req.user.role === "student") {
    assertStudentAssigned(exam, req, res);
    assertExamWindow(exam, req, res);

    const submissionsCount = await ExamSubmission.countDocuments({ examId: exam._id, studentId: req.user.id });
    if (submissionsCount >= (exam.allowedAttempts || 1)) {
      res.status(403);
      throw new Error("You have exceeded the maximum allowed attempts for this exam.");
    }
    // Third Eye exams: questions only after the phone camera is verified and still sending heartbeats.
    await assertThirdEyeReadyForQuestions(exam, req, res, submissionsCount);

    // Shuffle and slice only for students
    if (req.user.id) {
      const seedString = `${req.user.id}_${examId}_${submissionsCount}`;
      activeQuestions = seededShuffle(activeQuestions, seedString);

      // Also shuffle options for each objective question
      activeQuestions = activeQuestions.map((q, idx) => {
        if (q.type === 'objective' && q.options && q.options.length > 0) {
          // Use a different seed for each question's options to ensure variety
          const optionSeed = `${seedString}_option_${idx}`;
          return {
            ...q,
            options: seededShuffle(q.options, optionSeed)
          };
        }
        return q;
      });
    }
    // Random subset per student + attempt (the shuffle is seeded), size from paperSize.
    // Students never receive the answer key; grading happens on the server.
    activeQuestions = activeQuestions.slice(0, paperSize(exam, activeQuestions.length)).map(stripAnswerKey);
  }

  res.status(200).json(activeQuestions);
});

// ── CSV Import ────────────────────────────────────────────────────────────────
// Parse and import questions from CSV text.
// Expected columns (case-insensitive, any order):
//   question, a, b, c, d, answer   OR
//   question, option1, option2, option3, option4, correct
export const csvImportQuestions = asyncHandler(async (req, res) => {
  const { examId, csvText } = req.body;

  if (!mongoose.Types.ObjectId.isValid(examId)) {
    res.status(400);
    throw new Error('Invalid Exam ID format');
  }

  if (!csvText || typeof csvText !== 'string') {
    res.status(400);
    throw new Error('CSV text is required');
  }

  const exam = await Exam.findById(examId);
  if (!exam) {
    res.status(404);
    throw new Error('Exam not found');
  }
  assertExamOwner(exam, req, res);
  assertQuestionBankEditable(exam, res);
  if (availableQuestionSlots(exam) === 0) {
    res.status(400);
    throw new Error(`Exam question limit of ${exam.totalQuestions} has been reached. Increase the limit in exam settings or delete questions to import more.`);
  }

  // Split CSV into lines (handle CRLF and LF)
  const lines = csvText.split(/\r?\n/).filter(l => l.trim().length > 0);
  if (lines.length < 2) {
    res.status(400);
    throw new Error('CSV must have a header row and at least one data row');
  }

  // Parse a CSV line respecting quoted fields
  const parseLine = (line) => {
    const cells = [];
    let cur = '';
    let inQuote = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        inQuote = !inQuote;
      } else if (ch === ',' && !inQuote) {
        cells.push(cur.trim());
        cur = '';
      } else {
        cur += ch;
      }
    }
    cells.push(cur.trim());
    return cells;
  };

  const headers = parseLine(lines[0]).map(h => h.toLowerCase().replace(/[^a-z0-9]/g, ''));

  // Map header names to canonical column indices
  const idx = {
    question:  headers.findIndex(h => ['question','questions','questiontext','text','ques','stmt','problem','q'].includes(h)),
    a:         headers.findIndex(h => ['a','opta','optiona','option1','opt1','choice1','ca'].includes(h)),
    b:         headers.findIndex(h => ['b','optb','optionb','option2','opt2','choice2','cb'].includes(h)),
    c:         headers.findIndex(h => ['c','optc','optionc','option3','opt3','choice3','cc'].includes(h)),
    d:         headers.findIndex(h => ['d','optd','optiond','option4','opt4','choice4','cd'].includes(h)),
    e:         headers.findIndex(h => ['e','opte','optione','option5','opt5','choice5','ce'].includes(h)),
    answer:    headers.findIndex(h => ['answer','ans','correct','correctanswer','key'].includes(h)),
    type:      headers.findIndex(h => ['type','questiontype','category'].includes(h)),
    correctTextIdx: headers.findIndex(h => ['correctanswertext','answertext','solution'].includes(h)),
  };

  if (idx.question === -1) {
    res.status(400);
    throw new Error(`CSV header must include a "question" column. Found: [${headers.join(', ')}]`);
  }

  const existingSet = new Set(exam.questions.map(q => q.question.trim().toLowerCase()));
  const batchSeen = new Set();
  const imported = [];
  const skipped = { empty: 0, duplicate: 0 };

  for (let i = 1; i < lines.length; i++) {
    const cells = parseLine(lines[i]);
    const qText = (cells[idx.question] || '').trim();
    if (!qText) { skipped.empty++; continue; }

    const norm = qText.toLowerCase();
    if (existingSet.has(norm) || batchSeen.has(norm)) { skipped.duplicate++; continue; }
    batchSeen.add(norm);

    // Option columns A–E keep their letter position (an empty B doesn't shift C to "B").
    const optLetters = [idx.a, idx.b, idx.c, idx.d, idx.e];
    const columnTexts = optLetters.map((colIdx) => (colIdx === -1 ? '' : (cells[colIdx] || '').trim()));
    const answerRaw = idx.answer >= 0 ? (cells[idx.answer] || '').trim() : '';
    const correctPositions = parseAnswerKey(answerRaw, columnTexts);
    const options = columnTexts
      .map((text, position) => (text ? { optionText: text, isCorrect: correctPositions.includes(position) } : null))
      .filter(Boolean);

    const rawType = idx.type >= 0 ? (cells[idx.type] || '') : '';
    const qType = resolveImportType(rawType, options);
    const correctAnswerText = idx.correctTextIdx >= 0 ? (cells[idx.correctTextIdx] || '').trim() : '';

    imported.push({ question: qText, type: qType, options: qType === 'subjective' ? [] : options, correctAnswerText });
  }

  // Drop rows the exam type does not allow (e.g. subjective rows in an objective-only exam).
  const typeCheck = filterImportByExamType(exam, imported);
  if (imported.length > 0 && typeCheck.accepted.length === 0) {
    res.status(400);
    throw new Error(`Nothing imported.${typeCheck.note}`);
  }

  if (imported.length === 0) {
    res.status(200).json({
      message: `Nothing imported. Skipped ${skipped.empty} blank rows + ${skipped.duplicate} duplicates. Headers found: [${headers.join(', ')}]`,
      questions: exam.questions,
    });
    return;
  }

  // Import only up to the exam's question limit; the rest are reported as skipped.
  const toAdd = typeCheck.accepted.slice(0, availableQuestionSlots(exam));
  const limitSkipped = typeCheck.accepted.length - toAdd.length;

  exam.questions.push(...toAdd);
  await exam.save();

  res.status(200).json({
    message: `✅ ${toAdd.length} questions imported from CSV! (Skipped ${skipped.empty + skipped.duplicate} blank/duplicate)${typeCheck.note}${limitSkipNote(limitSkipped, exam)}`,
    questions: exam.questions,
    importedCount: toAdd.length,
    skippedCount: skipped.empty + skipped.duplicate + typeCheck.typeSkippedCount + typeCheck.invalidSkippedCount + limitSkipped,
    limitSkippedCount: limitSkipped,
    typeSkippedCount: typeCheck.typeSkippedCount,
    invalidSkippedCount: typeCheck.invalidSkippedCount,
  });
});

// Bulk import questions for an exam
export const bulkImportQuestions = asyncHandler(async (req, res) => {
  const { examId, questions } = req.body;

  if (!mongoose.Types.ObjectId.isValid(examId)) {
    res.status(400);
    throw new Error("Invalid Exam ID format");
  }

  if (!questions || !Array.isArray(questions)) {
    res.status(400);
    throw new Error("Questions array is required");
  }

  const exam = await Exam.findById(examId);
  if (!exam) {
    res.status(404);
    throw new Error("Exam not found");
  }
  assertExamOwner(exam, req, res);
  assertQuestionBankEditable(exam, res);
  if (availableQuestionSlots(exam) === 0) {
    res.status(400);
    throw new Error(`Exam question limit of ${exam.totalQuestions} has been reached. Increase the limit in exam settings or delete questions to import more.`);
  }

  // ── Duplicate Check ───
  // Compare trimmed, case-insensitive normalized strings to filter out matches
  const existingQuestions = new Set(
    exam.questions.map(q => q.question.trim().toLowerCase())
  );

  // ── Smart Question Field Extractor ───────────────────────────────────────────
  // SAFE: Only recognises explicit question field names. No auto-detect.
  // Auto-detect was removed because it incorrectly picked option texts (a/b/c/d)
  // and answer values as question text when the field name was unexpected.
  const extractQuestionText = (q) => {
    if (typeof q === 'string') return q;

    // Strategy 1: Try exhaustive list of exact question field names
    const directKeys = [
      'question', 'questionText', 'Question', 'QuestionText', 'QUESTION',
      'Questions', 'QUESTIONS',
      'text', 'Text', 'TEXT',
      'ques', 'Ques', 'QUES',
      'description', 'Description',
      'title', 'Title',
      'stmt', 'Stmt', 'statement', 'Statement',
      'problem', 'Problem',
      'prompt', 'Prompt',
      'q_text', 'Q_text', 'question_text', 'Question_Text',
      'questiontext', 'QuestionText',
      'body', 'Body',
      'qn', 'Qn', 'qno', 'q_no',
      'sr', 'Sr',  // sometimes question text is under a serial field
    ];
    for (const key of directKeys) {
      if (q[key] && typeof q[key] === 'string' && q[key].trim().length > 0) return q[key];
    }

    // Strategy 2: Case-insensitive + strip separators key search
    const qKeys = Object.keys(q);
    for (const key of qKeys) {
      const lk = key.toLowerCase().replace(/[_\s\-\.]/g, '');
      const questionKeyVariants = [
        'question','questiontext','questions','ques','text',
        'description','content','prompt','problem','title',
        'stmt','statement','body','heading'
      ];
      if (questionKeyVariants.includes(lk)) {
        if (q[key] && typeof q[key] === 'string' && q[key].trim().length > 0) return q[key];
      }
    }

    // Strategy 3: Nested question object (e.g. { question: { text: '...' } })
    if (q.question && typeof q.question === 'object') {
      return q.question.text || q.question.question || q.question.value || null;
    }

    // ⚠️ Strategy 4 (auto-detect longest string) deliberately REMOVED.
    // It was picking option texts (a, b, c, d) and answer values as question text.
    // If your JSON field name is not recognised, we return null so you see a clear error.
    return null;
  };

  // ── Smart Options Extractor ───────────────────────────────────────────────────
  // Handles: string arrays, object arrays, flat A/B/C/D keys, numbered keys.
  const extractOptions = (q) => {
    // Answer key: "B", "2", "A,C", ["A","C"] or the option text (see parseAnswerKey).
    const correctRaw =
      q.correct || q.answer || q.correctAnswer || q.correct_answer ||
      q.Answer || q.Correct || q.ans || q.Ans || '';
    // Texts by letter position (empty string keeps a missing letter's slot) → options with isCorrect.
    const withKey = (texts) => {
      const positions = parseAnswerKey(correctRaw, texts);
      return texts
        .map((text, position) => (text ? { optionText: text, isCorrect: positions.includes(position) } : null))
        .filter(Boolean);
    };
    const textOf = (val) => (val == null ? '' : String(val).trim());

    // 1. options / Options / choices arrays. Object options ({optionText, isCorrect}, e.g. AI import)
    //    keep their own flags; plain strings use the answer key.
    for (const key of ['options', 'Options', 'choices', 'Choices', 'Answers']) {
      if (q[key] && Array.isArray(q[key]) && q[key].length > 0) {
        const list = q[key];
        if (list.every((item) => typeof item === 'object' && item !== null && item.optionText)) {
          return list.map((item) => ({ optionText: textOf(item.optionText), isCorrect: isCorrectOption(item) }));
        }
        return withKey(list.map((item) => (typeof item === 'object' && item !== null ? textOf(item.optionText) : textOf(item))));
      }
    }

    // 2. Flat A/B/C/D keys:  { A: "...", B: "...", answer: "B" }
    const flatTexts = ['A', 'B', 'C', 'D', 'E'].map((letter) => textOf(
      q[letter] ?? q[letter.toLowerCase()] ?? q[`option${letter}`] ?? q[`option_${letter.toLowerCase()}`] ?? q[`opt${letter}`]
    ));
    if (flatTexts.some(Boolean)) return withKey(flatTexts);

    // 3. Numbered keys: { option1: "...", option2: "..." }
    const numberedTexts = [1, 2, 3, 4, 5, 6].map((i) => textOf(
      q[`option${i}`] ?? q[`Option${i}`] ?? q[`opt${i}`] ?? q[`choice${i}`]
    ));
    return withKey(numberedTexts);
  };

  // ── Build diagnostic info for error messages ──────────────────────────────────
  const sampleKeys = questions.length > 0 ? Object.keys(questions[0]).join(', ') : 'unknown';
  console.log('[BULK IMPORT] Processing', questions.length, 'questions. Sample keys:', sampleKeys);

  const batchSeen = new Set();
  const skippedEmpty = [];
  const duplicatesCount = { total: 0, batch: 0, db: 0 };

  const formattedQuestions = questions
    .filter((q, idx) => {
      const questionText = extractQuestionText(q);
      
      if (!questionText || typeof questionText !== 'string' || questionText.trim().length === 0) {
        skippedEmpty.push(idx);
        return false;
      }

      const normalized = questionText.trim().toLowerCase();
      
      // Duplicate check against database
      if (existingQuestions.has(normalized)) {
        duplicatesCount.total++;
        duplicatesCount.db++;
        return false;
      }

      // Duplicate check against current batch
      if (batchSeen.has(normalized)) {
        duplicatesCount.total++;
        duplicatesCount.batch++;
        return false;
      }

      batchSeen.add(normalized);
      q.question = questionText.trim();
      return true;
    })
    .map((q) => {
      const opts = extractOptions(q);
      const qType = resolveImportType(q.type || q.questionType || q.Type || q.category || '', opts);
      const correctAnswerText = q.correctAnswerText || q.correctAnswer || q.correct_answer ||
                                q.answer || q.solution || q.Answer || q.Solution || '';
      return {
        question: q.question,
        type: qType,
        correctAnswerText: typeof correctAnswerText === 'string' ? correctAnswerText : '',
        options: qType === 'subjective' ? [] : opts,
      };
    });

  if (formattedQuestions.length === 0) {
    res.status(200).json({ 
      message: `No new unique questions to import. Skipped ${skippedEmpty.length} unreadable items + ${duplicatesCount.total} duplicates. Your JSON keys: [${sampleKeys}]. Use key names like: "question", "text", "A"/"B"/"C"/"D" for options.`,
      questions: exam.questions,
      diagnostics: { sampleKeys, skippedCount: skippedEmpty.length, duplicatesCount }
    });
    return;
  }

  // Drop rows the exam type does not allow, then import only up to the question limit.
  const typeCheck = filterImportByExamType(exam, formattedQuestions);
  if (typeCheck.accepted.length === 0) {
    res.status(400);
    throw new Error(`Nothing imported.${typeCheck.note}`);
  }
  const toAdd = typeCheck.accepted.slice(0, availableQuestionSlots(exam));
  const limitSkipped = typeCheck.accepted.length - toAdd.length;

  exam.questions.push(...toAdd);
  await exam.save();

  res.status(200).json({
    message: `${toAdd.length} questions imported successfully.${typeCheck.note}${limitSkipNote(limitSkipped, exam)}`,
    questions: exam.questions, // Return all questions
    importedCount: toAdd.length,
    skippedCount: questions.length - toAdd.length,
    limitSkippedCount: limitSkipped,
    typeSkippedCount: typeCheck.typeSkippedCount,
    invalidSkippedCount: typeCheck.invalidSkippedCount,
  });
});

// Add a question to an exam
export const createQuestion = asyncHandler(async (req, res) => {
  const { question, type, correctAnswerText, options, examId } = req.body;
  
  if (!mongoose.Types.ObjectId.isValid(examId)) {
    res.status(400);
    throw new Error("Invalid Exam ID format");
  }

  if (!question || typeof question !== 'string' || !question.trim()) {
    res.status(400);
    throw new Error("Question is required");
  }
  if (type !== undefined && type !== '' && !QUESTION_TYPES.includes(type)) {
    res.status(400);
    throw new Error("Question type must be objective, multiple_correct or subjective");
  }

  const exam = await Exam.findById(examId);
  if (!exam) {
    res.status(404);
    throw new Error("Exam not found");
  }
  assertExamOwner(exam, req, res);
  assertQuestionBankEditable(exam, res);

  // No type given: subjective-only exams get a subjective question, others an objective one.
  const questionType = type || (examTypeOf(exam) === 'subjective' ? 'subjective' : 'objective');
  if (!isQuestionTypeAllowed(exam, questionType)) {
    res.status(400);
    throw new Error(questionTypeError(exam, questionType));
  }
  if (questionType !== 'subjective' && countFilledOptions(options) < 2) {
    res.status(400);
    throw new Error("Objective and multiple-correct questions need at least 2 options");
  }
  const keyProblem = answerKeyProblem(questionType, options);
  if (keyProblem) {
    res.status(400);
    throw new Error(ANSWER_KEY_ERRORS[keyProblem]);
  }
  if (questionType === 'subjective' && (typeof correctAnswerText !== 'string' || !correctAnswerText.trim())) {
    res.status(400);
    throw new Error("Correct answer text is required for subjective questions");
  }

  if (availableQuestionSlots(exam) === 0) {
    res.status(400);
    throw new Error(`Exam question limit of ${exam.totalQuestions} has been reached. Increase the limit in exam settings to add more.`);
  }

  exam.questions.push({
    question,
    type: questionType,
    correctAnswerText: questionType === 'subjective' ? correctAnswerText : undefined,
    // Only filled options are stored; isCorrect normalised to a real boolean.
    options: questionType === 'subjective'
      ? []
      : filledOptions(options).map((o) => ({ optionText: o.optionText.trim(), isCorrect: isCorrectOption(o) })),
  });
  const savedExam = await exam.save();
  const added = savedExam.questions[savedExam.questions.length - 1];
  res.status(201).json(added);
});

// Save exam submission: the server grades from its own copy of the questions.
// Client-sent score / isCorrect values are ignored; answers are matched by questionId only.
export const submitExam = asyncHandler(async (req, res) => {
  const { examId, answers, studentName, studentEmail } = req.body;

  if (!mongoose.Types.ObjectId.isValid(examId)) {
    res.status(400);
    throw new Error("Invalid Exam ID format");
  }

  if (!Array.isArray(answers)) {
    res.status(400);
    throw new Error("answers must be an array");
  }

  const exam = await Exam.findById(examId).lean();
  if (!exam) {
    res.status(404);
    throw new Error("Exam not found");
  }
  assertStudentAssigned(exam, req, res);
  assertExamWindow(exam, req, res, { forSubmit: true });

  const submissionsCount = await ExamSubmission.countDocuments({ examId: exam._id, studentId: req.user.id });
  if (submissionsCount >= (exam.allowedAttempts || 1)) {
    res.status(403);
    throw new Error("You have exceeded the maximum allowed attempts for this exam.");
  }
  // Third Eye exams: this attempt must have had a verified phone camera.
  await assertThirdEyeVerifiedForSubmit(exam, req, res, submissionsCount);

  // Rebuild the exact paper this student was served (same seed as getQuestions).
  const seedString = `${req.user.id}_${examId}_${submissionsCount}`;
  let activeQuestions = seededShuffle(exam.questions || [], seedString);
  activeQuestions = activeQuestions.slice(0, paperSize(exam, activeQuestions.length));

  // Client answers keyed by questionId (first one wins). questionIndex is never used for matching.
  const clientAnswers = new Map();
  for (const answer of answers) {
    const key = idStr(answer?.questionId);
    if (key && !clientAnswers.has(key)) clientAnswers.set(key, answer);
  }

  const penaltyPerWrong = getNegativeMarks(exam);
  const gradedAnswers = [];

  for (let index = 0; index < activeQuestions.length; index++) {
    const question = activeQuestions[index];
    const questionType = ["subjective", "multiple_correct"].includes(question.type) ? question.type : "objective";
    const client = clientAnswers.get(idStr(question._id)) || {};
    const graded = {
      questionId: question._id,
      questionIndex: index,
      questionType,
      isAttempted: false,
      isCorrect: false,
      aiGraded: false,
      pendingReview: false,
      marksAwarded: 0,
      maxMarks: questionMaxMarks(question),
      // The question as served, so later bank changes don't alter this result or its review page.
      snapshot: questionSnapshot(question),
    };

    if (questionType === "subjective") {
      const text = typeof client.answerText === "string" ? client.answerText.trim() : "";
      graded.answerText = text;
      if (text) {
        graded.isAttempted = true;
        const expected = (question.correctAnswerText || "").trim();
        let verdict = null;
        if (expected && text.toLowerCase() === expected.toLowerCase()) {
          verdict = true;
        } else if (expected) {
          verdict = await aiGradeSubjective(question.question, expected, text);
          if (verdict !== null) graded.aiGraded = true;
        }
        // No exact match and no AI verdict → teacher reviews it; never guess (0 marks, no penalty).
        if (verdict === null) graded.pendingReview = true;
        else applyVerdict(graded, verdict, penaltyPerWrong);
      }
    } else {
      const validIds = new Set((question.options || []).map((opt) => idStr(opt._id)));
      const raw = Array.isArray(client.selectedOptionIds) && client.selectedOptionIds.length > 0
        ? client.selectedOptionIds
        : client.selectedOptionId ? [client.selectedOptionId] : [];
      const selected = [...new Set(raw.map(idStr))].filter((id) => validIds.has(id));
      graded.selectedOptionIds = selected;
      graded.selectedOptionId = questionType === "objective" ? selected[0] || null : null;

      if (selected.length > 0) {
        graded.isAttempted = true;
        const correctIds = (question.options || []).filter(isCorrectOption).map((opt) => idStr(opt._id));
        const isCorrect = questionType === "multiple_correct"
          ? selected.length === correctIds.length && selected.every((id) => correctIds.includes(id))
          : correctIds.length > 0 && selected.length === 1 && correctIds.includes(selected[0]);
        applyVerdict(graded, isCorrect, penaltyPerWrong);
      }
    }

    gradedAnswers.push(graded);
  }

  const summary = summarizeAnswers(gradedAnswers, exam.passingPercentage);

  // ── TRUST SCORE (server log only) ─────────────────────────────────────────
  // Client-sent cheatingLog counts are ignored. Events this attempt = events the server
  // received after the student's previous submission for this exam.
  const [proctorLog, previousSubmission] = await Promise.all([
    CheatingLog.findOne({ examId: exam._id, studentId: req.user._id }).lean(),
    submissionsCount > 0
      ? ExamSubmission.findOne({ examId: exam._id, studentId: req.user.id })
          .sort({ submittedAt: -1 })
          .select("submittedAt")
          .lean()
      : null,
  ]);
  const { cheatingViolations, trustScore } = summarizeAttemptViolations(
    proctorLog,
    previousSubmission?.submittedAt || null
  );

  const submission = await ExamSubmission.create({
    examId,
    studentId: new mongoose.Types.ObjectId(req.user.id),
    studentName: studentName || req.user.name,
    studentEmail: studentEmail || req.user.email,
    answers: gradedAnswers,
    totalQuestions: activeQuestions.length,
    ...summary,
    trustScore,
    cheatingViolations,
  });

  const populatedSubmission = (await submission.populate("examId", SUBMISSION_EXAM_FIELDS)).toObject();
  // The question copies hold the answer key: never in the student's response.
  populatedSubmission.answers = withoutSnapshots(populatedSubmission.answers);

  res.status(201).json({
    message: "Exam submitted successfully",
    submission: populatedSubmission,
    result: { ...summary, totalQuestions: activeQuestions.length },
    // Per-question outcome in the order the student saw the questions (no answer key).
    report: gradedAnswers.map((a) => ({
      questionIndex: a.questionIndex,
      questionType: a.questionType,
      status: answerStatus(a),
      marksAwarded: roundMarks(a.marksAwarded),
      maxMarks: a.maxMarks,
      aiGraded: a.aiGraded,
    })),
    // Legacy keys kept for existing clients.
    correctAnswersCount: summary.correctCount,
    incorrectAnswersCount: summary.incorrectCount,
    unattemptedCount: summary.unattemptedCount,
    score: summary.score,
    negativeMarksApplied: summary.negativeMarksApplied,
  });
});

// Teacher grades (or re-grades) one subjective answer: verdict "correct" → full marks,
// "incorrect" → minus the exam's penalty. Totals and pass/fail are recomputed.
export const gradeSubmissionAnswer = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const { questionId, verdict } = req.body;

  if (!mongoose.Types.ObjectId.isValid(id) || !mongoose.Types.ObjectId.isValid(questionId)) {
    res.status(400);
    throw new Error("Invalid submission or question ID");
  }
  if (!["correct", "incorrect"].includes(verdict)) {
    res.status(400);
    throw new Error("verdict must be 'correct' or 'incorrect'");
  }

  const submission = await ExamSubmission.findById(id);
  if (!submission) {
    res.status(404);
    throw new Error("Submission not found");
  }

  const exam = await Exam.findById(submission.examId)
    .select("createdBy allowNegativeMarking negativeMarks passingPercentage questions._id questions.marks")
    .lean();
  if (!exam) {
    res.status(404);
    throw new Error("Exam not found");
  }
  if (idStr(exam.createdBy) !== idStr(req.user.id) && req.user.role !== "admin") {
    res.status(403);
    throw new Error("Only the teacher who created this exam can grade it");
  }

  const answer = submission.answers.find((a) => idStr(a.questionId) === idStr(questionId));
  if (!answer) {
    res.status(404);
    throw new Error("This question is not part of the submission");
  }
  if (answer.questionType !== "subjective") {
    res.status(400);
    throw new Error("Only subjective answers can be graded manually");
  }
  if (!answer.isAttempted) {
    res.status(400);
    throw new Error("Unattempted answers cannot be graded");
  }

  const penaltyPerWrong = getNegativeMarks(exam);
  // Since step 4 every answer stores maxMarks = the question's marks at submit, and applyVerdict awards
  // exactly that. Legacy submissions (before per-answer marks existed) have no totalMarks: rebuild their
  // marks from the stored verdicts first (question marks from the bank, 1 if the question is gone), so
  // recomputing the total doesn't zero the score.
  if (submission.get("totalMarks") === undefined || submission.get("totalMarks") === null) {
    const bankMarks = new Map((exam.questions || []).map((q) => [idStr(q._id), questionMaxMarks(q)]));
    for (const a of submission.answers) {
      a.maxMarks = bankMarks.get(idStr(a.questionId)) ?? 1;
      a.marksAwarded = !a.isAttempted || a.pendingReview ? 0 : a.isCorrect ? a.maxMarks : -penaltyPerWrong;
    }
  }

  applyVerdict(answer, verdict === "correct", penaltyPerWrong);
  answer.teacherGraded = true;
  answer.aiGraded = false;

  Object.assign(
    submission,
    summarizeAnswers(submission.answers, getPassingPercentage(submission.passingPercentage, exam.passingPercentage))
  );
  await submission.save();

  const updated = await ExamSubmission.findById(id)
    .populate("examId", `${SUBMISSION_EXAM_FIELDS} questions`)
    .populate("studentId", "name email universityId")
    .lean();

  res.status(200).json(teacherSubmissionView(updated));
});


// Get exam submissions by exam id (teacher view)
export const getExamSubmissions = asyncHandler(async (req, res) => {
  const { examId } = req.params;
  
  if (!mongoose.Types.ObjectId.isValid(examId)) {
    res.status(400);
    throw new Error("Invalid Exam ID format");
  }
  await findOwnedExamForRead(examId, req, res);

  const submissions = await ExamSubmission.find({ examId })
    .select("-answers.snapshot")
    .populate("examId", SUBMISSION_EXAM_FIELDS)
    .populate("studentId", "name email")
    .sort({ submittedAt: -1 })
    .lean();

  res.status(200).json({
    message: "Submissions retrieved successfully",
    submissions,
    count: submissions.length
  });
});

// Get student's submission for a specific exam
export const getStudentSubmission = asyncHandler(async (req, res) => {
  const { examId, studentId } = req.params;
  
  if (!mongoose.Types.ObjectId.isValid(examId) || !mongoose.Types.ObjectId.isValid(studentId)) {
    res.status(400);
    throw new Error("Invalid ID format");
  }
  await findOwnedExamForRead(examId, req, res);

  // Latest attempt (students can have several).
  const submission = await ExamSubmission.findOne({ examId, studentId })
    .sort({ submittedAt: -1 })
    .populate("examId", `${SUBMISSION_EXAM_FIELDS} questions`)
    .populate("studentId", "name email universityId")
    .lean();

  if (!submission) {
    res.status(404);
    throw new Error("No submission found for this student in this exam");
  }

  res.status(200).json(teacherSubmissionView(submission));
});

// Get all submissions by current student
export const getMySubmissions = asyncHandler(async (req, res) => {
  const studentId = new mongoose.Types.ObjectId(req.user.id);

  const submissions = await ExamSubmission.find({ studentId })
    .select("-answers.snapshot") // question copies hold the answer key
    .populate("examId", SUBMISSION_EXAM_FIELDS)
    .sort({ submittedAt: -1 })
    .lean();

  res.status(200).json({
    message: "Student submissions retrieved successfully",
    submissions,
    count: submissions.length,
  });
});

// Wipe all questions from an exam (useful when a bad bulk import is done)
export const clearExamQuestions = asyncHandler(async (req, res) => {
  const { id } = req.params;

  if (!mongoose.Types.ObjectId.isValid(id)) {
    res.status(400);
    throw new Error("Invalid Exam ID format");
  }

  const exam = await Exam.findById(id);
  if (!exam) {
    res.status(404);
    throw new Error("Exam not found");
  }
  assertExamOwner(exam, req, res);
  assertQuestionBankEditable(exam, res);

  const deletedCount = exam.questions.length;
  exam.questions = [];
  await exam.save();

  res.status(200).json({ message: `Cleared ${deletedCount} questions from the exam.`, deletedCount });
});

// Delete one question from an exam's question bank (frees a slot under the question limit).
export const deleteQuestion = asyncHandler(async (req, res) => {
  const { examId, questionId } = req.params;

  if (!mongoose.Types.ObjectId.isValid(examId) || !mongoose.Types.ObjectId.isValid(questionId)) {
    res.status(400);
    throw new Error("Invalid exam or question ID");
  }

  const exam = await Exam.findById(examId);
  if (!exam) {
    res.status(404);
    throw new Error("Exam not found");
  }
  assertExamOwner(exam, req, res);
  assertQuestionBankEditable(exam, res);

  const question = exam.questions.id(questionId);
  if (!question) {
    res.status(404);
    throw new Error("Question not found in this exam");
  }

  question.deleteOne();
  await exam.save();

  res.status(200).json({
    message: "Question deleted.",
    questionId,
    questions: exam.questions,
  });
});

// Gamification: Get Top Students Leaderboard
// Only each student's BEST attempt per exam counts (highest score, then highest
// percentage, then earliest), so retakes can't inflate the total. Submissions of
// deleted exams are ignored (the submission rows stay in the DB).
// totalScore = sum of best scores, examsTaken = distinct exams,
// averagePercentage = average of the best attempts' percentages.
export const getLeaderboard = asyncHandler(async (req, res) => {
  const leaderboard = await ExamSubmission.aggregate([
    { $sort: { score: -1, percentage: -1, submittedAt: 1 } },
    {
      $group: {
        _id: { studentId: "$studentId", examId: "$examId" },
        score: { $first: "$score" },
        percentage: { $first: "$percentage" },
        studentName: { $first: "$studentName" },
        studentEmail: { $first: "$studentEmail" },
      },
    },
    // Drop exams that no longer exist (one lookup per student+exam pair, after grouping).
    {
      $lookup: {
        from: Exam.collection.name,
        localField: "_id.examId",
        foreignField: "_id",
        pipeline: [{ $project: { _id: 1 } }],
        as: "exam",
      },
    },
    { $match: { "exam.0": { $exists: true } } },
    {
      $group: {
        _id: "$_id.studentId",
        totalScore: { $sum: { $ifNull: ["$score", 0] } },
        examsTaken: { $sum: 1 },
        averagePercentage: { $avg: { $ifNull: ["$percentage", 0] } },
        studentName: { $first: "$studentName" },
        studentEmail: { $first: "$studentEmail" },
      },
    },
    {
      $project: {
        totalScore: { $round: ["$totalScore", 2] },
        averagePercentage: { $round: ["$averagePercentage", 2] },
        examsTaken: 1,
        studentName: 1,
        studentEmail: 1,
      },
    },
    { $sort: { totalScore: -1, averagePercentage: -1, _id: 1 } },
    { $limit: 10 },
  ]);

  res.status(200).json(leaderboard);
});

// Advanced Analytics for a specific exam (Teacher View)
export const getExamAnalytics = asyncHandler(async (req, res) => {
  const { examId } = req.params;

  if (!mongoose.Types.ObjectId.isValid(examId)) {
    res.status(400);
    throw new Error("Invalid Exam ID format");
  }

  const exam = await findOwnedExamForRead(examId, req, res, "createdBy passingPercentage questions");

  const submissions = await ExamSubmission.find({ examId }).lean();
  
  if (submissions.length === 0) {
    return res.status(200).json({
      message: "No submissions yet for analytics",
      hasData: false,
      stats: { averageScore: 0, passRate: 0, totalAttempts: 0 }
    });
  }

  const totalAttempts = submissions.length;
  const totalScore = submissions.reduce((acc, s) => acc + s.score, 0);
  const averageScore = (totalScore / totalAttempts).toFixed(2);
  const passingPercentage = getPassingPercentage(exam.passingPercentage);
  const passedCount = submissions.filter(s => (
    typeof s.passed === "boolean" ? s.passed : s.percentage >= passingPercentage
  )).length;
  const passRate = ((passedCount / totalAttempts) * 100).toFixed(2);

  // Question-by-question breakdown, keyed by questionId (questionIndex is the shuffled position).
  const questionStats = new Map(
    (exam.questions || []).map((q, idx) => [idStr(q._id), { index: idx + 1, text: q.question, correct: 0, total: 0 }])
  );

  submissions.forEach(s => {
    (s.answers || []).forEach(ans => {
      const stat = questionStats.get(idStr(ans.questionId));
      if (!stat || !ans.isAttempted || ans.pendingReview) return;
      stat.total++;
      if (ans.isCorrect) stat.correct++;
    });
  });

  const detailedQuestions = [...questionStats.values()].map(stat => ({
    index: stat.index,
    text: stat.text,
    successRate: stat.total > 0 ? ((stat.correct / stat.total) * 100).toFixed(2) : 0,
    attempts: stat.total
  })).sort((a,b) => a.successRate - b.successRate);

  res.status(200).json({
    hasData: true,
    stats: {
      averageScore,
      passRate,
      totalAttempts,
      highestScore: Math.max(...submissions.map(s => s.score)),
    },
    hardestQuestions: detailedQuestions.slice(0, 5),
  });
});

// Get a specific submission by its unique ID (the student who submitted it, the exam's owner, or an admin)
export const getSubmissionById = asyncHandler(async (req, res) => {
  const { id } = req.params;

  if (!mongoose.Types.ObjectId.isValid(id)) {
    res.status(400);
    throw new Error("Invalid Submission ID format");
  }

  const submission = await ExamSubmission.findById(id)
    .populate("examId", `${SUBMISSION_EXAM_FIELDS} deadDate questions createdBy`)
    .populate("studentId", "name email universityId")
    .lean();

  if (!submission) {
    res.status(404);
    throw new Error("Submission not found");
  }

  // Only the student who submitted it, or the exam's owner (or an admin), can view it.
  // A submission whose exam was deleted has no owner left: admins only.
  const ownerId = idStr(submission.studentId?._id ?? submission.studentId);
  const isOwner = ownerId === idStr(req.user.id);
  const isStaff = req.user.role !== "student" && (req.user.role === "admin" || isExamOwner(submission.examId, req.user));

  if (!isOwner && !isStaff) {
    res.status(403);
    throw new Error("Not authorized to view this submission");
  }

  // Teachers see the full exam; students only their own paper (answer key after the end date).
  if (isStaff) return res.status(200).json(teacherSubmissionView(submission));
  const view = studentSubmissionView(submission);
  if (view.examId) delete view.examId.createdBy; // loaded only for the check above
  res.status(200).json(view);
});

// Student view of a submission: only the questions this student was given, in the order they saw
// them, and the answer key (isCorrect / correctAnswerText) only once the exam's end date has passed
// (user decision 2026-12-16). Their own answers and the per-question verdicts are always shown.
// Questions come from the copies stored with the answers (step 15d), so deleting questions from the bank
// later doesn't change the page; submissions made before that fall back to the bank.
function studentSubmissionView(submission, now = Date.now()) {
  const answers = withoutSnapshots(submission.answers);
  const exam = submission.examId; // null if the exam was deleted
  if (!exam) return { ...submission, answers, answerKeyVisible: false, answerKeyAvailableAt: null };

  const deadline = toTime(exam.deadDate);
  const answerKeyVisible = deadline !== null && now >= deadline;
  const bank = new Map((exam.questions || []).map((q) => [idStr(q._id), q]));
  const questions = byQuestionIndex(submission.answers)
    .map((answer) => (answer.snapshot ? snapshotQuestion(answer) : bank.get(idStr(answer.questionId))))
    .filter(Boolean)
    .map((q) => (answerKeyVisible ? q : stripAnswerKey(q)));

  return {
    ...submission,
    answers,
    examId: { ...exam, questions },
    answerKeyVisible,
    answerKeyAvailableAt: exam.deadDate || null,
  };
}
