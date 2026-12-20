# Routewise — Weather-Aware Truck Routing

Routewise is a full-stack **React + Django** web application that helps truck drivers and dispatchers choose the safest route among up to three alternatives by combining **real-time hourly weather forecasts**, **cargo load weight rules**, and **travel time**.

## Live Deployment

- **Frontend + API (Vercel):** https://routewise-jet.vercel.app
- **Django Backend (Railway):** https://routewise-backend-production-97bd3bcb.up.railway.app
- **Repository:** https://github.com/ali-touheed/routewise

## Architecture

- **Frontend (`/src`)**: React 19 + Vite + TypeScript + Tailwind CSS with **Leaflet** (OpenStreetMap Default, Esri Satellite, OpenTopoMap Terrain), custom 60 fps canvas weather heatmap (`0–48h` forecast preview slider with Heatmap ON/OFF switch & expandable color legend), route comparison modal, corridor alerts, and live simulation/GPS navigation mode.
- **Backend (`/backend`)**: **Django 5 + Django REST Framework** API handling global geocoding (Nominatim + Open-Meteo fallback), driving route generation (OSRM with up to 3 corridor alternatives), checkpoint sampling (`10 / 25 / 50 mi`), batched Open-Meteo hourly weather fetching at each checkpoint's ETA, deterministic risk/load classification, lexicographic route ranking, and corridor incidents.

## API Endpoints

| Method & Path | Purpose |
| --- | --- |
| `GET /api/health` | Health check (`{"status": "ok", "backend": "django"}`) |
| `GET /api/geocode?q=...` | Global place autocomplete suggestions (Nominatim + Open-Meteo fallback, cached 1 hr) |
| `GET /api/reverse-geocode?lat=...&lng=...` | Reverse-geocode coordinates for current GPS origin |
| `POST /api/analyze` | Returns up to 3 scored & ranked routes, checkpoints, ETAs, and recommendation |
| `POST /api/heatmap` | Returns 0–48h hourly weather grid around the trip corridor |
| `POST /api/incidents` | Returns weather hazards, traffic delays, and OSM construction/rest-area stops |

## Risk Rules & Load Adjustments

Boundary convention: each band includes its lower bound and excludes its upper bound, except **No Travel** which follows explicit operators.

| Condition | Low (0) | Moderate (1) | High (2) | Severe (3) | No Travel (4) |
| --- | --- | --- | --- | --- | --- |
| Wind (mph) | `< 25` | `25–34` | `35–44` | `45–54` | `≥ 55` |
| Rain (in/hr) | `< 0.10` | `0.10–0.25` | `0.25–0.50` | `0.50–1.00` | `> 1.00` |
| Snow (in/hr) | `< 0.5` | `0.5–1.0` | `1.0–2.0` | `2.0–3.0` | `> 3.0` |

**Unit conversions (Open-Meteo → US units):**
- Wind requested directly in `mph` (`wind_speed_unit=mph`), using sustained `wind_speed_10m` (`wind_gusts_10m` shown as secondary info).
- Rain: `mm/hr ÷ 25.4` → `in/hr`.
- Snowfall depth: `cm/hr ÷ 2.54` → `in/hr`.

**Load Rules (wind only; rain and snow are not load-adjusted):**
1. Wind `≥ 55 mph` → **No Travel** for any load.
2. Wind `45–54 mph` with load `> 30,000 lb` → **No Travel** (otherwise **Severe**).
3. Wind `35–44 mph` with load `> 40,000 lb` → **Severe** (otherwise **High**).

## Route Recommendation Priority Order

Routes are sorted in strict lexicographic priority order — **no blended weighted score** is used, so an earlier rule always wins:

0. **No Travel check (safety first):** Any route with one or more No Travel checkpoints (`wind ≥ 55 mph`, `45–54 mph + >30,000 lb`, `rain > 1.00 in/hr`, or `snow > 3.0 in/hr`) is ranked below all safe routes. If every route has No Travel, the option with the fewest No Travel miles is ranked #1 with a warning banner.
1. **Fewest Severe miles** (`0.5 mi` tie tolerance).
2. **Fewest High miles** (`0.5 mi` tie tolerance).
3. **Lowest Average Risk score** — mileage-weighted mean of checkpoint scores (`Low=0, Moderate=1, High=2, Severe=3, No Travel=4`, `0.01` tie tolerance).
4. **Shortest travel time** (final tie-breaker).

## Running Locally

### 1. Django Backend (`/backend`)
```bash
cd backend
python -m venv .venv
# Windows: .venv\Scripts\activate  |  macOS/Linux: source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env
python manage.py runserver 8000
```

Run backend unit tests:
```bash
cd backend
python -m unittest discover -s api/tests -v
```

### 2. React Frontend
```bash
npm install
npm run dev
```

Vite proxies `/api/*` requests to `http://127.0.0.1:8000` automatically via `vite.config.ts`.
