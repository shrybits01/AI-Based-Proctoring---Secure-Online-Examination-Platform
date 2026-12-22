import { useEffect, useState } from 'react';
import { Peer } from 'peerjs';
import { getPeerServerOptions } from './thirdEyeConfig';
import { MAX_CONNECTION_RETRIES, formatDelay, retryDelayMs } from 'src/utils/backoff';

const useThirdEye = (enabled = true) => {
  const [desktopPeerId, setDesktopPeerId] = useState(null);
  const [remoteStream, setRemoteStream] = useState(null);
  const [mobileConnected, setMobileConnected] = useState(false);
  const [status, setStatus] = useState('Third Eye is disabled.');
  const [peerError, setPeerError] = useState('');

  useEffect(() => {
    if (!enabled) {
      setDesktopPeerId(null);
      setRemoteStream(null);
      setMobileConnected(false);
      setStatus('Third Eye is disabled for this exam.');
      setPeerError('');
      return undefined;
    }

    setStatus('Connecting to the Third Eye service...');
    let activeCall = null;
    let active = true;
    let remoteTrackKey = null;
    let reconnectAttempts = 0;
    let reconnectTimer = null;
    let peer;
    try {
      peer = new Peer(getPeerServerOptions());
    } catch (error) {
      console.error('Could not initialize Third Eye connection:', error);
      setPeerError(error.message || 'Could not initialize Third Eye.');
      setStatus('Connection failed. Check the browser connection.');
      return undefined;
    }
    setPeerError('');

    const acceptRemoteStream = (stream) => {
      if (!active) return;
      const videoTracks = stream?.getVideoTracks().filter((track) => track.readyState === 'live') || [];
      if (videoTracks.length === 0) {
        remoteTrackKey = null;
        setRemoteStream(null);
        setMobileConnected(false);
        setStatus('Phone connected, starting video...');
        return;
      }
      const trackKey = videoTracks.map((track) => track.id).sort().join(':');
      if (trackKey === remoteTrackKey) return;
      remoteTrackKey = trackKey;
      const liveStream = videoTracks.length === stream.getVideoTracks().length
        ? stream
        : new MediaStream(videoTracks);
      videoTracks.forEach((track) => {
        track.addEventListener('ended', () => {
          if (!active || remoteTrackKey !== trackKey) return;
          remoteTrackKey = null;
          setRemoteStream(null);
          setMobileConnected(false);
          setStatus('Phone camera disconnected. Waiting for the phone to reconnect...');
        }, { once: true });
      });
      setRemoteStream(liveStream);
      setMobileConnected(true);
      setStatus('Phone camera connected and streaming.');
    };

    const scheduleReconnect = () => {
      if (!active || reconnectTimer || !peer.disconnected) return;
      if (reconnectAttempts >= MAX_CONNECTION_RETRIES) {
        setStatus('Could not reach the Third Eye service. Refresh the exam page to try again.');
        return;
      }
      reconnectAttempts += 1;
      const delay = retryDelayMs(reconnectAttempts);
      setStatus(`Connection lost. Reconnecting in ${formatDelay(delay)} (attempt ${reconnectAttempts}/${MAX_CONNECTION_RETRIES})...`);
      reconnectTimer = window.setTimeout(() => {
        reconnectTimer = null;
        if (active && peer.disconnected && !peer.destroyed) peer.reconnect();
      }, delay);
    };

    // The phone's video is peer-to-peer: it keeps running while the signalling server is away
    // (e.g. a backend restart), so a signalling drop alone must not drop the room stream.
    const callIsLive = () => ['connected', 'completed']
      .includes(activeCall?.peerConnection?.iceConnectionState);

    peer.on('open', (id) => {
      if (!active) return;
      window.clearTimeout(reconnectTimer);
      reconnectTimer = null;
      reconnectAttempts = 0;
      setDesktopPeerId(id);
      setPeerError('');
      setStatus(callIsLive() && remoteTrackKey
        ? 'Phone camera connected and streaming.'
        : 'Waiting for the phone to scan the QR code...');
    });

    peer.on('call', (call) => {
      if (!active) {
        call.close();
        return;
      }
      activeCall = call;
      setStatus('Phone connected, starting video...');
      call.answer();

      call.on('stream', acceptRemoteStream);
      call.on('close', () => {
        if (!active) return;
        remoteTrackKey = null;
        setRemoteStream(null);
        setMobileConnected(false);
        setStatus('Phone camera disconnected. Waiting for the phone to reconnect...');
      });
      call.on('error', (error) => {
        if (!active) return;
        console.error('Third Eye call failed:', error);
        remoteTrackKey = null;
        setRemoteStream(null);
        setMobileConnected(false);
        setStatus('Third Eye video connection failed.');
      });

      const connection = call.peerConnection;
      if (connection) {
        connection.addEventListener('track', () => {
          if (!active) return;
          const videoTracks = connection.getReceivers()
            .map((receiver) => receiver.track)
            .filter((track) => track?.kind === 'video' && track.readyState === 'live');
          if (videoTracks.length > 0) acceptRemoteStream(new MediaStream(videoTracks));
        });
        connection.addEventListener('iceconnectionstatechange', () => {
          if (!active) return;
          const state = connection.iceConnectionState;
          if (state === 'failed') {
            remoteTrackKey = null;
            setRemoteStream(null);
            setMobileConnected(false);
            setStatus('Phone video connection failed. Waiting for the phone to reconnect...');
          } else if (state === 'disconnected') {
            remoteTrackKey = null;
            setRemoteStream(null);
            setMobileConnected(false);
            setStatus('Phone video interrupted. Waiting for the phone to reconnect...');
          }
        });
      }
    });

    peer.on('disconnected', () => {
      if (!active) return;
      if (!callIsLive()) {
        remoteTrackKey = null;
        setRemoteStream(null);
        setMobileConnected(false);
      }
      setPeerError('Signalling server disconnected.');
      scheduleReconnect();
    });
    peer.on('close', () => {
      if (!active) return;
      remoteTrackKey = null;
      setRemoteStream(null);
      setMobileConnected(false);
      setStatus('Connection closed. Refresh the exam page to retry Third Eye.');
      setPeerError('PeerJS connection closed.');
    });
    peer.on('error', (error) => {
      if (!active) return;
      console.error('Third Eye peer error:', error);
      setPeerError(error.message || error.type || 'Unknown PeerJS error.');
      if (callIsLive()) {
        // Signalling problem only; the room video keeps flowing ('disconnected' handles the retry).
        scheduleReconnect();
        return;
      }
      remoteTrackKey = null;
      setRemoteStream(null);
      setMobileConnected(false);
      setStatus(`Connection failed: ${error.message || error.type || 'unknown error'}`);
      scheduleReconnect();
    });

    return () => {
      active = false;
      window.clearTimeout(reconnectTimer);
      activeCall?.close();
      peer.destroy();
    };
  }, [enabled]);

  return { desktopPeerId, remoteStream, mobileConnected, status, peerError };
};

export default useThirdEye;
