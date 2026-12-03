(() => {
'use strict';
const S = window.SUPPLIER;
const $ = id => document.getElementById(id);
let DB = { clients: [], projects: [], tasks: [], time_entries: [], costs: [], proformas: [] };
let USER = '';
let projTab = 'attivita';

// ---------- utilità ----------
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const num = v => { const n = parseFloat(String(v ?? '').replace(',', '.')); return isNaN(n) ? 0 : n; };
const r2 = n => Math.round((n + Number.EPSILON) * 100) / 100;
const eur = n => num(n).toLocaleString('it-IT', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' €';
const eur0 = n => num(n).toLocaleString('it-IT', { maximumFractionDigits: 0 }) + ' €';
const hrs = n => r2(num(n)).toLocaleString('it-IT', { maximumFractionDigits: 2 }) + ' h';
const fdate = iso => iso ? iso.slice(0, 10).split('-').reverse().join('/') : '';
const slug = s => String(s || '').replace(/[^a-z0-9]+/gi, '_').replace(/^_|_$/g, '');
const pad = n => String(n).padStart(2, '0');
const iso = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
const today = () => iso(new Date());
const addDays = (s, n) => { const d = new Date(s + 'T00:00:00'); d.setDate(d.getDate() + n); return iso(d); };
const by = (t, id) => DB[t].find(r => r.id === Number(id));
const cmpStr = (a, b) => String(a ?? '').localeCompare(String(b ?? ''), 'it');
const sum = (arr, f) => arr.reduce((a, x) => a + num(f(x)), 0);

const PSTAT = { preventivo: 'Preventivo', in_corso: 'In corso', sospeso: 'Sospeso', completato: 'Completato', annullato: 'Annullato' };
const TSTAT = { da_fare: 'Da fare', in_corso: 'In corso', fatto: 'Fatto' };
const PRIO = { bassa: 'Bassa', media: 'Media', alta: 'Alta' };
const FSTAT = { emessa: 'Da pagare', pagata: 'Pagata', fatturata: 'Fatturata' };
const badge = (map, k) => `<span class="badge b-${esc(k)}">${esc(map[k] || k || '')}</span>`;
const opts = (map, sel) => Object.entries(map).map(([k, v]) => `<option value="${k}" ${k === sel ? 'selected' : ''}>${esc(v)}</option>`).join('');
const arrOpts = (arr, sel, blank) => (blank !== undefined ? `<option value="">${esc(blank)}</option>` : '') + arr.map(([k, v]) => `<option value="${esc(k)}" ${String(k) === String(sel ?? '') ? 'selected' : ''}>${esc(v)}</option>`).join('');
const clientOpts = sel => arrOpts([...DB.clients].sort((a, b) => cmpStr(a.name, b.name)).map(c => [c.id, c.name]), sel, '— nessuno —');
const projectOpts = (sel, blank) => arrOpts([...DB.projects].sort((a, b) => cmpStr(a.name, b.name)).map(p => [p.id, projLabel(p)]), sel, blank);
const projLabel = p => (p.code ? p.code + ' · ' : '') + p.name;
const people = () => [...new Set([...DB.time_entries.map(t => t.person), ...DB.tasks.map(t => t.assignee), ...DB.projects.map(p => p.manager)].filter(Boolean))].sort(cmpStr);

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
function formModal(title, fields, vals, onSave, onDelete) {
  const dlg = document.createElement('dialog');
  const input = f => {
    const v = vals[f.k] ?? '';
    const a = `name="${f.k}" ${f.req ? 'required' : ''}`;
    if (f.t === 'select') return `<select ${a}>${typeof f.o === 'function' ? f.o(v) : f.o}</select>`;
    if (f.t === 'textarea') return `<textarea ${a}>${esc(v)}</textarea>`;
    return `<input ${a} type="${f.t || 'text'}" ${f.t === 'number' ? `step="${f.step || 'any'}"` : ''} value="${esc(v)}" ${f.list ? `list="dl_${f.k}"` : ''}>` +
      (f.list ? `<datalist id="dl_${f.k}">${f.list().map(x => `<option value="${esc(x)}">`).join('')}</datalist>` : '');
  };
  dlg.innerHTML = `<form method="dialog"><h2>${esc(title)}</h2><div class="fields">${fields.map(f => `<div class="${f.full ? 'full' : ''}"><label>${esc(f.l)}${f.req ? ' *' : ''}</label>${input(f)}</div>`).join('')}</div>
    <div class="err"></div><div class="actions">${onDelete ? '<button type="button" class="btn danger" data-d>Elimina</button>' : ''}<span class="sp"></span><button type="button" class="btn light" data-c>Annulla</button><button class="btn primary">Salva</button></div></form>`;
  document.body.appendChild(dlg); dlg.showModal();
  const close = () => { dlg.close(); dlg.remove(); };
  const err = m => dlg.querySelector('.err').textContent = m;
  dlg.querySelector('[data-c]').onclick = close;
  dlg.addEventListener('cancel', () => setTimeout(close));
  if (onDelete) dlg.querySelector('[data-d]').onclick = async () => { if (!confirm('Eliminare definitivamente?')) return; try { await onDelete(); close(); } catch (e) { err(e.message); } };
  dlg.querySelector('form').onsubmit = async e => {
    e.preventDefault();
    const o = Object.fromEntries(new FormData(e.target).entries());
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
  const workValue = hours * num(p.hourly_rate), internal = hours * num(p.cost_rate) + expenses;
  const invoiced = sum(pfs, f => f.imponibile), collected = sum(pfs.filter(f => f.status !== 'emessa'), f => f.imponibile);
  const done = tasks.filter(t => t.status === 'fatto').length;
  const consumed = num(p.budget) ? (workValue + expenses) / num(p.budget) : null;
  return { tasks, hours, expenses, workValue, internal, invoiced, collected, done, total: tasks.length, consumed, margin: invoiced - internal, pfs };
}
const pct = (a, b) => b ? Math.round(a / b * 100) : 0;
const bar = (v, over) => `<div class="prog ${v > 100 ? 'over' : v > 85 ? 'warn' : ''}"><i style="width:${Math.min(100, v)}%"></i></div>`;
const late = (d, st) => d && d < today() && st !== 'fatto' && st !== 'completato' && st !== 'annullato';

// ---------- router ----------
const routes = { dashboard: vDashboard, progetti: vProjects, attivita: vTasks, ore: vTime, clienti: vClients, proforma: vProformas };
function route() {
  const parts = location.hash.replace(/^#\//, '').split('?')[0].split('/');
  const name = routes[parts[0]] ? parts[0] : 'dashboard';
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
  const open = DB.tasks.filter(t => t.status !== 'fatto');
  const overdue = open.filter(t => late(t.due_date, t.status));
  const mHours = sum(DB.time_entries.filter(t => t.date.startsWith(month)), t => t.hours);
  const toCollect = DB.proformas.filter(f => f.status === 'emessa');
  const soon = open.filter(t => t.due_date && t.due_date <= addDays(t0, 14)).sort((a, b) => cmpStr(a.due_date, b.due_date)).slice(0, 10);
  // ore ultime 8 settimane
  const mon = new Date(); mon.setDate(mon.getDate() - ((mon.getDay() + 6) % 7)); const monS = iso(mon);
  const weeks = Array.from({ length: 8 }, (_, i) => { const s = addDays(monS, -7 * (7 - i)), e = addDays(s, 6); return { s, h: sum(DB.time_entries.filter(t => t.date >= s && t.date <= e), t => t.hours) }; });
  const maxW = Math.max(1, ...weeks.map(w => w.h));
  $('view').innerHTML = `<div class="bar"><h1>Dashboard</h1></div>
  <div class="grid g4">
    <div class="card kpi"><div class="l">Progetti in corso</div><div class="v">${active.length}</div><div class="s">${DB.projects.length} totali</div></div>
    <div class="card kpi"><div class="l">Attività aperte</div><div class="v">${open.length}</div><div class="s ${overdue.length ? 'bad' : ''}">${overdue.length} scadute</div></div>
    <div class="card kpi"><div class="l">Ore del mese</div><div class="v">${hrs(mHours)}</div></div>
    <div class="card kpi"><div class="l">Proforma da incassare</div><div class="v">${eur0(sum(toCollect, f => f.totale))}</div><div class="s">${toCollect.length} documenti</div></div>
  </div>
  <div class="grid g2" style="margin-top:14px">
    <div class="card"><h2>Scadenze attività (prossimi 14 giorni e arretrati)</h2>${soon.length ? `<table class="list" style="box-shadow:none"><tbody>${soon.map(t => { const p = by('projects', t.project_id); return `<tr class="click" data-go="#/progetti/${t.project_id}"><td class="nowrap ${late(t.due_date, t.status) ? 'late' : ''}">${fdate(t.due_date)}</td><td>${esc(t.title)}<div class="mut">${esc(p ? projLabel(p) : '')}</div></td><td>${esc(t.assignee || '')}</td><td>${badge(PRIO, t.priority)}</td></tr>`; }).join('')}</tbody></table>` : '<div class="empty">Nessuna scadenza in arrivo</div>'}</div>
    <div class="card"><h2>Ore ultime 8 settimane</h2><div class="weeks">${weeks.map(w => `<div><b>${w.h ? Math.round(w.h) : ''}</b><i style="height:${Math.round(w.h / maxW * 85)}%"></i>${fdate(w.s).slice(0, 5)}</div>`).join('')}</div></div>
    <div class="card"><h2>Progetti in corso</h2>${active.length ? `<table class="list" style="box-shadow:none"><tbody>${active.map(p => { const m = metrics(p); return `<tr class="click" data-go="#/progetti/${p.id}"><td>${esc(projLabel(p))}<div class="mut">${esc(by('clients', p.client_id)?.name || '')}</div></td><td style="width:120px">${bar(pct(m.done, m.total))}<div class="mut">${m.done}/${m.total} attività</div></td><td style="width:120px">${m.consumed === null ? '<span class="mut">no budget</span>' : bar(Math.round(m.consumed * 100)) + `<div class="mut">budget ${Math.round(m.consumed * 100)}%</div>`}</td></tr>`; }).join('')}</tbody></table>` : '<div class="empty">Nessun progetto in corso</div>'}</div>
    <div class="card"><h2>Proforma da incassare</h2>${toCollect.length ? `<table class="list" style="box-shadow:none"><tbody>${toCollect.sort((a, b) => cmpStr(a.due_date, b.due_date)).map(f => `<tr class="click" data-go="#/proforma/${f.id}"><td>${esc(f.number)}</td><td>${esc(by('clients', f.client_id)?.name || f.doc?.c_nome || '')}</td><td class="nowrap ${late(f.due_date, 'x') ? 'late' : ''}">${fdate(f.due_date)}</td><td class="r">${eur(f.totale)}</td></tr>`).join('')}</tbody></table>` : '<div class="empty">Nulla da incassare</div>'}</div>
  </div>`;
}

// ---------- Progetti ----------
const projFields = () => [
  { k: 'code', l: 'Codice' }, { k: 'name', l: 'Nome progetto', req: true },
  { k: 'client_id', l: 'Cliente', t: 'select', o: v => clientOpts(v), full: true },
  { k: 'status', l: 'Stato', t: 'select', o: v => opts(PSTAT, v || 'in_corso') }, { k: 'manager', l: 'Responsabile', list: people },
  { k: 'start_date', l: 'Inizio', t: 'date' }, { k: 'end_date', l: 'Fine prevista', t: 'date' },
  { k: 'budget', l: 'Budget (€)', t: 'number' }, { k: 'hourly_rate', l: 'Tariffa oraria vendita (€/h)', t: 'number' },
  { k: 'cost_rate', l: 'Costo orario interno (€/h)', t: 'number' }, { k: 'notes', l: 'Note', t: 'textarea', full: true },
];
const editProject = p => formModal(p ? 'Modifica progetto' : 'Nuovo progetto', projFields(), p || { status: 'in_corso' },
  async o => { const row = await save('projects', { ...o, id: p?.id }); if (!p) location.hash = '#/progetti/' + row.id; else rerender(); },
  p && (async () => { await del('projects', p.id); location.hash = '#/progetti'; }));

function vProjects(id) {
  if (id) return vProject(Number(id));
  const f = vProjects.f || (vProjects.f = { q: '', st: 'attivi' });
  const rows = DB.projects.filter(p => (f.st === 'tutti' || (f.st === 'attivi' ? ['preventivo', 'in_corso', 'sospeso'].includes(p.status) : p.status === f.st)) &&
    (!f.q || (projLabel(p) + (by('clients', p.client_id)?.name || '')).toLowerCase().includes(f.q.toLowerCase()))).sort((a, b) => cmpStr(b.created_at, a.created_at));
  $('view').innerHTML = `<div class="bar"><h1>Progetti</h1><input id="fq" placeholder="Cerca…" value="${esc(f.q)}">
    <select id="fst"><option value="attivi">Attivi</option><option value="tutti">Tutti</option>${opts(PSTAT)}</select>
    <button class="btn" data-act="exportProjects">Esporta CSV</button><button class="btn primary" data-act="newProject">+ Nuovo progetto</button></div>
  ${rows.length ? `<table class="list"><thead><tr><th>Progetto</th><th>Cliente</th><th>Stato</th><th>Scadenza</th><th>Attività</th><th>Ore</th><th>Budget consumato</th><th class="r">Fatturato</th></tr></thead><tbody>
  ${rows.map(p => { const m = metrics(p); return `<tr class="click" data-go="#/progetti/${p.id}"><td><b>${esc(p.name)}</b><div class="mut">${esc(p.code || '')}</div></td><td>${esc(by('clients', p.client_id)?.name || '')}</td><td>${badge(PSTAT, p.status)}</td>
  <td class="nowrap ${late(p.end_date, p.status) ? 'late' : ''}">${fdate(p.end_date)}</td><td style="width:110px">${bar(pct(m.done, m.total))}<div class="mut">${m.done}/${m.total}</div></td><td class="nowrap">${hrs(m.hours)}</td>
  <td style="width:120px">${m.consumed === null ? '<span class="mut">—</span>' : bar(Math.round(m.consumed * 100)) + `<div class="mut">${Math.round(m.consumed * 100)}% di ${eur0(p.budget)}</div>`}</td><td class="r">${eur0(m.invoiced)}</td></tr>`; }).join('')}</tbody></table>` : '<div class="empty">Nessun progetto. Crea il primo con “Nuovo progetto”.</div>'}`;
  $('fst').value = f.st;
  $('fq').oninput = e => { f.q = e.target.value; const pos = e.target.selectionStart; rerender(); const n = $('fq'); n.focus(); n.setSelectionRange(pos, pos); };
  $('fst').onchange = e => { f.st = e.target.value; rerender(); };
}

function vProject(id) {
  const p = by('projects', id);
  if (!p) { $('view').innerHTML = '<div class="empty">Progetto non trovato</div>'; return; }
  const m = metrics(p), cl = by('clients', p.client_id);
  const tabs = { attivita: `Attività (${m.total})`, ore: `Ore (${DB.time_entries.filter(t => t.project_id === id).length})`, costi: `Costi (${DB.costs.filter(c => c.project_id === id).length})`, proforma: `Proforma (${m.pfs.length})`, info: 'Dettagli' };
  $('view').innerHTML = `<div class="bar"><h1>${esc(p.name)} ${badge(PSTAT, p.status)}</h1><a href="#/progetti">← Progetti</a><button class="btn" data-act="editProject" data-id="${id}">Modifica</button></div>
  <div class="mut" style="margin:-6px 0 12px">${esc(p.code || '')} ${cl ? '· ' + esc(cl.name) : ''} ${p.manager ? '· Resp. ' + esc(p.manager) : ''} ${p.start_date || p.end_date ? '· ' + fdate(p.start_date) + ' → ' + fdate(p.end_date) : ''}</div>
  <div class="grid g4">
    <div class="card kpi"><div class="l">Avanzamento</div><div class="v">${pct(m.done, m.total)}%</div><div class="s">${m.done}/${m.total} attività</div></div>
    <div class="card kpi"><div class="l">Ore lavorate</div><div class="v">${hrs(m.hours)}</div><div class="s">valore ${eur0(m.workValue)}</div></div>
    <div class="card kpi"><div class="l">Budget</div><div class="v">${p.budget ? eur0(p.budget) : '—'}</div><div class="s ${m.consumed > 1 ? 'bad' : ''}">${m.consumed === null ? '' : 'consumato ' + Math.round(m.consumed * 100) + '% (ore + spese)'}</div></div>
    <div class="card kpi"><div class="l">Fatturato (proforma)</div><div class="v">${eur0(m.invoiced)}</div><div class="s">incassato ${eur0(m.collected)}</div></div>
    <div class="card kpi"><div class="l">Margine</div><div class="v ${m.margin < 0 ? 'late' : ''}">${eur0(m.margin)}</div><div class="s">costi ${eur0(m.internal)} (ore interne + spese)</div></div>
  </div>
  <div class="tabs">${Object.entries(tabs).map(([k, v]) => `<a class="${k === projTab ? 'on' : ''}" data-tab="${k}">${v}</a>`).join('')}</div><div id="tabBody"></div>`;
  const body = $('tabBody');
  if (projTab === 'attivita') body.innerHTML = kanban(id);
  else if (projTab === 'ore') body.innerHTML = timeTable(DB.time_entries.filter(t => t.project_id === id), id);
  else if (projTab === 'costi') body.innerHTML = costTable(id);
  else if (projTab === 'proforma') body.innerHTML = pfTable(m.pfs, id);
  else body.innerHTML = `<div class="card"><pre style="white-space:pre-wrap;font:inherit;margin:0">${esc(p.notes || 'Nessuna nota')}</pre>
    <p class="mut">Tariffa vendita: ${p.hourly_rate ? eur(p.hourly_rate) + '/h' : '—'} · Costo interno: ${p.cost_rate ? eur(p.cost_rate) + '/h' : '—'}</p></div>`;
}

function kanban(pid) {
  const tasks = DB.tasks.filter(t => t.project_id === pid).sort((a, b) => (a.due_date || '9').localeCompare(b.due_date || '9'));
  return `<div class="bar"><button class="btn primary" data-act="newTask" data-pid="${pid}">+ Nuova attività</button><span class="mut">Trascina le schede tra le colonne per cambiare stato.</span></div>
  <div class="kanban">${Object.entries(TSTAT).map(([st, lbl]) => { const ts = tasks.filter(t => t.status === st); return `<div class="col" data-col="${st}"><h3>${lbl}<span class="mut">${ts.length}</span></h3>${ts.map(taskCard).join('')}</div>`; }).join('')}</div>`;
}
const taskCard = t => `<div class="tcard p-${t.priority}" draggable="true" data-task="${t.id}" data-act="editTask" data-id="${t.id}"><b>${esc(t.title)}</b><div class="m">
  ${t.assignee ? `<span>👤 ${esc(t.assignee)}</span>` : ''}${t.due_date ? `<span class="${late(t.due_date, t.status) ? 'late' : ''}">📅 ${fdate(t.due_date)}</span>` : ''}${t.est_hours ? `<span>⏱ ${hrs(sum(DB.time_entries.filter(x => x.task_id === t.id), x => x.hours))} / ${hrs(t.est_hours)}</span>` : ''}</div></div>`;

const taskFields = pid => [
  { k: 'title', l: 'Attività', req: true, full: true },
  { k: 'project_id', l: 'Progetto', t: 'select', o: v => projectOpts(v || pid), req: true, full: true },
  { k: 'status', l: 'Stato', t: 'select', o: v => opts(TSTAT, v || 'da_fare') }, { k: 'priority', l: 'Priorità', t: 'select', o: v => opts(PRIO, v || 'media') },
  { k: 'assignee', l: 'Assegnata a', list: people }, { k: 'due_date', l: 'Scadenza', t: 'date' },
  { k: 'est_hours', l: 'Ore stimate', t: 'number' }, { k: 'notes', l: 'Note', t: 'textarea', full: true },
];
const editTask = (t, pid) => formModal(t ? 'Modifica attività' : 'Nuova attività', taskFields(pid), t || { status: 'da_fare', priority: 'media', project_id: pid },
  async o => { await save('tasks', { ...o, id: t?.id }); rerender(); }, t && (async () => { await del('tasks', t.id); rerender(); }));

// ---------- Attività (tutte) ----------
function vTasks() {
  const f = vTasks.f || (vTasks.f = { st: 'aperte', who: '', pid: '' });
  const rows = DB.tasks.filter(t => (f.st === 'aperte' ? t.status !== 'fatto' : f.st === 'tutte' || t.status === f.st) && (!f.who || t.assignee === f.who) && (!f.pid || t.project_id === Number(f.pid)))
    .sort((a, b) => (a.due_date || '9').localeCompare(b.due_date || '9'));
  $('view').innerHTML = `<div class="bar"><h1>Attività</h1>
    <select id="fst"><option value="aperte">Aperte</option><option value="tutte">Tutte</option>${opts(TSTAT)}</select>
    <select id="fwho"><option value="">Tutti gli assegnatari</option>${people().map(x => `<option ${x === f.who ? 'selected' : ''}>${esc(x)}</option>`).join('')}</select>
    <select id="fpid">${projectOpts(f.pid, 'Tutti i progetti')}</select>
    <button class="btn primary" data-act="newTask">+ Nuova attività</button></div>
  ${rows.length ? `<table class="list"><thead><tr><th>Scadenza</th><th>Attività</th><th>Progetto</th><th>Assegnata a</th><th>Priorità</th><th>Stato</th><th>Ore (reali/stim.)</th></tr></thead><tbody>
  ${rows.map(t => { const p = by('projects', t.project_id); return `<tr class="click" data-act="editTask" data-id="${t.id}"><td class="nowrap ${late(t.due_date, t.status) ? 'late' : ''}">${fdate(t.due_date)}</td><td><b>${esc(t.title)}</b></td><td>${esc(p ? projLabel(p) : '')}</td><td>${esc(t.assignee || '')}</td><td>${badge(PRIO, t.priority)}</td><td>${badge(TSTAT, t.status)}</td><td class="nowrap">${hrs(sum(DB.time_entries.filter(x => x.task_id === t.id), x => x.hours))}${t.est_hours ? ' / ' + hrs(t.est_hours) : ''}</td></tr>`; }).join('')}</tbody></table>` : '<div class="empty">Nessuna attività</div>'}`;
  $('fst').value = f.st;
  $('fst').onchange = e => { f.st = e.target.value; rerender(); }; $('fwho').onchange = e => { f.who = e.target.value; rerender(); }; $('fpid').onchange = e => { f.pid = e.target.value; rerender(); };
}

// ---------- Ore ----------
const timeFields = pid => [
  { k: 'date', l: 'Data', t: 'date', req: true }, { k: 'hours', l: 'Ore', t: 'number', req: true },
  { k: 'project_id', l: 'Progetto', t: 'select', o: v => projectOpts(v || pid), req: true, full: true },
  { k: 'task_id', l: 'Attività (facoltativa)', t: 'select', full: true, o: v => arrOpts(DB.tasks.map(t => [t.id, (by('projects', t.project_id)?.name || '') + ' › ' + t.title]), v, '— nessuna —') },
  { k: 'person', l: 'Persona', list: people, full: true }, { k: 'note', l: 'Note', t: 'textarea', full: true },
];
const editTime = (t, pid) => formModal(t ? 'Modifica ore' : 'Registra ore', timeFields(pid), t || { date: today(), project_id: pid, person: localStorage.getItem('lastPerson') || USER },
  async o => { if (o.person) localStorage.setItem('lastPerson', o.person); await save('time_entries', { ...o, id: t?.id }); rerender(); },
  t && (async () => { await del('time_entries', t.id); rerender(); }));

function timeTable(rows, pid) {
  rows = [...rows].sort((a, b) => cmpStr(b.date, a.date));
  return `<div class="bar">${pid ? `<button class="btn primary" data-act="newTime" data-pid="${pid}">+ Registra ore</button>` : ''}</div>` + (rows.length ? `<table class="list"><thead><tr><th>Data</th>${pid ? '' : '<th>Progetto</th>'}<th>Persona</th><th>Attività</th><th>Note</th><th class="r">Ore</th></tr></thead><tbody>
  ${rows.map(t => { const p = by('projects', t.project_id); return `<tr class="click" data-act="editTime" data-id="${t.id}"><td class="nowrap">${fdate(t.date)}</td>${pid ? '' : `<td>${esc(p ? projLabel(p) : '')}</td>`}<td>${esc(t.person || '')}</td><td>${esc(by('tasks', t.task_id)?.title || '')}</td><td>${esc(t.note || '')}</td><td class="r">${hrs(t.hours)}</td></tr>`; }).join('')}</tbody>
  <tfoot><tr><td colspan="${pid ? 4 : 5}">Totale</td><td class="r">${hrs(sum(rows, t => t.hours))}</td></tr></tfoot></table>` : '<div class="empty">Nessuna ora registrata</div>');
}
function vTime() {
  const f = vTime.f || (vTime.f = { m: today().slice(0, 7), who: '', pid: '' });
  const rows = DB.time_entries.filter(t => (!f.m || t.date.startsWith(f.m)) && (!f.who || t.person === f.who) && (!f.pid || t.project_id === Number(f.pid)));
  $('view').innerHTML = `<div class="bar"><h1>Ore</h1><input type="month" id="fm" value="${f.m}">
    <select id="fwho"><option value="">Tutte le persone</option>${people().map(x => `<option ${x === f.who ? 'selected' : ''}>${esc(x)}</option>`).join('')}</select>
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
  return `<div class="bar"><button class="btn primary" data-act="newCost" data-pid="${pid}">+ Nuovo costo</button></div>` + (rows.length ? `<table class="list"><thead><tr><th>Data</th><th>Descrizione</th><th>Fornitore</th><th class="r">Importo</th></tr></thead><tbody>
  ${rows.map(c => `<tr class="click" data-act="editCost" data-id="${c.id}"><td class="nowrap">${fdate(c.date)}</td><td>${esc(c.description || '')}</td><td>${esc(c.supplier || '')}</td><td class="r">${eur(c.amount)}</td></tr>`).join('')}</tbody>
  <tfoot><tr><td colspan="3">Totale spese</td><td class="r">${eur(sum(rows, c => c.amount))}</td></tr></tfoot></table>` : '<div class="empty">Nessuna spesa registrata (fornitori, trasferte, licenze…)</div>');
}

// ---------- Clienti ----------
const clientFields = () => [
  { k: 'name', l: 'Ragione sociale', req: true, full: true }, { k: 'piva', l: 'P.IVA' }, { k: 'cf', l: 'Codice fiscale' },
  { k: 'address', l: 'Indirizzo' }, { k: 'civ', l: 'Civico' }, { k: 'cap', l: 'CAP' }, { k: 'city', l: 'Comune' }, { k: 'prov', l: 'Provincia' }, { k: 'country', l: 'Nazione' },
  { k: 'sdi', l: 'Codice destinatario SDI' }, { k: 'pec', l: 'PEC' }, { k: 'email', l: 'Email' }, { k: 'phone', l: 'Telefono' }, { k: 'notes', l: 'Note', t: 'textarea', full: true }];
const editClient = c => formModal(c ? 'Modifica cliente' : 'Nuovo cliente', clientFields(), c || { country: 'IT' },
  async o => { await save('clients', { ...o, id: c?.id }); rerender(); }, c && (async () => { await del('clients', c.id); rerender(); }));
function vClients() {
  const rows = [...DB.clients].sort((a, b) => cmpStr(a.name, b.name));
  $('view').innerHTML = `<div class="bar"><h1>Clienti</h1><button class="btn primary" data-act="newClient">+ Nuovo cliente</button></div>` + (rows.length ? `<table class="list"><thead><tr><th>Cliente</th><th>P.IVA</th><th>Contatti</th><th>Progetti</th><th class="r">Fatturato</th></tr></thead><tbody>
  ${rows.map(c => { const ps = DB.projects.filter(p => p.client_id === c.id); return `<tr class="click" data-act="editClient" data-id="${c.id}"><td><b>${esc(c.name)}</b><div class="mut">${esc([c.city, c.prov].filter(Boolean).join(' '))}</div></td><td>${esc(c.piva || '')}</td><td>${esc(c.email || c.pec || '')}<div class="mut">${esc(c.phone || '')}</div></td><td>${ps.length}</td><td class="r">${eur0(sum(DB.proformas.filter(f => f.client_id === c.id), f => f.imponibile))}</td></tr>`; }).join('')}</tbody></table>` : '<div class="empty">Nessun cliente</div>');
}

// ---------- Proforma: elenco ----------
function pfTable(rows, pid) {
  rows = [...rows].sort((a, b) => cmpStr(b.date + b.number, a.date + a.number));
  return `<div class="bar">${pid ? `<a class="btn primary" style="text-decoration:none" href="#/proforma/new?project=${pid}">+ Nuova proforma</a>` : ''}</div>` + (rows.length ? `<table class="list"><thead><tr><th>Numero</th><th>Data</th><th>Cliente</th>${pid ? '' : '<th>Progetto</th>'}<th>Scadenza</th><th>Stato</th><th class="r">Imponibile</th><th class="r">Totale</th></tr></thead><tbody>
  ${rows.map(f => `<tr class="click" data-go="#/proforma/${f.id}"><td><b>${esc(f.number)}</b></td><td>${fdate(f.date)}</td><td>${esc(by('clients', f.client_id)?.name || f.doc?.c_nome || '')}</td>${pid ? '' : `<td>${esc(by('projects', f.project_id)?.name || '')}</td>`}
  <td class="nowrap ${f.status === 'emessa' && late(f.due_date, 'x') ? 'late' : ''}">${fdate(f.due_date)}</td><td><select data-pfstatus="${f.id}" onclick="event.stopPropagation()">${opts(FSTAT, f.status || 'emessa')}</select>${f.status_date ? `<div class="mut">${fdate(f.status_date)}</div>` : ''}</td><td class="r">${eur(f.imponibile)}</td><td class="r">${eur(f.totale)}</td></tr>`).join('')}</tbody>
  <tfoot><tr><td colspan="${pid ? 5 : 6}">Totale</td><td class="r">${eur(sum(rows, f => f.imponibile))}</td><td class="r">${eur(sum(rows, f => f.totale))}</td></tr></tfoot></table>` : '<div class="empty">Nessuna proforma</div>');
}
function vProformas(id) {
  if (id) return vPfEditor(id);
  const f = vProformas.f || (vProformas.f = { q: '', y: '', st: '' });
  const years = [...new Set(DB.proformas.map(x => (x.date || '').slice(0, 4)).filter(Boolean))].sort().reverse();
  const rows = DB.proformas.filter(x => (!f.q || (x.number + ' ' + (x.doc?.c_nome || '')).toLowerCase().includes(f.q.toLowerCase())) && (!f.y || (x.date || '').startsWith(f.y)) && (!f.st || (x.status || 'emessa') === f.st));
  const tot = fn => sum(rows.filter(fn), x => x.totale);
  vProformas.rows = rows;
  $('view').innerHTML = `<div class="bar"><h1>Fatture proforma</h1><input id="fq" placeholder="Cerca numero o cliente…" value="${esc(f.q)}">
    <select id="fy"><option value="">Tutti gli anni</option>${years.map(y => `<option ${y === f.y ? 'selected' : ''}>${y}</option>`).join('')}</select>
    <select id="fs"><option value="">Tutti gli stati</option>${opts(FSTAT, f.st)}</select>
    <button class="btn" data-act="exportPf">Esporta CSV</button><a class="btn primary" style="text-decoration:none" href="#/proforma/new">+ Nuova proforma</a></div>
    <div class="grid g4" style="margin-bottom:12px"><div class="card kpi"><div class="l">Proforma</div><div class="v">${rows.length}</div></div>
    <div class="card kpi"><div class="l">Totale</div><div class="v">${eur0(tot(() => true))}</div></div>
    <div class="card kpi"><div class="l">Pagate</div><div class="v">${eur0(tot(x => x.status === 'pagata'))}</div></div>
    <div class="card kpi"><div class="l">Da incassare</div><div class="v">${eur0(tot(x => x.status !== 'pagata'))}</div></div></div>` + pfTable(rows);
  $('fq').oninput = e => { f.q = e.target.value; const pos = e.target.selectionStart; rerender(); const n = $('fq'); n.focus(); n.setSelectionRange(pos, pos); };
  $('fy').onchange = e => { f.y = e.target.value; rerender(); }; $('fs').onchange = e => { f.st = e.target.value; rerender(); };
}

// ---------- Proforma: editor ----------
const NATURE = [['N1', 'N1 - Escluse art.15'], ['N2.1', 'N2.1 - Non soggette art.7'], ['N2.2', 'N2.2 - Non soggette altri casi'], ['N3.5', "N3.5 - Non imp. dichiarazioni d'intento"], ['N4', 'N4 - Esenti'], ['N6.9', 'N6.9 - Reverse charge altri casi']];
const PF_IDS = ['number', 'date', 'due_date', 'c_nome', 'c_piva', 'c_cf', 'c_ind', 'c_civ', 'c_cap', 'c_com', 'c_prov', 'c_naz', 'c_sdi', 'c_pec', 'c_email', 'p_mod', 'esig', 'note'];
let pf = null; // { id, client_id, project_id, doc }
const newLine = () => ({ desc: '', qty: 1, price: 0, iva: 22, natura: 'N2.2' });
function nextNumber() {
  const yy = String(new Date().getFullYear()).slice(2); let max = 0;
  DB.proformas.forEach(f => { const m = String(f.number).match(/(\d+)\/(\d+)$/); if (m && m[2] === yy) max = Math.max(max, parseInt(m[1], 10)); });
  return `${S.prefissoNumero} ${max + 1}/${yy}`;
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
  const d = pf.doc, v = k => esc(d[k] ?? '');
  $('view').innerHTML = `<div class="bar"><h1>${pf.id ? 'Proforma ' + esc(d.number) : 'Nuova proforma'}</h1><a href="#/proforma">← Elenco</a>
    <button class="btn primary" data-act="pfSave">Salva</button><button class="btn" data-act="pfPrint">Stampa / Salva PDF</button><button class="btn" data-act="pfXml">Scarica XML (Aruba)</button><button class="btn light" data-act="pfJson">Salva JSON</button><button class="btn light" data-act="pfLoadJson">Apri JSON</button><input type="file" id="pfFile" accept=".json" hidden>${pf.id ? '<button class="btn danger" data-act="pfDelete">Elimina</button>' : ''}</div>
  <div class="pf"><div class="pf-form">
    <div class="row"><div><label>Numero</label><input data-f="number" value="${v('number')}"></div><div><label>Data</label><input type="date" data-f="date" value="${v('date')}"></div><div><label>Scadenza</label><input type="date" data-f="due_date" value="${v('due_date')}"></div></div>
    <label>Progetto collegato</label><select id="pfProject">${projectOpts(pf.project_id, '— nessuno —')}</select>
    <h2>Cliente</h2><label>Cliente in anagrafica (compila i dati)</label><select id="pfClient">${clientOpts(pf.client_id)}</select>
    <div class="row" style="align-items:end"><div style="flex:3"><label>Ragione sociale *</label><input data-f="c_nome" value="${v('c_nome')}"></div><button class="btn light sm" data-act="pfSaveClient" style="flex:0 0 auto;margin-bottom:2px">Salva cliente</button></div>
    <div class="row"><div><label>P.IVA</label><input data-f="c_piva" value="${v('c_piva')}"></div><div><label>Cod. fiscale</label><input data-f="c_cf" value="${v('c_cf')}"></div></div>
    <div class="row"><div style="flex:3"><label>Indirizzo</label><input data-f="c_ind" value="${v('c_ind')}"></div><div><label>Civico</label><input data-f="c_civ" value="${v('c_civ')}"></div></div>
    <div class="row"><div><label>CAP</label><input data-f="c_cap" value="${v('c_cap')}"></div><div style="flex:2"><label>Comune</label><input data-f="c_com" value="${v('c_com')}"></div><div><label>Prov.</label><input data-f="c_prov" maxlength="2" value="${v('c_prov')}"></div><div><label>Naz.</label><input data-f="c_naz" maxlength="2" value="${v('c_naz')}"></div></div>
    <div class="row"><div><label>Cod. destinatario</label><input data-f="c_sdi" maxlength="7" value="${v('c_sdi')}"></div><div><label>PEC</label><input data-f="c_pec" value="${v('c_pec')}"></div></div>
    <label>Email di riferimento / Contatti (opzionale)</label><input data-f="c_email" value="${v('c_email')}"><div class="mut" style="font-size:11.5px;margin-top:4px">Non entra nell'XML (il tracciato FatturaPA non la prevede per il cliente): inseriscila anche in Aruba, nel campo Contatti dell'anagrafica cliente.</div>
    <h2>Righe</h2><div id="pfLines"></div><button class="btn light sm" data-act="pfAddLine">+ Aggiungi riga</button>
    ${pf.project_id ? '<button class="btn light sm" data-act="pfHours">Importa ore progetto</button>' : ''}
    <h2>Pagamento</h2><div class="row"><div><label>Modalità</label><select data-f="p_mod">${arrOpts([['MP05', 'Bonifico'], ['MP08', 'Carta'], ['MP12', 'RIBA'], ['MP19', 'SEPA DD']], d.p_mod)}</select></div>
    <div><label>Esigibilità IVA</label><select data-f="esig">${arrOpts([['I', 'Immediata'], ['D', 'Differita'], ['S', 'Split payment']], d.esig)}</select></div></div>
    <label>Note</label><textarea data-f="note">${v('note')}</textarea>
  </div><div class="pf-prev" id="pfPreview"></div></div>`;
  pfLines(); pfRender();
}
function vPfEditorRefresh() {
  PF_IDS.forEach(k => { const i = document.querySelector(`[data-f="${k}"]`); if (i) i.value = pf.doc[k] ?? ''; });
  pfLines(); pfRender();
}
function pfLines() {
  $('pfLines').innerHTML = pf.doc.lines.map((l, i) => `<div class="pfline"><button class="del" data-act="pfDelLine" data-i="${i}" title="Elimina riga">×</button>
    <label>Descrizione</label><input data-li="${i}" data-lk="desc" value="${esc(l.desc)}">
    <div class="row"><div><label>Quantità</label><input data-li="${i}" data-lk="qty" value="${esc(l.qty)}"></div><div><label>Prezzo €</label><input data-li="${i}" data-lk="price" value="${esc(l.price)}"></div>
    <div><label>IVA %</label><select data-li="${i}" data-lk="iva">${[22, 10, 5, 4, 0].map(x => `<option ${+l.iva === x ? 'selected' : ''}>${x}</option>`).join('')}</select></div></div>
    ${+l.iva === 0 ? `<label>Natura (IVA 0)</label><select data-li="${i}" data-lk="natura">${arrOpts(NATURE, l.natura)}</select>` : ''}</div>`).join('');
}
function pfCalc(d) {
  const rows = d.lines.filter(l => String(l.desc).trim() || num(l.price)).map(l => ({ ...l, q: num(l.qty), p: num(l.price), tot: r2(num(l.qty) * num(l.price)), iva: +l.iva }));
  const g = {}; rows.forEach(r => { const k = r.iva + '|' + (r.iva === 0 ? r.natura : ''); (g[k] ||= { iva: r.iva, natura: r.iva === 0 ? r.natura : '', imp: 0 }).imp += r.tot; });
  const riep = Object.values(g).map(x => ({ ...x, imp: r2(x.imp), tax: r2(x.imp * x.iva / 100) }));
  const imponibile = r2(sum(riep, x => x.imp)), iva = r2(sum(riep, x => x.tax));
  return { rows, riep, imponibile, iva, totale: r2(imponibile + iva) };
}
function pfRender() {
  const d = pf.doc, c = pfCalc(d), cli = (d.c_nome || '').trim();
  $('pfPreview').innerHTML = `<div class="page">
    <div class="doc-head"><div class="logo"><img src="${esc(S.logo)}" alt="Mindly"></div><div class="doc-title"><b>FATTURA PROFORMA</b><span>nr. ${esc(d.number)} del ${fdate(d.date)}</span></div></div>
    <div class="parties"><div><h3>FORNITORE</h3><b>${esc(S.denominazione)}</b><br>P.IVA: IT${esc(S.piva)}<br>C.F.: ${esc(S.cf)}<br>${esc(S.indirizzo)}<br>${esc(S.cap)} - ${esc(S.comune)} (${esc(S.provincia)}) - ${esc(S.nazione)}<br>Telefono: ${esc(S.telefono)}<br>${esc(S.email)}<br>Riferimento amministrazione:<br>${esc(S.riferimentoAmministrazione)}</div>
    <div class="cli"><h3>CLIENTE</h3>${cli ? `<b>${esc(cli)}</b><br>` : ''}${d.c_piva ? `P.IVA: ${esc(d.c_naz || 'IT')}${esc(d.c_piva)}<br>` : ''}${d.c_cf ? `C.F.: ${esc(d.c_cf)}<br>` : ''}
      ${esc(d.c_ind)}${d.c_civ ? ', ' + esc(d.c_civ) : ''}<br>${esc(d.c_cap)} - ${esc(d.c_com)}${d.c_prov ? ` (${esc(d.c_prov.toUpperCase())})` : ''} - ${esc(d.c_naz)}${d.c_sdi ? `<br>Codice destinatario: ${esc(d.c_sdi)}` : ''}${d.c_pec ? `<br>PEC: ${esc(d.c_pec)}` : ''}${d.c_email ? `<br>Email: ${esc(d.c_email)}` : ''}</div></div>
    <div class="sec">Prodotti e servizi</div>
    <table class="t"><tr><th>NR</th><th>DESCRIZIONE</th><th class="r">QUANTITA'</th><th class="r">PREZZO</th><th class="r">IMPORTO</th><th>IVA</th><th>NATURA IVA</th></tr>
    ${c.rows.map((r, i) => `<tr><td>${i + 1}</td><td>${esc(r.desc)}</td><td class="r">${r.q.toLocaleString('it-IT')}</td><td class="r">${eur(r.p)}</td><td class="r">${eur(r.tot)}</td><td>${r.iva} %</td><td>${r.iva === 0 ? esc(r.natura) : '-'}</td></tr>`).join('')}</table>
    <div class="sec">Metodo di pagamento</div>
    <table class="t"><tr><th>NR RATA</th><th>MODALITÀ</th><th>PAGAMENTO</th><th>BANCA</th><th>IBAN</th><th>BIC/SWIFT</th><th>DATA SCADENZA</th><th class="r">IMPORTO</th></tr>
    <tr><td>1</td><td>${{ MP05: 'Bonifico', MP08: 'Carta', MP12: 'RIBA', MP19: 'SEPA DD' }[d.p_mod] || ''}</td><td>Pagamento in unica soluzione</td><td>${esc(S.banca)}</td><td>${esc(S.iban)}</td><td>${esc(S.bic)}</td><td>${fdate(d.due_date)}</td><td class="r">${eur(c.totale)}</td></tr></table>
    <div class="sec">Regime fiscale</div><div style="font-size:9pt">REGIME FISCALE<br>RF01 - Ordinario</div>
    <div class="totals"><div><div class="sec left" style="text-align:center">Riepilogo IVA</div><table class="t"><tr><th>IVA</th><th>NATURA</th><th class="r">IMPONIBILE</th><th class="r">IMPOSTA</th></tr>
      ${c.riep.map(g => `<tr><td>${g.iva}%</td><td>${esc(g.natura)}</td><td class="r">${eur(g.imp)}</td><td class="r">${eur(g.tax)}</td></tr>`).join('')}</table></div>
    <div><div class="sec left" style="text-align:center">Calcolo fattura</div><table class="calc" style="width:100%"><tr><td>Importo prodotti o servizi</td><td class="r">${eur(c.imponibile)}</td></tr><tr><td>Totale imponibile</td><td class="r">${eur(c.imponibile)}</td></tr><tr><td>Totale IVA</td><td class="r">${eur(c.iva)}</td></tr><tr><td><b>Totale documento</b></td><td class="r"><b>${eur(c.totale)}</b></td></tr></table>
      <div class="net"><span>Netto a pagare</span><b>${eur(c.totale)}</b></div></div></div>
    ${(d.note || '').trim() ? `<div class="notebox"><div class="sec left" style="margin-top:0">Note</div><div class="notes">${esc(d.note)}</div></div>` : ''}
    <div class="foot">Fattura proforma priva di valore fiscale - non costituisce documento valido ai fini IVA. La fattura elettronica sarà emessa al momento del pagamento/prestazione.</div></div>`;
}
const xe = s => esc(s).replace(/&#39;/g, '&apos;');
function pfXml(d, c) {
  const cod = (d.c_sdi || '').trim().toUpperCase() || '0000000', naz = (d.c_naz || 'IT').toUpperCase();
  const prog = ((d.number.match(/\d+/) || ['1'])[0]).padStart(5, '0'), f = n => n.toFixed(2);
  const sede = (ind, cap, com, prov, n, civ) => `<Sede><Indirizzo>${xe(ind)}</Indirizzo>${civ ? `<NumeroCivico>${xe(civ)}</NumeroCivico>` : ''}<CAP>${xe(cap)}</CAP><Comune>${xe(com)}</Comune>${prov ? `<Provincia>${xe(prov.toUpperCase())}</Provincia>` : ''}<Nazione>${n}</Nazione></Sede>`;
  const causale = (d.note || '').replace(/\s+/g, ' ').trim().match(/.{1,200}/g) || [];
  return `<?xml version="1.0" encoding="UTF-8"?>
<p:FatturaElettronica versione="FPR12" xmlns:ds="http://www.w3.org/2000/09/xmldsig#" xmlns:p="http://ivaservizi.agenziaentrate.gov.it/docs/xsd/fatture/v1.2" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:schemaLocation="http://ivaservizi.agenziaentrate.gov.it/docs/xsd/fatture/v1.2 http://www.fatturapa.gov.it/export/fatturazione/sdi/fatturapa/v1.2/Schema_del_file_xml_FatturaPA_versione_1.2.xsd">
<FatturaElettronicaHeader>
<DatiTrasmissione><IdTrasmittente><IdPaese>IT</IdPaese><IdCodice>${S.idTrasmittente}</IdCodice></IdTrasmittente><ProgressivoInvio>${prog}</ProgressivoInvio><FormatoTrasmissione>FPR12</FormatoTrasmissione><CodiceDestinatario>${cod}</CodiceDestinatario>${cod === '0000000' && d.c_pec ? `<PECDestinatario>${xe(d.c_pec)}</PECDestinatario>` : ''}</DatiTrasmissione>
<CedentePrestatore><DatiAnagrafici><IdFiscaleIVA><IdPaese>IT</IdPaese><IdCodice>${S.piva}</IdCodice></IdFiscaleIVA><CodiceFiscale>${S.cf}</CodiceFiscale><Anagrafica><Denominazione>${xe(S.denominazione)}</Denominazione></Anagrafica><RegimeFiscale>${S.regimeFiscale}</RegimeFiscale></DatiAnagrafici>${sede(S.indirizzo, S.cap, S.comune, S.provincia, S.nazione)}<Contatti><Telefono>${S.telefono}</Telefono><Email>${S.email}</Email></Contatti></CedentePrestatore>
<CessionarioCommittente><DatiAnagrafici>${d.c_piva ? `<IdFiscaleIVA><IdPaese>${naz}</IdPaese><IdCodice>${xe(d.c_piva)}</IdCodice></IdFiscaleIVA>` : ''}${d.c_cf ? `<CodiceFiscale>${xe(d.c_cf)}</CodiceFiscale>` : ''}<Anagrafica><Denominazione>${xe(d.c_nome)}</Denominazione></Anagrafica></DatiAnagrafici>${sede(d.c_ind, d.c_cap, d.c_com, d.c_prov, naz, d.c_civ)}</CessionarioCommittente>
</FatturaElettronicaHeader>
<FatturaElettronicaBody>
<DatiGenerali><DatiGeneraliDocumento><TipoDocumento>TD01</TipoDocumento><Divisa>EUR</Divisa><Data>${d.date}</Data><Numero>${xe(d.number)}</Numero><ImportoTotaleDocumento>${f(c.totale)}</ImportoTotaleDocumento>${causale.map(t => `<Causale>${xe(t)}</Causale>`).join('')}</DatiGeneraliDocumento></DatiGenerali>
<DatiBeniServizi>
${c.rows.map((r, i) => `<DettaglioLinee><NumeroLinea>${i + 1}</NumeroLinea><Descrizione>${xe(r.desc)}</Descrizione><Quantita>${r.q.toFixed(2)}</Quantita><PrezzoUnitario>${r.p.toFixed(2)}</PrezzoUnitario><PrezzoTotale>${f(r.tot)}</PrezzoTotale><AliquotaIVA>${f(r.iva)}</AliquotaIVA>${r.iva === 0 ? `<Natura>${r.natura}</Natura>` : ''}</DettaglioLinee>`).join('\n')}
${c.riep.map(g => `<DatiRiepilogo><AliquotaIVA>${f(g.iva)}</AliquotaIVA>${g.iva === 0 ? `<Natura>${g.natura}</Natura>` : ''}<ImponibileImporto>${f(g.imp)}</ImponibileImporto><Imposta>${f(g.tax)}</Imposta><EsigibilitaIVA>${d.esig}</EsigibilitaIVA>${g.iva === 0 ? '<RiferimentoNormativo>Operazione non imponibile/esente</RiferimentoNormativo>' : ''}</DatiRiepilogo>`).join('\n')}
</DatiBeniServizi>
<DatiPagamento><CondizioniPagamento>TP02</CondizioniPagamento><DettaglioPagamento><ModalitaPagamento>${d.p_mod}</ModalitaPagamento>${d.due_date ? `<DataScadenzaPagamento>${d.due_date}</DataScadenzaPagamento>` : ''}<ImportoPagamento>${f(c.totale)}</ImportoPagamento><IstitutoFinanziario>${xe(S.banca)}</IstitutoFinanziario><IBAN>${S.iban}</IBAN><BIC>${S.bic}</BIC></DettaglioPagamento></DatiPagamento>
</FatturaElettronicaBody>
</p:FatturaElettronica>
`;
}

// ---------- login ----------
function showLogin() { $('app').hidden = true; $('login').hidden = false; }
async function start() {
  await reload(); $('login').hidden = true; $('app').hidden = false; $('whoName').textContent = USER;
  if (!location.hash) location.hash = '#/dashboard'; route();
}
$('loginForm').onsubmit = async e => {
  e.preventDefault(); $('loginErr').textContent = '';
  try { const r = await api('login', Object.fromEntries(new FormData(e.target))); USER = r.user; e.target.reset(); await start(); }
  catch (er) { $('loginErr').textContent = er.message; }
};

// ---------- eventi ----------
const actions = {
  logout: async () => { await api('logout', {}); location.hash = ''; showLogin(); },
  newProject: () => editProject(), editProject: el => editProject(by('projects', el.dataset.id)),
  exportProjects: () => csv('progetti.csv', [['Codice', 'Progetto', 'Cliente', 'Stato', 'Inizio', 'Fine', 'Budget', 'Ore', 'Valore ore', 'Spese', 'Fatturato', 'Margine'], ...DB.projects.map(p => { const m = metrics(p); return [p.code, p.name, by('clients', p.client_id)?.name, PSTAT[p.status], p.start_date, p.end_date, p.budget, r2(m.hours), r2(m.workValue), r2(m.expenses), r2(m.invoiced), r2(m.margin)]; })]),
  newTask: el => editTask(null, el.dataset.pid ? Number(el.dataset.pid) : undefined), editTask: el => editTask(by('tasks', el.dataset.id)),
  newTime: el => editTime(null, el.dataset.pid ? Number(el.dataset.pid) : undefined), editTime: el => editTime(by('time_entries', el.dataset.id)),
  exportTime: () => csv('ore.csv', [['Data', 'Progetto', 'Persona', 'Attività', 'Ore', 'Note'], ...(vTime.rows || []).sort((a, b) => cmpStr(a.date, b.date)).map(t => [t.date, by('projects', t.project_id)?.name, t.person, by('tasks', t.task_id)?.title, String(t.hours).replace('.', ','), t.note])]),
  newCost: el => editCost(null, Number(el.dataset.pid)), editCost: el => editCost(by('costs', el.dataset.id)),
  newClient: () => editClient(), editClient: el => editClient(by('clients', el.dataset.id)),
  pfAddLine: () => { pf.doc.lines.push(newLine()); pfLines(); pfRender(); },
  pfDelLine: el => { pf.doc.lines.splice(Number(el.dataset.i), 1); if (!pf.doc.lines.length) pf.doc.lines.push(newLine()); pfLines(); pfRender(); },
  pfHours: () => { const p = by('projects', pf.project_id); const h = sum(DB.time_entries.filter(t => t.project_id === p.id), t => t.hours);
    pf.doc.lines.push({ ...newLine(), desc: `Attività di consulenza – ${p.name}`, qty: r2(h) || 1, price: num(p.hourly_rate) }); pfLines(); pfRender(); },
  pfPrint: () => { const t = document.title; document.title = 'Proforma_' + slug(pf.doc.number) + '_' + slug(pf.doc.c_nome || ''); window.print(); document.title = t; },
  pfXml: () => {
    const d = pf.doc;
    if (!(d.c_nome || '').trim()) return alert('Inserisci la ragione sociale del cliente.');
    if (!(d.c_piva || '').trim() && !(d.c_cf || '').trim()) return alert('Servono P.IVA o codice fiscale del cliente.');
    if (!(d.c_sdi || '').trim() && !(d.c_pec || '').trim() && !confirm('Nessun codice destinatario né PEC: verrà usato 0000000. Continuare?')) return;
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
  if (el.dataset.f) { pf.doc[el.dataset.f] = el.value; pfRender(); }
  if (el.dataset.lk) { const l = pf.doc.lines[+el.dataset.li]; l[el.dataset.lk] = el.dataset.lk === 'iva' ? +el.value : el.value; if (el.dataset.lk === 'iva') pfLines(); pfRender(); }
});
document.addEventListener('change', async e => {
  const el = e.target;
  if (el.id === 'pfClient' && pf) { pf.client_id = el.value ? Number(el.value) : ''; const c = by('clients', el.value); if (c) { Object.assign(pf.doc, clientToDoc(c)); PF_IDS.filter(k => k.startsWith('c_')).forEach(k => { const i = document.querySelector(`[data-f="${k}"]`); if (i) i.value = pf.doc[k] || ''; }); pfRender(); } }
  if (el.id === 'pfFile' && pf) {
    const file = el.files[0]; el.value = '';
    if (file) file.text().then(t => { try { const j = JSON.parse(t); pf.doc = { ...pf.doc, ...j, lines: j.lines?.length ? j.lines : [newLine()] }; delete pf.doc._totale; vPfEditorRefresh(); } catch { toast('File non valido', true); } });
  }
  if (el.dataset.f === 'date' && pf && !pf.id) {
    const y = (el.value || '').slice(0, 4), m = (pf.doc.number || '').match(/^(\S+) (\d+)\/(\d+)$/);
    if (y && m && m[3] !== y.slice(2)) { const yy = y.slice(2); let max = 0; DB.proformas.forEach(f => { const k = String(f.number).match(/(\d+)\/(\d+)$/); if (k && k[2] === yy) max = Math.max(max, +k[1]); }); pf.doc.number = `${S.prefissoNumero} ${max + 1}/${yy}`; document.querySelector('[data-f="number"]').value = pf.doc.number; pfRender(); }
  }
  if (el.id === 'pfProject' && pf) { pf.project_id = el.value ? Number(el.value) : ''; }
  if (el.dataset.pfstatus) {
    try { await save('proformas', { id: Number(el.dataset.pfstatus), status: el.value, status_date: el.value === 'emessa' ? null : today() }); toast('Stato aggiornato'); rerender(); } catch (er) { toast(er.message, true); }
  }
});
// drag & drop kanban
let dragId = null;
document.addEventListener('dragstart', e => { const c = e.target.closest?.('[data-task]'); if (c) { dragId = c.dataset.task; e.dataTransfer.effectAllowed = 'move'; } });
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
api('me').then(r => { USER = r.user; return start(); }).catch(() => showLogin());
})();
