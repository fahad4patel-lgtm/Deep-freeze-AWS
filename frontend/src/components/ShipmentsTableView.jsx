import { useMemo, useState } from "react";
import {
  ArrowUpDown,
  ChevronLeft,
  ChevronRight,
  Download,
  Plus,
  Search,
  Upload,
  X,
} from "lucide-react";

function formatCargo(cargo) {
  return (cargo || "").replaceAll("_", " ").toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());
}

function downloadShipmentsCsv(rows) {
  const header = "shipment_id,name,cargo_type,current_temp_c,min_temp_c,max_temp_c,breach_prob,status,facility_id";
  const lines = rows.map(({ s, a, asmt }) =>
    [
      s.shipment_id,
      `"${(s.name || "").replaceAll('"', '""')}"`,
      s.cargo_type,
      asmt?.estimated_current_temp_c?.toFixed(2) ?? "",
      s.min_temp_c,
      s.max_temp_c,
      asmt?.breach_probability?.toFixed(3) ?? "",
      a?.state || "PENDING",
      a?.primary_facility_id || "",
    ].join(",")
  );
  const blob = new Blob([[header, ...lines].join("\n")], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = "deepfreeze-shipments.csv";
  link.click();
  URL.revokeObjectURL(url);
}

export function ShipmentsTableView({
  shipments,
  assessmentsById,
  assignmentsById,
  facilitiesById,
  onOpenImport,
  onOpenOnboarding,
  onInspectInDispatch,
}) {
  const [statusFilter, setStatusFilter] = useState("all");
  const [cargoFilter, setCargoFilter] = useState("all");
  const [search, setSearch] = useState("");
  const [sortBy, setSortBy] = useState("risk");
  const [sortDir, setSortDir] = useState("desc");
  const [page, setPage] = useState(1);
  const [selectedRowId, setSelectedRowId] = useState(null);
  const pageSize = 8;

  const enriched = useMemo(() => {
    return shipments.map((s) => ({
      s,
      asmt: assessmentsById[s.shipment_id],
      a: assignmentsById[s.shipment_id],
    }));
  }, [shipments, assessmentsById, assignmentsById]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return enriched
      .filter(({ s, asmt, a }) => {
        if (statusFilter === "at_risk" && asmt?.risk_tier !== "HIGH" && asmt?.risk_tier !== "CRITICAL") return false;
        if (statusFilter === "critical" && asmt?.risk_tier !== "CRITICAL") return false;
        if (statusFilter === "rescued" && a?.action !== "RESCUE") return false;
        if (statusFilter === "completed" && a?.state !== "COMPLETED") return false;
        if (statusFilter === "dark" && s.sensor_status !== "DISCONNECTED") return false;
        if (cargoFilter !== "all" && s.cargo_type !== cargoFilter) return false;
        if (q) {
          const hay = `${s.shipment_id} ${s.name} ${s.cargo_type} ${a?.primary_facility_id || ""}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((x, y) => {
        const mult = sortDir === "asc" ? 1 : -1;
        if (sortBy === "id") return x.s.shipment_id.localeCompare(y.s.shipment_id) * mult;
        if (sortBy === "value") return (x.s.cargo_value_usd - y.s.cargo_value_usd) * mult;
        if (sortBy === "temp") {
          const tx = x.asmt?.estimated_current_temp_c ?? 0;
          const ty = y.asmt?.estimated_current_temp_c ?? 0;
          return (tx - ty) * mult;
        }
        const rx = x.asmt?.breach_probability ?? 0;
        const ry = y.asmt?.breach_probability ?? 0;
        return (rx - ry) * mult;
      });
  }, [enriched, statusFilter, cargoFilter, search, sortBy, sortDir]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const pageRows = filtered.slice((safePage - 1) * pageSize, safePage * pageSize);

  const selectedEntry = selectedRowId
    ? enriched.find((e) => e.s.shipment_id === selectedRowId)
    : null;

  const toggleSort = (col) => {
    if (sortBy === col) setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    else {
      setSortBy(col);
      setSortDir("desc");
    }
  };

  const cargoTypes = useMemo(
    () => Array.from(new Set(shipments.map((s) => s.cargo_type))),
    [shipments]
  );

  return (
    <div className="light-workspace">
      <div className="lw-header">
        <div>
          <h2 className="lw-title">Shipments</h2>
          <p className="lw-sub">
            {filtered.length} of {shipments.length} active shipments shown
          </p>
        </div>
        <div className="lw-header-actions">
          <button
            type="button"
            className="lw-btn lw-btn-secondary"
            onClick={() => downloadShipmentsCsv(filtered)}
          >
            <Download size={14} />
            Export CSV
          </button>
          <button
            type="button"
            className="lw-btn lw-btn-secondary"
            onClick={onOpenImport}
          >
            <Upload size={14} />
            Import CSV
          </button>
          <button
            type="button"
            className="lw-btn lw-btn-primary"
            onClick={onOpenOnboarding}
          >
            <Plus size={14} />
            Add Shipment
          </button>
        </div>
      </div>

      <div className="lw-card">
        <div className="lw-toolbar">
          <div className="lw-tabs" role="group" aria-label="Filter shipments by status">
            {[
              { id: "all", label: "All" },
              { id: "at_risk", label: "At Risk" },
              { id: "critical", label: "Critical" },
              { id: "rescued", label: "Rescued" },
              { id: "completed", label: "Completed" },
              { id: "dark", label: "Sensor Offline" },
            ].map((t) => (
              <button
                key={t.id}
                type="button"
                className={statusFilter === t.id ? "lw-tab active" : "lw-tab"}
                onClick={() => {
                  setStatusFilter(t.id);
                  setPage(1);
                }}
              >
                {t.label}
              </button>
            ))}
          </div>

          <div className="lw-filters-right">
            <div className="lw-search">
              <Search size={14} />
              <input
                type="search"
                placeholder="Search ID, cargo, hub..."
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(1);
                }}
                aria-label="Search shipments"
              />
            </div>
            <select
              className="lw-select"
              value={cargoFilter}
              onChange={(e) => {
                setCargoFilter(e.target.value);
                setPage(1);
              }}
              aria-label="Filter by cargo type"
            >
              <option value="all">All Cargo</option>
              {cargoTypes.map((ct) => (
                <option key={ct} value={ct}>
                  {formatCargo(ct)}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="lw-table-wrap">
          <table className="lw-table">
            <thead>
              <tr>
                <th>
                  <button type="button" className="lw-sort-btn" onClick={() => toggleSort("id")}>
                    Shipment <ArrowUpDown size={12} />
                  </button>
                </th>
                <th>Cargo</th>
                <th>
                  <button type="button" className="lw-sort-btn" onClick={() => toggleSort("temp")}>
                    Current / Safe Range <ArrowUpDown size={12} />
                  </button>
                </th>
                <th>
                  <button type="button" className="lw-sort-btn" onClick={() => toggleSort("risk")}>
                    Risk <ArrowUpDown size={12} />
                  </button>
                </th>
                <th>TTB (P10–P90)</th>
                <th>Assigned Facility</th>
                <th>Status</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {pageRows.length === 0 ? (
                <tr>
                  <td colSpan={8} className="lw-empty-cell">
                    No shipments match the selected filters.
                  </td>
                </tr>
              ) : (
                pageRows.map(({ s, asmt, a }) => {
                  const tier = asmt?.risk_tier || "LOW";
                  const facName = a?.primary_facility_id
                    ? facilitiesById[a.primary_facility_id]?.name || a.primary_facility_id
                    : "Planned route";
                  const ttbText =
                    asmt?.time_to_breach_p50_min != null
                      ? `${Math.round(asmt.time_to_breach_p10_min ?? 0)}–${Math.round(
                          asmt.time_to_breach_p90_min ?? asmt.time_to_breach_p50_min
                        )}m`
                      : "Safe";

                  return (
                    <tr
                      key={s.shipment_id}
                      onClick={() => setSelectedRowId(s.shipment_id)}
                      className={selectedRowId === s.shipment_id ? "lw-row selected" : "lw-row"}
                    >
                      <td>
                        <strong className="mono">{s.shipment_id}</strong>
                        <div className="lw-cell-sub">{s.name}</div>
                      </td>
                      <td>
                        <div>{formatCargo(s.cargo_type)}</div>
                        <div className="lw-cell-sub mono">
                          ${Math.round(s.cargo_value_usd).toLocaleString()}
                        </div>
                      </td>
                      <td className="mono">
                        <strong>
                          {asmt ? `${asmt.estimated_current_temp_c.toFixed(1)}°C` : "--"}
                        </strong>
                        <div className="lw-cell-sub">
                          [{s.min_temp_c}°, {s.max_temp_c}°C]
                        </div>
                      </td>
                      <td>
                        <span className={`lw-pill lw-${tier}`}>
                          {tier} · {Math.round((asmt?.breach_probability ?? 0) * 100)}%
                        </span>
                      </td>
                      <td className="mono">{ttbText}</td>
                      <td>
                        <div>{facName}</div>
                        <div className="lw-cell-sub">
                          {a?.travel_time_min ? `${Math.round(a.travel_time_min)} min drive` : "—"}
                        </div>
                      </td>
                      <td>
                        <span className="lw-status-pill">
                          {s.sensor_status === "DISCONNECTED"
                            ? "Signal Gap"
                            : a?.state || "PENDING"}
                        </span>
                      </td>
                      <td>
                        <button
                          type="button"
                          className="lw-btn lw-btn-secondary lw-btn-sm"
                          onClick={(e) => {
                            e.stopPropagation();
                            onInspectInDispatch(s.shipment_id);
                          }}
                        >
                          Inspect
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        <div className="lw-pagination">
          <span className="lw-cell-sub">
            Page {safePage} of {totalPages}
          </span>
          <div style={{ display: "flex", gap: "6px" }}>
            <button
              type="button"
              className="lw-btn lw-btn-secondary lw-btn-sm"
              disabled={safePage <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
            >
              <ChevronLeft size={14} /> Prev
            </button>
            <button
              type="button"
              className="lw-btn lw-btn-secondary lw-btn-sm"
              disabled={safePage >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
            >
              Next <ChevronRight size={14} />
            </button>
          </div>
        </div>
      </div>

      {selectedEntry ? (
        <aside className="lw-drawer" aria-label="Shipment detail drawer">
          <div className="lw-drawer-head">
            <div>
              <strong className="mono" style={{ fontSize: "16px" }}>
                {selectedEntry.s.shipment_id}
              </strong>
              <div className="lw-cell-sub">{selectedEntry.s.name}</div>
            </div>
            <button
              type="button"
              className="lw-btn lw-btn-secondary lw-btn-sm"
              onClick={() => setSelectedRowId(null)}
              aria-label="Close detail drawer"
            >
              <X size={14} />
            </button>
          </div>
          <div className="lw-drawer-grid">
            <div>
              <small>Cargo Type</small>
              <strong>{formatCargo(selectedEntry.s.cargo_type)}</strong>
            </div>
            <div>
              <small>Sensor Status</small>
              <strong>{selectedEntry.s.sensor_status}</strong>
            </div>
            <div>
              <small>Breach Probability</small>
              <strong className="mono">
                {Math.round((selectedEntry.asmt?.breach_probability ?? 0) * 100)}%
              </strong>
            </div>
            <div>
              <small>Recommendation</small>
              <strong>
                {selectedEntry.a?.action === "RESCUE"
                  ? `Divert -> ${selectedEntry.a.primary_facility_id}`
                  : "Continue route"}
              </strong>
            </div>
          </div>
          <p className="lw-cell-sub" style={{ margin: 0 }}>
            {selectedEntry.a?.rationale || "No diversion rationale available."}
          </p>
          <button
            type="button"
            className="lw-btn lw-btn-primary"
            onClick={() => onInspectInDispatch(selectedEntry.s.shipment_id)}
          >
            Open Full Telemetry in Live Dispatch
          </button>
        </aside>
      ) : null}
    </div>
  );
}
