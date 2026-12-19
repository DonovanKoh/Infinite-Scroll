# Infinite Feed — async loading & cursor pagination (FED teaching example)

An Instagram-like feed: vanilla HTML/CSS/JavaScript on the front end, an
Express server on the back end. Posts load on demand as the user scrolls,
10 at a time, from a JSON API. The code is commented throughout — read it
in this order: `public/app.js`, `server.js`, `data.js`.

## How to run locally

You need [Node.js](https://nodejs.org) (v18 or newer; `node --watch`
needs v18.11+).

```bash
cd infinite-feed
npm install
npm run dev        # auto-restarts when you edit server files
# or: node server.js
```

Then open <http://localhost:3000> in your browser. Shrink the window (or
use your phone on the same Wi-Fi via your computer's IP) to see the
mobile layout. Stop the server with **Ctrl+C**.

**Windows / PowerShell notes**

- In PowerShell, `curl` is an alias for `Invoke-WebRequest`. Use
  `curl.exe` for the test commands below.
- If you get `EADDRINUSE`, something else is on port 3000. Stop it, or
  run on another port: `$env:PORT=3001; node server.js`
  (macOS/Linux: `PORT=3001 node server.js`).
- If `npm install` says it cannot find `package.json`, you are in the
  wrong folder — `cd` into `infinite-feed` first.

Try the API directly:

```bash
curl.exe "http://localhost:3000/api/posts?limit=3"
curl.exe "http://localhost:3000/api/posts?limit=3&cursor=82"   # next page
curl.exe "http://localhost:3000/api/posts?cursor=abc"          # -> 400
curl.exe "http://localhost:3000/api/posts?limit=9999"          # clamped to 50
```

## How the pagination works

`GET /api/posts?cursor=<id>&limit=<n>` returns:

```json
{ "posts": [ ... ], "nextCursor": 74 }
```

- No `cursor` → the newest page.
- `nextCursor` is the id of the last post in this page; send it back as
  `?cursor=` to get the next page.
- `nextCursor: null` → end of feed. The server fetches `limit + 1` rows
  internally so it knows whether another page exists without the client
  making an extra empty request.

**Why cursor pagination instead of page numbers / offset?**
With `?page=3` (SQL `LIMIT 10 OFFSET 20`), if someone posts a new photo
while you are scrolling, every row shifts down one — the next page then
repeats a post you already saw, and one can be skipped at the boundary.
A cursor pins your position to a specific post id, so new posts at the
top never disturb the pages you are walking through. It is also faster
on a real database: `OFFSET` makes the database scan and discard rows;
a cursor jumps straight to the row. Instagram, Twitter/X, and most
large feeds paginate this way.

**How the front end knows to load more:** an invisible "sentinel" div
sits after the feed. `IntersectionObserver` watches it and fires when it
comes within 400px of the viewport, so the next page starts loading
*before* the user reaches the bottom. This replaces the old pattern of
listening to scroll events and doing position maths dozens of times per
second on the main thread (which causes janky scrolling).

## Responsive images: `srcset` and `sizes`

Pagination limits *how many* posts load; responsive images limit *how
big* each photo is. Every post image offers the browser three sizes of
the same photo:

```js
img.srcset = 'https://picsum.photos/seed/feed84/400/400 400w, '
           + 'https://picsum.photos/seed/feed84/600/600 600w, '
           + 'https://picsum.photos/seed/feed84/900/900 900w';
img.sizes = '(max-width: 520px) 100vw, 520px';
img.src = post.imageUrl; // 600px fallback for old browsers
```

- **`srcset`** lists candidate files. `400w` is a *width descriptor* —
  a fact about the file ("this one is 400px wide"), not an instruction.
- **`sizes`** tells the browser how wide the image will be *displayed*
  before layout: our feed column caps at 520px (`.feed` in
  `styles.css`), so on a phone the image is `100vw`, otherwise `520px`.
  Keep `sizes` in sync with the CSS or the browser picks wrong.
- **The browser chooses.** It multiplies the displayed width by the
  `devicePixelRatio` (retina phones are 2×–3×, so a 390px screen wants
  a ~780–1170px file to look sharp) and downloads the smallest
  candidate that covers it — possibly factoring in network speed or
  data-saver settings too. A phone on mobile data no longer downloads
  the same file as a desktop. The choice is a hint, not a command:
  after a resize the browser may keep a larger image it already cached.
- **`src` remains the fallback** for browsers that do not understand
  `srcset`, and `loading="lazy"` + `decoding="async"` + fixed
  `aspect-ratio` still apply on top.

Here the API returns an `imageSeed` and the front end constructs the
size URLs, because picsum resizes on the fly. In production the server
or CDN generates and stores the variants once at upload time, and the
API returns the variant URLs directly — the front-end code barely
changes (see the comments in `data.js` and `public/app.js`).

## Production-safety checklist

Each measure in the code, and the problem it prevents:

| Measure | Where | Prevents |
|---|---|---|
| `helmet()` security headers | `server.js` | Clickjacking, MIME-sniffing, other browser-level tricks |
| CSP `img-src` allowlist | `server.js` | Loading images/scripts from arbitrary origins; note we had to explicitly allow the image host or the browser blocks every photo |
| `express.json({ limit: '10kb' })` | `server.js` | Memory-exhaustion DoS via giant request bodies |
| Rate limit 120 req/min/IP on `/api` | `server.js` | Scraping and abuse loops |
| Query validation: cursor must be a real post id, limit clamped 1–50 | `server.js` | Crashes on junk input; `limit=1000000` forcing the server to serialise the whole database |
| JSON error handler, generic message | `server.js` | Stack traces leaking file paths, library versions, and code logic to attackers |
| JSON 404 for unknown API routes | `server.js` | Inconsistent error shapes breaking client error handling |
| `textContent` instead of `innerHTML` for post data | `public/app.js` | XSS — a caption containing `<script>…` is shown as text, never executed |
| In-flight guard (`loading` flag) | `public/app.js` | Duplicate requests and duplicated posts when the observer fires repeatedly |
| Fetch timeout via `AbortController` | `public/app.js` | A hung connection leaving the spinner (and the guard) stuck forever |
| `res.ok` check | `public/app.js` | Treating HTTP 400/500 as success — `fetch` only rejects on network failure |
| Retry button, cursor unchanged on failure | `public/app.js` | Silent dead feed; retry re-requests exactly the failed page, no gaps/dupes |
| `loading="lazy"` + fixed `aspect-ratio` | `public/app.js`, `styles.css` | Downloading hundreds of off-screen photos; layout jumping as images arrive |
| `srcset`/`sizes` responsive images | `public/app.js`, `data.js` | Sending desktop-sized photos to phones — wasted mobile data and slow feeds on slow connections |

## What is deliberately NOT production-complete

This is hardened *teaching* code. A real production feed also needs:

- **Authentication & ownership** — anyone can read this feed; there are
  no accounts, sessions, or per-user feeds. This is the biggest gap.
- **A real database** — posts are generated in memory in `data.js` and
  vanish on restart. The data layer is a separate module precisely so
  you can swap `getPostsPage()` for a Prisma query without touching the
  route or the front end (example query is in the `data.js` comments).
- **Real image uploads** — photos come from picsum.photos. Production
  uploads go to object storage (e.g. S3) served via a CDN, with file
  type/size validation and image resizing on upload.
- **Distributed rate limiting** — the counter is per-process memory;
  multiple server instances each count separately. Production uses
  Redis or the platform edge.
- **Likes/comments writes, moderation, caching, HTTPS** (the host
  usually terminates TLS), logging/monitoring, and tests.

## Classroom exercises

1. **Add a Like button.** `POST /api/posts/:id/like` that increments the
   count and returns the new total. Validate the id (400/404), whitelist
   what the client can change (only the like count — never accept a
   whole post object back; that is mass assignment), and update the DOM
   optimistically, rolling back if the request fails.
2. **Break pagination on purpose.** Switch the API to offset pagination
   (`?page=`), add a "new post" button that inserts at the top, scroll,
   and watch a post repeat. Then explain why the cursor version does
   not have the bug.
3. **Remove the in-flight guard.** Comment out the `loading` check in
   `app.js`, throttle the network in DevTools (Network tab → Slow 4G),
   scroll fast, and count the duplicate requests and duplicated posts.
   Put the guard back.
4. **XSS demo.** Change a caption in `data.js` to
   `<img src=x onerror=alert(1)>`. It displays as harmless text. Now
   render captions with `innerHTML` instead of `textContent` and see
   what happens. (Undo it afterwards.)
5. **Skeleton screens.** Replace the spinner with grey placeholder cards
   while a page loads, matching the card dimensions so nothing shifts.
6. **Swap in Prisma.** Replace the in-memory array in `data.js` with a
   SQLite + Prisma `Post` model, keeping the same
   `getPostsPage(cursor, limit)` signature. Nothing else should change.
7. **Watch `srcset` choose.** Open DevTools → Network tab, filter by
   Img, and reload: note which size (`400`, `600`, or `900`) each photo
   loads at. Toggle the device toolbar to a phone (and change the
   device pixel ratio), hard-reload (disable cache), and compare.
   Then resize the window wider/narrower and reload again. Bonus:
   throttle to Slow 4G and see whether the browser picks a smaller
   candidate. Finally, break it: change `sizes` to `100px` and observe
   the blurry result — that is what happens when `sizes` disagrees
   with the CSS.
