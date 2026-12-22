import React, { useCallback, useEffect, useState, useRef } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  Box, Grid, CircularProgress, LinearProgress, Typography, Stack, Chip,
  Dialog, DialogContent, Button, Alert, Divider,
  TextField, MenuItem, Select, FormControl, InputLabel, DialogTitle, DialogActions,
} from '@mui/material';
import ReportProblemRoundedIcon from '@mui/icons-material/ReportProblemRounded';
import WarningAmberRoundedIcon from '@mui/icons-material/WarningAmberRounded';
import QrCode2RoundedIcon from '@mui/icons-material/QrCode2Rounded';
import PhonelinkRoundedIcon from '@mui/icons-material/PhonelinkRounded';
import VideocamRoundedIcon from '@mui/icons-material/VideocamRounded';
import { QRCodeSVG } from 'qrcode.react';
import PageContainer from 'src/components/container/PageContainer';
import BlankCard from 'src/components/shared/BlankCard';
import MultipleChoiceQuestion from './Components/MultipleChoiceQuestion';
import NumberOfQuestions from './Components/NumberOfQuestions';
import WebCam, { getCameraErrorMessage } from './Components/WebCam';
import RoomProctor from './Components/RoomProctor';
import {
  useGetExamsQuery, useGetQuestionsQuery, useSubmitExamMutation, useGetConfigIpQuery,
  useCreateThirdEyeSessionMutation, useVerifyThirdEyeSessionMutation,
} from '../../slices/examApiSlice';
import { useSaveCheatingLogMutation } from 'src/slices/cheatingLogApiSlice';
import { useSelector } from 'react-redux';
import { toast } from 'react-toastify';
import { getNegativeMarks, formatMarks } from 'src/utils/negativeMarking';
import swal from 'sweetalert';
import useExamLockdown from 'src/hooks/useExamLockdown';
import useThirdEye from 'src/hooks/useThirdEye';
import useBattery from 'src/hooks/useBattery';
import { saveCheckpoint, loadCheckpoint, clearCheckpoint } from 'src/hooks/useExamCheckpoint';

// Warning dialog text per violation reason (lockdown event or proctoring event type).
const WARNING_TEXT = {
  focus: 'You left the exam window or exited fullscreen mode. This will be reported.',
  copyPaste: 'Copying, cutting and pasting are not allowed during the exam. This attempt was reported.',
  screenshot: 'Screenshots are not allowed during the exam. This attempt was reported.',
  noFace: 'Your face was not visible to the camera. This was reported.',
  multipleFace: 'More than one person was detected on camera. This was reported.',
  cellPhone: 'A phone was detected on camera. This was reported.',
  prohibitedObject: 'A prohibited object was detected on camera. This was reported.',
  thirdEyeDisconnect: 'The room camera (Third Eye) disconnected. This was reported.',
  // Room camera (Third Eye phone) events: `room_<type>`.
  room_noFace: 'Nobody was visible to the room camera. Point the phone at yourself and your desk. This was reported.',
  room_multipleFace: 'More than one person was detected by the room camera. This was reported.',
  room_cellPhone: 'A phone was detected by the room camera. This was reported.',
};

// Third Eye: time to position the phone after it first connects (timer paused meanwhile).
// The backend adds the same 5 min to the submission window (THIRD_EYE_SETUP_MS in examController).
const THIRD_EYE_SETUP_SECONDS = 5 * 60;
const formatSetupTime = (seconds) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;

const TestPage = () => {
  const { examId } = useParams();

  const [selectedExam, setSelectedExam] = useState({});
  const [examDurationInSeconds, setexamDurationInSeconds] = useState(0);
  const { data: userExamdata, isError: examListError } = useGetExamsQuery();
  const [currentQuestionIndex, setCurrentQuestionIndex] = useState(0);
  const [questionStatus, setQuestionStatus] = useState([]);

  useEffect(() => {
    if (userExamdata && userExamdata.length > 0) {
      const exam = userExamdata.find((e) => e._id === examId);
      if (exam) {
        setSelectedExam(exam);
        setexamDurationInSeconds(exam.duration * 60);
      }
    }
  }, [userExamdata, examId]);

  const [questions, setQuestions] = useState([]);
  // Third Eye exams: questions are requested only after the server has verified the phone camera
  // (the server refuses them before that). Latches true for this page load so a later disconnect
  // doesn't drop the loaded paper. The exam list must load first to know whether Third Eye applies;
  // if the exam isn't in the list, the request goes ahead and the server returns the reason.
  const [thirdEyeVerified, setThirdEyeVerified] = useState(false);
  // Set when the question request was refused for Third Eye reasons: verify again, then refetch.
  const [thirdEyeNeedsReverify, setThirdEyeNeedsReverify] = useState(false);
  const listedExam = userExamdata?.find((e) => e._id === examId);
  const questionsLocked = (!userExamdata && !examListError) || (!!listedExam?.requiresThirdEye && !thirdEyeVerified);
  const {
    data,
    isLoading,
    isError: questionsError,
    error: questionsErrorData,
    refetch: refetchQuestions,
  } = useGetQuestionsQuery(examId, { skip: !examId || questionsLocked });
  const isThirdEyeQuestionsError = /^THIRD_EYE_/.test(questionsErrorData?.data?.code || '');
  const navigate = useNavigate();

  const [saveCheatingLogMutation] = useSaveCheatingLogMutation();
  const [submitExamMutation] = useSubmitExamMutation();
  const { userInfo } = useSelector((state) => state.auth);
  const [cheatingLog, setCheatingLog] = useState({
    noFaceCount: 0, multipleFaceCount: 0,
    cellPhoneCount: 0, prohibitedObjectCount: 0,
    thirdEyeDisconnectCount: 0,
    copyPasteCount: 0, screenshotCount: 0,
    events: [],
    examId, 
    username: userInfo?.name || '', 
    email: userInfo?.email || '',
  });
  const cheatingLogRef = useRef(cheatingLog);
  const saveQueueRef = useRef(Promise.resolve());
  const examViolationRecorderRef = useRef(null);
  const submittingExamRef = useRef(false);
  const [faceProctorStatus, setFaceProctorStatus] = useState('Starting face proctoring...');
  const [roomProctorStatus, setRoomProctorStatus] = useState('');
  // Events not yet stored on the server. The server computes the trust score from its own
  // log, so unsent events are retried on the next event and flushed before submission.
  const pendingEventsRef = useRef([]);
  const flushPendingEvents = useCallback(() => {
    const flush = saveQueueRef.current
      .catch(() => {})
      .then(async () => {
        while (pendingEventsRef.current.length > 0) {
          await saveCheatingLogMutation({ examId, event: pendingEventsRef.current[0] }).unwrap();
          pendingEventsRef.current.shift();
        }
      })
      .catch((error) => {
        console.error('Could not save proctoring event:', error);
        toast.error('A proctoring event could not be saved yet. It will be retried on the next event or exam submission.', {
          toastId: 'proctor-event-save-failed',
        });
      });
    saveQueueRef.current = flush;
    return flush;
  }, [examId, saveCheatingLogMutation]);
  const queueCheatingLogSave = useCallback((event) => {
    pendingEventsRef.current.push(event);
    return flushPendingEvents();
  }, [flushPendingEvents]);
  // True while the exam hasn't started yet (Third Eye QR setup: timer and lockdown paused).
  // Camera violations are ignored then, so setup can't use up violations or auto-submit.
  const proctoringPausedRef = useRef(false);
  const handleProctoringViolation = useCallback((type, details, source) => {
    if (proctoringPausedRef.current) return;
    const counterByType = {
      noFace: 'noFaceCount',
      multipleFace: 'multipleFaceCount',
      cellPhone: 'cellPhoneCount',
      prohibitedObject: 'prohibitedObjectCount',
      thirdEyeDisconnect: 'thirdEyeDisconnectCount',
      copyPaste: 'copyPasteCount',
      screenshot: 'screenshotCount',
    };
    const counter = counterByType[type];
    if (!counter) {
      console.error('Unknown proctoring violation type:', type);
      return;
    }

    const currentLog = cheatingLogRef.current;
    const nextLog = {
      ...currentLog,
      [counter]: (currentLog[counter] || 0) + 1,
      events: [...(currentLog.events || []), {
        type,
        details,
        source,
        occurredAt: new Date().toISOString(),
      }],
    };
    cheatingLogRef.current = nextLog;
    setCheatingLog(nextLog);
    examViolationRecorderRef.current?.(source === 'room_camera' ? `room_${type}` : type);
    queueCheatingLogSave(nextLog.events[nextLog.events.length - 1]);
  }, [queueCheatingLogSave]);
  const [selectedAnswers, setSelectedAnswers] = useState({});
  const [savedRemainingSeconds, setSavedRemainingSeconds] = useState(0);
  // Ref to always hold the latest timer value for checkpoint saves
  const liveRemainingSecondsRef = useRef(0);

  // ── Network & Hardware State ─────────────────────────────────────────────
  const [isOnline, setIsOnline] = useState(navigator.onLine);
  const [submissionPendingOffline, setSubmissionPendingOffline] = useState(false);
  const { batteryLevel, isCharging, supported: batterySupported } = useBattery();
  
  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  // ── Report Issue ─────────────────────────────────────────────────────────
  const [reportOpen, setReportOpen] = useState(false);
  const [reportType, setReportType] = useState('');
  const [reportDesc, setReportDesc] = useState('');
  const [reportSubmitted, setReportSubmitted] = useState(false);

  // ── Instructions Dialog ──────────────────────────────────────────────────
  const [instructionsOpen, setInstructionsOpen] = useState(false);

  const handleReportSubmit = () => {
    if (!reportType) return;
    const report = {
      examId,
      examName: selectedExam?.examName || 'Unknown',
      studentName: userInfo?.name,
      studentEmail: userInfo?.email,
      issueType: reportType,
      description: reportDesc,
      reportedAt: new Date().toISOString(),
    };
    // Store reports in localStorage (teacher can view from Support/Exam Log)
    const existing = JSON.parse(localStorage.getItem('examIssueReports') || '[]');
    existing.push(report);
    localStorage.setItem('examIssueReports', JSON.stringify(existing));
    setReportSubmitted(true);
    setTimeout(() => {
      setReportOpen(false);
      setReportSubmitted(false);
      setReportType('');
      setReportDesc('');
    }, 2200);
  };

  useEffect(() => {
    if (data) {
      // Use questions directly from the server — already shuffled and sliced (Source of Truth)
      const finalQuestions = data;
      setQuestions(finalQuestions);

      // ── Checkpoint restore ─────────────────────────────────────────
      const saved = loadCheckpoint(examId, userInfo?._id);
      if (saved) {
        setSelectedAnswers(saved.selectedAnswers);
        setCurrentQuestionIndex(saved.currentQuestionIndex);
        // Restore timer: subtract time that passed since the checkpoint was saved
        if (saved.remainingSeconds > 0) {
          const elapsedSinceLastSave = Math.floor((Date.now() - saved.savedAt) / 1000);
          const adjusted = Math.max(saved.remainingSeconds - elapsedSinceLastSave, 0);
          setSavedRemainingSeconds(adjusted);
        }
        // Restore questionStatus from saved answers
        setQuestionStatus(finalQuestions.map((_, idx) => ({
          answered: !!saved.selectedAnswers[idx],
          markedForReview: false,
        })));
        toast.info('📌 Session restored — you can continue from where you left off.', {
          toastId: 'checkpoint-restore', autoClose: 5000,
        });
      } else {
        const initialAnswers = {};
        finalQuestions.forEach((_, idx) => { initialAnswers[idx] = null; });
        setSelectedAnswers(initialAnswers);
        setQuestionStatus(finalQuestions.map(() => ({ answered: false, markedForReview: false })));
      }
    }
    // eslint-disable-next-line
  }, [data]);

  useEffect(() => {
    if (questionsError && isThirdEyeQuestionsError) {
      // Phone stopped responding between verification and the request: not "access denied".
      // Stay on the page; the next successful verification requests the questions again.
      setThirdEyeNeedsReverify(true);
      toast.warning(questionsErrorData?.data?.message || 'Reconnect the Third Eye phone camera.', {
        toastId: 'third-eye-questions',
      });
      return undefined;
    }
    if (questionsError) {
      const errMsg = questionsErrorData?.data?.message || questionsErrorData?.error || 'Failed to load questions.';
      
      swal({
        title: "Access Denied",
        text: errMsg,
        icon: "error",
        button: "Okay",
      });

      const timer = setTimeout(() => {
        navigate(-1);
      }, 3000);

      return () => clearTimeout(timer);
    }
    return undefined;
  }, [questionsError, questionsErrorData, isThirdEyeQuestionsError, navigate]);

  // No client-side scoring: students don't receive the answer key; the server grades on submit.
  useEffect(() => {
    if (Object.keys(selectedAnswers).length > 0 && questions.length > 0) {
      // ── Auto-save checkpoint ─────────────────────────────────────────
      if (userInfo?._id && examId) {
        saveCheckpoint(examId, userInfo._id, selectedAnswers, currentQuestionIndex, liveRemainingSecondsRef.current);
      }
    }
    // eslint-disable-next-line
  }, [selectedAnswers, questions]);

  // Auto-submit if connection comes back
  useEffect(() => {
     if (isOnline && submissionPendingOffline) {
        toast.info('Connection restored. Submitting your exam...');
        setSubmissionPendingOffline(false);
        handleTestSubmission();
     }
     // eslint-disable-next-line
  }, [isOnline, submissionPendingOffline]);

  const handleTestSubmission = async () => {
    if (submittingExamRef.current) return;
    submittingExamRef.current = true;

    if (!isOnline) {
      setSubmissionPendingOffline(true);
      submittingExamRef.current = false;
      return;
    }

    if (!questions || questions.length === 0) {
      toast.error('No questions found to submit.');
      submittingExamRef.current = false;
      return;
    }

    try {
      // Send raw answers only. The server grades from its own copy of the questions
      // (students no longer receive the answer key) and returns the graded submission.
      const formattedAnswers = questions.map((question, index) => {
        const studentAnswer = selectedAnswers[index];
        const isAttempted = studentAnswer !== undefined && studentAnswer !== null && (
          Array.isArray(studentAnswer) ? studentAnswer.length > 0 : String(studentAnswer).trim() !== ''
        );
        if (question.type === 'subjective') {
          return {
            questionId: question._id,
            questionIndex: index,
            questionType: 'subjective',
            answerText: isAttempted ? String(studentAnswer).trim() : '',
            isAttempted,
          };
        }

        if (question.type === 'multiple_correct') {
          const selectedOptionIds = Array.isArray(studentAnswer)
            ? studentAnswer.map((opt) => String(opt))
            : isAttempted ? [String(studentAnswer)] : [];
          return {
            questionId: question._id,
            questionIndex: index,
            questionType: 'multiple_correct',
            selectedOptionIds,
            isAttempted,
          };
        }

        return {
          questionId: question._id,
          questionIndex: index,
          questionType: 'objective',
          selectedOptionId: isAttempted ? studentAnswer : null,
          isAttempted,
        };
      });

      // Store every proctoring event before submitting: the server scores trust from its log.
      await flushPendingEvents();

      const submissionData = {
        examId,
        answers: formattedAnswers,
        totalQuestions: questions.length,
        studentName: userInfo?.name,
        studentEmail: userInfo?.email,
      };

      const serverSubmission = await submitExamMutation(submissionData).unwrap();

      toast.success('Test submitted successfully!');
      clearCheckpoint(examId, userInfo?._id);
      sessionStorage.removeItem(`exam_seed_${examId}_${userInfo?._id}`);
      sessionStorage.removeItem(`third_eye_setup_${examId}_${userInfo?._id}`);
      navigate('/result', {
        state: {
          // The graded submission from the server (score, marks, pass/fail, per-answer status).
          submission: serverSubmission?.submission,
          examName: selectedExam.examName,
          examDuration: selectedExam.duration,
        },
      });
    } catch (error) {
      console.error('Submission error:', error);
      // Critical check for network fetch failures
      if (!navigator.onLine || error?.status === 'FETCH_ERROR') {
          setSubmissionPendingOffline(true);
          submittingExamRef.current = false;
          return;
      }
      
      // Even if backend fails, still navigate so student isn't stuck
      toast.error('Submission error — redirecting to results.');
      clearCheckpoint(examId, userInfo?._id);
      sessionStorage.removeItem(`exam_seed_${examId}_${userInfo?._id}`);
      sessionStorage.removeItem(`third_eye_setup_${examId}_${userInfo?._id}`);
      setTimeout(() => navigate('/'), 2000);
    }
  };

  // ── Third Eye (declared first so showQrDialog exists before lockdown hook) ─
  const examRequiresThirdEye = !!selectedExam?.requiresThirdEye;
  const { desktopPeerId, remoteStream, mobileConnected, status: thirdEyeStatus, peerError } =
    useThirdEye(examRequiresThirdEye);
  const thirdEyeVideoRef = useRef(null);
  const hadThirdEyeConnectionRef = useRef(false);
  const lastThirdEyeDisconnectAtRef = useRef(0);
  // publicUrl = the HTTPS tunnel the phone should open; the tunnel takes a few seconds to come up
  // after `npm run dev`, so keep asking every 5 s until the server has one.
  const [configIpPolling, setConfigIpPolling] = useState(5000);
  const { data: serverIp } = useGetConfigIpQuery(undefined, {
    skip: !examRequiresThirdEye,
    refetchOnMountOrArgChange: true,
    pollingInterval: configIpPolling,
  });
  useEffect(() => {
    // Stop once there is an HTTPS option, so the QR doesn't change while the student scans it.
    if (serverIp?.publicUrl || serverIp?.phoneHttpsPort) setConfigIpPolling(0);
  }, [serverIp?.publicUrl, serverIp?.phoneHttpsPort]);
  const [selectedNetworkIp, setSelectedNetworkIp] = useState('');
  const [qrCopyStatus, setQrCopyStatus] = useState('');

  // Server-side Third Eye session: one token per page load, put in the QR link. The phone sends
  // heartbeats with it; this page confirms ("verify") once the phone's video arrives.
  const [createThirdEyeSession] = useCreateThirdEyeSessionMutation();
  const [verifyThirdEyeSession] = useVerifyThirdEyeSessionMutation();
  const [thirdEyeToken, setThirdEyeToken] = useState('');
  const [thirdEyeSessionError, setThirdEyeSessionError] = useState('');
  const [thirdEyeVerifyError, setThirdEyeVerifyError] = useState('');
  const thirdEyeSessionRequestedRef = useRef(false);

  const startThirdEyeSession = useCallback(async () => {
    setThirdEyeSessionError('');
    try {
      const res = await createThirdEyeSession(examId).unwrap();
      setThirdEyeToken(res.token);
    } catch (error) {
      console.error('Could not start the Third Eye session:', error);
      setThirdEyeSessionError(error?.data?.message || 'Could not start the Third Eye session.');
    }
  }, [createThirdEyeSession, examId]);

  useEffect(() => {
    if (!examRequiresThirdEye || thirdEyeSessionRequestedRef.current) return;
    thirdEyeSessionRequestedRef.current = true;
    startThirdEyeSession();
  }, [examRequiresThirdEye, startThirdEyeSession]);

  // Verify when the phone's video arrives (and after every reconnect). The phone's first heartbeat
  // can arrive slightly after its video, so a refused verification is retried for ~15 s.
  useEffect(() => {
    if (!examRequiresThirdEye || !mobileConnected || !thirdEyeToken) return undefined;
    let cancelled = false;
    let timer = null;
    let tries = 0;
    const tryVerify = async () => {
      tries += 1;
      try {
        await verifyThirdEyeSession(examId).unwrap();
        if (cancelled) return;
        setThirdEyeVerifyError('');
        setThirdEyeVerified(true);
        if (thirdEyeNeedsReverify) {
          setThirdEyeNeedsReverify(false);
          refetchQuestions();
        }
      } catch (error) {
        if (cancelled) return;
        if (tries < 8) {
          timer = window.setTimeout(tryVerify, 2000);
          return;
        }
        console.error('Third Eye verification failed:', error);
        setThirdEyeVerifyError(error?.data?.message || 'The server could not confirm the Third Eye camera.');
      }
    };
    tryVerify();
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [examRequiresThirdEye, mobileConnected, thirdEyeToken, thirdEyeNeedsReverify, examId,
    verifyThirdEyeSession, refetchQuestions]);

  useEffect(() => {
    if (!examRequiresThirdEye) {
      hadThirdEyeConnectionRef.current = false;
      return;
    }

    if (mobileConnected) {
      hadThirdEyeConnectionRef.current = true;
      return;
    }

    if (!hadThirdEyeConnectionRef.current) return;
    hadThirdEyeConnectionRef.current = false;

    const disconnectedAt = Date.now();
    if (disconnectedAt - lastThirdEyeDisconnectAtRef.current < 10000) return;
    lastThirdEyeDisconnectAtRef.current = disconnectedAt;
    handleProctoringViolation(
      'thirdEyeDisconnect',
      'Third Eye room camera disconnected during the exam.',
      'room_camera',
    );
  }, [examRequiresThirdEye, mobileConnected, handleProctoringViolation]);

  useEffect(() => {
    const video = thirdEyeVideoRef.current;
    if (!video) return undefined;
    if (video.srcObject !== remoteStream) {
      video.srcObject = remoteStream || null;
    }
    if (remoteStream) {
      video.play().catch((error) => {
        console.error('Could not play the Third Eye preview:', error);
      });
    }
    return () => {
      if (video.srcObject === remoteStream) video.srcObject = null;
    };
  }, [remoteStream]);

  // ── Third Eye: phone positioning time (once, after the first server verification) ────────
  // Up to 5 min to place the phone: timer, lockdown and detections stay paused, questions hidden.
  // Ends at 0:00 or when the student clicks "I'm ready". Stored per exam + student in sessionStorage,
  // so a page refresh continues the countdown (or skips it once used) instead of starting a new one.
  // The server accepts submissions 5 min later for Third Eye exams to match.
  const thirdEyeSetupKey = `third_eye_setup_${examId}_${userInfo?._id}`;
  const [thirdEyeSetup, setThirdEyeSetup] = useState(() => {
    try {
      return JSON.parse(sessionStorage.getItem(thirdEyeSetupKey)) || null; // { endsAt, done }
    } catch {
      return null;
    }
  });
  const saveThirdEyeSetup = useCallback((next) => {
    setThirdEyeSetup(next);
    try {
      sessionStorage.setItem(thirdEyeSetupKey, JSON.stringify(next));
    } catch (error) {
      console.warn('Could not store the Third Eye setup state:', error);
    }
  }, [thirdEyeSetupKey]);
  const [thirdEyeSetupSecondsLeft, setThirdEyeSetupSecondsLeft] = useState(THIRD_EYE_SETUP_SECONDS);

  useEffect(() => {
    if (examRequiresThirdEye && thirdEyeVerified && !thirdEyeSetup) {
      saveThirdEyeSetup({ endsAt: Date.now() + THIRD_EYE_SETUP_SECONDS * 1000, done: false });
    }
  }, [examRequiresThirdEye, thirdEyeVerified, thirdEyeSetup, saveThirdEyeSetup]);

  useEffect(() => {
    if (!thirdEyeSetup || thirdEyeSetup.done) return undefined;
    const tick = () => {
      const left = Math.max(0, Math.ceil((thirdEyeSetup.endsAt - Date.now()) / 1000));
      setThirdEyeSetupSecondsLeft(left);
      if (left === 0) saveThirdEyeSetup({ ...thirdEyeSetup, done: true });
    };
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [thirdEyeSetup, saveThirdEyeSetup]);

  const thirdEyeSetupDone = !examRequiresThirdEye || !!thirdEyeSetup?.done;
  const finishThirdEyeSetup = () => {
    requestFullscreen(); // the click is a user gesture: restore fullscreen if it was left during setup
    saveThirdEyeSetup({ ...(thirdEyeSetup || {}), done: true });
  };
  const thirdEyeSetupPreviewRef = useCallback((video) => {
    if (!video || !remoteStream) return;
    if (video.srcObject !== remoteStream) video.srcObject = remoteStream;
    video.play().catch(() => {});
  }, [remoteStream]);

  // ── Camera access (face proctoring) ──────────────────────────────────────
  // The exam starts only after the student allows the webcam and clicks "Start exam" (that click
  // also gives the user gesture fullscreen needs). Until then timer, lockdown and proctoring are paused.
  // checking | prompt | requesting | granted | error
  const [cameraAccess, setCameraAccess] = useState('checking');
  const [cameraAccessError, setCameraAccessError] = useState('');
  const [examStarted, setExamStarted] = useState(false);

  useEffect(() => {
    let cancelled = false;
    let permissionStatus = null;
    const applyState = (state) => {
      if (cancelled) return;
      // Only "granted" is trusted. "denied" from the Permissions API isn't always right (headless
      // Edge reports it while getUserMedia works), so the student still gets the Allow button and
      // the error appears only if getUserMedia itself fails.
      if (state === 'granted') {
        setCameraAccess('granted');
        setCameraAccessError('');
      } else {
        setCameraAccess((current) => (current === 'checking' ? 'prompt' : current));
      }
    };
    const onChange = () => applyState(permissionStatus?.state);
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraAccess('error');
      setCameraAccessError(getCameraErrorMessage(null));
      return undefined;
    }
    if (!navigator.permissions?.query) {
      setCameraAccess('prompt');
      return undefined;
    }
    navigator.permissions.query({ name: 'camera' })
      .then((status) => {
        permissionStatus = status;
        status.addEventListener('change', onChange);
        applyState(status.state);
      })
      .catch(() => applyState('prompt')); // e.g. Firefox doesn't support querying 'camera'
    return () => {
      cancelled = true;
      permissionStatus?.removeEventListener('change', onChange);
    };
  }, []);

  const requestCameraAccess = async () => {
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraAccess('error');
      setCameraAccessError(getCameraErrorMessage(null));
      return;
    }
    setCameraAccess('requesting');
    setCameraAccessError('');
    try {
      // Opens the browser's permission prompt; the stream is only a check, WebCam opens its own.
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user' }, audio: false });
      stream.getTracks().forEach((track) => track.stop());
      setCameraAccess('granted');
    } catch (error) {
      console.error('Camera permission request failed:', error);
      setCameraAccess('error');
      setCameraAccessError(getCameraErrorMessage(error));
    }
  };

  // QR modal shows only for exams that require Third Eye (after the camera step), until the phone
  // is connected and the server has verified it; later it reopens whenever the phone drops.
  const showQrDialog = examRequiresThirdEye && (!mobileConnected || !thirdEyeVerified);
  // Timer, lockdown and proctoring wait for the first server verification and the phone positioning
  // time; after that a phone disconnect doesn't pause the timer (it is logged as a violation instead).
  const examPaused = !examStarted || (examRequiresThirdEye && (!thirdEyeVerified || !thirdEyeSetupDone));
  const showThirdEyeSetupDialog = examStarted && examRequiresThirdEye && thirdEyeVerified
    && !thirdEyeSetupDone && !showQrDialog;
  proctoringPausedRef.current = examPaused;

  const rawOrigin = window.location.origin;
  const detectedIp = selectedNetworkIp || serverIp?.ip || 'localhost';
  const isLoopbackHost = ['localhost', '127.0.0.1', '::1'].includes(window.location.hostname);
  // A public HTTPS tunnel (trusted certificate) always wins: phones only allow the camera on HTTPS.
  const tunnelOrigin = serverIp?.publicUrl || '';
  const mobileOrigin = new URL(tunnelOrigin || rawOrigin);
  if (!tunnelOrigin && (isLoopbackHost || selectedNetworkIp) && detectedIp !== 'localhost') {
    mobileOrigin.hostname = detectedIp;
  }
  // Otherwise send the phone to the LAN HTTPS proxy (`npm run dev` → scripts/phone-https.mjs) when
  // this page itself is plain HTTP, so the phone page is HTTPS and may open the camera.
  if (!tunnelOrigin && mobileOrigin.protocol === 'http:' && serverIp?.phoneHttpsPort) {
    mobileOrigin.protocol = 'https:';
    mobileOrigin.port = String(serverIp.phoneHttpsPort);
  }
  const originWithIp = mobileOrigin.origin;
  const mobileUrl = desktopPeerId && thirdEyeToken
    ? `${originWithIp}/mobile-cam/${desktopPeerId}?t=${thirdEyeToken}`
    : '';
  const isLocalhostUrl = ['localhost', '127.0.0.1', '::1'].includes(mobileOrigin.hostname);
  const needsHttpsForPhone = mobileOrigin.protocol === 'http:' && !isLocalhostUrl;
  const copyMobileUrl = async () => {
    if (!mobileUrl) return;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(mobileUrl);
      } else {
        const copyInput = document.createElement('textarea');
        copyInput.value = mobileUrl;
        copyInput.style.position = 'fixed';
        copyInput.style.opacity = '0';
        document.body.appendChild(copyInput);
        copyInput.select();
        const copied = document.execCommand('copy');
        document.body.removeChild(copyInput);
        if (!copied) throw new Error('Clipboard copy is not supported by this browser.');
      }
      setQrCopyStatus('Link copied.');
    } catch (error) {
      console.error('Could not copy the Third Eye link:', error);
      setQrCopyStatus('Copy failed. Select and copy the link above.');
    }
  };

  // ── Fullscreen Lockdown ───────────────────────────────────────────────────
  // Pause violations until the exam starts (camera step, QR dialog) so setup doesn't = cheating.
  // Blocked copy/paste/screenshot attempts are logged like camera events (and count as violations).
  const handleBlockedAction = useCallback((type, details) => {
    handleProctoringViolation(type, details, 'browser');
  }, [handleProctoringViolation]);
  const {
    violations, maxViolations, warningVisible, warningReason, isUrgentWarning, dismissWarning,
    recordViolation, requestFullscreen, contentHidden,
  } = useExamLockdown(
    handleTestSubmission,
    examPaused,
    selectedExam?.violationLimit,
    handleBlockedAction,
  );
  examViolationRecorderRef.current = (reason) => recordViolation({
    bypassThrottle: true,
    isProctoring: true,
    reason,
  });
  const startExam = () => {
    requestFullscreen();
    setExamStarted(true);
  };
  // Keep WebCam mounted once the exam has started (if access is revoked later, it shows the error).
  const showStudentCamera = cameraAccess === 'granted' || examStarted;

  // Progress
  const answeredCount = Object.values(selectedAnswers).filter(Boolean).length;
  const totalQ = questions.length;
  const progressPct = totalQ > 0 ? Math.round((answeredCount / totalQ) * 100) : 0;
  
  const isBatteryLow = batterySupported && batteryLevel !== null && batteryLevel <= 15 && !isCharging;
  const proctoringViolationCount = violations;
  const faceStatusIsError = /denied|not found|failed|unavailable|requires/i.test(faceProctorStatus);
  const faceStatusColor = faceStatusIsError ? '#ff6b6b'
    : faceProctorStatus.startsWith('Fallback') ? '#ffb300' : '#00D4AA';

  return (
    <PageContainer title="Test" description="Exam in progress">
      <Box sx={{ userSelect: 'none', WebkitUserSelect: 'none', MozUserSelect: 'none' }}>
      {/* ── Sticky Progress Bar ───────────────────────────────────── */}
      <Box
        sx={{
          position: 'sticky', top: 0, zIndex: 99, mb: 2,
          background: 'rgba(255,255,255,0.92)',
          backdropFilter: 'blur(10px)',
          borderRadius: '14px', p: 1.5,
          boxShadow: '0 2px 16px rgba(108,99,255,0.12)',
          border: '1px solid rgba(108,99,255,0.10)',
        }}
      >
        <Stack direction="row" alignItems="center" spacing={2}>
          <Box flex={1}>
            <Stack direction="row" justifyContent="space-between" mb={0.5}>
              <Stack direction="row" spacing={2} alignItems="center">
                <Typography variant="caption" color="text.secondary" fontWeight={600}>
                  Questions Answered
                </Typography>
                <Chip 
                  label={isOnline ? 'Online' : 'Offline'} 
                  size="small" 
                  sx={{ 
                    height: 20, fontSize: '0.65rem', fontWeight: 800,
                    bgcolor: isOnline ? 'rgba(0,212,170,0.1)' : 'rgba(255,80,80,0.1)',
                    color: isOnline ? '#00D4AA' : '#FF5050'
                  }} 
                />
              </Stack>
              <Typography variant="caption" fontWeight={700} color="#6C63FF">
                {answeredCount} / {totalQ}
              </Typography>
            </Stack>
            <LinearProgress
              variant="determinate"
              value={progressPct}
              sx={{
                height: 8, borderRadius: 4,
                bgcolor: 'rgba(108,99,255,0.10)',
                '& .MuiLinearProgress-bar': {
                  background: 'linear-gradient(90deg,#6C63FF,#00D4AA)',
                  borderRadius: 4,
                },
              }}
            />
          </Box>
          <Chip
            label={`${progressPct}%`}
            size="small"
            sx={{ fontWeight: 700, fontSize: '0.72rem', bgcolor: 'rgba(108,99,255,0.10)', color: '#6C63FF', minWidth: 52 }}
          />
        </Stack>
      </Box>

      {/* ── Main Test Layout ──────────────────────────────────────── */}
      <Box pt="1rem">
        <Grid container spacing={3}>
          {/* Question area */}
          <Grid item xs={12} md={8}>
            <BlankCard>
              <Box
                width="100%" minHeight="400px" boxShadow={3}
                display="flex" flexDirection="column"
                justifyContent="center"
                sx={{
                  alignItems: { xs: 'center', md: 'stretch' },
                  px: { xs: 2, md: 4 },
                  py: { xs: 3, md: 4 }
                }}
              >
                {isLoading || questionsLocked ? (
                  <Box display="flex" justifyContent="center"><CircularProgress /></Box>
                ) : questionsError ? (
                  <Box display="flex" justifyContent="center">
                    {questionsErrorData?.data?.message || questionsErrorData?.error || 'Failed to load questions.'}
                  </Box>
                ) : data && data.length > 0 ? (
                  <MultipleChoiceQuestion
                    questions={questions}
                    currentQuestionIndex={currentQuestionIndex}
                    setCurrentQuestionIndex={setCurrentQuestionIndex}
                    selectedAnswers={selectedAnswers}
                    setSelectedAnswers={setSelectedAnswers}
                    questionStatus={questionStatus}
                    setQuestionStatus={setQuestionStatus}
                    submitTest={handleTestSubmission}
                  />
                ) : (
                  <Box display="flex" justifyContent="center">No questions available for this exam.</Box>
                )}
              </Box>
            </BlankCard>
          </Grid>

          {/* Sidebar: question nav + webcam */}
          <Grid item xs={12} md={4}>
            <Grid container spacing={3}>
              <Grid item xs={12}>
                <BlankCard>
                  <Box
                    sx={{ display: 'flex', flexDirection: 'column', alignItems: 'stretch', justifyContent: 'flex-start', height: '100%' }}
                  >
                    <NumberOfQuestions
                      questionLength={questions.length}
                      submitTest={handleTestSubmission}
                      examDurationInSeconds={examDurationInSeconds}
                      initialSeconds={savedRemainingSeconds}
                      isTimerPaused={examPaused}
                      onTimerTick={(secs) => { liveRemainingSecondsRef.current = secs; }}
                      currentQuestionIndex={currentQuestionIndex}
                      setCurrentQuestionIndex={setCurrentQuestionIndex}
                      questionStatus={questionStatus}
                    />
                    <Divider sx={{ width: '100%', my: 1.5, opacity: 0.5 }} />
                    <Button
                      fullWidth
                      variant="outlined"
                      size="small"
                      onClick={() => setInstructionsOpen(true)}
                      sx={{
                        color: '#6C63FF',
                        borderColor: 'rgba(108,99,255,0.4)',
                        borderRadius: '10px',
                        fontWeight: 700,
                        fontSize: '0.75rem',
                        textTransform: 'none',
                        mx: 1.5, mb: 1,
                        '&:hover': { bgcolor: 'rgba(108,99,255,0.08)', borderColor: '#6C63FF' },
                      }}
                    >
                      ℹ️ View Instructions
                    </Button>
                    <Button
                      fullWidth
                      variant="outlined"
                      size="small"
                      startIcon={<ReportProblemRoundedIcon />}
                      onClick={() => setReportOpen(true)}
                      sx={{
                        color: '#FF6B6B',
                        borderColor: 'rgba(255,107,107,0.4)',
                        borderRadius: '10px',
                        fontWeight: 700,
                        fontSize: '0.75rem',
                        textTransform: 'none',
                        mx: 1.5, mb: 1,
                        '&:hover': { bgcolor: 'rgba(255,107,107,0.08)', borderColor: '#FF6B6B' },
                      }}
                    >
                      🚨 Report an Issue
                    </Button>
                  </Box>
                </BlankCard>
              </Grid>

              {/* Glowing webcam panel — Face */}
              <Grid item xs={12} sm={examRequiresThirdEye ? 6 : 12}>
                <Box
                  sx={{
                    width: '100%',
                    aspectRatio: '16/9',
                    borderRadius: '16px',
                    overflow: 'hidden',
                    border: '2px solid rgba(108,99,255,0.4)',
                    boxShadow: '0 0 20px rgba(108,99,255,0.25)',
                    animation: 'pulseGlow 3s ease-in-out infinite',
                    position: 'relative',
                    background: '#0a0a14',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center'
                  }}
                >
                  {showStudentCamera ? (
                    <WebCam
                      onViolation={handleProctoringViolation}
                      onStatusChange={setFaceProctorStatus}
                    />
                  ) : (
                    <Typography variant="caption" color="rgba(255,255,255,0.7)" textAlign="center" px={2} pb={5}>
                      Camera not enabled yet. Allow camera access to start face proctoring.
                    </Typography>
                  )}
                  <Box
                    sx={{
                      position: 'absolute', bottom: 12, left: 12,
                      bgcolor: 'rgba(0,0,0,0.7)', borderRadius: '20px',
                      px: 1.5, py: 0.7, display: 'flex', alignItems: 'center', gap: 0.8,
                      backdropFilter: 'blur(4px)'
                    }}
                  >
                    <Box sx={{ width: 8, height: 8, flexShrink: 0, borderRadius: '50%', bgcolor: faceStatusColor }} />
                    <Stack spacing={0}>
                      <Typography variant="caption" color="#fff" fontWeight={600} fontSize="0.75rem">
                        Face Proctoring
                      </Typography>
                      <Typography
                        role="status"
                        aria-live="polite"
                        variant="caption"
                        color="rgba(255,255,255,0.8)"
                        fontSize="0.65rem"
                      >
                        {faceProctorStatus} · {proctoringViolationCount} violations
                      </Typography>
                    </Stack>
                  </Box>
                </Box>
              </Grid>

              {/* Third Eye — only show when exam requires it */}
              {examRequiresThirdEye && (
                <Grid item xs={12} sm={6}>
                  <Box
                    sx={{
                      width: '100%',
                      aspectRatio: '16/9',
                      borderRadius: '16px',
                      overflow: 'hidden',
                      border: `2px solid ${mobileConnected ? 'rgba(0,212,170,0.5)' : 'rgba(255,255,255,0.1)'}`,
                      boxShadow: mobileConnected ? '0 0 24px rgba(0,212,170,0.25)' : 'none',
                      background: '#0a0a14',
                      transition: 'border-color 0.4s,box-shadow 0.4s',
                      position: 'relative',
                      display: 'flex',
                      flexDirection: 'column',
                      alignItems: 'center',
                      justifyContent: 'center'
                    }}
                  >
                    {mobileConnected ? (
                      <>
                        <video
                          id="third-eye-preview"
                          autoPlay playsInline muted
                          ref={thirdEyeVideoRef}
                          style={{ width: '100%', height: '100%', objectFit: 'contain', background: '#000' }}
                        />
                        <Box
                          sx={{
                            position: 'absolute', bottom: 12, left: 12,
                            bgcolor: 'rgba(0,0,0,0.7)', borderRadius: '20px',
                            px: 1.5, py: 0.5, display: 'flex', alignItems: 'center', gap: 0.8,
                            backdropFilter: 'blur(4px)'
                          }}
                        >
                          <Box sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: '#ff4444', animation: 'pulseGlow 1s ease-in-out infinite' }} />
                          <Stack spacing={0}>
                            <Typography variant="caption" color="#fff" fontWeight={600} fontSize="0.75rem">
                              ROOM REC
                            </Typography>
                            <Typography variant="caption" color="rgba(255,255,255,0.8)" fontSize="0.65rem">
                              {roomProctorStatus || 'Starting room detection...'}
                            </Typography>
                          </Stack>
                        </Box>
                      </>
                    ) : (
                      <Stack alignItems="center" spacing={1.5} py={2} width="100%">
                        <QrCode2RoundedIcon sx={{ fontSize: 36, color: '#6C63FF', opacity: 0.8 }} />
                        <Typography variant="caption" color="text.secondary" fontWeight={600} textAlign="center" px={1} sx={{ lineHeight: 1.1 }}>
                          {thirdEyeStatus}
                        </Typography>
                      </Stack>
                    )}
                  </Box>
                </Grid>
              )}
            </Grid>
          </Grid>
        </Grid>
      </Box>

      {/* ── Third Eye: hidden AI room proctoring ─────────────────────── */}
      {examRequiresThirdEye && remoteStream && (
        <RoomProctor
          remoteStream={remoteStream}
          onViolation={handleProctoringViolation}
          onStatus={setRoomProctorStatus}
        />
      )}

      {/* ── Camera access dialog (before the exam starts) ────────────── */}
      <Dialog
        open={!examStarted}
        disableEscapeKeyDown
        // Opaque backdrop: the questions stay hidden while the timer hasn't started.
        BackdropProps={{ sx: { backgroundColor: '#0a0a14' } }}
        PaperProps={{
          sx: {
            borderRadius: '24px',
            background: 'linear-gradient(135deg,#0f0f23 0%,#1a1040 100%)',
            border: '1.5px solid rgba(108,99,255,0.35)',
            boxShadow: '0 0 60px rgba(108,99,255,0.25)',
            p: 1,
            minWidth: 380,
            maxWidth: 440,
          },
        }}
      >
        <DialogContent>
          <Stack alignItems="center" spacing={2.5} py={1}>
            <Stack direction="row" alignItems="center" spacing={1.5}>
              <Box
                sx={{
                  width: 48, height: 48, borderRadius: '14px',
                  background: 'linear-gradient(135deg,#6C63FF,#00D4AA)',
                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                }}
              >
                <VideocamRoundedIcon sx={{ color: '#fff', fontSize: 26 }} />
              </Box>
              <Box>
                <Typography variant="h6" fontWeight={800} color="#fff" lineHeight={1.2}>
                  Camera access
                </Typography>
                <Typography variant="caption" color="rgba(255,255,255,0.5)">
                  Face proctoring
                </Typography>
              </Box>
            </Stack>

            <Typography variant="body2" color="rgba(255,255,255,0.75)" textAlign="center">
              This exam watches your webcam for face proctoring. Allow camera access to continue.
              The timer starts when you click <strong>Start exam</strong>.
            </Typography>

            {(cameraAccess === 'checking' || cameraAccess === 'requesting') && (
              <Stack alignItems="center" spacing={1.5} py={1}>
                <CircularProgress size={36} sx={{ color: '#6C63FF' }} />
                <Typography variant="caption" color="rgba(255,255,255,0.6)" textAlign="center">
                  {cameraAccess === 'requesting'
                    ? 'Choose "Allow" in the browser\'s camera permission prompt.'
                    : 'Checking camera permission…'}
                </Typography>
              </Stack>
            )}

            {cameraAccess === 'prompt' && (
              <Button
                variant="contained"
                size="large"
                fullWidth
                onClick={requestCameraAccess}
                sx={{
                  background: 'linear-gradient(135deg,#6C63FF,#00D4AA)',
                  borderRadius: '12px', fontWeight: 700, textTransform: 'none', py: 1.25,
                }}
              >
                Allow camera
              </Button>
            )}

            {cameraAccess === 'error' && (
              <>
                <Alert severity="error" sx={{ width: '100%', borderRadius: '12px' }}>
                  {cameraAccessError || 'The camera could not be opened.'}
                  <br />
                  To fix it: click the camera (or lock) icon in the address bar, set <strong>Camera</strong> to
                  {' '}<strong>Allow</strong>, close other apps using the camera, then try again.
                </Alert>
                <Button
                  variant="contained"
                  size="large"
                  fullWidth
                  onClick={requestCameraAccess}
                  sx={{
                    background: 'linear-gradient(135deg,#6C63FF,#00D4AA)',
                    borderRadius: '12px', fontWeight: 700, textTransform: 'none', py: 1.25,
                  }}
                >
                  Try again
                </Button>
              </>
            )}

            {cameraAccess === 'granted' && (
              <>
                <Alert severity="success" sx={{ width: '100%', borderRadius: '12px' }}>
                  Camera access allowed.
                </Alert>
                <Button
                  variant="contained"
                  size="large"
                  fullWidth
                  onClick={startExam}
                  sx={{
                    background: 'linear-gradient(135deg,#6C63FF,#00D4AA)',
                    borderRadius: '12px', fontWeight: 700, textTransform: 'none', py: 1.25,
                  }}
                >
                  Start exam
                </Button>
              </>
            )}
          </Stack>
        </DialogContent>
      </Dialog>

      {/* ── Hides the exam while the window is unfocused or the Windows key is held ── */}
      {contentHidden && (
        <Box
          data-exam-shield
          sx={{
            position: 'fixed', inset: 0, zIndex: 2000, bgcolor: '#000',
            display: 'flex', alignItems: 'center', justifyContent: 'center', p: 3,
          }}
        >
          <Typography color="#fff" fontWeight={700} textAlign="center">
            Exam content is hidden while the exam window is not active.
            <br />
            Click here to return to your exam. Screenshots are not allowed.
          </Typography>
        </Box>
      )}

      {/* ── Third Eye: QR Setup Dialog ───────────────────────────────── */}
      <Dialog
        open={showQrDialog && examStarted}
        disableEscapeKeyDown
        // Opaque backdrop, like the Camera access dialog: questions stay hidden behind it.
        BackdropProps={{ sx: { backgroundColor: '#0a0a14' } }}
        PaperProps={{
          sx: {
            borderRadius: '24px',
            background: 'linear-gradient(135deg,#0f0f23 0%,#1a1040 100%)',
            border: '1.5px solid rgba(108,99,255,0.35)',
            boxShadow: '0 0 60px rgba(108,99,255,0.25)',
            p: 1,
            minWidth: 380,
            maxWidth: 420,
          },
        }}
      >
        <DialogContent>
          <Stack alignItems="center" spacing={2.5} py={1}>
            {/* Header */}
            <Stack direction="row" alignItems="center" spacing={1.5}>
              <Box
                sx={{
                  width: 48, height: 48, borderRadius: '14px',
                  background: 'linear-gradient(135deg,#6C63FF,#00D4AA)',
                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                }}
              >
                <PhonelinkRoundedIcon sx={{ color: '#fff', fontSize: 26 }} />
              </Box>
              <Box>
                <Typography variant="h6" fontWeight={800} color="#fff" lineHeight={1.2}>
                  Third Eye Setup
                </Typography>
                <Typography variant="caption" color="rgba(255,255,255,0.5)">
                  Mobile Room Monitoring
                </Typography>
              </Box>
            </Stack>

            <Alert
              severity={isLocalhostUrl || needsHttpsForPhone ? 'warning' : 'info'}
              sx={{
                bgcolor: isLocalhostUrl || needsHttpsForPhone ? 'rgba(255,180,0,0.08)' : 'rgba(108,99,255,0.08)',
                border: `1px solid ${isLocalhostUrl || needsHttpsForPhone ? 'rgba(255,180,0,0.3)' : 'rgba(108,99,255,0.25)'}`,
                color: isLocalhostUrl || needsHttpsForPhone ? '#ffe082' : '#c8c4ff',
                borderRadius: '12px',
                width: '100%',
                '& .MuiAlert-icon': { color: isLocalhostUrl || needsHttpsForPhone ? '#FFB300' : '#6C63FF' },
              }}
            >
              {needsHttpsForPhone ? (
                <>
                  <strong>Phone camera needs HTTPS.</strong><br />
                  Use the configured HTTPS or secure tunnel URL. An HTTP LAN URL cannot access the phone camera.
                </>
              ) : isLocalhostUrl ? (
                <>
                  <strong>Your phone cannot reach "localhost".</strong><br />
                  Open the full local network URL below on the phone.
                </>
              ) : tunnelOrigin ? (
                'Scan this QR code with your phone camera or Google Lens and open the link in the browser.'
              ) : serverIp?.phoneHttpsPort && mobileOrigin.port === String(serverIp.phoneHttpsPort) ? (
                <>
                  Scan this QR code with your phone camera or Google Lens (phone on the same Wi-Fi).<br />
                  If the phone says <strong>&quot;Your connection is not private&quot;</strong>, tap{' '}
                  <strong>Advanced → Proceed</strong>, then allow the camera.
                </>
              ) : (
                'Scan this QR code while both devices are on the same reachable network. Phone camera access requires HTTPS with a certificate trusted by the phone; local HTTP links cannot open the camera.'
              )}
            </Alert>
            {!tunnelOrigin && isLoopbackHost && serverIp?.candidates?.length > 1 && (
              <FormControl fullWidth size="small">
                <InputLabel id="third-eye-network-address-label">Network address for phone</InputLabel>
                <Select
                  labelId="third-eye-network-address-label"
                  value={detectedIp}
                  label="Network address for phone"
                  onChange={(event) => setSelectedNetworkIp(event.target.value)}
                >
                  {serverIp.candidates.map((candidate) => (
                    <MenuItem key={candidate.ip} value={candidate.ip}>
                      {candidate.ip} ({candidate.interface})
                    </MenuItem>
                  ))}
                </Select>
              </FormControl>
            )}
            {peerError && (
              <Alert severity="error" sx={{ width: '100%', borderRadius: '12px' }}>
                Third Eye signalling error: {peerError}
              </Alert>
            )}
            {thirdEyeSessionError && (
              <Alert
                severity="error"
                sx={{ width: '100%', borderRadius: '12px' }}
                action={(
                  <Button color="inherit" size="small" onClick={startThirdEyeSession}>
                    Try again
                  </Button>
                )}
              >
                {thirdEyeSessionError}
              </Alert>
            )}
            {mobileConnected && !thirdEyeVerified && (
              <Alert severity={thirdEyeVerifyError ? 'error' : 'info'} sx={{ width: '100%', borderRadius: '12px' }}>
                {thirdEyeVerifyError || 'Phone camera connected. Confirming with the server…'}
              </Alert>
            )}
            {thirdEyeVerified && (
              <Alert severity="warning" sx={{ width: '100%', borderRadius: '12px' }}>
                {thirdEyeSetupDone
                  ? 'Third Eye disconnected. The exam timer continues while you reconnect.'
                  : `Third Eye disconnected. Reconnect the phone: ${formatSetupTime(thirdEyeSetupSecondsLeft)} of positioning time left, then the exam timer starts.`}
              </Alert>
            )}

            {/* QR Code (or loading spinner while PeerJS assigns the peer ID and the session token arrives) */}
            {!mobileUrl ? (
              <Stack alignItems="center" spacing={1.5} py={3}>
                <CircularProgress size={40} sx={{ color: '#6C63FF' }} />
                <Typography variant="caption" color="rgba(255,255,255,0.5)">
                  Preparing session…
                </Typography>
              </Stack>
            ) : (
              <Box
                sx={{
                  p: 2.5, borderRadius: '18px',
                  background: '#fff',
                  boxShadow: '0 0 30px rgba(108,99,255,0.3)',
                }}
              >
                <QRCodeSVG
                  value={mobileUrl}
                  size={200}
                  bgColor="#ffffff"
                  fgColor="#1a1040"
                  level="M"
                  includeMargin={false}
                />
              </Box>
            )}

            <Typography
              variant="caption"
              color="rgba(255,255,255,0.4)"
              textAlign="center"
              sx={{ fontFamily: 'monospace', fontSize: '0.7rem', wordBreak: 'break-all', px: 1 }}
            >
              {mobileUrl}
            </Typography>
            <Stack direction="row" spacing={1} alignItems="center">
              <Button
                size="small"
                variant="outlined"
                disabled={!mobileUrl}
                onClick={copyMobileUrl}
                sx={{ color: '#c8c4ff', borderColor: 'rgba(200,196,255,0.4)', textTransform: 'none' }}
              >
                Copy link
              </Button>
              {qrCopyStatus && (
                <Typography variant="caption" color="rgba(255,255,255,0.65)" role="status">
                  {qrCopyStatus}
                </Typography>
              )}
            </Stack>
            {!tunnelOrigin && serverIp?.candidates?.length > 1 && (
              <Typography variant="caption" color="rgba(255,255,255,0.45)" textAlign="center">
                Network address: {detectedIp} ({serverIp.candidates.find((candidate) => candidate.ip === detectedIp)?.interface})
              </Typography>
            )}

            <Divider sx={{ width: '100%', borderColor: 'rgba(255,255,255,0.08)' }} />

            <Stack spacing={1.5} width="100%">
              <Stack direction="row" spacing={1} alignItems="center">
                <Box sx={{ width: 6, height: 6, borderRadius: '50%', bgcolor: '#6C63FF', flexShrink: 0 }} />
                <Typography variant="caption" color="rgba(255,255,255,0.6)">
                  Open phone camera and scan the QR code above
                </Typography>
              </Stack>
              <Stack direction="row" spacing={1} alignItems="center">
                <Box sx={{ width: 6, height: 6, borderRadius: '50%', bgcolor: '#6C63FF', flexShrink: 0 }} />
                <Typography variant="caption" color="rgba(255,255,255,0.6)">
                  Allow camera access when prompted on your phone
                </Typography>
              </Stack>
              <Stack direction="row" spacing={1} alignItems="center">
                <Box sx={{ width: 6, height: 6, borderRadius: '50%', bgcolor: '#6C63FF', flexShrink: 0 }} />
                <Typography variant="caption" color="rgba(255,255,255,0.6)">
                  This dialog will close automatically when connected
                </Typography>
              </Stack>
            </Stack>

          </Stack>
        </DialogContent>
      </Dialog>

      {/* ── Third Eye: phone positioning time (timer paused, detections off) ── */}
      <Dialog
        open={showThirdEyeSetupDialog}
        disableEscapeKeyDown
        // Opaque backdrop: the questions stay hidden while the timer is paused.
        BackdropProps={{ sx: { backgroundColor: '#0a0a14' } }}
        PaperProps={{
          sx: {
            borderRadius: '24px',
            background: 'linear-gradient(135deg,#0f0f23 0%,#1a1040 100%)',
            border: '1.5px solid rgba(108,99,255,0.35)',
            boxShadow: '0 0 60px rgba(108,99,255,0.25)',
            p: 1,
            minWidth: 380,
            maxWidth: 420,
          },
        }}
      >
        <DialogContent>
          <Stack alignItems="center" spacing={2.5} py={1}>
            <Stack direction="row" alignItems="center" spacing={1.5}>
              <Box
                sx={{
                  width: 48, height: 48, borderRadius: '14px',
                  background: 'linear-gradient(135deg,#6C63FF,#00D4AA)',
                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                }}
              >
                <VideocamRoundedIcon sx={{ color: '#fff', fontSize: 26 }} />
              </Box>
              <Box>
                <Typography variant="h6" fontWeight={800} color="#fff" lineHeight={1.2}>
                  Position your phone
                </Typography>
                <Typography variant="caption" color="rgba(255,255,255,0.5)">
                  Third Eye connected
                </Typography>
              </Box>
            </Stack>

            <Typography
              variant="h3"
              fontWeight={800}
              color="#00D4AA"
              role="timer"
              aria-live="off"
              sx={{ fontVariantNumeric: 'tabular-nums' }}
            >
              {formatSetupTime(thirdEyeSetupSecondsLeft)}
            </Typography>

            <Box
              sx={{
                width: '100%', aspectRatio: '4/3', borderRadius: '16px', overflow: 'hidden',
                border: '2px solid rgba(0,212,170,0.5)', background: '#000',
              }}
            >
              <video
                ref={thirdEyeSetupPreviewRef}
                autoPlay playsInline muted
                style={{ width: '100%', height: '100%', objectFit: 'contain', background: '#000' }}
              />
            </Box>
            {roomProctorStatus && (
              <Typography variant="caption" color="rgba(255,255,255,0.7)" textAlign="center">
                {roomProctorStatus}
              </Typography>
            )}

            <Alert
              severity="info"
              sx={{
                bgcolor: 'rgba(108,99,255,0.08)',
                border: '1px solid rgba(108,99,255,0.25)',
                color: '#c8c4ff',
                borderRadius: '12px',
                width: '100%',
                '& .MuiAlert-icon': { color: '#6C63FF' },
              }}
            >
              Place the phone so the room camera shows you, your desk and your screen. Your exam timer is
              paused and nothing is detected during this time. The exam starts automatically when the
              countdown ends.
            </Alert>

            <Button
              variant="contained"
              size="large"
              fullWidth
              onClick={finishThirdEyeSetup}
              sx={{
                background: 'linear-gradient(135deg,#6C63FF,#00D4AA)',
                borderRadius: '12px', fontWeight: 700, textTransform: 'none', py: 1.25,
              }}
            >
              I&apos;m ready, start the exam
            </Button>
          </Stack>
        </DialogContent>
      </Dialog>

      {/* ── Anti-Cheat Warning Overlay ──────────────────────────────── */}
      <Dialog
        open={warningVisible && violations < maxViolations}
        disableEscapeKeyDown
        PaperProps={{
          sx: {
            borderRadius: '20px',
            background: isUrgentWarning 
              ? 'linear-gradient(135deg,#420c0c 0%,#2c0a0a 100%)' 
              : 'linear-gradient(135deg,#1a1a2e 0%,#16213e 100%)',
            border: isUrgentWarning ? '2px solid #FF5050' : '1.5px solid rgba(108,99,255,0.3)',
            boxShadow: isUrgentWarning ? '0 0 60px rgba(255,80,80,0.4)' : '0 0 50px rgba(108,99,255,0.2)',
            minWidth: 380, maxWidth: 440,
          },
        }}
      >
        <DialogTitle sx={{ color: isUrgentWarning ? '#FF5050' : '#fff', fontWeight: 800, pb: 0, pt: 2.5, px: 3 }}>
          <Stack direction="row" alignItems="center" spacing={1.5}>
            <WarningAmberRoundedIcon sx={{ color: isUrgentWarning ? '#FF5050' : '#6C63FF', fontSize: 32 }} />
            <Typography variant="h5" fontWeight={800}>{isUrgentWarning ? '🚨 FINAL WARNING' : 'Lockdown Violation'}</Typography>
          </Stack>
        </DialogTitle>
        <DialogContent sx={{ px: 3, pt: 2, pb: 1 }}>
          <Stack alignItems="center" spacing={2.5}>
            <Alert
              severity="error"
              sx={{
                bgcolor: isUrgentWarning ? 'rgba(255,80,80,0.2)' : 'rgba(255,80,80,0.12)',
                border: `1px solid ${isUrgentWarning ? '#FF5050' : 'rgba(255,80,80,0.3)'}`,
                color: isUrgentWarning ? '#fff' : '#ffaaaa',
                borderRadius: '12px',
                width: '100%',
                fontWeight: isUrgentWarning ? 700 : 400,
                '& .MuiAlert-icon': { color: '#FF5050' },
              }}
            >
              {isUrgentWarning
                ? "ONE MORE VIOLATION AND YOUR EXAM WILL BE AUTOMATICALLY SUBMITTED!"
                : WARNING_TEXT[warningReason] || WARNING_TEXT.focus}
            </Alert>

            <Stack direction="row" spacing={1.5} alignItems="center">
              {[...Array(maxViolations)].map((_, i) => (
                <Box
                  key={i}
                  sx={{
                    width: 14, height: 14, borderRadius: '50%',
                    bgcolor: i < violations ? '#FF5050' : 'rgba(255,255,255,0.15)',
                    boxShadow: i < violations ? '0 0 8px #FF5050' : 'none',
                    transition: 'all 0.3s ease',
                  }}
                />
              ))}
              <Typography variant="body2" color="rgba(255,255,255,0.6)" ml={1}>
                Violation {violations} of {maxViolations}
              </Typography>
            </Stack>

            <Typography variant="caption" color="rgba(255,255,255,0.5)" textAlign="center">
              {maxViolations - violations} more violation{maxViolations - violations !== 1 ? 's' : ''} before automatic submission.
            </Typography>

            <Button
              variant="outlined"
              size="large"
              onClick={handleTestSubmission}
              fullWidth
              sx={{
                borderColor: 'rgba(255,255,255,0.35)',
                color: '#fff',
                borderRadius: '12px',
                fontWeight: 700,
                py: 1.25,
                textTransform: 'none',
              }}
            >
              End exam and submit now
            </Button>

            <Button
              variant="contained"
              size="large"
              onClick={dismissWarning}
              fullWidth
              sx={{
                mt: 1,
                background: 'linear-gradient(135deg,#6C63FF,#00D4AA)',
                borderRadius: '12px',
                fontWeight: 700,
                fontSize: '1rem',
                py: 1.5,
                textTransform: 'none',
                boxShadow: '0 4px 20px rgba(108,99,255,0.4)',
                '&:hover': { background: 'linear-gradient(135deg,#5a52e0,#00b894)', boxShadow: '0 6px 24px rgba(108,99,255,0.6)' },
              }}
            >
              Return to Exam
            </Button>
          </Stack>
        </DialogContent>
      </Dialog>

      {/* ── Auto-Submit Overlay (configured violation limit) ────────── */}
      <Dialog
        open={violations >= maxViolations}
        disableEscapeKeyDown
        PaperProps={{
          sx: {
            borderRadius: '20px',
            background: 'linear-gradient(135deg,#1a1a2e 0%,#16213e 100%)',
            border: '2px solid rgba(255,80,80,0.7)',
            boxShadow: '0 0 60px rgba(255,80,80,0.5)',
            p: 1,
            minWidth: 380,
          },
        }}
      >
        <DialogContent>
          <Stack alignItems="center" spacing={2} py={1}>
            <WarningAmberRoundedIcon sx={{ color: '#FF5050', fontSize: 64 }} />
            <Typography variant="h5" fontWeight={800} color="#FF5050" textAlign="center">
              Exam Auto-Submitted
            </Typography>
            <Typography variant="body2" color="rgba(255,255,255,0.6)" textAlign="center">
              The configured limit of {maxViolations} violations was reached. Your exam is being submitted automatically.
            </Typography>
            <CircularProgress size={28} sx={{ color: '#6C63FF', mt: 1 }} />
          </Stack>
        </DialogContent>
      </Dialog>
      
      {/* ── Exam Instructions Dialog ─────────────────────────────────────── */}
      <Dialog
        open={instructionsOpen}
        onClose={() => setInstructionsOpen(false)}
        PaperProps={{
          sx: {
            borderRadius: '20px',
            background: 'linear-gradient(135deg,#1a1a2e 0%,#16213e 100%)',
            border: '1.5px solid rgba(108,99,255,0.3)',
            boxShadow: '0 0 50px rgba(108,99,255,0.2)',
            minWidth: 380, maxWidth: 500,
          },
        }}
      >
        <DialogTitle sx={{ color: '#fff', fontWeight: 800, pb: 1, pt: 2.5, px: 3 }}>
          Exam Instructions
        </DialogTitle>
        <DialogContent sx={{ px: 3, pb: 3 }}>
          {selectedExam?.description ? (
            <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap', color: 'rgba(255,255,255,0.85)' }}>
              {selectedExam.description}
            </Typography>
          ) : (
            <Typography variant="body2" color="rgba(255,255,255,0.5)">
              No special instructions for this exam.
            </Typography>
          )}
          {selectedExam?.allowNegativeMarking && (
            <Alert severity="warning" sx={{ mt: 2, borderRadius: '10px' }}>
              <strong>Note:</strong> This exam has negative marking. {formatMarks(getNegativeMarks(selectedExam))} will be deducted for each incorrect answer.
            </Alert>
          )}
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={() => setInstructionsOpen(false)} variant="contained" color="primary">
            Close
          </Button>
        </DialogActions>
      </Dialog>

      {/* ── Report Issue Dialog ─────────────────────────────────────── */}
      <Dialog
        open={reportOpen}
        onClose={() => !reportSubmitted && setReportOpen(false)}
        PaperProps={{
          sx: {
            borderRadius: '20px',
            background: 'linear-gradient(135deg,#1a1a2e 0%,#16213e 100%)',
            border: '1.5px solid rgba(255,107,107,0.3)',
            boxShadow: '0 0 50px rgba(255,107,107,0.2)',
            minWidth: 380, maxWidth: 440,
          },
        }}
      >
        <DialogTitle sx={{ color: '#fff', fontWeight: 800, pb: 0, pt: 2.5, px: 3 }}>
          <Stack direction="row" alignItems="center" spacing={1.5}>
            <Box sx={{
              width: 44, height: 44, borderRadius: '13px',
              background: 'linear-gradient(135deg,#FF6B6B,#EE5253)',
              display: 'flex', alignItems: 'center', justifyContent: 'center',
            }}>
              <ReportProblemRoundedIcon sx={{ color: '#fff', fontSize: 24 }} />
            </Box>
            <Box>
              <Typography variant="h6" fontWeight={800} color="#fff">Report an Issue</Typography>
              <Typography variant="caption" color="rgba(255,255,255,0.5)">Your exam is still running</Typography>
            </Box>
          </Stack>
        </DialogTitle>

        <DialogContent sx={{ px: 3, pt: 2, pb: 1 }}>
          {reportSubmitted ? (
            <Box textAlign="center" py={3}>
              <Typography fontSize="2.5rem">✅</Typography>
              <Typography variant="h6" color="#00D4AA" fontWeight={700} mt={1}>Report Submitted!</Typography>
              <Typography variant="body2" color="rgba(255,255,255,0.6)" mt={0.5}>
                Your teacher has been notified. Continue your exam.
              </Typography>
            </Box>
          ) : (
            <Stack spacing={2} mt={1}>
              <Alert severity="info" sx={{
                bgcolor: 'rgba(108,99,255,0.1)', border: '1px solid rgba(108,99,255,0.25)',
                color: '#c8c4ff', borderRadius: '10px',
                '& .MuiAlert-icon': { color: '#6C63FF' },
              }}>
                Your exam session is paused. Fill in the details below.
              </Alert>

              <FormControl fullWidth size="small">
                <InputLabel sx={{ color: 'rgba(255,255,255,0.5)' }}>Issue Type *</InputLabel>
                <Select
                  value={reportType}
                  onChange={(e) => setReportType(e.target.value)}
                  label="Issue Type *"
                  sx={{
                    color: '#fff', borderRadius: '12px',
                    '& .MuiOutlinedInput-notchedOutline': { borderColor: 'rgba(255,255,255,0.15)' },
                    '&:hover .MuiOutlinedInput-notchedOutline': { borderColor: 'rgba(255,107,107,0.5)' },
                    '& .MuiSvgIcon-root': { color: '#fff' },
                    '& .MuiSelect-select': { color: '#fff' },
                  }}
                >
                  <MenuItem value="Camera not working">📷 Camera not working</MenuItem>
                  <MenuItem value="Questions not loading">❓ Questions not loading</MenuItem>
                  <MenuItem value="Timer seems wrong">⏱️ Timer seems wrong</MenuItem>
                  <MenuItem value="Page crashed or froze">💥 Page crashed or froze</MenuItem>
                  <MenuItem value="Cannot submit exam">🚫 Cannot submit exam</MenuItem>
                  <MenuItem value="Internet disconnected">📡 Internet disconnected</MenuItem>
                  <MenuItem value="Other">🔧 Other</MenuItem>
                </Select>
              </FormControl>

              <TextField
                fullWidth
                multiline
                rows={3}
                placeholder="Describe the issue in a few words (optional)..."
                value={reportDesc}
                onChange={(e) => setReportDesc(e.target.value)}
                size="small"
                sx={{
                  '& .MuiOutlinedInput-root': {
                    color: '#fff', borderRadius: '12px',
                    '& fieldset': { borderColor: 'rgba(255,255,255,0.15)' },
                    '&:hover fieldset': { borderColor: 'rgba(255,107,107,0.4)' },
                    '&.Mui-focused fieldset': { borderColor: '#FF6B6B' },
                  },
                  '& .MuiInputBase-input::placeholder': { color: 'rgba(255,255,255,0.35)' },
                }}
              />
            </Stack>
          )}
        </DialogContent>

        {!reportSubmitted && (
          <DialogActions sx={{ px: 3, pb: 2.5, pt: 1 }}>
            <Button
              onClick={() => setReportOpen(false)}
              sx={{ color: 'rgba(255,255,255,0.4)', textTransform: 'none' }}
            >
              Cancel
            </Button>
            <Button
              onClick={handleReportSubmit}
              disabled={!reportType}
              variant="contained"
              sx={{
                background: 'linear-gradient(135deg,#FF6B6B,#EE5253)',
                borderRadius: '10px', fontWeight: 700, textTransform: 'none',
                '&:hover': { background: 'linear-gradient(135deg,#e05555,#cc3e3e)' },
                '&.Mui-disabled': { opacity: 0.5 },
              }}
            >
              Submit Report
            </Button>
          </DialogActions>
        )}
      </Dialog>

      {/* ── Offline Synchronization Overlay ───────────────────────── */}
      <Dialog
        open={submissionPendingOffline}
        disableEscapeKeyDown
        PaperProps={{
          sx: {
            borderRadius: '20px',
            background: 'linear-gradient(135deg,#0d0d1a 0%,#18182f 100%)',
            border: '2px solid rgba(255,180,0,0.4)',
            boxShadow: '0 0 60px rgba(255,180,0,0.2)',
            p: 2,
            minWidth: 400,
          },
        }}
      >
        <DialogContent>
          <Stack alignItems="center" spacing={3}>
            <CircularProgress sx={{ color: '#FFB300' }} size={60} thickness={4.5} />
            <Typography variant="h5" fontWeight={800} color="#fff" textAlign="center">
              Network Disconnected
            </Typography>
            <Alert
              severity="warning"
              sx={{ bgcolor: 'rgba(255,180,0,0.1)', color: '#ffe082', border: '1px solid rgba(255,180,0,0.3)' }}
            >
              Your timer has finished or you clicked submit, but you are completely offline! Your answers are <strong>securely saved</strong> locally. Do NOT close this tab until your connection is restored.
            </Alert>
            <Typography variant="caption" color="rgba(255,255,255,0.4)">
              Waiting for internet to synchronize submission...
            </Typography>
          </Stack>
        </DialogContent>
      </Dialog>

      {/* ── Battery Warning Overlay ───────────────────────────────── */}
      <Dialog
        open={isBatteryLow}
        disableEscapeKeyDown
        PaperProps={{
          sx: {
            borderRadius: '20px',
            background: 'linear-gradient(135deg,#200b0f 0%,#2c1016 100%)',
            border: '2px solid rgba(255,60,60,0.5)',
            boxShadow: '0 0 60px rgba(255,60,60,0.3)',
            p: 2,
            minWidth: 380,
          },
        }}
      >
        <DialogContent>
          <Stack alignItems="center" spacing={2}>
            <WarningAmberRoundedIcon sx={{ fontSize: 56, color: '#ff4d4f', animation: 'pulseGlow 2s infinite' }} />
            <Typography variant="h5" fontWeight={800} color="#fff" textAlign="center">
              Battery Critically Low!
            </Typography>
            <Alert
              severity="error"
              sx={{ bgcolor: 'rgba(255,60,60,0.1)', color: '#ffcccc', border: '1px solid rgba(255,60,60,0.3)' }}
            >
              Your battery is dropping below 15%! Please connect your charger immediately. If your computer shuts down unexpectedly, your progress might not sync.
            </Alert>
          </Stack>
        </DialogContent>
      </Dialog>

      </Box>
    </PageContainer>
  );
};

export default TestPage;
