# Commute Time and Fare Estimator for Manolo Fortich

## Project Description
A web-based application that helps commuters, students, and residents estimate travel distance, driving time, and public transportation fares within **Manolo Fortich, Bukidnon**, while displaying live weather conditions for both the starting point and destination.

## Features
- Interactive map restricted to a 10 km (`10,000 m`) radius around Manolo Fortich.
- Three-click route workflow (select starting point, select destination, click again to start a new route).
- Road route visualization with distance (`km`) and estimated driving time (`minutes`).
- Live OpenWeather data (temperature in °C, feels-like temp, humidity, wind speed, and weather icons) with a 10-minute cache.
- Vehicle selection (**Jeepney**, **Multicab**, **Tricycle**, **Bus – Ordinary**, **Bus – Aircon**, and **Bus – Deluxe**) with automatic fare calculation.
- Sayre Highway validation requiring bus routes to stay primarily along Sayre Highway.
- Error handling for missing or invalid API keys, out-of-bounds clicks, and network issues.
- Reset route button and responsive layout with automatic dark mode support.

## Technologies Used
- **HTML (`index.html`)** – Semantic page structure and accessible form controls.
- **CSS (`styles.css`)** – Responsive CSS Grid layout, dark mode variables, and mobile styling.
- **JavaScript (`script.js`)** – Map interactions, geofencing, API requests, caching, and fare calculations.
- **Leaflet.js (`v1.9.4`)** – Interactive map, markers, popups, and route polylines.
- **OpenStreetMap** – Map tiles and geographic attribution.
- **OpenWeather API** – Real-time weather data and condition icons.
- **OSRM (Open Source Routing Machine)** – Road routing, step names, distance, and duration.

## How to Run the Project
1. Download or clone this repository.
2. Open the project folder in **Visual Studio Code**.
3. Install the **Live Server** extension if you haven't already (or open via **GitHub Pages**).
4. Open `index.html`, right-click, and select **Open with Live Server**.
5. Enter your personal **OpenWeather API key** in the input box (no API keys are stored in the source code).
6. Click two locations inside the green circle on the map to view live weather, route distance, driving time, and estimated fare.

## Limitations & Data Attribution
- **Estimates Only:** Travel time is based on OSRM road driving estimates and does not reflect real-time traffic or public transit waiting times. Fares are approximations based on configured base and per-kilometer rates and may differ from official discounted rates.
- **Data Sources:** Map data © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors | Weather data by [OpenWeather](https://openweathermap.org/) | Routing by [OSRM](https://project-osrm.org/).

## Team Contributions
- **reymarkcreation:** Initialized the repository, built the core project structure (`index.html`, `styles.css`, `script.js`), set up the Leaflet map with Manolo Fortich geofencing, integrated OpenWeather API and OSRM road routing, and implemented the initial commute time and fare estimator.
- **pilapilraime-cloud:** Added Sayre Highway bus routing rules and bus fare tiers (Ordinary, Aircon, Deluxe), refined the UI styling and color palette, cleaned up unnecessary code, and fixed layout line spacing.