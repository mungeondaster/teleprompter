'use strict';
/* Cue teleprompter: editor, prompter engine, camera + recording, Bluetooth keyboard/gamepad control. */

const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];

/* ================= settings ================= */
const SAMPLE = `Welcome to Cue.

Paste your script here, or open a .txt, .docx or .doc file with the Open file button.

[smile]

Tap the screen to start and stop scrolling. Drag to move the text by hand.

Use a Bluetooth remote, keyboard or game controller to run the prompter hands-free. Set up the buttons under Controller.

For a teleprompter rig with glass, turn on Mirror so the reflected text reads the right way round.

In Camera mode the script floats over your camera so you can record yourself while you read.

[pause]

Thanks for watching!`;

const DEFAULTS = {
  script: SAMPLE, fontSize: 56, lineHeight: 1.4, margin: 8, font: 'sans', align: 'left', bold: false,
  textColor: '#ffffff', bgColor: '#000000', cues: true, cueColor: '#ffd166',
  speed: 5, countdown: 3, guide: true, guidePos: 30, stick: true,
  mirrorH: false, mirrorV: false,
  overlayHeight: 45, overlayHeightLand: 100, overlayWidthLand: 70, camSide: 'auto', overlayDim: 55, recScroll: true, audio: true, audioClean: false, quality: '1080', facing: 'user',
};
const FONTS = {
  sans: 'system-ui, -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif',
  serif: 'Georgia, "Times New Roman", serif',
  verdana: 'Verdana, Tahoma, sans-serif',
  narrow: '"Arial Narrow", "Roboto Condensed", "Helvetica Neue", sans-serif',
  mono: 'ui-monospace, Menlo, Consolas, "Roboto Mono", monospace',
};
const STORE = 'cue.settings.v1', MAPSTORE = 'cue.controls.v1';
let S = load(STORE, DEFAULTS);
function load(key, def) {
  try { return { ...def, ...JSON.parse(localStorage.getItem(key) || '{}') }; } catch { return { ...def }; }
}
let saveTimer;
function save() { clearTimeout(saveTimer); saveTimer = setTimeout(() => localStorage.setItem(STORE, JSON.stringify(S)), 250); }

/* ================= editor UI ================= */
const scriptEl = $('#script');
scriptEl.value = S.script;
scriptEl.addEventListener('input', () => { S.script = scriptEl.value; save(); stats(); });
function stats() {
  const words = (S.script.match(/\S+/g) || []).length;
  const mins = words / 150;
  $('#scriptStats').textContent = `${words} words · ~${mins < 1 ? '<1' : Math.round(mins)} min read`;
}

const FMT = {
  fontSize: v => v + 'px', lineHeight: v => (+v).toFixed(2), margin: v => v + '%', speed: v => v,
  countdown: v => v == 0 ? 'off' : v + 's', guidePos: v => v + '%', overlayHeight: v => v + '%', overlayHeightLand: v => v + '%', overlayWidthLand: v => v + '%', overlayDim: v => v + '%',
};
const isLandscape = () => matchMedia('(orientation: landscape)').matches;
const areaHeight = () => isLandscape() ? S.overlayHeightLand : S.overlayHeight;
// Which side of the screen the front camera is on when the phone is sideways.
// landscape-primary = top of the phone turned to the left, so the camera is on the left.
function cameraSide() {
  if (S.camSide !== 'auto') return S.camSide;
  const t = screen.orientation?.type;
  if (t) return t === 'landscape-secondary' ? 'right' : 'left';
  return window.orientation === -90 ? 'right' : 'left';
}
// Sideways script box in px: hugs the camera side and never runs under the record-button column.
function landBox() {
  const side = cameraSide(), col = $('#colProbe').offsetWidth || 104;
  const w = Math.round((innerWidth - col) * S.overlayWidthLand / 100);
  return { side, w, left: side === 'left' ? 0 : innerWidth - w };
}
function bindControls() {
  for (const key of Object.keys(DEFAULTS)) {
    const el = document.getElementById(key);
    if (!el || key === 'script') continue;
    const isBool = el.type === 'checkbox';
    const sync = () => {
      if (isBool) el.checked = !!S[key]; else el.value = S[key];
      const out = document.getElementById(key + 'Val');
      if (out) out.textContent = FMT[key] ? FMT[key](S[key]) : S[key];
    };
    sync();
    el._sync = sync;
    el.addEventListener('input', () => {
      S[key] = isBool ? el.checked : (el.type === 'range' ? +el.value : el.value);
      sync(); save(); applyStyle(); markSwatches();
    });
  }
  $$('.swatches').forEach(box => {
    box.addEventListener('click', e => {
      const b = e.target.closest('button'); if (!b) return;
      const key = box.dataset.target;
      S[key] = getComputedStyle(b).getPropertyValue('--c').trim();
      document.getElementById(key)._sync(); save(); applyStyle(); markSwatches();
    });
  });
  markSwatches();
}
function markSwatches() {
  $$('.swatches').forEach(box => {
    const v = (S[box.dataset.target] || '').toLowerCase();
    box.querySelectorAll('button').forEach(b => b.classList.toggle('on', getComputedStyle(b).getPropertyValue('--c').trim().toLowerCase() === v));
  });
}
$('#btnReset').addEventListener('click', () => {
  if (!confirm('Reset all display settings? Your script is kept.')) return;
  S = { ...DEFAULTS, script: S.script };
  Object.keys(DEFAULTS).forEach(k => document.getElementById(k)?._sync?.());
  save(); applyStyle(); markSwatches();
});

/* text styling shared by preview and prompter */
function textStyle(el, sizeScale = 1) {
  el.style.fontFamily = FONTS[S.font] || FONTS.sans;
  el.style.fontSize = S.fontSize * sizeScale + 'px';
  el.style.lineHeight = S.lineHeight;
  el.style.fontWeight = S.bold ? '700' : '400';
  el.style.color = S.textColor;
  el.style.textAlign = S.align;
  el.style.paddingLeft = el.style.paddingRight = S.margin + '%';
}
function applyStyle() {
  const pv = $('#previewText');
  textStyle(pv, Math.min(1, 26 / S.fontSize * 1.4));
  pv.innerHTML = renderScript('This is how your script will look.\n[pause] Then keep reading.');
  $('#preview').style.background = S.bgColor;
  pv.style.transform = mirrorTransform();
  if (!$('#stage').hidden) layoutStage(true);
}
function mirrorTransform(force) {
  if (mode === 'camera' && !force) return '';
  return `scale(${S.mirrorH ? -1 : 1}, ${S.mirrorV ? -1 : 1})`;
}
function esc(s) { return s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }
function renderScript(text) {
  const h = esc(text);
  return S.cues ? h.replace(/\[[^\]\n]{1,80}\]/g, m => `<span class="cue" style="color:${S.cueColor}">${m}</span>`) : h;
}

/* ================= file import ================= */
async function openFile(file) {
  try {
    const text = await Importers.importFile(file);
    if (!text.trim()) throw new Error('No text was found in that file.');
    if (S.script.trim() && S.script !== SAMPLE && !confirm(`Replace the current script with “${file.name}”?`)) return;
    scriptEl.value = S.script = text; save(); stats();
  } catch (err) {
    alert(err.message || 'Could not open that file.');
    console.error(err);
  }
}
$('#fileInput').addEventListener('change', e => { const f = e.target.files[0]; if (f) openFile(f); e.target.value = ''; });
scriptEl.addEventListener('dragover', e => { e.preventDefault(); scriptEl.classList.add('dragover'); });
scriptEl.addEventListener('dragleave', () => scriptEl.classList.remove('dragover'));
scriptEl.addEventListener('drop', e => {
  e.preventDefault(); scriptEl.classList.remove('dragover');
  const f = e.dataTransfer.files[0]; if (f) openFile(f);
});

/* ================= stage / prompter engine ================= */
const stage = $('#stage'), viewport = $('#viewport'), flip = $('#flip'), scroller = $('#scroller');
const guideLine = $('#guideLine'), hud = $('#hud'), cdEl = $('#countdownEl'), toastEl = $('#toast');
let mode = null;                 // 'prompter' | 'camera'
const P = { pos: 0, max: 0, playing: false, counting: false, vh: 0, scrub: 0 };

function speedPx() { return S.speed * S.fontSize * 0.12; }   // px per second, scales with text size

async function enterStage(m) {
  mode = m;
  $('#home').hidden = true;
  stage.hidden = false;
  stage.classList.toggle('camera', m === 'camera');
  scroller.innerHTML = renderScript(S.script) + '\n';
  P.pos = 0; P.playing = false;
  layoutStage();
  updateHud(); showHud();
  requestWake();
  goFullscreen();
  if (m === 'camera') await startCamera();
}
function exitStage() {
  if (recorder && recorder.state !== 'inactive') { stopRecording(); }
  pause(); cancelCountdown();
  stopCamera();
  stage.hidden = true; $('#home').hidden = false;
  mode = null;
  releaseWake();
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
}

function layoutStage(keepRatio) {
  const ratio = P.max ? P.pos / P.max : 0;
  const camera = mode === 'camera';
  stage.style.background = camera ? '#000' : S.bgColor;
  viewport.style.height = camera ? areaHeight() + '%' : '';
  const land = camera && isLandscape();
  stage.classList.toggle('land', land);
  if (land) {
    const b = landBox();
    stage.classList.toggle('cam-right', b.side === 'right');
    viewport.style.left = b.left + 'px'; viewport.style.width = b.w + 'px'; viewport.style.right = 'auto';
  } else {
    stage.classList.remove('cam-right');
    viewport.style.left = viewport.style.width = viewport.style.right = '';
  }
  viewport.style.background = camera ? `rgba(0,0,0,${S.overlayDim / 100})` : 'transparent';
  textStyle(scroller);
  flip.style.transform = mirrorTransform();
  P.vh = viewport.clientHeight;
  const guidePx = Math.round(P.vh * (camera ? Math.min(S.guidePos, 40) : S.guidePos) / 100);
  scroller.style.paddingTop = guidePx + 'px';
  scroller.style.paddingBottom = (P.vh - guidePx) + 'px';
  guideLine.hidden = !S.guide;
  guideLine.style.top = guidePx + S.fontSize * S.lineHeight * 0.5 + 'px';
  P.max = Math.max(0, scroller.scrollHeight - P.vh);
  if (keepRatio) P.pos = ratio * P.max;
  $('#hudMirror').classList.toggle('on', S.mirrorH || S.mirrorV);
  $('#hudMirror').hidden = camera;
  render(true);
}
addEventListener('resize', () => { if (mode) layoutStage(true); });
// Turning the phone 180° (camera left <-> right) keeps the same size, so resize doesn't fire.
const onTurn = () => { if (mode) layoutStage(true); if (!ap.hidden) showAreaPreview(); };
screen.orientation?.addEventListener?.('change', onTurn);
addEventListener('orientationchange', () => setTimeout(onTurn, 50));

let lastPos = -1;
function render(force) {
  P.pos = Math.max(0, Math.min(P.max, P.pos));
  if (!force && Math.abs(P.pos - lastPos) < 0.05) return;
  lastPos = P.pos;
  scroller.style.transform = `translate3d(0, ${-P.pos}px, 0)`;
  $('#progress div').style.width = (P.max ? P.pos / P.max * 100 : 0) + '%';
}

let lastT = performance.now(), leftTimer = 0;
function loop(t) {
  const dt = Math.min(0.25, (t - lastT) / 1000); lastT = t;
  pollGamepads();
  if (mode) {
    if (P.playing && !P.counting) {
      P.pos += speedPx() * dt;
      if (P.pos >= P.max) { P.pos = P.max; pause(); }
    }
    if (P.scrub) P.pos += P.scrub * dt;
    render();
    if ((leftTimer += dt) > 0.5) { leftTimer = 0; updateLeft(); }
  }
  requestAnimationFrame(loop);
}
requestAnimationFrame(loop);

function play() {
  if (P.pos >= P.max - 1) P.pos = 0;
  P.playing = true; updateHud(); hideHudSoon();
  if (S.countdown > 0 && P.pos < 2) runCountdown();
}
function pause() { P.playing = false; cancelCountdown(); updateHud(); showHud(); }
function togglePlay() { P.playing ? pause() : play(); }

let cdTimer = null;
function runCountdown() {
  cancelCountdown();
  P.counting = true;
  let n = S.countdown;
  cdEl.style.transform = mirrorTransform();
  const tick = () => {
    if (n <= 0) { cdEl.classList.remove('show'); P.counting = false; cdTimer = null; return; }
    cdEl.textContent = n--; cdEl.classList.add('show');
    cdTimer = setTimeout(tick, 1000);
  };
  tick();
}
function cancelCountdown() { clearTimeout(cdTimer); cdTimer = null; P.counting = false; cdEl.classList.remove('show'); }

function nudgeSpeed(d) {
  S.speed = Math.max(0.5, Math.min(30, Math.round((S.speed + d) * 2) / 2));
  $('#speed')._sync(); save(); updateHud(); toast('Speed ' + S.speed);
}
function nudgeFont(d) {
  S.fontSize = Math.max(20, Math.min(180, S.fontSize + d));
  $('#fontSize')._sync(); save(); applyStyle(); toast('Text ' + S.fontSize + 'px');
}
function jump(dir) { P.pos += dir * P.vh * 0.4; render(); }

function updateHud() {
  $('#hudPlay').textContent = P.playing ? '❚❚' : '▶';
  $('#hudSpeed').textContent = S.speed;
  updateLeft();
}
function updateLeft() {
  const secs = Math.max(0, (P.max - P.pos) / speedPx());
  $('#hudLeft').textContent = fmtTime(secs) + ' left';
}
function fmtTime(s) { s = Math.round(s); return String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0'); }

let hudTimer;
function showHud() { hud.classList.remove('hide'); clearTimeout(hudTimer); if (P.playing) hideHudSoon(); }
function hideHudSoon() {
  clearTimeout(hudTimer);
  // sideways camera mode: the controls cover the script, so get them out of the way quickly
  const delay = mode === 'camera' && isLandscape() ? 900 : 2500;
  hudTimer = setTimeout(() => { if (P.playing) hud.classList.add('hide'); }, delay);
}

let toastTimer;
function toast(msg) {
  toastEl.textContent = msg; toastEl.classList.add('show');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => toastEl.classList.remove('show'), 900);
}

/* touch / mouse on the stage: tap = play/pause, drag = scroll by hand */
let drag = null;
stage.addEventListener('pointerdown', e => {
  if (e.target.closest('#hud, button')) return;   // only real buttons and the control bar are excluded
  drag = { y: e.clientY, pos: P.pos, moved: false, wasPlaying: P.playing };
});
stage.addEventListener('pointermove', e => {
  if (!drag) return;
  const dy = e.clientY - drag.y;
  if (!drag.moved && Math.abs(dy) > 8) { drag.moved = true; if (P.playing) { P.playing = false; updateHud(); } }
  if (drag.moved) { P.pos = drag.pos - dy * (S.mirrorV && mode !== 'camera' ? -1 : 1); render(); }
});
stage.addEventListener('pointerup', () => {
  if (!drag) return;
  if (!drag.moved) { togglePlay(); showHud(); }   // tap anywhere (outside the buttons) pauses / resumes
  else if (drag.wasPlaying) { P.playing = true; updateHud(); }
  drag = null;
});
stage.addEventListener('pointercancel', () => { drag = null; });
stage.addEventListener('wheel', e => { e.preventDefault(); P.pos += e.deltaY * (S.mirrorV && mode !== 'camera' ? -1 : 1); render(); }, { passive: false });
stage.addEventListener('mousemove', () => showHud());

hud.addEventListener('click', e => { const b = e.target.closest('[data-act]'); if (b) { doAction(b.dataset.act); showHud(); } });

$('#btnPrompter').addEventListener('click', () => enterStage('prompter'));
$('#btnCamera').addEventListener('click', () => enterStage('camera'));

/* ================= actions + controller mapping ================= */
const ACTIONS = [
  ['playPause', 'Play / pause'], ['faster', 'Speed up'], ['slower', 'Slow down'],
  ['back', 'Jump back'], ['forward', 'Jump forward'], ['top', 'Back to top'],
  ['bigger', 'Bigger text'], ['smaller', 'Smaller text'], ['mirror', 'Toggle mirror'],
  ['record', 'Start / stop recording'], ['exit', 'Exit prompter'],
];
// k:<key> = keyboard / remote key, g:<n> = standard gamepad button n
const DEFAULT_MAP = {
  playPause: ['k:Space', 'k:Enter', 'k:MediaPlayPause', 'k:k', 'g:0'],
  faster: ['k:ArrowRight', 'k:d', 'g:15', 'g:7'],
  slower: ['k:ArrowLeft', 'k:a', 'g:14', 'g:6'],
  back: ['k:ArrowUp', 'k:PageUp', 'k:w', 'g:12'],
  forward: ['k:ArrowDown', 'k:PageDown', 'k:s', 'g:13'],
  top: ['k:Home', 'g:3'],
  bigger: ['k:]', 'k:=', 'g:5'],
  smaller: ['k:[', 'k:-', 'g:4'],
  mirror: ['k:m', 'g:2'],
  record: ['k:r', 'g:9'],
  exit: ['k:Escape', 'g:8', 'g:1'],
};
let MAP = loadMap();
function loadMap() {
  try { const m = JSON.parse(localStorage.getItem(MAPSTORE)); if (m) return { ...structuredClone(DEFAULT_MAP), ...m }; } catch {}
  return structuredClone(DEFAULT_MAP);
}
function saveMap() { localStorage.setItem(MAPSTORE, JSON.stringify(MAP)); }
function actionFor(binding) { return Object.keys(MAP).find(a => MAP[a].includes(binding)); }

const REPEATABLE = new Set(['faster', 'slower', 'back', 'forward', 'bigger', 'smaller']);
function doAction(a) {
  if (!mode) return;
  switch (a) {
    case 'playPause': togglePlay(); break;
    case 'faster': nudgeSpeed(0.5); break;
    case 'slower': nudgeSpeed(-0.5); break;
    case 'back': jump(-1); break;
    case 'forward': jump(1); break;
    case 'top': P.pos = 0; pause(); render(); toast('Top'); break;
    case 'bigger': nudgeFont(4); break;
    case 'smaller': nudgeFont(-4); break;
    case 'mirror':
      if (mode === 'camera') break;
      S.mirrorH = !S.mirrorH; $('#mirrorH')._sync(); save(); applyStyle(); toast(S.mirrorH ? 'Mirrored' : 'Normal'); break;
    case 'record': if (mode === 'camera') toggleRecording(); break;
    case 'exit': exitStage(); break;
  }
}

const GP_NAMES = ['A / Cross', 'B / Circle', 'X / Square', 'Y / Triangle', 'LB / L1', 'RB / R1', 'LT / L2', 'RT / R2',
  'Back / Select', 'Start / Options', 'L-stick click', 'R-stick click', 'D-pad up', 'D-pad down', 'D-pad left', 'D-pad right', 'Home / Guide'];
function bindingLabel(b) {
  const [t, v] = [b[0], b.slice(2)];
  if (t === 'g') return '🎮 ' + (GP_NAMES[+v] || 'Button ' + v);
  const nice = { Space: 'Space', ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→', PageUp: 'Page Up', PageDown: 'Page Down',
    MediaPlayPause: 'Media ⏯', Escape: 'Esc', AudioVolumeUp: 'Volume +', AudioVolumeDown: 'Volume −' };
  return '⌨ ' + (nice[v] || (v.length === 1 ? v.toUpperCase() : v));
}

let listening = null;   // action id while waiting for a press
function assign(binding) {
  for (const a in MAP) MAP[a] = MAP[a].filter(x => x !== binding);   // one action per button
  MAP[listening].push(binding);
  saveMap(); listening = null; renderMap();
}
function renderMap() {
  const list = $('#mapList');
  list.innerHTML = '';
  for (const [id, label] of ACTIONS) {
    const row = document.createElement('div');
    row.className = 'maprow' + (listening === id ? ' listening' : '');
    row.innerHTML = `<span class="name">${label}</span>`;
    for (const b of MAP[id] || []) {
      const chip = document.createElement('span');
      chip.className = 'chip';
      chip.innerHTML = `${esc(bindingLabel(b))} <button title="Remove">✕</button>`;
      chip.querySelector('button').onclick = () => { MAP[id] = MAP[id].filter(x => x !== b); saveMap(); renderMap(); };
      row.appendChild(chip);
    }
    const add = document.createElement('button');
    add.className = 'add'; add.textContent = '+'; add.title = 'Assign a button';
    add.onclick = () => { listening = id; renderMap(); add.blur(); };
    row.appendChild(add);
    list.appendChild(row);
  }
  $('#listenMsg').hidden = !listening;
}
$('#btnControls').addEventListener('click', () => { renderMap(); updatePadStatus(); $('#dlgControls').showModal(); });
$('#btnCancelListen').addEventListener('click', () => { listening = null; renderMap(); });
$('#btnResetMap').addEventListener('click', () => { MAP = structuredClone(DEFAULT_MAP); saveMap(); renderMap(); });
$$('[data-close]').forEach(b => b.addEventListener('click', () => { listening = null; b.closest('dialog').close(); }));
$('#dlgControls').addEventListener('close', () => { listening = null; });

function keyId(e) { return e.key === ' ' ? 'Space' : (e.key.length === 1 ? e.key.toLowerCase() : e.key); }
addEventListener('keydown', e => {
  if (listening) {
    if (['Shift', 'Control', 'Alt', 'Meta'].includes(e.key)) return;
    e.preventDefault(); e.stopPropagation();
    assign('k:' + keyId(e));
    return;
  }
  if (!mode || $('#dlgTake').open) return;
  const a = actionFor('k:' + keyId(e));
  if (!a) return;
  e.preventDefault();
  if (e.repeat && !REPEATABLE.has(a)) return;
  doAction(a);
}, true);

/* gamepads: polled every frame, rising edges fire actions, D-pad/shoulder actions auto-repeat when held */
const padPrev = {};
const held = {};
function pollGamepads() {
  if (!navigator.getGamepads) return;
  let stick = 0;
  const now = performance.now();
  for (const gp of navigator.getGamepads()) {
    if (!gp) continue;
    const prev = padPrev[gp.index] || [];
    gp.buttons.forEach((btn, i) => {
      const down = btn.pressed || btn.value > 0.5;
      const key = gp.index + ':' + i;
      if (down && !prev[i]) {
        held[key] = now + 450;
        if (listening) assign('g:' + i);
        else if (mode && !$('#dlgTake').open) { const a = actionFor('g:' + i); if (a) doAction(a); }
      } else if (down && mode && !listening && now > (held[key] || Infinity)) {
        const a = actionFor('g:' + i);
        if (a && REPEATABLE.has(a)) { doAction(a); held[key] = now + 120; }
      }
      prev[i] = down;
    });
    padPrev[gp.index] = prev;
    const y = gp.axes[1] || 0;
    if (Math.abs(y) > 0.18) stick += Math.sign(y) * ((Math.abs(y) - 0.18) / 0.82) ** 2;
  }
  P.scrub = S.stick && mode ? stick * 1400 * (S.mirrorV && mode !== 'camera' ? -1 : 1) : 0;
}
function updatePadStatus() {
  const pads = (navigator.getGamepads ? [...navigator.getGamepads()] : []).filter(Boolean);
  $('#padStatus').textContent = pads.length
    ? '🎮 Connected: ' + pads.map(p => p.id.replace(/\(.*?\)/g, '').trim() || 'Controller').join(', ')
    : 'No game controller detected. Press any button on it to wake it up.';
}
addEventListener('gamepadconnected', e => { updatePadStatus(); if (mode) toast('Controller connected'); });
addEventListener('gamepaddisconnected', updatePadStatus);

/* ================= camera + recording ================= */
const cam = $('#cam');
let stream = null, recorder = null, chunks = [], recStart = 0, recTick = null;

async function startCamera() {
  stopCamera();
  if (!navigator.mediaDevices?.getUserMedia) {
    alert('Camera access needs a secure (https) connection and a modern browser.');
    return exitStage();
  }
  const h = +S.quality, w = Math.round(h * 16 / 9);
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: S.facing, width: { ideal: w }, height: { ideal: h }, frameRate: { ideal: 30 } },
      // Phone-call processing (echo cancel, noise suppression, auto gain) is off unless the user wants clean-up:
      // it makes voices sound thin and pumpy, and nothing is playing through the speaker while recording.
      audio: S.audio ? {
        echoCancellation: S.audioClean, noiseSuppression: S.audioClean, autoGainControl: S.audioClean,
        sampleRate: { ideal: 48000 }, sampleSize: { ideal: 16 }, channelCount: { ideal: 2 },
      } : false,
    });
  } catch (err) {
    console.error(err);
    alert(err.name === 'NotAllowedError' ? 'Camera permission was denied. Allow camera (and microphone) access for this site in your browser settings.'
      : 'Could not start the camera: ' + err.message);
    return exitStage();
  }
  if (!mode) { stopCamera(); return; }   // user left while permission prompt was open
  cam.srcObject = stream;
  const settings = stream.getVideoTracks()[0].getSettings();
  cam.classList.toggle('selfie', (settings.facingMode || S.facing) === 'user');
  cam.play().catch(() => {});
}
function stopCamera() {
  stream?.getTracks().forEach(t => t.stop());
  stream = null; cam.srcObject = null;
}
$('#btnFlipCam').addEventListener('click', async e => {
  e.stopPropagation();
  if (recorder?.state === 'recording') return toast('Stop recording first');
  S.facing = S.facing === 'user' ? 'environment' : 'user'; save();
  await startCamera();
});
$('#btnRec').addEventListener('click', e => { e.stopPropagation(); toggleRecording(); });

function pickMime() {
  if (typeof MediaRecorder === 'undefined') return null;
  return ['video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm']
    .find(m => MediaRecorder.isTypeSupported(m)) ?? '';
}
function toggleRecording() { recorder?.state === 'recording' ? stopRecording() : startRecording(); }
function startRecording() {
  if (!stream) return toast('Camera not ready');
  const mime = pickMime();
  if (mime === null) return alert('This browser cannot record video.');
  chunks = [];
  try {
    recorder = new MediaRecorder(stream, { mimeType: mime || undefined, audioBitsPerSecond: 192000,
      videoBitsPerSecond: S.quality === '2160' ? 20e6 : S.quality === '1080' ? 8e6 : 4e6 });
  } catch { recorder = new MediaRecorder(stream); }
  recorder.ondataavailable = e => { if (e.data.size) chunks.push(e.data); };
  recorder.onstop = finishTake;
  recorder.start(1000);
  recStart = performance.now();
  // what the phone actually delivered, shown on the take afterwards
  const at = stream.getAudioTracks()[0], as = at ? at.getSettings() : null;
  recAudio = as ? {
    rate: as.sampleRate, ch: as.channelCount, kbps: Math.round((recorder.audioBitsPerSecond || 0) / 1000),
    clean: !!(as.echoCancellation || as.noiseSuppression || as.autoGainControl),
  } : null;
  $('#btnRec').classList.add('on'); $('#recTime').classList.add('on');
  recTick = setInterval(() => { $('#recTime').textContent = fmtTime((performance.now() - recStart) / 1000); }, 250);
  if (S.recScroll && !P.playing) play();
}
function stopRecording() {
  if (!recorder || recorder.state === 'inactive') return;
  recorder.stop();
  clearInterval(recTick);
  $('#btnRec').classList.remove('on'); $('#recTime').classList.remove('on');
  if (P.playing) pause();
}

let take = null, recAudio = null;
function audioSummary() {
  if (!recAudio) return 'no audio';
  const parts = [];
  if (recAudio.rate) parts.push(`${+(recAudio.rate / 1000).toFixed(1)} kHz`);
  if (recAudio.ch) parts.push(recAudio.ch > 1 ? 'stereo' : 'mono');
  if (recAudio.kbps) parts.push(`${recAudio.kbps} kbps`);
  parts.push(recAudio.clean ? 'voice clean-up on' : 'unprocessed');
  return 'audio ' + parts.join(' ');
}
function finishTake() {
  const type = recorder.mimeType || chunks[0]?.type || 'video/webm';
  const blob = new Blob(chunks, { type });
  chunks = [];
  const ext = type.includes('mp4') ? 'mp4' : 'webm';
  const d = new Date(), pad = n => String(n).padStart(2, '0');
  const name = `cue-take-${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}.${ext}`;
  if (take) URL.revokeObjectURL(take.url);
  take = { blob, name, url: URL.createObjectURL(blob), saved: false };
  $('#takeVideo').src = take.url;
  $('#btnDownload').href = take.url;
  $('#btnDownload').download = name;
  $('#takeInfo').textContent = `${(blob.size / 1048576).toFixed(1)} MB · ${ext.toUpperCase()} · ${audioSummary()}`;
  const file = new File([blob], name, { type });
  $('#btnShare').hidden = !(navigator.canShare && navigator.canShare({ files: [file] }));
  take.file = file;
  $('#dlgTake').showModal();
}
$('#btnShare').addEventListener('click', async () => {
  try { await navigator.share({ files: [take.file], title: take.name }); take.saved = true; }
  catch (err) { if (err.name !== 'AbortError') alert('Sharing failed: ' + err.message); }
});
$('#btnDownload').addEventListener('click', () => { take.saved = true; });
$('#btnDiscard').addEventListener('click', () => {
  if (!confirm('Delete this take? It cannot be recovered.')) return;
  closeTake();
});
$('#btnTakeDone').addEventListener('click', () => {
  if (!take.saved && !confirm('You haven’t saved this take. Close and lose it?')) return;
  closeTake();
});
$('#dlgTake').addEventListener('cancel', e => { e.preventDefault(); $('#btnTakeDone').click(); });
function closeTake() {
  $('#takeVideo').pause(); $('#takeVideo').removeAttribute('src');
  if (take) URL.revokeObjectURL(take.url);
  take = null; $('#dlgTake').close();
}

/* ================= screen wake lock + fullscreen ================= */
let wake = null;
async function requestWake() { try { wake = await navigator.wakeLock?.request('screen'); } catch {} }
function releaseWake() { wake?.release().catch(() => {}); wake = null; }
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && mode) requestWake(); });
function goFullscreen() {
  const el = document.documentElement;
  if (!document.fullscreenElement && el.requestFullscreen && !matchMedia('(display-mode: standalone)').matches) {
    el.requestFullscreen({ navigationUI: 'hide' }).catch(() => {});
  }
}
document.addEventListener('fullscreenchange', () => { if (mode) setTimeout(() => layoutStage(true), 100); });

/* ================= PWA ================= */
if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js').catch(() => {});
(() => {
  const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent);
  $('#installHint').textContent = standalone ? '' : ios
    ? 'Install: tap Share → Add to Home Screen for a full-screen app that works offline.'
    : 'Install: use your browser menu → Install app / Add to Home screen for a full-screen app that works offline.';
})();

/* ================= camera script-area preview ================= */
// While a camera slider is being dragged, outline where the script will sit on screen, with real text.
const ap = $('#areaPreview');
let apTimer = null, apDragging = false, apOrient = null;
function showAreaPreview() {
  const land = apOrient ? apOrient === 'landscape' : isLandscape();
  const h = land ? S.overlayHeightLand : S.overlayHeight;
  ap.hidden = false;
  ap.classList.toggle('land', isLandscape());
  const box = ap.querySelector('.ap-box');
  box.style.height = h + '%';
  box.style.background = `rgba(0,0,0,${S.overlayDim / 100})`;
  const exact = land && isLandscape();
  const side = ap.querySelector('.ap-side'), dot = ap.querySelector('.ap-cam');
  side.hidden = dot.hidden = !exact;
  if (exact) {
    const b = landBox();
    box.style.left = b.left + 'px'; box.style.width = b.w + 'px'; box.style.right = 'auto';
    side.style.left = b.side === 'left' ? 'auto' : '0'; side.style.right = b.side === 'left' ? '0' : 'auto';
    dot.style.left = b.side === 'left' ? '6px' : 'auto'; dot.style.right = b.side === 'left' ? 'auto' : '6px';
  } else {
    box.style.left = box.style.width = box.style.right = '';
  }
  const t = ap.querySelector('.ap-text');
  textStyle(t);
  t.innerHTML = renderScript(S.script.slice(0, 800));
  t.style.paddingTop = Math.round(box.clientHeight * Math.min(S.guidePos, 40) / 100) + 'px';
  ap.querySelector('.ap-label').textContent = land ? `Script area ${S.overlayWidthLand}% wide × ${h}% tall` : `Script area ${h}%`;
  ap.querySelector('.ap-hint').textContent = land === isLandscape() ? ''
    : land ? 'Turn your phone sideways to see this setting' : 'Hold your phone upright to see this setting';
  clearTimeout(apTimer);
  if (!apDragging) apTimer = setTimeout(hideAreaPreview, 1500);
}
function hideAreaPreview() { if (!apDragging) ap.hidden = true; }
$$('.area-slider').forEach(sl => {
  sl.addEventListener('pointerdown', () => { apDragging = true; apOrient = sl.dataset.orient || null; showAreaPreview(); });
  // queued so the settings listener (added later by bindControls) stores the new value first
  sl.addEventListener('input', () => { apOrient = sl.dataset.orient || null; queueMicrotask(showAreaPreview); });
  const end = () => { apDragging = false; clearTimeout(apTimer); apTimer = setTimeout(hideAreaPreview, 700); };
  sl.addEventListener('pointerup', end);
  sl.addEventListener('pointercancel', end);
  sl.addEventListener('change', end);
});
addEventListener('resize', () => { if (!ap.hidden) showAreaPreview(); });

bindControls();
applyStyle();
stats();

// ---------- Collapsible settings sections (remember which are open) ----------
(() => {
  const KEY = 'cue.folds.v1';
  let open = {};
  try { open = JSON.parse(localStorage.getItem(KEY)) || {}; } catch {}
  $$('details.fold').forEach(d => {
    d.open = !!open[d.dataset.fold];
    d.addEventListener('toggle', () => {
      open[d.dataset.fold] = d.open;
      try { localStorage.setItem(KEY, JSON.stringify(open)); } catch {}
    });
  });
})();
