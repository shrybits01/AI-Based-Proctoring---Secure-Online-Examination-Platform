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

import ProfileImg from 'src/assets/images/profile/user-1.jpg';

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

  const getAvatar = () => {
    if (userInfo?.gender === 'female') return `https://avatar.iran.liara.run/public/girl?username=${userInfo?.name}`;
    if (userInfo?.gender === 'male') return `https://avatar.iran.liara.run/public/boy?username=${userInfo?.name}`;
    if (userInfo?.gender === 'other') return `https://avatar.iran.liara.run/public?username=${userInfo?.name}`;
    return ProfileImg;
  };

  const [logoutApiCall] = useLogoutMutation();

  const logoutHandler = async () => {
    try {
      await logoutApiCall().unwrap();
      dispatch(logout());
      navigate('/auth/login');
    } catch (err) { }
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
          src={getAvatar()}
          alt={ProfileImg}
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
        {userInfo?.role === 'student' ? (
          <>
            <MenuItem component={Link} to="/exam" onClick={handleClose2}>
              <ListItemIcon>
                <IconBook width={20} color="#6C63FF" />
              </ListItemIcon>
              <ListItemText primaryTypographyProps={{ fontWeight: 600 }}>My Exams</ListItemText>
            </MenuItem>
            <MenuItem component={Link} to="/my-results" onClick={handleClose2}>
              <ListItemIcon>
                <IconChartBar width={20} color="#EC4899" />
              </ListItemIcon>
              <ListItemText primaryTypographyProps={{ fontWeight: 600 }}>My Results</ListItemText>
            </MenuItem>
          </>
        ) : (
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