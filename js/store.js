// Persistent app state: one versioned JSON object in localStorage.
// Every access is guarded – storage can be missing (private mode, blocked site data).

const KEY = 'bc_state';
export const SCHEMA = 1;

const uid = () => Math.random().toString(36).slice(2, 10);

export const defaultState = () => ({
  schema: SCHEMA,
  goal: 8,
  theme: 'system',
  done: [],
  cur: 'geb',        // the occasion selected in every tab
  reader: { size: 28, speed: 4 },   // speech reader: font size px, auto-scroll level 1..10
  cardSize: 30,      // font size in the flash-card view
  events: [
    {
      id: 'geb', name: 'Janas Geburtstag', target: 10, intro: '', speech: '', speechName: '', cards: [],
      trans: 'Überleitung zum Spiel: „Und jetzt seid ihr gefragt …“',
      ph: 'z. B. „Liebe Jana, keine Sorge – das hier wird keine lange Rede …“',
    },
    {
      id: 'konf', name: 'Konferenz (Englisch)', target: 20, intro: '', speech: '', speechName: '', cards: [],
      trans: "So what does this mean?\nHere's the surprising part.\nLet me show you why.\nGood question – let's discuss after the session.",
      ph: 'z. B. „Imagine a copper line thinner than a human hair …“',
    },
  ],
  runs: [],          // {e: eventId, d: epoch ms, s: seconds, g: 0..5, a?: {size, mime} audio recording in IndexedDB}
  rec: true,         // record audio while practising
  timer: null,       // running/paused practice timer: {e, t0|null, acc}
});

// Bring any parsed object into a valid shape; unknown fields are dropped.
export function normalize(raw) {
  const d = defaultState();
  if (!raw || typeof raw !== 'object') return d;
  const num = (v, min, max, def) => (Number.isFinite(+v) ? Math.min(max, Math.max(min, Math.round(+v))) : def);
  const str = (v, def = '') => (typeof v === 'string' ? v.slice(0, 20000) : def);

  const events = Array.isArray(raw.events)
    ? raw.events.filter(e => e && typeof e === 'object').map(e => ({
        id: str(e.id) || uid(),
        name: str(e.name, 'Auftritt').slice(0, 80) || 'Auftritt',
        target: num(e.target, 1, 180, 10),
        intro: str(e.intro),
        trans: str(e.trans),
        ph: str(e.ph).slice(0, 200),
        speech: typeof e.speech === 'string' ? e.speech.slice(0, 300000) : '',
        speechName: str(e.speechName).slice(0, 200),
        cards: Array.isArray(e.cards) ? e.cards.filter(c => typeof c === 'string').slice(0, 300).map(c => c.slice(0, 3000)) : [],
      }))
    : d.events;
  if (!events.length) events.push(newEvent('Mein Auftritt'));
  const ids = new Set(events.map(e => e.id));
  const pick = id => (ids.has(id) ? id : events[0].id);

  const runs = Array.isArray(raw.runs)
    ? raw.runs.filter(r => r && ids.has(r.e) && Number.isFinite(+r.d) && Number.isFinite(+r.s))
        .map(r => ({ e: r.e, d: +r.d, s: num(r.s, 0, 86400, 0), g: num(r.g, 0, 5, 0),
          ...(r.a && Number.isFinite(+r.a.size) ? { a: { size: +r.a.size, mime: str(r.a.mime).slice(0, 60) } } : {}) }))
    : [];

  let timer = null;
  if (raw.timer && ids.has(raw.timer.e)) {
    timer = {
      e: raw.timer.e,
      t0: Number.isFinite(+raw.timer.t0) && raw.timer.t0 ? +raw.timer.t0 : null,
      acc: Math.max(0, +raw.timer.acc || 0),
    };
  }

  return {
    schema: SCHEMA,
    goal: num(raw.goal, 1, 99, d.goal),
    theme: ['system', 'light', 'dark'].includes(raw.theme) ? raw.theme : 'system',
    done: Array.isArray(raw.done) ? raw.done.filter(Number.isInteger) : [],
    // Older versions kept a separate selection per tab; the practice one wins.
    cur: pick(raw.cur ?? raw.sel?.practice ?? raw.sel?.intro),
    reader: { size: num(raw.reader?.size, 16, 72, 28), speed: num(raw.reader?.speed, 1, 10, 4) },
    cardSize: num(raw.cardSize, 18, 80, 30),
    rec: raw.rec !== false,
    events, runs, timer,
  };
}

export const newEvent = name => ({ id: uid(), name, target: 10, intro: '', trans: '', ph: '', speech: '', speechName: '', cards: [] });

export function load() {
  try {
    const v = localStorage.getItem(KEY);
    return v == null ? defaultState() : normalize(JSON.parse(v));
  } catch {
    return defaultState();
  }
}

// Returns false if the write failed so the UI can tell the user.
export function save(state) {
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
    return true;
  } catch {
    return false;
  }
}

// Ask the browser not to evict our data under storage pressure (best effort).
export async function persist() {
  try {
    if (navigator.storage?.persist && !(await navigator.storage.persisted())) await navigator.storage.persist();
  } catch { /* ignore */ }
}
