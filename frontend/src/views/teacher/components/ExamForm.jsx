import { useGetAllStudentsQuery } from '../../../slices/usersApiSlice.js';
import { Alert, Chip } from '@mui/material';
import React from 'react';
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

  const { data: registeredStudents = [] } = useGetAllStudentsQuery();

  const handleStudentAccessChange = (event) => {
    const value = event.target.value;
    formik.setFieldValue('studentAccess', value);
    if (value === 'all') {
      formik.setFieldValue('allowedUsers', '');
    }
  };

  const handleToggleStudent = (studentEmail) => {
    const currentList = (values.allowedUsers || '')
      .split(',')
      .map(s => s.trim())
      .filter(Boolean);
    const index = currentList.indexOf(studentEmail);
    if (index >= 0) {
      currentList.splice(index, 1);
    } else {
      currentList.push(studentEmail);
    }
    formik.setFieldValue('allowedUsers', currentList.join(', '));
  };

  const handleSelectAllRegistered = () => {
    const allEmails = registeredStudents.map(s => s.email).filter(Boolean);
    formik.setFieldValue('allowedUsers', allEmails.join(', '));
  };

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
              label="Exam Type"
              value={values.examType}
              onChange={handleChange}
              onBlur={handleBlur}
              error={touched.examType && errors.examType ? true : false}
              helperText={touched.examType && errors.examType ? errors.examType : null}
              fullWidth
              required
            >
              <MenuItem value="objective">Objective (Multiple Choice)</MenuItem>
              <MenuItem value="subjective">Subjective (Text Answer)</MenuItem>
              <MenuItem value="both">Both</MenuItem>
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
              label="Questions per Student (Subset Limit)"
              type="number"
              variant="outlined"
              value={values.totalQuestions}
              onChange={handleChange}
              onBlur={handleBlur}
              error={touched.totalQuestions && errors.totalQuestions ? true : false}
              helperText={touched.totalQuestions && errors.totalQuestions ? errors.totalQuestions : "Randomly picks this many questions from your bank for every attempt."}
              fullWidth
              required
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
              helperText="Choose whether to assign this exam to all students at once or to specific selected students."
              fullWidth
              sx={{ '& .MuiSelect-select': { cursor: 'pointer' } }}
            >
              <MenuItem value="all">👥 All Students (Assign to everyone)</MenuItem>
              <MenuItem value="custom">🎯 Specific Students (Custom selection)</MenuItem>
            </TextField>
          </Grid>

          <Grid item xs={12}>
            {values.studentAccess === 'all' ? (
              <Alert severity="success" sx={{ borderRadius: '12px', fontWeight: 600 }}>
                👥 <strong>All Students Mode:</strong> This exam will be automatically assigned to all {registeredStudents.length > 0 ? `${registeredStudents.length} ` : ''}registered students. No manual email entry required.
              </Alert>
            ) : (
              <Box sx={{ p: 2.5, bgcolor: '#fbfbfb', border: '1px solid #e2e8f0', borderRadius: '14px' }}>
                <Stack direction="row" justifyContent="space-between" alignItems="center" mb={1.5}>
                  <Typography variant="subtitle2" fontWeight={700} color="text.primary">
                    Quick-Select Registered Students ({registeredStudents.length} found):
                  </Typography>
                  {registeredStudents.length > 0 && (
                    <Button 
                      size="small" 
                      variant="outlined" 
                      onClick={handleSelectAllRegistered}
                      sx={{ textTransform: 'none', fontWeight: 700, borderRadius: '8px' }}
                    >
                      Select All Students
                    </Button>
                  )}
                </Stack>
                {registeredStudents.length > 0 && (
                  <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap sx={{ mb: 2 }}>
                    {registeredStudents.map((st) => {
                      const isSelected = (values.allowedUsers || '').toLowerCase().includes(st.email.toLowerCase());
                      return (
                        <Chip
                          key={st._id}
                          label={`${st.name} (${st.email})`}
                          color={isSelected ? "primary" : "default"}
                          variant={isSelected ? "filled" : "outlined"}
                          onClick={() => handleToggleStudent(st.email)}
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
                  placeholder="e.g. student1@gmail.com, student2@gmail.com"
                  variant="outlined"
                  value={values.allowedUsers || ''}
                  onChange={handleChange}
                  onBlur={handleBlur}
                  error={touched.allowedUsers && errors.allowedUsers ? true : false}
                  helperText="Selected students list. You can click chips above or type comma-separated emails."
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
