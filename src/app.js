// FarmLedger app shell. Screens are chosen by the address (#/land, #/money/new, ...):
//   setup, Home (Today), More, Land, Contacts, Supplies, Reminders, Money, People, Farm (and operations),
//   Backup, and the herd and crop modules.
// Everything a module sees goes through ctx.store = scope(store, opId): one operation at a time.

import { idbBackend } from './core/db.js';
import { createStore, scope } from './core/store.js';
import { migrate } from './core/migrate.js';
import { getFarm, saveFarm, createOperation, listOperations, switchOperation, removeOperation, emptyFarm, US_STATES, ROLES, PERSON, savePerson, removePerson } from './core/farm.js';
import { makeBackup, backupFileName, parseBackup, restoreBackup, backupOperations, recordProblem } from './core/backup.js';
import { saveSnapshot, listSnapshots, restoreSnapshot, backupOverdue } from './core/snapshots.js';
import { logError, getErrorLog, clearErrorLog } from './core/errorlog.js';
import { VERSION } from './core/version.js';
import { modulesFor, moduleByRoute, ready } from './core/modules.js';
import { accountStatus } from './core/account.js';
import { can, currentRole } from './core/permissions.js';
import { ENTITIES, LAND, CONTACT, PRODUCT, STOCK, MONEY, REMINDER, save } from './core/entities.js';
import { onHand, lotsOf } from './core/inventory.js';
import { yearSummary, formatCents, INCOME } from './core/money.js';
import { isoDay, showDate } from './core/dates.js';
import { getHeader, headerSrc, setHeader, clearHeader, resizeHeaderPhoto, DEFAULT_HEADER } from './core/header.js';
import { needsAttention, landTotals, lowOrEmptySupplies, comingUp, recentActivity, isEmptyFarm, gettingStarted } from './core/dashboard.js';
import * as ui from './core/ui.js';
import './modules/herd/index.js';
import './modules/crops/index.js';

const { esc, confirmClick, showErrors, errorSlot } = ui;
const app = document.getElementById('app');
const nav = document.getElementById('nav');
let store;

// Guard every form against double-submit (stress-test fix): the first submit locks the form and
// disables its submit button; a second one (fast double-click, or Enter) is dropped synchronously
// until the save settles, so one click = one record. Runs in the capture phase, before any handler.
document.addEventListener('submit', e => {
  const form = e.target;
  if (!(form instanceof HTMLFormElement)) return;
  if (form.dataset.busy) { e.preventDefault(); e.stopImmediatePropagation(); return; } // drop the 2nd of a double-click
  form.dataset.busy = '1';
  const btn = form.querySelector('[type="submit"]');
  if (btn) btn.disabled = true;
  const release = () => {
    if (!form.dataset.busy) return;
    delete form.dataset.busy;
    if (btn && btn.isConnected) btn.disabled = false;
    form.removeEventListener('input', release);
    form.removeEventListener('change', release);
  };
  // re-enable as soon as the person edits the form (e.g. to fix a validation error and retry),
  // or after a short fallback; a true double-click has no edit between the two clicks, so it stays blocked
  form.addEventListener('input', release);
  form.addEventListener('change', release);
  setTimeout(release, 2000);
}, true);

// Clear a field's validation message and red highlight the moment the person starts fixing it; the
// field is re-checked on the next submit. Delegated once, for every form on every screen.
const clearFieldError = e => {
  const el = e.target;
  if (!el || !el.name || el.getAttribute('aria-invalid') !== 'true') return;
  el.removeAttribute('aria-invalid');
  const out = el.closest('form')?.querySelector(`[data-error="${CSS.escape(el.name)}"]`);
  if (out) { out.textContent = ''; out.hidden = true; }
};
app.addEventListener('input', clearFieldError);
app.addEventListener('change', clearFieldError);

// ---------------------------------------------------------------- routing

const navigate = path => { if (location.hash !== `#${path}`) location.hash = path; else render(); };
const currentPath = () => (location.hash.replace(/^#/, '') || '/');

/** The generic list/edit screens for the shared record kinds. */
const SHARED = {
  land: { type: LAND, lead: 'Fields, pastures and hay ground. The herd and crop records both use these.', add: 'Add land', empty: 'No land yet.', notes: true },
  contacts: { type: CONTACT, lead: 'Buyers, sale barns, vets, landlords and suppliers.', add: 'Add a contact', empty: 'No contacts yet.', notes: true },
  supplies: { type: PRODUCT, lead: 'Vaccines, medicine, chemicals, seed, fertilizer and feed, with what is on hand.', add: 'Add a supply', empty: 'No supplies yet.', notes: true },
  reminders: { type: REMINDER, lead: 'Things to do by a date. Open ones show on the home screen.', add: 'Add a reminder', empty: 'No reminders yet.' },
  money: { type: MONEY, lead: 'Money in and out for the whole operation. Only owners see this.', add: 'Add money in or out', empty: 'No money entries yet.', perm: 'money' },
};

// Serialize renders so rapid navigation can't interleave and leave a stale screen (stress-test fix):
// each render waits for the previous one to finish, so the last navigation always wins.
let _renderChain = Promise.resolve();
function render() { _renderChain = _renderChain.then(_render, _render); return _renderChain; }

async function _render() {
  const farmRec = await getFarm(store);
  const farm = farmRec?.data || null;
  const path = currentPath();
  const [, first, second] = path.split('/');
  if (!farm && first !== 'setup') return navigate('/setup');
  if (farm && path === '/setup') return navigate('/');
  const ops = farm ? scope(store, farmRec.id) : null;
  const role = currentRole();
  const ctx = { store: ops, farm, opId: farmRec?.id, role, can: action => can(role, action), navigate, ui, snapshot: label => saveSnapshot(store, label) };
  renderNav(farm, path);
  // Error boundary: one bad record (e.g. a damaged backup) shows a message for that screen,
  // never leaves the app stuck on "Loading…" or crashes the whole app.
  try {
    if (first === 'setup') await setupView(second === 'new' && !!farm);
    else if (path === '/') await homeView(ctx);
    else if (first === 'more') moreView(ctx);
    else if (first === 'about') await aboutView(ctx);
    else if (first === 'snapshots') await snapshotsView(ctx);
    else if (first === 'review') await reviewView(ctx);
    else if (first === 'errorlog') await errorLogView(ctx);
    else if (SHARED[first] && (!SHARED[first].perm || ctx.can(SHARED[first].perm))) {
      if (!second) await sharedListView(first, ctx);
      else await sharedEditView(first, second === 'new' ? null : decodeURIComponent(second), ctx);
    }
    else if (first === 'farm') await farmView(ctx, farmRec.id);
    else if (first === 'people') await peopleView(ctx);
    else if (first === 'backup') await backupView(ctx);
    else {
      const mod = moduleByRoute(first);
      if (mod && modulesFor(farm).includes(mod)) await moduleView(mod, ctx, path.split('/').slice(2));
      else return navigate('/');
    }
  } catch (err) {
    console.error('Screen failed to render', err);
    logError(store, path, err && err.message);
    app.innerHTML = `<div><h1>This screen hit a problem</h1>
      <p class="note warn">Something in your records stopped this screen from loading${err && err.message ? ` (${esc(err.message)})` : ''}. Your other records are safe.</p>
      <p class="row"><a class="btn" href="#/">Go home</a><a class="btn" href="#/backup">Backup / restore</a><a class="btn" href="#/errorlog">Error log</a></p></div>`;
  }
  const h1 = app.querySelector('h1');
  if (h1) { h1.tabIndex = -1; h1.focus({ preventScroll: true }); }
  scrollTo({ top: 0 });
}

function renderNav(farm, path) {
  nav.hidden = !farm;
  if (!farm) { nav.innerHTML = ''; return; }
  const links = [['/', 'Home'], ...modulesFor(farm).map(m => [`/${m.route}`, m.title]), ['/more', 'More']];
  const first = path.split('/')[1] || '';
  const here = first === '' ? '/' : (modulesFor(farm).some(m => m.route === first) ? `/${first}` : '/more');
  nav.innerHTML = links.map(([href, label]) => `<a href="#${href}"${href === here ? ' aria-current="page"' : ''}>${esc(label)}</a>`).join('');
}

// ---------------------------------------------------------------- farm profile form

function farmForm(f, submitLabel) {
  return `<form id="farmForm" novalidate>
    <label class="field"><span>Farm or ranch name</span><input type="text" name="name" value="${esc(f.name)}" autocomplete="organization" maxlength="80" required>${errorSlot('name')}</label>
    <label class="field"><span>Your name</span><input type="text" name="ownerName" value="${esc(f.ownerName)}" autocomplete="name" maxlength="80" required>${errorSlot('ownerName')}</label>
    <div class="grid2">
      <label class="field"><span>State</span><select name="state">${US_STATES.map(s => `<option${s === f.state ? ' selected' : ''}>${s}</option>`).join('')}</select>${errorSlot('state')}</label>
      <label class="field"><span>County</span><input type="text" name="county" value="${esc(f.county)}" maxlength="60">${errorSlot('county')}</label>
    </div>
    <fieldset><legend>What do you run?</legend>
      <label class="check"><input type="checkbox" name="crops"${f.crops ? ' checked' : ''}> Crops</label>
      <label class="check"><input type="checkbox" name="livestock"${f.livestock ? ' checked' : ''}> Livestock</label>
      ${errorSlot('enterprises')}
    </fieldset>
    <label class="field"><span>Total acres <small>(optional)</small></span><input type="number" name="acres" value="${esc(f.acres)}" min="0" step="any" inputmode="decimal">${errorSlot('acres')}</label>
    <div class="row"><button type="submit" class="btn btn-primary btn-big">${esc(submitLabel)}</button><span class="saved" id="farmSaved" role="status"></span></div>
  </form>`;
}

const readFarmForm = form => {
  const d = new FormData(form);
  return { name: d.get('name'), ownerName: d.get('ownerName'), state: d.get('state'), county: d.get('county'), crops: d.has('crops'), livestock: d.has('livestock'), acres: d.get('acres') };
};

const farmFieldErrors = (form, err) => {
  const fields = { ...(err.fields || { name: err.message }) };
  if (fields.enterprises) form.querySelector('input[name="crops"]').setAttribute('aria-invalid', 'true');
  showErrors(form, fields);
};

// ---------------------------------------------------------------- restore (setup and Backup)

const restoreSection = intro => `<section class="card" aria-labelledby="rsTitle"><h2 id="rsTitle">Restore from a backup</h2>
      <p>${esc(intro)}</p>
      <label class="btn btn-big" for="restoreFile">Choose a backup file</label>
      <input type="file" id="restoreFile" accept=".json,application/json" hidden>
      <p class="error" id="restoreError" role="alert" hidden></p>
      <div id="restoreConfirm" hidden><p id="restoreSummary"></p><div class="row"><button type="button" class="btn btn-danger btn-big" id="restoreGo">Replace this device's records</button></div></div>
    </section>`;

function wireRestore() {
  let pending = null;
  app.querySelector('#restoreFile').addEventListener('change', async e => {
    const file = e.target.files?.[0]; e.target.value = '';
    const err = app.querySelector('#restoreError'), box = app.querySelector('#restoreConfirm');
    err.hidden = true; box.hidden = true; pending = null;
    if (!file) return;
    try {
      pending = parseBackup(await file.text());
      const names = backupOperations(pending);
      const n = pending.records.filter(r => !r.deleted).length;
      app.querySelector('#restoreSummary').textContent = `Backup of ${names.join(', ') || 'a farm'} from ${new Date(pending.exportedAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}, with ${n} record${n === 1 ? '' : 's'}.`;
      box.hidden = false;
    } catch (x) { err.textContent = x.message; err.hidden = false; }
  });
  app.querySelector('#restoreGo').addEventListener('click', e => confirmClick(e.currentTarget, 'Tap again to replace', async () => {
    if (!pending) return;
    try {
      await saveSnapshot(store, 'Before restoring a backup'); // automatic safety copy first
      await restoreBackup(store, pending);
      navigate('/');
    } catch (x) {
      logError(store, 'restore', x.message);
      const err = app.querySelector('#restoreError');
      if (err) { err.textContent = x.message; err.hidden = false; }
    }
  }));
}

// ---------------------------------------------------------------- screens

async function setupView(another) {
  app.innerHTML = another
    ? `<h1>Add another operation</h1>
       <p class="lead">A separate farm or ranch, like a family partnership, with its own records. You can switch between them.</p>
       <section class="card">${farmForm(emptyFarm(), 'Start this operation')}</section>
       <p><a href="#/farm">Cancel</a></p>`
    : `<h1>Set up your farm</h1>
       <p class="lead">A few details to start. You can change any of them later on the Farm screen.</p>
       <section class="card">${farmForm(emptyFarm(), 'Save and start')}</section>
       ${restoreSection('Moving to a new phone or computer? Restore your backup file here instead of setting up again.')}`;
  if (!another) wireRestore();
  const form = app.querySelector('#farmForm');
  form.addEventListener('submit', async e => {
    e.preventDefault();
    try { await (another ? createOperation(store, readFarmForm(form)) : saveFarm(store, readFarmForm(form))); navigate('/'); }
    catch (err) { farmFieldErrors(form, err); }
  });
}

// ---------------------------------------------------------------- home dashboard
// A read-only dashboard over records already stored, plus navigation shortcuts. It reuses the modules'
// own withdrawal / re-entry / pre-harvest calculations (module.dashboard) and the shared helpers in
// core/dashboard.js; it never changes the data model or recomputes those dates differently.

const levelClass = l => (l === 'red' ? 'att-red' : 'att-amber');

// "Bennett" → "Bennett County", but "Bennett County" (already typed with the word) stays as is.
const countyLabel = county => {
  const c = (county || '').trim();
  return c ? (/\bcounty$/i.test(c) ? c : `${c} County`) : '';
};

function heroHTML(farm, src, hasCustom, today) {
  // The header photo, with the operation name and today's date over a dark scrim. The <img> falls back
  // to the bundled default on error (wired in JS — inline handlers are blocked by the CSP).
  return `<section class="hero" aria-label="Farm header">
    <img class="hero-img" id="heroImg" src="${esc(src)}" alt="" data-default="${esc(DEFAULT_HEADER)}">
    <div class="hero-scrim"></div>
    <div class="hero-text"><h1>${esc(farm.name)}</h1><p>${esc(showDate(today))}</p></div>
    <div class="hero-actions no-print">
      <label class="btn hero-btn" for="heroFile">Change photo</label>
      <input type="file" id="heroFile" accept="image/*" capture="environment" hidden>
      ${hasCustom ? '<button type="button" class="btn hero-btn" id="heroRemove">Remove photo</button>' : ''}
    </div>
    <p class="error no-print" id="heroErr" role="alert" hidden></p>
  </section>`;
}

const attentionHTML = rows => `<section class="card attention" aria-labelledby="attTitle"><h2 id="attTitle">Needs attention</h2>
  <ul class="att-list">${rows.map(r => `<li class="${levelClass(r.level)}"><a href="${esc(r.href)}">${esc(r.text)}</a></li>`).join('')}</ul></section>`;

function glanceHTML(cards) {
  const card = c => c.money
    ? `<a class="stat stat-wide" href="${esc(c.href)}"><span class="stat-label">Money this year</span>
        <span class="stat-money"><span>In ${esc(formatCents(c.income))}</span><span>Out ${esc(formatCents(c.expense))}</span><span class="net">Net ${esc(formatCents(c.net))}</span></span></a>`
    : `<a class="stat" href="${esc(c.href)}"><span class="stat-label">${esc(c.label)}</span>
        ${c.zero ? `<span class="stat-empty">${esc(c.empty)}</span>` : `<span class="stat-value">${esc(c.value)}</span>${c.sub ? `<span class="stat-sub">${esc(c.sub)}</span>` : ''}`}</a>`;
  return `<section aria-labelledby="glanceTitle"><h2 id="glanceTitle" class="sr-head">At a glance</h2>
    <div class="stats">${cards.map(card).join('')}</div></section>`;
}

const quickHTML = items => `<section aria-labelledby="quickTitle"><h2 id="quickTitle" class="sr-head">Quick add</h2>
  <div class="quick">${items.map(q => `<a class="btn btn-primary btn-big quick-btn" href="${esc(q.href)}">${esc(q.label)}${q.need ? `<small>${esc(q.need)}</small>` : ''}</a>`).join('')}</div></section>`;

const comingHTML = items => `<section class="card" aria-labelledby="comingTitle"><h2 id="comingTitle">Coming up</h2>
  <ul class="rows">${items.map(i => `<li><a href="${esc(i.href)}"><b>${esc(showDate(i.date))}</b><span class="sub">${esc(i.text)}</span></a></li>`).join('')}</ul></section>`;

const recentHTML = items => `<section class="card" aria-labelledby="recentTitle"><h2 id="recentTitle">Recent activity</h2>
  <ul class="rows">${items.map(i => `<li><a href="${esc(i.href)}"><b>${esc(showDate(i.date))}</b><span class="sub">${esc(i.text)}</span></a></li>`).join('')}</ul></section>`;

const checklistHTML = steps => `<section class="card" aria-labelledby="startTitle"><h2 id="startTitle">Getting started</h2>
  <p class="sub">A few steps to set up your records. Each one checks off on its own as you go.</p>
  <ul class="checklist">${steps.map(s => `<li class="${s.done ? 'done' : ''}">${s.done ? '<span class="tick" aria-hidden="true">✓</span>' : '<span class="tick" aria-hidden="true">○</span>'}
    ${s.done ? `<span>${esc(s.label)}</span>` : `<a href="${esc(s.href)}">${esc(s.label)}</a>`}</li>`).join('')}</ul></section>`;

async function homeView(ctx) {
  const { farm, store: ops } = ctx;
  const mods = modulesFor(farm);
  const operations = await listOperations(store);
  const today = isoDay();

  // Shared data, read once (no per-row storage reads).
  const openReminders = (await ops.list(REMINDER)).filter(r => !r.data.done);
  const userReminders = openReminders.filter(r => !r.data.source); // module-made ones surface via withdrawal/REI/PHI + Coming up
  const products = await ops.list(PRODUCT);
  const stock = await ops.list(STOCK);
  const haveMap = onHand(stock.map(s => s.data));
  const usedIds = new Set(stock.map(s => s.data.productId));
  const land = await ops.list(LAND);
  const money = ctx.can('money') ? await ops.list(MONEY) : [];
  const year = String(new Date().getFullYear());
  const msum = yearSummary(money.map(m => m.data), year);
  const lastBackup = await store.getVault('lastBackupAt', null);

  // Each module's contribution (its stat card, withdrawal/REI/PHI alerts, recent records, quick-add).
  const dmods = mods.filter(m => typeof m.dashboard === 'function');
  const contrib = await Promise.all(dmods.map(m => m.dashboard(ctx)));
  const withdrawals = contrib.flatMap(c => c.withdrawals || []);
  const reentries = contrib.flatMap(c => c.reentries || []);
  const preharvests = contrib.flatMap(c => c.preharvests || []);

  // Needs attention.
  const attention = needsAttention({
    reminders: userReminders, today, withdrawals, reentries, preharvests,
    supplies: lowOrEmptySupplies(products, haveMap, usedIds),
    backup: { overdue: backupOverdue(lastBackup), lastIso: lastBackup, href: '#/backup' },
  });

  // At a glance: land, then each module's stat card (head, crops), then money.
  const lt = landTotals(land);
  const glance = [{ label: 'Land', value: `${lt.acres} ac`, sub: `${lt.fields} field${lt.fields === 1 ? '' : 's'}`, href: '#/land', zero: lt.fields === 0, empty: 'No land yet — add your first field' }];
  for (const c of contrib) if (c.glance) glance.push({ label: c.glance.label, value: c.glance.value, sub: c.glance.sub, href: c.glance.href, zero: c.glance.zero, empty: c.glance.emptyText });
  if (ctx.can('money')) glance.push({ money: true, income: msum.income, expense: msum.expense, net: msum.net, href: '#/money' });

  // Quick add: spray, treatment (from modules), then sale/expense and reminder.
  const rank = q => (/spray/i.test(q.label) ? 0 : /treatment/i.test(q.label) ? 1 : 2);
  const quick = contrib.flatMap(c => c.quickAdd || []).sort((a, b) => rank(a) - rank(b));
  if (ctx.can('money')) quick.push({ label: 'Add a sale or expense', href: '#/money/new' });
  quick.push({ label: 'Add a reminder', href: '#/reminders/new' });

  // Coming up: the one chronological timeline from open reminders (which already include the modules'
  // withdrawal/REI/PHI clear dates), soonest first.
  const coming = comingUp(openReminders.map(r => ({ date: r.data.due, text: r.data.title, href: `#/reminders/${encodeURIComponent(r.id)}` })), today, 5);

  // Recent activity: module records (treatments, sprays, harvests, weights) plus money entries.
  const moneyRecent = money.map(m => ({ date: m.data.date, ts: m.createdAt, href: `#/money/${encodeURIComponent(m.id)}`,
    text: `${m.data.direction === INCOME ? '+' : '−'}${formatCents(m.data.cents)} · ${m.data.category || ''}${m.data.note ? ` — ${String(m.data.note).split('\n')[0]}` : ''}` }));
  const allRecent = [...contrib.flatMap(c => c.recent || []), ...moneyRecent];
  const recent = recentActivity(allRecent, 5);

  // Empty operation → a getting-started checklist instead of empty sections. A reminder on its own
  // counts as a start, so the dashboard (not the checklist) shows once there's anything to surface.
  const hasLand = land.length > 0;
  const hasCropOrAnimal = contrib.some(c => c.hasRecords);
  const hasActivity = allRecent.length > 0;
  const empty = isEmptyFarm({ hasLand, hasCropOrAnimal, hasActivity: hasActivity || openReminders.length > 0 });

  const headerRec = await getHeader(ops);
  const src = headerRec?.data?.dataUrl || DEFAULT_HEADER;
  const where = [countyLabel(farm.county), farm.state].filter(Boolean).join(', ');

  app.innerHTML = `${heroHTML(farm, src, !!headerRec, today)}
    <p class="lead home-who">${esc(farm.ownerName)}${where ? ` · ${esc(where)}` : ''}</p>
    ${operations.length > 1 ? `<label class="field switcher"><span>Operation</span><select id="opSwitch">${operations.map(o => `<option value="${esc(o.id)}"${o.id === ctx.opId ? ' selected' : ''}>${esc(o.data.name)}</option>`).join('')}</select></label>` : ''}
    ${reviewCount ? `<p class="note warn no-print"><a href="#/review">${reviewCount} record${reviewCount === 1 ? '' : 's'} need review</a> — hidden from your lists because of a problem.</p>` : ''}
    ${!store.persistent ? '<p class="note warn no-print">This browser may clear records when space is low. Download a backup to keep them safe. <a href="#/backup">Backup</a></p>' : ''}
    ${empty
      ? `${checklistHTML(gettingStarted({ hasLand, hasCropOrAnimal, hasActivity, hasBackup: !!lastBackup, grows: farm.crops, runsLivestock: farm.livestock }))}
         ${quickHTML(quick)}`
      : `${attention.length ? attentionHTML(attention) : ''}
         ${glanceHTML(glance)}
         ${quickHTML(quick)}
         ${coming.length ? comingHTML(coming) : ''}
         ${recent.length ? recentHTML(recent) : ''}`}`;

  wireHero(ctx);
  app.querySelector('#opSwitch')?.addEventListener('change', async e => { await switchOperation(store, e.target.value); render(); });
}

/** Wire the header photo: fall back to the default on error, pick/replace a photo, remove it. */
function wireHero(ctx) {
  const ops = ctx.store;
  const img = app.querySelector('#heroImg');
  img?.addEventListener('error', () => { if (img.src && !img.src.endsWith(img.dataset.default)) img.src = img.dataset.default; }, { once: false });
  const err = app.querySelector('#heroErr');
  const fail = msg => { if (err) { err.textContent = msg; err.hidden = false; } };
  app.querySelector('#heroFile')?.addEventListener('change', async e => {
    const file = e.target.files?.[0]; e.target.value = '';
    if (err) err.hidden = true;
    if (!file) return;
    try { await setHeader(ops, await resizeHeaderPhoto(file)); render(); }
    catch (x) { fail(x.message); }
  });
  app.querySelector('#heroRemove')?.addEventListener('click', () => confirmClick(app.querySelector('#heroRemove'), 'Tap again to remove', async () => {
    try { await clearHeader(ops); render(); } catch (x) { fail(x.message); }
  }));
}

function moreView(ctx) {
  const tiles = [
    ['/land', 'Land', 'Fields, pastures, hay ground'],
    ['/supplies', 'Supplies', 'Medicine, chemicals, seed, feed on hand'],
    ['/contacts', 'Contacts', 'Buyers, vets, landlords, suppliers'],
    ['/reminders', 'Reminders', 'Things to do by a date'],
    ...(ctx.can('money') ? [['/money', 'Money', 'Money in and out, year totals']] : []),
    ['/people', 'People', 'Who works here, and who sees records'],
    ['/farm', 'Farm', 'Your farm profile and operations'],
    ['/backup', 'Backup', 'Download or restore your records'],
    ['/snapshots', 'Snapshots', 'Automatic safety copies — undo a bad change'],
    ...(store && reviewCount ? [['/review', `Needs review (${reviewCount})`, 'Records with a problem, hidden from your lists']] : []),
    ['/errorlog', 'Error log', 'Recent problems on this device'],
    ['/about', 'About & disclaimer', 'How your records are kept, and what this app is not'],
  ];
  app.innerHTML = `<h1>More</h1><nav aria-label="More"><ul class="tiles">${tiles.map(([href, title, sub]) => `<li><a href="#${href}"><b>${esc(title)}</b><span class="sub">${esc(sub)}</span></a></li>`).join('')}</ul></nav>`;
}
const reviewCountOf = () => store.quarantineList().length;
let reviewCount = 0;

// Automatic snapshots list (robustness round 2): restore the device to a saved safety copy.
async function snapshotsView(ctx) {
  const snaps = await listSnapshots(store);
  app.innerHTML = `<div><p class="no-print"><a href="#/more">← More</a></p><h1>Snapshots</h1>
      <p class="lead">Automatic safety copies, saved before anything that replaces or deletes records. The newest few are kept, on this device only.</p></div>
    ${snaps.length ? `<ul class="people">${snaps.map(s => `<li><div class="who"><b>${esc(s.label)}</b><span class="sub">${esc(new Date(s.ts).toLocaleString())} · ${s.count} record${s.count === 1 ? '' : 's'}</span></div>
        <button type="button" class="btn btn-danger" data-restore="${esc(s.ts)}">Restore this</button></li>`).join('')}</ul>`
      : '<p class="note">No snapshots yet. One is saved automatically before a restore or a delete.</p>'}`;
  app.querySelectorAll('[data-restore]').forEach(b => b.addEventListener('click', e => confirmClick(e.currentTarget, 'Tap again to replace everything', async () => {
    await saveSnapshot(store, 'Before restoring a snapshot');
    await restoreSnapshot(store, b.dataset.restore);
    navigate('/');
  })));
}

// Needs review (robustness round 2): records that failed validation, hidden from normal lists.
async function reviewView(ctx) {
  const bad = store.quarantineList();
  app.innerHTML = `<div><p class="no-print"><a href="#/more">← More</a></p><h1>Needs review</h1>
      <p class="lead">These records have a problem and are hidden from your lists so they can't break a screen. Delete one, or restore a snapshot (More ▸ Snapshots) to recover good data.</p></div>
    ${bad.length ? `<ul class="people">${bad.map(({ record, problem }) => `<li><div class="who"><b>${esc(record.type)}</b> <span class="sub">${esc(problem)}</span><span class="sub">id ${esc(String(record.id).slice(0, 8))}</span></div>
        <button type="button" class="btn btn-danger" data-del="${esc(record.id)}" data-type="${esc(record.type)}">Delete</button></li>`).join('')}</ul>`
      : '<p class="note">Nothing needs review. 🎉</p>'}`;
  app.querySelectorAll('[data-del]').forEach(b => b.addEventListener('click', e => confirmClick(e.currentTarget, 'Tap again to delete', async () => {
    await store.remove(b.dataset.type, b.dataset.del);
    reviewCount = reviewCountOf();
    reviewView(ctx);
  })));
}

// On-device error log (robustness round 2): the last ~20 problems, local only.
async function errorLogView() {
  const log = await getErrorLog(store);
  app.innerHTML = `<div><p class="no-print"><a href="#/more">← More</a></p><h1>Error log</h1>
      <p class="lead">The last problems on this device. Local only — never sent anywhere. Useful for a bug report.</p></div>
    ${log.length ? `<ul class="rows plain">${log.map(e => `<li><span><b>${esc(e.screen || '—')}</b> <span class="sub">${esc(new Date(e.at).toLocaleString())}</span><span class="sub">${esc(e.message)}</span></span></li>`).join('')}</ul>
      <div class="row"><button type="button" class="btn" id="clearLog">Clear the log</button></div>`
      : '<p class="note">No errors logged. 🎉</p>'}`;
  app.querySelector('#clearLog')?.addEventListener('click', async () => { await clearErrorLog(store); errorLogView(); });
}

// About / disclaimer (audit Fix 5). Static text only — no accounts, tracking or network calls.
async function aboutView(ctx) {
  const reviews = store.quarantineList().length;
  app.innerHTML = `<div><p class="no-print"><a href="#/more">← More</a></p><h1>About &amp; disclaimer</h1>
      <p class="lead">FarmLedger v${esc(VERSION)} · General information only. Please read this.</p></div>
    ${reviews ? `<p class="note warn"><a href="#/review">${reviews} record${reviews === 1 ? '' : 's'} need review</a> — hidden from your lists because of a problem.</p>` : ''}
    <section class="card"><h2>Your records</h2>
      <p>Your records stay on this device and are never sent to a server. Back them up (More ▸ Backup) and keep the file safe — if you lose the device, un-backed-up records are gone.</p>
      <p>This site is hosted on GitHub Pages, which may log basic visit information (like your IP address). The app itself makes no network calls and has no accounts or tracking.</p></section>
    <section class="card"><h2>Medicines, chemicals and withdrawals</h2>
      <p>Withdrawal, re-entry (REI) and pre-harvest (PHI) values in the catalogs are <b>starting points, not verified label values</b>. Always confirm the dose, route and meat/milk withdrawal on the current product label and with your veterinarian or FARAD before you sell meat or milk.</p>
      <p>This app is <b>not veterinary advice</b> and does not diagnose or prescribe. The herd-health guide shows a list of possibilities, never a single diagnosis. It does not replace a veterinarian.</p></section>
    <section class="card"><h2>Pesticide and sale records</h2>
      <p>Keeping legally required records is your responsibility. South Dakota pesticide application records must be kept for <b>3 years</b> (ARSD 12:56:07:01) — the app helps you capture them, but back them up. A sale record here does not replace a brand inspection certificate or bill of sale.</p>
      <p class="sub">General information, not legal advice. Verify the current rules yourself.</p></section>`;
}

/** Options for "ref" fields: the operation's records of each referenced kind. */
async function refOptions(ops, fields) {
  const refs = {};
  for (const f of fields.filter(x => x.type === 'ref')) refs[f.refType] = (await ops.list(f.refType)).map(r => ({ id: r.id, label: ENTITIES[f.refType].label(r.data) }));
  return refs;
}

async function sharedListView(route, ctx) {
  const cfg = SHARED[route], def = ENTITIES[cfg.type], ops = ctx.store;
  const records = await ops.list(cfg.type);
  let body;
  if (cfg.type === MONEY) {
    // guard against a damaged record (missing date/note) so one bad entry can't blank the screen
    const recDate = r => String(r.data.date || '');
    const years = [...new Set([String(new Date().getFullYear()), ...records.map(r => recDate(r).slice(0, 4)).filter(Boolean)])].sort().reverse();
    const year = sessionStorage.getItem('moneyYear') && years.includes(sessionStorage.getItem('moneyYear')) ? sessionStorage.getItem('moneyYear') : years[0];
    const inYear = records.filter(r => recDate(r).startsWith(`${year}-`)).sort((a, b) => (recDate(a) < recDate(b) ? 1 : -1));
    const sum = yearSummary(inYear.map(r => r.data), year);
    body = `<label class="field switcher"><span>Year</span><select id="year">${years.map(y => `<option${y === year ? ' selected' : ''}>${y}</option>`).join('')}</select></label>
      <section class="card"><h2>${esc(year)} totals</h2><dl class="totals">
        <div><dt>Money in</dt><dd>${formatCents(sum.income)}</dd></div><div><dt>Money out</dt><dd>${formatCents(sum.expense)}</dd></div>
        <div class="net"><dt>Net</dt><dd>${formatCents(sum.net)}</dd></div></dl></section>
      ${ui.listHTML(inYear.map(r => ({ href: `#/money/${encodeURIComponent(r.id)}`, title: `${r.data.direction === INCOME ? '+' : '−'}${formatCents(r.data.cents)} · ${r.data.category || ''}`, detail: [showDate(recDate(r)), String(r.data.note || '').split('\n')[0]].filter(Boolean).join(' · ') })), `No money entries in ${year}.`)}`;
  } else if (cfg.type === PRODUCT) {
    const have = onHand((await ops.list(STOCK)).map(s => s.data));
    const unit = u => ENTITIES[PRODUCT].fields[2].options.find(([v]) => v === u)?.[1] || u;
    body = ui.listHTML(records.map(r => ({ href: `#/supplies/${encodeURIComponent(r.id)}`, title: r.data.name, detail: `${def.detail(r.data)} · ${have[r.id] ?? 0} ${unit(r.data.unit)} on hand` })), cfg.empty);
  } else if (cfg.type === REMINDER) {
    const sorted = [...records].sort((a, b) => (a.data.due < b.data.due ? -1 : 1));
    const open = sorted.filter(r => !r.data.done), done = sorted.filter(r => r.data.done).reverse();
    body = `<h2>To do</h2>${ui.listHTML(open.map(r => ({ href: `#/reminders/${encodeURIComponent(r.id)}`, title: r.data.title, detail: showDate(r.data.due) })), 'Nothing to do.')}
      ${done.length ? `<h2>Done</h2>${ui.listHTML(done.map(r => ({ href: `#/reminders/${encodeURIComponent(r.id)}`, title: r.data.title, detail: showDate(r.data.due) })), '')}` : ''}`;
  } else {
    const sorted = [...records].sort((a, b) => def.label(a.data).localeCompare(def.label(b.data)));
    body = ui.listHTML(sorted.map(r => ({ href: `#/${route}/${encodeURIComponent(r.id)}`, title: def.label(r.data), detail: def.detail?.(r.data) })), cfg.empty);
  }
  app.innerHTML = `<div><h1>${esc(def.title)}</h1><p class="lead">${esc(cfg.lead)}</p></div>
    <div class="row no-print"><a class="btn btn-primary btn-big" href="#/${route}/new">${esc(cfg.add)}</a>${records.length ? ui.printButtonHTML() : ''}</div>
    ${body}`;
  app.querySelector('#year')?.addEventListener('change', e => { try { sessionStorage.setItem('moneyYear', e.target.value); } catch { /* private mode */ } render(); });
  ui.wirePrint(app, `${ctx.farm.name} · ${def.title}`);
}

async function sharedEditView(route, id, ctx) {
  const cfg = SHARED[route], def = ENTITIES[cfg.type], ops = ctx.store;
  const rec = id ? await ops.get(cfg.type, id) : null;
  if (id && !rec) return navigate(`/${route}`);
  const defaults = { date: isoDay(), due: isoDay() };
  const data = rec ? rec.data : Object.fromEntries(def.fields.filter(f => defaults[f.key]).map(f => [f.key, defaults[f.key]]));
  const title = rec ? def.label(rec.data) : cfg.add;
  app.innerHTML = `<div><p class="no-print"><a href="#/${route}">← ${esc(def.title)}</a></p><h1>${esc(title)}</h1></div>
    <section class="card"><form id="recForm" novalidate>${ui.fieldsHTML(def.fields, data, { refs: await refOptions(ops, def.fields) })}
      <div class="row"><button type="submit" class="btn btn-primary btn-big">${rec ? 'Save changes' : 'Save'}</button>
      ${rec ? '<button type="button" class="btn btn-danger" id="delRec">Delete</button>' : ''}</div></form></section>
    <div id="extra"></div><div id="notes"></div>`;
  const form = app.querySelector('#recForm');
  ui.liveFields(form, def.fields);
  form.addEventListener('submit', async e => {
    e.preventDefault();
    try { await save(ops, cfg.type, { ...ui.readFields(form, def.fields), ...(rec?.data.links ? { links: rec.data.links } : {}), ...(rec?.data.source ? { source: rec.data.source } : {}) }, rec?.id); navigate(`/${route}`); }
    catch (err) { showErrors(form, err.fields || {}); }
  });
  app.querySelector('#delRec')?.addEventListener('click', e => confirmClick(e.currentTarget, 'Tap again to delete', async () => { await ops.remove(cfg.type, rec.id); navigate(`/${route}`); }));
  if (rec && cfg.type === PRODUCT) await stockPanel(app.querySelector('#extra'), ops, rec);
  if (rec && cfg.notes) await ui.notesPanel(app.querySelector('#notes'), ops, { type: cfg.type, id: rec.id });
}

/** On a supply's page: what's on hand, lot numbers, and its stock changes, with a form to add one. */
async function stockPanel(el, ops, product) {
  const moves = (await ops.list(STOCK)).filter(s => s.data.productId === product.id).sort((a, b) => (a.data.date < b.data.date ? 1 : -1));
  const have = onHand(moves.map(m => m.data))[product.id] ?? 0;
  const unit = ENTITIES[PRODUCT].fields[2].options.find(([v]) => v === product.data.unit)?.[1] || product.data.unit;
  const lots = lotsOf(moves.map(m => m.data), product.id);
  const fields = ENTITIES[STOCK].fields.filter(f => f.key !== 'productId');
  el.innerHTML = `<section class="card" aria-labelledby="stockTitle"><h2 id="stockTitle">On hand: ${esc(have)} ${esc(unit)}</h2>
    ${lots.length ? `<p class="sub">Lot numbers: ${esc(lots.join(', '))}</p>` : ''}
    ${moves.length ? `<ul class="rows plain">${moves.map(m => `<li><span><b>${m.data.direction === 'in' ? '+' : '−'}${esc(m.data.qty)} ${esc(unit)}</b> <span class="sub">${esc(showDate(m.data.date))}${m.data.lot ? ` · lot ${esc(m.data.lot)}` : ''}${m.data.note ? ` · ${esc(m.data.note)}` : ''}</span></span>
      <button type="button" class="btn btn-danger" data-del-stock="${esc(m.id)}">Delete</button></li>`).join('')}</ul>` : '<p class="sub">No stock recorded yet.</p>'}
    <form id="stockForm" novalidate><h3>Record stock in or out</h3>${ui.fieldsHTML(fields, { date: isoDay() })}
      <div class="row"><button type="submit" class="btn btn-primary">Save</button></div></form></section>`;
  const form = el.querySelector('#stockForm');
  form.addEventListener('submit', async e => {
    e.preventDefault();
    try { await save(ops, STOCK, { ...ui.readFields(form, fields), productId: product.id }); await stockPanel(el, ops, product); }
    catch (err) { showErrors(form, err.fields || {}); }
  });
  el.querySelectorAll('[data-del-stock]').forEach(b => b.addEventListener('click', () => confirmClick(b, 'Tap again to delete', async () => { await ops.remove(STOCK, b.dataset.delStock); await stockPanel(el, ops, product); })));
}

async function farmView(ctx, opId) {
  const operations = await listOperations(store);
  app.innerHTML = `<h1>Farm</h1><section class="card">${farmForm(ctx.farm, 'Save changes')}</section>
    <section class="card" aria-labelledby="opsTitle"><h2 id="opsTitle">Operations on this device</h2>
      <p class="sub">Keep separate records for another farm or ranch, like a family partnership, and switch between them.</p>
      <ul class="people">${operations.map(o => `<li><div class="who"><b>${esc(o.data.name)}</b>${o.id === opId ? '<span class="sub">In use now</span>' : ''}</div>
        <div class="row">${o.id === opId ? '' : `<button type="button" class="btn" data-switch="${esc(o.id)}">Switch to it</button>`}
        ${operations.length > 1 ? `<button type="button" class="btn btn-danger" data-remove-op="${esc(o.id)}">Remove</button>` : ''}</div></li>`).join('')}</ul>
      <p class="error" id="opError" role="alert" hidden></p>
      <div class="row"><a class="btn" href="#/setup/new">Add another operation</a></div>
    </section>`;
  const form = app.querySelector('#farmForm');
  form.addEventListener('submit', async e => {
    e.preventDefault();
    try {
      await saveFarm(store, readFarmForm(form));
      showErrors(form, {});
      renderNav((await getFarm(store)).data, currentPath());
      app.querySelector('#farmSaved').textContent = 'Saved.';
    } catch (err) { farmFieldErrors(form, err); }
  });
  app.querySelectorAll('[data-switch]').forEach(b => b.addEventListener('click', async () => { await switchOperation(store, b.dataset.switch); navigate('/'); }));
  app.querySelectorAll('[data-remove-op]').forEach(b => b.addEventListener('click', () => confirmClick(b, 'Tap again: removes all its records', async () => {
    try { await saveSnapshot(store, 'Before deleting an operation'); await removeOperation(store, b.dataset.removeOp); render(); }
    catch (err) { const out = app.querySelector('#opError'); out.textContent = err.message; out.hidden = false; }
  })));
}

async function peopleView(ctx) {
  const ops = ctx.store;
  const people = await ops.list(PERSON);
  app.innerHTML = `<div><h1>People</h1><p class="lead">Who works on ${esc(ctx.farm.name)}, and who you share records with.</p></div>
    <section class="card" aria-labelledby="listTitle"><h2 id="listTitle">On this operation</h2>
      <ul class="people">${people.map(p => `<li><div class="who"><b>${esc(p.data.name)}</b><span class="sub">${esc(ROLES[p.data.role].label)}${p.data.phone ? ` · ${esc(p.data.phone)}` : ''}</span></div>
        <button type="button" class="btn btn-danger" data-remove="${esc(p.id)}">Remove</button></li>`).join('')}</ul>
      <p class="error" id="peopleError" role="alert" hidden></p>
    </section>
    <section class="card" aria-labelledby="addTitle"><h2 id="addTitle">Add a person</h2>
      <form id="personForm" novalidate>
        <label class="field"><span>Name</span><input type="text" name="name" maxlength="80" autocomplete="off">${errorSlot('name')}</label>
        <label class="field"><span>Role</span><select name="role">${Object.entries(ROLES).map(([k, r]) => `<option value="${k}"${k === 'worker' ? ' selected' : ''}>${esc(r.label)}</option>`).join('')}</select>${errorSlot('role')}</label>
        <p class="hint" id="roleHint">${esc(ROLES.worker.can)}</p>
        <label class="field"><span>Phone <small>(optional)</small></span><input type="tel" name="phone" maxlength="20" autocomplete="off">${errorSlot('phone')}</label>
        <div class="row"><button type="submit" class="btn btn-primary btn-big">Add person</button></div>
      </form>
      <p class="hint">Roles are saved now and take effect once cloud sign-in arrives. On this device, everyone is the owner.</p>
    </section>`;
  const form = app.querySelector('#personForm');
  form.role.addEventListener('change', () => { app.querySelector('#roleHint').textContent = ROLES[form.role.value].can; });
  form.addEventListener('submit', async e => {
    e.preventDefault();
    const d = new FormData(form);
    try { await savePerson(ops, { name: d.get('name'), role: d.get('role'), phone: d.get('phone') }); render(); }
    catch (err) { showErrors(form, err.fields || { name: err.message }); }
  });
  app.querySelectorAll('[data-remove]').forEach(b => b.addEventListener('click', () => confirmClick(b, 'Tap again to remove', async () => {
    const out = app.querySelector('#peopleError');
    try { await removePerson(ops, b.dataset.remove); render(); }
    catch (err) { out.textContent = err.message; out.hidden = false; }
  })));
}

async function backupView(ctx) {
  const status = accountStatus({ persistent: store.persistent, pending: await store.pendingChanges() });
  const lastBackup = await store.getVault('lastBackupAt', null);
  const storageNote = await storageWarning();
  app.innerHTML = `<div><h1>Backup</h1><p class="lead">${esc(status.text)}</p></div>
    ${storageNote}
    <section class="card" aria-labelledby="dlTitle"><h2 id="dlTitle">Download a backup</h2>
      <p>One file with everything on this device, every operation included. Keep it somewhere safe, like your email or a USB stick.</p>
      <p class="sub">${lastBackup ? `Last backup: ${esc(new Date(lastBackup).toLocaleDateString())}.` : 'No backup downloaded yet.'}</p>
      <div class="row"><button type="button" class="btn btn-primary btn-big" id="download">Download backup</button></div>
    </section>
    <p class="no-print"><a href="#/snapshots">Automatic snapshots</a> keep a safety copy before any restore or delete.</p>
    ${restoreSection('Replaces everything on this device with what is in the file. Use it on a new phone, or after losing one. A snapshot is saved first.')}`;
  app.querySelector('#download').addEventListener('click', async () => {
    try {
      const backup = await makeBackup(store);
      const url = URL.createObjectURL(new Blob([JSON.stringify(backup, null, 1)], { type: 'application/json' }));
      const a = Object.assign(document.createElement('a'), { href: url, download: backupFileName(ctx.farm.name) });
      document.body.append(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
      await store.setVault('lastBackupAt', new Date().toISOString());
      await saveSnapshot(store, 'Manual backup'); // keep the recent backups on-device too
      const sub = app.querySelector('#dlTitle')?.closest('.card')?.querySelector('.sub');
      if (sub) sub.textContent = `Last backup: ${new Date().toLocaleDateString()}.`;
    } catch (x) { logError(store, 'backup', x.message); }
  });
  wireRestore();
}

/** A storage-quota warning when the device is getting full (round 2). Empty string when it's fine. */
async function storageWarning() {
  try {
    const est = await navigator.storage?.estimate?.();
    if (est && est.quota && est.usage / est.quota > 0.85) {
      return `<p class="note warn">This device's storage is almost full. Download a backup now, and remove old photos you don't need, so new records can be saved.</p>`;
    }
  } catch { /* estimate not supported — skip */ }
  return '';
}

async function moduleView(mod, ctx, rest) {
  if (ready(mod)) { app.innerHTML = ''; await mod.render(app, { ...ctx, path: rest }); return; }
  app.innerHTML = `<div><h1>${esc(mod.title)}</h1><p class="lead">${esc(mod.summary)}</p></div>
    <p class="note">Coming soon.</p>`;
}

// ---------------------------------------------------------------- start

if ('serviceWorker' in navigator && window.top === window && (location.protocol === 'https:' || location.hostname === 'localhost')) {
  navigator.serviceWorker.register('sw.js').catch(() => { /* works without it, just not offline */ });
}

(async () => {
  store = createStore(await idbBackend());
  try { await migrate(store); }
  catch (err) { app.innerHTML = `<h1>FarmLedger</h1><p class="note warn">${esc(err.message)}</p>`; return; }
  // hide any records that fail validation so one bad record can't crash a screen; list them under "Needs review"
  try { await store.loadQuarantine(recordProblem); reviewCount = store.quarantineList().length; } catch { /* never block startup on this */ }
  try { await navigator.storage?.persist?.(); } catch { /* the browser decides */ }
  // record uncaught problems to the on-device error log (no server, local only)
  addEventListener('error', e => logError(store, 'window', e.message));
  addEventListener('unhandledrejection', e => logError(store, 'promise', e.reason?.message || String(e.reason)));
  addEventListener('hashchange', render);
  await render();
})();
