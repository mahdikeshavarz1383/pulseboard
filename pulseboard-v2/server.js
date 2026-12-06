import express from 'express';
import helmet from 'helmet';
import compression from 'compression';
import Parser from 'rss-parser';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const parser = new Parser({ timeout: 9000, headers: { 'User-Agent': 'PulseBoard/2.0 (+self-hosted dashboard)' } });
const PORT = Number(process.env.PORT || 4100);
const REFRESH = Math.max(10, Number(process.env.POLL_SECONDS || 20));
const NEWS_TTL = Math.max(30, Number(process.env.NEWS_CACHE_SECONDS || 90)) * 1000;
const CRYPTO_TTL = Math.max(10, Number(process.env.CRYPTO_CACHE_SECONDS || 20)) * 1000;
const FOOTBALL_TTL = Math.max(300, Number(process.env.FOOTBALL_CACHE_SECONDS || 900)) * 1000;
const cache = new Map();
const inFlight = new Map();

app.disable('x-powered-by');
app.use(helmet({ contentSecurityPolicy: false, crossOriginEmbedderPolicy: false }));
app.use(compression());
app.use(express.static(path.join(__dirname, 'public'), { maxAge: '1h', etag: true }));

async function cached(key, ttl, fn) {
  const now = Date.now();
  const old = cache.get(key);
  if (old && now - old.at < ttl) return { ...old.value, cached: true, cacheAgeSeconds: Math.round((now-old.at)/1000) };
  if (inFlight.has(key)) return inFlight.get(key);
  const job = (async () => {
    try {
      const value = await fn();
      cache.set(key, { at: Date.now(), value });
      return { ...value, cached: false, cacheAgeSeconds: 0 };
    } catch (error) {
      if (old) return { ...old.value, cached: true, stale: true, warning: 'نمایش آخرین دادهٔ ذخیره‌شده؛ دریافت تازه ناموفق بود.' };
      throw error;
    } finally { inFlight.delete(key); }
  })();
  inFlight.set(key, job);
  return job;
}

async function fetchJson(url, headers = {}) {
  const response = await fetch(url, { headers, signal: AbortSignal.timeout(9000) });
  if (!response.ok) throw new Error(`Provider returned HTTP ${response.status}`);
  return response.json();
}

app.get('/api/health', (_req, res) => res.json({ ok: true, app: 'PulseBoard', version: '2.1.1', time: new Date().toISOString() }));

app.get('/api/crypto', async (_req, res) => {
  try {
    const data = await cached('crypto', CRYPTO_TTL, async () => {
      const q = new URLSearchParams({ vs_currency: 'usd', ids: 'bitcoin,ethereum,solana,binancecoin,ripple,the-open-network', order: 'market_cap_desc', per_page: '6', page: '1', sparkline: 'false', price_change_percentage: '24h' });
      const rows = await fetchJson(`https://api.coingecko.com/api/v3/coins/markets?${q}`);
      return { items: rows.map(x => ({ id:x.id, name:x.name, symbol:x.symbol.toUpperCase(), image:x.image, price:x.current_price, change24h:x.price_change_percentage_24h, marketCap:x.market_cap, volume:x.total_volume })) };
    });
    res.json({ ...data, updatedAt: new Date().toISOString() });
  } catch (e) { res.status(502).json({ error: 'دریافت قیمت رمزارز ناموفق بود.', detail: e.message }); }
});

const FEEDS = [
  { name:'BBC فارسی', category:'iran', url:'https://feeds.bbci.co.uk/persian/rss.xml' },
  { name:'BBC World', category:'world', url:'https://feeds.bbci.co.uk/news/world/rss.xml' },
  { name:'GitHub Blog', category:'tech', url:'https://github.blog/feed/' },
  { name:'Docker Blog', category:'tech', url:'https://www.docker.com/blog/feed/' },
  { name:'Cloudflare Blog', category:'security', url:'https://blog.cloudflare.com/rss/' },
  { name:'TechCrunch', category:'tech', url:'https://techcrunch.com/feed/' }
];

app.get('/api/news', async (_req, res) => {
  try {
    const data = await cached('news', NEWS_TTL, async () => {
      const feedResults = await Promise.allSettled(FEEDS.map(async feed => {
        const parsed = await parser.parseURL(feed.url);
        return (parsed.items || []).slice(0, 15).map(item => ({
          title: item.title || 'بدون عنوان', link: item.link || '', source: feed.name,
          category: feed.category, publishedAt: item.isoDate || item.pubDate || null,
          summary: String(item.contentSnippet || item.content || '').replace(/<[^>]*>/g, '').slice(0, 320)
        }));
      }));
      // GDELT adds a focused Iran/US stream alongside publisher RSS feeds.
      const gdeltResult = await Promise.allSettled([ (async () => {
        const q = new URLSearchParams({ query:'Iran United States', mode:'ArtList', format:'json', maxrecords:'15', sort:'DateDesc' });
        const payload = await fetchJson(`https://api.gdeltproject.org/api/v2/doc/doc?${q}`);
        return (payload.articles || []).map(a => ({ title:a.title || 'بدون عنوان', link:a.url || '', source:a.domain || 'GDELT', category:'iran', publishedAt:a.seendate || null, summary:'' }));
      })() ]);
      const items = feedResults.flatMap(r => r.status === 'fulfilled' ? r.value : []);
      if (gdeltResult[0].status === 'fulfilled') items.push(...gdeltResult[0].value);
      items.sort((a,b) => new Date(b.publishedAt || 0) - new Date(a.publishedAt || 0));
      const sourceNames = [...FEEDS.map(f => f.name), 'GDELT · Iran/US'];
      const failedSources = feedResults.map((r,i) => r.status === 'rejected' ? FEEDS[i].name : null).filter(Boolean);
      if (gdeltResult[0].status === 'rejected') failedSources.push('GDELT · Iran/US');
      return { items: items.slice(0, 85), sources: sourceNames, failedSources };
    });
    res.json({ ...data, updatedAt: new Date().toISOString() });
  } catch (e) { res.status(502).json({ error: 'دریافت خبرها ناموفق بود.', detail: e.message }); }
});

app.get('/api/football', async (_req, res) => {
  const apiKey = process.env.API_FOOTBALL_KEY;
  if (!apiKey) {
    return res.json({
      configured: false,
      provider: 'API-Football',
      items: [],
      message: 'برای فعال‌سازی فوتبال، کلید رایگان API-Football را در API_FOOTBALL_KEY فایل .env قرار بده.'
    });
  }
  try {
    const data = await cached('football-api-football', FOOTBALL_TTL, async () => {
      // One daily-date request per cache window keeps the free 100-requests/day quota safe.
      const date = new Date().toISOString().slice(0, 10);
      const url = new URL('https://v3.football.api-sports.io/fixtures');
      url.searchParams.set('date', date);
      const response = await fetch(url, {
        method: 'GET',
        headers: { 'x-apisports-key': apiKey, 'Accept': 'application/json' },
        signal: AbortSignal.timeout(10000)
      });
      const remaining = response.headers.get('x-ratelimit-requests-remaining');
      if (!response.ok) {
        const body = await response.text().catch(() => '');
        throw new Error(`API-Football HTTP ${response.status}${body ? `: ${body.slice(0, 180)}` : ''}`);
      }
      const payload = await response.json();
      if (payload.errors && Object.keys(payload.errors).length) {
        throw new Error(JSON.stringify(payload.errors).slice(0, 300));
      }
      const items = (payload.response || []).map(row => ({
        competition: row.league?.name || 'مسابقات فوتبال',
        home: row.teams?.home?.name || 'نامشخص',
        away: row.teams?.away?.name || 'نامشخص',
        homeScore: row.goals?.home,
        awayScore: row.goals?.away,
        status: row.fixture?.status?.short || 'NS',
        statusLong: row.fixture?.status?.long || '',
        elapsed: row.fixture?.status?.elapsed ?? null,
        utcDate: row.fixture?.date || null,
        isLive: ['1H','HT','2H','ET','P','LIVE'].includes(row.fixture?.status?.short)
      })).sort((a, b) => new Date(a.utcDate || 0) - new Date(b.utcDate || 0));
      return { configured: true, provider: 'API-Football', items, total: items.length, quotaRemaining: remaining ? Number(remaining) : null };
    });
    res.json({ ...data, updatedAt: new Date().toISOString() });
  } catch (e) {
    res.status(502).json({ configured: true, provider: 'API-Football', error: 'دریافت نتایج فوتبال ناموفق بود.', detail: e.message });
  }
});

app.get('/api/status', (_req,res) => res.json({ version:'2.1.1', pollSeconds:REFRESH, services:{ crypto:'CoinGecko', news:FEEDS.map(f=>f.name), football: Boolean(process.env.API_FOOTBALL_KEY) ? 'API-Football' : false } }));
app.get('*', (_req,res) => res.sendFile(path.join(__dirname,'public','index.html')));
app.listen(PORT, '0.0.0.0', () => console.log(`PulseBoard listening on :${PORT}`));
