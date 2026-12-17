'use strict';

const $ = selector => document.querySelector(selector);
const paths = {
  book: 'M12 6Q8 3 2 5v14q6-2 10 1 4-3 10-1V5q-6-2-10 1v14',
  walk: 'M15 4a1.5 1.5 0 1 1-3 0 1.5 1.5 0 0 1 3 0ZM6 13l1-4 5-2 3 4 4 1M12 7l-2 7 5 3 1 5m-6-8-2 5-4 2',
  water: 'M12 2Q5 11 5 14a7 7 0 0 0 14 0q0-3-7-12ZM9 14q0 2 2 3',
  lotus: 'M12 20Q3 20 2 9q4 0 7 3M12 20q9 0 10-11-4 0-7 3M12 20Q5 13 12 3q7 10 0 17Z',
  moon: 'M20.8 14A9 9 0 0 1 10 3.2 9 9 0 1 0 20.8 14Z',
  heart: 'M12 21 3.6 12.5C-1 7 6 0 12 6c6-6 13 1 8.4 6.5Z',
  star: 'm12 2 3 6 7 1-5 5 1 7-6-3-6 3 1-7-5-5 7-1Z'
};
const icons = ['walk','book','water','lotus','moon','heart','star'];
const iconNames = {walk:'Walk', book:'Book', water:'Water', lotus:'Lotus', moon:'Moon', heart:'Heart', star:'Star'};
const colours = ['green','orange','blue','purple','pink','teal'];
const colourNames = {green:'Green', orange:'Clay', blue:'Blue', purple:'Plum', pink:'Rose', teal:'Teal'};
const icon = name => `<svg class="glyph" viewBox="0 0 24 24" aria-hidden="true"><path d="${paths[name]}"/></svg>`;
const escapeText = value =>
  value.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const plural = (n, word) => n + ' ' + word + (n === 1 ? '' : 's');

// Calendar arithmetic stays at local noon across daylight saving changes.
const date = (year, month, day) => new Date(year, month, day, 12);
const pad = n => String(n).padStart(2, '0');
const key = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const dayOffset = (d, n) => date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const mondayIndex = d => (d.getDay() + 6) % 7;
const format = (d, options) => d.toLocaleDateString('en-GB', options);
const longDate = d => format(d, {dateStyle:'full'});
const monthName = d => format(d, {month:'long'});
const daysInMonth = d => date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
function weekLabel(start) {
  const end = dayOffset(start, 6);
  const sameYear = start.getFullYear() === end.getFullYear();
  const first = format(start, {
    day:'numeric', month:start.getMonth() === end.getMonth() ? undefined : 'short',
    year:sameYear ? undefined : 'numeric'
  });
  return first + '–' + format(end, {day:'numeric', month:'short', year:'numeric'});
}

// Saved data: the format is unchanged since version 1, so existing habits load as they are.
const storageKey = 'daymark.habits.v1';
const starter = ['Go for a walk','Read','Drink water','Meditate'].map((name, i) => ({
  id: String(i + 1), name, icon:icons[i], colour:colours[i], checks:[]
}));
let today = dayOffset(new Date(), 0);
let cursor = today;
let view = 'month';
let editing;             // id of the habit whose settings are open
let confirmingDelete = false;
let pendingRestore;      // habits from a backup file, waiting for confirmation
let pendingFocus;        // the Focus tab's history from the same file, if it has one
let storageError = false;
let corrupt = false;

function decode(raw) {
  const data = JSON.parse(raw);
  const ids = new Set();
  if (data?.version !== 1 || !Array.isArray(data.habits)) throw Error('Invalid data');
  return data.habits.map(({id, name, icon, colour, checks}) => {
    if (typeof id !== 'string' || !/^[a-zA-Z0-9-]{1,64}$/.test(id) || ids.has(id)
      || typeof name !== 'string' || !name.trim() || name.length > 50
      || !icons.includes(icon) || !colours.includes(colour) || !Array.isArray(checks)
      || checks.some(s => typeof s !== 'string' || !/^[1-9]\d{3}-\d\d-\d\d$/.test(s)
        || key(new Date(s + 'T12:00:00')) !== s)) throw Error('Invalid habit');
    ids.add(id);
    return {id, name, icon, colour, checks:[...new Set(checks)]};
  });
}
const encode = () => JSON.stringify({version:1, habits});
// A backup file also carries the Focus tab's history and settings, which live under their own 'focus.*' keys.
function readFocus() {
  const focus = {};
  for (const k of ['log', 'settings']) {
    try { const v = JSON.parse(localStorage.getItem('focus.' + k)); if (v) focus[k] = v; } catch {}
  }
  return focus;
}
const backup = () => JSON.stringify({version:1, habits, focus:readFocus()});
// Only sessions shaped like the Focus app's own are restored.
function decodeFocus(raw) {
  const focus = JSON.parse(raw).focus;
  if (!focus || typeof focus !== 'object') return null;
  const log = Array.isArray(focus.log) ? focus.log.filter(s => Number.isFinite(s?.start) && Number.isFinite(s?.mins)) : [];
  const settings = focus.settings && typeof focus.settings === 'object' && !Array.isArray(focus.settings) ? focus.settings : null;
  return {log, settings};
}
function warn(message) {
  $('#warning').hidden = !message;
  $('#warning').textContent = message;
  $('#stored').hidden = !!message;
}
function read() {
  let raw;
  try {
    raw = localStorage.getItem(storageKey);
    return raw === null ? structuredClone(starter) : decode(raw);
  } catch {
    storageError = true;
    corrupt = !!raw || raw === '';
    warn(corrupt ? 'Saved data could not be read, so changes are not being saved. Restore a backup to continue.'
      : 'This browser is blocking storage. Export a backup before you close the page.');
    return [];
  }
}
let habits = read();
function save() {
  if (corrupt) return;   // never overwrite data we could not read
  try {
    localStorage.setItem(storageKey, encode());
    storageError = false;
    warn('');
  } catch {
    storageError = true;
    warn('Changes could not be saved in this browser. Export a backup before you close the page.');
  }
}
function streak(habit) {
  const done = new Set(habit.checks);
  let d = done.has(key(today)) ? today : dayOffset(today, -1);
  let count = 0;
  while (done.has(key(d))) {
    count++;
    d = dayOffset(d, -1);
  }
  return count;
}
let toastTimer;
function toast(message) {
  $('#toast').textContent = message;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $('#toast').textContent = '', 2600);
}

function longestStreak(stamps) {
  let best = 0, run = 0, previous;
  for (const stamp of [...stamps].sort()) {
    run = previous && key(dayOffset(new Date(previous + 'T12:00:00'), 1)) === stamp ? run + 1 : 1;
    best = Math.max(best, run);
    previous = stamp;
  }
  return best;
}

// Days before a habit's first check-in are not misses, so the year draws a plain line there.
const firstCheck = h => h.checks.reduce((a, b) => a < b ? a : b, key(today));

// A day is a button. Done days that touch join into one band, drawn by the first day of the run in its row.
// A row is a week in the week view and a whole month in the month and year views.
// Days before `began` (the habit's first check-in) are idle, not missed.
function day(h, d, done, began) {
  const stamp = key(d);
  const on = done.has(stamp);
  const now = stamp === key(today);
  const before = done.has(key(dayOffset(d, -1)));
  const cls = ['day'];
  if (on) cls.push('on');
  const byWeek = view === 'week';
  const endsRow = day => byWeek ? mondayIndex(day) === 6 : day.getDate() === daysInMonth(day);
  const startsRow = byWeek ? mondayIndex(d) === 0 : d.getDate() === 1;
  let run = 0;
  if (on && (!before || startsRow)) {
    let last = d;
    run = 1;
    while (!endsRow(last) && done.has(key(dayOffset(last, 1)))) {
      run++;
      last = dayOffset(last, 1);
    }
    cls.push('run');
    if (before) cls.push('from');
    if (done.has(key(dayOffset(last, 1)))) cls.push('onward');
  }
  if (now) cls.push('now');
  if (now && !on && before) cls.push('open');   // yesterday is done: today would extend the chain
  if (began && stamp < began) cls.push('idle');
  return `<button class="${cls.join(' ')}" data-id="${h.id}" data-date="${stamp}"${run ? ` data-run="${run}"` : ''} aria-label="${escapeText(h.name)}, ${longDate(d)}"
    title="${format(d, {weekday:'short', day:'numeric', month:'short'})}" aria-pressed="${on}"${d > today ? ' disabled' : ''}></button>`;
}
// The name is the way into a habit's settings, and turns into the name field while they are open.
function habitName(h) {
  return editing === h.id
    ? `<div class="name">${icon(h.icon)}<input id="edit-name" aria-label="Habit name" value="${escapeText(h.name)}" maxlength="50" autocomplete="off" spellcheck="false"></div>`
    : `<button class="name" data-edit="${h.id}" aria-expanded="false">${icon(h.icon)}<span>${escapeText(h.name)}</span></button>`;
}
function editor(h) {
  if (editing !== h.id) return '';
  const body = confirmingDelete
    ? `<p>Delete “${escapeText(h.name)}” and its ${plural(h.checks.length, 'check-in')}? This can’t be undone.</p>
       <div class="actions"><button class="plain" data-keep>Keep it</button><button class="danger" data-confirm-delete>Delete habit</button></div>`
    : `<div class="swatches" role="group" aria-label="Colour">${colours.map(c =>
        `<button data-set-colour="${c}" data-colour="${c}" aria-pressed="${h.colour === c}" aria-label="${colourNames[c]}" title="${colourNames[c]}"></button>`).join('')}</div>
       <div class="icons" role="group" aria-label="Icon">${icons.map(i =>
        `<button data-set-icon="${i}" aria-pressed="${h.icon === i}" aria-label="${iconNames[i]}" title="${iconNames[i]}">${icon(i)}</button>`).join('')}</div>
       <div class="actions"><button class="plain remove" data-delete>Delete</button><button class="solid" data-done>Done</button></div>`;
  return `<div class="editor" role="group" aria-label="Edit ${escapeText(h.name)}">${body}</div>`;
}
const itemClass = h => 'item' + (editing === h.id ? ' editing' : '');
function addForm() {
  return `<form class="add" id="add-form" autocomplete="off">
    <svg class="glyph" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>
    <input id="new-name" aria-label="New habit" maxlength="50" placeholder="Add a habit" spellcheck="false">
    <button type="submit" class="solid">Add</button>
  </form>`;
}
// Week and month share one layout: a row per habit, the days in a line, a figure at the end.
function timeline(days, weekday, tailHead, tail) {
  const head = days.map(d => {
    const cls = [key(d) === key(today) ? 'now' : d > today ? 'later' : mondayIndex(d) > 4 ? 'weekend' : '',
      d.getDate() === 1 || mondayIndex(d) === 0 ? 'mark' : ''].join(' ').trim();
    return `<span class="${cls}"><small>${format(d, {weekday})}</small><b>${d.getDate()}</b></span>`;
  }).join('');
  return `<div class="row head"><span></span><div class="days">${head}</div><span class="tail">${tailHead}</span></div>
    ${habits.map(h => {
      const done = new Set(h.checks);
      return `<div class="${itemClass(h)}" data-colour="${h.colour}"><div class="row">${habitName(h)}
        <div class="days">${days.map(d => day(h, d, done)).join('')}</div>
        <span class="tail">${tail(h)}</span></div>${editor(h)}</div>`;
    }).join('')}${addForm()}`;
}
const dayCount = n => n ? `<b>${n}</b> ${n === 1 ? 'day' : 'days'}` : '';
function week(start) {
  const streaks = new Map(habits.map(h => [h, streak(h)]));
  return `<div class="week">${timeline(Array.from({length:7}, (_, i) => dayOffset(start, i)), 'short',
    [...streaks.values()].some(Boolean) ? 'Streak' : '', h => dayCount(streaks.get(h)))}</div>`;
}
// The month is the week view stretched to every day of the month, so a chain reads unbroken from the 1st to the 31st.
function month(first) {
  const prefix = key(first).slice(0, 7);
  return `<div class="month">${timeline(Array.from({length:daysInMonth(first)}, (_, i) => dayOffset(first, i)), 'narrow',
    'This month', h => dayCount(h.checks.filter(s => s.startsWith(prefix)).length))}</div>`;
}
// The year is a card per habit: each month is a line of days, so the whole year's chains fit in one glance.
function year(first) {
  const y = first.getFullYear();
  const numbers = Array.from({length:31}, (_, i) => `<span>${[1, 10, 20, 31].includes(i + 1) ? i + 1 : ''}</span>`).join('');
  return `<div class="year">${habits.map(h => {
    const done = new Set(h.checks);
    const began = firstCheck(h);
    const stamps = h.checks.filter(s => s.startsWith(y + '-'));
    const months = Array.from({length:12}, (_, m) => {
      const start = date(y, m, 1);
      const current = y === today.getFullYear() && m === today.getMonth();
      const cells = Array.from({length:31}, (_, i) => i < daysInMonth(start) ? day(h, dayOffset(start, i), done, began) : '<span></span>').join('');
      return `<button class="month-label${current ? ' now' : ''}" data-month="${m}" aria-label="Open ${monthName(start)}">${format(start, {month:'short'}).slice(0, 3)}</button><div class="days">${cells}</div>`;
    }).join('');
    const longest = longestStreak(stamps);
    return `<div class="${itemClass(h)}" data-colour="${h.colour}"><div class="row">${habitName(h)}
      <span class="tail">${stamps.length ? `${dayCount(stamps.length)}${longest > 1 ? ` · best run <b>${longest}</b>` : ''}` : 'Nothing yet'}</span></div>
      ${editor(h)}<div class="grid"><span></span><div class="days numbers" aria-hidden="true">${numbers}</div>${months}</div></div>`;
  }).join('')}${addForm()}</div>`;
}
function empty() {
  return `<div class="empty"><p>Name one thing you want to do every day. Each day you do it joins the chain.</p>${addForm()}</div>`;
}

// A week after the last export (or with none yet), the export button asks for a backup.
const exportKey = 'daymark.lastExport';
function backupReminder() {
  let last = null;
  try { last = localStorage.getItem(exportKey); } catch {}
  const age = last && Math.round((today - new Date(last + 'T12:00:00')) / 864e5);
  const due = (habits.some(h => h.checks.length) || !!readFocus().log?.length) && (!last || age >= 7);
  $('#export').classList.toggle('due', due);
  $('#stored').textContent = !due ? 'Saved in this browser only'
    : last ? `Last backup ${plural(age, 'day')} ago` : 'Saved in this browser only, no backup yet';
}
function render() {
  backupReminder();
  const count = habits.filter(h => h.checks.includes(key(today))).length;
  $('#date').textContent = format(today, {day:'numeric', month:'long'});
  $('#date').dateTime = key(today);
  $('#summary').innerHTML = `<b>${format(today, {weekday:'long'})}</b><span>${!habits.length ? 'No habits yet'
    : count === habits.length ? `All ${habits.length} done today` : `${count} of ${habits.length} done today`}</span>`;
  document.querySelectorAll('[data-view]').forEach(b => b.setAttribute('aria-pressed', b.dataset.view === view));
  const start = dayOffset(cursor, -mondayIndex(cursor));
  const first = date(cursor.getFullYear(), cursor.getMonth(), 1);
  $('#period').textContent = view === 'week' ? weekLabel(start)
    : view === 'month' ? monthName(first) + ' ' + first.getFullYear() : first.getFullYear();
  $('#today').hidden = view === 'week' ? key(start) === key(dayOffset(today, -mondayIndex(today)))
    : view === 'month' ? key(first) === key(date(today.getFullYear(), today.getMonth(), 1))
    : first.getFullYear() === today.getFullYear();
  $('#prev').ariaLabel = 'Previous ' + view;
  $('#next').ariaLabel = 'Next ' + view;
  $('#prev').disabled = cursor.getFullYear() <= 1001;
  $('#next').disabled = cursor.getFullYear() >= 9998;
  $('#checkin').innerHTML = habits.map(h => `<button data-colour="${h.colour}" data-check="${h.id}" aria-pressed="${h.checks.includes(key(today))}">${icon(h.icon)}<span>${escapeText(h.name)}</span></button>`).join('');
  const calendar = $('#calendar');
  calendar.dataset.view = view;
  calendar.innerHTML = !habits.length ? empty() : view === 'week' ? week(start) : view === 'month' ? month(first) : year(date(cursor.getFullYear(), 0, 1));
  // Set here because the page's security policy blocks inline style attributes.
  calendar.querySelectorAll('[data-run]').forEach(band => band.style.setProperty('--run', band.dataset.run));
}

// Navigation
function move(n) {
  if (view === 'week') cursor = dayOffset(cursor, n * 7);
  else {
    const first = date(cursor.getFullYear(), cursor.getMonth() + n * (view === 'year' ? 12 : 1), 1);
    cursor = dayOffset(first, Math.min(cursor.getDate(), daysInMonth(first)) - 1);
  }
  render();
}
$('#prev').onclick = () => move(-1);
$('#next').onclick = () => move(1);
$('#today').onclick = () => {
  cursor = today;
  render();
  $('#views [aria-pressed=true]').focus();
};
$('#views').onclick = event => {
  const tab = event.target.closest('[data-view]');
  if (!tab || tab.dataset.view === view) return;
  view = tab.dataset.view;
  render();
};

// Calendar interactions: marking days, editing habits inline, adding habits.
const focusOn = selector => $(selector)?.focus({preventScroll:true});
const habitById = id => habits.find(item => item.id === id);
function closeEditor() {
  const id = editing;
  editing = undefined;
  confirmingDelete = false;
  render();
  focusOn(`[data-edit="${id}"]`);
}
// Ticks a day on or off and redraws; says whether it was ticked on.
function toggle(id, stamp) {
  const habit = habitById(id);
  const index = habit.checks.indexOf(stamp);
  if (index < 0) habit.checks.push(stamp);
  else habit.checks.splice(index, 1);
  save();
  render();
  return index < 0;
}
// Today's check-ins: one tap per habit, whichever view is open.
$('#checkin').onclick = event => {
  const id = event.target.closest('[data-check]')?.dataset.check;
  if (!id) return;
  const added = toggle(id, key(today));
  const chip = $(`[data-check="${id}"]`);
  chip.focus({preventScroll:true});
  if (added) chip.classList.add('pop');
};
$('#calendar').onclick = event => {
  const button = event.target.closest('button');
  if (!button) return;
  const data = button.dataset;
  const h = habitById(editing);
  if (data.id) {
    const added = toggle(data.id, data.date);
    const cell = $(`[data-id="${data.id}"][data-date="${data.date}"]`);
    cell.focus({preventScroll:true});
    if (added) cell.classList.add('pop');
  } else if (data.edit) {
    editing = data.edit;
    confirmingDelete = false;
    render();
    focusOn('#edit-name');
    $('#edit-name').select();
  } else if (data.setColour && h) {
    h.colour = data.setColour;
    save();
    render();
    focusOn(`[data-set-colour="${h.colour}"]`);
  } else if (data.setIcon && h) {
    h.icon = data.setIcon;
    save();
    render();
    focusOn(`[data-set-icon="${h.icon}"]`);
  } else if (button.hasAttribute('data-delete')) {
    confirmingDelete = true;
    render();
    focusOn('[data-keep]');
  } else if (button.hasAttribute('data-keep')) {
    confirmingDelete = false;
    render();
    focusOn('[data-delete]');
  } else if (button.hasAttribute('data-confirm-delete') && h) {
    habits = habits.filter(item => item !== h);
    editing = undefined;
    confirmingDelete = false;
    save();
    render();
    toast(`Deleted “${h.name}”`);
    focusOn('#new-name');
  } else if (button.hasAttribute('data-done')) {
    closeEditor();
  } else if (data.month !== undefined) {
    cursor = date(cursor.getFullYear(), Number(data.month), 1);
    view = 'month';
    render();
  }
};
// Renaming saves as you type; an empty name is never saved.
$('#calendar').oninput = event => {
  if (event.target.id !== 'edit-name') return;
  const h = habitById(editing);
  const name = event.target.value.trim();
  event.target.toggleAttribute('aria-invalid', !name);
  if (!h || !name) return;
  h.name = name;
  save();
};
$('#calendar').addEventListener('focusout', event => {
  if (event.target.id === 'edit-name' && !event.target.value.trim()) {
    event.target.value = habitById(editing)?.name ?? '';
    event.target.removeAttribute('aria-invalid');
  }
});
$('#calendar').addEventListener('keydown', event => {
  if (!editing || !event.target.closest('.editing')) return;
  if (event.key === 'Escape' || (event.key === 'Enter' && event.target.id === 'edit-name')) closeEditor();
});
$('#calendar').onsubmit = event => {
  event.preventDefault();
  const input = $('#new-name');
  const name = input.value.trim();
  if (!name) {
    input.focus();
    return;
  }
  const used = new Set(habits.map(h => h.colour));
  habits.push({
    id: crypto.randomUUID?.() ?? Date.now().toString(36) + Math.random().toString(36).slice(2),
    name, icon:'star', colour:colours.find(c => !used.has(c)) ?? colours[habits.length % colours.length], checks:[]
  });
  save();
  render();
  toast(`Added “${name}”`);
  focusOn('#new-name');
};

// Backup and restore, inline in the footer.
function exportBackup(auto) {
  const name = 'habits-' + key(today) + '.json';
  const url = URL.createObjectURL(new Blob([backup()], {type:'application/json'}));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
  try { localStorage.setItem(exportKey, key(today)); } catch {}
  backupReminder();
  toast((auto ? 'Weekly backup saved to Downloads as ' : 'Backup exported as ') + name);
}
$('#export').onclick = () => exportBackup(false);
// When a backup is due, save one to Downloads without asking. Browsers block downloads from a page
// embedded in another site (Notion), so there the export button's reminder is the fallback.
// ponytail: Downloads is the only place a page may write unasked; a synced store would survive a lost device.
function autoBackup() {
  if (window.self === window.top && !storageError && $('#export').classList.contains('due')) exportBackup(true);
}
$('#restore').onclick = () => $('#file').click();
function restoreBar(html) {
  $('#restore-bar').hidden = !html;
  $('#restore-bar').innerHTML = html;
}
$('#file').onchange = async event => {
  const file = event.target.files[0];
  if (!file) return;
  event.target.value = '';
  let data, focus;
  try {
    const text = await file.text();
    // A Focus history export: hand it to the Focus tab's import, which merges rather than replaces.
    if (Array.isArray(JSON.parse(text).log)) {
      const files = new DataTransfer();
      files.items.add(file);
      $('#importFile').files = files.files;
      $('#apps [data-app=focus]').click();
      $('#panels [data-panel=history]').click();
      $('#importFile').dispatchEvent(new Event('change'));
      return;
    }
    data = decode(text);
    focus = decodeFocus(text);
  } catch {
    pendingRestore = undefined;
    restoreBar(`<p>${escapeText(file.name)} is not a habits backup, so nothing was changed.</p>
      <div class="actions"><button class="plain" data-dismiss>Dismiss</button></div>`);
    focusOn('#restore-bar [data-dismiss]');
    return;
  }
  pendingRestore = data;
  pendingFocus = focus;
  const checks = data.reduce((sum, h) => sum + h.checks.length, 0);
  restoreBar(`<p><b>${escapeText(file.name)}</b> has ${plural(data.length, 'habit')} and ${plural(checks, 'check-in')}${
    focus ? ` and ${plural(focus.log.length, 'focus session')}` : ''}.
    Restoring replaces the ${plural(habits.length, 'habit')}${focus ? ' and the focus history' : ''} here.</p>
    <div class="actions"><button class="solid" data-replace>Replace my habits</button><button class="plain" data-dismiss>Cancel</button></div>`);
  focusOn('#restore-bar [data-replace]');
};
$('#restore-bar').onclick = event => {
  const button = event.target.closest('button');
  if (!button) return;
  if (button.hasAttribute('data-replace') && pendingRestore) {
    habits = pendingRestore;
    corrupt = false;
    save();
    editing = undefined;
    render();
    toast(storageError ? 'Backup loaded for this session only' : 'Backup restored');
    // Focus keeps its state in memory, so it picks up the restored history on a reload.
    if (pendingFocus && !storageError) {
      try {
        localStorage.setItem('focus.log', JSON.stringify(pendingFocus.log));
        if (pendingFocus.settings) localStorage.setItem('focus.settings', JSON.stringify(pendingFocus.settings));
        location.reload();
      } catch {}
    }
  }
  pendingRestore = undefined;
  pendingFocus = undefined;
  restoreBar('');
  focusOn('#restore');
};

function refreshDate() {
  const now = dayOffset(new Date(), 0);
  if (key(now) === key(today)) return;
  if (key(cursor) === key(today)) cursor = now;
  today = now;
  render();
  autoBackup();
}
window.addEventListener('focus', refreshDate);
setInterval(refreshDate, 60000);
window.addEventListener('storage', event => {
  if (event.key !== storageKey || storageError) return;
  editing = undefined;
  habits = read();
  render();
});
render();
autoBackup();
