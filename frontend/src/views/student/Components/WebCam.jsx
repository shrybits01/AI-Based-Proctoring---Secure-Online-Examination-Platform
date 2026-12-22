import React, { useCallback, useEffect, useRef, useState } from 'react';
import Webcam from 'react-webcam';
import { toast } from 'react-toastify';
import { loadCocoModel, loadFaceDetector, runProctoringInference } from './proctoringModels';

const COOLDOWN_MS = 10000;
const FACE_CHECK_INTERVAL_MS = 1000;
const COCO_CHECK_INTERVAL_MS = 2000;

export const getCameraErrorMessage = (error) => {
  if (!window.isSecureContext && !['localhost', '127.0.0.1'].includes(window.location.hostname)) {
    return 'Camera requires HTTPS on this network. Open the exam using a secure URL.';
  }
  if (!navigator.mediaDevices?.getUserMedia) {
    return 'This browser cannot open the camera here. Use an up-to-date Chrome, Edge or Firefox over HTTPS.';
  }
  if (error?.name === 'NotAllowedError' || error?.name === 'PermissionDeniedError') {
    return 'Camera permission denied. Allow camera access in your browser settings.';
  }
  if (error?.name === 'NotFoundError' || error?.name === 'DevicesNotFoundError') {
    return 'No camera was found. Connect a camera and reload the exam.';
  }
  if (error?.name === 'NotReadableError' || error?.name === 'TrackStartError') {
    return 'The camera is already in use by another application.';
  }
  return `Could not start the camera${error?.message ? `: ${error.message}` : '.'}`;
};

export default function Home({ onViolation, onStatusChange }) {
  const webcamRef = useRef(null);
  const canvasRef = useRef(null);
  const timeoutRef = useRef(null);
  const streamRef = useRef(null);
  const trackEndedListenerRef = useRef(null);
  const isMounted = useRef(true);
  const generationRef = useRef(0);
  const lastAlertRef = useRef({ noFace: 0, cellPhone: 0, prohibited: 0, multipleFaces: 0 });
  const faceHistoryRef = useRef([]);
  const faceDetectorRef = useRef(null);
  const cocoNetRef = useRef(null);
  const fallbackModeRef = useRef(false);
  const nextFaceAtRef = useRef(Infinity);
  const nextCocoAtRef = useRef(Infinity);
  const detectionRunningRef = useRef(false);
  const [cameraStatus, setCameraStatus] = useState('Requesting camera permission...');
  const [modelStatus, setModelStatus] = useState('Loading detection models...');
  const [detectionStatus, setDetectionStatus] = useState('Waiting for camera video...');
  const status = cameraStatus === 'Camera ready'
    ? modelStatus.startsWith('Face detection active')
      ? detectionStatus
      : modelStatus.startsWith('Fallback mode:')
        ? `${modelStatus} · ${detectionStatus}`
        : modelStatus
    : cameraStatus;

  const reportViolation = useCallback((type, details, source = 'student_camera') => {
    onViolation?.(type, details, source);
  }, [onViolation]);

  useEffect(() => {
    onStatusChange?.(status);
  }, [onStatusChange, status]);

  const recordFaceCount = (faceCount) => {
    const history = [...faceHistoryRef.current, faceCount].slice(-5);
    faceHistoryRef.current = history;
    const now = Date.now();
    const noFaceChecks = history.filter((count) => count === 0).length;
    const multipleFaceChecks = history.filter((count) => count >= 2).length;

    if (faceCount === 0) {
      setDetectionStatus(`No face detected (${noFaceChecks}/5 recent checks)`);
    } else if (faceCount === 1) {
      setDetectionStatus('One face detected');
    } else {
      setDetectionStatus(`Multiple faces detected (${faceCount})`);
    }

    if (noFaceChecks >= 3 && now - lastAlertRef.current.noFace > COOLDOWN_MS) {
      lastAlertRef.current.noFace = now;
      reportViolation('noFace', `No face detected in ${noFaceChecks} of the last 5 camera checks.`);
      toast.error('Face Not Visible! Action recorded.', { autoClose: 3000, toastId: 'noface' });
    }

    if (multipleFaceChecks >= 3 && now - lastAlertRef.current.multipleFaces > COOLDOWN_MS) {
      const maxFaceCount = Math.max(...history);
      lastAlertRef.current.multipleFaces = now;
      reportViolation(
        'multipleFace',
        `${maxFaceCount} faces detected in at least 3 of the last 5 camera checks.`,
      );
      toast.error(`Multiple People Detected (${maxFaceCount} persons)! Action recorded.`, {
        autoClose: 3000,
        toastId: 'multiface',
      });
    }
  };

  const enableFallback = (reason) => {
    if (!fallbackModeRef.current) {
      fallbackModeRef.current = true;
      faceHistoryRef.current = [];
      toast.warning(cocoNetRef.current
        ? 'Face detector unavailable. Falling back to COCO-SSD person detection.'
        : 'Face and COCO-SSD detectors are unavailable. AI proctoring cannot monitor this camera.', {
        autoClose: 5000,
        toastId: 'face-detector-fallback',
      });
    }
    if (reason) console.error(reason);
    faceDetectorRef.current = null;
    nextFaceAtRef.current = Infinity;
    nextCocoAtRef.current = cocoNetRef.current ? Date.now() : Infinity;
    setModelStatus(cocoNetRef.current
      ? 'Fallback mode: COCO-SSD person detection'
      : 'Face and person detection unavailable');
    setDetectionStatus('Waiting for camera video...');
  };

  const getReadyVideo = () => {
    const video = webcamRef.current?.video;
    if (!video || video.readyState < 2 || video.videoWidth === 0 || video.paused) {
      setDetectionStatus('Waiting for live camera frames...');
      return null;
    }

    video.width = video.videoWidth;
    video.height = video.videoHeight;
    if (canvasRef.current) {
      canvasRef.current.width = video.videoWidth;
      canvasRef.current.height = video.videoHeight;
    }
    return video;
  };

  const processCocoDetections = (detections) => {
    const now = Date.now();
    let personCount = 0;

    detections.forEach((detection) => {
      if (detection.class === 'cell phone' && now - lastAlertRef.current.cellPhone > COOLDOWN_MS) {
        lastAlertRef.current.cellPhone = now;
        reportViolation('cellPhone', 'Cell phone detected in the student camera view.');
        toast.error('Cell Phone Detected! Action recorded.', {
          autoClose: 3000,
          toastId: 'phone',
        });
      }
      if (detection.class === 'book' && now - lastAlertRef.current.prohibited > COOLDOWN_MS) {
        lastAlertRef.current.prohibited = now;
        reportViolation('prohibitedObject', 'Prohibited book detected in the student camera view.');
        toast.error('Prohibited Object Detected! Action recorded.', {
          autoClose: 3000,
          toastId: 'book',
        });
      }
      if (detection.class === 'person') personCount += 1;
    });

    if (fallbackModeRef.current) recordFaceCount(personCount);
  };

  const scheduleNextDetection = (generation) => {
    if (!isMounted.current || generation !== generationRef.current) return;
    const nextDetectionAt = Math.min(nextFaceAtRef.current, nextCocoAtRef.current);
    if (!Number.isFinite(nextDetectionAt)) return;

    const runFaceDetection = nextFaceAtRef.current <= nextCocoAtRef.current;
    const scheduledAt = runFaceDetection ? nextFaceAtRef.current : nextCocoAtRef.current;

    timeoutRef.current = setTimeout(async () => {
      detectionRunningRef.current = true;
      try {
        const video = getReadyVideo();
        if (video && runFaceDetection && faceDetectorRef.current) {
          const faces = await runProctoringInference(
            () => faceDetectorRef.current.estimateFaces(video),
          );
          if (isMounted.current) recordFaceCount(faces.length);
        } else if (video && !runFaceDetection && cocoNetRef.current) {
          const detections = await runProctoringInference(
            () => cocoNetRef.current.detect(video),
          );
          if (isMounted.current) processCocoDetections(detections);
        }
      } catch (error) {
        if (!isMounted.current || generation !== generationRef.current) return;
        if (runFaceDetection && !fallbackModeRef.current) {
          enableFallback(`Face detection failed during inference: ${error.message}`);
        } else {
          console.error('COCO-SSD detection failed:', error);
          setDetectionStatus('Object detection failed; face monitoring continues.');
        }
      } finally {
        detectionRunningRef.current = false;
        if (!isMounted.current || generation !== generationRef.current) return;
        if (runFaceDetection && !fallbackModeRef.current) {
          nextFaceAtRef.current = Date.now() + FACE_CHECK_INTERVAL_MS;
        } else if (!runFaceDetection) {
          nextCocoAtRef.current = Date.now() + COCO_CHECK_INTERVAL_MS;
        }
        scheduleNextDetection(generation);
      }
    }, Math.max(0, scheduledAt - Date.now()));
  };

  const handleUserMedia = (stream) => {
    streamRef.current = stream;
    setCameraStatus('Camera ready');
    const videoTrack = stream.getVideoTracks()[0];
    if (videoTrack) {
      trackEndedListenerRef.current = () => {
        if (isMounted.current) setCameraStatus('Camera disconnected. Reconnect it to continue proctoring.');
      };
      videoTrack.addEventListener('ended', trackEndedListenerRef.current, { once: true });
    }
  };

  const handleUserMediaError = (error) => {
    console.error('Student camera access failed:', error);
    setCameraStatus(getCameraErrorMessage(error));
  };

  // (Re)start the detection loop after a model became available. If a check is running right
  // now, its `finally` reschedules with the updated times, so we must not start a second loop.
  const restartDetectionLoop = (generation) => {
    if (detectionRunningRef.current) return;
    if (timeoutRef.current) clearTimeout(timeoutRef.current);
    scheduleNextDetection(generation);
  };

  const loadModels = async (generation) => {
    const isStale = () => !isMounted.current || generation !== generationRef.current;
    try {
      // Face model first, COCO-SSD afterwards. COCO's warm-up compiles WebGL shaders on the
      // main thread for many seconds; loading both together held the face detector back until
      // COCO was done, leaving the student camera unmonitored at the start of the exam.
      try {
        faceDetectorRef.current = await loadFaceDetector();
      } catch (error) {
        console.error('Failed to load face detector:', error);
      }
      if (isStale()) return;

      if (faceDetectorRef.current) {
        setModelStatus('Face detection active');
        nextFaceAtRef.current = Date.now();
        restartDetectionLoop(generation);
      }

      try {
        cocoNetRef.current = await loadCocoModel();
      } catch (error) {
        console.error('Failed to load COCO-SSD model:', error);
      }
      if (isStale()) return;

      if (!faceDetectorRef.current) {
        enableFallback();
      } else if (cocoNetRef.current) {
        nextCocoAtRef.current = Date.now() + COCO_CHECK_INTERVAL_MS / 2;
      } else {
        setModelStatus('Face detection active; phone/book detection unavailable');
      }
      restartDetectionLoop(generation);
    } catch (error) {
      if (!isMounted.current || generation !== generationRef.current) return;
      console.error('Failed to initialize TensorFlow.js:', error);
      setModelStatus('AI model initialization failed');
    }
  };

  useEffect(() => {
    isMounted.current = true;
    const generation = generationRef.current + 1;
    generationRef.current = generation;
    loadModels(generation);
    return () => {
      isMounted.current = false;
      generationRef.current += 1;
      if (timeoutRef.current) clearTimeout(timeoutRef.current);
      const videoTrack = streamRef.current?.getVideoTracks()[0];
      if (videoTrack && trackEndedListenerRef.current) {
        videoTrack.removeEventListener('ended', trackEndedListenerRef.current);
      }
      faceDetectorRef.current = null;
      cocoNetRef.current = null;
    };
  }, []);

  return (
    <>
      <Webcam
        ref={webcamRef}
        muted
        audio={false}
        videoConstraints={{
          facingMode: 'user',
          width: { ideal: 1280 },
          height: { ideal: 720 },
        }}
        onUserMedia={handleUserMedia}
        onUserMediaError={handleUserMediaError}
        style={{
          width: '100%',
          height: '100%',
          objectFit: 'cover',
          background: '#000',
        }}
      />

      <canvas
        ref={canvasRef}
        style={{
          position: 'absolute',
          top: 0,
          left: 0,
          width: '100%',
          height: '100%',
          pointerEvents: 'none',
          zIndex: 8,
        }}
      />
    </>
  );
}
