import DefaultProfileImg from 'src/assets/images/profile/user-1.jpg';

// Must match backend/middleware/upload.js (allowed types and 5 MB limit).
export const ALLOWED_PROFILE_PIC_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
export const MAX_PROFILE_PIC_BYTES = 5 * 1024 * 1024;

// The user's uploaded picture, or the bundled default image.
export const getProfilePicSrc = (userInfo) => userInfo?.profilePic || DefaultProfileImg;

// Returns an error message, or null when the file is acceptable.
export const validateProfilePicFile = (file) => {
  if (!file) return 'Please select an image';
  if (!ALLOWED_PROFILE_PIC_TYPES.includes(file.type)) return 'Only JPEG, PNG, WEBP or GIF images are allowed';
  if (file.size > MAX_PROFILE_PIC_BYTES) return 'Image must be 5 MB or smaller';
  return null;
};
