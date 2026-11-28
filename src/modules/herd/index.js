// Herd management (Ranch-working branch). Screens for cattle: a head-count home, an animal page with
// weights, treatments (which pull from Supplies and set withdrawal reminders) and notes, and a sale
// that writes into the shared money ledger. Pure logic lives in herd.js; this file is the screens.
// See src/core/modules.js for what ctx gives a module.
import { registerModule } from '../../core/modules.js';
import { isoDay } from '../../core/dates.js';
import { PRODUCT, LAND, CONTACT } from '../../core/entities.js';
import {
  ANIMAL, WEIGHT, TREATMENT, SEX, STATUS,
  animalFields, weightFields, treatmentFields, saleFields,
  saveAnimal, saveWeight, saveTreatment, removeTreatment, recordSale,
  activeWithdrawals, summarize, showDate,
} from './herd.js';
import { CATALOG_SECTIONS, catalogItems, addedNames, addSupplyFromCatalog } from './catalog.js';

const label = (list, val) => list.find(([v]) => v === val)?.[1] || val || '';
const latestBy = (records, key) => {
  const by = {};
  for (const r of records) { const k = r.data[key]; if (!by[k] || r.data.date > by[k].data.date) by[k] = r; }
  return by;
};

/** Options for the "ref" fields in a field list: this operation's records of each referenced type. */
async function refOptions(ops, fields) {
  const refs = {};
  for (const f of fields.filter(x => x.type === 'ref')) {
    refs[f.refType] = (await ops.list(f.refType)).map(r => ({ id: r.id, label: r.data.name || r.data.tag || '—' }));
  }
  return refs;
}

export default registerModule({
  id: 'herd',
  title: 'Herd',
  enterprise: 'livestock',
  summary: 'Cattle, weights, treatments with withdrawal dates, and sales into your money records.',
  route: 'herd',

  // Home screen "Today": animals you can't ship yet because a medicine is still clearing.
  async today(ctx) {
    const due = await activeWithdrawals(ctx.store, isoDay());
    if (!due.length) return [];
    return [{
      text: `${due.length} head still in withdrawal — do not ship (first clears ${showDate(due[0].until)})`,
      href: '#/herd',
    }];
  },

  async render(el, ctx) {
    const [screen, id, sub] = ctx.path;
    if (screen === 'a' && id) return animalPage(el, ctx, id, sub);
    if (screen === 'new') return animalForm(el, ctx, null);
    if (screen === 'sold') return soldList(el, ctx);
    if (screen === 'catalog') return catalogPage(el, ctx);
    return home(el, ctx);
  },
});

// ---------------------------------------------------------------- herd home

async function home(el, ctx) {
  const ops = ctx.store, ui = ctx.ui;
  const animals = await ops.list(ANIMAL);
  const land = await ops.list(LAND);
  const landById = Object.fromEntries(land.map(l => [l.id, l.data.name]));
  const weights = latestBy(await ops.list(WEIGHT), 'animalId');
  const sum = summarize(animals, landById);
  const due = await activeWithdrawals(ops, isoDay());
  const current = animals.filter(a => a.data.status === 'current')
    .sort((a, b) => a.data.tag.localeCompare(b.data.tag, undefined, { numeric: true }));

  const rows = current.map(a => {
    const w = weights[a.id];
    const bits = [label(SEX, a.data.sex), a.data.breed, w && `${w.data.lb} lb`].filter(Boolean).join(' · ');
    const held = due.some(d => d.animal.id === a.id);
    return { href: `#/herd/a/${encodeURIComponent(a.id)}`, title: `${a.data.tag}${a.data.name ? ` · ${a.data.name}` : ''}${held ? ' ⏳' : ''}`, detail: bits };
  });

  el.innerHTML = `<div><h1>Herd</h1><p class="lead">Your cattle on ${ctx.ui.esc(ctx.farm.name)}.</p></div>
    ${due.length ? `<div class="note warn" role="status"><b>${due.length} head in withdrawal — do not ship.</b>
      <ul>${due.map(d => `<li>${ctx.ui.esc(d.animal.data.tag)}${d.animal.data.name ? ` (${ctx.ui.esc(d.animal.data.name)})` : ''} — clears ${ctx.ui.esc(showDate(d.until))}</li>`).join('')}</ul></div>` : ''}
    <section class="card"><h2>Head count</h2>
      <dl class="totals"><div><dt>On the ranch</dt><dd>${sum.head}</dd></div><div><dt>Sold</dt><dd>${sum.sold}</dd></div><div><dt>Died/butchered</dt><dd>${sum.died}</dd></div></dl>
      ${sum.byGroup.length ? `<p class="sub">By group: ${sum.byGroup.map(([g, n]) => `${ctx.ui.esc(g)} ${n}`).join(' · ')}</p>` : ''}
    </section>
    <div class="row no-print"><a class="btn btn-primary btn-big" href="#/herd/new">Add an animal</a>
      ${ctx.can('edit') ? '<a class="btn" href="#/herd/catalog">Supply catalog</a>' : ''}${current.length ? ui.printButtonHTML() : ''}</div>
    ${ui.listHTML(rows, 'No cattle on the ranch yet. Add your first head.')}
    ${sum.sold + sum.died ? `<p class="no-print"><a href="#/herd/sold">See sold and died (${sum.sold + sum.died})</a></p>` : ''}`;
  ui.wirePrint(el, `${ctx.farm.name} · Herd`);
}

// ---------------------------------------------------------------- vaccine catalog

async function catalogPage(el, ctx) {
  const ops = ctx.store, ui = ctx.ui;
  if (!ctx.can('edit')) return ctx.navigate('/herd');
  const have = await addedNames(ops);

  const withdrawal = it => (it.meat != null ? `meat withdrawal ${it.meat} day${it.meat === 1 ? '' : 's'}*${it.milk != null ? `, milk ${it.milk}*` : ''}` : 'withdrawal: check label*');
  const groupHTML = g => `<section class="card"><h3>${ui.esc(g.group)}</h3>
    <ul class="rows plain">${g.items.map(it => {
      const added = have.has(it.name.trim().toLowerCase());
      return `<li><span><b>${ui.esc(it.name)}</b> <span class="sub">${ui.esc(it.maker)} · ${ui.esc(it.about)} · ${ui.esc(withdrawal(it))}</span></span>
        ${added ? '<span class="chip">In your supplies ✓</span>'
          : `<button type="button" class="btn btn-primary" data-add="${ui.esc(it.name)}">Add</button>`}</li>`;
    }).join('')}</ul></section>`;
  const sectionHTML = sec => `<h2 class="section">${ui.esc(sec.title)}</h2>${sec.note ? `<p class="sub">${ui.esc(sec.note)}</p>` : ''}${sec.catalog.map(groupHTML).join('')}`;

  el.innerHTML = `<div><p class="no-print"><a href="#/herd">← Herd</a></p>
      <h1>Supply catalog</h1>
      <p class="lead">Tap <b>Add</b> to drop a vaccine, dewormer or medicine into your Supplies. Then treatments can use it and set withdrawal reminders for you.</p></div>
    <div class="note warn">*The withdrawal days are a typical starting value, <b>not a replacement for the label</b>. Always confirm the dose and withdrawal on the product you actually use — change it any time under More ▸ Supplies.</div>
    <div id="catalogBody">${CATALOG_SECTIONS.map(sectionHTML).join('')}</div>
    <p class="sub">Don't see yours? Add it by hand under <a href="#/more">More ▸ Supplies</a>.</p>`;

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

async function soldList(el, ctx) {
  const ui = ctx.ui;
  const animals = (await ctx.store.list(ANIMAL)).filter(a => a.data.status !== 'current')
    .sort((a, b) => (b.data.soldOn || '').localeCompare(a.data.soldOn || ''));
  const rows = animals.map(a => ({
    href: `#/herd/a/${encodeURIComponent(a.id)}`, title: `${a.data.tag}${a.data.name ? ` · ${a.data.name}` : ''}`,
    detail: [label(STATUS, a.data.status), a.data.soldOn && showDate(a.data.soldOn)].filter(Boolean).join(' · '),
  }));
  el.innerHTML = `<div><p class="no-print"><a href="#/herd">← Herd</a></p><h1>Sold and died</h1></div>
    ${ui.listHTML(rows, 'None yet.')}`;
}

// ---------------------------------------------------------------- one animal

async function animalPage(el, ctx, id, sub) {
  const ops = ctx.store, ui = ctx.ui;
  const animal = await ops.get(ANIMAL, id);
  if (!animal) return ctx.navigate('/herd');
  if (sub === 'edit') return animalForm(el, ctx, animal);

  const land = await ops.get(LAND, animal.data.groupId);
  const weights = (await ops.list(WEIGHT)).filter(w => w.data.animalId === id).sort((a, b) => b.data.date.localeCompare(a.data.date));
  const treatments = (await ops.list(TREATMENT)).filter(t => t.data.animalId === id).sort((a, b) => b.data.date.localeCompare(a.data.date));
  const products = Object.fromEntries((await ops.list(PRODUCT)).map(p => [p.id, p.data.name]));
  const due = (await activeWithdrawals(ops, isoDay())).find(d => d.animal.id === id);
  const d = animal.data;
  const info = [
    [label(SEX, d.sex), d.breed].filter(Boolean).join(' · '),
    d.born && `Born ${showDate(d.born)}`, land && `Group: ${land.data.name}`,
    d.status !== 'current' && label(STATUS, d.status) + (d.soldOn ? ` ${showDate(d.soldOn)}` : ''),
  ].filter(Boolean);

  el.innerHTML = `<div><p class="no-print"><a href="#/herd">← Herd</a></p>
      <h1>${ui.esc(d.tag)}${d.name ? ` · ${ui.esc(d.name)}` : ''}</h1>
      <p class="lead">${ui.esc(info.join('  ·  '))}</p></div>
    ${due ? `<div class="note warn"><b>In withdrawal.</b> Do not ship before ${ui.esc(showDate(due.until))}.</div>` : ''}
    <div class="row no-print">
      ${ctx.can('edit') ? `<a class="btn" href="#/herd/a/${encodeURIComponent(id)}/edit">Edit</a>` : ''}
      ${ctx.can('money') && d.status === 'current' ? '<button type="button" class="btn" id="sellBtn">Record a sale</button>' : ''}
    </div>
    <div id="saleBox"></div>
    <section class="card"><h2>Weights</h2>
      ${weights.length ? `<p class="sub">Latest: <b>${weights[0].data.lb} lb</b> on ${ui.esc(showDate(weights[0].data.date))}</p>
        <ul class="rows plain">${weights.map(w => `<li><span><b>${w.data.lb} lb</b> <span class="sub">${ui.esc(showDate(w.data.date))}</span></span>
          ${ctx.can('edit') ? `<button type="button" class="btn btn-danger" data-del-weight="${ui.esc(w.id)}">Delete</button>` : ''}</li>`).join('')}</ul>` : '<p class="sub">No weights yet.</p>'}
      ${ctx.can('edit') ? `<form id="weightForm" novalidate><h3>Add a weight</h3>${ui.fieldsHTML(weightFields, { date: isoDay() })}<div class="row"><button type="submit" class="btn btn-primary">Save weight</button></div></form>` : ''}
    </section>
    <section class="card"><h2>Treatments</h2>
      ${treatments.length ? `<ul class="rows plain">${treatments.map(t => `<li><span><b>${ui.esc(products[t.data.productId] || 'Medicine')}</b>
        <span class="sub">${ui.esc(showDate(t.data.date))}${t.data.amount ? ` · ${t.data.amount}` : ''}${t.data.reason ? ` · ${ui.esc(t.data.reason)}` : ''}${t.data.meatUntil ? ` · clears ${ui.esc(showDate(t.data.meatUntil))}` : ''}</span></span>
        ${ctx.can('edit') ? `<button type="button" class="btn btn-danger" data-del-treat="${ui.esc(t.id)}">Delete</button>` : ''}</li>`).join('')}</ul>` : '<p class="sub">No treatments yet.</p>'}
      ${ctx.can('edit') ? `<form id="treatForm" novalidate><h3>Record a treatment</h3>${ui.fieldsHTML(treatmentFields, { date: isoDay() }, { refs: await refOptions(ops, treatmentFields) })}
        <p class="hint">Picks a medicine from Supplies, takes the amount out of stock, and sets a reminder for its withdrawal date.</p>
        <div class="row"><button type="submit" class="btn btn-primary">Save treatment</button></div></form>` : ''}
    </section>
    <div id="notes"></div>
    ${ctx.can('edit') ? `<section class="card"><h2>Remove this animal</h2><div class="row">
      ${d.status === 'current' ? '<button type="button" class="btn" id="diedBtn">Mark died / butchered</button>' : ''}
      <button type="button" class="btn btn-danger" id="delAnimal">Delete record</button></div></section>` : ''}`;

  // weights
  el.querySelector('#weightForm')?.addEventListener('submit', async e => {
    e.preventDefault();
    try { await saveWeight(ops, id, ui.readFields(e.target, weightFields)); animalPage(el, ctx, id); }
    catch (err) { ui.showErrors(e.target, err.fields || {}); }
  });
  el.querySelectorAll('[data-del-weight]').forEach(b => b.addEventListener('click', () => ui.confirmClick(b, 'Tap again to delete', async () => { await ops.remove(WEIGHT, b.dataset.delWeight); animalPage(el, ctx, id); })));

  // treatments
  const tf = el.querySelector('#treatForm');
  if (tf) {
    ui.liveFields(tf, treatmentFields);
    tf.addEventListener('submit', async e => {
      e.preventDefault();
      try { await saveTreatment(ops, animal, ui.readFields(tf, treatmentFields)); animalPage(el, ctx, id); }
      catch (err) { ui.showErrors(tf, err.fields || {}); }
    });
  }
  el.querySelectorAll('[data-del-treat]').forEach(b => b.addEventListener('click', () => ui.confirmClick(b, 'Tap again to delete', async () => { await removeTreatment(ops, b.dataset.delTreat); animalPage(el, ctx, id); })));

  // notes and photos (shared panel)
  await ui.notesPanel(el.querySelector('#notes'), ops, { type: ANIMAL, id });

  // sale
  el.querySelector('#sellBtn')?.addEventListener('click', () => saleForm(el.querySelector('#saleBox'), ctx, animal, id));
  // mark died / delete
  el.querySelector('#diedBtn')?.addEventListener('click', e => ui.confirmClick(e.currentTarget, 'Tap again to confirm', async () => {
    await ops.put(ANIMAL, { ...d, status: 'died', soldOn: isoDay() }, { id }); animalPage(el, ctx, id);
  }));
  el.querySelector('#delAnimal')?.addEventListener('click', e => ui.confirmClick(e.currentTarget, 'Tap again to delete', async () => {
    await ops.remove(ANIMAL, id); ctx.navigate('/herd');
  }));
}

function saleForm(box, ctx, animal, id) {
  const ui = ctx.ui;
  refOptions(ctx.store, saleFields).then(refs => {
    box.innerHTML = `<section class="card"><h2>Record a sale</h2>
      <form id="saleForm" novalidate>${ui.fieldsHTML(saleFields, { date: isoDay() }, { refs })}
      <p class="hint">Adds the money to your shared records as "Cattle sales" and marks this animal sold.</p>
      <div class="row"><button type="submit" class="btn btn-primary">Save sale</button></div></form></section>`;
    const form = box.querySelector('#saleForm');
    form.addEventListener('submit', async e => {
      e.preventDefault();
      try { await recordSale(ctx.store, animal, ui.readFields(form, saleFields)); ctx.navigate('/herd'); }
      catch (err) { ui.showErrors(form, err.fields || {}); }
    });
    box.querySelector('input,select')?.focus();
  });
}

// ---------------------------------------------------------------- add / edit

async function animalForm(el, ctx, animal) {
  const ops = ctx.store, ui = ctx.ui;
  const data = animal ? animal.data : { status: 'current' };
  el.innerHTML = `<div><p class="no-print"><a href="#/herd${animal ? `/a/${encodeURIComponent(animal.id)}` : ''}">← Back</a></p>
      <h1>${animal ? `Edit ${ui.esc(animal.data.tag)}` : 'Add an animal'}</h1></div>
    <section class="card"><form id="animalForm" novalidate>${ui.fieldsHTML(animalFields, data, { refs: await refOptions(ops, animalFields) })}
      <div class="row"><button type="submit" class="btn btn-primary btn-big">${animal ? 'Save changes' : 'Add animal'}</button></div></form></section>`;
  const form = el.querySelector('#animalForm');
  form.addEventListener('submit', async e => {
    e.preventDefault();
    try { const saved = await saveAnimal(ops, ui.readFields(form, animalFields), animal?.id); ctx.navigate(`/herd/a/${encodeURIComponent(saved.id)}`); }
    catch (err) { ui.showErrors(form, err.fields || {}); }
  });
}
