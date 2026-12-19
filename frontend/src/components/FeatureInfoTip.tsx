import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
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
 * Compact attached/inline (i) info button that renders its tooltip via a Portal into document.body
 * with `position: fixed; z-index: 99999` and automatic viewport clamping so it can NEVER be clipped
 * or hidden underneath any sidebar, modal, or map layer.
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
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const btnRef = useRef<HTMLButtonElement | null>(null);
  const popRef = useRef<HTMLDivElement | null>(null);

  const computePos = () => {
    const el = btnRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const popW = 232;
    const margin = 10;
    let left = align === "right" ? rect.right - popW : rect.left;
    left = Math.max(margin, Math.min(window.innerWidth - popW - margin, left));
    let top = rect.bottom + 7;
    if (top + 130 > window.innerHeight) {
      top = Math.max(margin, rect.top - 125);
    }
    setPos({ top, left });
  };

  useEffect(() => {
    if (!open) return;
    computePos();
    const onDocDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (btnRef.current?.contains(t) || popRef.current?.contains(t)) return;
      setOpen(false);
    };
    const onReposition = () => computePos();
    document.addEventListener("mousedown", onDocDown);
    window.addEventListener("scroll", onReposition, true);
    window.addEventListener("resize", onReposition);
    return () => {
      document.removeEventListener("mousedown", onDocDown);
      window.removeEventListener("scroll", onReposition, true);
      window.removeEventListener("resize", onReposition);
    };
  }, [open, align]);

  const highContrastActive =
    typeof document !== "undefined" && !!document.querySelector(".app-shell.high-contrast, .admin-shell.high-contrast");

  return (
    <span
      className={`fit-wrap ${attached ? "fit-attached" : ""}`}
      onMouseEnter={() => {
        computePos();
        setOpen(true);
      }}
      onMouseLeave={() => setOpen(false)}
      onClick={(e) => e.stopPropagation()}
    >
      <button
        ref={btnRef}
        type="button"
        className={`fit-btn ${attached ? "fit-btn-attached" : ""}`}
        aria-label={ariaLabel || `How ${title} works`}
        aria-expanded={open}
        onClick={(e) => {
          e.stopPropagation();
          computePos();
          setOpen((v) => !v);
        }}
      >
        <Info size={11.5} />
      </button>
      {open &&
        pos &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            ref={popRef}
            className={`fit-pop-portal ${highContrastActive ? "is-hc" : ""}`}
            style={{ top: pos.top, left: pos.left }}
            role="tooltip"
            onMouseEnter={() => setOpen(true)}
            onMouseLeave={() => setOpen(false)}
          >
            <span className="fit-pop-title">{title}</span>
            <span className="fit-pop-body">{body}</span>
            {bullets && bullets.length > 0 && (
              <span className="fit-pop-bullets">
                {bullets.map((b, i) => (
                  <span key={i}>• {b}</span>
                ))}
              </span>
            )}
          </div>,
          document.body
        )}
    </span>
  );
}
