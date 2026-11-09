import {
  IconLayoutDashboard,
  IconBook,
  IconChartBar,
  IconCirclePlus,
  IconListCheck,
  IconReportAnalytics,
  IconLifebuoy,
  IconTrophy,
  IconUser,
  IconLogout,
} from '@tabler/icons-react';

import { uniqueId } from 'lodash';

const Menuitems = [
  {
    navlabel: true,
    subheader: 'Home',
  },
  {
    id: uniqueId(),
    title: 'Dashboard',
    icon: IconLayoutDashboard,
    href: '/dashboard',
  },
  // ─── Student Section ─────────────────────────────────
  {
    navlabel: true,
    subheader: 'Student',
  },
  {
    id: uniqueId(),
    title: 'Exams',
    icon: IconBook,
    href: '/exam',
  },
  {
    id: uniqueId(),
    title: 'Leaderboard',
    icon: IconTrophy,
    href: '/leaderboard',
  },
  {
    id: uniqueId(),
    title: 'My Results',
    icon: IconChartBar,
    href: '/my-results',
  },
  {
    id: uniqueId(),
    title: 'Support',
    icon: IconLifebuoy,
    href: '/support',
  },
  {
    id: uniqueId(),
    title: 'My Profile',
    icon: IconUser,
    href: '/user/profile',
    // shown for students (and teachers via their own copy below)
  },
  {
    id: uniqueId(),
    title: 'Logout',
    icon: IconLogout,
    href: '/logout',
    isLogout: true,
  },
  // ─── Teacher Section ─────────────────────────────────
  {
    navlabel: true,
    subheader: 'Teacher',
  },
  {
    id: uniqueId(),
    title: 'Create Exam',
    icon: IconCirclePlus,
    href: '/create-exam',
  },
  {
    id: uniqueId(),
    title: 'Add Questions',
    icon: IconListCheck,
    href: '/add-questions',
  },
  {
    id: uniqueId(),
    title: 'Exam Logs',
    icon: IconReportAnalytics,
    href: '/exam-log',
  },
  // Teacher also needs profile & logout
  {
    id: uniqueId(),
    title: 'My Profile',
    icon: IconUser,
    href: '/user/profile',
    teacherOnly: true,
  },
  {
    id: uniqueId(),
    title: 'Logout',
    icon: IconLogout,
    href: '/logout',
    isLogout: true,
    teacherOnly: true,
  },
];

export default Menuitems;
