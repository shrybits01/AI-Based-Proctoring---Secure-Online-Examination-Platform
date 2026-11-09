# Mini-Project: Automated Exam Proctoring System (AEPS)
## Developer & Architecture Reference (`antigravity.md`)

> **Notice:** This document is the single source of truth for the project's codebase, architecture, workflows, and changelog. Refer to this document to understand the full system without needing to re-read the entire codebase.

---

## 1. Project Overview & Tech Stack

This platform is a full-stack, AI-proctored online examination management system designed for educational institutions. It provides distinct role-based experiences for **Teachers** (exam creation, question management, analytics, live cheating monitoring) and **Students** (taking exams with real-time AI webcam & mobile "Third Eye" proctoring, instantaneous results, certificates).

### Tech Stack
- **Frontend**:
  - React 18, React Router v6, Redux Toolkit (RTK Query)
  - Material-UI (MUI) v5 with custom theme and animations
  - Tabler Icons, Recharts (analytics & pie charts), jsPDF (certificates)
  - TensorFlow.js (`@tensorflow/tfjs`, `@tensorflow-models/coco-ssd`, `@tensorflow-models/face-detection`)
  - WebRTC & PeerJS for "Third Eye" dual-camera mobile proctoring
- **Backend**:
  - Node.js, Express (ES Modules)
  - MongoDB Atlas via Mongoose ODM
  - PeerJS server (`ExpressPeerServer`) mounted on `/peerjs`
  - Google Gemini Generative AI (`@google/generative-ai`) for subjective question auto-grading & document parsing
  - JSON Web Tokens (JWT) & bcryptjs for authentication
- **Development Tooling**:
  - `concurrently` runs both backend and frontend concurrently with `npm run dev`
  - Nodemon for backend live reload
  - `react-scripts` with `setupProxy.js` forwarding `/api` and `/peerjs` to `http://localhost:5000`

---

## 2. Directory Structure

```
Mini-Project/
├── backend/
│   ├── config/
│   │   └── db.js                   # MongoDB connection logic
│   ├── controllers/
│   │   ├── aiController.js         # AI document parsing & question extraction
│   │   ├── chatController.js       # AI Chatbot assistant for students
│   │   ├── cheatingController.js   # Incident logging & retrieval
│   │   ├── examController.js       # Exam CRUD, question management, scoring & submissions
│   │   └── userController.js       # Auth, profiles, OTP, and student listings
│   ├── middleware/
│   │   ├── asyncHandler.js         # Wraps async routes to eliminate try/catch boilerplate
│   │   ├── authMiddleware.js       # JWT validation (protect, isTeacher, isStudent)
│   │   ├── errorMiddleware.js      # Global 404 & error handler
│   │   └── upload.js               # Multer middleware for profile pictures
│   ├── models/
│   │   ├── CheatingLog.js          # Live cheating incident records
│   │   ├── Exam.js                 # Exam configuration & embedded question bank
│   │   ├── ExamSubmission.js       # Student test submissions, answers, and scores
│   │   └── User.js                 # User accounts with roles (student/teacher/admin)
│   ├── routes/
│   │   ├── chatRoutes.js
│   │   ├── examRoutes.js           # Mounted at /api/users/exam
│   │   └── userRoutes.js           # Mounted at /api/users
│   ├── .env                        # PORT, MONGO_URL, JWT_SECRET, CLOUDINARY, GEMINI_API_KEY
│   └── server.js                   # Express app + PeerJS server listening on PORT 5000
├── frontend/
│   ├── public/
│   │   └── index.html              # HTML shell & font definitions
│   ├── src/
│   │   ├── components/             # Reusable UI containers & shared components
│   │   ├── hooks/                  # Custom hooks (useExamLockdown, useExamCheckpoint, etc.)
│   │   ├── layouts/                # FullLayout, ExamLayout, Sidebar, Header
│   │   ├── routes/                 # React Router v6 definitions
│   │   ├── slices/                 # Redux Toolkit slices & RTK Query endpoints
│   │   │   ├── apiSlice.js         # Base RTK query configuration
│   │   │   ├── authSlice.js        # Auth state (token, userInfo)
│   │   │   ├── examApiSlice.js     # Exam & submission endpoints
│   │   │   └── usersApiSlice.js    # User auth & student query endpoints
│   │   ├── theme/                  # MUI Palette, Typography, DefaultColors
│   │   └── views/
│   │       ├── authentication/     # Login, Register, ForgotPassword, UserProfile
│   │       ├── dashboard/          # Teacher & Student home dashboards
│   │       ├── student/            # Exams list, TestPage, ResultPage, SupportPage
│   │       │   └── Components/     # MultipleChoiceQuestion, NumberOfQuestions, ExamCard
│   │       └── teacher/            # CreateExamPage, EditExamPage, AddQuestions, ExamSubmissions
│   │           └── components/     # ExamForm, AddQuestionForm
│   ├── .env                        # REACT_APP_API_URL, HTTPS=false
│   └── setupProxy.js               # Development proxy to backend :5000
├── package.json                    # Root package.json scripts (npm run dev)
└── antigravity.md                  # This master reference document
```

---

## 3. Core Functional Workflows

### 3.1 Exam Creation & Configuration
- **Location**: `frontend/src/views/teacher/CreateExamPage.jsx` & `components/ExamForm.jsx`.
- **Exam Types**:
  - `objective`: Multiple choice questions with single/multiple options.
  - `subjective`: Text-based theoretical questions evaluated against reference text or AI.
  - `both`: Mixed format allowing both objective and subjective questions in the same assessment.
- **Student Access Control**:
  - `All Students`: Sets `studentAccess = 'all'` (sends empty `allowedUsers`), automatically assigning the exam to all registered students without typing emails.
  - `Specific Students`: Allows teachers to click student chips (fetched dynamically via `GET /api/users/students`) or enter comma-separated email addresses. A "Select All Students" quick-action button is available.
- **Configurable Constraints**:
  - `totalQuestions`: Questions per student / question limit.
  - `duration`: Time limit in minutes with live countdown and auto-submission.
  - `allowedAttempts`: Max allowed submission attempts.
  - `allowNegativeMarking` & `negativeMarks`: Penalty deducted per wrong answer.
  - `requiresThirdEye`: Enforces QR scan for secondary mobile camera monitoring.

### 3.2 Question Management & Enforced Limits
- **Location**: `frontend/src/views/teacher/components/AddQuestionForm.jsx` & `backend/controllers/examController.js`.
- **Question Limit Restriction**:
  - When `questions.length >= selectedExam.totalQuestions`, the system restricts adding more questions.
  - The UI displays an informative alert banner: `🔒 Question Limit Reached: ...`.
  - Input fields, option fields, and upload buttons (`CSV/Excel`, `JSON`, `AI Smart Import`) are disabled.
  - Backend enforces the constraint in `createQuestion`, `bulkImportQuestions`, and `csvImportQuestions` with HTTP 400 rejection if limit is exceeded.
- **Multiple Import Formats**:
  - *Manual UI entry*: Dynamic form with real-time preview and option checkboxes.
  - *CSV/Excel Import*: Upload `.csv` or `.xlsx` files with column auto-mapping.
  - *JSON Bulk Import*: Upload formatted JSON arrays.
  - *AI Smart Import*: Upload `.pdf` or `.docx` exam papers; Gemini extracts questions and options into a review dialog.

### 3.3 Test Taking & Proctoring Engine
- **Location**: `frontend/src/views/student/TestPage.jsx` & `Components/MultipleChoiceQuestion.jsx`.
- **Proctoring**:
  - Desktop webcam runs TensorFlow.js face-detection (detecting no face, multiple faces) and COCO-SSD (detecting cell phones or prohibited objects).
  - Suspicious incidents log automatically to `CheatingLog` and reduce the candidate's `trustScore`.
- **Question Presentation**:
  - Renders question text and dynamically displays options for objective questions or multiline text areas for subjective questions.
  - Supports question bookmarking ("Mark for Review"), question grid navigation, and battery/network monitoring.
  - Local checkpointing saves progress to `sessionStorage` and restores session upon unexpected page refresh.

### 3.4 Evaluation & Scoring System
- **Location**: `backend/controllers/examController.js` (`submitExam`) & `frontend/src/views/student/ResultPage.jsx`.
- **Question ID-Based Matching**:
  - When submitting, each answer includes `questionId: question._id`, guaranteeing exact question matching regardless of question order or shuffling.
- **Objective Evaluation**:
  - Checks selected option ID against the option marked `isCorrect: true` on the question.
  - Attempted & Correct: `+1` mark.
  - Attempted & Incorrect: `-(negativeMarks)` if `allowNegativeMarking` is enabled.
  - Unattempted: `0` marks (never penalized with negative marks).
- **Subjective Evaluation**:
  - Case-insensitive trimmed text comparison with the expected solution.
  - Fallback to Google Gemini AI model (`gemini-2.5-flash`) semantic grader when configured.
- **Passing Criteria & Result Display**:
  - Single question exam: 1 correct answer (100%) passes.
  - Multi-question exam: Passing threshold is standard 40% (`Math.ceil((totalQuestions * 40) / 100)`).
  - Score breakdown shows: Final Score, Correct Count, Incorrect Count, Unattempted Count, Penalty Applied, and Pie Chart.
  - Instant PDF certificate generation using `jsPDF` for passing students.

---

## 4. Issues Resolved & Changelog

### 1. Correct Answer Showing as Failed / Score 0 Fix
- **Root Cause**:
  In `backend/controllers/examController.js`, `submitExam` previously performed server-side grading by looking up answers using `studentAnswer = answers.find(a => a.questionIndex === index)`.
  Simultaneously, `activeQuestions` was passed through `seededShuffle(activeQuestions, seedString)`.
  When the array order differed between client and server, question 0's answer was compared against question 1's options, resulting in `isCorrect = false`, a score of `0`, and a `FAILED` result even when the student chose the exact correct answer. Furthermore, unattempted questions were penalized with negative marks.
- **Resolution**:
  1. Updated `TestPage.jsx` to send `questionId: question._id` and `isAttempted` with each formatted answer.
  2. Updated `backend/models/ExamSubmission.js` `answerSchema` to store `questionId` and `isAttempted`.
  3. Updated `backend/controllers/examController.js` `submitExam` to match questions by `questionId` first:
     ```javascript
     const studentAnswer = answers.find(a =>
       (a.questionId && question._id && a.questionId.toString() === question._id.toString()) ||
       a.questionIndex === index
     );
     ```
  4. Restricted negative marking penalties to strictly **attempted incorrect** answers. Unattempted questions receive `0` marks without penalty.
  5. Updated `ResultPage.jsx` to accurately calculate pass/fail status and added a fallback query (`useGetMySubmissionsQuery`) so page refreshes never render blank 0/0 results.

### 2. Cursor Style Correction (Circle to Arrow/Hand)
- **Root Cause**:
  Various disabled elements and form fields used `cursor: 'not-allowed'`, which renders on Windows and Chromium browsers as an unpleasant circle with a diagonal slash (🚫). Additionally, some interactive components lacked explicit `pointer` cursor styles.
- **Resolution**:
  1. Added global cursor definitions in `frontend/src/layouts/full/shared/AnimationStyles.js`:
     ```css
     button, a, [role="button"], .MuiButton-root, .MuiIconButton-root, .MuiMenuItem-root, .MuiListItemButton-root, .MuiTab-root, .MuiChip-clickable, .MuiRadio-root, .MuiCheckbox-root, .MuiSwitch-switchBase, .MuiSelect-select, select, [type="button"], [type="submit"] {
       cursor: pointer !important;
     }
     input, textarea {
       cursor: text;
     }
     .Mui-disabled, [disabled], [aria-disabled="true"] {
       cursor: default !important;
     }
     ```
  2. Replaced all occurrences of `cursor: 'not-allowed'` with clean `cursor: 'default'` across `ExamForm.jsx` and `AddQuestionForm.jsx`.

### 3. Exam Creation "All Students" Option
- **Root Cause**:
  Exam creation lacked an intuitive way to assign exams to all students at once, requiring teachers to know or enter student identifiers.
- **Resolution**:
  1. Added `GET /api/users/students` endpoint in `backend/routes/userRoutes.js` and `userController.js` (`getAllStudents`).
  2. Added `useGetAllStudentsQuery` in `frontend/src/slices/usersApiSlice.js`.
  3. Updated `ExamForm.jsx` with a dedicated **Student Assignment** selector:
     - `👥 All Students (Assign to everyone)`: Automatically assigns the exam to all registered students without requiring email inputs.
     - `🎯 Specific Students (Custom selection)`: Displays interactive chips for all registered students with a "Select All Students" button and an input box for custom emails.
  4. Updated `backend/controllers/examController.js` in `getAllExams` and `getQuestions` to recognize `all` and empty `allowedUsers` as universal student access.

### 4. Question Count Enforcement According to Limit
- **Root Cause**:
  After adding the configured number of questions (`totalQuestions`), teachers could continue adding surplus questions.
- **Resolution**:
  1. In `AddQuestionForm.jsx`:
     - Added an active question limit check: `isQuestionLimitReached = Number.isFinite(limit) && limit > 0 && questions.length >= limit`.
     - When reached, a warning `Alert` informs the teacher that the limit has been reached.
     - Inputs for question text, options, and subjective answers are disabled.
     - "Add Question to List" button and file upload handlers (`CSV`, `JSON`, `AI`) check the limit and block surplus imports.
  2. In `backend/controllers/examController.js`:
     - `createQuestion` checks `if (exam.questions.length >= exam.totalQuestions)` and rejects excess questions with HTTP 400.
     - `bulkImportQuestions` and `csvImportQuestions` enforce available question slots.

### 5. Multi-format Questions (Objective, Subjective, or Both)
- **Status**:
  Fully supported and verified across database models (`Exam.js`, `ExamSubmission.js`), backend controllers, teacher creation forms (`ExamForm.jsx`, `AddQuestionForm.jsx`), and student examination views (`TestPage.jsx`, `MultipleChoiceQuestion.jsx`).
  Exams configured with `examType: 'both'` allow teachers to freely mix multiple-choice and open-ended subjective questions.

---

## 5. Development & Execution Guide

### Starting the Servers
Run from the workspace root:
```powershell
npm run dev
```
This executes:
1. `backend`: Nodemon running `backend/server.js` on port `5000`.
2. `frontend`: React development server on port `3000`.

### Verifying Service Health
- **Frontend App**: [http://localhost:3000](http://localhost:3000)
- **Backend API**: [http://localhost:5000](http://localhost:5000) (Returns `Server running successfully`)
- **PeerJS Server**: [http://localhost:5000/peerjs](http://localhost:5000/peerjs)

### 6. Student Portal Navigation — Static Pages Fix
- **Reported Issue**:
  Pages/components in the Student Portal appeared static — users could not properly navigate from one page/component to another within the student-facing sections.
- **Root Cause (Multi-part)**:

  **Issue A — Duplicate Route Block (Critical)**
  `frontend/src/routes/Router.js` had a **second, unguarded `/user` route block** (lines 81-85) that duplicated the already-defined `/user/profile` and `/user/account` routes:
  ```jsx
  {/* This block was outside PrivateRoute — no auth guard! */}
  <Route path="/user" element={<FullLayout />}>
    <Route path="profile" ... />
    <Route path="account" ... />
  </Route>
  ```
  React Router v6 matches the **first** route that fits, so clicking "My Profile" in the sidebar (href: `/user/profile`) correctly matched the **guarded** route inside `PrivateRoute`. However, the unguarded duplicate block caused confusion and routing instability — particularly after page refreshes or direct URL navigation, where the unguarded block could be matched first without redirecting unauthenticated users to login.

  **Issue B — Teacher Sidebar Missing Profile & Logout**
  `SidebarItems.js` filtered out `'My Profile'` and `'Logout'` for teachers under the teacher role filter, meaning teachers had no way to access their profile or log out from the sidebar.

- **Resolution**:

  1. **`frontend/src/routes/Router.js`** — Removed the duplicate unguarded `/user` route block entirely. The `/user/profile` and `/user/account` routes now live exclusively inside `PrivateRoute → FullLayout`, guaranteeing auth protection on all accesses:
     ```jsx
     <Route path="" element={<PrivateRoute />}>
       <Route path="/" element={<FullLayout />}>
         ...
         <Route path="/user/profile" element={<UserProfile />} />
         <Route path="/user/account" element={<UserAccount />} />
         ...
       </Route>
     </Route>
     ```

  2. **`frontend/src/layouts/full/sidebar/MenuItems.js`** — Added `teacherOnly: true` flag to dedicated "My Profile" and "Logout" entries appended after the Teacher section. This ensures teachers always have access to these actions without polluting the Student section.

  3. **`frontend/src/layouts/full/sidebar/SidebarItems.js`** — Updated filtering logic:
     - Items with `teacherOnly: true` are only rendered for teacher role users.
     - Teachers now see: Dashboard + Teacher section (Create Exam, Add Questions, Exam Logs, My Profile, Logout).
     - Students still see: Dashboard + Student section (Exams, Leaderboard, My Results, Support, My Profile, Logout).
     - The filter for teachers now correctly hides student-only items `['Exams', 'My Results', 'Support', 'Leaderboard']` while `My Profile` and `Logout` are served via the `teacherOnly` items.

  **Navigation Path Summary (Post-Fix)**
  | User | Sidebar → | Goes to |
  |------|-----------|---------|
  | Student | My Profile | `/user/profile` ✅ |
  | Student | Exams | `/exam` ✅ |
  | Student | My Results | `/my-results` ✅ |
  | Teacher | My Profile | `/user/profile` ✅ |
  | Teacher | Create Exam | `/create-exam` ✅ |
  | Any | Header Avatar → My Profile | `/user/profile` ✅ |
  | Any | Header Avatar → Account Settings | `/user/account` ✅ |

### 7. Dynamic Database Authentication & Login Flexibility
- **Reported Issue**: Users could not log in across different registered accounts, encountering "Invalid username/email or password".
- **Root Causes**:
  1. **Strict Case Sensitivity & Field Restriction**: `loginUser` only looked for exact matches against `email` or `name`. If a student entered their Student UID (`universityId`), Teacher ID (`teacherId`), or mobile number, or typed an email with different letter casing (e.g. `24bcs12997@gmail.com` vs `24BCS12997@gmail.com`), the database query returned null.
  2. **Whitespace Mismatches**: Copy-pasted emails or phone keyboard auto-completions often appended a trailing space, failing strict equality checks.
  3. **Profile Update Overwrite**: The `updateUserProfile` controller and `UserAccount.jsx` previously re-hashed empty or arbitrary passwords whenever users updated their profile, corrupting stored password hashes.
- **Resolution**:
  1. **Dynamic Multi-Field Lookup (`backend/controllers/userController.js`)**:
     `loginUser` now searches across **Email**, **Student UID** (`universityId`), **Teacher ID** (`teacherId`), **Mobile Number**, and **Full Name** using case-insensitive regex pattern matching.
  2. **Whitespace Trimming**:
     All incoming identifier and password inputs are trimmed on both the frontend (`Login.js`) and backend. Password comparison also falls back to check trimmed strings in case of accidental trailing spaces.
  3. **Password Protection in Updates**:
     Passwords in profile settings are strictly optional. Passwords are only re-hashed if a non-empty string of `>= 6` characters is provided.
  4. **Strict Zero-Seeding Policy**:
     All seed/reset scripts were permanently deleted. Authentication operates dynamically and directly against the real MongoDB database records.

---
*Created and maintained by Antigravity Agent for Mini-Project AEPS.*
