#!/usr/bin/env node
// Schedule one video a day for the next 7 days, to TikTok and YouTube Shorts, at 18:00 your time.
//
//   npm install @postfree/postfree
//   POSTFREE_API_KEY=pf_... TZ_OFFSET=-05:00 TIKTOK_PRIVACY=PUBLIC_TO_EVERYONE node schedule-week.mjs
//
// Videos must be public URLs (edit CLIPS below). Postfree imports them into your media library.
// TIKTOK_PRIVACY is your choice: PUBLIC_TO_EVERYONE, MUTUAL_FOLLOW_FRIENDS, FOLLOWER_OF_CREATOR or SELF_ONLY.
// Add DRY_RUN=1 to print the plan without creating posts.
// Free plan: 10 posts a month and scheduling up to 7 days ahead, so the 7th day can fall just outside the window.

import { Postfree, PostfreeError } from '@postfree/postfree';

const CLIPS = [
  { url: 'https://example.com/day1.mp4', caption: 'Day 1: how we pack orders #smallbusiness', title: 'How we pack orders' },
  { url: 'https://example.com/day2.mp4', caption: 'Day 2: behind the scenes', title: 'Behind the scenes' },
  // ... up to 7 clips
];

const OFFSET = process.env.TZ_OFFSET ?? 'Z'; // e.g. -05:00, +01:00
const PRIVACY = process.env.TIKTOK_PRIVACY;
const DRY_RUN = process.env.DRY_RUN === '1';
const PRIVACY_OPTIONS = ['PUBLIC_TO_EVERYONE', 'MUTUAL_FOLLOW_FRIENDS', 'FOLLOWER_OF_CREATOR', 'SELF_ONLY'];

const pf = new Postfree();

const channels = await pf.channels();
const tiktok = channels.find((c) => c.network === 'tiktok');
const youtube = channels.find((c) => c.network === 'youtube');
const targets = [tiktok, youtube].filter(Boolean);
if (!targets.length) {
  console.error('Connect TikTok or YouTube in Postfree first.');
  process.exit(1);
}
if (tiktok && !PRIVACY_OPTIONS.includes(PRIVACY)) {
  console.error(`TikTok is connected: set TIKTOK_PRIVACY to one of: ${PRIVACY_OPTIONS.join(', ')} (your choice).`);
  process.exit(1);
}
console.log('Posting to:', targets.map((c) => `${c.network} (${c.name})`).join(', '));

// Day 1 = tomorrow. Dates are built as YYYY-MM-DDT18:00:00<offset>.
const day = (n) => {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-');
};

for (const [i, clip] of CLIPS.slice(0, 7).entries()) {
  const scheduledAt = `${day(i + 1)}T18:00:00${OFFSET}`;
  if (DRY_RUN) {
    console.log(`[dry run] ${scheduledAt}  ${clip.caption}`);
    continue;
  }
  try {
    const media = await pf.importMedia({ url: clip.url });
    const post = await pf.createPost({
      text: clip.caption,
      title: clip.title.slice(0, 100), // YouTube title, max 100 characters
      channelIds: targets.map((c) => c.id),
      mediaIds: [media.id],
      scheduledAt,
      settings: tiktok ? { [tiktok.id]: { privacy: PRIVACY } } : undefined,
    });
    console.log(`${scheduledAt}  ${post.status}  ${post.id}`);
    for (const w of post.warnings ?? []) console.log('  warning:', w);
  } catch (e) {
    if (e instanceof PostfreeError) console.error(`${scheduledAt}  failed (${e.status}): ${e.message}`);
    else throw e;
  }
}
