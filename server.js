// server.js — Express API + static front end for the infinite-scroll feed.
//
// Production-safety measures are marked with [SAFETY] comments. This is
// hardened teaching code, not a complete production system — see the
// README for what is deliberately left out (auth, database, uploads).

const path = require('path');
const express = require('express');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const { getPostsPage, isKnownCursor } = require('./data');
const calculateRouter = require('./routes/calculate');

const app = express();


// [SAFETY] Security headers: stops clickjacking (X-Frame-Options),
// MIME-sniffing, and other browser-level tricks. One line, whole category
// of attacks reduced. Note: helmet's default Content-Security-Policy only
// allows images from our own origin, so we must explicitly allow
// picsum.photos (and its CDN redirect target, fastly.picsum.photos) or
// the browser will block every photo. In production you would list your
// own image CDN here instead.
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      ...helmet.contentSecurityPolicy.getDefaultDirectives(),
      'img-src': ["'self'", 'data:', 'https://picsum.photos', 'https://fastly.picsum.photos'],
    },
  },
}));

// [SAFETY] Cap request body size. Without a limit, an attacker can POST a
// 500 MB JSON payload and exhaust server memory (denial of service).
// This API is read-only, but the habit is worth building.
app.use(express.json({ limit: '10kb' }));

app.use('/api', calculateRouter); 

// Serve the front end (public/index.html, styles.css, app.js).
app.use(express.static(path.join(__dirname, 'public')));

// [SAFETY] Rate limiting on the API: max 120 requests per minute per IP.
// A scrolling user makes maybe one request every few seconds; anything
// far beyond that is scraping or abuse. Note: this counter lives in this
// process's memory, so with multiple server instances each has its own
// count — real production moves this to Redis or the platform edge.
const apiLimiter = rateLimit({
  windowMs: 60_000,
  max: 120,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many requests, please slow down' },
});
app.use('/api', apiLimiter);

// GET /api/posts?cursor=<id>&limit=<n>
//
// Response: { posts: [...], nextCursor: <id|null> }
//   - No cursor  -> first page (newest posts).
//   - nextCursor -> pass this back as ?cursor= to get the next page.
//   - nextCursor null -> end of feed.
//
// [SAFETY] Never trust query parameters. Everything in the URL is a
// string typed by whoever sent the request, so validate and clamp:
//   - limit: must be a positive integer; clamped to 1..50 so nobody can
//     ask for limit=1000000 and make the server serialise the whole
//     database in one response.
//   - cursor: must be an integer id that actually exists; anything else
//     is a 400, not a crash and not a silent wrong page.
app.get('/api/posts', (req, res) => {
  const { cursor, limit } = req.query;

  let parsedLimit = 10; // default page size
  if (limit !== undefined) {
    if (!/^\d+$/.test(limit)) {
      return res.status(400).json({ error: 'limit must be a positive integer' });
    }
    parsedLimit = Math.min(50, Math.max(1, Number(limit)));
  }

  let parsedCursor = null;
  if (cursor !== undefined) {
    if (!/^\d+$/.test(cursor) || !isKnownCursor(Number(cursor))) {
      return res.status(400).json({ error: 'cursor must be a valid post id' });
    }
    parsedCursor = Number(cursor);
  }

  const page = getPostsPage(parsedCursor, parsedLimit);
  res.json(page);
});

// Unknown API routes get a JSON 404 (not Express's default HTML page),
// so the front end's fetch error handling sees a consistent shape.
app.use('/api', (req, res) => {
  res.status(404).json({ error: 'Not found' });
});

// [SAFETY] JSON error handler. Without it, Express's default handler can
// send stack traces to the client — file paths, library versions, code
// logic: free reconnaissance for an attacker. Log the real error
// server-side; send the client a generic message.
app.use((err, req, res, next) => {
  console.error(err);
  res.status(err.status || 500).json({ error: 'Something went wrong' });
});

// Only start listening when run directly (`node server.js`). Serverless
// platforms (Vercel) import the app object instead; long-running hosts
// (Render) run it directly. One codebase, both deployment styles.
if (require.main === module) {
  const port = process.env.PORT || 3000;
  app.listen(port, () => {
    console.log(`Infinite feed running at http://localhost:${port}`);
  });
}
module.exports = app;
