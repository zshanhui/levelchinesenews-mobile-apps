import type { Sentence } from './types';

/**
 * Mirrors backend TTS validation in `article_audio_creation.py`
 * (`MIN_AUDIO_SENTENCE_WORDS` / `MAX_AUDIO_SENTENCE_WORDS`): `POST /audio`
 * rejects sentences outside this inclusive segmented-word count range.
 */
export const MIN_SENTENCE_AUDIO_WORDS = 8;
export const MAX_SENTENCE_AUDIO_WORDS = 100;

/** True when the backend can generate audio for this sentence. */
export function isSentenceAudioEligible(sentence: Sentence): boolean {
  const wordCount = sentence.w?.length ?? 0;
  if (wordCount < MIN_SENTENCE_AUDIO_WORDS || wordCount > MAX_SENTENCE_AUDIO_WORDS) {
    return false;
  }
  return Boolean(sentence.f?.trim());
}
