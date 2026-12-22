import React from 'react';
import { IconButton, InputAdornment } from '@mui/material';
import { IconEye, IconEyeOff } from '@tabler/icons-react';

// Eye icon at the end of a password field: click to show / hide what was typed.
const PasswordToggleAdornment = ({ visible, onToggle }) => (
  <InputAdornment position="end">
    <IconButton
      onClick={onToggle}
      onMouseDown={(e) => e.preventDefault()} // keep focus (and the caret) in the field
      edge="end"
      size="small"
      aria-label={visible ? 'Hide password' : 'Show password'}
      sx={{ color: 'text.secondary' }}
    >
      {visible ? <IconEyeOff size={18} /> : <IconEye size={18} />}
    </IconButton>
  </InputAdornment>
);

export default PasswordToggleAdornment;
