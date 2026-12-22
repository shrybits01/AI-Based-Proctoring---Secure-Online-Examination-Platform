import mongoose from "mongoose";

// restructure question schema to match frontend format
const optionSchema = new mongoose.Schema({
  optionText: {
    type: String,
    required: true,
  },
  isCorrect: {
    type: Boolean,
    required: true,
  },
});

const questionSchema = new mongoose.Schema({
  question: {
    type: String,
    required: true,
  },
  type: {
    type: String,
    enum: ['objective', 'subjective', 'multiple_correct'],
    default: 'objective',
  },
  correctAnswerText: {
    type: String,
  },
  options: [optionSchema],
  // Marks awarded for a correct answer. Defaults to 1 so existing questions keep
  // their previous weight (every question used to be worth exactly 1 mark).
  marks: {
    type: Number,
    default: 1,
    min: 0,
  },
});

const examSchema = new mongoose.Schema(
  {
    examName: {
      type: String,
      required: true
    },
    examType: {
      type: String,
      enum: ['objective', 'subjective', 'both'],
      default: 'objective'
    },
    allowedAttempts: {
      type: Number,
      required: true,
      default: 1,
      min: 0
    },
    // Maximum number of questions in this exam (the question bank is capped at this value).
    totalQuestions: {
      type: Number,
      required: true
    },
    // Optional paper size: each attempt gets this many random questions from the bank.
    // null = every question in the bank (the previous behaviour). Never above totalQuestions.
    questionsPerStudent: {
      type: Number,
      min: 1,
      default: null,
    },
    duration: {
      type: Number,
      required: true
    },
    liveDate: {
      type: Date,
      required: true
    },
    deadDate: {
      type: Date,
      required: true
    },
    questions: [questionSchema],
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User"
    },
    requiresThirdEye: {
      type: Boolean,
      default: false,
    },
    violationLimit: {
      type: Number,
      min: 1,
      max: 20,
      default: 3,
    },
    allowNegativeMarking: {
      type: Boolean,
      default: false,
    },
    // Marks deducted per attempted-but-incorrect answer (e.g. 0.2). Only used when
    // allowNegativeMarking is true. Stored exactly as configured (no rounding).
    negativeMarks: {
      type: Number,
      default: 0,
      min: 0,
    },
    // Minimum percentage of total marks required to pass. Defaults to 40, the value
    // that was previously hardcoded in the frontend.
    passingPercentage: {
      type: Number,
      default: 40,
      min: 0,
      max: 100,
    },
    description: {
      type: String,
      default: "",
    },
    // Empty array = assigned to ALL students (including future registrations).
    // Otherwise a list of student emails / university IDs / user IDs.
    allowedUsers: [{
      type: String,
    }],
    // How the teacher assigned the exam (lets the edit form reopen in the same mode):
    // all = every student incl. future registrations (allowedUsers empty); registered = the students
    // registered when the exam was saved (their user IDs; later registrations get no access);
    // custom = hand-picked list. null on older exams: derived from allowedUsers.
    studentAccess: {
      type: String,
      enum: ["all", "registered", "custom", null],
      default: null,
    },
  },
  { timestamps: true }
);

// ── Indexes ────────────────────────────────────────────────────────────────────
// For teacher's exam list filtered by creator
examSchema.index({ createdBy: 1 });
// For date-range availability checks (active/upcoming exams)
examSchema.index({ liveDate: 1, deadDate: 1 });

export default mongoose.model("Exam", examSchema);
