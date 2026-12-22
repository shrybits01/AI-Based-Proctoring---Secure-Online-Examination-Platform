import { toast } from 'react-toastify';

// An exam is assigned to all students when its list is empty (or holds the legacy "all" marker).
export const isAllStudents = (allowedUsers) => {
  const list = (allowedUsers || []).map((v) => String(v).trim().toLowerCase()).filter(Boolean);
  return list.length === 0 || list.some((v) => v === 'all' || v === '*');
};

// Form mode for an existing exam: 'all' | 'registered' | 'custom'. Older exams have no stored mode.
export const accessModeOf = (exam) => {
  if (isAllStudents(exam?.allowedUsers)) return 'all';
  return exam?.studentAccess === 'registered' ? 'registered' : 'custom';
};

// Only "Specific Students" sends a list; the server builds the list for the other modes.
export const assignmentPayload = (values) => ({
  studentAccess: values.studentAccess || 'all',
  allowedUsers: values.studentAccess === 'custom' ? values.allowedUsers : '',
});

// After create/update: warn about entries that match no registered student (typo or not registered yet).
// They are still saved, so a student who registers later with that email / university ID gets access.
export const warnUnmatchedAssignees = (res) => {
  const unmatched = res?.unmatchedAssignees || [];
  if (unmatched.length === 0) return;
  const shown = unmatched.slice(0, 5).join(', ');
  const more = unmatched.length > 5 ? ` and ${unmatched.length - 5} more` : '';
  toast.warn(
    `No registered student matches: ${shown}${more}. They will get access only if they register with that email or university ID.`,
    { autoClose: 10000 },
  );
};
