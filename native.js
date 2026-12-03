/* Puente con el móvil. En Android usa window.AndroidBridge (Kotlin);
 * en el iPhone (web app instalada desde Safari) y en el navegador usa las APIs web. */
(function () {
  'use strict';
  var B = window.AndroidBridge || null;
  var pending = {}, seq = 0;

  window.__nativeCallback = function (id, json) {
    var p = pending[id];
    if (!p) return;
    delete pending[id];
    var data;
    try { data = typeof json === 'string' ? JSON.parse(json) : json; } catch (e) { data = { ok: false, error: 'json' }; }
    if (data && data.ok) p.resolve(data.value); else p.reject(new Error((data && data.error) || 'error'));
  };

  function call(method, args) {
    return new Promise(function (resolve, reject) {
      var id = 'r' + (++seq);
      pending[id] = { resolve: resolve, reject: reject };
      try { B[method].apply(B, [id].concat(args || [])); }
      catch (e) { delete pending[id]; reject(e); }
    });
  }

  function withTimeout(p, ms) {
    return Promise.race([p, new Promise(function (_, rej) { setTimeout(function () { rej(new Error('timeout')); }, ms); })]);
  }

  var isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  function todayISO() {
    var d = new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }

  // ---------- fotos en el navegador: IndexedDB, solo las del día ----------
  var photoUrls = {}, dbp = null;
  function db() {
    if (dbp) return dbp;
    dbp = new Promise(function (resolve, reject) {
      if (!window.indexedDB) return reject(new Error('sin almacenamiento'));
      var rq = indexedDB.open('miruta-fotos', 1);
      rq.onupgradeneeded = function () { rq.result.createObjectStore('fotos'); };
      rq.onsuccess = function () { resolve(rq.result); };
      rq.onerror = function () { reject(rq.error); };
    });
    return dbp;
  }
  function tx(mode, fn) {
    return db().then(function (d) {
      return new Promise(function (resolve, reject) {
        var t = d.transaction('fotos', mode), st = t.objectStore('fotos'), out = fn(st);
        t.oncomplete = function () { resolve(out && out.result !== undefined ? out.result : out); };
        t.onerror = function () { reject(t.error); };
      });
    });
  }
  function initPhotos() {
    if (B) return;
    var today = todayISO();
    tx('readwrite', function (st) {
      var rq = st.openCursor();
      rq.onsuccess = function () {
        var c = rq.result; if (!c) return;
        if (String(c.key).indexOf(today + '/') !== 0) c.delete();
        else {
          var v = c.value, blob = v instanceof Blob ? v : new Blob([v.data], { type: v.type || 'image/jpeg' });
          photoUrls[c.key] = URL.createObjectURL(blob);
        }
        c.continue();
      };
    }).then(function () {
      window.dispatchEvent(new Event('miruta-photos'));
    }).catch(function () {});
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(function () {});
  }
  function shrink(file, max) {
    return new Promise(function (resolve, reject) {
      var img = new Image();
      img.onload = function () {
        var k = Math.min(1, max / Math.max(img.width, img.height)), c = document.createElement('canvas');
        c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        URL.revokeObjectURL(img.src);
        c.toBlob(function (b) { b ? resolve(b) : reject(new Error('No se pudo guardar la foto')); }, 'image/jpeg', 0.72);
      };
      img.onerror = function () { reject(new Error('No se pudo leer la foto')); };
      img.src = URL.createObjectURL(file);
    });
  }

  // ---------- pantalla encendida en el navegador ----------
  var wakeLock = null, wantAwake = false;
  function requestWake() {
    if (!wantAwake || !navigator.wakeLock || document.hidden) return;
    navigator.wakeLock.request('screen').then(function (l) { wakeLock = l; }).catch(function () {});
  }
  document.addEventListener('visibilitychange', requestWake);

  async function nominatim(query, bias) {
    var url = 'https://nominatim.openstreetmap.org/search?format=jsonv2&limit=6&addressdetails=0&countrycodes=es&q=' +
      encodeURIComponent(query);
    if (bias) url += '&viewbox=' + [bias.lng - 0.6, bias.lat + 0.6, bias.lng + 0.6, bias.lat - 0.6].join(',');
    var r = await withTimeout(fetch(url, { headers: { 'Accept-Language': 'es' } }), 9000);
    var j = await r.json();
    return j.map(function (x) { return { label: x.display_name, lat: +x.lat, lng: +x.lon }; });
  }

  var Native = {
    isApp: !!B,
    isIOS: isIOS,
    initPhotos: initPhotos,

    // opts.quick: búsqueda mientras se escribe (sin Nominatim, que no admite ráfagas)
    geocode: async function (query, bias, opts) {
      var quick = opts && opts.quick;
      if (B) {
        var res = await withTimeout(call('geocode', [query, bias ? bias.lat : 0, bias ? bias.lng : 0, bias ? 1 : 0]), quick ? 8000 : 12000);
        if (res && res.length) return res;
        if (quick) return [];
        try { return await nominatim(query, bias); } catch (e) { return []; }
      }
      if (quick) return [];
      return nominatim(query, bias);
    },

    // Sugerencias de OpenStreetMap (Photon), pensado para buscar mientras se escribe
    suggest: async function (query, bias) {
      var url = 'https://photon.komoot.io/api/?limit=6&q=' + encodeURIComponent(query);
      if (bias) url += '&lat=' + bias.lat.toFixed(4) + '&lon=' + bias.lng.toFixed(4) + '&zoom=11&location_bias_scale=0.3';
      var r = await withTimeout(fetch(url), 7000);
      var j = await r.json();
      return (j.features || []).filter(function (f) {
        var p = f.properties || {}; return !p.countrycode || p.countrycode === 'ES';
      }).map(function (f) {
        var p = f.properties, c = f.geometry.coordinates;
        var street = p.street ? p.street + (p.housenumber ? ' ' + p.housenumber : '') : '';
        var first = p.name && p.name !== p.street ? (street ? p.name + ', ' + street : p.name) : (street || p.name || '');
        var parts = [first, p.district || p.locality, p.city || p.county, p.postcode, p.state], seen = {}, out = [];
        parts.forEach(function (x) { if (x && !seen[x]) { seen[x] = 1; out.push(x); } });
        return { label: out.join(', '), lat: c[1], lng: c[0] };
      }).filter(function (x) { return x.label; });
    },

    // Callejero oficial de España (CartoCiudad, IGN): tiene los números de portal
    cartociudad: async function (query, bias) {
      var cpm = query.match(/\b(\d{5})\b/), cp = cpm ? cpm[1] : null;
      var base = 'https://www.cartociudad.es/geocoder/api/geocoder/';
      function get(u) { return withTimeout(fetch(u), 8000).then(function (r) { return r.json(); }).catch(function () { return []; }); }
      var reqs = [get(base + 'candidates?limit=8&q=' + encodeURIComponent(query))];
      if (cp) {
        var street = query.replace(/\b\d{5}\b/, ' ').split(/[\s,]\d{1,4}[a-zA-Z]?(?=[\s,]|$)/)[0].replace(/[\s,]+$/, '').trim();
        if (street.length >= 3) reqs.push(get(base + 'candidates?limit=6&cod_postal_filter=' + cp + '&q=' + encodeURIComponent(street)));
      }
      var lists = await Promise.all(reqs), seen = {}, out = [];
      lists.forEach(function (l) { (Array.isArray(l) ? l : []).forEach(function (x) { if (!seen[x.id + x.address]) { seen[x.id + x.address] = 1; out.push(x); } }); });
      // las calles sin coordenadas se piden aparte
      await Promise.all(out.map(function (x) {
        if (x.lat != null && x.lng != null) return null;
        return get(base + 'find?q=' + encodeURIComponent(x.address) + '&id=' + encodeURIComponent(x.id) + '&type=' + encodeURIComponent(x.type))
          .then(function (f) { if (f && f.lat != null) { x.lat = f.lat; x.lng = f.lng; } });
      }));
      function nice(t) {
        return String(t || '').toLowerCase().replace(/(^|[\s(\/-])([a-záéíóúñü])/g, function (m, a, b) { return a + b.toUpperCase(); })
          .replace(/\b(De|Del|La|Las|Los|El|Y)\b/g, function (w) { return w.toLowerCase(); }).replace(/^(.)/, function (c) { return c.toUpperCase(); });
      }
      return out.filter(function (x) { return x.lat != null && (x.type === 'portal' || x.type === 'callejero' || x.type === 'carretera'); })
        .filter(function (x) {
          if (cp || !bias) return true;
          var dLat = (x.lat - bias.lat) * 111, dLng = (x.lng - bias.lng) * 89;
          return Math.sqrt(dLat * dLat + dLng * dLng) < 120;
        })
        .map(function (x) {
          var addr = String(x.address || ''), town = x.poblacion || x.muni || '';
          var first = nice(addr.split(',')[0]);
          var place = /\(([^)]+)\)/.test(addr) ? addr.match(/\(([^)]+)\)/)[1] : (addr.split(',')[1] || town).trim();
          return { label: [first, place, x.postalCode, x.province].filter(Boolean).join(', '), lat: +x.lat, lng: +x.lng,
            portal: x.type === 'portal' ? x.portalNumber : null };
        });
    },

    reverse: async function (lat, lng) {
      if (B) { try { return await withTimeout(call('reverse', [lat, lng]), 8000); } catch (e) { return null; } }
      try {
        var r = await fetch('https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=' + lat + '&lon=' + lng);
        var j = await r.json(); return j.display_name;
      } catch (e) { return null; }
    },

    location: function () {
      if (B) return withTimeout(call('location', []), 20000);
      return new Promise(function (resolve, reject) {
        if (!navigator.geolocation) return reject(new Error('sin GPS'));
        navigator.geolocation.getCurrentPosition(function (p) {
          resolve({ lat: p.coords.latitude, lng: p.coords.longitude });
        }, reject, { enableHighAccuracy: true, timeout: 15000 });
      });
    },

    speech: function () {
      if (B) return call('speech', []);
      return new Promise(function (resolve, reject) {
        var SR = window.SpeechRecognition || window.webkitSpeechRecognition;
        if (!SR) return reject(new Error('Este navegador no permite dictar'));
        var r = new SR(); r.lang = 'es-ES'; r.maxAlternatives = 3;
        r.onresult = function (e) {
          var out = []; for (var i = 0; i < e.results[0].length; i++) out.push(e.results[0][i].transcript);
          resolve(out);
        };
        r.onerror = function (e) { reject(new Error(e.error)); };
        r.start();
      });
    },

    scanText: function () {
      if (B && B.scanText) return call('scanText', []);
      return Promise.reject(new Error('web'));
    },

    // Foto del paquete: en la app la hace la cámara y se guarda en el móvil solo durante el día
    photo: function (stopId) {
      if (B && B.photo) return call('photo', [stopId]);
      return new Promise(function (resolve, reject) {
        var inp = document.createElement('input');
        inp.type = 'file'; inp.accept = 'image/*'; inp.setAttribute('capture', 'environment');
        inp.onchange = function () {
          var f = inp.files && inp.files[0]; inp.remove();
          if (!f) return reject(new Error('cancelled'));
          var date = todayISO(), key = date + '/' + String(stopId).replace(/[^A-Za-z0-9_-]/g, '') + '-' + Date.now();
          shrink(f, 1280).then(function (blob) {
            // se guarda como ArrayBuffer: Safari no siempre deja guardar Blobs en IndexedDB
            return blob.arrayBuffer().then(function (buf) {
              return tx('readwrite', function (st) { st.put({ data: buf, type: blob.type || 'image/jpeg' }, key); });
            }).then(function () {
              photoUrls[key] = URL.createObjectURL(blob);
              resolve({ url: 'idb:' + key, date: date });
            }, function () {
              // sin IndexedDB (navegación privada): la foto vive solo mientras la app esté abierta
              photoUrls[key] = URL.createObjectURL(blob);
              resolve({ url: 'idb:' + key, date: date });
            });
          }).catch(reject);
        };
        inp.addEventListener('cancel', function () { inp.remove(); reject(new Error('cancelled')); });
        inp.style.display = 'none'; document.body.appendChild(inp); inp.click();
      });
    },

    // dirección que puede mostrar un <img> para una foto guardada
    photoSrc: function (url) {
      if (!url) return '';
      if (url.indexOf('idb:') === 0) return photoUrls[url.slice(4)] || '';
      return url;
    },

    deletePhoto: function (url) {
      if (!url) return;
      if (url.indexOf('idb:') === 0) {
        var key = url.slice(4);
        if (photoUrls[key]) { URL.revokeObjectURL(photoUrls[key]); delete photoUrls[key]; }
        tx('readwrite', function (st) { st.delete(key); }).catch(function () {});
        return;
      }
      if (B && B.deletePhoto && url.indexOf('/fotos/') > 0) B.deletePhoto(url);
    },

    // byText: navegar por la dirección escrita (cuando el número de portal no se encontró exacto)
    navigate: function (app, lat, lng, label, byText) {
      if (B) {
        if (byText && label && B.navigateText) B.navigateText(app, label);
        else B.navigate(app, lat, lng, label || '');
        return;
      }
      var ll = byText && label ? encodeURIComponent(label) : lat + ',' + lng;
      var wz = byText && label ? 'q=' + ll : 'll=' + ll;
      var web = app === 'waze'
        ? 'https://waze.com/ul?' + wz + '&navigate=yes'
        : app === 'apple' ? 'https://maps.apple.com/?daddr=' + ll + '&dirflg=d'
        : 'https://www.google.com/maps/dir/?api=1&travelmode=driving&destination=' + ll;
      if (!isIOS) { window.open(web, '_blank'); return; }
      var scheme = app === 'waze' ? 'waze://?' + wz + '&navigate=yes'
        : app === 'apple' ? 'maps://?daddr=' + ll + '&dirflg=d'
        : 'comgooglemaps://?daddr=' + ll + '&directionsmode=driving';
      // si la app no está instalada, a los 1,5 s seguimos en la página y abrimos la versión web
      var t = setTimeout(function () { if (!document.hidden) window.location.href = web; }, 1500);
      document.addEventListener('visibilitychange', function once() {
        if (document.hidden) { clearTimeout(t); document.removeEventListener('visibilitychange', once); }
      });
      window.location.href = scheme;
    },

    share: function (text) {
      if (B) { B.share(text); return; }
      if (navigator.share) navigator.share({ text: text }).catch(function () {});
      else if (navigator.clipboard) navigator.clipboard.writeText(text);
    },

    call: function (phone) {
      if (B && B.dial) { B.dial(phone); return; }
      window.location.href = 'tel:' + phone;
    },

    keepScreenOn: function (on) {
      if (B && B.keepScreenOn) { B.keepScreenOn(!!on); return; }
      wantAwake = !!on;
      if (on) requestWake();
      else if (wakeLock) { wakeLock.release().catch(function () {}); wakeLock = null; }
    }
  };

  window.Native = Native;
})();
