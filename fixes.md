# fixes.md — Issue Tracker & Execution Plan

Status legend: ⬜ Not started · 🟡 In progress / partially done · ✅ Done & verified · ⛔ Blocked (needs config/hardware)

Rule: one item at a time → user approval → implement → test → update docs → report.
Root-cause details for every item are in `notes.md` §1.

---

## Execution plan (proposed order)

| Step | Item | Status |
|---|---|---|
| 0 | Docs: create `claude.md`, `fixes.md`, `notes.md`; delete old docs | ✅ |
| 1 | A. OTP not exposed + real delivery | ✅ code done & API-tested; real delivery ⛔ needs EMAIL_USER/EMAIL_PASS. Registration OTP switched off 2026-11-27 (step 8b); forgot-password still uses it |
| 2 | B. Profile picture persistence | ✅ code done & API-tested; browser click-through pending (user) |
| 3 | M. Negative marking display | ✅ code done & API-tested; browser click-through pending (user) |
| 4 | G. Grading / "correct but failed" / marks & pass mark | ✅ code done & API-tested; browser click-through pending (user) |
| 5 | F. Question limit (imports + single delete) | ✅ code done & API-tested; browser click-through pending (user) |
| 6 | E. All Students assignment (backend validation) | ✅ code done & API-tested; browser click-through pending (user) |
| 7 | C. Objective / subjective / both enforcement | ✅ code done & API-tested; browser click-through pending (user) |
| 7b | N. Expired session leaves the user stuck ("Invalid token" everywhere) | ✅ code done & API-tested; browser check pending (user) |
| 8 | H. Student portal navigation | ✅ code done & build-tested; browser click-through pending (user) |
| 8b | Auth simplified (user decision): no registration OTP, no teacher invite code; `npm run dev` fixed | ✅ API-tested (see bottom) |
| 9 | K. Mandatory Third Eye (backend enforcement) + opaque QR backdrop | ✅ code done, API-tested (34/34) & browser-tested (headless Edge, 22/22); real phone over HTTPS pending (user) |
| 10 | I. Third Eye connection speed + room person count (noise dropped) + room "nobody" / phone flags | ✅ code done & browser-tested (headless Edge, two browsers with fake cameras); real phone over HTTPS pending (user) |
| 11 | J. Face proctoring reliability | ✅ code done & browser-tested (headless Edge, fake camera with face clips); real-webcam check pending (user). COCO 2+ persons not done |
| 12 | L. Copy-paste detection (+ screenshot deterrence, camera permission dialog — 2026-11-28) | ✅ code done & browser-tested (headless Edge); real-browser check pending (user) |
| 13 | D. Cursor behaviour | ⬜ |
| 14 | Extra security/data fixes found in the audit (see bottom) | 🟡 14a time window ✅, 14b leaderboard best attempt ✅, 14c server trust score ✅ (tested); rest ⬜ |
| 15 | O. Exams & questions (`problems.md` #11–#16), order approved 2026-12-16: 15a answer key (#11 + #12) → 15b leaderboard deleted exams (#16) → 15c review page answer key (#15) → 15d question snapshots + live lock (#14) → 15e questions per student (#13) | 🟡 15a ✅ (API-tested 31/31); 15b ✅ (API-tested 9/9); 15c ✅ (API-tested 15/15); 15d ✅ (API-tested 34/34); 15e ✅ (API-tested 29/29) — **step 15 complete** |

After every step: `node --check` on changed backend files, `npm run build` in `frontend`, manual test of the flow, then update all four docs (`claude.md`, `fixes.md`, `notes.md`, `problems.md`).

---

## A. OTP shown on interface instead of being sent — ✅ (delivery ⛔ until mail creds are set)
**Cause:** the API returned `"(Mock OTP: 123456)"` in its message, which the UI toasts; there is no mail config (`EMAIL_USER`/`EMAIL_PASS` missing) and no SMS provider.
**Backend:** `backend/utils/otpDelivery.js` (email via nodemailer, SMS via Twilio REST, hashed OTP, timing-safe compare, dev-console fallback only when NODE_ENV≠production); `userController` send/verify/forgot/verify-reset rewritten (no OTP in responses, 5-attempt limit, 60-second resend cooldown, 10-minute code-level expiry, verification consumed on registration); `MobileOtp` stores `otpHash`, `email`, `attempts`, `verifiedAt`.
**Bug found in testing & fixed (2026-11-25):** the verified email was stored only when the code went out by email, so in dev/SMS-only mode a verified number could register *any* email. `sendMobileOtp` now always binds the verification to the email on the form.
**Frontend (2026-11-25):** `AuthRegister.js` requires a valid email before "Send", sends `email` + `name` with the OTP request, shows the server's delivery message (masked destination) under the OTP field, trims inputs, and disables the email field after verification (the server only accepts the verified email). `ForgotPassword.js` needed no change (it only shows the server message, which no longer contains the code).
**Tested (API, live backend, dev mode):** send → no digits in response ✅; resend within 60 s → 429 ✅; wrong OTP 5× → 6th attempt 429, correct code also refused afterwards ✅; correct OTP → verified ✅; register with different email → 400 ✅; register with same email (different case) → 201 ✅; replaying the same verification → 400 ✅; unverified number → 400 ✅; forgot-password unknown account → generic 200 ✅; invalid mobile → 400 ✅. Frontend `npm run build` passes. Test users/OTP docs were deleted afterwards.
**Not yet tested:** real email delivery (no creds); clicking through the register form in the browser (user to do).
**Needs from user:** Gmail app password (`EMAIL_USER`, `EMAIL_PASS`) and/or Twilio credentials. Until then: dev → OTP only in the backend terminal; production → HTTP 503.

## B. Profile picture replaced by random image — ✅
**Cause:** the register form never uploaded the file; the backend never saved/returned `profilePic`; header and profile always used a random external gender avatar.
**Second cause found in testing (2026-11-25):** every Cloudinary upload failed with "Must supply api_key". `server.js` called `dotenv.config()` in its body, but ES imports are hoisted, so `config/cloudinary.js` ran `cloudinary.config()` before `.env` was loaded. **Fix:** new `backend/config/env.js` loads `.env` and is the first import in `server.js`.
**Backend:** upload route requires login, filters image types (JPEG/PNG/WEBP/GIF, 5 MB), saves the URL on the user; every auth/profile response includes `profilePic`; `GET /api/users/profile`.
**Frontend (2026-11-25):** `usersApiSlice` → `uploadProfilePicture` mutation (FormData, optional explicit token). `Register.js` uploads the file chosen in `AuthRegister` right after registration using the new token and stores the returned user; if the upload fails, sign-up still completes with a warning toast. `Profile.js` (header) and `UserProfile.jsx` show `profilePic`, falling back to the default `user-1.jpg`; the random external avatars are removed. `UserAccount.jsx`: small avatar + "Change picture" button (uploads immediately). Shared helper `src/utils/profilePicture.js` (src + client-side type/size check matching the backend).
**Tested (API, live backend + real Cloudinary):** no token → 401 ✅; text file → 400 ✅; PNG → 200 with Cloudinary URL ✅; `GET /profile` returns it ✅; fresh login returns it ✅; profile update keeps it ✅; image URL serves `image/png` ✅. Frontend build compiles with no warnings. The test user and the Cloudinary test image were deleted.
**Known limitation:** users already logged in before this change keep an old `userInfo` in localStorage without `profilePic` (default image shown) until they log in again or upload a picture.
**User test:** sign up with a picture → same picture in header and My Profile after login, refresh and navigation; change it in Account Settings.

## C. Objective / subjective / both — ✅
**Cause:** the question-type selector offers Subjective on objective-only exams; the backend doesn't validate type vs `examType`.
**More causes found (2026-11-25):** JSON/CSV/AI imports turned every untyped row into `objective`, even rows with no options (unanswerable questions); `updateExam` could switch the exam type while the bank still held questions of the old type, and reset the type to `objective` when the field was omitted; `createExam` passed an invalid `examType` straight to Mongoose.
**Rule:** objective exam → `objective` + `multiple_correct`; subjective exam → `subjective` only; both → all three.
**Backend (2026-11-25, `examController.js`):** helpers `EXAM_TYPES`, `ALLOWED_QUESTION_TYPES`, `examTypeOf`, `isQuestionTypeAllowed`, `resolveImportType` (type text → type; untyped rows: options → objective, none → subjective), `filterImportByExamType` (accepted rows + skip counts + message note), `examTypePhrase`.
- `createQuestion`: unknown type → 400; type not allowed by the exam → 400 ("subjective questions are not allowed in an objective-only exam."); no type → subjective on subjective exams, else objective; choice questions need ≥ 2 filled options; subjective needs answer text; `correctAnswerText` stored only for subjective.
- `bulkImportQuestions` (JSON + AI) and `csvImportQuestions`: rows the exam type doesn't allow, and choice rows with < 2 options, are skipped **before** the question limit is applied; response adds `typeSkippedCount`, `invalidSkippedCount`, and the message explains them; if every parsed row is rejected → 400 "Nothing imported. …".
- `updateExam`: invalid type → 400; omitted type keeps the current one; changing to a type that doesn't fit the existing bank → 400 ("This exam has 1 subjective question(s), which an objective-only exam cannot contain. Delete them first or choose "Both".").
- `createExam`: invalid `examType` → 400.
**Frontend (2026-11-25):** new `src/utils/questionTypes.js` (`getAllowedQuestionTypes`, `QUESTION_TYPE_LABELS`, `importHadRuleSkips`). `AddQuestionForm`: the type selector lists only the allowed types (objective exam: Objective / Multiple Correct; subjective exam: selector hidden as before; both: all three) and resets to the first allowed type when the exam changes; import toasts turn into warnings when rows were skipped for type/options/limit. Same look, no other UI changes. Edit Exam already shows the server's error toast.
**Tested (API, live backend on :5055, 31/31 pass):** manual add per exam type (allowed 201, disallowed 400, untyped defaults, unknown type 400, 1 option 400, empty answer text 400); JSON into objective exam: 2 imported, 3 type-skipped (typed subjective + untyped no-options) with message; choice-only JSON into subjective exam → 400; untyped question+answer rows into subjective exam → stored as subjective; CSV MCQ into subjective exam → 400; mixed CSV into objective exam → objective + multiple_correct imported, 1 type-skipped, 1 invalid; limit 2 with 1 subjective + 3 objective → 2 imported, 1 type-skipped, 1 limit-skipped; update objective→subjective with choice questions 400, →both 200, both→objective with a subjective question 400, omitted type keeps "both", "xyz" 400, empty exam can switch; create exam "xyz" 400; student still gets the mixed paper. Frontend build compiles (only third-party source-map warnings). Read-only check: the 3 existing exams have no mismatched or option-less questions. Test data deleted.
**Behaviour changes:** untyped import rows without options now become subjective (previously broken objective questions), so they are skipped in objective-only exams. Imports may return 400 when nothing fits the exam type.
**Known limits:** ~~an objective (single-correct) question can still be saved with several options ticked as correct; imported choice questions without an answer key are still accepted (always graded wrong).~~ Both fixed in step 15a (see item O).
**User test:** objective exam → Add Questions → selector shows only Objective / Multiple Correct; subjective exam → no selector, text answer field; import a CSV with a subjective row into an objective exam → warning toast naming the skipped row(s); Edit Exam → switch a "Both" exam that has subjective questions to Objective → error toast.

## D. Cursor (circle → arrow/hand) — ⬜
**Cause:** `button { cursor: pointer !important }` in `AnimationStyles.js` overrides component cursors; the older `not-allowed` usages are already removed.
**Plan:** drop `!important` from the pointer rule; keep text cursor for inputs and default for disabled. Ask the user which screen still shows a circle if it persists.

## E. "All Students" option — ✅
**Cause:** UI exists; backend matching is case-sensitive and ignores university ID; no dedupe; notifications go to all students even for custom assignment.
**More causes found (2026-11-25):** "Specific Students" with nobody selected sent an empty list, which means *all students*, so the exam silently became public. Matching by **name** let any student with the same name in. `submitExam` and `getExamById` never checked assignment. The student exam list returned every exam's `allowedUsers` (other students' emails).
**Backend (2026-11-25, `examController.js`):** helpers `parseAllowedUsers` (array or comma/semicolon/newline string → trimmed, lowercase, deduped), `resolveAssignment` (`studentAccess` 'all' → []; 'custom' + empty → 400; invalid value → 400; legacy "all"/"*" → []; max 2000; no `studentAccess` + empty = all, for older clients), `isExamAssignedTo` (case-insensitive email / universityId / user ID, **no name**), `assertStudentAssigned`, `findAssignedStudents` (registered matches + unmatched entries).
- `createExam`: notifies only assigned students (all students only in All mode); response adds `assignedCount`, `unmatchedAssignees`.
- `updateExam`: same validation; notifies only students who are newly able to see the exam; same response fields.
- `getAllExams` (student): shared matcher, `allowedUsers` removed. `getExamById` (student): 403 if not assigned, `allowedUsers` removed. `getQuestions` and `submitExam`: 403 if not assigned.
**Frontend (2026-11-25):** new `src/utils/examAssignment.js` (`isAllStudents`, `warnUnmatchedAssignees`). Create/Edit Exam send `studentAccess`; Yup requires at least one student in custom mode (error shown under the field in `ExamForm`); warning toast lists entries that match no registered student (saved anyway, so a later registration with that email / university ID gets access). Edit Exam treats a legacy "all" list as All Students.
**Tested (API, live backend on :5055, 30/30 pass):** mixed-case email + upper-case university ID + unknown + duplicate → stored 3 lowercase entries, 2 assigned, 1 unmatched; only s1/s2 notified; custom + empty → 400; invalid studentAccess → 400; list/questions/exam detail/submit: assigned 200, unassigned hidden/403; student responses have no `allowedUsers`, teacher's do; update adding s3 by user ID notifies only s3; name no longer grants access; legacy "ALL" and [] = all; studentAccess 'all' stores []; older client with empty list → all. Frontend build compiles (only third-party source-map warnings). Existing DB: 3 exams (1 custom, 2 all), no name-only or unmatched entries, so no one loses access. Test data and notifications deleted.
**Behaviour changes:** names in a custom list no longer match (use email, university ID or user ID). Students not assigned get 403 from exam detail and submit as well.
**User test:** Create Exam → Specific Students, select none → error under the field; select one student + type a fake email → created, warning toast about the fake email; only that student sees the exam and gets the notification; Edit → add another student → that student gets a notification; All Students → every student sees it.

## F. Question limit still allows adding — ✅
**Cause:** only `createQuestion` enforces the limit; JSON/CSV/AI imports don't; no single-question delete; `updateExam` can lower the limit below the bank size.
**Backend (2026-11-25, `examController.js`):** helpers `parseQuestionLimit` (whole number ≥ 1), `availableQuestionSlots`, `isExamOwner` / `assertExamOwner` (creator or admin, else 403), `limitSkipNote`.
- `bulkImportQuestions` (JSON + AI import) and `csvImportQuestions`: owner-only; full bank → 400; otherwise import up to the free slots, the rest reported as skipped. Response adds `importedCount`, `limitSkippedCount`; message says "N skipped: question limit of X reached".
- `createQuestion`: owner-only (limit check unchanged, now via the shared helper).
- New `DELETE /api/users/exam/questions/:examId/:questionId` → `deleteQuestion` (owner-only, 400 bad ids, 404 unknown question), returns the remaining questions.
- `updateExam`: 404 if missing, owner-only (closes the audit item for updates), `totalQuestions` must be a whole number ≥ 1 and ≥ current bank size (400 with "already has N questions…"). `createExam` validates the same way. `clearExamQuestions` uses the shared owner check.
**Frontend (2026-11-25):** `examApiSlice` → `deleteQuestion` mutation; `csvImportQuestions` now invalidates the question cache. `AddQuestionForm`: small red trash icon on each question card (confirm dialog, spinner while deleting); imports that hit the limit show a warning toast with the server message instead of a success toast. No other UI changes.
**Tested (API, live backend on :5055, 29/29 pass):** JSON import 5 into 1/3 → 2 imported, 3 limit-skipped; full bank → 400; CSV 4 into 0/2 → 2 imported; other teacher → 403 on JSON/CSV/create/delete/update; create over limit → 400; delete: student 403, bad id 400, unknown 404, owner removes only that question, freed slot refillable; clear-all still works; update below bank / 2.5 / 0 → 400, = bank → 200, "8" stored as 8, unknown exam 404; students still get `totalQuestions` questions. Frontend build compiles (only third-party source-map warnings). Existing DB: 3 exams, none over their limit. Test data deleted.
**Known limits:** deleting a question (like Clear All) removes it from past students' review pages; their stored score is kept. Deleting/adding questions while a student is mid-attempt changes the paper the server rebuilds on submit (pre-existing; same as Clear All). `totalQuestions` caps the bank, so the "random pick per attempt" only changes order, not which questions are served.
**User test:** exam with limit 3 → import a 5-question JSON/CSV → 3 in the bank, warning toast; trash icon on one → 2 left, can add one manually; Edit Exam limit 1 → error toast.

## G. Correct answer shows failed / marks not per exam — ✅
**Causes:** review pages match answers by shuffled `questionIndex`; server matching has an index fallback that can pick the wrong answer; pass mark hardcoded at 40% in five places; every question worth +1; `ResultPage` refresh reads the wrong shape (0/0 → FAILED); subjective non-exact answers marked wrong with negative marks when no AI; `multiple_correct` answers failed schema validation; float drift.
**Done:** models: `marks` per question, `passingPercentage` per exam, submission mark/pass/count fields, `selectedOptionIds`, `pendingReview`.
**To do:** rewrite `submitExam` grading (questionId map, marks, negative marks, 2-decimal rounding, `passed` from `passingPercentage`, `pendingReview` for ungradable subjective); stop sending answer keys to students; teacher grading endpoint for pending answers; fix `ResultPage`, `StudentSubmissionDetail`, `SubmissionDetail`, `MyResults`, `Dashboard`, `ExamSubmissions`, analytics to use server values and questionId.
**Decision (user, 2026-11-25):** keep the defaults (1 mark per question, 40% pass) for now — no new input fields. Grading code must still read `marks` / `passingPercentage` from the data so fields can be added later.
**Backend (2026-11-25, `examController.js`):**
- `submitExam` rewritten: rebuilds the served paper (same seed), matches client answers **by questionId only** (unknown ids and invalid option ids dropped), ignores client `score` / `isCorrect`, builds stored answers itself (`questionIndex` = served position). Per-question `marks` (default 1); wrong = minus the exam penalty; subjective: exact match → correct, else Gemini (TRUE/FALSE) if configured, else **`pendingReview`** (0 marks, no penalty). Totals via `summarizeAnswers` → `score`, `totalMarks`, `percentage` (2 dp, floor 0), `passingPercentage` (exam value or 40), `passed`, counts, `negativeMarksApplied`. Also enforces `allowedAttempts` on submit (was only on GET questions). Response adds `result` and an answer-key-free `report`; legacy keys kept.
- `getQuestions` strips `options[].isCorrect` and `correctAnswerText` for students (answer-key leak fixed).
- New `PUT /api/users/exam/submission/:id/grade` {questionId, verdict: correct|incorrect} (teacher + exam owner/admin, subjective + attempted only). Recomputes totals; rebuilds marks first for legacy submissions (no `totalMarks`).
- `getStudentSubmission` returns the latest attempt; analytics groups by questionId and uses `passed`/exam pass mark; submission endpoints populate `passingPercentage` etc.
**Frontend (2026-11-25):** new `src/utils/examResult.js` (`getSubmissionResult`, `getAnswerStatus`, `findAnswerForQuestion`, `getSelectedOptionIds`, `getAnswerCounts`, `formatScore`; legacy fallbacks: totalMarks = totalQuestions, pass mark 40). `TestPage`: client-side scoring removed (no answer key anymore); sends raw answers; navigates to `/result` with the server submission. `ResultPage`: uses the server submission (router state, or `my-submissions[0]` after refresh — fixes the 0/0 FAILED bug), score / total marks, exam pass mark, pending-review note + pie slice, report from stored answers. `StudentSubmissionDetail` / teacher `SubmissionDetail`: match by questionId, stored verdict (no client re-grading), multiple-correct rendered as options with all selections, marks per question, pending state; teacher page gets **Mark correct / Mark incorrect** buttons on subjective answers (hidden in the PDF). `MyResults`, `Dashboard` rows, `ExamSubmissions` (+CSV): score / total marks and server `passed` instead of the hardcoded 40%. `examApiSlice`: `gradeSubmissionAnswer` mutation + Submission tags.
**Tested (API, live backend, no Gemini key, 33/33 pass):** student payload has no answer key (teacher still does); mixed marks 2/1/2/1/1 with penalty 0.25 and pass 50% → 4.75/7 = 67.86% passed; client score 999 and reversed questionIndex ignored; unknown questionId dropped; fuzzy subjective → pending (0, no penalty); grading: other teacher 403, student 403, objective 400, bad verdict 400, owner correct → 5.75 / 82.14%, re-grade incorrect → 4.5; partial multiple-correct incorrect; all-wrong → −0.5, 0%, failed; 4th attempt 403; non-array answers 400; legacy submission graded → 2/2 100%; latest attempt returned; analytics by questionId. Frontend build compiles with no warnings. Test data deleted.
**Behaviour changes:** subjective answers without an exact match and without Gemini are now *pending* (0 marks) until the teacher grades them, instead of *wrong with a penalty*. Legacy submissions' pass/fail is now `percentage ≥ 40` (old pages used `score ≥ ceil(40% of questions)`, e.g. 2/3 needed instead of 1.2/3), so a few old results may flip from FAILED to PASSED.
**Known limits:** the student review page still shows the correct answers after submission even if attempts remain (unchanged behaviour). Leaderboard still sums all attempts (audit item, not this step).
**User test:** take an exam (objective + subjective) → result page shows server score / total and pass mark; refresh `/result` → same numbers; My Results → View Details shows correct answers as Correct; teacher → submission detail → Mark correct on a pending answer → score updates.

## H. Student portal pages static — ✅ (browser check pending)
**Cause:** `Header.js` and `NavItem` create `styled()` components inside render, so they remount on every re-render and menus lose their anchor; dashboard items look clickable but do nothing; raw `<a href>` causes full reloads.
**More causes found (2026-11-27):** `NavGroup` had the same in-render `styled()`; the header profile menu's Logout did nothing when the logout request failed; the student items in that menu were wrapped in a Fragment (MUI Menu doesn't support it: keyboard focus breaks); the mobile sidebar drawer stayed open over the new page after tapping a link; the sidebar lost its highlight on sub-pages (e.g. `/my-results/:id`).
**Frontend (2026-11-27), no visual change:**
- `Header.js`, `NavItem/index.js`, `NavGroup.js`: `styled()` moved to module level (same styles).
- `NavItem`: active when the path equals `href` or starts with `href/`; `onClick` prop type; empty `href`/`target` props no longer passed to `NavLink`.
- `SidebarItems` takes `onItemClick`; `Sidebar` passes `onSidebarClose` in the mobile drawer, so it closes after a tap (also on Logout).
- `Profile.js`: Logout always clears the session and goes to login (request failure ignored, as in the sidebar); menu closes first; student items are an array with keys.
- `Dashboard.jsx`: student stat cards → Exams Available / Upcoming → `/exam`, Exams Taken / Avg. Score → `/my-results`; teacher stat cards scroll to "My Created Exams"; Recent Activity rows → `/my-results/:id` (same page as View Details); Upcoming rows always clickable (live → `/exam/:id`, not live yet → `/exam`); "View All Active Exams" and teacher Quick Actions use router `Link` (no full reload). Clickable rows/cards get `role="link"`, focus and Enter/Space.
**Tested:** production build compiles (only third-party source-map warnings); dev server compiles via `npm run dev`. No API changes.
**User test:** student dashboard → click each stat card, a Recent Activity row (opens the result), an Upcoming row, "View All Active Exams" (no page flash/reload); open the bell / profile menu, wait 30 s (notification poll) → menu stays put; profile menu → Logout; phone width → open the sidebar, tap a link → drawer closes; open a result → "My Results" stays highlighted. Teacher → stat cards scroll to My Created Exams; Quick Actions open without reload.

## I. Third Eye slow / weak room detection — ✅ (real-phone check pending)
**Cause:** phone streamed 1280×720 with no frame-rate limit; phone and desktop retried every fixed 3 s; RoomProctor counted
**faces** only (COCO persons only if the face model failed), so people seen from the side/back weren't counted. Found while
testing: a signalling-server drop (e.g. backend restart) made the desktop drop the room stream although the peer-to-peer video
was still running (QR dialog reopened + `thirdEyeDisconnect` logged), and the phone redialled a working call.
**Noise detection dropped (user, 2026-11-28): not needed.** The `backgroundNoise` type stays in the model (unused; the API refuses it).
**User decision (2026-12-16):** the room camera also flags **nobody in view** and **a phone in view** (not status-only).
**Frontend (2026-12-16), no visual change (status texts only):**
- `MobileCamPage.jsx`: camera asks for 640×480, `frameRate` ideal 15 / max 15 (fallback `video: true` + best-effort
  `applyConstraints`); upload capped at ~600 kbps (`RTCRtpSender.setParameters`, ignored where unsupported); retries use the
  shared backoff; "interrupted" grace 5 s → 2 s; when the signalling server comes back while the call is still live it keeps the
  call (no redial) and the UI stays "connected" ("Video still live. Lost contact with the exam server…"); network-type PeerJS
  errors are left to the `disconnected` handler. Clearer status texts with the retry countdown.
- New `src/utils/backoff.js`: waits 0.5 s, 1 s, then 2 s each, 15 tries (~27 s). A longer cap (4–5 s) was tried first and was
  slower than the old fixed 3 s for a ~4.5 s outage (see test), so the cap is 2 s.
- `useThirdEye.js`: same backoff for the desktop's signalling reconnect; a signalling drop/error no longer clears the room stream
  while the call's ICE state is connected/completed; clearer status ("Waiting for the phone to scan the QR code...",
  "Phone connected, starting video...", "Connection lost. Reconnecting in 2 s (attempt 3/15)...").
- `RoomProctor.jsx` (rewritten): check every 1.5 s; runs COCO-SSD and the face model (shared with WebCam, nothing extra
  downloaded) through the inference queue; people = max(COCO persons, faces). COCO persons need score ≥ 0.6, box ≥ 1.5% of the
  frame, boxes overlapping ≥ 70% (of the smaller) count once. Either model alone still works. Rules over the last 5 checks
  (~7.5 s), 10 s cooldown per type, source `room_camera`:
  - 2+ people in ≥ 3 checks → `multipleFace` ("Extra People Detected in Room");
  - nobody in ≥ 4 checks (only judged when COCO person detection works; the face model alone misses people facing away) → `noFace`
    ("Nobody Visible in Room Camera — point the phone at yourself and your desk.");
  - a `cell phone` (score ≥ 0.6) in ≥ 2 checks → `cellPhone`.
  Badge text: "Room: 1 person in view", "Room: 2 people in view ⚠", "Room: no one in view", "· phone seen", "Loading room detection...".
- `TestPage.jsx`: room-camera violations open the warning dialog with their own text (`room_noFace`, `room_multipleFace`,
  `room_cellPhone` in `WARNING_TEXT`) instead of "Your face was not visible…". Backend unchanged (already accepted `room_camera`).
**Tested (2026-12-16; headless Edge: desktop TestPage with a one-face webcam clip + a second Edge as the phone with a room clip,
1280×960 @ 30 fps Y4M fake cameras; temp teacher/student/Third-Eye exam, all deleted afterwards):**
| Room clip | Badge | Server events (`room_camera`) |
|---|---|---|
| one person at a desk | 1 person | none ✅ |
| two people | 2 people ⚠ | `multipleFace` ✅ |
| study group (5 people) | 4 people ⚠ (5th scores 0.42) | `multipleFace` ✅ |
| empty ceiling | no one | `noFace` ✅ |
| phone on a table, side view (nobody) | no one · phone seen | `cellPhone` + `noFace` ✅ |
| phone top-down / half behind a glass | no one | `noFace` only — COCO lite sees no phone even at score 0.2 (model limit) |
- Phone stream (every run): track 640×480 @ 15 fps (from a 1280×960 @ 30 fps camera), sender `maxBitrate` 600000, outbound
  640×480 @ 14–15 fps, ~190–235 kbps actually sent. The desktop webcam (one face) produced no `student_camera` events.
- Start Camera → server verify 0.6–2.5 s (one run 6.7–7.4 s while the backend was busy), questions 200 right after.
- Backend restart mid-exam (~4.5–4.8 s down): first try (cap 4–5 s) desktop back 3.1 s after the backend; final (cap 2 s) 1.0 s
  after; QR dialog never reopened, no violation sent, phone kept its call ("Video still live…" → "Connected").
- Phone lost (phone browser killed): desktop noticed in ~6.4 s, QR dialog reopened, exactly one `thirdEyeDisconnect` stored; a new
  phone on the same link verified in 1.2 s and the dialog closed.
- Frontend `npm run build` compiles (only third-party source-map warnings).
**Known limits:** posters/photos/mirrors of people count as people; phones lying flat / seen from above are often missed by the
COCO lite model (a bigger COCO base would be heavier on every check); the room camera must see the student for "nobody" not to
fire, so the phone has to be placed to show the student and desk; a localhost test can't show real-network gains from the
smaller stream; the server still can't see the video (step 9 limit).
**User test (needs HTTPS):** scan the QR → phone shows "Connected — Room Monitoring Active" within a few seconds; desktop badge
"Room: 1 person in view"; a second person walks into the phone's view → "Extra People Detected in Room" + violation; point the
phone at the wall for ~8 s → "Nobody Visible in Room Camera" + violation; hold a phone up in view of the room camera → "Cell
Phone Detected in Room!"; lock the phone → desktop QR dialog reopens within ~5–10 s; unlock and tap Retry Connection → back.

## J. Face proctoring not functioning — ✅ (real-webcam check pending)
**Reported (user, 2026-11-27):** face proctoring doesn't work while taking an exam.
**Causes (reproduced 2026-11-27 on the real TestPage in headless Edge with a fake camera fed Y4M clips of a portrait):**
1. **Face not detected at a normal sitting distance.** The detector used MediaPipe's *short-range* model (128×128 input). A
   1280×720 frame is letterboxed into it, so a face filling ~20% of the frame height (student sitting back / wide-angle laptop
   cam) shrank to ~15 px and was missed → "No face detected (5/5)" and a `noFace` violation every ~12 s → auto-submit.
   Only a face filling ~40% of the frame (leaning in) was detected.
2. **~20 s without monitoring at start.** WebCam waited for face *and* COCO-SSD (`Promise.allSettled`); COCO's warm-up
   compiles WebGL shaders on the main thread, so the face model resolved only after COCO (~19.7 s, though downloaded at ~8 s).
3. **Violations during Third Eye setup** (exam not started, timer paused): camera violations use `isProctoring`, which bypasses
   the lockdown pause, so they were logged and counted toward the auto-submit limit.
- Model URLs were fine (tfhub → Kaggle → GCS redirects all send CORS headers); the server accepted the events.
**Frontend (2026-11-27), no visual change:**
- `proctoringModels.js`: face detector `modelType: 'full'` (full-range, 192×192; also used by RoomProctor, which item I wanted
  anyway); `tf.env().set('WEBGL_USE_SHAPES_UNIFORMS', true)` (fewer shader compiles).
- `WebCam.jsx`: loads the face model first and starts face checks immediately, then loads COCO (phone/book) and adds it to
  the loop (`restartDetectionLoop` + `detectionRunningRef` so no second loop starts while a check is running).
- `TestPage.jsx`: `proctoringPausedRef` = `showQrDialog && !thirdEyeEverConnected` (same condition that pauses the timer and
  lockdown); `handleProctoringViolation` ignores events while it is true.
**Tested (headless Edge + fake camera, live dev servers, temp users/exam deleted afterwards):**
| Camera view | Before | After |
|---|---|---|
| Face ~40% of frame height | one face ✅ | one face ✅, 0 events |
| Face ~20% (sitting back) | ❌ false noFace events | one face ✅, 0 events |
| Two faces | multipleFace ✅ | multipleFace ✅ (logged on server) |
| Nobody | noFace ✅ | noFace ✅ (logged on server) |
| Nobody, Third Eye exam, phone not connected yet | noFace events counted | 0 violations, 0 events |
Startup (hardware GPU, headless): face model ready 19.7 s → 5.9 s; first face result ~31 s → ~16 s; COCO ready ~31 s → ~21 s.
Most of what remains is the first inference compiling shaders (machine-dependent). Frontend build compiles.
**Known limits:** the full-range model is a bit heavier per check; COCO person count is still not used to flag a second
person whose face isn't visible (part of the old plan, not done: risk of false positives); the trust-score part of the old
plan was already done in step 14c. Models still come from tfhub/Kaggle/GCS at run time (self-hosting them in `public/` would
remove that dependency).
**User test:** start an exam with the real webcam → within ~15–20 s the badge shows "One face detected"; sit back normally →
still one face; leave the frame for ~15 s → "Face Not Visible" toast + violation; a second person in view → "Multiple People
Detected"; Third Eye exam: wait on the QR screen with your face out of view → violation count stays 0.

## K. Third Eye can be skipped — ✅ (real-phone check pending)
**Cause:** enforcement was frontend-only. `getQuestions` / `submitExam` never looked at `requiresThirdEye`; TestPage fetched the
questions on mount and `ExamDetails` fetched them too (only to show the count), so a direct API call or the network tab gave the
paper without any phone. The Third Eye QR dialog used MUI's default see-through backdrop, so the questions were readable behind it
while the timer was paused (now they aren't even loaded until the phone is verified).
**Backend (2026-11-28):**
- New `utils/thirdEye.js`: token create/hash (32 random bytes, SHA-256 stored), freshness constants (heartbeat every 5 s; verify needs
  ≤ 15 s; questions need ≤ 30 s), `assertThirdEyeReadyForQuestions`, `assertThirdEyeVerifiedForSubmit`.
- New `controllers/thirdEyeController.js`:
  - `POST /api/users/exam/third-eye/session {examId}` (student): exam must require Third Eye (else 400), student assigned (403),
    exam live (403), attempts left (403). Upserts the session for (exam, student, attempt = submissions so far) with a **new token
    every call** (status → pending, heartbeat cleared, `firstVerifiedAt` kept) and returns the raw token once.
  - `POST /api/third-eye/heartbeat {token}` (**public**, mounted in `server.js`; the phone isn't logged in): sets `phoneLastSeenAt`;
    malformed / unknown / replaced token → 404; the response holds no exam or student data.
  - `POST /api/users/exam/third-eye/verify {examId}` (student): needs a session for the current attempt and a heartbeat ≤ 15 s old
    (400 otherwise) → `verified`, `verifiedAt`, `firstVerifiedAt` (first time only).
- `getQuestions` (students, Third Eye exams): verified session for this attempt + heartbeat ≤ 30 s, else 403 with
  `code: THIRD_EYE_REQUIRED` / `THIRD_EYE_STALE`. `submitExam`: `firstVerifiedAt` for this attempt, else 403 `THIRD_EYE_REQUIRED`
  (no fresh heartbeat needed: a late drop is already a logged `thirdEyeDisconnect`). Teachers and other exams unaffected.
- `errorMiddleware` sends `error.apiCode` as `code` (not an auth code, so the frontend doesn't log out).
- Student exam list and exam detail include `questionCount` = min(`totalQuestions`, bank size) (`attachQuestionCounts`).
**Frontend (2026-11-28):**
- `examApiSlice`: `createThirdEyeSession`, `verifyThirdEyeSession`, `thirdEyeHeartbeat` mutations.
- `TestPage`: question query skipped until the exam list is loaded and, for Third Eye exams, until verified (`thirdEyeVerified`
  latches for the page load, so a later drop doesn't unload the paper). Session created once per page load; QR link
  `/mobile-cam/<peerId>?t=<token>` (QR shown once both exist; session error → alert + *Try again*). When the phone stream arrives →
  verify (retried every 2 s, 8 tries) → questions requested. The dialog stays open until verified ("Phone camera connected.
  Confirming with the server…"); timer / lockdown / proctoring paused until the first verification (was: first stream). A
  `THIRD_EYE_*` question error shows a warning, re-verifies and refetches instead of "Access Denied" + leaving the page. QR dialog:
  opaque backdrop (`#0a0a14`, same as Camera access). The question panel shows a spinner while locked.
- `MobileCamPage`: reads `t`; heartbeat every 5 s while the camera is live; missing token or 404 → "This QR code is no longer valid.
  Scan the new QR code on the exam screen.", camera and peer stopped, no retry button.
- `ExamDetails`: no question request; count from `questionCount` (falls back to `totalQuestions`).
**Tested:**
- API (`te_api.mjs`, temp backend :5055, temp users/exams inserted directly, 34/34): questions without session 403 REQUIRED; session:
  non-Third-Eye exam 400, unassigned 403, teacher 403, bad id 400; 201 with a 64-hex token, only the hash in the DB; heartbeat
  malformed / unknown 404; verify before heartbeat 400; pending session → questions 403, submit 403; heartbeat 200 (no exam data) →
  verify 200 → questions 200 without answer key; heartbeat 60 s old → 403 STALE and verify 400; 20 s old → 200; new session → new
  token, old token 404, questions 403 until re-verified, `firstVerifiedAt` kept, submit 201; attempt 2 → questions/submit 403 until its
  own session is verified (the old attempt's token doesn't help); teacher and non-Third-Eye exam unaffected; `questionCount` in list
  and detail; the code isn't an auth code.
- Browser (`te_e2e.mjs`, headless Edge + fake camera, live dev servers, exam tab + "phone" tab on localhost, 22/22): ExamDetails sends
  no `/questions` request and shows "1 questions"; QR dialog backdrop `rgb(10,10,20)` opacity 1; no `/questions` request and no
  question text before the phone connects; phone tab with an unknown token / no token → "no longer valid", no retry button; phone tab
  with the real link → dialog closes and the question appears ~1 s after *Start Camera*, `/questions` only after `/third-eye/verify`;
  DB session verified, heartbeats ≤ 10 s old; timer stayed at 30:00 until verified; closing the phone tab → dialog back (opaque) with
  "timer continues" and a `thirdEyeDisconnect` event; reopening the same link → dialog closes, questions not re-requested; submission
  stored (1/1). Regression `clip_e2e.mjs` (exam without Third Eye) 15/15. Backend `node --check`; frontend build compiles. Test data
  deleted.
**Behaviour changes:** a page refresh mid-exam needs the phone to scan the new QR code before the questions reload (new peer ID and
token); submitting still works. Once verified, a phone drop hides the questions behind the opaque dialog while the timer runs. Old
`/mobile-cam/<peerId>` links without a token no longer work.
**Limitation:** the server never sees the video. It proves the QR page was opened and the desktop reported a stream, not that a real
separate phone watched the room; someone who reads the token from the QR can script heartbeats and verify.
**User test (needs a real phone + HTTPS):** Third Eye exam → Allow camera → Start exam → QR dialog (black background, nothing
readable behind it) → scan with the phone → Start Camera → within a few seconds the dialog closes and the questions appear; lock the
phone / close its tab → dialog returns with "timer continues"; reopen the page on the phone → dialog closes; submit → result.
Optional: refresh the exam page, then open the old QR link on the phone → "no longer valid".

## L. Copy-paste / screenshots / camera permission — ✅ (real-browser check pending)
**Reported (user, 2026-11-28):** "still able to take screenshot, Ctrl+C and Ctrl+V"; the webcam panel opens blank and no
popup asks for camera permission.
**Causes (reproduced in headless Edge on the real TestPage before changing anything):**
1. Ctrl+C / Ctrl+V / Ctrl+X / Shift+Insert / Ctrl+Insert / right-click were in fact blocked inside the test page, but
   **silently**: no warning, no log entry, so it looked as if nothing was enforced. **Drag-and-drop** of text into an
   answer box (= paste) was not blocked at all. Listeners were on `document` in the bubble phase (an element handler
   could stop them).
2. Screenshots: nothing reacted to PrintScreen, Edge web capture or Win+Shift+S.
3. Camera: `react-webcam` called `getUserMedia` on mount with no user action. If the prompt was dismissed, auto-blocked by
   the browser or hidden, the panel stayed black and the exam timer was already running.
**Frontend (2026-11-28):**
- `useExamLockdown`: listeners on `window`, capture phase. Always blocked (also before the exam starts): Ctrl/Cmd+C/V/X,
  Ctrl+Insert, Shift+Insert, Shift+Delete, copy/cut/paste events (browser Edit menu), dragstart, drop, right-click menu.
  Once the exam runs, every blocked clipboard action → `onBlockedAction('copyPaste', …)` (3-second cooldown per type, so
  one key press = one violation). Screenshot keys (PrintScreen keydown/keyup, Ctrl+Shift+S, Cmd+Shift+3/4/5/S) → blocked
  where possible, clipboard overwritten with a notice, `screenshot` event. `contentHidden`: black screen over the exam
  while the Windows key is held, the window is blurred or the tab hidden (so Win+Shift+S / Snipping Tool capture a blank
  screen). `@media print` hides the page. `warningReason` + `requestFullscreen` exported.
- `TestPage`: new **Camera access** dialog before the exam (opaque backdrop, so questions aren't visible yet): *Allow
  camera* → `getUserMedia` (browser prompt from a click) → *Start exam* (enters fullscreen from that click and starts the
  timer). Denied / no camera / camera busy / HTTP → error text + how to fix + *Try again*. Timer, lockdown and proctoring
  are paused until *Start exam* (`examPaused`); the Third Eye QR dialog opens after it. Webcam panel shows "Camera not
  enabled yet" instead of a black box. Warning dialog text is reason-specific (copy/paste, screenshot, camera events).
  Only `granted` from the Permissions API is trusted (headless Edge reports `denied` while `getUserMedia` works).
- `CheatingTable`: events with source `browser` labelled "Browser".
**Backend (2026-11-28):** `CheatingLog`: new `screenshot` type + `screenshotCount`; trust penalties copyPaste 10,
screenshot 15. `ExamSubmission.cheatingViolations.screenshotCount`. `createCheatingLog` uses the shared
`PROCTORING_EVENT_COUNTERS` (accepts `copyPaste`, `screenshot`; `backgroundNoise` still refused until item I), forces
source `browser` for those two and a camera source for the rest.
**Tested (headless Edge + fake camera, live dev servers, `clip_e2e.mjs`, temp users/exam deleted):** 15/15 — camera dialog
→ Allow camera → Start exam; typing works; Ctrl+C, Ctrl+Insert (clipboard unchanged), Ctrl+V, Shift+Insert, menu paste,
Ctrl+X, drop, right-click all blocked; PrintScreen overwrote the clipboard; Windows key hides the exam and releasing it
shows it again; server log has `copyPaste/browser` and `screenshot/browser`; warning dialog counts them. Without
auto-accept the dialog shows "Camera permission denied" + Try again. Backend `node --check`; frontend build compiles.
**Limits (browser can't do more):** OS-level capture can't be fully blocked: a phone photo of the screen, a second
device, screen-recording software, or Snipping Tool started from the Start menu / mapped to PrintScreen (Windows 11
default) may grab the screen before the page notices. The page hides itself on blur / Windows key and logs what it sees.
Copy/paste from the ExamDetails (instructions) page is not blocked (no questions shown there).
**User test:** open an exam → Camera access dialog → Allow camera → browser prompt → Allow → Start exam (fullscreen,
timer starts); webcam panel shows video. Ctrl+C / Ctrl+V / right-click / drag text in → blocked + warning "Copying,
cutting and pasting are not allowed" + violation; PrintScreen → warning "Screenshots are not allowed"; press the Windows
key → screen goes black until released. Teacher → Exam Logs shows `copyPaste · Browser` / `screenshot · Browser`. Block
the camera in site settings → reload → Allow camera → error + Try again.

## M. Negative marking shows 1 instead of 0.2 — ✅
**Cause:** literal "1 mark will be deducted" in the `TestPage` instructions; `|| 1` fallbacks in `ExamDetails`, `ResultPage` and the backend.
**Backend (2026-11-25):** `examController` helpers `parseNegativeMarks` / `getNegativeMarks` / `roundMarks`. `createExam` / `updateExam`: when negative marking is enabled the value must be a finite number > 0, otherwise 400 (previously 0 or junk silently became 1); disabled → 0. `submitExam`: penalty = configured value (no `|| 1`), score rounded to 2 decimals, new `negativeMarksApplied` stored on the submission and returned in the response. Submit and `my-submissions` populate `allowNegativeMarking negativeMarks` on the exam.
**Frontend (2026-11-25):** new `src/utils/negativeMarking.js` (`getNegativeMarks`, `roundMarks`, `formatMarks` → "0.2 marks" / "1 mark"). `TestPage` instructions dialog and `ExamDetails` show the configured value; `TestPage` client-side estimate uses it too and passes the server's `negativeMarksApplied` to `ResultPage`. `ResultPage` "Penalty Applied" uses the server value, else wrong × configured penalty, rounded (no more `0.6000000000000001` or ×1). `CreateExamPage` / `EditExamPage` Yup: penalty required and > 0 when enabled.
**Tested (API, live backend, 15/15 pass):** create 0.2 → stored 0.2; enabled + 0 → 400; enabled + "abc" → 400; disabled → 0; update "0.25" → 0.25; update -1 → 400; 1 right + 2 wrong @0.2 → score 0.6, penalty 0.4 (response + stored); all wrong → -0.6 / 0.6; my-submissions carries the exam's negative-mark fields. Frontend build: compiled with no warnings. Temp users/exams/submissions/notifications deleted.
**Behaviour change:** an exam with negative marking enabled but no valid stored value now deducts 0 (was 1). Exams created through the old code always stored a value > 0, so this only affects malformed data.
**Follow-up:** the `ResultPage` refresh bug (0/0) and hardcoded 40% were fixed in step 4 (G).
**User test:** create an exam with negative marking 0.2 → instructions (ExamDetails + in-test dialog) say "0.2 marks"; answer some wrong → Result "Penalty Applied" shows wrong × 0.2.

## N. Expired session → "Invalid token" on every action — ✅
**Reported (user, 2026-11-25):** cannot create an exam or upload a profile picture; every action toasts "Invalid token"; the Specific Students list is empty.
**Cause:** logins expire after 1 day (`expiresIn: "1d"`), but the frontend kept the old `userInfo` in localStorage and never reacted to 401, so the app looked logged in while the server refused every request. `protect` also reported *every* failure (expired, bad signature, malformed header, even a DB error) as "Invalid token". Verified: a fresh token for the same account → 200 on profile and students; expired / other-secret token → 401. The forms and the All / Specific Students selector were fine (the student list is fetched with the same dead token).
**Backend (2026-11-27, `authMiddleware.js`):** 401 responses carry a `code`: `NO_TOKEN`, `SESSION_EXPIRED` ("Your session has expired. Please log in again."), `INVALID_TOKEN`, `USER_NOT_FOUND`. DB errors during the user lookup go to the error handler (500) instead of "invalid token". Other 401s (wrong login / current password) have no code.
**Frontend (2026-11-27):** new `src/utils/session.js` (`SESSION_END_CODES`, `isTokenExpired`, session notice, `rememberCurrentPage`). `apiSlice` wraps the base query: on a 401 with one of those codes while logged in → remember the page, set the notice, `logout()`, reset the RTK cache; `PrivateRoute` then redirects to login. `authSlice` drops an already-expired stored token at startup (app opens on the login page). `Login.js` shows the notice once (info toast) and, as before, returns to the remembered page after sign-in. No visual changes.
**Tested (API, live backend):** fresh token → 200 (profile, students); expired → 401 `SESSION_EXPIRED`; other secret / "undefined" → 401 `INVALID_TOKEN`; no header / non-Bearer → 401 `NO_TOKEN`; wrong login password → 401 without code (no logout). `isTokenExpired` checked in Node (expired true, fresh false, garbage/undefined false). Frontend production build: compiled successfully.
**Known limits:** a student whose login expires mid-exam is sent to the login page (submitting would have failed anyway); after logging in they return to the test page and the sessionStorage checkpoint restores answers. Longer sessions or refresh tokens would be a separate change.
**User test:** with the old stale login, reload any page → login page with "Your session has expired" → log in → back on the same page; Create Exam, profile picture upload and the Specific Students list work.

---

## O. Exams & questions (step 15) — ✅
**User decisions (2026-12-16):** fix #11–#16 properly, in the order 15a → 15e (table above); correct answers on the student review
page **only after the exam's end date** (#15); add an optional **"Questions per student"** field (#13, one new input in the exam
form); **block adding/deleting questions while the exam is live** and store a question copy with each submission (#14).

### 15a. Answer key validation (#11 + #12) — ✅ 2026-12-16
**Cause:** `createQuestion` never counted correct options (the form uses checkboxes for single-answer questions too, so 2+ could be
ticked; grading then never matches, since an objective answer is one option). Imports kept choice rows whose answer was blank or
matched no option (always graded wrong), and couldn't read multi-answers like `"A,C"` (→ no correct option).
**Backend (`examController.js`):** helpers `filledOptions`, `parseAnswerKey` (letter, number, list `"A,C"` / `"1 and 3"` / array, or
the option text, case-insensitive), `answerKeyProblem` (objective: exactly 1 correct; multiple_correct: ≥ 1) + `ANSWER_KEY_ERRORS`.
- `createQuestion`: 400 with a clear message for 0 or (single-answer) 2+ correct; stores only filled options, `isCorrect` as boolean.
- `filterImportByExamType` (CSV, JSON, AI): rows with no correct option or a single-answer row with several correct are skipped and
  reported in the message (`invalidSkippedCount` includes them); empty options are dropped.
- `resolveImportType`: an **untyped** row whose key marks 2+ options becomes `multiple_correct` (typed `objective` rows are skipped).
- CSV: option columns keep their letter position (an empty B column no longer shifts C to "B"). JSON: same key parser for string
  options, flat A–E keys and numbered keys; object options (`{optionText, isCorrect}`, AI import) keep their own flags.
**Frontend (`AddQuestionForm.jsx`):** single-answer questions: ticking an option unticks the others (same checkbox look); switching
type to single-answer keeps only the first tick; submit check for "only one correct option". No visual change.
**Tested (API, live backend on :5055, 31/31):** manual add (2 correct / 0 correct / tick on a blank option → 400; 1 correct, multiple
2 correct, `"true"` string, subjective → 201; blank options dropped); CSV (B, `"A,C"` untyped → multiple_correct, typed objective
`A,C` skipped, blank / `F` answers skipped, answer by text, numeric, empty B column, `A and D`; message counts); JSON (by text,
flat A–D, array answer, no answer skipped, AI-shaped 2-correct objective skipped / 1-correct kept, numbered + numeric, `"1,3"`,
subjective); no stored choice question without a valid key. Frontend build OK. Read-only DB check: 4 exams, 0 broken questions.
Test data deleted.
**User test:** Add Questions → Objective → tick option A then B → only B stays ticked; Multiple Correct → several ticks allowed;
import a CSV with an `answer` of `A,C` and no type → stored as multiple-correct; a row with an empty answer → warning toast
"skipped: no correct option".

### 15b. Leaderboard ignores deleted exams (#16) — ✅ 2026-12-16
**Cause:** `getLeaderboard` aggregated every `ExamSubmission` without checking the exam still exists. `deleteExam` already deletes
the exam's submissions, so only **orphans** are affected (exams deleted before that cleanup existed, or removed in the DB directly).
**Backend (`getLeaderboard`):** after the best-attempt group, a `$lookup` on the exams collection (`_id` only) + `$match` drops
student/exam pairs whose exam is gone; totals, `examsTaken` and the average use the remaining exams. Response shape unchanged; the
orphan rows are left in the DB (not deleted by a read endpoint).
**Tested (API, :5055, 9/9):** before: best attempt + 2 exams summed; exam removed directly → its score, exam count and average drop
out, submission still in the DB; teacher `DELETE /exam/:id` → 200 and its submissions removed; a student whose only exam was deleted
disappears; order still by total score. Read-only: the real DB has 0 orphaned submissions today. Test data deleted.
**User test:** Leaderboard → note a student's total; delete one of the exams they took (teacher) → their total and "Exams Taken" drop.

### 15c. Student review page: own questions, answer key after the end date (#15) — ✅ 2026-12-16
**Cause:** `GET /exam/submission/:id` (shared by the student review page and the teacher's SubmissionDetail) populated the whole
`examId.questions` with `isCorrect` / `correctAnswerText` for the student too → after one attempt a student could read the key of the
**entire bank** (incl. questions never served) and retake the exam with it.
**Backend (`getSubmissionById`):** teachers/admins get the response unchanged. The owning student gets `studentSubmissionView`: only
the questions in their `answers`, sorted by `questionIndex` (their order); the key (`stripAnswerKey`) removed until `deadDate`;
new fields `answerKeyVisible` (bool) and `answerKeyAvailableAt` (= `deadDate`). Their own answers, verdicts and score are always
included. Owner check no longer crashes when the student account is gone (`studentId` populated as null). Exam deleted → `examId`
null, key hidden.
**Frontend (`StudentSubmissionDetail.jsx`):** before the end date an info alert ("Correct answers will be shown after the exam ends
(date)…"), the student's chosen option is coloured by the server verdict (green right / red wrong) with no "Correct Answer" chip,
and the subjective "Expected Answer" box is hidden. Question numbers follow the student's own order (`questionIndex + 1`). After
the end date the page looks as before.
**Tested (API, :5055, 15/15):** real `GET /questions` + `POST /submit` on a 6-question bank with 3 per paper; student review → 3
questions in served order, no `isCorrect` / `correctAnswerText`, flags set, own answers + verdicts + score present; teacher → full
6-question bank with key; another student → 403; after `deadDate` → key included, still 3 questions; exam deleted → 200 with
`examId` null. Frontend build OK. Test data deleted.
**User test:** as a student submit a live exam → My Results → open it → blue note about answers after the end date, your choices
green/red, no "Correct Answer" labels; teacher Submission Detail unchanged; after the exam's end date the student page shows the
correct answers.

### 15d. Question copy per submission + question bank locked while live (#14, #33) — ✅ 2026-12-16
**Cause:** submissions stored only `questionId`; review pages looked the question up in the current bank, so a question deleted
later vanished from past results. `submitExam` rebuilds each paper from the bank (seeded shuffle + slice to `totalQuestions`), so
adding/deleting questions or changing the limit during the exam changed or broke papers being answered. #33: since step 4 teacher
grading already awarded the answer's stored `maxMarks` (= question marks); only **legacy** submissions (no `totalMarks`) used 1.
**Backend:**
- `ExamSubmission.answers[].snapshot` (new, optional): `{question, type, options[{_id (original), optionText, isCorrect}],
  correctAnswerText, marks}`, written by `submitExam` (`questionSnapshot`). Holds the answer key, so it is **never sent to
  students**: removed from the submit response, `my-submissions` and the teacher list (`select("-answers.snapshot")`), and from
  the answers of both views below.
- `studentSubmissionView`: questions from the copies in the student's order (fallback to the bank for older submissions); key
  still hidden until `deadDate` (15c).
- `teacherSubmissionView` (teacher `GET /submission/:id`, `GET /submission/:examId/:studentId`, grade response): current bank with
  answered questions as served, plus questions deleted since (from the copies, flag `removedFromBank: true`, listed after the bank).
  SubmissionDetail shows them with no UI change.
- `assertQuestionBankEditable`: **409** for add question, JSON/AI import, CSV import, delete one, clear all from `liveDate` until
  `deadDate + duration + 5 min` (same window as accepted submissions), message with the time it unlocks (UTC). `updateExam`:
  changing `totalQuestions` in that window → 409; other settings still save. Before `liveDate` and after the window: free.
- `gradeSubmissionAnswer`: legacy submissions take each question's marks from the bank (1 if the question is gone).
**Frontend:** no change (AddQuestionForm already shows the server message for every add/import/delete error).
**Not changed:** analytics still lists only questions in the current bank; no copies are added to old submissions (fallback).
**Tested (API, :5055, 34/34):** real questions + submit; every stored answer has an exact copy (text, type, option ids/text/key,
marks); no `snapshot` in submit / my-submissions / teacher list / review / grade responses; live: add, JSON, CSV, delete one, clear
→ 409 and bank unchanged; limit change → 409, rename with same limit → 200; after `deadDate` inside the submit window → 409; a
served question removed from the bank → student review still 3 questions in order, text from the copy, no key, same score;
teacher view = bank + deleted question with key; after the window delete → 200, add → 201, student page unchanged (key shown, new
question not added); not live yet → clear 200; grading a 3-mark question → +3; grading a question deleted from the bank → works;
legacy submission → question's marks, student page falls back to the bank. 15c test re-run 15/15 (one run failed only because that
check counts the student's own answer text; debug run confirmed no key in the response). Test data deleted.
**User test:** create an exam that is live now, add questions, take it as a student → as the teacher try to delete or add a
question → error "can't be added or deleted while the exam is live … after <time> UTC". After that time delete a question the
student had → the student's result page and the teacher's Submission Detail still show it.

### 15e. Optional "Questions per Student" (#13) — ✅ 2026-12-16
**Cause:** `totalQuestions` is the bank limit (step 5) **and** was the paper size; since the bank can't exceed it, every student got
every question (only the order differed). The form still labelled it "Questions per Student (Subset Limit)… randomly picks".
**Backend:** `Exam.questionsPerStudent` (Number, min 1, default `null` = all questions). `paperSize(exam, bank)` = min(bank,
`totalQuestions`, `questionsPerStudent`) used by `getQuestions`, `submitExam` (same seeded shuffle → random subset per student and
attempt) and `attachQuestionCounts` (`questionCount` for students). `createExam` / `updateExam`: empty/null → all; whole number ≥ 1
and ≤ `totalQuestions` else 400; omitted on update → kept. Changing it while live → 409 (same lock as the limit, 15d).
**Frontend:** `ExamForm`: one new input "Questions per Student (optional)"; the bank-limit field relabelled "Question Bank Size (max
questions)" (old label/helper text was wrong). Create/Edit: initial value + yup rule (optional, whole, ≥ 1, ≤ bank size).
AddQuestionForm texts: chip "Per student: N / all questions", warning when the bank has fewer questions than N, caption says either
"pick N random questions from these M" or "all M questions, shuffled"; the limit alert names "Question Bank Size". Student exam
lists / dashboard "Qs" show `questionCount` (teachers still see `totalQuestions`). No other layout change.
**Tested (API, :5055, 29/29):** create 3 → stored; empty / omitted → null; 11 (> 10), 0, 2.5, text, −1 → 400; bank of 8 + 3 per
student → list and detail `questionCount` 3, paper 3 of the 8 without key, submit graded on exactly those 3 (3/3, 100 %), second
attempt and another student get other subsets; live: change → 409, same value + rename → 200, omitted → kept; not live: 9 with bank
size 8 → 400, change to 5 → count 5, cleared → count 8; per student above bank → whole bank; old exam without the field → whole
bank. 15d test re-run 34/34. Frontend build OK. Test data (incl. "New Exam" notifications) deleted.
**User test:** Create Exam → Question Bank Size 10, Questions per Student 3 → add 8 questions (Add Questions shows "Per student: 3"
and "pick 3 random questions from these 8") → as two students take it → each gets 3 questions, usually different ones; the exam
card shows "3 Qs". Edit the exam and clear the field → students get all 8.

## P. Teacher read endpoints without exam-owner check (#34) — ✅ 2026-12-16
**Cause:** step 5 made the *modify* endpoints owner-only, but the teacher *read* endpoints only checked the role (`isTeacher` /
"teacher or admin"), so any teacher could open any exam's data by ID.
**Backend:** shared helper `backend/utils/examOwner.js` (`isExamOwner`, `assertExamOwner(exam, req, res, action)`; moved out of
`examController.js`, same rule: creator or admin). Now owner/admin only (404 unknown exam, 403 "Not authorized to view this exam"):
`GET /exam/submissions/:examId`, `/submission/:examId/:studentId`, `/analytics/:examId`, `/cheatingLogs/:examId`, teacher branch of
`/exam/questions/:examId` (whole bank with answer key) and of `GET /exam/:id` (full settings incl. `allowedUsers`; used by the edit
page). `GET /exam/submission/:id`: the submitting student, the exam's owner or an admin (403 otherwise; exam deleted → admin only);
`createdBy` is loaded for the check and removed from the student view. `GET /exam` (list): teachers still see every exam, but
`allowedUsers` only on their own. Modify paths unchanged (message still "…modify this exam"); grading kept its own owner check.
**Frontend:** `CheatingTable` (Exam Logs) lists only the teacher's own exams (admins: all), otherwise it auto-selected the first exam
in the list, which could be another teacher's → error. Dashboard / Add Questions already used own exams only. No layout change.
**Tested (API, :5055, 25/25):** two teachers A (owner) + B, one student, one exam with a submission and a log: A gets submissions,
latest submission, analytics, submission by id (with key), logs, questions (with key), detail (with `allowedUsers`) → 200; B → 403 on
all of them; unknown exam → 404; student own submission 200 without `createdBy`, student detail 200 without `allowedUsers`; list: A
sees `allowedUsers`, B sees the exam without it; B update / grade still 403. Frontend build OK. Test data deleted.
**User test:** log in as teacher 1 → Exam Logs / Results of your exam work as before. Log in as teacher 2 → Exam Logs lists only
teacher 2's exams; opening `/exam-submissions/<teacher 1's exam id>` shows no submissions (request answers 403).

## Q. Forgot password without OTP (#21) — ✅ 2026-12-17 (user decision, temporary)
**Cause:** the reset OTP was never delivered (`EMAIL_USER` / `EMAIL_PASS` missing) and the user couldn't find it in the console,
so nobody could reset a password. User asked for a simple reset without OTP for now.
**Backend:** new public `POST /api/users/reset-password-direct {identifier, newPassword}` (`resetPasswordDirect`): identifier =
email / mobile / university ID / teacher ID (same lookup as before, case-insensitive), password ≥ 6, 404 for an unknown account,
bcrypt hash, clears any pending reset OTP. `/forgot-password`, `/verify-otp`, `/reset-password` kept, unused.
**Frontend:** `ForgotPassword.js` is now 2 steps (Enter Email → New Password, same look; OTP step removed; email chip with
"Change" on step 2). Hook `useResetPasswordDirectMutation`. Support page answer updated.
**Security note:** anyone who knows an account's email can change its password. Re-enable OTP (or another check) before real use.
**Tested (API, :5055, 7/7):** register → missing fields 400, short password 400, unknown email 404, reset with upper-case email 200,
old password 401, new password logs in. Test user deleted.
**User test:** Login → "Forgot Password?" → enter your email → Continue → new password twice → Reset Password → log in with it.

### Q2. Reset changed the wrong account (shared mobile number) — ✅ 2026-12-22
**Cause:** `resetPasswordDirect` used `findOne` over email / mobile / university ID / teacher ID. Mobile numbers aren't unique
(the live DB has one number on two accounts), so a reset by mobile could set the **other** account's password: the user's own
login kept failing and the other account was locked out. Non-string / blank identifiers were also not rejected (404 instead of 400).
**Fix (`userController.js`):** identifier must be a non-empty string (400). With `@` → email only; otherwise mobile / university
ID / teacher ID, and if more than one account matches → 409 "…Please enter your email address instead." (nothing changed).
The OTP flow's `findUserByIdentifier` is unchanged (unused). No frontend change (the toast already shows the server message).
**Tested (API, 16/16, two temp users sharing a mobile, deleted afterwards):** reset by upper-case email, university ID and unique
mobile → 200 and login works, old password 401; shared mobile → 409 and both passwords unchanged; unknown 404; short 400;
object / blank identifier 400.

### Q3. Show / hide password (eye icon) — ✅ 2026-12-22 (user request)
Register and Forgot Password already had it. Added to Login (`AuthLogin.js`) and Account Settings (`AuthUpdate.jsx`: current,
new and confirm password) via a shared `src/components/forms/PasswordToggleAdornment.jsx` (tabler `IconEye` / `IconEyeOff`,
keeps focus in the field, aria-label). **Tested:** production build OK. **User test:** type a password → click the eye → it shows.

## R. Student assignment: 3 modes + searchable selection — ✅ 2026-12-22 (user request)
**Request:** in "Access & Security", choose all students incl. future registrations, all students registered now (no future
ones), or pick some students.
**Backend:** `Exam.studentAccess` (all | registered | custom, null on older exams). `resolveAssignment` is async and returns
`{ list, mode }`: `registered` → the server stores the user IDs of every student registered at save time (client list ignored;
none registered → 400); re-saving an exam that is already `registered` keeps its list (a switch from another mode takes a fresh
one). `custom` unchanged (≥ 1 entry, emails / university IDs / user IDs). Older clients without `studentAccess` behave as before.
Create/update store the mode; `updateExam` now resolves the assignment after the owner check.
**Frontend:** `ExamForm` dropdown has the 3rd option with an info note (count of registered students). Specific Students: search
box (name / email / university ID), "Select All (Shown)" / "Clear (Shown)", "x of y selected", scrollable chip list; a chip is
selected when its email, university ID or user ID is in the list (so a "registered" exam switched to custom shows its students
selected). `examAssignment.js`: `accessModeOf`, `assignmentPayload` (only custom sends a list).
**Tested (API 22/22, temp teacher + students, deleted; test notifications pulled again):** registered stores all current student IDs,
existing student sees it (list + detail), a student registered afterwards gets 403 and stays excluded after a re-save; custom by
upper-case university ID; all → late student sees; all → registered takes a fresh list; unknown mode / empty custom 400; student
update 403; legacy bodies → custom / all. Frontend build OK. **Not browser-clicked.**
**User test:** Create Exam → Access & Security → try each option; for Specific Students search, select, clear; save; edit the exam
→ the same option is shown.

## S. Third Eye phone camera blocked (QR link was plain HTTP) — ✅ 2026-12-22 (phone check pending; see S2)
**Problem:** the QR pointed at `http://<LAN-IP>:3000/mobile-cam/…` (`frontend/.env` HTTPS=false). Phones only allow the camera on
HTTPS, so scanning with Google Lens opened the page but the camera was always refused ("Your phone camera requires HTTPS").
**Fix:** `npm run dev` now also starts `scripts/phone-https.mjs`: an HTTPS reverse proxy on **:3443** → CRA :3000 (incl. WebSockets,
so PeerJS / API / heartbeat all pass), self-signed cert with the PC's LAN IPs (generated once with `selfsigned`, cached in
`node_modules/.cache/examora-phone-https`; `selfsigned` + `http-proxy` already come with webpack-dev-server, no new packages). The
backend gets `THIRD_EYE_HTTPS_PORT` and `/api/config/ip` returns `phoneHttpsPort`; TestPage builds the QR as
`https://<LAN-IP>:3443/mobile-cam/…` when the page itself is HTTP. The PC keeps using http://localhost:3000.
Optional trusted URL: if cloudflared is installed (`winget install --id Cloudflare.cloudflared`, done on this PC) `dev.mjs` starts a
Cloudflare quick tunnel; the backend reads its name from the metrics endpoint and offers it (`publicUrl`, wins over LAN HTTPS) **only
once its DNS resolves**. On 2026-12-22 Cloudflare quick tunnels returned error 1016 (name never published), so the LAN HTTPS path
is the one in use. `PUBLIC_APP_URL=https://…` in `backend/.env` overrides both. `THIRD_EYE_TUNNEL=off` / `THIRD_EYE_HTTPS_PORT=off`
disable them. The QR dialog's hint explains the one-time "not private" warning.
**Tested:** proxy against the running dev servers via https://192.168.1.7:3443: page 200, bundle 200, `/api/config/ip`, PeerJS id,
heartbeat route, PeerJS WebSocket 101; cert SAN has 192.168.1.7; firewall already allows node.exe inbound. Lint/syntax OK.
**Not yet tested on a real phone.**
**User test:** restart `npm run dev` (look for the `[phone-https]` line) → start a Third Eye exam on the PC → scan the QR with Google
Lens (same Wi-Fi) → "Your connection is not private" → Advanced → Proceed → Start Camera → allow → the PC shows the room video.

### S2. Still plain HTTP when the servers are started separately — ✅ 2026-12-22 (phone check pending)
**Problem (user screenshot):** the phone still opened `http://192.168.1.7:3000/mobile-cam/…` → "requires HTTPS". The user runs
`npm run dev` in `backend/` and `npm start` in `frontend/`, not the root `npm run dev`, so neither the :3443 proxy nor the tunnel
was started and `/api/config/ip` returned `phoneHttpsPort: null` → the QR fell back to HTTP.
**Fix:** proxy + tunnel start moved into `scripts/phone-access.mjs`. `dev.mjs` still starts them (and passes
`THIRD_EYE_ACCESS=external`); otherwise `backend/server.js` starts them itself in development (not when `NODE_ENV=production`).
`phoneHttpsPort` is reported only once the proxy is actually listening; the proxy retries a busy port 5× (nodemon restart race).
`MobileCamPage`: opened over plain HTTP on a LAN address → asks `/api/config/ip` and redirects to the tunnel / `https://<host>:3443`
with the same path and token, so an old HTTP QR or a stale exam tab still ends up on HTTPS.
**Tested:** after nodemon restarted the user's backend: :3443 listening, `/api/config/ip` → `phoneHttpsPort: 3443`; via
https://192.168.1.7:3443: mobile-cam page 200, bundle 200, heartbeat route reached (404 for a bogus token), PeerJS id 200. Headless
Edge: `http://192.168.1.7:3000/mobile-cam/…?t=…` → redirected to `https://192.168.1.7:3443/mobile-cam/…?t=…`, cert warning shown
(as on the phone); after accepting it: secure context, `getUserMedia` available, page renders. Firewall allows node.exe inbound.
The Cloudflare quick tunnel came up but its name didn't resolve (also not on 1.1.1.1), so it is skipped as designed.
**Not yet tested on a real phone.** → User confirmed on 2026-12-23: working on the phone.

## T. Third Eye: 5 minutes to position the phone — ✅ 2026-12-23 (user request)
**Problem:** right after the phone connected, detection started at once: the phone in the student's hand / a half-placed room camera
was flagged (cellPhone, people count) before the student could set it up.
**Decision (user):** extra time with the timer paused; only at the first connection (later reconnects work as before).
**Fix:** `TestPage`: after the first server verification a **Position your phone** dialog (opaque backdrop, same style as the QR
dialog) shows the live room preview, the room status and a 5:00 countdown. Timer, lockdown and all detections stay paused
(`examPaused`), questions hidden. Ends at 0:00 or on **I'm ready, start the exam** (also restores fullscreen). State
`{endsAt, done}` in sessionStorage `third_eye_setup_<examId>_<userId>`: a refresh continues the countdown, and once used there is
no second setup; removed on submit. If the phone drops during setup the QR dialog shows the remaining setup time.
Backend: `submissionClosesAt` adds `THIRD_EYE_SETUP_MS` (5 min) for `requiresThirdEye` exams → submit accepted until
`deadDate + duration + 10 min`; the question-bank live lock uses the same end (`updateExam` now selects `requiresThirdEye`).
**Tested:** headless Edge, two fake cameras (room clip with two people), 14/14: dialog after verify at 5:00; timer stays 30:00 for
20 s while the countdown runs; preview plays; room shows "2 people" but no event posted; refresh → countdown continues (4:40 →
4:31); auto-end at 0:00 → timer runs, detection posts events, stored done; refresh after → no second setup; "I'm ready" closes it
and the timer runs. API 7/7: normal exam 7 min past old limit → closed, 3 min → 201; Third Eye exam 7 min → window open (refused
only with THIRD_EYE_REQUIRED), 11 min → closed; bank lock 409 at 7 min ("10 min" in the message), editable at 11 min; normal exam
editable at 7 min. ESLint clean. Harnesses: session scratchpad `te_setup.mjs`, `te_window_api.mjs`.
**User test:** start a Third Eye exam → scan → the 5:00 screen appears with the room view → move the phone around (no warnings) →
wait or click "I'm ready" → timer starts and detection works.

## Extra issues found in the audit (proposed, need approval)
- ~~`updateExam`, `createQuestion`, imports: no exam-ownership check (any teacher can edit any exam).~~ **Fixed in step 5** (AI parse itself saves nothing; the import goes through bulk-import).
- ~~`GET /questions` sends `isCorrect`/`correctAnswerText` to students (answer-key leak).~~ **Fixed in step 4.**
- ~~Students can fetch questions outside the exam's live window (no server time check).~~ **Fixed in step 14a (2026-11-27):**
  `assertExamWindow` in `examController.js`. Students: `getQuestions` → 403 before `liveDate` ("not started yet. It opens at …")
  or after `deadDate` ("has ended"); `submitExam` → 403 before `liveDate`, accepted until `deadDate + duration + 5 min`
  (a student who starts just before the end keeps the full timer), then 403 "submission window … has closed". Teachers unaffected.
  **Tested (API, live backend, 10/10 pass):** future exam: student questions/submit 403, teacher 200; live exam: questions 200, submit 201;
  ended 1 min ago (30-min duration): questions 403, submit 201; ended 2 h ago: questions 403, submit 403, teacher 200. Test data deleted.
  **Known limit:** ~~opening `ExamDetails` outside the window by URL shows "0 questions"~~ fixed in step 9 (the count comes from the
  exam list's `questionCount`); the exam list already hides Start outside the window.
- Gemini (2026-11-27): key added by user and verified. Chatbot fell back from `gemini-2.5-flash-lite` (404 for this key) only on 503 →
  now also on 404; `/api/chat` tested 200.
- ~~`updateUserProfile` let a student change their own role to teacher.~~ **Fixed earlier; tested 2026-11-27 (API, live
  backend on :5055, 15/15 pass):** `updateUserProfile` never reads `role`; `protect` loads the role from the DB, so a
  JWT claiming `role: teacher` doesn't help either. Checked: student PUT `role: teacher` / `admin` / operator-shaped
  body → 200 but role stays student (response, new token, DB, fresh login); the exact payload Account Settings sends
  when "Teacher" is picked keeps the student's universityId and sets no teacherId; student → `GET /students` and
  `POST /exam` 403; forged token with role teacher → 403; teacher PUT `role: student` ignored (no demotion);
  legitimate name change still saved. Test users deleted.
  **UI follow-up — fixed 2026-11-27:** Account Settings still showed an editable Role selector (picking Teacher showed
  the Teacher ID field and "Profile updated successfully" while nothing changed). Now `AuthUpdate.jsx` renders the
  same selector `disabled` (read-only), and `UserAccount.jsx` no longer sends `role`; the ID field shown/sent follows
  the stored role.
- ~~`PUT /profile` with an email already used by another account → 500 with the raw Mongo `E11000 duplicate key …`
  text (leaked the collection/index and the other user's email).~~ **Fixed 2026-11-27:** `updateUserProfile` trims +
  lowercases the email, rejects a non-string / malformed email (400 "Please enter a valid email address") and an email
  used by another account (400 "This email is already used by another account"); a save that still hits the unique
  index (race) gets the same 400. `errorMiddleware` now turns any `code 11000` error into 400 "A record with these
  details already exists" with no stack (the stack repeats the raw text).
  **Tested (API, live backend on :5055, 24/24 incl. the 15 role checks):** taken email → 400 with no leak; taken email in
  other case / with spaces → 400; email unchanged after refusals; "not-an-email" → 400; `{ $ne: null }` → 400; own email
  in other case → 200; new free email → 200 stored lowercase; update without email keeps it; error handler unit check.
  Frontend build compiles. Test users deleted.
  **Still open:** changing the email needs no re-verification of the new address (separate item, not done).
  **User test:** Account Settings → Role shown greyed out; change email to another user's → error toast "This email is
  already used by another account"; change name only → saved.
- ~~Trust score calculated from client-supplied counts.~~ **Fixed in step 14c (2026-11-27):** computed at submit from
  the server's CheatingLog events of this attempt (`summarizeAttemptViolations`); `/cheatingLogs` is append-only.
  **User test:** take an exam, trigger e.g. 1 no-face + 1 phone → teacher Submissions shows trust 70%; retake with no
  violations → 100% (earlier events don't carry over); Exam Logs still lists all events of both attempts.
- ~~Leaderboard sums all attempts.~~ **Fixed in step 14b (2026-11-27):** only the best attempt per exam counts
  (highest score → percentage → earliest); `examsTaken` = distinct exams; average over best attempts. Tested on the real DB.
  **User test:** retake an exam with a lower/higher score → Leaderboard total uses only the better one; "Exams Taken" doesn't grow. Analytics by shuffled index and `getStudentSubmission` arbitrary attempt: **fixed in step 4.**
- "Report an Issue" saved only in localStorage (teacher never sees it).
- **`npm run dev` fixed (2026-11-27).** Cause: this machine's Node install has no `npm.cmd` in `C:\Program Files\nodejs\`
  (only `npm` + `npm.ps1`), so every `cmd.exe` child of `npm run` / `concurrently` failed with "'npm' is not recognized";
  the `concurrently.cmd` (root) and `cross-env.cmd` (frontend) shims were missing too. Fix: `dev` now runs
  `scripts/dev.mjs`, which uses the existing `concurrently` package's API to start nodemon and react-scripts with the
  current `node` and their JS entry points (no npm / shim needed; `HOST=0.0.0.0` as before; kill both on failure).
  nodemon now watches only `backend/` (frontend edits used to restart the API). Shims regenerated with
  `npm rebuild concurrently nodemon` (root) and `npm rebuild cross-env` (frontend), so `npm run build` works again too.
  Package versions unchanged. **Tested:** `npm run dev` → backend :5000 200, frontend :3000 200, `/api` proxy 200;
  touching a frontend file → no backend restart, touching a backend file → restart.
  **Recommended (user, needs admin):** repair Node.js (re-run the Node installer → Repair) to restore `npm.cmd`.
- **Teacher invite code removed (user request, 2026-11-27).** `registerUser` no longer checks `TEACHER_INVITE_CODE`;
  the field and its validation are gone from the sign-up form (`AuthRegister.js`, `Register.js`); `.env_example`
  entry removed. **Consequence: anyone can register as a teacher** (still needs a verified mobile OTP; role is still
  only `student`/`teacher`, never `admin`). **Tested (API, :5055, 6/6):** teacher without code → 201 + reaches
  `/students`; student unchanged; `role: admin` → 400; no verified mobile → 400. Test users deleted.
- **Registration OTP switched off (user request, 2026-11-27: "focus on other functionality first").** `registerUser`
  no longer requires a verified `MobileOtp`; it now validates the email format and password length (≥ 6) itself;
  users are stored with `isMobileVerified: false`. Sign-up form (`AuthRegister.js`): Send / Verify OTP controls and
  their state removed, the mobile number is a plain required field, Sign Up is always enabled. The
  `/send-mobile-otp` and `/verify-mobile-otp` endpoints, `otpDelivery.js` and `MobileOtp` are **kept (unused)** so
  verification can be switched back on. Forgot-password still uses an emailed OTP (needs `EMAIL_USER`/`EMAIL_PASS`;
  dev: code in the backend console) — not changed. Login was already DB-only (email lookup + bcrypt; `protect`
  reloads the user and role from the DB on every request).
  **Tested (API, :5055, 16/16):** teacher and student register without OTP/code → 201; stored lowercase email,
  bcrypt hash, `isMobileVerified false`; duplicate email / bad email / short password / `role: admin` / missing fields
  → 400; login correct → 200, any email case → 200, wrong password → 401, unknown email → 401; teacher → `/students`
  200, student → 403; token of a deleted user → 401 `USER_NOT_FOUND`. Test users deleted.
  **Consequence:** mobile numbers and emails are no longer proven to belong to the user.
  **User test:** Register → fill the form (no Send/Verify buttons) → Sign Up → logged in; log out → log in with the same
  email/password; wrong password → error.
