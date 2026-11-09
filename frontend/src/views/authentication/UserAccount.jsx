import React from 'react';
import { Grid, Box, Card, Typography } from '@mui/material';
import PageContainer from 'src/components/container/PageContainer';
import { useFormik } from 'formik';
import * as yup from 'yup';

import { useDispatch, useSelector } from 'react-redux';
import { toast } from 'react-toastify';
import { useUpdateUserMutation } from '../../slices/usersApiSlice';
import { setCredentials } from '../../slices/authSlice';
import AuthUpdate from './auth/AuthUpdate';

// Password is OPTIONAL on update — only validate if user types something
const userValidationSchema = yup.object({
  name: yup.string().min(2).max(25).required('Please enter your name'),
  email: yup.string('Enter your email').email('Enter a valid email').required('Email is required'),
  // password is optional — blank = keep existing
  password: yup
    .string('Enter your new password')
    .test('min-if-filled', 'Password must be at least 6 characters', (val) => !val || val.length >= 6),
  confirm_password: yup
    .string()
    .test('passwords-match', 'Passwords must match', function (val) {
      const { password } = this.parent;
      if (!password) return true;   // no new password → skip confirm
      return val === password;
    }),
  role: yup.string().oneOf(['student', 'teacher'], 'Invalid role').required('Role is required'),
  universityId: yup.string().when('role', {
    is: 'student',
    then: () => yup.string().required('Student ID is required for a student profile'),
  }),
  teacherId: yup.string().when('role', {
    is: 'teacher',
    then: () => yup.string().required('Teacher ID is required for a teacher profile'),
  }),
});

const UserAccount = () => {
  const { userInfo } = useSelector((state) => state.auth);

  const initialUserValues = {
    name: userInfo?.name || '',
    email: userInfo?.email || '',
    password: '',           // always blank — user must type a new password to change it
    confirm_password: '',
    role: userInfo?.role || 'student',
    universityId: userInfo?.universityId || '',
    teacherId: userInfo?.teacherId || '',
  };

  const formik = useFormik({
    initialValues: initialUserValues,
    validationSchema: userValidationSchema,
    onSubmit: (values) => {
      handleSubmit(values);
    },
  });

  const dispatch = useDispatch();
  const [updateProfile] = useUpdateUserMutation();

  const handleSubmit = async ({ name, email, password, confirm_password, role, universityId, teacherId }) => {
    // Only include password in payload if the user actually typed one
    if (password && password !== confirm_password) {
      toast.error('Passwords do not match');
      return;
    }

    try {
      const payload = {
        _id: userInfo._id,
        name,
        email,
        role,
        universityId: role === 'student' ? universityId : null,
        teacherId: role === 'teacher' ? teacherId : null,
      };

      // Only attach password if the user typed a new one
      if (password) {
        payload.password = password;
      }

      const res = await updateProfile(payload).unwrap();
      dispatch(setCredentials(res));
      toast.success('Profile updated successfully');
      formik.resetForm({
        values: {
          ...formik.values,
          password: '',
          confirm_password: '',
        },
      });
    } catch (err) {
      toast.error(err?.data?.message || err.error);
    }
  };

  return (
    <PageContainer title="Account Settings" description="Update your account information">
      <Box
        sx={{
          position: 'relative',
          '&:before': {
            content: '""',
            background: 'radial-gradient(#d2f1df, #d3e1fa, #f4d5ba)',
            backgroundSize: '400% 400%',
            animation: 'gradient 15s ease infinite',
            position: 'absolute',
            height: '100%',
            width: '100%',
            opacity: '0.3',
          },
        }}
      >
        <Grid container spacing={0} justifyContent="center" sx={{ height: '100vh' }}>
          <Grid
            item
            xs={12}
            sm={12}
            lg={12}
            xl={6}
            display="flex"
            justifyContent="center"
            alignItems="center"
          >
            <Card elevation={9} sx={{ p: 4, zIndex: 1, width: '100%', maxWidth: '500px' }}>
              <AuthUpdate
                formik={formik}
                onSubmit={handleSubmit}
                title={
                  <Typography variant="h3" textAlign="center" color="textPrimary" mb={1}>
                    Update Account Info
                  </Typography>
                }
              />
            </Card>
          </Grid>
        </Grid>
      </Box>
    </PageContainer>
  );
};
export default UserAccount;
