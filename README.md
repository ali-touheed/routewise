# Routewise — Weather-Aware Truck Routing

Routewise helps truck drivers and dispatchers choose the safest route among up to three alternatives by combining **real-time hourly weather forecasts**, **cargo load weight rules**, and **travel time**.

## Architecture

- **Frontend (`/src`)**: React + Vite + TypeScript + Tailwind CSS with Google Maps Satellite hybrid view, custom 60 fps canvas weather heatmap (`0–48h` forecast preview slider), route comparison table, live traffic/road alerts, and full-screen real-time GPS navigation with a 3D DAF XF105 truck model.
- **Django Backend (`/backend`)**: Complete **Django 5 + Django REST Framework** API implementing geocoding, routing, checkpoint sampling, batched Open-Meteo weather fetching with caching, pure deterministic risk classification, lexicographic route ranking, and unit tests.
- **Hosted Preview Adapter (`server.ts`)**: Express wrapper serving the same API contract inside Node.js-only preview hosts (where Django cannot run natively).

## API Endpoints

| Method & Path | Purpose |
| --- | --- |
| `GET /api/health` | Health check (`{"status": "ok"}`) |
| `GET /api/geocode?q=...` | Global place autocomplete suggestions (Nominatim, cached 1 hr) |
| `GET /api/reverse-geocode?lat=...&lng=...` | Reverse-geocode coordinates for current GPS origin |
| `POST /api/analyze` | Returns up to 3 scored & ranked routes, checkpoints, ETAs, and recommendation |
| `POST /api/heatmap` | Returns 0–48h hourly weather grid around the trip corridor |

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

Routes are sorted in a strict lexicographic priority order — **no blended weighted score** is used, so an earlier rule always wins:

0. **No Travel check (safety first):** Any route with one or more No Travel checkpoints (`wind ≥ 55 mph`, `45–54 mph + >30,000 lb`, `rain > 1.00 in/hr`, or `snow > 3.0 in/hr`) is ranked below all safe routes. If every route has No Travel, the option with the fewest No Travel miles is ranked #1 with a warning banner.
1. **Fewest Severe miles** (`0.5 mi` tie tolerance).
2. **Fewest High miles** (`0.5 mi` tie tolerance).
3. **Lowest Average Risk score** — mileage-weighted mean of checkpoint scores (`Low=0, Moderate=1, High=2, Severe=3, No Travel=4`, `0.01` tie tolerance).
4. **Shortest travel time** (final tie-breaker).

The #1 route receives the **Recommended** badge with a plain-language one-sentence explanation (e.g., Severe/High miles compared against the runner-up and minutes slower than the fastest route).

## Assumptions & Edge Cases

- Checkpoints are sampled along cumulative haversine polyline distance at **10 / 25 / 50 mi** intervals, always including origin and destination. Segment mileage uses midpoint-to-midpoint stretches so totals match the full route distance.
- Each checkpoint uses the forecast hour closest to its estimated arrival time (ETA).
- Missing weather points are marked **Unknown**, trigger a warning, and are excluded from average risk scores rather than treated as Low.
- Past departure times are clamped to the current UTC time.

## Running Locally

### Django Backend (`/backend`)
```bash
cd backend
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env
python3 manage.py runserver 8000
```

Run backend unit tests (works even with stdlib `python3`):
```bash
cd backend
python3 -m unittest discover -s api/tests -v
```

### React Frontend
```bash
npm install
npm run dev
```

Run TypeScript unit tests (risk engine, sampling, recommender):
```bash
npx tsx src/lib/riskEngine.test.ts
```

## Deployment

- **Backend (Render / Railway):** Root directory `backend`, build `pip install -r requirements.txt`, start `gunicorn routewise_backend.wsgi:application --bind 0.0.0.0:$PORT`.
- **Frontend (Vercel / Netlify):** Build `npm run build`, publish `dist`.
