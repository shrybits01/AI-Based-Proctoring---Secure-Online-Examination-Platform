import jwt from "jsonwebtoken";
import User from "../models/User.js";

// Auth failures carry a `code` so the frontend can end the session only for these
// (other 401s, e.g. a wrong current password, must not log the user out).
const authFail = (res, code, message) => res.status(401).json({ message, code });

const protect = async (req, res, next) => {
  const header = req.headers.authorization || "";
  const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  if (!token) {
    return authFail(res, "NO_TOKEN", "Please log in to continue.");
  }

  let decoded;
  try {
    decoded = jwt.verify(token, process.env.JWT_SECRET);
  } catch (error) {
    if (error.name === "TokenExpiredError") {
      return authFail(res, "SESSION_EXPIRED", "Your session has expired. Please log in again.");
    }
    return authFail(res, "INVALID_TOKEN", "Your session is no longer valid. Please log in again.");
  }

  try {
    // Check the user still exists. Database errors go to the error handler (500), not "invalid token".
    const user = await User.findById(decoded.id).select("-password");
    if (!user) {
      return authFail(res, "USER_NOT_FOUND", "This account no longer exists. Please log in again.");
    }
    req.user = user;
    next();
  } catch (error) {
    next(error);
  }
};

export const isTeacher = (req, res, next) => {
  if (req.user && (req.user.role === "teacher" || req.user.role === "admin")) {
    next();
  } else {
    res.status(403).json({ message: "Not authorized as a teacher" });
  }
};

export const isStudent = (req, res, next) => {
  if (req.user && req.user.role === "student") {
    next();
  } else {
    res.status(403).json({ message: "Not authorized as a student" });
  }
};

export default protect;
