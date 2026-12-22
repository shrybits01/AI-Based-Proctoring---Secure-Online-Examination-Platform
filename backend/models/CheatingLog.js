import mongoose from "mongoose";

// Proctoring event types and the counter field each one increments.
export const PROCTORING_EVENT_COUNTERS = {
  noFace: "noFaceCount",
  multipleFace: "multipleFaceCount",
  cellPhone: "cellPhoneCount",
  prohibitedObject: "prohibitedObjectCount",
  thirdEyeDisconnect: "thirdEyeDisconnectCount",
  copyPaste: "copyPasteCount",
  backgroundNoise: "backgroundNoiseCount",
  screenshot: "screenshotCount",
};

const proctoringEventSchema = new mongoose.Schema(
  {
    type: {
      type: String,
      enum: Object.keys(PROCTORING_EVENT_COUNTERS),
      required: true,
    },
    details: { type: String, required: true },
    source: {
      type: String,
      enum: ["student_camera", "room_camera", "room_microphone", "browser"],
      required: true,
    },
    occurredAt: { type: Date, required: true },
    // Server time when the event was received. Used to assign events to an attempt
    // (occurredAt comes from the browser and can't be trusted for that).
    loggedAt: { type: Date, default: Date.now },
  },
  { _id: false }
);

const cheatingLogSchema = new mongoose.Schema(
  {
    noFaceCount: { type: Number, default: 0 },
    multipleFaceCount: { type: Number, default: 0 },
    cellPhoneCount: { type: Number, default: 0 },
    prohibitedObjectCount: { type: Number, default: 0 },
    thirdEyeDisconnectCount: { type: Number, default: 0 },
    copyPasteCount: { type: Number, default: 0 },
    backgroundNoiseCount: { type: Number, default: 0 },
    screenshotCount: { type: Number, default: 0 },
    examId: { type: mongoose.Schema.Types.ObjectId, ref: "Exam", required: true },
    studentId: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
    username: { type: String },
    email: { type: String },
    events: { type: [proctoringEventSchema], default: [] },
  },
  { timestamps: true }
);

cheatingLogSchema.index({ examId: 1, studentId: 1 });

// Trust-score penalty per event. backgroundNoise is not detected yet (fixes.md item I).
export const TRUST_PENALTIES = {
  noFace: 10,
  multipleFace: 15,
  cellPhone: 20,
  prohibitedObject: 20,
  thirdEyeDisconnect: 5,
  copyPaste: 10,
  backgroundNoise: 0,
  screenshot: 15,
};

// Per-attempt violation counts + trust score, computed only from the server's log.
// Events received after `since` (the previous submission, or null for the first attempt)
// belong to the current attempt.
export const summarizeAttemptViolations = (log, since) => {
  const counts = Object.fromEntries(Object.values(PROCTORING_EVENT_COUNTERS).map((c) => [c, 0]));
  const sinceMs = since ? new Date(since).getTime() : null;
  for (const event of log?.events || []) {
    const counter = PROCTORING_EVENT_COUNTERS[event.type];
    if (!counter) continue;
    const at = new Date(event.loggedAt || event.occurredAt).getTime();
    if (sinceMs !== null && !(at > sinceMs)) continue;
    counts[counter] += 1;
  }
  let trustScore = 100;
  for (const [type, counter] of Object.entries(PROCTORING_EVENT_COUNTERS)) {
    trustScore -= counts[counter] * (TRUST_PENALTIES[type] || 0);
  }
  return { cheatingViolations: counts, trustScore: Math.max(0, trustScore) };
};

export default mongoose.model("CheatingLog", cheatingLogSchema);
