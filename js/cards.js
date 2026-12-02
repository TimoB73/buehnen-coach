// Turns a speech script into flash cards with simple, predictable rules (no AI):
// - one card per paragraph (blank-line separated; if there are none, per line)
// - a short line without final punctuation is a heading and goes on top of the next card
// - long paragraphs are split at sentence boundaries into chunks of about MAX_WORDS
// - sentences become bullet points so the card is quick to scan

const MAX_WORDS = 35;
const MAX_CARDS = 300;
const HEADING_WORDS = 8;

// Abbreviations that end with a dot but do not end a sentence.
const ABBR = /(?:^|\s)(?:z\.\s?B|d\.\s?h|u\.\s?a|o\.\s?ä|u\.\s?ä|bzw|ca|Dr|Prof|Nr|usw|etc|ggf|evtl|vgl|bspw|inkl|Mio|Mrd|St|Hr|Fr|Abb|Kap|Tel|Std|Min|Jh|Jhd|Hrsg|Bd|Tab|ff|e\.\s?g|i\.\s?e|vs|Mr|Mrs|Ms|No)\.$/i;
const words = s => (s.trim() ? s.trim().split(/\s+/).length : 0);

export function splitSentences(text) {
  const raw = text.replace(/\s+/g, ' ').trim().split(/(?<=[.!?…]["“”»)]?)\s+(?=["„“»(]?[A-ZÄÖÜ0-9])/u);
  const out = [];
  for (const part of raw) {
    // Re-join pieces that were split after an abbreviation or a single letter ("z. B.", "A. Merkel").
    if (out.length && (ABBR.test(out[out.length - 1]) || /(?:^|\s)\p{L}\.$/u.test(out[out.length - 1]))) out[out.length - 1] += ' ' + part;
    else out.push(part);
  }
  return out.filter(Boolean);
}

const isHeading = block => !block.includes('\n') && words(block) <= HEADING_WORDS && !/[.!?:;,…"“”»]$/.test(block.trim());

export function speechToCards(text) {
  const t = (text || '').replace(/\r\n?/g, '\n').trim();
  if (!t) return [];
  const blocks = (/\n[ \t]*\n/.test(t) ? t.split(/\n[ \t]*\n+/) : t.split(/\n+/)).map(b => b.trim()).filter(Boolean);

  const cards = [];
  for (let i = 0; i < blocks.length && cards.length < MAX_CARDS; i++) {
    let heading = '';
    let body = blocks[i];
    const nl = body.indexOf('\n');
    if (nl > 0 && isHeading(body.slice(0, nl))) { heading = body.slice(0, nl).trim(); body = body.slice(nl + 1); }  // heading line on top of its paragraph
    else if (isHeading(body) && i + 1 < blocks.length && !isHeading(blocks[i + 1])) { heading = body; body = blocks[++i]; }
    else if (isHeading(body)) { cards.push(body); continue; }

    const sentences = splitSentences(body);
    let chunk = [], n = 0, first = true;
    const flush = () => {
      if (!chunk.length) return;
      const lines = chunk.length > 1 ? chunk.map(s => '• ' + s) : chunk;
      const head = heading ? (first ? heading : heading + ' (Forts.)') : '';
      cards.push([head, ...lines].filter(Boolean).join('\n'));
      chunk = []; n = 0; first = false;
    };
    for (const s of sentences) {
      const w = words(s);
      if (chunk.length && n + w > MAX_WORDS) flush();
      chunk.push(s); n += w;
    }
    flush();
  }
  return cards.slice(0, MAX_CARDS);
}
