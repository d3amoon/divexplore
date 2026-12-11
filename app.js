// Copyright © 2026 Dive_xplore. All rights reserved.
// Divexplore web app: the screens of the iPhone app (App/DivePlanner) on top of engine.js.
{
  const K = window.DivePlanKit;
  const view = document.getElementById('view');
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmt = K.fmt;
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const inClaude = !!(window.claude && typeof window.claude.use === 'function');
  const TABS = ['plan', 'gas', 'sites', 'checklists', 'more'];
  const TITLES = { plan: 'Plan', gas: 'Gas', sites: 'Sites', checklists: 'Checklists', more: 'More' };

  // ---------- Saved state (this browser only) ----------
  const KEY = { lib: 'divexplore.library', cur: 'divexplore.current', ok: 'divexplore.acceptedDisclaimer' };
  let storageOK = true;
  const read = k => { try { return localStorage.getItem(k); } catch (e) { storageOK = false; return null; } };
  const write = (k, v) => { try { localStorage.setItem(k, v); } catch (e) { storageOK = false; } };

  const S = {
    units: 'metric', accepted: false,
    input: K.defaultInput({ depth: 45, bottomTime: 25, decoGases: [K.gas(50), K.O2] }),
    cylinders: [K.Cylinders.twin12(K.AIR), K.Cylinders.al80(K.gas(50)), K.Cylinders.al40(K.O2)],
    gasSettings: K.defaultGasSettings(),
    siteID: null, planID: null,
    // Repeat dives later the same day ([{surfaceInterval, input}]) and which dive is on screen (0 = first).
    later: [], dive: 0,
    library: K.emptyLibrary(),
  };
  const MAX_DIVES = 5, MAX_LEVELS = 6;
  const ui = { tab: 'plan', sub: null, open: {}, edit: false, tool: { gas: K.gas(32), depth: 30, maxPpO2: 1.4 }, msg: null, dl: null, install: null, pushed: false };

  function restore(cur, lib, accepted) {
    try { if (lib) S.library = K.parseLibrary(lib); } catch (e) { /* keep an empty library */ }
    try {
      const c = cur ? JSON.parse(cur) : null;
      if (c) {
        if (c.units === 'imperial' || c.units === 'metric') S.units = c.units;
        if (K.validInput(c.input)) S.input = K.normalizeInput(c.input);
        S.later = K.normalizeLaterDives(c.later);
        S.dive = Number.isInteger(c.dive) ? clamp(c.dive, 0, S.later.length) : 0;
        if (Array.isArray(c.cylinders) && c.cylinders.every(K.validCylinder)) S.cylinders = c.cylinders;
        if (K.validSettings(c.gasSettings)) S.gasSettings = c.gasSettings;
        S.siteID = typeof c.siteID === 'string' ? c.siteID : null;
        S.planID = typeof c.planID === 'string' ? c.planID : null;
      }
    } catch (e) { /* defaults */ }
    S.accepted = accepted === '1' || accepted === true;
  }
  function persist() {
    write(KEY.lib, K.libraryJSON(S.library));
    write(KEY.cur, JSON.stringify({ units: S.units, input: S.input, later: S.later, dive: S.dive, cylinders: S.cylinders, gasSettings: S.gasSettings, siteID: S.siteID, planID: S.planID }));
  }
  const commit = () => { persist(); render(); };

  // ---------- Store actions (PlanStore in the iPhone app) ----------
  const U = () => K.units(S.units);
  const site = id => S.library.sites.find(s => s.id === id) || null;
  const savedPlan = id => S.library.plans.find(p => p.id === id) || null;
  const cylById = id => S.cylinders.find(c => c.id === id);
  // The day's dives: S.input is the first, S.later holds the repeat dives. cur() is the dive on screen.
  const inputs = () => [S.input].concat(S.later.map(d => d.input));
  const cur = () => (S.dive > 0 && S.later[S.dive - 1]) ? S.later[S.dive - 1].input : S.input;
  // {plan} or {error} for the dive on screen, planned with what the earlier dives left behind.
  function computePlan() { const day = K.planDay(S.input, S.later); return day[S.dive] || day[0]; }

  function startPlan(st) {
    S.siteID = st.id;
    S.planID = null;
    for (const i of inputs()) {
      i.environment = st.water === 'fresh' ? K.Env.fresh : K.Env.sea;
      if (typeof st.maxDepth === 'number') {
        i.depth = Math.min(i.depth, st.maxDepth);
        for (const l of i.levels) l.depth = Math.min(l.depth, st.maxDepth);
      }
    }
  }
  function saveCurrentPlan(name) {
    const id = S.planID || K.uuid();
    const rec = { id, name, date: K.isoDate(Date.now()), siteID: S.siteID || undefined,
      input: clone(S.input), cylinders: clone(S.cylinders), gasSettings: clone(S.gasSettings),
      notes: savedPlan(id)?.notes || '', laterDives: clone(S.later) };
    const i = S.library.plans.findIndex(p => p.id === id);
    if (i >= 0) S.library.plans[i] = rec; else S.library.plans.push(rec);
    S.planID = id;
  }
  function openPlan(p) {
    S.input = clone(p.input);
    S.later = clone(p.laterDives || []);
    S.dive = 0;
    S.cylinders = clone(p.cylinders);
    S.gasSettings = clone(p.gasSettings);
    S.siteID = p.siteID || null;
    S.planID = p.id;
  }
  const clone = o => JSON.parse(JSON.stringify(o));
  const plansAt = st => S.library.plans.filter(p => p.siteID === st.id).sort((a, b) => Date.parse(b.date) - Date.parse(a.date));

  // ---------- Small pieces ----------
  let F = {};   // steppers on screen: id -> {get, set, min, max, step, show, parse}
  function stepper(id, label, o) {
    F[id] = o;
    const v = o.get();
    return `<div class="row"><label for="${id}">${esc(label)}</label><div class="step">
      <button type="button" id="${id}-less" data-act="step" data-id="${id}" data-dir="-1" aria-label="Less ${esc(label)}"${v <= o.min + 1e-9 ? ' disabled' : ''}>&minus;</button>
      <input id="${id}" type="text" inputmode="decimal" autocomplete="off" value="${esc(o.show(v))}" data-field="${id}">
      <span class="unit">${esc(o.unit)}</span>
      <button type="button" id="${id}-more" data-act="step" data-id="${id}" data-dir="1" aria-label="More ${esc(label)}"${v >= o.max - 1e-9 ? ' disabled' : ''}>+</button>
    </div></div>`;
  }
  const show0 = v => fmt(v, 0);
  const depthField = (get, set, min = 3, maxM = 120, maxFt = 400) => {
    const u = U(), m = u.system === 'metric';
    return { get: () => u.depth(get()), set: v => set(u.depthToMetres(v)), min, max: m ? maxM : maxFt, step: m ? 1 : 3, show: show0, unit: u.depthSymbol };
  };
  const rateField = (get, set, min) => {
    const u = U();
    return { get, set, min, max: 18, step: 1, show: v => fmt(u.depth(v), 0), parse: x => u.depthToMetres(x), unit: u.depthSymbol + '/min' };
  };
  const sacField = (get, set) => {
    const u = U(), m = u.system === 'metric';
    return { get, set, min: 5, max: 60, step: 1, show: v => m ? fmt(v, 0) : fmt(u.volume(v), 1), parse: x => m ? x : x * 28.3168466, unit: (m ? 'L' : 'cuft') + '/min' };
  };
  const seg = (act, options, current, label) =>
    `<div class="seg" role="group" aria-label="${esc(label)}">${options.map(([v, t]) =>
      `<button type="button" data-act="${act}" data-v="${esc(v)}" aria-pressed="${String(v) === String(current)}">${esc(t)}</button>`).join('')}</div>`;
  const back = label => `<button type="button" class="back" data-act="back">${esc(label)}</button>`;
  const warnIcon = '<svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2.5L23 21.5H1z"/><path d="M11 9h2v6h-2zM11 17h2v2h-2z" fill="#0F2A40"/></svg>';

  // Gas editor (GasEditor in the iPhone app): name and MOD, O2/He steppers and presets.
  function getGas(key) {
    if (key === 'bottom') return cur().bottomGas;
    if (key === 'tool') return ui.tool.gas;
    if (key.startsWith('deco')) return cur().decoGases[+key.slice(4)];
    return cylById(key.slice(3))?.gas;
  }
  function setGas(key, g) {
    if (key === 'bottom') cur().bottomGas = g;
    else if (key === 'tool') ui.tool.gas = g;
    else if (key.startsWith('deco')) cur().decoGases[+key.slice(4)] = g;
    else { const c = cylById(key.slice(3)); if (c) c.gas = g; }
  }
  function gasEditor(key, title) {
    const g = getGas(key), u = U();
    const mod = K.physics().mod(g, 1.4);
    const presets = [['Air', K.AIR], ['EAN32', K.gas(32)], ['EAN50', K.gas(50)], ['EAN100', K.O2]];
    return `<details class="gas" data-key="${key}"${ui.open[key] ? ' open' : ''}>
      <summary><span class="t">${esc(title)}</span><span class="v"><b>${esc(K.gasName(g))}</b> · MOD ${esc(u.depthText(mod))}</span></summary>
      <div class="sub">
        ${stepper('o2' + key, 'Oxygen', { get: () => K.o2Pct(getGas(key)), min: 5, max: 100, step: 1, show: String, unit: '%',
          set: v => { const cur = getGas(key); v = Math.round(v); const n = K.checkedGas(v, Math.min(K.hePct(cur), 100 - v)); if (n) setGas(key, n); } })}
        ${stepper('he' + key, 'Helium', { get: () => K.hePct(getGas(key)), min: 0, max: 100 - K.o2Pct(g), step: 5, show: String, unit: '%',
          set: v => { const cur = getGas(key); const n = K.checkedGas(K.o2Pct(cur), Math.round(v)); if (n) setGas(key, n); } })}
        <div class="presets">${presets.map(([n, pg]) =>
          `<button type="button" class="chip" id="${key}-${n}" data-act="preset" data-key="${key}" data-o="${pg.oxygen}" data-h="${pg.helium}" aria-pressed="${K.gasEqual(g, pg)}">${n}</button>`).join('')}</div>
      </div></details>`;
  }

  // ---------- Plan tab ----------
  let chartPlan = null;
  function planView() {
    const u = U();
    const { plan: p, error } = computePlan();
    chartPlan = p || null;
    let res = '';
    if (p) {
      const i = p.input, levels = K.allLevels(i);
      const pills = [levels.map(l => `${u.depthText(l.depth)} · ${K.minutesText(l.minutes)}`).join(' → '), [i.bottomGas, ...i.decoGases].map(K.gasName).join(' · '), K.gfText(i.gradientFactors)];
      if (S.dive > 0) pills.unshift(`Dive ${S.dive + 1} · after ${K.intervalText(S.later[S.dive - 1].surfaceInterval)}`);
      const third = p.firstStopDepth !== null
        ? ['First stop', fmt(u.depth(p.firstStopDepth), 0), u.depthSymbol]
        : [levels.length > 1 ? 'No-stop at ' + u.depthText(levels[levels.length - 1].depth) : 'No-stop limit', String(p.noDecompressionLimit), 'min'];
      res += `<div class="pills">${pills.map(t => `<span class="pill">${esc(t)}</span>`).join('')}</div>
        <div class="tiles">
          <div class="tile"><small>Time to surface</small><b class="num hi">${Math.ceil(p.timeToSurface)}</b><span>min</span></div>
          <div class="tile"><small>Runtime</small><b class="num">${Math.ceil(p.totalRuntime)}</b><span>min</span></div>
          <div class="tile"><small>${third[0]}</small><b class="num">${third[1]}</b><span>${third[2]}</span></div>
        </div>
        <p class="o2">CNS ${fmt(p.cnsPercent, 0)}%  ·  OTU ${fmt(p.otu, 0)}${p.carryOver ? `  ·  day OTU ${fmt(p.dayOTU, 0)}` : ''}</p>`;
      if (p.warnings.length) {
        res += `<h2>Warnings</h2><div class="card"><ul class="warns">${p.warnings.map(w => `<li>${warnIcon}<span>${esc(w.text)}</span></li>`).join('')}</ul></div>`;
      }
      const rows = p.segments.filter(s => s.kind === 'bottom' || K.isStop(s));
      res += `<h2>Profile</h2><div class="card pad"><div class="chart" id="chart" role="img" aria-label="Dive profile: ${esc(u.depthText(K.maxDepth(i)))} for ${Math.ceil(p.totalRuntime)} minutes"></div></div>
        <h2>Runtime</h2><div class="card"><table class="rt"><thead><tr><th>Depth</th><th>Stop</th><th>Run</th><th>Gas</th></tr></thead><tbody>
        ${rows.map(s => `<tr><td>${esc(u.depthText(s.startDepth))}</td><td>${K.minutesText(s.duration)}</td><td>${K.minutesText(K.runtimeEnd(s))}</td><td${s.gas.oxygen > 0.99 ? ' class="o2"' : ''}>${esc(K.gasName(s.gas))}</td></tr>`).join('')}
        </tbody></table></div>`;
    } else {
      res += `<div class="card pad warn">Can't plan this dive: ${esc(error.message)}</div>`;
    }
    const c = cur(), multi = c.levels.length > 0;
    const minutesField = (get, set) => ({ get, set: v => set(Math.round(v)), min: 1, max: 240, step: 1, show: show0, unit: 'min' });
    const inp = `${dayCard()}<h2>Dive</h2><div class="card">
        ${multi ? '<div class="row lvl first"><b>Level 1</b></div>' : ''}
        ${stepper('depth', multi ? 'Depth' : 'Max depth', depthField(() => cur().depth, v => { cur().depth = v; }))}
        ${stepper('time', multi ? 'Time' : 'Bottom time', minutesField(() => cur().bottomTime, v => { cur().bottomTime = v; }))}
        ${c.levels.map((l, k) => `<div class="row lvl"><b>Level ${k + 2}</b><button type="button" class="btn danger small" data-act="del-level" data-i="${k}">Remove</button></div>
        ${stepper('lvd' + k, 'Depth', depthField(() => cur().levels[k].depth, v => { cur().levels[k].depth = v; }))}
        ${stepper('lvt' + k, 'Time', minutesField(() => cur().levels[k].minutes, v => { cur().levels[k].minutes = v; }))}`).join('')}
        ${c.levels.length < MAX_LEVELS - 1 ? `<div class="row"><button type="button" class="btn ghost" data-act="add-level">${multi ? 'Add another level' : 'Add a level (multi-level dive)'}</button></div>` : ''}
        ${gasEditor('bottom', 'Bottom gas')}
      </div>
      ${multi ? '<p class="note">Each level’s time counts from leaving the level before, so it includes getting there.</p>' : ''}
      <h2>Deco gases</h2><div class="card">
        ${c.decoGases.map((g, n) => gasEditor('deco' + n, 'Deco gas ' + (n + 1)).replace('</div></details>',
          `<button type="button" class="btn danger" data-act="del-deco" data-i="${n}">Remove deco gas</button></div></details>`)).join('')}
        <div class="row first"><button type="button" class="btn ghost" data-act="add-deco">Add deco gas</button></div>
      </div>
      <h2>Gradient factors</h2><div class="card">
        ${stepper('gflo', 'GF low', gfField('low'))}
        ${stepper('gfhi', 'GF high', gfField('high'))}
      </div>`;
    return `<h1>Dive plan</h1>${dayBar()}<div class="cols"><section class="res">${res}</section><section class="inp">${inp}</section></div>`;
  }
  const gfField = k => ({ get: () => Math.round(cur().gradientFactors[k] * 100), set: v => { cur().gradientFactors[k] = Math.round(v) / 100; },
    min: 10, max: 100, step: 5, show: String, unit: '' });

  // Dives of the day: a picker above the results once there is more than one dive.
  function dayBar() {
    if (!S.later.length) return '';
    return `<div class="daybar">${seg('pick-dive', inputs().map((_, k) => [k, 'Dive ' + (k + 1)]), S.dive, 'Dive of the day')}</div>`;
  }
  function dayCard() {
    const n = inputs().length;
    let out = '';
    if (S.dive > 0) {
      const d = S.later[S.dive - 1];
      out += `${stepper('si', 'Surface interval', { get: () => d.surfaceInterval, set: v => { d.surfaceInterval = Math.round(v); }, min: 10, max: 1440, step: 15, show: show0, unit: 'min' })}
        <div class="row"><span class="lab muted">${esc(K.intervalText(d.surfaceInterval))} on the surface after dive ${S.dive}</span>
          <button type="button" class="btn danger small" data-act="del-dive">Remove dive ${S.dive + 1}</button></div>`;
    }
    if (n < MAX_DIVES) out += `<div class="row${S.dive > 0 ? '' : ' first'}"><button type="button" class="btn ghost" data-act="add-dive">Add a dive later that day</button></div>`;
    return `<h2>${n > 1 ? `Dive ${S.dive + 1} of ${n}` : 'Repeat dives'}</h2><div class="card">${out}</div>`;
  }

  function saveBar() {
    const st = site(S.siteID);
    const sites = S.library.sites.slice().sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
    return `<div><div class="who"><b>${esc(st ? st.name : 'No site')}</b><small>${S.planID && savedPlan(S.planID) ? 'Saved plan' : 'Not saved'}</small></div>
      <label class="sr" for="sitepick">Dive site</label>
      <select id="sitepick" data-change="site"><option value="">No site</option>${sites.map(s =>
        `<option value="${esc(s.id)}"${s.id === S.siteID ? ' selected' : ''}>${esc(s.name)}</option>`).join('')}</select>
      <button type="button" class="btn" data-act="save-plan">Save</button></div>`;
  }

  // Profile chart, drawn at the card's width.
  function drawChart() {
    const el = document.getElementById('chart');
    if (!el || !chartPlan) return;
    const u = U();
    const W = el.clientWidth, H = el.clientHeight || 230;
    if (W < 50) return;
    const pts = K.profile(chartPlan).map(([t, d]) => [t, u.depth(d)]);
    const maxT = Math.max(1, ...pts.map(p => p[0]));
    const maxD = Math.max(1, ...pts.map(p => p[1]));
    const dStep = [3, 5, 10, 15, 20, 25, 50, 100, 200].find(s => maxD / s <= 5) || 250;
    const tStep = [1, 2, 5, 10, 15, 20, 30, 60, 120].find(s => maxT / s <= Math.max(3, Math.floor(W / 70))) || 240;
    const dTop = Math.ceil(maxD / dStep) * dStep;
    const m = { l: 34, r: 10, t: 26, b: 24 };
    const x = t => m.l + t / maxT * (W - m.l - m.r);
    const y = d => m.t + d / dTop * (H - m.t - m.b);
    let g = '';
    for (let d = 0; d <= dTop + 1e-9; d += dStep) g += `<line class="grid" x1="${m.l}" x2="${W - m.r}" y1="${y(d)}" y2="${y(d)}"/><text x="${m.l - 6}" y="${y(d) + 4}" text-anchor="end">${d}</text>`;
    for (let t = 0; t <= maxT + 1e-9; t += tStep) g += `<text x="${x(t)}" y="${H - 6}" text-anchor="middle">${t}</text>`;
    g += `<text x="${m.l - 6}" y="12" text-anchor="end">${u.depthSymbol}</text><text x="${W - m.r}" y="${H - 6}" text-anchor="end" dy="-14">min</text>`;
    const line = pts.map((p, i) => `${i ? 'L' : 'M'}${x(p[0]).toFixed(1)} ${y(p[1]).toFixed(1)}`).join(' ');
    const area = `${line} L${x(pts[pts.length - 1][0]).toFixed(1)} ${y(0)} L${x(pts[0][0]).toFixed(1)} ${y(0)} Z`;
    // Mark each change to a deco gas (up to four), labelled with the gas.
    const marks = [];
    chartPlan.segments.forEach((s, i) => {
      const prev = chartPlan.segments[i - 1];
      if (marks.length < 4 && prev && !K.gasEqual(prev.gas, s.gas)) marks.push(s);
    });
    let lastLabelX = -1e9;
    const mk = marks.map(s => {
      const cx = x(s.runtimeStart), cy = y(u.depth(s.startDepth)), o2 = s.gas.oxygen > 0.99 ? ' o2' : '';
      const label = cx - lastLabelX > 46 ? `<text class="gl${o2}" x="${Math.min(cx, W - m.r - 20)}" y="${cy - 10}" text-anchor="middle">${esc(K.gasName(s.gas))}</text>` : '';
      if (label) lastLabelX = cx;
      return `<circle class="dot${o2}" cx="${cx}" cy="${cy}" r="4"/>${label}`;
    }).join('');
    el.innerHTML = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" aria-hidden="true">${g}<path class="area" d="${area}"/><path class="ln" d="${line}"/>${mk}</svg>`;
  }
  const chartObserver = new ResizeObserver(() => drawChart());

  // ---------- Gas tab ----------
  function gasView() {
    const u = U();
    const { plan: p, error } = computePlan();
    let out = '<h1>Gas plan</h1>' + dayBar();
    if (S.later.length) out += `<p class="note">Gas for dive ${S.dive + 1}, with every cylinder filled again before each dive.</p>`;
    if (p) {
      const gp = K.gasPlan(p, S.cylinders, S.gasSettings);
      if (gp.missingGases.length) out += `<div class="card pad warn">${warnIcon} No cylinder for ${esc(gp.missingGases.map(K.gasName).join(', '))}</div>`;
      out += `<div class="card"><div class="legend"><span><i style="background:var(--accent)"></i>Planned use</span><span><i style="background:var(--reserve)"></i>Reserve</span><span><i style="background:var(--spare)"></i>Spare</span></div>
        ${gp.budgets.map(b => {
          const f = b.gaugeFractions;
          return `<div class="gauge"><div class="hd"><b>${esc(b.cylinder.name)} · ${esc(K.gasName(b.cylinder.gas))}</b>
            <span class="${b.isSufficient ? 'ok' : 'no'}">${b.isSufficient ? 'Enough gas' : 'Not enough gas'}</span></div>
            <div class="bar" role="img" aria-label="Planned ${Math.trunc(f.planned * 100)} percent, reserve ${Math.trunc(f.reserve * 100)} percent">
              <span style="width:${f.planned * 100}%;background:var(--accent)"></span><span style="width:${f.reserve * 100}%;background:var(--reserve)"></span>
              <i class="mk" style="left:33.333%"></i><i class="mk" style="left:66.667%"></i></div>
            <div class="stats"><span>Use <b>${esc(u.pressureText(b.plannedBar))}</b></span>
              <span>Need <b>${esc(u.pressureText(b.requiredBar))} of ${Math.round(u.pressure(b.cylinder.startPressure))}</b></span>
              <span>Turn <b>${esc(u.pressureText(b.turnPressure))}</b></span></div></div>`;
        }).join('')}</div>
        <div class="card"><div class="row first"><div class="lab"><small class="muted">Minimum gas (rock bottom)</small><br>Bottom gas, 2 divers</div>
          <span class="big">${esc(gp.minimumGasBar !== null ? u.pressureText(gp.minimumGasBar) : u.volumeText(gp.minimumGasLitres))}</span></div></div>`;
    } else {
      out += `<div class="card pad warn">Can't plan this dive: ${esc(error.message)}</div>`;
    }
    const rules = [['thirds', 'Thirds'], ['quarter', 'Quarter'], ['none', 'None']];
    out += `<h2>Consumption</h2><div class="card">
      ${stepper('sacb', 'Bottom SAC', sacField(() => S.gasSettings.bottomSAC, v => { S.gasSettings.bottomSAC = v; }))}
      ${stepper('sacd', 'Deco SAC', sacField(() => S.gasSettings.decoSAC, v => { S.gasSettings.decoSAC = v; }))}
      ${stepper('sacs', 'Stressed SAC', sacField(() => S.gasSettings.stressedSAC, v => { S.gasSettings.stressedSAC = v; }))}
      <div class="row"><span class="lab">Bottom gas reserve</span>${seg('res-bottom', rules, K.reserveName(S.gasSettings.bottomReserve), 'Bottom gas reserve')}</div>
      <div class="row"><span class="lab">Deco gas reserve</span>${seg('res-deco', rules, K.reserveName(S.gasSettings.decoReserve), 'Deco gas reserve')}</div>
    </div>
    <h2>Cylinders</h2><div class="card">
      ${S.cylinders.map(c => cylinderEditor(c)).join('')}
      <div class="row first"><button type="button" class="btn ghost" data-act="add-cyl">Add stage</button></div>
    </div>`;
    return out;
  }
  function cylinderEditor(c) {
    const u = U(), m = u.system === 'metric', key = 'c' + c.id;
    return `<details class="cyl" data-key="${key}"${ui.open[key] ? ' open' : ''}><summary><span class="t">${esc(c.name)}</span><span class="v"><b>${esc(K.gasName(c.gas))}</b></span></summary>
      <div class="sub">
        <label class="field"><span>Name</span><input type="text" value="${esc(c.name)}" data-cyl-name="${esc(c.id)}" maxlength="40"></label>
        ${stepper('vol' + c.id, 'Size', { get: () => c.waterVolume, set: v => { c.waterVolume = Math.round(v * 2) / 2; }, min: 1, max: 20, step: 0.5, show: v => fmt(v, 1), unit: 'L' })}
        ${stepper('cnt' + c.id, 'Cylinders', { get: () => c.count, set: v => { c.count = Math.round(v); }, min: 1, max: 2, step: 1, show: String, unit: '' })}
        ${stepper('fill' + c.id, 'Fill', { get: () => u.pressure(c.startPressure), set: v => { c.startPressure = u.pressureToBar(v); },
          min: 0, max: m ? 300 : 4400, step: m ? 5 : 100, show: show0, unit: u.pressureSymbol })}
        ${gasEditor('cyl' + c.id, 'Gas')}
        <div class="row"><button type="button" class="btn danger" data-act="del-cyl" data-id="${esc(c.id)}">Remove cylinder</button></div>
      </div></details>`;
  }

  // ---------- Sites tab ----------
  function siteSubtitle(st) {
    const u = U(), parts = [];
    if (st.location) parts.push(st.location);
    if (typeof st.maxDepth === 'number') parts.push('max ' + u.depthText(st.maxDepth));
    parts.push(st.water === 'fresh' ? 'Fresh' : 'Sea');
    const n = plansAt(st).length;
    parts.push(n === 1 ? '1 plan' : n + ' plans');
    return parts.join(' · ');
  }
  function planRow(p) {
    const u = U();
    const d = new Date(p.date).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
    return `<div class="item"><button type="button" class="linkrow" data-act="open-plan" data-id="${esc(p.id)}"><span class="grow">${esc(p.name)}${S.planID === p.id ? ' <small style="display:inline;color:var(--accent)">Open</small>' : ''}
      <small>${esc(d)} · ${esc(u.depthText(K.maxDepth(p.input)))} · ${Math.trunc(K.bottomPhaseMinutes(p.input))} min · ${esc(K.gasName(p.input.bottomGas))}${p.laterDives && p.laterDives.length ? ` · ${p.laterDives.length + 1} dives` : ''}</small></span></button>
      <button type="button" class="ico del" data-act="del-plan" data-id="${esc(p.id)}" aria-label="Delete ${esc(p.name)}">${trash}</button></div>`;
  }
  const trash = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/></svg>';
  function sitesView() {
    const sites = S.library.sites.slice().sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
    const unfiled = S.library.plans.filter(p => !p.siteID || !site(p.siteID));
    let out = `<div class="toolbar"><h1 style="margin:6px auto 6px 0">Dive sites</h1><button type="button" class="btn" data-act="new-site">Add site</button></div>`;
    if (!sites.length) out += `<div class="card pad muted">Save the sites you dive. Each one keeps its water type, max depth, notes and your plans for it.</div>`;
    else out += `<div class="card">${sites.map(st => `<button type="button" class="linkrow" data-act="go" data-hash="site-${esc(st.id)}"><span class="grow"><b>${esc(st.name)}</b><small>${esc(siteSubtitle(st))}</small></span><i class="chev"></i></button>`).join('')}</div>`;
    if (unfiled.length) out += `<h2>Plans without a site</h2><div class="card">${unfiled.map(planRow).join('')}</div>`;
    return out;
  }
  function siteView(id) {
    const st = site(id), u = U();
    if (!st) return `${back('Sites')}<div class="card pad muted">This site has been deleted.</div>`;
    const info = [];
    if (st.location) info.push(['Location', st.location]);
    if (typeof st.latitude === 'number' && typeof st.longitude === 'number') info.push(['Position', fmt(st.latitude, 5) + ', ' + fmt(st.longitude, 5)]);
    if (typeof st.maxDepth === 'number') info.push(['Max depth', u.depthText(st.maxDepth)]);
    info.push(['Water', st.water === 'fresh' ? 'Fresh' : 'Sea']);
    const plans = plansAt(st);
    return `<div class="toolbar">${back('Sites')}<span style="margin-left:auto"></span><button type="button" class="btn ghost" data-act="edit-site" data-id="${esc(st.id)}">Edit</button></div>
      <h1>${esc(st.name)}</h1>
      <div class="card">${info.map(([k, v]) => `<div class="row"><span class="lab">${k}</span><span class="val">${esc(v)}</span></div>`).join('')}
        ${st.notes ? `<div class="row"><span style="white-space:pre-wrap">${esc(st.notes)}</span></div>` : ''}</div>
      <button type="button" class="btn wide" data-act="plan-here" data-id="${esc(st.id)}" style="margin-bottom:14px">New plan at this site</button>
      <h2>Saved plans</h2><div class="card">${plans.length ? plans.map(planRow).join('') : '<div class="row muted">No plans yet</div>'}</div>
      <button type="button" class="btn danger wide" data-act="del-site" data-id="${esc(st.id)}">Delete site</button>`;
  }
  function siteEditor(id) {
    const st = id ? clone(site(id)) : { id: K.uuid(), name: '', location: '', water: 'sea', notes: '' };
    const u = U();
    const md = typeof st.maxDepth === 'number' ? fmt(u.depth(st.maxDepth), 0) : '';
    dialog(`<form method="dialog" id="siteform"><h3>${id ? 'Edit site' : 'New site'}</h3>
      <label class="field"><span>Name</span><input name="name" required maxlength="80" value="${esc(st.name)}"></label>
      <label class="field"><span>Location</span><input name="location" maxlength="120" value="${esc(st.location)}"></label>
      <div class="field"><span>Water</span>${seg('water', [['sea', 'Sea'], ['fresh', 'Fresh']], st.water, 'Water')}<input type="hidden" name="water" value="${st.water}"></div>
      <label class="field"><span>Max depth (${u.depthSymbol}, optional)</span><input name="maxDepth" inputmode="decimal" value="${md}"></label>
      <label class="field"><span>Latitude, e.g. 52.5791 (optional)</span><input name="lat" value="${typeof st.latitude === 'number' ? st.latitude : ''}"></label>
      <label class="field"><span>Longitude, e.g. -1.2652 (optional)</span><input name="lon" value="${typeof st.longitude === 'number' ? st.longitude : ''}"></label>
      <label class="field"><span>Notes</span><textarea name="notes" rows="3" placeholder="Entry, hazards, what's down there" style="font:inherit;min-height:0">${esc(st.notes)}</textarea></label>
      <div class="acts"><button type="button" class="btn ghost" data-act="close">Cancel</button><button class="btn" value="save">Save</button></div></form>`,
      form => {
        const f = new FormData(form);
        const name = String(f.get('name')).trim();
        if (!name) return false;
        const numOf = k => { const x = parseFloat(String(f.get(k)).replace(',', '.')); return isFinite(x) ? x : undefined; };
        st.name = name; st.location = String(f.get('location')).trim(); st.water = f.get('water') === 'fresh' ? 'fresh' : 'sea';
        st.notes = String(f.get('notes'));
        const d = numOf('maxDepth');
        st.maxDepth = d === undefined ? undefined : clamp(u.depthToMetres(d), 3, 150);
        st.latitude = numOf('lat'); st.longitude = numOf('lon');
        const i = S.library.sites.findIndex(s => s.id === st.id);
        if (i >= 0) S.library.sites[i] = st; else S.library.sites.push(st);
        commit();
        return true;
      });
  }

  // ---------- Checklists tab ----------
  function listsView() {
    return `<h1>Checklists</h1><div class="card">${S.library.checklists.map(l =>
      `<button type="button" class="linkrow" data-act="go" data-hash="list-${esc(l.id)}"><span class="grow">${esc(l.title)}</span><span class="muted num">${l.items.filter(i => i.isDone).length}/${l.items.length}</span><i class="chev"></i></button>`).join('')}</div>`;
  }
  function listView(id) {
    const l = S.library.checklists.find(c => c.id === id);
    if (!l) return `${back('Checklists')}<div class="card pad muted">Checklist not found.</div>`;
    const done = l.items.filter(i => i.isDone).length;
    return `<div class="toolbar">${back('Checklists')}<span style="margin-left:auto"></span>
        <button type="button" class="btn ghost" data-act="edit-list" aria-pressed="${ui.edit}">${ui.edit ? 'Done' : 'Edit'}</button>
        <button type="button" class="btn ghost" data-act="reset-list" data-id="${esc(l.id)}">Reset</button></div>
      <h1>${esc(l.title)}</h1>
      <p class="muted" style="margin:0 4px">${done} of ${l.items.length}</p>
      <div class="progress"><span style="width:${l.items.length ? done / l.items.length * 100 : 0}%"></span></div>
      <div class="card">${l.items.map((it, n) => `<div class="item">
          <button type="button" class="check" role="checkbox" aria-checked="${it.isDone}" data-act="tick" data-list="${esc(l.id)}" data-i="${n}"><span class="box">${it.isDone ? '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#04131F" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>' : ''}</span><span>${esc(it.text)}</span></button>
          ${ui.edit ? `<button type="button" class="ico" data-act="move" data-list="${esc(l.id)}" data-i="${n}" data-dir="-1" aria-label="Move up"${n === 0 ? ' disabled' : ''}>↑</button>
          <button type="button" class="ico" data-act="move" data-list="${esc(l.id)}" data-i="${n}" data-dir="1" aria-label="Move down"${n === l.items.length - 1 ? ' disabled' : ''}>↓</button>
          <button type="button" class="ico del" data-act="del-item" data-list="${esc(l.id)}" data-i="${n}" aria-label="Delete item">${trash}</button>` : ''}
        </div>`).join('')}
        <form class="row" data-add-item="${esc(l.id)}"><label class="sr" for="newitem">New item</label><input id="newitem" name="text" placeholder="Add item" maxlength="200" style="flex:1;min-height:44px;border:1px solid var(--line);border-radius:12px;background:var(--bg);padding:8px 12px">
          <button class="btn ghost">Add</button></form>
      </div>`;
  }

  // ---------- More tab ----------
  const today = () => { const d = new Date(), p = n => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; };
  function exportFile(kind) {
    if (kind === 'backup') return { name: `Divexplore-backup-${today()}.json`, type: 'application/json', text: K.libraryJSON(S.library) };
    if (kind === 'csv') return { name: `Divexplore-plans-${today()}.csv`, type: 'text/csv', text: K.plansCSV(S.library) };
    const { plan: p } = computePlan();
    if (!p) return null;
    const gp = K.gasPlan(p, S.cylinders, S.gasSettings);
    const title = savedPlan(S.planID)?.name || 'Dive plan';
    const si = S.dive > 0 ? S.later[S.dive - 1].surfaceInterval : null;
    return { name: `Divexplore-slate-${today()}.txt`, type: 'text/plain', text: K.slate(p, gp, title, site(S.siteID), S.units, S.dive + 1, si) };
  }
  const EXPORTS = [['backup', 'Backup of all data (JSON)'], ['csv', 'Saved plans for a spreadsheet (CSV)'], ['slate', 'Current plan as a slate (text)']];
  function moreView() {
    const canSave = !inClaude || !!ui.dl;
    const linkIcon = d => `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
    return `<h1>More</h1>
      <div class="card">
        <button type="button" class="linkrow" data-act="go" data-hash="mixes">${linkIcon('<path d="M9 3h6M10 3v6l-5 9a2 2 0 0 0 1.8 3h10.4A2 2 0 0 0 19 18l-5-9V3"/><path d="M7.5 14h9"/>')}<span class="grow">Mix calculators<small>MOD, EAD and END, best nitrox and trimix, gas density</small></span><i class="chev"></i></button>
        <button type="button" class="linkrow" data-act="go" data-hash="options">${linkIcon('<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M4.2 4.2l2.1 2.1M17.7 17.7l2.1 2.1M2 12h3M19 12h3M4.2 19.8l2.1-2.1M17.7 6.3l2.1-2.1"/>')}<span class="grow">Settings<small>Units, water, ascent rates, oxygen limits</small></span><i class="chev"></i></button>
      </div>
      <h2>Export and backup</h2><div class="card">
        ${EXPORTS.map(([k, t]) => `<div class="row"><span class="lab">${t}</span><span style="display:flex;gap:8px;flex:none">
          ${canSave ? `<button type="button" class="btn ghost" data-act="save-file" data-kind="${k}">Save</button>` : ''}
          <button type="button" class="btn ghost" data-act="copy-file" data-kind="${k}">Copy</button></span></div>`).join('')}
        <div class="row"><span class="lab">Import a backup<small class="muted" style="display:block;font-size:14px">From this app or the Divexplore iPhone app</small></span><span style="display:flex;gap:8px;flex:none">
          <label class="btn ghost" for="importfile">File</label><input id="importfile" type="file" accept=".json,application/json" class="sr">
          <button type="button" class="btn ghost" data-act="paste-import">Paste</button></span></div>
        ${ui.msg ? `<div class="row"><span class="muted">${esc(ui.msg)}</span></div>` : ''}
      </div>
      <p class="muted" style="margin:0 4px 14px;font-size:14px">${storageOK
        ? 'Sites, plans and checklists are kept in this browser on this phone. Save a backup now and then: clearing the browser’s data deletes them. Importing adds sites and plans you don’t already have.'
        : '<b style="color:var(--reserve)">This browser isn’t keeping data.</b> Plans and sites will be lost when you close it, so copy a backup before you leave.'}</p>
      ${ui.install ? `<button type="button" class="btn wide" data-act="install" style="margin-bottom:14px">Install Divexplore on this phone</button>` : ''}
      <h2>About</h2><div class="card pad">
        <p><b style="color:var(--reserve)">Planning aid only.</b> This app helps trained divers plan. It doesn't replace your training, your tables or your dive computer. Decompression models can't guarantee you won't get decompression sickness. Check every plan against an independent source and dive within your certification.</p>
        <p class="muted" style="margin:0;font-size:14px">Bühlmann ZHL-16C with gradient factors, NOAA CNS limits and OTU. The same engine as the Divexplore iPhone app.</p>
        <p class="muted" style="margin:10px 0 0;font-size:14px">© 2026 Dive_xplore. All rights reserved.</p>
      </div>`;
  }
  function settingsView() {
    const u = U(), env = S.input.environment;
    const all = f => v => { for (const i of inputs()) f(i, v); };
    return `<div class="toolbar">${back('More')}</div><h1>Settings</h1>
      <h2>Units</h2><div class="card"><div class="row first"><span class="lab">Units</span>${seg('units', [['metric', 'Metric · bar'], ['imperial', 'Imperial · psi']], S.units, 'Units')}</div></div>
      <h2>Water</h2><div class="card"><div class="row first"><span class="lab">Water</span>${seg('water-env', [['sea', 'Sea'], ['fresh', 'Fresh']], K.envEqual(env, K.Env.fresh) ? 'fresh' : K.envEqual(env, K.Env.sea) ? 'sea' : '', 'Water')}</div></div>
      <h2>Ascent</h2><div class="card">
        ${stepper('asc', 'To first stop', rateField(() => S.input.ascentRate, all((i, v) => { i.ascentRate = Math.round(v); }), 3))}
        ${stepper('dasc', 'Between stops', rateField(() => S.input.decoAscentRate, all((i, v) => { i.decoAscentRate = Math.round(v); }), 1))}
        <div class="row"><span class="lab">Last stop</span>${seg('laststop', [[3, u.depthText(3)], [6, u.depthText(6)]], S.input.lastStopDepth, 'Last stop')}</div>
        ${stepper('gsw', 'Gas switch stop', { get: () => S.input.gasSwitchMinutes, set: all((i, v) => { i.gasSwitchMinutes = Math.round(v); }), min: 0, max: 3, step: 1, show: String, unit: 'min' })}
      </div>
      <h2>Oxygen limits</h2><div class="card">
        ${stepper('bpo2', 'Bottom ppO2', { get: () => S.input.bottomMaxPpO2, set: all((i, v) => { i.bottomMaxPpO2 = Math.round(v * 10) / 10; }), min: 1.0, max: 1.6, step: 0.1, show: v => fmt(v, 1), unit: 'bar' })}
        ${stepper('dpo2', 'Deco ppO2', { get: () => S.input.decoMaxPpO2, set: all((i, v) => { i.decoMaxPpO2 = Math.round(v * 10) / 10; }), min: 1.2, max: 1.6, step: 0.1, show: v => fmt(v, 1), unit: 'bar' })}
      </div>
      <p class="muted" style="margin:0 4px;font-size:14px">Planning aid only. Always check plans against an independent source.</p>`;
  }
  function toolsView() {
    const u = U(), t = ui.tool, ph = K.physics(), g = t.gas;
    const dens = ph.density(g, t.depth);
    const mind = ph.minimumOperatingDepth(g);
    const res = [['ppO2', fmt(ph.ppO2(g, t.depth), 2) + ' bar'], ['MOD', u.depthText(ph.mod(g, t.maxPpO2))],
      g.helium > 0 ? ['END', u.depthText(ph.end(g, t.depth))] : ['EAD', u.depthText(Math.max(0, ph.ead(g, t.depth)))]];
    if (mind > 0) res.push(['Min depth (ppO2 0.18)', u.depthText(mind)]);
    const dc = dens > K.ABSOLUTE_MAX_DENSITY ? 'var(--brand)' : dens > K.RECOMMENDED_MAX_DENSITY ? 'var(--reserve)' : 'var(--ink)';
    return `<div class="toolbar">${back('More')}</div><h1>Mixes</h1>
      <h2>Gas and depth</h2><div class="card">
        ${gasEditor('tool', 'Gas')}
        ${stepper('tdepth', 'Depth', depthField(() => t.depth, v => { t.depth = v; }, 0))}
        <div class="row"><span class="lab">Max ppO2</span>${seg('tool-ppo2', [[1.2, '1.2'], [1.3, '1.3'], [1.4, '1.4'], [1.6, '1.6']], t.maxPpO2, 'Max ppO2')}</div>
      </div>
      <h2>Results</h2><div class="card">${res.map(([k, v]) => `<div class="row"><span class="lab">${k}</span><b class="num">${esc(v)}</b></div>`).join('')}
        <div class="row"><span class="lab">Density</span><b class="num" style="color:${dc}">${fmt(dens, 1)} g/L</b></div></div>
      <h2>Best mix for this depth</h2><div class="card">
        <div class="row first"><span class="lab">Nitrox</span><b class="num">${esc(K.gasName(ph.bestNitrox(t.depth, t.maxPpO2)))}</b></div>
        <div class="row"><span class="lab">Trimix (END 30 m)</span><b class="num">${esc(K.gasName(ph.bestTrimix(t.depth, t.maxPpO2)))}</b></div></div>`;
  }

  // ---------- Dialogs and messages ----------
  const dlg = document.getElementById('dlg');
  let onSubmit = null;
  function dialog(html, submit) {
    dlg.innerHTML = html;
    onSubmit = submit || null;
    if (!dlg.open) dlg.showModal();
    const first = dlg.querySelector('input:not([type=hidden]),textarea,button.btn:not(.ghost)');
    if (first) first.focus();
  }
  dlg.addEventListener('submit', e => {
    e.preventDefault();
    if (!onSubmit || onSubmit(e.target) !== false) dlg.close();
  });
  dlg.addEventListener('close', () => { dlg.innerHTML = ''; onSubmit = null; });

  const toastEl = document.getElementById('toast');
  let toastTimer = 0, undoFn = null;
  function toast(text, undo) {
    undoFn = undo || null;
    toastEl.innerHTML = `<span>${esc(text)}</span>${undo ? '<button type="button" data-act="undo">Undo</button>' : ''}`;
    toastEl.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { toastEl.hidden = true; undoFn = null; }, undo ? 6000 : 3000);
  }
  function remember() { const snap = clone({ library: S.library, cylinders: S.cylinders, input: S.input, later: S.later, dive: S.dive, siteID: S.siteID, planID: S.planID }); return () => { Object.assign(S, snap); commit(); }; }

  function showText(f, note) {
    dialog(`<h3>${esc(f.name)}</h3>${note ? `<p class="muted">${esc(note)}</p>` : ''}<textarea readonly id="exporttext" aria-label="${esc(f.name)}">${esc(f.text)}</textarea>
      <div class="acts"><button type="button" class="btn ghost" data-act="close">Close</button><button type="button" class="btn" data-act="copy-dlg">Copy</button></div>`);
  }
  async function copyText(text, name) {
    try { await navigator.clipboard.writeText(text); toast('Copied ' + name); return true; } catch (e) { return false; }
  }
  async function saveFile(f) {
    if (inClaude) {
      if (!ui.dl) return showText(f, 'Saving files isn’t available here. Copy the text instead.');
      try { await ui.dl.save({ filename: f.name, data: f.text }); toast('Saved ' + f.name); }
      catch (e) { if (e && e.code !== 'declined') showText(f, 'The file couldn’t be saved here. Copy the text instead.'); }
      return;
    }
    const file = new File([f.text], f.name, { type: f.type });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try { await navigator.share({ files: [file], title: f.name }); return; } catch (e) { if (e && e.name === 'AbortError') return; }
    }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(file);
    a.download = f.name;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  }
  function importText(text) {
    try {
      const added = K.mergeLibrary(S.library, K.parseLibrary(text));
      ui.msg = `Imported ${added.sites} sites and ${added.plans} plans.`;
    } catch (e) {
      ui.msg = "That file isn't a Divexplore backup.";
    }
    commit();
  }

  // ---------- Navigation ----------
  function route() {
    const h = decodeURIComponent(location.hash.slice(1));
    ui.edit = false;
    if (TABS.includes(h)) { ui.tab = h; ui.sub = null; }
    else if (h.startsWith('site-')) { ui.tab = 'sites'; ui.sub = { kind: 'site', id: h.slice(5) }; }
    else if (h.startsWith('list-')) { ui.tab = 'checklists'; ui.sub = { kind: 'list', id: h.slice(5) }; }
    else if (h === 'mixes') { ui.tab = 'more'; ui.sub = { kind: 'tools' }; }
    else if (h === 'options') { ui.tab = 'more'; ui.sub = { kind: 'settings' }; }
    else { ui.sub = null; }
    render();
    window.scrollTo(0, 0);
  }
  function go(hash) { ui.pushed = true; location.hash = hash; }
  function goBack() {
    if (ui.pushed && history.length > 1) { ui.pushed = false; history.back(); }
    else location.replace('#' + ui.tab);
  }

  // ---------- Render ----------
  let anchor = null;
  function keepInPlace(el) {
    const a = el && el.closest('[id]');
    if (a && a !== view && view.contains(a)) anchor = { id: a.id, top: a.getBoundingClientRect().top };
  }
  function render() {
    const focusId = document.activeElement && document.activeElement.id;
    F = {};
    let html;
    const sub = ui.sub;
    if (sub && sub.kind === 'site') html = siteView(sub.id);
    else if (sub && sub.kind === 'list') html = listView(sub.id);
    else if (sub && sub.kind === 'tools') html = toolsView();
    else if (sub && sub.kind === 'settings') html = settingsView();
    else html = { plan: planView, gas: gasView, sites: sitesView, checklists: listsView, more: moreView }[ui.tab]();
    view.innerHTML = html;
    // Keep the control that was just used under the finger when content above it changes height.
    if (anchor) {
      const el = document.getElementById(anchor.id);
      if (el) window.scrollBy(0, el.getBoundingClientRect().top - anchor.top);
      anchor = null;
    }
    const onPlan = ui.tab === 'plan' && !sub;
    const bar = document.getElementById('savebar');
    bar.hidden = !onPlan;
    if (onPlan) bar.innerHTML = saveBar();
    view.classList.toggle('withbar', onPlan);
    for (const b of document.querySelectorAll('nav.tabs button')) {
      if (b.dataset.tab === ui.tab) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
    }
    document.getElementById('gate').hidden = S.accepted;
    chartObserver.disconnect();
    const chart = document.getElementById('chart');
    if (chart) { chartObserver.observe(chart); drawChart(); }
    if (focusId) { const el = document.getElementById(focusId); if (el && el !== document.activeElement) el.focus({ preventScroll: true }); }
  }

  // ---------- Events ----------
  document.addEventListener('click', e => {
    const tabBtn = e.target.closest('nav.tabs button');
    if (tabBtn) {
      ui.pushed = false;
      if (location.hash === '#' + tabBtn.dataset.tab) { ui.sub = null; render(); window.scrollTo(0, 0); }
      else location.hash = tabBtn.dataset.tab;
      return;
    }
    const b = e.target.closest('[data-act]');
    if (!b || b.disabled) return;
    keepInPlace(b);
    const d = b.dataset;
    switch (d.act) {
      case 'step': {
        const o = F[d.id];
        if (!o) return;
        o.set(clamp(o.get() + Number(d.dir) * o.step, o.min, o.max));
        commit();
        break;
      }
      case 'preset': setGas(d.key, { oxygen: Number(d.o), helium: Number(d.h) }); commit(); break;
      case 'add-deco': cur().decoGases.push(K.gas(50)); ui.open['deco' + (cur().decoGases.length - 1)] = true; commit(); break;
      case 'del-deco': { const undo = remember(); cur().decoGases.splice(+d.i, 1); commit(); toast('Deco gas removed', undo); break; }
      case 'add-level': {
        const c = cur(), prev = c.levels.length ? c.levels[c.levels.length - 1].depth : c.depth;
        c.levels.push({ depth: Math.max(3, Math.round(prev * 0.65)), minutes: 10 });
        commit();
        document.getElementById('lvd' + (c.levels.length - 1))?.focus({ preventScroll: true });
        break;
      }
      case 'del-level': { const undo = remember(); cur().levels.splice(+d.i, 1); commit(); toast('Level removed', undo); break; }
      case 'pick-dive': S.dive = clamp(Number(d.v), 0, S.later.length); ui.open = {}; commit(); break;
      case 'add-dive': {
        if (inputs().length >= MAX_DIVES) break;
        const last = inputs()[inputs().length - 1];
        S.later.push({ surfaceInterval: 60, input: Object.assign(clone(last), { levels: [] }) });
        S.dive = S.later.length;
        ui.open = {};
        commit();
        window.scrollTo(0, 0);
        toast(`Dive ${S.dive + 1} added, 1 h after dive ${S.dive}`);
        break;
      }
      case 'del-dive': {
        if (S.dive < 1) break;
        const undo = remember(), n = S.dive + 1;
        S.later.splice(S.dive - 1, 1);
        S.dive -= 1;
        commit();
        toast(`Dive ${n} removed`, undo);
        break;
      }
      case 'add-cyl': { const c = K.Cylinders.al80(K.gas(50)); S.cylinders.push(c); ui.open['c' + c.id] = true; commit(); break; }
      case 'del-cyl': { const undo = remember(); S.cylinders = S.cylinders.filter(c => c.id !== d.id); commit(); toast('Cylinder removed', undo); break; }
      case 'res-bottom': S.gasSettings.bottomReserve = K.Reserve[d.v](); commit(); break;
      case 'res-deco': S.gasSettings.decoReserve = K.Reserve[d.v](); commit(); break;
      case 'save-plan': {
        const name = savedPlan(S.planID)?.name || '';
        dialog(`<form method="dialog"><h3>Save plan</h3><label class="field"><span>Plan name</span><input name="name" maxlength="80" value="${esc(name)}" placeholder="Dive plan"></label>
          <div class="acts"><button type="button" class="btn ghost" data-act="close">Cancel</button><button class="btn">Save</button></div></form>`,
          form => { const n = String(new FormData(form).get('name')).trim(); saveCurrentPlan(n || 'Dive plan'); commit(); toast('Plan saved'); return true; });
        break;
      }
      case 'go': go(d.hash); break;
      case 'back': goBack(); break;
      case 'new-site': siteEditor(null); break;
      case 'edit-site': siteEditor(d.id); break;
      case 'water': { const f = b.closest('form'); f.elements.water.value = d.v; for (const x of b.parentNode.children) x.setAttribute('aria-pressed', String(x === b)); break; }
      case 'plan-here': { const st = site(d.id); if (st) { startPlan(st); persist(); ui.pushed = false; location.hash = 'plan'; toast('New plan at ' + st.name); } break; }
      case 'del-site': {
        const st = site(d.id);
        if (!st) return;
        dialog(`<h3>Delete ${esc(st.name)}?</h3><p class="muted">Its saved plans are kept and move to "Plans without a site".</p>
          <div class="acts"><button type="button" class="btn ghost" data-act="close">Cancel</button><button type="button" class="btn" data-act="confirm-del-site" data-id="${esc(st.id)}" style="background:var(--danger)">Delete site</button></div>`);
        break;
      }
      case 'confirm-del-site': {
        const undo = remember();
        S.library.sites = S.library.sites.filter(s => s.id !== d.id);
        for (const p of S.library.plans) if (p.siteID === d.id) delete p.siteID;
        if (S.siteID === d.id) S.siteID = null;
        dlg.close();
        persist();
        ui.pushed = false;
        location.replace('#sites');
        toast('Site deleted', undo);
        break;
      }
      case 'open-plan': {
        const p = savedPlan(d.id);
        if (p) { openPlan(p); persist(); ui.pushed = false; location.hash = 'plan'; toast('Opened ' + p.name); }
        break;
      }
      case 'del-plan': {
        const p = savedPlan(d.id);
        if (!p) return;
        const undo = remember();
        S.library.plans = S.library.plans.filter(x => x.id !== d.id);
        if (S.planID === d.id) S.planID = null;
        commit();
        toast('Deleted ' + p.name, undo);
        break;
      }
      case 'tick': { const l = S.library.checklists.find(c => c.id === d.list); const it = l && l.items[+d.i]; if (it) { it.isDone = !it.isDone; commit(); } break; }
      case 'edit-list': ui.edit = !ui.edit; render(); break;
      case 'reset-list': { const l = S.library.checklists.find(c => c.id === d.id); if (l) { const undo = remember(); l.items.forEach(i => { i.isDone = false; }); commit(); toast('Checklist reset', undo); } break; }
      case 'move': {
        const l = S.library.checklists.find(c => c.id === d.list), i = +d.i, j = i + Number(d.dir);
        if (l && j >= 0 && j < l.items.length) { [l.items[i], l.items[j]] = [l.items[j], l.items[i]]; commit(); }
        break;
      }
      case 'del-item': { const l = S.library.checklists.find(c => c.id === d.list); if (l) { const undo = remember(); l.items.splice(+d.i, 1); commit(); toast('Item deleted', undo); } break; }
      case 'units': S.units = d.v; commit(); break;
      case 'water-env': for (const i of inputs()) i.environment = d.v === 'fresh' ? K.Env.fresh : K.Env.sea; commit(); break;
      case 'laststop': for (const i of inputs()) i.lastStopDepth = Number(d.v); commit(); break;
      case 'tool-ppo2': ui.tool.maxPpO2 = Number(d.v); render(); break;
      case 'save-file': { const f = exportFile(d.kind); if (f) saveFile(f); else toast('Fix the plan first'); break; }
      case 'copy-file': {
        const f = exportFile(d.kind);
        if (!f) { toast('Fix the plan first'); break; }
        copyText(f.text, f.name).then(ok => { if (!ok) showText(f, 'Select the text and copy it.'); });
        break;
      }
      case 'copy-dlg': {
        const ta = document.getElementById('exporttext');
        copyText(ta.value, 'text').then(ok => { if (!ok) { ta.focus(); ta.select(); } });
        break;
      }
      case 'paste-import':
        dialog(`<form method="dialog"><h3>Paste a backup</h3><p class="muted">Paste the text of a Divexplore backup (.json) from this app or the iPhone app.</p>
          <textarea name="text" aria-label="Backup text"></textarea>
          <div class="acts"><button type="button" class="btn ghost" data-act="close">Cancel</button><button class="btn">Import</button></div></form>`,
          form => { importText(String(new FormData(form).get('text'))); return true; });
        break;
      case 'install': if (ui.install) { ui.install.prompt(); ui.install.userChoice.finally(() => { ui.install = null; render(); }); } break;
      case 'undo': if (undoFn) { const f = undoFn; undoFn = null; toastEl.hidden = true; f(); } break;
      case 'close': dlg.close(); break;
    }
  });

  document.addEventListener('change', e => {
    const t = e.target;
    if (t.dataset.field) {
      const o = F[t.dataset.field];
      if (!o) return;
      keepInPlace(t);
      const x = parseFloat(t.value.replace(',', '.'));
      if (isFinite(x)) o.set(clamp(o.parse ? o.parse(x) : x, o.min, o.max));
      commit();
    } else if (t.dataset.change === 'site') {
      const st = site(t.value);
      if (st) startPlan(st); else S.siteID = null;
      commit();
    } else if (t.dataset.cylName) {
      const c = cylById(t.dataset.cylName);
      if (c) { c.name = t.value.trim() || c.name; commit(); }
    } else if (t.id === 'importfile' && t.files && t.files[0]) {
      t.files[0].text().then(importText, () => { ui.msg = "That file couldn't be read."; render(); });
    }
  });
  document.addEventListener('keydown', e => {
    if (e.key === 'Enter' && e.target.dataset && e.target.dataset.field) { e.preventDefault(); e.target.blur(); }
  });
  document.addEventListener('submit', e => {
    const f = e.target;
    if (!f.dataset.addItem) return;
    e.preventDefault();
    const text = String(new FormData(f).get('text')).trim();
    const l = S.library.checklists.find(c => c.id === f.dataset.addItem);
    if (text && l) { l.items.push({ id: K.uuid(), text, isDone: false }); commit(); document.getElementById('newitem')?.focus(); }
  });
  // <details> toggles don't bubble: listen while capturing so open editors stay open across renders.
  document.addEventListener('toggle', e => {
    const k = e.target.dataset && e.target.dataset.key;
    if (k) ui.open[k] = e.target.open;
  }, true);
  document.getElementById('accept').addEventListener('click', () => { S.accepted = true; write(KEY.ok, '1'); render(); });
  window.addEventListener('hashchange', route);
  window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); ui.install = e; render(); });

  // ---------- Start ----------
  function start(hot) {
    restore(read(KEY.cur), read(KEY.lib), read(KEY.ok));
    if (hot && hot.S) Object.assign(S, hot.S);
    route();
    if (inClaude) {
      window.claude.use('downloads').then(dl => { if (dl) { ui.dl = dl; render(); } }, () => {});
    } else if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
      navigator.serviceWorker.register('sw.js').catch(() => {});
    }
  }
  const hot = window.claude && window.claude.hot;
  if (hot && hot.snapshot) hot.snapshot(() => ({ S: clone(S) }));
  if (hot && hot.ready) hot.ready(start); else start(hot && hot.data ? hot.data : {});
}
