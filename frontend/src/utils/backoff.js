// Retry delays for the Third Eye connection (phone and desktop): quick first retries so a short
// drop recovers in about a second, then a try every 2 s. Waits are capped at 2 s because a longer
// cap made recovery slower than the old fixed 3 s (measured: a 4.5 s backend restart took 7.5 s
// to recover with waits growing to 4 s). 15 tries cover about 27 s.
const RETRY_DELAYS_MS = [500, 1000];
const MAX_RETRY_DELAY_MS = 2000;

export const MAX_CONNECTION_RETRIES = 15;

// attempt is 1-based (the first retry is attempt 1).
export const retryDelayMs = (attempt) =>
  RETRY_DELAYS_MS[Math.max(0, attempt - 1)] ?? MAX_RETRY_DELAY_MS;

export const formatDelay = (ms) => (ms < 1000 ? `${ms / 1000} s` : `${Math.round(ms / 1000)} s`);
