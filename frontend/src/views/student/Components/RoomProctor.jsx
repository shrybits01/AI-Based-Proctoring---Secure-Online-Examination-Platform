import React, { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'react-toastify';
import { loadCocoModel, loadFaceDetector, runProctoringInference } from './proctoringModels';

const CHECK_INTERVAL_MS = 1500;
const COOLDOWN_MS = 10000;
const HISTORY_LENGTH = 5;
// Violation rules over the last 5 checks (~7.5 s):
const MULTIPLE_PEOPLE_CHECKS = 3; // 2+ people in at least 3 checks
const NOBODY_CHECKS = 4; // nobody in at least 4 checks (only when person detection works)
const PHONE_CHECKS = 2; // a phone in at least 2 checks
// COCO-SSD filters against false alarms:
const MIN_PERSON_SCORE = 0.6;
const MIN_PHONE_SCORE = 0.6;
const MIN_PERSON_AREA = 0.015; // box must cover at least 1.5% of the frame
const SAME_PERSON_OVERLAP = 0.7; // boxes overlapping this much (of the smaller one) are one person

const boxOverlap = ([ax, ay, aw, ah], [bx, by, bw, bh]) => {
  const width = Math.min(ax + aw, bx + bw) - Math.max(ax, bx);
  const height = Math.min(ay + ah, by + bh) - Math.max(ay, by);
  if (width <= 0 || height <= 0) return 0;
  return (width * height) / Math.min(aw * ah, bw * bh);
};

// People in the frame from COCO-SSD detections: confident, not tiny, duplicates merged
// (COCO sometimes returns a second box for the upper body of the same person).
export const countPeople = (detections, frameWidth, frameHeight) => {
  const frameArea = frameWidth * frameHeight;
  const boxes = detections
    .filter((item) => item.class === 'person' && item.score >= MIN_PERSON_SCORE)
    .filter((item) => (item.bbox[2] * item.bbox[3]) / frameArea >= MIN_PERSON_AREA)
    .sort((a, b) => b.score - a.score)
    .map((item) => item.bbox);
  const people = [];
  boxes.forEach((box) => {
    if (!people.some((kept) => boxOverlap(kept, box) >= SAME_PERSON_OVERLAP)) people.push(box);
  });
  return people.length;
};

const peopleText = (count) => (count === 1 ? '1 person' : `${count} people`);

const RoomProctor = ({ remoteStream, onViolation, onStatus }) => {
  const videoRef = useRef(null);
  const timeoutRef = useRef(null);
  const detectorRef = useRef(null);
  const cocoNetRef = useRef(null);
  const historyRef = useRef([]);
  const lastAlertRef = useRef({ multipleFace: 0, noFace: 0, cellPhone: 0 });
  const isMounted = useRef(true);
  const generationRef = useRef(0);
  const [status, setStatus] = useState('Connecting to room camera...');

  const reportViolation = useCallback((type, details, source = 'room_camera') => {
    onViolation?.(type, details, source);
  }, [onViolation]);

  useEffect(() => {
    onStatus?.(status);
  }, [onStatus, status]);

  const alertOnce = (type, details, toastText, toastId) => {
    const now = Date.now();
    if (now - lastAlertRef.current[type] <= COOLDOWN_MS) return;
    lastAlertRef.current[type] = now;
    reportViolation(type, details);
    toast.warn(toastText, { toastId, autoClose: 5000 });
  };

  const processCheck = (check) => {
    const history = [...historyRef.current, check].slice(-HISTORY_LENGTH);
    historyRef.current = history;

    let text = check.count === 0 ? 'Room: no one in view' : `Room: ${peopleText(check.count)} in view`;
    if (check.count >= 2) text += ' ⚠';
    if (check.phone) text += ' · phone seen';
    setStatus(text);

    const multipleChecks = history.filter((item) => item.count >= 2).length;
    if (multipleChecks >= MULTIPLE_PEOPLE_CHECKS) {
      const maxCount = Math.max(...history.map((item) => item.count));
      alertOnce(
        'multipleFace',
        `${maxCount} people seen by the room camera in ${multipleChecks} of the last ${HISTORY_LENGTH} checks.`,
        `Extra People Detected in Room (${maxCount} people seen)`,
        'room-person',
      );
    }

    // "Nobody" is judged only from person detection: the face model alone misses people who face away.
    const nobodyChecks = history.filter((item) => item.count === 0 && item.personsChecked).length;
    if (history.length === HISTORY_LENGTH && nobodyChecks >= NOBODY_CHECKS) {
      alertOnce(
        'noFace',
        `Nobody visible to the room camera in ${nobodyChecks} of the last ${HISTORY_LENGTH} checks.`,
        'Nobody Visible in Room Camera — point the phone at yourself and your desk.',
        'room-empty',
      );
    }

    const phoneChecks = history.filter((item) => item.phone).length;
    if (phoneChecks >= PHONE_CHECKS) {
      alertOnce(
        'cellPhone',
        `Cell phone seen by the room camera in ${phoneChecks} of the last ${HISTORY_LENGTH} checks.`,
        'Cell Phone Detected in Room!',
        'room-phone',
      );
    }
  };

  const runCheck = async (generation) => {
    const isCurrent = () => isMounted.current && generation === generationRef.current;
    const video = videoRef.current;
    if (!isCurrent() || !video || video.readyState < 2 || video.videoWidth === 0 || video.paused) {
      if (isCurrent()) setStatus('Waiting for live room camera frames...');
      return;
    }

    let personCount = null;
    let phone = false;
    let faceCount = null;

    const cocoNet = cocoNetRef.current;
    if (cocoNet) {
      try {
        const detections = await runProctoringInference(() => cocoNet.detect(video, 20, 0.5));
        personCount = countPeople(detections, video.videoWidth, video.videoHeight);
        phone = detections.some((item) => item.class === 'cell phone' && item.score >= MIN_PHONE_SCORE);
      } catch (error) {
        if (!isCurrent()) return;
        console.error('Room person detection failed; using face detection only:', error);
        cocoNetRef.current = null;
      }
    }

    const detector = detectorRef.current;
    if (detector && isCurrent()) {
      try {
        const faces = await runProctoringInference(() => detector.estimateFaces(video));
        faceCount = faces.length;
      } catch (error) {
        if (!isCurrent()) return;
        console.error('Room face detection failed; using person detection only:', error);
        detectorRef.current = null;
      }
    }

    if (!isCurrent()) return;
    if (personCount === null && faceCount === null) {
      setStatus(cocoNetRef.current || detectorRef.current
        ? 'Room detection failed; check the phone camera.'
        : 'Room detection unavailable.');
      return;
    }
    processCheck({
      // A partly hidden person may show only a face, and a person facing away only a body.
      count: Math.max(personCount ?? 0, faceCount ?? 0),
      personsChecked: personCount !== null,
      phone,
    });
  };

  const scheduleCheck = (generation) => {
    if (!isMounted.current || generation !== generationRef.current) return;
    timeoutRef.current = setTimeout(async () => {
      await runCheck(generation);
      if (isMounted.current && generation === generationRef.current) scheduleCheck(generation);
    }, CHECK_INTERVAL_MS);
  };

  useEffect(() => {
    isMounted.current = true;
    const generation = generationRef.current + 1;
    generationRef.current = generation;
    historyRef.current = [];
    setStatus('Connecting to room camera...');

    const video = videoRef.current;
    if (!remoteStream?.getVideoTracks().some((track) => track.readyState === 'live')) {
      setStatus('Room camera stream has no live video track.');
      return () => {
        isMounted.current = false;
        generationRef.current += 1;
      };
    }

    video.srcObject = remoteStream;
    setStatus('Loading room detection...');
    video.play().catch((error) => {
      if (isMounted.current) {
        console.error('Could not play the room camera stream:', error);
        setStatus('Could not play the room camera stream. Check browser playback permissions.');
      }
    });

    const onTrackEnded = () => {
      if (isMounted.current && generation === generationRef.current) {
        setStatus('Room camera disconnected.');
      }
    };
    remoteStream.getVideoTracks().forEach((track) => {
      track.addEventListener('ended', onTrackEnded, { once: true });
    });

    const loadModels = async () => {
      // Both models are shared with the student webcam, so they are usually loaded already.
      const [faceResult, cocoResult] = await Promise.allSettled([loadFaceDetector(), loadCocoModel()]);
      if (!isMounted.current || generation !== generationRef.current) return;
      if (faceResult.status === 'fulfilled') {
        detectorRef.current = faceResult.value;
      } else {
        console.error('Failed to load the room face detector:', faceResult.reason);
      }
      if (cocoResult.status === 'fulfilled') {
        cocoNetRef.current = cocoResult.value;
      } else {
        console.error('Failed to load room COCO-SSD model:', cocoResult.reason);
      }

      if (!detectorRef.current && !cocoNetRef.current) {
        setStatus('Room detection unavailable.');
        toast.warning('Room camera detection could not start. The room video is still connected.', {
          toastId: 'room-detection-unavailable',
          autoClose: 5000,
        });
        return;
      }
      setStatus('Room detection active');
      scheduleCheck(generation);
    };
    loadModels();

    return () => {
      isMounted.current = false;
      generationRef.current += 1;
      if (timeoutRef.current) clearTimeout(timeoutRef.current);
      remoteStream.getVideoTracks().forEach((track) => {
        track.removeEventListener('ended', onTrackEnded);
      });
      detectorRef.current = null;
      cocoNetRef.current = null;
    };
  }, [remoteStream, onStatus, reportViolation]);

  return (
    <video
      ref={videoRef}
      autoPlay
      playsInline
      muted
      aria-label={status}
      style={{
        position: 'fixed',
        width: 2,
        height: 2,
        left: -10,
        top: -10,
        opacity: 0,
        pointerEvents: 'none',
      }}
    />
  );
};

export default RoomProctor;
