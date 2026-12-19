import React, { useEffect, useState } from "react";

interface InitialLoadingScreenProps {
  ready: boolean;
  lat: number;
  lon: number;
  locationLabel: string;
}

export const InitialLoadingScreen: React.FC<InitialLoadingScreenProps> = ({
  ready,
}) => {
  const [exiting, setExiting] = useState(false);
  const [unmounted, setUnmounted] = useState(ready);

  useEffect(() => {
    if (!ready) return;
    const t1 = window.setTimeout(() => setExiting(true), 80);
    const t2 = window.setTimeout(() => setUnmounted(true), 360);
    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
    };
  }, [ready]);

  if (unmounted) return null;

  return (
    <div
      className={`geo-splash ${exiting ? "geo-splash-exit" : ""}`}
      role="status"
      aria-live="polite"
      aria-label="Discovering nearby emergency facilities"
    >
      <div className="geo-splash-grid" aria-hidden="true" />

      <div className="geo-splash-minimal">
        {/* Clean light-theme map pulse */}
        <div className="geo-pulse-wrap" aria-hidden="true">
          <span className="geo-pulse-ring geo-pulse-ring-1" />
          <span className="geo-pulse-ring geo-pulse-ring-2" />
          <div className="geo-pulse-pin">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
              <path d="M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13c0-3.87-3.13-7-7-7z" />
              <circle cx="12" cy="9" r="2.5" fill="currentColor" />
            </svg>
          </div>
        </div>

        <div className="geo-splash-title">GeoAI Shelter</div>
        <div className="geo-splash-sub">
          {ready ? "Facilities ready" : "Discovering nearby shelters & hospitals…"}
        </div>

        <div className="geo-splash-bar" aria-hidden="true">
          <div className={`geo-splash-bar-fill ${ready ? "is-done" : ""}`} />
        </div>
      </div>
    </div>
  );
};
