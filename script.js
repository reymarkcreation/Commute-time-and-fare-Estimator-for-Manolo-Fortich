'use strict';

/* =====================================================================
   Biyahe Manolo Fortich
   Commute time + fare tracker (Manolo Fortich, Bukidnon)
   Open data/services: Leaflet + OpenStreetMap tiles, OSRM (routing),
   Nominatim (search), WeatherAPI.com or Open-Meteo (weather)
   ===================================================================== */

/* ---------- Config ---------- */
const CENTER = [8.3694, 124.8650]; // Tankulan, Manolo Fortich
const BOUNDS_VIEWBOX = '124.55,8.60,125.10,8.05'; // left,top,right,bottom (bias search to the area)

/*
  Default fare rates are ESTIMATES based on typical Northern Mindanao fares.
  Edit them in the "Fare rates" panel to match what you really pay.
  base   = fare for the first `baseKm` kilometers
  perKm  = added for every km after that
  speed  = multiplier on the car driving time from OSRM (bigger = slower, because of stops)
  wait   = average minutes waiting for the vehicle to fill/arrive
*/
const VEHICLES = {
  jeepney:    { label: 'Jeepney',  icon: '🚐', base: 13, baseKm: 4, perKm: 1.8, speed: 1.35, wait: 8 },
  bus:        { label: 'Bus',      icon: '🚌', base: 15, baseKm: 5, perKm: 2.2, speed: 1.3,  wait: 12 },
  multicab:   { label: 'Multicab', icon: '🛻', base: 13, baseKm: 4, perKm: 2.0, speed: 1.3,  wait: 8 },
  van:        { label: 'Van',      icon: '🚙', base: 30, baseKm: 5, perKm: 2.5, speed: 1.1,  wait: 10 },
  motorcycle: { label: 'Motorcycle', icon: '🏍️', base: 20, baseKm: 2, perKm: 10,  speed: 0.9,  wait: 3 },
  tricycle:   { label: '3-wheel car', icon: '🛺', base: 15, baseKm: 2, perKm: 6,  speed: 1.6,  wait: 3 }
};
// Keep a clean copy of the defaults so they can be restored.
const DEFAULT_RATES = JSON.parse(JSON.stringify(VEHICLES));

// A few quick picks (approximate; drag the pin to adjust).
const PRESETS = [
  { name: 'Tankulan (Poblacion)', lat: 8.3694, lng: 124.8650 },
  { name: 'Damilag',              lat: 8.3869, lng: 124.8044 },
  { name: 'Camp Phillips',        lat: 8.3880, lng: 124.7770 },
  { name: 'Alae',                 lat: 8.4140, lng: 124.7660 },
  { name: 'Dahilayan',            lat: 8.2220, lng: 124.8960 }
];

/* ---------- State ---------- */
const state = {
  from: null,            // { lat, lng, label }
  to: null,
  pick: null,            // 'from' | 'to' | null
  vehicle: 'jeepney',
  route: null,           // { km, driveMin, coords, approx }
  weather: null,         // normalized weather
  timer: { startedAt: null, intervalId: null, elapsedMs: 0 },
  actualMin: null,       // set after the timer is stopped
  searchSeq: 0
};

/* ---------- DOM helpers ---------- */
const $ = (id) => document.getElementById(id);
const el = {
  fromInput: $('fromInput'), toInput: $('toInput'),
  suggest: $('suggest'), hint: $('hint'),
  sbFrom: $('sbFrom'), sbTo: $('sbTo'),
  vehicles: $('vehicles'), discount: $('discount'),
  result: $('result'), rFare: $('rFare'), rTime: $('rTime'), rDist: $('rDist'), rBreak: $('rBreak'),
  timerBtn: $('timerBtn'), timerDisplay: $('timerDisplay'), saveBtn: $('saveBtn'),
  weather: $('weather'),
  logBody: $('logBody'), logEmpty: $('logEmpty'), totals: $('totals'), logTable: $('logTable'),
  rateBody: $('rateBody'), wxKey: $('wxKey'), mapBanner: $('mapBanner')
};

function escapeHtml(str) {
  return String(str).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

const peso = (n) => '₱' + Number(n).toLocaleString('en-PH', { minimumFractionDigits: 0, maximumFractionDigits: 2 });

function fmtMin(totalMin) {
  const m = Math.max(0, Math.round(totalMin));
  if (m < 60) return m + ' min';
  const h = Math.floor(m / 60);
  const r = m % 60;
  return h + ' h ' + String(r).padStart(2, '0') + ' min';
}

function shortName(label) {
  return (label || '').split(',')[0].trim() || label || '';
}

function safeStorage() {
  try {
    const k = '__t';
    localStorage.setItem(k, '1');
    localStorage.removeItem(k);
    return localStorage;
  } catch (e) {
    return null;
  }
}
const store = safeStorage();
const load = (key, fallback) => {
  try { return store ? JSON.parse(store.getItem(key)) ?? fallback : fallback; } catch (e) { return fallback; }
};
const save = (key, value) => { if (store) store.setItem(key, JSON.stringify(value)); };

/* =====================================================================
   MAP
   ===================================================================== */
const map = L.map('map', { zoomControl: true }).setView(CENTER, 12);

L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
  maxZoom: 19,
  attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
}).addTo(map);

const markers = { from: null, to: null };
let routeLine = null;

function pinIcon(letter, cls) {
  return L.divIcon({
    className: '',
    html: '<div class="pin ' + cls + '"><span>' + letter + '</span></div>',
    iconSize: [30, 30],
    iconAnchor: [15, 30]
  });
}

function placeMarker(which) {
  const p = state[which];
  if (!p) return;
  if (markers[which]) {
    markers[which].setLatLng([p.lat, p.lng]);
    return;
  }
  const m = L.marker([p.lat, p.lng], {
    draggable: true,
    icon: pinIcon(which === 'from' ? 'A' : 'B', which === 'from' ? 'a' : 'b'),
    title: which === 'from' ? 'Start (drag to move)' : 'Destination (drag to move)'
  }).addTo(map);
  m.on('dragend', () => {
    const ll = m.getLatLng();
    setPoint(which, ll.lat, ll.lng);
  });
  markers[which] = m;
}

map.on('click', (e) => {
  if (!state.pick) return;
  const which = state.pick;
  setPickMode(null);
  setPoint(which, e.latlng.lat, e.latlng.lng);
});

function setPickMode(which) {
  state.pick = which;
  document.querySelectorAll('[data-pick]').forEach((b) => b.classList.toggle('active', b.dataset.pick === which));
  map.getContainer().style.cursor = which ? 'crosshair' : '';
  if (which) {
    el.mapBanner.hidden = false;
    el.mapBanner.textContent = 'Tap the map to set ' + (which === 'from' ? 'your start (A)' : 'your destination (B)');
  } else {
    el.mapBanner.hidden = true;
  }
}

/* =====================================================================
   POINTS: set / search / reverse geocode
   ===================================================================== */
async function setPoint(which, lat, lng, label) {
  const coordLabel = lat.toFixed(5) + ', ' + lng.toFixed(5);
  state[which] = { lat, lng, label: label || coordLabel };
  (which === 'from' ? el.fromInput : el.toInput).value = state[which].label;
  placeMarker(which);
  updateSignboard();
  hideSuggest();

  if (!label) {
    // Name the spot after a pin is dropped or dragged.
    const name = await reverseGeocode(lat, lng);
    // Make sure the pin hasn't moved on in the meantime.
    const cur = state[which];
    if (name && cur && cur.lat === lat && cur.lng === lng) {
      cur.label = name;
      (which === 'from' ? el.fromInput : el.toInput).value = name;
      updateSignboard();
    }
  }

  if (which === 'from' || !state.weather) fetchWeather(lat, lng);
  if (state.from && state.to) calcRoute();
  else map.panTo([lat, lng]);
}

async function reverseGeocode(lat, lng) {
  try {
    const url = 'https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=17&lat=' + lat + '&lon=' + lng;
    const res = await fetch(url, { headers: { 'Accept': 'application/json' } });
    if (!res.ok) return null;
    const data = await res.json();
    const a = data.address || {};
    const parts = [a.road || a.neighbourhood || a.hamlet || a.suburb || a.village, a.city_district || a.town || a.municipality || a.county].filter(Boolean);
    return parts.length ? parts.join(', ') : (data.display_name || '').split(',').slice(0, 2).join(',').trim() || null;
  } catch (e) {
    return null;
  }
}

async function searchPlaces(which) {
  const input = which === 'from' ? el.fromInput : el.toInput;
  const q = input.value.trim();
  if (!q) { hideSuggest(); return; }

  const seq = ++state.searchSeq;
  const lower = q.toLowerCase();
  const local = PRESETS.filter((p) => p.name.toLowerCase().includes(lower))
    .map((p) => ({ name: p.name, sub: 'Quick pick (approximate)', lat: p.lat, lng: p.lng }));

  showSuggest(which, local, 'Searching…');

  try {
    const url = 'https://nominatim.openstreetmap.org/search?format=jsonv2&limit=6&countrycodes=ph&viewbox=' +
      BOUNDS_VIEWBOX + '&q=' + encodeURIComponent(q + ' Manolo Fortich');
    const res = await fetch(url, { headers: { 'Accept': 'application/json' } });
    if (!res.ok) throw new Error('Search failed');
    const data = await res.json();
    if (seq !== state.searchSeq) return; // a newer search is running
    const remote = data.map((d) => ({
      name: d.display_name.split(',').slice(0, 2).join(',').trim(),
      sub: d.display_name.split(',').slice(2, 4).join(',').trim(),
      lat: parseFloat(d.lat), lng: parseFloat(d.lon)
    }));
    showSuggest(which, local.concat(remote), remote.length || local.length ? '' : 'No matches. Try another spelling or pick on the map.');
  } catch (e) {
    if (seq !== state.searchSeq) return;
    showSuggest(which, local, local.length ? '' : 'Search is unavailable right now. Pick the place on the map instead.');
  }
}

function showSuggest(which, items, note) {
  el.suggest.innerHTML = '';
  items.forEach((it) => {
    const li = document.createElement('li');
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.innerHTML = escapeHtml(it.name) + (it.sub ? '<small>' + escapeHtml(it.sub) + '</small>' : '');
    btn.addEventListener('click', () => setPoint(which, it.lat, it.lng, it.name));
    li.appendChild(btn);
    el.suggest.appendChild(li);
  });
  if (note) {
    const li = document.createElement('li');
    li.innerHTML = '<button type="button" disabled>' + escapeHtml(note) + '</button>';
    el.suggest.appendChild(li);
  }
  el.suggest.hidden = !el.suggest.children.length;
}

function hideSuggest() {
  el.suggest.hidden = true;
  el.suggest.innerHTML = '';
}

function updateSignboard() {
  el.sbFrom.textContent = state.from ? shortName(state.from.label) : 'Pick a start';
  el.sbTo.textContent = state.to ? shortName(state.to.label) : 'Pick a destination';
}

/* =====================================================================
   ROUTING (OSRM public server)
   ===================================================================== */
function haversineKm(a, b) {
  const R = 6371;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(x));
}

async function calcRoute() {
  if (!state.from || !state.to) return;
  stopTimer(true);
  state.actualMin = null;

  const f = state.from, t = state.to;
  el.hint.textContent = 'Finding the best road route…';

  let route;
  try {
    const url = 'https://router.project-osrm.org/route/v1/driving/' +
      f.lng + ',' + f.lat + ';' + t.lng + ',' + t.lat + '?overview=full&geometries=geojson';
    const res = await fetch(url);
    if (!res.ok) throw new Error('Routing failed');
    const data = await res.json();
    if (!data.routes || !data.routes.length) throw new Error('No route');
    const r = data.routes[0];
    route = {
      km: r.distance / 1000,
      driveMin: r.duration / 60,
      coords: r.geometry.coordinates.map((c) => [c[1], c[0]]),
      approx: false
    };
    el.hint.textContent = 'Route found. Pick a vehicle to compare fare and time.';
  } catch (e) {
    // Fallback: straight-line distance x 1.35 road factor, 25 km/h car speed.
    const km = haversineKm(f, t) * 1.35;
    route = {
      km,
      driveMin: (km / 25) * 60,
      coords: [[f.lat, f.lng], [t.lat, t.lng]],
      approx: true
    };
    el.hint.textContent = 'The routing service did not respond, so distance is estimated from a straight line.';
  }

  state.route = route;
  drawRoute();
  renderVehicles();
  renderResult();
}

function drawRoute() {
  if (routeLine) map.removeLayer(routeLine);
  const r = state.route;
  routeLine = L.polyline(r.coords, {
    color: '#1d4a38',
    weight: 6,
    opacity: 0.9,
    dashArray: r.approx ? '8 10' : null
  }).addTo(map);
  map.fitBounds(routeLine.getBounds(), { padding: [50, 50] });
}

function clearRoute() {
  stopTimer(true);
  state.from = state.to = state.route = null;
  state.actualMin = null;
  ['from', 'to'].forEach((w) => { if (markers[w]) { map.removeLayer(markers[w]); markers[w] = null; } });
  if (routeLine) { map.removeLayer(routeLine); routeLine = null; }
  el.fromInput.value = '';
  el.toInput.value = '';
  el.result.hidden = true;
  el.hint.textContent = 'Search, or tap 📍 then tap the map. You can also drag the A and B pins.';
  updateSignboard();
  renderVehicles();
  map.setView(CENTER, 12);
}

/* =====================================================================
   FARE + TIME
   ===================================================================== */
function weatherFactor() {
  const w = state.weather;
  if (!w) return { f: 1, note: '' };
  if (w.precip >= 2.5) return { f: 1.25, note: 'Heavy rain: expect about 25% longer trips.' };
  if (w.precip > 0)    return { f: 1.1,  note: 'Light rain: expect about 10% longer trips.' };
  return { f: 1, note: '' };
}

function estimate(key) {
  const v = VEHICLES[key];
  const r = state.route;
  if (!r) return null;

  const extraKm = Math.max(0, r.km - v.baseKm);
  let fare = v.base + extraKm * v.perKm;
  if (el.discount.checked) fare *= 0.8;
  fare = Math.ceil(fare); // fares are rounded up to the next peso

  const wf = weatherFactor().f;
  const rideMin = r.driveMin * v.speed * wf;
  return { fare, rideMin, totalMin: rideMin + v.wait, wait: v.wait };
}

function renderVehicles() {
  const estimates = {};
  Object.keys(VEHICLES).forEach((k) => (estimates[k] = estimate(k)));

  let cheapest = null, fastest = null;
  if (state.route) {
    cheapest = Object.keys(estimates).reduce((a, b) => (estimates[a].fare <= estimates[b].fare ? a : b));
    fastest = Object.keys(estimates).reduce((a, b) => (estimates[a].totalMin <= estimates[b].totalMin ? a : b));
  }

  el.vehicles.innerHTML = '';
  Object.entries(VEHICLES).forEach(([key, v]) => {
    const e = estimates[key];
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'veh';
    btn.setAttribute('role', 'radio');
    btn.setAttribute('aria-checked', String(state.vehicle === key));
    btn.dataset.key = key;
    btn.innerHTML =
      (e && key === cheapest ? '<span class="veh-tag">Cheapest</span>' : '') +
      (e && key === fastest ? '<span class="veh-tag fast">Fastest</span>' : '') +
      '<span class="veh-top"><span class="veh-icon" aria-hidden="true">' + v.icon + '</span>' + escapeHtml(v.label) + '</span>' +
      '<span class="veh-fare">' + (e ? peso(e.fare) : peso(v.base) + '+') + '</span>' +
      '<span class="veh-time">' + (e ? fmtMin(e.totalMin) : 'from ' + peso(v.base) + ' base') + '</span>';
    btn.addEventListener('click', () => {
      state.vehicle = key;
      state.actualMin = null;
      stopTimer(true);
      renderVehicles();
      renderResult();
    });
    el.vehicles.appendChild(btn);
  });
}

function renderResult() {
  const e = estimate(state.vehicle);
  if (!e) { el.result.hidden = true; return; }
  const v = VEHICLES[state.vehicle];
  el.result.hidden = false;
  el.rFare.textContent = peso(e.fare);
  el.rTime.textContent = fmtMin(e.totalMin);
  el.rDist.textContent = state.route.km.toFixed(1) + ' km';

  const wx = weatherFactor().note;
  el.rBreak.textContent =
    v.label + ': ' + fmtMin(e.rideMin) + ' riding + about ' + e.wait + ' min waiting.' +
    (el.discount.checked ? ' 20% discount applied.' : '') +
    (state.route.approx ? ' Distance is approximate.' : '') +
    (wx ? ' ' + wx : '');
}

/* =====================================================================
   RIDE TIMER (track the real commute time)
   ===================================================================== */
function formatClock(ms) {
  const s = Math.floor(ms / 1000);
  const mm = String(Math.floor(s / 60)).padStart(2, '0');
  const ss = String(s % 60).padStart(2, '0');
  return mm + ':' + ss;
}

function tick() {
  state.timer.elapsedMs = Date.now() - state.timer.startedAt;
  el.timerDisplay.textContent = formatClock(state.timer.elapsedMs);
}

function startTimer() {
  state.timer.startedAt = Date.now();
  state.timer.elapsedMs = 0;
  state.actualMin = null;
  state.timer.intervalId = setInterval(tick, 1000);
  el.timerBtn.textContent = 'Stop ride';
  el.timerBtn.classList.add('stop');
  tick();
}

function stopTimer(reset) {
  if (state.timer.intervalId) {
    clearInterval(state.timer.intervalId);
    state.timer.intervalId = null;
    if (!reset) state.actualMin = state.timer.elapsedMs / 60000;
  }
  if (reset) {
    state.timer.elapsedMs = 0;
    el.timerDisplay.textContent = '00:00';
  }
  el.timerBtn.textContent = 'Start ride';
  el.timerBtn.classList.remove('stop');
}

el.timerBtn.addEventListener('click', () => {
  if (state.timer.intervalId) stopTimer(false);
  else startTimer();
});

/* =====================================================================
   WEATHER (WeatherAPI.com if a key is saved, otherwise Open-Meteo)
   ===================================================================== */
function emojiForText(text, isDay = true) {
  const t = (text || '').toLowerCase();
  if (/thunder|storm/.test(t)) return '⛈️';
  if (/rain|drizzle|shower/.test(t)) return '🌧️';
  if (/snow|sleet|ice/.test(t)) return '❄️';
  if (/fog|mist|haze/.test(t)) return '🌫️';
  if (/overcast|cloud/.test(t)) return /partly/.test(t) ? '⛅' : '☁️';
  return isDay ? '☀️' : '🌙';
}

const WMO = {
  0: 'Clear sky', 1: 'Mostly clear', 2: 'Partly cloudy', 3: 'Overcast',
  45: 'Fog', 48: 'Fog', 51: 'Light drizzle', 53: 'Drizzle', 55: 'Heavy drizzle',
  61: 'Light rain', 63: 'Rain', 65: 'Heavy rain', 80: 'Rain showers', 81: 'Rain showers', 82: 'Violent showers',
  95: 'Thunderstorm', 96: 'Thunderstorm with hail', 99: 'Thunderstorm with hail'
};

async function fetchWeather(lat, lng) {
  const key = (load('mf_wxkey', '') || '').trim();
  try {
    state.weather = key ? await fromWeatherApi(lat, lng, key) : await fromOpenMeteo(lat, lng);
  } catch (e) {
    if (key) {
      // Bad key or network problem: fall back to the keyless service.
      try {
        state.weather = await fromOpenMeteo(lat, lng);
        state.weather.note = 'WeatherAPI.com did not respond (check your key), so Open-Meteo is shown.';
      } catch (e2) { state.weather = null; }
    } else {
      state.weather = null;
    }
  }
  renderWeather();
  if (state.route) { renderVehicles(); renderResult(); }
}

async function fromWeatherApi(lat, lng, key) {
  const url = 'https://api.weatherapi.com/v1/current.json?key=' + encodeURIComponent(key) + '&q=' + lat + ',' + lng;
  const res = await fetch(url);
  if (!res.ok) throw new Error('WeatherAPI error');
  const d = await res.json();
  const c = d.current;
  return {
    source: 'WeatherAPI.com',
    place: d.location ? d.location.name : '',
    temp: c.temp_c,
    feels: c.feelslike_c,
    desc: c.condition.text,
    emoji: emojiForText(c.condition.text, c.is_day === 1),
    precip: c.precip_mm || 0,
    wind: c.wind_kph,
    humidity: c.humidity
  };
}

async function fromOpenMeteo(lat, lng) {
  const url = 'https://api.open-meteo.com/v1/forecast?latitude=' + lat + '&longitude=' + lng +
    '&current=temperature_2m,apparent_temperature,relative_humidity_2m,precipitation,weather_code,wind_speed_10m,is_day&timezone=auto';
  const res = await fetch(url);
  if (!res.ok) throw new Error('Open-Meteo error');
  const d = await res.json();
  const c = d.current;
  const desc = WMO[c.weather_code] || 'Unknown';
  return {
    source: 'Open-Meteo',
    place: '',
    temp: c.temperature_2m,
    feels: c.apparent_temperature,
    desc,
    emoji: emojiForText(desc, c.is_day === 1),
    precip: c.precipitation || 0,
    wind: c.wind_speed_10m,
    humidity: c.relative_humidity_2m
  };
}

function renderWeather() {
  const w = state.weather;
  if (!w) {
    el.weather.textContent = 'Weather is unavailable right now. Trip times assume dry roads.';
    return;
  }
  const note = weatherFactor().note;
  el.weather.innerHTML =
    '<div class="wx-icon" aria-hidden="true">' + w.emoji + '</div>' +
    '<div style="flex:1">' +
      '<div class="wx-temp">' + Math.round(w.temp) + '°C</div>' +
      '<div>' + escapeHtml(w.desc) + '</div>' +
      '<div class="wx-meta">Feels ' + Math.round(w.feels) + '°C · Wind ' + Math.round(w.wind) + ' km/h · Humidity ' + Math.round(w.humidity) + '%</div>' +
      '<div class="wx-meta">Near ' + (state.from ? 'your start' : 'Manolo Fortich') + ' · ' + escapeHtml(w.source) + '</div>' +
      (note ? '<div class="wx-note">' + escapeHtml(note) + '</div>' : '') +
      (w.note ? '<div class="wx-note">' + escapeHtml(w.note) + '</div>' : '') +
    '</div>';
}

/* =====================================================================
   TRIP LOG
   ===================================================================== */
let log = load('mf_log', []);

function saveTrip() {
  const e = estimate(state.vehicle);
  if (!e || !state.from || !state.to) return;
  if (state.timer.intervalId) stopTimer(false); // finish a running timer first

  const actual = state.actualMin;
  log.unshift({
    id: Date.now(),
    date: new Date().toISOString(),
    from: shortName(state.from.label),
    to: shortName(state.to.label),
    vehicle: state.vehicle,
    km: Number(state.route.km.toFixed(1)),
    fare: e.fare,
    estMin: Math.round(e.totalMin),
    actualMin: actual != null ? Math.max(1, Math.round(actual)) : null,
    weather: state.weather ? state.weather.desc : ''
  });
  save('mf_log', log);
  stopTimer(true);
  state.actualMin = null;
  renderLog();
  el.saveBtn.textContent = 'Saved ✓';
  setTimeout(() => (el.saveBtn.textContent = 'Save this trip'), 1400);
}

function renderLog() {
  el.logBody.innerHTML = '';
  el.logEmpty.hidden = log.length > 0;
  el.logTable.hidden = log.length === 0;

  log.forEach((t) => {
    const v = VEHICLES[t.vehicle] || { label: t.vehicle, icon: '' };
    const d = new Date(t.date);
    const when = d.toLocaleDateString('en-PH', { month: 'short', day: 'numeric' }) + ' ' +
      d.toLocaleTimeString('en-PH', { hour: 'numeric', minute: '2-digit' });
    const tr = document.createElement('tr');
    tr.innerHTML =
      '<td>' + escapeHtml(t.from) + ' → ' + escapeHtml(t.to) + '<div class="sub">' + escapeHtml(when) + ' · ' + t.km + ' km</div></td>' +
      '<td>' + v.icon + ' ' + escapeHtml(v.label) + '</td>' +
      '<td class="num">' + fmtMin(t.actualMin != null ? t.actualMin : t.estMin) +
        '<div class="sub">' + (t.actualMin != null ? 'timed' : 'estimate') + '</div></td>' +
      '<td class="num">' + peso(t.fare) + '</td>' +
      '<td><button class="del" aria-label="Delete this trip" data-del="' + t.id + '">✕</button></td>';
    el.logBody.appendChild(tr);
  });

  const spent = log.reduce((s, t) => s + t.fare, 0);
  const mins = log.reduce((s, t) => s + (t.actualMin != null ? t.actualMin : t.estMin), 0);
  el.totals.innerHTML = log.length
    ? '<span><strong>' + log.length + '</strong> trips</span><span><strong>' + peso(spent) + '</strong> spent</span><span><strong>' + fmtMin(mins) + '</strong> commuting</span>'
    : '';
}

el.logBody.addEventListener('click', (ev) => {
  const btn = ev.target.closest('[data-del]');
  if (!btn) return;
  log = log.filter((t) => String(t.id) !== btn.dataset.del);
  save('mf_log', log);
  renderLog();
});

$('clearLog').addEventListener('click', () => {
  if (log.length && confirm('Delete all saved trips?')) {
    log = [];
    save('mf_log', log);
    renderLog();
  }
});

/* =====================================================================
   SETTINGS: editable fare rates + WeatherAPI key
   ===================================================================== */
function loadSavedRates() {
  const saved = load('mf_rates', null);
  if (!saved) return;
  Object.keys(VEHICLES).forEach((k) => {
    if (saved[k]) {
      ['base', 'baseKm', 'perKm'].forEach((f) => {
        if (typeof saved[k][f] === 'number') VEHICLES[k][f] = saved[k][f];
      });
    }
  });
}

function renderRates() {
  el.rateBody.innerHTML = '';
  Object.entries(VEHICLES).forEach(([key, v]) => {
    const tr = document.createElement('tr');
    tr.innerHTML =
      '<td>' + v.icon + ' ' + escapeHtml(v.label) + '</td>' +
      ['base', 'baseKm', 'perKm'].map((f) =>
        '<td><input type="number" min="0" step="0.1" value="' + v[f] + '" data-key="' + key + '" data-field="' + f + '" aria-label="' + escapeHtml(v.label) + ' ' + f + '" /></td>'
      ).join('');
    el.rateBody.appendChild(tr);
  });
}

el.rateBody.addEventListener('input', (ev) => {
  const inp = ev.target;
  if (!inp.dataset.key) return;
  const val = parseFloat(inp.value);
  if (Number.isNaN(val) || val < 0) return;
  VEHICLES[inp.dataset.key][inp.dataset.field] = val;
  const toSave = {};
  Object.keys(VEHICLES).forEach((k) => (toSave[k] = { base: VEHICLES[k].base, baseKm: VEHICLES[k].baseKm, perKm: VEHICLES[k].perKm }));
  save('mf_rates', toSave);
  renderVehicles();
  renderResult();
});

$('resetRates').addEventListener('click', () => {
  Object.keys(VEHICLES).forEach((k) => {
    ['base', 'baseKm', 'perKm'].forEach((f) => (VEHICLES[k][f] = DEFAULT_RATES[k][f]));
  });
  if (store) store.removeItem('mf_rates');
  renderRates();
  renderVehicles();
  renderResult();
});

$('saveKey').addEventListener('click', () => {
  save('mf_wxkey', el.wxKey.value.trim());
  const p = state.from || { lat: CENTER[0], lng: CENTER[1] };
  fetchWeather(p.lat, p.lng);
});

/* =====================================================================
   EVENTS
   ===================================================================== */
document.querySelectorAll('[data-search]').forEach((b) =>
  b.addEventListener('click', () => searchPlaces(b.dataset.search)));

document.querySelectorAll('[data-pick]').forEach((b) =>
  b.addEventListener('click', () => setPickMode(state.pick === b.dataset.pick ? null : b.dataset.pick)));

[['from', el.fromInput], ['to', el.toInput]].forEach(([which, input]) => {
  input.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') { ev.preventDefault(); searchPlaces(which); }
    if (ev.key === 'Escape') hideSuggest();
  });
});

document.addEventListener('keydown', (ev) => { if (ev.key === 'Escape') setPickMode(null); });

$('swapBtn').addEventListener('click', () => {
  if (!state.from || !state.to) return;
  [state.from, state.to] = [state.to, state.from];
  el.fromInput.value = state.from.label;
  el.toInput.value = state.to.label;
  placeMarker('from');
  placeMarker('to');
  updateSignboard();
  calcRoute();
});

$('resetBtn').addEventListener('click', clearRoute);
el.discount.addEventListener('change', () => { renderVehicles(); renderResult(); });
el.saveBtn.addEventListener('click', saveTrip);

/* =====================================================================
   INIT
   ===================================================================== */
loadSavedRates();
el.wxKey.value = load('mf_wxkey', '') || '';
renderRates();
renderVehicles();
renderLog();
updateSignboard();
fetchWeather(CENTER[0], CENTER[1]);

// Leaflet needs a nudge when the layout settles (mobile/resizes).
window.addEventListener('resize', () => map.invalidateSize());
setTimeout(() => map.invalidateSize(), 200);