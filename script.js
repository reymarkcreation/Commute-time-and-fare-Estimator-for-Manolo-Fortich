"use strict";

/* ==========================================================================
   1. CONFIGURATION & CONSTANTS
   ========================================================================== */

const MANOLO_CENTER = [8.36754, 124.86564];
const ALLOWED_RADIUS = 10000; // 10 km in meters
const CACHE_MS = 10 * 60 * 1000; // 10 minutes

const BUS_ROAD_PATTERN = /sayre/i;
const BUS_MIN_HIGHWAY_SHARE = 0.8; // 80% of route must be on Sayre Highway

const fareRates = {
  jeepney: { base: 14, perKm: 3.75 },
  multicab: { base: 14, perKm: 2 },
  tricycle: { base: 20, perKm: 5 },
  "bus-ordinary": { base: 12, perKm: 2.2 },
  "bus-aircon": { base: 12, perKm: 2.45 },
  "bus-deluxe": { base: 12, perKm: 2.6 },
};

/* ==========================================================================
   2. DOM REFERENCES & APPLICATION STATE
   ========================================================================== */

// Existing HTML elements
const apiKeyInput = document.getElementById("apiKey");
const routeInstruction = document.getElementById("routeInstruction");
const routeDetails = document.getElementById("routeDetails");
const vehicleType = document.getElementById("vehicleType");
const resetButton = document.getElementById("resetRoute");

// Dynamic weather containers inserted below #routeDetails
const weatherContainer = document.createElement("div");
weatherContainer.id = "routeWeather";
weatherContainer.style.display = "grid";
weatherContainer.style.gridTemplateColumns = "repeat(auto-fit, minmax(220px, 1fr))";
weatherContainer.style.gap = "12px";
weatherContainer.style.marginTop = "15px";

const startWeatherContainer = document.createElement("div");
startWeatherContainer.id = "startWeather";

const destinationWeatherContainer = document.createElement("div");
destinationWeatherContainer.id = "destinationWeather";

routeDetails.insertAdjacentElement("afterend", weatherContainer);
weatherContainer.append(startWeatherContainer, destinationWeatherContainer);

// Runtime state
const cache = new Map();
let startPoint = null;
let endPoint = null;
let startMarker = null;
let endMarker = null;
let routeLine = null;
let lastRoute = null;
let weatherRequestVersion = 0;
let routeRequestVersion = 0;

/* ==========================================================================
   3. MAP & GEOFENCING SETUP (Leaflet + OpenStreetMap)
   ========================================================================== */

const map = L.map("map").setView(MANOLO_CENTER, 13);

L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
  maxZoom: 19,
  attribution:
    '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
}).addTo(map);

const allowedArea = L.circle(MANOLO_CENTER, {
  radius: ALLOWED_RADIUS,
  color: "green",
  fillColor: "#22c55e",
  fillOpacity: 0.12,
  weight: 3,
}).addTo(map);

allowedArea.bindTooltip("Manolo Fortich allowed area");
map.setMaxBounds(allowedArea.getBounds());
map.setMinZoom(11);

function isInsideManoloFortich(location) {
  const distance = map.distance(MANOLO_CENTER, location);
  return distance <= ALLOWED_RADIUS;
}

/* ==========================================================================
   4. OPENWEATHER API & WEATHER CARD UI
   ========================================================================== */

function textElement(tag, content) {
  const node = document.createElement(tag);
  node.textContent = content;
  return node;
}

async function getLocationWeather(location) {
  const apiKey = apiKeyInput.value.trim();
  if (!apiKey) {
    throw new Error("Please enter your OpenWeather API key.");
  }

  const cacheId = `${location.lat.toFixed(3)}|${location.lon.toFixed(3)}|${apiKey}`;
  const saved = cache.get(cacheId);
  if (saved && Date.now() - saved.time < CACHE_MS) {
    return saved.data;
  }

  const url = new URL("https://api.openweathermap.org/data/2.5/weather");
  url.searchParams.set("lat", location.lat);
  url.searchParams.set("lon", location.lon);
  url.searchParams.set("units", "metric");
  url.searchParams.set("appid", apiKey);

  const response = await fetch(url);
  if (!response.ok) {
    if (response.status === 401) throw new Error("Invalid OpenWeather API key.");
    if (response.status === 429) throw new Error("OpenWeather request limit exceeded.");
    throw new Error(`Weather request failed: HTTP ${response.status}`);
  }

  const data = await response.json();
  if (!data.main || typeof data.main.temp !== "number") {
    throw new Error("Weather information unavailable.");
  }

  cache.set(cacheId, { time: Date.now(), data });
  return data;
}

function createWeatherCard(title, data) {
  const card = document.createElement("div");
  card.className = "weather-card";

  const description = data.weather?.[0]?.description ?? "Not available";
  const icon = data.weather?.[0]?.icon ?? "";
  const info = document.createElement("div");

  info.append(textElement("strong", title));

  if (/^\d{2}[dn]$/.test(icon)) {
    const image = document.createElement("img");
    image.src = `https://openweathermap.org/img/wn/${icon}@2x.png`;
    image.alt = description;
    card.append(image);
  }

  info.append(textElement("div", description));
  info.append(textElement("div", `Temperature: ${data.main.temp.toFixed(1)} °C`));
  info.append(textElement("div", `Feels like: ${data.main.feels_like.toFixed(1)} °C`));
  info.append(textElement("div", `Humidity: ${data.main.humidity}%`));
  info.append(textElement("div", `Wind: ${data.wind?.speed ?? "N/A"} m/s`));

  card.append(info);
  return card;
}

async function showLocationWeather(location, title, marker, target) {
  target.textContent = "Loading weather...";

  try {
    const data = await getLocationWeather(location);
    target.replaceChildren(createWeatherCard(title, data));

    const popup = document.createElement("div");
    popup.append(textElement("strong", title));
    popup.append(
      textElement(
        "p",
        `${data.main.temp.toFixed(1)} °C - ${data.weather?.[0]?.description ?? "Unknown"}`,
      ),
    );
    popup.append(textElement("p", `Humidity: ${data.main.humidity}%`));
    marker.bindPopup(popup);
  } catch (error) {
    target.textContent = error.message;
    marker.bindPopup(`${title}: Weather unavailable.`);
  }
}

/* ==========================================================================
   5. ROUTING, SAYRE HIGHWAY BUS RULES & FARE CALCULATION
   ========================================================================== */

function calculateFare(distanceKm) {
  const rate = fareRates[vehicleType.value];
  if (!rate || (rate.base === 0 && rate.perKm === 0)) {
    return null;
  }
  return rate.base + distanceKm * rate.perKm;
}

function isBus() {
  return vehicleType.value.startsWith("bus-");
}

function getHighwayShare(route) {
  const steps = route.legs.flatMap((leg) => leg.steps);
  const total = steps.reduce((sum, step) => sum + step.distance, 0);
  if (total === 0) return 0;

  const onHighway = steps
    .filter((step) => BUS_ROAD_PATTERN.test(step.name || ""))
    .reduce((sum, step) => sum + step.distance, 0);

  return onHighway / total;
}

function rejectBusRoute(message) {
  if (routeLine) {
    map.removeLayer(routeLine);
    routeLine = null;
  }
  lastRoute = null;
  routeInstruction.textContent = message;
  routeDetails.replaceChildren(
    textElement("p", "No bus route available for these points."),
  );
}

function displayRouteInformation(route) {
  const distanceKm = route.distance / 1000;
  const travelMinutes = Math.ceil(route.duration / 60);
  const estimatedFare = calculateFare(distanceKm);

  routeDetails.replaceChildren(
    textElement("h3", "Route Information"),
    textElement("p", `Transportation: ${vehicleType.selectedOptions[0].textContent}`),
    textElement("p", `Distance: ${distanceKm.toFixed(2)} km`),
    textElement("p", `Estimated driving time: ${travelMinutes} minutes`),
    textElement(
      "p",
      estimatedFare === null
        ? "Estimated fare: Not configured"
        : `Estimated fare: ₱${Math.round(estimatedFare)}`,
    ),
  );

  if (isBus()) {
    routeDetails.append(textElement("p", "Bus route: Sayre Highway only"));
  }

  routeDetails.append(
    textElement(
      "small",
      "Travel time is based on road routing, not actual public transportation schedules or traffic.",
    ),
  );
}

async function findCommuteRoute() {
  if (!startPoint || !endPoint) return;

  const requestId = ++routeRequestVersion;
  routeInstruction.textContent = "Calculating route...";

  try {
    const url =
      `https://router.project-osrm.org/route/v1/driving/` +
      `${startPoint.lon},${startPoint.lat};` +
      `${endPoint.lon},${endPoint.lat}` +
      `?overview=full&geometries=geojson&steps=true`;

    const response = await fetch(url);
    if (!response.ok) {
      throw new Error("Unable to calculate route.");
    }

    const data = await response.json();
    if (requestId !== routeRequestVersion) return;

    if (data.code !== "Ok" || !data.routes || data.routes.length === 0) {
      throw new Error("No road route found.");
    }

    const route = data.routes[0];

    if (isBus() && getHighwayShare(route) < BUS_MIN_HIGHWAY_SHARE) {
      rejectBusRoute(
        "Buses only travel on Sayre Highway. Choose a start and destination along the highway.",
      );
      return;
    }

    lastRoute = route;

    const coordinates = route.geometry.coordinates.map((point) => [
      point[1],
      point[0],
    ]);

    if (routeLine) {
      map.removeLayer(routeLine);
    }

    routeLine = L.polyline(coordinates, {
      color: "#2563eb",
      weight: 6,
      opacity: 0.85,
    }).addTo(map);

    map.fitBounds(routeLine.getBounds(), {
      padding: [40, 40],
      maxZoom: 15,
    });

    displayRouteInformation(route);
    routeInstruction.textContent = "Route successfully calculated!";
  } catch (error) {
    if (requestId !== routeRequestVersion) return;
    lastRoute = null;
    routeInstruction.textContent = error.message;
    routeDetails.textContent = error.message;
  }
}

/* ==========================================================================
   6. USER INTERACTIONS & RESET LOGIC
   ========================================================================== */

function resetRouteSelection() {
  weatherRequestVersion++;
  routeRequestVersion++;

  startPoint = null;
  endPoint = null;
  lastRoute = null;

  if (startMarker) map.removeLayer(startMarker);
  if (endMarker) map.removeLayer(endMarker);
  if (routeLine) map.removeLayer(routeLine);

  startMarker = null;
  endMarker = null;
  routeLine = null;

  startWeatherContainer.replaceChildren();
  destinationWeatherContainer.replaceChildren();
}

map.on("click", async function (event) {
  const selectedLocation = {
    lat: event.latlng.lat,
    lon: event.latlng.lng,
  };

  if (!isInsideManoloFortich(event.latlng)) {
    routeInstruction.textContent =
      "Outside Manolo Fortich! Please select a location inside the green circle.";
    return;
  }

  // Click 1 (or Click 3 after resetting): Set Starting Point
  if (!startPoint || endPoint) {
    if (endPoint) resetRouteSelection();

    startPoint = selectedLocation;
    startMarker = L.marker([startPoint.lat, startPoint.lon]).addTo(map);
    startMarker.bindPopup("Starting Point").openPopup();

    routeInstruction.textContent =
      "Starting point selected. Loading its weather... Now select your destination.";

    startWeatherContainer.replaceChildren();
    destinationWeatherContainer.replaceChildren();

    const currentVersion = ++weatherRequestVersion;
    await showLocationWeather(
      startPoint,
      "Starting Point Weather",
      startMarker,
      startWeatherContainer,
    );
    if (currentVersion !== weatherRequestVersion) return;
    return;
  }

  // Click 2: Set Destination and Calculate Route
  endPoint = selectedLocation;
  endMarker = L.marker([endPoint.lat, endPoint.lon]).addTo(map);
  endMarker.bindPopup("Destination").openPopup();

  routeInstruction.textContent =
    "Destination selected. Loading destination weather...";

  const currentVersion = weatherRequestVersion;
  await showLocationWeather(
    endPoint,
    "Destination Weather",
    endMarker,
    destinationWeatherContainer,
  );
  if (currentVersion !== weatherRequestVersion) return;

  await findCommuteRoute();
});

vehicleType.addEventListener("change", function () {
  if (startPoint && endPoint) {
    findCommuteRoute();
  } else if (lastRoute) {
    displayRouteInformation(lastRoute);
  }
});

resetButton.addEventListener("click", function () {
  resetRouteSelection();

  routeInstruction.textContent =
    "Click inside the green circle to select your starting point.";

  routeDetails.replaceChildren(
    textElement("p", "Starting point: Not selected"),
    textElement("p", "Destination: Not selected"),
  );

  map.setView(MANOLO_CENTER, 13);
});
apiKeyInput.value = "";
console.log("Manolo Fortich Weather and Commute Finder is ready!");

console.log("Manolo Fortich Weather and Commute Finder is ready!");