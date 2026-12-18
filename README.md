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
| Frontend | React 18 + Vite |
| Mapping | Leaflet |
| Backend | Python (FastAPI + NumPy + SciPy) |
| Cloud API | Amazon API Gateway (HTTP API) |
| Compute | AWS Lambda (`Mangum` ASGI adapter) |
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

### Reproducible Benchmark Results (10 Scenarios, Seeds `42..51`, 120 Shipments / 86 At-Risk)

Evaluated via `python backend/run_benchmark.py` against hidden physical ground truth (with mid-flight `FACILITY_OUTAGE` disruption testing):

| Strategy | Rescued | Breaches | Operational Loss (USD) | Capacity Conflicts | Avg Time (min) | Replan Stability |
|---|---:|---:|---:|---:|---:|---:|
| **DEEPFREEZE Min-Cost** | **56** | **49** | **\$11,405,373** | **0** | 26.3 | 88.5% |
| Baseline: Nearest Available | 16 | 78 | \$20,120,560 | 1 | 22.6 | 97.5% |
| Baseline: Urgency-First Greedy | 15 | 79 | \$20,352,486 | 0 | 20.9 | 100.0% |

*DEEPFREEZE saves **3.5x more shipments** and reduces total operational losses by **\$8.7M–\$8.9M (~43–44%)** compared to both reactive baselines while maintaining zero capacity conflicts.*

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

### 3. Deploy Serverless Backend to AWS (SAM)

The AWS infrastructure is defined in [infra/template.yaml](infra/template.yaml) (Amazon API Gateway HTTP API + AWS Lambda container image + Amazon DynamoDB single-table state):

```powershell
sam build --template-file infra/template.yaml
sam deploy --guided
```

## 🎥 Demo

Coming soon.

## ⚠️ Disclaimer

DEEPFREEZE is a hackathon prototype which uses simulated shipment telemetry and temperature profiles. The predictions and recommendations it generates are purely experimental and have not been validated in any way for real world pharmaceutical storage, transport or safety related decisions.

## 👨‍💻 Team

**Team Name:** [Nexora]

**Hackathon:** AWS Winter Hacks 2026
