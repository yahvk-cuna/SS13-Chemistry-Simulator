import { ChevronDown, ChevronRight } from 'lucide-react';
import type { ReactNode } from 'react';

interface CollapsibleSectionProps {
  open: boolean;
  onToggle: () => void;
  panelId: string;
  label: ReactNode;
  srLegend?: string;
  asFieldset?: boolean;
  boxClassName?: string;
  children: ReactNode;
}

export function CollapsibleSection({
  open,
  onToggle,
  panelId,
  label,
  srLegend,
  asFieldset = true,
  boxClassName = 'sub-box',
  children,
}: CollapsibleSectionProps) {
  return (
    <>
      <button
        type="button"
        className="collapse-btn"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={onToggle}
      >
        {label}
        {open ? <ChevronDown size={14} aria-hidden="true" /> : <ChevronRight size={14} aria-hidden="true" />}
      </button>
      {open &&
        (asFieldset ? (
          <fieldset className={boxClassName} id={panelId}>
            {srLegend && <legend className="sr-only">{srLegend}</legend>}
            {children}
          </fieldset>
        ) : (
          <div className={boxClassName} id={panelId}>
            {children}
          </div>
        ))}
    </>
  );
}
