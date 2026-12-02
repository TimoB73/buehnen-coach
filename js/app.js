import { load, save, persist, normalize, newEvent, SCHEMA } from './store.js';
import { readSpeechFile, wordCount, SpeechFileError, MAX_CHARS } from './speech.js';

export const VERSION = '1.3.0';

const $ = s => document.querySelector(s);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = s => String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(Math.floor(s % 60)).padStart(2, '0');

let state = load();
let saveWarned = false;
const commit = () => {
  if (!save(state) && !saveWarned) {
    saveWarned = true;
    toast('Speichern nicht möglich – Browser blockiert den Speicher. Bitte exportieren.');
  }
};
const ev = id => state.events.find(e => e.id === id) || state.events[0];

/* ---------- Toast ---------- */
let toastTimer = null;
function toast(msg, btn, onClick, ms = 5000) {
  $('#toastTxt').textContent = msg;
  const b = $('#toastBtn');
  b.hidden = !btn;
  if (btn) { b.textContent = btn; b.onclick = () => { $('#toast').hidden = true; onClick(); }; }
  $('#toast').hidden = false;
  clearTimeout(toastTimer);
  if (ms) toastTimer = setTimeout(() => { $('#toast').hidden = true; }, ms);
}

/* ---------- Theme ---------- */
const applyTheme = () => {
  if (state.theme === 'system') document.documentElement.removeAttribute('data-theme');
  else document.documentElement.setAttribute('data-theme', state.theme);
};
applyTheme();

/* ---------- Screen wake lock (keeps display on while breathing, timing, reading) ---------- */
const wake = { lock: null, reasons: new Set() };
async function wakeOn(reason) {
  wake.reasons.add(reason);
  try { if (!wake.lock && 'wakeLock' in navigator) { wake.lock = await navigator.wakeLock.request('screen'); wake.lock.addEventListener('release', () => { wake.lock = null; }); } } catch { /* not allowed */ }
}
function wakeOff(reason) {
  wake.reasons.delete(reason);
  if (!wake.reasons.size && wake.lock) { wake.lock.release().catch(() => {}); wake.lock = null; }
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && wake.reasons.size) wakeOn([...wake.reasons][0]);
});

/* ---------- Tabs ---------- */
const tabs = ['jetzt', 'einstieg', 'rede', 'ueben', 'spick', 'mehr'];
const show = () => {
  const h = location.hash.slice(1);
  const t = tabs.includes(h) ? h : 'jetzt';
  tabs.forEach(x => $('#s-' + x).classList.toggle('on', x === t));
  document.querySelectorAll('#nav a').forEach(a => a.setAttribute('aria-current', a.getAttribute('href') === '#' + t));
  // On narrow screens the tab bar scrolls; keep the active tab in view.
  $(`#nav a[href="#${t}"]`)?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
};
addEventListener('hashchange', show);
show();

/* ---------- Occasions (selects) ---------- */
const NEW = '__new';
function drawEventSelects() {
  const opts = state.events.map(e => `<option value="${esc(e.id)}">${esc(e.name)}</option>`).join('')
    + `<option value="${NEW}">＋ Neue Veranstaltung …</option>`;
  $('#ev').innerHTML = opts; $('#ev').value = ev(state.sel.intro).id;
  $('#ev2').innerHTML = opts; $('#ev2').value = ev(state.sel.practice).id;
  $('#ev3').innerHTML = opts; $('#ev3').value = ev(state.sel.speech).id;
}
// Handles the "＋ Neue Veranstaltung" entry in a select. Returns the new event id, or null if cancelled.
function createFromSelect(sel, current) {
  const name = (prompt('Name der Veranstaltung:') || '').trim().slice(0, 80);
  if (!name) { sel.value = current; return null; }
  const e = newEvent(name);
  state.events.push(e);
  return e.id;
}

/* ---------- Cue sheet ---------- */
const steps = [
  'Atmen: 3–5 Spotlight-Runden (oben).',
  'Sag dir: „Ich bin aufgeregt – das ist Energie.“',
  'Stimme anwärmen: summen oder ein paar Sätze laut sprechen.',
  'Ersten Satz einmal leise vorsprechen.',
  '2–3 Ankergesichter im Raum festlegen.',
  'Etwas in die Hand nehmen: Karte, Mikro, Fernbedienung.',
  'Technik-Check: Beamer, Laptop, App, Plan B.',
  'Hingehen, Füße fest, einmal ins Publikum schauen, lächeln – dann der erste Satz.',
  'Langsamer sprechen als es sich anfühlt. Pausen sind erlaubt.',
];
const drawSteps = () => {
  $('#steps').innerHTML = steps.map((s, i) => {
    const d = state.done.includes(i);
    return `<li class="${d ? 'done' : ''}"><input type="checkbox" id="st${i}" data-i="${i}" ${d ? 'checked' : ''}><label for="st${i}">${esc(s)}</label></li>`;
  }).join('');
};
$('#steps').addEventListener('change', e => {
  const i = +e.target.dataset.i;
  state.done = e.target.checked ? [...new Set([...state.done, i])] : state.done.filter(x => x !== i);
  commit(); drawSteps();
  $('#st' + i)?.focus();
});
$('#bReset').onclick = () => { state.done = []; commit(); drawSteps(); };

/* ---------- Breathing ---------- */
// [cue text, duration ms, light level 0 (exhaled) .. 1 (fully inhaled)]
const phases = [['Einatmen (Nase)', 1500, .75], ['Nochmal kurz ein', 800, 1], ['Langsam ausatmen (Mund)', 5000, 0], ['', 700, 0]];
const REST = .3;
// The spotlight "breathes": cone brightness, floor pool and halo follow the breath level.
const setLight = (b, ms) => {
  const parts = [[$('#stConeEl'), .55 + .45 * b, 1], [$('#stPoolEl'), 1, .8 + .35 * b], [$('#stHaloEl'), .35 + .65 * b, .8 + .35 * b]];
  for (const [el, op, sc] of parts) {
    if (!el) continue;
    el.style.transitionDuration = ms + 'ms';
    el.style.opacity = op;
    el.style.transform = `scale(${sc})`;
  }
};
setLight(REST, 0);
let bt = null, cyc = 0, ph = 0;
const breathStep = () => {
  const [txt, ms, lvl] = phases[ph];
  setLight(lvl, ms);
  if (txt) $('#cue').textContent = txt;
  if (ph === 0 && navigator.vibrate) { try { navigator.vibrate(30); } catch { /* ignore */ } }
  bt = setTimeout(() => {
    ph++;
    if (ph === phases.length) {
      ph = 0; cyc++;
      $('#cnt').textContent = cyc + ' / 5';
      if (cyc >= 5) { breathStop('Gut so. Du bist bereit.'); return; }
    }
    breathStep();
  }, ms);
};
const breathStop = m => {
  clearTimeout(bt); bt = null;
  setLight(REST, 1000);
  $('#cue').textContent = m || 'Bereit?';
  wakeOff('breath');
};
$('#bStart').onclick = () => { breathStop(); cyc = 0; ph = 0; $('#cnt').textContent = '0 / 5'; wakeOn('breath'); breathStep(); };
$('#bStop').onclick = () => breathStop();

/* ---------- Intro ---------- */
const loadIntro = () => {
  const e = ev(state.sel.intro);
  $('#txt').value = e.intro; $('#trans').value = e.trans;
  $('#txt').placeholder = e.ph || 'Deine ersten Sätze, wortwörtlich …';
  $('#saved').textContent = '';
};
$('#ev').onchange = () => {
  let id = $('#ev').value;
  if (id === NEW) {
    id = createFromSelect($('#ev'), state.sel.intro);
    if (!id) return;
    state.sel.intro = id; commit(); renderAll(); $('#txt').focus(); return;
  }
  state.sel.intro = id; commit(); loadIntro();
};
const saveIntro = () => {
  const e = ev(state.sel.intro);
  e.intro = $('#txt').value; e.trans = $('#trans').value;
  commit();
  $('#saved').textContent = 'Gespeichert auf diesem Gerät';
};
$('#txt').oninput = saveIntro;
$('#trans').oninput = saveIntro;

const bigOpen = () => {
  $('#bigtxt').textContent = ($('#txt').value || 'Noch kein Einstieg geschrieben.') + '\n\n' + $('#trans').value;
  $('#big').classList.add('on');
  $('#bClose').focus();
  wakeOn('big');
};
const bigClose = () => { $('#big').classList.remove('on'); wakeOff('big'); $('#bBig').focus(); };
$('#bBig').onclick = bigOpen;
$('#bClose').onclick = bigClose;
addEventListener('keydown', e => { if (e.key === 'Escape' && $('#big').classList.contains('on')) bigClose(); });


/* ---------- Practice timer ---------- */
// Timer state lives in `state.timer` so a reload or app switch does not lose a run.
let tick = null, rating = 0;
const curE = () => ev(state.sel.practice);
const elapsed = () => {
  const t = state.timer;
  if (!t || t.e !== curE().id) return 0;
  return t.acc + (t.t0 ? (Date.now() - t.t0) / 1000 : 0);
};
const running = () => !!(state.timer && state.timer.t0 && state.timer.e === curE().id);

const drawClock = () => {
  const s = elapsed(), T = curE().target * 60;
  $('#clock').textContent = fmt(s);
  $('#tbar').style.width = Math.min(100, s / T * 100) + '%';
  $('#tbar').classList.toggle('over', s > T);
  $('#bRun').textContent = running() ? 'Pause' : (s > 0 ? 'Weiter' : 'Start');
  drawReaderClock();
};
const startTick = () => { clearInterval(tick); tick = setInterval(drawClock, 250); wakeOn('timer'); };
const stopTick = () => { clearInterval(tick); tick = null; wakeOff('timer'); };

const drawStars = () => {
  $('#stars').innerHTML = [1, 2, 3, 4, 5].map(n =>
    `<button type="button" role="radio" aria-checked="${n === rating}" aria-label="${n} von 5" data-n="${n}" class="${n <= rating ? 'on' : ''}">★</button>`).join('');
};
const drawLog = () => {
  const r = state.runs.filter(x => x.e === curE().id);
  const g = state.goal;
  $('#goalTxt').textContent = g;
  $('#pbar').style.width = Math.min(100, r.length / g * 100) + '%';
  $('#ptext').textContent = r.length + ' von ' + g + ' Durchläufen' + (r.length >= g ? ' – stark, Ziel erreicht.' : '');
  $('#log').innerHTML = r.length
    ? r.slice().reverse().map(x => `<tr><td>${esc(new Date(x.d).toLocaleDateString('de-DE'))}</td><td class="n">${esc(fmt(x.s))}</td><td class="n">${'★'.repeat(x.g) || '–'}</td><td class="x"><button type="button" class="icon" data-del="${x.d}" aria-label="Durchlauf vom ${esc(new Date(x.d).toLocaleString('de-DE'))} löschen">×</button></td></tr>`).join('')
    : '<tr><td colspan="4" class="mute">Noch keine Durchläufe. Der erste ist der wichtigste.</td></tr>';
};
const drawPractice = () => { $('#target').value = curE().target; $('#bPrRead').hidden = !curE().speech.trim(); drawClock(); drawLog(); };

$('#ev2').onchange = () => {
  // Switching occasion pauses a running timer of the other occasion.
  let id = $('#ev2').value;
  if (id === NEW) { id = createFromSelect($('#ev2'), state.sel.practice); if (!id) return; }
  if (state.timer?.t0) { state.timer.acc += (Date.now() - state.timer.t0) / 1000; state.timer.t0 = null; stopTick(); }
  state.sel.practice = id; commit(); renderAll();
};
$('#target').onchange = () => {
  const v = Math.min(180, Math.max(1, Math.round(+$('#target').value) || 1));
  curE().target = v; $('#target').value = v; commit(); drawClock(); drawEvents();
};
$('#bRun').onclick = () => {
  const e = curE().id;
  if (!state.timer || state.timer.e !== e) state.timer = { e, t0: null, acc: 0 };
  if (state.timer.t0) { state.timer.acc += (Date.now() - state.timer.t0) / 1000; state.timer.t0 = null; stopTick(); }
  else { state.timer.t0 = Date.now(); startTick(); }
  commit(); drawClock();
};
const resetTimer = () => { state.timer = null; stopTick(); rating = 0; commit(); drawClock(); drawStars(); };
$('#bSave').onclick = () => {
  const s = elapsed();
  if (s < 5) { toast('Erst ein paar Sekunden laufen lassen.'); return; }
  state.runs.push({ e: curE().id, d: Date.now(), s: Math.round(s), g: rating });
  resetTimer(); drawLog();
  toast('Durchlauf gespeichert.');
};
$('#bDiscard').onclick = () => { if (elapsed() > 0 && confirm('Laufende Zeit verwerfen?')) resetTimer(); };
$('#stars').addEventListener('click', e => { const n = +e.target.dataset.n; if (n) { rating = rating === n ? 0 : n; drawStars(); } });
$('#log').addEventListener('click', e => {
  const d = +e.target.dataset.del;
  if (!d || !confirm('Diesen Durchlauf löschen?')) return;
  state.runs = state.runs.filter(r => !(r.d === d && r.e === curE().id)); commit(); drawLog();
});

/* ---------- Speech script ---------- */
const WPM = 120; // typical speaking rate for a prepared speech, words per minute
const spE = () => ev(state.sel.speech);
const drawSpeechInfo = () => {
  const e = spE(), n = wordCount(e.speech);
  if (!n) { $('#spInfo').textContent = 'Noch kein Redetext für diese Veranstaltung.'; return; }
  const min = Math.max(1, Math.round(n / WPM));
  let t = `${n.toLocaleString('de-DE')} Wörter · ca. ${min} Min. Sprechzeit`;
  if (min > e.target) t += ` – länger als die Zielzeit (${e.target} Min.)`;
  if (e.speechName) t += ` · aus „${e.speechName}“`;
  $('#spInfo').textContent = t;
};
const loadSpeech = () => {
  $('#speech').value = spE().speech; $('#spSaved').textContent = '';
  $('#bSpRead').disabled = !spE().speech.trim();
  drawSpeechInfo();
};
$('#ev3').onchange = () => {
  let id = $('#ev3').value;
  if (id === NEW) { id = createFromSelect($('#ev3'), state.sel.speech); if (!id) return; state.sel.speech = id; commit(); renderAll(); return; }
  state.sel.speech = id; commit(); loadSpeech();
};
$('#speech').oninput = () => {
  const e = spE();
  e.speech = $('#speech').value.slice(0, MAX_CHARS);
  commit(); $('#spSaved').textContent = 'Gespeichert auf diesem Gerät';
  $('#bSpRead').disabled = !e.speech.trim(); drawSpeechInfo(); drawPractice();
};
$('#bSpLoad').onclick = () => $('#fSpeech').click();
$('#fSpeech').onchange = async () => {
  const f = $('#fSpeech').files[0]; $('#fSpeech').value = '';
  if (!f) return;
  const e = spE();
  if (e.speech.trim() && !confirm(`Den vorhandenen Redetext von „${e.name}“ durch „${f.name}“ ersetzen?`)) return;
  try {
    e.speech = await readSpeechFile(f);
    e.speechName = f.name;
    commit(); loadSpeech(); drawPractice();
    toast('Redetext geladen.');
  } catch (err) {
    $('#spInfo').textContent = err instanceof SpeechFileError ? err.message : 'Die Datei konnte nicht gelesen werden.';
  }
};
$('#bSpDel').onclick = () => {
  const e = spE();
  if (!e.speech || !confirm(`Redetext von „${e.name}“ löschen?`)) return;
  e.speech = ''; e.speechName = ''; commit(); loadSpeech(); drawPractice();
};

/* ---------- Reader / teleprompter ---------- */
let rEvent = null, rRaf = null, rPos = 0, rLast = 0;
const R = () => state.reader;
const drawReaderStyle = () => {
  $('#rText').style.fontSize = R().size + 'px';
  $('#rSpeed').textContent = 'Tempo ' + R().speed;
};
const drawReaderClock = () => {
  const on = $('#reader').classList.contains('on') && state.timer && state.timer.e === rEvent;
  $('#rClock').hidden = !on;
  if (on) {
    const t = state.timer, s = t.acc + (t.t0 ? (Date.now() - t.t0) / 1000 : 0);
    $('#rClock').textContent = fmt(s);
  }
  $('#rTimer').classList.toggle('on', !!(state.timer?.t0 && state.timer.e === rEvent));
};
function readerOpen(id) {
  const e = ev(id);
  rEvent = e.id;
  $('#rTitle').textContent = e.name;
  const box = $('#rText');
  box.replaceChildren(...e.speech.split(/\n{2,}/).map(par => { const p = document.createElement('p'); p.textContent = par; return p; }));
  drawReaderStyle(); drawReaderClock();
  $('#toast').hidden = true;
  $('#reader').classList.add('on');
  box.scrollTop = 0; rPos = 0;
  box.focus();
  wakeOn('reader');
}
function readerPlay(on) {
  cancelAnimationFrame(rRaf); rRaf = null;
  $('#rPlay').textContent = on ? '❚❚ Pause' : '▶ Scrollen';
  if (!on) return;
  const box = $('#rText');
  rPos = box.scrollTop; rLast = performance.now();
  const step = now => {
    const dt = Math.min(.1, (now - rLast) / 1000); rLast = now;
    if (Math.abs(box.scrollTop - rPos) > 3) rPos = box.scrollTop; // user scrolled by hand
    // Level 1..10 ≈ 0.06..0.6 lines per second.
    rPos += R().speed * .06 * R().size * 1.5 * dt;
    box.scrollTop = rPos;
    if (box.scrollTop + box.clientHeight >= box.scrollHeight - 1) { readerPlay(false); return; }
    rRaf = requestAnimationFrame(step);
  };
  rRaf = requestAnimationFrame(step);
}
function readerClose() {
  readerPlay(false);
  $('#reader').classList.remove('on');
  wakeOff('reader');
  if (state.timer?.t0 && state.timer.e === rEvent) toast('Stoppuhr läuft weiter – unter „Üben“ speichern.', 'Zu Üben', () => { location.hash = '#ueben'; }, 8000);
}
const setReader = (k, d, min, max) => { R()[k] = Math.min(max, Math.max(min, R()[k] + d)); commit(); drawReaderStyle(); };
$('#bSpRead').onclick = () => readerOpen(state.sel.speech);
$('#bPrRead').onclick = () => readerOpen(state.sel.practice);
$('#rClose').onclick = readerClose;
$('#rPlay').onclick = () => readerPlay(!rRaf);
$('#rSlower').onclick = () => setReader('speed', -1, 1, 10);
$('#rFaster').onclick = () => setReader('speed', 1, 1, 10);
$('#rSmaller').onclick = () => setReader('size', -4, 16, 72);
$('#rBigger').onclick = () => setReader('size', 4, 16, 72);
// Start/pause the practice stopwatch for this occasion right from the reader.
$('#rTimer').onclick = () => {
  if (state.timer && state.timer.e !== rEvent && elapsed() > 0 && !confirm('Für eine andere Veranstaltung läuft schon eine Zeit. Verwerfen und neu starten?')) return;
  if (state.sel.practice !== rEvent) { state.sel.practice = rEvent; drawEventSelects(); drawPractice(); }
  $('#bRun').click();
};
$('#reader').addEventListener('keydown', e => {
  if (e.key === 'Escape') readerClose();
  else if (e.key === ' ' && e.target === $('#rText')) { e.preventDefault(); readerPlay(!rRaf); }
  else if (e.key === '+') setReader('speed', 1, 1, 10);
  else if (e.key === '-') setReader('speed', -1, 1, 10);
});

/* ---------- Tips ---------- */
const tips = [
  ['Umdeuten statt unterdrücken', 'Herzklopfen ist körperlich dasselbe wie Vorfreude. Sag dir „Ich bin aufgeregt“, nicht „Ich muss ruhig bleiben“.'],
  ['Der Einstieg trägt dich', 'Du kennst das Muster: Nach dem Anfang fühlst du dich wohl. Also sichere die ersten 30 Sekunden ab – wortwörtlich gelernt.'],
  ['Erst ankommen, dann sprechen', 'Hinstellen, Füße fest, Blick ins Publikum, lächeln. Drei Sekunden Stille wirken souverän.'],
  ['Langsamer als gefühlt', 'Nervosität beschleunigt. Zwei Sekunden Pause fühlen sich für dich ewig an, fürs Publikum wirken sie ruhig.'],
  ['Mit drei Leuten reden, nicht mit hundert', 'Wähle 2–3 freundliche Gesichter in verschiedenen Ecken und sprich abwechselnd zu ihnen.'],
  ['Moderator statt Star (Feier)', 'Du bist Gastgeber des Spiels – das Geburtstagskind und das Publikum stehen im Mittelpunkt. Kurz halten: 10–15 Minuten.'],
  ['Story statt Datenfriedhof (Fachvortrag)', 'Problem → warum schwer → dein Weg → Ergebnis → was es für die Zuhörer bedeutet. Daten sind Belege, nicht die Geschichte.'],
  ['Englisch einfach halten', 'Kurze Sätze, einfache Wörter, feste Übergangssätze als Geländer.'],
  ['Fehler sind unsichtbar', 'Das Publikum kennt dein Skript nicht. Ein Versprecher fällt nur dir auf – einfach weiter.'],
];
$('#tips').innerHTML = tips.map(([a, b]) => `<div class="card"><b>${esc(a)}</b>${esc(b)}</div>`).join('');

/* ---------- Settings: occasions ---------- */
function drawEvents() {
  $('#events').innerHTML = state.events.map(e => {
    const n = state.runs.filter(r => r.e === e.id).length;
    return `<div class="card evcard" data-id="${esc(e.id)}">
      <div class="evname"><label for="en-${esc(e.id)}">Name</label><input type="text" id="en-${esc(e.id)}" data-f="name" value="${esc(e.name)}" maxlength="80"></div>
      <div><label for="et-${esc(e.id)}">Zielzeit (Min)</label><input type="number" id="et-${esc(e.id)}" data-f="target" min="1" max="180" inputmode="numeric" value="${e.target}"></div>
      <button type="button" class="ghost" data-act="del" aria-label="Veranstaltung ${esc(e.name)} löschen">Löschen</button>
      <p class="mute" style="grid-column:1/-1;margin:0">${n} Durchl${n === 1 ? 'auf' : 'äufe'} gespeichert</p>
    </div>`;
  }).join('');
}
$('#events').addEventListener('change', e => {
  const card = e.target.closest('[data-id]'); if (!card) return;
  const x = state.events.find(v => v.id === card.dataset.id); if (!x) return;
  if (e.target.dataset.f === 'name') x.name = e.target.value.trim().slice(0, 80) || 'Auftritt';
  if (e.target.dataset.f === 'target') x.target = Math.min(180, Math.max(1, Math.round(+e.target.value) || 1));
  commit(); drawEventSelects(); drawPractice(); drawEvents();
});
$('#events').addEventListener('click', e => {
  if (e.target.dataset.act !== 'del') return;
  const id = e.target.closest('[data-id]').dataset.id;
  if (state.events.length < 2) { toast('Mindestens eine Veranstaltung bleibt bestehen.'); return; }
  const x = state.events.find(v => v.id === id);
  if (!confirm(`„${x.name}“ mit Einstieg und allen Durchläufen löschen?`)) return;
  state.events = state.events.filter(v => v.id !== id);
  state.runs = state.runs.filter(r => r.e !== id);
  if (state.timer?.e === id) { state.timer = null; stopTick(); }
  state = normalize(state); commit(); renderAll();
});
$('#bAddEv').onclick = () => {
  const e = newEvent('Neue Veranstaltung');
  state.events.push(e); state.sel.intro = e.id; commit(); renderAll();
  $('#en-' + e.id)?.select();
};
$('#goal').onchange = () => {
  state.goal = Math.min(99, Math.max(1, Math.round(+$('#goal').value) || 8));
  $('#goal').value = state.goal; commit(); drawLog();
};

/* ---------- Settings: export / import ---------- */
$('#bExport').onclick = async () => {
  const data = JSON.stringify({ app: 'buehnen-coach', exported: new Date().toISOString(), ...state, timer: null }, null, 2);
  const name = `buehnen-coach-${new Date().toISOString().slice(0, 10)}.json`;
  const file = new File([data], name, { type: 'application/json' });
  // On phones, the share sheet is the easiest way to move the file to another device.
  try {
    if (navigator.canShare?.({ files: [file] })) { await navigator.share({ files: [file], title: 'Bühnen-Coach Daten' }); $('#dataMsg').textContent = 'Export geteilt.'; return; }
  } catch (err) { if (err?.name === 'AbortError') return; }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file); a.download = name;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  $('#dataMsg').textContent = `Gespeichert als ${name}.`;
};
$('#bImport').onclick = () => $('#fImport').click();
$('#fImport').onchange = async () => {
  const f = $('#fImport').files[0]; $('#fImport').value = '';
  if (!f) return;
  try {
    const raw = JSON.parse(await f.text());
    if (raw?.app !== 'buehnen-coach' || raw.schema > SCHEMA) throw new Error('format');
    const next = normalize(raw);
    if (!confirm(`Import enthält ${next.events.length} Veranstaltungen und ${next.runs.length} Durchläufe. Die Daten auf diesem Gerät werden ersetzt. Fortfahren?`)) return;
    state = next; stopTick(); commit(); applyTheme(); renderAll();
    $('#dataMsg').textContent = 'Import abgeschlossen.';
  } catch {
    $('#dataMsg').textContent = 'Diese Datei ist kein Bühnen-Coach-Export (oder stammt aus einer neueren Version).';
  }
};

/* ---------- Settings: theme ---------- */
$('#theme').onchange = () => { state.theme = $('#theme').value; commit(); applyTheme(); };

/* ---------- Install ---------- */
let deferredPrompt = null;
const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
if (standalone) $('#installTxt').textContent = 'Bereits installiert – läuft auch offline.';
else if (isIOS) $('#installTxt').textContent = 'In Safari unten auf „Teilen“ tippen, dann „Zum Home-Bildschirm“. Danach läuft der Bühnen-Coach auch offline.';
addEventListener('beforeinstallprompt', e => { e.preventDefault(); deferredPrompt = e; $('#bInstall').hidden = false; });
$('#bInstall').onclick = async () => {
  if (!deferredPrompt) return;
  deferredPrompt.prompt();
  await deferredPrompt.userChoice.catch(() => {});
  deferredPrompt = null; $('#bInstall').hidden = true;
};
addEventListener('appinstalled', () => { $('#installTxt').textContent = 'Installiert – läuft auch offline.'; $('#bInstall').hidden = true; });

/* ---------- Service worker (offline + updates) ---------- */
if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  addEventListener('load', async () => {
    try {
      const reg = await navigator.serviceWorker.register('sw.js');
      const offerUpdate = w => toast('Neue Version verfügbar.', 'Neu laden', () => w.postMessage('skipWaiting'), 0);
      if (reg.waiting && navigator.serviceWorker.controller) offerUpdate(reg.waiting);
      reg.addEventListener('updatefound', () => {
        const w = reg.installing;
        w?.addEventListener('statechange', () => { if (w.state === 'installed' && navigator.serviceWorker.controller) offerUpdate(w); });
      });
      let reloaded = false;
      navigator.serviceWorker.addEventListener('controllerchange', () => { if (!reloaded) { reloaded = true; location.reload(); } });
    } catch { /* offline mode unavailable – app still works online */ }
  });
}

/* ---------- Render ---------- */
function renderAll() {
  drawEventSelects(); drawSteps(); loadIntro(); loadSpeech(); drawStars(); drawPractice(); drawEvents();
  $('#goal').value = state.goal; $('#theme').value = state.theme;
  if (running()) startTick();
}
$('#ver').textContent = 'v' + VERSION;
renderAll();
persist();

// Keep tabs of the same app in sync (e.g. desktop with two windows).
addEventListener('storage', e => { if (e.key === 'bc_state') { state = load(); applyTheme(); renderAll(); } });
