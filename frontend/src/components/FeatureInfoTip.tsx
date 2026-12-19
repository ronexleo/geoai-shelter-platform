import { useEffect, useRef, useState } from "react";
import { Info } from "lucide-react";

interface Props {
  title: string;
  body: string;
  bullets?: string[];
  align?: "left" | "right";
  attached?: boolean;
  ariaLabel?: string;
}

/**
 * Compact attached/inline (i) info button that reveals a small explanation card
 * right beside the feature on hover or click (never full-screen or blocking).
 */
export function FeatureInfoTip({
  title,
  body,
  bullets,
  align = "left",
  attached = false,
  ariaLabel,
}: Props) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLSpanElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onDocClick = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, [open]);

  return (
    <span
      ref={wrapRef}
      className={`fit-wrap ${attached ? "fit-attached" : ""}`}
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
      onClick={(e) => e.stopPropagation()}
    >
      <button
        type="button"
        className={`fit-btn ${attached ? "fit-btn-attached" : ""}`}
        aria-label={ariaLabel || `How ${title} works`}
        aria-expanded={open}
        onClick={(e) => {
          e.stopPropagation();
          setOpen((v) => !v);
        }}
      >
        <Info size={11.5} />
      </button>
      {open && (
        <span className={`fit-pop fit-pop-${align}`} role="tooltip">
          <span className="fit-pop-title">{title}</span>
          <span className="fit-pop-body">{body}</span>
          {bullets && bullets.length > 0 && (
            <span className="fit-pop-bullets">
              {bullets.map((b, i) => (
                <span key={i}>• {b}</span>
              ))}
            </span>
          )}
        </span>
      )}
    </span>
  );
}
