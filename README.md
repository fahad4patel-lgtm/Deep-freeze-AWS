# DEEPFREEZE ❄️
### Don't just detect the failure. Decide how to prevent the loss.

**An uncertainty-aware cold chain rescue intelligence system for predictive risk assessment, optimised shipment allocation and adaptive rescue planning.**

> Built for AWS Winter Hacks 2026.

---

## 🌍 Overview

Temperature sensitive consignments are at risk if the transport conditions become unstable. A delayed vehicle, a failing cooling system or a disconnected sensor can turn a fairly straightforward consignment into a potential loss.

Traditional monitoring just detects problems. DEEPFREEZE is aiming to do something more.

It calculates the probability of temperature breaches, assesses the various shipment risks, allocates the limited cold store capacity and produces alternative rescue plans where appropriate in the event of changing circumstances.

## 🎯 Problem Statement

Cold-chain logistics operators face three interconnected challenges:

- Uncertainty: sensor readings may be noisy, delayed or simply not available.
- Limited resources: you can have multiple shipments all vying for the same rescue facilities.
- Changing conditions: facility availability, vehicle delays and sensor failures can all render the current plan invalid.

DEEPFREEZE deals with these issues via an integrated decision support system.

## 💡 Key Features

### 1. Uncertainty-Aware Risk Prediction
- Time to temperature breach is a range.
- Uses Monte Carlo simulation to assess possible temperature trajectories.
- Accounts for noisy and missing sensor data.
- Calculates an estimated probability of breach and level of confidence.

### 2. Multi-Shipment Rescue Allocation
- Models the shipment to facility allocation as an assignment problem.
- Uses min-cost matching to optimise the available rescue capacity.
- Shipment risk, priority, facility compatibility and travel time.

### 3. Adaptive Rescue Planning
- Produces primary and backup rescue options.
- Recalculates plans should facilities become unavailable.
- Feasible committed assignments to minimise operational disruption.

### 4. Simulation & Benchmarking
- Maintains the underlying ground truth temperature data.
- DEEPFREEZE compared against nearest facility and urgency first baselines.
- Assesses reproducible scenarios using fixed random seeds.
- Reports on actual rescue outcomes and performance.

## ⚙️ Technology Stack

| Layer | Technology |
|---|---|
| Frontend | React 18 + Vite (4 Curated Themes) |
| Mapping | Projected Operational SVG Corridor Map |
| Backend | Python (FastAPI + NumPy + SciPy) |
| Containers | Docker + Docker Compose + Nginx + DynamoDB Local |
| Cloud API & Hosting | Amazon API Gateway (HTTP API) + S3 + CloudFront (OAC) |
| Compute | AWS Lambda Container Image (`Mangum` ASGI adapter) |
| Database | Amazon DynamoDB (Single-Table Design) |
| Simulation | Monte Carlo (Kalman-weighted belief + Newton thermal ODE) |
| Optimization | Global Min-Cost Assignment (Hungarian algorithm) |

## 🏗️ System Architecture

```text
                DEEPFREEZE
                     |
             React Dashboard
                     |
               API Gateway
                     |
                AWS Lambda
                     |
          -----------------------
          |          |          |
       Risk       Allocation   Rescue
      Engine       Engine      Planner
          |          |          |
          -----------------------
                     |
               DynamoDB
                     |
           Simulation & Metrics
```

## 🧠 Core Engineering

**Risk estimation:** Monte Carlo simulation with uncertainty aware temperature forecasting.

**Resource Allocation:** Minimum cost shipment to facility assignment subject to capacity and compatibility constraints.

**Decision Evaluation:** Expected loss optimisation and comparison against the baseline strategies.

**Replanning:** Minimal disruption reassignment when the existing rescue plans are no longer feasible.

## 📊 Performance Evaluation

DEEPFREEZE is evaluated against two baseline strategies:

1. Nearest Available Facility.
2. Urgency-First Greedy Allocation.

Evaluation metrics include:

- Successfully rescued shipments.
- Temperature-breach incidents.
- Estimated operational losses.
- Facility capacity conflicts.
- Average rescue intervention time.
- Replanning stability.

### Reproducible Benchmark Results (50 Scenarios, Seeds `42..91`, 600 Shipments / 420 At-Risk)

Evaluated via `python backend/run_benchmark.py` against hidden physical ground truth (including mid-flight `FACILITY_OUTAGE` disruption replanning):

| Strategy | Rescued | Breaches | Operational Loss (USD) | Capacity Conflicts | Avg Time (min) | Replan Stability |
|---|---:|---:|---:|---:|---:|---:|
| **DEEPFREEZE Min-Cost** | **244** | **257** | **\$59,242,096** | **0** | 22.8 | 86.8% |
| Baseline: Nearest Available | 112 | 364 | \$97,172,964 | 8 | 19.0 | 99.0% |
| Baseline: Urgency-First Greedy | 110 | 366 | \$97,449,775 | 0 | 18.6 | 94.3% |

*Across 50 randomized cold-chain crises, DEEPFREEZE rescues **2.2x more shipments (244 vs. 110–112)** and prevents **\$37.9M–\$38.2M (~39%) in operational cargo loss** while maintaining **zero hub capacity conflicts**.*

## ☁️ Built on AWS

DEEPFREEZE uses AWS for the cloud computing, API communication and for persistent operational data.

The app shows how a serverless infrastructure can underpin a responsive logistics decision support system.

## 🚀 Getting Started

### 1. Run Tests & Reproducible Benchmarks (Python)

```powershell
# Run the full test suite (risk engine, min-cost solver, benchmarks, API, Lambda adapter)
python -m pytest -v tests/

# Run the 10-seed ground-truth benchmark CLI report
python backend/run_benchmark.py
```

### 2. Run the Full-Stack Dashboard Locally

Start the FastAPI backend (port `8000`) and React + Leaflet dashboard (port `5173`):

```powershell
# Terminal 1: Backend API
python -m uvicorn deepfreeze.api:app --app-dir backend --host 127.0.0.1 --port 8000

# Terminal 2: Frontend Dashboard
cd frontend
npm install
npm run dev
```

Then open `http://localhost:5173` in your browser.

### 3. Run the Full-Stack Platform with Docker (Includes DynamoDB Local)

Start Docker Desktop, then build and launch the full containerized stack (`dynamodb-local` + FastAPI `backend` + Nginx `frontend`):

```powershell
docker compose up --build
```

- Dashboard UI: `http://localhost:5173`
- Backend API & DynamoDB check: `http://localhost:8000/health` (`storage_backend: "dynamodb:deepfreeze-local-state"`)
- Optional local AWS Lambda container test: `docker compose --profile lambda up --build` (exposes Lambda Runtime Interface Emulator on port `9000`)

### 4. Deploy Full-Stack to AWS (SAM + Docker + S3/CloudFront)

The full cloud architecture is defined in [infra/template.yaml](infra/template.yaml) (Amazon API Gateway HTTP API + AWS Lambda container image via [infra/Dockerfile](infra/Dockerfile) + Amazon DynamoDB single-table + private S3 bucket fronted by CloudFront OAC).

Prerequisites: **Docker Desktop running**, **AWS CLI v2** (`aws configure`), **AWS SAM CLI**, and **Node.js**.

```powershell
# Automated full-stack deploy (builds Lambda container, deploys SAM stack, builds & syncs React SPA to S3/CloudFront)
.\infra\deploy-aws.ps1 -StackName deepfreeze-prod -Region us-east-1
```

## 🎥 Demo

Coming soon.

## 🛠️ Submission Writeup, Credits & AI Disclosure

- Full project writeup, external library attributions, AI tooling disclosure, and the 3-minute demo script are documented in [SUBMISSION.md](SUBMISSION.md).

## ⚠️ Disclaimer

DEEPFREEZE is a hackathon prototype which uses simulated shipment telemetry and temperature profiles. The predictions and recommendations it generates are purely experimental and have not been validated in any way for real world pharmaceutical storage, transport or safety related decisions.

## 👨‍💻 Team

**Team Name:** [Nexora]

**Hackathon:** AWS Winter Hacks 2026
