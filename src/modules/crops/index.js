// Crop management (Farm-working branch). Screens for fields and crops: a home with acres by crop, a
// planting page with applications (which pull from Supplies and set re-entry / pre-harvest reminders),
// harvest, notes and a sale into the shared money ledger. Pure logic lives in crops.js.
// See src/core/modules.js for what ctx gives a module.
import { registerModule } from '../../core/modules.js';
import { isoDay } from '../../core/dates.js';
import { PRODUCT, LAND, CONTACT } from '../../core/entities.js';
import {
  PLANTING, APPLICATION, HARVEST, STATUS,
  plantingFields, applicationFields, harvestFields, saleFields,
  savePlanting, saveApplication, removeApplication, saveHarvest, recordSale,
  activeReentry, activePreharvest, summarize, showDate,
} from './crops.js';
import { CATALOG_SECTIONS, CHEMICAL_TYPES, catalogItems, addedNames, addSupplyFromCatalog, rupNoteFor, rupNoteForName } from './catalog.js';

const label = (list, val) => list.find(([v]) => v === val)?.[1] || val || '';

async function refOptions(ops, fields) {
  const refs = {};
  for (const f of fields.filter(x => x.type === 'ref')) {
    const rows = (await ops.list(f.refType)).filter(f.refFilter || (() => true));
    refs[f.refType] = rows.map(r => ({ id: r.id, label: r.data.name || '—' }));
  }
  return refs;
}

const title = (p, fieldName) => `${p.data.crop}${fieldName ? ` · ${fieldName}` : ''} (${p.data.year})`;

export default registerModule({
  id: 'crops',
  title: 'Crops',
  enterprise: 'crops',
  summary: 'Fields, what was planted and sprayed with re-entry and harvest dates, yields and crop sales.',
  route: 'crops',

  // Home "Today": fields you have to stay out of because a spray is still in its re-entry window.
  async today(ctx) {
    const due = await activeReentry(ctx.store, isoDay());
    if (!due.length) return [];
    return [{ text: `${due.length} field${due.length > 1 ? 's' : ''} in re-entry — stay out (first clears ${showDate(due[0].until)})`, href: '#/crops' }];
  },

  // Home dashboard: this module's stat card, re-entry/pre-harvest alerts, recent sprays/harvests and
  // quick-add. Read-only; reuses activeReentry/activePreharvest/summarize rather than recomputing dates.
  async dashboard(ctx) {
    const ops = ctx.store, today = isoDay();
    const plantings = await ops.list(PLANTING);
    const fieldById = Object.fromEntries((await ops.list(LAND)).map(l => [l.id, l.data.name]));
    const products = Object.fromEntries((await ops.list(PRODUCT)).map(p => [p.id, p.data.name]));
    const plantingById = Object.fromEntries(plantings.map(p => [p.id, p]));
    const apps = await ops.list(APPLICATION);
    const harvests = await ops.list(HARVEST);
    const year = new Date().getFullYear();
    const growingThisYear = plantings.filter(p => p.data.status === 'growing' && Number(p.data.year) === year);
    const acres = Math.round(growingThisYear.reduce((s, p) => s + (Number(p.data.acres) || 0), 0) * 10) / 10;
    const prodFor = (plantingId, field, val) => {
      const a = apps.find(x => x.data.plantingId === plantingId && x.data[field] === val);
      return a ? products[a.data.productId] || '' : '';
    };
    const reentries = (await activeReentry(ops, today)).map(d => ({ name: d.name, product: prodFor(d.planting.id, 'reiUntil', d.until), until: d.until, href: `#/crops/p/${encodeURIComponent(d.planting.id)}` }));
    const preharvests = (await activePreharvest(ops, today)).map(d => ({ name: d.name, product: prodFor(d.planting.id, 'phiUntil', d.until), until: d.until, href: `#/crops/p/${encodeURIComponent(d.planting.id)}` }));
    const nameOf = pid => { const p = plantingById[pid]; return p ? (fieldById[p.data.fieldId] || p.data.crop) : ''; };
    const recent = [
      ...apps.map(a => ({ date: a.data.date, ts: a.createdAt, href: `#/crops/p/${encodeURIComponent(a.data.plantingId)}`,
        text: `Sprayed ${nameOf(a.data.plantingId)}${products[a.data.productId] ? ` — ${products[a.data.productId]}` : ''}${a.data.pest ? ` (${a.data.pest})` : ''}` })),
      ...harvests.map(h => ({ date: h.data.date, ts: h.createdAt, href: `#/crops/p/${encodeURIComponent(h.data.plantingId)}`,
        text: `Harvested ${nameOf(h.data.plantingId)} — ${h.data.yieldAmount} ${h.data.unit}` })),
    ];
    const growing = plantings.filter(p => p.data.status === 'growing');
    const addHref = growing.length === 1 ? `#/crops/p/${encodeURIComponent(growing[0].id)}` : growing.length ? '#/crops' : '#/crops/new';
    return {
      glance: { key: 'crops', label: 'Crops this year', value: growingThisYear.length, sub: acres ? `${acres} ac planted` : '', href: '#/crops', zero: growingThisYear.length === 0, emptyText: 'Nothing growing yet — add a planting' },
      reentries, preharvests, recent,
      quickAdd: [{ label: 'Record a spray', href: addHref, need: growing.length ? '' : 'No plantings yet' }],
      hasRecords: plantings.length > 0,
    };
  },

  async render(el, ctx) {
    const [screen, id, sub] = ctx.path;
    if (screen === 'p' && id) return plantingPage(el, ctx, id, sub);
    if (screen === 'new') return plantingForm(el, ctx, null);
    if (screen === 'done') return doneList(el, ctx);
    if (screen === 'catalog') return catalogPage(el, ctx);
    return home(el, ctx);
  },
});

// ---------------------------------------------------------------- crops home

async function home(el, ctx) {
  const ops = ctx.store, ui = ctx.ui;
  const plantings = await ops.list(PLANTING);
  const fieldById = Object.fromEntries((await ops.list(LAND)).map(l => [l.id, l.data.name]));
  const sum = summarize(plantings);
  const due = await activeReentry(ops, isoDay());
  const growing = plantings.filter(p => p.data.status === 'growing')
    .sort((a, b) => (fieldById[a.data.fieldId] || a.data.crop).localeCompare(fieldById[b.data.fieldId] || b.data.crop));

  const rows = growing.map(p => {
    const held = due.some(d => d.planting.id === p.id);
    return {
      href: `#/crops/p/${encodeURIComponent(p.id)}`,
      title: `${title(p, fieldById[p.data.fieldId])}${held ? ' ⏳' : ''}`,
      detail: [p.data.variety, p.data.acres && `${p.data.acres} ac`].filter(Boolean).join(' · '),
    };
  });

  el.innerHTML = `<div><h1>Crops</h1><p class="lead">Your fields on ${ui.esc(ctx.farm.name)}.</p></div>
    ${due.length ? `<div class="note warn" role="status"><b>${due.length} field${due.length > 1 ? 's' : ''} in re-entry — stay out.</b>
      <ul>${due.map(d => `<li>${ui.esc(d.name)} — safe to re-enter ${ui.esc(showDate(d.until))}</li>`).join('')}</ul></div>` : ''}
    <section class="card"><h2>This season</h2>
      <dl class="totals"><div><dt>Fields growing</dt><dd>${sum.fields}</dd></div><div><dt>Acres planted</dt><dd>${Math.round(sum.acres * 10) / 10}</dd></div><div><dt>Harvested</dt><dd>${sum.harvested}</dd></div></dl>
      ${sum.byCrop.length ? `<p class="sub">By crop: ${sum.byCrop.map(([c, a]) => `${ui.esc(c)} ${Math.round(a * 10) / 10} ac`).join(' · ')}</p>` : ''}
    </section>
    <div class="row no-print"><a class="btn btn-primary btn-big" href="#/crops/new">Add a planting</a>
      ${ctx.can('edit') ? '<a class="btn" href="#/crops/catalog">Input catalog</a>' : ''}${growing.length ? ui.printButtonHTML() : ''}</div>
    ${ui.listHTML(rows, 'Nothing growing yet. Add your first planting.')}
    ${sum.harvested + plantings.filter(p => p.data.status === 'failed').length ? `<p class="no-print"><a href="#/crops/done">See harvested and past (${plantings.length - sum.fields})</a></p>` : ''}`;
  ui.wirePrint(el, `${ctx.farm.name} · Crops`);
}

async function doneList(el, ctx) {
  const ui = ctx.ui;
  const fieldById = Object.fromEntries((await ctx.store.list(LAND)).map(l => [l.id, l.data.name]));
  const past = (await ctx.store.list(PLANTING)).filter(p => p.data.status !== 'growing')
    .sort((a, b) => (b.data.harvestedOn || '').localeCompare(a.data.harvestedOn || ''));
  const rows = past.map(p => ({
    href: `#/crops/p/${encodeURIComponent(p.id)}`, title: title(p, fieldById[p.data.fieldId]),
    detail: [label(STATUS, p.data.status), p.data.harvestedOn && showDate(p.data.harvestedOn)].filter(Boolean).join(' · '),
  }));
  el.innerHTML = `<div><p class="no-print"><a href="#/crops">← Crops</a></p><h1>Harvested and past</h1></div>${ui.listHTML(rows, 'None yet.')}`;
}

// ---------------------------------------------------------------- input catalog

async function catalogPage(el, ctx) {
  const ops = ctx.store, ui = ctx.ui;
  if (!ctx.can('edit')) return ctx.navigate('/crops');
  const have = await addedNames(ops);

  const detail = it => it.kind === 'chemical'
    ? [it.maker, it.ai, it.about, it.rei != null && `REI ${it.rei}h*`, it.phi != null && `PHI ${it.phi}d*`].filter(Boolean).join(' · ')
    : [it.about, `by the ${it.unit}`].filter(Boolean).join(' · ');
  const itemLI = it => {
    const added = have.has(it.name.trim().toLowerCase());
    const rup = rupNoteFor(it);
    const search = [it.name, it.ai, it.about].filter(Boolean).join(' ').toLowerCase();
    return `<li data-type="${ui.esc(it.type || '')}" data-search="${ui.esc(search)}"><span><b>${ui.esc(it.name)}</b> <span class="sub">${ui.esc(detail(it))}</span>${rup.length ? `<span class="error" style="font-weight:600">⚠ ${ui.esc(rup[0])}</span>` : ''}</span>
        ${added ? '<span class="chip">In your supplies ✓</span>'
          : `<button type="button" class="btn btn-primary" data-add="${ui.esc(it.name)}">Add</button>`}</li>`;
  };
  const groupHTML = g => `<section class="card catalog-group" data-group="${ui.esc(g.group)}"><h3>${ui.esc(g.group)}</h3>
    <ul class="rows plain">${g.items.map(itemLI).join('')}</ul></section>`;
  // The chemical section gets a search box and type filter; seed/fertilizer are short, shown as-is.
  const toolsHTML = `<div class="catalog-tools no-print">
      <input type="search" id="chemSearch" placeholder="Search name or active ingredient" aria-label="Search chemicals" autocomplete="off">
      <div class="chips" role="group" aria-label="Filter by type">
        <button type="button" class="chip-btn on" data-filter="All" aria-pressed="true">All</button>
        ${CHEMICAL_TYPES.map(t => `<button type="button" class="chip-btn" data-filter="${t}" aria-pressed="false">${t}s</button>`).join('')}
      </div></div>
    <p class="sub" id="chemNone" hidden>No chemicals match — try a different word, or add yours by hand under Supplies.</p>`;
  const sectionHTML = sec => `<h2 class="section">${ui.esc(sec.title)}</h2>${sec.note ? `<p class="sub">${ui.esc(sec.note)}</p>` : ''}${sec.searchable ? toolsHTML : ''}${sec.catalog.map(groupHTML).join('')}`;

  el.innerHTML = `<div><p class="no-print"><a href="#/crops">← Crops</a></p>
      <h1>Input catalog</h1>
      <p class="lead">Tap <b>Add</b> to drop a chemical, seed or fertilizer into your Supplies. A chemical brings its re-entry time (where known), so applications can set a "stay out" reminder for you.</p></div>
    <div class="note warn">*REI and pre-harvest come from the product label and change with the crop; EPA No. and signal word come from your jug. These are a starting point, <b>not a replacement for the label</b> — confirm and edit any time under More ▸ Supplies.</div>
    <div id="catalogBody">${CATALOG_SECTIONS.map(sectionHTML).join('')}</div>
    <p class="sub">Don't see yours? Add it by hand under <a href="#/more">More ▸ Supplies</a>.</p>`;

  // Offline search + type filter over the chemical groups only.
  const chemGroups = [...el.querySelectorAll('.catalog-group')].filter(s => CHEMICAL_TYPES.some(t => s.dataset.group === `${t}s`));
  const searchBox = el.querySelector('#chemSearch');
  const none = el.querySelector('#chemNone');
  let type = 'All';
  const applyFilter = () => {
    const q = (searchBox?.value || '').trim().toLowerCase();
    let anyVisible = false;
    for (const sec of chemGroups) {
      let groupVisible = false;
      sec.querySelectorAll('li[data-search]').forEach(li => {
        const show = (type === 'All' || li.dataset.type === type) && (!q || li.dataset.search.includes(q));
        li.hidden = !show; if (show) groupVisible = true;
      });
      sec.hidden = !groupVisible; if (groupVisible) anyVisible = true;
    }
    if (none) none.hidden = anyVisible;
  };
  searchBox?.addEventListener('input', applyFilter);
  el.querySelectorAll('.chip-btn').forEach(c => c.addEventListener('click', () => {
    type = c.dataset.filter;
    el.querySelectorAll('.chip-btn').forEach(x => { const on = x === c; x.classList.toggle('on', on); x.setAttribute('aria-pressed', String(on)); });
    applyFilter();
  }));

  el.querySelectorAll('[data-add]').forEach(b => b.addEventListener('click', async () => {
    const item = catalogItems().find(it => it.name === b.dataset.add);
    if (!item) return;
    b.disabled = true;
    try {
      await addSupplyFromCatalog(ops, item);
      const chip = document.createElement('span');
      chip.className = 'chip'; chip.textContent = 'In your supplies ✓';
      b.replaceWith(chip);
    } catch { b.disabled = false; b.textContent = 'Try again'; }
  }));
}

// ---------------------------------------------------------------- one planting

async function plantingPage(el, ctx, id, sub) {
  const ops = ctx.store, ui = ctx.ui;
  const planting = await ops.get(PLANTING, id);
  if (!planting) return ctx.navigate('/crops');
  if (sub === 'edit') return plantingForm(el, ctx, planting);

  const field = await ops.get(LAND, planting.data.fieldId);
  const apps = (await ops.list(APPLICATION)).filter(a => a.data.plantingId === id).sort((a, b) => b.data.date.localeCompare(a.data.date));
  const harvests = (await ops.list(HARVEST)).filter(h => h.data.plantingId === id).sort((a, b) => b.data.date.localeCompare(a.data.date));
  const productList = await ops.list(PRODUCT);
  const products = Object.fromEntries(productList.map(p => [p.id, p.data.name]));
  const rupItems = productList.map(p => ({ name: p.data.name, note: rupNoteForName(p.data.name) })).filter(x => x.note.length);
  const due = (await activeReentry(ops, isoDay())).find(d => d.planting.id === id);
  const d = planting.data;
  const info = [field && field.data.name, d.variety, d.acres && `${d.acres} ac`, d.planted && `planted ${showDate(d.planted)}`,
    d.status !== 'growing' && label(STATUS, d.status) + (d.harvestedOn ? ` ${showDate(d.harvestedOn)}` : '')].filter(Boolean);

  el.innerHTML = `<div><p class="no-print"><a href="#/crops">← Crops</a></p>
      <h1>${ui.esc(d.crop)} <span class="sub">(${ui.esc(String(d.year))})</span></h1>
      <p class="lead">${ui.esc(info.join('  ·  '))}</p></div>
    ${due ? `<div class="note warn"><b>In re-entry.</b> Stay out of this field until ${ui.esc(showDate(due.until))}.</div>` : ''}
    <div class="row no-print">
      ${ctx.can('edit') ? `<a class="btn" href="#/crops/p/${encodeURIComponent(id)}/edit">Edit</a>` : ''}
      ${ctx.can('money') ? '<button type="button" class="btn" id="sellBtn">Record a sale</button>' : ''}
    </div>
    <div id="saleBox"></div>
    <section class="card"><h2>Applications</h2>
      <p class="sub">Pesticide records must be kept 3 years (SD ARSD 12:56:07:01). Download a backup (More ▸ Backup) to keep them safe.</p>
      ${apps.length ? `<ul class="rows plain">${apps.map(a => {
        const parts = [
          showDate(a.data.date), a.data.epa && `EPA ${a.data.epa}`, a.data.pest && `pest: ${a.data.pest}`,
          a.data.amount && `${a.data.amount} used`, a.data.acres && `${a.data.acres} ac`,
          Number.isFinite(a.data.ratePerAcre) && a.data.ratePerAcre > 0 && `${a.data.ratePerAcre}/ac`,
          a.data.applicatorName && `by ${a.data.applicatorName}`,
          [a.data.weatherTemp, a.data.weatherWind, a.data.weatherConditions].filter(Boolean).length && `weather: ${[a.data.weatherTemp && `${a.data.weatherTemp}°F`, a.data.weatherWind, a.data.weatherConditions].filter(Boolean).join(', ')}`,
          a.data.note, a.data.phiUntil && `harvest after ${showDate(a.data.phiUntil)}`,
        ].filter(Boolean);
        return `<li><span><b>${ui.esc(products[a.data.productId] || 'Product')}</b> <span class="sub">${ui.esc(parts.join(' · '))}</span></span>
        ${ctx.can('edit') ? `<button type="button" class="btn btn-danger" data-del-app="${ui.esc(a.id)}">Delete</button>` : ''}</li>`;
      }).join('')}</ul>` : '<p class="sub">No applications yet.</p>'}
      ${rupItems.length ? `<div class="note warn" role="note"><b>Restricted-use pesticides in your supplies:</b><ul>${rupItems.map(i => `<li><b>${ui.esc(i.name)}</b> — ${ui.esc(i.note[0])}</li>`).join('')}</ul></div>` : ''}
      ${ctx.can('edit') ? `<form id="appForm" novalidate><h3>Record an application</h3>${ui.fieldsHTML(applicationFields, { date: isoDay(), applicatorName: ctx.farm.ownerName || '' }, { refs: await refOptions(ops, applicationFields) })}
        <p class="hint">Takes the amount out of Supplies, sets re-entry and pre-harvest reminders from a chemical's label, and pulls the product's EPA number onto the record.</p>
        <div class="row"><button type="submit" class="btn btn-primary">Save application</button></div></form>` : ''}
    </section>
    <section class="card"><h2>Harvest</h2>
      ${harvests.length ? `<ul class="rows plain">${harvests.map(h => `<li><span><b>${ui.esc(h.data.yieldAmount)} ${ui.esc(h.data.unit)}</b>
        <span class="sub">${ui.esc(showDate(h.data.date))}${h.data.moisture ? ` · ${h.data.moisture}% moisture` : ''}${d.acres ? ` · ${Math.round((h.data.yieldAmount / d.acres) * 10) / 10}/ac` : ''}</span></span>
        ${ctx.can('edit') ? `<button type="button" class="btn btn-danger" data-del-harvest="${ui.esc(h.id)}">Delete</button>` : ''}</li>`).join('')}</ul>` : '<p class="sub">Not harvested yet.</p>'}
      ${ctx.can('edit') ? `<form id="harvestForm" novalidate><h3>Record harvest</h3>${ui.fieldsHTML(harvestFields, { date: isoDay() })}<div class="row"><button type="submit" class="btn btn-primary">Save harvest</button></div></form>` : ''}
    </section>
    <div id="notes"></div>
    ${ctx.can('edit') ? `<section class="card"><h2>Remove this planting</h2><div class="row">
      ${d.status === 'growing' ? '<button type="button" class="btn" id="failBtn">Mark failed / abandoned</button>' : ''}
      <button type="button" class="btn btn-danger" id="delPlanting">Delete record</button></div></section>` : ''}`;

  // applications
  const af = el.querySelector('#appForm');
  if (af) {
    ui.liveFields(af, applicationFields);
    af.addEventListener('submit', async e => {
      e.preventDefault();
      try { await saveApplication(ops, planting, ui.readFields(af, applicationFields)); plantingPage(el, ctx, id); }
      catch (err) { ui.showErrors(af, err.fields || {}); }
    });
  }
  el.querySelectorAll('[data-del-app]').forEach(b => b.addEventListener('click', () => ui.confirmClick(b, 'Tap again to delete', async () => { await removeApplication(ops, b.dataset.delApp); plantingPage(el, ctx, id); })));

  // harvest
  const hf = el.querySelector('#harvestForm');
  hf?.addEventListener('submit', async e => {
    e.preventDefault();
    try { await saveHarvest(ops, planting, ui.readFields(hf, harvestFields)); plantingPage(el, ctx, id); }
    catch (err) { ui.showErrors(hf, err.fields || {}); }
  });
  el.querySelectorAll('[data-del-harvest]').forEach(b => b.addEventListener('click', () => ui.confirmClick(b, 'Tap again to delete', async () => {
    await ops.remove(HARVEST, b.dataset.delHarvest);
    const still = (await ops.list(HARVEST)).some(h => h.data.plantingId === id);
    if (!still && planting.data.status === 'harvested') await ops.put(PLANTING, { ...planting.data, status: 'growing', harvestedOn: '' }, { id });
    plantingPage(el, ctx, id);
  })));

  // notes, sale, remove
  await ui.notesPanel(el.querySelector('#notes'), ops, { type: PLANTING, id });
  el.querySelector('#sellBtn')?.addEventListener('click', () => saleForm(el.querySelector('#saleBox'), ctx, planting));
  el.querySelector('#failBtn')?.addEventListener('click', e => ui.confirmClick(e.currentTarget, 'Tap again to confirm', async () => {
    await ops.put(PLANTING, { ...d, status: 'failed', harvestedOn: isoDay() }, { id }); plantingPage(el, ctx, id);
  }));
  el.querySelector('#delPlanting')?.addEventListener('click', e => ui.confirmClick(e.currentTarget, 'Tap again to delete', async () => { await ctx.snapshot?.('Before deleting a planting'); await ops.remove(PLANTING, id); ctx.navigate('/crops'); }));
}

function saleForm(box, ctx, planting) {
  const ui = ctx.ui;
  refOptions(ctx.store, saleFields).then(refs => {
    box.innerHTML = `<section class="card"><h2>Record a sale</h2>
      <form id="saleForm" novalidate>${ui.fieldsHTML(saleFields, { date: isoDay() }, { refs })}
      <p class="hint">Adds the money to your shared records, tagged to this crop.</p>
      <div class="row"><button type="submit" class="btn btn-primary">Save sale</button></div></form></section>`;
    const form = box.querySelector('#saleForm');
    form.addEventListener('submit', async e => {
      e.preventDefault();
      try { await recordSale(ctx.store, planting, ui.readFields(form, saleFields)); ctx.navigate('/crops'); }
      catch (err) { ui.showErrors(form, err.fields || {}); }
    });
    box.querySelector('input,select')?.focus();
  });
}

// ---------------------------------------------------------------- add / edit

async function plantingForm(el, ctx, planting) {
  const ops = ctx.store, ui = ctx.ui;
  const data = planting ? planting.data : { year: new Date().getFullYear(), status: 'growing' };
  el.innerHTML = `<div><p class="no-print"><a href="#/crops${planting ? `/p/${encodeURIComponent(planting.id)}` : ''}">← Back</a></p>
      <h1>${planting ? `Edit ${ui.esc(planting.data.crop)}` : 'Add a planting'}</h1></div>
    <section class="card"><form id="plantingForm" novalidate>${ui.fieldsHTML(plantingFields, data, { refs: await refOptions(ops, plantingFields) })}
      <div class="row"><button type="submit" class="btn btn-primary btn-big">${planting ? 'Save changes' : 'Add planting'}</button></div></form></section>`;
  const form = el.querySelector('#plantingForm');
  form.addEventListener('submit', async e => {
    e.preventDefault();
    try { const saved = await savePlanting(ops, ui.readFields(form, plantingFields), planting?.id); ctx.navigate(`/crops/p/${encodeURIComponent(saved.id)}`); }
    catch (err) { ui.showErrors(form, err.fields || {}); }
  });
}
