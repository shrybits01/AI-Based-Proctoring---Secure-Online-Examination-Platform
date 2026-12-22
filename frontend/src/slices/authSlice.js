import { createSlice } from '@reduxjs/toolkit';
import { isTokenExpired, rememberCurrentPage, setSessionNotice } from 'src/utils/session';

// Stored login from localStorage; an already-expired token is dropped so the app opens on the login page.
const loadStoredUser = () => {
  try {
    const stored = JSON.parse(localStorage.getItem('userInfo'));
    if (stored?.token && isTokenExpired(stored.token)) {
      localStorage.removeItem('userInfo');
      rememberCurrentPage();
      setSessionNotice();
      return null;
    }
    return stored || null;
  } catch {
    return null;
  }
};

const initialState = {
  userInfo: loadStoredUser(),
};

const authSlice = createSlice({
  name: 'auth',
  initialState,
  reducers: {
    // set  userinfo in local storage
    setCredentials: (state, action) => {
      state.userInfo = action.payload;
      localStorage.setItem('userInfo', JSON.stringify(action.payload));
    },
    // clear local storage it different from actual logout which send to backend
    // it just clear credential form local storage it like frontend logout
    logout: (state, action) => {
      state.userInfo = null;
      localStorage.removeItem('userInfo');
    },
  },
});

// export actions
export const { setCredentials, logout } = authSlice.actions;

export default authSlice.reducer;
