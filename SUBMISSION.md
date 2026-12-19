# DEEPFREEZE — AWS Winter Hacks 2026 Submission Pack

> **Tagline:** Don't just detect the failure. Decide how to prevent the loss.

---

## 1. Project Writeup (For WeMakeDevs / Submission Form)

### Problem
Temperature-sensitive biologics, mRNA vaccines, and frozen plasma are lost every day when transit refrigeration degrades, sensors drop offline, or highway delays erode safety margins. Conventional cold-chain monitors only raise threshold alerts *after* a shipment warms up—leaving dispatchers guessing who is most urgent, which nearby depots actually have compatible spare bays, and how to recover when a cold-storage hub itself goes down.

### What DEEPFREEZE Built
DEEPFREEZE is an **uncertainty-aware cold-chain rescue intelligence platform** structured around four genuinely working engineering components:

1. **Hidden Ground-Truth Simulator & Live Corridor Stepper ([backend/deepfreeze/simulator.py](backend/deepfreeze/simulator.py))**
   - Models thermostat-clamped Newton thermal dynamics, compressor degradation, road travel distances, and noisy/disconnected sensors separately from the planner (`RiskEngine` never inspects `shipment.ground_truth`).
   - Supports mid-flight shocks (`FACILITY_OUTAGE`, `COOLING_FAILURE`, `SENSOR_BLACKOUT`, `TRAFFIC_DELAY`) and live 5-minute corridor time-stepping (`POST /scenarios/{id}/step`).

2. **Monte Carlo Uncertainty-Aware Risk Engine ([backend/deepfreeze/risk_engine.py](backend/deepfreeze/risk_engine.py))**
   - Fits a Kalman-weighted recency trend on noisy observations, anchors missing-sensor drift against physical insulation loss rates (never assuming silent sensors are safe), and runs vectorized Monte Carlo rollouts.
   - Outputs calibrated **P10–P90 time-to-breach intervals**, continuous breach probability curves, prediction confidence scores, and expected unrescued loss in USD.

3. **Global Min-Cost Allocation & Minimal-Disruption Replanning ([backend/deepfreeze/allocation_engine.py](backend/deepfreeze/allocation_engine.py), [backend/deepfreeze/rescue_planner.py](backend/deepfreeze/rescue_planner.py))**
   - Formulates multi-shipment fleet rescue as a discrete bay-slot linear sum assignment solved globally via SciPy's Hungarian algorithm (`linear_sum_assignment`), jointly weighting cargo value, survival probability during transit, facility compatibility, and bay scarcity.
   - Generates contingency backup hubs and preserves unaffected prior commitments during outages using explicit replanning switch penalties (`replanning_stability`).

4. **Reproducible 50–100 Scenario Ground-Truth Benchmark ([backend/deepfreeze/benchmark.py](backend/deepfreeze/benchmark.py))**
   - Evaluates DEEPFREEZE head-to-head against **Nearest Available** and **Urgency-First Greedy** baselines across 50 reproducible crisis scenarios (`seeds 42..91`, 600 total shipments / 425 ground-truth at-risk):
     - **DEEPFREEZE Min-Cost:** **392 rescued**, 195 breaches, **\$43,175,580** operational loss (±\$157,299/scn), **0 capacity conflicts**, 24.3m avg rescue drive, **89.5% replan stability**
     - **Urgency-First Greedy:** 106 rescued, 372 breaches, \$98,935,434 operational loss (±\$176,692/scn), 0 conflicts, 18.7m avg, 92.5% stability
     - **Nearest Available:** 107 rescued, 371 breaches, \$98,704,275 operational loss (±\$177,215/scn), 7 conflicts, 19.1m avg, 98.8% stability
     - **Impact:** Rescues **3.6x more shipments** and prevents **\$55.5M–\$55.8M (~56%)** in operational losses with zero bay double-bookings.

### Where AWS Fits
DEEPFREEZE uses genuine AWS serverless architecture defined as Infrastructure-as-Code in [infra/template.yaml](infra/template.yaml) and **deployed live in `ap-south-1` (Mumbai)**:
- **Amazon API Gateway (HTTP API v2):** Exposes `/{proxy+}` REST endpoints (`https://mckawspq7e.execute-api.ap-south-1.amazonaws.com`) with CORS for the operational dashboard.
- **AWS Lambda (Container Image — Python 3.12 + `Mangum`):** Runs FastAPI ([backend/deepfreeze/lambda_handler.py](backend/deepfreeze/lambda_handler.py)) with compiled `NumPy`/`SciPy` scientific dependencies ([infra/Dockerfile](infra/Dockerfile)).
- **Amazon DynamoDB (Single-Table Design):** [backend/deepfreeze/repository.py](backend/deepfreeze/repository.py) swaps automatically from local persistence to `DynamoDBRepository` (`deepfreeze-prod-state`, `PK = "SCN#<id>"`, `SK = "LATEST"`, `PK = "BENCHMARK"`) with lossless `Decimal` serialization (`DEEPFREEZE_DYNAMODB_ENDPOINT` also enables local verification against `amazon/dynamodb-local` in Docker).
- **Amazon S3 Hosting & Report Archival (+ Optional CloudFront OAC):** Serves the compiled React SPA live via S3 Static Website Hosting (`http://deepfreeze-prod-frontendbucket-bifmr7z45gzd.s3-website.ap-south-1.amazonaws.com`, with CloudFront OAC ready behind `EnableCloudFront=true` once AWS verifies CloudFront for the account) and archives immutable JSON benchmark reports into `deepfreeze-prod-reportsbucket-sqmzlbjisclp` (`archive_benchmark_to_s3()`).

---

## 2. Three-Minute Demo Video Recording Script (`0:00–3:00`)

Open the live AWS dashboard (`http://deepfreeze-prod-frontendbucket-bifmr7z45gzd.s3-website.ap-south-1.amazonaws.com`, or local `http://127.0.0.1:5173`, seed `42`):

- **`0:00–0:15` — The Problem:**
  Stay on **Live Dispatch**. Explain that biologics & vaccine shipments lose millions when refrigeration fails or sensors drop dark—alerts tell you *after* spoilage begins, not *where* to send competing trucks.
- **`0:15–0:35` — Live Shipment Monitoring & Moving Markers:**
  Click **Step +5m** (or toggle **Auto**). Point out truck pins gliding along corridor trajectories toward destinations/hubs as simulated temperatures stream into `TrajectoryChart`.
- **`0:35–1:00` — Uncertainty-Aware Temperature Prediction:**
  Select a shipment showing a **Signal gap** badge (or click **Sensor Drop**). Highlight the **P10–P90 Time before spoilage window**, the **Sensor Telemetry** (`Signal gap`), **Prediction Confidence**, and shaded telemetry-gap drift + widening forecast cone—proving DEEPFREEZE does *not* assume missing readings mean safe.
- **`1:00–1:30` — Resource Competition Across Scarce Bays:**
  Point to the **Needs Rescue** queue count vs. the **Hub Bay Availability Strip** below the map (and click **Hub Capacity** briefly to show discrete occupied vs. incoming bays across the 5 hubs).
- **`1:30–1:55` — Optimized Primary + Backup Rescue Allocation & Explainability:**
  Return to **Live Dispatch**; show **If left on road** vs **If rescued now** savings, **Recommended Hub** + contingency **Backup**, expand **Why This Decision** to show rejected hub constraints, and click **Dispatch & Commit Rescue**.
- **`1:55–2:15` — Facility Failure & Minimal-Disruption Replanning:**
  Click **Hub Outage** (or **Simulate Outage** in **Hub Capacity**). Point out the offline hub, rerouted vector on the map, **0 capacity conflicts**, **Replan Stability %** preserving unaffected committed trucks, and the **Replay** scrubber.
- **`2:15–2:40` — 50-Scenario Ground-Truth Benchmark, Ablations & Calibration:**
  Open **Compare & Validation**. Show the live scenario comparison, **50-Scenario Ground-Truth Benchmark** (`392` vs `106–107` rescued, ~56% loss prevented, `0` conflicts), **Controlled Ablation Study**, and **Prediction Calibration** (`75.0%` 80% PI coverage, Brier score `0.2134`).
- **`2:40–3:00` — Genuine AWS Architecture:**
  Open **AWS Architecture**. Walk through **S3 Website (or CloudFront OAC) -> API Gateway HTTP API -> Lambda Container (`Mangum` + SciPy) -> DynamoDB Single-Table & S3 Report Archive**, pointing out [infra/template.yaml](infra/template.yaml) and live `/health` telemetry (`runtime: "aws-lambda"`, `storage_backend: "dynamodb:deepfreeze-prod-state"`).

---

## 3. External Dependencies & AI Tooling Disclosure

### External Open-Source Dependencies
- **Backend & Scientific Stack:** Python 3.12, FastAPI, Pydantic v2, Uvicorn, Mangum, Boto3, NumPy, SciPy (`scipy.optimize.linear_sum_assignment`), Rich, Pytest, HTTPX.
- **Frontend & Containers:** React 18, Vite, Lucide Icons (`lucide-react`), Nginx Alpine, Docker / Amazon DynamoDB Local.
- **Fonts:** `Inter` and `JetBrains Mono` (Google Fonts).

### AI Coding Tools Disclosure (Per AWS Winter Hacks Rules)
- Built with assistance from **Google Antigravity** (AI coding agent) for iterative scaffolding, frontend React/CSS refactoring, FastAPI/DynamoDB/SAM infrastructure wiring, and test generation. All thermal ODE equations, Monte Carlo sampling, Hungarian solver modeling, ground-truth benchmark experiments, and test suites were verified directly in Python (`pytest`, `run_benchmark.py`) and browser builds (`vite build`).
