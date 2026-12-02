// POS COFFEE — shop API health check (/api/health, also / and /health).
const store = require('./_store');

module.exports = async (req, res) => {
  try {
    const db = await store.load();
    res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
    res.end(JSON.stringify({ ok: true, service: 'pos-coffee-shop-api', shopName: db.settings.shopName, persistent: store.isPersistent() }));
  } catch (e) {
    res.writeHead(500, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: false, error: String(e.message || e) }));
  }
};
