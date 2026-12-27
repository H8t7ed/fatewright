// Protection for the host PC when the app is shared (online link or Wi-Fi). The online link already hides
// the PC's address and Cloudflare absorbs floods before they reach it; this guards the app itself:
//   - a request budget per visitor (429 "slow down" past it), the host on this PC is never limited
//   - a lockout after repeated wrong codes (stops guessing the session code)
//   - a cap on live connections per visitor and on people waiting to join
//   - security headers, and timeouts against connections that send slowly on purpose
"use strict";

const buckets = new Map(); // visitor -> { tokens, at }
const failures = new Map(); // visitor -> { n, first, blockedUntil }
const RATE = 40, BURST = 120; // requests per second, and how many in a quick burst
const FAIL_LIMIT = 8, FAIL_WINDOW = 10 * 60e3, BLOCK_FOR = 15 * 60e3;
let blockedTotal = 0;

// Who is this? Through the online link, Cloudflare tells us the real visitor; on Wi-Fi it's the socket.
function visitor(req) {
  const socketIp = String(req.socket.remoteAddress || "?");
  const loopback = socketIp === "127.0.0.1" || socketIp === "::1" || socketIp === "::ffff:127.0.0.1";
  // Only the local Cloudflare tunnel proxy may supply a visitor address. Direct LAN clients
  // can choose arbitrary forwarded headers, so key their limits to the socket instead.
  if (loopback && req.headers["cf-ray"] && req.headers["cf-connecting-ip"])
    return String(req.headers["cf-connecting-ip"]).split(",")[0].trim();
  return socketIp;
}

function allow(req, isHost) {
  if (isHost) return { ok: true };
  const v = visitor(req);
  const f = failures.get(v);
  if (f && f.blockedUntil > Date.now()) return { ok: false, status: 429, error: "Too many wrong codes: wait 15 minutes and try again." };
  const now = Date.now();
  const b = buckets.get(v) || { tokens: BURST, at: now };
  b.tokens = Math.min(BURST, b.tokens + ((now - b.at) / 1000) * RATE);
  b.at = now;
  if (b.tokens < 1) { buckets.set(v, b); blockedTotal++; return { ok: false, status: 429, error: "Too many requests: slow down." }; }
  b.tokens -= 1;
  buckets.set(v, b);
  return { ok: true };
}

function wrongCode(req) {
  const v = visitor(req);
  const now = Date.now();
  const f = failures.get(v) || { n: 0, first: now, blockedUntil: 0 };
  if (now - f.first > FAIL_WINDOW) { f.n = 0; f.first = now; }
  f.n++;
  if (f.n >= FAIL_LIMIT) { f.blockedUntil = now + BLOCK_FOR; f.n = 0; f.first = now; }
  failures.set(v, f);
}

const HEADERS = {
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "no-referrer",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
  "Content-Security-Policy": "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https:; media-src 'self' blob: https:; frame-src https://www.youtube-nocookie.com https://www.youtube.com https://player.vimeo.com https://streamable.com https://medal.tv; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
};

function harden(server) {
  server.headersTimeout = 20000; // a visitor has 20 s to send the request headers
  server.requestTimeout = 120000; // and 2 minutes for a whole request (big scans included)
  server.keepAliveTimeout = 10000;
  server.maxHeadersCount = 100;
}

// tidy old entries now and then
setInterval(() => {
  const now = Date.now();
  for (const [k, b] of buckets) if (now - b.at > 60e3) buckets.delete(k);
  for (const [k, f] of failures) if (f.blockedUntil < now && now - f.first > FAIL_WINDOW) failures.delete(k);
}, 60e3).unref();

module.exports = { allow, wrongCode, visitor, HEADERS, harden, stats: () => ({ blocked: blockedTotal, lockedOut: [...failures.values()].filter((f) => f.blockedUntil > Date.now()).length }) };
