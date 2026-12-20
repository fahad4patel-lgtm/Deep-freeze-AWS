import { useEffect, useRef } from "react";
import {
  Activity,
  ArrowRight,
  Compass,
  Cpu,
  Layers,
  ShieldCheck,
  Sparkles,
  WifiOff,
  X,
} from "lucide-react";
import { DeepfreezeLogo } from "./DeepfreezeLogo";

export const MISSION_PRESETS = [
  {
    seed: 42,
    code: "CRISIS-42",
    title: "Multi-Hub Contention",
    detail: "12 active trucks competing across 5 cold hubs",
  },
  {
    seed: 104,
    code: "DARK-104",
    title: "Sensor Blackout Storm",
    detail: "Offline telemetry gaps & wide thermal cones",
  },
  {
    seed: 77,
    code: "SCARCE-77",
    title: "Tight Bay Bottleneck",
    detail: "High-value biologics vs scarce depot slots",
  },
];

export function OperatorEntryDeck({
  activeSeed,
  busy,
  activeStep,
  onSelectPreset,
  onRunStepAction,
  onOpenBriefing,
  onDismiss,
}) {
  return (
    <section
      className="entry-deck hud-corners"
      aria-label="New operator quick-start portal"
    >
      <div className="entry-deck-head">
        <div className="entry-identity">
          <span className="entry-badge mono">NEW OPERATOR ENTRY</span>
          <h2 className="entry-title">
            Enter Live Corridor Command &amp; Choose a Crisis Mission
          </h2>
        </div>

        <div className="entry-head-actions">
          <button
            type="button"
            className="btn btn-secondary"
            onClick={onOpenBriefing}
          >
            <Compass size={14} />
            System Briefing
          </button>
          <button
            type="button"
            className="btn btn-primary"
            onClick={onDismiss}
          >
            Enter Console
            <ArrowRight size={14} />
          </button>
        </div>
      </div>

      <div className="entry-grid">
        <div className="entry-presets" role="group" aria-label="Mission scenario presets">
          {MISSION_PRESETS.map((preset) => {
            const isActive = activeSeed === preset.seed;
            return (
              <button
                key={preset.seed}
                type="button"
                disabled={busy}
                className={isActive ? "mission-preset active" : "mission-preset"}
                aria-pressed={isActive}
                onClick={() => onSelectPreset(preset.seed)}
              >
                <div className="mission-preset-top">
                  <span className="mono mission-code">{preset.code}</span>
                  <span className="mission-state">
                    {isActive ? "ACTIVE" : "LOAD"}
                  </span>
                </div>
                <strong>{preset.title}</strong>
                <small>{preset.detail}</small>
              </button>
            );
          })}
        </div>

        <div className="entry-walkthrough" role="group" aria-label="Interactive walkthrough steps">
          <button
            type="button"
            className={activeStep === 1 ? "walk-step active" : "walk-step"}
            onClick={() => onRunStepAction(1)}
          >
            <span className="mono walk-num">01</span>
            <div>
              <strong>Inspect Spoilage Risk</strong>
              <small>Select top endangered truck &amp; P10–P90 cone</small>
            </div>
          </button>

          <button
            type="button"
            className={activeStep === 2 ? "walk-step active" : "walk-step"}
            onClick={() => onRunStepAction(2)}
          >
            <span className="mono walk-num">02</span>
            <div>
              <strong>Test Fault &amp; Replan</strong>
              <small>Trigger Sensor Drop or Hub Outage live</small>
            </div>
          </button>

          <button
            type="button"
            className={activeStep === 3 ? "walk-step active" : "walk-step"}
            onClick={() => onRunStepAction(3)}
          >
            <span className="mono walk-num">03</span>
            <div>
              <strong>Verify Benchmarks &amp; AWS</strong>
              <small>Compare 50-crisis results &amp; live Lambda health</small>
            </div>
          </button>
        </div>
      </div>
    </section>
  );
}

export function OperatorGuideModal({
  open,
  activeSeed,
  onClose,
  onSelectPreset,
}) {
  const dialogRef = useRef(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open) {
      if (!dialog.open) {
        if (typeof dialog.showModal === "function") {
          dialog.showModal();
        } else {
          dialog.setAttribute("open", "");
        }
      }
    } else if (dialog.open) {
      if (typeof dialog.close === "function") {
        dialog.close();
      } else {
        dialog.removeAttribute("open");
      }
    }
  }, [open]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return undefined;

    const handleClose = () => {
      dialog.returnValue = "";
      onClose();
    };
    dialog.addEventListener("close", handleClose);

    // Progressive fallback for browsers without native <dialog closedby="any">
    let pressedOutside = false;
    const isOutside = (e) => {
      const r = dialog.getBoundingClientRect();
      return (
        e.clientX < r.left ||
        e.clientX > r.right ||
        e.clientY < r.top ||
        e.clientY > r.bottom
      );
    };
    const onPointerDown = (e) => {
      if (!("closedBy" in HTMLDialogElement.prototype)) {
        pressedOutside = isOutside(e);
      }
    };
    const onPointerUp = (e) => {
      if (!("closedBy" in HTMLDialogElement.prototype) && pressedOutside && isOutside(e)) {
        if (typeof dialog.close === "function") dialog.close();
      }
      pressedOutside = false;
    };

    dialog.addEventListener("pointerdown", onPointerDown);
    dialog.addEventListener("pointerup", onPointerUp);

    return () => {
      dialog.removeEventListener("close", handleClose);
      dialog.removeEventListener("pointerdown", onPointerDown);
      dialog.removeEventListener("pointerup", onPointerUp);
    };
  }, [onClose]);

  return (
    <dialog
      ref={dialogRef}
      closedby="any"
      aria-labelledby="operator-brief-title"
      className="brief-dialog hud-corners"
    >
      <div className="brief-header">
        <div style={{ display: "flex", alignItems: "center", gap: "12px" }}>
          <div className="brand-mark">
            <DeepfreezeLogo size={26} />
          </div>
          <div>
            <span className="entry-badge mono">DEEPFREEZE · MISSION BRIEFING</span>
            <h1 id="operator-brief-title" className="brief-title">
              Predictive Cold-Chain Rescue Console
            </h1>
          </div>
        </div>
        <button
          type="button"
          className="brief-close"
          onClick={onClose}
          aria-label="Close briefing dialog"
        >
          <X size={16} />
        </button>
      </div>

      <p className="brief-lead">
        DEEPFREEZE predicts spoilage timelines under uncertain sensor telemetry, matches
        endangered trucks to compatible cold-storage bays without overbooking, and dynamically
        replans routes when hubs fail.
      </p>

      <div className="brief-cards">
        <div className="brief-card">
          <div className="brief-card-head">
            <Activity size={15} color="var(--accent)" />
            <span>1. Monte Carlo Risk</span>
          </div>
          <p>
            Click any truck on the queue or map to view its P10–P90 time-before-spoilage window
            and temperature forecast band.
          </p>
        </div>

        <div className="brief-card">
          <div className="brief-card-head">
            <WifiOff size={15} color="var(--amber)" />
            <span>2. Sensor-Offline Policy</span>
          </div>
          <p>
            Click <strong>Sensor Drop</strong> to watch uncertainty widen with signal staleness—silent
            trucks are never assumed safe.
          </p>
        </div>

        <div className="brief-card">
          <div className="brief-card-head">
            <ShieldCheck size={15} color="var(--green)" />
            <span>3. Min-Cost Dispatch &amp; Replan</span>
          </div>
          <p>
            Review each truck&apos;s decision rationale, lock a bay rescue commitment, then test{" "}
            <strong>Hub Outage</strong> recovery.
          </p>
        </div>

        <div className="brief-card">
          <div className="brief-card-head">
            <Cpu size={15} color="var(--accent)" />
            <span>4. AWS Serverless &amp; Benchmarks</span>
          </div>
          <p>
            Inspect 50-scenario ground-truth benchmarks under{" "}
            <strong>Compare &amp; Validation</strong> and live Lambda/DynamoDB health under{" "}
            <strong>AWS Architecture</strong>.
          </p>
        </div>
      </div>

      <div className="brief-presets-row">
        <span className="mono" style={{ fontSize: "11px", color: "var(--text-dim)" }}>
          START MISSION:
        </span>
        {MISSION_PRESETS.map((preset) => (
          <button
            key={preset.seed}
            type="button"
            className={activeSeed === preset.seed ? "btn btn-primary" : "btn btn-secondary"}
            onClick={() => {
              onSelectPreset(preset.seed);
              onClose();
            }}
          >
            <Layers size={14} />
            {preset.title} (#{preset.seed})
          </button>
        ))}
      </div>

      <div className="brief-footer">
        <span className="card-meta" style={{ display: "inline-flex", alignItems: "center", gap: "6px" }}>
          <Sparkles size={13} color="var(--accent)" />
          Press <kbd className="mono">Esc</kbd> anytime to return to the console
        </span>
        <button
          type="button"
          className="btn btn-primary"
          autoFocus
          onClick={onClose}
        >
          Enter Live Console
          <ArrowRight size={14} />
        </button>
      </div>
    </dialog>
  );
}
