// app.js — infinite-scroll feed, vanilla JavaScript, no framework.
//
// The four ideas to take away:
//   1. Cursor pagination — ask the server for "the next 10 posts after
//      the last one I have", not "page 3".
//   2. IntersectionObserver — let the browser tell us when the user is
//      near the bottom, instead of listening to every scroll event.
//   3. In-flight guard — never fire two page requests at once, or the
//      same page can be appended twice.
//   4. textContent, never innerHTML with server data — captions and
//      usernames are user-generated text; inserting them as HTML is how
//      XSS (cross-site scripting) happens.
//   5. Responsive images (srcset/sizes) — offer the browser several
//      sizes of each photo and let it download only the one that fits
//      the screen. Pagination limits HOW MANY posts load; srcset
//      limits HOW BIG each photo is.

const feedEl = document.getElementById('feed');
const sentinelEl = document.getElementById('sentinel');
const spinnerEl = document.getElementById('spinner');
const statusTextEl = document.getElementById('status-text');
const retryBtn = document.getElementById('retry');

const PAGE_SIZE = 10;

let nextCursor = null; // id of last post received; null before page 1... see below
let started = false;   // have we loaded the first page yet?
let loading = false;   // in-flight guard
let finished = false;  // server said nextCursor: null

function setStatus(text) {
  statusTextEl.textContent = text;
}

function timeAgo(isoString) {
  const minutes = Math.max(1, Math.round((Date.now() - new Date(isoString)) / 60000));
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.round(hours / 24)}d ago`;
}

// Build one post card with DOM methods. Every piece of server text goes
// through textContent, so a caption like "<script>alert(1)</script>" is
// displayed as harmless text instead of running. That is the XSS lesson:
// innerHTML trusts the data; textContent never does.
function createPostCard(post) {
  const card = document.createElement('article');
  card.className = 'post';

  const header = document.createElement('div');
  header.className = 'post-header';

  const avatar = document.createElement('div');
  avatar.className = 'avatar';
  avatar.textContent = post.author.charAt(0);

  const meta = document.createElement('div');
  const authorEl = document.createElement('div');
  authorEl.className = 'author';
  authorEl.textContent = post.author;
  const timeEl = document.createElement('div');
  timeEl.className = 'timestamp';
  timeEl.textContent = timeAgo(post.createdAt);
  meta.append(authorEl, timeEl);
  header.append(avatar, meta);

  const img = document.createElement('img');
  img.className = 'post-image';
  img.alt = `Photo by ${post.author}`;

  // Responsive images: srcset + sizes.
  //
  // srcset lists the SAME photo at several widths. The "400w" part is a
  // width descriptor: it tells the browser "this file is 400 pixels
  // wide" — it is a fact about the file, not an instruction. Here we
  // build the URLs from the seed the API returned; in production the
  // API would return ready-made variant URLs from storage/CDN (see
  // data.js), and this code would just join them into the same string.
  //
  // sizes tells the browser how wide the image will actually be
  // DISPLAYED, before layout happens: our feed column is at most 520px
  // wide (see .feed in styles.css) and the image fills it, so on a
  // phone the image is 100vw (the full screen width), and on anything
  // wider it stops at 520px. Keep this in sync with the CSS — if the
  // column width changes and sizes does not, the browser picks the
  // wrong file (too small = blurry, too big = wasted data).
  //
  // How the browser chooses: it multiplies the displayed width from
  // sizes by the devicePixelRatio (retina phones are 2x-3x, so a 390px
  // phone screen wants roughly a 780-1170px image to look sharp), then
  // picks the smallest srcset candidate that is at least that big. It
  // may also factor in network speed / data-saver settings. The win:
  // a phone on mobile data no longer downloads the same huge file as a
  // desktop — exactly how Instagram avoids sending a 1080px photo to a
  // small screen on a slow connection. Note the choice is the
  // browser's, not ours: srcset/sizes are hints, and the browser may
  // reuse a larger image it already has cached after a resize.
  img.srcset = [400, 600, 900]
    .map((w) => `https://picsum.photos/seed/${post.imageSeed}/${w}/${w} ${w}w`)
    .join(', ');
  img.sizes = '(max-width: 520px) 100vw, 520px';

  // src stays as the fallback: browsers too old to understand srcset
  // ignore it and load this 600px version, so the feed still works
  // everywhere. (Set srcset/sizes BEFORE src in real markup so the
  // browser does not start downloading the fallback first; with
  // createElement nothing loads until the node is in the document and
  // lazy-loading triggers, but the order is a good habit.)
  img.src = post.imageUrl;

  // loading="lazy": the browser only downloads the image when it is near
  // the viewport. On a feed of hundreds of photos this saves huge
  // amounts of mobile data and makes first paint much faster.
  img.loading = 'lazy';
  // decoding="async": decode the image off the main thread so a big
  // photo does not block scrolling or taps while it renders.
  img.decoding = 'async';
  // width/height attributes give the browser the aspect ratio before
  // the file arrives, reserving the right space (no layout shift).
  // These describe the image's proportions, not its display size —
  // CSS still controls how wide it actually renders.
  img.width = 600;
  img.height = 600;

  const body = document.createElement('div');
  body.className = 'post-body';

  const likesEl = document.createElement('p');
  likesEl.className = 'likes';
  likesEl.textContent = `${post.likes.toLocaleString()} likes`;

  const captionEl = document.createElement('p');
  captionEl.className = 'caption';
  const captionAuthor = document.createElement('span');
  captionAuthor.className = 'author';
  captionAuthor.textContent = post.author;
  captionEl.append(captionAuthor, document.createTextNode(post.caption));

  body.append(likesEl, captionEl);
  card.append(header, img, body);
  return card;
}

async function loadNextPage() {
  // In-flight guard + end-of-feed guard. IntersectionObserver can fire
  // several times in quick succession (fast scroll, resize, the sentinel
  // staying visible after a short page loads). Without this check you
  // get duplicate requests and duplicated posts — try removing it and
  // watching the Network tab (README exercise 3).
  if (loading || finished) return;
  loading = true;
  spinnerEl.hidden = false;
  retryBtn.hidden = true;
  setStatus('');

  const params = new URLSearchParams({ limit: String(PAGE_SIZE) });
  if (started && nextCursor !== null) params.set('cursor', String(nextCursor));

  // AbortController gives the fetch a timeout. Without one, a hung
  // connection leaves the spinner turning forever and the guard above
  // blocks all future loads — the feed is dead until refresh.
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10_000);

  try {
    const res = await fetch(`/api/posts?${params}`, { signal: controller.signal });
    if (!res.ok) {
      // fetch only rejects on network failure, NOT on HTTP error status.
      // A 400/500 response still "succeeds" — you must check res.ok.
      throw new Error(`Server responded ${res.status}`);
    }
    const data = await res.json();

    // Append the whole page in one DOM operation via a fragment, so the
    // browser reflows once instead of once per card.
    const fragment = document.createDocumentFragment();
    for (const post of data.posts) fragment.appendChild(createPostCard(post));
    feedEl.appendChild(fragment);

    started = true;
    nextCursor = data.nextCursor;
    if (nextCursor === null) {
      finished = true;
      setStatus("You're all caught up — end of feed.");
      observer.disconnect();
    }
  } catch (err) {
    // Network failure, timeout, or HTTP error: show a retry button
    // instead of failing silently. nextCursor is unchanged, so retrying
    // re-requests exactly the page that failed — no gaps, no duplicates.
    console.error(err);
    setStatus('Could not load posts. Check your connection and try again.');
    retryBtn.hidden = false;
  } finally {
    clearTimeout(timeout);
    loading = false;
    spinnerEl.hidden = true;
  }
}

retryBtn.addEventListener('click', loadNextPage);

// IntersectionObserver: the browser watches the sentinel element and
// calls us when it enters (or nears) the viewport. rootMargin: '400px'
// starts loading 400px BEFORE the sentinel is actually visible, so the
// next page is usually ready before the user reaches the bottom — no
// visible pause. Compare with the old way: a scroll event listener
// firing dozens of times per second, doing layout maths on the main
// thread, janking the scroll it is trying to measure.
const observer = new IntersectionObserver(
  (entries) => {
    if (entries.some((entry) => entry.isIntersecting)) loadNextPage();
  },
  { rootMargin: '400px' }
);
observer.observe(sentinelEl);

// Load the first page immediately; the observer handles the rest. (On a
// tall screen the sentinel may still be visible after page 1, in which
// case the observer fires again and keeps filling until it is pushed
// off-screen — exactly the behaviour we want.)
loadNextPage();
