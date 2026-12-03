/* Optimizador de rutas con ventanas horarias.
 * Escrito desde cero. Tiempos en minutos desde medianoche.
 *
 * optimize({start, end, startTime, stops, matrix, service})
 *   start/end: índices de la matriz (end puede ser null = ruta abierta)
 *   stops: [{idx, service, windows:[[from,to],...], rank}]
 *     rank: 0 = hacer siguiente, 1 = primera, 2 = auto, 3 = última
 *   matrix[i][j]: minutos de viaje
 * Devuelve {order:[posiciones en stops], etas:[{arrive, depart, wait, late}], total, late, endAt}
 */
(function (root) {
  'use strict';

  var LATE_PENALTY = 50; // cada minuto tarde cuesta como 50 minutos de ruta
  var WAIT_WEIGHT = 0.2; // esperar a que abra un comercio cuesta un poco

  function evaluate(seq, P) {
    var t = P.startTime, pos = P.start, cost = 0, late = 0, wait = 0;
    for (var k = 0; k < seq.length; k++) {
      var s = P.stops[seq[k]];
      t += P.matrix[pos][s.idx];
      var r = applyWindows(t, s.windows);
      t = r.t; late += r.late; wait += r.wait;
      t += s.service;
      pos = s.idx;
    }
    if (P.end !== null && P.end !== undefined) t += P.matrix[pos][P.end];
    var total = t - P.startTime;
    cost = total + LATE_PENALTY * late + WAIT_WEIGHT * wait;
    return cost;
  }

  function applyWindows(t, windows) {
    if (!windows || !windows.length) return { t: t, wait: 0, late: 0 };
    var lastEnd = -1;
    for (var i = 0; i < windows.length; i++) {
      var w = windows[i];
      if (t <= w[1]) {
        if (t < w[0]) return { t: w[0], wait: w[0] - t, late: 0 };
        return { t: t, wait: 0, late: 0 };
      }
      if (w[1] > lastEnd) lastEnd = w[1];
    }
    return { t: t, wait: 0, late: t - lastEnd };
  }

  function schedule(seq, P) {
    var t = P.startTime, pos = P.start, out = [], lateTotal = 0;
    for (var k = 0; k < seq.length; k++) {
      var s = P.stops[seq[k]];
      t += P.matrix[pos][s.idx];
      var arriveRaw = t;
      var r = applyWindows(t, s.windows);
      t = r.t;
      lateTotal += r.late;
      var arrive = t;
      t += s.service;
      out.push({ arrive: arriveRaw, start: arrive, depart: t, wait: r.wait, late: r.late });
      pos = s.idx;
    }
    var endAt = t;
    if (P.end !== null && P.end !== undefined) endAt = t + P.matrix[pos][P.end];
    return { etas: out, endAt: endAt, total: endAt - P.startTime, late: lateTotal };
  }

  function sortWindows(stops) {
    stops.forEach(function (s) {
      s.windows = (s.windows || []).filter(function (w) { return w && w[1] > w[0]; })
        .sort(function (a, b) { return a[0] - b[0]; });
      if (s.rank === undefined) s.rank = 2;
      if (!s.service && s.service !== 0) s.service = 2;
    });
  }

  // Construcción inicial: por grupos de prioridad, vecino más cercano
  // con un empujón hacia las paradas cuya ventana cierra antes.
  function construct(P) {
    var n = P.stops.length, used = new Array(n).fill(false), seq = [];
    var pos = P.start, t = P.startTime;
    for (var rank = 0; rank <= 3; rank++) {
      while (true) {
        var best = -1, bestScore = Infinity;
        for (var i = 0; i < n; i++) {
          if (used[i] || P.stops[i].rank !== rank) continue;
          var s = P.stops[i];
          var arr = t + P.matrix[pos][s.idx];
          var r = applyWindows(arr, s.windows);
          var urgency = 0;
          if (s.windows.length) {
            var close = s.windows[s.windows.length - 1][1];
            urgency = Math.max(0, 240 - (close - arr)) * 0.05;
          }
          var score = (r.t - t) + LATE_PENALTY * r.late + WAIT_WEIGHT * r.wait - urgency;
          if (score < bestScore) { bestScore = score; best = i; }
        }
        if (best < 0) break;
        used[best] = true;
        seq.push(best);
        var sb = P.stops[best];
        t = applyWindows(t + P.matrix[pos][sb.idx], sb.windows).t + sb.service;
        pos = sb.idx;
      }
    }
    return seq;
  }

  function rankOk(seq, P) {
    for (var k = 1; k < seq.length; k++)
      if (P.stops[seq[k]].rank < P.stops[seq[k - 1]].rank) return false;
    return true;
  }

  function improve(seq, P, deadline) {
    var bestCost = evaluate(seq, P), n = seq.length, improved = true;
    while (improved && Date.now() < deadline) {
      improved = false;
      // Or-opt: mover un bloque de 1 a 3 paradas a otra posición
      for (var len = 1; len <= 3 && !improved; len++) {
        for (var i = 0; i + len <= n && !improved; i++) {
          var block = seq.slice(i, i + len);
          var rest = seq.slice(0, i).concat(seq.slice(i + len));
          for (var j = 0; j <= rest.length; j++) {
            if (j === i) continue;
            var cand = rest.slice(0, j).concat(block, rest.slice(j));
            if (!rankOk(cand, P)) continue;
            var c = evaluate(cand, P);
            if (c < bestCost - 1e-6) { seq = cand; bestCost = c; improved = true; break; }
          }
        }
      }
      if (improved) continue;
      // 2-opt: invertir un tramo con el mismo rango
      for (var a = 0; a < n - 1 && !improved; a++) {
        for (var b = a + 1; b < n; b++) {
          if (P.stops[seq[a]].rank !== P.stops[seq[b]].rank) break;
          var cand2 = seq.slice(0, a).concat(seq.slice(a, b + 1).reverse(), seq.slice(b + 1));
          var c2 = evaluate(cand2, P);
          if (c2 < bestCost - 1e-6) { seq = cand2; bestCost = c2; improved = true; break; }
        }
      }
    }
    return seq;
  }

  function optimize(P, opts) {
    opts = opts || {};
    sortWindows(P.stops);
    if (!P.stops.length) return { order: [], etas: [], total: 0, late: 0, endAt: P.startTime };
    var deadline = Date.now() + (opts.timeLimitMs || 4000);
    var seq = construct(P);
    seq = improve(seq, P, deadline);
    // Segundo intento: empezando por el orden inverso de los grupos libres
    if (Date.now() < deadline && P.stops.length > 3) {
      var alt = improve(seq.slice().reverse().sort(function (x, y) {
        return P.stops[x].rank - P.stops[y].rank;
      }), P, deadline);
      if (evaluate(alt, P) < evaluate(seq, P)) seq = alt;
    }
    var sch = schedule(seq, P);
    return { order: seq, etas: sch.etas, total: sch.total, late: sch.late, endAt: sch.endAt };
  }

  // Ruta tal cual (sin optimizar), para "Saltar optimización" o tras reordenar a mano
  function plan(P, seq) {
    sortWindows(P.stops);
    var sch = schedule(seq, P);
    return { order: seq, etas: sch.etas, total: sch.total, late: sch.late, endAt: sch.endAt };
  }

  // Matriz por distancia en línea recta (sin conexión)
  function haversineKm(a, b) {
    var R = 6371, toR = Math.PI / 180;
    var dLat = (b.lat - a.lat) * toR, dLng = (b.lng - a.lng) * toR;
    var h = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(a.lat * toR) * Math.cos(b.lat * toR) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
    return 2 * R * Math.asin(Math.sqrt(h));
  }

  function straightMatrix(points, speedKmh) {
    speedKmh = speedKmh || 32;
    return points.map(function (a) {
      return points.map(function (b) {
        if (a === b) return 0;
        var km = haversineKm(a, b) * 1.4; // las carreteras no van en línea recta
        if (km < 0.02) return 0.3;
        return Math.max(0.5, km / speedKmh * 60);
      });
    });
  }

  var api = {
    optimize: optimize, plan: plan, evaluate: evaluate, applyWindows: applyWindows,
    straightMatrix: straightMatrix, haversineKm: haversineKm
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Optimizer = api;
})(this);
