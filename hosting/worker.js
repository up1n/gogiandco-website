// Runs when no file matches the address (opens folders, answers "not found") and for the website's film clips.
// All other files are served without it.
const NOT_FOUND = '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Page not found</title><body style="font:18px/1.5 sans-serif;text-align:center;padding:20vh 1rem"><p>We can\'t find that page.</p><p><a href="/">Go to Gogi &amp; Co.</a></p>';

// iPhones ask for a video in pieces and won't play it if the whole file comes back. Cloudflare's file hosting always sends the whole file.
async function clip(req, env) {
  const headers = new Headers(req.headers), want = /^bytes=(\d*)-(\d*)$/.exec(headers.get('range') || ''), ifRange = headers.get('if-range');
  headers.delete('range');
  if (want) { headers.delete('if-none-match'); headers.delete('if-modified-since'); }
  const res = await env.ASSETS.fetch(new Request(req.url, { method: req.method, headers })), out = new Headers(res.headers);
  if (res.ok) out.set('accept-ranges', 'bytes');
  if (res.status !== 200 || req.method !== 'GET' || !want || (!want[1] && !want[2]) || (ifRange && ifRange !== res.headers.get('etag'))) return new Response(res.body, { status: res.status, headers: out });
  const body = await res.arrayBuffer(), size = body.byteLength;
  const start = want[1] ? +want[1] : Math.max(0, size - +want[2]), end = want[1] && want[2] ? Math.min(+want[2], size - 1) : size - 1;
  out.delete('content-length');
  if (start > end) { out.set('content-range', `bytes */${size}`); return new Response(null, { status: 416, headers: out }); }
  out.set('content-range', `bytes ${start}-${end}/${size}`);
  return new Response(body.slice(start, end + 1), { status: 206, headers: out });
}

export default {
  async fetch(req, env) {
    if ((req.method === 'GET' || req.method === 'HEAD') && /^\/film\/[^/]+\.mp4$/.test(new URL(req.url).pathname)) return clip(req, env);
    const url = new URL(req.url), folder = url.pathname.endsWith('/'), page = new URL(url);
    page.pathname += folder ? 'index.html' : '/index.html';
    const res = await env.ASSETS.fetch(new Request(page, req));
    if (res.status === 404) return new Response(req.method === 'HEAD' ? null : NOT_FOUND, { status: 404, headers: { 'content-type': 'text/html; charset=utf-8' } });
    if (folder) return res;
    url.pathname = url.pathname.replace(/^\/+/, '/') + '/';
    return Response.redirect(url, 301);
  },
};
