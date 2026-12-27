import type { Format } from './formate';
import { kuenftige, monatJahr, type Termin } from './termine';
export { standText } from './termine';
export type { Termin };

export type Feed =
  | { ok: true; events: Termin[]; stand: Date; quelle: string }
  | { ok: false; events: []; stand: null; quelle: string };

/** FEED_URL_PATER_BROWN usw. überschreibt die Feed-Adresse eines Stücks (Test, Staging). */
export function feedUrl(f: Format) {
  const key = 'FEED_URL_' + f.id.toUpperCase().replace(/[^A-Z0-9]+/g, '_');
  return process.env[key] || (import.meta.env[key] as string | undefined) || f.data.feed?.url;
}

async function load(f: Format): Promise<Feed> {
  const url = feedUrl(f);
  if (!url) return { ok: false, events: [], stand: null, quelle: '' };
  try {
    const r = await fetch(url, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(8000) });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const j = await r.json();
    const now = new Date();
    const events = kuenftige(j, f, now);
    if (!events.length) throw new Error('keine künftigen Termine');
    const gen = j.generated ? new Date(j.generated) : null;
    return { ok: true, events, stand: gen && !isNaN(+gen) ? gen : now, quelle: url };
  } catch (err) {
    // Fallback: Build bricht nicht ab; ohne Feed zeigt der Block den Hinweis und den Link zur Terminseite des Stücks.
    console.warn(`[termine] ${f.id}: Feed ${url} nicht verfügbar (${(err as Error).message}) – Fallback aktiv.`);
    return { ok: false, events: [], stand: null, quelle: url };
  }
}

const cache = new Map<string, Promise<Feed>>();
/** Einmal pro Build und Stück abrufen. */
export const getFeed = (f: Format) => { if (!cache.has(f.id)) cache.set(f.id, load(f)); return cache.get(f.id)!; };

/** Termine mehrerer Stücke zusammengeführt. ok, sobald mindestens ein Feed Termine liefert. */
export async function getFeeds(formate: Format[]): Promise<Feed> {
  const feeds = await Promise.all(formate.map(getFeed));
  const ok = feeds.filter((f): f is Extract<Feed, { ok: true }> => f.ok);
  if (!ok.length) return { ok: false, events: [], stand: null, quelle: '' };
  const events = ok.flatMap(f => f.events).sort((a, b) => +a.start - +b.start);
  const stand = new Date(Math.min(...ok.map(f => +f.stand)));
  return { ok: true, events, stand, quelle: ok.map(f => f.quelle).join(', ') };
}

/** Platzhalter für den Fließtext: {{termine_anzahl}}, {{letzter_termin_monat_jahr}}, {{naechster_termin}} (ohne abgesagte Termine) */
export function platzhalter(f: Feed) {
  if (!f.ok) return null;
  const ev = f.events.filter(e => !e.abgesagt);
  if (!ev.length) return null;
  const first = ev[0], last = ev[ev.length - 1];
  return {
    termine_anzahl: ev.length,
    letzter_termin_monat_jahr: monatJahr(last.start),
    naechster_termin: `${first.dt} ${first.city}`,
  };
}
