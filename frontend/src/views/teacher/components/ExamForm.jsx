import { useGetAllStudentsQuery } from '../../../slices/usersApiSlice.js';
import { Alert, Chip } from '@mui/material';
import React, { useState } from 'react';
import {
  Box,
  Typography,
  Button,
  TextField,
  Switch,
  Stack,
  MenuItem,
  Grid,
} from '@mui/material';
import PhonelinkRoundedIcon from '@mui/icons-material/PhonelinkRounded';

const CreateExam = ({ formik, title, subtitle, subtext }) => {
  const { values, errors, touched, handleBlur, handleChange, handleSubmit } = formik;

  const { data: registeredStudents = [], isLoading: studentsLoading } = useGetAllStudentsQuery();
  const [studentSearch, setStudentSearch] = useState('');

  // The selection is kept as the comma-separated "allowedUsers" text (emails, university IDs or user IDs),
  // so typed entries and clicked students stay in one list.
  const selectedEntries = (values.allowedUsers || '').split(/[,;\n]/).map((s) => s.trim()).filter(Boolean);
  const selectedKeys = new Set(selectedEntries.map((s) => s.toLowerCase()));
  const studentKeys = (st) => [st.email, st.universityId, st._id].filter(Boolean).map((v) => String(v).toLowerCase());
  const isStudentSelected = (st) => studentKeys(st).some((k) => selectedKeys.has(k));

  const query = studentSearch.trim().toLowerCase();
  const filteredStudents = query
    ? registeredStudents.filter((st) =>
        [st.name, st.email, st.universityId].some((v) => v && String(v).toLowerCase().includes(query)))
    : registeredStudents;
  const selectedRegisteredCount = registeredStudents.filter(isStudentSelected).length;

  const setSelection = (entries) => {
    formik.setFieldValue('allowedUsers', entries.join(', '));
    formik.setFieldTouched('allowedUsers', true, false);
  };
  // Removes every entry that refers to one of these students (email, university ID or user ID).
  const withoutStudents = (students) => {
    const keys = new Set(students.flatMap(studentKeys));
    return selectedEntries.filter((e) => !keys.has(e.toLowerCase()));
  };

  const handleStudentAccessChange = (event) => {
    formik.setFieldValue('studentAccess', event.target.value);
  };

  const handleToggleStudent = (st) => {
    if (isStudentSelected(st)) setSelection(withoutStudents([st]));
    else setSelection([...selectedEntries, st.email]);
  };

  const handleSelectShown = () => {
    const toAdd = filteredStudents.filter((st) => !isStudentSelected(st) && st.email).map((st) => st.email);
    setSelection([...selectedEntries, ...toAdd]);
  };

  const handleClearShown = () => setSelection(withoutStudents(filteredStudents));

  return (
    <>
      {title ? (
        <Typography fontWeight="700" variant="h2" mb={3}>
          {title}
        </Typography>
      ) : null}

      {subtext}

      <Box component="form">
        <Grid container spacing={3}>
          
          {/* Section 1: Basic Details */}
          <Grid item xs={12}>
            <Typography variant="h6" fontWeight="600" color="primary">
              1. Basic Details
            </Typography>
          </Grid>

          <Grid item xs={12} sm={6}>
            <TextField
              id="examName"
              name="examName"
              label="Exam Name"
              variant="outlined"
              value={values.examName}
              onChange={handleChange}
              onBlur={handleBlur}
              error={touched.examName && errors.examName ? true : false}
              helperText={touched.examName && errors.examName ? errors.examName : null}
              fullWidth
              required
            />
          </Grid>

          <Grid item xs={12} sm={6}>
            <TextField
              id="examType"
              name="examType"
              select
              SelectProps={{ native: true }}
              label="Exam Type"
              value={values.examType || 'objective'}
              onChange={handleChange}
              onBlur={handleBlur}
              error={touched.examType && errors.examType ? true : false}
              helperText={touched.examType && errors.examType ? errors.examType : null}
              fullWidth
              required
            >
              <option value="objective">Objective (Multiple Choice)</option>
              <option value="subjective">Subjective (Text Answer)</option>
              <option value="both">Both</option>
            </TextField>
          </Grid>

          <Grid item xs={12}>
            <TextField
              id="description"
              name="description"
              label="Exam Instructions / Description (Optional)"
              variant="outlined"
              value={values.description}
              onChange={handleChange}
              onBlur={handleBlur}
              error={touched.description && errors.description ? true : false}
              helperText={touched.description && errors.description ? errors.description : null}
              fullWidth
              multiline
              rows={3}
            />
          </Grid>

          {/* Section 2: Configuration */}
          <Grid item xs={12}>
            <Typography variant="h6" fontWeight="600" color="primary" mt={2}>
              2. Configuration
            </Typography>
          </Grid>

          <Grid item xs={12} sm={4}>
            <TextField
              id="totalQuestions"
              name="totalQuestions"
              label="Question Bank Size (max questions)"
              type="number"
              variant="outlined"
              value={values.totalQuestions}
              onChange={handleChange}
              onBlur={handleBlur}
              error={touched.totalQuestions && errors.totalQuestions ? true : false}
              helperText={touched.totalQuestions && errors.totalQuestions ? errors.totalQuestions : "Most questions you can add to this exam."}
              fullWidth
              required
            />
          </Grid>

          <Grid item xs={12} sm={4}>
            <TextField
              id="questionsPerStudent"
              name="questionsPerStudent"
              label="Questions per Student (optional)"
              type="number"
              variant="outlined"
              value={values.questionsPerStudent ?? ''}
              onChange={handleChange}
              onBlur={handleBlur}
              error={touched.questionsPerStudent && errors.questionsPerStudent ? true : false}
              helperText={touched.questionsPerStudent && errors.questionsPerStudent
                ? errors.questionsPerStudent
                : 'Each attempt gets this many random questions from the bank. Empty = all questions.'}
              inputProps={{ min: 1, step: 1 }}
              fullWidth
            />
          </Grid>

          <Grid item xs={12} sm={4}>
            <TextField
              id="duration"
              name="duration"
              label="Duration (minutes)"
              type="number"
              variant="outlined"
              value={values.duration}
              onChange={handleChange}
              onBlur={handleBlur}
              error={touched.duration && errors.duration ? true : false}
              helperText={touched.duration && errors.duration ? errors.duration : null}
              fullWidth
              required
            />
          </Grid>

          <Grid item xs={12} sm={4}>
            <TextField
              id="allowedAttempts"
              name="allowedAttempts"
              label="Allowed Attempts per Student"
              type="number"
              variant="outlined"
              value={values.allowedAttempts}
              onChange={handleChange}
              onBlur={handleBlur}
              error={touched.allowedAttempts && errors.allowedAttempts ? true : false}
              helperText={touched.allowedAttempts && errors.allowedAttempts ? errors.allowedAttempts : null}
              fullWidth
              required
              inputProps={{ min: 0, step: 1 }}
            />
          </Grid>
          <Grid item xs={12} sm={4}>
            <TextField
              id="violationLimit"
              name="violationLimit"
              label="Violations before auto-submit"
              type="number"
              variant="outlined"
              value={values.violationLimit}
              onChange={handleChange}
              onBlur={handleBlur}
              error={touched.violationLimit && Boolean(errors.violationLimit)}
              helperText={touched.violationLimit && errors.violationLimit
                ? errors.violationLimit
                : 'Any proctoring or lockdown violation counts (1–20).'}
              inputProps={{ min: 1, max: 20, step: 1 }}
              fullWidth
              required
            />
          </Grid>

          {/* Section 3: Scheduling */}
          <Grid item xs={12}>
            <Typography variant="h6" fontWeight="600" color="primary" mt={2}>
              3. Scheduling
            </Typography>
          </Grid>

          <Grid item xs={12} sm={6}>
            <TextField
              id="liveDate"
              name="liveDate"
              label="Live Date and Time"
              type="datetime-local"
              variant="outlined"
              value={values.liveDate}
              onChange={handleChange}
              onBlur={handleBlur}
              error={touched.liveDate && errors.liveDate ? true : false}
              helperText={touched.liveDate && errors.liveDate ? errors.liveDate : null}
              fullWidth
              required
              InputLabelProps={{ shrink: true }}
            />
          </Grid>

          <Grid item xs={12} sm={6}>
            <TextField
              id="deadDate"
              name="deadDate"
              label="Dead Date and Time"
              type="datetime-local"
              variant="outlined"
              value={values.deadDate}
              onChange={handleChange}
              onBlur={handleBlur}
              error={touched.deadDate && errors.deadDate ? true : false}
              helperText={touched.deadDate && errors.deadDate ? errors.deadDate : null}
              fullWidth
              required
              InputLabelProps={{ shrink: true }}
            />
          </Grid>

          {/* Section 4: Access & Security */}
          <Grid item xs={12}>
            <Typography variant="h6" fontWeight="600" color="primary" mt={2}>
              4. Access & Security
            </Typography>
          </Grid>

          <Grid item xs={12}>
            <TextField
              id="studentAccess"
              name="studentAccess"
              select
              label="Student Assignment"
              value={values.studentAccess || 'all'}
              onChange={handleStudentAccessChange}
              onBlur={handleBlur}
              error={touched.studentAccess && errors.studentAccess ? true : false}
              helperText="Choose who can see and take this exam."
              fullWidth
              sx={{ '& .MuiSelect-select': { cursor: 'pointer' } }}
            >
              <MenuItem value="all">👥 All Students (including future registrations)</MenuItem>
              <MenuItem value="registered">🗂️ All Currently Registered Students (no future registrations)</MenuItem>
              <MenuItem value="custom">🎯 Specific Students (Custom selection)</MenuItem>
            </TextField>
          </Grid>

          <Grid item xs={12}>
            {values.studentAccess === 'all' || !values.studentAccess ? (
              <Alert severity="success" sx={{ borderRadius: '12px', fontWeight: 600 }}>
                👥 <strong>All Students Mode:</strong> This exam will be available to all students, including students who register later. No manual entry is required.
              </Alert>
            ) : values.studentAccess === 'registered' ? (
              <Alert severity="info" sx={{ borderRadius: '12px', fontWeight: 600 }}>
                🗂️ <strong>Currently Registered Students:</strong>{' '}
                {studentsLoading ? 'loading…' : `${registeredStudents.length} student(s) registered right now`} will get
                this exam when you save. Students who register later will not. To add or remove individual students,
                choose Specific Students.
              </Alert>
            ) : (
              <Box sx={{ p: 2.5, bgcolor: '#fbfbfb', border: '1px solid #e2e8f0', borderRadius: '14px' }}>
                <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" alignItems={{ xs: 'stretch', sm: 'center' }} spacing={1} mb={1.5}>
                  <Typography variant="subtitle2" fontWeight={700} color="text.primary">
                    Registered Students: {selectedRegisteredCount} of {registeredStudents.length} selected
                  </Typography>
                  {registeredStudents.length > 0 && (
                    <Stack direction="row" spacing={1}>
                      <Button
                        size="small"
                        variant="outlined"
                        onClick={handleSelectShown}
                        disabled={filteredStudents.length === 0}
                        sx={{ textTransform: 'none', fontWeight: 700, borderRadius: '8px' }}
                      >
                        {query ? 'Select All Shown' : 'Select All'}
                      </Button>
                      <Button
                        size="small"
                        variant="text"
                        color="inherit"
                        onClick={handleClearShown}
                        disabled={filteredStudents.length === 0}
                        sx={{ textTransform: 'none', fontWeight: 700, borderRadius: '8px' }}
                      >
                        {query ? 'Clear Shown' : 'Clear All'}
                      </Button>
                    </Stack>
                  )}
                </Stack>
                {registeredStudents.length > 0 && (
                  <TextField
                    size="small"
                    fullWidth
                    placeholder="Search students by name, email or university ID"
                    value={studentSearch}
                    onChange={(e) => setStudentSearch(e.target.value)}
                    onKeyDown={(e) => { if (e.key === 'Enter') e.preventDefault(); }}
                    sx={{ mb: 1.5, bgcolor: '#fff', '& .MuiInputBase-input': { cursor: 'text' } }}
                  />
                )}
                {studentsLoading && (
                  <Typography variant="body2" color="text.secondary" mb={2}>Loading students…</Typography>
                )}
                {!studentsLoading && registeredStudents.length === 0 && (
                  <Typography variant="body2" color="text.secondary" mb={2}>
                    No students are registered yet. Type their emails or university IDs below.
                  </Typography>
                )}
                {registeredStudents.length > 0 && (
                  <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap sx={{ mb: 2, maxHeight: 220, overflowY: 'auto' }}>
                    {filteredStudents.length === 0 && (
                      <Typography variant="body2" color="text.secondary">No student matches "{studentSearch}".</Typography>
                    )}
                    {filteredStudents.map((st) => {
                      const isSelected = isStudentSelected(st);
                      return (
                        <Chip
                          key={st._id}
                          label={`${st.name} (${st.email}${st.universityId ? ` · ${st.universityId}` : ''})`}
                          color={isSelected ? "primary" : "default"}
                          variant={isSelected ? "filled" : "outlined"}
                          onClick={() => handleToggleStudent(st)}
                          sx={{
                            cursor: 'pointer',
                            fontWeight: isSelected ? 700 : 500,
                            borderRadius: '8px',
                          }}
                        />
                      );
                    })}
                  </Stack>
                )}
                <TextField
                  id="allowedUsers"
                  name="allowedUsers"
                  label="Selected Student Emails / IDs"
                  placeholder="Enter emails or student IDs, separated by commas"
                  variant="outlined"
                  value={values.allowedUsers || ''}
                  onChange={handleChange}
                  onBlur={handleBlur}
                  error={touched.allowedUsers && errors.allowedUsers ? true : false}
                  helperText={
                    touched.allowedUsers && errors.allowedUsers
                      ? errors.allowedUsers
                      : 'Choose registered students above or enter specific student emails or IDs, separated by commas. New registrations are included automatically only in All Students mode.'
                  }
                  fullWidth
                  multiline
                  rows={2}
                  sx={{
                    bgcolor: '#fff',
                    borderRadius: '8px',
                    '& .MuiInputBase-input': { cursor: 'text' },
                  }}
                />
              </Box>
            )}
          </Grid>

          <Grid item xs={12} sm={6}>
            {/* Third Eye Toggle */}
            <Box
              sx={{
                p: 2, height: '100%',
                borderRadius: '12px',
                border: values.requiresThirdEye
                  ? '1.5px solid rgba(108,99,255,0.4)'
                  : '1.5px solid rgba(0,0,0,0.12)',
                background: values.requiresThirdEye
                  ? 'linear-gradient(135deg,rgba(108,99,255,0.06),rgba(0,212,170,0.04))'
                  : 'transparent',
                transition: 'all 0.3s ease',
              }}
            >
              <Stack direction="row" justifyContent="space-between" alignItems="center" height="100%">
                <Stack direction="row" alignItems="center" spacing={1.5}>
                  <PhonelinkRoundedIcon
                    sx={{ color: values.requiresThirdEye ? '#6C63FF' : 'text.secondary', fontSize: 22, transition: 'color 0.3s' }}
                  />
                  <Box>
                    <Typography variant="body2" fontWeight={700} color={values.requiresThirdEye ? 'primary' : 'text.primary'}>
                      Require Third Eye
                    </Typography>
                    <Typography variant="caption" color="text.secondary">
                      Students scan a QR to stream room camera
                    </Typography>
                  </Box>
                </Stack>
                <Switch
                  name="requiresThirdEye"
                  checked={!!values.requiresThirdEye}
                  onChange={(e) => formik.setFieldValue('requiresThirdEye', e.target.checked)}
                  color="primary"
                />
              </Stack>
            </Box>
          </Grid>

          <Grid item xs={12} sm={6}>
            {/* Negative Marking Toggle */}
            <Box
              sx={{
                p: 2, height: '100%',
                borderRadius: '12px',
                border: values.allowNegativeMarking
                  ? '1.5px solid rgba(255,107,107,0.4)'
                  : '1.5px solid rgba(0,0,0,0.12)',
                background: values.allowNegativeMarking
                  ? 'linear-gradient(135deg,rgba(255,107,107,0.06),rgba(238,82,83,0.04))'
                  : 'transparent',
                transition: 'all 0.3s ease',
              }}
            >
              <Stack direction="row" justifyContent="space-between" alignItems="center">
                <Box>
                  <Typography variant="body2" fontWeight={700} color={values.allowNegativeMarking ? 'error' : 'text.primary'}>
                    Enable Negative Marking
                  </Typography>
                  <Typography variant="caption" color="text.secondary">
                    Deduct penalty for incorrect
                  </Typography>
                </Box>
                <Switch
                  name="allowNegativeMarking"
                  checked={!!values.allowNegativeMarking}
                  onChange={(e) => formik.setFieldValue('allowNegativeMarking', e.target.checked)}
                  color="error"
                />
              </Stack>

              {values.allowNegativeMarking && (
                <TextField
                  id="negativeMarks"
                  name="negativeMarks"
                  label="Penalty Marks"
                  type="number"
                  variant="outlined"
                  size="small"
                  value={values.negativeMarks}
                  onChange={handleChange}
                  onBlur={handleBlur}
                  error={touched.negativeMarks && errors.negativeMarks ? true : false}
                  helperText={touched.negativeMarks && errors.negativeMarks ? errors.negativeMarks : "e.g., 0.25, 1"}
                  inputProps={{ step: "any", min: "0" }}
                  sx={{ mt: 2, bgcolor: 'background.paper', borderRadius: '8px' }}
                  fullWidth
                />
              )}
            </Box>
          </Grid>

          <Grid item xs={12} mt={2}>
            <Button color="primary" variant="contained" size="large" fullWidth onClick={handleSubmit} sx={{ py: 1.5, fontSize: '1.1rem', fontWeight: 600 }}>
              Create Exam
            </Button>
          </Grid>

        </Grid>
      </Box>

      {subtitle}
    </>
  );
};

export default CreateExam;
