import { useEffect, useRef, useState, useCallback } from 'react';

const MAX_VIOLATIONS = 3;
// One key press / clipboard action = one violation (holding Ctrl+V repeats keydown).
const BLOCKED_ACTION_COOLDOWN_MS = 3000;
const SCREENSHOT_NOTICE = 'Screenshots are not allowed during this exam.';

const describeShortcut = (e) => {
    const parts = [];
    if (e.ctrlKey) parts.push('Ctrl');
    if (e.metaKey) parts.push('Cmd/Win');
    if (e.altKey) parts.push('Alt');
    if (e.shiftKey) parts.push('Shift');
    const key = e.key && e.key.length === 1 ? e.key.toUpperCase() : e.key;
    if (key && !['Control', 'Meta', 'Alt', 'Shift'].includes(key)) parts.push(key);
    return parts.join('+');
};

/**
 * useExamLockdown
 *
 * @param {Function} onAutoSubmit     - called when violations reach the limit
 * @param {boolean}  isPaused         - when true (exam not started yet), violations are NOT recorded
 * @param {number}   violationLimit   - violations before auto-submit
 * @param {Function} onBlockedAction  - (type, details) for a blocked copy/paste ('copyPaste') or
 *                                      screenshot ('screenshot') attempt; the page logs it as a
 *                                      proctoring event, which also counts as a violation.
 *
 * Copy, cut, paste, drag-and-drop and the right-click menu are always blocked on the exam page
 * (also before the exam starts). Browsers cannot stop OS screenshots; what we can do is detect the
 * keys we are told about (PrintScreen, Edge web capture, macOS shortcuts), overwrite the clipboard
 * after PrintScreen, and hide the exam (`contentHidden`) while the Windows key is held or the
 * window is not focused, so Win+Shift+S / Snipping Tool capture a blank screen.
 */
const useExamLockdown = (onAutoSubmit, isPaused = false, violationLimit = MAX_VIOLATIONS, onBlockedAction) => {
    const configuredLimit = Number(violationLimit);
    const maxViolations = Number.isInteger(configuredLimit) && configuredLimit > 0
        ? configuredLimit
        : MAX_VIOLATIONS;
    const maxViolationsRef = useRef(maxViolations);
    const [violations, setViolations] = useState(0);
    const [warningVisible, setWarningVisible] = useState(false);
    const [warningReason, setWarningReason] = useState('focus');
    const [isUrgentWarning, setIsUrgentWarning] = useState(false);
    const [isFullscreen, setIsFullscreen] = useState(false);
    const [contentHidden, setContentHidden] = useState(false);

    const violationsRef = useRef(0);
    const submittedRef = useRef(false);
    const lockdownActiveRef = useRef(false);
    const isPausedRef = useRef(isPaused);
    const lastViolationTimeRef = useRef(0);
    const lastBlockedRef = useRef({});
    const metaDownRef = useRef(false);

    // Store callbacks in refs so event handlers always call the latest version even though
    // they're attached only once.
    const onAutoSubmitRef = useRef(onAutoSubmit);
    const onBlockedActionRef = useRef(onBlockedAction);

    maxViolationsRef.current = maxViolations;
    useEffect(() => { isPausedRef.current = isPaused; }, [isPaused]);
    useEffect(() => { onAutoSubmitRef.current = onAutoSubmit; }, [onAutoSubmit]);
    useEffect(() => { onBlockedActionRef.current = onBlockedAction; }, [onBlockedAction]);

    // ── Helpers ───────────────────────────────────────────────────────────────

    const requestFullscreen = useCallback(() => {
        const el = document.documentElement;
        if (el.requestFullscreen) {
            el.requestFullscreen().catch(() => { });
        } else if (el.webkitRequestFullscreen) {
            el.webkitRequestFullscreen();
        } else if (el.mozRequestFullScreen) {
            el.mozRequestFullScreen();
        } else if (el.msRequestFullscreen) {
            el.msRequestFullscreen();
        }
    }, []);

    const isDocumentFullscreen = () =>
        !!(
            document.fullscreenElement ||
            document.webkitFullscreenElement ||
            document.mozFullScreenElement ||
            document.msFullscreenElement
        );

    const isRecording = () => lockdownActiveRef.current && !submittedRef.current && !isPausedRef.current;

    const recordViolation = useCallback(({ bypassThrottle = false, isProctoring = false, reason = 'focus' } = {}) => {
        if (submittedRef.current || (!lockdownActiveRef.current && !isProctoring) ||
            (isPausedRef.current && !isProctoring)) return;
        const activeLimit = maxViolationsRef.current;

        // THROTTLE: Prevent multiple simultaneous events (like blur + visibilityChange
        // + fullscreenChange) from instantly exhausting the user's warnings.
        const now = Date.now();
        if (!bypassThrottle && now - lastViolationTimeRef.current < 2000) return;
        lastViolationTimeRef.current = now;

        violationsRef.current += 1;
        const newCount = violationsRef.current;
        setViolations(newCount);
        setWarningReason(reason);

        // Show urgent warning on the last strike before auto-submit
        if (activeLimit > 1 && newCount === activeLimit - 1) {
            setIsUrgentWarning(true);
        }

        setWarningVisible(true);

        if (newCount >= activeLimit) {
            submittedRef.current = true;
            setIsUrgentWarning(false); // Hide the modal while auto-submitting
            setWarningVisible(false);
        }

        setTimeout(() => {
            // Use the ref — always calls the latest handleTestSubmission
            if (newCount >= activeLimit && onAutoSubmitRef.current) {
                onAutoSubmitRef.current();
            }
        }, 100);
    }, []);

    // A blocked copy/paste/screenshot attempt: always blocked, reported only once the exam runs.
    const reportBlockedAction = useCallback((type, details) => {
        const now = Date.now();
        if (now - (lastBlockedRef.current[type] || 0) < BLOCKED_ACTION_COOLDOWN_MS) return;
        lastBlockedRef.current[type] = now;
        if (!isRecording()) return;
        onBlockedActionRef.current?.(type, details);
    }, []); // eslint-disable-line react-hooks/exhaustive-deps

    const hideContent = useCallback(() => {
        if (isRecording()) setContentHidden(true);
    }, []); // eslint-disable-line react-hooks/exhaustive-deps

    const showContentIfFocused = useCallback(() => {
        if (!metaDownRef.current && !document.hidden && document.hasFocus()) setContentHidden(false);
    }, []);

    const handleScreenshotKey = useCallback((label) => {
        // PrintScreen copies the screen to the clipboard: overwrite it with a notice.
        if (navigator.clipboard?.writeText) {
            navigator.clipboard.writeText(SCREENSHOT_NOTICE).catch(() => { });
        }
        reportBlockedAction('screenshot', `Screenshot shortcut ${label} pressed.`);
    }, [reportBlockedAction]);

    // ── Event handlers ────────────────────────────────────────────────────────

    const handleFullscreenChange = useCallback(() => {
        const fs = isDocumentFullscreen();
        setIsFullscreen(fs);
        if (!fs && isRecording()) {
            recordViolation();
            setTimeout(requestFullscreen, 400);
        }
    }, [recordViolation, requestFullscreen]); // eslint-disable-line react-hooks/exhaustive-deps

    const handleVisibilityChange = useCallback(() => {
        if (document.hidden) {
            hideContent();
            if (isRecording()) recordViolation();
        } else {
            showContentIfFocused();
        }
    }, [recordViolation, hideContent, showContentIfFocused]); // eslint-disable-line react-hooks/exhaustive-deps

    const handleBlur = useCallback(() => {
        hideContent();
        if (isRecording()) recordViolation();
    }, [recordViolation, hideContent]); // eslint-disable-line react-hooks/exhaustive-deps

    const handleFocus = useCallback(() => {
        metaDownRef.current = false; // the Windows key may have been released in another window
        showContentIfFocused();
    }, [showContentIfFocused]);

    const blockEvent = (e) => {
        e.preventDefault();
        e.stopPropagation();
    };

    const handleContextMenu = useCallback((e) => {
        blockEvent(e);
    }, []);

    const handleKeyDown = useCallback((e) => {
        const key = (e.key || '').toLowerCase();
        const mod = e.ctrlKey || e.metaKey;

        // Windows key: OS screenshot shortcuts (Win+Shift+S, Win+PrtSc) start with it.
        if (key === 'meta' || key === 'os') {
            metaDownRef.current = true;
            hideContent();
            return;
        }

        if (key === 'printscreen') {
            blockEvent(e);
            handleScreenshotKey('PrintScreen');
            return;
        }
        // Edge web capture (Ctrl+Shift+S), macOS Cmd+Shift+3/4/5.
        if ((e.ctrlKey && e.shiftKey && key === 's') ||
            (e.metaKey && e.shiftKey && ['3', '4', '5', 's'].includes(key))) {
            blockEvent(e);
            handleScreenshotKey(describeShortcut(e));
            return;
        }

        // DevTools (Ctrl+Shift+I/J/C) — blocked silently, before the copy check below.
        if (mod && e.shiftKey && ['i', 'j', 'c'].includes(key)) {
            blockEvent(e);
            return;
        }

        const isClipboardShortcut =
            (mod && ['c', 'v', 'x', 'insert'].includes(key)) ||
            (e.shiftKey && ['insert', 'delete'].includes(key));
        if (isClipboardShortcut) {
            blockEvent(e);
            reportBlockedAction('copyPaste', `Blocked clipboard shortcut ${describeShortcut(e)}.`);
            return;
        }

        if (isPausedRef.current || !lockdownActiveRef.current) return;

        // F12 (DevTools), view source, print, save
        if (key === 'f12' || (mod && ['i', 'j', 'u', 'p', 's'].includes(key))) {
            e.preventDefault();
        }
    }, [hideContent, handleScreenshotKey, reportBlockedAction]);

    const handleKeyUp = useCallback((e) => {
        const key = (e.key || '').toLowerCase();
        if (key === 'meta' || key === 'os') {
            metaDownRef.current = false;
            showContentIfFocused();
            return;
        }
        // Windows delivers PrintScreen to the page on keyup only.
        if (key === 'printscreen') {
            blockEvent(e);
            handleScreenshotKey('PrintScreen');
        }
    }, [handleScreenshotKey, showContentIfFocused]);

    // copy / cut / paste events also cover the browser's Edit menu and any shortcut we missed.
    const handleClipboard = useCallback((e) => {
        blockEvent(e);
        reportBlockedAction('copyPaste', `Blocked ${e.type} action.`);
    }, [reportBlockedAction]);

    const handleDragStart = useCallback((e) => {
        blockEvent(e);
    }, []);

    // Dropping text from another window into an answer box is a paste.
    const handleDrop = useCallback((e) => {
        blockEvent(e);
        reportBlockedAction('copyPaste', 'Blocked drag-and-drop into the exam page.');
    }, [reportBlockedAction]);

    // ── Mount / Unmount ───────────────────────────────────────────────────────

    useEffect(() => {
        // Brief initial delay so the page can render its first dialogs
        // before we start guarding against blur/focus events
        const timer = setTimeout(() => {
            lockdownActiveRef.current = true;
        }, 2500);

        requestFullscreen();

        // Hide the page from the browser's print / "save as PDF".
        const printStyle = document.createElement('style');
        printStyle.setAttribute('data-exam-lockdown', '');
        printStyle.textContent = '@media print { body { visibility: hidden !important; } }';
        document.head.appendChild(printStyle);

        // Window + capture phase: runs before any element handler, so nothing inside the page
        // can stop these events from reaching us.
        const capture = { capture: true };
        const listeners = [
            [document, 'fullscreenchange', handleFullscreenChange],
            [document, 'webkitfullscreenchange', handleFullscreenChange],
            [document, 'mozfullscreenchange', handleFullscreenChange],
            [document, 'msfullscreenchange', handleFullscreenChange],
            [document, 'visibilitychange', handleVisibilityChange],
            [window, 'contextmenu', handleContextMenu, capture],
            [window, 'keydown', handleKeyDown, capture],
            [window, 'keyup', handleKeyUp, capture],
            [window, 'copy', handleClipboard, capture],
            [window, 'cut', handleClipboard, capture],
            [window, 'paste', handleClipboard, capture],
            [window, 'dragstart', handleDragStart, capture],
            [window, 'drop', handleDrop, capture],
            [window, 'blur', handleBlur],
            [window, 'focus', handleFocus],
        ];
        listeners.forEach(([target, type, fn, opts]) => target.addEventListener(type, fn, opts));

        return () => {
            clearTimeout(timer);
            lockdownActiveRef.current = false;
            listeners.forEach(([target, type, fn, opts]) => target.removeEventListener(type, fn, opts));
            printStyle.remove();

            if (isDocumentFullscreen() && document.exitFullscreen) {
                document.exitFullscreen().catch(() => { });
            }
        };
    }, []); // eslint-disable-line react-hooks/exhaustive-deps

    const dismissWarning = useCallback(() => {
        setWarningVisible(false);
        requestFullscreen();
    }, [requestFullscreen]);

    return {
        violations,
        maxViolations,
        warningVisible,
        warningReason,
        isUrgentWarning,
        dismissWarning,
        isFullscreen,
        recordViolation,
        requestFullscreen,
        contentHidden,
    };
};

export default useExamLockdown;
