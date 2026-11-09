# Comprehensive Codebase Audit & System Analysis
**Project:** SAAN AI — Automated Exam Proctoring System (AEPS)  
**Date of Audit:** November 8, 2026  
**Audit Scope:** Full-stack architecture, backend API, MongoDB schemas, authentication, exam engine, AI proctoring, WebRTC, and frontend client.

---

## Executive Summary

The **SAAN AI / Automated Exam Proctoring System (AEPS)** is an ambitious, feature-rich full-stack MERN application that integrates real-time AI computer vision proctoring (COCO-SSD), WebRTC mobile dual-camera monitoring ("Third Eye"), automated subjective question grading (Google Gemini), and granular role-based access control for Teachers and Students.

While core exam workflows (scheduling, scoring, timer lockdown, and responsive dashboards) function as intended, this deep codebase audit has identified **critical architectural flaws, security vulnerabilities, disconnects between frontend and backend collections, and data integrity bugs** that must be addressed for enterprise-grade stability and production readiness.

---

## Issue Severity Matrix

| Severity | Count | Primary Impact |
|:---|:---:|:---|
| 🔴 **Critical** | 5 | Security breaches, unauthorized modifications, broken AI features |
| 🟠 **High** | 5 | Data corruption, fake/mock feature disconnects, proctoring bypasses |
| 🟡 **Medium** | 6 | Edge-case logic errors, mobile compatibility barriers, analytics skew |
| 🔵 **Low / Tech Debt** | 4 | Build warnings, dead routes, duplicate dependencies |

---

## 1. 🔴 Critical Vulnerabilities & Security Issues

### 1.1 Broken Access Control on Exam Modification & Question Management
* **Locations:** `backend/controllers/examController.js` (`updateExam`, `createQuestion`, `bulkImportQuestions`, `csvImportQuestions`)
* **Problem:**
  While `deleteExam` and `clearExamQuestions` correctly verify that `exam.createdBy.toString() === req.user.id.toString()`, `updateExam` and question creation endpoints **only check that the user has a `teacher` role**.
  ```javascript
  // backend/controllers/examController.js: updateExam
  export const updateExam = asyncHandler(async (req, res) => {
    const { id } = req.params;
    // ... No check whether req.user.id === exam.createdBy!
    const updatedExam = await Exam.findByIdAndUpdate(id, { $set: ... });
  });
  ```
* **Impact:** Any authenticated teacher can alter, reschedule, modify duration, change passing criteria, or inject questions into another teacher's exams.
* **Remediation:** Check ownership in all mutation controllers:
  ```javascript
  if (exam.createdBy.toString() !== req.user.id.toString() && req.user.role !== 'admin') {
    res.status(403);
    throw new Error("Not authorized to modify this exam");
  }
  ```

---

### 1.2 Unauthenticated & Unrestricted File Upload Endpoint
* **Locations:** `backend/routes/userRoutes.js` (line 28), `backend/middleware/upload.js`, `backend/controllers/userController.js` (`uploadProfilePicture`)
* **Problem:**
  1. The route `POST /api/users/upload-profile-picture` is mounted **without `protect` middleware**:
     ```javascript
     router.post("/upload-profile-picture", upload.single("profilePic"), uploadProfilePicture);
     ```
  2. Multer storage in `upload.js` has **no `fileFilter`** validating MIME types or file extensions.
  3. The controller uploads the buffer directly to Cloudinary and returns the URL, but **never persists or links the image** to any user document in MongoDB.
* **Impact:** Any anonymous visitor on the internet can upload arbitrary files (up to 5MB each) to your Cloudinary storage, consuming bandwidth and storage quotas.
* **Remediation:**
  - Add `protect` middleware to the route.
  - Add an image MIME-type whitelist filter in `upload.js` (`image/jpeg`, `image/png`, `image/webp`).
  - Update `user.profilePic = result.secure_url; await user.save();`.

---

### 1.3 Missing `GEMINI_API_KEY` Environment Variable
* **Locations:** `backend/.env`, `backend/controllers/chatController.js`, `backend/controllers/aiController.js`, `backend/controllers/examController.js`
* **Problem:**
  `backend/.env` does not define `GEMINI_API_KEY`. As a consequence:
  - The floating **SAAN AI Chatbot Widget** always fails with HTTP 503 (`🚨 Gemini API key is missing`).
  - The **AI Smart Question Import** (parsing exam papers from PDF/Docx) crashes on upload.
  - The **AI Subjective Answer Semantic Grader** in `submitExam` fails silently and defaults to strict string matching.
* **Impact:** 3 flagship AI features are completely disabled.
* **Remediation:** Obtain a Gemini API key from Google AI Studio and configure `GEMINI_API_KEY=...` in `backend/.env`.

---

### 1.4 Client-Controlled Cheating Trust Score Spoofing
* **Location:** `backend/controllers/examController.js` (`submitExam`, lines 787-811)
* **Problem:**
  The server calculates candidate trust score using numbers supplied directly in the client request body:
  ```javascript
  const { cheatingLog = {} } = req.body;
  let calculatedTrust = 100;
  calculatedTrust -= (cheatingLog.noFaceCount || 0) * 10;
  calculatedTrust -= (cheatingLog.cellPhoneCount || 0) * 20;
  // ...
  ```
* **Impact:** A malicious student can modify network traffic using browser DevTools or Postman to send `{ cheatingLog: {} }`, receiving a 100% Trust Score regardless of how many cheating violations occurred during the test.
* **Remediation:** Derive violation counts on the backend from verified, server-side cheating event logs rather than trusting client-reported aggregations.

---

### 1.5 Sensitive Credentials in Repository `.env`
* **Location:** `backend/.env`
* **Problem:** Plaintext MongoDB connection string with credentials (`mongodb+srv://proctoAI:admin12345@...`), JWT secret, and Cloudinary API secret are stored directly inside the local configuration file.
* **Impact:** If committed to GitHub or shared, database and cloud storage access are compromised.
* **Remediation:** Ensure `.env` is listed in `.gitignore`. Use environment variable injection in CI/CD and deployment environments.

---

## 2. 🟠 High Priority Functional Bugs & Architectural Gaps

### 2.1 Exam Logs Table Disconnection (Permanently Empty Teacher View)
* **Locations:** `frontend/src/views/teacher/components/CheatingTable.jsx`, `frontend/src/slices/cheatingLogApiSlice.js`, `backend/controllers/cheatingController.js`
* **Problem:**
  - The `CheatingTable` component (rendered on the Teacher's "Exam Logs" page) queries `GET /api/users/exam/cheatingLogs/:examId`, which reads the `CheatingLog` collection.
  - However, the frontend mutation `useSaveCheatingLogMutation` is **never called anywhere in the student test flow**.
  - Cheating counts are only bundled into `ExamSubmission.cheatingViolations` upon final exam submission.
* **Impact:** The Teacher's "Exam Logs" table remains completely empty at all times, making it appear that no cheating monitoring has taken place.
* **Remediation:**
  - Either invoke `saveCheatingLog` in real-time from `WebCam.jsx` / `TestPage.jsx` when incidents trigger,
  - OR update `CheatingTable.jsx` to query `ExamSubmissions` and display `cheatingViolations` and `trustScore` directly.

---

### 2.2 Student Issue Reporting Confined to Local Browser (`localStorage`)
* **Locations:** `frontend/src/views/student/TestPage.jsx` (line 109), `frontend/src/views/student/SupportPage.jsx` (line 238)
* **Problem:**
  When a student encounters a problem and submits a report through "Report Issue" in `TestPage.jsx`:
  ```javascript
  // TestPage.jsx
  const existing = JSON.parse(localStorage.getItem('examIssueReports') || '[]');
  existing.push(report);
  localStorage.setItem('examIssueReports', JSON.stringify(existing));
  ```
  `SupportPage.jsx` attempts to load these reports by reading `localStorage.getItem('examIssueReports')`.
* **Impact:** `localStorage` is isolated to the student's browser. A teacher or administrator accessing the platform from another computer will **never receive or see any student reports**.
* **Remediation:** Create a `Ticket` or `IssueReport` MongoDB model and back it with `POST /api/support/issues` and `GET /api/support/issues` endpoints.

---

### 2.3 Mathematical Distortion in Question Analytics
* **Location:** `backend/controllers/examController.js` (`getExamAnalytics`, lines 967-979)
* **Problem:**
  The analytics engine computes question difficulty by grouping student answers by `ans.questionIndex`:
  ```javascript
  submissions.forEach(s => {
    s.answers.forEach(ans => {
      if (questionStats[ans.questionIndex]) {
        questionStats[ans.questionIndex].total++;
        if (ans.isCorrect) questionStats[ans.questionIndex].correct++;
      }
    });
  });
  ```
  Because questions are shuffled uniquely per student using `seededShuffle`, `questionIndex: 0` for Student A is a completely different question than `questionIndex: 0` for Student B!
* **Impact:** The "Hardest Questions" and question success rate analytics displayed to teachers are mathematically incorrect and correlate random questions against each other.
* **Remediation:** Match answers by `ans.questionId.toString() === question._id.toString()` rather than `ans.questionIndex`.

---

### 2.4 Leaderboard Score Inflation on Re-Attempts
* **Location:** `backend/controllers/examController.js` (`getLeaderboard`, lines 916-933)
* **Problem:**
  The leaderboard aggregates `{ totalScore: { $sum: "$score" } }` across all records in `ExamSubmission`.
* **Impact:** If an exam permits multiple attempts (`allowedAttempts > 1`), a student who attempts an exam 3 times has their scores summed together 3 times, artificially inflating their standing over students who scored 100% on their first attempt.
* **Remediation:** Use an aggregation pipeline with `$group` by `{ studentId: "$studentId", examId: "$examId" }` using `$max: "$score"`, followed by a secondary group by `studentId` to sum each student's highest score per unique exam.

---

### 2.5 Single Student Submission Lookup Returns Stale Attempt
* **Location:** `backend/controllers/examController.js` (`getStudentSubmission`, line 859)
* **Problem:**
  ```javascript
  const submission = await ExamSubmission.findOne({ examId, studentId })
  ```
  `findOne` does not specify a sort order. When a student has completed multiple attempts, the database returns whichever document is indexed first (usually the oldest attempt), ignoring subsequent retries.
* **Remediation:** Add `.sort({ submittedAt: -1 })` to return the candidate's latest submission.

---

## 3. 🟡 Medium Severity Issues & Edge Cases

### 3.1 Mobile "Third Eye" Stream Blocked Over Plain HTTP
* **Locations:** `frontend/src/views/student/MobileCamPage.jsx`, `frontend/src/views/student/TestPage.jsx`
* **Problem:**
  Mobile web browsers (iOS Safari, Android Chrome) enforce Secure Contexts and explicitly prohibit `navigator.mediaDevices.getUserMedia` when loaded over plain HTTP on LAN IP addresses (e.g., `http://192.168.1.5:3000/...`).
* **Impact:** When students scan the "Third Eye" QR code with their mobile phone, the camera permissions are rejected with `NotAllowedError` or `SecurityError` unless HTTPS is configured with a trusted SSL certificate or reverse tunnel (e.g., ngrok).
* **Remediation:** Document or automate development tunneling via HTTPS / ngrok for mobile camera testing.

---

### 3.2 COCO-SSD Object Detector Used as Face Detector
* **Location:** `frontend/src/views/student/Components/WebCam.jsx`
* **Problem:**
  `WebCam.jsx` uses `cocossd.load()` and evaluates `if (obj.length < 1)` to trigger `"Face Not Visible!"`.
  - COCO-SSD detects general everyday objects (cups, chairs, books, laptops), not facial landmarks or gaze orientation.
  - If a student is sitting in frame holding a coffee cup or pen, `obj.length` is ≥ 1, preventing the "No Face" warning even if the student turns away from the screen.
  - In low lighting where COCO-SSD misses object bounding boxes, it erroneously triggers cheating alerts.
* **Impact:** High false positive and false negative rate in automated proctoring logs.
* **Remediation:** Combine COCO-SSD (for cell phone/prohibited object detection) with `@tensorflow-models/face-detection` or MediaPipe Face Mesh (for verified face presence).

---

### 3.3 Missing Rate Limiting on Authentication & OTP Endpoints
* **Location:** `backend/routes/userRoutes.js`
* **Problem:**
  `/api/users/auth`, `/api/users/forgot-password`, `/api/users/send-mobile-otp`, and `/api/users/verify-otp` have no request rate limiting.
* **Impact:** Susceptible to credential stuffing, OTP brute-forcing (6-digit OTPs can be traversed in minutes without limits), and SMS API exhaustion attacks.
* **Remediation:** Add `express-rate-limit` middleware to all authentication and OTP endpoints (e.g., max 5 attempts per 15 minutes).

---

### 3.4 Subjective Question Model Hardcoded to `gemini-2.5-flash`
* **Location:** `backend/controllers/examController.js` (line 731)
* **Problem:**
  The subjective answer auto-grader initializes:
  ```javascript
  const aiMode = genAI.getGenerativeModel({ model: 'gemini-2.5-flash', ... });
  ```
  `gemini-2.5-flash` is an experimental internal or unreleased designation in Google's API, whereas standard public models are `gemini-1.5-flash`, `gemini-1.5-pro`, or `gemini-2.0-flash`.
* **Impact:** In the event that a Gemini key is provided, calls to `gemini-2.5-flash` will fail with `404 Model Not Found`.
* **Remediation:** Change model identifier to the stable production model: `gemini-1.5-flash`.

---

### 3.5 Exam Lockdown Focus Inconsistency
* **Location:** `frontend/src/hooks/useExamLockdown.js`
* **Problem:**
  `useExamLockdown` triggers violation counts on `visibilitychange` and `blur`. On multi-monitor setups or when browser system dialogs appear (e.g., webcam permission prompts, OS notifications), the window loses focus and logs a tab-switch violation against the candidate unfairly.
* **Remediation:** Add a grace window (e.g., 1.5 seconds) or check `document.hidden` explicitly before incrementing tab violation penalties.

---

### 3.6 Memory Leak Risk in Real-time WebCam Intervals
* **Locations:** `frontend/src/views/student/Components/WebCam.jsx`, `frontend/src/views/student/Components/RoomProctor.jsx`
* **Problem:**
  `setInterval` triggers async TensorFlow detection every 2–3 seconds. If the model detection takes longer than the interval duration on lower-spec hardware, detection calls pile up in the JavaScript event loop.
* **Remediation:** Replace fixed `setInterval` with recursive `requestAnimationFrame` or a sequential `setTimeout` that only schedules the next frame after the current inference resolves.

---

## 4. 🔵 Low Severity / Technical Debt

### 4.1 Duplicate and Conflicting Dependencies Across Root and Backend
* **Locations:** `package.json` (root) vs `backend/package.json`
* **Problem:**
  The root `package.json` defines legacy dependencies (`mongoose@^7.8.9`, `express@^4.18.2`, `bcryptjs@^2.4.3`), while `backend/package.json` specifies updated versions (`mongoose@^9.1.5`, `express@^4.19.2`, `bcryptjs@^3.0.3`).
* **Impact:** Running commands or installing packages from the workspace root can cause version collisions and redundant `node_modules` allocations.
* **Remediation:** Clean up root `package.json` so it serves purely as an orchestrator (using npm workspaces or running scripts via `--prefix backend` and `--prefix frontend`).

---

### 4.2 Webpack Source Map Compilation Warnings
* **Location:** `frontend/node_modules` (source-map-loader)
* **Problem:**
  Webpack outputs persistent build warnings for missing `.map` files in `@tensorflow-models/coco-ssd` and `html2pdf.js`:
  ```
  Failed to parse source map from '...\node_modules\@tensorflow-models\coco-ssd\dist\coco-ssd.es2017.esm.min.js.map'
  ```
* **Remediation:** Add `GENERATE_SOURCEMAP=false` to `frontend/.env` to eliminate build noise.

---

### 4.3 Unused Template Routes
* **Location:** `frontend/src/routes/Router.js` (lines 57-58)
* **Problem:**
  Routes for `/sample-page` and `/Success` remain configured in the router tree from the Modernize theme boilerplate.
* **Remediation:** Remove dead routes and archive unused sample view files.

---

### 4.4 Unindexed Search Lookups on High-Volume Collections
* **Location:** `backend/models/ExamSubmission.js`
* **Problem:**
  Queries frequently filter by `{ examId, studentId }` and `{ studentId }` for student results and teacher grading, but `ExamSubmission` lacks a compound index on `{ examId: 1, studentId: 1 }`.
* **Remediation:** Add `examSubmissionSchema.index({ examId: 1, studentId: 1 });` and `examSubmissionSchema.index({ studentId: 1, submittedAt: -1 });`.

---

## 5. Prioritized Action Plan & Roadmap

```mermaid
flowchart TD
    A["Phase 1: Security & Stability (Immediate)"] --> B["Phase 2: Data Integrity & Feature Sync"]
    B --> C["Phase 3: AI Model & Proctoring Hardening"]
    C --> D["Phase 4: Cleanup & Production Optimization"]

    subgraph "Phase 1: Security & Stability"
        A1["Enforce createdBy check on updateExam & createQuestion"]
        A2["Add protect middleware & fileFilter to profile pic upload"]
        A3["Set valid GEMINI_API_KEY in backend .env"]
        A4["Add rate limiting on auth & OTP routes"]
    end

    subgraph "Phase 2: Data Integrity & Feature Sync"
        B1["Fix getExamAnalytics questionId matching (unshuffled)"]
        B2["Connect CheatingTable to real student violation data"]
        B3["Migrate exam issue reporting from localStorage to MongoDB"]
        B4["Fix leaderboard score inflation on re-attempts"]
    end

    subgraph "Phase 3: AI & Proctoring"
        C1["Update Gemini model name from gemini-2.5-flash to gemini-1.5-flash"]
        C2["Derive Trust Score from server-side verified logs"]
        C3["Add dedicated face-detection model to WebCam.jsx"]
        C4["Document HTTPS requirement for Mobile Third Eye"]
    end

    subgraph "Phase 4: Optimization"
        D1["Add compound indexes on ExamSubmission"]
        D2["Consolidate root and backend package.json"]
        D3["Set GENERATE_SOURCEMAP=false in frontend .env"]
        D4["Remove unused template routes"]
    end
```

---

*Report prepared and maintained by Antigravity Agent for Mini-Project AEPS.*
