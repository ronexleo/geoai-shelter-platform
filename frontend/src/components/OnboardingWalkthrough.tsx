import { useState } from "react";
import { Crosshair, MapPin, Navigation, X } from "lucide-react";

const ONBOARDING_KEY = "geoai_onboarding_done_v1";

interface Props {
  onUseGps: () => void;
}

export function OnboardingWalkthrough({ onUseGps }: Props) {
  const [visible, setVisible] = useState<boolean>(() => {
    try {
      return !localStorage.getItem(ONBOARDING_KEY);
    } catch {
      return false;
    }
  });
  const [step, setStep] = useState(0);

  if (!visible) return null;

  function dismiss() {
    try {
      localStorage.setItem(ONBOARDING_KEY, "1");
    } catch {
      // ignore
    }
    setVisible(false);
  }

  const steps = [
    {
      icon: <Crosshair size={20} color="#1d4ed8" />,
      title: "1. Set Your Location",
      body: "Use live GPS, search any Indian city, or tap directly on the map. Your GPS coordinates stay ephemeral and are never stored on our servers.",
    },
    {
      icon: <MapPin size={20} color="#15803d" />,
      title: "2. Inspect Verified Shelters & Hazards",
      body: "Shelters are color-coded by a safety score that considers hazards, capacity, medical support, and your family's needs.",
    },
    {
      icon: <Navigation size={20} color="#dc2626" />,
      title: "3. Evacuate Safely or Trigger SOS",
      body: "Tap 'Evacuate Now' for turn-by-turn voice navigation in 12 Indian languages, pre-register anonymously, or use the red SOS button to alert emergency responders.",
    },
  ];

  const cur = steps[step];

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Quick Start Walkthrough">
      <div className="modal-card">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
          <span className="badge badge-blue">Quick Start · Step {step + 1} of 3</span>
          <button className="btn btn-sm" onClick={dismiss} aria-label="Skip walkthrough">
            <X size={13} />
          </button>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 8 }}>
          {cur.icon}
          <div style={{ fontWeight: 700, fontSize: 15 }}>{cur.title}</div>
        </div>
        <p style={{ fontSize: 12.5, color: "var(--text-muted)", lineHeight: 1.5, marginTop: 0 }}>{cur.body}</p>
        <div style={{ display: "flex", justifyContent: "space-between", gap: 8, marginTop: 14 }}>
          <button className="btn btn-sm" onClick={dismiss}>
            Skip
          </button>
          <div style={{ display: "flex", gap: 6 }}>
            {step === 0 && (
              <button
                className="btn btn-sm"
                onClick={() => {
                  onUseGps();
                  setStep(1);
                }}
              >
                Detect GPS
              </button>
            )}
            {step < 2 ? (
              <button className="btn btn-primary btn-sm" onClick={() => setStep((s) => s + 1)}>
                Next
              </button>
            ) : (
              <button className="btn btn-primary btn-sm" onClick={dismiss}>
                Start Using Map
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
