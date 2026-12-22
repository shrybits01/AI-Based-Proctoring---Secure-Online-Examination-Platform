import React, { useEffect, useRef, useState } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import { Peer } from 'peerjs';
import { Box, Typography, Stack, Chip, GlobalStyles, Button } from '@mui/material';
import VideocamRoundedIcon from '@mui/icons-material/VideocamRounded';
import FiberManualRecordIcon from '@mui/icons-material/FiberManualRecord';
import { getPeerServerOptions } from '../../hooks/thirdEyeConfig';
import { useThirdEyeHeartbeatMutation } from 'src/slices/examApiSlice';
import { MAX_CONNECTION_RETRIES, formatDelay, retryDelayMs } from 'src/utils/backoff';

const HEARTBEAT_MS = 5000;
// After the video drops ("disconnected"), wait this long for WebRTC to recover by itself before calling again.
const DISCONNECT_GRACE_MS = 2000;
const ROOM_VIDEO_CONSTRAINTS = {
    width: { ideal: 640 },
    height: { ideal: 480 },
    frameRate: { ideal: 15, max: 15 },
};
// Caps the upload so the video stays smooth on weak networks (about 600 kbps).
const MAX_VIDEO_BITRATE = 600000;

// Best effort; browsers without RTCRtpSender.setParameters just send at their own rate.
const limitVideoBitrate = (peerConnection) => {
    peerConnection?.getSenders?.()
        .filter((sender) => sender.track?.kind === 'video' && sender.getParameters && sender.setParameters)
        .forEach((sender) => {
            try {
                const parameters = sender.getParameters();
                if (!parameters.encodings?.length) parameters.encodings = [{}];
                parameters.encodings[0].maxBitrate = MAX_VIDEO_BITRATE;
                sender.setParameters(parameters).catch((bitrateError) => {
                    console.warn('Could not limit the video bitrate:', bitrateError);
                });
            } catch (bitrateError) {
                console.warn('Could not limit the video bitrate:', bitrateError);
            }
        });
};
const INVALID_LINK_MESSAGE = 'This QR code is no longer valid. Scan the new QR code on the exam screen.';

/**
 * MobileCamPage
 * Route: /mobile-cam/:sessionId?t=<token>  (sessionId = desktop's PeerJS peer ID,
 * t = Third Eye session token; while the camera is live the page sends a heartbeat with it every 5 s)
 *
 * Fixes:
 * - No custom peer ID for mobile either (avoids "Invalid token").
 * - Connection detected via iceConnectionState, not 'stream' event
 *   (stream may not fire when desktop answers with no local stream).
 * - Uses optional deployment-configured TURN and bounded connection retries.
 */
export default function MobileCamPage() {
    const { sessionId } = useParams();
    const [searchParams] = useSearchParams();
    const token = searchParams.get('t') || '';
    const [sendHeartbeat] = useThirdEyeHeartbeatMutation();
    // Missing token (old link) or the server no longer knows it (a newer QR code was issued).
    const [linkInvalid, setLinkInvalid] = useState(!/^[0-9a-f]{64}$/.test(token));
    const videoRef = useRef(null);
    const [status, setStatus] = useState('');
    const [connected, setConnected] = useState(false);
    const [error, setError] = useState('');
    const [isCameraActive, setIsCameraActive] = useState(false);

    const peerInstance = useRef(null);
    const streamInstance = useRef(null);
    const activeCallRef = useRef(null);
    const retryTimerRef = useRef(null);
    const disconnectTimerRef = useRef(null);
    const retryCountRef = useRef(0);
    const wakeLockRef = useRef(null);

    // Opened over plain HTTP on the LAN (old QR, or an exam tab opened before the HTTPS proxy was
    // up): phones refuse the camera there, so move to the HTTPS address the server offers.
    useEffect(() => {
        const { protocol, hostname, pathname, search } = window.location;
        if (protocol !== 'http:' || ['localhost', '127.0.0.1'].includes(hostname)) return undefined;
        let cancelled = false;
        fetch('/api/config/ip')
            .then((response) => (response.ok ? response.json() : null))
            .then((config) => {
                if (cancelled || !config) return;
                let target = null;
                if (/^https:\/\//i.test(config.publicUrl || '')) {
                    target = `${config.publicUrl.replace(/\/+$/, '')}${pathname}${search}`;
                } else if (config.phoneHttpsPort) {
                    target = `https://${hostname}:${config.phoneHttpsPort}${pathname}${search}`;
                }
                if (target) window.location.replace(target);
            })
            .catch(() => {}); // keep the HTTPS error message below
        return () => {
            cancelled = true;
        };
    }, []);

    const requestWakeLock = async () => {
        if (!navigator.wakeLock?.request || document.visibilityState !== 'visible' ||
            (wakeLockRef.current && !wakeLockRef.current.released)) return;
        try {
            wakeLockRef.current = await navigator.wakeLock.request('screen');
            wakeLockRef.current.addEventListener('release', () => {
                wakeLockRef.current = null;
            }, { once: true });
        } catch (wakeLockError) {
            console.warn('Could not keep the mobile screen awake:', wakeLockError);
        }
    };

    const startCameraAndConnect = async () => {
        if (linkInvalid) {
            setError(INVALID_LINK_MESSAGE);
            return;
        }
        setError('');
        setStatus('Starting camera...');
        setConnected(false);

        window.clearTimeout(retryTimerRef.current);
        window.clearTimeout(disconnectTimerRef.current);
        retryTimerRef.current = null;
        disconnectTimerRef.current = null;
        retryCountRef.current = 0;
        activeCallRef.current?.close();
        activeCallRef.current = null;
        if (peerInstance.current) {
            peerInstance.current.destroy();
            peerInstance.current = null;
        }
        if (streamInstance.current) {
            streamInstance.current.getTracks().forEach((track) => track.stop());
            streamInstance.current = null;
        }
        wakeLockRef.current?.release().catch((wakeLockError) => {
            console.warn('Could not release the previous screen wake lock:', wakeLockError);
        });
        wakeLockRef.current = null;
        setIsCameraActive(false);

        try {
            // Fail fast if secure context is missing
            if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
                setError(window.location.protocol === 'http:' &&
                    !['localhost', '127.0.0.1'].includes(window.location.hostname)
                    ? 'Your phone camera requires HTTPS. Open the HTTPS link provided by the exam PC, or use the configured secure tunnel URL.'
                    : 'Camera is unavailable. Open this page in a supported browser over HTTPS.');
                setStatus('');
                return;
            }
            if (!window.isSecureContext &&
                !['localhost', '127.0.0.1'].includes(window.location.hostname)) {
                setError('Mobile camera access requires HTTPS. Open the QR link using a secure URL.');
                setStatus('');
                return;
            }

            let stream;
            try {
                // 640x480 @ 15 fps: enough for room detection, and much faster to encode and send
                // than 1280x720 on phones and weak Wi-Fi.
                stream = await navigator.mediaDevices.getUserMedia({
                    video: { facingMode: { ideal: 'environment' }, ...ROOM_VIDEO_CONSTRAINTS },
                    audio: false,
                });
            } catch (err) {
                if (!['NotFoundError', 'OverconstrainedError', 'ConstraintNotSatisfiedError'].includes(err.name)) {
                    throw err;
                }
                stream = await navigator.mediaDevices.getUserMedia({
                    video: true,
                    audio: false,
                });
                // Best effort: shrink the fallback stream too.
                await stream.getVideoTracks()[0]?.applyConstraints(ROOM_VIDEO_CONSTRAINTS)
                    .catch((constraintError) => {
                        console.warn('Could not reduce the camera resolution:', constraintError);
                    });
            }

            streamInstance.current = stream;
            setIsCameraActive(true);
            await requestWakeLock();

            if (videoRef.current) {
                videoRef.current.srcObject = stream;
                await videoRef.current.play();
            }
            const videoTrack = stream.getVideoTracks()[0];
            videoTrack?.addEventListener('ended', () => {
                setConnected(false);
                setError('Mobile camera disconnected. Restart the camera to resume Third Eye.');
                setStatus('Camera disconnected.');
            }, { once: true });

            setStatus('Camera ready. Connecting to the exam server...');

            const peer = new Peer(getPeerServerOptions());

            peerInstance.current = peer;

            const scheduleRetry = () => {
                if (retryTimerRef.current || retryCountRef.current >= MAX_CONNECTION_RETRIES ||
                    !streamInstance.current || peerInstance.current !== peer) {
                    if (retryCountRef.current >= MAX_CONNECTION_RETRIES) {
                        setError(`Could not reach the exam computer after ${MAX_CONNECTION_RETRIES} attempts. Check that the exam page is open and tap Retry Connection.`);
                        setStatus('Connection failed.');
                    }
                    return;
                }
                retryCountRef.current += 1;
                const delay = retryDelayMs(retryCountRef.current);
                setError('');
                setStatus(`Waiting for the exam computer. Retrying in ${formatDelay(delay)} (attempt ${retryCountRef.current}/${MAX_CONNECTION_RETRIES})...`);
                retryTimerRef.current = window.setTimeout(() => {
                    retryTimerRef.current = null;
                    connectToDesktop();
                }, delay);
            };

            const markConnected = (call) => {
                window.clearTimeout(disconnectTimerRef.current);
                disconnectTimerRef.current = null;
                window.clearTimeout(retryTimerRef.current);
                retryTimerRef.current = null;
                retryCountRef.current = 0;
                setError('');
                setConnected(true);
                setStatus('Connected — Room Monitoring Active');
                limitVideoBitrate(call.peerConnection);
            };

            const connectToDesktop = () => {
                if (!streamInstance.current || peerInstance.current !== peer) return;
                if (activeCallRef.current) {
                    const previousCall = activeCallRef.current;
                    activeCallRef.current = null;
                    previousCall.close();
                }
                let call;
                try {
                    call = peer.call(sessionId, stream);
                } catch (callError) {
                    console.error('Could not call the exam desktop:', callError);
                    scheduleRetry();
                    return;
                }

                if (!call) {
                    scheduleRetry();
                    return;
                }
                activeCallRef.current = call;
                setStatus('Connecting to the exam computer...');

                const onIceChange = () => {
                    if (activeCallRef.current !== call) return;
                    const state = call.peerConnection?.iceConnectionState;
                    if ((state === 'connected' || state === 'completed') &&
                        videoTrack?.readyState === 'live') {
                        markConnected(call);
                    } else if (state === 'failed') {
                        window.clearTimeout(disconnectTimerRef.current);
                        disconnectTimerRef.current = null;
                        setConnected(false);
                        scheduleRetry();
                    } else if (state === 'disconnected' || state === 'closed') {
                        setConnected(false);
                        setStatus('Connection interrupted. Reconnecting...');
                        if (!disconnectTimerRef.current) {
                            disconnectTimerRef.current = window.setTimeout(() => {
                                disconnectTimerRef.current = null;
                                if (activeCallRef.current === call &&
                                    ['disconnected', 'closed'].includes(call.peerConnection?.iceConnectionState)) {
                                    scheduleRetry();
                                }
                            }, DISCONNECT_GRACE_MS);
                        }
                    }
                };

                if (call.peerConnection) {
                    call.peerConnection.addEventListener('iceconnectionstatechange', onIceChange);
                } else {
                    call.on('iceStateChanged', (state) => {
                        if ((state === 'connected' || state === 'completed') &&
                            videoTrack?.readyState === 'live') {
                            markConnected(call);
                        } else if (state === 'failed') {
                            setConnected(false);
                            scheduleRetry();
                        } else if (state === 'disconnected' || state === 'closed') {
                            setConnected(false);
                            setStatus('Connection interrupted. Reconnecting...');
                        }
                    });
                }

                call.on('error', (err) => {
                    setConnected(false);
                    if (err.type === 'peer-unavailable') {
                        scheduleRetry();
                    } else {
                        setError(`Connection error (${err.type}).`);
                        setStatus('Connection failed.');
                    }
                    console.error(err);
                });

                call.on('close', () => {
                    if (activeCallRef.current !== call) return;
                    activeCallRef.current = null;
                    window.clearTimeout(disconnectTimerRef.current);
                    disconnectTimerRef.current = null;
                    setConnected(false);
                    scheduleRetry();
                });
            };

            // The video call is peer-to-peer: it keeps running while the signalling server is away.
            const callIsLive = () => ['connected', 'completed']
                .includes(activeCallRef.current?.peerConnection?.iceConnectionState);

            peer.on('open', () => {
                window.clearTimeout(retryTimerRef.current);
                retryTimerRef.current = null;
                retryCountRef.current = 0;
                if (callIsLive() && videoTrack?.readyState === 'live') {
                    // Signalling came back after a drop; the video never stopped, so don't redial.
                    markConnected(activeCallRef.current);
                    return;
                }
                setStatus('Connecting to the exam computer...');
                connectToDesktop();
            });

            peer.on('error', (err) => {
                // Lost signalling server: the 'disconnected' handler retries.
                if (['network', 'socket-error', 'socket-closed', 'server-error'].includes(err.type)) return;
                setConnected(false);
                if (err.type === 'peer-unavailable') {
                    scheduleRetry();
                } else {
                    setError(`Connection error (${err.type}). Please refresh.`);
                    setStatus('Connection failed.');
                }
            });
            peer.on('disconnected', () => {
                const videoStillLive = callIsLive();
                if (!videoStillLive) setConnected(false);
                window.clearTimeout(retryTimerRef.current);
                retryTimerRef.current = null;
                if (retryCountRef.current >= MAX_CONNECTION_RETRIES) {
                    setError(`Could not reach the exam server after ${MAX_CONNECTION_RETRIES} attempts. Tap Retry Connection.`);
                    setStatus('Connection failed.');
                    return;
                }
                retryCountRef.current += 1;
                const delay = retryDelayMs(retryCountRef.current);
                setError('');
                setStatus(`${videoStillLive ? 'Video still live. ' : ''}Lost contact with the exam server. Reconnecting in ${formatDelay(delay)} (attempt ${retryCountRef.current}/${MAX_CONNECTION_RETRIES})...`);
                retryTimerRef.current = window.setTimeout(() => {
                    retryTimerRef.current = null;
                    if (peerInstance.current === peer && peer.disconnected && !peer.destroyed) {
                        peer.reconnect();
                    }
                }, delay);
            });
            peer.on('close', () => {
                if (peerInstance.current !== peer) return;
                setConnected(false);
                setError('Third Eye connection closed. Restart the camera to reconnect.');
                setStatus('Connection closed.');
            });
        } catch (err) {
            console.error('Mobile camera error:', err);
            setStatus('');
            setIsCameraActive(false);
            if (streamInstance.current) {
                streamInstance.current.getTracks().forEach((track) => track.stop());
                streamInstance.current = null;
            }
            if (peerInstance.current) {
                peerInstance.current.destroy();
                peerInstance.current = null;
            }
            window.clearTimeout(retryTimerRef.current);
            window.clearTimeout(disconnectTimerRef.current);
            retryTimerRef.current = null;
            disconnectTimerRef.current = null;
            wakeLockRef.current?.release().catch((wakeLockError) => {
                console.warn('Could not release the screen wake lock:', wakeLockError);
            });
            wakeLockRef.current = null;
            setConnected(false);
            if (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError' ||
                err.name === 'SecurityError') {
                setError('Camera access denied. Please allow camera permission in your browser settings and try again.');
            } else if (err.name === 'NotFoundError') {
                setError('No camera found on this device. Please use a device with a camera.');
            } else if (err.name === 'NotReadableError') {
                setError('Camera is already in use by another application. Close it and try again.');
            } else {
                setError(`Could not access camera (${err.message}). Try clicking "Start Camera".`);
            }
        }
    };

    // Heartbeats while the camera is live: the exam server serves questions only while they arrive.
    useEffect(() => {
        if (!isCameraActive || linkInvalid) return undefined;
        let stopped = false;
        const beat = async () => {
            try {
                await sendHeartbeat(token).unwrap();
            } catch (heartbeatError) {
                if (stopped) return;
                if (heartbeatError?.status === 404) {
                    stopped = true;
                    window.clearInterval(timer);
                    setLinkInvalid(true);
                    setConnected(false);
                    setError(INVALID_LINK_MESSAGE);
                    setStatus('');
                    // Stop everything: no reconnect retries with a dead token.
                    window.clearTimeout(retryTimerRef.current);
                    window.clearTimeout(disconnectTimerRef.current);
                    retryTimerRef.current = null;
                    disconnectTimerRef.current = null;
                    const call = activeCallRef.current;
                    activeCallRef.current = null;
                    const peer = peerInstance.current;
                    peerInstance.current = null;
                    call?.close();
                    peer?.destroy();
                    streamInstance.current?.getTracks().forEach((track) => track.stop());
                    streamInstance.current = null;
                    setIsCameraActive(false);
                } else {
                    console.warn('Third Eye heartbeat failed (will retry):', heartbeatError);
                }
            }
        };
        const timer = window.setInterval(beat, HEARTBEAT_MS);
        beat();
        return () => {
            stopped = true;
            window.clearInterval(timer);
        };
    }, [isCameraActive, linkInvalid, token, sendHeartbeat]);

    useEffect(() => {
        if (linkInvalid) setError(INVALID_LINK_MESSAGE);
    }, [linkInvalid]);

    useEffect(() => {
        // Do NOT auto-start on mount. Mobile browsers (especially iOS Safari and in-app scanners) 
        // often block or ignore getUserMedia if it's not triggered by a direct user gesture (button click).

        const handleVisibilityChange = () => {
            if (document.visibilityState === 'visible' && streamInstance.current) {
                requestWakeLock();
            }
        };
        document.addEventListener('visibilitychange', handleVisibilityChange);

        return () => {
            document.removeEventListener('visibilitychange', handleVisibilityChange);
            window.clearTimeout(retryTimerRef.current);
            window.clearTimeout(disconnectTimerRef.current);
            if (streamInstance.current) {
                streamInstance.current.getTracks().forEach((t) => t.stop());
            }
            activeCallRef.current?.close();
            if (peerInstance.current) {
                peerInstance.current.destroy();
            }
            wakeLockRef.current?.release().catch((wakeLockError) => {
                console.warn('Could not release the screen wake lock:', wakeLockError);
            });
        };
    }, [sessionId]);

    return (
        <>
            <GlobalStyles
                styles={{
                    body: { margin: 0, background: '#0a0a14', color: '#fff', fontFamily: 'Inter, sans-serif' },
                }}
            />
            <Box
                sx={{
                    minHeight: '100dvh', display: 'flex', flexDirection: 'column',
                    alignItems: 'center', justifyContent: 'center', p: 2,
                    background: 'linear-gradient(135deg, #0a0a14 0%, #12122a 100%)',
                }}
            >
                <Stack direction="row" alignItems="center" spacing={1.5} mb={3}>
                    <VideocamRoundedIcon sx={{ color: '#6C63FF', fontSize: 32 }} />
                    <Typography variant="h5" fontWeight={800} color="#fff">
                        EXAMORA <span style={{ color: '#6C63FF' }}>Third Eye</span>
                    </Typography>
                </Stack>

                <Box
                    sx={{
                        position: 'relative', width: '100%', maxWidth: 420,
                        borderRadius: '20px', overflow: 'hidden',
                        border: `2px solid ${connected ? 'rgba(0,212,170,0.5)' : 'rgba(108,99,255,0.4)'}`,
                        boxShadow: connected ? '0 0 30px rgba(0,212,170,0.25)' : '0 0 30px rgba(108,99,255,0.2)',
                        transition: 'border-color 0.5s ease, box-shadow 0.5s ease',
                    }}
                >
                    <video
                        ref={videoRef}
                        autoPlay playsInline muted
                        style={{ width: '100%', minHeight: '240px', objectFit: 'contain', display: 'block', background: '#0a0a14' }}
                    />
                    {connected && (
                        <Box
                            sx={{
                                position: 'absolute', top: 12, left: 12,
                                bgcolor: 'rgba(0,0,0,0.7)', borderRadius: '20px',
                                px: 1.5, py: 0.5, display: 'flex', alignItems: 'center', gap: 0.8,
                            }}
                        >
                            <FiberManualRecordIcon sx={{ color: '#ff4444', fontSize: 12, animation: 'pulseGlow 1.5s ease-in-out infinite' }} />
                            <Typography variant="caption" color="#fff" fontWeight={700} fontSize="0.7rem">REC</Typography>
                        </Box>
                    )}
                </Box>

                <Box mt={3} textAlign="center" display="flex" flexDirection="column" alignItems="center" gap={2}>
                    {error && (
                        <Chip label={error} sx={{ bgcolor: 'rgba(255,80,80,0.15)', color: '#ff8080', border: '1px solid rgba(255,80,80,0.3)', borderRadius: '12px', maxWidth: 340, height: 'auto', py: 1, '& .MuiChip-label': { whiteSpace: 'normal', textAlign: 'center', fontSize: '0.8rem' } }} />
                    )}

                    {(!isCameraActive || error) && !linkInvalid && (
                        <Button
                            variant="contained"
                            onClick={startCameraAndConnect}
                            size="large"
                            sx={{
                                background: 'linear-gradient(135deg,#6C63FF,#00D4AA)',
                                borderRadius: '12px',
                                textTransform: 'none',
                                fontWeight: 800,
                                fontSize: '1.1rem',
                                px: 5, py: 1.5,
                                boxShadow: '0 4px 20px rgba(108,99,255,0.4)',
                                '&:hover': { background: 'linear-gradient(135deg,#5a52e0,#00b894)' },
                            }}
                        >
                            {isCameraActive ? 'Retry Connection' : 'Start Camera'}
                        </Button>
                    )}

                    {status && (
                        <Chip label={status} sx={{ bgcolor: connected ? 'rgba(0,212,170,0.12)' : 'rgba(108,99,255,0.12)', color: connected ? '#00D4AA' : '#a89fff', border: `1px solid ${connected ? 'rgba(0,212,170,0.3)' : 'rgba(108,99,255,0.3)'}`, borderRadius: '12px', fontWeight: 600, fontSize: '0.85rem' }} />
                    )}
                </Box>

                {!isCameraActive && (
                    <Typography variant="body2" color="#ffb300" mt={3} textAlign="center" sx={{ maxWidth: 300, bgcolor: 'rgba(255,179,0,0.1)', p: 1.5, borderRadius: '12px', border: '1px solid rgba(255,179,0,0.3)' }}>
                        If you are using a QR Scanner app and nothing happens, tap the top-right menu and choose <strong>Open in Browser (Chrome/Safari)</strong>.
                    </Typography>
                )}

                <Typography variant="caption" color="rgba(255,255,255,0.3)" mt={2} textAlign="center">
                    Keep this page open and your phone pointed at the room during the exam.
                    <br />Keep the browser visible; screen wake lock is used when supported.
                </Typography>
            </Box >
        </>
    );
}
