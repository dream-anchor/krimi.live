import { eventStatus, kuenftige, monatJahr, standText, zeilenArt, type Stueck, type Termin } from '../src/lib/termine';

// 1. www.krimi.live → krimi.live (301), Pfad und Query bleiben erhalten.
// 2. Seiten mit Terminliste: Termine beim Aufruf aus den Feeds einsetzen, vergangene fallen weg.
// Läuft vor den statischen Dateien; alle anderen Anfragen gehen unverändert weiter.
export async function onRequest({ request, next, waitUntil }: any): Promise<Response> {
  const url = new URL(request.url);
  if (url.hostname === 'www.krimi.live') {
    url.hostname = 'krimi.live';
    return Response.redirect(url.toString(), 301);
  }
  if (request.method !== 'GET' || !(url.pathname === '/' || url.pathname.startsWith('/formate/'))) return next();

  // Ohne If-None-Match: Der ETag der statischen Datei sagt nichts über den Stand der Termine.
  const frisch = new Request(request);
  frisch.headers.delete('if-none-match');
  frisch.headers.delete('if-modified-since');
  const res: Response = await next(frisch);
  if (!res.ok || !res.headers.get('content-type')?.includes('text/html')) return res;

  const html = await res.text();
  const headers = new Headers(res.headers);
  headers.delete('content-length');
  let neu = html;
  try {
    neu = await mitTerminen(html, waitUntil);
    headers.delete('etag');
  } catch (err) {
    console.error('[termine]', err);
  }
  return new Response(neu, { status: res.status, headers });
}

const FRISCH = 600, RESERVE = 7 * 86400;

/** Feed-Antwort, 10 Minuten zwischengespeichert; bei Ausfall die letzte gute Antwort (bis 7 Tage). */
async function feedLaden(feed: string, waitUntil: (p: Promise<unknown>) => void): Promise<{ daten: any; stand: Date } | null> {
  const cache = (caches as any).default as Cache;
  const key = new Request('https://krimi.live/__termine-cache?feed=' + encodeURIComponent(feed));
  const alt = await cache.match(key).then(r => r?.json() as Promise<{ daten: any; stand: number }> | undefined).catch(() => undefined);
  if (alt && Date.now() - alt.stand < FRISCH * 1000) return { daten: alt.daten, stand: new Date(alt.stand) };
  try {
    const r = await fetch(feed, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(4000) });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const daten = await r.json(), stand = Date.now();
    waitUntil(cache.put(key, new Response(JSON.stringify({ daten, stand }), { headers: { 'content-type': 'application/json', 'cache-control': `public, max-age=${RESERVE}` } })));
    return { daten, stand: new Date(stand) };
  } catch (err) {
    console.warn(`[termine] Feed ${feed} nicht verfügbar: ${(err as Error).message}`);
    return alt ? { daten: alt.daten, stand: new Date(alt.stand) } : null;
  }
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const span = (html: string, name: string, text: string) =>
  html.replace(new RegExp(`(<span ${name}[^>]*>)[^<]*`), (_, auf) => auf + esc(text));

async function mitTerminen(html: string, waitUntil: (p: Promise<unknown>) => void): Promise<string> {
  const block = html.match(/<!--termine-vorlagen-->([\s\S]*?)<!--\/termine-vorlagen-->/);
  const json = block?.[1].match(/<script[^>]*data-termine[^>]*>([\s\S]*?)<\/script>/);
  if (!block || !json) return html;
  const { anzahl, stuecke } = JSON.parse(json[1]) as { anzahl: number; stuecke: Stueck[] };
  const vorlagen = new Map([...block[1].matchAll(/<template data-zeile="([^"]+)"[^>]*>([\s\S]*?)<\/template>/g)].map(m => [m[1], m[2]]));

  const now = new Date();
  const feeds = (await Promise.all(stuecke.map(async s => {
    const f = s.data.feed?.url ? await feedLaden(s.data.feed.url, waitUntil) : null;
    return f && { stand: f.stand, events: kuenftige(f.daten, s, now) };
  }))).filter(f => !!f);
  const events = feeds.flatMap(f => f.events).sort((a, b) => +a.start - +b.start);
  const sichtbar = events.slice(0, anzahl);

  const zeile = (e: Termin) => {
    const werte: Record<string, string> = { wann: `${e.wd} ${e.dt}${e.t ? `, ${e.t} Uhr` : ''}`, datum: e.dt, titel: e.format.titel, stadt: e.city, ort: e.venue, url: e.url };
    return vorlagen.get(zeilenArt(e))!.replace(/\{\{(\w+)\}\}/g, (_, k) => esc(werte[k] ?? ''));
  };
  const liste = sichtbar.length ? sichtbar.map(zeile).join('') : vorlagen.get('hinweis')!;

  let neu = html.replace(block[0], '').replace(/<!--termine-->[\s\S]*?<!--\/termine-->/, () => liste);
  const gueltig = events.filter(e => !e.abgesagt);
  if (gueltig.length) {
    neu = span(neu, 'data-termin-anzahl', String(gueltig.length));
    neu = span(neu, 'data-termin-bis', monatJahr(gueltig[gueltig.length - 1].start));
    neu = span(neu, 'data-termin-stand', standText(new Date(Math.min(...feeds.map(f => +f.stand)))));
  }

  // TheaterEvent im JSON-LD: Ensemble und Veranstalter aus dem Build, Termin, Ort und Ticketlink aus dem Feed.
  return neu.replace(/(<script type="application\/ld\+json">)([\s\S]*?)(<\/script>)/, (_, auf, ld, zu) => {
    const doc = JSON.parse(ld);
    const muster = new Map<string, any>(doc['@graph'].filter((n: any) => n['@type'] === 'TheaterEvent').map((n: any) => [n.name, n]));
    const theater = sichtbar.filter(e => muster.has(e.format.titel)).map(e => {
      const { doorTime: _d, ...basis } = muster.get(e.format.titel);
      return { ...basis, startDate: e.startDate, eventStatus: eventStatus(e),
        location: { '@type': 'Place', name: e.venue, address: { '@type': 'PostalAddress', addressLocality: e.city, addressCountry: e.country || undefined } },
        offers: { '@type': 'Offer', url: e.url, ...(e.price != null && e.currency ? { price: e.price, priceCurrency: e.currency } : {}) },
        ...(e.doorTime ? { doorTime: e.doorTime } : {}) };
    });
    doc['@graph'] = [...doc['@graph'].filter((n: any) => n['@type'] !== 'TheaterEvent'), ...theater];
    return auf + JSON.stringify(doc).replace(/</g, '\\u003c') + zu;
  });
}
