import {
  clipboardArticleUrlLabel,
  extractSupportedArticleUrl,
  isSupportedArticleUrl,
} from './clipboardArticleUrl';

describe('isSupportedArticleUrl', () => {
  it('accepts article URLs from the four parse sites', () => {
    expect(
      isSupportedArticleUrl('https://www.zaobao.com/finance/china/story20260215-8503556'),
    ).toBe(true);
    expect(
      isSupportedArticleUrl('https://www.zaobao.com.sg/news/world/story20260311-8713547'),
    ).toBe(true);
    expect(
      isSupportedArticleUrl('https://m.thepaper.cn/newsDetail_forward_32915900'),
    ).toBe(true);
    expect(isSupportedArticleUrl('https://m.huanqiu.com/article/4abc')).toBe(true);
    expect(
      isSupportedArticleUrl('https://www.worldjournal.com/wj/story/123/456'),
    ).toBe(true);
  });

  it('rejects homepages and other hosts', () => {
    expect(isSupportedArticleUrl('https://www.zaobao.com')).toBe(false);
    expect(isSupportedArticleUrl('https://www.zaobao.com/news/singapore')).toBe(false);
    expect(isSupportedArticleUrl('https://www.thepaper.cn')).toBe(false);
    expect(isSupportedArticleUrl('https://example.com/story20260215-8503556')).toBe(false);
    expect(isSupportedArticleUrl('https://user:pass@www.zaobao.com/a/story20260215-1')).toBe(
      false,
    );
  });
});

describe('clipboardArticleUrlLabel', () => {
  it('keeps the site and the last path part', () => {
    expect(
      clipboardArticleUrlLabel(
        'https://www.zaobao.com/finance/china/story20260215-8503556',
      ),
    ).toBe('zaobao.com/..../story20260215-8503556');
    expect(
      clipboardArticleUrlLabel(
        'https://www.zaobao.com.sg/news/world/story20260311-8713547?ref=1',
      ),
    ).toBe('zaobao.com.sg/..../story20260311-8713547');
    expect(
      clipboardArticleUrlLabel('https://m.thepaper.cn/newsDetail_forward_32915900'),
    ).toBe('thepaper.cn/newsDetail_forward_32915900');
  });
});

describe('extractSupportedArticleUrl', () => {
  it('returns the first supported article URL in mixed text', () => {
    const text =
      'see https://www.zaobao.com and https://www.zaobao.com/news/world/story20260311-8713547?ref=1';
    expect(extractSupportedArticleUrl(text)).toBe(
      'https://www.zaobao.com/news/world/story20260311-8713547?ref=1',
    );
  });

  it('returns null when nothing matches', () => {
    expect(extractSupportedArticleUrl(null)).toBeNull();
    expect(extractSupportedArticleUrl('no link here')).toBeNull();
  });
});
