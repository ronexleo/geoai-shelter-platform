import { useEffect, useState } from "react";
import { CheckCircle2, Copy, Search, Users, X } from "lucide-react";
import { api } from "../api";
import type { FamilyGroup, ReunificationProfile, ShelterSummary } from "../types";
import { FeatureInfoTip } from "./FeatureInfoTip";

interface Props {
  open: boolean;
  onClose: () => void;
  members: FamilyGroup;
  onSaveMembers: (next: FamilyGroup) => void;
  shelters: ShelterSummary[];
  onMatched?: (msg: string) => void;
}

export function ReunificationHub({ open, onClose, members, onSaveMembers, shelters, onMatched }: Props) {
  const [tab, setTab] = useState<"members" | "register" | "search">("members");
  const [draft, setDraft] = useState<FamilyGroup>(members);

  const [seekerName, setSeekerName] = useState("");
  const [seekerContact, setSeekerContact] = useState("");
  const [missingName, setMissingName] = useState("");
  const [missingDesc, setMissingDesc] = useState("");
  const [shelterId, setShelterId] = useState<string>("");
  const [createdProfile, setCreatedProfile] = useState<ReunificationProfile | null>(null);
  const [copied, setCopied] = useState(false);

  const [searchCode, setSearchCode] = useState("");
  const [searchName, setSearchName] = useState("");
  const [results, setResults] = useState<ReunificationProfile[]>([]);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setDraft(members);
      setMsg(null);
    }
  }, [open, members]);

  if (!open) return null;

  const totalMembers = Math.max(1, draft.adults + draft.children + draft.elderly + draft.disabilities);

  function handleSaveGroup(e: React.FormEvent) {
    e.preventDefault();
    onSaveMembers(draft);
    onClose();
  }

  async function handleRegister(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    try {
      const prof = await api.reunificationRegister({
        seeker_name: seekerName.trim(),
        seeker_contact: seekerContact.trim() || undefined,
        missing_person_name: missingName.trim(),
        missing_person_description: missingDesc.trim() || undefined,
        shelter_id: shelterId ? Number(shelterId) : undefined,
      });
      setCreatedProfile(prof);
      setMsg(`Registered! Share code ${prof.reunification_code} with family members.`);
    } catch (err: any) {
      setMsg("We couldn't create the check-in right now. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  async function handleSearch(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    try {
      const res = await api.reunificationSearch({
        reunification_code: searchCode.trim() || undefined,
        missing_person_name: searchName.trim() || undefined,
      });
      setResults(res);
      if (res.length === 0) setMsg("No matching check-in records found.");
    } catch (err: any) {
      setMsg("We couldn't search check-ins right now. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  async function handleConfirmMatch(prof: ReunificationProfile) {
    setBusy(true);
    try {
      const m = await api.reunificationMatch(prof.id, {
        reunification_code: prof.reunification_code,
        shelter_id: prof.shelter_id || (shelters[0]?.shelter_id ?? undefined),
        match_confidence: prof.match_confidence || 95,
      });
      const text = `Family member located! Code ${prof.reunification_code} matched at ${m.shelter_name || "Assigned Shelter"}.`;
      setMsg(text);
      onMatched?.(text);
    } catch (err: any) {
      setMsg("We couldn't confirm this match right now. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Members and Family Check-In">
      <div className="modal-card" style={{ maxWidth: 480 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
          <div style={{ fontWeight: 700, fontSize: 14, display: "flex", alignItems: "center", gap: 6 }}>
            <Users size={16} color="#1d4ed8" /> Members & Family Check-In
          </div>
          <button className="btn btn-sm" onClick={onClose} aria-label="Close Members modal">
            <X size={14} />
          </button>
        </div>

        <div style={{ display: "flex", gap: 6, marginBottom: 10, flexWrap: "wrap", alignItems: "center" }}>
          <button className={`btn btn-sm ${tab === "members" ? "btn-primary" : ""}`} onClick={() => setTab("members")}>
            My Members ({totalMembers})
          </button>
          <span className="attached-pill-group">
            <button
              className={`btn btn-sm attached-main-btn ${tab === "register" ? "btn-primary" : ""}`}
              onClick={() => setTab("register")}
            >
              Register Check-In Code
            </button>
            <FeatureInfoTip
              attached
              title="Register Check-In Code"
              body="Creates a 6-character family code tied to your shelter so separated relatives can search the code and find where you checked in."
            />
          </span>
          <span className="attached-pill-group">
            <button
              className={`btn btn-sm attached-main-btn ${tab === "search" ? "btn-primary" : ""}`}
              onClick={() => setTab("search")}
            >
              <Search size={12} /> Find Separated Member
            </button>
            <FeatureInfoTip
              attached
              align="right"
              title="Find Separated Family"
              body="Search by 6-character check-in code or person's name to locate a separated family member and confirm a shelter match."
            />
          </span>
        </div>

        {msg && <div className="notice-box notice-blue" style={{ fontSize: 11.5, marginBottom: 8 }}>{msg}</div>}

        {tab === "members" && (
          <form onSubmit={handleSaveGroup} style={{ display: "flex", flexDirection: "column", gap: 9 }}>
            <div style={{ fontSize: 11.5, color: "var(--text-muted)" }}>
              Set everyone travelling with you. Saving immediately recalculates shelter recommendations, capacity fit, wheelchair/medical matching, and required supplies.
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
              <div>
                <label className="field-label">Adults</label>
                <input
                  className="text-input"
                  type="number"
                  min={1}
                  max={20}
                  value={draft.adults}
                  onChange={(e) => setDraft({ ...draft, adults: Math.max(1, Number(e.target.value) || 1) })}
                />
              </div>
              <div>
                <label className="field-label">Children / Infants</label>
                <input
                  className="text-input"
                  type="number"
                  min={0}
                  max={20}
                  value={draft.children}
                  onChange={(e) => setDraft({ ...draft, children: Math.max(0, Number(e.target.value) || 0) })}
                />
              </div>
              <div>
                <label className="field-label">Elderly</label>
                <input
                  className="text-input"
                  type="number"
                  min={0}
                  max={20}
                  value={draft.elderly}
                  onChange={(e) => setDraft({ ...draft, elderly: Math.max(0, Number(e.target.value) || 0) })}
                />
              </div>
              <div>
                <label className="field-label">Wheelchair / Mobility Needs</label>
                <input
                  className="text-input"
                  type="number"
                  min={0}
                  max={20}
                  value={draft.disabilities}
                  onChange={(e) => setDraft({ ...draft, disabilities: Math.max(0, Number(e.target.value) || 0) })}
                />
              </div>
            </div>
            <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12, cursor: "pointer" }}>
              <input
                type="checkbox"
                checked={draft.needs_medical}
                onChange={(e) => setDraft({ ...draft, needs_medical: e.target.checked })}
              />
              <span>Medical assistance / clinic required (oxygen, medicines, injury care)</span>
            </label>
            <button className="btn btn-primary" type="submit">
              Save Members ({totalMembers}) & Recalculate Recommendations
            </button>
          </form>
        )}

        {tab === "register" && (
          <>
            {createdProfile && (
              <div className="notice-box" style={{ background: "#f0fdf4", borderColor: "#86efac", color: "#14532d", marginBottom: 10, textAlign: "center" }}>
                <div style={{ fontSize: 11, fontWeight: 600 }}>FAMILY CHECK-IN CODE</div>
                <div className="mono" style={{ fontSize: 24, fontWeight: 800, letterSpacing: "0.08em", margin: "4px 0" }}>
                  {createdProfile.reunification_code}
                </div>
                <button
                  className="btn btn-sm"
                  onClick={() => {
                    navigator.clipboard?.writeText(createdProfile.reunification_code);
                    setCopied(true);
                    window.setTimeout(() => setCopied(false), 2000);
                  }}
                >
                  <Copy size={11} /> {copied ? "Copied!" : "Copy Code"}
                </button>
              </div>
            )}
            <form onSubmit={handleRegister} style={{ display: "flex", flexDirection: "column", gap: 7 }}>
              <input className="text-input" placeholder="Your name *" value={seekerName} onChange={(e) => setSeekerName(e.target.value)} required />
              <input className="text-input" placeholder="Contact phone / email (optional)" value={seekerContact} onChange={(e) => setSeekerContact(e.target.value)} />
              <input className="text-input" placeholder="Member looking for / checking in *" value={missingName} onChange={(e) => setMissingName(e.target.value)} required />
              <input className="text-input" placeholder="Description / clothing / medical notes" value={missingDesc} onChange={(e) => setMissingDesc(e.target.value)} />
              <select className="text-input" value={shelterId} onChange={(e) => setShelterId(e.target.value)}>
                <option value="">Select shelter where waiting (optional)</option>
                {shelters.map((s) => (
                  <option key={s.shelter_id} value={s.shelter_id}>{s.name}</option>
                ))}
              </select>
              <button className="btn btn-primary" type="submit" disabled={busy}>
                {busy ? "Generating Code…" : "Generate 6-Char Check-In Code"}
              </button>
            </form>
          </>
        )}

        {tab === "search" && (
          <div>
            <form onSubmit={handleSearch} style={{ display: "flex", flexDirection: "column", gap: 7, marginBottom: 10 }}>
              <input
                className="text-input mono"
                placeholder="Enter 6-char code (e.g. K7M-2P9)"
                value={searchCode}
                onChange={(e) => setSearchCode(e.target.value.toUpperCase())}
              />
              <input
                className="text-input"
                placeholder="Or search by name / description"
                value={searchName}
                onChange={(e) => setSearchName(e.target.value)}
              />
              <button className="btn btn-primary" type="submit" disabled={busy}>
                <Search size={13} /> {busy ? "Searching…" : "Find Family Member"}
              </button>
            </form>

            <div style={{ maxHeight: 200, overflowY: "auto", display: "flex", flexDirection: "column", gap: 6 }}>
              {results.map((r) => (
                <div key={r.id} style={{ padding: 8, border: "1px solid var(--border)", borderRadius: 3, fontSize: 11.5 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", fontWeight: 700 }}>
                    <span>{r.missing_person_name}</span>
                    <span className="mono badge badge-blue">{r.reunification_code}</span>
                  </div>
                  <div style={{ color: "var(--text-muted)", marginTop: 2 }}>
                    Registered by: {r.seeker_name || "Private check-in"} · Shelter: {r.shelter_name || "Unassigned"} · Confidence: {r.match_confidence || 85}%
                  </div>
                  {r.missing_person_description && <div style={{ marginTop: 2 }}>{r.missing_person_description}</div>}
                  <button
                    className="btn btn-primary btn-sm"
                    style={{ marginTop: 6 }}
                    disabled={busy || r.status === "matched"}
                    onClick={() => handleConfirmMatch(r)}
                  >
                    <CheckCircle2 size={11} /> {r.status === "matched" ? "Already Matched" : "Confirm Member Match"}
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
