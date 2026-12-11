// Copyright © 2026 Dive_xplore. All rights reserved.
// Divexplore engine: a line-by-line port of the DivePlanKit Swift package (Sources/DivePlanKit).
// Keep the two in step: web/test/run.sh checks this file against the Swift engine's output.
// Data is kept in the same JSON shapes the Swift Codable types use, so backups move between
// the iPhone app and the web app unchanged.
(function (root) {
  'use strict';

  // ---------- Number helpers (Swift rounding and printf formatting) ----------
  const roundAway = x => Math.sign(x) * Math.round(Math.abs(x));        // Swift .rounded()
  // printf("%.nf"): nearest, ties to even on the exact binary value.
  function fmt(x, n = 0) {
    if (!isFinite(x)) return String(x);
    const neg = x < 0 || Object.is(x, -0);
    const s = Math.abs(x).toFixed(100);
    const [ip, fp] = s.split('.');
    let digits = ip + fp.slice(0, n);
    const rest = fp.slice(n);
    const last = digits.charCodeAt(digits.length - 1) - 48;
    const up = rest[0] > '5' || (rest[0] === '5' && (/[1-9]/.test(rest.slice(1)) || last % 2 === 1));
    if (up) {
      const arr = digits.split('').map(Number);
      let i = arr.length - 1;
      while (i >= 0) { if (arr[i] === 9) { arr[i] = 0; i--; } else { arr[i]++; break; } }
      if (i < 0) arr.unshift(1);
      digits = arr.join('');
    }
    const intLen = digits.length - n;
    let out = digits.slice(0, intLen) + (n ? '.' + digits.slice(intLen) : '');
    return neg ? '-' + out : out;
  }

  // ---------- Units ----------
  const psiPerBar = 14.5037738, metresPerFoot = 0.3048, litresPerCubicFoot = 28.3168466;
  function units(system) {
    const m = system !== 'imperial';
    const u = {
      system: m ? 'metric' : 'imperial',
      depth: x => m ? x : x / metresPerFoot,
      depthToMetres: v => m ? v : v * metresPerFoot,
      pressure: bar => m ? bar : bar * psiPerBar,
      pressureToBar: v => m ? v : v / psiPerBar,
      volume: l => m ? l : l / litresPerCubicFoot,
      depthSymbol: m ? 'm' : 'ft',
      pressureSymbol: m ? 'bar' : 'psi',
      volumeSymbol: m ? 'L' : 'cuft',
    };
    u.depthText = x => fmt(u.depth(x), 0) + ' ' + u.depthSymbol;
    u.pressureText = bar => fmt(u.pressure(bar), 0) + ' ' + u.pressureSymbol;
    u.volumeText = l => m ? fmt(l, 0) + ' L' : fmt(u.volume(l), 1) + ' cuft';
    return u;
  }
  const minutesText = x => fmt(Math.ceil(x), 0) + ' min';

  // ---------- Environment: {surfacePressure, metresPerBar} ----------
  const Env = {
    sea: { surfacePressure: 1.01325, metresPerBar: 10.0 },
    fresh: { surfacePressure: 1.01325, metresPerBar: 10.3 },
    simplified: { surfacePressure: 1.0, metresPerBar: 10.0 },
  };
  const ambient = (env, depth) => env.surfacePressure + Math.max(0, depth) / env.metresPerBar;
  const depthAt = (env, p) => (p - env.surfacePressure) * env.metresPerBar;
  const envEqual = (a, b) => a.surfacePressure === b.surfacePressure && a.metresPerBar === b.metresPerBar;

  // ---------- Gas mixes: {oxygen, helium} ----------
  const N2_AIR = 0.79;
  const n2 = g => Math.max(0, 1 - g.oxygen - g.helium);
  const gas = (o2Percent, hePercent = 0) => ({ oxygen: o2Percent / 100, helium: hePercent / 100 });
  const AIR = gas(21), O2 = gas(100);
  function checkedGas(o2Percent, hePercent = 0) {
    const o = o2Percent / 100, h = hePercent / 100;
    if (!(o >= 0 && o <= 1 && h >= 0 && h <= 1 && o > 0)) return null;
    if (o + h > 1.000001) return null;
    return { oxygen: o, helium: h };
  }
  const gasEqual = (a, b) => a.oxygen === b.oxygen && a.helium === b.helium;
  const gasKey = g => g.oxygen + '|' + g.helium;
  const o2Pct = g => roundAway(g.oxygen * 100);
  const hePct = g => roundAway(g.helium * 100);
  function gasKind(g) {
    if (g.helium > 0.0001) return n2(g) < 0.0001 ? 'heliox' : 'trimix';
    if (g.oxygen > 0.995) return 'oxygen';
    if (Math.abs(g.oxygen - 0.21) < 0.005) return 'air';
    return 'nitrox';
  }
  function gasName(g) {
    switch (gasKind(g)) {
      case 'air': return 'Air';
      case 'oxygen': return 'EAN100';
      case 'nitrox': return 'EAN' + o2Pct(g);
      case 'trimix': return 'Tx ' + o2Pct(g) + '/' + hePct(g);
      default: return 'Hx ' + o2Pct(g) + '/' + hePct(g);
    }
  }

  // ---------- Gas physics ----------
  function physics(env = Env.simplified) {
    const amb = d => ambient(env, d);
    const p = {
      ppO2: (g, d) => g.oxygen * amb(d),
      ppN2: (g, d) => n2(g) * amb(d),
      mod: (g, maxPpO2 = 1.4) => depthAt(env, maxPpO2 / g.oxygen),
      minimumOperatingDepth: (g, minPpO2 = 0.18) => Math.max(0, depthAt(env, minPpO2 / g.oxygen)),
      ead: (g, d) => depthAt(env, p.ppN2(g, d) / N2_AIR),
      end(g, d, oxygenIsNarcotic = true) {
        const a = amb(d);
        const narcotic = oxygenIsNarcotic ? 1 - g.helium : n2(g);
        const airNarcotic = oxygenIsNarcotic ? 1.0 : N2_AIR;
        return Math.max(0, depthAt(env, a * narcotic / airNarcotic));
      },
      bestNitrox(d, maxPpO2 = 1.4) {
        const fO2 = maxPpO2 / amb(d);
        const percent = Math.trunc(Math.floor(fO2 * 100 + 1e-9));
        return gas(Math.min(100, Math.max(21, percent)));
      },
      bestTrimix(d, maxPpO2 = 1.4, targetEND = 30, oxygenIsNarcotic = true) {
        const a = amb(d);
        const o2Percent = Math.min(100, Math.trunc(Math.floor(maxPpO2 / a * 100 + 1e-9)));
        const endPressure = amb(targetEND);
        const fO2 = o2Percent / 100;
        const heFraction = oxygenIsNarcotic ? 1 - endPressure / a : 1 - fO2 - endPressure * N2_AIR / a;
        const hePercent = Math.min(100 - o2Percent, Math.max(0, Math.trunc(Math.ceil(heFraction * 100 - 1e-9))));
        return hePercent === 0 ? gas(o2Percent) : gas(o2Percent, hePercent);
      },
      density(g, d) {
        const surface = g.oxygen * 1.429 + n2(g) * 1.2506 + g.helium * 0.1786;
        return surface * amb(d) / 1.01325;
      },
    };
    return p;
  }
  const RECOMMENDED_MAX_DENSITY = 5.2, ABSOLUTE_MAX_DENSITY = 6.2;

  // ---------- Bühlmann ZHL-16C ----------
  const Z = {
    n2HalfTimes: [5.0, 8.0, 12.5, 18.5, 27.0, 38.3, 54.3, 77.0, 109.0, 146.0, 187.0, 239.0, 305.0, 390.0, 498.0, 635.0],
    n2A: [1.1696, 1.0, 0.8618, 0.7562, 0.62, 0.5043, 0.441, 0.4, 0.375, 0.35, 0.3295, 0.3065, 0.2835, 0.261, 0.248, 0.2327],
    n2B: [0.5578, 0.6514, 0.7222, 0.7825, 0.8126, 0.8434, 0.8693, 0.8910, 0.9092, 0.9222, 0.9319, 0.9403, 0.9477, 0.9544, 0.9602, 0.9653],
    heHalfTimes: [1.88, 3.02, 4.72, 6.99, 10.21, 14.48, 20.53, 29.11, 41.20, 55.19, 70.69, 90.34, 115.29, 147.42, 188.24, 240.03],
    heA: [1.6189, 1.3830, 1.1919, 1.0458, 0.9220, 0.8205, 0.7305, 0.6502, 0.5950, 0.5545, 0.5333, 0.5189, 0.5181, 0.5176, 0.5172, 0.5119],
    heB: [0.4770, 0.5747, 0.6527, 0.7223, 0.7582, 0.7957, 0.8279, 0.8553, 0.8757, 0.8903, 0.8997, 0.9073, 0.9122, 0.9171, 0.9217, 0.9267],
    wvp: 0.0627,
  };
  const gfText = gf => 'GF ' + roundAway(gf.low * 100) + '/' + roundAway(gf.high * 100);

  const surfaceSaturated = env => {
    const p = (env.surfacePressure - Z.wvp) * 0.7902;
    return { n2: new Array(16).fill(p), he: new Array(16).fill(0) };
  };
  const copyTissues = t => ({ n2: t.n2.slice(), he: t.he.slice() });
  function schreiner(p0, pi0, r, halfTime, t) {
    const k = Math.log(2) / halfTime;
    return pi0 + r * (t - 1 / k) - (pi0 - p0 - r / k) * Math.exp(-k * t);
  }
  function expose(t, startAmbient, endAmbient, g, minutes) {
    if (!(minutes > 0)) return;
    const inspired = startAmbient - Z.wvp;
    const rate = (endAmbient - startAmbient) / minutes;
    const fN2 = n2(g), fHe = g.helium;
    for (let i = 0; i < 16; i++) {
      t.n2[i] = schreiner(t.n2[i], inspired * fN2, rate * fN2, Z.n2HalfTimes[i], minutes);
      t.he[i] = schreiner(t.he[i], inspired * fHe, rate * fHe, Z.heHalfTimes[i], minutes);
    }
  }
  function toleratedAmbient(t, gf) {
    let result = 0;
    for (let i = 0; i < 16; i++) {
      const pInert = t.n2[i] + t.he[i];
      if (!(pInert > 0)) continue;
      const a = (Z.n2A[i] * t.n2[i] + Z.heA[i] * t.he[i]) / pInert;
      const b = (Z.n2B[i] * t.n2[i] + Z.heB[i] * t.he[i]) / pInert;
      result = Math.max(result, (pInert - a * gf) / (gf / b + 1 - gf));
    }
    return result;
  }

  // ---------- Oxygen exposure ----------
  const NOAA = [[0.6, 720], [0.7, 570], [0.8, 450], [0.9, 360], [1.0, 300], [1.1, 240], [1.2, 210], [1.3, 180], [1.4, 150], [1.5, 120], [1.6, 45]];
  function cnsLimitMinutes(p) {
    if (p <= 0.5) return null;
    if (p > 1.6) return Math.max(1, 45 - (p - 1.6) * 750);
    if (p <= NOAA[0][0]) {
      const slope = (NOAA[1][1] - NOAA[0][1]) / (NOAA[1][0] - NOAA[0][0]);
      return NOAA[0][1] + slope * (p - NOAA[0][0]);
    }
    for (let i = 1; i < NOAA.length; i++) {
      if (p <= NOAA[i][0]) {
        const lo = NOAA[i - 1], hi = NOAA[i];
        const f = (p - lo[0]) / (hi[0] - lo[0]);
        return lo[1] + f * (hi[1] - lo[1]);
      }
    }
    return NOAA[NOAA.length - 1][1];
  }
  const cnsPercent = (p, minutes) => { const l = cnsLimitMinutes(p); return l === null ? 0 : minutes / l * 100; };
  const otuFor = (p, minutes) => p > 0.5 ? minutes * Math.pow((p - 0.5) / 0.5, 0.83) : 0;
  function exposure(start, end, minutes) {
    if (!(minutes > 0)) return { cns: 0, otu: 0 };
    const steps = Math.max(1, Math.trunc(Math.ceil(minutes * 10)));
    const dt = minutes / steps;
    let cns = 0, otu = 0;
    for (let s = 0; s < steps; s++) {
      const p = start + (end - start) * (s + 0.5) / steps;
      cns += cnsPercent(p, dt);
      otu += otuFor(p, dt);
    }
    return { cns, otu };
  }

  // ---------- Dive planner ----------
  // levels: further levels after the first, [{depth, minutes}], each time counted from leaving the
  // level before (the move there included), like the first level's bottom time.
  function defaultInput(over = {}) {
    return Object.assign({
      depth: 45, bottomTime: 25, bottomGas: AIR, decoGases: [],
      gradientFactors: { low: 0.3, high: 0.7 }, environment: Env.sea,
      descentRate: 18, ascentRate: 9, decoAscentRate: 9, stopInterval: 3, lastStopDepth: 3,
      bottomMaxPpO2: 1.4, decoMaxPpO2: 1.6, gasSwitchMinutes: 1, safetyStop: { depth: 5, minutes: 3 },
      levels: [],
    }, over);
  }
  const allLevels = i => [{ depth: i.depth, minutes: i.bottomTime }].concat(i.levels || []);
  const maxDepth = i => (i.levels || []).reduce((m, l) => Math.max(m, l.depth), i.depth);
  const bottomPhaseMinutes = i => (i.levels || []).reduce((t, l) => t + l.minutes, i.bottomTime);

  const warningText = w => {
    switch (w.kind) {
      case 'bottomPpO2TooHigh': return `Bottom ppO2 ${fmt(w.ppO2, 2)} bar exceeds the ${fmt(w.limit, 2)} bar limit.`;
      case 'hypoxicAtSurface': return `${gasName(w.gas)} is hypoxic near the surface: don't breathe it shallower than ${fmt(w.minimumDepth, 0)} m. Plan a travel gas.`;
      case 'densityHigh': return `Gas density ${fmt(w.value, 1)} g/L is above the recommended 5.2 g/L.`;
      case 'densityTooHigh': return `Gas density ${fmt(w.value, 1)} g/L is above the 6.2 g/L maximum.`;
      case 'narcoticDepthHigh': return `END ${fmt(w.end, 0)} m is above 30 m. Consider more helium.`;
      case 'cnsHigh': return `CNS ${fmt(w.percent, 0)}% exceeds 80%.`;
      case 'otuHigh': return `${fmt(w.otu, 0)} OTU exceeds 300 (multi-day limit).`;
      case 'descentLongerThanBottomTime': return 'Bottom time is shorter than the descent.';
      case 'decoGasUnusable': return `${gasName(w.gas)} is never used: it is no richer than a gas already available at its switch depth.`;
      case 'levelShorterThanTravel': return `The ${fmt(w.depth, 0)} m level is shorter than the time it takes to get there.`;
      case 'levelAboveCeiling': return `The ${fmt(w.depth, 0)} m level is above the ${fmt(w.ceiling, 0)} m decompression ceiling. Stay deeper, or stop before going up to it.`;
    }
    return '';
  };

  class PlanError extends Error {
    constructor(code, message) { super(message); this.code = code; }
  }

  function noDecompressionLimit(depth, g, gfHigh, env = Env.sea, descentRate = 18) {
    return noStopLimit(surfaceSaturated(env), 0, depth, descentRate, g, gfHigh, env);
  }
  // Longest time in whole minutes, counted from leaving startDepth, that can be spent at depth and
  // still ascend directly at GF high. 999 means "unlimited".
  function noStopLimit(start, startDepth, depth, rate, g, gfHigh, env) {
    let tissues = copyTissues(start);
    const amb = ambient(env, depth);
    const move = Math.abs(depth - startDepth) / rate;
    expose(tissues, ambient(env, startDepth), amb, g, move);
    if (toleratedAmbient(tissues, gfHigh) > env.surfacePressure) return 0;
    let time = move;
    let next = Math.ceil(move);
    if (next === move) next += 1;
    while (next <= 999) {
      const trial = copyTissues(tissues);
      expose(trial, amb, amb, g, next - time);
      if (toleratedAmbient(trial, gfHigh) > env.surfacePressure) return next - 1;
      tissues = trial;
      time = next;
      next += 1;
    }
    return 999;
  }

  // The profile as it is built: tissue loading, segments and runtime (Track in the Swift engine).
  const newTrack = (tissues, env) => ({ tissues, env, segments: [], runtime: 0 });
  const copyTrack = t => ({ tissues: copyTissues(t.tissues), env: t.env, segments: t.segments.map(s => Object.assign({}, s)), runtime: t.runtime });
  function add(t, kind, d0, d1, minutes, g) {
    if (!(minutes > 0)) return;
    expose(t.tissues, ambient(t.env, d0), ambient(t.env, d1), g, minutes);
    const last = t.segments[t.segments.length - 1];
    if (last && last.kind === kind && gasEqual(last.gas, g) && last.endDepth === d0 &&
        (kind === 'ascent' || (kind === 'decoStop' && d0 === d1))) {
      last.endDepth = d1;
      last.duration += minutes;
    } else {
      t.segments.push({ id: t.segments.length, kind, startDepth: d0, endDepth: d1, duration: minutes, runtimeStart: t.runtime, gas: g });
    }
    t.runtime += minutes;
  }

  // carryOver (for a repeat dive): {tissues, cnsPercent, otu} left by the dives before (see planDay).
  function plan(input, carryOver = null) {
    const gfs = input.gradientFactors;
    const levels = input.levels || [];
    if (!(input.depth > 0 && input.bottomTime > 0 && input.descentRate > 0 && input.ascentRate > 0 &&
          input.decoAscentRate > 0 && input.stopInterval > 0 && levels.every(l => l.depth > 0 && l.minutes > 0))) {
      throw new PlanError('invalidInput', 'Depth, time and rates must be positive.');
    }
    if (!(gfs.low >= 0 && gfs.low <= 1 && gfs.high >= 0 && gfs.high <= 1 && gfs.low > 0 && gfs.high > 0)) {
      throw new PlanError('invalidInput', 'Gradient factors must be between 1 and 100.');
    }
    const env = input.environment;
    const amb = d => ambient(env, d);
    const bottomGas = input.bottomGas;
    const track = newTrack(carryOver ? copyTissues(carryOver.tissues) : surfaceSaturated(env), env);
    const warnings = [];

    // Descent and the first level.
    const descentTime = input.depth / input.descentRate;
    if (descentTime > input.bottomTime) warnings.push({ kind: 'descentLongerThanBottomTime' });
    let lastMove = { tissues: copyTissues(track.tissues), depth: 0, rate: input.descentRate };
    add(track, 'descent', 0, input.depth, descentTime, bottomGas);
    add(track, 'bottom', input.depth, input.depth, Math.max(0, input.bottomTime - descentTime), bottomGas);

    // Later levels. Before leaving each level, work out the ascent from there for minimum gas.
    const levelAscents = [];
    let depth = input.depth;
    for (const level of levels) {
      const bailout = copyTrack(track);
      const from = bailout.segments.length;
      ascend(bailout, depth, input);
      levelAscents.push(bailout.segments.slice(from));

      const rate = level.depth > depth ? input.descentRate : input.ascentRate;
      const move = Math.abs(level.depth - depth) / rate;
      if (move > level.minutes) warnings.push({ kind: 'levelShorterThanTravel', depth: level.depth });
      lastMove = { tissues: copyTissues(track.tissues), depth, rate };
      add(track, 'travel', depth, level.depth, move, bottomGas);
      let ceiling = toleratedAmbient(track.tissues, gfs.low);
      add(track, 'bottom', level.depth, level.depth, Math.max(0, level.minutes - move), bottomGas);
      ceiling = Math.max(ceiling, toleratedAmbient(track.tissues, gfs.low));
      if (ceiling > amb(level.depth) + 1e-9) {
        warnings.push({ kind: 'levelAboveCeiling', depth: level.depth, ceiling: depthAt(env, ceiling) });
      }
      depth = level.depth;
    }

    // Ascent.
    const ascentStart = track.segments.length;
    const ascent = ascend(track, depth, input);
    levelAscents.push(track.segments.slice(ascentStart));
    const firstStop = ascent.firstStop;
    const segments = track.segments;

    // Oxygen exposure. CNS carries on from earlier dives; OTU is kept per dive and per day.
    const ph = physics(env);
    let cns = carryOver ? carryOver.cnsPercent : 0, otu = 0;
    for (const s of segments) {
      const e = exposure(ph.ppO2(s.gas, s.startDepth), ph.ppO2(s.gas, s.endDepth), s.duration);
      cns += e.cns;
      otu += e.otu;
    }

    // Warnings, for the deepest point of the dive.
    const deepest = maxDepth(input);
    const bottomPpO2 = ph.ppO2(bottomGas, deepest);
    if (bottomPpO2 > input.bottomMaxPpO2 + 1e-9) warnings.push({ kind: 'bottomPpO2TooHigh', ppO2: bottomPpO2, limit: input.bottomMaxPpO2 });
    const mind = ph.minimumOperatingDepth(bottomGas, 0.16);
    if (mind > 0) warnings.push({ kind: 'hypoxicAtSurface', gas: bottomGas, minimumDepth: mind });
    const density = ph.density(bottomGas, deepest);
    if (density > ABSOLUTE_MAX_DENSITY) warnings.push({ kind: 'densityTooHigh', value: density });
    else if (density > RECOMMENDED_MAX_DENSITY) warnings.push({ kind: 'densityHigh', value: density });
    const end = ph.end(bottomGas, deepest);
    if (end > 30.5) warnings.push({ kind: 'narcoticDepthHigh', end });
    if (cns > 80) warnings.push({ kind: 'cnsHigh', percent: cns });
    const dayOTU = (carryOver ? carryOver.otu : 0) + otu;
    if (dayOTU > 300) warnings.push({ kind: 'otuHigh', otu: dayOTU });
    for (const dg of input.decoGases) {
      if (!ascent.used.has(gasKey(dg)) && firstStop !== null) warnings.push({ kind: 'decoGasUnusable', gas: dg });
    }
    for (const w of warnings) w.text = warningText(w);

    const ndl = noStopLimit(lastMove.tissues, lastMove.depth, depth, lastMove.rate, bottomGas, gfs.high, env);
    const totalRuntime = segments.length ? segments[segments.length - 1].runtimeStart + segments[segments.length - 1].duration : 0;
    return {
      input, segments, firstStopDepth: firstStop, cnsPercent: cns, otu, dayOTU, warnings, noDecompressionLimit: ndl,
      carryOver, levelAscents, endTissues: track.tissues,
      requiresDecompression: firstStop !== null,
      totalRuntime,
      timeToSurface: totalRuntime - bottomPhaseMinutes(input),
    };
  }

  // What a dive starts with after `minutes` on the surface after dive p: tissues off-gassing on air
  // at the surface, CNS halving every 90 minutes and OTU adding up over the day.
  function carryOverAfter(p, minutes) {
    const rest = Math.max(0, minutes);
    const tissues = copyTissues(p.endTissues);
    const sp = p.input.environment.surfacePressure;
    expose(tissues, sp, sp, AIR, rest);
    return { tissues, cnsPercent: p.cnsPercent * Math.pow(0.5, rest / 90), otu: p.dayOTU };
  }

  // Plans a day of dives: later = [{surfaceInterval, input}]. Returns [{plan} or {error}] per dive.
  // A dive after one that can't be planned fails too.
  function planDay(first, later = []) {
    const out = [];
    const attempt = (input, carry) => { try { return { plan: plan(input, carry) }; } catch (e) { return { error: e }; } };
    out.push(attempt(first, null));
    for (const dive of later) {
      const prev = out[out.length - 1];
      if (!prev.plan) {
        out.push({ error: new PlanError('earlierDiveFailed', "An earlier dive that day can't be planned, so this one can't either.") });
        continue;
      }
      out.push(attempt(dive.input, carryOverAfter(prev.plan, dive.surfaceInterval)));
    }
    return out;
  }

  // Ascends to the surface from startDepth, stopping where the gradient factors require and switching
  // to richer deco gases at their MODs. Returns {firstStop, used} (used: set of gas keys).
  function ascend(track, startDepth, input) {
    const env = input.environment;
    const amb = d => ambient(env, d);
    const gfs = input.gradientFactors;
    const labelled = physics(Env.simplified);
    function bestGas(depth, current) {
      let best = current;
      for (const g of input.decoGases) {
        if (!(depth <= labelled.mod(g, input.decoMaxPpO2) + 1e-9)) continue;
        if (g.oxygen > best.oxygen + 1e-9) best = g;
      }
      return best;
    }
    function nextStop(depth) {
      const interval = input.stopInterval;
      const onGrid = Math.abs(depth / interval - roundAway(depth / interval)) < 1e-6;
      const next = onGrid ? roundAway(depth / interval) * interval - interval : Math.floor(depth / interval) * interval;
      return next < input.lastStopDepth - 1e-9 ? 0 : next;
    }

    let depth = startDepth;
    let g = input.bottomGas;
    let firstStop = null;
    const used = new Set([gasKey(input.bottomGas)]);

    const direct = copyTissues(track.tissues);
    expose(direct, amb(depth), env.surfacePressure, g, depth / input.ascentRate);
    if (toleratedAmbient(direct, gfs.high) <= env.surfacePressure + 1e-9) {
      const ss = input.safetyStop;
      if (ss && depth > ss.depth) {
        add(track, 'ascent', depth, ss.depth, (depth - ss.depth) / input.ascentRate, g);
        add(track, 'safetyStop', ss.depth, ss.depth, ss.minutes, g);
        depth = ss.depth;
      }
      add(track, 'ascent', depth, 0, depth / input.ascentRate, g);
      depth = 0;
    }

    const gfAt = d => (firstStop === null || !(firstStop > 0)) ? gfs.low
      : gfs.high + (gfs.low - gfs.high) * Math.min(1, Math.max(0, d / firstStop));

    while (depth > 0) {
      const newGas = bestGas(depth, g);
      let minimumStop = 0;
      if (!gasEqual(newGas, g)) {
        g = newGas;
        used.add(gasKey(g));
        minimumStop = input.gasSwitchMinutes;
      }
      const target = nextStop(depth);
      const rate = firstStop === null ? input.ascentRate : input.decoAscentRate;
      const canAscend = () => {
        const trial = copyTissues(track.tissues);
        expose(trial, amb(depth), amb(target), g, (depth - target) / rate);
        return toleratedAmbient(trial, gfAt(target)) <= amb(target) + 1e-9;
      };
      let stopped = 0, needed = false;
      while (stopped + 1e-9 < minimumStop || !canAscend()) {
        if (stopped + 1e-9 >= minimumStop) {
          needed = true;
          if (firstStop === null) firstStop = depth;
        }
        add(track, 'decoStop', depth, depth, 1, g);
        stopped += 1;
        if (track.runtime > 2000) throw new PlanError('decompressionTooLong', 'Decompression is too long to plan (runtime over 2000 min).');
      }
      if (stopped > 0 && !needed && track.segments.length) track.segments[track.segments.length - 1].kind = 'gasSwitch';
      add(track, 'ascent', depth, target, (depth - target) / rate, g);
      depth = target;
    }
    return { firstStop, used };
  }
  const isStop = s => s.kind === 'decoStop' || s.kind === 'gasSwitch' || s.kind === 'safetyStop';
  const runtimeEnd = s => s.runtimeStart + s.duration;
  function profile(p) {
    if (!p.segments.length) return [];
    return [[p.segments[0].runtimeStart, p.segments[0].startDepth]].concat(p.segments.map(s => [runtimeEnd(s), s.endDepth]));
  }

  // ---------- Gas planning ----------
  // Reserve rules use the Swift Codable shape: {thirds:{}}, {fraction:{_0:0.25}}, {none:{}}.
  const Reserve = { thirds: () => ({ thirds: {} }), quarter: () => ({ fraction: { _0: 0.25 } }), none: () => ({ none: {} }) };
  function reserveFraction(rule) {
    if (rule && rule.thirds) return 1 / 3;
    if (rule && rule.fraction) return Math.min(0.95, Math.max(0, rule.fraction._0));
    return 0;
  }
  function reserveName(rule) {
    if (rule && rule.thirds) return 'thirds';
    if (rule && rule.fraction) return rule.fraction._0 === 0.25 ? 'quarter' : 'custom';
    return 'none';
  }
  function defaultGasSettings() {
    return { bottomSAC: 20, decoSAC: 15, bottomReserve: Reserve.thirds(), decoReserve: Reserve.thirds(),
      minimumEndPressure: 0, stressedSAC: 30, problemSolvingMinutes: 1 };
  }

  function uuid() {
    const c = root.crypto;
    if (c && c.randomUUID) return c.randomUUID().toUpperCase();
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, ch => {
      const r = Math.random() * 16 | 0;
      return (ch === 'x' ? r : (r & 3 | 8)).toString(16);
    }).toUpperCase();
  }
  function cylinder(o) {
    return Object.assign({ id: uuid(), count: 1, workingPressure: 232 }, o, { startPressure: o.startPressure ?? o.workingPressure ?? 232 });
  }
  const Cylinders = {
    twin12: g => cylinder({ name: 'Twin 12 L', waterVolume: 12, count: 2, workingPressure: 232, gas: g, role: 'bottom' }),
    single15: g => cylinder({ name: '15 L', waterVolume: 15, workingPressure: 232, gas: g, role: 'bottom' }),
    al80: (g, role = 'deco') => cylinder({ name: 'AL80', waterVolume: 11.1, workingPressure: 207, gas: g, role }),
    al40: (g, role = 'deco') => cylinder({ name: 'AL40', waterVolume: 5.7, workingPressure: 207, gas: g, role }),
  };
  const totalWaterVolume = c => c.waterVolume * c.count;
  const capacity = c => totalWaterVolume(c) * c.startPressure;

  function consumption(s, sac, env) {
    return sac * (ambient(env, s.startDepth) + ambient(env, s.endDepth)) / 2 * s.duration;
  }

  function gasPlan(dive, cylinders, settings) {
    const env = dive.input.environment;
    const byGas = new Map();
    for (const s of dive.segments) {
      const sac = (s.kind === 'descent' || s.kind === 'bottom' || s.kind === 'travel') ? settings.bottomSAC : settings.decoSAC;
      const k = gasKey(s.gas);
      const cur = byGas.get(k) || { gas: s.gas, litres: 0 };
      cur.litres += consumption(s, sac, env);
      byGas.set(k, cur);
    }
    const budgets = cylinders.map(cyl => {
      const same = cylinders.filter(c => gasEqual(c.gas, cyl.gas));
      const totalCap = same.reduce((a, c) => a + capacity(c), 0);
      const share = totalCap > 0 ? capacity(cyl) / totalCap : 0;
      const planned = (byGas.get(gasKey(cyl.gas))?.litres ?? 0) * share;
      const isBottom = gasEqual(cyl.gas, dive.input.bottomGas);
      const rule = isBottom ? settings.bottomReserve : settings.decoReserve;
      const f = reserveFraction(rule);
      const reserve = f < 1 ? planned * f / (1 - f) : 0;
      const minimum = settings.minimumEndPressure * totalWaterVolume(cyl);
      return budget(cyl, rule, planned, reserve, minimum);
    });
    const carried = new Set(cylinders.map(c => gasKey(c.gas)));
    const missingGases = [...byGas.values()].filter(v => !carried.has(gasKey(v.gas)) && v.litres > 0)
      .map(v => v.gas).sort((a, b) => a.oxygen - b.oxygen);

    // Rock bottom on the bottom gas: a problem at the end of a level, then the ascent from there.
    // On a multi-level dive the level needing the most gas counts.
    let minGas = 0;
    for (const ascent of dive.levelAscents) {
      if (!ascent.length) continue;
      let litres = 2 * settings.stressedSAC * settings.problemSolvingMinutes * ambient(env, ascent[0].startDepth);
      for (const s of ascent) {
        if (!gasEqual(s.gas, dive.input.bottomGas)) break;
        litres += consumption(s, 2 * settings.stressedSAC, env);
      }
      minGas = Math.max(minGas, litres);
    }
    const bottomCyl = cylinders.find(c => gasEqual(c.gas, dive.input.bottomGas));
    const consumptionByGas = [...byGas.values()];
    return {
      budgets, consumptionByGas, missingGases, minimumGasLitres: minGas,
      minimumGasBar: bottomCyl ? minGas / totalWaterVolume(bottomCyl) : null,
      isSufficient: missingGases.length === 0 && budgets.every(b => b.isSufficient),
    };
  }

  function budget(cyl, rule, planned, reserve, minimum) {
    const tw = totalWaterVolume(cyl);
    const required = planned + reserve + minimum;
    const available = capacity(cyl);
    const cap = Math.max(available, 1e-9);
    const fp = Math.min(1, planned / cap);
    const fr = Math.min(1 - fp, (reserve + minimum) / cap);
    const usable = cyl.startPressure - minimum / tw;
    return {
      cylinder: cyl, rule, plannedLitres: planned, reserveLitres: reserve, minimumEndLitres: minimum,
      requiredLitres: required, availableLitres: available,
      isSufficient: required <= available + 1e-6,
      spareLitres: available - required,
      plannedBar: planned / tw, requiredBar: required / tw,
      plannedEndPressure: cyl.startPressure - planned / tw,
      turnPressure: cyl.startPressure - usable * (1 - reserveFraction(rule)) / 2,
      gaugeFractions: { planned: fp, reserve: fr, spare: Math.max(0, 1 - fp - fr) },
    };
  }

  // ---------- Checklists ----------
  const item = text => ({ id: text, text, isDone: false });
  const list = (id, title, items) => ({ id, title, items: items.map(item) });
  const defaultChecklists = () => [
    list('planning', 'Dive planning', [
      'Objective, site, max depth and runtime agreed by the team',
      'Gradient factors and deco gases agreed; plan cut from the same settings',
      'Contingency plans: deeper/longer and lost deco gas',
      'Gas plan checked: thirds on bottom and deco gas, minimum gas',
      'CNS and OTU within limits, END and gas density acceptable',
      'Runtime/wetnotes written and carried by each diver',
      'Weather, tide/current, entry and exit agreed',
      'Emergency plan: nearest chamber, O2 kit, coastguard/boat contact',
    ]),
    list('gas', 'Gas analysis', [
      'Analyse every cylinder yourself (O2 and He)',
      'Label: mix, MOD, your name, date',
      'Pressure checked and recorded against the gas plan',
      'Deco/stage regulators match the right cylinder, MOD marked clearly',
    ]),
    list('kit', 'Kit check', [
      'Regulators breathe on both first stages; long hose routed',
      'Isolator/manifold operational; valves open',
      'Wing and drysuit inflate/dump; no leaks',
      "Primary and backup computers set to the plan's gases and GFs",
      'Lights, SMB/reel, cutting tools, backup mask',
      'Stages clipped correctly, valves closed and pressurised',
    ]),
    list('pre-descent', 'Pre-descent (S-drill)', [
      'Bubble check: valves, first stages, hoses',
      'S-drill / long hose deployment',
      'Valve drill',
      'Team agrees: plan, gases, turn pressures, signals',
      'Computers on the correct gas',
    ]),
    list('post-dive', 'Post-dive', [
      'Log end pressures, runtime, max depth',
      'Monitor for DCS symptoms; hydrate',
      'Note surface interval before next dive or flying',
      'Debrief: what to change next time',
    ]),
  ];

  // ---------- Library (same JSON as the iPhone app's backup) ----------
  const isoDate = d => new Date(d).toISOString().replace(/\.\d{3}Z$/, 'Z');   // Swift .iso8601 has no fractions
  function emptyLibrary() { return { version: 1, sites: [], plans: [], checklists: defaultChecklists() }; }

  function validGas(g) { return g && typeof g.oxygen === 'number' && typeof g.helium === 'number' && g.oxygen > 0 && g.oxygen <= 1 && g.helium >= 0 && g.oxygen + g.helium <= 1.000001; }
  function num(x) { return typeof x === 'number' && isFinite(x); }
  function validInput(i) {
    return i && ['depth', 'bottomTime', 'descentRate', 'ascentRate', 'decoAscentRate', 'stopInterval', 'lastStopDepth', 'bottomMaxPpO2', 'decoMaxPpO2', 'gasSwitchMinutes'].every(k => num(i[k])) &&
      validGas(i.bottomGas) && Array.isArray(i.decoGases) && i.decoGases.every(validGas) &&
      i.gradientFactors && num(i.gradientFactors.low) && num(i.gradientFactors.high) &&
      i.environment && num(i.environment.surfacePressure) && num(i.environment.metresPerBar) &&
      (i.safetyStop == null || (num(i.safetyStop.depth) && num(i.safetyStop.minutes))) &&
      (i.levels == null || (Array.isArray(i.levels) && i.levels.every(l => l && num(l.depth) && num(l.minutes))));
  }
  // A copy with levels always present (plans saved before multi-level dives have none).
  function normalizeInput(i) {
    return Object.assign({}, i, { levels: Array.isArray(i.levels) ? i.levels.map(l => ({ depth: l.depth, minutes: l.minutes })) : [] });
  }
  function normalizeLaterDives(list) {
    return Array.isArray(list) ? list.filter(d => d && num(d.surfaceInterval) && validInput(d.input))
      .map(d => ({ surfaceInterval: d.surfaceInterval, input: normalizeInput(d.input) })) : [];
  }
  function validCylinder(c) {
    return c && typeof c.id === 'string' && typeof c.name === 'string' && num(c.waterVolume) && num(c.count) &&
      num(c.workingPressure) && num(c.startPressure) && validGas(c.gas) && typeof c.role === 'string';
  }
  function validSettings(s) {
    const rule = r => r && (r.thirds || r.none || (r.fraction && num(r.fraction._0)));
    return s && ['bottomSAC', 'decoSAC', 'minimumEndPressure', 'stressedSAC', 'problemSolvingMinutes'].every(k => num(s[k])) &&
      rule(s.bottomReserve) && rule(s.decoReserve);
  }
  // Parses a backup (from this app or the iPhone app). Throws on anything that isn't one.
  function parseLibrary(text) {
    const o = JSON.parse(text);
    if (!o || typeof o !== 'object' || !Array.isArray(o.sites) || !Array.isArray(o.plans) || !Array.isArray(o.checklists)) throw new Error('not a library');
    const sites = o.sites.filter(s => s && typeof s.id === 'string' && typeof s.name === 'string').map(s => ({
      id: s.id, name: s.name, location: typeof s.location === 'string' ? s.location : '',
      latitude: num(s.latitude) ? s.latitude : undefined, longitude: num(s.longitude) ? s.longitude : undefined,
      maxDepth: num(s.maxDepth) ? s.maxDepth : undefined, water: s.water === 'fresh' ? 'fresh' : 'sea',
      notes: typeof s.notes === 'string' ? s.notes : '',
    }));
    const plans = o.plans.filter(p => p && typeof p.id === 'string' && typeof p.name === 'string' && validInput(p.input) &&
      Array.isArray(p.cylinders) && p.cylinders.every(validCylinder) && validSettings(p.gasSettings) && !isNaN(Date.parse(p.date)))
      .map(p => ({ id: p.id, name: p.name, date: isoDate(p.date), siteID: typeof p.siteID === 'string' ? p.siteID : undefined,
        input: normalizeInput(p.input), cylinders: p.cylinders, gasSettings: p.gasSettings, notes: typeof p.notes === 'string' ? p.notes : '',
        laterDives: normalizeLaterDives(p.laterDives) }));
    const checklists = o.checklists.filter(c => c && typeof c.id === 'string' && typeof c.title === 'string' && Array.isArray(c.items))
      .map(c => ({ id: c.id, title: c.title, items: c.items.filter(i => i && typeof i.text === 'string')
        .map(i => ({ id: typeof i.id === 'string' ? i.id : i.text, text: i.text, isDone: !!i.isDone })) }));
    return { version: 1, sites, plans, checklists };
  }
  function mergeLibrary(lib, other) {
    const siteIDs = new Set(lib.sites.map(s => s.id)), planIDs = new Set(lib.plans.map(p => p.id));
    const addSites = other.sites.filter(s => !siteIDs.has(s.id));
    const addPlans = other.plans.filter(p => !planIDs.has(p.id));
    lib.sites.push(...addSites);
    lib.plans.push(...addPlans);
    return { sites: addSites.length, plans: addPlans.length };
  }
  // Pretty JSON with sorted keys, like the iPhone app's export. Undefined fields are left out.
  function libraryJSON(lib) {
    const sortKeys = v => Array.isArray(v) ? v.map(sortKeys)
      : v && typeof v === 'object' ? Object.keys(v).sort().reduce((o, k) => { if (v[k] !== undefined && v[k] !== null) o[k] = sortKeys(v[k]); return o; }, {})
      : v;
    return JSON.stringify(sortKeys(lib), null, 2);
  }
  const numberText = x => x === roundAway(x) ? String(Math.trunc(x)) : fmt(x, 1);
  const csvField = s => /[,"\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  // One row per dive of each saved plan.
  function plansCSV(lib) {
    const rows = [['Date', 'Plan', 'Site', 'Location', 'Max depth (m)', 'Bottom time (min)', 'Bottom gas', 'Deco gases', 'GF',
      'First stop (m)', 'TTS (min)', 'Runtime (min)', 'CNS %', 'OTU', 'Dive', 'Surface interval (min)', 'Levels', 'Notes']];
    const sorted = lib.plans.slice().sort((a, b) => Date.parse(a.date) - Date.parse(b.date));
    for (const p of sorted) {
      const site = lib.sites.find(s => s.id === p.siteID);
      const later = p.laterDives || [];
      const results = planDay(p.input, later);
      [p.input].concat(later.map(d => d.input)).forEach((input, i) => {
        const r = results[i].plan || null;
        const levels = input.levels || [];
        rows.push([
          isoDate(p.date).slice(0, 10), p.name, site ? site.name : '', site ? site.location : '',
          numberText(maxDepth(input)), numberText(bottomPhaseMinutes(input)), gasName(input.bottomGas),
          input.decoGases.map(gasName).join(' + '), gfText(input.gradientFactors),
          r && r.firstStopDepth !== null ? numberText(r.firstStopDepth) : '',
          r ? numberText(Math.ceil(r.timeToSurface)) : '', r ? numberText(Math.ceil(r.totalRuntime)) : '',
          r ? numberText(roundAway(r.cnsPercent)) : '', r ? numberText(roundAway(r.otu)) : '',
          String(i + 1), i === 0 ? '' : numberText(later[i - 1].surfaceInterval),
          levels.length ? allLevels(input).map(l => `${numberText(l.depth)} m ${numberText(l.minutes)} min`).join(', ') : '',
          i === 0 ? p.notes : '',
        ]);
      });
    }
    return rows.map(r => r.map(csvField).join(',')).join('\n') + '\n';
  }

  // A surface interval or other span as "45 min", "2 h" or "1 h 30 min".
  function intervalText(minutes) {
    const total = roundAway(minutes), h = Math.trunc(total / 60), m = total % 60;
    if (h === 0) return m + ' min';
    return m === 0 ? h + ' h' : `${h} h ${m} min`;
  }

  // Plain-text plan for a message or a printed slate. diveNumber and surfaceInterval describe a repeat dive.
  function slate(p, gp, title, site, system = 'metric', diveNumber = 1, surfaceInterval = null) {
    const u = units(system);
    const d = m => fmt(u.depth(m), 0) + ' ' + u.depthSymbol;
    const pr = bar => fmt(u.pressure(bar), 0) + ' ' + u.pressureSymbol;
    const pad = (s, n) => s.length >= n ? s.slice(0, n) : s + ' '.repeat(n - s.length);
    const i = p.input;
    const lines = ['DIVEXPLORE · ' + title];
    if (site) lines.push('Site: ' + site.name + (site.location ? ', ' + site.location : ''));
    if (diveNumber > 1) lines.push('Dive ' + diveNumber + (surfaceInterval !== null ? ` · after ${intervalText(surfaceInterval)} on the surface` : ''));
    lines.push(allLevels(i).map(l => `${d(l.depth)} · ${Math.trunc(l.minutes)} min`).join(' → ') + ' · ' + gfText(i.gradientFactors));
    lines.push('Gases: ' + [i.bottomGas].concat(i.decoGases).map(gasName).join(', '));
    lines.push('');
    lines.push('DEPTH   STOP   RUN   GAS');
    for (const s of p.segments) {
      if (!(s.kind === 'bottom' || isStop(s))) continue;
      lines.push(pad(d(s.startDepth), 8) + pad(String(Math.trunc(Math.ceil(s.duration))), 7) + pad(String(Math.trunc(Math.ceil(runtimeEnd(s)))), 6) + gasName(s.gas));
    }
    lines.push(`Surface at ${Math.trunc(Math.ceil(p.totalRuntime))} min · TTS ${Math.trunc(Math.ceil(p.timeToSurface))} min`);
    lines.push(`CNS ${fmt(p.cnsPercent, 0)}% · OTU ${fmt(p.otu, 0)}` + (p.carryOver ? ` (day ${fmt(p.dayOTU, 0)})` : ''));
    if (gp) {
      lines.push('');
      for (const b of gp.budgets) {
        lines.push(`${b.cylinder.name} ${gasName(b.cylinder.gas)}: use ${pr(b.plannedBar)}, need ${pr(b.requiredBar)} of ${pr(b.cylinder.startPressure)}, turn ${pr(b.turnPressure)}`);
      }
      if (gp.minimumGasBar !== null) lines.push('Minimum gas: ' + pr(gp.minimumGasBar));
    }
    for (const w of p.warnings) lines.push('! ' + w.text);
    lines.push('');
    lines.push('Planning aid only. Check against an independent source.');
    return lines.join('\n');
  }

  root.DivePlanKit = {
    fmt, roundAway, units, minutesText, Env, ambient, envEqual,
    gas, checkedGas, AIR, O2, gasEqual, gasKey, gasName, gasKind, o2Pct, hePct, n2,
    physics, RECOMMENDED_MAX_DENSITY, ABSOLUTE_MAX_DENSITY,
    surfaceSaturated, expose, toleratedAmbient, gfText,
    cnsLimitMinutes, exposure,
    defaultInput, allLevels, maxDepth, bottomPhaseMinutes, plan, planDay, carryOverAfter, PlanError, noDecompressionLimit, isStop, runtimeEnd, profile,
    Reserve, reserveFraction, reserveName, defaultGasSettings, Cylinders, cylinder, uuid, totalWaterVolume, capacity, gasPlan,
    defaultChecklists, emptyLibrary, parseLibrary, mergeLibrary, libraryJSON, plansCSV, slate, intervalText, isoDate,
    validInput, normalizeInput, normalizeLaterDives, validCylinder, validSettings,
  };
})(typeof window !== 'undefined' ? window : globalThis);
