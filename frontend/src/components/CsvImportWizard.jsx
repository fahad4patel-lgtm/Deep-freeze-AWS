import { useMemo, useState } from "react";
import { Building2, CheckCircle2, Download, FileSpreadsheet, Upload } from "lucide-react";
import { api } from "../api";

const SAMPLE_CSV = `shipment_id,name,cargo_type,lat,lon,dest_lat,dest_lon,eta_destination_min,min_temp_c,max_temp_c,target_temp_c,cargo_value_usd,priority,current_temp_c,ambient_temp_c
SHP-2001,Oncology Biologics A,BIOLOGICS_CHILLED,19.12,72.90,18.52,73.85,140,2,8,5,210000,5,7.1,33
SHP-2002,Vaccines Batch B,VACCINES_REFRIGERATED,19.04,72.86,18.52,73.85,160,2,8,4,175000,4,,32
SHP-2003,Frozen Plasma C,FROZEN_PLASMA,19.18,72.94,18.52,73.85,130,-25,-15,-20,130000,4,-16.2,31`;

const FIELDS = [
  { key: "shipment_id", label: "Shipment ID", req: false },
  { key: "name", label: "Name", req: false },
  { key: "cargo_type", label: "Cargo Type", req: false },
  { key: "lat", label: "Origin Lat", req: true },
  { key: "lon", label: "Origin Lon", req: true },
  { key: "dest_lat", label: "Dest Lat", req: true },
  { key: "dest_lon", label: "Dest Lon", req: true },
  { key: "current_temp_c", label: "Current Temp (°C)", req: false },
  { key: "cargo_value_usd", label: "Cargo Value (USD)", req: false },
];

export function CsvImportWizard({ session, onOpenOnboarding, onImported }) {
  const [step, setStep] = useState(1);
  const [csvText, setCsvText] = useState(SAMPLE_CSV);
  const [mapping, setMapping] = useState({});
  const [report, setReport] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  const parsedPreview = useMemo(() => {
    const lines = csvText.trim().split(/\r?\n/).filter(Boolean);
    if (!lines.length) return { headers: [], rows: [] };
    const headers = lines[0].split(",").map((h) => h.trim());
    const rows = lines.slice(1, 6).map((line) => line.split(",").map((c) => c.trim()));
    return { headers, rows };
  }, [csvText]);

  const handleFile = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      setCsvText(String(reader.result || ""));
      setStep(2);
    };
    reader.readAsText(file);
  };

  const downloadTemplate = () => {
    const blob = new Blob([SAMPLE_CSV], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "deepfreeze-import-template.csv";
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleRunImport = async () => {
    if (!session) {
      setError("Sign in or create an organisation workspace first to persist imported shipments.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await api.importOrgShipmentsCsv(
        session.org.org_id,
        session.token,
        csvText,
        mapping
      );
      setReport(res);
      setStep(5);
      onImported?.(res);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const steps = ["Upload CSV", "Preview", "Map Columns", "Validate", "Result"];

  return (
    <div className="light-workspace">
      <div className="lw-header">
        <div>
          <h2 className="lw-title">CSV Shipment Import</h2>
          <p className="lw-sub">
            Upload, preview, map columns, and validate shipments before adding them to your organisation.
          </p>
        </div>
        <button type="button" className="lw-btn lw-btn-secondary" onClick={downloadTemplate}>
          <Download size={14} /> Sample CSV Template
        </button>
      </div>

      {!session ? (
        <div className="lw-banner">
          <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
            <Building2 size={16} />
            <span>
              You are viewing <strong>Demo Mode</strong>. Create or sign in to an organisation to save
              imported shipments in DynamoDB.
            </span>
          </div>
          <button type="button" className="lw-btn lw-btn-primary lw-btn-sm" onClick={onOpenOnboarding}>
            Set Up Organisation
          </button>
        </div>
      ) : null}

      <div className="lw-wizard-layout">
        <div className="lw-card" style={{ padding: "22px" }}>
          {error ? <div className="lw-error">{error}</div> : null}

          {step === 1 ? (
            <div className="lw-dropzone">
              <FileSpreadsheet size={34} color="#0D9488" />
              <h3>Select a CSV file to import</h3>
              <p className="lw-cell-sub">
                Blank temperature cells are preserved strictly as missing sensor readings—never fabricated.
              </p>
              <label className="lw-btn lw-btn-primary" style={{ cursor: "pointer" }}>
                <Upload size={14} /> Choose CSV File
                <input type="file" accept=".csv,text/csv" style={{ display: "none" }} onChange={handleFile} />
              </label>
              <button type="button" className="lw-btn lw-btn-secondary" onClick={() => setStep(2)}>
                Use Pasted / Sample CSV
              </button>
            </div>
          ) : null}

          {step === 2 ? (
            <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
              <textarea
                className="lw-textarea mono"
                rows={5}
                value={csvText}
                onChange={(e) => setCsvText(e.target.value)}
                aria-label="CSV data input"
              />
              <div className="lw-table-wrap">
                <table className="lw-table">
                  <thead>
                    <tr>
                      {parsedPreview.headers.map((h) => (
                        <th key={h}>{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {parsedPreview.rows.map((r, i) => (
                      <tr key={i}>
                        {r.map((cell, j) => (
                          <td key={j} className="mono">
                            {cell === "" ? <span className="lw-cell-sub">missing</span> : cell}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div style={{ display: "flex", justifyContent: "space-between" }}>
                <button type="button" className="lw-btn lw-btn-secondary" onClick={() => setStep(1)}>
                  Back
                </button>
                <button type="button" className="lw-btn lw-btn-primary" onClick={() => setStep(3)}>
                  Continue to Column Mapping
                </button>
              </div>
            </div>
          ) : null}

          {step === 3 ? (
            <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
              <div className="lw-map-grid">
                {FIELDS.map((f) => (
                  <label key={f.key} className="lw-field">
                    <span>
                      {f.label} {f.req ? <strong style={{ color: "#e11d48" }}>*</strong> : null}
                    </span>
                    <select
                      className="lw-select"
                      value={mapping[f.key] || ""}
                      onChange={(e) => setMapping((prev) => ({ ...prev, [f.key]: e.target.value }))}
                    >
                      <option value="">Auto ({f.key})</option>
                      {parsedPreview.headers.map((h) => (
                        <option key={h} value={h}>
                          {h}
                        </option>
                      ))}
                    </select>
                  </label>
                ))}
              </div>
              <div style={{ display: "flex", justifyContent: "space-between" }}>
                <button type="button" className="lw-btn lw-btn-secondary" onClick={() => setStep(2)}>
                  Back
                </button>
                <button type="button" className="lw-btn lw-btn-primary" onClick={() => setStep(4)}>
                  Review &amp; Validate
                </button>
              </div>
            </div>
          ) : null}

          {step === 4 ? (
            <div style={{ display: "flex", flexDirection: "column", gap: "14px" }}>
              <p className="lw-sub" style={{ margin: 0 }}>
                Ready to validate <strong>{parsedPreview.rows.length}+ row(s)</strong> against the
                backend Pydantic <code>Shipment</code> model and store under{" "}
                <strong className="mono">{session?.org?.org_id || "NO ORG SELECTED"}</strong>.
              </p>
              <div style={{ display: "flex", justifyContent: "space-between" }}>
                <button type="button" className="lw-btn lw-btn-secondary" onClick={() => setStep(3)}>
                  Back
                </button>
                <button
                  type="button"
                  className="lw-btn lw-btn-primary"
                  disabled={busy || !session}
                  onClick={handleRunImport}
                >
                  {busy ? "Importing..." : "Validate & Import Shipments"}
                </button>
              </div>
            </div>
          ) : null}

          {step === 5 && report ? (
            <div style={{ display: "flex", flexDirection: "column", gap: "12px", alignItems: "flex-start" }}>
              <div style={{ display: "flex", alignItems: "center", gap: "8px", color: "#059669" }}>
                <CheckCircle2 size={22} />
                <h3 style={{ margin: 0 }}>Import Complete</h3>
              </div>
              <p className="lw-sub" style={{ margin: 0 }}>
                Imported <strong>{report.imported_count}</strong> shipment(s) &middot; Skipped{" "}
                <strong>{report.skipped_count}</strong> invalid row(s).
              </p>
              {report.errors?.length ? <div className="lw-error">{report.errors.join(" | ")}</div> : null}
              <button type="button" className="lw-btn lw-btn-primary" onClick={() => setStep(1)}>
                Import Another File
              </button>
            </div>
          ) : null}
        </div>

        <aside className="lw-card lw-stepper-side">
          <h3 style={{ margin: "0 0 12px", fontSize: "14px" }}>Import Progress</h3>
          {steps.map((label, idx) => {
            const num = idx + 1;
            const done = step > num;
            const active = step === num;
            return (
              <button
                key={label}
                type="button"
                className={active ? "lw-step active" : done ? "lw-step done" : "lw-step"}
                onClick={() => setStep(num)}
              >
                <span className="mono lw-step-pct">{done ? "100%" : active ? "NOW" : "0%"}</span>
                <span>{label}</span>
              </button>
            );
          })}
        </aside>
      </div>
    </div>
  );
}
