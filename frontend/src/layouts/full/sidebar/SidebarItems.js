import React from 'react';
import Menuitems from './MenuItems';
import { useLocation, useNavigate } from 'react-router';
import { Box, List } from '@mui/material';
import NavItem from './NavItem';
import NavGroup from './NavGroup/NavGroup';
import { useSelector, useDispatch } from 'react-redux';
import { logout } from '../../../slices/authSlice';
import { useLogoutMutation } from '../../../slices/usersApiSlice';

// onItemClick: called after any item is clicked (the mobile drawer uses it to close itself).
const SidebarItems = ({ onItemClick }) => {
  const { userInfo } = useSelector((state) => state.auth);
  const { pathname } = useLocation();
  const pathDirect = pathname;
  const dispatch = useDispatch();
  const navigate = useNavigate();
  const [logoutApiCall] = useLogoutMutation();

  // Normalize role and add a fallback to prevent errors
  const userRole = userInfo?.role?.toLowerCase();

  const handleLogout = async () => {
    onItemClick?.();
    try {
      await logoutApiCall().unwrap();
    } catch (err) { /* silent */ }
    dispatch(logout());
    navigate('/auth/login');
  };

  return (
    <Box sx={{ px: 3 }}>
      <List sx={{ pt: 0 }} className="sidebarNav">
        {Menuitems.map((item) => {

          // 1. FILTER: Items marked teacherOnly are ONLY for teachers
          if (item.teacherOnly && userRole !== 'teacher') {
            return null;
          }

          // 2. FILTER FOR STUDENTS: Hide teacher-specific tools
          if (
            userRole === 'student' &&
            ['Create Exam', 'Add Questions', 'Exam Logs'].includes(item.title)
          ) {
            return null;
          }

          // 3. FILTER FOR TEACHERS: Hide student-only items
          //    (My Profile & Logout in Student section are excluded; teachers get their own copies via teacherOnly)
          if (
            userRole === 'teacher' &&
            !item.teacherOnly &&
            ['Exams', 'My Results', 'My Profile', 'Logout', 'Support', 'Leaderboard'].includes(item.title)
          ) {
            return null;
          }

          // 4. HANDLE SUBHEADERS
          if (item.subheader) {
            // Hide "Teacher" header for students
            if (userRole === 'student' && item.subheader === 'Teacher') {
              return null;
            }
            // Hide "Student" header for teachers
            if (userRole === 'teacher' && item.subheader === 'Student') {
              return null;
            }

            return <NavGroup item={item} key={item.subheader} />;

          } else if (item.isLogout) {
            // 5. HANDLE LOGOUT ITEM — render as a clickable NavItem with custom onClick
            return (
              <NavItem
                item={{ ...item, href: undefined }}
                key={item.id}
                pathDirect={pathDirect}
                onClick={handleLogout}
              />
            );
          } else {
            // 6. RENDER REMAINING ITEMS
            return <NavItem item={item} key={item.id} pathDirect={pathDirect} onClick={onItemClick} />;
          }
        })}
      </List>
    </Box>
  );
};

export default SidebarItems;
