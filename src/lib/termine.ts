// Reine Terminlogik ohne Astro und Node: genutzt beim Build (feed.ts) und beim Seitenaufruf (functions/_middleware.ts).

/** Was die Terminlogik von einem Stück braucht. */
export interface Stueck { id: string; data: { name: string; titel: string; links: { termine: string }; feed?: { url?: string } } }

/** Ein Termin aus einem Feed, normalisiert. Keine Termine im Code – nur, was die Feeds der Stücke liefern. */
export interface Termin {
  start: Date; startDate: string; doorTime: string | null;
  wd: string; dt: string; t: string | null;   // t = null: Feed liefert nur das Datum
  city: string; venue: string; country: string; url: string;
  price?: number; currency?: string;
  abgesagt: boolean; verschoben: boolean;
  format: { slug: string; name: string; titel: string };
}
const STATUS = (s: unknown) => String(s ?? '').toLowerCase();

const TICKETCORNER = 'https://www.ticketcorner.ch/artist/pater-brown-das-live-hoerspiel/';
/** Buchbare Event-URL (nicht der generische Eventim-Künstlerlink) – gleiche Regel wie paterbrown.com/src/lib/constants.ts */
const buchbar = (u?: string | null) => !!u && /^https?:\/\//.test(u) && !u.includes('eventim.de/noapp/artist/');
const telHref = (phone?: string | null) => {
  const c = (phone ?? '').replace(/[^\d+]/g, '');
  const intl = c.startsWith('+') ? c : c.startsWith('00') ? '+' + c.slice(2) : c.startsWith('0') ? '+49' + c.slice(1) : '';
  return intl.length >= 8 ? `tel:${intl}` : null;
};

function norm(e: any, f: Stueck): Termin | null {
  // Zwei Formen: Vorschlag aus docs/termine-feed.md (startDate …) und die bestehende
  // paterbrown.com-API /api/tour-events (event_date, ticket_url, is_active, nur Datum).
  const tourEvents = 'event_date' in e;
  if (tourEvents && e.is_active === false) return null;
  // event_date kommt aus Postgres als Datum, über JSON teils als Mitternachts-Zeitstempel (…T00:00:00Z): nur der Tag zählt.
  const s: string | undefined = tourEvents ? (e.event_date ? String(e.event_date).slice(0, 10) : undefined) : (e.startDate || e.start || e.datum); if (!s) return null;
  const nurDatum = /^\d{4}-\d{2}-\d{2}$/.test(s);
  const city: string = e.city || e.stadt || '';
  const zuerich = /z(ü|ue)rich/i.test(city);
  const tz = e.timeZone || (zuerich ? 'Europe/Zurich' : 'Europe/Berlin');
  const d = new Date(nurDatum ? `${s}T12:00:00Z` : s); if (isNaN(+d)) return null;
  let url: string | null;
  if (tourEvents) {
    url = buchbar(e.ticket_url) ? (zuerich ? TICKETCORNER : e.ticket_url) : telHref(e.ticket_phone);
    if (!url) return null;            // paterbrown.com zeigt Termine ohne Ticketweg ebenfalls nicht
  } else url = e.ticketUrl || e.offerUrl || e.url || f.data.links.termine;
  const wd = new Intl.DateTimeFormat('de-DE', { weekday: 'short', timeZone: tz }).format(d).replace('.', '').toUpperCase();
  const dt = new Intl.DateTimeFormat('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: tz }).format(d);
  const t = nurDatum ? null : new Intl.DateTimeFormat('de-DE', { hour: '2-digit', minute: '2-digit', timeZone: tz }).format(d);
  const st = STATUS(e.status || e.eventStatus);
  return { start: d, startDate: s, doorTime: e.doorTime || null, wd, dt, t,
    city, venue: e.venue || e.spielstaette || (e.location && e.location.name) || '',
    country: e.country || e.land || (zuerich ? 'CH' : tourEvents ? 'DE' : ''), url: url!,
    price: e.priceFrom ?? e.preisAb, currency: e.currency || e.waehrung,
    abgesagt: st.includes('cancel') || st.includes('abgesagt'),
    verschoben: st.includes('postpon') || st.includes('rescheduled') || st.includes('verschoben'),
    format: { slug: f.id, name: f.data.name, titel: f.data.titel } };
}

const tz = 'Europe/Berlin';
/** „Heute“ nach deutscher Zeit – in UTC wäre nachts noch der Vortag. */
const tag = (d: Date) => new Intl.DateTimeFormat('sv-SE', { timeZone: tz }).format(d);

/** Antwort eines Feeds → künftige Termine, sortiert. */
export function kuenftige(j: any, f: Stueck, now: Date): Termin[] {
  const list: any[] = Array.isArray(j) ? j : (j.termine || j.events || []);
  const heute = tag(now);
  return list.map(e => norm(e, f)).filter((e): e is Termin => !!e && (e.t === null ? e.startDate >= heute : e.start >= now)).sort((a, b) => +a.start - +b.start);
}

export const standText = (d: Date) =>
  `${new Intl.DateTimeFormat('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: tz }).format(d)}, ${new Intl.DateTimeFormat('de-DE', { hour: '2-digit', minute: '2-digit', timeZone: tz }).format(d)} Uhr`;
export const monatJahr = (d: Date) => new Intl.DateTimeFormat('de-DE', { month: 'long', year: 'numeric', timeZone: tz }).format(d);

export const eventStatus = (e: Termin) => 'https://schema.org/' + (e.abgesagt ? 'EventCancelled' : e.verschoben ? 'EventPostponed' : 'EventScheduled');
/** Welche Zeilenvorlage aus TerminListe.astro zum Termin passt. */
export const zeilenArt = (e: Termin) => e.abgesagt ? 'abgesagt' : (e.verschoben ? 'verschoben-' : '') + (e.url.startsWith('tel:') ? 'tel' : 'web');
