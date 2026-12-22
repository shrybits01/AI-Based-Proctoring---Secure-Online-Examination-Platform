import mongoose from "mongoose";

// Registration OTP. Keyed by mobile number; may be delivered by SMS and/or email.
// The OTP itself is never stored — only its SHA-256 hash.
const mobileOtpSchema = new mongoose.Schema({
    mobileNumber: {
        type: String,
        required: true,
    },
    email: {
        type: String,
        default: null,
        lowercase: true,
        trim: true,
    },
    otpHash: {
        type: String,
        required: true,
    },
    attempts: {
        type: Number,
        default: 0,
    },
    verified: {
        type: Boolean,
        default: false,
    },
    verifiedAt: {
        type: Date,
        default: null,
    },
    createdAt: {
        type: Date,
        default: Date.now,
        // TTL kept at 600s (unchanged, so the existing Mongo index stays valid).
        // On successful verification createdAt is refreshed, giving the user another
        // 10 minutes to finish registration. Code-level expiry is also enforced in
        // userController because the TTL monitor only runs about once a minute.
        expires: 600,
    },
});

// Index for fast OTP lookup by mobile number
mobileOtpSchema.index({ mobileNumber: 1 });

const MobileOtp = mongoose.model("MobileOtp", mobileOtpSchema);
export default MobileOtp;
