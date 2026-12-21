import { bigint, index, integer, jsonb, pgTable, text } from 'drizzle-orm/pg-core';

export const connectChannels = pgTable('pasargad_connect_channels', {
  id: text('id').primaryKey(),
  username: text('username').notNull().unique(),
  title: text('title').notNull(),
  description: text('description'),
  status: text('status').notNull().default('active'),
  avatarUrl: text('avatar_url'),
  subscribers: bigint('subscribers', { mode: 'number' }),
  route: text('route'),
  postCount: integer('post_count').notNull().default(0),
  lastSyncAt: bigint('last_sync_at', { mode: 'number' }),
  lastError: text('last_error'),
  createdAt: bigint('created_at', { mode: 'number' }).notNull(),
  updatedAt: bigint('updated_at', { mode: 'number' }).notNull(),
});

export const connectPosts = pgTable(
  'pasargad_connect_posts',
  {
    id: text('id').primaryKey(),
    channelId: text('channel_id').notNull(),
    externalId: text('external_id').notNull(),
    text: text('text').notNull().default(''),
    caption: text('caption').notNull().default(''),
    publishedAt: bigint('published_at', { mode: 'number' }).notNull(),
    media: jsonb('media').$type<unknown[]>().notNull().default([]),
    views: text('views'),
    forwardedFrom: text('forwarded_from'),
    replyTo: jsonb('reply_to').$type<{ author?: string; text?: string; url?: string } | null>(),
    link: text('link'),
    createdAt: bigint('created_at', { mode: 'number' }).notNull(),
  },
  (table) => [index('pasargad_connect_posts_channel_idx').on(table.channelId, table.publishedAt)],
);
