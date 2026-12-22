import CheatingLog, { PROCTORING_EVENT_COUNTERS } from "../models/CheatingLog.js";
import Exam from "../models/Exam.js";
import mongoose from "mongoose";
import asyncHandler from "../middleware/asyncHandler.js";
import { assertExamOwner } from "../utils/examOwner.js";

const BROWSER_EVENT_TYPES = new Set(["copyPaste", "screenshot"]);

// Record one proctoring event for the logged-in student.
// The server only ever appends events and increments counters: the client can no longer
// set counter values or replace the event list (the trust score is computed from this log).
export const createCheatingLog = asyncHandler(async (req, res) => {
  const { examId, event } = req.body;

  if (!mongoose.Types.ObjectId.isValid(examId)) {
    res.status(400);
    throw new Error("Invalid Exam ID format");
  }

  const exam = await Exam.findById(examId);
  if (!exam) {
    res.status(404);
    throw new Error("Exam not found");
  }

  if (!event || typeof event !== "object") {
    res.status(400);
    throw new Error("A proctoring event is required");
  }
  // backgroundNoise isn't detected yet (fixes.md item I), so it isn't accepted either.
  const counter = event.type === "backgroundNoise" ? null : PROCTORING_EVENT_COUNTERS[event.type];
  if (!counter) {
    res.status(400);
    throw new Error("Invalid proctoring event type");
  }
  // Keyboard/clipboard events come from the browser; camera events from a camera.
  const browserEvent = BROWSER_EVENT_TYPES.has(event.type);
  const source = browserEvent
    ? "browser"
    : ["student_camera", "room_camera"].includes(event.source) ? event.source : "student_camera";
  const now = new Date();
  const clientTime = new Date(event.occurredAt);
  const safeEvent = {
    type: event.type,
    details: String(event.details || event.type).slice(0, 500),
    source,
    // Browser time is kept for display only if it's sane (not in the future).
    occurredAt: Number.isNaN(clientTime.getTime()) || clientTime > now ? now : clientTime,
    loggedAt: now,
  };

  const initialCounts = Object.fromEntries(
    Object.values(PROCTORING_EVENT_COUNTERS).map((field) => [field, 0])
  );
  delete initialCounts[counter];

  const eventLog = await CheatingLog.findOneAndUpdate(
    { examId, studentId: req.user._id },
    {
      $inc: { [counter]: 1 },
      $push: { events: safeEvent },
      $setOnInsert: {
        examId,
        studentId: req.user._id,
        username: req.user.name,
        email: req.user.email,
        ...initialCounts,
      },
    },
    { new: true, upsert: true, runValidators: true }
  );
  const populatedEventLog = await eventLog.populate("examId", "examName totalQuestions duration");
  res.status(201).json(populatedEventLog);
});

// Get cheating logs for an exam (the exam's owner or an admin only)
export const getCheatingLogs = asyncHandler(async (req, res) => {
  const { examId } = req.params;

  if (!mongoose.Types.ObjectId.isValid(examId)) {
    res.status(400);
    throw new Error("Invalid Exam ID format");
  }
  const exam = await Exam.findById(examId).select("createdBy").lean();
  if (!exam) {
    res.status(404);
    throw new Error("Exam not found");
  }
  assertExamOwner(exam, req, res, "view");

  const logs = await CheatingLog.find({ examId })
    .populate("examId", "examName totalQuestions duration")
    .sort({ updatedAt: -1 });
  res.status(200).json(logs);
});
