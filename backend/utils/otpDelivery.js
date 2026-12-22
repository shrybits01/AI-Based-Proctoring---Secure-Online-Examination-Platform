import crypto from "crypto";
import nodemailer from "nodemailer";

/*
 * OTP generation, hashing and delivery.
 *
 * Delivery channels (used in this order, every configured channel is attempted):
 *   - Email: nodemailer Gmail transport using EMAIL_USER / EMAIL_PASS (Gmail app password).
 *   - SMS:   Twilio REST API using TWILIO_ACCOUNT_SID / TWILIO_AUTH_TOKEN / TWILIO_FROM_NUMBER.
 *
 * OTPs are NEVER returned in API responses. When no channel is configured:
 *   - production  -> delivery fails (callers return HTTP 503).
 *   - development -> the OTP is printed to the backend console only, clearly marked DEV ONLY,
 *                    so local development stays possible without real credentials.
 */

export const OTP_TTL_MS = 10 * 60 * 1000;       // 10 minutes
export const OTP_MAX_ATTEMPTS = 5;               // wrong guesses before the OTP is invalidated
export const OTP_RESEND_COOLDOWN_MS = 60 * 1000; // 1 minute between sends

export const generateOtp = () => crypto.randomInt(100000, 1000000).toString();

export const hashOtp = (otp) =>
  crypto.createHash("sha256").update(String(otp).trim()).digest("hex");

export const otpMatches = (otp, storedHash) => {
  if (!otp || !storedHash) return false;
  const candidate = Buffer.from(hashOtp(otp), "hex");
  const expected = Buffer.from(String(storedHash), "hex");
  return candidate.length === expected.length && crypto.timingSafeEqual(candidate, expected);
};

const isProduction = () => process.env.NODE_ENV === "production";

export const isEmailConfigured = () => !!(process.env.EMAIL_USER && process.env.EMAIL_PASS);
export const isSmsConfigured = () => !!(
  process.env.TWILIO_ACCOUNT_SID &&
  process.env.TWILIO_AUTH_TOKEN &&
  process.env.TWILIO_FROM_NUMBER
);

let transporter = null;
const getTransporter = () => {
  if (!transporter) {
    transporter = nodemailer.createTransport({
      service: process.env.EMAIL_SERVICE || "gmail",
      auth: { user: process.env.EMAIL_USER, pass: process.env.EMAIL_PASS },
    });
  }
  return transporter;
};

const escapeHtml = (value) => String(value ?? "")
  .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
  .replace(/"/g, "&quot;").replace(/'/g, "&#39;");

const PURPOSE_TEXT = {
  registration: { subject: "EXAMORA — Your verification code", heading: "Verify your account" },
  "password-reset": { subject: "EXAMORA — Your password reset code", heading: "Password reset request" },
};

const sendEmailOtp = async ({ email, otp, name, purpose }) => {
  const text = PURPOSE_TEXT[purpose] || PURPOSE_TEXT.registration;
  await getTransporter().sendMail({
    from: `"EXAMORA" <${process.env.EMAIL_USER}>`,
    to: email,
    subject: text.subject,
    text: `Your EXAMORA code is ${otp}. It expires in 10 minutes. If you did not request it, ignore this email.`,
    html: '<div style="font-family:sans-serif;max-width:480px;margin:auto;padding:32px;border-radius:12px;background:#f8f6ff;border:1px solid #ede9fe">' +
      '<h2 style="color:#6c63ff;margin-bottom:4px">EXAMORA</h2>' +
      `<p style="color:#555;margin-bottom:24px">${text.heading}</p>` +
      `<p style="color:#333">Hi <strong>${escapeHtml(name || "there")}</strong>,</p>` +
      '<p style="color:#333">Use the code below. It expires in <strong>10 minutes</strong>.</p>' +
      '<div style="text-align:center;margin:32px 0">' +
      `<span style="display:inline-block;letter-spacing:12px;font-size:40px;font-weight:800;color:#6c63ff;background:#ede9fe;padding:16px 28px;border-radius:12px">${otp}</span>` +
      "</div>" +
      '<p style="color:#888;font-size:13px">If you didn\'t request this, you can safely ignore this message.</p>' +
      "</div>",
  });
};

const sendSmsOtp = async ({ mobileNumber, otp }) => {
  const sid = process.env.TWILIO_ACCOUNT_SID;
  const auth = Buffer.from(`${sid}:${process.env.TWILIO_AUTH_TOKEN}`).toString("base64");
  const body = new URLSearchParams({
    To: mobileNumber,
    From: process.env.TWILIO_FROM_NUMBER,
    Body: `Your EXAMORA verification code is ${otp}. It expires in 10 minutes.`,
  });
  const response = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, {
    method: "POST",
    headers: {
      Authorization: `Basic ${auth}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body,
  });
  if (!response.ok) {
    let detail = "";
    try { detail = (await response.json())?.message || ""; } catch { /* ignore */ }
    throw new Error(`SMS provider rejected the request (${response.status}) ${detail}`.trim());
  }
};

export const maskEmail = (email) => {
  const [user, domain] = String(email || "").split("@");
  if (!user || !domain) return "your email";
  return `${user.slice(0, 2)}${"*".repeat(Math.max(1, user.length - 2))}@${domain}`;
};

export const maskMobile = (mobile) => {
  const digits = String(mobile || "");
  return digits.length > 4 ? `${"*".repeat(digits.length - 4)}${digits.slice(-4)}` : "your phone";
};

/**
 * Deliver an OTP through every configured channel.
 * Resolves to { delivered: boolean, channels: string[], devFallback: boolean }.
 * Never throws for delivery problems; never logs the OTP outside development fallback.
 */
export const deliverOtp = async ({ otp, email, mobileNumber, name, purpose = "registration" }) => {
  const channels = [];
  const failures = [];

  if (email && isEmailConfigured()) {
    try {
      await sendEmailOtp({ email, otp, name, purpose });
      channels.push("email");
    } catch (error) {
      failures.push(`email: ${error.message}`);
    }
  }

  if (mobileNumber && isSmsConfigured()) {
    try {
      await sendSmsOtp({ mobileNumber, otp });
      channels.push("sms");
    } catch (error) {
      failures.push(`sms: ${error.message}`);
    }
  }

  if (failures.length > 0) {
    // Log the failure reason only — never the OTP itself.
    console.error(`[OTP] Delivery problem (${purpose}):`, failures.join(" | "));
  }

  if (channels.length > 0) {
    return { delivered: true, channels, devFallback: false };
  }

  if (!isProduction()) {
    console.warn(
      "\n=== DEV ONLY: OTP delivery is not configured (set EMAIL_USER/EMAIL_PASS or TWILIO_*) ===\n" +
      `Purpose: ${purpose} | To: ${email || ""} ${mobileNumber || ""}\nOTP: ${otp}\n` +
      "=== This console fallback is disabled when NODE_ENV=production ===\n"
    );
    return { delivered: true, channels: ["dev-console"], devFallback: true };
  }

  return { delivered: false, channels: [], devFallback: false };
};

export const describeChannels = ({ channels, email, mobileNumber }) => {
  const parts = [];
  if (channels.includes("email")) parts.push(maskEmail(email));
  if (channels.includes("sms")) parts.push(maskMobile(mobileNumber));
  if (channels.includes("dev-console")) {
    return "OTP generated. Delivery is not configured on this server; in development the code is printed in the backend console.";
  }
  return `OTP sent to ${parts.join(" and ")}. It expires in 10 minutes.`;
};
