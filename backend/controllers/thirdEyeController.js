import mongoose from "mongoose";
import asyncHandler from "../middleware/asyncHandler.js";
import Exam from "../models/Exam.js";
import ExamSubmission from "../models/ExamSubmission.js";
import ThirdEyeSession from "../models/ThirdEyeSession.js";
import { assertStudentAssigned, assertExamWindow } from "./examController.js";
import {
  createThirdEyeToken,
  hashThirdEyeToken,
  isValidThirdEyeTokenFormat,
  hasRecentHeartbeat,
  findThirdEyeSession,
  HEARTBEAT_INTERVAL_MS,
  VERIFY_HEARTBEAT_MAX_AGE_MS,
} from "../utils/thirdEye.js";

// Loads the exam for a Third Eye call by the logged-in student and returns { exam, attempt }.
async function loadThirdEyeExam(req, res) {
  const { examId } = req.body || {};
  if (!mongoose.Types.ObjectId.isValid(examId)) {
    res.status(400);
    throw new Error("Invalid Exam ID format");
  }
  const exam = await Exam.findById(examId)
    .select("allowedUsers allowedAttempts liveDate deadDate duration requiresThirdEye")
    .lean();
  if (!exam) {
    res.status(404);
    throw new Error("Exam not found");
  }
  assertStudentAssigned(exam, req, res);
  if (!exam.requiresThirdEye) {
    res.status(400);
    throw new Error("This exam does not use Third Eye.");
  }
  const attempt = await ExamSubmission.countDocuments({ examId: exam._id, studentId: req.user._id });
  if (attempt >= (exam.allowedAttempts || 1)) {
    res.status(403);
    throw new Error("You have exceeded the maximum allowed attempts for this exam.");
  }
  return { exam, attempt };
}

// @desc  Start (or restart) the Third Eye session for the current attempt; returns the QR token once.
// @route POST /api/users/exam/third-eye/session   (student)
export const createThirdEyeSession = asyncHandler(async (req, res) => {
  const { exam, attempt } = await loadThirdEyeExam(req, res);
  assertExamWindow(exam, req, res);

  // A new token every time: older QR links (other tab, earlier page load) stop working.
  const token = createThirdEyeToken();
  await ThirdEyeSession.findOneAndUpdate(
    { examId: exam._id, studentId: req.user._id, attempt },
    {
      $set: {
        tokenHash: hashThirdEyeToken(token),
        status: "pending",
        verifiedAt: null,
        phoneLastSeenAt: null,
      },
      // firstVerifiedAt is kept: a page refresh mid-exam must not block the submission.
      $setOnInsert: { firstVerifiedAt: null, createdAt: new Date() },
    },
    { upsert: true, new: true, setDefaultsOnInsert: false }
  );

  res.status(201).json({ token, attempt, heartbeatIntervalMs: HEARTBEAT_INTERVAL_MS });
});

// @desc  Phone heartbeat (public: the phone isn't logged in; the token is the credential).
// @route POST /api/third-eye/heartbeat   { token }
export const thirdEyeHeartbeat = asyncHandler(async (req, res) => {
  const { token } = req.body || {};
  const notFound = () => {
    res.status(404);
    return new Error("This Third Eye link is no longer valid. Scan the new QR code on the exam screen.");
  };
  if (!isValidThirdEyeTokenFormat(token)) throw notFound();

  const session = await ThirdEyeSession.findOneAndUpdate(
    { tokenHash: hashThirdEyeToken(token) },
    { $set: { phoneLastSeenAt: new Date() } },
    { new: true, projection: { _id: 1 } }
  ).lean();
  if (!session) throw notFound();

  // Nothing about the exam or the student is returned.
  res.status(200).json({ ok: true, heartbeatIntervalMs: HEARTBEAT_INTERVAL_MS });
});

// @desc  Desktop confirms the phone's video arrived (needs a fresh phone heartbeat).
// @route POST /api/users/exam/third-eye/verify   (student)
export const verifyThirdEyeSession = asyncHandler(async (req, res) => {
  const { exam, attempt } = await loadThirdEyeExam(req, res);
  const session = await findThirdEyeSession(exam._id, req.user._id, attempt);
  if (!session) {
    res.status(400);
    throw new Error("No Third Eye session for this attempt. Reload the exam page to get a new QR code.");
  }
  if (!hasRecentHeartbeat(session, VERIFY_HEARTBEAT_MAX_AGE_MS)) {
    res.status(400);
    throw new Error("The phone page hasn't checked in yet. Keep the Third Eye page open on your phone.");
  }

  const now = new Date();
  await ThirdEyeSession.updateOne(
    { _id: session._id },
    { $set: { status: "verified", verifiedAt: now, firstVerifiedAt: session.firstVerifiedAt || now } }
  );
  res.status(200).json({ verified: true, verifiedAt: now });
});
