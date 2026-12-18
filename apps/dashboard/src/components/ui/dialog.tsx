// ADDED: minimal controlled dialog (confirm flows, Admin forms) — no portal library,
// Escape + backdrop close, focus ring from tokens. Backdrop blur + fade/scale-in
// transition on mount (no exit animation — closes instantly, kept lazy).
import { useEffect, useState, type ReactNode } from "react";
import { X } from "lucide-react";
import { Button } from "./button.tsx";
import { cn } from "../../lib/cn.ts";

export function Dialog({
  open,
  onClose,
  title,
  children,
  className,
  sheet = false,
  footer,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
  className?: string;
  /** On phones, rise from the bottom edge full-width (a sheet) instead of a
   * small floating box; from `sm` up it is the usual centred dialog. */
  sheet?: boolean;
  /** Pinned under the scrolling body, so the main actions never scroll away. */
  footer?: ReactNode;
}) {
  const [show, setShow] = useState(false);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    const raf = requestAnimationFrame(() => setShow(true));
    return () => {
      window.removeEventListener("keydown", onKey);
      cancelAnimationFrame(raf);
      setShow(false);
    };
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className={cn(
        "fixed inset-0 z-40 flex justify-center bg-ink/40 backdrop-blur-sm",
        sheet ? "items-end p-0 sm:items-center sm:p-4" : "items-center p-2 sm:p-4",
        "transition-opacity duration-fast",
        show ? "opacity-100" : "opacity-0",
      )}
      onClick={onClose}
      role="presentation"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={cn(
          "flex w-full min-w-0 max-w-lg flex-col overflow-hidden border border-hairline bg-surface shadow-card sm:max-h-[calc(100dvh-2rem)] sm:rounded-lg",
          sheet
            ? "max-h-[92dvh] rounded-t-lg border-b-0 sm:border-b"
            : "max-h-[calc(100dvh-1rem)] rounded-lg",
          "transition-all duration-fast motion-reduce:transition-none",
          sheet
            ? show
              ? "translate-y-0 opacity-100 sm:scale-100"
              : "translate-y-6 opacity-0 sm:translate-y-0 sm:scale-95"
            : show
              ? "scale-100 opacity-100"
              : "scale-95 opacity-0",
          className,
        )}
        onClick={(e) => e.stopPropagation()}
      >
        {sheet && <span className="mx-auto mt-2 h-1 w-10 shrink-0 rounded-pill bg-hairline sm:hidden" aria-hidden="true" />}
        <div className="flex shrink-0 items-center justify-between gap-3 px-4 pb-3 pt-3 sm:px-5 sm:pt-5">
          <h2 className="m-0 text-lg font-semibold text-ink">{title}</h2>
          <Button variant="ghost" size="sm" onClick={onClose} aria-label="Close" className="h-9 w-9 px-0">
            <X size={18} />
          </Button>
        </div>
        <div className="min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-4 [overflow-wrap:anywhere] sm:px-5 sm:pb-5">
          {children}
        </div>
        {footer && (
          <div className="shrink-0 border-t border-hairline bg-surface px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-5">
            {footer}
          </div>
        )}
      </div>
    </div>
  );
}
