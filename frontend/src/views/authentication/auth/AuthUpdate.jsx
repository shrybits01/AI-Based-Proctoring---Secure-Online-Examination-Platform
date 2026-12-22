import React, { useState } from 'react';
import { Box, Typography, Button, Select, MenuItem } from '@mui/material';
import CustomTextField from '../../../components/forms/theme-elements/CustomTextField';
import PasswordToggleAdornment from '../../../components/forms/PasswordToggleAdornment';
import { Stack } from '@mui/system';

const AuthUpdate = ({ formik, title, subtitle, subtext }) => {
  const { values, errors, touched, handleBlur, handleChange, handleSubmit } = formik;
  const [show, setShow] = useState({ current: false, password: false, confirm: false });
  const toggle = (key) => () => setShow((s) => ({ ...s, [key]: !s[key] }));
  const eye = (key) => ({
    endAdornment: <PasswordToggleAdornment visible={show[key]} onToggle={toggle(key)} />,
  });
  return (
    <>
      {title ? (
        <Typography fontWeight="700" variant="h2" mb={1}>
          {title}
        </Typography>
      ) : null}

      {subtext}

      <Box component="form">
        <Stack mb={3}>

          {/* Name */}
          <Typography variant="subtitle1" fontWeight={600} component="label" htmlFor="name" mb="5px">
            Name
          </Typography>
          <CustomTextField
            id="name"
            name="name"
            placeholder="Enter Your Name"
            variant="outlined"
            value={values.name}
            onChange={handleChange}
            onBlur={handleBlur}
            error={touched.name && errors.name ? true : false}
            helperText={touched.name && errors.name ? errors.name : null}
            fullWidth
            required
          />

          {/* Email */}
          <Typography variant="subtitle1" fontWeight={600} component="label" htmlFor="email" mb="5px" mt="25px">
            Email Address
          </Typography>
          <CustomTextField
            id="email"
            name="email"
            variant="outlined"
            placeholder="Enter Your Email"
            value={values.email}
            onChange={handleChange}
            onBlur={handleBlur}
            error={touched.email && errors.email ? true : false}
            helperText={touched.email && errors.email ? errors.email : null}
            required
            fullWidth
          />

          {/* Password change */}
          <Typography variant="subtitle1" fontWeight={600} component="label" htmlFor="currentPassword" mb="5px" mt="25px">
            Current Password <Typography component="span" variant="caption" color="text.secondary">(required to change password)</Typography>
          </Typography>
          <CustomTextField
            id="currentPassword"
            name="currentPassword"
            type={show.current ? 'text' : 'password'}
            InputProps={eye('current')}
            variant="outlined"
            placeholder="Enter current password"
            value={values.currentPassword}
            onChange={handleChange}
            onBlur={handleBlur}
            error={touched.currentPassword && errors.currentPassword ? true : false}
            helperText={touched.currentPassword && errors.currentPassword ? errors.currentPassword : null}
            fullWidth
            autoComplete="current-password"
          />

          {/* New Password (optional) */}
          <Typography variant="subtitle1" fontWeight={600} component="label" htmlFor="password" mb="5px" mt="25px">
            New Password <Typography component="span" variant="caption" color="text.secondary">(leave blank to keep current)</Typography>
          </Typography>
          <CustomTextField
            id="password"
            name="password"
            type={show.password ? 'text' : 'password'}
            InputProps={eye('password')}
            variant="outlined"
            placeholder="Enter new password (optional)"
            value={values.password}
            onChange={handleChange}
            onBlur={handleBlur}
            error={touched.password && errors.password ? true : false}
            helperText={touched.password && errors.password ? errors.password : null}
            fullWidth
            autoComplete="new-password"
          />

          {/* Confirm Password (optional — only required if new password typed) */}
          {values.password ? (
            <>
              <Typography variant="subtitle1" fontWeight={600} component="label" htmlFor="confirm_password" mb="5px" mt="25px">
                Confirm New Password
              </Typography>
              <CustomTextField
                id="confirm_password"
                name="confirm_password"
                type={show.confirm ? 'text' : 'password'}
                InputProps={eye('confirm')}
                autoComplete="new-password"
                variant="outlined"
                placeholder="Re-enter new password"
                value={values.confirm_password}
                onChange={handleChange}
                onBlur={handleBlur}
                error={touched.confirm_password && errors.confirm_password ? true : false}
                helperText={touched.confirm_password && errors.confirm_password ? errors.confirm_password : null}
                fullWidth
                required
              />
            </>
          ) : null}

          {/* Role */}
          <Typography variant="subtitle1" fontWeight={600} component="label" htmlFor="role" mb="5px" mt="25px">
            Role
          </Typography>
          {/* Read-only: the role is set at registration and the server ignores changes. */}
          <Select
            id="role"
            name="role"
            disabled
            displayEmpty
            value={values.role}
            onChange={handleChange}
            onBlur={handleBlur}
            error={!!(touched.role && errors.role)}
          >
            <MenuItem value="student">Student</MenuItem>
            <MenuItem value="teacher">Teacher</MenuItem>
          </Select>

          {/* Student UID */}
          {values.role === 'student' && (
            <>
              <Typography variant="subtitle1" fontWeight={600} component="label" htmlFor="universityId" mb="5px" mt="25px">
                Student UID
              </Typography>
              <CustomTextField
                id="universityId"
                name="universityId"
                placeholder="Enter Your Student UID"
                variant="outlined"
                value={values.universityId || ''}
                onChange={handleChange}
                onBlur={handleBlur}
                error={touched.universityId && errors.universityId ? true : false}
                helperText={touched.universityId && errors.universityId ? errors.universityId : null}
                fullWidth
                required
              />
            </>
          )}

          {/* Teacher ID */}
          {values.role === 'teacher' && (
            <>
              <Typography variant="subtitle1" fontWeight={600} component="label" htmlFor="teacherId" mb="5px" mt="25px">
                Teacher ID
              </Typography>
              <CustomTextField
                id="teacherId"
                name="teacherId"
                placeholder="Enter Your Teacher ID"
                variant="outlined"
                value={values.teacherId || ''}
                onChange={handleChange}
                onBlur={handleBlur}
                error={touched.teacherId && errors.teacherId ? true : false}
                helperText={touched.teacherId && errors.teacherId ? errors.teacherId : null}
                fullWidth
                required
              />
            </>
          )}

        </Stack>

        <Button
          color="primary"
          variant="contained"
          size="large"
          fullWidth
          onClick={handleSubmit}
        >
          Update Profile
        </Button>
      </Box>
      {subtitle}
    </>
  );
};
export default AuthUpdate;
