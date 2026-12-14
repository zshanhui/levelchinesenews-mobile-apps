import {
  isSentenceAudioEligible,
  MAX_SENTENCE_AUDIO_WORDS,
  MIN_SENTENCE_AUDIO_WORDS,
} from './sentenceAudioEligibility';
import type { Sentence } from './types';

function makeSentence(wordCount: number, text = '测试句子'): Sentence {
  return {
    f: text,
    w: Array.from({ length: wordCount }, () => ({ t: '词' })),
  };
}

describe('isSentenceAudioEligible', () => {
  it('accepts sentences inside the backend 8–100 word range', () => {
    expect(isSentenceAudioEligible(makeSentence(MIN_SENTENCE_AUDIO_WORDS))).toBe(true);
    expect(isSentenceAudioEligible(makeSentence(MAX_SENTENCE_AUDIO_WORDS))).toBe(true);
    expect(isSentenceAudioEligible(makeSentence(20))).toBe(true);
  });

  it('rejects sentences that are too short or too long', () => {
    expect(isSentenceAudioEligible(makeSentence(MIN_SENTENCE_AUDIO_WORDS - 1))).toBe(false);
    expect(isSentenceAudioEligible(makeSentence(MAX_SENTENCE_AUDIO_WORDS + 1))).toBe(false);
  });

  it('rejects empty sentence text even when word segments exist', () => {
    expect(isSentenceAudioEligible(makeSentence(10, '   '))).toBe(false);
  });
});
