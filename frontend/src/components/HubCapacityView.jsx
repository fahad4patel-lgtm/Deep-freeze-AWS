import { useState } from "react";
import { Activity, AlertTriangle, Minus, Plus, RotateCcw, Search, Server, Warehouse, ZapOff } from "lucide-react";

function formatCargoType(cargoType) {
  return cargoType
    .replaceAll("_", " ")
    .toLowerCase()
    .replace(/\b\w/g, (char) => char.toUpperCase());
}

function buildBaySlots(facility, rescuedCount) {
  const slots = [];
  for (let i = 0; i < facility.total_capacity; i += 1) {
    if (!facility.operational) {
      slots.push("offline");
    } else if (i < facility.occupied_capacity) {
      slots.push("occupied");
    } else if (i < facility.occupied_capacity + rescuedCount) {
      slots.push("rescued");
    } else {
      slots.push("free");
    }
  }
  return slots;
}

export function HubCapacityView({
  facilities,
  assignments,
  shipmentsById,
  decisionHistory,
  busy,
  onTriggerOutage,
  onRestoreFacility,
  onAdjustCapacity,
  onSelectShipment,
}) {
  const [searchQuery, setSearchQuery] = useState("");
  const assignmentsByFacility = {};
  for (const assignment of assignments) {
    if (assignment.action === "RESCUE" && assignment.primary_facility_id) {
      if (!assignmentsByFacility[assignment.primary_facility_id]) {
        assignmentsByFacility[assignment.primary_facility_id] = [];
      }
      assignmentsByFacility[assignment.primary_facility_id].push(assignment);
    }
  }

  const totalBays = facilities.reduce((acc, f) => acc + f.total_capacity, 0);
  const totalOccupied = facilities.reduce(
    (acc, f) => acc + (f.operational ? f.occupied_capacity : f.total_capacity),
    0
  );
  const totalIncoming = Object.values(assignmentsByFacility).reduce(
    (acc, list) => acc + list.length,
    0
  );
  const offlineCount = facilities.filter((f) => !f.operational).length;
  const utilizationPct = totalBays > 0 ? Math.round(((totalOccupied + totalIncoming) / totalBays) * 100) : 0;

  const filteredFacilities = facilities.filter((f) => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return true;
    return (
      f.name.toLowerCase().includes(q) ||
      f.facility_id.toLowerCase().includes(q)
    );
  });

  return (
    <div className="light-workspace" style={{ display: "flex", flexDirection: "column", gap: "18px" }}>
      {/* Meridian-inspired summary KPI strip */}
      <div className="meridian-kpi-row">
        <div className="meridian-kpi">
          <Warehouse size={18} color="var(--accent)" />
          <div>
            <small>Total Rescue Bays</small>
            <strong className="mono">{totalBays}</strong>
          </div>
        </div>
        <div className="meridian-kpi">
          <Activity size={18} color="#2563eb" />
          <div>
            <small>Overall Utilization</small>
            <strong className="mono">{Math.min(100, utilizationPct)}%</strong>
          </div>
        </div>
        <div className="meridian-kpi">
          <Server size={18} color="var(--accent-fg)" />
          <div>
            <small>Inbound Rescues</small>
            <strong className="mono">{totalIncoming}</strong>
          </div>
        </div>
        <div className="meridian-kpi">
          <AlertTriangle size={18} color={offlineCount ? "var(--red-fg)" : "#2563eb"} />
          <div>
            <small>Offline Alerts</small>
            <strong className="mono">{offlineCount}</strong>
          </div>
        </div>
      </div>

      {/* Search bar */}
      <div className="meridian-search-bar">
        <Search size={15} color="var(--text-dim)" />
        <input
          type="search"
          placeholder="Search facilities by name or ID..."
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          aria-label="Search facilities"
        />
        <span className="card-meta mono">
          {filteredFacilities.length} / {facilities.length} facilities
        </span>
      </div>

      <div className="hub-grid meridian-grid">
        {filteredFacilities.map((facility) => {
          const incoming = assignmentsByFacility[facility.facility_id] || [];
          const slots = buildBaySlots(facility, incoming.length);
          const remainingFree = facility.operational
            ? Math.max(
                0,
                facility.total_capacity - facility.occupied_capacity - incoming.length
              )
            : 0;
          const usedPct = facility.total_capacity
            ? Math.min(
                100,
                Math.round(((facility.occupied_capacity + incoming.length) / facility.total_capacity) * 100)
              )
            : 100;
          const barColor = !facility.operational || usedPct >= 85
            ? "var(--red)"
            : usedPct >= 70
            ? "var(--amber)"
            : "#2563eb";

          return (
            <section
              key={facility.facility_id}
              className={facility.operational ? "hub-card" : "hub-card offline"}
            >
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "flex-start",
                  gap: "12px",
                }}
              >
                <div>
                  <h2
                    className="card-title"
                    style={{ display: "flex", alignItems: "center", gap: "8px" }}
                  >
                    <Server
                      size={15}
                      color={facility.operational ? "var(--accent)" : "var(--red-fg)"}
                    />
                    {facility.name}
                  </h2>
                  <p className="card-meta" style={{ margin: "4px 0 0" }}>
                    {facility.facility_id} · Safe range {facility.min_storage_temp_c} to{" "}
                    {facility.max_storage_temp_c} C
                  </p>
                </div>
                <span
                  className={
                    facility.operational ? "risk-pill risk-LOW" : "risk-pill risk-CRITICAL"
                  }
                >
                  {facility.operational ? "Online" : "Offline"}
                </span>
              </div>

              <div>
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    fontSize: "12.5px",
                    marginBottom: "8px",
                    color: "var(--text-sub)",
                  }}
                >
                  <span>
                    Rescue bay usage ({facility.occupied_capacity} occupied +{" "}
                    {incoming.length} incoming)
                  </span>
                  <span className="mono" style={{ color: "var(--text-main)", fontWeight: 600 }}>
                    {remainingFree} open / {facility.total_capacity} ({usedPct}%)
                  </span>
                </div>
                <div className="util-bar-track" style={{ marginBottom: "8px" }}>
                  <div
                    className="util-bar-fill"
                    style={{ width: `${usedPct}%`, background: barColor }}
                  />
                </div>
                <div className="bay-row" aria-label={`Bay allocation for ${facility.name}`}>
                  {slots.map((status, index) => (
                    <span
                      key={index}
                      className={status === "free" ? "bay-slot" : `bay-slot ${status}`}
                      title={
                        status === "offline"
                          ? "Hub offline"
                          : status === "occupied"
                          ? "Already occupied"
                          : status === "rescued"
                          ? "Reserved for incoming rescue"
                          : "Available rescue bay"
                      }
                    />
                  ))}
                </div>
              </div>

              <div style={{ fontSize: "12.5px", color: "var(--text-sub)" }}>
                Supported cargo:{" "}
                <span style={{ color: "var(--text-main)" }}>
                  {facility.supported_cargo_types.map(formatCargoType).join(", ")}
                </span>
              </div>

              <div
                style={{
                  display: "flex",
                  flexDirection: "column",
                  gap: "6px",
                  minHeight: "34px",
                }}
              >
                {incoming.length === 0 ? (
                  <span style={{ fontSize: "12.5px", color: "var(--text-dim)" }}>
                    {facility.operational
                      ? "No incoming rescues currently routed here."
                      : "Out of service — shipments automatically rerouted to online backups."}
                  </span>
                ) : (
                  <div style={{ display: "flex", flexWrap: "wrap", gap: "6px" }}>
                    {incoming.map((assignment) => {
                      const shipment = shipmentsById[assignment.shipment_id];
                      return (
                        <button
                          key={assignment.shipment_id}
                          type="button"
                          className="filter-tab"
                          aria-pressed="true"
                          onClick={() => onSelectShipment(assignment.shipment_id)}
                          title={`Inspect ${assignment.shipment_id}`}
                        >
                          <span className="mono">{assignment.shipment_id}</span>
                          {shipment ? ` · ${Math.round(assignment.travel_time_min || 0)}m` : ""}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: "8px",
                  flexWrap: "wrap",
                  paddingTop: "10px",
                  borderTop: "1px solid var(--border)",
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    style={{ minBlockSize: "28px", padding: "3px 8px", fontSize: "12px" }}
                    disabled={busy || facility.total_capacity <= facility.occupied_capacity}
                    onClick={() =>
                      onAdjustCapacity(facility.facility_id, facility.total_capacity - 1)
                    }
                    title="Decrease simulated hub bay capacity"
                  >
                    <Minus size={12} />
                    Bay
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    style={{ minBlockSize: "28px", padding: "3px 8px", fontSize: "12px" }}
                    disabled={busy || facility.total_capacity >= 10}
                    onClick={() =>
                      onAdjustCapacity(facility.facility_id, facility.total_capacity + 1)
                    }
                    title="Increase simulated hub bay capacity"
                  >
                    <Plus size={12} />
                    Bay
                  </button>
                </div>

                {facility.operational ? (
                  <button
                    type="button"
                    className="btn btn-danger"
                    disabled={busy}
                    onClick={() => onTriggerOutage(facility.facility_id)}
                  >
                    <ZapOff size={14} />
                    Simulate Outage
                  </button>
                ) : (
                  <button
                    type="button"
                    className="btn btn-secondary"
                    disabled={busy}
                    onClick={() => onRestoreFacility(facility.facility_id)}
                  >
                    <RotateCcw size={14} />
                    Restore Hub
                  </button>
                )}
              </div>
            </section>
          );
        })}
      </div>

      <section className="card">
        <div className="card-header">
          <h2 className="card-title" style={{ display: "flex", alignItems: "center", gap: "8px" }}>
            <Activity size={15} color="var(--accent)" />
            Incident &amp; Replanning Decision History
          </h2>
          <span className="card-meta">{decisionHistory.length} backend records</span>
        </div>
        <div style={{ padding: "14px 18px", display: "flex", flexDirection: "column", gap: "10px" }}>
          {decisionHistory.length === 0 ? (
            <p style={{ margin: 0, fontSize: "13px", color: "var(--text-sub)" }}>
              No decisions recorded yet.
            </p>
          ) : (
            [...decisionHistory].reverse().map((entry) => (
              <div
                key={`${entry.step_index}-${entry.trigger}`}
                style={{
                  display: "flex",
                  alignItems: "baseline",
                  justifyContent: "space-between",
                  gap: "14px",
                  padding: "10px 12px",
                  borderRadius: "10px",
                  background: "var(--surface-subtle)",
                  border: "1px solid var(--border)",
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
                  <AlertTriangle
                    size={14}
                    color={
                      entry.trigger.includes("OUTAGE") || entry.trigger.includes("FAILURE")
                        ? "var(--amber)"
                        : "var(--accent)"
                    }
                  />
                  <div>
                    <div style={{ fontSize: "13px", fontWeight: 600 }}>
                      Step {entry.step_index} · {entry.trigger}
                    </div>
                    <div style={{ fontSize: "12.5px", color: "var(--text-sub)" }}>
                      {entry.summary}
                    </div>
                  </div>
                </div>
                <span className="card-meta mono">
                  t+{Math.round(entry.sim_minute)}m · {entry.rescued_count} rescues
                </span>
              </div>
            ))
          )}
        </div>
      </section>
    </div>
  );
}
