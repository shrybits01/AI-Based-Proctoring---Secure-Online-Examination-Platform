// Exam ownership: only the exam's creator (or an admin) may change an exam or read its
// questions with answers, submissions, analytics and proctoring logs.

const idStr = (value) => (value === null || value === undefined ? "" : String(value));

export const isExamOwner = (exam, user) =>
  !!exam &&
  (user?.role === "admin" || idStr(exam.createdBy?._id || exam.createdBy) === idStr(user?._id || user?.id));

// 403 unless req.user owns the exam. `action` only changes the message ("modify" / "view").
export function assertExamOwner(exam, req, res, action = "modify") {
  if (!isExamOwner(exam, req.user)) {
    res.status(403);
    throw new Error(`Not authorized to ${action} this exam`);
  }
}
