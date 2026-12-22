import express from "express";
import {
    registerUser,
    loginUser,
    logoutUser,
    forgotPassword,
    verifyOtp,
    resetPassword,
    resetPasswordDirect,
    sendMobileOtp,
    verifyMobileOtp,
    updateUserProfile,
    getUserProfile,
    getAllStudents,
    uploadProfilePicture,
} from "../controllers/userController.js";
import { createCheatingLog, getCheatingLogs } from "../controllers/cheatingController.js";
import protect, { isTeacher, isStudent } from "../middleware/authMiddleware.js";
import upload from "../middleware/upload.js";

const router = express.Router();

router.post("/", registerUser);
router.post("/auth", loginUser);
router.post("/logout", logoutUser);
router.get("/profile", protect, getUserProfile);
router.put("/profile", protect, updateUserProfile);
router.get("/students", protect, isTeacher, getAllStudents);

// Profile picture — authenticated; the uploaded image is saved on the user's profile.
router.post(
  "/upload-profile-picture",
  protect,
  upload.single("profilePic"),
  uploadProfilePicture
);

// Forgot password (public). In use now: simple reset without OTP (email + new password).
router.post("/reset-password-direct", resetPasswordDirect);
// OTP flow — kept but unused by the frontend for now
router.post("/forgot-password", forgotPassword);
router.post("/verify-otp", verifyOtp);
router.post("/reset-password", resetPassword);

router.post("/send-mobile-otp", sendMobileOtp);
router.post("/verify-mobile-otp", verifyMobileOtp);

router.post("/cheatingLogs", protect, isStudent, createCheatingLog);
router.get("/cheatingLogs/:examId", protect, isTeacher, getCheatingLogs);

export default router;
