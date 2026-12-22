import mongoose from "mongoose";

// Copy of a question exactly as the student was given it (incl. the answer key), stored with each
// answer so deleting/changing questions in the exam's bank later doesn't alter past results or
// review pages. Option _ids are the original ones (selectedOptionIds refer to them).
// Contains the answer key: never send it to students as-is (the controller strips it).
const snapshotOptionSchema = new mongoose.Schema({
  optionText: { type: String },
  isCorrect: { type: Boolean, default: false },
});

const questionSnapshotSchema = new mongoose.Schema(
  {
    question: { type: String },
    type: { type: String, enum: ['objective', 'subjective', 'multiple_correct'] },
    options: [snapshotOptionSchema],
    correctAnswerText: { type: String },
    marks: { type: Number },
  },
  { _id: false } // the question id is answer.questionId
);

const answerSchema = new mongoose.Schema({
  questionId: {
    type: mongoose.Schema.Types.ObjectId,
  },
  isAttempted: {
    type: Boolean,
    default: false,
  },
  // Position of the question in the student's (shuffled) paper. Display only —
  // never use it to look up the question; use questionId.
  questionIndex: {
    type: Number,
    required: true,
  },
  questionType: {
    type: String,
    enum: ['objective', 'subjective', 'multiple_correct'],
    default: 'objective',
  },
  selectedOptionId: {
    type: mongoose.Schema.Types.ObjectId,
  },
  // All selected options (multiple-correct questions; single-element for objective).
  selectedOptionIds: [{
    type: mongoose.Schema.Types.ObjectId,
  }],
  answerText: {
    type: String,
  },
  isCorrect: {
    type: Boolean,
    required: true,
  },
  aiGraded: {
    type: Boolean,
    default: false,
  },
  // Subjective answer that could not be graded automatically (no exact match and
  // no AI grader available). Scores 0 until a teacher grades it.
  pendingReview: {
    type: Boolean,
    default: false,
  },
  teacherGraded: {
    type: Boolean,
    default: false,
  },
  // Marks for this answer (positive when correct, negative when penalised).
  marksAwarded: {
    type: Number,
    default: 0,
  },
  // Marks available for this question.
  maxMarks: {
    type: Number,
    default: 1,
  },
  // Question copy (see questionSnapshotSchema). Missing on submissions made before 2026-12-16.
  snapshot: {
    type: questionSnapshotSchema,
    default: undefined,
  },
});

const examSubmissionSchema = new mongoose.Schema(
  {
    examId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Exam",
      required: true,
    },
    studentId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    studentName: {
      type: String,
      required: true,
    },
    studentEmail: {
      type: String,
      required: true,
    },
    answers: [answerSchema],
    // Marks obtained (can be negative when negative marking applies).
    score: {
      type: Number,
      required: true,
      default: 0,
    },
    // Number of questions served to the student.
    totalQuestions: {
      type: Number,
      required: true,
    },
    // Sum of marks of all served questions. Legacy submissions lack this field;
    // for them totalMarks === totalQuestions (every question was worth 1).
    totalMarks: {
      type: Number,
    },
    percentage: {
      type: Number,
      default: 0,
    },
    passingPercentage: {
      type: Number,
    },
    passed: {
      type: Boolean,
    },
    correctCount: { type: Number, default: 0 },
    incorrectCount: { type: Number, default: 0 },
    unattemptedCount: { type: Number, default: 0 },
    pendingReviewCount: { type: Number, default: 0 },
    negativeMarksApplied: { type: Number, default: 0 },
    cheatingViolations: {
      noFaceCount: { type: Number, default: 0 },
      multipleFaceCount: { type: Number, default: 0 },
      cellPhoneCount: { type: Number, default: 0 },
      prohibitedObjectCount: { type: Number, default: 0 },
      thirdEyeDisconnectCount: { type: Number, default: 0 },
      copyPasteCount: { type: Number, default: 0 },
      backgroundNoiseCount: { type: Number, default: 0 },
      screenshotCount: { type: Number, default: 0 },
    },
    trustScore: {
      type: Number,
      default: 100,
    },
    submittedAt: {
      type: Date,
      default: Date.now,
    },
  },
  { timestamps: true }
);

// ── Indexes ────────────────────────────────────────────────────────────────────
// Compound index for fetching a student's submissions (most common query pattern)
examSubmissionSchema.index({ studentId: 1, submittedAt: -1 });
// Compound index for teacher viewing all submissions for a given exam
examSubmissionSchema.index({ examId: 1, submittedAt: -1 });
// Index: allow fetching all submissions for a student-exam combination (since multiple attempts are supported)
examSubmissionSchema.index({ examId: 1, studentId: 1 });

const ExamSubmission = mongoose.model("ExamSubmission", examSubmissionSchema);
export default ExamSubmission;
