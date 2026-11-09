# SAAN AI — Bug Fixes & Changes Log

> This document records every bug, issue, and feature fix applied to the **SAAN AI / Automated Exam Proctoring System (AEPS)** project.  
> Each entry includes: what was broken, why it was broken, and exactly what was changed to fix it.

---

## Table of Contents

1. [Exam Scoring — Correct Answer Showed as Failed](#1-exam-scoring--correct-answer-showed-as-failed)
2. [Cursor Style — Wrong Cursor Across UI](#2-cursor-style--wrong-cursor-across-ui)
3. [Exam Creation — All Students Option Missing](#3-exam-creation--all-students-option-missing)
4. [Question Limit — Could Add Unlimited Questions](#4-question-limit--could-add-unlimited-questions)
5. [Question Types — Objective, Subjective & Both](#5-question-types--objective-subjective--both)
6. [Navigation — Student Portal Pages Were Static](#6-navigation--student-portal-pages-were-static)
7. [Login & Authentication — Dynamic Database Login & Password Protection](#7-login--authentication--dynamic-database-login--password-protection)

---

## 1. Exam Scoring — Correct Answer Showed as Failed

**Status:** ✅ Fixed

### What Was Wrong
- A student could select the **correct answer** but the result page would show **FAILED** with a score of **0**.
- Unattempted (skipped) questions were being penalized with **negative marks** even though they were never answered.

### Why It Happened
The backend graded answers by **array index** (`questionIndex`). The server shuffled the question order using `seededShuffle()` before evaluation. If the client's question order differed from the server's shuffled order, answer #0 on the client was compared against question #1 on the server — a mismatch that always returned `isCorrect = false`.

### What Was Fixed

| File | Change |
|------|--------|
| `frontend/src/views/student/TestPage.jsx` | Each answer now sends `questionId: question._id` and `isAttempted: true/false` |
| `backend/models/ExamSubmission.js` | Added `questionId` and `isAttempted` fields to `answerSchema` |
| `backend/controllers/examController.js` | Grading now matches by `questionId` first, falls back to index; unattempted questions always get `0` marks |
| `frontend/src/views/student/ResultPage.jsx` | Fixed hook ordering bug; added fallback query so page refresh doesn't show blank 0/0 |

### Scoring Rules (Post-Fix)
| Answer State | Marks |
|---|---|
| Attempted & Correct | `+1` |
| Attempted & Incorrect (with negative marking) | `-(negativeMarks)` |
| Unattempted / Skipped | `0` — never penalized |

---

## 2. Cursor Style — Wrong Cursor Across UI

**Status:** ✅ Fixed

### What Was Wrong
- Interactive buttons, links, and clickable cards showed a **circle/slash cursor** (🚫) instead of the standard **pointer hand**.
- Input fields didn't show the **text cursor** (I-beam).
- Disabled elements showed the same wrong cursor as enabled ones.

### Why It Happened
Several components used `cursor: 'not-allowed'`, which renders as a prohibition circle on Windows/Chromium browsers. Globally, no cursor rules were defined for MUI components.

### What Was Fixed

| File | Change |
|------|--------|
| `frontend/src/layouts/full/shared/AnimationStyles.js` | Added global CSS rules: `pointer` for buttons/links/interactive elements, `text` for inputs/textareas, `default` for disabled elements |
| `frontend/src/views/teacher/components/ExamForm.jsx` | Replaced all `cursor: 'not-allowed'` with `cursor: 'default'` |
| `frontend/src/views/teacher/components/AddQuestionForm.jsx` | Replaced all `cursor: 'not-allowed'` with `cursor: 'default'` |

---

## 3. Exam Creation — All Students Option Missing

**Status:** ✅ Fixed

### What Was Wrong
When creating an exam, teachers had to manually type individual student emails. There was no way to assign an exam to **all students at once**.

### Why It Happened
The feature simply didn't exist. The form only had a free-text email input, and the backend had no endpoint to retrieve registered students.

### What Was Fixed

| File | Change |
|------|--------|
| `backend/routes/userRoutes.js` | Added `GET /api/users/students` route (teacher-protected) |
| `backend/controllers/userController.js` | Added `getAllStudents` controller — returns all users with role `student` |
| `frontend/src/slices/usersApiSlice.js` | Added `useGetAllStudentsQuery` RTK Query hook |
| `frontend/src/views/teacher/components/ExamForm.jsx` | Added **Student Assignment** UI with two modes: "All Students" and "Specific Students" (chip selector + email input + Select All button) |
| `backend/controllers/examController.js` | `getAllExams` and `getQuestions` now recognize `all` / empty `allowedUsers` as universal access |

---

## 4. Question Limit — Could Add Unlimited Questions

**Status:** ✅ Fixed

### What Was Wrong
After configuring an exam with, say, `10 total questions`, the teacher could keep adding questions 11, 12, 13... The configured limit had no effect.

### Why It Happened
Neither the frontend nor the backend enforced the `totalQuestions` limit when adding individual questions, importing from CSV/JSON, or using AI import.

### What Was Fixed

| File | Change |
|------|--------|
| `frontend/src/views/teacher/components/AddQuestionForm.jsx` | Added `isQuestionLimitReached` check; shows an alert banner when limit is hit; disables all input fields and upload buttons |
| `backend/controllers/examController.js` | `createQuestion`, `bulkImportQuestions`, and `csvImportQuestions` all now check `exam.questions.length >= exam.totalQuestions` and return HTTP 400 if exceeded |

---

## 5. Question Types — Objective, Subjective & Both

**Status:** ✅ Verified Working

### What Was Confirmed
The system fully supports three exam types:
- **`objective`** — Multiple choice questions with auto-grading
- **`subjective`** — Open-ended text answers with AI semantic grading (Gemini)
- **`both`** — Mixed exam with any combination of objective and subjective questions

This was verified across:
- Database models (`Exam.js`, `ExamSubmission.js`)
- Backend controllers (`examController.js`)
- Teacher forms (`ExamForm.jsx`, `AddQuestionForm.jsx`)
- Student exam view (`TestPage.jsx`, `MultipleChoiceQuestion.jsx`)

---

## 6. Navigation — Student Portal Pages Were Static

**Status:** ✅ Fixed

### What Was Wrong
- Pages in the Student Portal appeared **static** — clicking sidebar links seemed to do nothing or behave inconsistently.
- **Teachers** had no "My Profile" or "Logout" buttons in their sidebar.
- Navigating directly to `/user/profile` by typing the URL behaved differently from clicking the sidebar link.

### Why It Happened

**Bug A — Duplicate Unguarded Route:**  
`Router.js` had `/user/profile` and `/user/account` defined **twice** — once inside `PrivateRoute` (correct) and once outside it in a separate unguarded `<Route path="/user">` block. Direct URL navigation could hit the unguarded copy, bypassing authentication entirely.

**Bug B — Teacher Sidebar Filter Too Aggressive:**  
`SidebarItems.js` filtered out `'My Profile'` and `'Logout'` for teachers, so teachers could never log out or view their profile from the sidebar.

### What Was Fixed

| File | Change |
|------|--------|
| `frontend/src/routes/Router.js` | Removed the duplicate unguarded `/user` route block entirely; `/user/profile` and `/user/account` now only exist inside `PrivateRoute` |
| `frontend/src/layouts/full/sidebar/MenuItems.js` | Added dedicated `My Profile` and `Logout` entries for teachers with `teacherOnly: true` flag |
| `frontend/src/layouts/full/sidebar/SidebarItems.js` | Updated role filtering: `teacherOnly` items only render for teachers; student-exclusive items hidden from teachers |

### Navigation After Fix
| Who | Sidebar Item | Navigates To |
|-----|-------------|--------------|
| Student | My Profile | `/user/profile` ✅ |
| Student | Exams | `/exam` ✅ |
| Student | My Results | `/my-results` ✅ |
| Student | Support | `/support` ✅ |
| Student | Logout | Clears session → `/auth/login` ✅ |
| Teacher | My Profile | `/user/profile` ✅ |
| Teacher | Create Exam | `/create-exam` ✅ |
| Teacher | Exam Logs | `/exam-log` ✅ |
| Teacher | Logout | Clears session → `/auth/login` ✅ |
| Any | Header Avatar → My Profile | `/user/profile` ✅ |
| Any | Header Avatar → Account Settings | `/user/account` ✅ |

---

## 7. Login & Authentication — Dynamic Database Login & Password Protection

**Status:** ✅ Fixed

### What Was Wrong
- Login attempts were strictly checking `email: email` or `name: email` using exact case-sensitive matching.
- Typing in lowercase (e.g. `24bcs12997@gmail.com`) when registered as uppercase (`24BCS12997@gmail.com`) failed.
- Typing Student UID (`universityId`, e.g. `24BCS12998`), Teacher ID (`teacherId`, e.g. `ED1098`), or Mobile Number into the "Username or Email" box failed.
- Trailing or leading spaces from copy-paste or phone keyboard suggestions caused rejection.
- Account updates previously forced and overwrote passwords with corrupted values.

### What Was Fixed

1. **Flexible Multi-Identifier Lookup (`backend/controllers/userController.js`):**
   Login now dynamically queries MongoDB across all identifier fields:
   - **Email** (case-insensitive regex)
   - **Full Name** (case-insensitive regex)
   - **Student UID / University ID** (case-insensitive regex)
   - **Teacher ID** (case-insensitive regex)
   - **Mobile Number** (exact match)

2. **Whitespace Immunity:**
   Both `frontend/src/views/authentication/Login.js` and `backend/controllers/userController.js` automatically trim inputs. Password verification also checks trimmed values if an accidental trailing space was included.

3. **Safe Profile Updates (`UserAccount.jsx` & `userController.js`):**
   Password in account settings is completely optional. Passwords are only re-hashed if a non-empty string of ≥6 characters is explicitly entered by the user.

4. **Zero Seeding Policy:**
   No mock, seed, or hardcoded password scripts exist in the codebase. All authentication relies 100% on actual records in the database.

---

## Quick Reference — All Files Changed

| File | Fixes Applied |
|------|--------------|
| `backend/controllers/examController.js` | Fix #1 (scoring), Fix #3 (all students), Fix #4 (question limit) |
| `backend/controllers/userController.js` | Fix #3 (student list), Fix #7 (flexible dynamic DB login, password guard) |
| `backend/models/ExamSubmission.js` | Fix #1 (added questionId + isAttempted fields) |
| `backend/routes/userRoutes.js` | Fix #3 (GET /api/users/students route) |
| `frontend/src/routes/Router.js` | Fix #6 (removed duplicate unguarded route block) |
| `frontend/src/layouts/full/shared/AnimationStyles.js` | Fix #2 (global cursor styles) |
| `frontend/src/layouts/full/sidebar/MenuItems.js` | Fix #6 (added teacherOnly profile + logout entries) |
| `frontend/src/layouts/full/sidebar/SidebarItems.js` | Fix #6 (updated role-based sidebar filtering) |
| `frontend/src/slices/usersApiSlice.js` | Fix #3 (useGetAllStudentsQuery hook) |
| `frontend/src/views/authentication/Login.js` | Fix #7 (trimmed input before submission) |
| `frontend/src/views/authentication/UserAccount.jsx` | Fix #7 (optional password on update) |
| `frontend/src/views/authentication/auth/AuthUpdate.jsx` | Fix #7 (UI: password optional, conditional confirm field) |
| `frontend/src/views/teacher/components/ExamForm.jsx` | Fix #2 (cursor), Fix #3 (all students UI) |
| `frontend/src/views/teacher/components/AddQuestionForm.jsx` | Fix #2 (cursor), Fix #4 (question limit UI enforcement) |
| `frontend/src/views/student/TestPage.jsx` | Fix #1 (send questionId + isAttempted with answers) |
| `frontend/src/views/student/ResultPage.jsx` | Fix #1 (hook order fix, fallback query) |

---

*Last updated: 2026-11-08 | Maintained by Antigravity Agent for SAAN AI / AEPS Mini Project*
