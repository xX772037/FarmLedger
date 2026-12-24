// Herd management (Ranch-working branch). Screens for cattle: a head-count home, an animal page with
// weights, treatments (which pull from Supplies and set withdrawal reminders) and notes, and a sale
// that writes into the shared money ledger. Pure logic lives in herd.js; this file is the screens.
// See src/core/modules.js for what ctx gives a module.
import { registerModule } from '../../core/modules.js';
import { isoDay } from '../../core/dates.js';
import { PRODUCT, LAND, CONTACT } from '../../core/entities.js';
import {
  ANIMAL, WEIGHT, TREATMENT, SEX, STATUS, ROUTE, TREATMENT_KINDS,
  animalFields, weightFields, treatmentFields, saleFields,
  saveAnimal, saveWeight, saveTreatment, removeTreatment, recordSale,
  activeWithdrawals, summarize, showDate,
} from './herd.js';
import { CATALOG_SECTIONS, catalogItems, addedNames, addSupplyFromCatalog, flagsFor, flagsForName } from './catalog.js';
import {
  SYMPTOMS, AGE_CLASSES, rankConditions, redFlagsFor, conditionById, doseText,
  triage, normalVitals, dehydrationScale, DISCLAIMER,
} from './health.js';

const label = (list, val) => list.find(([v]) => v === val)?.[1] || val || '';
const latestBy = (records, key) => {
  const by = {};
  for (const r of records) {
    const k = r.data[key], cur = by[k];
    // Most recent by date; for two on the same day, the one entered later (higher createdAt) wins.
    if (!cur || r.data.date > cur.data.date || (r.data.date === cur.data.date && r.createdAt > cur.createdAt)) by[k] = r;
  }
  return by;
};

/** Options for the "ref" fields in a field list: this operation's records of each referenced type. */
async function refOptions(ops, fields) {
  const refs = {};
  for (const f of fields.filter(x => x.type === 'ref')) {
    const rows = (await ops.list(f.refType)).filter(f.refFilter || (() => true));
    refs[f.refType] = rows.map(r => ({ id: r.id, label: r.data.name || r.data.tag || '—' }));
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

  // Home dashboard: this module's stat card, withdrawal alerts, recent treatments/weights and quick-add.
  // Read-only over stored records; it reuses activeWithdrawals/summarize rather than recomputing dates.
  async dashboard(ctx) {
    const ops = ctx.store, today = isoDay();
    const animals = await ops.list(ANIMAL);
    const landById = Object.fromEntries((await ops.list(LAND)).map(l => [l.id, l.data.name]));
    const products = Object.fromEntries((await ops.list(PRODUCT)).map(p => [p.id, p.data.name]));
    const animalById = Object.fromEntries(animals.map(a => [a.id, a]));
    const treatments = await ops.list(TREATMENT);
    const weights = await ops.list(WEIGHT);
    const sum = summarize(animals, landById);
    const due = await activeWithdrawals(ops, today);
    const withdrawals = due.map(d => {
      const t = treatments.find(x => x.data.animalId === d.animal.id && x.data.meatUntil === d.until);
      return {
        tag: `${d.animal.data.tag}${d.animal.data.name ? ` (${d.animal.data.name})` : ''}`,
        product: t ? products[t.data.productId] || '' : '', until: d.until,
        href: `#/herd/a/${encodeURIComponent(d.animal.id)}`,
      };
    });
    const tagOf = id => animalById[id]?.data.tag || '';
    const recent = [
      ...treatments.map(t => ({ date: t.data.date, ts: t.createdAt, href: `#/herd/a/${encodeURIComponent(t.data.animalId)}`,
        text: `Treated ${tagOf(t.data.animalId)}${products[t.data.productId] ? ` — ${products[t.data.productId]}` : ''}${t.data.reason ? ` (${t.data.reason})` : ''}` })),
      ...weights.map(w => ({ date: w.data.date, ts: w.createdAt, href: `#/herd/a/${encodeURIComponent(w.data.animalId)}`,
        text: `Weighed ${tagOf(w.data.animalId)} — ${w.data.lb} lb` })),
    ];
    const current = animals.filter(a => a.data.status === 'current');
    const addHref = current.length === 1 ? `#/herd/a/${encodeURIComponent(current[0].id)}` : current.length ? '#/herd' : '#/herd/new';
    return {
      glance: { key: 'head', label: 'Head count', value: sum.head, sub: sum.byGroup.length ? `${sum.byGroup.length} group${sum.byGroup.length === 1 ? '' : 's'}` : '', href: '#/herd', zero: sum.head === 0, emptyText: 'No livestock yet — add your first head' },
      withdrawals, recent,
      quickAdd: [{ label: 'Record a treatment', href: addHref, need: current.length ? '' : 'No animals yet' }],
      hasRecords: animals.length > 0,
    };
  },

  async render(el, ctx) {
    const [screen, id, sub] = ctx.path;
    if (screen === 'a' && id) return animalPage(el, ctx, id, sub);
    if (screen === 'new') return animalForm(el, ctx, null);
    if (screen === 'sold') return soldList(el, ctx);
    if (screen === 'catalog') return catalogPage(el, ctx);
    if (screen === 'health') {
      if (id === 'c' && sub) return conditionDetail(el, ctx, sub);
      if (id === 'log' && sub) return logTreatment(el, ctx, sub);
      if (id === 'ref') return referenceView(el, ctx);
      if (id === 'triage') return triageView(el, ctx);
      return symptomChecker(el, ctx);
    }
    return home(el, ctx);
  },
});

// ---------------------------------------------------------------- herd health (symptom checker)
// Decision support only. Every screen here carries a "consult a veterinarian" warning; nothing is
// ever presented as a diagnosis, and no dose is shown beyond what the data file states.

const vetWarn = ui => `<div class="note warn" role="note"><b>⚕ Consult a veterinarian.</b> This is guidance only — not a diagnosis or a prescription. Always confirm the dose, route and meat/milk withdrawal on the product label and with your vet.</div>`;
// short vet line for the treatment form and herd home (audit Fix 5)
const vetLine = '<p class="note">⚕ Consult a veterinarian before treating — this app does not diagnose or prescribe.</p>';
// SD Animal Industry Board reportable-disease pointer (audit Fix 4). Verify against the Board's current list.
const AIB_LIST = 'https://aib.sd.gov/Reportable%20Disease%20List%20-%20Updated%2011.7.2022.pdf';
const REPORTABLE = { anaplasmosis: 'immediately' }; // the full condition in this guide on the immediate-report list
const reportablePointer = `<div class="note"><b>Reportable diseases:</b> some cattle diseases must be reported to the <a href="${AIB_LIST}" target="_blank" rel="noopener noreferrer">SD Animal Industry Board</a> — some immediately (e.g. anthrax, brucellosis, TB, anaplasmosis, rabies). If you suspect one, report it.</div>`;
// restricted-drug warnings for the supplies in this operation that match a flagged catalog item
function restrictedNote(ui, products) {
  const items = products.map(p => ({ name: p.data.name, flags: flagsForName(p.data.name) })).filter(x => x.flags.length);
  if (!items.length) return '';
  return `<div class="note warn" role="note"><b>Restricted drugs in your supplies:</b><ul>${items.map(i => `<li><b>${ui.esc(i.name)}</b> — ${i.flags.map(f => ui.esc(f)).join(' ')}</li>`).join('')}</ul></div>`;
}
// trim text to at most n chars, preferring a word boundary (for the 80-char treatment reason)
const fit = (s, n) => { if (s.length <= n) return s; const cut = s.slice(0, n); const sp = cut.lastIndexOf(' '); return (sp > 20 ? cut.slice(0, sp) : cut).trim(); };
let observedSymptoms = []; // the checker's last selection, so Log treatment can pre-fill "symptoms observed"

async function symptomChecker(el, ctx) {
  const ui = ctx.ui;
  const sx = HEALTH_STATE(ctx);
  const ranked = rankConditions(sx.symptoms);
  const flags = redFlagsFor(ranked);
  observedSymptoms = sx.symptoms.map(k => SYMPTOMS.find(s => s.key === k)?.label).filter(Boolean);
  const tempRange = String(normalVitals.adult_cattle_at_rest?.rectal_temperature_f || '').split(';')[0];

  el.innerHTML = `<div><p class="no-print"><a href="#/herd">← Herd</a></p><h1>Herd health</h1>
      <p class="lead">Pick the signs you see to get a <b>ranked list of possible conditions</b> — never a single diagnosis.</p></div>
    ${vetWarn(ui)}
    ${reportablePointer}
    <section class="card"><h2>What are you seeing?</h2>
      <fieldset><legend>Signs (pick any that apply)</legend>
        ${SYMPTOMS.map(s => `<label class="check"><input type="checkbox" name="sx" value="${ui.esc(s.key)}"${sx.symptoms.includes(s.key) ? ' checked' : ''}> ${ui.esc(s.label)}</label>`).join('')}
      </fieldset>
      <div class="grid2">
        <label class="field"><span>Age class</span><select name="age">${['', ...AGE_CLASSES.map(a => a[0])].map(v => `<option value="${v}"${v === sx.age ? ' selected' : ''}>${v ? AGE_CLASSES.find(a => a[0] === v)[1] : '—'}</option>`).join('')}</select></label>
        <label class="field"><span>Rectal temp (°F)</span><input type="number" name="temp" step="0.1" inputmode="decimal" value="${ui.esc(sx.temp)}"><small class="hint">Normal resting adult ${ui.esc(tempRange)}. Over 103°F at rest = fever; take it before 10 a.m.</small></label>
        <label class="field"><span>Days since calving <small>(if any)</small></span><input type="number" name="calving" inputmode="numeric" value="${ui.esc(sx.calving)}"></label>
        <label class="field"><span>Days since arrival <small>(if any)</small></span><input type="number" name="arrival" inputmode="numeric" value="${ui.esc(sx.arrival)}"></label>
      </div>
    </section>
    <div id="result">${resultHTML(ui, ranked, flags, sx)}</div>
    <section class="card"><h2>References</h2><div class="row">
      <a class="btn" href="#/herd/health/triage">Symptom-cluster triage</a>
      <a class="btn" href="#/herd/health/ref">Normal vitals & dehydration</a></div></section>
    <details class="card"><summary><b>About this guidance</b> (read in full)</summary><p class="sub" style="white-space:pre-wrap">${ui.esc(DISCLAIMER)}</p></details>`;

  const rerun = () => {
    sx.symptoms = [...el.querySelectorAll('input[name="sx"]:checked')].map(i => i.value);
    sx.age = el.querySelector('select[name="age"]').value;
    for (const k of ['temp', 'calving', 'arrival']) sx[k] = el.querySelector(`input[name="${k}"]`).value;
    observedSymptoms = sx.symptoms.map(k => SYMPTOMS.find(s => s.key === k)?.label).filter(Boolean);
    const r = rankConditions(sx.symptoms);
    el.querySelector('#result').innerHTML = resultHTML(ui, r, redFlagsFor(r), sx);
  };
  el.querySelectorAll('input[name="sx"], select[name="age"], input[name="temp"], input[name="calving"], input[name="arrival"]')
    .forEach(i => i.addEventListener('change', rerun));
}

// per-session checker state, so navigating away and back keeps the picks
let _health = null;
const HEALTH_STATE = () => (_health ||= { symptoms: [], age: '', temp: '', calving: '', arrival: '' });

function resultHTML(ui, ranked, flags, sx) {
  if (!sx.symptoms.length) return '<p class="sub">Tick one or more signs above to see possible conditions.</p>';
  const flagBox = flags.length
    ? `<div class="note warn" role="alert"><b>🚩 Red flags — call a vet now if you see these:</b><ul>${flags.flatMap(f => f.flags.map(fl => `<li>${ui.esc(fl)} <span class="sub">(${ui.esc(f.name)})</span></li>`)).join('')}</ul></div>`
    : '';
  const list = ranked.length
    ? `<ul class="rows">${ranked.map(r => `<li><a href="#/herd/health/c/${encodeURIComponent(r.id)}"><b>${ui.esc(r.condition.name)}</b><span class="sub">matches ${r.matches} of your ${sx.symptoms.length} sign${sx.symptoms.length === 1 ? '' : 's'}</span></a></li>`).join('')}</ul>`
    : '<p class="sub">No conditions in this guide match those signs together. Add more signs, or call your veterinarian.</p>';
  return `${flagBox}<section class="card"><h2>Possible conditions — guidance only, not a diagnosis</h2>${list}</section>`;
}

function conditionDetail(el, ctx, id) {
  const ui = ctx.ui, c = conditionById(id);
  if (!c) return ctx.navigate('/herd/health');
  const ft = c.first_line_treatment || {};
  const li = arr => `<ul>${(arr || []).map(x => `<li>${ui.esc(x)}</li>`).join('')}</ul>`;
  el.innerHTML = `<div><p class="no-print"><a href="#/herd/health">← Herd health</a></p><h1>${ui.esc(c.name)}</h1></div>
    ${vetWarn(ui)}
    ${REPORTABLE[c.id] ? `<div class="note warn" role="alert"><b>🚨 Reportable disease.</b> ${ui.esc(c.name.split(' (')[0])} must be reported to the <a href="${AIB_LIST}" target="_blank" rel="noopener noreferrer">SD Animal Industry Board</a> ${ui.esc(REPORTABLE[c.id])} — before you treat. Reporting is required by law.</div>` : ''}
    <section class="card"><h2>Presenting signs</h2>${li(c.presenting_symptoms)}</section>
    <section class="card"><h2>Looks like / tell apart from</h2>${li(c.distinguish_from)}</section>
    <section class="card"><h2>Causes & risk factors</h2>${li(c.causes_risk_factors)}</section>
    <section class="card"><h2>First-line treatment</h2>
      ${ft.drug_classes ? `<p><b>Drug classes:</b> ${ui.esc((ft.drug_classes || []).join(', '))}</p>` : ''}
      ${ft.named_examples ? `<p><b>Named examples:</b> ${ui.esc((ft.named_examples || []).join(', '))}</p>` : ''}
      <p><b>Dose:</b> ${ui.esc(doseText(c))}</p>
      ${ft.dose_source ? `<p class="sub">Dose source: ${ui.esc(ft.dose_source)}</p>` : ''}</section>
    <section class="card"><h2>Supportive care</h2>${li(c.supportive_care)}</section>
    <section class="card"><h2>Prevention</h2>${li(c.prevention)}</section>
    <section class="card"><h2>Withdrawal</h2><p>${ui.esc(c.withdrawal_notes || '')}</p></section>
    <section class="card"><h2>Evidence</h2><p>${ui.esc(c.evidence_strength || '')}</p>${c.evidence_note ? `<p class="sub">${ui.esc(c.evidence_note)}</p>` : ''}</section>
    <section class="card"><h2>Sources</h2><ul>${(c.sources || []).map(s => `<li><a href="${ui.esc(s)}" target="_blank" rel="noopener noreferrer">${ui.esc(s)}</a></li>`).join('')}</ul></section>
    ${ctx.can('edit') ? `<div class="row no-print"><a class="btn btn-primary btn-big" href="#/herd/health/log/${encodeURIComponent(id)}">Log a treatment</a></div>` : ''}`;
}

async function logTreatment(el, ctx, conditionId) {
  const ops = ctx.store, ui = ctx.ui, c = conditionById(conditionId);
  if (!c || !ctx.can('edit')) return ctx.navigate('/herd/health');
  const animals = (await ops.list(ANIMAL)).filter(a => a.data.status === 'current')
    .sort((a, b) => String(a.data.tag ?? '').localeCompare(String(b.data.tag ?? ''), undefined, { numeric: true }));
  const products = await ops.list(PRODUCT);
  const observed = observedSymptoms.slice();

  if (!animals.length) {
    el.innerHTML = `<div><p class="no-print"><a href="#/herd/health/c/${encodeURIComponent(conditionId)}">← ${ui.esc(c.name)}</a></p><h1>Log a treatment</h1></div>
      ${vetWarn(ui)}<p class="note">Add an animal first, then come back to log a treatment. <a href="#/herd/new">Add an animal</a></p>`;
    return;
  }

  const fields = [
    { key: 'animalId', label: 'Animal', type: 'ref', refType: ANIMAL, required: true },
    { key: 'date', label: 'Date', type: 'date', required: true },
    { key: 'productId', label: 'Drug given (from Supplies)', type: 'ref', refType: PRODUCT, refFilter: r => TREATMENT_KINDS.includes(r.data.kind), required: true, hint: 'Pick the medicine. Its withdrawal sets the "do not ship" reminder.' },
    { key: 'amount', label: 'Amount given', type: 'number', min: 0, max: 1e6 },
    { key: 'route', label: 'How given', type: 'select', options: [['SQ', 'Under the skin (SQ)'], ['IM', 'In the muscle (IM)'], ['oral', 'By mouth'], ['pour', 'Pour-on'], ['other', 'Other']] },
  ];
  const refs = {
    [ANIMAL]: animals.map(a => ({ id: a.id, label: `${a.data.tag}${a.data.name ? ` · ${a.data.name}` : ''}` })),
    [PRODUCT]: products.filter(p => TREATMENT_KINDS.includes(p.data.kind)).map(p => ({ id: p.id, label: p.data.name })),
  };

  el.innerHTML = `<div><p class="no-print"><a href="#/herd/health/c/${encodeURIComponent(conditionId)}">← ${ui.esc(c.name)}</a></p><h1>Log a treatment</h1>
      <p class="lead">For <b>${ui.esc(c.name)}</b>.</p></div>
    ${vetWarn(ui)}
    ${REPORTABLE[c.id] ? `<div class="note warn" role="alert"><b>🚨 Reportable disease.</b> ${ui.esc(c.name.split(' (')[0])} must be reported to the <a href="${AIB_LIST}" target="_blank" rel="noopener noreferrer">SD Animal Industry Board</a> ${ui.esc(REPORTABLE[c.id])}.</div>` : ''}
    ${observed.length ? `<section class="card"><h2>Signs observed</h2><p class="sub">${ui.esc(observed.join(' · '))}</p></section>` : ''}
    ${restrictedNote(ui, products)}
    ${!products.length ? '<p class="note warn">No supplies yet. Add the medicine under More ▸ Supplies (or the Supply catalog) first.</p>' : ''}
    <section class="card"><form id="logForm" novalidate>${ui.fieldsHTML(fields, { date: isoDay() }, { refs })}
      <p class="hint">This records the treatment on the animal, takes the drug out of Supplies, and — when the product has a withdrawal — adds a "do not ship" reminder on Today.</p>
      <div class="row"><button type="submit" class="btn btn-primary btn-big">Save treatment</button></div></form></section>`;

  const form = el.querySelector('#logForm');
  form.addEventListener('submit', async e => {
    e.preventDefault();
    const input = ui.readFields(form, fields);
    const animal = await ops.get(ANIMAL, input.animalId);
    if (!animal) { ui.showErrors(form, { animalId: 'Pick an animal.' }); return; }
    // the treatment's reason field caps at 80 chars; keep the condition name (and signs) within it
    const reason = fit(`${c.name}${observed.length ? ` — ${observed.join(', ')}` : ''}`, 80);
    try {
      await saveTreatment(ops, animal, { date: input.date, productId: input.productId, amount: input.amount, route: input.route, reason });
      ctx.navigate(`/herd/a/${encodeURIComponent(animal.id)}`);
    } catch (err) { ui.showErrors(form, err.fields || {}); }
  });
}

function referenceView(el, ctx) {
  const ui = ctx.ui, v = normalVitals.adult_cattle_at_rest || {};
  el.innerHTML = `<div><p class="no-print"><a href="#/herd/health">← Herd health</a></p><h1>Normal vitals & dehydration</h1></div>
    ${vetWarn(ui)}
    <section class="card"><h2>Normal adult vitals (at rest)</h2>
      <dl class="totals"><div><dt>Rectal temp (°F)</dt><dd>${ui.esc(String(v.rectal_temperature_f || '').split(';')[0])}</dd></div>
        <div><dt>Pulse (bpm)</dt><dd>${ui.esc(v.pulse_bpm || '')}</dd></div>
        <div><dt>Respiration</dt><dd>${ui.esc(v.respiration_breaths_per_min || v.respiration || '')}</dd></div></dl>
      ${v.fever_threshold_for_app ? `<p class="sub">${ui.esc(v.fever_threshold_for_app)}</p>` : ''}</section>
    <section class="card"><h2>Calf dehydration scale</h2>
      <ul class="rows plain">${dehydrationScale.map(r => `<li><span><b>${ui.esc(r.percent)}</b> <span class="sub">${ui.esc(r.signs)}</span></span></li>`).join('')}</ul></section>`;
}

function triageView(el, ctx) {
  const ui = ctx.ui;
  el.innerHTML = `<div><p class="no-print"><a href="#/herd/health">← Herd health</a></p><h1>Symptom-cluster triage</h1></div>
    ${vetWarn(ui)}
    ${triage.map(r => `<section class="card"><h2>${ui.esc(r.presenting_symptom)}</h2>
      <p><b>Most common differentials:</b> ${ui.esc((r.differentials || []).join(', '))}</p>
      <p><b>First action:</b> ${ui.esc(r.first_action)}</p></section>`).join('')}`;
}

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
    .sort((a, b) => String(a.data.tag ?? '').localeCompare(String(b.data.tag ?? ''), undefined, { numeric: true }));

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
      <a class="btn" href="#/herd/health">Herd health</a>
      ${ctx.can('edit') ? '<a class="btn" href="#/herd/catalog">Supply catalog</a>' : ''}${current.length ? ui.printButtonHTML() : ''}</div>
    ${ui.listHTML(rows, 'No cattle on the ranch yet. Add your first head.')}
    ${sum.sold + sum.died ? `<p class="no-print"><a href="#/herd/sold">See sold and died (${sum.sold + sum.died})</a></p>` : ''}
    ${vetLine}
    ${reportablePointer}`;
  ui.wirePrint(el, `${ctx.farm.name} · Herd`);
}

// ---------------------------------------------------------------- vaccine catalog

async function catalogPage(el, ctx) {
  const ops = ctx.store, ui = ctx.ui;
  if (!ctx.can('edit')) return ctx.navigate('/herd');
  const have = await addedNames(ops);

  // livestock drugs (dewormer/medicine) without a milk value show "milk — check label" rather than a guess
  const milkText = it => (it.milk != null ? `, milk ${it.milk}*` : (['dewormer', 'medicine'].includes(it.kind) ? ', milk — check label' : ''));
  const withdrawal = it => (it.meat != null ? `meat withdrawal ${it.meat} day${it.meat === 1 ? '' : 's'}*${milkText(it)}` : 'withdrawal: check label*');
  const groupHTML = g => `<section class="card"><h3>${ui.esc(g.group)}</h3>
    <ul class="rows plain">${g.items.map(it => {
      const added = have.has(it.name.trim().toLowerCase());
      const flags = flagsFor(it);
      return `<li><span><b>${ui.esc(it.name)}</b> <span class="sub">${ui.esc(it.maker)} · ${ui.esc(it.about)} · ${ui.esc(withdrawal(it))}</span>${flags.length ? `<span class="error" style="font-weight:600">⚠ ${flags.map(f => ui.esc(f)).join(' ')}</span>` : ''}</span>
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
  const weights = (await ops.list(WEIGHT)).filter(w => w.data.animalId === id).sort((a, b) => b.data.date.localeCompare(a.data.date) || b.createdAt - a.createdAt);
  const treatments = (await ops.list(TREATMENT)).filter(t => t.data.animalId === id).sort((a, b) => b.data.date.localeCompare(a.data.date));
  const productList = await ops.list(PRODUCT);
  const products = Object.fromEntries(productList.map(p => [p.id, p.data.name]));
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
        <ul class="rows plain">${weights.map(w => `<li><span><b>${ui.esc(w.data.lb)} lb</b> <span class="sub">${ui.esc(showDate(w.data.date))}</span></span>
          ${ctx.can('edit') ? `<button type="button" class="btn btn-danger" data-del-weight="${ui.esc(w.id)}">Delete</button>` : ''}</li>`).join('')}</ul>` : '<p class="sub">No weights yet.</p>'}
      ${ctx.can('edit') ? `<form id="weightForm" novalidate><h3>Add a weight</h3>${ui.fieldsHTML(weightFields, { date: isoDay() })}<div class="row"><button type="submit" class="btn btn-primary">Save weight</button></div></form>` : ''}
    </section>
    <section class="card"><h2>Treatments</h2>
      ${treatments.length ? `<ul class="rows plain">${treatments.map(t => `<li><span><b>${ui.esc(products[t.data.productId] || 'Medicine')}</b>
        <span class="sub">${ui.esc(showDate(t.data.date))}${t.data.amount ? ` · ${t.data.amount}` : ''}${t.data.route ? ` · ${ui.esc(label(ROUTE, t.data.route))}` : ''}${t.data.reason ? ` · ${ui.esc(t.data.reason)}` : ''}${t.data.meatUntil ? ` · clears ${ui.esc(showDate(t.data.meatUntil))}` : ''}</span></span>
        ${ctx.can('edit') ? `<button type="button" class="btn btn-danger" data-del-treat="${ui.esc(t.id)}">Delete</button>` : ''}</li>`).join('')}</ul>` : '<p class="sub">No treatments yet.</p>'}
      ${ctx.can('edit') ? `${vetLine}${restrictedNote(ui, productList)}<form id="treatForm" novalidate><h3>Record a treatment</h3>${ui.fieldsHTML(treatmentFields, { date: isoDay() }, { refs: await refOptions(ops, treatmentFields) })}
        <p class="hint">Picks a medicine from Supplies, takes the amount out of stock, and sets a reminder for its meat and milk withdrawal.</p>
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
    await ctx.snapshot?.('Before deleting an animal');
    await ops.remove(ANIMAL, id); ctx.navigate('/herd');
  }));
}

function saleForm(box, ctx, animal, id) {
  const ui = ctx.ui;
  refOptions(ctx.store, saleFields).then(refs => {
    box.innerHTML = `<section class="card"><h2>Record a sale</h2>
      <form id="saleForm" novalidate>${ui.fieldsHTML(saleFields, { date: isoDay() }, { refs })}
      <p class="hint">Adds the money to your shared records as "Cattle sales" and marks this animal sold.</p>
      <p class="hint">Keep the bill of sale / brand inspection certificate; this record doesn't replace it.</p>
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
