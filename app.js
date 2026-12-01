// Barbs scorekeeper UI. Scoring only: no roll/bank advice, no pre-selected keeps.
import { newGame, applyRoll, applyKeep, applyBank, canBank, keepPoints, scoringDice, TARGET } from './scoring.js';
import { parseCommand } from './voice-parse.js';
import { readDice, toGray } from './dice-cv.js';

const $ = id => document.getElementById(id);
const fmt = n => n.toLocaleString('en-US');
const WORD = ['zero', 'one', 'two', 'three', 'four', 'five', 'six'];
const facesSay = f => f.map(x => WORD[x]).join(', ');
const CONFIRM_MS = 1200, STEADY_N = 3, FRAME_MS = 200, RATE = 1.1; // speed pass Nov 30 2026 (was 2500 / 4 / 250 / 1.0)

let g = null, phase = 'setup', pending = null, history = [], lastRoll = null;
let selected = new Set(), manual = [], confirmTimer = null;

// ---------- speech out ----------
// iPhone notes: Safari only allows speech after a tap, so the first speak() must run synchronously
// inside a tap (Start game / Test sound). A live microphone (speech recognition) can silence or
// re-route speech output on iOS, so the mic is paused while the app talks and restarted after.
let speaking = false, quietUntil = 0, voice = null, speakSeq = 0, audioUnlocked = false;
const HAS_TTS = 'speechSynthesis' in window;
// Voice choice (Donald, Nov 30 2026): Ava by default, Premium > Enhanced > plain; then Samantha;
// then any other en-US voice. Never novelty voices; avoid compact voices when identifiable. No picker.
const NOVELTY = /\b(albert|bad news|bahh|bells|boing|bubbles|cellos|good news|jester|organ|superstar|trinoids|whisper|wobble|zarvox|fred|junior|ralph|kathy|eddy|flo|grandma|grandpa|reed|rocko|sandy|shelley)\b/i;
function vQuality(v) { const s = `${v.name} ${v.voiceURI}`.toLowerCase();
  if (/premium/.test(s)) return 3; if (/enhanced/.test(s)) return 2; if (/compact/.test(s)) return 0; return 1; }
function vLabel(v) { if (!v) return 'none'; const q = vQuality(v); const tag = q === 3 ? 'Premium' : q === 2 ? 'Enhanced' : q === 0 ? 'Compact' : '';
  return tag && !new RegExp(tag, 'i').test(v.name) ? `${v.name} (${tag})` : v.name; }
function vScore(v) {
  const name = `${v.name} ${v.voiceURI}`, q = vQuality(v);
  if (!/^en[-_]US/i.test(v.lang) || NOVELTY.test(v.name) || /eloquence/i.test(v.voiceURI)) return -1;
  let base = /\bava\b/i.test(name) ? 300 : /\bsamantha\b/i.test(name) ? 200 : 100;
  return base + q * 10 + (q === 0 ? -50 : 0);
}
function pickVoice() {
  if (!HAS_TTS) return; const vs = speechSynthesis.getVoices() || [];
  let best = null, bs = -1; for (const v of vs) { const sc = vScore(v); if (sc > bs) { bs = sc; best = v; } }
  voice = best || vs.find(v => /^en/i.test(v.lang) && !NOVELTY.test(v.name)) || null;
  const el = $('voicename'); if (el) el.textContent = vs.length ? `Voice: ${vLabel(voice)}` : 'Voice: loading...';
  const hint = $('avahint'); if (hint) hint.classList.toggle('hidden', !vs.length || !!(voice && /\bava\b/i.test(`${voice.name} ${voice.voiceURI}`)));
}
window.__voiceTest = { vScore, vLabel };
if (HAS_TTS) { pickVoice(); try { speechSynthesis.addEventListener('voiceschanged', pickVoice); } catch (_) { speechSynthesis.onvoiceschanged = pickVoice; } }
function unlockAudio() { // call synchronously inside a tap
  if (audioUnlocked) return; audioUnlocked = true;
  try { const AC = window.AudioContext || window.webkitAudioContext; if (AC) { const ac = new AC(); const b = ac.createBuffer(1, 1, 22050), src = ac.createBufferSource(); src.buffer = b; src.connect(ac.destination); src.start(0); ac.resume && ac.resume(); } } catch (_) {}
  if (HAS_TTS) { try { speechSynthesis.resume(); } catch (_) {} pickVoice(); }
}
function speak(text, then) {
  setStatus(text);
  const my = ++speakSeq; let fin = false;
  const done = () => { clearInterval(poll); if (fin) return; fin = true; if (my !== speakSeq) return; speaking = false; quietUntil = Date.now() + 200; micDot(); setTimeout(recStart, 150); then && then(); };
  let poll = null;
  if (!HAS_TTS || window.__muteSpeech) { setTimeout(done, 10); return; }
  speaking = true; micDot(); recStop();
  const u = new SpeechSynthesisUtterance(text); u.lang = 'en-US'; u.rate = RATE; u.volume = 1; if (voice) { try { u.voice = voice; } catch (_) {} }
  u.onend = done; u.onerror = done;
  const busy = speechSynthesis.speaking || speechSynthesis.pending;
  if (busy) speechSynthesis.cancel();
  const go = () => { try { speechSynthesis.resume(); } catch (_) {} speechSynthesis.speak(u); };
  if (busy) setTimeout(go, 120); else go(); // iOS can drop an utterance queued right after cancel()
  // iOS often never fires onend: watch speechSynthesis.speaking and finish ~150 ms after it stops,
  // instead of waiting out the long safety timer (which made every line feel slow).
  let started = false; const t0 = Date.now();
  poll = setInterval(() => { const sp = speechSynthesis.speaking; if (sp) started = true; else if (started || Date.now() - t0 > 1500) done(); }, 150);
  setTimeout(done, 1500 + text.length * 80); // last-resort safety timer
}
function testSound() {
  unlockAudio();
  if (!HAS_TTS) { setStatus('This browser has no speech output.', 'bad'); return; }
  speak('Sound test. Player one has one thousand two hundred fifty. Player two has six hundred.');
  checkSoundStarted();
}
function soundHint(show) { const h = $('soundhint'); if (h) h.classList.toggle('hidden', !show); }
function checkSoundStarted() {
  soundHint(false);
  setTimeout(() => { if (!speechSynthesis.speaking && speaking) { soundHint(true); setStatus('No speech started. Check the volume buttons and the Silent switch, then tap Test sound again.', 'bad'); } }, 1500);
}
function welcome() {
  const w = $('welcome'); if (!w || w.classList.contains('hidden')) return;
  unlockAudio(); // synchronous inside the tap
  w.classList.add('hidden');
  if (!HAS_TTS) { soundHint(true); return; }
  speak('Welcome to Barbs Scorekeeper. Sound is working.');
  checkSoundStarted();
}

// ---------- speech in ----------
let rec = null, recWanted = false, recRunning = false, handled = {};
function recStart() { if (!rec || !recWanted || speaking || recRunning) return; try { rec.start(); recRunning = true; micDot(true); } catch (_) {} }
function recStop() { if (rec && recRunning) { try { rec.abort(); } catch (_) {} } }
function startVoice() {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) { $('heardtxt').textContent = 'Voice not available in this browser. Use the touch backup.'; return; }
  rec = new SR(); rec.lang = 'en-US'; rec.continuous = true; rec.interimResults = true;
  let interimT = null;
  rec.onresult = ev => {
    if (speaking || Date.now() < quietUntil) return;
    const i = ev.results.length - 1, r = ev.results[i], text = r[0].transcript.trim();
    $('heardtxt').textContent = text;
    const fire = () => {
      const prev = handled[i] || '';
      let t = text; if (prev && text.startsWith(prev)) t = text.slice(prev.length).trim(); else if (prev === text) t = '';
      if (!t) return; handled[i] = text; heard(t);
    };
    clearTimeout(interimT);
    if (r.isFinal) fire(); else interimT = setTimeout(fire, 500); // iPhone may never send final text
  };
  rec.onerror = e => { if (e.error === 'not-allowed' || e.error === 'service-not-allowed') { recWanted = false; $('heardtxt').textContent = 'Microphone or speech recognition is blocked. Check Siri and microphone settings.'; } };
  rec.onend = () => { recRunning = false; handled = {}; micDot(); if (recWanted && !speaking) setTimeout(recStart, 100); };
  recWanted = true; recStart();
}
function micDot(on) { const d = $('micdot'); d.className = 'mic' + (speaking ? ' speak' : (recWanted || on ? ' on' : '')); }

// ---------- state helpers ----------
const P = () => g.players[g.cur];
function push() { history.push({ g, phase, lastRoll }); if (history.length > 200) history.shift(); }
function setStatus(t, cls = '') { const s = $('status'); s.textContent = t; s.className = cls; }
function logLine() { $('log').innerHTML = g.log.slice().reverse().map(t => `<li>${esc(t)}</li>`).join(''); }
function nextPrompt() { return `${P().name}, roll ${g.turn.dice === 5 ? 'all five' : g.turn.dice}.`; }

function render() {
  if (!g) return;
  $('board').innerHTML = g.players.map((p, i) =>
    `<div class="pl ${i === g.cur && g.winner === null ? 'cur' : ''} ${p.on ? '' : 'off'}"><div class="n">${esc(p.name)}</div><div class="s">${fmt(p.score)}</div><div class="tag">${p.on ? 'need ' + fmt(TARGET - p.score) : 'not on board'}</div></div>`).join('');
  logLine();
  $('who').textContent = g.winner !== null ? `${g.players[g.winner].name} wins!` : `${P().name}'s turn`;
  $('turnpts').textContent = g.winner !== null ? '' : `Turn: ${fmt(g.turn.pts)} · ${g.turn.dice} dice`;
  const shown = phase === 'confirmRoll' ? pending.faces : (g.turn.roll || manual);
  $('rollrow').innerHTML = shown.map((f, i) =>
    `<div class="die ${selected.has(i) ? 'sel' : ''} ${phase === 'confirmRoll' || (!g.turn.roll && manual.length) ? 'pending' : ''}" data-i="${i}">${f}</div>`).join('');
}
const esc = s => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// ---------- game flow ----------
function proposeRoll(faces, src) {
  if (g.winner !== null) return;
  if (faces.length !== g.turn.dice) { speak(`I need ${g.turn.dice} dice, I got ${faces.length}.`); return; }
  clearTimeout(confirmTimer);
  pending = { faces: [...faces].sort((a, b) => a - b), src }; phase = 'confirmRoll'; manual = []; selected.clear(); render();
  speak(facesSay(pending.faces) + '.', () => { if (phase === 'confirmRoll') confirmTimer = setTimeout(commitRoll, CONFIRM_MS); });
}
function commitRoll() {
  clearTimeout(confirmTimer); if (phase !== 'confirmRoll') return;
  const faces = pending.faces; pending = null;
  push(); const before = g;
  try {
    const r = applyRoll(g, faces); g = r.game; lastRoll = { faces, before }; camHold = true;
    if (r.event === 'bust') { phase = 'roll'; logLine(g.log.at(-1)); render(); speak(`Bust, ${r.why}. ${nextPrompt()}`); setStatus(`Bust (${r.why}). ${nextPrompt()}`, 'bad'); }
    else { phase = 'keep'; render(); speak('Keep?'); }
  } catch (e) { history.pop(); phase = 'roll'; render(); speak(e.message); }
}
function doKeep(keep) {
  if (!g.turn.roll) { speak('Roll first.'); return; }
  if (keep === null) { speak('Which dice do you keep?'); return; }
  push();
  try {
    const r = applyKeep(g, keep); g = r.game; lastRoll = null; selected.clear(); camHold = true;
    if (r.event === 'win') { phase = 'over'; logLine(g.log.at(-1)); render(); speak(`${P().name} hits exactly ten thousand and wins!`, null); setStatus(`${P().name} wins!`, 'good'); return; }
    phase = 'roll'; render();
    speak(`${r.pts}. Turn ${g.turn.pts}. ${r.hot ? 'Hot dice, roll five.' : 'Roll ' + g.turn.dice + '.'}`);
  } catch (e) { history.pop(); speak(e.message); }
}
function askBank(keep) {
  let g2 = g;
  try {
    if (g.turn.roll) {
      const r = applyKeep(g, keep || 'all');
      if (r.event === 'win') { push(); g = r.game; phase = 'over'; render(); speak(`${P().name} hits exactly ten thousand and wins!`); setStatus(`${P().name} wins!`, 'good'); return; }
      g2 = r.game;
    }
  } catch (e) { speak(e.message); return; }
  const c = canBank(g2); if (!c.ok) { speak(c.why); return; }
  const p = g2.players[g2.cur];
  pending = { g2, back: phase }; phase = 'confirmBank';
  speak(`Bank ${g2.turn.pts}, total ${p.score + g2.turn.pts}?`);
}
function commitBank() {
  push(); const r = applyBank(pending.g2); g = r.game; pending = null; lastRoll = null; selected.clear(); camHold = true;
  logLine(g.log.at(-1));
  if (r.event === 'win') { phase = 'over'; render(); speak(`${P().name} wins with exactly ten thousand!`); setStatus(`${P().name} wins!`, 'good'); return; }
  phase = 'roll'; render(); speak(`Banked. ${nextPrompt()}`);
}
function undo() {
  clearTimeout(confirmTimer); pending = null;
  const h = history.pop(); if (!h) { speak('Nothing to undo.'); return; }
  g = h.g; phase = h.phase === 'confirmRoll' || h.phase === 'confirmBank' ? (g.turn.roll ? 'keep' : 'roll') : h.phase; lastRoll = h.lastRoll; selected.clear(); manual = [];
  render(); speak(`Undone. ${P().name}, turn ${g.turn.pts}${g.turn.roll ? ', roll was ' + facesSay(g.turn.roll) : ', ' + g.turn.dice + ' dice to roll'}.`);
}
function sayScores() {
  speak(g.players.map(p => `${p.name} ${p.score}`).join(', ') + `. ${P().name} has ${g.turn.pts} this turn.`);
}
function fixFaces(faces, from, to) {
  const i = faces.indexOf(from); if (i < 0) return null;
  const f = [...faces]; f[i] = to; return f;
}

function heard(text) {
  const cmd = parseCommand(text, { state: phase, roll: g && (g.turn.roll || pending?.faces), dice: g && g.turn.dice });
  if (!cmd || !g) return;
  switch (cmd.cmd) {
    case 'undo': return undo();
    case 'repeat': return sayScores();
    case 'newgame': phase === 'confirmNew' ? null : (pending = { back: phase }, phase = 'confirmNew', speak('Start a new game? Say yes.')); return;
    case 'yes':
      if (phase === 'confirmRoll') return commitRoll();
      if (phase === 'confirmBank') return commitBank();
      if (phase === 'confirmNew') return location.reload();
      return;
    case 'no':
      if (phase === 'confirmRoll') { clearTimeout(confirmTimer); pending = null; phase = 'roll'; camHold = true; render(); speak('Okay. Say the dice, or I will read them again.'); }
      else if (phase === 'confirmBank' || phase === 'confirmNew') { phase = pending.back; pending = null; render(); speak('Cancelled.'); }
      return;
    case 'fix': {
      if (phase === 'confirmRoll') { const f = fixFaces(pending.faces, cmd.from, cmd.to); if (!f) return speak(`I don't have a ${WORD[cmd.from]}.`); return proposeRoll(f, 'voice'); }
      if (lastRoll) { // correct the roll just accepted (also undoes a bust)
        const f = fixFaces(lastRoll.faces, cmd.from, cmd.to); if (!f) return speak(`I don't have a ${WORD[cmd.from]}.`);
        g = lastRoll.before; history.pop(); lastRoll = null; phase = 'roll'; return proposeRoll(f, 'voice');
      }
      return speak('Nothing to correct.');
    }
    case 'setroll':
      if (phase === 'roll' || phase === 'confirmRoll') return proposeRoll(cmd.faces, 'voice');
      if (phase === 'keep' && lastRoll) { g = lastRoll.before; history.pop(); lastRoll = null; phase = 'roll'; return proposeRoll(cmd.faces, 'voice'); }
      return;
    case 'keep':
      if (phase === 'confirmRoll') { commitRoll(); if (phase !== 'keep') return; }
      if (phase === 'keep') return doKeep(cmd.keep);
      return;
    case 'bank':
      if (phase === 'confirmRoll') { commitRoll(); if (phase !== 'keep') return; }
      if (phase === 'keep' || phase === 'roll') return askBank(cmd.keep);
      return;
  }
}

// ---------- camera ----------
let video, ctx2, octx, camHold = false, steadyKey = '', steadyN = 0, lastRes = null;
const FW = 640, FH = 480;
// Version 7: iPhone showed a black camera box. The camera now starts before the mic, every stage is shown on screen,
// a muted or frozen picture restarts the camera on its own, and tapping the camera box restarts it too.
let camRestarting = false, frameTimer = null, camWatch = null, camStream = null, camState = 'off', camFrames = 0, camLastFrames = 0, camStill = 0, camTries = 0, camLastStart = 0;
const camNote = t => { $('camnote').textContent = t; };
function camStop() { try { camStream && camStream.getTracks().forEach(t => t.stop()); } catch (_) {} camStream = null; }
function countFrames() { // counts real decoded frames where the browser supports it
  if (video && video.requestVideoFrameCallback) video.requestVideoFrameCallback(() => { camFrames++; countFrames(); });
}
async function getCam() {
  const tries = [
    { video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 960 } }, audio: false },
    { video: { facingMode: 'environment' }, audio: false },
    { video: true, audio: false }];
  let err;
  for (const c of tries) { try { return await navigator.mediaDevices.getUserMedia(c); } catch (e) { err = e; if (e.name === 'NotAllowedError' || e.name === 'SecurityError') break; } }
  throw err;
}
async function startCamera(why) {
  video = $('video');
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { camState = 'unsupported'; camNote('This browser can\'t open the camera here. Open the app in Safari. Say the dice instead.'); return; }
  camState = 'starting'; camLastStart = Date.now(); camTries++;
  camNote(why ? 'No picture. Restarting camera…' : 'Starting camera…');
  video.muted = true; video.setAttribute('muted', ''); video.setAttribute('playsinline', ''); video.playsInline = true; video.autoplay = true;
  let s;
  try { s = await getCam(); }
  catch (e) { camState = 'error'; camNote('Camera off (' + e.name + '). Tap here to try again, or say the dice.'); return; }
  camStop(); camStream = s; video.srcObject = s;
  const t = s.getVideoTracks()[0];
  if (t) { t.onmute = () => { camNote('Camera paused by iPhone. Restarting…'); }; t.onended = () => { camState = 'ended'; }; }
  try { await Promise.race([video.play(), new Promise((_, r) => setTimeout(() => r(new Error('play timeout')), 3000))]); }
  catch (e) { camNote('Camera allowed, picture not showing yet. Tap here.'); }
  if (!ctx2) { const c = document.createElement('canvas'); c.width = FW; c.height = FH; ctx2 = c.getContext('2d', { willReadFrequently: true }); }
  if (!octx) { const o = $('overlay'); o.width = FW; o.height = FH; octx = o.getContext('2d'); }
  camState = 'on'; camStill = 0; camLastFrames = camFrames; countFrames();
  if (video.videoWidth) camNote('Camera on. Waiting for your roll.');
  if (!frameTimer) frameTimer = setInterval(frame, FRAME_MS);
  if (!camWatch) camWatch = setInterval(camCheck, 1000);
}
function camLive() { // is a real picture arriving?
  const t = camStream && camStream.getVideoTracks()[0];
  if (!t || t.readyState === 'ended') return false;
  if (t.muted || !video.videoWidth || video.readyState < 2) return false;
  if (video.requestVideoFrameCallback) { const moving = camFrames !== camLastFrames; camLastFrames = camFrames; return moving; }
  return true;
}
function camCheck() {
  if (camState !== 'on' || camRestarting) return;
  if (video.paused) video.play().catch(() => {});
  if (camLive()) { camStill = 0; if (/Starting|Restarting|paused|not showing/.test($('camnote').textContent)) camNote('Camera on. Waiting for your roll.'); return; }
  camStill++;
  // no picture for 3 s: restart the camera, backing off after repeated failures
  if (camStill >= 3 && Date.now() - camLastStart > Math.min(3000 * camTries, 15000)) camRestart('auto');
}
function camRestart(why) {
  if (camRestarting) return; camRestarting = true;
  startCamera(why).finally(() => { camRestarting = false; });
}
function frame() {
  if (!video || video.readyState < 2 || !g || g.winner !== null) return;
  if (phase !== 'roll' || speaking) { steadyN = 0; steadyKey = ''; return; } // only read dice when waiting for a roll
  // draw the frame with the same centre-crop as object-fit:cover at 4:3
  const vw = video.videoWidth, vh = video.videoHeight, sc = Math.max(FW / vw, FH / vh);
  const sw = FW / sc, sh = FH / sc; ctx2.drawImage(video, (vw - sw) / 2, (vh - sh) / 2, sw, sh, 0, 0, FW, FH);
  const want = g.turn.dice;
  if (cvWorker && cvBusy && performance.now() - cvSent > 1500) { if (++cvMiss >= 2) workerFail('no reply'); cvBusy = false; }
  if (cvWorker && cvReady) { // off-main-thread path: send the frame, drop frames while the worker is busy
    if (cvBusy) return; cvBusy = true; cvSent = performance.now();
    const img = ctx2.getImageData(0, 0, FW, FH);
    cvWorker.postMessage({ id: ++cvId, buf: img.data.buffer, w: FW, h: FH, expect: want }, [img.data.buffer]);
    return;
  }
  const t0 = performance.now();
  const res = readDice(toGray(ctx2.getImageData(0, 0, FW, FH).data, FW, FH), FW, FH, { expect: want });
  handleRead(res, want, performance.now() - t0);
}
// Version 6: the worker must say hello within 2 s and answer frames within 1.5 s, or we read dice on the main thread
// (some iPhone Safari versions load module workers silently broken, which left the camera never reading in v5).
let cvWorker = null, cvReady = false, cvBusy = false, cvId = 0, cvSent = 0, cvMiss = 0, cvMode = 'main';
function workerFail(why) { try { cvWorker && cvWorker.terminate(); } catch (_) {} cvWorker = null; cvReady = false; cvBusy = false; cvMode = 'main'; window.__cvWhy = why; }
try {
  if (!window.__noWorker) {
    cvWorker = new Worker('./cv-worker.js', { type: 'module' });
    cvWorker.onmessage = e => {
      if (e.data && e.data.hello) { cvReady = true; cvMode = 'bg'; return; }
      cvBusy = false; cvMiss = 0; if (!g || g.winner !== null || phase !== 'roll' || speaking) return; handleRead(e.data.res, g.turn.dice, e.data.ms);
    };
    cvWorker.onerror = () => workerFail('error'); cvWorker.onmessageerror = () => workerFail('messageerror');
    setTimeout(() => { if (!cvReady) workerFail('no hello'); }, 2000);
  }
} catch (_) { workerFail('constructor'); }
function handleRead(res, want, ms) {
  lastRes = res; drawOverlay(res);
  const ok = res.ok && res.faces.length === want;
  $('camnote').textContent = `${ok ? 'Reading ' + res.faces.join(' ') : (res.why || 'Looking for ' + want + ' dice')} · ${Math.round(ms)} ms ${cvMode}`;
  const key = ok ? res.faces.join('') : '';
  if (camHold) { if (!ok || (lastRoll && key !== lastRoll.faces.join(''))) camHold = false; steadyN = 0; return; }
  if (phase !== 'roll' || speaking || !ok) { steadyN = 0; steadyKey = ''; return; }
  if (key === steadyKey) steadyN++; else { steadyKey = key; steadyN = 1; }
  if (steadyN >= STEADY_N) { steadyN = 0; proposeRoll(res.faces, 'camera'); }
}
function drawOverlay(res) {
  octx.clearRect(0, 0, FW, FH);
  for (const d of res.dice || []) {
    octx.strokeStyle = d.ok ? '#5fd18b' : '#ff6b5e'; octx.lineWidth = 3;
    octx.beginPath(); octx.arc(d.x, d.y, Math.max(d.r, 14), 0, 7); octx.stroke();
    octx.fillStyle = '#f5c542'; octx.font = 'bold 28px system-ui'; octx.fillText(d.face, d.x + d.r + 2, d.y - d.r);
  }
}
function snapPhoto() {
  if (!ctx2) { setStatus('Camera is off.'); return; }
  const r = lastRes ? lastRes.faces.join('') : 'none';
  ctx2.canvas.toBlob(b => {
    const a = document.createElement('a'); a.href = URL.createObjectURL(b);
    a.download = `barbs-test-${Date.now()}-expect${g.turn.dice}-read${r}.jpg`; a.click();
  }, 'image/jpeg', 0.92);
}

// ---------- setup & touch backup ----------
function setup() {
  const sel = $('nplayers');
  for (let n = 1; n <= 8; n++) sel.add(new Option(n, n, false, n === 2));
  const names = () => { const n = +sel.value, box = $('names'), old = [...box.querySelectorAll('input')].map(i => i.value);
    box.innerHTML = ''; for (let i = 0; i < n; i++) { const inp = document.createElement('input'); inp.value = old[i] || `Player ${i + 1}`; box.appendChild(inp); } };
  sel.onchange = names; names();
  $('start').onclick = () => {
    unlockAudio(); // must stay synchronous inside the tap for iPhone Safari
    const ns = [...$('names').querySelectorAll('input')].map((i, k) => i.value.trim() || `Player ${k + 1}`);
    g = newGame(ns); phase = 'roll'; history = [];
    $('setup').classList.add('hidden'); $('game').classList.remove('hidden'); render();
    speak(`New game, ${ns.length} players. ${nextPrompt()}`); // first speech inside the tap
    startCamera().finally(() => setTimeout(startVoice, 400)); // camera first: starting the mic first can blank the camera on iPhone
    try { navigator.wakeLock && navigator.wakeLock.request('screen').catch(() => {}); } catch (_) {}
  };
  document.querySelectorAll('.testsound').forEach(b => b.onclick = testSound);
  $('welcome').onclick = welcome; $('welcome').onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') welcome(); };
  document.querySelectorAll('#faceentry [data-f]').forEach(b => b.onclick = () => {
    if (phase !== 'roll' && phase !== 'confirmRoll') return;
    if (phase === 'confirmRoll') { clearTimeout(confirmTimer); pending = null; phase = 'roll'; }
    manual.push(+b.dataset.f); render(); if (manual.length === g.turn.dice) proposeRoll(manual, 'touch');
  });
  $('clearroll').onclick = () => { manual = []; render(); };
  $('rollrow').onclick = e => { const d = e.target.closest('.die'); if (!d || phase !== 'keep') return;
    const i = +d.dataset.i; selected.has(i) ? selected.delete(i) : selected.add(i); render(); };
  $('camwrap').onclick = () => { if (video && video.srcObject && camLive()) { video.play().catch(() => {}); return; } camTries = 0; camRestart('tap'); };
  $('btnaccept').onclick = () => phase === 'confirmRoll' && commitRoll();
  $('btnkeep').onclick = () => phase === 'keep' && doKeep(selected.size ? [...selected].map(i => g.turn.roll[i]) : null);
  $('btnbank').onclick = () => (phase === 'keep' || phase === 'roll') && askBank(selected.size ? [...selected].map(i => g.turn.roll[i]) : null);
  $('btnyes').onclick = () => heard('yes');
  $('btnundo').onclick = undo;
  $('cmdgo').onclick = () => { heard($('cmd').value); $('cmd').value = ''; };
  $('cmd').onkeydown = e => { if (e.key === 'Enter') $('cmdgo').onclick(); };
  $('snap').onclick = snapPhoto;
  $('newgame').onclick = () => heard('new game');
  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then(r => r.update()).catch(() => {});
}
setup();
window.__barbs = { heard, proposeRoll, speak, cvMode: () => cvMode, cam: () => ({ camState, camTries, note: $('camnote').textContent }), state: () => ({ g, phase, pending }) };
