# DEEPFREEZE

### Predict the cold. Prevent the damage. Protect what matters.

**A winter-oriented cargo protection and rescue intelligence platform that predicts cold-related damage across sensitive commodities, allocates scarce heated/insulated rescue capacity, and supports multi-organisation cold-chain operations.**

> Built for **AWS Winter Hacks 2026** | Solo Developer / Team `Nexora`
>
> **Live Dashboard (HTTPS):** https://deepfreeze-prod-frontendbucket-bifmr7z45gzd.s3.ap-south-1.amazonaws.com/index.html
>
> **Live API Gateway:** https://mckawspq7e.execute-api.ap-south-1.amazonaws.com
>
> **Demo Organisation Login:** `demo@deepfreeze.ops` / `demo123` (`ORG-DEMO`)

---

## 1. Project Overview & Problem Statement

During winter production, warehousing, and long-haul transportation, cold-sensitive goods suffer irreversible losses—not just from sub-zero freezing, but also from **chilling injury above 0°C**, **freeze–thaw cycles**, **crystallisation**, **emulsion separation**, and **cold-to-warm condensation**.

Water-based paints, construction adhesives, vaccines and biologics, tropical agricultural produce (bananas, tomatoes, mangoes), cut flowers, skincare emulsions, liquid detergents, beverages, and lithium-ion batteries all have **different cold tolerances** and **different winter damage mechanisms**.

Traditional monitoring tools treat every shipment with one generic temperature threshold and react only *after* damage occurs. **DEEPFREEZE** solves this as a single integrated decision platform:

- **Primary Focus (Winter-First):** Cold-only commodity intelligence, Monte Carlo cooling exposure forecasting, chilling vs. freezing separation, 15 winter scenarios (including realistic Indian winter corridors), and heated/insulated rescue allocation across compatible facilities.
- **Multi-Organisation Platform:** Guided onboarding for new logistics businesses, facility management, CSV shipment import wizard, authenticated telemetry ingestion (`X-API-Key`), and strict organisation-scoped tenant isolation in DynamoDB.
- **Optional Add-On Module (Heat-Sensitive Transit):** For fleets that also move refrigeration-dependent cargo vulnerable to warming or compressor failure during transit, the original **Live Dispatch (Seed 42)** warming simulator and **50-scenario Compare & Validation** benchmark remain available as an optional add-on tab.

---

## 2. Winter-Affected Commodities & Damage Mechanisms

Defined in [winter_catalog.py](backend/deepfreeze/winter_catalog.py) with **16 extensible commodity profiles across 9 categories** (custom profiles can be added at runtime via `POST /winter/commodities` without modifying the risk engine):

| Category | Representative Examples | Typical Safe Min | Key Winter Damage Mechanisms |
|---|---|---:|---|
| **Water-Based Paints & Coatings** | Latex paints, acrylic paints, water-based stains & sealants | `>= 5°C` | Freezing, freeze–thaw, emulsion separation, coagulation, loss of usability |
| **Adhesives & Industrial Formulations** | Construction glue, liquid latex, binders, water-based inks | `>= 5°C` | Freezing, crystallisation, separation, viscosity change |
| **Pharmaceuticals & Healthcare** | Vaccines, insulin, biologics, diagnostic reagents | `>= 2°C` | Accidental freezing, potency loss, product instability |
| **Winter Agricultural Produce** | Bananas, tomatoes, mangoes, papayas, avocados, potatoes | `>= 10–13°C` | Chilling injury (above 0°C), freezing injury, tissue breakdown |
| **Flowers & Horticulture** | Roses, orchids, carnations, cut flowers, seedlings | `>= 4–8°C` | Frost injury, freezing, chilling, cold dehydration |
| **Cosmetics & Personal Care** | Creams, lotions, serums, liquid foundations | `>= 5°C` | Freeze–thaw, crystallisation, emulsion separation |
| **Cleaning & Household Liquids** | Liquid detergents, water-based cleaners | `>= 2°C` | Freezing, separation, packaging damage |
| **Beverages & Liquid Foods** | Fruit juices, dairy, concentrates, sauces, dressings | `>= 1–4°C` | Freezing, container expansion damage, texture separation |
| **Batteries & Sensitive Electronics** | Li-ion battery packs, precision instruments | `>= 0°C` | Cold performance degradation, cold-to-warm condensation |

All 12 winter damage mechanisms are explicitly modeled. Product thresholds in the default catalog are marked `verification_status: "ILLUSTRATIVE"`—verify against manufacturer handling specifications for real-world operations.

---

## 3. Core Capabilities

### 3.1 Winter Shield — Cold-Only Intelligence Engine ([winter_engine.py](backend/deepfreeze/winter_engine.py))
- **Cold-Only Thermal Modeling:** Uses Newton cooling Monte Carlo simulation focused exclusively on cold exposure (`ambient < cargo`). Warm ambient conditions produce `0.0` cold-violation probability—no overheating alerts inside the Winter Shield experience.
- **Chilling vs. Freezing Distinction:** Reports `freezing_probability`, `chilling_probability` (for cargo damaged above `0°C`), `freeze_thaw_risk`, and `condensation_risk` separately.
- **Uncertainty-Aware Exposure Forecasts:** Outputs `remaining_safe_exposure_p10 / p50 / p90_min`, `cumulative_cold_degree_min`, `expected_damage_value_usd`, and confidence level.
- **5-Stage Damage Classification:** Distinguishes `COLD_EXPOSURE_DETECTED`, `SAFE_LIMIT_EXCEEDED`, `POTENTIAL_DAMAGE`, `MODEL_ESTIMATED_DAMAGE`, and `CONFIRMED_DAMAGE` rather than treating any threshold crossing as confirmed loss.
- **15 Winter Scenario Presets (`W01`–`W15`):** Covers sub-zero transport, northern India cold-wave corridors (`Delhi–Chandigarh–Amritsar`), high-altitude routes (`Leh–Manali`), unheated warehouses (`Ludhiana`), `Srinagar–Jammu NH-44` heater failure, paint freezing (`Bhiwadi–Jaipur`), adhesive crystallisation (`Noida–Kanpur`), floral frost (`Nashik–Delhi`), `Delhi ICD–Mundra Port` condensation, and `W15-MULTI-DISRUPTION`. All weather conditions are explicitly labeled `SIMULATED WINTER CONDITION (Not live weather feed)`.
- **Heated & Insulated Rescue Allocation:** Uses SciPy's Hungarian algorithm (`linear_sum_assignment`) to match endangered winter cargo to compatible heated or insulated facilities (`WFAC-DEL-HEAT`, `WFAC-CHD-INS`, `WFAC-JAI-AGRI`) while enforcing compatibility and capacity constraints.
- **Main-Page Winter Strip:** The landing page immediately highlights all 9 winter-affected product categories at the top via [WinterProductsStrip.jsx](frontend/src/components/WinterProductsStrip.jsx), linking straight into the full **Winter Shield** command view ([WinterCommandView.jsx](frontend/src/components/WinterCommandView.jsx)).

### 3.2 Multi-Organisation Onboarding & Tenant Isolation
- **Guided Setup (`Org Onboarding`):** Create a business workspace, configure heated/cold facilities, add shipments manually or via **CSV Import Wizard** with column mapping and row-level validation, ingest telemetry (including missing-sensor preservation), and activate the live operational workspace.
- **Authentication & Isolation:** Organisation-scoped DynamoDB keys (`ORG#<org_id>`), HMAC-SHA256 Bearer session tokens (`DEEPFREEZE_AUTH_SECRET` via `NoEcho`), hashed `X-API-Key` device ingestion, and verified `401` / `403` cross-tenant access blocking.

### 3.3 Optional Add-On: Heat-Sensitive Transit Simulation (`Live Dispatch` & `Compare & Validation`)
For shipments that require active refrigeration and face *warming* risk from compressor failures, traffic delays, or sensor blackouts:
- **RiskEngine ([risk_engine.py](backend/deepfreeze/risk_engine.py)):** Kalman-weighted trend filtering + thermostat-clamped Newton warming Monte Carlo rollouts (`P10–P90` time-to-breach intervals) with sensor-gap uncertainty widening.
- **AllocationEngine ([allocation_engine.py](backend/deepfreeze/allocation_engine.py)):** Global min-cost Hungarian bay assignment across operational cold hubs with zero over-allocations.
- **RescuePlanner ([rescue_planner.py](backend/deepfreeze/rescue_planner.py)):** Explicit assignment lifecycle (`PENDING`, `COMMITTED`, `DISRUPTED`, `COMPLETED`, `FAILED`), switch/lock penalties for minimal-disruption replanning, 6-part decision explanations, replay scrubbing, and live what-if stress testing.
- **Strict Ground-Truth Separation ([simulator.py](backend/deepfreeze/simulator.py)):** `RiskEngine` and `AllocationEngine` never inspect `shipment.ground_truth`.

---

## 4. System Architecture

```text
React 18 + Vite Operational UI (Amazon S3 HTTPS / optional CloudFront OAC)
  ├── Winter-Affected Cargo Strip (Main Page Top) + Winter Shield Command View
  ├── Multi-Org Onboarding, Shipments Table, Hub Capacity, CSV Import Wizard
  └── Optional Add-On: Live Dispatch (Seed 42 Warming Sim) & Compare & Validation
        |
Amazon API Gateway (HTTP API v2, /{proxy+})
        |
AWS Lambda Container Image (Python 3.12 + Mangum + FastAPI, 3008 MB, 30s timeout)
  ├── Winter Engine & Catalog (winter_engine.py, winter_catalog.py)
  ├── Multi-Org & Auth Service (org_models.py, org_service.py, org_repository.py)
  └── Add-On Warming Stack (risk_engine.py, allocation_engine.py, rescue_planner.py, benchmark.py)
        |
        ├── Amazon DynamoDB (Single-Table: deepfreeze-prod-state, PAY_PER_REQUEST)
        │     ├── Scenarios & Benchmarks (PK=SCN#<id>|BENCHMARK)
        │     └── Org-Isolated Records   (PK=ORG#<org_id>)
        └── Amazon S3 (Private Reports Bucket: deepfreeze-prod-reportsbucket-sqmzlbjisclp)
```

---

## 5. Verified Live Benchmark Results

All numbers below come directly from actual code execution with zero hardcoded or fabricated improvements.

### 5.1 Winter-Only Benchmark (Live AWS `POST /winter/benchmarks/run`)

| Strategy | Rescued | Unresolved | Expected Cargo Loss (USD) | Avg Travel | Capacity Conflicts |
|---|---:|---:|---:|---:|---:|
| **DEEPFREEZE Winter Min-Cost** | 51 | 69 | $1,059,838 | **74.1 min** | **0** |
| Baseline: Urgency-First Greedy | 93 | 27 | $698,404 | 119.8 min | 0 |
| Baseline: Nearest Available | 93 | 27 | $1,167,163 | 90.0 min | 26 |

> **Honest note:** Under the current winter benchmark cost weights, **DEEPFREEZE Winter Min-Cost** achieves **0 capacity conflicts** and the **fastest average travel time (`74.1 min`)**, while the unpenalized `Urgency-First Greedy` baseline rescues more shipments at lower total loss (`$698k` vs. `$1.06M`) because the conservative min-cost gate skips tighter-margin shipments. This trade-off is reported transparently and can be tuned via cargo-loss penalties.

### 5.2 Optional Add-On: Heat-Sensitive Transit Benchmark (50 Scenarios, `seeds 42..91`, 600 Shipments)

| Strategy | Rescued / At-Risk | Failed Rescues | Breaches | Op. Loss (USD) | 95% CI / Scn | Conflicts | Avg Drive | Replan Stability |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| **DEEPFREEZE Min-Cost** | **392 / 426** | 159 | **195** | **$43,175,580** | ±$157,299 | **0** | 24.3m | 82.1% |
| Baseline: Nearest Available | 107 / 426 | 98 | 371 | $98,704,275 | ±$177,215 | 7 | 19.1m | 98.8% |
| Baseline: Urgency-First Greedy | 106 / 426 | 99 | 372 | $98,935,434 | ±$176,692 | 0 | 18.7m | 92.5% |

- **Ablation (15 scenarios):** Full DEEPFREEZE (`109` rescued, `$15.51M` loss, `0` conflicts) vs. Greedy Capacity Dispatch (`30` rescued, `$31.17M` loss) vs. No Sensor Uncertainty (`105` rescued, `$16.04M` loss).
- **Prediction Calibration (240 shipments):** Current temp MAE `0.457°C`, +30m forecast MAE `1.781°C`, Brier score `0.2134` (`0.1531` nominal vs. `0.2815` disconnected), P10–P90 empirical coverage `75.0%`.

---

## 6. API Endpoints ([api.py](backend/deepfreeze/api.py))

### Winter Cargo Protection (Core)
| Method & Path | Purpose |
|---|---|
| `GET /winter/commodities` | List all commodity cold-sensitivity profiles (16 default + custom) |
| `POST /winter/commodities` | Register a custom commodity profile without modifying risk engine code |
| `GET /winter/scenarios` | List the 15 winter scenario presets (`W01`–`W15`) |
| `POST /winter/scenarios/run` | Run a cold-only Monte Carlo scenario & heated/insulated rescue allocation |
| `POST /winter/benchmarks/run` | Execute the live winter benchmark comparing Min-Cost vs. Greedy vs. Nearest |

### Multi-Organisation Platform & Telemetry
| Method & Path | Purpose |
|---|---|
| `POST /orgs/register`, `POST /orgs/login` | Register a new organisation or sign in (returns Bearer session token) |
| `GET/POST /orgs/{org_id}/facilities` | Manage org-scoped cold/heated facilities |
| `POST /orgs/{org_id}/facilities/{fid}` | Update or deactivate a facility |
| `GET/POST /orgs/{org_id}/shipments` | List or manually create org-scoped shipments |
| `POST /orgs/{org_id}/shipments/import-csv` | Bulk import shipments with column mapping & row validation |
| `POST /orgs/{org_id}/telemetry` | Authenticated device telemetry ingestion (`X-API-Key` or Bearer) |
| `POST /orgs/{org_id}/telemetry/import-csv` | Bulk telemetry CSV upload (preserves missing readings) |
| `POST /orgs/{org_id}/activate`, `GET /orgs/{org_id}/workspace` | Validate org data, run risk & allocation, and load Live Dispatch |

### System & Optional Add-On (Heat-Sensitive Transit Sim)
| Method & Path | Purpose |
|---|---|
| `GET /health` | Live runtime (`aws-lambda` / `uvicorn-local`), storage backend, region |
| `POST /scenarios/generate`, `GET /scenarios/{id}` | Generate or retrieve a heat-sensitive transit crisis scenario (default Seed 42) |
| `POST /scenarios/{id}/commit`, `/step`, `/disrupt`, `/whatif` | Commit rescue, advance sim +5m, inject disruptions, run what-if controls |
| `GET /scenarios/{id}/replay`, `POST /scenarios/{id}/compare` | Fetch replay frames or run head-to-head strategy comparison |
| `POST /benchmarks/run`, `GET /benchmarks/latest` | Run or retrieve the multi-seed add-on benchmark report |
| `GET /validation/calibration` | Empirical MAE, Brier score, and P10–P90 coverage report |

---

## 7. Technology Stack

| Layer | Technology |
|---|---|
| Frontend | React 18, Vite 6, Lucide Icons, Vitest + React Testing Library |
| Backend & Optimization | Python 3.12+, FastAPI, Pydantic v2, Uvicorn, NumPy, SciPy (`linear_sum_assignment`), Rich |
| AWS Compute & API | Amazon API Gateway (HTTP API v2), AWS Lambda Container (`public.ecr.aws/lambda/python:3.12` + `Mangum`) |
| Persistence & Storage | Amazon DynamoDB (`deepfreeze-prod-state`, `PAY_PER_REQUEST`), Amazon S3 (SPA + private report archive) |
| Containers & IaC | Docker, Docker Compose (`amazon/dynamodb-local`), AWS SAM (`infra/template.yaml`), GitHub Actions (AWS OIDC) |

---

## 8. Running, Testing & Deploying

### Local Development
```powershell
# 1. Install backend + dev dependencies & run all 23 tests
pip install -e ".[aws,dev]"
python -m pytest -v tests/

# 2. Start backend API (port 8000)
python -m uvicorn deepfreeze.api:app --app-dir backend --host 127.0.0.1 --port 8000

# 3. Install frontend deps, run Vitest (4/4), build, and start dev server (port 5173)
npm --prefix frontend install
npm --prefix frontend test
npm --prefix frontend run build
npm --prefix frontend run dev
```

### Containerized Local AWS Parity (Docker Compose)
```powershell
docker compose up --build
```
Runs React + Nginx at `http://localhost:5173`, FastAPI at `http://localhost:8000`, and real `amazon/dynamodb-local`. Add `--profile lambda` to test the exact AWS Lambda container image on port `9000`.

### Live AWS Deployment (`deepfreeze-prod`, `ap-south-1`)
- **Backend (SAM + Docker):** `sam build --template-file infra/template.yaml` and `sam deploy --stack-name deepfreeze-prod --region ap-south-1 --resolve-s3 --resolve-image-repos --capabilities CAPABILITY_IAM --no-confirm-changeset --no-fail-on-empty-changeset --parameter-overrides "EnableCloudFront=false AuthSecret=<generated-secret>"`
- **Frontend (S3):**
  ```powershell
  $env:VITE_API_BASE_URL="https://mckawspq7e.execute-api.ap-south-1.amazonaws.com"
  npm.cmd --prefix frontend run build
  aws s3 sync frontend/dist s3://deepfreeze-prod-frontendbucket-bifmr7z45gzd --delete --region ap-south-1 --exclude "index.html"
  aws s3 cp frontend/dist/index.html s3://deepfreeze-prod-frontendbucket-bifmr7z45gzd/index.html --region ap-south-1 --cache-control "no-cache, no-store, must-revalidate" --content-type "text/html"
  ```
- **Environment Variables:** `DEEPFREEZE_DYNAMODB_TABLE`, `DEEPFREEZE_DYNAMODB_ENDPOINT` (local Docker only), `DEEPFREEZE_REPORTS_BUCKET`, `DEEPFREEZE_AUTH_SECRET` (`NoEcho`), `DEEPFREEZE_CORS_ORIGINS`, `VITE_API_BASE_URL`, `AWS_REGION`.

### Verified Test Status
- **Backend (`pytest`):** `23 passed` (includes `tests/test_winter.py`, `tests/test_orgs.py`, `tests/test_allocation_and_replanning.py`, `tests/test_simulator_and_risk.py`, `tests/test_api.py`, `tests/test_benchmark.py`).
- **Frontend (`vitest`):** `4 passed` (`frontend/src/__tests__/App.test.jsx`).
- **Live AWS Verification:** `GET /health`, `GET /winter/commodities`, `GET /winter/scenarios`, `POST /winter/scenarios/run` (`W02`, `W15`), `POST /winter/benchmarks/run`, and `POST /scenarios/generate` (`seed=42`) all returned `200 OK` against `https://mckawspq7e.execute-api.ap-south-1.amazonaws.com`.

---

## 9. Known Limitations

1. Winter weather scenarios (`W01`–`W15`) use explicitly labeled simulated conditions rather than a live meteorological API.
2. Commodity cold-sensitivity thresholds are illustrative defaults and are not clinically or industrially certified; verify manufacturer specs before real-world use.
3. Travel times use geodesic haversine distance with a `1.22` circuity factor rather than live turn-by-turn road routing.
4. Custom commodities added via `POST /winter/commodities` live in-memory per Lambda container instance and are not yet persisted to DynamoDB.
5. `EnableCloudFront=true` is gated behind a template parameter because unverified new AWS accounts return `403 AccessDenied` on `AWS::CloudFront::Distribution`; the live SPA is served over HTTPS via Amazon S3 (`.../index.html`).

---

## 10. AI Tools Used, Credits & Disclaimer

- **AI Coding Tools:** Built with assistance from **Google Antigravity** for iterative engineering, backend/frontend implementation, AWS SAM/DynamoDB/S3 deployment, and testing.
- **Third-Party Dependencies:** FastAPI (MIT), Pydantic (MIT), NumPy (BSD-3-Clause), SciPy (BSD-3-Clause), Uvicorn (BSD-3-Clause), Mangum (MIT), Boto3 (Apache-2.0), Rich (MIT), Pytest (MIT), React (MIT), Vite (MIT), Lucide Icons (ISC), Vitest (MIT), React Testing Library (MIT), Nginx (BSD-2-Clause).
- **Disclaimer:** DEEPFREEZE is a **simulation-based operational decision-support prototype** using synthetic/illustrative telemetry and simplified thermal models. It is not validated for clinical, regulatory, pharmaceutical disposition, or life-safety decisions.
- **Author:** Team `Nexora` (Solo) — AWS Winter Hacks 2026
