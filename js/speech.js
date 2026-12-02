// Reads a speech script from a user-selected file and returns plain text.
// Supported: .txt, .md, .docx (Word), .odt (LibreOffice). Everything runs locally in the browser.

const MAX_BYTES = 10 * 1024 * 1024;
export const MAX_CHARS = 300000;

export class SpeechFileError extends Error {}

export async function readSpeechFile(file) {
  if (file.size > MAX_BYTES) throw new SpeechFileError('Die Datei ist größer als 10 MB.');
  const ext = (file.name.split('.').pop() || '').toLowerCase();
  let text;
  if (ext === 'docx') text = await readZipXml(file, 'word/document.xml', wordXmlToText);
  else if (ext === 'odt') text = await readZipXml(file, 'content.xml', odtXmlToText);
  else if (ext === 'txt' || ext === 'md' || ext === 'markdown' || file.type.startsWith('text/')) {
    text = decodeText(await file.arrayBuffer());
    if (ext === 'md' || ext === 'markdown') text = stripMarkdown(text);
  } else if (ext === 'pdf') {
    throw new SpeechFileError('PDF wird nicht unterstützt. Text im PDF markieren, kopieren und unten einfügen – oder als Word-Datei speichern.');
  } else if (ext === 'doc') {
    throw new SpeechFileError('Altes Word-Format (.doc). Bitte in Word als .docx speichern oder den Text kopieren und einfügen.');
  } else {
    throw new SpeechFileError('Dieses Dateiformat wird nicht unterstützt. Möglich sind .docx, .odt, .txt und .md.');
  }
  text = tidy(text);
  if (!text) throw new SpeechFileError('In der Datei wurde kein Text gefunden.');
  if (text.length > MAX_CHARS) throw new SpeechFileError('Der Text ist zu lang (über 300 000 Zeichen).');
  return text;
}

export const wordCount = t => (t.trim() ? t.trim().split(/\s+/).length : 0);

// UTF-8 first; fall back to Windows-1252, which older German Windows editors produce.
function decodeText(buf) {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(buf).replace(/^﻿/, ''); }
  catch { return new TextDecoder('windows-1252').decode(buf); }
}

const tidy = t => t.replace(/\r\n?/g, '\n').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();

const stripMarkdown = t => t
  .replace(/^#{1,6}\s+/gm, '')
  .replace(/(\*\*|__)(.+?)\1/g, '$2')
  .replace(/^\s*[-*+]\s+/gm, '• ');

/* ---------- Minimal ZIP reader (stored + deflate) ---------- */
async function readZipXml(file, entryName, toText) {
  const buf = await file.arrayBuffer();
  const dv = new DataView(buf);
  const bad = () => new SpeechFileError('Die Datei ist beschädigt oder kein gültiges Dokument.');
  let eocd = -1;
  for (let i = buf.byteLength - 22; i >= Math.max(0, buf.byteLength - 65557); i--) {
    if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw bad();
  const count = dv.getUint16(eocd + 10, true);
  let p = dv.getUint32(eocd + 16, true);
  const dec = new TextDecoder();
  for (let n = 0; n < count; n++) {
    if (p + 46 > buf.byteLength || dv.getUint32(p, true) !== 0x02014b50) throw bad();
    const method = dv.getUint16(p + 10, true);
    const csize = dv.getUint32(p + 20, true);
    const nlen = dv.getUint16(p + 28, true), elen = dv.getUint16(p + 30, true), clen = dv.getUint16(p + 32, true);
    const lho = dv.getUint32(p + 42, true);
    const name = dec.decode(new Uint8Array(buf, p + 46, nlen));
    if (name === entryName) {
      const start = lho + 30 + dv.getUint16(lho + 26, true) + dv.getUint16(lho + 28, true);
      if (start + csize > buf.byteLength) throw bad();
      const data = new Uint8Array(buf, start, csize);
      let xml;
      if (method === 0) xml = dec.decode(data);
      else if (method === 8) {
        if (typeof DecompressionStream === 'undefined') throw new SpeechFileError('Dieser Browser kann Word-Dateien nicht öffnen. Bitte Browser aktualisieren oder Text einfügen.');
        xml = await new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).text();
      } else throw bad();
      return toText(xml);
    }
    p += 46 + nlen + elen + clen;
  }
  throw bad();
}

const parseXml = xml => {
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length) throw new SpeechFileError('Die Datei ist beschädigt oder kein gültiges Dokument.');
  return doc;
};
// Skip duplicate content that Word keeps as a fallback for text boxes and drawings.
const inFallback = el => { for (let a = el.parentNode; a; a = a.parentNode) if (a.localName === 'Fallback') return true; return false; };

function wordXmlToText(xml) {
  const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
  const doc = parseXml(xml);
  const out = [];
  for (const p of doc.getElementsByTagNameNS(W, 'p')) {
    if (inFallback(p)) continue;
    let line = '';
    for (const el of p.getElementsByTagNameNS(W, '*')) {
      if (el.localName === 't') line += el.textContent;
      else if (el.localName === 'tab') line += '\t';
      else if (el.localName === 'br' || el.localName === 'cr') line += '\n';
    }
    out.push(line);
  }
  return out.join('\n');
}

function odtXmlToText(xml) {
  const T = 'urn:oasis:names:tc:opendocument:xmlns:text:1.0';
  const doc = parseXml(xml);
  const out = [];
  const walk = node => {
    let s = '';
    for (const c of node.childNodes) {
      if (c.nodeType === 3) s += c.nodeValue;
      else if (c.namespaceURI === T && c.localName === 'tab') s += '\t';
      else if (c.namespaceURI === T && c.localName === 'line-break') s += '\n';
      else if (c.namespaceURI === T && c.localName === 's') s += ' '.repeat(+c.getAttributeNS(T, 'c') || 1);
      else if (c.nodeType === 1) s += walk(c);
    }
    return s;
  };
  for (const el of doc.getElementsByTagNameNS(T, '*')) {
    if (el.localName === 'p' || el.localName === 'h') out.push(walk(el));
  }
  return out.join('\n');
}
