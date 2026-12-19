// data.js — the "data layer".
//
// TEACHING POINT: this file is the only place that knows where posts come
// from. Today it generates seed posts in memory. In a real production app
// you would replace getPostsPage() with a database query (e.g. Prisma:
//
//   prisma.post.findMany({
//     take: limit + 1,
//     cursor: cursor ? { id: cursor } : undefined,
//     skip: cursor ? 1 : 0,
//     orderBy: { id: 'desc' },
//   })
//
// ) and the image URLs would point at object storage + a CDN
// (e.g. S3 + CloudFront) instead of picsum.photos. The API route and the
// front end would not need to change at all. That separation is the point.

// Deterministic pseudo-random generator (seeded) so every restart produces
// the same feed — useful in class, everyone sees the same posts.
function mulberry32(seed) {
  return function () {
    seed |= 0; seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const AUTHORS = [
  'ava.codes', 'marcus.dev', 'priya.builds', 'kenji.jpeg', 'sofia.ui',
  'liam.ships', 'nadia.data', 'tom.hacks', 'mei.designs', 'omar.cloud',
];

const CAPTIONS = [
  'Golden hour did not disappoint today.',
  'Shipped it. Finally.',
  'Coffee first, code second.',
  'This view never gets old.',
  'Weekend project progress!',
  'Found this spot by accident.',
  'Debugging with a view.',
  'Small wins count too.',
  'Nature > notifications.',
  'Day 30 of building in public.',
  'The light was perfect for exactly one minute.',
  'Refactored everything. No regrets. (Some regrets.)',
];

const TOTAL_POSTS = 20000;

function generatePosts() {
  const rand = mulberry32(42);
  const posts = [];
  const now = Date.now();
  for (let id = TOTAL_POSTS; id >= 1; id--) {
    const author = AUTHORS[Math.floor(rand() * AUTHORS.length)];
    posts.push({
      id,
      author,
      // picsum.photos gives a stable photo per seed — good enough for
      // teaching; production would serve user uploads from storage/CDN.
      //
      // Responsive images: we return BOTH a ready-made imageUrl (the
      // default/fallback, 600x600) and the imageSeed, so the front end
      // can build a srcset of several sizes from the same photo
      // (.../400/400, .../600/600, .../900/900) and let the browser
      // pick the smallest one that still looks sharp on that device.
      // picsum generates each size on the fly from the seed. In
      // production you would NOT resize on request like this: at upload
      // time the server (or a CDN image service) generates and stores
      // the size variants once, and the API returns those variant URLs
      // directly — e.g. imageVariants: [{ width: 400, url: ... }, ...].
      // The front-end code would barely change; it just reads the URLs
      // instead of constructing them.
      imageSeed: `feed${id}`,
      imageUrl: `https://picsum.photos/seed/feed${id}/600/600`,
      caption: CAPTIONS[Math.floor(rand() * CAPTIONS.length)],
      likes: Math.floor(rand() * 500),
      // Newest post first: higher id = more recent timestamp.
      createdAt: new Date(now - (TOTAL_POSTS - id) * 37 * 60 * 1000).toISOString(),
    });
  }
  return posts; // already sorted newest-first (id descending)
}

const POSTS = generatePosts();
const KNOWN_IDS = new Set(POSTS.map((p) => p.id));

// Cursor pagination.
//
// The client sends the id of the last post it already has ("cursor") and
// we return the next `limit` posts older than that. We fetch limit + 1
// rows: if the extra row exists, there is another page, and nextCursor is
// the id of the last post we are returning. If not, nextCursor is null —
// the client knows the feed has ended without an extra empty request.
//
// Why cursor instead of offset (?page=3 / LIMIT 10 OFFSET 20)?
// With offset, if a new post is inserted at the top while the user is
// scrolling, every row shifts down one position, so the next page repeats
// a post the user already saw (and can skip one at the boundary). A
// cursor pins the position to a specific row id, so inserts at the top
// do not disturb pages the user is already walking through. It is also
// faster on a real database: OFFSET forces the DB to scan and discard
// rows; a cursor jumps straight to the row.
function getPostsPage(cursor, limit) {
  const startIndex = cursor === null
    ? 0
    : POSTS.findIndex((p) => p.id === cursor) + 1;
  const slice = POSTS.slice(startIndex, startIndex + limit + 1);
  const hasMore = slice.length > limit;
  const posts = hasMore ? slice.slice(0, limit) : slice;
  return {
    posts,
    nextCursor: hasMore ? posts[posts.length - 1].id : null,
  };
}

function isKnownCursor(id) {
  return KNOWN_IDS.has(id);
}

module.exports = { getPostsPage, isKnownCursor, TOTAL_POSTS };
