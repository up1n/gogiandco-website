// Runs only when no file matches the address: opens folders and answers "not found". Files are served without it.
const NOT_FOUND = '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Page not found</title><body style="font:18px/1.5 sans-serif;text-align:center;padding:20vh 1rem"><p>We can\'t find that page.</p><p><a href="/">Go to Gogi &amp; Co.</a></p>';

export default {
  async fetch(req, env) {
    const url = new URL(req.url), folder = url.pathname.endsWith('/'), page = new URL(url);
    page.pathname += folder ? 'index.html' : '/index.html';
    const res = await env.ASSETS.fetch(new Request(page, req));
    if (res.status === 404) return new Response(req.method === 'HEAD' ? null : NOT_FOUND, { status: 404, headers: { 'content-type': 'text/html; charset=utf-8' } });
    if (folder) return res;
    url.pathname = url.pathname.replace(/^\/+/, '/') + '/';
    return Response.redirect(url, 301);
  },
};
