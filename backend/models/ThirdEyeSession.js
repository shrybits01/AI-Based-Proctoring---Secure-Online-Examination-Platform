import mongoose from "mongoose";

/*
 * Third Eye (phone room-camera) verification session.
 *
 * One session per (exam, student, attempt). The desktop exam page creates it and
 * embeds a random token in the QR URL. The phone page sends heartbeats with that
 * token while its camera stream is live; the desktop confirms once it receives the
 * stream. The backend refuses to serve questions (and to accept a submission) for
 * exams with requiresThirdEye until the session is verified.
 */
const thirdEyeSessionSchema = new mongoose.Schema(
  {
    examId: { type: mongoose.Schema.Types.ObjectId, ref: "Exam", required: true },
    studentId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    // Attempt number (= number of submissions made before this attempt).
    attempt: { type: Number, required: true },
    // SHA-256 of the token in the QR link (the raw token is never stored).
    tokenHash: { type: String, required: true },
    status: {
      type: String,
      enum: ["pending", "verified"],
      default: "pending",
    },
    phoneLastSeenAt: { type: Date, default: null },
    phoneAudioAvailable: { type: Boolean, default: false },
    // Latest successful verification (reset to pending when a new QR token is issued).
    verifiedAt: { type: Date, default: null },
    // First successful verification for this attempt (never reset). Required to submit.
    firstVerifiedAt: { type: Date, default: null },
    createdAt: { type: Date, default: Date.now, expires: 60 * 60 * 24 }, // auto-clean after 24h
  }
);

thirdEyeSessionSchema.index({ examId: 1, studentId: 1, attempt: 1 }, { unique: true });
thirdEyeSessionSchema.index({ tokenHash: 1 });

export default mongoose.model("ThirdEyeSession", thirdEyeSessionSchema);
