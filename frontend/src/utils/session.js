// Session helpers: detect an expired login and end it cleanly (see backend/middleware/authMiddleware.js codes).

// 401 codes from the auth middleware that mean "this login is over". Other 401s (wrong password) are not included.
export const SESSION_END_CODES = new Set(['SESSION_EXPIRED', 'INVALID_TOKEN', 'USER_NOT_FOUND', 'NO_TOKEN']);

const NOTICE_KEY = 'authNotice';
export const SESSION_EXPIRED_MESSAGE = 'Your session has expired. Please log in again.';

// True when the JWT's `exp` is in the past. Unreadable tokens are left to the server to judge.
export const isTokenExpired = (token) => {
  try {
    const part = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    const { exp } = JSON.parse(atob(part));
    return typeof exp === 'number' && exp * 1000 <= Date.now();
  } catch {
    return false;
  }
};

// Message shown once on the login page after a session ends.
export const setSessionNotice = (message) => {
  try {
    sessionStorage.setItem(NOTICE_KEY, message || SESSION_EXPIRED_MESSAGE);
  } catch {}
};

export const takeSessionNotice = () => {
  try {
    const message = sessionStorage.getItem(NOTICE_KEY);
    sessionStorage.removeItem(NOTICE_KEY);
    return message;
  } catch {
    return null;
  }
};

// Login sends the user back here after signing in again (Login.js reads `redirectLocation`).
export const rememberCurrentPage = () => {
  const { pathname } = window.location;
  if (!pathname.startsWith('/auth')) {
    localStorage.setItem('redirectLocation', JSON.stringify({ pathname }));
  }
};
