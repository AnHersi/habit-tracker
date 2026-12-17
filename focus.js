// Focus: a session timer with breaks, a daily goal, parked thoughts and history.
// Ported from the standalone Focus app; its data keeps the same 'focus.*' keys.
(() => {
'use strict';
const $ = s => document.querySelector(s), $$ = s => document.querySelectorAll(s);
const load = (k, d) => { try { return JSON.parse(localStorage.getItem('focus.' + k)) ?? d; } catch { return d; } };
const save = (k, v) => { try { localStorage.setItem('focus.' + k, JSON.stringify(v)); } catch {} };
const now = () => Date.now();
const TAU = Math.PI * 2;
const clock = t => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

let set = {
  mins: 45, vol: .4, sound: 'chime', theme: 'dark',
  short: 5, scale: true, long: 15, every: 4, longAt: 0,   // breaks; longAt = when the last long break started
  goal: 0, awake: true,                                    // daily goal in hours (0 = off)
  ...load('settings', {}),
};
let log = load('log', []);
// run: { mode: 'work'|'break', task, start, pausedMs, pausedAt, planned (ms, null = count up), notes }
// Time is always derived from timestamps, so throttled tabs, sleep and reloads can't make it drift.
let run = load('run', null);
let view = 'idle';   // idle | run | ring | review
let last = null;     // the session that just ended: { mode, task, mins, planned, early, s: log entry, away }
const elapsed = r => (r.pausedAt ?? now()) - r.start - r.pausedMs;

/* ---------- tabs ---------- */
// The Notion embed only ever shows habits.
const embedded = document.documentElement.classList.contains('embedded');
let app = 'habits';
try { if (!embedded && localStorage.getItem('daymark.app') === 'focus') app = 'focus'; } catch {}
const appName = () => app === 'focus' ? 'Focus' : 'Habits';
function showApp(a) {
  app = a;
  $('#habits').hidden = a !== 'habits';
  $('#focus').hidden = a !== 'focus';
  $$('#apps [data-app]').forEach(b => b.setAttribute('aria-pressed', b.dataset.app === a));
  try { localStorage.setItem('daymark.app', a); } catch {}
  render();
}
$('#apps').onclick = e => { const b = e.target.closest('[data-app]'); if (b && b.dataset.app !== app) showApp(b.dataset.app); };

/* ---------- sound ---------- */
let ctx, bus, chimeAt = 0, timeout;
const REPEATS = [0, 60, 180];   // gentle: at the end, after 1 min, after 3 min, then quiet
function tone(out, t, f, dur, type = 'sine', amp = 1) {
  const o = ctx.createOscillator(), g = ctx.createGain();
  o.type = type; o.frequency.value = f;
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(set.vol * .5 * amp, t + .02);
  g.gain.exponentialRampToValueAtTime(.0001, t + dur);
  o.connect(g).connect(out); o.start(t); o.stop(t + dur);
}
function sound(out, t) {
  if (set.sound === 'bell') [1, 2.76, 5.4].forEach((m, i) => tone(out, t, 523.25 * m, 2.6 - i * .7, 'sine', [1, .4, .2][i]));
  else if (set.sound === 'soft') { tone(out, t, 392, 1.6, 'triangle'); tone(out, t + .3, 523.25, 1.8, 'triangle'); }
  else { tone(out, t, 659.25, 1.4); tone(out, t + .18, 987.77, 1.6, 'sine', .8); }
}
function newBus(at) {
  bus?.disconnect();
  bus = ctx.createGain(); bus.connect(ctx.destination);
  chimeAt = at;
  REPEATS.forEach(s => sound(bus, at + s));
}
async function unlock() {   // browsers only allow audio after a click or keypress
  ctx ??= new AudioContext();
  if (ctx.state !== 'running') { await ctx.resume(); if (view === 'run') arm(); render(); }
}
async function preview() { await unlock(); sound(ctx.destination, ctx.currentTime + .05); }
// The chime is pre-scheduled on the audio clock, which keeps running in background tabs;
// the setTimeout handles the notification, and tick() catches anything missed during sleep.
function arm() {
  disarm();
  if (!run || run.pausedAt || run.planned == null) return;
  const ms = run.planned - elapsed(run);
  timeout = setTimeout(ring, Math.max(0, ms));
  if (ctx?.state === 'running') newBus(ctx.currentTime + ms / 1000);
}
function disarm() { clearTimeout(timeout); bus?.disconnect(); bus = null; }

/* ---------- notifications, favicon ---------- */
let note;
function notify(title, body) {
  try {
    if (Notification.permission !== 'granted') return;
    note = new Notification(title, { body, tag: 'focus', requireInteraction: true, icon: 'icon.svg' });
    note.onclick = () => { focus(); ack(); };
  } catch {}
}
// the tab icon shows how much of the session is left, so a glance at the tab bar is enough
let favKey;
function setFav(frac, done) {
  const key = done ? 'done' : frac == null ? 'idle' : Math.round(frac * 48);
  if (key === favKey) return;
  favKey = key;
  if (key === 'idle') return $('link[rel=icon]').href = 'icon.svg';
  const c = document.body.dataset.mode === 'break' ? '#1f8d54' : '#ce6330', w = 'fill="none" stroke-width="6"';
  let inner = '';
  if (done) inner = `<circle cx="32" cy="32" r="20" ${w} stroke="${c}"/><circle cx="32" cy="32" r="8" fill="${c}"/>`;
  else if (frac > .99) inner = `<circle cx="32" cy="32" r="20" ${w} stroke="${c}"/>`;
  else if (frac > .01) {
    const a = frac * TAU;
    inner = `<path d="M32 12A20 20 0 ${frac > .5 ? 1 : 0} 1 ${(32 + 20 * Math.sin(a)).toFixed(2)} ${(32 - 20 * Math.cos(a)).toFixed(2)}" ${w} stroke="${c}" stroke-linecap="round"/>`;
  }
  $('link[rel=icon]').href = 'data:image/svg+xml,' + encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="#fff"/><circle cx="32" cy="32" r="20" ${w} stroke="#e6e8eb"/>${inner}</svg>`);
}

/* ---------- session flow ---------- */
function start(mode, flow = false, mins = set.mins, long = false) {
  closeEdit(true);
  if (long) { set.longAt = now(); save('settings', set); }   // a long break restarts the cycle
  run = { mode, long, task: mode === 'work' ? $('#task').value.trim() : '', start: now(), pausedMs: 0, pausedAt: null, planned: flow ? null : mins * 60000, notes: [] };
  save('run', run); view = 'run'; last = null; undo = null;
  if ('Notification' in window && Notification.permission === 'default') Notification.requestPermission().then(render);
  arm(); unlock(); render();
}
function togglePause() {
  if (run.pausedAt) { run.pausedMs += now() - run.pausedAt; run.pausedAt = null; } else run.pausedAt = now();
  save('run', run); arm(); render();
}
function adjust(d) {
  if (view === 'idle') return setMins(set.mins + d);
  if (view !== 'run' || run.planned == null) return;
  run.planned = Math.max(elapsed(run) + 60000, run.planned + d * 60000);
  save('run', run); arm(); render();
}
function setMins(m, persist = true) {
  set.mins = Math.min(240, Math.max(1, Math.round(m) || set.mins));
  if (persist) save('settings', set);
  render();
}

// Ends the run and logs work sessions of a minute or more. Leaves the audio alone.
function end(early) {
  const r = run, e = r.planned == null || early ? elapsed(r) : r.planned;
  run = null; save('run', null);
  last = { mode: r.mode, task: r.task, mins: Math.round(e / 60000), planned: r.planned && r.planned / 60000, early: early && r.planned != null, s: null };
  if (r.mode === 'work' && e >= 60000) {
    last.s = { task: r.task, start: r.start, end: r.start + r.pausedMs + e, mins: last.mins, planned: last.planned, early: last.early, rating: null, notes: r.notes };
    log.push(last.s); save('log', log);
  }
}
function ring() {
  if (view !== 'run') return;
  clearTimeout(timeout);
  // The audio clock pauses while the laptop sleeps; if the chime is still in the future, play it now.
  if (ctx?.state === 'running' && (!bus || ctx.currentTime < chimeAt - 1)) newBus(ctx.currentTime);
  const mode = run.mode, task = run.task;
  end(false);
  view = 'ring';
  if (app !== 'focus') { app = 'focus'; showApp('focus'); }
  if (panel !== 'timer') showPanel('timer');
  const title = mode === 'work' ? `Done: ${task || 'focus session'}` : 'Break over';
  render();
  document.title = '✓ ' + title; setFav(null, true);
  notify(title, mode === 'work' ? `${last.mins} minutes logged.` : 'Ready for the next session?');
}
const after = () => last.s ? (toReview(), render()) : toIdle();
function toReview() { Object.assign(last, nextBreak(last.mins)); view = 'review'; }
function ack() {
  if (view !== 'ring') return;
  disarm(); note?.close(); after();
}
// Stop and Skip keep a snapshot of the run so a slip of the finger can be undone.
// Undo carries on as if nothing happened: the clock never stopped, so the time in between still counts.
let undo = null;   // { run, s (log entry it made), longAt, msg }
function endEarly(msg) {
  disarm();
  undo = { run: structuredClone(run), msg };
  end(true); undo.s = last.s;
}
function skip() { endEarly(run.mode === 'work' ? 'Skipped to break.' : 'Break skipped.'); after(); }   // on to the next block: work goes to review and a break, a break ends
function stop() { endEarly('Session stopped.'); toIdle(); }
function resetCycle() { undo = { longAt: set.longAt, msg: 'Long-break count reset.' }; set.longAt = now(); save('settings', set); render(); }
function undoIt() {
  if (!undo) return;
  if (undo.s) { log = log.filter(x => x !== undo.s); save('log', log); }
  if ('longAt' in undo) { set.longAt = undo.longAt; save('settings', set); }
  if (undo.run) { run = undo.run; save('run', run); view = 'run'; last = null; arm(); unlock(); }
  undo = null; render();
}
function toIdle() { view = 'idle'; last = null; ctx?.suspend(); render(); }
function rate(n) { if (last?.s) { last.s.rating = n; save('log', log); render(); } }

/* ---------- breaks and the daily goal ---------- */
// each day can have its own goal; days without one use the default from Settings (minutes)
const goalFor = k => (set.goals?.[k] ?? set.goal) * 60;
let editingGoal = false;
function setTodayGoal(h) {
  const cutoff = now() - 60 * 864e5;   // keep two months of per-day goals
  set.goals = Object.fromEntries(Object.entries(set.goals || {}).filter(([k]) => Date.parse(k) > cutoff));
  set.goals[new Date().toDateString()] = Math.min(16, Math.max(0, h || 0));
  save('settings', set);
}
function editGoal() {
  editingGoal = true;
  $('#status').innerHTML = `<label>Today's goal <input class="num" id="goalEdit" type="number" min="0" max="16" step="0.5" value="${goalFor(new Date().toDateString()) / 60}"> <span class="unit">hours</span></label>`;
  const i = $('#goalEdit'), done = keep => { if (!editingGoal) return; editingGoal = false; if (keep) setTodayGoal(+i.value); render(); };
  i.onkeydown = e => { e.stopPropagation(); if (e.key === 'Enter') done(true); if (e.key === 'Escape') done(false); };
  i.onblur = () => done(true);
  i.focus(); i.select();
}
$('#status').onclick = e => { if (e.target.id === 'goalLink') editGoal(); if (e.target.id === 'cycleReset') resetCycle(); };
const today0 = () => new Date().setHours(0, 0, 0, 0);
const todayMins = () => log.filter(s => s.start >= today0()).reduce((a, s) => a + s.mins, 0);
const sinceLong = () => log.filter(s => s.start >= Math.max(set.longAt, today0())).length;
// long break once enough sessions have piled up; otherwise a short one, fixed or scaled to the session
function nextBreak(sessionMins) {
  const long = set.every > 0 && sinceLong() >= set.every;
  return { long, brk: long ? set.long : set.scale && sessionMins ? Math.max(1, Math.round(sessionMins / 5)) : set.short };
}
const takeBreak = () => start('break', false, last.brk, last.long);
function idleBreak() { const b = nextBreak(0); start('break', false, b.brk, b.long); }
function setBrk(m) { last.brk = Math.min(120, Math.max(1, m)); render(); }

let wake = null;   // screen wake lock while a session runs
async function keepAwake(on) {
  try {
    if (on && set.awake && !wake && 'wakeLock' in navigator && document.visibilityState === 'visible') {
      wake = 'pending';
      wake = await navigator.wakeLock.request('screen');
      wake.onrelease = () => { wake = null; };
    } else if ((!on || !set.awake) && wake?.release) { await wake.release(); wake = null; }
  } catch { wake = null; }
}
// the browser drops the lock when the tab is hidden; take it back on return
document.addEventListener('visibilitychange', () => keepAwake(view === 'run'));

/* ---------- dial ---------- */
const dial = $('#dial'), R = 84;
$('#ticks').innerHTML = [...Array(60)].map((_, i) => {
  const a = i / 60 * TAU, big = i % 5 === 0, r1 = big ? 90.5 : 92.5, r2 = 95.5, p = (r, f) => (100 + r * f(a)).toFixed(2);
  return `<line${big ? ' class="major"' : ''} x1="${p(r1, Math.cos)}" y1="${p(r1, Math.sin)}" x2="${p(r2, Math.cos)}" y2="${p(r2, Math.sin)}"/>`;
}).join('');
// frac of a 60-minute face (like a kitchen timer), or null to hide the arc
function drawDial(frac) {
  const on = frac != null && frac > .001;
  $('#arc').style.visibility = $('#knob').style.visibility = on ? '' : 'hidden';
  if (!on) return;
  const f = Math.min(1, frac), a = f * TAU;
  $('#arc').style.strokeDashoffset = 1000 * (1 - f);
  $('#knob').setAttribute('cx', (100 + R * Math.cos(a)).toFixed(2));
  $('#knob').setAttribute('cy', (100 + R * Math.sin(a)).toFixed(2));
}
// drag around the ring to set the length; keep going round for more than an hour
let drag = null;
const angleAt = e => {
  const b = dial.getBoundingClientRect(), a = Math.atan2(e.clientX - b.left - b.width / 2, b.top + b.height / 2 - e.clientY);
  return a < 0 ? a + TAU : a;
};
dial.onpointerdown = e => {
  if (view !== 'idle' || e.target.closest('#time, #timeEdit') || e.button) return;
  e.preventDefault();   // no text selection while dragging
  closeEdit(true);
  const a = angleAt(e), m = a / TAU * 60;
  drag = { a, m: m < .5 ? 60 : m };
  dial.setPointerCapture(e.pointerId); document.body.classList.add('dragging');
  setMins(drag.m, false);
};
dial.onpointermove = e => {
  if (!drag) return;
  const a = angleAt(e);
  let d = a - drag.a;
  if (d > Math.PI) d -= TAU; else if (d < -Math.PI) d += TAU;
  drag.a = a; drag.m = Math.min(240, Math.max(1, drag.m + d / TAU * 60));
  setMins(drag.m, false);
};
dial.onpointerup = dial.onpointercancel = () => {
  if (!drag) return;
  drag = null; document.body.classList.remove('dragging'); save('settings', set);
};
// click the numbers to type a length
$('#time').onclick = () => {
  if (view !== 'idle') return;
  const i = $('#timeEdit');
  i.value = set.mins; i.hidden = false; $('#time').hidden = true; i.focus(); i.select();
};
function closeEdit(apply) {
  const i = $('#timeEdit');
  if (i.hidden) return;
  i.hidden = true; $('#time').hidden = false;
  if (apply) setMins(+i.value);
}
$('#timeEdit').onkeydown = e => {
  e.stopPropagation();
  if (e.key === 'Enter') closeEdit(true);
  if (e.key === 'Escape') closeEdit(false);
};
$('#timeEdit').onblur = () => closeEdit(true);

/* ---------- rendering ---------- */
const fmt = ms => {
  const s = Math.max(0, ms) / 1000 | 0, h = s / 3600 | 0, m = (s / 60 | 0) % 60, sec = s % 60, p = n => String(n).padStart(2, '0');
  return (h ? `${h}:${p(m)}` : p(m)) + ':' + p(sec);
};
let shown = '';
function show(txt) {
  if (txt === shown) return;
  shown = txt;
  // fixed-width digit cells so the numbers don't jiggle as they change
  $('#time').innerHTML = [...txt].map(c => c === ':' ? '<i class="c">:</i>' : `<i>${c}</i>`).join('');
  $('#time').classList.toggle('long', txt.length > 5);
}
const setText = (sel, t) => { if ($(sel).textContent !== t) $(sel).textContent = t; };
function tick() {
  if (view !== 'run') return;
  const e = elapsed(run), left = run.planned == null ? null : run.planned - e;
  if (left != null && left <= 0) return ring();
  // countdown rounds up so it reads 00:01 until the very end; count-up loops the face hourly
  const txt = left == null ? fmt(e) : fmt(left + 999);
  show(txt);
  drawDial(left == null ? (e % 3600000) / 3600000 : left / run.planned);   // full at the start, winds down to nothing
  setFav(left == null ? (e % 3600000) / 3600000 : left / run.planned);
  setText('#sub', run.pausedAt ? 'Paused'
    : left == null ? `Started at ${clock(run.start)}`
    : `${run.mode === 'break' ? 'Break ends' : 'Ends'} at ${clock(now() + left)}`);
  setText('#apps [data-app=focus]', app === 'focus' ? 'Focus' : `Focus · ${txt}`);
  setText('#panels [data-panel=timer]', panel === 'timer' ? 'Timer' : `Timer · ${txt}`);
  const title = `${txt} – ${run.task || (run.mode === 'work' ? 'Focus' : 'Break')}`;
  if (document.title !== title) document.title = title;
}
setInterval(tick, 250);


function applyStyles(root) {
  root.querySelectorAll('[data-w]').forEach(e => e.style.width = e.dataset.w + '%');
  root.querySelectorAll('[data-col]').forEach(e => e.style.gridColumnStart = e.dataset.col);
  root.querySelectorAll('[data-n]').forEach(e => e.style.setProperty('--n', e.dataset.n));
  root.querySelectorAll('[data-h]').forEach(e => e.style.setProperty('--h', e.dataset.h));
}
// Focus has pages, like the Habits calendar has views: Timer, History, Thoughts, Settings.
let panel = 'timer';
function showPanel(p) {
  panel = p;
  $$('.f-panel').forEach(x => x.hidden = x.dataset.for !== p);
  $$('#panels [data-panel]').forEach(b => b.setAttribute('aria-pressed', b.dataset.panel === p));
  if (p === 'history') { buildHistory(); $('.heatwrap').scrollLeft = 1e6; }
  if (p === 'thoughts') buildThoughts();
  if (p === 'settings') syncSettings();
  render();
}
$('#panels').onclick = e => {
  const b = e.target.closest('[data-panel]');
  if (!b) return;
  if (b.dataset.panel === 'history') openHistory();
  else showPanel(b.dataset.panel);
};
const openDlg = sel => { $(sel).showModal(); $(sel).focus(); };
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => `&#${c.charCodeAt(0)};`);
function render() {
  const b = document.body;
  b.dataset.fview = view;
  b.dataset.mode = run?.mode ?? (view === 'ring' ? last.mode : 'work');
  b.classList.toggle('paused', !!run?.pausedAt);
  if (view !== 'run') { setText('#apps [data-app=focus]', 'Focus'); setText('#panels [data-panel=timer]', 'Timer'); }

  $('#idleCtl').hidden = view !== 'idle';
  $('#runCtl').hidden = view !== 'run';
  $('#review').hidden = view !== 'review';
  // the task name stays editable during and after a work session; breaks just show a label
  const naming = view === 'idle' || (run ? run.mode === 'work' : last?.mode === 'work');
  $('#task').hidden = !naming;
  $('#taskLabel').hidden = naming;
  $('#task').placeholder = view === 'idle' ? 'What are you working on?' : 'Name this session';
  if (view !== 'idle' && naming && document.activeElement !== $('#task')) $('#task').value = (run ? run.task : last.task) || '';
  $('#undoBar').hidden = !(undo && (view === 'idle' || view === 'review'));
  $('#undoMsg').textContent = undo?.msg ?? '';
  $('#hint').hidden =!(view === 'run' && run.planned != null && ctx?.state !== 'running');
  $('#warn').hidden = !(view === 'idle' && 'Notification' in window && Notification.permission === 'denied');
  if (view === 'idle') dial.setAttribute('role', 'slider'); else dial.removeAttribute('role');
  dial.tabIndex = view === 'idle' ? 0 : -1;
  keepAwake(view === 'run');

  if (view === 'idle') {
    show(fmt(set.mins * 60000));
    drawDial(set.mins % 60 / 60 || 1);
    setText('#sub', 'Drag the ring to set');
    document.title = appName(); setFav(null);
    $$('[data-m]').forEach(x => x.setAttribute('aria-pressed', +x.dataset.m === set.mins));
    dial.setAttribute('aria-valuenow', set.mins);
    dial.setAttribute('aria-valuetext', `${set.mins} minutes`);
    const tasks = [...new Set(log.map(s => s.task).filter(Boolean).reverse())].slice(0, 8);
    $('#recent').innerHTML = tasks.map(t => `<option value="${esc(t)}">`).join('');
    const done = Math.min(sinceLong(), set.every), today = todayMins(), g = goalFor(new Date().toDateString());
    if (!editingGoal) $('#status').innerHTML = (set.every > 0
      ? `<span><span class="dots">${[...Array(set.every)].map((_, i) => `<i${i < done ? ' class="on"' : ''}></i>`).join('')}</span>${
          done >= set.every ? 'Long break due' : `${set.every - done} until a long break`}${
          done ? ' <button class="link" id="cycleReset" title="Start the count again from the first session">Reset</button>' : ''}</span>` : '')
      + (g > 0
      ? `<span><button class="link" id="goalLink" title="Change today's goal">${hm(today)} of ${hm(g)} today</button><span class="goalbar"><span data-w="${Math.min(100, today / g * 100)}"></span></span></span>`
      : `<span><button class="link" id="goalLink">Set a goal for today</button></span>`);
    applyStyles($('#status'));
    $('#idleBreak').textContent = nextBreak(0).long ? 'Long break' : 'Break';
  } else if (view === 'run') {
    $('#taskLabel').textContent = run.mode === 'work' ? (run.task || 'Focus session') : run.long ? 'Long break' : 'Break';
    const step = run.mode === 'work' ? 5 : 1;
    $('#lessBtn').hidden = $('#moreBtn').hidden = run.planned == null;
    $('#lessBtn').title = `${step} min less (↓)`; $('#moreBtn').title = `${step} min more (↑)`;
    $('#pauseBtn').textContent = run.pausedAt ? 'Resume' : 'Pause';
    $('#notesBtn').hidden = $('#stopBtn').hidden = run.mode !== 'work';
    $('#skipAhead').textContent = run.mode === 'work' ? 'Skip to break' : 'Skip break';
    tick();
  } else if (view === 'ring') {
    $('#taskLabel').textContent = last.mode === 'work' ? (last.task || 'Focus session') : 'Break';
    show('00:00'); drawDial(null);
    setText('#sub', 'Press any key to continue');
  } else {
    const s = last.s;
    $('#taskLabel').textContent = s.task || 'Focus session';
    show(String(s.mins)); drawDial(null);
    setText('#sub', last.early ? `of ${last.planned} minutes` : s.mins === 1 ? 'minute' : 'minutes');
    const goal = goalFor(new Date().toDateString()), today = todayMins();
    $('#revThoughts').hidden = !s.notes?.length;
    $('#revThoughts').textContent = `You parked ${s.notes?.length === 1 ? 'a thought' : `${s.notes?.length} thoughts`}. See them`;
    $('#revNote').textContent = [
      last.away && `Finished at ${clock(s.end)} while the app was closed.`,
      goal && today >= goal && today - s.mins < goal && `You reached today's goal of ${hm(goal)}.`,
      last.long && `That's ${set.every} sessions, so it's time for a long break.`,
    ].filter(Boolean).join(' ');
    $('#revNote').hidden = !$('#revNote').textContent;
    $$('[data-r]').forEach(x => x.setAttribute('aria-pressed', +x.dataset.r === s.rating));
    $('#breakBtn').textContent = `Take a ${last.brk}-minute ${last.long ? 'long ' : ''}break`;
    document.title = appName(); setFav(null);
  }
}

/* ---------- history ---------- */
const hm = m => m >= 60 ? `${m / 60 | 0}h` + (m % 60 ? ` ${m % 60}m` : '') : `${m}m`;
const dayKey = t => new Date(t).toDateString();
let histDay = null, histEnd = null, histLen = 7;   // selected day, last day of the bar chart, days it shows
const shift = (k, n) => { const d = new Date(k); d.setDate(d.getDate() + n); return d.toDateString(); };
const dateStr = (k, o) => new Date(k).toLocaleDateString([], o);
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
function buildHistory() {
  const byDay = {}, count = {};
  for (const s of log) { const k = dayKey(s.start); byDay[k] = (byDay[k] || 0) + s.mins; count[k] = (count[k] || 0) + 1; }
  const today = dayKey(now()), sel = histDay ?? today, end = histEnd ?? today, goal = goalFor(today);
  const sum = n => [...Array(n)].reduce((a, _, i) => a + (byDay[shift(today, -i)] || 0), 0);
  const total = log.reduce((a, s) => a + s.mins, 0);
  const first = log.length ? dayKey(log[0].start) : today;

  // streaks: today still counts as "in a row" until it's over
  let streak = 0;
  for (let k = byDay[today] ? today : shift(today, -1); byDay[k]; k = shift(k, -1)) streak++;
  let best = 0, cur = 0;
  const span = Math.round((new Date(today) - new Date(first)) / 864e5);
  for (let i = 0; i <= span; i++) { cur = byDay[shift(first, i)] ? cur + 1 : 0; best = Math.max(best, cur); }
  const [bestK, bestM] = Object.entries(byDay).reduce((a, x) => x[1] > a[1] ? x : a, ['', 0]);
  const month0 = new Date(shift(today, -29)).getTime(), rated = log.filter(s => s.rating && s.start >= month0);
  const avg = rated.length ? (rated.reduce((a, s) => a + s.rating, 0) / rated.length).toFixed(1) : '–';

  // year heatmap: 53 week columns, Monday at the top, shaded by how much of that day's goal was done
  const dow = k => (new Date(k).getDay() + 6) % 7, back = dow(today) + 52 * 7, heat0 = shift(today, -back);
  const lvl = (m, k) => { const g = goalFor(k) || 120; return !m ? 0 : m >= g ? 4 : m >= g / 2 ? 3 : m >= g / 4 ? 2 : 1; };
  let cells = '', months = '', prevMonth = new Date(heat0).getMonth();
  for (let i = 0; i < 53 * 7; i++) {
    const k = shift(heat0, i), m = byDay[k] || 0;
    if (i % 7 === 0 && i && new Date(k).getMonth() !== prevMonth) {
      prevMonth = new Date(k).getMonth();
      if (i / 7 < 51) months +=`<span data-col="${i / 7 + 1}">${dateStr(k, { month: 'short' })}</span>`;
    }
    cells += i > back ? '<i class="future"></i>'
      : `<i data-day="${k}" data-l="${lvl(m, k)}"${k === sel ? ' class="sel"' : ''} title="${dateStr(k, { weekday: 'short', day: 'numeric', month: 'short' })}: ${m ? `${hm(m)}, ${plural(count[k], 'session')}` : 'nothing logged'}"></i>`;
  }
  const yearMins = sum(back + 1);

  // bar chart over a movable window of 7 or 30 days
  const days = [...Array(histLen)].map((_, i) => { const k = shift(end, i - histLen + 1); return { k, m: byDay[k] || 0 }; });
  const max = Math.max(60, ...days.map(x => x.m), ...days.map(x => goalFor(x.k)));
  const winStart = new Date(days[0].k).getTime(), winEnd = new Date(shift(end, 1)).getTime();
  const winLog = log.filter(s => s.start >= winStart && s.start < winEnd);
  const tasks = {};
  for (const s of winLog) { const t = s.task || 'Unnamed'; tasks[t] ??= { m: 0, n: 0 }; tasks[t].m += s.mins; tasks[t].n++; }
  const top = Object.entries(tasks).sort((a, b) => b[1].m - a[1].m).slice(0, 6);

  const list = log.filter(s => dayKey(s.start) === sel).reverse();
  const meta = s => [s.early && `of ${s.planned}`, s.planned == null && 'counted up', s.rating && `focus ${s.rating} of 5`].filter(Boolean).join(', ');
  $('#hist').innerHTML = `
    <div class="stats">
      <div><b>${hm(byDay[today] || 0)}</b><span>${goal ? `today, of a ${hm(goal)} goal` : 'today'}</span></div>
      <div><b>${hm(sum(7))}</b><span>last 7 days</span></div>
      <div><b>${hm(sum(30))}</b><span>last 30 days</span></div>
      <div><b>${hm(total)}</b><span>all time, ${plural(log.length, 'session')}</span></div>
      <div><b>${streak}</b><span>${streak === 1 ? 'day' : 'days'} in a row</span></div>
      <div><b>${best}</b><span>best streak</span></div>
      <div><b>${hm(bestM)}</b><span>${bestM ? `best day, ${dateStr(bestK, { day: 'numeric', month: 'short', year: 'numeric' })}` : 'best day'}</span></div>
      <div><b>${avg}</b><span>avg focus, 30 days</span></div>
    </div>

    <div class="sec"><h3>The past year</h3><span>${hm(yearMins)}</span></div>
    <div class="heatwrap"><div class="f-months">${months}</div><div class="heat">${cells}</div></div>
    <div class="f-legend">Less <i data-l="0"></i><i data-l="1"></i><i data-l="2"></i><i data-l="3"></i><i data-l="4"></i> Goal met</div>

    <div class="sec">
      <div class="f-row tight">
        <button class="icon" data-nav="-1" aria-label="Earlier"><svg viewBox="0 0 24 24"><path d="M15 6l-6 6 6 6"/></svg></button>
        <h3>${dateStr(days[0].k, { day: 'numeric', month: 'short' })} – ${dateStr(end, { day: 'numeric', month: 'short' })}</h3>
        <button class="icon" data-nav="1" aria-label="Later"${end === today ? ' disabled' : ''}><svg viewBox="0 0 24 24"><path d="M9 6l6 6-6 6"/></svg></button>
      </div>
      <div class="f-row tight">
        <span class="range-total">${hm(days.reduce((a, x) => a + x.m, 0))}</span>
        <button class="chip" data-len="7" aria-pressed="${histLen === 7}">Week</button>
        <button class="chip" data-len="30" aria-pressed="${histLen === 30}">Month</button>
      </div>
    </div>
    <div class="f-week" data-n="${histLen}">${days.map(x => { const met = goalFor(x.k) && x.m >= goalFor(x.k), label = dateStr(x.k, { weekday: 'long', day: 'numeric', month: 'short' }); return `<button data-day="${x.k}" aria-pressed="${x.k === sel}"${met ? ' class="met"' : ''} title="${label}: ${hm(x.m)}${met ? ', goal met' : ''}" aria-label="${label}, ${hm(x.m)}${met ? ', goal met' : ''}">
      <span class="v">${histLen === 7 && x.m ? `${met ? '✓ ' : ''}${hm(x.m)}` : ''}</span><span class="fill" data-h="${x.m / max}"></span><span>${histLen === 7 ? dateStr(x.k, { weekday: 'short' }) : new Date(x.k).getDate()}</span></button>`; }).join('')}</div>

    ${top.length ? `<h3>Where the time went</h3><ul class="tasks">${top.map(([t, x]) => `<li>
      <span class="f-name">${esc(t)}</span><span class="bar"><span data-w="${x.m / top[0][1].m * 100}"></span></span><span class="amt">${hm(x.m)}<small> · ${plural(x.n, 'session')}</small></span></li>`).join('')}</ul>` : ''}

    <div class="sec"><h3>${sel === today ? 'Today' : dateStr(sel, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</h3><span>${list.length ? `${hm(byDay[sel])}, ${plural(list.length, 'session')}` : ''}</span></div>
    ${list.length ? `<ul class="sessions">${list.map(s => `<li>
      <span class="at">${clock(s.start)}</span>
      <div><input class="rename" data-ren="${s.start}" value="${esc(s.task)}" placeholder="Add a name" aria-label="Session name" maxlength="120">
      <div class="meta"><input class="num mins" type="number" data-mins="${s.start}" value="${s.mins}" min="1" max="1440" aria-label="Minutes" title="Fix the minutes, e.g. if you left it counting up"> min ${meta(s) ? `· ${meta(s)}` : ''}</div>
      ${s.notes?.length ? `<ul class="notes">${s.notes.map(n => `<li>${esc(n.text)}</li>`).join('')}</ul>` : ''}</div>
      <button class="del" data-del="${s.start}" aria-label="Delete session at ${clock(s.start)}">Delete</button></li>`).join('')}</ul>`
      : `<p class="note left">${sel === today ? 'No sessions yet today. Close this and press Space to start one.' : 'No sessions on this day.'}</p>`}`;
  applyStyles($('#hist'));
  const w = $('.heatwrap'); w.scrollLeft = w.scrollWidth;   // most recent weeks in view on narrow screens
}
$('#hist').onclick = e => {
  const day = e.target.closest('[data-day]'), del = e.target.closest('[data-del]'), nav = e.target.closest('[data-nav]'), len = e.target.closest('[data-len]');
  const today = dayKey(now()), t = k => new Date(k).getTime(), end = histEnd ?? today;
  if (day) {
    histDay = day.dataset.day;
    // picked outside the chart's window (from the year map): move the window so it's in the middle
    if (t(histDay) > t(end) || t(histDay) <= t(shift(end, -histLen))) {
      const k = shift(histDay, histLen >> 1); histEnd = t(k) > t(today) ? today : k;
    }
    buildHistory();
  }
  if (nav) { const k = shift(end, nav.dataset.nav * histLen); histEnd = t(k) > t(today) ? today : k; buildHistory(); }
  if (len) { histLen = +len.dataset.len; buildHistory(); }
  if (del && confirm('Delete this session from your history?')) {
    const s = log.find(x => x.start === +del.dataset.del);
    log = log.filter(x => x !== s); save('log', log);
    if (last?.s === s) toIdle();
    buildHistory();
  }
};
$('#hist').onchange = e => {
  const mi = e.target.closest('[data-mins]'), ms = mi && log.find(x => x.start === +mi.dataset.mins);
  if (ms) {
    const v = Math.min(1440, Math.max(1, Math.round(+mi.value) || ms.mins));
    ms.end += (v - ms.mins) * 60000; ms.mins = v;
    if (ms.early && v >= ms.planned) ms.early = false;
    save('log', log); buildHistory(); render();
    return;
  }
  const i = e.target.closest('[data-ren]'), s = i && log.find(x => x.start === +i.dataset.ren);
  if (!s) return;
  s.task = i.value.trim(); save('log', log);
  if (last?.s === s) last.task = s.task;
  render();
};
$('#hist').onkeydown = e => { if (e.key === 'Enter' && e.target.matches('[data-ren], [data-mins]')) e.target.blur(); };
// rename the current session while it runs or right after it ends
$('#task').oninput = e => {
  const t = e.target.value.trim();
  if (view === 'run' && run.mode === 'work') { run.task = t; save('run', run); }
  else if ((view === 'review' || view === 'ring') && last?.s) { last.task = last.s.task = t; save('log', log); }
};
function openHistory() { histDay = histEnd = null; $('#importMsg').textContent = ''; showPanel('history'); }
$('#exportBtn').onclick = () => {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify({ log, settings: set }, null, 1)], { type: 'application/json' }));
  a.download = `focus-history-${new Date().toISOString().slice(0, 10)}.json`;
  a.click(); URL.revokeObjectURL(a.href);
};
$('#importBtn').onclick = () => $('#importFile').click();
$('#importFile').onchange = async e => {
  const f = e.target.files[0]; e.target.value = '';
  try {
    const data = JSON.parse(await f.text());
    if (!Array.isArray(data.log)) throw 0;
    const seen = new Set(log.map(s => s.start));
    const add = data.log.filter(s => Number.isFinite(s?.start) && Number.isFinite(s?.mins) && !seen.has(s.start))
      .map(s => ({ ...s, task: String(s.task ?? ''), notes: Array.isArray(s.notes) ? s.notes : [] }));
    log = [...log, ...add].sort((a, b) => a.start - b.start); save('log', log);
    buildHistory(); $('#importMsg').textContent = `Imported ${add.length} session${add.length === 1 ? '' : 's'}.`;
  } catch { $('#importMsg').textContent = "That file isn't a Focus history export. Choose a file made with Export history."; }
};

/* ---------- notes ---------- */
function openNotes() {
  $('#noteList').innerHTML = run.notes.map(n => `<li>${esc(n.text)}</li>`).join('');
  $('#noteTxt').value = ''; openDlg('#notesDlg'); $('#noteTxt').focus();
}
function saveNote() {
  const text = $('#noteTxt').value.trim();
  if (text && run) { run.notes.push({ t: now(), text }); save('run', run); }
  $('#notesDlg').close();
}
$('#noteSave').onclick = saveNote;

// every parked thought across history (and the running session), to tick off or delete later
let thoughtList = [];
function buildThoughts() {
  const sessions = run?.mode === 'work' ? [...log, run] : log;
  thoughtList = sessions.flatMap(s => (s.notes || []).map(n => ({ n, s }))).sort((a, b) => b.n.t - a.n.t);
  const item = ({ n, s }) => `<li${n.done ? ' class="is-done"' : ''}>
    <label class="check"><input type="checkbox" data-th="${thoughtList.findIndex(x => x.n === n)}"${n.done ? ' checked' : ''}><span>${esc(n.text)}</span></label>
    <button class="del" data-thdel="${thoughtList.findIndex(x => x.n === n)}" aria-label="Delete thought">Delete</button>
    <span class="meta">${s === run ? 'This session' : `${esc(s.task) || 'Unnamed session'}, ${new Date(s.start).toLocaleDateString([], { day: 'numeric', month: 'short' })} ${clock(s.start)}`}</span></li>`;
  const open = thoughtList.filter(x => !x.n.done), done = thoughtList.filter(x => x.n.done);
  $('#thoughts').innerHTML = !thoughtList.length
    ? '<p class="note left">Nothing parked yet. During a session, press N to write down a stray thought without leaving your work.</p>'
    : `<p class="note left">Tick a thought off once you've dealt with it.</p>
       ${open.length ? `<ul class="thoughts">${open.map(item).join('')}</ul>` : '<p class="note left spaced">All dealt with.</p>'}
       ${done.length ? `<details><summary>Done (${done.length})</summary><ul class="thoughts">${done.map(item).join('')}</ul></details>` : ''}`;
}
const saveThoughts = () => { save('log', log); if (run) save('run', run); };
$('#thoughts').onchange = e => {
  const x = thoughtList[e.target.dataset.th];
  if (x) { x.n.done = e.target.checked; saveThoughts(); buildThoughts(); }
};
$('#thoughts').onclick = e => {
  const x = thoughtList[e.target.closest('[data-thdel]')?.dataset.thdel];
  if (x && confirm('Delete this thought?')) { x.s.notes.splice(x.s.notes.indexOf(x.n), 1); saveThoughts(); buildThoughts(); }
};
function openThoughts() { $('dialog[open]')?.close(); showPanel('thoughts'); }
$('#allThoughts').onclick = $('#revThoughts').onclick = openThoughts;
$('#noteTxt').onkeydown = e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); saveNote(); } };

/* ---------- settings ---------- */
function syncSettings() {
  $('#vol').value = set.vol; $('#snd').value = set.sound;
  $$('[data-set]').forEach(i => i.type === 'checkbox' ? i.checked = set[i.dataset.set] : i.value = set[i.dataset.set]);
  const p = 'Notification' in window ? Notification.permission : 'unsupported';
  $('#notifState').textContent = { granted: 'Allowed', denied: 'Blocked', default: 'Not set up', unsupported: 'Not available here' }[p];
  $('#notifState').classList.toggle('good', p === 'granted');
  $('#notifBtn').hidden = p !== 'default';
  $('#notifHelp').hidden = p !== 'denied';
}
function openSettings() { showPanel('settings'); }
const saveSet = () => save('settings', set);
$$('[data-set]').forEach(i => i.onchange = () => {
  const k = i.dataset.set;
  if (i.type === 'checkbox') set[k] = i.checked;
  else i.value = set[k] = Math.min(+i.max, Math.max(+i.min, +i.value || 0));   // clamp typed values
  saveSet(); render();
});
$('#vol').oninput = e => { set.vol = +e.target.value; saveSet(); };
$('#vol').onchange = preview;
$('#snd').onchange = e => { set.sound = e.target.value; saveSet(); preview(); };
$('#notifBtn').onclick = async () => { await Notification.requestPermission(); syncSettings(); render(); };
$('#testBtn').onclick = async () => {
  await preview();
  if ('Notification' in window && Notification.permission === 'default') await Notification.requestPermission();
  try { if (Notification.permission === 'granted') new Notification('Test alarm', { body: 'Notifications are working.', icon: 'icon.svg' }); } catch {}
  syncSettings(); render();
};

/* ---------- input ---------- */
$$('[data-m]').forEach(x => x.onclick = () => setMins(+x.dataset.m));
$$('[data-r]').forEach(x => x.onclick = () => rate(+x.dataset.r));
$$('[data-close]').forEach(x => x.onclick = () => x.closest('dialog').close());
$('#startBtn').onclick = () => start('work');
$('#flowBtn').onclick = () => start('work', true);
$('#pauseBtn').onclick = togglePause;
$('#stopBtn').onclick = stop;
$('#skipAhead').onclick = skip;
$('#notesBtn').onclick = openNotes;
$('#breakBtn').onclick = takeBreak;
$('#brkLess').onclick = () => setBrk(last.brk - 1);
$('#brkMore').onclick = () => setBrk(last.brk + 1);
$('#idleBreak').onclick = idleBreak;
$('#lessBtn').onclick = () => adjust(run.mode === 'work' ? -5 : -1);
$('#moreBtn').onclick = () => adjust(run.mode === 'work' ? 5 : 1);
$('#skipBtn').onclick = toIdle;
$('#undoBtn').onclick = undoIt;
$('#warnBtn').onclick = openSettings;
$('#keysBtn').onclick = () => openDlg('#keysDlg');

addEventListener('pointerdown', () => { if (view === 'ring') ack(); else if (view === 'run') unlock(); });
addEventListener('keydown', e => {
  if (view === 'ring') { e.preventDefault(); return ack(); }
  if (app !== 'focus') return;
  if (view === 'run') unlock();
  if ((e.ctrlKey || e.metaKey) && e.key === 'z' && undo && !$('dialog[open]') && !e.target.matches('input, textarea')) { e.preventDefault(); return undoIt(); }
  if (e.ctrlKey || e.metaKey || e.altKey || $('dialog[open]')) return;
  if (e.target.matches('input, textarea, select')) {
    if (e.target.id === 'task' && e.key === 'Enter') view === 'idle' ? start('work') : e.target.blur();
    if (e.key === 'Escape') e.target.blur();
    return;
  }
  const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  if (panel !== 'timer') {
    if (k === 't' || k === 'Escape') showPanel('timer');
    else if (k === 'h') openHistory();
    else if (k === 'p') openThoughts();
    else if (k === '?') openDlg('#keysDlg');
    return;
  }
  if (view === 'review') {
    if (/^[1-5]$/.test(k)) rate(+k);
    else if (k === 'b') takeBreak();
    else if (k === 's' || k === 'Escape') toIdle();
    else if (k === 'p') openThoughts();
    else if (k === 'u') undoIt();
    else if (k === 'ArrowUp' || k === 'ArrowDown') { e.preventDefault(); setBrk(last.brk + (k === 'ArrowUp' ? 1 : -1)); }
    return;
  }
  if (k === ' ') { e.preventDefault(); view === 'idle' ? start('work') : togglePause(); }
  else if (k === 'ArrowUp' || k === 'ArrowDown' || (view === 'idle' && e.target === dial && (k === 'ArrowRight' || k === 'ArrowLeft'))) {
    e.preventDefault(); adjust((k === 'ArrowUp' || k === 'ArrowRight' ? 1 : -1) * (e.shiftKey || run?.mode === 'break' ? 1 : 5));
  }
  else if (view === 'idle' && k === 'b') idleBreak();
  else if (k === 'h') openHistory();
  else if (k === 'p') openThoughts();
  else if (k === '?') openDlg('#keysDlg');
  else if (k === 'u') undoIt();
  else if (view === 'idle' && /^[1-3]$/.test(k)) setMins([30, 45, 60][k - 1]);
  else if (view === 'idle' && k === 'f') start('work', true);
  else if (view === 'run' && k === 'n' && run.mode === 'work') { e.preventDefault(); openNotes(); }
  else if (view === 'run' && k === 'Escape') stop();
  else if (view === 'run' && k === 'ArrowRight' && e.target !== dial) skip();
});

// fade the controls away while the mouse is still during a session
let stillTimer;
addEventListener('mousemove', () => {
  document.body.classList.remove('still');
  clearTimeout(stillTimer);
  stillTimer = setTimeout(() => document.body.classList.add('still'), 2500);
});

/* ---------- restore after reload / closed tab ---------- */
if (run) {
  if (run.planned != null && elapsed(run) >= run.planned) {
    const mode = run.mode;
    end(false);
    if (mode === 'work' && last.s) { toReview(); last.away = true; } else last = null;
  } else { view = 'run'; arm(); }
}
showApp(app);

if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js');
})();
