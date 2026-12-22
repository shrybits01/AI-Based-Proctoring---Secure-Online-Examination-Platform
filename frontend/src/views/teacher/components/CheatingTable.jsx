import React, { useEffect, useState } from 'react';
import {
  Box,
  Paper,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  Select,
  MenuItem,
  Stack,
  Typography,
} from '@mui/material';
import { useGetExamsQuery } from 'src/slices/examApiSlice';
import { useGetCheatingLogsQuery } from 'src/slices/cheatingLogApiSlice';
import { useSelector } from 'react-redux';

export default function CheatingTable() {
  const [filter, setFilter] = useState('');
  const [selectedExamId, setSelectedExamId] = useState(null);
  const [cheatingLogs, setCheatingLogs] = useState([]);

  const { userInfo } = useSelector((state) => state.auth);
  const { data: allExams } = useGetExamsQuery();
  // The server returns logs only for the teacher's own exams (admins: all).
  const examsData = allExams?.filter(
    (exam) => userInfo?.role === 'admin' || (exam.createdBy?._id || exam.createdBy) === userInfo?._id,
  );
  const {
    data: cheatingLogsData,
    isLoading,
    isError,
  } = useGetCheatingLogsQuery(selectedExamId, {
    skip: !selectedExamId,
    pollingInterval: 5000,
  });

  useEffect(() => {
    if (examsData && examsData.length > 0 && !selectedExamId) {
      setSelectedExamId(examsData[0]._id);
    }
  }, [examsData, selectedExamId]);

  useEffect(() => {
    if (cheatingLogsData) {
      setCheatingLogs(cheatingLogsData);
    }
  }, [cheatingLogsData]);

  const filteredUsers = cheatingLogs.filter(
    (log) =>
      String(log.username || '').toLowerCase().includes(filter.toLowerCase()) ||
      String(log.email || '').toLowerCase().includes(filter.toLowerCase()),
  );

  return (
    <Box>
      <Select
        label="Select Exam"
        value={selectedExamId || ''}
        onChange={(e) => {
          setSelectedExamId(e.target.value);
        }}
        fullWidth
        sx={{ mb: 2 }}
      >
        {examsData &&
          examsData.map((exam) => (
            <MenuItem key={exam._id} value={exam._id}>
              {exam.examName}
            </MenuItem>
          ))}
      </Select>
      <TextField
        label="Filter by Name or Email"
        variant="outlined"
        fullWidth
        margin="normal"
        value={filter}
        onChange={(e) => setFilter(e.target.value)}
      />
      <TableContainer component={Paper}>
        <Table>
          <TableHead>
            <TableRow>
              <TableCell>Sno</TableCell>
              <TableCell>Name</TableCell>
              <TableCell>Email</TableCell>
              <TableCell>No Face Count</TableCell>
              <TableCell>Multiple Face Count</TableCell>
              <TableCell>Cell Phone Count</TableCell>
              <TableCell>Prohibited Object Count</TableCell>
              <TableCell>Last Updated</TableCell>
              <TableCell>Violation Events (time and details)</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {isLoading && (
              <TableRow>
                <TableCell colSpan={9}>Loading proctoring logs...</TableCell>
              </TableRow>
            )}
            {isError && (
              <TableRow>
                <TableCell colSpan={9}>
                  Could not load proctoring logs. Check your connection and try again.
                </TableCell>
              </TableRow>
            )}
            {!isLoading && !isError && filteredUsers.length === 0 && (
              <TableRow>
                <TableCell colSpan={9}>No proctoring violations recorded for this exam yet.</TableCell>
              </TableRow>
            )}
            {filteredUsers.map((log, index) => (
              <TableRow key={log._id}>
                <TableCell>{index + 1}</TableCell>
                <TableCell>{log.username}</TableCell>
                <TableCell>{log.email}</TableCell>
                <TableCell>{log.noFaceCount}</TableCell>
                <TableCell>{log.multipleFaceCount}</TableCell>
                <TableCell>{log.cellPhoneCount}</TableCell>
                <TableCell>{log.prohibitedObjectCount || 0}</TableCell>
                <TableCell>{log.updatedAt ? new Date(log.updatedAt).toLocaleString() : '—'}</TableCell>
                <TableCell sx={{ minWidth: 320 }}>
                  {log.events?.length ? (
                    <Stack spacing={0.75} sx={{ maxHeight: 180, overflowY: 'auto' }}>
                      {log.events.slice().reverse().map((event, eventIndex) => (
                        <Stack key={`${event.type}-${event.occurredAt}-${eventIndex}`} spacing={0.25}>
                          <Typography variant="caption" fontWeight={700}>
                            {event.type} · {event.source === 'room_camera' ? 'Room camera'
                              : event.source === 'browser' ? 'Browser' : 'Student camera'}
                          </Typography>
                          <Typography variant="caption" color="text.secondary">
                            {event.occurredAt ? new Date(event.occurredAt).toLocaleString() : 'Time unavailable'}
                            {' — '}{event.details}
                          </Typography>
                        </Stack>
                      ))}
                    </Stack>
                  ) : (
                    <Typography variant="caption" color="text.secondary">
                      No event details available for this record.
                    </Typography>
                  )}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </TableContainer>
    </Box>
  );
}
