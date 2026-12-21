import type { APIRoute } from 'astro';
import { getCollection } from 'astro:content';

const SITE_ORIGIN = 'https://levelchinese.app';
const FEED_PATH = '/podcasts/rss.xml';

function xmlEscape(value: string) {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

function cdata(value: string) {
  return `<![CDATA[${value.replaceAll(']]>', ']]]]><![CDATA[>')}]]>`;
}

function itunesDuration(value?: string) {
  if (!value) return undefined;
  const parts = value.split(':').map((n) => parseInt(n, 10));
  if (parts.some((n) => Number.isNaN(n))) return undefined;
  const [h, m, s] = parts.length === 3 ? parts : [0, parts[0], parts[1] ?? 0];
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export const GET: APIRoute = async () => {
  const posts = (await getCollection('blog'))
    .filter((entry) => !entry.data.draft && entry.data.postType === 'podcast')
    .sort((a, b) => (b.data.episode ?? 0) - (a.data.episode ?? 0));

  const items = posts
    .map((post) => {
      const slug = post.id.replace(/\.(md|mdx)$/i, '');
      const link = `${SITE_ORIGIN}/podcasts/${slug}`;
      const title = post.data.titleEn
        ? `${post.data.titleEn} (${post.data.title})`
        : post.data.title;
      const description = post.data.descriptionEn ?? post.data.description;
      const duration = itunesDuration(post.data.duration);
      const enclosure = post.data.audioUrl
        ? `\n      <enclosure url="${xmlEscape(post.data.audioUrl)}" length="${post.data.audioBytes ?? 0}" type="audio/mpeg" />`
        : '';
      const durationTag = duration ? `\n      <itunes:duration>${duration}</itunes:duration>` : '';
      const episodeTag =
        post.data.episode != null
          ? `\n      <itunes:episode>${post.data.episode}</itunes:episode>`
          : '';
      const keywords = post.data.tags?.length
        ? `\n      <itunes:keywords>${xmlEscape(post.data.tags.join(', '))}</itunes:keywords>`
        : '';

      return `    <item>
      <title>${xmlEscape(title)}</title>
      <link>${link}</link>
      <guid isPermaLink="true">${link}</guid>
      <pubDate>${post.data.pubDate.toUTCString()}</pubDate>
      <description>${cdata(description)}</description>
      <itunes:summary>${cdata(description)}</itunes:summary>
      <itunes:title>${cdata(post.data.titleEn ?? post.data.title)}</itunes:title>${enclosure}${durationTag}${episodeTag}${keywords}
    </item>`;
    })
    .join('\n');

  const lastBuild = posts[0]?.data.lastUpdatedAt ?? posts[0]?.data.pubDate;
  const body = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"
  xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd"
  xmlns:atom="http://www.w3.org/2005/Atom">
  <channel>
    <title>中文新闻慢慢听 · LevelChinese News</title>
    <link>${SITE_ORIGIN}/podcasts</link>
    <atom:link href="${SITE_ORIGIN}${FEED_PATH}" rel="self" type="application/rss+xml" />
    <language>zh-cn</language>
    <description>${cdata('A learner-facing Chinese podcast in simple Chinese (HSK 4–5): one real news story per episode, two hosts, and at most ten new words, each explained and drilled twice.')}</description>
    <copyright>Copyright @ 2026 WuweiLabs</copyright>
    <lastBuildDate>${(lastBuild ?? new Date()).toUTCString()}</lastBuildDate>
    <itunes:author>WuweiLabs</itunes:author>
    <itunes:type>episodic</itunes:type>
    <itunes:explicit>false</itunes:explicit>
    <itunes:owner>
      <itunes:name>WuweiLabs</itunes:name>
      <itunes:email>contact@levelchinese.app</itunes:email>
    </itunes:owner>
    <itunes:category text="Education">
      <itunes:category text="Language Learning" />
    </itunes:category>
    <itunes:image href="${SITE_ORIGIN}/images/podcast-cover.jpg" />
    <image>
      <url>${SITE_ORIGIN}/images/podcast-cover.jpg</url>
      <title>中文新闻慢慢听 · LevelChinese News</title>
      <link>${SITE_ORIGIN}/podcasts</link>
    </image>
${items}
  </channel>
</rss>
`;

  return new Response(body, {
    headers: {
      'Content-Type': 'application/rss+xml; charset=utf-8',
    },
  });
};
