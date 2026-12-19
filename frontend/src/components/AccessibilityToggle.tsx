import { Contrast } from "lucide-react";

interface Props {
  highContrast: boolean;
  onToggle: () => void;
}

export function AccessibilityToggle({ highContrast, onToggle }: Props) {
  return (
    <button
      type="button"
      className={`btn btn-sm ${highContrast ? "btn-primary" : ""}`}
      onClick={onToggle}
      aria-pressed={highContrast}
      title="Toggle High-Contrast Accessibility Mode"
    >
      <Contrast size={12} />
    </button>
  );
}
