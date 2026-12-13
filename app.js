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
function day(h, d, done) {
  const stamp = key(d);
  const on = done.has(stamp);
  const now = stamp === key(today);
  const before = done.has(key(dayOffset(d, -1)));
  const cls = ['day'];
  if (on) cls.push('on');
  const endsRow = day => mondayIndex(day) === 6 || (view === 'month' && day.getDate() === daysInMonth(day));
  const startsRow = mondayIndex(d) === 0 || (view === 'month' && d.getDate() === 1);
  if (on && (!before || startsRow)) {
    let run = 1, last = d;
    while (!endsRow(last) && done.has(key(dayOffset(last, 1)))) {
      run++;
      last = dayOffset(last, 1);
    }
    cls.push('run', 'run' + run);
    if (before) cls.push('from');
    if (done.has(key(dayOffset(last, 1)))) cls.push('onward');
  }
  if (now) cls.push('now');
  if (now && !on && before) cls.push('open');   // yesterday is done: today would extend the chain
  return `<button class="${cls.join(' ')}" data-id="${h.id}" data-date="${stamp}" aria-label="${escapeText(h.name)}, ${longDate(d)}"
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
function week(start) {
  const days = Array.from({length:7}, (_, i) => dayOffset(start, i));
  const streaks = habits.map(streak);
  const head = days.map(d => `<span class="${key(d) === key(today) ? 'now' : ''}"><small>${format(d, {weekday:'short'})}</small><b>${d.getDate()}</b></span>`).join('');
  return `<div class="week"><div class="row head"><span></span><div class="days">${head}</div><span class="tail">${streaks.some(Boolean) ? 'Streak' : ''}</span></div>
    ${habits.map((h, i) => {
      const done = new Set(h.checks);
      return `<div class="${itemClass(h)}" data-colour="${h.colour}"><div class="row">${habitName(h)}
        <div class="days">${days.map(d => day(h, d, done)).join('')}</div>
        <span class="tail">${streaks[i] ? `<b>${streaks[i]}</b> ${streaks[i] === 1 ? 'day' : 'days'}` : ''}</span></div>${editor(h)}</div>`;
    }).join('')}${addForm()}</div>`;
}
// One calendar for every habit: each week is a small week view, with a lane per habit.
function month(first) {
  const length = daysInMonth(first);
  const lead = mondayIndex(first);
  const prefix = key(first).slice(0, 7);
  const sets = habits.map(h => new Set(h.checks));
  const weeks = Array.from({length:Math.ceil((lead + length) / 7)}, (_, w) =>
    Array.from({length:7}, (_, i) => {
      const n = w * 7 + i - lead;
      return n >= 0 && n < length ? dayOffset(first, n) : null;
    }));
  const legend = habits.map(h => {
    const count = h.checks.filter(s => s.startsWith(prefix)).length;
    return `<div class="${itemClass(h)}" data-colour="${h.colour}"><div class="row">${habitName(h)}
      <span class="tail">${count ? `<b>${count}</b> ${count === 1 ? 'day' : 'days'}` : ''}</span></div>${editor(h)}</div>`;
  }).join('');
  // Weeks that have not started yet are a single row of dates.
  const started = days => days.some(d => d && d <= today);
  const calendar = weeks.map(days => `<div class="block"><div class="days dates">${days.map(d =>
      d ? `<span class="${key(d) === key(today) ? 'now' : d > today ? 'later' : ''}"><b>${d.getDate()}</b></span>` : '<span></span>').join('')}</div>
    ${!started(days) ? '' : habits.map((h, i) => `<div class="days lane${editing && editing !== h.id ? ' dim' : ''}" data-lane="${h.id}" data-colour="${h.colour}">${days.map(d =>
      d ? day(h, d, sets[i]) : '<span></span>').join('')}</div>`).join('')}</div>`).join('');
  return `<div class="month"><div class="legend">${legend}${addForm()}</div>
    <div><div class="days weekdays" aria-hidden="true">${weeks[1].map(d => `<span>${format(d, {weekday:'short'})}</span>`).join('')}</div>${calendar}</div></div>`;
}
// The year uses the week view's marks at a larger scale: one mark per week, sized by the days done,
// and perfect weeks join into a band. Before a habit's first check-in and after today there is only a thin line.
function yearWeeks(first) {
  const year = first.getFullYear();
  const weeks = [];
  for (let d = dayOffset(first, -mondayIndex(first)); d.getFullYear() <= year; d = dayOffset(d, 7)) {
    weeks.push({start:d, days:Array.from({length:7}, (_, i) => dayOffset(d, i)).filter(day => day.getFullYear() === year)});
  }
  const july = weeks.findIndex(w => w.days.some(d => d.getMonth() === 6));
  return [weeks.slice(0, july), weeks.slice(july)];
}
function strip(h, weeks, done, began) {
  const marks = weeks.map(({start, days}) => {
    const count = days.filter(d => done.has(key(d))).length;
    return {start, count, now:days.some(d => key(d) === key(today)), full:count === days.length, idle:key(days.at(-1)) < began || days[0] > today};
  });
  let shapes = '', line = '';
  marks.forEach(({count, full, idle, now}, i) => {
    const x = i * 10;
    if (idle && !count) line += `M${x} 10h10`;
    else if (full && !marks[i - 1]?.full) {
      let run = 1;
      while (marks[i + run]?.full) run++;
      shapes += `<rect x="${x + 1}" y="6" width="${run * 10 - 2}" height="8" rx="4"/>`;
    } else if (!full) {
      // The current week is a ring, like today in the week view, with its dot growing inside.
      if (now) shapes += `<circle class="now" cx="${x + 5}" cy="10" r="3.6"/>`;
      if (count || !now) shapes += `<circle${count ? '' : ' class="missed"'} cx="${x + 5}" cy="10" r="${count ? ((now ? 1.1 : 2) + count * (now ? 1.1 : 2) / 7).toFixed(2) : .9}"/>`;
    }
  });
  const targets = marks.map(({start, count}, i) => `<rect class="target" data-week="${key(start)}" x="${i * 10}" width="10" height="20"><title>${weekLabel(start)}: ${plural(count, 'day')} done</title></rect>`).join('');
  return `<svg viewBox="0 0 ${weeks.length * 10} 20" aria-hidden="true"><path d="${line}"/>${shapes}${targets}</svg>`;
}
function year(first) {
  const halves = yearWeeks(first);
  const labels = weeks => `<div class="months" data-weeks="${weeks.length}">${weeks.map(({days}, i) => {
    const start = days.find(d => d.getDate() === 1);
    if (!start) return '';
    const current = key(start).slice(0, 7) === key(today).slice(0, 7);
    return `<button${current ? ' class="now"' : ''} data-month="${start.getMonth()}" data-column="${i + 1}" aria-label="Open ${monthName(start)}">${format(start, {month:'short'}).slice(0, 3)}</button>`;
  }).join('')}</div>`;
  return `<div class="year"><div class="row head"><small>Each dot is a week</small><div class="strips">${halves.map(labels).join('')}</div><span class="tail">Days done</span><span class="tail">Longest streak</span></div>
    ${habits.map(h => {
      const done = new Set(h.checks);
      const stamps = h.checks.filter(s => s.startsWith(first.getFullYear() + '-'));
      return `<div class="${itemClass(h)}" data-colour="${h.colour}"><div class="row">${habitName(h)}
        <div class="strips">${halves.map(weeks => `<div data-weeks="${weeks.length}">${labels(weeks)}${strip(h, weeks, done, firstCheck(h))}</div>`).join('')}</div>
        <span class="tail"><b>${stamps.length}</b><i> ${stamps.length === 1 ? 'day' : 'days'} done</i></span><span class="tail"><i>Longest streak </i><b>${longestStreak(stamps)}</b></span></div>${editor(h)}</div>`;
    }).join('')}${addForm()}</div>`;
}
function empty() {
  return `<div class="empty"><p>Name one thing you want to do every day. Each day you do it joins the chain.</p>${addForm()}</div>`;
}

function render() {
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
  const calendar = $('#calendar');
  calendar.dataset.view = view;
  calendar.innerHTML = !habits.length ? empty() : view === 'week' ? week(start) : view === 'month' ? month(first) : year(date(cursor.getFullYear(), 0, 1));
  // Set here because the page's security policy blocks inline style attributes.
  calendar.querySelectorAll('[data-weeks]').forEach(half => half.style.setProperty('--weeks', half.dataset.weeks));
  calendar.querySelectorAll('[data-column]').forEach(label => label.style.gridColumnStart = label.dataset.column);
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
$('#calendar').onclick = event => {
  const target = event.target.closest('[data-week]');
  if (target) {
    cursor = new Date(target.dataset.week + 'T12:00:00');
    view = 'week';
    render();
    return;
  }
  const button = event.target.closest('button');
  if (!button) return;
  const data = button.dataset;
  const h = habitById(editing);
  if (data.id) {
    const habit = habitById(data.id);
    const index = habit.checks.indexOf(data.date);
    if (index < 0) habit.checks.push(data.date);
    else habit.checks.splice(index, 1);
    save();
    render();
    const cell = $(`[data-id="${data.id}"][data-date="${data.date}"]`);
    cell.focus({preventScroll:true});
    if (index < 0) cell.classList.add('pop');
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
// Pointing at a habit in the month view brings its lane forward.
function spotlight(event) {
  if (view !== 'month' || editing) return;
  const id = event.target.closest('.legend [data-edit]')?.dataset.edit;
  document.querySelectorAll('.lane').forEach(lane => lane.classList.toggle('dim', !!id && lane.dataset.lane !== id));
}
$('#calendar').addEventListener('pointerover', spotlight);
$('#calendar').addEventListener('focusin', spotlight);
$('#calendar').addEventListener('pointerleave', spotlight);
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
$('#export').onclick = () => {
  const name = 'habits-' + key(today) + '.json';
  const url = URL.createObjectURL(new Blob([encode()], {type:'application/json'}));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
  toast('Backup exported as ' + name);
};
$('#restore').onclick = () => $('#file').click();
function restoreBar(html) {
  $('#restore-bar').hidden = !html;
  $('#restore-bar').innerHTML = html;
}
$('#file').onchange = async event => {
  const file = event.target.files[0];
  if (!file) return;
  event.target.value = '';
  let data;
  try {
    data = decode(await file.text());
  } catch {
    pendingRestore = undefined;
    restoreBar(`<p>${escapeText(file.name)} is not a habits backup, so nothing was changed.</p>
      <div class="actions"><button class="plain" data-dismiss>Dismiss</button></div>`);
    focusOn('#restore-bar [data-dismiss]');
    return;
  }
  pendingRestore = data;
  const checks = data.reduce((sum, h) => sum + h.checks.length, 0);
  restoreBar(`<p><b>${escapeText(file.name)}</b> has ${plural(data.length, 'habit')} and ${plural(checks, 'check-in')}.
    Restoring replaces the ${plural(habits.length, 'habit')} here.</p>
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
  }
  pendingRestore = undefined;
  restoreBar('');
  focusOn('#restore');
};

function refreshDate() {
  const now = dayOffset(new Date(), 0);
  if (key(now) === key(today)) return;
  if (key(cursor) === key(today)) cursor = now;
  today = now;
  render();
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
