import {
  setAudioModeAsync,
  useAudioPlayer,
  useAudioPlayerStatus,
  type AudioPlayer,
} from 'expo-audio';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AUDIO_PLAY_LOAD_TIMEOUT_MS } from './constants';

/** Avoid crashing when the native player was already released between renders. */
function safePause(player: AudioPlayer | null | undefined) {
  if (!player) return;
  try {
    player.pause();
  } catch {
    // Player released by expo-audio lifecycle — ignore.
  }
}

function safeReplace(player: AudioPlayer | null | undefined, url: string): boolean {
  if (!player) return false;
  try {
    player.replace(url);
    return true;
  } catch {
    return false;
  }
}

function safePlay(player: AudioPlayer | null | undefined) {
  if (!player) return;
  try {
    player.play();
  } catch {
    // ignore
  }
}

function safeSeekTo(player: AudioPlayer | null | undefined, seconds: number) {
  if (!player) return;
  try {
    void player.seekTo(seconds).catch(() => {});
  } catch {
    // ignore
  }
}

export type SentenceAudioPlayCallbacks = {
  /** Invoked once when the clip finishes playing naturally. */
  onFinish?: (sentenceKey: string) => void;
  /** Invoked when playback fails to start (bad URL, load/buffer timeout). */
  onError?: (sentenceKey: string) => void;
};

/**
 * Single shared MP3 player for sentence audio in the article reader.
 *
 * Call `play(sentenceKey, resolvedUrl)` with an absolute URL from `resolveAudioUrl`.
 * Tapping the same sentence while playing or loading stops playback.
 * Call `warm(resolvedUrl)` while idle to preload a clip the first tap will reuse.
 */
export function useSentenceAudioPlayer() {
  // 100ms status polling keeps the row spinner / playing state (and the
  // auto-play gap, which waits on `didJustFinish`) close to what is audible.
  const player = useAudioPlayer(null, {
    updateInterval: 100,
    keepAudioSessionActive: true,
  });
  const playerRef = useRef(player);
  playerRef.current = player;

  const status = useAudioPlayerStatus(player);
  const statusRef = useRef(status);
  statusRef.current = status;
  /** Absolute URL currently loaded in the shared player (for replay / warm). */
  const loadedUrlRef = useRef<string | null>(null);

  const [playingSentenceKey, setPlayingSentenceKey] = useState<string | null>(null);
  const [loadingSentenceKey, setLoadingSentenceKey] = useState<string | null>(null);
  const [errorSentenceKey, setErrorSentenceKey] = useState<string | null>(null);

  const pendingSentenceKeyRef = useRef<string | null>(null);
  const callbacksRef = useRef<{
    sentenceKey: string;
    callbacks: SentenceAudioPlayCallbacks;
  } | null>(null);
  const playGenerationRef = useRef(0);

  useEffect(() => {
    void setAudioModeAsync({ playsInSilentMode: true });
  }, []);

  const clearActiveSentence = useCallback(() => {
    pendingSentenceKeyRef.current = null;
    callbacksRef.current = null;
    setPlayingSentenceKey(null);
    setLoadingSentenceKey(null);
  }, []);

  const stop = useCallback(() => {
    playGenerationRef.current += 1;
    safePause(playerRef.current);
    clearActiveSentence();
  }, [clearActiveSentence]);

  const failSentence = useCallback(
    (sentenceKey: string) => {
      if (pendingSentenceKeyRef.current !== sentenceKey) return;
      const pendingCallbacks =
        callbacksRef.current?.sentenceKey === sentenceKey
          ? callbacksRef.current.callbacks
          : null;
      setErrorSentenceKey(sentenceKey);
      clearActiveSentence();
      loadedUrlRef.current = null;
      safePause(playerRef.current);
      pendingCallbacks?.onError?.(sentenceKey);
    },
    [clearActiveSentence],
  );

  useEffect(() => {
    const pending = pendingSentenceKeyRef.current;
    if (!pending) return;
    if (status.playing) {
      setPlayingSentenceKey(pending);
      setLoadingSentenceKey(null);
      setErrorSentenceKey((prev) => (prev === pending ? null : prev));
    }
  }, [status.playing]);

  useEffect(() => {
    if (!status.didJustFinish) return;
    const pending = callbacksRef.current;
    clearActiveSentence();
    if (pending) {
      pending.callbacks.onFinish?.(pending.sentenceKey);
    }
  }, [status.didJustFinish, clearActiveSentence]);

  useEffect(() => {
    if (!loadingSentenceKey) return;

    const sentenceKey = loadingSentenceKey;
    const generation = playGenerationRef.current;
    const timeoutId = setTimeout(() => {
      if (playGenerationRef.current !== generation) return;
      if (pendingSentenceKeyRef.current !== sentenceKey) return;
      failSentence(sentenceKey);
    }, AUDIO_PLAY_LOAD_TIMEOUT_MS);

    return () => clearTimeout(timeoutId);
  }, [loadingSentenceKey, failSentence]);

  const play = useCallback(
    (
      sentenceKey: string,
      resolvedUrl: string,
      callbacks?: SentenceAudioPlayCallbacks,
    ) => {
      const url = resolvedUrl.trim();
      if (!url) {
        setErrorSentenceKey(sentenceKey);
        callbacks?.onError?.(sentenceKey);
        return;
      }

      const isSameSentenceActive =
        pendingSentenceKeyRef.current === sentenceKey &&
        (status.playing || status.isBuffering || loadingSentenceKey === sentenceKey);

      if (isSameSentenceActive) {
        stop();
        return;
      }

      playGenerationRef.current += 1;
      pendingSentenceKeyRef.current = sentenceKey;
      callbacksRef.current = callbacks ? { sentenceKey, callbacks } : null;
      setErrorSentenceKey((prev) => (prev === sentenceKey ? null : prev));
      setLoadingSentenceKey(sentenceKey);
      setPlayingSentenceKey(null);

      const activePlayer = playerRef.current;
      if (!activePlayer) return;

      // Same clip already prepared in the player (warm-loaded, paused, or just
      // finished): restart it instead of re-fetching the MP3.
      if (loadedUrlRef.current === url) {
        if (statusRef.current.duration > 0) {
          safeSeekTo(activePlayer, 0);
        }
        safePlay(activePlayer);
        return;
      }

      // `replace` stops whatever was playing; pausing first is a redundant
      // native state transition on the tap path.
      loadedUrlRef.current = safeReplace(activePlayer, url) ? url : null;
      safePlay(activePlayer);
    },
    [status.playing, status.isBuffering, loadingSentenceKey, stop],
  );

  /**
   * Preload a clip into the player without starting playback. No-op while a
   * clip is active, or once something is already loaded (the next tap reuses it
   * via the same-URL replay path in `play`).
   */
  const warm = useCallback((resolvedUrl: string | null | undefined) => {
    const url = (resolvedUrl ?? '').trim();
    if (!url) return;
    if (loadedUrlRef.current === url) return;
    if (pendingSentenceKeyRef.current != null) return;
    const current = statusRef.current;
    if (current.playing || current.isBuffering || current.isLoaded) return;
    const activePlayer = playerRef.current;
    if (!activePlayer) return;
    loadedUrlRef.current = safeReplace(activePlayer, url) ? url : null;
  }, []);

  return {
    playingSentenceKey,
    loadingSentenceKey,
    errorSentenceKey,
    play,
    stop,
    warm,
  };
}
