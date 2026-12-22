import crypto from "crypto";
import ThirdEyeSession from "../models/ThirdEyeSession.js";

/*
 * Third Eye (phone room camera) enforcement helpers.
 *
 * Flow: the desktop exam page creates a session (random token in the QR link) → the phone page sends
 * heartbeats with that token while its camera is live → the desktop confirms ("verify") once the phone's
 * video arrives. Questions are served only to a verified session with a recent heartbeat; a submission
 * needs the attempt to have been verified at least once.
 *
 * Limit: the server never sees the video, so this proves the QR page was opened and the desktop reported
 * a stream, not that a real separate phone watched the room.
 */

// The phone sends a heartbeat every 5 s.
export const HEARTBEAT_INTERVAL_MS = 5 * 1000;
// "verify" needs a heartbeat this recent (the phone page is open right now).
export const VERIFY_HEARTBEAT_MAX_AGE_MS = 15 * 1000;
// Questions are served only while the latest heartbeat is at most this old.
export const QUESTIONS_HEARTBEAT_MAX_AGE_MS = 30 * 1000;

export const createThirdEyeToken = () => crypto.randomBytes(32).toString("hex");

export const hashThirdEyeToken = (token) =>
  crypto.createHash("sha256").update(String(token)).digest("hex");

export const isValidThirdEyeTokenFormat = (token) =>
  typeof token === "string" && /^[0-9a-f]{64}$/.test(token);

const heartbeatAge = (session, now = Date.now()) =>
  session?.phoneLastSeenAt ? now - new Date(session.phoneLastSeenAt).getTime() : Infinity;

export const hasRecentHeartbeat = (session, maxAgeMs, now = Date.now()) =>
  heartbeatAge(session, now) <= maxAgeMs;

// Throws a 403 with an apiCode (sent to the client as `code`) — not an auth code, so no logout.
function thirdEyeError(res, apiCode, message) {
  res.status(403);
  const error = new Error(message);
  error.apiCode = apiCode;
  return error;
}

export const findThirdEyeSession = (examId, studentId, attempt) =>
  ThirdEyeSession.findOne({ examId, studentId, attempt }).lean();

// getQuestions: verified session for this attempt + phone still sending heartbeats.
export async function assertThirdEyeReadyForQuestions(exam, req, res, attempt) {
  if (req.user?.role !== "student" || !exam.requiresThirdEye) return;
  const session = await findThirdEyeSession(exam._id, req.user._id, attempt);
  if (!session || session.status !== "verified") {
    throw thirdEyeError(res, "THIRD_EYE_REQUIRED",
      "This exam requires the Third Eye room camera. Connect your phone before the questions are shown.");
  }
  if (!hasRecentHeartbeat(session, QUESTIONS_HEARTBEAT_MAX_AGE_MS)) {
    throw thirdEyeError(res, "THIRD_EYE_STALE",
      "The Third Eye phone camera stopped responding. Reconnect your phone to continue.");
  }
}

// submitExam: this attempt must have been verified at least once (a late disconnect is a logged violation).
export async function assertThirdEyeVerifiedForSubmit(exam, req, res, attempt) {
  if (req.user?.role !== "student" || !exam.requiresThirdEye) return;
  const session = await findThirdEyeSession(exam._id, req.user._id, attempt);
  if (!session?.firstVerifiedAt) {
    throw thirdEyeError(res, "THIRD_EYE_REQUIRED",
      "This exam requires the Third Eye room camera, which was never connected for this attempt.");
  }
}
