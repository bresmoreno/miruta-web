/* MiRuta: planificador de rutas de reparto para uso propio. */
(function () {
  'use strict';

  // ---------- utilidades ----------
  var $app = document.getElementById('app');
  var $sheet = document.getElementById('sheet');
  var $backdrop = document.getElementById('sheet-backdrop');
  var $toast = document.getElementById('toast');
  var KEY = 'miruta.v1';

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }
  function toMin(hhmm) {
    if (!hhmm) return null;
    var m = /^(\d{1,2})[:.h]?(\d{2})?$/.exec(String(hhmm).trim());
    if (!m) return null;
    return (+m[1]) * 60 + (+(m[2] || 0));
  }
  function hhmm(min) {
    if (min == null || isNaN(min)) return '--:--';
    min = Math.round(min);
    var h = Math.floor(min / 60) % 24, m = ((min % 60) + 60) % 60;
    return (h < 10 ? '0' : '') + h + ':' + (m < 10 ? '0' : '') + m;
  }
  function dur(min) {
    min = Math.round(min || 0);
    var h = Math.floor(min / 60), m = min % 60;
    return h ? h + ' h ' + (m < 10 ? '0' : '') + m + ' min' : m + ' min';
  }
  function nowMin() { var d = new Date(); return d.getHours() * 60 + d.getMinutes() + d.getSeconds() / 60; }
  function todayISO(offset) {
    var d = new Date(); d.setDate(d.getDate() + (offset || 0));
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }
  var DIAS = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'];
  var MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
  function dateParts(iso) { var p = iso.split('-'); var d = new Date(+p[0], +p[1] - 1, +p[2]); return { d: d.getDate(), m: MESES[d.getMonth()], w: DIAS[d.getDay()] }; }
  function shortAddr(label) {
    if (!label) return '';
    var parts = String(label).split(',').map(function (s) { return s.trim(); }).filter(Boolean);
    return parts.slice(0, 2).join(', ');
  }
  function restAddr(label) {
    var parts = String(label || '').split(',').map(function (s) { return s.trim(); }).filter(Boolean);
    return parts.slice(2, 4).join(', ');
  }
  function addrKey(s) { return s.lat == null ? null : s.lat.toFixed(5) + ',' + s.lng.toFixed(5); }
  function parseWindows(text) {
    // "10:00-14:00, 17:00-20:00"
    return String(text || '').split(/[,;y]+/).map(function (p) {
      var m = p.split(/[-–a]+/).map(function (x) { return toMin(x.trim()); });
      return (m.length === 2 && m[0] != null && m[1] != null && m[1] > m[0]) ? [m[0], m[1]] : null;
    }).filter(Boolean);
  }
  function windowsText(ws) { return (ws || []).map(function (w) { return hhmm(w[0]) + '–' + hhmm(w[1]); }).join(', '); }

  // ---------- estado ----------
  var DEFAULTS = {
    nav: 'google', autoNav: false, service: 2, speed: 32,
    zone: { label: 'Granada', lat: 37.1773, lng: -3.5986 },
    home: null, startTime: '08:00', commerce: '10:00-14:00, 17:00-20:00',
    useRoads: true, photoOnAdd: false, addr: {}
  };
  var S = load();
  function load() {
    try {
      var j = JSON.parse(localStorage.getItem(KEY) || 'null');
      if (j && j.routes) { j.settings = Object.assign({}, DEFAULTS, j.settings || {}); return j; }
    } catch (e) {}
    return { routes: [], settings: Object.assign({}, DEFAULTS) };
  }
  function save() { try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (e) { toast('No se pudo guardar: ' + e.message); } }

  var UI = { view: 'routes', routeId: null, tab: 'list', results: null, searching: false, query: '', busy: null, undo: null };
  function route() { return S.routes.find(function (r) { return r.id === UI.routeId; }); }

  // ---------- toast / hoja inferior ----------
  var toastTimer;
  function toast(msg, actionLabel, action, ms) {
    clearTimeout(toastTimer);
    $toast.innerHTML = '<span class="grow">' + esc(msg) + '</span>' + (actionLabel ? '<button id="toast-act">' + esc(actionLabel) + '</button>' : '');
    $toast.hidden = false;
    if (actionLabel) document.getElementById('toast-act').onclick = function () { $toast.hidden = true; action(); };
    toastTimer = setTimeout(function () { $toast.hidden = true; }, ms || (actionLabel ? 6000 : 2800));
  }
  var sheetOnClose = null;
  function openSheet(html, onClose) {
    $sheet.innerHTML = '<div class="grab"></div>' + html;
    $sheet.hidden = false; $backdrop.hidden = false; sheetOnClose = onClose || null;
    $sheet.scrollTop = 0;
  }
  function closeSheet() {
    if ($sheet.hidden) return false;
    $sheet.hidden = true; $backdrop.hidden = true; $sheet.innerHTML = '';
    var f = sheetOnClose; sheetOnClose = null; if (f) f();
    return true;
  }
  $backdrop.addEventListener('click', closeSheet);

  function busy(msg) { UI.busy = msg; render(); }
  function idle() { UI.busy = null; render(); }

  // ---------- navegación entre vistas ----------
  function go(view, routeId) {
    UI.view = view; if (routeId !== undefined) UI.routeId = routeId;
    UI.query = '';
    render(); window.scrollTo(0, 0);
  }
  window.__onBack = function () {
    if (closeViewer()) return true;
    if (closeSheet()) return true;
    if (mainSuggest && mainSuggest.isOpen()) { mainSuggest.clear(); return true; }
    if (UI.view === 'settings' || UI.view === 'route' || UI.view === 'summary') { go('routes'); return true; }
    if (UI.view === 'drive') { go('route'); return true; }
    return false;
  };

  // ---------- render ----------
  function render() {
    var v = UI.view, html = '';
    if (v === 'routes') html = viewRoutes();
    else if (v === 'route') html = viewRoute();
    else if (v === 'drive') html = viewDrive();
    else if (v === 'summary') html = viewSummary();
    else if (v === 'settings') html = viewSettings();
    $app.innerHTML = html;
    var bb = $app.querySelector('.bottombar'), ct = $app.querySelector('.content');
    if (bb && ct) ct.style.paddingBottom = (bb.offsetHeight + 24) + 'px';
    if (v === 'route' && UI.tab === 'map') drawMap();
    mainSuggest = null;
    if (v === 'route') {
      var inp = document.getElementById('q');
      if (inp) {
        mainSuggest = attachSuggest(inp, document.getElementById('sugg'), pickMain, { here: true });
        if (UI.focusSearch) { inp.focus(); UI.focusSearch = false; }
      }
    }
  }

  function viewRoutes() {
    var list = S.routes.slice().sort(function (a, b) { return a.date < b.date ? 1 : a.date > b.date ? -1 : (b.created || 0) - (a.created || 0); });
    var h = '<div class="topbar"><h1>MiRuta</h1><button class="iconbtn" data-act="settings" aria-label="Ajustes">⚙️</button></div><div class="content">';
    if (!list.length) {
      h += '<div class="empty"><b>Aún no tienes rutas</b>Crea la ruta de hoy, mete las direcciones y pulsa Optimizar.</div>';
    }
    list.forEach(function (r) {
      var dp = dateParts(r.date), tot = r.stops.length;
      var done = r.stops.filter(function (s) { return s.status !== 'pend'; }).length;
      var state = r.status === 'drive' ? 'En reparto' : r.status === 'done' ? 'Terminada' : r.optimized ? 'Optimizada' : 'Planificando';
      h += '<button class="card routecard" data-act="open" data-id="' + r.id + '">' +
        '<div class="date"><span class="small muted">' + dp.w + '</span><b>' + dp.d + '</b><span class="small muted">' + dp.m + '</span></div>' +
        '<div class="grow" style="text-align:left"><div class="ellipsis" style="font-weight:600">' + esc(r.name) + '</div>' +
        '<div class="small muted">' + tot + ' parada' + (tot === 1 ? '' : 's') + ' · ' + state + (r.stats && r.stats.total ? ' · ' + dur(r.stats.total) : '') + '</div>' +
        (r.status !== 'plan' && tot ? '<div class="progress"><i style="width:' + Math.round(done / tot * 100) + '%"></i></div>' : '') +
        '</div></button>';
    });
    h += '</div><button class="btn primary big fab" data-act="newRoute">＋ Nueva ruta</button>';
    return h;
  }

  function stopChips(s) {
    var c = [];
    if (s.lat == null) c.push('<span class="chip warn">Sin ubicar: toca para corregir</span>');
    else if (s.approx) c.push('<span class="chip">📍 portal aprox.</span>');
    if (s.type === 'recogida') c.push('<span class="chip pick">Recogida</span>');
    if (s.makeNext) c.push('<span class="chip acc">Siguiente</span>');
    if (s.order === 'first') c.push('<span class="chip acc">Primera</span>');
    if (s.order === 'last') c.push('<span class="chip acc">Última</span>');
    if (s.windows && s.windows.length) c.push('<span class="chip">🕑 ' + esc(windowsText(s.windows)) + '</span>');
    if (s.pkgs > 1) c.push('<span class="chip">📦 ' + s.pkgs + '</span>');
    if (s.place) c.push('<span class="chip">🚐 ' + esc(s.place) + '</span>');
    if (s.access) c.push('<span class="chip">🔑 ' + esc(s.access) + '</span>');
    if (s.note) c.push('<span class="chip">📝 ' + esc(s.note) + '</span>');
    if (s.phone) c.push('<span class="chip">📞 ' + esc(s.phone) + '</span>');
    return c.length ? '<div class="chips">' + c.join('') + '</div>' : '';
  }

  function badgeFor(s, i) {
    var cls = s.lat == null ? 'warn' : s.status === 'ok' ? 'done' : s.status === 'fail' ? 'fail' : s.status === 'pick' ? 'done' : s.type === 'recogida' ? 'pick' : '';
    var txt = s.status === 'ok' || s.status === 'pick' ? '✓' : s.status === 'fail' ? '✕' : (s.n || (i + 1));
    return '<span class="badge ' + cls + '">' + txt + '</span>';
  }

  function viewRoute() {
    var r = route(); if (!r) { UI.view = 'routes'; return viewRoutes(); }
    var h = '<div class="topbar"><button class="iconbtn" data-act="back" aria-label="Volver">←</button>' +
      '<div class="grow"><h1 data-act="rename">' + esc(r.name) + '</h1><div class="sub">' + esc(dateLabel(r.date)) + '</div></div>' +
      '<button class="iconbtn" data-act="routeMenu" aria-label="Más opciones">⋮</button></div><div class="content">';

    // salida / llegada
    var endTxt = r.endMode === 'start' ? 'Vuelta a la salida' : r.endMode === 'custom' && r.end ? 'Fin: ' + shortAddr(r.end.label) : 'Termina en la última parada';
    h += '<button class="card row" data-act="editEnds" style="text-align:left"><span class="badge" style="background:#222;color:#fff">⌂</span><div class="grow">' +
      '<div class="ellipsis" style="font-weight:600">' + (r.start ? esc(shortAddr(r.start.label)) : 'Mi ubicación al optimizar') + '</div>' +
      '<div class="small muted">Salida ' + esc(r.startTime) + ' · ' + esc(endTxt) + '</div></div><span class="muted">✎</span></button>';

    // añadir
    h += '<div class="addbar"><input id="q" type="search" enterkeyhint="search" placeholder="Dirección o nombre del cliente…" value="' + esc(UI.query) + '" autocomplete="off">' +
      '<button class="iconbtn" data-act="mic" aria-label="Dictar">🎤</button>' +
      '<button class="iconbtn" data-act="scan" aria-label="Escanear">📷</button></div>';
    h += '<div id="sugg"></div>';
    h += '<label class="switch photo-switch"><span>📷 Hacer foto del paquete al añadir cada parada</span><input type="checkbox" id="photo-on-add" ' + (S.settings.photoOnAdd ? 'checked' : '') + '></label>';

    // pestañas
    var pend = r.stops.filter(function (s) { return s.status === 'pend'; });
    h += '<div class="tabs"><button class="' + (UI.tab === 'list' ? 'on' : '') + '" data-act="tab" data-t="list">Paradas (' + r.stops.length + ')</button>' +
      '<button class="' + (UI.tab === 'map' ? 'on' : '') + '" data-act="tab" data-t="map">Mapa</button></div>';

    if (UI.tab === 'map') {
      h += '<div id="map"></div>';
    } else if (!r.stops.length) {
      h += '<div class="empty"><b>Ruta vacía</b>Escribe una dirección arriba, díctala con 🎤, escanea una etiqueta con 📷 o importa una lista desde ⋮.</div>';
    } else {
      h += '<div class="card" style="padding:0">';
      r.stops.forEach(function (s, i) {
        var eta = r.optimized && s.status === 'pend' && s.eta != null ? '<div class="eta' + (s.late ? ' late' : '') + '">' + hhmm(s.eta) + '</div>' : '';
        h += '<button class="stop" style="width:100%;text-align:left" data-act="editStop" data-id="' + s.id + '">' + badgeFor(s, i) +
          '<div class="grow"><div style="font-weight:600" class="ellipsis">' + esc(shortAddr(s.label)) + '</div><div class="small muted ellipsis">' + esc(restAddr(s.label)) + '</div>' + stopChips(s) + '</div>' + thumbs(s) + eta + '</button>';
      });
      h += '</div>';
    }
    h += '</div>';

    // barra inferior
    var unresolved = r.stops.filter(function (s) { return s.lat == null; }).length;
    h += '<div class="bottombar">';
    if (UI.busy) h += '<div class="row"><span class="spinner"></span><span>' + esc(UI.busy) + '</span></div>';
    if (r.optimized && r.stats) {
      h += '<div class="summary"><div><b>' + pend.length + '</b><span>paradas</span></div><div><b>' + dur(r.stats.total) + '</b><span>duración</span></div><div><b>' + hhmm(r.stats.endAt) + '</b><span>fin aprox.</span></div></div>';
      if (r.stats.late) h += '<div class="small" style="color:var(--bad)">⚠ Algunas paradas no llegan a su horario (en rojo).</div>';
    }
    if (unresolved) h += '<div class="small" style="color:var(--warn)">⚠ ' + unresolved + ' sin ubicar: no entran en la ruta hasta corregirlas.</div>';
    if (r.status === 'drive') {
      h += '<div class="grid2"><button class="btn" data-act="optimize" ' + (pend.length ? '' : 'disabled') + '>Reoptimizar</button><button class="btn primary" data-act="drive">Volver al reparto</button></div>';
    } else if (r.optimized) {
      h += '<div class="grid2"><button class="btn" data-act="optimize">Reoptimizar</button><button class="btn primary big" data-act="start" ' + (pend.length ? '' : 'disabled') + '>Empezar ▶</button></div>';
    } else {
      h += '<button class="btn primary big block" data-act="optimize" ' + (r.stops.length ? '' : 'disabled') + '>Optimizar ruta</button>';
    }
    h += '</div>';
    return h;
  }

  function dateLabel(iso) {
    if (iso === todayISO()) return 'Hoy';
    if (iso === todayISO(1)) return 'Mañana';
    var p = dateParts(iso); return p.w + ' ' + p.d + ' ' + p.m;
  }

  function nextStop(r) { return r.stops.find(function (s) { return s.status === 'pend' && s.lat != null; }); }

  function viewDrive() {
    var r = route(); if (!r) { UI.view = 'routes'; return viewRoutes(); }
    recomputeEtas(r);
    var total = r.stops.length, done = r.stops.filter(function (s) { return s.status !== 'pend'; }).length;
    var nx = nextStop(r);
    var h = '<div class="topbar"><button class="iconbtn" data-act="back" aria-label="Volver">←</button>' +
      '<div class="grow"><h1>' + done + ' / ' + total + '</h1><div class="sub">' + esc(r.name) + '</div></div>' +
      '<button class="iconbtn" data-act="driveMenu" aria-label="Más opciones">⋮</button></div><div class="content">';
    h += '<div class="progress" style="margin-top:0"><i style="width:' + (total ? Math.round(done / total * 100) : 0) + '%"></i></div>';
    if (!nx) {
      h += '<div class="card empty"><b>¡Ruta completada!</b>No quedan paradas pendientes.<div style="margin-top:14px"><button class="btn primary block" data-act="finish">Ver resumen del día</button></div></div>';
    } else {
      h += '<div class="card next"><div class="row"><span class="badge ' + (nx.type === 'recogida' ? 'pick' : '') + '">' + (nx.n || '') + '</span>' +
        '<div class="grow small muted">' + (nx.type === 'recogida' ? 'Recogida' : 'Entrega') + (nx.pkgs > 1 ? ' · ' + nx.pkgs + ' paquetes' : '') + (nx.place ? ' · 🚐 ' + esc(nx.place) : '') + '</div>' +
        '<div class="eta' + (nx.late ? ' late' : '') + '">' + hhmm(nx.eta) + '</div></div>' +
        '<div class="addr" style="margin-top:8px">' + esc(shortAddr(nx.label)) + '</div><div class="muted">' + esc(restAddr(nx.label)) + '</div>' +
        bigPhotos(nx) +
        (nx.windows && nx.windows.length ? '<div class="note">🕑 Horario: ' + esc(windowsText(nx.windows)) + '</div>' : '') +
        (nx.access ? '<div class="note">🔑 ' + esc(nx.access) + '</div>' : '') +
        (nx.note ? '<div class="note">📝 ' + esc(nx.note) + '</div>' : '') +
        '<div style="margin-top:12px;display:flex;flex-direction:column;gap:8px">' +
        '<button class="btn primary big block" data-act="nav" data-id="' + nx.id + '">Navegar ➜</button>' +
        (nx.type === 'recogida'
          ? '<div class="grid2"><button class="btn pick big" data-act="mark" data-s="pick" data-id="' + nx.id + '">Recogida ✓</button><button class="btn bad big" data-act="fail" data-id="' + nx.id + '">Fallida ✕</button></div>'
          : '<div class="grid2"><button class="btn ok big" data-act="mark" data-s="ok" data-id="' + nx.id + '">Entregada ✓</button><button class="btn bad big" data-act="fail" data-id="' + nx.id + '">Fallida ✕</button></div>') +
        '<div class="btnrow">' + (nx.phone ? '<button class="btn" data-act="dial" data-id="' + nx.id + '">📞</button>' : '') +
        '<button class="btn" data-act="photo" data-id="' + nx.id + '">📷 Foto</button>' +
        '<button class="btn" data-act="skip" data-id="' + nx.id + '">Saltar</button><button class="btn" data-act="editStop" data-id="' + nx.id + '">Editar</button></div>' +
        '</div></div>';
    }
    var pend = r.stops.filter(function (s) { return s.status === 'pend' && s !== nx; });
    if (pend.length) {
      h += '<div class="lbl" style="margin-top:6px">Después (' + pend.length + ')</div><div class="card" style="padding:0">';
      pend.forEach(function (s, i) {
        h += '<div class="stop">' + badgeFor(s, i) + '<div class="grow"><div style="font-weight:600" class="ellipsis">' + esc(shortAddr(s.label)) + '</div>' + stopChips(s) + '</div>' + thumbs(s) +
          '<div style="display:flex;flex-direction:column;align-items:flex-end;gap:4px">' + (s.lat != null ? '<div class="eta' + (s.late ? ' late' : '') + '">' + hhmm(s.eta) + '</div>' : '') +
          (s.lat != null ? '<button class="chip acc" data-act="makeNext" data-id="' + s.id + '">Hacer siguiente</button>' : '<button class="chip warn" data-act="editStop" data-id="' + s.id + '">Corregir</button>') + '</div></div>';
      });
      h += '</div>';
    }
    var doneList = r.stops.filter(function (s) { return s.status !== 'pend'; });
    if (doneList.length) {
      h += '<div class="lbl" style="margin-top:6px">Hechas (' + doneList.length + ')</div><div class="card" style="padding:0">';
      doneList.slice().reverse().forEach(function (s, i) {
        var what = s.status === 'ok' ? 'Entregada' : s.status === 'pick' ? 'Recogida' : 'Fallida' + (s.reason ? ': ' + s.reason : '');
        h += '<div class="stop">' + badgeFor(s, i) + '<div class="grow"><div class="ellipsis">' + esc(shortAddr(s.label)) + '</div><div class="small muted">' + esc(what) + ' · ' + hhmm(s.doneAt) + '</div></div>' +
          '<button class="chip" data-act="unmark" data-id="' + s.id + '">Deshacer</button></div>';
      });
      h += '</div>';
    }
    h += '</div><div class="bottombar"><div class="grid2"><button class="btn" data-act="addDuring">＋ Añadir parada</button><button class="btn" data-act="finish">Terminar ruta</button></div></div>';
    return h;
  }

  function counts(r) {
    var c = { ent: 0, rec: 0, inc: 0, pend: 0 };
    r.stops.forEach(function (s) {
      if (s.status === 'ok') { if (s.type === 'recogida') c.rec++; else c.ent++; }
      else if (s.status === 'pick') c.rec++;
      else if (s.status === 'fail') c.inc++;
      else c.pend++;
    });
    c.total = c.ent + c.rec - c.inc;
    return c;
  }

  function viewSummary() {
    var r = route(); if (!r) { UI.view = 'routes'; return viewRoutes(); }
    var c = counts(r);
    var mins = r.startedAt && r.finishedAt ? Math.round((r.finishedAt - r.startedAt) / 60000) : null;
    var h = '<div class="topbar"><button class="iconbtn" data-act="back" aria-label="Volver">←</button><div class="grow"><h1>Resumen</h1><div class="sub">' + esc(r.name) + ' · ' + esc(dateLabel(r.date)) + '</div></div></div><div class="content">';
    h += '<div class="card"><div class="summary"><div><b>' + c.ent + '</b><span>entregas</span></div><div><b>' + c.rec + '</b><span>recogidas</span></div><div><b>' + c.inc + '</b><span>incidencias</span></div></div>' +
      '<div style="margin-top:12px;text-align:center"><div class="small muted">(entregas + recogidas) − incidencias</div><div style="font-size:34px;font-weight:800">' + c.total + '</div></div>' +
      (c.pend ? '<div class="small muted" style="text-align:center">' + c.pend + ' sin hacer</div>' : '') +
      (mins != null ? '<div class="small muted" style="text-align:center">Tiempo en ruta: ' + dur(mins) + '</div>' : '') + '</div>';
    var fails = r.stops.filter(function (s) { return s.status === 'fail'; });
    if (fails.length) {
      h += '<div class="lbl">Incidencias</div><div class="card" style="padding:0">';
      fails.forEach(function (s, i) { h += '<div class="stop">' + badgeFor(s, i) + '<div class="grow"><div class="ellipsis">' + esc(shortAddr(s.label)) + '</div><div class="small muted">' + esc(s.reason || 'Sin motivo') + '</div></div></div>'; });
      h += '</div>';
    }
    h += '<button class="btn block" data-act="shareSummary">Compartir resumen</button>';
    if (fails.length || c.pend) h += '<button class="btn primary block" data-act="carryOver">Pasar fallidas y pendientes a mañana</button>';
    h += '</div>';
    return h;
  }

  function viewSettings() {
    var st = S.settings;
    var h = '<div class="topbar"><button class="iconbtn" data-act="back" aria-label="Volver">←</button><h1>Ajustes</h1></div><div class="content">';
    h += '<div class="card"><div class="lbl">Navegación</div><div class="seg" style="margin-top:8px">' +
      '<button class="' + (st.nav === 'google' ? 'on' : '') + '" data-act="setNav" data-v="google">Google Maps</button>' +
      '<button class="' + (st.nav === 'waze' ? 'on' : '') + '" data-act="setNav" data-v="waze">Waze</button>' +
      (Native.isApp ? '' : '<button class="' + (st.nav === 'apple' ? 'on' : '') + '" data-act="setNav" data-v="apple">Apple Maps</button>') + '</div>' +
      '<label class="switch"><span>Abrir la navegación a la siguiente parada al marcar una</span><input type="checkbox" id="set-autonav" ' + (st.autoNav ? 'checked' : '') + '></label></div>';
    h += '<div class="card"><div class="field"><label for="set-service">Minutos por parada (por defecto)</label><input id="set-service" type="number" inputmode="decimal" min="0" step="0.5" value="' + st.service + '"></div>' +
      '<div class="field"><label for="set-start">Hora de salida habitual</label><input id="set-start" type="time" value="' + esc(st.startTime) + '"></div>' +
      '<div class="field"><label for="set-commerce">Horario de comercio por defecto</label><input id="set-commerce" value="' + esc(st.commerce) + '" placeholder="10:00-14:00, 17:00-20:00"></div>' +
      '<label class="switch"><span>Calcular tiempos por carretera cuando haya internet (más exacto)</span><input type="checkbox" id="set-roads" ' + (st.useRoads ? 'checked' : '') + '></label>' +
      '<div class="field"><label for="set-speed">Velocidad media sin internet (km/h)</label><input id="set-speed" type="number" inputmode="numeric" min="5" max="90" value="' + st.speed + '"></div></div>';
    h += '<div class="card"><div class="field"><label>Zona donde buscar direcciones</label><div class="row"><div class="grow ellipsis">' + esc(st.zone.label) + '</div><button class="btn" data-act="zoneHere">📍 Usar mi ubicación</button></div></div>' +
      '<div class="field" style="margin-bottom:0"><label>Salida habitual (casa o almacén)</label><div class="row"><div class="grow ellipsis">' + (st.home ? esc(shortAddr(st.home.label)) : '<span class="muted">Sin fijar: se usa tu ubicación</span>') + '</div>' +
      (st.home ? '<button class="btn" data-act="clearHome">Quitar</button>' : '') + '</div><div class="small muted">Se fija desde la tarjeta de salida de cualquier ruta.</div></div></div>';
    h += '<div class="card"><div class="lbl">Copia de seguridad</div><div class="grid2" style="margin-top:8px"><button class="btn" data-act="exportData">Exportar</button><button class="btn" data-act="importData">Importar</button></div>' +
      '<div class="small muted" style="margin-top:8px">' + S.routes.length + ' rutas guardadas en este móvil.</div></div>';
    h += '<button class="btn primary block" data-act="saveSettings">Guardar ajustes</button>';
    h += '<div class="small muted" style="text-align:center">MiRuta · uso personal</div></div>';
    return h;
  }

  // ---------- mapa ----------
  var map = null;
  function drawMap() {
    var r = route(), el = document.getElementById('map');
    if (!el || !window.L) return;
    if (map) { map.remove(); map = null; }
    map = L.map(el, { zoomControl: true });
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap' }).addTo(map);
    var pts = [], line = [];
    if (r.start) { pts.push([r.start.lat, r.start.lng]); line.push([r.start.lat, r.start.lng]);
      L.marker([r.start.lat, r.start.lng], { icon: L.divIcon({ className: '', html: '<div class="pin start">⌂</div>', iconSize: [28, 28], iconAnchor: [14, 14] }) }).addTo(map); }
    r.stops.forEach(function (s, i) {
      if (s.lat == null) return;
      var cls = s.status === 'ok' || s.status === 'pick' ? 'done' : s.status === 'fail' ? 'fail' : s.type === 'recogida' ? 'pick' : '';
      var m = L.marker([s.lat, s.lng], { icon: L.divIcon({ className: '', html: '<div class="pin ' + cls + '">' + (s.n || i + 1) + '</div>', iconSize: [28, 28], iconAnchor: [14, 14] }) }).addTo(map);
      m.on('click', function () { editStop(s.id); });
      pts.push([s.lat, s.lng]); line.push([s.lat, s.lng]);
    });
    if (r.optimized && line.length > 1) L.polyline(line, { color: getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || '#e8590c', weight: 3, opacity: .8 }).addTo(map);
    if (pts.length) map.fitBounds(pts, { padding: [30, 30], maxZoom: 16 });
    else map.setView([S.settings.zone.lat, S.settings.zone.lng], 12);
  }

  // ---------- búsqueda de direcciones ----------
  function bias() {
    var r = route();
    if (r && r.start) return { lat: r.start.lat, lng: r.start.lng };
    return { lat: S.settings.zone.lat, lng: S.settings.zone.lng };
  }
  // ---------- sugerencias mientras se escribe ----------
  var mainSuggest = null;

  function norm(x) {
    return String(x || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
      .replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
  }

  // direcciones ya usadas en cualquier ruta (las más repetidas primero)
  function historyMatches(q) {
    var toks = norm(q).split(' ').filter(Boolean);
    if (!toks.length) return [];
    var map = {}, cur = route(), inRoute = {};
    if (cur) cur.stops.forEach(function (s) { if (s.lat != null) inRoute[addrKey(s)] = true; });
    S.routes.forEach(function (r) {
      r.stops.forEach(function (s) {
        if (s.lat == null) return;
        var k = addrKey(s), e = map[k], t = r.created || 0;
        if (!e) e = map[k] = { label: s.label, lat: s.lat, lng: s.lng, src: 'hist', count: 0, last: -1, inRoute: !!inRoute[k], extra: {} };
        e.count++;
        if (t >= e.last) {
          e.last = t;
          e.extra = { access: s.access || '', phone: s.phone || '', note: s.note || '', type: s.type || 'entrega', approx: !!s.approx,
            windows: (s.windows || []).map(function (w) { return [w[0], w[1]]; }) };
        }
      });
    });
    return Object.keys(map).map(function (k) { return map[k]; }).filter(function (e) {
      var hay = norm(e.label + ' ' + e.extra.note + ' ' + e.extra.phone);
      return toks.every(function (t) { return hay.indexOf(t) >= 0; });
    }).sort(function (a, b) { return (b.count - a.count) || (b.last - a.last); }).slice(0, 4);
  }

  function mergeSuggestions(base, more) {
    var out = base.slice();
    (more || []).forEach(function (x) {
      if (x.lat == null || isNaN(x.lat)) return;
      var n = norm(x.label);
      var dup = out.some(function (y) {
        return norm(y.label) === n || (Math.abs(y.lat - x.lat) < 0.00006 && Math.abs(y.lng - x.lng) < 0.00006);
      });
      if (!dup) out.push(x);
    });
    return out;
  }

  // Convierte un campo de texto en buscador con sugerencias.
  function attachSuggest(input, box, onPick, opts) {
    opts = opts || {};
    var seq = 0, timer = null, items = [], loading = 0, open = false;

    function draw(q) {
      if (!q) { box.innerHTML = ''; open = false; return; }
      var h = '<div class="results sugg">';
      items.forEach(function (x, i) {
        var sub = x.src === 'hist'
          ? (x.extra.note ? esc(x.extra.note) + ' · ' : '') + (x.inRoute ? 'ya está en esta ruta' : 'usada ' + x.count + (x.count === 1 ? ' vez' : ' veces'))
          : esc(restAddr(x.label));
        if (x.approx) sub = 'nº ' + esc(x.num) + ' sin ubicar exacto: se navega por la dirección · ' + sub;
        h += '<button type="button" data-si="' + i + '"><span class="sic">' + (x.src === 'hist' ? '🕘' : '📍') + '</span>' +
          '<span class="grow"><span class="st">' + esc(shortAddr(x.label)) + '</span><span class="small muted ss">' + sub + '</span></span></button>';
      });
      if (loading) h += '<div class="sugg-msg"><span class="spinner"></span> Buscando…</div>';
      else if (!items.length && q.length >= 3) h += '<div class="sugg-msg muted">No encuentro esa dirección. Añade el número, el pueblo o el código postal.</div>';
      if (opts.here) h += '<button type="button" data-here="1" class="muted"><span class="sic">🎯</span><span class="grow">Añadir mi ubicación actual</span></button>';
      h += '</div>';
      box.innerHTML = h; open = true;
    }

    function fetchRemote(q, my, full) {
      var hist = historyMatches(q), num = houseNumber(q);
      loading = 3; draw(q);
      function add(list, src) {
        if (my !== seq) return;
        var fresh = (list || []).map(function (x) { return withNumber({ label: x.label, lat: +x.lat, lng: +x.lng, src: src, portal: x.portal }, num); });
        var base = (items.length ? items : hist);
        items = mergeSuggestions(base, fresh)
          .sort(function (a, b) { return (a.src === 'hist' ? 0 : a.approx ? 2 : 1) - (b.src === 'hist' ? 0 : b.approx ? 2 : 1); })
          .slice(0, 8);
      }
      function done() { if (my !== seq) return; loading--; draw(q); }
      Native.geocode(q, bias(), { quick: !full }).then(function (r) { add(r, 'geo'); }, function () {}).then(done);
      Native.suggest(q, bias()).then(function (r) { add(r, 'osm'); }, function () {}).then(done);
      Native.cartociudad(q, bias()).then(function (r) { add(r, 'ign'); }, function () {}).then(done);
    }

    function update(immediate) {
      var q = input.value.trim(), my = ++seq;
      clearTimeout(timer);
      items = historyMatches(q); loading = 0;
      if (q.length < 3) { draw(q); return; }
      draw(q);
      if (immediate) fetchRemote(q, my, true);
      else timer = setTimeout(function () { fetchRemote(q, my); }, 300);
    }

    input.setAttribute('autocomplete', 'off');
    input.addEventListener('input', function () { update(false); });
    input.addEventListener('keydown', function (e) {
      if (e.key !== 'Enter') return;
      e.preventDefault();
      if (items.length === 1 && !loading) { var only = items[0]; clear(); onPick(only); return; }
      update(true);
    });
    box.addEventListener('click', function (e) {
      var b = e.target.closest('[data-si],[data-here]'); if (!b) return;
      e.preventDefault(); e.stopPropagation();
      if (b.dataset.here) { clear(); A.pickHere(); return; }
      var x = items[+b.dataset.si]; clear(); onPick(x);
    });
    function clear() { seq++; clearTimeout(timer); items = []; loading = 0; box.innerHTML = ''; open = false; }
    if (input.value.trim().length >= 3) update(false);
    return {
      clear: clear,
      isOpen: function () { return open; },
      setQuery: function (q) { input.value = q; UI.query = input.id === 'q' ? q : UI.query; update(true); }
    };
  }

  // número de portal escrito por el usuario (no el código postal)
  function houseNumber(q) {
    var m = String(q || '').replace(/\b\d{5}\b/g, ' ').match(/(?:^|[\s,ºª°nN.])(\d{1,4}\s?[a-zA-Z]?)(?=[\s,]|$)/);
    return m ? m[1].replace(/\s+/g, '').toUpperCase() : null;
  }
  // si la sugerencia no trae el número, se lo ponemos y la marcamos como aproximada
  function withNumber(x, num) {
    if (!num) return x;
    var parts = String(x.label).split(','), first = parts[0].trim();
    var has = new RegExp('(^|\\s)' + num.replace(/[^0-9A-Z]/g, '') + '(\\s|$)', 'i').test(first);
    if (x.portal != null && String(x.portal) === num.replace(/\D/g, '') && has) return x;
    if (has && x.portal == null) return x;
    first = first.replace(/\s+\d{1,4}\s?[a-zA-Z]?$/, '');
    parts[0] = first + ' ' + num;
    return Object.assign({}, x, { label: parts.join(','), approx: true, num: num });
  }

  function stopFromSuggestion(x) {
    var extra = x.src === 'hist' ? JSON.parse(JSON.stringify(x.extra)) : {};
    if (x.approx) extra.approx = true;
    return newStop(x.label, x.lat, x.lng, extra);
  }

  // ---------- fotos de los paquetes (se guardan solo durante el día) ----------
  function photosOf(s) {
    var t = todayISO();
    return (s.photos || []).filter(function (p) { return p && p.url && p.date === t; });
  }
  function thumbs(s) {
    var ps = photosOf(s); if (!ps.length) return '';
    return '<span class="thumbs">' + ps.slice(0, 2).map(function (p, i) {
      return '<img class="thumb" data-act="viewPhoto" data-id="' + s.id + '" data-i="' + i + '" data-purl="' + esc(p.url) + '" src="' + esc(Native.photoSrc(p.url)) + '" alt="Foto del paquete">';
    }).join('') + (ps.length > 2 ? '<span class="thumb more">+' + (ps.length - 2) + '</span>' : '') + '</span>';
  }
  function bigPhotos(s) {
    var ps = photosOf(s); if (!ps.length) return '';
    return '<div class="pkgphotos">' + ps.map(function (p, i) {
      return '<img data-act="viewPhoto" data-id="' + s.id + '" data-i="' + i + '" data-purl="' + esc(p.url) + '" src="' + esc(Native.photoSrc(p.url)) + '" alt="Foto del paquete">';
    }).join('') + '</div>';
  }
  function findStop(id) {
    for (var i = 0; i < S.routes.length; i++) {
      var s = S.routes[i].stops.find(function (x) { return x.id === id; });
      if (s) return s;
    }
    return null;
  }
  async function takePhoto(s) {
    try {
      var p = await Native.photo(s.id);
      s.photos = photosOf(s).concat([{ url: p.url, date: p.date || todayISO() }]);
      save(); render();
      toast('📷 Foto guardada hasta mañana');
      return true;
    } catch (e) {
      if (e.message !== 'cancelled') toast('No se pudo hacer la foto: ' + e.message);
      return false;
    }
  }
  function closeViewer() {
    var v = document.getElementById('viewer'); if (!v) return false;
    v.remove(); return true;
  }
  function viewPhoto(id, i) {
    var s = findStop(id); if (!s) return;
    var ps = photosOf(s); if (!ps.length) return;
    i = Math.min(Math.max(0, i || 0), ps.length - 1);
    closeViewer();
    var v = document.createElement('div'); v.id = 'viewer';
    v.innerHTML = '<div class="vtop"><div class="grow"><b>' + esc(shortAddr(s.label)) + '</b><div class="small">' + (i + 1) + ' de ' + ps.length +
      (s.place ? ' · 🚐 ' + esc(s.place) : '') + (s.pkgs > 1 ? ' · ' + s.pkgs + ' paquetes' : '') + '</div></div><button class="iconbtn" id="v-close" aria-label="Cerrar">✕</button></div>' +
      '<div class="vimg"><img data-purl="' + esc(ps[i].url) + '" src="' + esc(Native.photoSrc(ps[i].url)) + '" alt="Foto del paquete"></div>' +
      '<div class="vbar">' + (ps.length > 1 ? '<button class="btn" id="v-prev">‹</button>' : '') +
      '<button class="btn" id="v-add">📷 Otra foto</button><button class="btn bad" id="v-del">Borrar</button>' +
      (ps.length > 1 ? '<button class="btn" id="v-next">›</button>' : '') + '</div>';
    document.body.appendChild(v);
    document.getElementById('v-close').onclick = closeViewer;
    v.querySelector('.vimg').onclick = closeViewer;
    var pv = document.getElementById('v-prev'), nx = document.getElementById('v-next');
    if (pv) pv.onclick = function () { viewPhoto(id, (i - 1 + ps.length) % ps.length); };
    if (nx) nx.onclick = function () { viewPhoto(id, (i + 1) % ps.length); };
    document.getElementById('v-add').onclick = function () { closeViewer(); takePhoto(s); };
    document.getElementById('v-del').onclick = function () {
      var gone = ps[i];
      s.photos = photosOf(s).filter(function (p, k) { return k !== i; });
      var still = S.routes.some(function (r) { return r.stops.some(function (x) { return (x.photos || []).some(function (p) { return p.url === gone.url; }); }); });
      if (!still) Native.deletePhoto(gone.url);
      save(); closeViewer(); render();
      if ($sheet.hidden === false && document.getElementById('st-photos')) drawEditorPhotos(s);
      toast('Foto borrada');
    };
  }
  var drawEditorPhotos = function () {};

  function pickMain(x) {
    var r = route();
    var s = stopFromSuggestion(x);
    addStop(r, s);
    UI.query = '';
    if (r.status === 'drive') { UI.view = 'drive'; render(); }
    else {
      UI.focusSearch = !S.settings.photoOnAdd; render();
      toast('Añadida: ' + shortAddr(x.label) + (x.inRoute ? ' (ya estaba en la ruta)' : ''));
    }
    if (S.settings.photoOnAdd) takePhoto(s).then(function () { if (UI.view === 'route') { var q = document.getElementById('q'); if (q) q.focus(); } });
  }

  function dedupe(list) {
    var seen = {}; return (list || []).filter(function (x) { var k = x.lat.toFixed(5) + x.lng.toFixed(5); if (seen[k]) return false; seen[k] = 1; return true; });
  }

  function newStop(label, lat, lng, extra) {
    var s = Object.assign({ id: uid(), label: label, lat: lat, lng: lng, note: '', access: '', phone: '', type: 'entrega', pkgs: 1, order: 'auto',
      makeNext: false, windows: [], service: null, place: '', status: 'pend', reason: '', doneAt: null, eta: null, late: false, n: null }, extra || {});
    var d = S.settings.addr[addrKey(s)];
    if (d) { if (d.access && !s.access) s.access = d.access; if (d.windows && !s.windows.length) s.windows = d.windows; if (d.type) s.type = d.type; if (d.note && !s.note) s.note = d.note; }
    return s;
  }

  function addStop(r, s) {
    if (r.status === 'drive') insertBest(r, s);
    else { r.stops.push(s); r.optimized = false; }
    save();
  }

  // ---------- optimización ----------
  async function roadMatrix(points) {
    if (!S.settings.useRoads || points.length > 100 || !navigator.onLine) return null;
    var coords = points.map(function (p) { return p.lng.toFixed(6) + ',' + p.lat.toFixed(6); }).join(';');
    try {
      var ctrl = new AbortController(); var t = setTimeout(function () { ctrl.abort(); }, 9000);
      var res = await fetch('https://router.project-osrm.org/table/v1/driving/' + coords + '?annotations=duration,distance', { signal: ctrl.signal });
      clearTimeout(t);
      var j = await res.json();
      if (j.code !== 'Ok') return null;
      var dm = j.durations.map(function (row) { return row.map(function (v) { return v == null ? 999 : v / 60; }); });
      return { time: dm, km: j.distances ? j.distances.map(function (row) { return row.map(function (v) { return (v || 0) / 1000; }); }) : null, roads: true };
    } catch (e) { return null; }
  }
  function straight(points) {
    var t = Optimizer.straightMatrix(points, S.settings.speed);
    var km = points.map(function (a) { return points.map(function (b) { return Optimizer.haversineKm(a, b) * 1.4; }); });
    return { time: t, km: km, roads: false };
  }

  async function currentPosition() {
    try { return await Native.location(); } catch (e) { return null; }
  }

  async function optimizeRoute(opts) {
    opts = opts || {};
    var r = route(); if (!r) return;
    var pend = r.stops.filter(function (s) { return s.status === 'pend' && s.lat != null; });
    if (!pend.length) { toast('No hay paradas pendientes con dirección'); return; }
    busy('Optimizando ' + pend.length + ' paradas…');
    var startPt = null, startTime = toMin(r.startTime) || 480;
    var live = r.status === 'drive';
    if (live) {
      var pos = await currentPosition();
      var lastDone = r.stops.filter(function (s) { return s.status !== 'pend' && s.lat != null; }).sort(function (a, b) { return (a.doneAt || 0) - (b.doneAt || 0); }).pop();
      startPt = pos ? { lat: pos.lat, lng: pos.lng, label: 'Aquí' } : lastDone ? { lat: lastDone.lat, lng: lastDone.lng } : r.start;
      startTime = nowMin();
    } else {
      startPt = r.start;
      if (!startPt) {
        var p2 = await currentPosition();
        if (p2) startPt = { lat: p2.lat, lng: p2.lng, label: 'Mi ubicación' };
      }
      if (r.date === todayISO() && nowMin() > startTime) startTime = Math.ceil(nowMin());
    }
    var points = [], startIdx = null, endIdx = null;
    if (startPt) { startIdx = 0; points.push(startPt); }
    pend.forEach(function (s) { points.push({ lat: s.lat, lng: s.lng }); });
    if (r.endMode === 'start' && startPt && !live) { endIdx = 0; }
    else if (r.endMode === 'start' && live && r.start) { endIdx = points.length; points.push(r.start); }
    else if (r.endMode === 'custom' && r.end) { endIdx = points.length; points.push(r.end); }
    // sin punto de salida: empezamos en la primera parada (índice ficticio)
    var M = await roadMatrix(points) || straight(points);
    var off = startPt ? 1 : 0;
    if (!startPt) { // añadimos un origen "neutro" a distancia 0 de todos
      M.time = [points.map(function () { return 0; })].concat(M.time).map(function (row, i) { return i === 0 ? [0].concat(row) : [0].concat(row); });
      if (M.km) M.km = [points.map(function () { return 0; })].concat(M.km).map(function (row, i) { return [0].concat(row); });
      startIdx = 0; off = 1; if (endIdx !== null) endIdx += 1;
    }
    var stops = pend.map(function (s, i) {
      return { idx: i + off, service: s.service != null ? +s.service : +S.settings.service,
        windows: (s.windows || []).map(function (w) { return [w[0], w[1]]; }),
        rank: s.makeNext ? 0 : s.order === 'first' ? 1 : s.order === 'last' ? 3 : 2 };
    });
    var P = { start: startIdx, end: endIdx, startTime: startTime, stops: stops, matrix: M.time };
    await new Promise(function (res) { setTimeout(res, 30); });
    var out;
    if (opts.keepOrder) out = Optimizer.plan(P, stops.map(function (_, i) { return i; }));
    else out = Optimizer.optimize(P, { timeLimitMs: 3500 });

    var ordered = out.order.map(function (k) { return pend[k]; });
    var km = 0, prevIdx = startIdx;
    out.order.forEach(function (k, j) {
      var s = pend[k], e = out.etas[j];
      s.eta = e.start; s.late = e.late > 0; s.leg = M.time[prevIdx][stops[k].idx]; s.prevId = j === 0 ? '__start' : pend[out.order[j - 1]].id;
      s.makeNext = false;
      if (M.km) km += M.km[prevIdx][stops[k].idx];
      prevIdx = stops[k].idx;
    });
    if (M.km && endIdx !== null) km += M.km[prevIdx][endIdx];
    var done = r.stops.filter(function (s) { return s.status !== 'pend'; });
    var unresolved = r.stops.filter(function (s) { return s.status === 'pend' && s.lat == null; });
    r.stops = done.concat(ordered, unresolved);
    r.optimized = true;
    r.stats = { total: out.total, endAt: out.endAt, late: out.late > 0, km: km, roads: M.roads, at: Date.now() };
    if (r.status !== 'drive') numberStops(r);
    save();
    idle();
    toast((opts.keepOrder ? 'Ruta calculada en tu orden' : 'Ruta optimizada') + (M.km ? ' · ' + km.toFixed(1) + ' km' : '') + (M.roads ? '' : ' (aprox., sin internet)'));
  }

  function numberStops(r) {
    var n = 0; r.stops.forEach(function (s) { if (s.lat != null) s.n = ++n; else s.n = null; });
  }

  function straightMin(a, b) {
    return Optimizer.straightMatrix([a, b], S.settings.speed)[0][1];
  }

  function recomputeEtas(r) {
    var t = nowMin(), prev = null;
    var done = r.stops.filter(function (s) { return s.status !== 'pend' && s.lat != null; }).sort(function (a, b) { return (a.doneAt || 0) - (b.doneAt || 0); });
    prev = done.length ? done[done.length - 1] : (r.start || null);
    var prevId = done.length ? done[done.length - 1].id : '__start';
    r.stops.forEach(function (s) {
      if (s.status !== 'pend' || s.lat == null) return;
      var leg = (s.prevId === prevId && s.leg != null) ? s.leg : prev ? straightMin(prev, s) : 0;
      t += leg;
      var w = Optimizer.applyWindows(t, s.windows || []);
      t = w.t; s.eta = t; s.late = w.late > 0;
      t += s.service != null ? +s.service : +S.settings.service;
      prev = s; prevId = s.id;
    });
  }

  // insertar una parada nueva en el mejor hueco de lo pendiente (sin reordenar el resto)
  function insertBest(r, s) {
    var pend = r.stops.filter(function (x) { return x.status === 'pend' && x.lat != null; });
    var done = r.stops.filter(function (x) { return x.status !== 'pend'; });
    var unresolved = r.stops.filter(function (x) { return x.status === 'pend' && x.lat == null; });
    if (s.lat == null) { r.stops = done.concat(pend, unresolved, [s]); return; }
    var last = done.filter(function (x) { return x.lat != null; }).sort(function (a, b) { return (a.doneAt || 0) - (b.doneAt || 0); }).pop() || r.start;
    var seqPts = (last ? [last] : []).concat(pend);
    var bestI = pend.length, bestCost = Infinity;
    for (var i = 0; i <= pend.length; i++) {
      var a = i === 0 ? (last || null) : pend[i - 1];
      var b = i < pend.length ? pend[i] : null;
      var c = (a ? straightMin(a, s) : 0) + (b ? straightMin(s, b) : 0) - (a && b ? straightMin(a, b) : 0);
      if (c < bestCost) { bestCost = c; bestI = i; }
    }
    pend.splice(bestI, 0, s);
    s.n = Math.max.apply(null, [0].concat(r.stops.map(function (x) { return x.n || 0; }))) + 1;
    s.prevId = null;
    if (pend[bestI + 1]) pend[bestI + 1].prevId = null;
    r.stops = done.concat(pend, unresolved);
    toast('Añadida como parada ' + (bestI + 1) + ' de las que quedan');
  }

  // ---------- acciones de reparto ----------
  function mark(id, status, reason) {
    var r = route(), s = r.stops.find(function (x) { return x.id === id; }); if (!s) return;
    var prev = { status: s.status, reason: s.reason, doneAt: s.doneAt };
    s.status = status; s.reason = reason || ''; s.doneAt = Date.now();
    s.doneAtMin = nowMin(); save();
    UI.view = 'drive'; render();
    var label = status === 'ok' ? 'Entregada' : status === 'pick' ? 'Recogida' : 'Fallida';
    toast(label + ': ' + shortAddr(s.label), 'Deshacer', function () {
      s.status = prev.status; s.reason = prev.reason; s.doneAt = prev.doneAt; save(); render();
    });
    var nx = nextStop(r);
    if (nx && S.settings.autoNav) setTimeout(function () { Native.navigate(S.settings.nav, nx.lat, nx.lng, nx.label, nx.approx); }, 600);
    if (!nx) setTimeout(function () { finishRoute(); }, 400);
  }

  function finishRoute() {
    var r = route(); if (!r) return;
    r.status = 'done'; r.finishedAt = r.finishedAt || Date.now(); save();
    Native.keepScreenOn(false);
    go('summary');
  }

  // ---------- hojas (formularios) ----------
  function editStop(id) {
    var r = route(), s = r.stops.find(function (x) { return x.id === id; }); if (!s) return;
    var st = S.settings;
    var wins = (s.windows || []).map(function (w) { return [hhmm(w[0]), hhmm(w[1])]; });
    var place = (s.place || '').split(' ');
    var h = '<h2>' + esc(shortAddr(s.label) || 'Parada') + '</h2>' +
      '<div class="small muted" style="margin-top:-8px;margin-bottom:12px">' + esc(s.label) + '</div>' +
      '<div class="field"><label>Cambiar dirección</label><input id="st-addr" type="search" placeholder="Escribe la dirección correcta…" value="" enterkeyhint="search"><div id="st-addr-res"></div></div>' +
      '<div class="field"><label>Tipo</label><div class="seg" data-seg="type">' + segBtn('entrega', 'Entrega', s.type) + segBtn('recogida', 'Recogida', s.type) + '</div></div>' +
      '<div class="field"><label>Orden</label><div class="seg" data-seg="order">' + segBtn('first', 'Primera', s.order) + segBtn('auto', 'Auto', s.order) + segBtn('last', 'Última', s.order) + '</div></div>' +
      '<div class="field windows"><label>Horario (solo llegar dentro de estas franjas)</label><div id="st-wins"></div>' +
      '<div class="row"><button class="btn" id="st-win-add">＋ Franja</button><button class="btn" id="st-win-shop">🏪 Comercio</button><button class="btn" id="st-win-clear">Sin horario</button></div></div>' +
      '<div class="field"><label>Fotos del paquete (se borran mañana)</label><div id="st-photos" class="thumbs big"></div></div>' +
      '<div class="grid2"><div class="field"><label>Paquetes</label><div class="stepper"><button class="iconbtn" id="st-pk-m">−</button><b id="st-pk">' + (s.pkgs || 1) + '</b><button class="iconbtn" id="st-pk-p">＋</button></div></div>' +
      '<div class="field"><label for="st-svc">Minutos en parada</label><input id="st-svc" type="number" inputmode="decimal" min="0" step="0.5" placeholder="' + st.service + '" value="' + (s.service != null ? s.service : '') + '"></div></div>' +
      '<div class="field"><label>Sitio en la furgoneta</label><div class="seg" data-seg="p0">' + segBtn('Delante', 'Delante', place[0]) + segBtn('Medio', 'Medio', place[0]) + segBtn('Detrás', 'Detrás', place[0]) + '</div>' +
      '<div class="seg" data-seg="p1">' + segBtn('izq.', 'Izquierda', place[1]) + segBtn('dcha.', 'Derecha', place[1]) + '</div>' +
      '<div class="seg" data-seg="p2">' + segBtn('suelo', 'Suelo', place[2]) + segBtn('estante', 'Estante', place[2]) + '</div></div>' +
      '<div class="field"><label for="st-access">Acceso (portal, código, timbre…)</label><input id="st-access" value="' + esc(s.access) + '"></div>' +
      '<div class="field"><label for="st-note">Notas</label><textarea id="st-note" rows="2">' + esc(s.note) + '</textarea></div>' +
      '<div class="field"><label for="st-phone">Teléfono</label><input id="st-phone" type="tel" value="' + esc(s.phone) + '"></div>' +
      '<label class="switch"><span>Recordar acceso, horario y notas para esta dirección</span><input type="checkbox" id="st-remember"></label>' +
      '<div class="grid2" style="margin-top:8px"><button class="btn" id="st-dup">Duplicar</button><button class="btn bad" id="st-del">Eliminar</button></div>' +
      '<button class="btn primary big block" id="st-save" style="margin-top:10px">Guardar</button>';
    openSheet(h);
    var segs = { type: s.type, order: s.order, p0: place[0] || '', p1: place[1] || '', p2: place[2] || '' };
    var newLoc = null;
    drawEditorPhotos = function (st) {
      if (st !== s) return;
      var box = document.getElementById('st-photos'); if (!box) return;
      box.innerHTML = photosOf(s).map(function (p, i) {
        return '<img class="thumb" data-i="' + i + '" data-purl="' + esc(p.url) + '" src="' + esc(Native.photoSrc(p.url)) + '" alt="Foto del paquete">';
      }).join('') + '<button type="button" class="thumb add" id="st-photo-add">＋ 📷</button>';
      box.querySelectorAll('img').forEach(function (im) { im.onclick = function () { viewPhoto(s.id, +im.dataset.i); }; });
      document.getElementById('st-photo-add').onclick = async function () { await takePhoto(s); drawEditorPhotos(s); };
    };
    drawEditorPhotos(s);
    $sheet.querySelectorAll('.seg').forEach(function (g) {
      g.addEventListener('click', function (e) {
        var b = e.target.closest('button'); if (!b) return;
        var key = g.dataset.seg, val = b.dataset.v;
        if (key.charAt(0) === 'p' && segs[key] === val) val = '';
        segs[key] = val;
        g.querySelectorAll('button').forEach(function (x) { x.classList.toggle('on', x.dataset.v === val); });
      });
    });
    function drawWins() {
      document.getElementById('st-wins').innerHTML = wins.map(function (w, i) {
        return '<div class="row"><input type="time" data-w="' + i + '" data-k="0" value="' + w[0] + '"><span>a</span><input type="time" data-w="' + i + '" data-k="1" value="' + w[1] + '"><button class="iconbtn" data-wdel="' + i + '">✕</button></div>';
      }).join('') || '<div class="small muted" style="margin-bottom:6px">A cualquier hora</div>';
    }
    drawWins();
    $sheet.addEventListener('input', function (e) { var t = e.target; if (t.dataset && t.dataset.w != null) wins[+t.dataset.w][+t.dataset.k] = t.value; });
    $sheet.addEventListener('click', function (e) { var b = e.target.closest('[data-wdel]'); if (b) { wins.splice(+b.dataset.wdel, 1); drawWins(); } });
    document.getElementById('st-win-add').onclick = function () { wins.push(['09:00', '14:00']); drawWins(); };
    document.getElementById('st-win-shop').onclick = function () { wins = parseWindows(st.commerce).map(function (w) { return [hhmm(w[0]), hhmm(w[1])]; }); drawWins(); };
    document.getElementById('st-win-clear').onclick = function () { wins = []; drawWins(); };
    var pk = s.pkgs || 1;
    document.getElementById('st-pk-m').onclick = function () { pk = Math.max(1, pk - 1); document.getElementById('st-pk').textContent = pk; };
    document.getElementById('st-pk-p').onclick = function () { pk++; document.getElementById('st-pk').textContent = pk; };
    attachSuggest(document.getElementById('st-addr'), document.getElementById('st-addr-res'), function (x) {
      newLoc = x;
      document.getElementById('st-addr').value = '';
      document.getElementById('st-addr-res').innerHTML = '<div class="small" style="color:var(--ok);margin-top:6px">✓ ' + esc(shortAddr(x.label)) + ' (pulsa Guardar)</div>';
    });
    document.getElementById('st-dup').onclick = function () {
      var c = JSON.parse(JSON.stringify(s)); c.id = uid(); c.status = 'pend'; c.n = null;
      var i = r.stops.indexOf(s); r.stops.splice(i + 1, 0, c); if (r.status !== 'drive') r.optimized = false; save(); closeSheet(); render(); toast('Parada duplicada');
    };
    document.getElementById('st-del').onclick = function () {
      var i = r.stops.indexOf(s); r.stops.splice(i, 1); if (r.status !== 'drive') r.optimized = false; save(); closeSheet(); render();
      toast('Parada eliminada', 'Deshacer', function () { r.stops.splice(i, 0, s); save(); render(); });
    };
    document.getElementById('st-save').onclick = function () {
      var before = JSON.stringify([s.lat, s.lng, s.windows, s.order, s.service]);
      if (newLoc) { s.label = newLoc.label; s.lat = newLoc.lat; s.lng = newLoc.lng; s.approx = !!newLoc.approx; s.prevId = null; }
      s.type = segs.type; s.order = segs.order; s.pkgs = pk;
      s.windows = wins.map(function (w) { return [toMin(w[0]), toMin(w[1])]; }).filter(function (w) { return w[0] != null && w[1] != null && w[1] > w[0]; });
      var sv = document.getElementById('st-svc').value; s.service = sv === '' ? null : Math.max(0, +sv);
      s.access = document.getElementById('st-access').value.trim();
      s.note = document.getElementById('st-note').value.trim();
      s.phone = document.getElementById('st-phone').value.trim();
      s.place = [segs.p0, segs.p1, segs.p2].filter(Boolean).join(' ');
      if (document.getElementById('st-remember').checked && s.lat != null) {
        S.settings.addr[addrKey(s)] = { access: s.access, windows: s.windows, type: s.type, note: s.note };
      }
      var after = JSON.stringify([s.lat, s.lng, s.windows, s.order, s.service]);
      if (before !== after && r.status !== 'drive') r.optimized = false;
      if (before !== after && r.status === 'drive' && newLoc) { var rest = r.stops.filter(function (x) { return x !== s; }); r.stops = rest; insertBest(r, s); }
      save(); closeSheet(); render();
    };
  }
  function segBtn(v, label, cur) { return '<button data-v="' + esc(v) + '" class="' + (cur === v ? 'on' : '') + '">' + esc(label) + '</button>'; }

  function editEnds() {
    var r = route(), st = S.settings;
    var startSel = r.start, endSel = r.end, endMode = r.endMode;
    var h = '<h2>Salida y llegada</h2>' +
      '<div class="field"><label>Salida</label><div id="se-start" class="card row" style="padding:10px 12px"></div>' +
      '<input id="se-q" type="search" placeholder="Buscar dirección de salida…" enterkeyhint="search"><div id="se-res"></div>' +
      '<div class="grid2"><button class="btn" id="se-here">📍 Mi ubicación</button>' + (st.home ? '<button class="btn" id="se-home">⌂ Casa</button>' : '<button class="btn" id="se-none">Al optimizar</button>') + '</div>' +
      '<label class="switch"><span>Usar como salida habitual en rutas nuevas</span><input type="checkbox" id="se-sethome"></label></div>' +
      '<div class="field"><label for="se-time">Hora de salida</label><input id="se-time" type="time" value="' + esc(r.startTime) + '"></div>' +
      '<div class="field"><label>Final de la ruta</label><div class="seg" id="se-end">' + segBtn('start', 'Volver a la salida', endMode) + segBtn('none', 'Última parada', endMode) + segBtn('custom', 'Otra dirección', endMode) + '</div>' +
      '<div id="se-endbox" style="margin-top:8px"></div></div>' +
      '<button class="btn primary big block" id="se-save">Guardar</button>';
    openSheet(h);
    function drawStart() { document.getElementById('se-start').innerHTML = startSel ? '<span>⌂</span><div class="grow ellipsis">' + esc(shortAddr(startSel.label)) + '</div>' : '<span>📍</span><div class="grow muted">Mi ubicación en el momento de optimizar</div>'; }
    function drawEnd() {
      var box = document.getElementById('se-endbox');
      if (endMode !== 'custom') { box.innerHTML = ''; return; }
      box.innerHTML = '<div class="small" style="margin-bottom:6px">' + (endSel ? '✓ ' + esc(shortAddr(endSel.label)) : 'Elige la dirección final') + '</div><input id="se-eq" type="search" placeholder="Buscar dirección final…" enterkeyhint="search"><div id="se-eres"></div>';
      attachSuggest(document.getElementById('se-eq'), document.getElementById('se-eres'), function (x) { endSel = x; drawEnd(); });
    }
    drawStart(); drawEnd();
    attachSuggest(document.getElementById('se-q'), document.getElementById('se-res'), function (x) { startSel = x; document.getElementById('se-q').value = ''; drawStart(); });
    document.getElementById('se-here').onclick = async function () {
      var p = await currentPosition(); if (!p) { toast('No se pudo obtener tu ubicación'); return; }
      var lbl = await Native.reverse(p.lat, p.lng); startSel = { label: lbl || 'Mi ubicación', lat: p.lat, lng: p.lng }; drawStart();
    };
    var hb = document.getElementById('se-home'); if (hb) hb.onclick = function () { startSel = st.home; drawStart(); };
    var nb = document.getElementById('se-none'); if (nb) nb.onclick = function () { startSel = null; drawStart(); };
    document.getElementById('se-end').addEventListener('click', function (e) {
      var b = e.target.closest('button'); if (!b) return; endMode = b.dataset.v;
      this.querySelectorAll('button').forEach(function (x) { x.classList.toggle('on', x.dataset.v === endMode); }); drawEnd();
    });
    document.getElementById('se-save').onclick = function () {
      r.start = startSel; r.end = endSel; r.endMode = endMode; r.startTime = document.getElementById('se-time').value || r.startTime;
      if (document.getElementById('se-sethome').checked && startSel) S.settings.home = startSel;
      if (r.status !== 'drive') r.optimized = false;
      save(); closeSheet(); render();
    };
  }

  function pasteSheet(prefill, title, hint) {
    var h = '<h2>' + esc(title || 'Pegar lista de direcciones') + '</h2><div class="small muted" style="margin-bottom:10px">' + esc(hint || 'Una dirección por línea. Puedes pegarla de WhatsApp, del correo o de un PDF.') + '</div>' +
      '<textarea id="ps-text" rows="9" placeholder="Calle Real 12, Alfacar&#10;Av. de la Constitución 5, Granada">' + esc(prefill || '') + '</textarea>' +
      '<label class="switch"><span>Son comercios (aplicar horario de comercio)</span><input type="checkbox" id="ps-shop"></label>' +
      '<button class="btn primary big block" id="ps-go">Buscar y añadir</button>';
    openSheet(h);
    document.getElementById('ps-go').onclick = function () {
      var lines = document.getElementById('ps-text').value.split(/\n+/).map(function (l) { return l.replace(/^\s*[\d]+[).\-\s]+/, '').trim(); }).filter(function (l) { return l.length > 3; });
      var shop = document.getElementById('ps-shop').checked;
      closeSheet();
      batchAdd(lines.map(function (l) { return { q: l, extra: shop ? { windows: parseWindows(S.settings.commerce) } : {} }; }));
    };
  }

  async function batchAdd(items) {
    var r = route(); if (!r || !items.length) return;
    var ok = 0, bad = 0;
    for (var i = 0; i < items.length; i++) {
      busy('Buscando ' + (i + 1) + ' de ' + items.length + '…');
      var it = items[i], res = [];
      try { res = await Native.geocode(it.q, bias()); } catch (e) { res = []; }
      var x = res && res[0];
      var s = x ? newStop(x.label, x.lat, x.lng, it.extra) : newStop(it.q, null, null, it.extra);
      if (x) ok++; else bad++;
      if (r.status === 'drive') insertBest(r, s); else { r.stops.push(s); r.optimized = false; }
      save();
    }
    idle();
    toast(ok + ' añadidas' + (bad ? ' · ' + bad + ' sin encontrar (en amarillo)' : ''));
  }

  function importFile() {
    var inp = document.createElement('input');
    inp.type = 'file'; inp.accept = '.csv,.tsv,.txt,.xls,.xlsx,text/csv,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    inp.onchange = function () {
      var f = inp.files && inp.files[0]; if (!f) return;
      var rd = new FileReader();
      rd.onload = function () {
        try {
          var wb = XLSX.read(new Uint8Array(rd.result), { type: 'array' });
          var rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, defval: '' })
            .filter(function (row) { return row.some(function (c) { return String(c).trim(); }); });
          if (!rows.length) { toast('El archivo está vacío'); return; }
          mapColumns(rows, f.name);
        } catch (e) { toast('No puedo leer ese archivo'); }
      };
      rd.readAsArrayBuffer(f);
    };
    document.body.appendChild(inp); inp.click(); setTimeout(function () { inp.remove(); }, 60000);
  }

  function mapColumns(rows, name) {
    var head = rows[0].map(function (c) { return String(c).trim(); });
    var looksHeader = head.some(function (c) { return /direc|domic|calle|address|cp|postal|pobla|ciudad|localidad|municip|nombre|tel/i.test(c); });
    var cols = head.map(function (c, i) { return looksHeader ? (c || 'Columna ' + (i + 1)) : 'Columna ' + (i + 1); });
    var data = looksHeader ? rows.slice(1) : rows;
    function guess(re) { for (var i = 0; i < head.length; i++) if (re.test(head[i])) return i; return -1; }
    var gAddr = looksHeader ? guess(/direc|domic|calle|address|via/i) : 0;
    var gCp = looksHeader ? guess(/^c\.?p\.?$|postal|zip/i) : -1;
    var gCity = looksHeader ? guess(/pobla|ciudad|localidad|municip|city|town/i) : -1;
    var gNote = looksHeader ? guess(/nombre|destinat|cliente|observ|nota/i) : -1;
    var gPhone = looksHeader ? guess(/tel|móvil|movil|phone/i) : -1;
    function sel(id, g, allowNone) {
      return '<select id="' + id + '">' + (allowNone ? '<option value="-1">—</option>' : '') + cols.map(function (c, i) { return '<option value="' + i + '"' + (i === g ? ' selected' : '') + '>' + esc(c) + (data[0] && data[0][i] !== '' ? ' (' + esc(String(data[0][i]).slice(0, 24)) + ')' : '') + '</option>'; }).join('') + '</select>';
    }
    var h = '<h2>Importar ' + esc(name) + '</h2><div class="small muted" style="margin-bottom:10px">' + data.length + ' filas. Dime qué columna es cada cosa.</div>' +
      '<div class="field"><label>Dirección</label>' + sel('im-a', Math.max(0, gAddr), false) + '</div>' +
      '<div class="grid2"><div class="field"><label>Código postal</label>' + sel('im-c', gCp, true) + '</div><div class="field"><label>Pueblo / ciudad</label>' + sel('im-t', gCity, true) + '</div></div>' +
      '<div class="grid2"><div class="field"><label>Nota (nombre, etc.)</label>' + sel('im-n', gNote, true) + '</div><div class="field"><label>Teléfono</label>' + sel('im-p', gPhone, true) + '</div></div>' +
      '<button class="btn primary big block" id="im-go">Importar ' + data.length + ' paradas</button>';
    openSheet(h);
    document.getElementById('im-go').onclick = function () {
      var a = +document.getElementById('im-a').value, c = +document.getElementById('im-c').value, t = +document.getElementById('im-t').value,
        n = +document.getElementById('im-n').value, p = +document.getElementById('im-p').value;
      var items = data.map(function (row) {
        var q = [row[a], c >= 0 ? row[c] : '', t >= 0 ? row[t] : ''].map(function (x) { return String(x || '').trim(); }).filter(Boolean).join(', ');
        return { q: q, extra: { note: n >= 0 ? String(row[n] || '').trim() : '', phone: p >= 0 ? String(row[p] || '').trim() : '' } };
      }).filter(function (it) { return it.q.length > 3; });
      closeSheet(); batchAdd(items);
    };
  }

  function failSheet(id) {
    var reasons = ['Ausente', 'Dirección incorrecta', 'Cerrado', 'Rechazado', 'No se puede acceder', 'Falta tiempo', 'Otro'];
    var h = '<h2>¿Por qué ha fallado?</h2><div class="menu">' + reasons.map(function (x) { return '<button data-r="' + esc(x) + '">' + esc(x) + '</button>'; }).join('') + '</div>';
    openSheet(h);
    $sheet.querySelector('.menu').addEventListener('click', function (e) {
      var b = e.target.closest('button'); if (!b) return;
      closeSheet(); mark(id, 'fail', b.dataset.r);
    });
  }

  function menuSheet(items) {
    var h = '<div class="menu">' + items.map(function (it, i) { return '<button data-i="' + i + '" class="' + (it.danger ? 'danger' : '') + '"><span>' + it.icon + '</span><span>' + esc(it.label) + '</span></button>'; }).join('') + '</div>';
    openSheet(h);
    $sheet.querySelector('.menu').addEventListener('click', function (e) {
      var b = e.target.closest('button'); if (!b) return; closeSheet(); items[+b.dataset.i].run();
    });
  }

  function copyFromPast() {
    var r = route();
    var others = S.routes.filter(function (x) { return x.id !== r.id && x.stops.length; }).sort(function (a, b) { return a.date < b.date ? 1 : -1; }).slice(0, 15);
    if (!others.length) { toast('No hay otras rutas'); return; }
    menuSheet(others.map(function (o) {
      return { icon: '📋', label: dateLabel(o.date) + ' · ' + o.name + ' (' + o.stops.length + ')', run: function () {
        o.stops.forEach(function (s) { var c = JSON.parse(JSON.stringify(s)); c.id = uid(); c.status = 'pend'; c.reason = ''; c.doneAt = null; c.n = null; c.prevId = null; c.photos = []; r.stops.push(c); });
        r.optimized = false; save(); render(); toast(o.stops.length + ' paradas copiadas');
      } };
    }));
  }

  // ---------- clicks ----------
  var A = {
    settings: function () { go('settings'); },
    back: function () { window.__onBack(); },
    newRoute: function () {
      var st = S.settings, d = todayISO(), dp = dateParts(d);
      var r = { id: uid(), created: Date.now(), name: 'Ruta ' + dp.w + ' ' + dp.d + ' ' + dp.m, date: d, start: st.home || null, startTime: st.startTime,
        endMode: 'start', end: null, stops: [], status: 'plan', optimized: false, stats: null };
      S.routes.push(r); save(); UI.tab = 'list'; UI.focusSearch = true; go('route', r.id);
    },
    open: function (d) { var r = S.routes.find(function (x) { return x.id === d.id; }); UI.tab = 'list'; go(r && r.status === 'drive' ? 'drive' : r && r.status === 'done' ? 'summary' : 'route', d.id); },
    rename: function () {
      var r = route();
      openSheet('<h2>Ruta</h2><div class="field"><label for="rn-name">Nombre</label><input id="rn-name" value="' + esc(r.name) + '"></div><div class="field"><label for="rn-date">Fecha</label><input id="rn-date" type="date" value="' + r.date + '"></div><button class="btn primary big block" id="rn-save">Guardar</button>');
      document.getElementById('rn-save').onclick = function () { r.name = document.getElementById('rn-name').value.trim() || r.name; r.date = document.getElementById('rn-date').value || r.date; save(); closeSheet(); render(); };
    },
    routeMenu: function () {
      var r = route();
      menuSheet([
        { icon: '📋', label: 'Pegar lista de direcciones', run: function () { pasteSheet(); } },
        { icon: '📄', label: 'Importar Excel o CSV', run: importFile },
        { icon: '🔁', label: 'Copiar paradas de otra ruta', run: copyFromPast },
        { icon: '↕️', label: 'Calcular en el orden en que las metí (sin optimizar)', run: function () { optimizeRoute({ keepOrder: true }); } },
        { icon: '🔃', label: 'Invertir el orden', run: function () { var p = r.stops.filter(function (s) { return s.status === 'pend'; }).reverse(); r.stops = r.stops.filter(function (s) { return s.status !== 'pend'; }).concat(p); optimizeRoute({ keepOrder: true }); } },
        { icon: '✏️', label: 'Cambiar nombre o fecha', run: A.rename },
        { icon: '🧹', label: 'Quitar todas las paradas', danger: true, run: function () { var old = r.stops; r.stops = []; r.optimized = false; save(); render(); toast('Paradas quitadas', 'Deshacer', function () { r.stops = old; save(); render(); }); } },
        { icon: '🗑', label: 'Eliminar ruta', danger: true, run: function () { var i = S.routes.indexOf(r); S.routes.splice(i, 1); save(); go('routes'); toast('Ruta eliminada', 'Deshacer', function () { S.routes.splice(i, 0, r); save(); render(); }); } }
      ]);
    },
    driveMenu: function () {
      var r = route();
      menuSheet([
        { icon: '⚡', label: 'Reoptimizar lo que queda desde aquí', run: function () { optimizeRoute().then(function () { UI.view = 'drive'; render(); }); } },
        { icon: '🗺', label: 'Ver ruta y mapa', run: function () { UI.tab = 'map'; go('route'); } },
        { icon: '📋', label: 'Pegar lista de direcciones', run: function () { pasteSheet(); } },
        { icon: '🏁', label: 'Terminar ruta', run: finishRoute }
      ]);
    },
    tab: function (d) { UI.tab = d.t; render(); },
    pickHere: async function () {
      var r = route(), p = await currentPosition(); if (!p) { toast('No se pudo obtener tu ubicación'); return; }
      var lbl = await Native.reverse(p.lat, p.lng);
      addStop(r, newStop(lbl || 'Mi ubicación', p.lat, p.lng)); UI.query = ''; render();
    },
    mic: async function () {
      try {
        var alts = await Native.speech();
        if (alts && alts.length && mainSuggest) mainSuggest.setQuery(alts[0]);
      } catch (e) {
        if (e.message === 'cancelled') { toast('Dictado cancelado'); return; }
        var q = document.getElementById('q'); if (q) q.focus();
        toast(Native.isApp ? 'No se pudo dictar: ' + e.message : 'Pulsa el micrófono del teclado para dictar la dirección');
      }
    },
    scan: async function () {
      try {
        var text = await Native.scanText();
        if (!text || !text.trim()) { toast('No he leído texto. Prueba con más luz.'); return; }
        pasteSheet(text, 'Revisa lo escaneado');
      } catch (e) {
        if (e.message === 'web') {
          pasteSheet('', 'Escanear etiqueta', Native.isIOS
            ? 'Toca el cuadro, pulsa el icono de escanear texto del teclado (o mantén pulsado y elige «Escanear texto») y apunta a la etiqueta. Revisa y pulsa Buscar.'
            : 'Escribe o pega aquí las direcciones, una por línea.');
          var t = document.getElementById('ps-text'); if (t) t.focus();
          return;
        }
        toast(e.message === 'cancelled' ? 'Escaneo cancelado' : 'No se pudo escanear: ' + e.message);
      }
    },
    editStop: function (d) { editStop(d.id); },
    photo: function (d) { var s = findStop(d.id); if (s) takePhoto(s); },
    viewPhoto: function (d) { viewPhoto(d.id, +d.i || 0); },
    editEnds: editEnds,
    optimize: function () { optimizeRoute(); },
    start: function () {
      var r = route(); r.status = 'drive'; r.startedAt = r.startedAt || Date.now(); numberStops(r); save();
      Native.keepScreenOn(true); go('drive');
      var nx = nextStop(r); if (nx && S.settings.autoNav) Native.navigate(S.settings.nav, nx.lat, nx.lng, nx.label, nx.approx);
    },
    drive: function () { go('drive'); },
    nav: function (d) { var s = route().stops.find(function (x) { return x.id === d.id; }); if (s) Native.navigate(S.settings.nav, s.lat, s.lng, s.label, s.approx); },
    mark: function (d) { mark(d.id, d.s); },
    fail: function (d) { failSheet(d.id); },
    unmark: function (d) { var s = route().stops.find(function (x) { return x.id === d.id; }); if (s) { s.status = 'pend'; s.reason = ''; s.doneAt = null; save(); render(); } },
    skip: function (d) {
      var r = route(), s = r.stops.find(function (x) { return x.id === d.id; });
      r.stops.splice(r.stops.indexOf(s), 1);
      var lastPend = -1; r.stops.forEach(function (x, i) { if (x.status === 'pend' && x.lat != null) lastPend = i; });
      r.stops.splice(lastPend + 1, 0, s); s.prevId = null; save(); render(); toast('Movida al final');
    },
    makeNext: function (d) {
      var r = route(), s = r.stops.find(function (x) { return x.id === d.id; });
      var nx = nextStop(r);
      r.stops.splice(r.stops.indexOf(s), 1);
      r.stops.splice(r.stops.indexOf(nx), 0, s); s.prevId = null; if (nx) nx.prevId = null;
      save(); render(); toast('Ahora es la siguiente');
    },
    dial: function (d) { var s = route().stops.find(function (x) { return x.id === d.id; }); if (s && s.phone) Native.call(s.phone); },
    addDuring: function () {
      openSheet('<h2>Añadir parada</h2><div class="addbar"><input id="ad-q" type="search" placeholder="Dirección o nombre del cliente…" enterkeyhint="search"><button class="iconbtn" id="ad-mic">🎤</button></div><div id="ad-res" style="margin-top:8px"></div>');
      var inp = document.getElementById('ad-q');
      var sg = attachSuggest(inp, document.getElementById('ad-res'), function (x) {
        closeSheet(); var s = stopFromSuggestion(x); addStop(route(), s); render();
        if (S.settings.photoOnAdd) takePhoto(s);
      });
      inp.focus();
      document.getElementById('ad-mic').onclick = async function () { try { var a = await Native.speech(); if (a && a[0]) sg.setQuery(a[0]); } catch (e) { inp.focus(); toast(Native.isApp ? 'No se pudo dictar' : 'Pulsa el micrófono del teclado para dictar'); } };
    },
    finish: function () {
      var r = route(), c = counts(r);
      if (c.pend) {
        openSheet('<h2>¿Terminar la ruta?</h2><p>Quedan ' + c.pend + ' paradas sin hacer. Podrás pasarlas a mañana desde el resumen.</p><div class="grid2"><button class="btn" id="fn-no">Seguir</button><button class="btn primary" id="fn-yes">Terminar</button></div>');
        document.getElementById('fn-no').onclick = closeSheet;
        document.getElementById('fn-yes').onclick = function () { closeSheet(); finishRoute(); };
      } else finishRoute();
    },
    shareSummary: function () {
      var r = route(), c = counts(r);
      var t = r.name + ' (' + dateLabel(r.date) + ')\nEntregas: ' + c.ent + '\nRecogidas: ' + c.rec + '\nIncidencias: ' + c.inc + '\nTotal (entregas + recogidas − incidencias): ' + c.total;
      var f = r.stops.filter(function (s) { return s.status === 'fail'; });
      if (f.length) t += '\n\nIncidencias:\n' + f.map(function (s) { return '· ' + shortAddr(s.label) + ' — ' + (s.reason || 'sin motivo'); }).join('\n');
      Native.share(t);
    },
    carryOver: function () {
      var r = route(), d = todayISO(1), dp = dateParts(d);
      var carry = r.stops.filter(function (s) { return s.status === 'fail' || s.status === 'pend'; });
      var nr = { id: uid(), created: Date.now(), name: 'Ruta ' + dp.w + ' ' + dp.d + ' ' + dp.m, date: d, start: r.start, startTime: S.settings.startTime,
        endMode: r.endMode, end: r.end, stops: carry.map(function (s) { var c = JSON.parse(JSON.stringify(s)); c.id = uid(); c.status = 'pend'; c.note = (s.reason ? '[Ayer: ' + s.reason + '] ' : '') + (s.note || ''); c.reason = ''; c.doneAt = null; c.n = null; c.prevId = null; return c; }),
        status: 'plan', optimized: false, stats: null };
      S.routes.push(nr); save(); go('route', nr.id); toast(carry.length + ' paradas pasadas a mañana');
    },
    setNav: function (d) { S.settings.nav = d.v; save(); render(); },
    zoneHere: async function () {
      var p = await currentPosition(); if (!p) { toast('No se pudo obtener tu ubicación'); return; }
      var lbl = await Native.reverse(p.lat, p.lng);
      S.settings.zone = { lat: p.lat, lng: p.lng, label: shortAddr(lbl) || 'Mi zona' }; save(); render(); toast('Zona actualizada');
    },
    clearHome: function () { S.settings.home = null; save(); render(); },
    saveSettings: function () {
      var st = S.settings;
      st.autoNav = document.getElementById('set-autonav').checked;
      st.service = Math.max(0, +document.getElementById('set-service').value || 0);
      st.startTime = document.getElementById('set-start').value || st.startTime;
      var cw = document.getElementById('set-commerce').value; if (parseWindows(cw).length) st.commerce = cw;
      st.useRoads = document.getElementById('set-roads').checked;
      st.speed = Math.min(90, Math.max(5, +document.getElementById('set-speed').value || 32));
      save(); toast('Ajustes guardados'); go('routes');
    },
    exportData: function () { Native.share(JSON.stringify(S)); },
    importData: function () {
      openSheet('<h2>Importar copia</h2><div class="small muted" style="margin-bottom:8px">Pega aquí el texto de una copia exportada. Sustituye todo lo que hay en este móvil.</div><textarea id="imp-t" rows="8"></textarea><button class="btn primary big block" id="imp-go" style="margin-top:10px">Importar</button>');
      document.getElementById('imp-go').onclick = function () {
        try { var j = JSON.parse(document.getElementById('imp-t').value); if (!j.routes) throw 0; j.settings = Object.assign({}, DEFAULTS, j.settings || {}); S = j; save(); closeSheet(); go('routes'); toast('Copia importada'); }
        catch (e) { toast('Ese texto no es una copia válida'); }
      };
    }
  };

  document.addEventListener('click', function (e) {
    var el = e.target.closest('[data-act]');
    if (!el || $sheet.contains(el) && !el.closest('#app')) { if (!el) return; }
    var fn = A[el.dataset.act];
    if (fn) { e.preventDefault(); fn(el.dataset, el); }
  });
  document.addEventListener('input', function (e) {
    if (e.target && e.target.id === 'q') UI.query = e.target.value;
  });
  document.addEventListener('change', function (e) {
    if (e.target && e.target.id === 'photo-on-add') {
      S.settings.photoOnAdd = e.target.checked; save();
      toast(e.target.checked ? 'Al añadir una parada se abrirá la cámara' : 'Foto al añadir desactivada');
    }
  });

  // las fotos son solo del día: al abrir la app se olvidan las de días anteriores
  (function cleanPhotos() {
    var t = todayISO(), changed = false;
    S.routes.forEach(function (r) {
      r.stops.forEach(function (s) {
        if (!s.photos || !s.photos.length) return;
        var keep = s.photos.filter(function (p) { return p && p.date === t; });
        if (keep.length !== s.photos.length) { s.photos = keep; changed = true; }
      });
    });
    if (changed) save();
  })();

  // al volver a la app (p. ej. desde Google Maps) refrescamos las horas
  document.addEventListener('visibilitychange', function () { if (!document.hidden && UI.view === 'drive') render(); });
  setInterval(function () { if (UI.view === 'drive' && $sheet.hidden && !document.hidden) render(); }, 60000);

  // fotos guardadas en el navegador (iPhone): se cargan y se pinta otra vez
  // sin repintar la pantalla (un toque justo en ese momento se perdería): solo se rellenan las fotos
  window.addEventListener('miruta-photos', function () {
    document.querySelectorAll('img[data-purl]').forEach(function (im) {
      var src = Native.photoSrc(im.getAttribute('data-purl'));
      if (src && im.getAttribute('src') !== src) im.src = src;
    });
  });
  Native.initPhotos();
  if (!Native.isApp && 'serviceWorker' in navigator && location.protocol === 'https:') {
    navigator.serviceWorker.register('sw.js').catch(function () {});
  }

  // reanudar donde estaba
  var live = S.routes.find(function (r) { return r.status === 'drive'; });
  if (live) { UI.routeId = live.id; UI.view = 'drive'; Native.keepScreenOn(true); }
  render();

  window.__miruta = { S: function () { return S; }, UI: UI, render: render };
})();
