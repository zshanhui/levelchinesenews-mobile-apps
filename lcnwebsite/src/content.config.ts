import { defineCollection, z } from 'astro:content';
import { glob } from 'astro/loaders';

/** Allowed `postType` values in blog frontmatter. */
const blogPostTypeEnum = z.enum(['news', 'htlarticle', 'newslesson', 'podcast']);

const blog = defineCollection({
  loader: glob({ base: './src/content/blog', pattern: '**/*.{md,mdx}' }),
  schema: z.object({
    title: z.string(),
    titleEn: z.string().optional(),
    description: z.string(),
    descriptionEn: z.string().optional(),
    pubDate: z.date(),
    draft: z.boolean().optional().default(false),
    lastUpdatedAt: z.date().optional(),
    postType: blogPostTypeEnum.default('news'),
    series: z.string().optional(),
    episode: z.number().optional(),
    level: z.string().optional(),
    duration: z.string().optional(),
    audioUrl: z.string().optional(),
    audioUrlSlow: z.string().optional(),
    audioBytes: z.number().optional(),
    slowRate: z.string().optional(),
    tags: z.array(z.string()).optional(),
    tier: z.number().min(1).max(3).optional(),
    sourceUrl: z.string().url().optional(),
    sourceName: z.string().optional(),
    relatedEpisode: z.number().optional(),
  }),
});

const about = defineCollection({
  loader: glob({ base: './src/content/about', pattern: '*.md' }),
  schema: z.object({
    title: z.string(),
    description: z.string(),
  }),
});

const legal = defineCollection({
  loader: glob({ base: './src/content/legal', pattern: '*.md' }),
  schema: z.object({
    title: z.string(),
    description: z.string(),
    lastUpdated: z.string(),
  }),
});

export const collections = {
  blog,
  about,
  legal,
};
