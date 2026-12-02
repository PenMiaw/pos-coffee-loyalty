// POS COFFEE app — /api/* proxy (Vercel serverless version).
// Same job as the original server's proxyApi: forwards every /api/* call
// to the SHARED shop data service, so this app and the other app always
// see the same members, stamps, receipts and redemptions.
// Set SHOP_API_URL in the Vercel project settings to the shop-api
// project's public URL, e.g. https://pos-coffee-shop-api.vercel.app
// (no trailing slash). Zero dependencies — plain fetch.

const SHOP_API_URL = (process.env.SHOP_API_URL || '').replace(/\/+$/, '');

module.exports = async (req, res) => {
  if (req.method === 'OPTIONS') {
    res.writeHead(204, { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET,POST,DELETE', 'Access-Control-Allow-Headers': 'Content-Type' });
    return res.end();
  }
  if (!SHOP_API_URL) {
    res.writeHead(502, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ ok: false, error: 'Shop data service is not set up yet. Set SHOP_API_URL in this project.' }));
  }
  try {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = Buffer.concat(chunks);
    const upstream = await fetch(SHOP_API_URL + req.url, {
      method: req.method,
      headers: { 'Content-Type': req.headers['content-type'] || 'application/json' },
      body: ['GET', 'HEAD'].includes(req.method) ? undefined : body,
    });
    const text = await upstream.text();
    res.writeHead(upstream.status, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
    res.end(text);
  } catch (e) {
    res.writeHead(502, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: false, error: 'Shop data service is not reachable. Check SHOP_API_URL.' }));
  }
};
