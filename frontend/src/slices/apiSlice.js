import { fetchBaseQuery, createApi } from '@reduxjs/toolkit/query/react';
import { logout } from './authSlice';
import { SESSION_END_CODES, rememberCurrentPage, setSessionNotice } from 'src/utils/session';

// We use an empty relative path so that HTTP API requests 
// seamlessly go through the Webpack proxy via setupProxy.js.
// This prevents Mixed Content errors when the frontend is served over HTTPS.
const BASE_URL = process.env.REACT_APP_API_URL || '';

const baseQuery = fetchBaseQuery({
  baseUrl: BASE_URL,
  prepareHeaders: (headers, { getState }) => {
    const token = getState().auth.userInfo?.token;
    if (token) {
      headers.set('authorization', `Bearer ${token}`);
    }
    return headers;
  },
});

// When the server says the login is over (expired / invalid token, deleted user), log out once.
// PrivateRoute then redirects to the login page, which shows the notice and returns here after sign-in.
const baseQueryWithSession = async (args, api, extraOptions) => {
  const result = await baseQuery(args, api, extraOptions);
  const code = result.error?.status === 401 ? result.error.data?.code : null;
  if (code && SESSION_END_CODES.has(code) && api.getState().auth.userInfo) {
    rememberCurrentPage();
    setSessionNotice(result.error.data?.message);
    api.dispatch(logout());
    api.dispatch(apiSlice.util.resetApiState());
  }
  return result;
};

export const apiSlice = createApi({
  baseQuery: baseQueryWithSession,
  tagTypes: ['User', 'Notification', 'Submission', 'Exam', 'Question'],
  // it like a prent to other api
  // it a build in builder
  endpoints: (builder) => ({}),
});
