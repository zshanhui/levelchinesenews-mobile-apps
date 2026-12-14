import { useCallback, useEffect, useRef, useState } from 'react';
import { resolveAudioUrl } from './api';
import { parseSentenceKey } from './sentenceKeys';
import type { ArticleAudioResponse, AudioPostResponse } from './types';
import { getCachedSentenceAudioEntry } from './useArticleAudio';
import { useCreateSentenceAudio } from './useCreateSentenceAudio';
import type { SentenceAudioPlayCallbacks } from './useSentenceAudioPlayer';

export type UseArticleAutoPlayParams = {
  articleId: string | undefined;
  /** All sentence keys in reading order (including ineligible ones). */
  allSentenceKeys: string[];
  /** Sentence keys the backend can synthesize, in reading order. */
  eligibleSentenceKeys: string[];
  highlightedSentenceKey: string | null;
  articleAudio: ArticleAudioResponse | null | undefined;
  mergeAudioFromPost: ((res: AudioPostResponse) => void) | undefined;
  playSentenceAudio: (
    sentenceKey: string,
    resolvedUrl: string,
    callbacks?: SentenceAudioPlayCallbacks,
  ) => void;
  stopSentenceAudio: () => void;
  /** Highlight + scroll the sentence currently being read; `null` clears selection. */
  onActiveSentenceChange?: (sentenceKey: string | null) => void;
};

/**
 * Continuous "read all" sentence playback:
 * plays eligible sentences in reading order, generating missing audio via POST /audio,
 * prefetching the next sentence while the current one plays, and stopping at the end
 * or when toggled off. Sentences the backend cannot synthesize (too short/long) are skipped.
 */
export function useArticleAutoPlay({
  articleId,
  allSentenceKeys,
  eligibleSentenceKeys,
  highlightedSentenceKey,
  articleAudio,
  mergeAudioFromPost,
  playSentenceAudio,
  stopSentenceAudio,
  onActiveSentenceChange,
}: UseArticleAutoPlayParams) {
  const { createSentenceAudio } = useCreateSentenceAudio();
  const [isAutoPlaying, setIsAutoPlaying] = useState(false);
  /** Sentence currently waiting on POST /audio (shows row spinner). */
  const [generatingSentenceKey, setGeneratingSentenceKey] = useState<string | null>(null);

  const allSentenceKeysRef = useRef(allSentenceKeys);
  allSentenceKeysRef.current = allSentenceKeys;
  const eligibleSentenceKeysRef = useRef(eligibleSentenceKeys);
  eligibleSentenceKeysRef.current = eligibleSentenceKeys;
  const highlightedSentenceKeyRef = useRef(highlightedSentenceKey);
  highlightedSentenceKeyRef.current = highlightedSentenceKey;
  const articleAudioRef = useRef(articleAudio);
  articleAudioRef.current = articleAudio;
  const mergeAudioFromPostRef = useRef(mergeAudioFromPost);
  mergeAudioFromPostRef.current = mergeAudioFromPost;
  const playSentenceAudioRef = useRef(playSentenceAudio);
  playSentenceAudioRef.current = playSentenceAudio;
  const stopSentenceAudioRef = useRef(stopSentenceAudio);
  stopSentenceAudioRef.current = stopSentenceAudio;
  const onActiveSentenceChangeRef = useRef(onActiveSentenceChange);
  onActiveSentenceChangeRef.current = onActiveSentenceChange;
  const articleIdRef = useRef(articleId);
  articleIdRef.current = articleId;
  const createSentenceAudioRef = useRef(createSentenceAudio);
  createSentenceAudioRef.current = createSentenceAudio;

  const autoPlayGenerationRef = useRef(0);
  const autoPlayActiveRef = useRef(false);
  const finishResolverRef = useRef<((completed: boolean) => void) | null>(null);
  /** POST-returned URLs merged into cache but not yet visible in `articleAudio` prop. */
  const freshUrlsRef = useRef<Map<string, string>>(new Map());
  /** Deduplicates POST /audio for the same sentence (prefetch + playback). */
  const inFlightUrlsRef = useRef<Map<string, Promise<string | null>>>(new Map());

  const lookupAudioUrl = useCallback((sentenceKey: string): string | null => {
    const fresh = freshUrlsRef.current.get(sentenceKey);
    if (fresh) return fresh;
    const cached = resolveAudioUrl(
      getCachedSentenceAudioEntry(articleAudioRef.current, sentenceKey)?.audio_url,
    );
    return cached ?? null;
  }, []);

  const fetchAudioUrl = useCallback((sentenceKey: string): Promise<string | null> => {
    const existing = inFlightUrlsRef.current.get(sentenceKey);
    if (existing) return existing;
    const requestArticleId = articleIdRef.current;
    const indices = parseSentenceKey(sentenceKey);
    if (!requestArticleId || !indices) return Promise.resolve(null);

    const promise = (async () => {
      try {
        const res = await createSentenceAudioRef.current({
          articleId: requestArticleId,
          paragraphIndex: indices.paragraphIndex,
          sentenceIndex: indices.sentenceIndex,
          force: false,
        });
        if (articleIdRef.current !== requestArticleId) return null;
        const url = resolveAudioUrl(res.audio_url);
        if (url) {
          freshUrlsRef.current.set(sentenceKey, url);
        }
        mergeAudioFromPostRef.current?.(res);
        return url ?? null;
      } catch {
        return null;
      } finally {
        inFlightUrlsRef.current.delete(sentenceKey);
      }
    })();

    inFlightUrlsRef.current.set(sentenceKey, promise);
    return promise;
  }, []);

  const prefetchSentence = useCallback(
    (sentenceKey: string) => {
      if (lookupAudioUrl(sentenceKey)) return;
      if (inFlightUrlsRef.current.has(sentenceKey)) return;
      void fetchAudioUrl(sentenceKey);
    },
    [fetchAudioUrl, lookupAudioUrl],
  );

  const resolvePendingPlayback = useCallback((completed: boolean) => {
    const resolve = finishResolverRef.current;
    finishResolverRef.current = null;
    resolve?.(completed);
  }, []);

  const playSentenceAndWait = useCallback(
    (sentenceKey: string, url: string): Promise<boolean> =>
      new Promise<boolean>((resolve) => {
        let settled = false;
        const finish = (completed: boolean) => {
          if (settled) return;
          settled = true;
          if (finishResolverRef.current === finish) {
            finishResolverRef.current = null;
          }
          resolve(completed);
        };
        finishResolverRef.current = finish;
        playSentenceAudioRef.current(sentenceKey, url, {
          onFinish: () => finish(true),
          onError: () => finish(false),
        });
      }),
    [],
  );

  const runSequence = useCallback(
    async (startIndex: number) => {
      const generation = ++autoPlayGenerationRef.current;
      autoPlayActiveRef.current = true;
      setIsAutoPlaying(true);
      setGeneratingSentenceKey(null);

      const stopAutoPlay = () => {
        if (autoPlayGenerationRef.current !== generation) return;
        autoPlayActiveRef.current = false;
        setIsAutoPlaying(false);
        setGeneratingSentenceKey(null);
      };

      const keys = eligibleSentenceKeysRef.current;
      for (let i = startIndex; i < keys.length; i += 1) {
        if (autoPlayGenerationRef.current !== generation) return;
        const sentenceKey = keys[i];

        let url = lookupAudioUrl(sentenceKey);
        if (!url) {
          setGeneratingSentenceKey(sentenceKey);
          url = await fetchAudioUrl(sentenceKey);
          if (autoPlayGenerationRef.current !== generation) return;
          setGeneratingSentenceKey(null);
        }
        if (!url) {
          stopAutoPlay();
          return;
        }

        // Warm the next eligible sentence while the current one plays.
        const nextKey = keys[i + 1];
        if (nextKey) {
          prefetchSentence(nextKey);
        }

        if (autoPlayGenerationRef.current !== generation) return;
        onActiveSentenceChangeRef.current?.(sentenceKey);
        const completed = await playSentenceAndWait(sentenceKey, url);
        if (autoPlayGenerationRef.current !== generation) return;
        if (!completed) {
          stopAutoPlay();
          return;
        }
      }

      if (autoPlayGenerationRef.current !== generation) return;
      autoPlayActiveRef.current = false;
      setIsAutoPlaying(false);
      setGeneratingSentenceKey(null);
      // Clear selection at the end so the next tap starts from the beginning again.
      onActiveSentenceChangeRef.current?.(null);
    },
    [fetchAudioUrl, lookupAudioUrl, playSentenceAndWait, prefetchSentence],
  );

  const pauseAutoPlay = useCallback(() => {
    autoPlayGenerationRef.current += 1;
    autoPlayActiveRef.current = false;
    setIsAutoPlaying(false);
    setGeneratingSentenceKey(null);
    resolvePendingPlayback(false);
    stopSentenceAudioRef.current();
  }, [resolvePendingPlayback]);

  const startAutoPlay = useCallback(() => {
    const keys = eligibleSentenceKeysRef.current;
    if (keys.length === 0) return;

    let startIndex = 0;
    const highlighted = highlightedSentenceKeyRef.current;
    if (highlighted) {
      const eligibleIndex = keys.indexOf(highlighted);
      if (eligibleIndex >= 0) {
        startIndex = eligibleIndex;
      } else {
        const highlightedListIndex =
          allSentenceKeysRef.current.indexOf(highlighted);
        const nextEligibleKey = keys.find(
          (key) => allSentenceKeysRef.current.indexOf(key) > highlightedListIndex,
        );
        if (nextEligibleKey) {
          startIndex = keys.indexOf(nextEligibleKey);
        }
      }
    }

    stopSentenceAudioRef.current();
    void runSequence(startIndex);
  }, [runSequence]);

  const toggleAutoPlay = useCallback(() => {
    if (autoPlayActiveRef.current) {
      pauseAutoPlay();
    } else {
      startAutoPlay();
    }
  }, [pauseAutoPlay, startAutoPlay]);

  // Article switch / unmount: cancel loop, release any pending await, clear caches.
  useEffect(() => {
    const freshUrls = freshUrlsRef.current;
    const inFlightUrls = inFlightUrlsRef.current;
    return () => {
      autoPlayGenerationRef.current += 1;
      autoPlayActiveRef.current = false;
      resolvePendingPlayback(false);
      freshUrls.clear();
      inFlightUrls.clear();
    };
  }, [articleId, resolvePendingPlayback]);

  useEffect(() => {
    if (autoPlayActiveRef.current) {
      pauseAutoPlay();
    }
  }, [articleId, pauseAutoPlay]);

  return {
    isAutoPlaying,
    generatingSentenceKey,
    toggleAutoPlay,
    pauseAutoPlay,
  };
}
