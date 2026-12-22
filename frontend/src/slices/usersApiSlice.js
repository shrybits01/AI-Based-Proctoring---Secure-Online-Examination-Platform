import { apiSlice } from './apiSlice';
const USERS_URL = '/api/users';

export const userApiSlice = apiSlice.injectEndpoints({
  endpoints: (builder) => ({
    login: builder.mutation({
      query: (data) => ({
        url: `${USERS_URL}/auth`,
        method: 'POST',
        body: data,
      }),
    }),
    register: builder.mutation({
      query: (data) => ({
        url: `${USERS_URL}`,
        method: 'POST',
        body: data,
      }),
    }),
    logout: builder.mutation({
      query: () => ({
        url: `${USERS_URL}/logout`,
        method: 'POST',
      }),
    }),
    getAllStudents: builder.query({
      query: () => ({
        url: `${USERS_URL}/students`,
        method: 'GET',
      }),
    }),
    updateUser: builder.mutation({
      query: (data) => ({
        url: `${USERS_URL}/profile`,
        method: 'PUT',
        body: data,
      }),
    }),
    // Multipart upload; the server stores the Cloudinary URL on the user and returns the
    // full user payload. `token` is optional — used right after registration, before the
    // new credentials are in the store.
    uploadProfilePicture: builder.mutation({
      query: ({ file, token }) => {
        const body = new FormData();
        body.append('profilePic', file);
        return {
          url: `${USERS_URL}/upload-profile-picture`,
          method: 'POST',
          body,
          ...(token ? { headers: { authorization: `Bearer ${token}` } } : {}),
        };
      },
    }),
    // ── Forgot Password flow ──────────────────────────────────────
    forgotPassword: builder.mutation({
      query: (data) => ({
        url: `${USERS_URL}/forgot-password`,
        method: 'POST',
        body: data,
      }),
    }),
    verifyOtp: builder.mutation({
      query: (data) => ({
        url: `${USERS_URL}/verify-otp`,
        method: 'POST',
        body: data,
      }),
    }),
    resetPassword: builder.mutation({
      query: (data) => ({
        url: `${USERS_URL}/reset-password`,
        method: 'POST',
        body: data,
      }),
    }),
    // Simple reset without OTP (in use for now): { identifier, newPassword }
    resetPasswordDirect: builder.mutation({
      query: (data) => ({
        url: `${USERS_URL}/reset-password-direct`,
        method: 'POST',
        body: data,
      }),
    }),
    sendMobileOtp: builder.mutation({
      query: (data) => ({
        url: `${USERS_URL}/send-mobile-otp`,
        method: 'POST',
        body: data,
      }),
    }),
    verifyMobileOtp: builder.mutation({
      query: (data) => ({
        url: `${USERS_URL}/verify-mobile-otp`,
        method: 'POST',
        body: data,
      }),
    }),
  }),
});

export const {
  useLoginMutation,
  useLogoutMutation,
  useRegisterMutation,
  useUpdateUserMutation,
  useUploadProfilePictureMutation,
  useGetAllStudentsQuery,
  useForgotPasswordMutation,
  useVerifyOtpMutation,
  useResetPasswordMutation,
  useResetPasswordDirectMutation,
  useSendMobileOtpMutation,
  useVerifyMobileOtpMutation,
} = userApiSlice;
