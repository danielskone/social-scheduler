// "Only on this Mac": some things (reading a folder on the Mac's disk, like the bulk import
// from ~/Movies/Trinity VDOS) must never work from the public web address, from the iPhone,
// or from a customer's copy on the sign-up site.
//
// The public addresses (Tailscale Funnel, Cloudflare) forward to programs on this same Mac, so
// such a request can arrive from 127.0.0.1 too. That's why the address alone isn't trusted:
// any sign of a forwarder (its headers), a customer copy, or a page name other than localhost
// means "not on this Mac". A web page open in another tab can't use it either (Origin check).
const config = require('./config');

const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
const FORWARDED = ['x-forwarded-for', 'x-forwarded-host', 'x-forwarded-proto', 'x-real-ip', 'forwarded', 'cf-connecting-ip', 'cf-ray',
  'tailscale-funnel-request', 'tailscale-user-login', 'x-vp-tenant-key', 'x-vp-user', 'via'];
const LOCAL_HOST = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i;

function onThisMac(req) {
  if (config.tenantKey || process.env.TENANT_KEY) return false; // a copy behind the sign-up site
  if (process.env.FOLDER_IMPORT === 'off') return false;
  if (!LOOPBACK.has(req.socket?.remoteAddress)) return false;
  if (FORWARDED.some((h) => req.headers[h] !== undefined)) return false;
  if (!LOCAL_HOST.test(String(req.headers.host || ''))) return false;
  const origin = req.headers.origin;
  if (origin && origin !== 'null') {
    let host = '';
    try { host = new URL(origin).host; } catch { return false; }
    if (!LOCAL_HOST.test(host)) return false;
  }
  return true;
}

// Express middleware: anything else gets "not found", as if the feature isn't there.
function onlyOnThisMac(req, res, next) {
  if (onThisMac(req)) return next();
  res.status(404).json({ error: 'This only works on the Mac itself. Open http://localhost:3000 on the iMac.' });
}

module.exports = { onThisMac, onlyOnThisMac };
