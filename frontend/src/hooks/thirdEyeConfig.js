export const getThirdEyeIceServers = () => {
  const iceServers = [{ urls: 'stun:stun.l.google.com:19302' }];
  const turnUrls = process.env.REACT_APP_TURN_URL
    ?.split(',')
    .map((url) => url.trim())
    .filter(Boolean);
  const username = process.env.REACT_APP_TURN_USERNAME;
  const credential = process.env.REACT_APP_TURN_CREDENTIAL;

  if (turnUrls?.length && username && credential) {
    iceServers.push({ urls: turnUrls, username, credential });
  }
  return iceServers;
};

export const getPeerServerOptions = () => ({
  host: window.location.hostname,
  port: window.location.port
    ? Number(window.location.port)
    : (window.location.protocol === 'https:' ? 443 : 80),
  path: '/peerjs',
  secure: window.location.protocol === 'https:',
  config: { iceServers: getThirdEyeIceServers() },
});
