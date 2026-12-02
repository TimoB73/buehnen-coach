// Audio recordings of practice runs: capture via MediaRecorder, storage in IndexedDB.
// Recordings never leave the device.

const DB = 'bc_audio', STORE = 'rec';
let dbp = null;

function db() {
  if (!dbp) {
    dbp = new Promise((res, rej) => {
      const r = indexedDB.open(DB, 1);
      r.onupgradeneeded = () => r.result.createObjectStore(STORE, { keyPath: 'id' });
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    dbp.catch(() => { dbp = null; });
  }
  return dbp;
}
const tx = async (mode, fn) => {
  const d = await db();
  return new Promise((res, rej) => {
    const t = d.transaction(STORE, mode);
    const out = fn(t.objectStore(STORE));
    t.oncomplete = () => res(out?.result);
    t.onerror = t.onabort = () => rej(t.error || new Error('IndexedDB'));
  });
};

// Recording id = run timestamp (runs are identified by `d`).
export const putRec = (id, blob, mime) => tx('readwrite', s => s.put({ id: String(id), blob, mime }));
export const getRec = id => tx('readonly', s => s.get(String(id)));
export const delRec = id => tx('readwrite', s => s.delete(String(id)));
export const allRecIds = () => tx('readonly', s => s.getAllKeys());

// Remove recordings whose run no longer exists (after deleting an occasion or importing data).
export async function pruneRecs(keepIds) {
  const keep = new Set([...keepIds].map(String));
  const ids = await allRecIds();
  await Promise.all(ids.filter(id => !keep.has(id)).map(delRec));
}

export const recSupported = () => !!(navigator.mediaDevices?.getUserMedia && window.MediaRecorder);

// Prefer compact speech-friendly formats; Safari only offers mp4/aac.
const pickMime = () => ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/mp4', 'audio/webm']
  .find(m => MediaRecorder.isTypeSupported?.(m)) || '';

// One recording session that follows the practice stopwatch: start / pause / resume / finish / cancel.
export class RunRecorder {
  constructor() { this.mr = null; this.stream = null; this.chunks = []; this.onstate = () => {}; }
  get active() { return !!this.mr && this.mr.state !== 'inactive'; }
  get recording() { return this.mr?.state === 'recording'; }
  // Recorder was stopped by the system (mic taken away) but captured audio is still waiting to be saved.
  get stale() { return !this.active && this.chunks.length > 0; }

  async start() {
    this.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    const mime = pickMime();
    this.mr = new MediaRecorder(this.stream, { ...(mime ? { mimeType: mime } : {}), audioBitsPerSecond: 48000 });
    this.chunks = [];
    this.mr.ondataavailable = e => { if (e.data?.size) this.chunks.push(e.data); };
    // If the system takes the microphone away (call, app switch), keep what we have.
    this.stream.getAudioTracks().forEach(t => { t.onended = () => this.onstate('ended'); });
    this.mr.start(1000);
    this.onstate('recording');
  }
  pause() { if (this.mr?.state === 'recording') { this.mr.pause(); this.onstate('paused'); } }
  resume() { if (this.mr?.state === 'paused') { this.mr.resume(); this.onstate('recording'); } }

  // Stops and returns {blob, mime} (or null if nothing was captured).
  finish() {
    return new Promise(res => {
      if (!this.mr || this.mr.state === 'inactive') { const r = this._blob(); this._release(); res(r); return; }
      this.mr.onstop = () => { const r = this._blob(); this._release(); res(r); };
      this.mr.stop();
    });
  }
  cancel() {
    if (this.mr && this.mr.state !== 'inactive') { this.mr.onstop = null; this.mr.stop(); }
    this.chunks = []; this._release();
  }
  _blob() {
    if (!this.chunks.length) return null;
    const mime = (this.mr?.mimeType || this.chunks[0].type || 'audio/webm').split(';')[0];
    return { blob: new Blob(this.chunks, { type: mime }), mime };
  }
  _release() {
    this.stream?.getTracks().forEach(t => t.stop());
    this.stream = null; this.mr = null; this.chunks = [];
    this.onstate('idle');
  }
}

export const fmtBytes = n => n < 1e6 ? Math.max(1, Math.round(n / 1e3)) + ' KB' : (n / 1e6).toLocaleString('de-DE', { maximumFractionDigits: 1 }) + ' MB';
