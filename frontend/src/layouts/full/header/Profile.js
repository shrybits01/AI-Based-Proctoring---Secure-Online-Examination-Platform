import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Avatar,
  Box,
  Menu,
  Button,
  IconButton,
  MenuItem,
  ListItemIcon,
  ListItemText,
} from '@mui/material';

import { IconBook, IconChartBar, IconCirclePlus, IconSettings, IconUser } from '@tabler/icons-react';

import { getProfilePicSrc } from 'src/utils/profilePicture';

import { useSelector, useDispatch } from 'react-redux';
import { useNavigate } from 'react-router-dom';

import { logout } from './../../../slices/authSlice';
import { useLogoutMutation } from './../../../slices/usersApiSlice';

const Profile = () => {
  const [anchorEl2, setAnchorEl2] = useState(null);
  const handleClick2 = (event) => {
    setAnchorEl2(event.currentTarget);
  };
  const handleClose2 = () => {
    setAnchorEl2(null);
  };

  const dispatch = useDispatch();
  const navigate = useNavigate();
  const { userInfo } = useSelector((state) => state.auth);

  const [logoutApiCall] = useLogoutMutation();

  // Always end the local session, even if the logout request fails (it used to do nothing then).
  const logoutHandler = async () => {
    handleClose2();
    try {
      await logoutApiCall().unwrap();
    } catch (err) { /* ignore: the local session is cleared anyway */ }
    dispatch(logout());
    navigate('/auth/login');
  };
  return (
    <Box>
      <IconButton
        size="large"
        aria-label="show 11 new notifications"
        color="inherit"
        aria-controls="msgs-menu"
        aria-haspopup="true"
        sx={{
          ...(typeof anchorEl2 === 'object' && {
            color: 'primary.main',
          }),
        }}
        onClick={handleClick2}
      >
        <Avatar
          src={getProfilePicSrc(userInfo)}
          alt={userInfo?.name || 'Profile'}
          sx={{
            width: 35,
            height: 35,
          }}
        />
      </IconButton>
      {/* ------------------------------------------- */}
      {/* Message Dropdown */}
      {/* ------------------------------------------- */}
      <Menu
        id="msgs-menu"
        anchorEl={anchorEl2}
        keepMounted
        open={Boolean(anchorEl2)}
        onClose={handleClose2}
        anchorOrigin={{ horizontal: 'right', vertical: 'bottom' }}
        transformOrigin={{ horizontal: 'right', vertical: 'top' }}
        sx={{
          '& .MuiMenu-paper': {
            width: '230px',
            borderRadius: '16px',
            boxShadow: '0 10px 35px rgba(108,99,255,0.18)',
            p: 1,
          },
        }}
      >
        <MenuItem component={Link} to="/user/profile" onClick={handleClose2}>
          <ListItemIcon>
            <IconUser width={20} color="#6C63FF" />
          </ListItemIcon>
          <ListItemText primaryTypographyProps={{ fontWeight: 600 }}>My Profile</ListItemText>
        </MenuItem>
        <MenuItem component={Link} to="/user/account" onClick={handleClose2}>
          <ListItemIcon>
            <IconSettings width={20} color="#00D4AA" />
          </ListItemIcon>
          <ListItemText primaryTypographyProps={{ fontWeight: 600 }}>Account Settings</ListItemText>
        </MenuItem>
        {/* An array, not a Fragment: MUI Menu doesn't support Fragment children (breaks keyboard focus). */}
        {userInfo?.role === 'student' ? ([
            <MenuItem key="exams" component={Link} to="/exam" onClick={handleClose2}>
              <ListItemIcon>
                <IconBook width={20} color="#6C63FF" />
              </ListItemIcon>
              <ListItemText primaryTypographyProps={{ fontWeight: 600 }}>My Exams</ListItemText>
            </MenuItem>,
            <MenuItem key="results" component={Link} to="/my-results" onClick={handleClose2}>
              <ListItemIcon>
                <IconChartBar width={20} color="#EC4899" />
              </ListItemIcon>
              <ListItemText primaryTypographyProps={{ fontWeight: 600 }}>My Results</ListItemText>
            </MenuItem>,
        ]) : (
          <MenuItem component={Link} to="/create-exam" onClick={handleClose2}>
            <ListItemIcon>
              <IconCirclePlus width={20} color="#6C63FF" />
            </ListItemIcon>
            <ListItemText primaryTypographyProps={{ fontWeight: 600 }}>Create Exam</ListItemText>
          </MenuItem>
        )}
        <Box mt={1} pt={1} px={1} sx={{ borderTop: '1px solid rgba(0,0,0,0.08)' }}>
          <Button variant="outlined" color="primary" onClick={logoutHandler} fullWidth sx={{ borderRadius: '10px', textTransform: 'none', fontWeight: 700 }}>
            Logout
          </Button>
        </Box>
      </Menu>
    </Box>
  );
};

export default Profile;