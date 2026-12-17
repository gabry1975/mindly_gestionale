(() => {
'use strict';
const S = window.SUPPLIER;
const $ = id => document.getElementById(id);
let DB = { clients: [], projects: [], tasks: [], time_entries: [], costs: [], proformas: [] };
let USER = '';
let ME = { role: 'admin', name: '' };
let projTab = 'attivita';

// ---------- utilità ----------
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const num = v => { const n = parseFloat(String(v ?? '').replace(',', '.')); return isNaN(n) ? 0 : n; };
const r2 = n => Math.round((n + Number.EPSILON) * 100) / 100;
const eur = n => num(n).toLocaleString('it-IT', { minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: 'always' }) + ' €';
const eur0 = n => num(n).toLocaleString('it-IT', { maximumFractionDigits: 0, useGrouping: 'always' }) + ' €';
const hrs = n => r2(num(n)).toLocaleString('it-IT', { maximumFractionDigits: 2, useGrouping: 'always' }) + ' h';
const fdate = iso => iso ? iso.slice(0, 10).split('-').reverse().join('/') : '';
const slug = s => String(s || '').replace(/[^a-z0-9]+/gi, '_').replace(/^_|_$/g, '');
const pad = n => String(n).padStart(2, '0');
const iso = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
const today = () => iso(new Date());
const addDays = (s, n) => { const d = new Date(s + 'T00:00:00'); d.setDate(d.getDate() + n); return iso(d); };
const by = (t, id) => DB[t].find(r => r.id === Number(id));
const econ = () => ME.role !== 'collab';          // chi può vedere i dati economici
const isAdmin = () => ME.role === 'admin';
const ROLES = { admin: 'Amministratore', manager: 'Responsabile', collab: 'Collaboratore' };
const myTask = t => econ() || !String(t.assignee || '').trim() || String(t.assignee).trim().toLowerCase() === String(ME.name).toLowerCase();
const cmpStr = (a, b) => String(a ?? '').localeCompare(String(b ?? ''), 'it');
const sum = (arr, f) => arr.reduce((a, x) => a + num(f(x)), 0);

const PSTAT = { preventivo: 'In attesa', in_corso: 'Avviato', sospeso: 'Sospeso', completato: 'Completato', annullato: 'Annullato' };
const TSTAT = { da_fare: 'Da fare', in_corso: 'In corso', fatto: 'Fatto' };
const PRIO = { bassa: 'Bassa', media: 'Media', alta: 'Alta' };
const FSTAT = { emessa: 'Da pagare', fatturata: 'Fatturata', pagata: 'Pagata', rifiutata: 'Non accettata' };
const badge = (map, k) => `<span class="badge b-${esc(k)}">${esc(map[k] || k || '')}</span>`;
const opts = (map, sel) => Object.entries(map).map(([k, v]) => `<option value="${k}" ${k === sel ? 'selected' : ''}>${esc(v)}</option>`).join('');
const arrOpts = (arr, sel, blank) => (blank !== undefined ? `<option value="">${esc(blank)}</option>` : '') + arr.map(([k, v]) => `<option value="${esc(k)}" ${String(k) === String(sel ?? '') ? 'selected' : ''}>${esc(v)}</option>`).join('');
const clientOpts = sel => arrOpts([...DB.clients].sort((a, b) => cmpStr(a.name, b.name)).map(c => [c.id, c.name]), sel, '— nessuno —');
const projectOpts = (sel, blank, onlyStarted) => arrOpts([...DB.projects].filter(p => !onlyStarted || p.status !== 'preventivo').sort((a, b) => cmpStr(a.name, b.name)).map(p => [p.id, projLabel(p)]), sel, blank);
const projLabel = p => (p.code ? p.code + ' · ' : '') + p.name;
// suggerimenti nei moduli: solo le persone attive (utenti); per i filtri anche i nomi già presenti nei dati storici
const kinds = () => [...new Set([...(DB.categories || []).map(c => c.name), ...DB.projects.map(p => String(p.kind || '').trim()).filter(Boolean)])].sort(cmpStr);
const people = () => [...(DB.people || [])].sort(cmpStr);
const peopleAll = () => [...new Set([...(DB.people || []), ...DB.time_entries.map(t => t.person), ...DB.tasks.map(t => t.assignee)].filter(Boolean))].sort(cmpStr);

function toast(msg, err) { const t = $('toast'); t.textContent = msg; t.className = 'toast' + (err ? ' err' : ''); t.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => t.hidden = true, err ? 5000 : 2200); }

function csv(name, rows) {
  const t = '﻿' + rows.map(r => r.map(v => { v = String(v ?? ''); return /[;"\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; }).join(';')).join('\r\n');
  download(name, t, 'text/csv;charset=utf-8');
}
function download(name, text, type) {
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

// ---------- API ----------
async function api(action, body) {
  const r = await fetch('api.php?action=' + action, body === undefined ? { headers: { 'X-Requested-With': 'fetch' } }
    : { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'fetch' }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (r.status === 401 && action !== 'login') { showLogin(); throw new Error('Sessione scaduta'); }
  if (!r.ok) throw new Error(j.error || 'Errore ' + r.status);
  return j;
}
async function reload() { DB = { ...DB, ...(await api('all')) }; }
async function save(table, rec) {
  const row = await api('save', { table, record: rec });
  const i = DB[table].findIndex(x => x.id === row.id);
  if (i >= 0) DB[table][i] = row; else DB[table].push(row);
  return row;
}
async function del(table, id) { await api('delete', { table, id }); await reload(); }

// ---------- modale form ----------
// fields: {k, l, t: text|number|date|select|textarea, o: html options, full, req, step, list}
function formModal(title, fields, vals, onSave, onDelete, extra = [], locked = false) {
  const dlg = document.createElement('dialog');
  const input = f => {
    const v = vals[f.k] ?? '';
    if (f.t === 'custom') return f.html(vals[f.k]);
    const a = `name="${f.k}" ${f.req ? 'required' : ''}`;
    if (f.t === 'select') return `<select ${a}>${typeof f.o === 'function' ? f.o(v) : f.o}</select>`;
    if (f.t === 'textarea') return `<textarea ${a}>${esc(v)}</textarea>`;
    return `<input ${a} type="${f.t || 'text'}" ${f.t === 'number' ? `step="${f.step || 'any'}"` : ''} value="${esc(v)}" ${f.list ? `list="dl_${f.k}"` : ''}>` +
      (f.list ? `<datalist id="dl_${f.k}">${f.list().map(x => `<option value="${esc(x)}">`).join('')}</datalist>` : '');
  };
  dlg.innerHTML = `<form method="dialog"><h2>${esc(title)}</h2><div class="fields">${fields.map(f => `<div class="${f.full ? 'full' : ''}">${f.t === 'custom' ? '' : `<label>${esc(f.l)}${f.req ? ' *' : ''}</label>`}${input(f)}</div>`).join('')}</div>
    <div class="err"></div><div class="actions">${onDelete ? '<button type="button" class="btn danger" data-d>Elimina</button>' : ''}${extra.map((x, i) => `<button type="button" class="btn" data-x="${i}">${esc(x.label)}</button>`).join('')}<span class="sp"></span>${locked ? '' : '<button type="button" class="btn light" data-c>Annulla</button>'}<button class="btn primary">${locked ? 'Conferma' : 'Salva'}</button></div></form>`;
  document.body.appendChild(dlg); dlg.showModal();
  fields.forEach(f => f.bind?.(dlg));
  const close = () => { dlg.close(); dlg.remove(); };
  const err = m => dlg.querySelector('.err').textContent = m;
  if (!locked) dlg.querySelector('[data-c]').onclick = close;
  dlg.addEventListener('cancel', e => { if (locked) e.preventDefault(); else setTimeout(close); });
  extra.forEach((x, i) => dlg.querySelector(`[data-x="${i}"]`).onclick = async () => { try { await x.fn(); } catch (e) { err(e.message); } });
  if (onDelete) dlg.querySelector('[data-d]').onclick = async () => { if (!confirm('Eliminare definitivamente?')) return; try { await onDelete(); close(); } catch (e) { err(e.message); } };
  dlg.querySelector('form').onsubmit = async e => {
    e.preventDefault();
    const o = Object.fromEntries(new FormData(e.target).entries());
    fields.filter(f => f.t === 'custom').forEach(f => { o[f.k] = f.get(dlg); });
    const btn = dlg.querySelector('.btn.primary'); btn.disabled = true;
    try { await onSave(o); close(); } catch (er) { err(er.message); btn.disabled = false; }
  };
  dlg.querySelector('input,select,textarea')?.focus();
}

// ---------- metriche ----------
function metrics(p) {
  const tasks = DB.tasks.filter(t => t.project_id === p.id), times = DB.time_entries.filter(t => t.project_id === p.id);
  const costs = DB.costs.filter(c => c.project_id === p.id), pfs = DB.proformas.filter(f => f.project_id === p.id);
  const hours = sum(times, t => t.hours), expenses = sum(costs, c => c.amount);
  const hoursCost = sum(times, t => entryCost(t));
  // costi esterni previsti: contano nel margine finché le spese reali registrate non li superano (così non si contano due volte)
  const extPlanned = sum(Array.isArray(p.ext_costs) ? p.ext_costs : [], x => x.amount), workValue = hours * num(p.hourly_rate), internal = hoursCost + Math.max(expenses, extPlanned);
  const invoiced = sum(pfs.filter(f => f.status !== 'rifiutata'), f => f.imponibile), collected = sum(pfs.filter(f => f.status === 'pagata'), f => f.imponibile);
  const done = tasks.filter(t => t.status === 'fatto').length;
  const consumed = num(p.budget) ? (workValue + expenses) / num(p.budget) : null;
  return { tasks, hours, hoursCost, expenses, extPlanned, workValue, internal, invoiced, collected, done, total: tasks.length, consumed, margin: invoiced - internal, pfs };
}
// costo di una registrazione ore: tariffa della persona al momento dell'inserimento; se manca, costo orario predefinito del progetto
const entryCost = t => num(t.hours) * (t.cost_rate != null ? num(t.cost_rate) : num(by('projects', t.project_id)?.cost_rate));
const pct = (a, b) => b ? Math.round(a / b * 100) : 0;
const bar = (v, over) => `<div class="prog ${v > 100 ? 'over' : v > 85 ? 'warn' : ''}"><i style="width:${Math.min(100, v)}%"></i></div>`;
const late = (d, st) => d && d < today() && st !== 'fatto' && st !== 'completato' && st !== 'annullato';

// ---------- router ----------
const routes = { dashboard: vDashboard, progetti: vProjects, attivita: vTasks, ore: vTime, clienti: vClients, proforma: vProformas, utenti: vUsers };
function route() {
  const parts = location.hash.replace(/^#\//, '').split('?')[0].split('/');
  let name = routes[parts[0]] ? parts[0] : 'dashboard';
  if ((!econ() && ['clienti', 'proforma'].includes(name)) || (name === 'utenti' && !isAdmin())) name = 'dashboard';
  document.querySelectorAll('[data-nav]').forEach(a => a.classList.toggle('on', a.dataset.nav === name));
  $('view').innerHTML = '';
  routes[name](parts[1]);
  window.scrollTo(0, 0);
}
const rerender = () => { const y = window.scrollY; route(); window.scrollTo(0, y); };

// ---------- Dashboard ----------
function vDashboard() {
  const t0 = today(), month = t0.slice(0, 7);
  const active = DB.projects.filter(p => p.status === 'in_corso');
  const waiting = DB.projects.filter(p => p.status === 'preventivo');
  const open = DB.tasks.filter(t => t.status !== 'fatto');
  const overdue = open.filter(t => late(t.due_date, t.status));
  const mHours = sum(DB.time_entries.filter(t => t.date.startsWith(month)), t => t.hours);
  const toCollect = DB.proformas.filter(f => f.status !== 'pagata' && f.status !== 'rifiutata');
  const paid = DB.proformas.filter(f => f.status === 'pagata'), yr = t0.slice(0, 4);
  const paidYear = paid.filter(f => (f.status_date || f.date || '').startsWith(yr));
  const soon = open.filter(t => t.due_date && t.due_date <= addDays(t0, 14)).sort((a, b) => cmpStr(a.due_date, b.due_date)).slice(0, 10);
  // ore ultime 8 settimane
  const mon = new Date(); mon.setDate(mon.getDate() - ((mon.getDay() + 6) % 7)); const monS = iso(mon);
  const weeks = Array.from({ length: 8 }, (_, i) => { const s = addDays(monS, -7 * (7 - i)), e = addDays(s, 6); return { s, h: sum(DB.time_entries.filter(t => t.date >= s && t.date <= e), t => t.hours) }; });
  const maxW = Math.max(1, ...weeks.map(w => w.h));
  $('view').innerHTML = `<div class="bar"><h1>Dashboard</h1></div>
  <div class="grid g4">
    <div class="card kpi"><div class="l">Progetti avviati</div><div class="v">${active.length}</div><div class="s">${DB.projects.length} totali</div></div>
    <div class="card kpi"><div class="l">Progetti in attesa</div><div class="v">${waiting.length}</div><div class="s econ-only">da confermare · esposto ${eur0(sum(waiting, p => p.budget))} · margine prev. ${eur0(sum(waiting.filter(p => num(p.budget)), p => plan(p).margin))}</div></div>
    <div class="card kpi"><div class="l">Attività aperte</div><div class="v">${open.length}</div><div class="s ${overdue.length ? 'bad' : ''}">${overdue.length} scadute</div></div>
    <div class="card kpi"><div class="l">Ore del mese</div><div class="v">${hrs(mHours)}</div></div>
    <div class="card kpi collab-only"><div class="l">Mie attività aperte</div><div class="v">${DB.tasks.filter(t => t.status !== 'fatto' && String(t.assignee || '').trim().toLowerCase() === String(ME.name).toLowerCase()).length}</div></div>
    <div class="card kpi econ-only"><div class="l">Da incassare</div><div class="v">${eur0(sum(toCollect, f => f.totale))}</div><div class="s">${toCollect.length} proforma non pagate</div></div>
    <div class="card kpi econ-only"><div class="l">Incassati ${yr}</div><div class="v">${eur0(sum(paidYear, f => f.totale))}</div><div class="s">${paidYear.length} pagate · totale storico ${eur0(sum(paid, f => f.totale))}</div></div>
  </div>
  <div class="grid g2" style="margin-top:14px">
    <div class="card"><h2>Scadenze attività (prossimi 14 giorni e arretrati)</h2>${soon.length ? `<table class="list" style="box-shadow:none"><tbody>${soon.map(t => { const p = by('projects', t.project_id); return `<tr class="click" data-go="#/progetti/${t.project_id}"><td class="nowrap ${late(t.due_date, t.status) ? 'late' : ''}">${fdate(t.due_date)}</td><td>${esc(t.title)}<div class="mut">${esc(p ? projLabel(p) : '')}</div></td><td>${esc(t.assignee || '')}</td><td>${badge(PRIO, t.priority)}</td></tr>`; }).join('')}</tbody></table>` : '<div class="empty">Nessuna scadenza in arrivo</div>'}</div>
    <div class="card"><h2>Ore ultime 8 settimane</h2><div class="weeks">${weeks.map(w => `<div><b>${w.h ? Math.round(w.h) : ''}</b><i style="height:${Math.round(w.h / maxW * 85)}%"></i>${fdate(w.s).slice(0, 5)}</div>`).join('')}</div></div>
    <div class="card"><h2>Progetti avviati</h2>${active.length ? `<table class="list" style="box-shadow:none"><tbody>${active.map(p => { const m = metrics(p); return `<tr class="click" data-go="#/progetti/${p.id}"><td>${esc(projLabel(p))}<div class="mut">${esc(by('clients', p.client_id)?.name || '')}</div></td><td style="width:120px">${bar(pct(m.done, m.total))}<div class="mut">${m.done}/${m.total} attività</div></td><td class="econ-only" style="width:120px">${m.consumed === null ? '<span class="mut">no budget</span>' : bar(Math.round(m.consumed * 100)) + `<div class="mut">budget ${Math.round(m.consumed * 100)}%</div>`}</td></tr>`; }).join('')}</tbody></table>` : '<div class="empty">Nessun progetto avviato</div>'}</div>
    <div class="card"><h2>Progetti in attesa di conferma</h2>${waiting.length ? `<table class="list" style="box-shadow:none"><tbody>${waiting.map(p => `<tr class="click" data-go="#/progetti/${p.id}"><td>${esc(projLabel(p))}<div class="mut">${esc(by('clients', p.client_id)?.name || '')}</div></td><td class="r econ-only">${p.budget ? eur0(p.budget) + `<div class="mut">marg. ${eur0(plan(p).margin)}</div>` : ''}</td><td class="r econ-only"><button class="btn sm primary" data-act="startProject" data-id="${p.id}">Avvia</button></td></tr>`).join('')}</tbody></table>` : '<div class="empty">Nessun progetto in attesa</div>'}</div>
    <div class="card econ-only"><h2>Proforma da incassare (emesse e fatturate, non ancora pagate)</h2>${toCollect.length ? `<table class="list" style="box-shadow:none"><tbody>${toCollect.sort((a, b) => cmpStr(a.due_date, b.due_date)).map(f => `<tr class="click" data-go="#/proforma/${f.id}"><td>${esc(f.number)}</td><td>${esc(by('clients', f.client_id)?.name || f.doc?.c_nome || '')}</td><td class="nowrap ${late(f.due_date, 'x') ? 'late' : ''}">${fdate(f.due_date)}</td><td>${badge(FSTAT, f.status || 'emessa')}</td><td class="r">${eur(f.totale)}</td></tr>`).join('')}</tbody></table>` : '<div class="empty">Nulla da incassare</div>'}</div>
  </div>`;
}

// ---------- Progetti ----------
// ---------- piano economico del progetto: team, ore ipotizzate, esposto al cliente, IVA, margine ----------
const rateOfPerson = (name, p) => { const r = (DB.rates || {})[String(name || '').trim().toLowerCase()]; return r != null ? num(r) : num(p?.cost_rate); };
function plan(p) {
  const rows = (Array.isArray(p.team) ? p.team : []).map(t => { const h = num(t.hours), rate = rateOfPerson(t.person, p); return { person: t.person, hours: h, rate, cost: h * rate }; });
  const ext = (Array.isArray(p.ext_costs) ? p.ext_costs : []).filter(x => x.desc), extCost = sum(ext, x => x.amount);
  const quote = num(p.budget), vat = p.vat_rate == null || p.vat_rate === '' ? 22 : num(p.vat_rate), vatAmt = r2(quote * vat / 100), cost = sum(rows, r => r.cost);
  return { rows, ext, extCost, hours: sum(rows, r => r.hours), cost, quote, vat, vatAmt, gross: r2(quote + vatAmt), margin: quote - cost - extCost, marginPct: quote ? (quote - cost - extCost) / quote * 100 : null };
}
const teamRow = t => `<div class="teamrow"><input data-tp list="dl_team" placeholder="Persona" value="${esc(t.person || '')}"><input data-th type="number" step="any" min="0" placeholder="ore" value="${esc(t.hours ?? '')}"><span class="mut">ore</span><button type="button" class="del" data-trm title="Togli">×</button></div>`;
const extRow = x => `<div class="teamrow"><input data-ed placeholder="Descrizione (es. grafico esterno, licenza, hosting)" value="${esc(x.desc || '')}"><input data-ea type="number" step="any" min="0" placeholder="€" value="${esc(x.amount ?? '')}"><span class="mut">€</span><button type="button" class="del" data-erm title="Togli">×</button></div>`;
const extGet = (dlg, all) => [...dlg.querySelectorAll('[data-ext] .teamrow')].map(r => ({ desc: r.querySelector('[data-ed]').value.trim(), amount: num(r.querySelector('[data-ea]').value) })).filter(x => all ? (x.desc || x.amount) : (x.desc && x.amount > 0));
const extField = () => ({ k: 'ext_costs', t: 'custom', full: true,
  html: v => `<label style="margin-top:14px">Costi esterni previsti (interventi di terzi, licenze, spese già note)</label><div class="mut" style="margin-bottom:6px">Premi “+ Aggiungi costo esterno”, scrivi descrizione e importo, poi “Salva” in fondo alla finestra. Li ritrovi nel Piano economico e nella scheda Costi del progetto.</div><div data-ext>${(Array.isArray(v) && v.length ? v : []).map(extRow).join('')}</div><button type="button" class="btn light sm" data-ext-add>+ Aggiungi costo esterno</button>`,
  get: dlg => extGet(dlg, true),
  bind: dlg => { const box = dlg.querySelector('[data-ext]'), poke = () => dlg.dispatchEvent(new Event('input'));
    box.addEventListener('click', e => { if (e.target.dataset.erm !== undefined) { e.target.closest('.teamrow').remove(); poke(); } });
    dlg.querySelector('[data-ext-add]').onclick = () => { box.insertAdjacentHTML('beforeend', extRow({})); poke(); }; } });
const teamField = () => ({ k: 'team', t: 'custom', full: true,
  html: v => `<label style="margin-top:14px">Assegnato a · ore ipotizzate per persona</label><div data-team>${(Array.isArray(v) && v.length ? v : [{}]).map(teamRow).join('')}</div>
    <button type="button" class="btn light sm" data-team-add>+ Aggiungi persona</button><datalist id="dl_team">${people().map(x => `<option value="${esc(x)}">`).join('')}</datalist><div class="plan-sum" data-plan-sum></div>`,
  get: dlg => [...dlg.querySelectorAll('[data-team] .teamrow')].map(r => ({ person: r.querySelector('[data-tp]').value.trim(), hours: num(r.querySelector('[data-th]').value) })).filter(x => x.person && x.hours > 0),
  bind: dlg => {
    const box = dlg.querySelector('[data-team]'), out = dlg.querySelector('[data-plan-sum]'), val = n => dlg.querySelector(`[name=${n}]`)?.value;
    const draw = () => {
      const rows = teamField().get(dlg), q = num(val('budget')), vat = val('vat_rate') === '' ? 22 : num(val('vat_rate')), cr = num(val('cost_rate'));
      const noRate = rows.filter(r => (DB.rates || {})[r.person.toLowerCase()] == null && !cr).map(r => r.person);
      const cost = sum(rows, r => r.hours * ((DB.rates || {})[r.person.toLowerCase()] ?? cr)), ext = sum(extGet(dlg), x => x.amount), iva = r2(q * vat / 100), mg = q - cost - ext;
      out.innerHTML = `<div>Totale con IVA: <b>${eur(q + iva)}</b> <span class="mut">(IVA ${vat}%: ${eur(iva)})</span></div>
        <div>Ore ipotizzate: <b>${hrs(sum(rows, r => r.hours))}</b> · Costo ore: <b>${eur(cost)}</b>${ext ? ` · Costi esterni: <b>${eur(ext)}</b>` : ''}</div>
        <div>Margine previsto: <b class="${mg < 0 ? 'late' : ''}">${eur(mg)}</b>${q ? ` <span class="mut">(${Math.round(mg / q * 100)}%)</span>` : ''}</div>
        ${noRate.length ? `<div class="mut">Nessuna tariffa oraria per: ${esc(noRate.join(', '))} (costo contato a 0)</div>` : ''}`;
    };
    dlg.addEventListener('input', draw);
    box.addEventListener('click', e => { if (e.target.dataset.trm !== undefined) { e.target.closest('.teamrow').remove(); draw(); } });
    dlg.querySelector('[data-team-add]').onclick = () => { box.insertAdjacentHTML('beforeend', teamRow({})); draw(); };
    draw();
  } });
// cliente del progetto: elenco + "Nuovo cliente" senza uscire dal modulo (il cliente nuovo viene salvato in anagrafica e selezionato)
const clientField = () => ({ k: 'client_id', t: 'custom', full: true,
  html: v => `<label>Cliente</label><div style="display:flex;gap:8px"><select name="client_id" style="flex:1">${clientOpts(v)}</select><button type="button" class="btn light" data-new-client>+ Nuovo cliente</button></div>`,
  get: dlg => dlg.querySelector('[name=client_id]').value,
  bind: dlg => { dlg.querySelector('[data-new-client]').onclick = () => clientModal(null, row => { dlg.querySelector('[name=client_id]').innerHTML = clientOpts(row.id); toast('Cliente salvato in anagrafica'); }); } });
const catOpts = sel => arrOpts(kinds().map(k => [k, k]), sel, '— nessuna —');
const categoryField = () => ({ k: 'kind', t: 'custom', full: true,
  html: v => `<label>Categoria</label><div style="display:flex;gap:8px"><select name="kind" style="flex:1">${catOpts(v)}</select><button type="button" class="btn light" data-new-cat>+ Nuova categoria</button></div>`,
  get: dlg => dlg.querySelector('[name=kind]').value,
  bind: dlg => { dlg.querySelector('[data-new-cat]').onclick = () => formModal('Nuova categoria', [{ k: 'name', l: 'Nome categoria', req: true }], {},
    async o => { const row = await save('categories', { name: o.name }); dlg.querySelector('[name=kind]').innerHTML = catOpts(row.name); toast('Categoria aggiunta'); }); } });
function manageCats() {
  const cnt = n => DB.projects.filter(p => (p.kind || '') === n).length;
  formModal('Categorie dei progetti', [{ k: 'cats', t: 'custom', full: true, html: () => '<div class="catbox"></div>', get: () => '',
    bind: dlg => {
      const box = dlg.querySelector('.catbox');
      const draw = () => {
        box.innerHTML = `${[...(DB.categories || [])].sort((a, b) => cmpStr(a.name, b.name)).map(c => `<div data-cat="${c.id}" style="display:flex;gap:8px;align-items:center;margin-bottom:6px"><input value="${esc(c.name)}" data-orig="${esc(c.name)}" style="flex:1"><span class="mut" style="width:80px">${cnt(c.name)} progetti</span><button type="button" class="btn light sm" data-cat-del title="Elimina">✕</button></div>`).join('') || '<div class="mut">Nessuna categoria</div>'}
        <div style="display:flex;gap:8px;margin-top:10px"><input data-cat-new placeholder="Nuova categoria…" style="flex:1"><button type="button" class="btn light" data-cat-add>+ Aggiungi</button></div>
        <div class="mut" style="margin-top:8px">Rinomina il testo e premi Invio o esci dal campo. Eliminando una categoria i suoi progetti restano, ma senza categoria.</div>`;
        const run = async fn => { try { await fn(); await reload(); draw(); rerender(); } catch (e) { toast(e.message); draw(); } };
        box.querySelectorAll('[data-cat]').forEach(r => {
          const id = Number(r.dataset.cat), inp = r.querySelector('input');
          inp.onchange = () => { if (inp.value.trim() && inp.value.trim() !== inp.dataset.orig) run(() => save('categories', { id, name: inp.value })); else inp.value = inp.dataset.orig; };
          inp.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); inp.blur(); } };
          r.querySelector('[data-cat-del]').onclick = () => { if (confirm(`Eliminare la categoria “${inp.dataset.orig}”?`)) run(() => api('delete', { table: 'categories', id })); };
        });
        const ni = box.querySelector('[data-cat-new]');
        const add = () => { if (ni.value.trim()) run(() => save('categories', { name: ni.value })); };
        box.querySelector('[data-cat-add]').onclick = add; ni.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); add(); } };
      };
      draw();
    } }], {}, async () => {});
}
const projFields = () => [
  { k: 'code', l: 'Codice' }, { k: 'name', l: 'Nome progetto', req: true }, categoryField(),
  clientField(),
  { k: 'status', l: 'Stato', t: 'select', o: v => opts(PSTAT, v || 'preventivo') }, { k: 'manager', l: 'Responsabile', list: people },
  { k: 'start_date', l: 'Inizio', t: 'date' }, { k: 'end_date', l: 'Fine prevista', t: 'date' },
  { k: 'budget', l: 'Totale esposto al cliente (€, senza IVA)', t: 'number' }, { k: 'vat_rate', l: 'IVA %', t: 'number' }, { k: 'hourly_rate', l: 'Tariffa oraria vendita (€/h)', t: 'number' },
  { k: 'cost_rate', l: 'Costo orario predefinito (€/h) – se la persona non ha tariffa', t: 'number' }, teamField(), extField(), { k: 'notes', l: 'Note', t: 'textarea', full: true },
];
const editProject = p => formModal(p ? 'Modifica progetto' : 'Nuovo progetto', projFields(), p ? { ...p, vat_rate: p.vat_rate ?? 22 } : { status: 'preventivo', vat_rate: 22 },
  async o => { if ((o.ext_costs || []).some(x => !x.desc || !(x.amount > 0))) throw new Error('Costo esterno incompleto: servono sia la descrizione sia un importo maggiore di 0 (oppure togli la riga con ×).');
    const row = await save('projects', { ...o, id: p?.id }); if (!p) location.hash = '#/progetti/' + row.id; else rerender(); },
  p && (async () => { await del('projects', p.id); location.hash = '#/progetti'; }));

const catRows = (rows, empties) => { const g = {}; (empties ? kinds() : []).forEach(k => { g[k] = { k, n: 0, inv: 0, col: 0, mg: 0, nAll: 0, budgetAll: 0 }; }); rows.forEach(p => { const k = p.kind || 'Senza categoria', m = metrics(p), started = p.status !== 'preventivo', o = g[k] || (g[k] = { k, n: 0, inv: 0, col: 0, mg: 0, nAll: 0, budgetAll: 0 });
  o.nAll++; o.budgetAll += num(p.budget); if (started) { o.n++; o.inv += m.invoiced; o.col += m.collected; o.mg += m.margin; } }); return Object.values(g).sort((a, b) => b.inv - a.inv || b.budgetAll - a.budgetAll || cmpStr(a.k, b.k)); };
const mgPct = o => o.inv ? Math.round(o.mg / o.inv * 100) + '%' : '–';
const catSummary = (rows, empties) => { const c = catRows(rows, empties), T = f => sum(c, f); return `<div class="card econ-only" style="margin-bottom:14px"><div class="bar" style="margin:0 0 8px"><h2 style="margin:0">Fatturato per categoria</h2><span class="mut">(sui progetti qui sotto, secondo i filtri attivi)</span><span class="sp"></span><button class="btn light sm" data-act="exportCats">Esporta CSV</button></div>
  <table class="list"><thead><tr><th>Categoria</th><th class="r">Progetti avviati</th><th class="r">Fatturato (avviati)</th><th class="r">Incassato (avviati)</th><th class="r">Margine</th><th class="r">% guadagno</th><th class="r" style="background:#f4f4f4">Progetti ideale (anche in attesa)</th><th class="r" style="background:#f4f4f4">Esposto ideale (senza IVA)</th></tr></thead><tbody>${c.map(o => `<tr><td>${esc(o.k)}</td><td class="r">${o.n}</td><td class="r">${eur0(o.inv)}</td><td class="r">${eur0(o.col)}</td><td class="r ${o.mg < 0 ? 'late' : ''}">${eur0(o.mg)}</td><td class="r">${mgPct(o)}</td><td class="r" style="background:#f9f9f9">${o.nAll}</td><td class="r" style="background:#f9f9f9">${eur0(o.budgetAll)}</td></tr>`).join('')}
  <tr><td><b>Totale</b></td><td class="r"><b>${T(o => o.n)}</b></td><td class="r"><b>${eur0(T(o => o.inv))}</b></td><td class="r"><b>${eur0(T(o => o.col))}</b></td><td class="r"><b>${eur0(T(o => o.mg))}</b></td><td class="r"><b>${mgPct({ inv: T(o => o.inv), mg: T(o => o.mg) })}</b></td><td class="r" style="background:#f9f9f9"><b>${T(o => o.nAll)}</b></td><td class="r" style="background:#f9f9f9"><b>${eur0(T(o => o.budgetAll))}</b></td></tr></tbody></table>
  <div class="mut" style="margin-top:6px">Fatturato e incassato contano solo i progetti avviati; le colonne “ideale” comprendono tutti i progetti, anche quelli in attesa di conferma.</div></div>`; };
// duplica un progetto (es. lavori che si ripetono ogni mese): si apre il modulo già compilato, si cambiano poche cose e si salva come nuovo progetto
const addYear = d => d ? String(Number(d.slice(0, 4)) + 1) + d.slice(4) : '';
// estende un progetto all'anno successivo: sposta la fine prevista (e lo riporta "In corso" se era chiuso)
function extendProject(p) {
  const ny = String(Number(String(p.end_date || p.start_date || today()).slice(0, 4)) + 1), def = p.end_date ? addYear(p.end_date) : ny + '-12-31';
  formModal('Estendi progetto — ' + p.name, [{ k: 'end_date', l: 'Nuova fine prevista', t: 'date', req: true }], { end_date: def }, async o => {
    const reopen = ['completato', 'sospeso'].includes(p.status);
    await save('projects', { ...p, end_date: o.end_date, status: reopen ? 'in_corso' : p.status });
    toast('Progetto esteso al ' + fdate(o.end_date)); rerender();
  });
}
function dupProject(p, nextYear) {
  const nTasks = DB.tasks.filter(t => t.project_id === p.id).length;
  const vals = { ...p, name: nextYear ? p.name : p.name + ' (copia)', code: '', start_date: nextYear ? addYear(p.start_date) : '', end_date: nextYear ? addYear(p.end_date) : '', status: ['completato', 'annullato', 'sospeso'].includes(p.status) ? 'in_corso' : p.status, vat_rate: p.vat_rate ?? 22, copyTasks: nTasks > 0 };
  const copyField = { k: 'copyTasks', t: 'custom', full: true, html: v => `<label style="display:flex;gap:8px;align-items:center;margin-top:12px"><input type="checkbox" name="copyTasks_cb" ${v ? 'checked' : ''} style="width:auto"> Copia anche le attività (${nTasks}) — ripartono come “Da fare”, senza scadenza</label>`, get: dlg => dlg.querySelector('[name=copyTasks_cb]').checked };
  const fields = projFields(); fields.splice(fields.findIndex(f => f.k === 'notes'), 0, copyField);
  formModal((nextYear ? 'Replica nell’anno successivo — ' : 'Duplica progetto — ') + p.name, fields, vals, async o => {
    const copy = o.copyTasks; delete o.copyTasks; delete o.copyTasks_cb;
    const row = await save('projects', { ...o, id: undefined });
    if (copy) for (const t of DB.tasks.filter(x => x.project_id === p.id)) await save('tasks', { project_id: row.id, title: t.title, priority: t.priority, assignee: t.assignee, est_hours: t.est_hours, notes: t.notes, status: 'da_fare' });
    toast('Progetto duplicato'); location.hash = '#/progetti/' + row.id;
  });
}
function vProjects(id) {
  if (id) return vProject(Number(id));
  const f = vProjects.f || (vProjects.f = { q: '', st: 'tutti', kind: '', y: '' });
  const pyear = p => (p.start_date || p.created_at || '').slice(0, 4);   // anno del progetto: inizio, altrimenti creazione
  const base = DB.projects.filter(p => (f.st === 'tutti' || (f.st === 'attivi' ? ['preventivo', 'in_corso', 'sospeso'].includes(p.status) : p.status === f.st)) &&
    (!f.kind || (f.kind === '__none' ? !p.kind : (p.kind || '') === f.kind)) && (!f.q || (projLabel(p) + (p.kind || '') + (by('clients', p.client_id)?.name || '')).toLowerCase().includes(f.q.toLowerCase())));
  const years = [...new Set(base.map(pyear).filter(Boolean))].sort().reverse(); if (f.y && !years.includes(f.y)) f.y = '';
  const rows = base.filter(p => !f.y || pyear(p) === f.y).sort((a, b) => cmpStr(b.created_at, a.created_at));
  $('view').innerHTML = `<div class="bar"><h1>Progetti</h1><input id="fq" placeholder="Cerca…" value="${esc(f.q)}">
    <select id="fk"><option value="">Tutte le categorie</option>${arrOpts([...kinds().map(k => [k, k]), ['__none', 'Senza categoria']], f.kind)}</select><select id="fst"><option value="attivi">Attivi</option><option value="tutti">Tutti</option>${opts(PSTAT)}</select>
    <button class="btn econ-only" data-act="manageCats">Categorie</button><button class="btn econ-only" data-act="exportProjects">Esporta CSV</button><button class="btn primary econ-only" data-act="newProject">+ Nuovo progetto</button></div>
  <div class="tabs" style="margin-top:0">${years.map(y => `<a data-year="${y}" class="${y === f.y ? 'on' : ''}">${y} <span class="mut">(${base.filter(p => pyear(p) === y).length})</span></a>`).join('')}<a data-year="" class="${f.y === '' ? 'on' : ''}">Tutti gli anni</a></div>
  ${rows.length ? `${catSummary(rows, !f.kind && !f.y)}<table class="list"><thead><tr><th>Progetto</th><th>Categoria</th><th>Cliente</th><th>Stato</th><th>Scadenza</th><th>Attività</th><th>Ore</th><th class="econ-only">Budget consumato</th><th class="r econ-only">Fatturato</th></tr></thead><tbody>
  ${rows.map(p => { const m = metrics(p); return `<tr class="click" data-go="#/progetti/${p.id}"><td><b>${esc(p.name)}</b><div class="mut">${esc([p.code, ...(Array.isArray(p.team) ? p.team.map(t => t.person) : [])].filter(Boolean).join(' · '))}</div></td><td>${esc(p.kind || '')}</td><td>${esc(by('clients', p.client_id)?.name || '')}</td><td>${badge(PSTAT, p.status)}</td>
  <td class="nowrap ${late(p.end_date, p.status) ? 'late' : ''}">${fdate(p.end_date)}</td><td style="width:110px">${bar(pct(m.done, m.total))}<div class="mut">${m.done}/${m.total}</div></td><td class="nowrap">${hrs(m.hours)}</td>
  <td class="econ-only" style="width:120px">${m.consumed === null ? '<span class="mut">—</span>' : bar(Math.round(m.consumed * 100)) + `<div class="mut">${Math.round(m.consumed * 100)}% di ${eur0(p.budget)}</div>`}</td><td class="r econ-only">${eur0(m.invoiced)}</td></tr>`; }).join('')}</tbody></table>` : '<div class="empty">Nessun progetto. Crea il primo con “Nuovo progetto”.</div>'}`;
  $('fst').value = f.st;
  vProjects.rows = rows;
  $('fk').value = f.kind;
  $('fk').onchange = e => { f.kind = e.target.value; rerender(); };
  $('fq').oninput = e => { f.q = e.target.value; const pos = e.target.selectionStart; rerender(); const n = $('fq'); n.focus(); n.setSelectionRange(pos, pos); };
  $('fst').onchange = e => { f.st = e.target.value; rerender(); };
  document.querySelectorAll('[data-year]').forEach(a => a.onclick = () => { f.y = a.dataset.year; rerender(); });
}

function vProject(id) {
  const p = by('projects', id);
  if (!p) { $('view').innerHTML = '<div class="empty">Progetto non trovato</div>'; return; }
  const m = metrics(p), cl = by('clients', p.client_id);
  const tabs = { attivita: `Attività (${m.total})`, ore: `Ore (${DB.time_entries.filter(t => t.project_id === id).length})`, costi: `Costi (${DB.costs.filter(c => c.project_id === id).length})`, proforma: `Proforma (${m.pfs.length})`, info: 'Dettagli' };
  $('view').innerHTML = `<div class="bar"><h1>${esc(p.name)} ${badge(PSTAT, p.status)}</h1><a href="#/progetti">← Progetti</a>${p.status === 'preventivo' ? `<button class="btn primary econ-only" data-act="startProject" data-id="${id}">▶ Avvia progetto</button>` : ''}<button class="btn econ-only" data-act="dupProject" data-id="${id}">Duplica</button><button class="btn econ-only" data-act="nextYearProject" data-id="${id}" title="Duplica con le date spostate di un anno">Replica anno succ.</button><button class="btn econ-only" data-act="extendProject" data-id="${id}" title="Sposta la fine prevista all'anno successivo">Estendi</button><button class="btn econ-only" data-act="editProject" data-id="${id}">Modifica</button></div>
  <div class="mut" style="margin:-6px 0 12px">${esc(p.code || '')} ${p.kind ? '· ' + esc(p.kind) : ''} ${cl ? '· ' + esc(cl.name) : ''} ${p.manager ? '· Resp. ' + esc(p.manager) : ''} ${p.start_date || p.end_date ? '· ' + fdate(p.start_date) + ' → ' + fdate(p.end_date) : ''}</div>
  ${p.status === 'preventivo' ? `<div class="waitbox"><div><b>Progetto in attesa di conferma.</b> Ore e costi non sono ancora attivi: puoi preparare le attività e le proforma, poi avvialo quando è confermato.</div><button class="btn primary econ-only" data-act="startProject" data-id="${id}">▶ Avvia progetto</button></div>` : ''}
  <div class="grid g4">
    <div class="card kpi"><div class="l">Avanzamento</div><div class="v">${pct(m.done, m.total)}%</div><div class="s">${m.done}/${m.total} attività</div></div>
    <div class="card kpi"><div class="l">Ore lavorate<span class="collab-only"> (le mie)</span></div><div class="v">${hrs(m.hours)}</div><div class="s econ-only">valore ${eur0(m.workValue)} · costo ${eur0(m.hoursCost)}</div></div>
    <div class="card kpi econ-only"><div class="l">Esposto al cliente</div><div class="v">${p.budget ? eur0(p.budget) : '—'}</div><div class="s ${m.consumed > 1 ? 'bad' : ''}">${p.budget ? 'IVA incl. ' + eur0(plan(p).gross) + (m.consumed === null ? '' : ' · ') : ''}${m.consumed === null ? '' : 'consumato ' + Math.round(m.consumed * 100) + '% (ore + spese)'}</div></div>
    <div class="card kpi econ-only"><div class="l">Fatturato (proforma)</div><div class="v">${eur0(m.invoiced)}</div><div class="s">incassato ${eur0(m.collected)} · da incassare ${eur0(m.invoiced - m.collected)}</div></div>
    <div class="card kpi econ-only"><div class="l">Margine</div><div class="v ${m.margin < 0 ? 'late' : ''}">${eur0(m.margin)}</div><div class="s">costi ${eur0(m.internal)} (ore interne + ${m.extPlanned > m.expenses ? 'costi esterni previsti' : 'spese'})</div></div>
  </div>
  ${planCard(p)}
  <div class="tabs">${Object.entries(tabs).map(([k, v]) => `<a class="${k === projTab ? 'on' : ''} ${['costi', 'proforma'].includes(k) ? 'econ-only' : ''}" data-tab="${k}">${v}</a>`).join('')}</div><div id="tabBody"></div>`;
  const body = $('tabBody');
  if (projTab === 'attivita') body.innerHTML = kanban(id);
  else if (projTab === 'ore') body.innerHTML = timeTable(DB.time_entries.filter(t => t.project_id === id), id);
  else if (projTab === 'costi') body.innerHTML = costTable(id);
  else if (projTab === 'proforma') body.innerHTML = pfTable(m.pfs, id);
  else body.innerHTML = `<div class="card"><pre style="white-space:pre-wrap;font:inherit;margin:0">${esc(p.notes || 'Nessuna nota')}</pre>
    <p class="mut econ-only">Tariffa vendita: ${p.hourly_rate ? eur(p.hourly_rate) + '/h' : '—'} · Costo interno: ${p.cost_rate ? eur(p.cost_rate) + '/h' : '—'}</p></div>`;
}

function planCard(p) {
  const pl = plan(p); if (!pl.rows.length && !pl.quote && !pl.ext.length) return '';
  const actual = who => sum(DB.time_entries.filter(t => t.project_id === p.id && String(t.person || '').trim().toLowerCase() === String(who).trim().toLowerCase()), t => t.hours);
  return `<div class="card econ-only" style="margin-top:14px"><h2>Piano economico${p.status === 'preventivo' ? ' · previsione' : ''}</h2>
    <div style="display:flex;gap:28px;flex-wrap:wrap;align-items:flex-start">
    <div style="flex:2;min-width:340px"><table class="list" style="box-shadow:none"><thead><tr><th>Assegnato a</th><th class="r">Ore ipotizzate</th><th class="r">Ore effettive</th><th class="r">Costo orario</th><th class="r">Costo previsto</th></tr></thead><tbody>
    ${pl.rows.map(r => `<tr><td>${esc(r.person)}</td><td class="r">${hrs(r.hours)}</td><td class="r">${hrs(actual(r.person))}</td><td class="r">${r.rate ? eur(r.rate) : '<span class="mut" title="Nessuna tariffa">—</span>'}</td><td class="r">${eur(r.cost)}</td></tr>`).join('') || '<tr><td colspan="5" class="mut">Nessuna persona assegnata: aggiungila da Modifica.</td></tr>'}</tbody>
    <tfoot><tr><td>Totale</td><td class="r">${hrs(pl.hours)}</td><td class="r">${hrs(sum(pl.rows, r => actual(r.person)))}</td><td></td><td class="r">${eur(pl.cost)}</td></tr></tfoot></table>
    ${pl.ext.length ? `<table class="list" style="box-shadow:none;margin-top:12px"><thead><tr><th>Costi esterni previsti</th><th class="r">Importo</th></tr></thead><tbody>${pl.ext.map(x => `<tr><td>${esc(x.desc)}</td><td class="r">${eur(x.amount)}</td></tr>`).join('')}</tbody><tfoot><tr><td>Totale costi esterni</td><td class="r">${eur(pl.extCost)}</td></tr></tfoot></table>` : ''}</div>
    <table class="calc" style="flex:1;min-width:260px"><tr><td>Totale esposto al cliente (senza IVA)</td><td class="r"><b>${eur(pl.quote)}</b></td></tr>
      <tr><td>IVA ${pl.vat}%</td><td class="r">${eur(pl.vatAmt)}</td></tr><tr><td>Totale con IVA</td><td class="r"><b>${eur(pl.gross)}</b></td></tr>
      <tr><td>Costo previsto delle ore</td><td class="r">${eur(pl.cost)}</td></tr>${pl.extCost ? `<tr><td>Costi esterni previsti</td><td class="r">${eur(pl.extCost)}</td></tr>` : ''}
      <tr><td><b>Margine previsto</b></td><td class="r"><b class="${pl.margin < 0 ? 'late' : ''}">${eur(pl.margin)}</b>${pl.marginPct == null ? '' : ` <span class="mut">(${Math.round(pl.marginPct)}%)</span>`}</td></tr></table></div></div>`;
}
function kanban(pid) {
  const tasks = DB.tasks.filter(t => t.project_id === pid).sort((a, b) => (a.due_date || '9').localeCompare(b.due_date || '9'));
  return `<div class="bar"><button class="btn primary econ-only" data-act="newTask" data-pid="${pid}">+ Nuova attività</button><span class="mut">Trascina le schede tra le colonne per cambiare stato.</span></div>
  <div class="kanban">${Object.entries(TSTAT).map(([st, lbl]) => { const ts = tasks.filter(t => t.status === st); return `<div class="col" data-col="${st}"><h3>${lbl}<span class="mut">${ts.length}</span></h3>${ts.map(taskCard).join('')}</div>`; }).join('')}</div>`;
}
const taskCard = t => `<div class="tcard p-${t.priority}" draggable="${myTask(t)}" data-task="${t.id}" data-act="editTask" data-id="${t.id}"><b>${esc(t.title)}</b><div class="m">
  ${t.assignee ? `<span>👤 ${esc(t.assignee)}</span>` : ''}${t.due_date ? `<span class="${late(t.due_date, t.status) ? 'late' : ''}">📅 ${fdate(t.due_date)}</span>` : ''}${t.est_hours ? `<span>⏱ ${hrs(sum(DB.time_entries.filter(x => x.task_id === t.id), x => x.hours))} / ${hrs(t.est_hours)}</span>` : ''}</div></div>`;

const taskFields = pid => [
  { k: 'title', l: 'Attività', req: true, full: true },
  { k: 'project_id', l: 'Progetto', t: 'select', o: v => projectOpts(v || pid), req: true, full: true },
  { k: 'status', l: 'Stato', t: 'select', o: v => opts(TSTAT, v || 'da_fare') }, { k: 'priority', l: 'Priorità', t: 'select', o: v => opts(PRIO, v || 'media') },
  { k: 'assignee', l: 'Assegnata a', list: people }, { k: 'due_date', l: 'Scadenza', t: 'date' },
  { k: 'est_hours', l: 'Ore stimate', t: 'number' }, { k: 'notes', l: 'Note', t: 'textarea', full: true },
];
function editTaskStatus(t) {   // il collaboratore può solo cambiare lo stato delle proprie attività
  if (!t) return;
  if (!myTask(t)) return toast('Questa attività è assegnata a ' + t.assignee, true);
  formModal('Attività: ' + t.title, [{ k: 'status', l: 'Stato', t: 'select', o: v => opts(TSTAT, v || 'da_fare'), full: true }], { status: t.status },
    async o => { await save('tasks', { id: t.id, status: o.status }); rerender(); });
}
const editTask = (t, pid) => !econ() ? editTaskStatus(t) : formModal(t ? 'Modifica attività' : 'Nuova attività', taskFields(pid), t || { status: 'da_fare', priority: 'media', project_id: pid },
  async o => { await save('tasks', { ...o, id: t?.id }); rerender(); }, t && (async () => { await del('tasks', t.id); rerender(); }));

// ---------- Attività (tutte) ----------
function vTasks() {
  const f = vTasks.f || (vTasks.f = { st: 'aperte', who: '', pid: '' });
  const rows = DB.tasks.filter(t => (f.st === 'aperte' ? t.status !== 'fatto' : f.st === 'tutte' || t.status === f.st) && (!f.who || t.assignee === f.who) && (!f.pid || t.project_id === Number(f.pid)))
    .sort((a, b) => (a.due_date || '9').localeCompare(b.due_date || '9'));
  $('view').innerHTML = `<div class="bar"><h1>Attività</h1>
    <select id="fst"><option value="aperte">Aperte</option><option value="tutte">Tutte</option>${opts(TSTAT)}</select>
    <select id="fwho"><option value="">Tutti gli assegnatari</option>${peopleAll().map(x => `<option ${x === f.who ? 'selected' : ''}>${esc(x)}</option>`).join('')}</select>
    <select id="fpid">${projectOpts(f.pid, 'Tutti i progetti')}</select>
    <button class="btn primary econ-only" data-act="newTask">+ Nuova attività</button></div>
  ${rows.length ? `<table class="list"><thead><tr><th>Scadenza</th><th>Attività</th><th>Progetto</th><th>Assegnata a</th><th>Priorità</th><th>Stato</th><th>Ore (reali/stim.)</th></tr></thead><tbody>
  ${rows.map(t => { const p = by('projects', t.project_id); return `<tr class="click" data-act="editTask" data-id="${t.id}"><td class="nowrap ${late(t.due_date, t.status) ? 'late' : ''}">${fdate(t.due_date)}</td><td><b>${esc(t.title)}</b></td><td>${esc(p ? projLabel(p) : '')}</td><td>${esc(t.assignee || '')}</td><td>${badge(PRIO, t.priority)}</td><td>${badge(TSTAT, t.status)}</td><td class="nowrap">${hrs(sum(DB.time_entries.filter(x => x.task_id === t.id), x => x.hours))}${t.est_hours ? ' / ' + hrs(t.est_hours) : ''}</td></tr>`; }).join('')}</tbody></table>` : '<div class="empty">Nessuna attività</div>'}`;
  $('fst').value = f.st;
  $('fst').onchange = e => { f.st = e.target.value; rerender(); }; $('fwho').onchange = e => { f.who = e.target.value; rerender(); }; $('fpid').onchange = e => { f.pid = e.target.value; rerender(); };
}

// ---------- Ore ----------
const timeFields = pid => [
  { k: 'date', l: 'Data', t: 'date', req: true }, { k: 'hours', l: 'Ore', t: 'number', req: true },
  { k: 'project_id', l: 'Progetto', t: 'select', o: v => projectOpts(v || pid, undefined, true), req: true, full: true },
  { k: 'task_id', l: 'Attività (facoltativa)', t: 'select', full: true, o: v => arrOpts(DB.tasks.map(t => [t.id, (by('projects', t.project_id)?.name || '') + ' › ' + t.title]), v, '— nessuna —') },
  ...(econ() ? [{ k: 'person', l: 'Persona', list: people, full: true }] : []), { k: 'note', l: 'Note', t: 'textarea', full: true },
];
const editTime = (t, pid) => formModal(t ? 'Modifica ore' : 'Registra ore', timeFields(pid), t || { date: today(), project_id: pid, person: localStorage.getItem('lastPerson') || USER },
  async o => { if (o.person) localStorage.setItem('lastPerson', o.person); await save('time_entries', { ...o, id: t?.id }); rerender(); },
  t && (async () => { await del('time_entries', t.id); rerender(); }));

function timeTable(rows, pid) {
  rows = [...rows].sort((a, b) => cmpStr(b.date, a.date));
  const per = {}; rows.forEach(t => { const k = t.person || '—'; const o = per[k] ||= { h: 0, c: 0 }; o.h += num(t.hours); o.c += entryCost(t); });
  const summary = rows.length ? `<div class="econ-only mut" style="margin:0 0 10px">${Object.entries(per).map(([k, v]) => `<b>${esc(k)}</b>: ${hrs(v.h)} · ${eur(v.c)}`).join(' &nbsp;|&nbsp; ')}</div>` : '';
  return `<div class="bar">${pid && by('projects', pid)?.status === 'preventivo' ? '<span class="mut">Progetto in attesa: avvialo per registrare le ore.</span>' : `${pid ? `<button class="btn primary" data-act="newTime" data-pid="${pid}">+ Registra ore</button>` : ''}<button class="btn" data-act="bulkTime" data-pid="${pid || ''}">Ore su più giorni (calendario)</button>`}</div>` + summary + (rows.length ? `<table class="list"><thead><tr><th>Data</th>${pid ? '' : '<th>Progetto</th>'}<th>Persona</th><th>Attività</th><th>Note</th><th class="r">Ore</th><th class="r econ-only">Costo</th></tr></thead><tbody>
  ${rows.map(t => { const p = by('projects', t.project_id); return `<tr class="click" data-act="editTime" data-id="${t.id}"><td class="nowrap">${fdate(t.date)}</td>${pid ? '' : `<td>${esc(p ? projLabel(p) : '')}</td>`}<td>${esc(t.person || '')}</td><td>${esc(by('tasks', t.task_id)?.title || '')}</td><td>${esc(t.note || '')}</td><td class="r">${hrs(t.hours)}</td><td class="r econ-only nowrap">${t.cost_rate == null && !num(by('projects', t.project_id)?.cost_rate) ? '<span class="mut" title="Nessuna tariffa per questa persona">—</span>' : eur(entryCost(t))}</td></tr>`; }).join('')}</tbody>
  <tfoot><tr><td colspan="${pid ? 4 : 5}">Totale</td><td class="r">${hrs(sum(rows, t => t.hours))}</td><td class="r econ-only">${eur(sum(rows, entryCost))}</td></tr></tfoot></table>` : '<div class="empty">Nessuna ora registrata</div>');
}
function vTime() {
  const f = vTime.f || (vTime.f = { m: today().slice(0, 7), who: '', pid: '' });
  const rows = DB.time_entries.filter(t => (!f.m || t.date.startsWith(f.m)) && (!f.who || t.person === f.who) && (!f.pid || t.project_id === Number(f.pid)));
  $('view').innerHTML = `<div class="bar"><h1>Ore</h1><input type="month" id="fm" value="${f.m}">
    <select id="fwho" class="econ-only"><option value="">Tutte le persone</option>${peopleAll().map(x => `<option ${x === f.who ? 'selected' : ''}>${esc(x)}</option>`).join('')}</select>
    <select id="fpid">${projectOpts(f.pid, 'Tutti i progetti')}</select>
    <button class="btn" data-act="exportTime">Esporta CSV</button><button class="btn primary" data-act="newTime">+ Registra ore</button></div>${timeTable(rows)}`;
  $('fm').onchange = e => { f.m = e.target.value; rerender(); }; $('fwho').onchange = e => { f.who = e.target.value; rerender(); }; $('fpid').onchange = e => { f.pid = e.target.value; rerender(); };
  vTime.rows = rows;
}

// ---------- Costi ----------
const editCost = (c, pid) => formModal(c ? 'Modifica costo' : 'Nuovo costo', [
  { k: 'date', l: 'Data', t: 'date', req: true }, { k: 'amount', l: 'Importo (€)', t: 'number', req: true },
  { k: 'description', l: 'Descrizione', full: true }, { k: 'supplier', l: 'Fornitore', full: true }], c || { date: today(), project_id: pid },
  async o => { await save('costs', { ...o, project_id: c?.project_id || pid, id: c?.id }); rerender(); }, c && (async () => { await del('costs', c.id); rerender(); }));
function costTable(pid) {
  const rows = DB.costs.filter(c => c.project_id === pid).sort((a, b) => cmpStr(b.date, a.date));
  const ext = (by('projects', pid)?.ext_costs || []).filter(x => x.desc);
  const extBox = ext.length ? `<div class="card econ-only" style="margin-bottom:14px"><h2>Costi esterni previsti</h2><table class="list" style="box-shadow:none"><tbody>${ext.map(x => `<tr><td>${esc(x.desc)}</td><td class="r">${eur(x.amount)}</td></tr>`).join('')}</tbody><tfoot><tr><td>Totale previsto</td><td class="r">${eur(sum(ext, x => x.amount))}</td></tr></tfoot></table><div class="mut" style="margin-top:6px">Sono una previsione inserita nel progetto (Modifica). Contano nel margine finché le spese reali qui sotto non le superano.</div></div>` : '';
  return extBox + `<div class="bar">${by('projects', pid)?.status === 'preventivo' ? '<span class="mut">Progetto in attesa: avvialo per registrare i costi.</span>' : `<button class="btn primary" data-act="newCost" data-pid="${pid}">+ Nuovo costo</button>`}</div>` + (rows.length ? `<table class="list"><thead><tr><th>Data</th><th>Descrizione</th><th>Fornitore</th><th class="r">Importo</th></tr></thead><tbody>
  ${rows.map(c => `<tr class="click" data-act="editCost" data-id="${c.id}"><td class="nowrap">${fdate(c.date)}</td><td>${esc(c.description || '')}</td><td>${esc(c.supplier || '')}</td><td class="r">${eur(c.amount)}</td></tr>`).join('')}</tbody>
  <tfoot><tr><td colspan="3">Totale spese</td><td class="r">${eur(sum(rows, c => c.amount))}</td></tr></tfoot></table>` : '<div class="empty">Nessuna spesa registrata (fornitori, trasferte, licenze…)</div>');
}

// ---------- Clienti ----------
const clientFields = () => [
  { k: 'name', l: 'Ragione sociale', req: true, full: true }, { k: 'piva', l: 'P.IVA' }, { k: 'cf', l: 'Codice fiscale' },
  { k: 'address', l: 'Indirizzo' }, { k: 'civ', l: 'Civico' }, { k: 'cap', l: 'CAP' }, { k: 'city', l: 'Comune' }, { k: 'prov', l: 'Provincia' }, { k: 'country', l: 'Nazione' },
  { k: 'sdi', l: 'Codice destinatario SDI' }, { k: 'pec', l: 'PEC' }, { k: 'email', l: 'Email' }, { k: 'phone', l: 'Telefono' }, { k: 'notes', l: 'Note', t: 'textarea', full: true }];
// modulo cliente riutilizzabile: onDone(riga) viene chiamato dopo il salvataggio (anche da dentro il modulo di un progetto)
const clientModal = (c, onDone) => formModal(c ? 'Modifica cliente' : 'Nuovo cliente', clientFields(), c || { country: 'IT' },
  async o => { const row = await save('clients', { ...o, id: c?.id }); onDone?.(row); },
  c && (async () => { await del('clients', c.id); rerender(); }));
const editClient = c => clientModal(c, () => rerender());
function vClients() {
  const rows = [...DB.clients].sort((a, b) => cmpStr(a.name, b.name));
  $('view').innerHTML = `<div class="bar"><h1>Clienti</h1><button class="btn primary" data-act="newClient">+ Nuovo cliente</button></div>` + (rows.length ? `<table class="list"><thead><tr><th>Cliente</th><th>P.IVA</th><th>Contatti</th><th>Progetti</th><th class="r">Fatturato</th></tr></thead><tbody>
  ${rows.map(c => { const ps = DB.projects.filter(p => p.client_id === c.id); return `<tr class="click" data-act="editClient" data-id="${c.id}"><td><b>${esc(c.name)}</b><div class="mut">${esc([c.city, c.prov].filter(Boolean).join(' '))}</div></td><td>${esc(c.piva || '')}</td><td>${esc(c.email || c.pec || '')}<div class="mut">${esc(c.phone || '')}</div></td><td>${ps.length}</td><td class="r">${eur0(sum(DB.proformas.filter(f => f.client_id === c.id), f => f.imponibile))}</td></tr>`; }).join('')}</tbody></table>` : '<div class="empty">Nessun cliente</div>');
}

// ---------- Proforma: elenco ----------
function pfTable(rows, pid) {
  rows = [...rows].sort((a, b) => cmpStr(b.date + b.number, a.date + a.number));
  return `<div class="bar">${pid ? `<a class="btn primary" style="text-decoration:none" href="#/proforma/new?project=${pid}">+ Nuova proforma</a>` : ''}</div>` + (rows.length ? `<table class="list"><thead><tr><th>Numero</th><th>Data</th><th>Cliente</th>${pid ? '' : '<th>Progetto</th>'}<th>Scadenza</th><th>Stato</th><th class="r">Imponibile</th><th class="r">Totale</th></tr></thead><tbody>
  ${rows.map(f => `<tr class="click${f.status === 'rifiutata' ? ' pf-rej' : ''}" data-go="#/proforma/${f.id}"><td><b>${esc(f.number)}</b></td><td>${fdate(f.date)}</td><td>${esc(by('clients', f.client_id)?.name || f.doc?.c_nome || '')}</td>${pid ? '' : `<td>${esc(by('projects', f.project_id)?.name || '')}</td>`}
  <td class="nowrap ${f.status === 'emessa' && late(f.due_date, 'x') ? 'late' : ''}">${fdate(f.due_date)}</td><td><select data-pfstatus="${f.id}" onclick="event.stopPropagation()">${opts(FSTAT, f.status || 'emessa')}</select>${f.status_date ? `<div class="mut">${fdate(f.status_date)}</div>` : ''}</td><td class="r">${eur(f.imponibile)}</td><td class="r">${eur(f.totale)}</td></tr>`).join('')}</tbody>
  <tfoot><tr><td colspan="${pid ? 5 : 6}">Totale</td><td class="r">${eur(sum(rows, f => f.imponibile))}</td><td class="r">${eur(sum(rows, f => f.totale))}</td></tr></tfoot></table>` : '<div class="empty">Nessuna proforma</div>');
}
function vProformas(id) {
  if (id) return vPfEditor(id);
  const f = vProformas.f || (vProformas.f = { q: '', y: today().slice(0, 4), st: '' });
  const years = [...new Set([today().slice(0, 4), ...DB.proformas.map(x => (x.date || '').slice(0, 4)).filter(Boolean)])].sort().reverse();
  const rows = DB.proformas.filter(x => (!f.q || (x.number + ' ' + (x.doc?.c_nome || '')).toLowerCase().includes(f.q.toLowerCase())) && (!f.y || (x.date || '').startsWith(f.y)) && (!f.st || (x.status || 'emessa') === f.st));
  const tot = fn => sum(rows.filter(fn), x => x.totale);
  vProformas.rows = rows;
  $('view').innerHTML = `<div class="bar"><h1>Fatture proforma</h1><input id="fq" placeholder="Cerca numero o cliente…" value="${esc(f.q)}">
    <select id="fs"><option value="">Tutti gli stati</option>${opts(FSTAT, f.st)}</select>
    <button class="btn" data-act="exportPf">Esporta CSV</button><a class="btn primary" style="text-decoration:none" href="#/proforma/new">+ Nuova proforma</a></div>
    <div class="tabs" style="margin-top:0">${years.map(y => `<a data-year="${y}" class="${y === f.y ? 'on' : ''}">${y} <span class="mut">(${DB.proformas.filter(x => (x.date || '').startsWith(y)).length})</span></a>`).join('')}<a data-year="" class="${f.y === '' ? 'on' : ''}">Tutti gli anni</a></div>
    <div class="grid g4" style="margin-bottom:12px"><div class="card kpi"><div class="l">Proforma</div><div class="v">${rows.length}</div></div>
    <div class="card kpi"><div class="l">Totale ideale</div><div class="v">${eur0(tot(() => true))}</div><div class="s">tutte le proforma, anche non accettate</div></div>
    <div class="card kpi"><div class="l">Totale emesso</div><div class="v">${eur0(tot(x => x.status === 'fatturata'))}</div><div class="s">solo quelle in stato Fatturata</div></div>
    <div class="card kpi"><div class="l">Incassati (pagate)</div><div class="v">${eur0(tot(x => x.status === 'pagata'))}</div></div>
    <div class="card kpi"><div class="l">Da incassare</div><div class="v">${eur0(tot(x => x.status !== 'pagata' && x.status !== 'rifiutata'))}</div></div>
    <div class="card kpi"><div class="l">Non accettate</div><div class="v">${eur0(tot(x => x.status === 'rifiutata'))}</div><div class="s">${rows.filter(x => x.status === 'rifiutata').length} proforma</div></div></div>` + pfTable(rows);
  $('fq').oninput = e => { f.q = e.target.value; const pos = e.target.selectionStart; rerender(); const n = $('fq'); n.focus(); n.setSelectionRange(pos, pos); };
  document.querySelectorAll('[data-year]').forEach(a => a.onclick = () => { f.y = a.dataset.year; rerender(); }); $('fs').onchange = e => { f.st = e.target.value; rerender(); };
}

// ---------- Proforma: editor ----------
const NATURE = [['N1', 'N1 - Escluse art.15'], ['N2.1', 'N2.1 - Non soggette art.7'], ['N2.2', 'N2.2 - Non soggette altri casi'], ['N3.2', 'N3.2 - Non imp. cessioni intracomunitarie (art. 41 DL 331/93)'], ['N3.5', "N3.5 - Non imp. dichiarazioni d'intento"], ['N4', 'N4 - Esenti'], ['N6.9', 'N6.9 - Reverse charge altri casi']];
const PF_IDS = ['number', 'date', 'due_date', 'c_nome', 'c_piva', 'c_cf', 'c_ind', 'c_civ', 'c_cap', 'c_com', 'c_prov', 'c_naz', 'c_sdi', 'c_pec', 'c_email', 'p_mod', 'esig', 'note', 'lang', 'c_tipo', 'cdc_cod', 'cdc'];
let pf = null; // { id, client_id, project_id, doc }
const DOC_TIPI = [['ordine', 'Dati ordine acquisto'], ['contratto', 'Dati contratto'], ['convenzione', 'Dati convenzione'], ['ricezione', 'Dati ricezione'], ['fatture', 'Fatture collegate']];
const DOC_TAG = { ordine: 'DatiOrdineAcquisto', contratto: 'DatiContratto', convenzione: 'DatiConvenzione', ricezione: 'DatiRicezione', fatture: 'DatiFattureCollegate' };
const newDoc = () => ({ tipo: 'ordine', numero: '', data: '', voce: '', comm: '', cig: '', cup: '', righe: 'Tutte' });
const newLine = () => ({ desc: '', qty: 1, price: 0, disc: 0, iva: 22, natura: 'N2.2' });
const pfSerie = n => { const p = S.prefissoNumero, t = String(n || ''); return t.startsWith(p + ' VE ') ? p + ' VE' : t.startsWith(p + ' PA ') ? p + ' PA' : p; };
function nextNumber(serie = S.prefissoNumero, yy = String(new Date().getFullYear()).slice(2)) {
  let max = 0;
  DB.proformas.forEach(f => { const m = String(f.number).match(/^(.+) (\d+)\/(\d+)$/); if (m && m[1] === serie && m[3] === yy) max = Math.max(max, parseInt(m[2], 10)); });
  return `${serie} ${max + 1}/${yy}`;
}
function clientToDoc(c) { return c ? { c_nome: c.name, c_piva: c.piva || '', c_cf: c.cf || '', c_ind: c.address || '', c_civ: c.civ || '', c_cap: c.cap || '', c_com: c.city || '', c_prov: c.prov || '', c_naz: c.country || 'IT', c_sdi: c.sdi || '', c_pec: c.pec || '', c_email: c.email || '' } : {}; }
function vPfEditor(id) {
  const q = new URLSearchParams(location.hash.split('?')[1] || '');
  if (id === 'new') {
    const proj = by('projects', q.get('project')), cl = by('clients', proj?.client_id);
    const lines = [newLine()];
    if (proj) { const h = sum(DB.time_entries.filter(t => t.project_id === proj.id), t => t.hours); lines[0] = { ...newLine(), desc: `Attività di consulenza – ${proj.name}`, qty: r2(h) || 1, price: num(proj.hourly_rate) }; }
    pf = { id: null, client_id: cl?.id || '', project_id: proj?.id || '', doc: { number: nextNumber(), date: today(), due_date: addDays(today(), 30), c_naz: 'IT', p_mod: 'MP05', esig: 'I', note: '', ...clientToDoc(cl), lines } };
  } else {
    const f = by('proformas', id); if (!f) { $('view').innerHTML = '<div class="empty">Proforma non trovata</div>'; return; }
    pf = { id: f.id, client_id: f.client_id || '', project_id: f.project_id || '', doc: JSON.parse(JSON.stringify(f.doc || {})) };
    pf.doc.number = f.number; pf.doc.date = f.date; pf.doc.due_date = f.due_date; pf.doc.lines ||= [newLine()];
  }
  pf.doc.docs ||= (pf.doc.c_ord || pf.doc.c_cig || pf.doc.c_cup) ? [{ ...newDoc(), numero: pf.doc.c_ord || '', cig: pf.doc.c_cig || '', cup: pf.doc.c_cup || '' }] : [];
  const d = pf.doc, v = k => esc(d[k] ?? '');
  $('view').innerHTML = `<div class="bar"><h1>${pf.id ? 'Proforma ' + esc(d.number) : 'Nuova proforma'}</h1><a href="#/proforma">← Elenco</a>
    <button class="btn primary" data-act="pfSave">Salva</button><button class="btn" data-act="pfPrint">Stampa / Salva PDF</button><button class="btn" data-act="pfXml">Scarica XML (Aruba)</button><button class="btn light" data-act="pfJson">Salva JSON</button><button class="btn light" data-act="pfLoadJson">Apri JSON</button><input type="file" id="pfFile" accept=".json" hidden>${pf.id ? '<button class="btn danger" data-act="pfDelete">Elimina</button>' : ''}</div>
  <div class="pf"><div class="pf-form">
    <div class="row"><div><label>Serie</label><select id="pfSerie">${[S.prefissoNumero, S.prefissoNumero + ' VE', S.prefissoNumero + ' PA'].map(x => `<option${pfSerie(d.number) === x ? ' selected' : ''}>${x}</option>`).join('')}</select></div><div><label>Numero</label><input data-f="number" value="${v('number')}"></div></div>
    <div class="row"><div><label>Lingua documento</label><select data-f="lang">${arrOpts([['it', 'Italiano'], ['en', 'English']], d.lang || 'it')}</select></div><div><label>Data</label><input type="date" data-f="date" value="${v('date')}"></div><div><label>Scadenza</label><input type="date" data-f="due_date" value="${v('due_date')}"></div></div>
    <label>Progetto collegato</label><select id="pfProject">${projectOpts(pf.project_id, '— nessuno —')}</select>
    <h2>Cliente</h2><label>Cliente in anagrafica (compila i dati)</label><select id="pfClient">${clientOpts(pf.client_id)}</select>
    <div class="row" style="align-items:end"><div style="flex:3"><label>Ragione sociale *</label><input data-f="c_nome" value="${v('c_nome')}"></div><button class="btn light sm" data-act="pfSaveClient" style="flex:0 0 auto;margin-bottom:2px">Salva cliente</button></div>
    <div class="row"><div><label>P.IVA</label><input data-f="c_piva" value="${v('c_piva')}"></div><div><label>Cod. fiscale</label><input data-f="c_cf" value="${v('c_cf')}"></div></div>
    <div class="row"><div style="flex:3"><label>Indirizzo</label><input data-f="c_ind" value="${v('c_ind')}"></div><div><label>Civico</label><input data-f="c_civ" value="${v('c_civ')}"></div></div>
    <div class="row"><div><label>CAP</label><input data-f="c_cap" value="${v('c_cap')}"></div><div style="flex:2"><label>Comune</label><input data-f="c_com" value="${v('c_com')}"></div><div><label>Prov.</label><input data-f="c_prov" maxlength="2" value="${v('c_prov')}"></div><div><label>Naz.</label><input data-f="c_naz" maxlength="2" value="${v('c_naz')}"></div></div>
    <label>Tipo cliente</label><select data-f="c_tipo">${arrOpts([['privato', 'Privato'], ['pa', 'Pubblica Amministrazione PA']], d.c_tipo || 'privato')}</select>
    <div id="pfPaBox" style="display:${d.c_tipo === 'pa' ? 'block' : 'none'}"><div class="mut" style="font-size:11.5px;margin-top:4px">Per la PA il Codice destinatario è il codice univoco ufficio IPA (6 caratteri). Esigibilità IVA impostata su Split payment.</div></div>
    <div class="row"><div><label>Cod. destinatario</label><input data-f="c_sdi" maxlength="7" value="${v('c_sdi')}"></div><div><label>PEC</label><input data-f="c_pec" value="${v('c_pec')}"></div></div>
    <label>Email di riferimento / Contatti (opzionale)</label><input data-f="c_email" value="${v('c_email')}"><div class="mut" style="font-size:11.5px;margin-top:4px">Non entra nell'XML (il tracciato FatturaPA non la prevede per il cliente): inseriscila anche in Aruba, nel campo Contatti dell'anagrafica cliente.</div>
    <h2>Righe</h2><div id="pfLines"></div><button class="btn light sm" data-act="pfAddLine">+ Aggiungi riga</button>
    ${pf.project_id ? '<button class="btn light sm" data-act="pfHours">Importa ore progetto</button>' : ''}
    <h2>Pagamento</h2><div class="row"><div><label>Modalità</label><select data-f="p_mod">${arrOpts([['MP05', 'Bonifico'], ['MP08', 'Carta'], ['MP12', 'RIBA'], ['MP19', 'SEPA DD']], d.p_mod)}</select></div>
    <div><label>Esigibilità IVA</label><select data-f="esig">${arrOpts([['I', 'Immediata'], ['D', 'Differita'], ['S', 'Split payment']], d.esig)}</select></div></div>
    <h2>Dati aggiuntivi</h2><div class="mut" style="font-size:11.5px">Documenti correlati (ordine, contratto, convenzione…)</div><div id="pfDocs"></div><button class="btn light sm" data-act="pfAddDoc">+ Aggiungi documento</button>
    <label>Centro di costo</label><input data-f="cdc_cod" maxlength="60" value="${v('cdc_cod')}">
    <label>Descrizione</label><textarea data-f="cdc">${v('cdc')}</textarea>
    <label>Note</label><textarea data-f="note">${v('note')}</textarea>
  </div><div class="pf-prev" id="pfPreview"></div></div>`;
  pfLines(); pfDocs(); pfRender();
}
function vPfEditorRefresh() {
  PF_IDS.forEach(k => { const i = document.querySelector(`[data-f="${k}"]`); if (i) i.value = pf.doc[k] ?? ''; });
  pfLines(); pfDocs(); pfRender();
}
function pfDocs() {
  const a = pf.doc.docs ||= [];
  $('pfDocs').innerHTML = a.map((x, i) => `<div class="pfline"><button class="del" data-act="pfDelDoc" data-i="${i}" title="Elimina">×</button>
    <label>Tipo doc.</label><select data-di="${i}" data-dk="tipo">${arrOpts(DOC_TIPI, x.tipo)}</select>
    <div class="row"><div><label>Numero doc.</label><input data-di="${i}" data-dk="numero" value="${esc(x.numero)}"></div><div><label>Data doc.</label><input type="date" data-di="${i}" data-dk="data" value="${esc(x.data)}"></div></div>
    <div class="row"><div><label>ID voce doc.</label><input data-di="${i}" data-dk="voce" value="${esc(x.voce)}"></div><div><label>Cod. comm./conv.</label><input data-di="${i}" data-dk="comm" value="${esc(x.comm)}"></div></div>
    <div class="row"><div><label>CIG</label><input data-di="${i}" data-dk="cig" maxlength="15" value="${esc(x.cig)}"></div><div><label>CUP</label><input data-di="${i}" data-dk="cup" maxlength="15" value="${esc(x.cup)}"></div><div><label>Rif. righe</label><input data-di="${i}" data-dk="righe" placeholder="Tutte o 1,2" value="${esc(x.righe)}"></div></div></div>`).join('');
}
function pfLines() {
  $('pfLines').innerHTML = pf.doc.lines.map((l, i) => `<div class="pfline"><button class="del" data-act="pfDelLine" data-i="${i}" title="Elimina riga">×</button>
    <label>Descrizione</label><input data-li="${i}" data-lk="desc" value="${esc(l.desc)}">
    <div class="row"><div><label>Quantità</label><input data-li="${i}" data-lk="qty" value="${esc(l.qty)}"></div><div><label>Prezzo €</label><input data-li="${i}" data-lk="price" value="${esc(l.price)}"></div><div><label>Sconto %</label><input data-li="${i}" data-lk="disc" value="${esc(l.disc || '')}" placeholder="0"></div>
    <div><label>IVA %</label><select data-li="${i}" data-lk="iva">${[22, 10, 5, 4, 0].map(x => `<option ${+l.iva === x ? 'selected' : ''}>${x}</option>`).join('')}</select></div></div>
    ${+l.iva === 0 ? `<label>Natura (IVA 0)</label><select data-li="${i}" data-lk="natura">${arrOpts(NATURE, l.natura)}</select>` : ''}</div>`).join('');
}
function pfCalc(d) {
  const rows = d.lines.filter(l => String(l.desc).trim() || num(l.price)).map(l => ({ ...l, q: num(l.qty), p: num(l.price), d: Math.min(100, Math.max(0, num(l.disc))), tot: r2(num(l.qty) * num(l.price) * (1 - Math.min(100, Math.max(0, num(l.disc))) / 100)), iva: +l.iva }));
  const g = {}; rows.forEach(r => { const k = r.iva + '|' + (r.iva === 0 ? r.natura : ''); (g[k] ||= { iva: r.iva, natura: r.iva === 0 ? r.natura : '', imp: 0 }).imp += r.tot; });
  const riep = Object.values(g).map(x => ({ ...x, imp: r2(x.imp), tax: r2(x.imp * x.iva / 100) }));
  const imponibile = r2(sum(riep, x => x.imp)), iva = r2(sum(riep, x => x.tax));
  return { rows, riep, imponibile, iva, totale: r2(imponibile + iva) };
}
const PF_L = {
  it: { title: 'FATTURA PROFORMA', nr: 'nr.', del: 'del', supplier: 'FORNITORE', client: 'CLIENTE', vat: 'P.IVA', cf: 'C.F.', tel: 'Telefono', admin: 'Riferimento amministrazione', sdi: 'Codice destinatario', ipa: 'Codice univoco ufficio (IPA)', addl: 'Dati aggiuntivi', cdcc: 'CENTRO DI COSTO', cdcd: 'DESCRIZIONE', rel: 'Documenti correlati', dtype: 'TIPO DOC.', dnum: 'NUMERO DOC.', ddate: 'DATA DOC.', dvoce: 'ID VOCE DOC.', dcomm: 'COD. COMM./CONV.', drows: 'RIF. RIGHE FATT.', dt: { ordine: 'Dati ordine acquisto', contratto: 'Dati contratto', convenzione: 'Dati convenzione', ricezione: 'Dati ricezione', fatture: 'Fatture collegate' }, email: 'Email', items: 'Prodotti e servizi', n: 'NR', desc: 'DESCRIZIONE', qty: "QUANTITA'", price: 'PREZZO', disc: 'SCONTO', amount: 'IMPORTO', vatShort: 'IVA', nature: 'NATURA IVA', payment: 'Metodo di pagamento', inst: 'NR RATA', mode: 'MODALITÀ', pay: 'PAGAMENTO', bank: 'BANCA', due: 'DATA SCADENZA', mods: { MP05: 'Bonifico', MP08: 'Carta', MP12: 'RIBA', MP19: 'SEPA DD' }, single: 'Pagamento in unica soluzione', regime: 'Regime fiscale', regimeU: 'REGIME FISCALE', ord: 'Ordinario', vatSum: 'Riepilogo IVA', natureS: 'NATURA', taxable: 'IMPONIBILE', tax: 'IMPOSTA', calc: 'Calcolo fattura', goods: 'Importo prodotti o servizi', totTaxable: 'Totale imponibile', totVat: 'Totale IVA', totDoc: 'Totale documento', net: 'Netto a pagare', notes: 'Note', foot: 'Fattura proforma priva di valore fiscale - non costituisce documento valido ai fini IVA. La fattura elettronica sarà emessa al momento del pagamento/prestazione.' },
  en: { title: 'PROFORMA INVOICE', nr: 'no.', del: 'dated', supplier: 'SUPPLIER', client: 'CUSTOMER', vat: 'VAT no.', cf: 'Tax code', tel: 'Phone', admin: 'Administration contact', sdi: 'Recipient code', ipa: 'IPA office code', addl: 'Additional data', cdcc: 'COST CENTER', cdcd: 'DESCRIPTION', rel: 'Related documents', dtype: 'DOC. TYPE', dnum: 'DOC. NO.', ddate: 'DOC. DATE', dvoce: 'DOC. ITEM ID', dcomm: 'ORDER/CONV. CODE', drows: 'INVOICE LINES', dt: { ordine: 'Purchase order', contratto: 'Contract', convenzione: 'Agreement', ricezione: 'Receipt', fatture: 'Related invoices' }, email: 'Email', items: 'Products and services', n: 'NO.', desc: 'DESCRIPTION', qty: 'QUANTITY', price: 'PRICE', disc: 'DISCOUNT', amount: 'AMOUNT', vatShort: 'VAT', nature: 'VAT NATURE', payment: 'Payment method', inst: 'INST. NO.', mode: 'METHOD', pay: 'PAYMENT', bank: 'BANK', due: 'DUE DATE', mods: { MP05: 'Bank transfer', MP08: 'Card', MP12: 'Ri.Ba.', MP19: 'SEPA Direct Debit' }, single: 'Single payment', regime: 'Tax regime', regimeU: 'TAX REGIME', ord: 'Ordinary', vatSum: 'VAT summary', natureS: 'NATURE', taxable: 'TAXABLE AMOUNT', tax: 'VAT AMOUNT', calc: 'Invoice calculation', goods: 'Products or services amount', totTaxable: 'Total taxable amount', totVat: 'Total VAT', totDoc: 'Total amount', net: 'Net amount due', notes: 'Notes', foot: 'Proforma invoice with no fiscal value - not a valid document for VAT purposes. The electronic invoice will be issued upon payment/performance of the service.' }
};
function pfRender() {
  const d = pf.doc, c = pfCalc(d), cli = (d.c_nome || '').trim(), cdcOn = !!((d.cdc_cod || '').trim() || (d.cdc || '').trim()), docs = (d.docs || []).filter(x => x.numero || x.cig || x.cup || x.comm || x.voce), hasD = c.rows.some(r => r.d > 0), L = PF_L[d.lang === 'en' ? 'en' : 'it'], loc = d.lang === 'en' ? 'en-GB' : 'it-IT', eur = n => num(n).toLocaleString(loc, { minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: 'always' }) + ' €';
  $('pfPreview').innerHTML = `<div class="page">
    <div class="doc-head"><div class="logo"><img src="${esc(S.logo)}" alt="Mindly"></div><div class="doc-title"><b>${L.title}</b><span>${L.nr} ${esc(d.number)} ${L.del} ${fdate(d.date)}</span></div></div>
    <div class="parties"><div><h3>${L.supplier}</h3><b>${esc(S.denominazione)}</b><br>${L.vat}: IT${esc(S.piva)}<br>${L.cf}: ${esc(S.cf)}<br>${esc(S.indirizzo)}<br>${esc(S.cap)} - ${esc(S.comune)} (${esc(S.provincia)}) - ${esc(S.nazione)}<br>${L.tel}: ${esc(S.telefono)}<br>${esc(S.email)}<br>${L.admin}:<br>${esc(S.riferimentoAmministrazione)}</div>
    <div class="cli"><h3>${L.client}</h3>${cli ? `<b>${esc(cli)}</b><br>` : ''}${d.c_piva ? `${L.vat}: ${esc(d.c_naz || 'IT')}${esc(d.c_piva)}<br>` : ''}${d.c_cf ? `${L.cf}: ${esc(d.c_cf)}<br>` : ''}
      ${esc(d.c_ind)}${d.c_civ ? ', ' + esc(d.c_civ) : ''}<br>${esc(d.c_cap)} - ${esc(d.c_com)}${d.c_prov ? ` (${esc(d.c_prov.toUpperCase())})` : ''} - ${esc(d.c_naz)}${d.c_sdi ? `<br>${d.c_tipo === 'pa' ? L.ipa : L.sdi}: ${esc(d.c_sdi)}` : ''}${d.c_pec ? `<br>PEC: ${esc(d.c_pec)}` : ''}${d.c_email ? `<br>${L.email}: ${esc(d.c_email)}` : ''}</div></div>
    <div class="sec">${L.items}</div>
    <table class="t"><tr><th>${L.n}</th><th>${L.desc}</th><th class="r">${L.qty}</th><th class="r">${L.price}</th>${hasD ? `<th class="r">${L.disc}</th>` : ''}<th class="r">${L.amount}</th><th>${L.vatShort}</th><th>${L.nature}</th></tr>
    ${c.rows.map((r, i) => `<tr><td>${i + 1}</td><td>${esc(r.desc)}</td><td class="r">${r.q.toLocaleString(loc)}</td><td class="r">${eur(r.p)}</td>${hasD ? `<td class="r">${r.d ? r.d.toLocaleString(loc) + ' %' : ''}</td>` : ''}<td class="r">${eur(r.tot)}</td><td>${r.iva} %</td><td>${r.iva === 0 ? esc(r.natura) : '-'}</td></tr>`).join('')}</table>
    <div class="sec">${L.payment}</div>
    <table class="t"><tr><th>${L.inst}</th><th>${L.mode}</th><th>${L.pay}</th><th>${L.bank}</th><th>IBAN</th><th>BIC/SWIFT</th><th>${L.due}</th><th class="r">${L.amount}</th></tr>
    <tr><td>1</td><td>${L.mods[d.p_mod] || ''}</td><td>${L.single}</td><td>${esc(S.banca)}</td><td>${esc(S.iban)}</td><td>${esc(S.bic)}</td><td>${fdate(d.due_date)}</td><td class="r">${eur(c.totale)}</td></tr></table>
    <div class="sec">${L.regime}</div><div style="font-size:9pt">${L.regimeU}<br>RF01 - ${L.ord}</div>
    ${docs.length || cdcOn ? `<div class="sec">${L.addl}</div>` : ''}${cdcOn ? `<table class="t"><tr><th>${L.cdcc}</th><th>${L.cdcd}</th></tr><tr><td>${esc(d.cdc_cod)}</td><td><div class="notes">${esc(d.cdc)}</div></td></tr></table>` : ''}
    ${docs.length ? `<div class="sec left" style="font-size:9pt">${L.rel}</div><table class="t"><tr><th>${L.dtype}</th><th>${L.dnum}</th><th>${L.ddate}</th><th>${L.dvoce}</th><th>${L.dcomm}</th><th>CIG</th><th>CUP</th><th>${L.drows}</th></tr>${docs.map(x => `<tr><td>${esc(L.dt[x.tipo] || '')}</td><td>${esc(x.numero)}</td><td>${fdate(x.data)}</td><td>${esc(x.voce)}</td><td>${esc(x.comm)}</td><td>${esc(x.cig)}</td><td>${esc(x.cup)}</td><td>${esc(x.righe)}</td></tr>`).join('')}</table>` : ''}
    <div class="totals"><div><div class="sec left" style="text-align:center">${L.vatSum}</div><table class="t"><tr><th>${L.vatShort}</th><th>${L.natureS}</th><th class="r">${L.taxable}</th><th class="r">${L.tax}</th></tr>
      ${c.riep.map(g => `<tr><td>${g.iva}%</td><td>${esc(g.natura)}</td><td class="r">${eur(g.imp)}</td><td class="r">${eur(g.tax)}</td></tr>`).join('')}</table></div>
    <div><div class="sec left" style="text-align:center">${L.calc}</div><table class="calc" style="width:100%"><tr><td>${L.goods}</td><td class="r">${eur(c.imponibile)}</td></tr><tr><td>${L.totTaxable}</td><td class="r">${eur(c.imponibile)}</td></tr><tr><td>${L.totVat}</td><td class="r">${eur(c.iva)}</td></tr><tr><td><b>${L.totDoc}</b></td><td class="r"><b>${eur(c.totale)}</b></td></tr></table>
      <div class="net"><span>${L.net}</span><b>${eur(c.totale)}</b></div></div></div>
    ${(d.note || '').trim() ? `<div class="notebox"><div class="sec left" style="margin-top:0">${L.notes}</div><div class="notes">${esc(d.note)}</div></div>` : ''}
    <div class="foot">${L.foot}</div></div>`;
}
const latin = t => String(t ?? '').replace(/[\u2013\u2014\u2212]/g, '-').replace(/[\u2018\u2019\u201B]/g, "'").replace(/[\u201C\u201D]/g, '"').replace(/\u2026/g, '...').replace(/\u20AC/g, 'EUR').replace(/[\u2022\u00B7]/g, '-').replace(/[^\x20-\x7E\xA0-\xFF]/g, ' ');
const xe = s => esc(latin(s)).replace(/&#39;/g, '&apos;');
function docsXml(d, c) {
  const n = c.rows.length;
  return Object.keys(DOC_TAG).map(t => (d.docs || []).filter(x => x.tipo === t && (x.numero || '').trim()).map(x => {
    const rif = /^\s*tutte\s*$/i.test(x.righe || '') ? [] : String(x.righe || '').split(/[,;\s]+/).map(Number).filter(k => k >= 1 && k <= n);
    return `<${DOC_TAG[t]}>${rif.map(k => `<RiferimentoNumeroLinea>${k}</RiferimentoNumeroLinea>`).join('')}<IdDocumento>${xe(x.numero)}</IdDocumento>${x.data ? `<Data>${x.data}</Data>` : ''}${x.voce ? `<NumItem>${xe(x.voce)}</NumItem>` : ''}${x.comm ? `<CodiceCommessaConvenzione>${xe(x.comm)}</CodiceCommessaConvenzione>` : ''}${x.cup ? `<CodiceCUP>${xe(x.cup)}</CodiceCUP>` : ''}${x.cig ? `<CodiceCIG>${xe(x.cig)}</CodiceCIG>` : ''}</${DOC_TAG[t]}>`;
  }).join('')).join('');
}
function pfXml(d, c) {
  const pa = d.c_tipo === 'pa', fmt = pa ? 'FPA12' : 'FPR12', cod = (d.c_sdi || '').trim().toUpperCase() || '0000000', naz = (d.c_naz || 'IT').toUpperCase();
  const prog = ((d.number.match(/\d+/) || ['1'])[0]).padStart(5, '0'), f = n => n.toFixed(2);
  const sede = (ind, cap, com, prov, n, civ) => `<Sede><Indirizzo>${xe(ind)}</Indirizzo>${civ ? `<NumeroCivico>${xe(civ)}</NumeroCivico>` : ''}<CAP>${xe(cap)}</CAP><Comune>${xe(com)}</Comune>${prov ? `<Provincia>${xe(prov.toUpperCase())}</Provincia>` : ''}<Nazione>${n}</Nazione></Sede>`;
  const causale = latin((d.note || '') + ((d.cdc || '').trim() ? ' ' + (d.cdc_cod ? d.cdc_cod.trim() + ': ' : '') + d.cdc.trim() : '')).replace(/\s+/g, ' ').trim().match(/.{1,200}/g) || [];
  return `<?xml version="1.0" encoding="UTF-8"?>
<p:FatturaElettronica versione="${fmt}" xmlns:ds="http://www.w3.org/2000/09/xmldsig#" xmlns:p="http://ivaservizi.agenziaentrate.gov.it/docs/xsd/fatture/v1.2" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:schemaLocation="http://ivaservizi.agenziaentrate.gov.it/docs/xsd/fatture/v1.2 http://www.fatturapa.gov.it/export/fatturazione/sdi/fatturapa/v1.2/Schema_del_file_xml_FatturaPA_versione_1.2.xsd">
<FatturaElettronicaHeader>
<DatiTrasmissione><IdTrasmittente><IdPaese>IT</IdPaese><IdCodice>${S.idTrasmittente}</IdCodice></IdTrasmittente><ProgressivoInvio>${prog}</ProgressivoInvio><FormatoTrasmissione>${fmt}</FormatoTrasmissione><CodiceDestinatario>${cod}</CodiceDestinatario>${cod === '0000000' && d.c_pec ? `<PECDestinatario>${xe(d.c_pec)}</PECDestinatario>` : ''}</DatiTrasmissione>
<CedentePrestatore><DatiAnagrafici><IdFiscaleIVA><IdPaese>IT</IdPaese><IdCodice>${S.piva}</IdCodice></IdFiscaleIVA><CodiceFiscale>${S.cf}</CodiceFiscale><Anagrafica><Denominazione>${xe(S.denominazione)}</Denominazione></Anagrafica><RegimeFiscale>${S.regimeFiscale}</RegimeFiscale></DatiAnagrafici>${sede(S.indirizzo, S.cap, S.comune, S.provincia, S.nazione)}<Contatti><Telefono>${S.telefono}</Telefono><Email>${S.email}</Email></Contatti></CedentePrestatore>
<CessionarioCommittente><DatiAnagrafici>${d.c_piva ? `<IdFiscaleIVA><IdPaese>${naz}</IdPaese><IdCodice>${xe(d.c_piva)}</IdCodice></IdFiscaleIVA>` : ''}${d.c_cf ? `<CodiceFiscale>${xe(d.c_cf)}</CodiceFiscale>` : ''}<Anagrafica><Denominazione>${xe(d.c_nome)}</Denominazione></Anagrafica></DatiAnagrafici>${sede(d.c_ind, d.c_cap, d.c_com, d.c_prov, naz, d.c_civ)}</CessionarioCommittente>
</FatturaElettronicaHeader>
<FatturaElettronicaBody>
<DatiGenerali><DatiGeneraliDocumento><TipoDocumento>TD01</TipoDocumento><Divisa>EUR</Divisa><Data>${d.date}</Data><Numero>${xe(d.number)}</Numero><ImportoTotaleDocumento>${f(c.totale)}</ImportoTotaleDocumento>${causale.map(t => `<Causale>${xe(t)}</Causale>`).join('')}</DatiGeneraliDocumento>${docsXml(d, c)}</DatiGenerali>
<DatiBeniServizi>
${c.rows.map((r, i) => `<DettaglioLinee><NumeroLinea>${i + 1}</NumeroLinea><Descrizione>${xe(r.desc)}</Descrizione><Quantita>${r.q.toFixed(2)}</Quantita><PrezzoUnitario>${r.p.toFixed(2)}</PrezzoUnitario>${r.d > 0 ? `<ScontoMaggiorazione><Tipo>SC</Tipo><Percentuale>${r.d.toFixed(2)}</Percentuale></ScontoMaggiorazione>` : ''}<PrezzoTotale>${f(r.tot)}</PrezzoTotale><AliquotaIVA>${f(r.iva)}</AliquotaIVA>${r.iva === 0 ? `<Natura>${r.natura}</Natura>` : ''}${(d.cdc_cod || '').trim() ? `<AltriDatiGestionali><TipoDato>CDC</TipoDato><RiferimentoTesto>${xe(d.cdc_cod.trim().slice(0, 60))}</RiferimentoTesto></AltriDatiGestionali>` : ''}</DettaglioLinee>`).join('\n')}
${c.riep.map(g => `<DatiRiepilogo><AliquotaIVA>${f(g.iva)}</AliquotaIVA>${g.iva === 0 ? `<Natura>${g.natura}</Natura>` : ''}<ImponibileImporto>${f(g.imp)}</ImponibileImporto><Imposta>${f(g.tax)}</Imposta><EsigibilitaIVA>${d.esig}</EsigibilitaIVA>${g.iva === 0 ? '<RiferimentoNormativo>Operazione non imponibile/esente</RiferimentoNormativo>' : ''}</DatiRiepilogo>`).join('\n')}
</DatiBeniServizi>
<DatiPagamento><CondizioniPagamento>TP02</CondizioniPagamento><DettaglioPagamento><ModalitaPagamento>${d.p_mod}</ModalitaPagamento>${d.due_date ? `<DataScadenzaPagamento>${d.due_date}</DataScadenzaPagamento>` : ''}<ImportoPagamento>${f(c.totale)}</ImportoPagamento><IstitutoFinanziario>${xe(S.banca)}</IstitutoFinanziario><IBAN>${S.iban}</IBAN><BIC>${S.bic}</BIC></DettaglioPagamento></DatiPagamento>
</FatturaElettronicaBody>
</p:FatturaElettronica>
`;
}

// ---------- Ore su più giorni (calendario) ----------
const WD = ['Dom', 'Lun', 'Mar', 'Mer', 'Gio', 'Ven', 'Sab'];
const isoParts = d => d.split('-').map(Number);
const wdOf = d => new Date(d + 'T00:00:00').getDay();
function bulkHoursModal(pid) {
  const dlg = document.createElement('dialog'); dlg.style.width = 'min(660px,96vw)';
  const st = { month: today().slice(0, 7), days: new Set(), hrs: {}, total: '' };
  const sorted = () => [...st.days].sort();
  const redistribute = () => {
    const ds = sorted(), tot = num(st.total); st.hrs = {};
    if (!ds.length || !tot) return;
    const each = Math.floor(tot / ds.length * 100) / 100;
    ds.forEach((d, i) => st.hrs[d] = i === ds.length - 1 ? r2(tot - each * (ds.length - 1)) : each);
  };
  const html = () => `<form method="dialog"><h2>Inserisci ore su più giorni</h2>
    <div class="row"><div><label>Progetto *</label><select id="bkPid" required>${projectOpts(pid, '— scegli —', true)}</select></div>
      <div><label>Attività (facoltativa)</label><select id="bkTask"></select></div></div>
    ${econ() ? `<label>Persona</label><input id="bkPerson" list="dl_bk" value="${esc(localStorage.getItem('lastPerson') || ME.name)}"><datalist id="dl_bk">${people().map(x => `<option value="${esc(x)}">`).join('')}</datalist>` : ''}
    <h3 style="margin-top:14px">1 · Scegli i giorni lavorati</h3>
    <div class="cal-head"><button type="button" class="btn light sm" data-m="-1">◀</button><b id="calTitle"></b><button type="button" class="btn light sm" data-m="1">▶</button></div>
    <div class="cal" id="cal"></div>
    <div class="row" style="align-items:end;margin-top:8px"><div><label>Dal</label><input type="date" id="bkFrom"></div><div><label>Al</label><input type="date" id="bkTo"></div>
      <button type="button" class="btn sm" data-act2="range" style="flex:0 0 auto;margin-bottom:2px">Aggiungi giorni lavorativi (lun–ven)</button><button type="button" class="btn light sm" data-act2="clear" style="flex:0 0 auto;margin-bottom:2px">Svuota</button></div>
    <h3 style="margin-top:14px">2 · Ore totali di lavorazione</h3>
    <div class="row" style="align-items:end"><div><label>Ore totali</label><input id="bkTotal" type="number" step="any" min="0" placeholder="es. 120"></div>
      <button type="button" class="btn light sm" data-act2="split" style="flex:0 0 auto;margin-bottom:2px">Dividi equamente tra i giorni</button></div>
    <div id="bkPrev"></div><label>Note (per tutte le registrazioni)</label><input id="bkNote">
    <div class="err" id="bkErr"></div><div class="actions"><span class="sp"></span><button type="button" class="btn light" data-act2="cancel">Annulla</button><button type="button" class="btn primary" data-act2="save">Salva ore</button></div></form>`;
  dlg.innerHTML = html(); document.body.appendChild(dlg); dlg.showModal();
  const q = id => dlg.querySelector('#' + id);
  const close = () => { dlg.close(); dlg.remove(); };
  const taskOpts = () => { const p = Number(q('bkPid').value); q('bkTask').innerHTML = arrOpts(DB.tasks.filter(t => t.project_id === p).map(t => [t.id, t.title]), '', '— nessuna —'); };
  const drawCal = () => {
    const [y, m] = isoParts(st.month + '-01'), first = new Date(y, m - 1, 1), off = (first.getDay() + 6) % 7, n = new Date(y, m, 0).getDate();
    q('calTitle').textContent = first.toLocaleDateString('it-IT', { month: 'long', year: 'numeric' });
    q('cal').innerHTML = ['Lun', 'Mar', 'Mer', 'Gio', 'Ven', 'Sab', 'Dom'].map(x => `<i>${x}</i>`).join('') + '<span></span>'.repeat(off) +
      Array.from({ length: n }, (_, i) => { const d = `${st.month}-${pad(i + 1)}`, wd = wdOf(d); return `<button type="button" data-d="${d}" class="${st.days.has(d) ? 'sel' : ''} ${wd === 0 || wd === 6 ? 'we' : ''} ${d === today() ? 'tod' : ''}">${i + 1}</button>`; }).join('');
  };
  const costNote = h => {
    if (!econ()) return '';
    const pr = DB.projects.find(x => x.id === Number(q('bkPid').value)), who = String(q('bkPerson')?.value || '').trim().toLowerCase();
    const rate = (DB.rates || {})[who] ?? num(pr?.cost_rate);
    return rate ? ` · costo stimato <b>${eur(h * rate)}</b> (${eur(rate)}/h)` : ' · <span class="mut">nessuna tariffa per questa persona</span>';
  };
  const drawPrev = () => {
    const ds = sorted(), tot = num(q('bkTotal').value), sumH = r2(sum(ds, d => st.hrs[d]));
    q('bkPrev').innerHTML = ds.length ? `<div class="bk-prev">${ds.map(d => `<div><span>${WD[wdOf(d)]} ${fdate(d)}</span><input type="number" step="any" min="0" data-h="${d}" value="${st.hrs[d] ?? ''}"> h<button type="button" class="del" data-rm="${d}" title="Togli giorno">×</button></div>`).join('')}</div>
      <div class="${tot && Math.abs(sumH - tot) > 0.005 ? 'late' : 'mut'}" style="margin-top:6px"><b>${ds.length}</b> giorni · totale registrato <b>${hrs(sumH)}</b>${tot ? ` su ${hrs(tot)}` : ''}${costNote(sumH)}</div>` : '<div class="mut" style="margin-top:8px">Nessun giorno selezionato</div>';
  };
  const refresh = () => { drawCal(); drawPrev(); };
  taskOpts(); refresh();
  dlg.addEventListener('cancel', () => setTimeout(close));
  dlg.addEventListener('change', e => { if (e.target.id === 'bkPid') { taskOpts(); drawPrev(); } });
  dlg.addEventListener('input', e => {
    if (e.target.id === 'bkTotal') { st.total = e.target.value; redistribute(); drawPrev(); }
    if (e.target.dataset.h) { st.hrs[e.target.dataset.h] = num(e.target.value); const s2 = r2(sum(sorted(), d => st.hrs[d])); q('bkTotal').value = s2 || ''; st.total = s2 ? String(s2) : ''; const pv = q('bkPrev').querySelector('.mut,.late'); if (pv) pv.innerHTML = `<b>${st.days.size}</b> giorni · totale registrato <b>${hrs(s2)}</b>${costNote(s2)}`; }
    if (e.target.id === 'bkPerson') drawPrev();
  });
  dlg.addEventListener('click', async e => {
    const t = e.target;
    if (t.dataset.m) { const [y, m] = isoParts(st.month + '-01'); const d = new Date(y, m - 1 + Number(t.dataset.m), 1); st.month = d.getFullYear() + '-' + pad(d.getMonth() + 1); return drawCal(); }
    if (t.dataset.d) { st.days.has(t.dataset.d) ? st.days.delete(t.dataset.d) : st.days.add(t.dataset.d); redistribute(); return refresh(); }
    if (t.dataset.rm) { st.days.delete(t.dataset.rm); delete st.hrs[t.dataset.rm]; redistribute(); return refresh(); }
    const a = t.dataset.act2; if (!a) return;
    if (a === 'cancel') return close();
    if (a === 'clear') { st.days.clear(); st.hrs = {}; return refresh(); }
    if (a === 'split') { redistribute(); return drawPrev(); }
    if (a === 'range') {
      const f = q('bkFrom').value, to = q('bkTo').value; if (!f || !to || f > to) { q('bkErr').textContent = 'Indica un intervallo valido (Dal ≤ Al)'; return; }
      q('bkErr').textContent = ''; let n = 0;
      for (let d = f; d <= to && n < 400; d = addDays(d, 1), n++) { const wd = wdOf(d); if (wd !== 0 && wd !== 6) st.days.add(d); }
      st.month = f.slice(0, 7); redistribute(); return refresh();
    }
    if (a === 'save') {
      const err = m => q('bkErr').textContent = m, project = Number(q('bkPid').value), rows = sorted().map(d => ({ date: d, hours: num(st.hrs[d]) })).filter(r => r.hours > 0);
      if (!project) return err('Scegli il progetto'); if (!st.days.size) return err('Seleziona almeno un giorno'); if (!rows.length) return err('Inserisci le ore totali (o le ore di ogni giorno)');
      if (rows.some(r => r.hours > 24)) return err('Un giorno non può superare 24 ore');
      const person = econ() ? q('bkPerson').value.trim() : ME.name; if (econ() && person) localStorage.setItem('lastPerson', person);
      t.disabled = true;
      try {
        await api('bulk_time', { project_id: project, task_id: q('bkTask').value, person, note: q('bkNote').value, days: rows });
        await reload(); close(); rerender(); toast(`Inserite ${rows.length} registrazioni · ${hrs(sum(rows, r => r.hours))}`);
      } catch (er) { err(er.message); t.disabled = false; }
    }
  });
}

// ---------- Utenti (solo amministratore) ----------
let USERS = [];
async function vUsers() {
  $('view').innerHTML = '<div class="empty">Caricamento…</div>';
  try { USERS = await api('users'); } catch (e) { $('view').innerHTML = `<div class="empty">${esc(e.message)}</div>`; return; }
  $('view').innerHTML = `<div class="bar"><h1>Utenti</h1><button class="btn primary" data-act="newUser">+ Nuovo utente</button></div>
  <div class="card" style="margin-bottom:12px;font-size:13px;line-height:1.6"><b>Amministratore</b>: tutto, compresa la gestione utenti. · <b>Responsabile</b>: tutto tranne gli utenti (dati economici, clienti, proforma). ·
    <b>Collaboratore</b>: vede progetti e attività ma <u>nessun dato economico</u> (budget, tariffe, costi, clienti, proforma); può completare le attività assegnate a lui e inserire/modificare solo le proprie ore.<br><b>Accesso</b>: quando imposti o invii una password a un utente, al primo accesso gli viene chiesto di sceglierne una personale. Con "Invia dati di accesso" riceve per email il nome utente e una password temporanea.<br><b>Costo orario</b>: ogni volta che si registrano ore a una persona, il costo si calcola da solo con la sua tariffa (fissata al momento dell'inserimento, quindi un cambio di tariffa non altera lo storico, salvo ricalcolo esplicito).</div>
  <table class="list"><thead><tr><th>Nome</th><th>Utente</th><th>Email</th><th>Ruolo</th><th>Costo orario</th><th>Stato</th></tr></thead><tbody>
  ${USERS.map(u => `<tr class="click" data-act="editUser" data-id="${u.id}"><td><b>${esc(u.name)}</b></td><td>${esc(u.username)}</td><td>${esc(u.email || '')}</td><td><span class="badge">${esc(ROLES[u.role])}</span></td><td>${u.cost_rate != null ? eur(u.cost_rate) + '/h' : '<span class="mut">—</span>'}</td><td>${u.active ? badge({ ok: 'Attivo' }, 'ok').replace('b-ok', 'b-completato') : '<span class="badge b-annullato">Disattivato</span>'}</td></tr>`).join('')}</tbody></table>`;
}
const editUser = u => formModal(u ? 'Modifica utente' : 'Nuovo utente', [
  { k: 'name', l: 'Nome e cognome', req: true, full: true }, { k: 'username', l: 'Nome utente (per il login)', req: true }, { k: 'email', l: 'Email (per le comunicazioni)', t: 'email' },
  { k: 'role', l: 'Ruolo', t: 'select', o: v => opts(ROLES, v || 'collab') },
  { k: 'active', l: 'Stato', t: 'select', o: v => arrOpts([['1', 'Attivo'], ['0', 'Disattivato (non può entrare)']], v === 0 || v === '0' ? '0' : '1') },
  { k: 'cost_rate', l: 'Costo orario interno (€/h)', t: 'number', full: !u },
  ...(u ? [{ k: 'apply_past', l: 'Se cambi la tariffa', t: 'select', o: v => arrOpts([['0', 'Solo ore nuove (e ore senza tariffa)'], ['1', 'Ricalcola anche le ore già registrate']], '0') }] : []),
  { k: 'password', l: u ? 'Nuova password (vuoto = invariata)' : 'Password (min. 8 caratteri)', t: 'password', req: !u }],
  u || { role: 'collab', active: 1 },
  async o => { await api('save_user', { ...o, id: u?.id }); await reload(); route(); toast('Utente salvato'); },
  u && (async () => { await api('delete_user', { id: u.id }); await reload(); route(); }),
  u ? [{ label: 'Invia dati di accesso via email', fn: async () => {
    if (!u.email) throw new Error("Inserisci l'email e salva, poi riprova");
    if (!confirm(`Inviare a ${u.email} nome utente e una NUOVA password temporanea?
La password attuale di ${u.name} non varrà più.`)) return;
    const r = await api('send_credentials', { id: u.id }); toast('Email inviata a ' + r.sent_to);
  } }] : []);
const changePw = () => formModal('Cambia la mia password', [
  { k: 'current', l: 'Password attuale', t: 'password', req: true, full: true }, { k: 'new', l: 'Nuova password (min. 8 caratteri)', t: 'password', req: true, full: true }], {},
  async o => { await api('change_password', o); toast('Password aggiornata'); });

// ---------- login ----------
function showLogin() { $('app').hidden = true; $('login').hidden = false; }
function forcePw() {
  $('login').hidden = true; $('app').hidden = true;
  formModal('Scegli la tua nuova password', [
    { k: 'current', l: 'Password attuale (quella temporanea ricevuta)', t: 'password', req: true, full: true },
    { k: 'new', l: 'Nuova password (min. 8 caratteri)', t: 'password', req: true, full: true }], {},
    async o => { await api('change_password', o); toast('Password aggiornata'); await start(await api('me')); }, null, [], true);
}
async function start(info) {
  if (info?.must_change) return forcePw();
  await reload(); ME = DB.me || ME; USER = ME.user || USER;
  document.body.classList.toggle('collab', !econ());
  document.querySelectorAll('[data-admin]').forEach(a => a.hidden = !isAdmin());
  if (!econ() && ['costi', 'proforma'].includes(projTab)) projTab = 'attivita';
  $('login').hidden = true; $('app').hidden = false; $('whoName').textContent = `${ME.name} (${ROLES[ME.role]})`;
  if (!location.hash) location.hash = '#/dashboard'; route();
}
$('loginForm').onsubmit = async e => {
  e.preventDefault(); $('loginErr').textContent = '';
  try { const r = await api('login', Object.fromEntries(new FormData(e.target))); USER = r.user; e.target.reset(); await start(r); }
  catch (er) { $('loginErr').textContent = er.message; }
};

// ---------- eventi ----------
const actions = {
  startProject: async el => {
    const p = by('projects', el.dataset.id); if (!p) return;
    if (!confirm(`Avviare il progetto "${p.name}"?\nDa ora si potranno registrare ore e costi.`)) return;
    await save('projects', { id: p.id, status: 'in_corso', start_date: p.start_date || today() }); toast('Progetto avviato'); rerender();
  },
  bulkTime: el => bulkHoursModal(el.dataset.pid ? Number(el.dataset.pid) : undefined), changePw: () => changePw(),
  newUser: () => editUser(), editUser: el => editUser(USERS.find(u => u.id === Number(el.dataset.id))),
  logout: async () => { await api('logout', {}); location.hash = ''; showLogin(); },
  manageCats: () => manageCats(), exportCats: () => csv('fatturato-per-categoria.csv', [['Categoria', 'Progetti avviati', 'Fatturato (avviati)', 'Incassato (avviati)', 'Margine (avviati)', '% guadagno', 'Progetti ideale (anche in attesa)', 'Esposto ideale (senza IVA)'], ...catRows(vProjects.rows || [], !vProjects.f?.kind && !vProjects.f?.y).map(o => [o.k, o.n, r2(o.inv), r2(o.col), r2(o.mg), o.inv ? r2(o.mg / o.inv * 100) : '', o.nAll, r2(o.budgetAll)])]),
  dupProject: el => dupProject(by('projects', el.dataset.id)),
  nextYearProject: el => dupProject(by('projects', el.dataset.id), true),
  extendProject: el => extendProject(by('projects', el.dataset.id)),
  newProject: () => editProject(), editProject: el => editProject(by('projects', el.dataset.id)),
  exportProjects: () => csv('progetti.csv', [['Codice', 'Progetto', 'Categoria', 'Cliente', 'Stato', 'Inizio', 'Fine', 'Esposto (senza IVA)', 'Ore', 'Valore ore', 'Spese', 'Fatturato', 'Margine'], ...DB.projects.map(p => { const m = metrics(p); return [p.code, p.name, p.kind, by('clients', p.client_id)?.name, PSTAT[p.status], p.start_date, p.end_date, p.budget, r2(m.hours), r2(m.workValue), r2(m.expenses), r2(m.invoiced), r2(m.margin)]; })]),
  newTask: el => editTask(null, el.dataset.pid ? Number(el.dataset.pid) : undefined), editTask: el => editTask(by('tasks', el.dataset.id)),
  newTime: el => editTime(null, el.dataset.pid ? Number(el.dataset.pid) : undefined), editTime: el => editTime(by('time_entries', el.dataset.id)),
  exportTime: () => csv('ore.csv', [['Data', 'Progetto', 'Persona', 'Attività', 'Ore', 'Note', 'Costo orario', 'Costo'], ...(vTime.rows || []).sort((a, b) => cmpStr(a.date, b.date)).map(t => [t.date, by('projects', t.project_id)?.name, t.person, by('tasks', t.task_id)?.title, String(t.hours).replace('.', ','), t.note, t.cost_rate != null ? String(t.cost_rate).replace('.', ',') : '', String(r2(entryCost(t))).replace('.', ',')])]),
  newCost: el => editCost(null, Number(el.dataset.pid)), editCost: el => editCost(by('costs', el.dataset.id)),
  newClient: () => editClient(), editClient: el => editClient(by('clients', el.dataset.id)),
  pfAddDoc: () => { (pf.doc.docs ||= []).push(newDoc()); pfDocs(); pfRender(); },
  pfDelDoc: el => { pf.doc.docs.splice(Number(el.dataset.i), 1); pfDocs(); pfRender(); },
  pfAddLine: () => { pf.doc.lines.push(newLine()); pfLines(); pfRender(); },
  pfDelLine: el => { pf.doc.lines.splice(Number(el.dataset.i), 1); if (!pf.doc.lines.length) pf.doc.lines.push(newLine()); pfLines(); pfRender(); },
  pfHours: () => { const p = by('projects', pf.project_id); const h = sum(DB.time_entries.filter(t => t.project_id === p.id), t => t.hours);
    pf.doc.lines.push({ ...newLine(), desc: `Attività di consulenza – ${p.name}`, qty: r2(h) || 1, price: num(p.hourly_rate) }); pfLines(); pfRender(); },
  pfPrint: () => { const t = document.title; document.title = 'Proforma_' + slug(pf.doc.number) + '_' + slug(pf.doc.c_nome || ''); window.print(); document.title = t; },
  pfXml: () => {
    const d = pf.doc;
    if (!(d.c_nome || '').trim()) return alert('Inserisci la ragione sociale del cliente.');
    if (!(d.c_piva || '').trim() && !(d.c_cf || '').trim()) return alert('Servono P.IVA o codice fiscale del cliente.');
    if (d.c_tipo === 'pa' && (d.c_sdi || '').trim().length !== 6) return alert('Per la Pubblica Amministrazione serve il codice univoco ufficio IPA di 6 caratteri nel campo Cod. destinatario.');
    if (d.c_tipo !== 'pa' && !(d.c_sdi || '').trim() && !(d.c_pec || '').trim() && !confirm('Nessun codice destinatario né PEC: verrà usato 0000000. Continuare?')) return;
    if ((d.c_prov || '').trim() && !/^[A-Za-z]{2}$/.test(d.c_prov.trim())) return alert(`La Provincia del cliente deve essere la sigla di 2 lettere (es. MI per Milano), non "${d.c_prov}".`);
    const c = pfCalc(d); if (!c.rows.length) return alert('Aggiungi almeno una riga.');
    download(`IT${S.cf}_${((d.number.match(/\d+/) || ['1'])[0]).padStart(5, '0')}.xml`, pfXml(d, c), 'application/xml');
  },
  pfJson: () => download(`proforma_${slug(pf.doc.number)}_${slug(pf.doc.c_nome || '')}.json`, JSON.stringify(pf.doc, null, 2), 'application/json'),
  pfLoadJson: () => $('pfFile').click(),
  pfSaveClient: async () => {
    const d = pf.doc; if (!(d.c_nome || '').trim()) return toast('Inserisci la ragione sociale', true);
    const ex = DB.clients.find(c => c.name.toLowerCase() === d.c_nome.trim().toLowerCase());
    if (ex && !confirm(`Il cliente "${ex.name}" esiste già: aggiornarlo con questi dati?`)) return;
    const row = await save('clients', { id: ex?.id, name: d.c_nome.trim(), piva: d.c_piva, cf: d.c_cf, address: d.c_ind, civ: d.c_civ, cap: d.c_cap, city: d.c_com, prov: d.c_prov, country: d.c_naz, sdi: d.c_sdi, pec: d.c_pec, email: d.c_email });
    pf.client_id = row.id; $('pfClient').innerHTML = clientOpts(row.id); toast('Cliente salvato in anagrafica');
  },
  exportPf: () => { const n = v => String(v ?? '').replace('.', ','); csv('elenco_proforma.csv', [['Numero', 'Data', 'Cliente', 'Scadenza', 'Imponibile', 'IVA', 'Totale', 'Stato', 'Data stato'], ...(vProformas.rows || []).map(x => [x.number, fdate(x.date), x.doc?.c_nome, fdate(x.due_date), n(x.imponibile), n(x.iva), n(x.totale), FSTAT[x.status || 'emessa'], fdate(x.status_date)])]); },
  pfSave: async () => {
    const d = pf.doc, c = pfCalc(d);
    if (!d.number?.trim()) return toast('Numero mancante', true);
    try {
      const row = await save('proformas', { id: pf.id, number: d.number.trim(), date: d.date, due_date: d.due_date, client_id: pf.client_id, project_id: pf.project_id, imponibile: c.imponibile, iva: c.iva, totale: c.totale, doc: d });
      toast('Proforma salvata'); if (!pf.id) location.hash = '#/proforma/' + row.id;
    } catch (e) { toast(e.message, true); }
  },
  pfDelete: async () => { if (!confirm('Eliminare la proforma?')) return; try { await del('proformas', pf.id); location.hash = '#/proforma'; } catch (e) { toast(e.message, true); } },
};
document.addEventListener('click', async e => {
  const tab = e.target.closest('[data-tab]'); if (tab) { projTab = tab.dataset.tab; return rerender(); }
  const a = e.target.closest('[data-act]');
  if (a) { e.preventDefault(); try { await actions[a.dataset.act]?.(a); } catch (er) { toast(er.message, true); } return; }
  const g = e.target.closest('[data-go]'); if (g && !e.target.closest('select,button,a')) location.hash = g.dataset.go;
});
document.addEventListener('input', e => {
  if (!pf || !$('pfPreview')) return;
  const el = e.target;
  if (el.dataset.f) { pf.doc[el.dataset.f] = el.value; if (el.dataset.f === 'c_tipo') { $('pfPaBox').style.display = el.value === 'pa' ? 'block' : 'none'; if (el.value === 'pa') { pf.doc.esig = 'S'; const e = document.querySelector('[data-f="esig"]'); if (e) e.value = 'S'; }
      if (!pf.id) { const cur = pfSerie(pf.doc.number), want = el.value === 'pa' ? S.prefissoNumero + ' PA' : (cur.endsWith(' PA') ? S.prefissoNumero : cur); if (want !== cur) { pf.doc.number = nextNumber(want, (pf.doc.date || '').slice(2, 4) || undefined); document.querySelector('[data-f="number"]').value = pf.doc.number; $('pfSerie').value = want; } } } pfRender(); }
  if (el.dataset.dk) { pf.doc.docs[+el.dataset.di][el.dataset.dk] = el.value; pfRender(); }
  if (el.dataset.lk) { const l = pf.doc.lines[+el.dataset.li]; l[el.dataset.lk] = el.dataset.lk === 'iva' ? +el.value : el.value; if (el.dataset.lk === 'iva') pfLines(); pfRender(); }
});
document.addEventListener('change', async e => {
  const el = e.target;
  if (el.id === 'pfClient' && pf) { pf.client_id = el.value ? Number(el.value) : ''; const c = by('clients', el.value); if (c) { Object.assign(pf.doc, clientToDoc(c)); PF_IDS.filter(k => k.startsWith('c_')).forEach(k => { const i = document.querySelector(`[data-f="${k}"]`); if (i) i.value = pf.doc[k] || ''; }); pfRender(); } }
  if (el.id === 'pfFile' && pf) {
    const file = el.files[0]; el.value = '';
    if (file) file.text().then(t => { try { const j = JSON.parse(t); pf.doc = { ...pf.doc, ...j, lines: j.lines?.length ? j.lines : [newLine()] }; delete pf.doc._totale; vPfEditorRefresh(); } catch { toast('File non valido', true); } });
  }
  if ((el.dataset.f === 'date' || el.id === 'pfSerie') && pf && !pf.id) {
    const serie = el.id === 'pfSerie' ? el.value : pfSerie(pf.doc.number), y = ((el.id === 'pfSerie' ? pf.doc.date : el.value) || '').slice(0, 4), yy = y ? y.slice(2) : undefined;
    const cur = (pf.doc.number || '').match(/^(.+) (\d+)\/(\d+)$/);
    if (el.id === 'pfSerie' || (cur && yy && cur[3] !== yy)) { pf.doc.number = nextNumber(serie, yy); document.querySelector('[data-f="number"]').value = pf.doc.number; pfRender(); }
  }
  if (el.id === 'pfProject' && pf) { pf.project_id = el.value ? Number(el.value) : ''; }
  if (el.dataset.pfstatus) {
    try { await save('proformas', { id: Number(el.dataset.pfstatus), status: el.value, status_date: el.value === 'emessa' ? null : today() }); toast('Stato aggiornato'); rerender(); } catch (er) { toast(er.message, true); }
  }
});
// drag & drop kanban
let dragId = null;
document.addEventListener('dragstart', e => { const c = e.target.closest?.('[data-task]'); if (c && c.getAttribute('draggable') !== 'false') { dragId = c.dataset.task; e.dataTransfer.effectAllowed = 'move'; } });
document.addEventListener('dragover', e => { const c = e.target.closest?.('[data-col]'); if (c && dragId) { e.preventDefault(); document.querySelectorAll('.col.over').forEach(x => x.classList.remove('over')); c.classList.add('over'); } });
document.addEventListener('drop', async e => {
  const c = e.target.closest?.('[data-col]'); document.querySelectorAll('.col.over').forEach(x => x.classList.remove('over'));
  if (!c || !dragId) return; e.preventDefault(); const id = Number(dragId); dragId = null;
  const t = by('tasks', id); if (!t || t.status === c.dataset.col) return;
  const old = t.status; t.status = c.dataset.col; rerender();
  try { await save('tasks', { id, status: c.dataset.col }); } catch (er) { t.status = old; rerender(); toast(er.message, true); }
});
window.addEventListener('hashchange', () => { if (!$('app').hidden) route(); });

// avvio: c'è già una sessione?
api('me').then(r => { USER = r.user; return start(r); }).catch(() => showLogin());
})();
