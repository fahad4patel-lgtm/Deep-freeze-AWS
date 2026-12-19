# DEEPFREEZE

### Don't just detect the failure. Decide how to prevent the loss.

**An uncertainty-aware cold-chain rescue intelligence platform for predictive thermal risk estimation, capacity-constrained rescue allocation, minimal-disruption replanning, and ground-truth benchmarking.**

> Built for **AWS Winter Hacks 2026** | Team `[Nexora]`

---

## 1. Project Overview & Problem Statement

Temperature-sensitive shipments (mRNA vaccines, chilled biologics, frozen plasma, and perishables) lose millions of dollars when transit refrigeration degrades, cellular telemetry cuts out, or highway delays erode safety margins.

Traditional cold-chain dashboards suffer from three failure modes:
1. **Reactive Thresholding:** Alerts trigger only *after* cargo exceeds `[min_temp_c, max_temp_c]` or drops dark, ignoring thermal inertia and uncertainty.
2. **Uncoordinated Dispatch:** Greedy "send to nearest hub" routing causes bay double-bookings and wastes scarce cold-storage slots on low-value or unrecoverable trucks.
3. **Brittle Replanning:** When a hub loses power, naive re-solvers needlessly reshuffle unaffected trucks already en route.

## 2. Proposed Solution & Core Capabilities

DEEPFREEZE behaves as a single integrated decision platform combining four layers:
- **Uncertainty-Aware Risk Engine:** Kalman-weighted trend inference + Monte Carlo Newton-cooling trajectories yielding P10–P90 time-to-breach intervals, breach probabilities, and prediction confidence.
- **Global Min-Cost Rescue Allocation:** SciPy Hungarian assignment (`linear_sum_assignment`) over discrete compatible hub bay slots (`0` over-allocations).
- **Explicit Assignment Lifecycle & Minimal-Disruption Replanning:** Tracks `PENDING`, `COMMITTED`, `DISRUPTED`, `COMPLETED`, and `FAILED` states, preserves unaffected commitments with switch penalties, records structured decision history, and generates 6-part decision explanations.
- **Reproducible Simulator, Operational Replay & What-If Sandbox:** Evaluates strategies against hidden ground truth without leakage (`ground_truth` strictly isolated from `RiskEngine`), supports 5-minute corridor stepping, replay frame scrubbing, and live what-if stress testing.

---

## 3. System Architecture

```text
React 18 + Vite Operational UI (S3 Static Website / optional CloudFront OAC)
        |
Amazon API Gateway (HTTP API v2, /{proxy+})
        |
AWS Lambda Container Image (Python 3.12 + Mangum + FastAPI)
   ├── RiskEngine        (Monte Carlo thermal trajectories & P10-P90 TTB)
   ├── AllocationEngine  (SciPy Hungarian min-cost bay assignment)
   ├── RescuePlanner     (Commit locking, backups, explainability, replanning)
   └── BenchmarkEngine   (Ground-truth eval, calibration, regime & ablations)
        |
        ├── Amazon DynamoDB (Single-Table: PK=SCN#<id>|BENCHMARK, SK=LATEST)
        └── Amazon S3       (Optional benchmark JSON report archival)
```

---

## 4. Mathematical & Algorithmic Methodology

### 4.1 Thermal Physics & Temperature Prediction ([risk_engine.py](backend/deepfreeze/risk_engine.py))
- **Dynamics:** Thermostat-clamped Newton cooling with compressor degradation:
  $$\dot{T} = k (T_{\text{amb}} - T) - \min\Big(h \cdot C_{\max},\ \max\big(0,\, k(T_{\text{amb}} - T) + 0.12 (T - T_{\text{target}})\big)\Big)$$
  where $k$ is insulation loss rate ($\text{min}^{-1}$), $C_{\max}$ is cooling power ($^\circ\text{C}/\text{min}$), and $h \in [0, 1]$ is latent cooling health.
- **Trend & Belief Filtering:** Recency-weighted regression ($\tau = 7.5\text{m}$ nominal, $16\text{m}$ noisy) with noise-shrunk slope and Kalman-inspired smoothing between latest reading and smoothed regression estimate.
- **Monte Carlo Rollout:** Samples initial temperature $\mathcal{N}(\hat{T}_0, \sigma_T^2)$, insulation $k$, cooling capacity, latent health $h$, continuous mechanical degradation, and Wiener process noise ($0.065\sqrt{\Delta t}$) across $N$ trajectories (`step = 5m`, `horizon = 120m`). Outputs empirical P10/P50/P90 first-passage breach times and trajectory bands.
- **Model Assumptions:** Assumes single-zone lumped thermal capacitance, uncorrelated additive Gaussian sensor noise, and piecewise-constant ambient temperature over the 2-hour horizon.

### 4.2 Sensor Failure & Uncertainty Policy (Section 5)
When `sensor_status == DISCONNECTED` for $\Delta t_{\text{stale}}$ minutes:
1. Last valid measurement is preserved rather than discarded.
2. Staleness increases initial variance ($\sigma_{\text{stale}} = 0.048 \cdot \Delta t_{\text{stale}}$) and latent cooling-health uncertainty ($\sigma_h \in [0.24, 0.40]$), adding a conservative passive-drift prior (`0.10 * passive_rate * staleness`).
3. Silent trucks are **never** assumed healthy and **never** automatically rescued blindly: the allocation solver balances uncertain spoilage loss against bay opportunity cost.

### 4.3 Multi-Shipment Allocation Objective ([allocation_engine.py](backend/deepfreeze/allocation_engine.py))
Let $i \in \{1,\dots,M\}$ index shipments and $s \in \text{Slots}$ index expanded single-bay slots across operational facilities ($|S_j| = \text{available\_capacity}_j$), plus one `CONTINUE_ROUTE` option per shipment. We minimize global expected fleet cost via exact Hungarian `linear_sum_assignment`:

$$\min_{x_{is} \in \{0,1\}} \sum_{i} \left[ x_{i,\text{cont}} \big(\mathbb{E}[L_i^{\text{unrescued}}] + P^{\text{lock}}_i\big) + \sum_{s \in \text{Slots}(j)} x_{is} \Big(p^{\text{arr}}_{ij} V_i \cdot \gamma(p_i) + H_j + c_{\tau}\tau_{ij} + \mathbb{I}_{j \neq j^{\text{prev}}_i} P^{\text{lock}}_i\Big) \right]$$

where:
- $p^{\text{arr}}_{ij} = P(\text{breach before arrival } \tau_{ij} + \text{jitter}) \cup (1 - \text{reliability}_j)\cdot 0.12$ (fraction)
- $V_i$: cargo value ($\text{USD}$); $\gamma(p_i) = \min(1.0, 0.85 + 0.03 p_i)$ severity factor for priority $p_i \in \{1..5\}$
- $H_j$: facility handling cost ($\text{USD}$, $\$950\text{--}\$1,800$); $c_{\tau} = \$18/\text{min}$ diversion travel cost; $\tau_{ij}$ road travel time ($\text{min}$, circuity `1.22`)
- **Hard Constraints Enforced:** Compatibility (`supported_cargo_types` + `[min_storage_temp_c, max_storage_temp_c]`), strict bay capacity ($0$ over-allocations), and minimum $\$500$ net savings gate (`min_net_savings_usd`) for new rescues.
- **Replanning Lock ($P^{\text{lock}}_i$):** $\$3,500$ switch penalty for `PENDING` prior assignments; $\$12,000$ commitment lock for operator-`COMMITTED` dispatches when feasible.
- **Backup Contingency Policy:** Backup options record best secondary compatible hubs (flagging open vs. rebalance bays) *without* locking spare capacity idle so active trucks are not starved.

### 4.4 Ground-Truth Evaluation & Rescue Definition ([simulator.py](backend/deepfreeze/simulator.py), [benchmark.py](backend/deepfreeze/benchmark.py))
- **Strict Separation:** `RiskEngine`, baselines, and `AllocationEngine` never read `shipment.ground_truth`.
- **Definition of Successful Rescue:** A shipment assigned `RESCUE` to facility $j$ counts as successfully rescued if and only if hidden physics simulation over `travel_time_min + bay_wait_penalty` maintains $T_{\text{true}}(t) \in [T_{\min}, T_{\max}]$ continuously until arrival.
- **Financial Loss Assumptions:** Cargo loss is modeled as $V_i \cdot \min(1.0, 0.85 + 0.03 p_i)$ on ground-truth thermal excursion plus actual facility handling and diversion transit costs (`$18/min`), matching observable risk assumptions honestly across all three strategies.

---

## 5. Reproducible Benchmarks, Calibration & Ablation Results

Verified live via `python backend/run_benchmark.py` across **50 scenarios (`seeds 42..91`, 600 shipments, 426 ground-truth at-risk)** including mid-flight contended `FACILITY_OUTAGE` tests:

### 5.1 Strategy Comparison (50 Scenarios)

| Strategy | Rescued / At-Risk | Failed Rescues | Breaches | Op. Loss (USD) | 95% CI / Scn | Conflicts | Avg Drive | Replan Stability |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| **DEEPFREEZE Min-Cost** | **392 / 426** | 159 | **195** | **\$43,175,580** | ±\$157,299 | **0** | 24.3m | 82.1% |
| Baseline: Nearest Available | 107 / 426 | 98 | 371 | \$98,704,275 | ±\$177,215 | 7 | 19.1m | 98.8% |
| Baseline: Urgency-First Greedy | 106 / 426 | 99 | 372 | \$98,935,434 | ±\$176,692 | 0 | 18.7m | 92.5% |

*DEEPFREEZE rescues **3.6x more at-risk shipments** (**392 vs. 106–107**) and prevents **\$55.5M–\$55.8M (~56%)** in operational losses with **zero bay conflicts**.*

### 5.2 Controlled Ablation Study (15 Scenarios)

| Variant | Rescued | Breaches | Op. Loss (USD) | Conflicts | Stability |
|---|---:|---:|---:|---:|---:|
| **Full DEEPFREEZE** | **109** | **65** | **\$15,505,588** | **0** | 73.8% |
| Ablation: No Sensor Uncertainty | 105 | 67 | \$16,035,333 | 0 | 76.9% |
| Ablation: Unpenalized Replan (`switch=$0`) | 109 | 65 | \$15,505,588 | 0 | 70.4% |
| Ablation: Greedy Capacity Dispatch | 30 | 118 | \$31,168,607 | 0 | 94.4% |

### 5.3 Empirical Prediction Validation (240 Shipments)
- **Current Temperature MAE:** `0.457 C`
- **+30 min Forecast MAE:** `1.781 C`
- **Brier Score:** `0.2134` (`Nominal sensors: 0.1531`, `Disconnected sensors: 0.2815`)
- **80% P10–P90 Interval Coverage:** `75.0%`

### 5.4 Scenario Regime Breakdown (50 Scenarios)
- **Heavy Sensor Outages (>=3 dark trucks, 28 scenarios):** DEEPFREEZE rescued **226** (`$21.29M` loss) vs. Greedy **52** (`$52.99M`) & Nearest **52**.
- **Standard Contention (22 scenarios):** DEEPFREEZE rescued **166** (`$21.88M` loss) vs. Greedy **54** (`$45.94M`) & Nearest **55**.

---

## 6. Technology Stack

| Layer | Technology |
|---|---|
| Frontend | React 18, Vite 6, Lucide Icons, Vitest + React Testing Library |
| Backend & Optimization | Python 3.12+, FastAPI, Pydantic v2, Uvicorn, NumPy, SciPy (`linear_sum_assignment`), Rich |
| AWS Compute & API | Amazon API Gateway (HTTP API v2), AWS Lambda Container (`public.ecr.aws/lambda/python:3.12` + `Mangum`) |
| Persistence & Storage | Amazon DynamoDB (Single-Table `PK`/`SK`, `Boto3`), Amazon S3 (SPA + optional report archive), CloudFront (OAC) |
| Containers & CI/CD | Docker, Docker Compose (`amazon/dynamodb-local`, Nginx), AWS SAM (`infra/template.yaml`), GitHub Actions (AWS OIDC) |

---

## 7. API Endpoints ([api.py](backend/deepfreeze/api.py))

| Method & Path | Purpose |
|---|---|
| `GET /health` | Live runtime (`uvicorn-local` / `aws-lambda`), DynamoDB/local storage backend, S3 bucket, region |
| `POST /scenarios/generate` | Generate deterministic crisis scenario, Monte Carlo risks, min-cost plan, initial replay frame |
| `GET /scenarios/{id}` | Retrieve persisted scenario bundle, decision history, and replay frames |
| `POST /scenarios/{id}/commit` | Commit an operator-approved rescue dispatch (`PENDING` -> `COMMITTED`) |
| `POST /scenarios/{id}/step` | Advance simulated fleet positions, thermal physics, and telemetry by `dt_min` |
| `POST /scenarios/{id}/disrupt` | Inject `FACILITY_OUTAGE`, `SENSOR_BLACKOUT`, `COOLING_FAILURE`, or `TRAFFIC_DELAY` & replan |
| `POST /scenarios/{id}/whatif` | Sandbox controls (`ADJUST_CAPACITY`, `RESTORE_FACILITY`, `SET_PRIORITY`, `SET_SENSOR_MODE`, etc.) |
| `GET /scenarios/{id}/replay` | Return bounded simulation replay timeline and decision records |
| `POST /scenarios/{id}/compare` | Run head-to-head ground-truth comparison on active scenario |
| `POST /benchmarks/run`, `GET /benchmarks/latest` | Execute or fetch multi-seed benchmark (10–100 seeds), calibration, and ablations |
| `GET /validation/calibration` | Empirical MAE, Brier score, and P10–P90 prediction coverage report |

---

## 8. Running, Testing & Deploying

### Local Development
```powershell
# 1. Install backend + dev deps & run all tests
pip install -e ".[aws,dev]"
python -m pytest -v tests/
python backend/run_benchmark.py

# 2. Backend API (port 8000)
python -m uvicorn deepfreeze.api:app --app-dir backend --host 127.0.0.1 --port 8000

# 3. Frontend UI & Component Tests (port 5173)
npm --prefix frontend install
npm --prefix frontend test
npm --prefix frontend run build
npm --prefix frontend run dev
```

### Containerized Local AWS Parity (Docker Compose + DynamoDB Local)
```powershell
docker compose up --build
```
Serves Nginx + React at `http://localhost:5173` backed by FastAPI at `http://localhost:8000` and real `amazon/dynamodb-local` (`DEEPFREEZE_DYNAMODB_ENDPOINT=http://dynamodb-local:8000`). Use `docker compose --profile lambda up --build` to test the exact AWS Lambda container image locally on port `9000`.

### Cloud Deployment on AWS (SAM CLI or GitHub Actions OIDC)
- **GitHub Actions OIDC (Recommended for browser-only cloud deploy):** Configured in [.github/workflows/ci-cd-aws.yml](.github/workflows/ci-cd-aws.yml) (`aws-actions/configure-aws-credentials@v4`, zero static keys).
- **Local PowerShell SAM Deploy:** Sign in (`aws login` / `aws configure`) with Docker Desktop running and execute `.\infra\deploy-aws.ps1 -StackName deepfreeze-prod -Region ap-south-1`. (Pass `EnableCloudFront=true` once AWS verifies CloudFront for your account; defaults to `EnableCloudFront=false` serving via S3 Static Website Hosting.)
- **Verified Live Deployment (`ap-south-1` / Mumbai):**
  - **Live Dashboard (S3 Static Website):** http://deepfreeze-prod-frontendbucket-bifmr7z45gzd.s3-website.ap-south-1.amazonaws.com
  - **Live API Gateway Endpoint:** https://mckawspq7e.execute-api.ap-south-1.amazonaws.com (`/health` confirms `runtime: "aws-lambda"`, `storage_backend: "dynamodb:deepfreeze-prod-state"`)
  - **Live S3 Report Archive:** `deepfreeze-prod-reportsbucket-sqmzlbjisclp` (stores immutable benchmark JSONs like `reports/BMK-58286CC4.json`)
- **Environment Variables:** `DEEPFREEZE_DYNAMODB_TABLE`, `DEEPFREEZE_DYNAMODB_ENDPOINT` (local Docker only), `DEEPFREEZE_REPORTS_BUCKET` (optional S3 reports archive), `DEEPFREEZE_CORS_ORIGINS`, `VITE_API_BASE_URL`, `AWS_REGION`.

---

## 9. Known Limitations

1. Travel time uses geodesic haversine distance scaled by `1.22` circuity rather than live turn-by-turn road routing APIs.
2. Prediction calibration empirical coverage (`75.0%`) reflects non-stationary mid-trajectory fault onset variance and `5m` discrete forecast resolution (`step=5m`) rather than an exact 80.0% parametric guarantee.
3. CloudFront (`EnableCloudFront=true` in [infra/template.yaml](infra/template.yaml)) is gated behind an account parameter because unverified new AWS accounts return `403 AccessDenied` on `AWS::CloudFront::Distribution`; the live `ap-south-1` production deployment serves the SPA over HTTP via Amazon S3 Static Website Hosting until AWS CloudFront verification is approved.

---

## 10. AI Tools Used, Open-Source Credits & Disclaimer

- **AI Coding Tools:** Built with assistance from **Google Antigravity** for iterative code engineering, FastAPI/DynamoDB/SAM infrastructure integration, UI refactoring, and test generation. See [SUBMISSION.md](SUBMISSION.md) for the full 3-minute demonstration script and writeup.
- **Third-Party Dependencies:** FastAPI (MIT), Pydantic (MIT), NumPy (BSD-3-Clause), SciPy (BSD-3-Clause), Uvicorn (BSD-3-Clause), Mangum (MIT), Boto3 (Apache-2.0), Rich (MIT), Pytest (MIT), React (MIT), Vite (MIT), Lucide Icons (ISC), Vitest (MIT), React Testing Library (MIT), Nginx (BSD-2-Clause).
- **Disclaimer:** DEEPFREEZE is a **simulation-based operational decision-support prototype** built with synthetic shipment telemetry and simplified thermal ODEs. It has not been validated for clinical, regulatory, or real-world pharmaceutical product disposition decisions.
- **Team:** `[Nexora]` — AWS Winter Hacks 2026
