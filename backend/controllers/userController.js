import User from "../models/User.js";
import MobileOtp from "../models/MobileOtp.js";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import asyncHandler from "../middleware/asyncHandler.js";
import cloudinary from "../config/cloudinary.js";
import {
  OTP_MAX_ATTEMPTS,
  OTP_RESEND_COOLDOWN_MS,
  OTP_TTL_MS,
  deliverOtp,
  describeChannels,
  generateOtp,
  hashOtp,
  otpMatches,
} from "../utils/otpDelivery.js";

const escapeRegex = (value) => value.replace(/[-[\]{}()*+?.,\\^$|#\s]/g, "\\$&");

const signToken = (user) => jwt.sign(
  { id: user._id, role: user.role, name: user.name, email: user.email },
  process.env.JWT_SECRET,
  { expiresIn: "1d" }
);

// Single shape for every auth/profile response so the frontend state (and
// localStorage) always carries the same fields — including profilePic.
const buildUserPayload = (user, token, message) => ({
  _id: user._id,
  name: user.name,
  email: user.email,
  role: user.role,
  gender: user.gender,
  universityId: user.universityId,
  teacherId: user.teacherId,
  mobileNumber: user.mobileNumber,
  isMobileVerified: user.isMobileVerified,
  profilePic: user.profilePic || "",
  token,
  ...(message ? { message } : {}),
});

// REGISTER
export const registerUser = asyncHandler(async (req, res) => {
  const {
    name, email, password, role, gender, universityId, teacherId,
    mobileNumber,
  } = req.body;

  if (!name || !email || !password || !mobileNumber || !gender) {
    res.status(400);
    throw new Error("Please fill in all required fields");
  }

  const requestedRole = role || "student";
  if (!["student", "teacher"].includes(requestedRole)) {
    res.status(400);
    throw new Error("Invalid registration role");
  }
  // Teacher invite code removed at the user's request (2026-11-27): anyone can register as a teacher.

  const cleanEmail = email.toString().trim().toLowerCase();
  const cleanMobile = mobileNumber.toString().trim();
  const cleanName = name.toString().trim();

  // Mobile OTP verification removed at the user's request (2026-11-27) so registration works
  // without email/SMS delivery. The /send-mobile-otp and /verify-mobile-otp endpoints are kept
  // (unused) so verification can be switched back on later.
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    res.status(400);
    throw new Error("Please enter a valid email address");
  }
  if (password.toString().length < 6) {
    res.status(400);
    throw new Error("Password must be at least 6 characters");
  }

  const userExists = await User.findOne({
    email: { $regex: new RegExp("^" + escapeRegex(cleanEmail) + "$", "i") },
  }).lean();
  if (userExists) {
    res.status(400);
    throw new Error("User already exists with this email");
  }

  const salt = await bcrypt.genSalt(10);
  const hashedPassword = await bcrypt.hash(password.toString(), salt);

  const user = await User.create({
    name: cleanName,
    email: cleanEmail,
    password: hashedPassword,
    role: requestedRole,
    gender,
    universityId: requestedRole === "student" ? (universityId ? universityId.toString().trim() : null) : null,
    teacherId: requestedRole === "teacher" ? (teacherId ? teacherId.toString().trim() : null) : null,
    mobileNumber: cleanMobile,
    isMobileVerified: false, // not verified: OTP step is switched off
  });

  res.status(201).json(buildUserPayload(user, signToken(user), "Registration successful"));
});

// MOBILE OTP (Sending & Verification) — used during registration.
// The OTP is delivered by SMS (Twilio) and/or to the email entered on the form.
export const sendMobileOtp = asyncHandler(async (req, res) => {
  const { mobileNumber, email, name } = req.body;
  if (!mobileNumber) {
    res.status(400);
    throw new Error("Mobile number is required");
  }

  const cleanMobile = mobileNumber.toString().trim();
  const cleanEmail = email ? email.toString().trim().toLowerCase() : null;
  if (!/^\+?[0-9]{7,15}$/.test(cleanMobile)) {
    res.status(400);
    throw new Error("Enter a valid mobile number (digits only, optional leading +)");
  }

  const existing = await MobileOtp.findOne({ mobileNumber: cleanMobile });
  if (existing && !existing.verified &&
      Date.now() - new Date(existing.createdAt).getTime() < OTP_RESEND_COOLDOWN_MS) {
    res.status(429);
    throw new Error("Please wait a minute before requesting another OTP");
  }

  const otp = generateOtp();
  const delivery = await deliverOtp({
    otp,
    email: cleanEmail,
    mobileNumber: cleanMobile,
    name,
    purpose: "registration",
  });

  if (!delivery.delivered) {
    res.status(503);
    throw new Error("OTP delivery is not configured on the server. Please contact the administrator.");
  }

  await MobileOtp.findOneAndUpdate(
    { mobileNumber: cleanMobile },
    {
      mobileNumber: cleanMobile,
      // Bind the verification to the email on the form (whatever the delivery channel),
      // so a verified number cannot be used to register a different email.
      email: cleanEmail,
      otpHash: hashOtp(otp),
      attempts: 0,
      verified: false,
      verifiedAt: null,
      createdAt: new Date(),
      $unset: { otp: "" }, // remove plaintext field from legacy documents
    },
    { upsert: true, new: true }
  );

  res.status(200).json({
    message: describeChannels({ channels: delivery.channels, email: cleanEmail, mobileNumber: cleanMobile }),
    channels: delivery.channels.filter((channel) => channel !== "dev-console"),
  });
});

export const verifyMobileOtp = asyncHandler(async (req, res) => {
  const { mobileNumber, otp } = req.body;
  if (!mobileNumber || !otp) {
    res.status(400);
    throw new Error("Mobile number and OTP are required");
  }

  const cleanMobile = mobileNumber.toString().trim();
  const otpRecord = await MobileOtp.findOne({ mobileNumber: cleanMobile });
  const expired = !otpRecord ||
    Date.now() - new Date(otpRecord.createdAt).getTime() > OTP_TTL_MS;
  if (!otpRecord || !otpRecord.otpHash || expired) {
    res.status(400);
    throw new Error("Invalid or expired OTP. Please request a new one.");
  }
  if (otpRecord.verified) {
    return res.status(200).json({ message: "Mobile number already verified" });
  }
  if (otpRecord.attempts >= OTP_MAX_ATTEMPTS) {
    res.status(429);
    throw new Error("Too many incorrect attempts. Please request a new OTP.");
  }

  if (!otpMatches(otp, otpRecord.otpHash)) {
    otpRecord.attempts += 1;
    await otpRecord.save();
    res.status(400);
    throw new Error("Invalid OTP. Please check and try again.");
  }

  otpRecord.verified = true;
  otpRecord.verifiedAt = new Date();
  otpRecord.createdAt = new Date(); // restart the TTL so the user has time to finish registering
  await otpRecord.save();

  res.status(200).json({ message: "Mobile number verified successfully" });
});

// LOGIN
export const loginUser = asyncHandler(async (req, res) => {
  const { email, password } = req.body;

  if (!email || !password) {
    res.status(401);
    throw new Error("Invalid email or password");
  }

  const cleanEmail = email.toString().trim().toLowerCase();
  const cleanPassword = password.toString();

  const emailMatches = await User.find({
    email: { $regex: new RegExp(`^\\s*${escapeRegex(cleanEmail)}\\s*$`, "i") },
  }).limit(2);
  const user = emailMatches.length === 1 ? emailMatches[0] : null;

  if (!user) {
    res.status(401);
    throw new Error("Invalid email or password");
  }

  const hasBcryptHash = typeof user.password === "string" &&
    /^\$2[aby]\$\d{2}\$[./A-Za-z0-9]{53}$/.test(user.password);
  let isMatch = false;
  if (hasBcryptHash) {
    isMatch = await bcrypt.compare(cleanPassword, user.password);
    if (!isMatch && cleanPassword.trim() !== cleanPassword) {
      isMatch = await bcrypt.compare(cleanPassword.trim(), user.password);
    }
  }

  if (!isMatch) {
    res.status(401);
    throw new Error("Invalid email or password");
  }

  res.json(buildUserPayload(user, signToken(user), "Login successful"));
});

// PROFILE PICTURE — authenticated; uploads to Cloudinary and stores the URL on the user.
export const uploadProfilePicture = asyncHandler(async (req, res) => {
  if (!req.file) {
    res.status(400);
    throw new Error("Please select an image");
  }

  if (!process.env.CLOUDINARY_CLOUD_NAME || !process.env.CLOUDINARY_API_KEY ||
      !process.env.CLOUDINARY_API_SECRET) {
    res.status(503);
    throw new Error("Image storage (Cloudinary) is not configured on the server");
  }

  const user = await User.findById(req.user._id);
  if (!user) {
    res.status(404);
    throw new Error("User not found");
  }

  const fileStr = `data:${req.file.mimetype};base64,${req.file.buffer.toString("base64")}`;
  let result;
  try {
    result = await cloudinary.uploader.upload(fileStr, {
      folder: "procto-ai-profile-pictures",
      resource_type: "image",
    });
  } catch (error) {
    console.error("Profile picture upload failed:", error.message);
    res.status(502);
    throw new Error("Could not upload the image. Please try again.");
  }

  user.profilePic = result.secure_url;
  await user.save();

  res.status(200).json({
    ...buildUserPayload(user, signToken(user), "Profile picture updated"),
    imageUrl: result.secure_url,
  });
});

// LOGOUT
export const logoutUser = asyncHandler(async (req, res) => {
  res.status(200).json({ message: "Logout successful" });
});

const findUserByIdentifier = async (identifier) => {
  const cleanId = identifier.toString().trim();
  const caseInsensitiveRegex = new RegExp("^" + escapeRegex(cleanId) + "$", "i");
  return User.findOne({
    $or: [
      { email: caseInsensitiveRegex },
      { mobileNumber: cleanId },
      { universityId: caseInsensitiveRegex },
      { teacherId: caseInsensitiveRegex },
    ],
  });
};

const GENERIC_RESET_MESSAGE = "If that account is registered, an OTP has been sent to its registered email or mobile number.";

// FORGOT PASSWORD
export const forgotPassword = asyncHandler(async (req, res) => {
  const { identifier } = req.body;
  if (!identifier) {
    res.status(400);
    throw new Error("Email or Mobile Number is required");
  }

  const user = await findUserByIdentifier(identifier);
  // Same response whether or not the account exists (prevents account enumeration).
  if (!user) {
    return res.status(200).json({ message: GENERIC_RESET_MESSAGE });
  }

  if (user.resetOtpSentAt && Date.now() - new Date(user.resetOtpSentAt).getTime() < OTP_RESEND_COOLDOWN_MS) {
    res.status(429);
    throw new Error("Please wait a minute before requesting another OTP");
  }

  const otp = generateOtp();
  const delivery = await deliverOtp({
    otp,
    email: user.email,
    mobileNumber: user.mobileNumber,
    name: user.name,
    purpose: "password-reset",
  });

  if (!delivery.delivered) {
    res.status(503);
    throw new Error("OTP delivery is not configured on the server. Please contact the administrator.");
  }

  user.resetOtp = hashOtp(otp);
  user.resetOtpExpires = new Date(Date.now() + OTP_TTL_MS);
  user.resetOtpAttempts = 0;
  user.resetOtpSentAt = new Date();
  await user.save();

  return res.status(200).json({
    message: delivery.devFallback
      ? "OTP generated. Delivery is not configured on this server; in development the code is printed in the backend console."
      : GENERIC_RESET_MESSAGE,
  });
});

// VERIFY OTP
export const verifyOtp = asyncHandler(async (req, res) => {
  const { identifier, otp } = req.body;
  if (!identifier || !otp) {
    res.status(400);
    throw new Error("Email/Mobile and OTP are required");
  }

  const user = await findUserByIdentifier(identifier);
  if (!user || !user.resetOtp || !user.resetOtpExpires) {
    res.status(400);
    throw new Error("Invalid or expired OTP");
  }

  if (user.resetOtpExpires < new Date()) {
    user.resetOtp = null;
    user.resetOtpExpires = null;
    await user.save();
    res.status(400);
    throw new Error("OTP has expired. Please request a new one.");
  }

  if ((user.resetOtpAttempts || 0) >= OTP_MAX_ATTEMPTS) {
    user.resetOtp = null;
    user.resetOtpExpires = null;
    await user.save();
    res.status(429);
    throw new Error("Too many incorrect attempts. Please request a new OTP.");
  }

  if (!otpMatches(otp, user.resetOtp)) {
    user.resetOtpAttempts = (user.resetOtpAttempts || 0) + 1;
    await user.save();
    res.status(400);
    throw new Error("Invalid OTP. Please check and try again.");
  }

  const resetToken = jwt.sign(
    { id: user._id, purpose: "password-reset" },
    process.env.JWT_SECRET,
    { expiresIn: "10m" }
  );

  user.resetOtp = null;
  user.resetOtpExpires = null;
  user.resetOtpAttempts = 0;
  await user.save();

  res.status(200).json({ message: "OTP verified successfully", resetToken });
});

// RESET PASSWORD
export const resetPassword = asyncHandler(async (req, res) => {
  const { resetToken, newPassword } = req.body;
  if (!resetToken || !newPassword) {
    res.status(400);
    throw new Error("Reset token and new password are required");
  }

  if (newPassword.length < 6) {
    res.status(400);
    throw new Error("Password must be at least 6 characters");
  }

  let decoded;
  try {
    decoded = jwt.verify(resetToken, process.env.JWT_SECRET);
  } catch {
    res.status(400);
    throw new Error("Reset session expired. Please start over.");
  }

  if (decoded.purpose !== "password-reset") {
    res.status(400);
    throw new Error("Invalid reset token");
  }

  const user = await User.findById(decoded.id);
  if (!user) {
    res.status(404);
    throw new Error("User not found");
  }

  const salt = await bcrypt.genSalt(10);
  user.password = await bcrypt.hash(newPassword, salt);
  await user.save();

  res.status(200).json({ message: "Password reset successfully! You can now log in." });
});

// RESET PASSWORD (simple, no OTP) — temporary, user decision 2026-12-16.
// Anyone who knows an account's email / mobile / university ID / teacher ID can set a new
// password. The OTP endpoints above are kept (unused) for re-enabling later.
export const resetPasswordDirect = asyncHandler(async (req, res) => {
  const { identifier, newPassword } = req.body;
  const cleanId = typeof identifier === "string" ? identifier.trim() : "";
  if (!cleanId || !newPassword) {
    res.status(400);
    throw new Error("Email and new password are required");
  }

  if (typeof newPassword !== "string" || newPassword.length < 6) {
    res.status(400);
    throw new Error("Password must be at least 6 characters");
  }

  // An email identifies exactly one account. Mobile numbers / IDs are not unique, so a plain
  // findOne could pick (and reset) someone else's account: refuse when more than one matches.
  const exactCI = new RegExp("^\\s*" + escapeRegex(cleanId) + "\\s*$", "i");
  const query = cleanId.includes("@")
    ? { email: exactCI }
    : { $or: [{ mobileNumber: exactCI }, { universityId: exactCI }, { teacherId: exactCI }] };
  const matches = await User.find(query).limit(2);
  if (matches.length === 0) {
    res.status(404);
    throw new Error("No account found with that email or mobile number");
  }
  if (matches.length > 1) {
    res.status(409);
    throw new Error("More than one account uses this mobile number or ID. Please enter your email address instead.");
  }
  const user = matches[0];

  const salt = await bcrypt.genSalt(10);
  user.password = await bcrypt.hash(newPassword, salt);
  user.resetOtp = null;
  user.resetOtpExpires = null;
  user.resetOtpAttempts = 0;
  await user.save();

  res.status(200).json({ message: "Password reset successfully! You can now log in." });
});

/* ─── UPDATE USER PROFILE ───────────────────────────────────────────── */
export const updateUserProfile = asyncHandler(async (req, res) => {
  const user = await User.findById(req.user.id);
  if (!user) {
    res.status(404);
    throw new Error("User not found");
  }

  user.name = req.body.name || user.name;

  // Email change: normalise, validate, and refuse an address another account already uses
  // (previously Mongo's raw E11000 error came back as a 500, leaking the other user's email).
  if (req.body.email !== undefined && req.body.email !== null && req.body.email !== "") {
    if (typeof req.body.email !== "string") {
      res.status(400);
      throw new Error("Please enter a valid email address");
    }
    const newEmail = req.body.email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(newEmail)) {
      res.status(400);
      throw new Error("Please enter a valid email address");
    }
    if (newEmail !== user.email) {
      const taken = await User.exists({ email: newEmail, _id: { $ne: user._id } });
      if (taken) {
        res.status(400);
        throw new Error("This email is already used by another account");
      }
      user.email = newEmail;
    }
  }

  user.gender = req.body.gender || user.gender;
  // Role is NOT editable from the profile form: allowing it let any student
  // promote themselves to teacher. Roles are assigned at registration only.

  if (user.role === 'student') {
    user.universityId = req.body.universityId || user.universityId;
    user.teacherId = null;
  } else if (user.role === 'teacher') {
    user.teacherId = req.body.teacherId || user.teacherId;
    user.universityId = null;
  }

  // Changing a password requires proof of the current password.
  if (req.body.password) {
    if (typeof req.body.currentPassword !== "string" || !req.body.currentPassword) {
      res.status(400);
      throw new Error("Current password is required to change your password");
    }

    const hasBcryptHash = typeof user.password === "string" &&
      /^\$2[aby]\$\d{2}\$[./A-Za-z0-9]{53}$/.test(user.password);
    let currentPasswordMatches = false;
    if (hasBcryptHash) {
      currentPasswordMatches = await bcrypt.compare(req.body.currentPassword, user.password);
      if (!currentPasswordMatches && req.body.currentPassword.trim() !== req.body.currentPassword) {
        currentPasswordMatches = await bcrypt.compare(req.body.currentPassword.trim(), user.password);
      }
    }

    if (!currentPasswordMatches) {
      res.status(401);
      throw new Error("Current password is incorrect");
    }

    if (typeof req.body.password !== "string") {
      res.status(400);
      throw new Error("New password must be a string");
    }
    const newPassword = req.body.password.trim();
    if (newPassword.length < 6) {
      res.status(400);
      throw new Error("New password must be at least 6 characters");
    }

    const salt = await bcrypt.genSalt(10);
    user.password = await bcrypt.hash(newPassword, salt);
  }

  let updatedUser;
  try {
    updatedUser = await user.save();
  } catch (err) {
    // Two requests racing for the same email: the unique index catches the second one.
    if (err?.code === 11000) {
      res.status(400);
      throw new Error("This email is already used by another account");
    }
    throw err;
  }

  res.json(buildUserPayload(updatedUser, signToken(updatedUser), "Profile updated successfully"));
});

/* ─── GET CURRENT USER PROFILE ─────────────────────────────────────── */
export const getUserProfile = asyncHandler(async (req, res) => {
  const user = await User.findById(req.user._id);
  if (!user) {
    res.status(404);
    throw new Error("User not found");
  }
  const token = req.headers.authorization?.split(" ")[1];
  res.json(buildUserPayload(user, token));
});

/* ─── GET ALL STUDENTS (Teacher/Admin view) ────────────────────────── */
export const getAllStudents = asyncHandler(async (req, res) => {
  const students = await User.find({ role: 'student' })
    .select('name email universityId gender createdAt')
    .sort({ name: 1 })
    .lean();
  res.status(200).json(students);
});
