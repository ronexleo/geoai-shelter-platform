import { useEffect, useState } from "react";
import { CheckCircle2, Navigation, Scale, X } from "lucide-react";
import { api } from "../api";
import type { FamilyGroup, ShelterSummary } from "../types";

interface Props {
  shelterIds: number[];
  userLocation: { lat: number; lon: number };
  group: FamilyGroup;
  onSelectShelter: (shelterId: number) => void;
  onClose: () => void;
}

export function ShelterCompareModal({ shelterIds, userLocation, group, onSelectShelter, onClose }: Props) {
  const [data, setData] = useState<{
    shelters: ShelterSummary[];
    redistribution_note: string | null;
    analysis: {
      recommended_shelter_id: number | null;
      explanation: string;
      key_tradeoffs: string[];
      generated_by: string;
      gemini_model: string | null;
    };
  } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    api
      .compareShelters(shelterIds, userLocation.lat, userLocation.lon, group)
      .then((res) => {
        if (!cancelled) setData(res);
      })
      .catch((e) => {
        if (!cancelled) setError("We couldn't compare these shelters right now. Please try again.");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [shelterIds.join(","), userLocation.lat, userLocation.lon, group]);

  const groupTotal = group.adults + group.children + group.elderly + group.disabilities;

  return (
    <div
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 50,
        background: "rgba(17, 24, 39, 0.45)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: 16,
      }}
    >
      <div
        style={{
          background: "#ffffff",
          border: "1px solid var(--border)",
          borderRadius: 4,
          width: "min(860px, 100%)",
          maxHeight: "90vh",
          display: "flex",
          flexDirection: "column",
          overflow: "hidden",
        }}
      >
        <div className="panel-header">
          <div style={{ display: "flex", alignItems: "center", gap: 7, fontWeight: 700, fontSize: 14 }}>
            <Scale size={16} color="#1d4ed8" /> Shelter Comparison ({shelterIds.length} Shelters · {groupTotal} Member
            {groupTotal > 1 ? "s" : ""})
          </div>
          <button className="btn btn-sm" onClick={onClose}>
            <X size={14} /> Close
          </button>
        </div>

        <div style={{ padding: 14, overflowY: "auto" }}>
          {loading && <div style={{ color: "var(--text-muted)" }}>Evaluating shelters against your group needs…</div>}
          {error && <div className="notice-box notice-red">{error}</div>}

          {data && (
            <>
              <div className="notice-box notice-blue" style={{ marginBottom: 12 }}>
                <div style={{ display: "flex", justifyContent: "space-between", fontWeight: 700, marginBottom: 4 }}>
                  <span>AI Match Assessment</span>
                  <span className="mono" style={{ fontSize: 10.5 }}>
                    {data.analysis.generated_by === "gemini" ? data.analysis.gemini_model : "grounded engine"}
                  </span>
                </div>
                <div>{data.analysis.explanation}</div>
              </div>

              <div style={{ overflowX: "auto" }}>
                <table className="data-table">
                  <thead>
                    <tr>
                      <th style={{ width: 160 }}>Parameter</th>
                      {data.shelters.map((sh) => {
                        const isBest = sh.shelter_id === data.analysis.recommended_shelter_id;
                        return (
                          <th key={sh.shelter_id}>
                            <div style={{ display: "flex", alignItems: "center", gap: 5, flexWrap: "wrap" }}>
                              <span>{sh.name}</span>
                              {isBest && (
                                <span className="badge badge-green" style={{ display: "inline-flex", gap: 3 }}>
                                  <CheckCircle2 size={10} /> Best Match
                                </span>
                              )}
                            </div>
                          </th>
                        );
                      })}
                    </tr>
                  </thead>
                  <tbody>
                    <tr>
                      <td><strong>Distance from location</strong></td>
                      {data.shelters.map((sh) => (
                        <td key={sh.shelter_id} className="mono">
                          {sh.distance_m != null ? `${(sh.distance_m / 1000).toFixed(2)} km` : "Unknown"}
                        </td>
                      ))}
                    </tr>
                    <tr>
                      <td><strong>Reported capacity</strong></td>
                      {data.shelters.map((sh) => {
                        const pct =
                          sh.total_capacity && sh.current_occupancy != null
                            ? `${Math.round((sh.current_occupancy / sh.total_capacity) * 100)}%`
                            : "Unknown";
                        const rem = sh.group_fit?.remaining_capacity;
                        return (
                          <td key={sh.shelter_id} className="mono">
                            {pct} {rem != null ? `(${rem} free)` : ""}
                          </td>
                        );
                      })}
                    </tr>
                    <tr>
                      <td><strong>Member Fit ({groupTotal})</strong></td>
                      {data.shelters.map((sh) => (
                        <td key={sh.shelter_id}>
                          <span className={`badge ${sh.group_fit?.fits_group ? "badge-green" : "badge-red"}`}>
                            {sh.group_fit?.fits_group ? "Fits Members" : "Cannot Fit"}
                          </span>
                          {sh.group_fit?.blockers?.[0] && (
                            <div style={{ fontSize: 11, color: "var(--red)", marginTop: 2 }}>
                              {sh.group_fit.blockers[0]}
                            </div>
                          )}
                        </td>
                      ))}
                    </tr>
                    <tr>
                      <td><strong>Safety score</strong></td>
                      {data.shelters.map((sh) => (
                        <td key={sh.shelter_id} className="mono">
                          {sh.score?.suitability_score.toFixed(1)} / 100
                        </td>
                      ))}
                    </tr>
                    <tr>
                      <td><strong>Data Confidence</strong></td>
                      {data.shelters.map((sh) => (
                        <td key={sh.shelter_id} className="mono">
                          {sh.score?.confidence_score.toFixed(1)} / 100
                        </td>
                      ))}
                    </tr>
                    <tr>
                      <td><strong>Structural Status</strong></td>
                      {data.shelters.map((sh) => (
                        <td key={sh.shelter_id} style={{ textTransform: "capitalize" }}>
                          {sh.structural_verification.replace(/_/g, " ")}
                        </td>
                      ))}
                    </tr>
                    <tr>
                      <td><strong>Medical Facilities</strong></td>
                      {data.shelters.map((sh) => (
                        <td key={sh.shelter_id} style={{ textTransform: "capitalize" }}>
                          {sh.medical_facilities.replace(/_/g, " ")}
                        </td>
                      ))}
                    </tr>
                    <tr>
                      <td><strong>Food / Water</strong></td>
                      {data.shelters.map((sh) => (
                        <td key={sh.shelter_id} style={{ textTransform: "capitalize" }}>
                          {sh.food_availability} / {sh.water_availability}
                        </td>
                      ))}
                    </tr>
                    <tr>
                      <td><strong>Wheelchair Access</strong></td>
                      {data.shelters.map((sh) => (
                        <td key={sh.shelter_id}>
                          {sh.wheelchair_accessible === true
                            ? "Yes"
                            : sh.wheelchair_accessible === false
                              ? "No"
                              : "Unknown"}
                        </td>
                      ))}
                    </tr>
                    <tr>
                      <td><strong>Contact</strong></td>
                      {data.shelters.map((sh) => (
                        <td key={sh.shelter_id} className="mono">
                          {sh.contact_phone || "112 / 1078"}
                        </td>
                      ))}
                    </tr>
                    <tr>
                      <td><strong>Action</strong></td>
                      {data.shelters.map((sh) => (
                        <td key={sh.shelter_id}>
                          <button
                            className="btn btn-primary btn-sm"
                            onClick={() => {
                              onSelectShelter(sh.shelter_id);
                              onClose();
                            }}
                          >
                            <Navigation size={12} /> Inspect & Route
                          </button>
                        </td>
                      ))}
                    </tr>
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
