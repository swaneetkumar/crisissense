import { AlertTriangle } from "lucide-react";

export function DisclaimerBanner() {
  return (
    <div
      role="note"
      aria-label="System safety disclaimer"
      className="sticky top-0 z-50 w-full border-b-2 border-brand-accent bg-disclaimer text-disclaimer-ink shadow-sm"
    >
      <div className="mx-auto flex max-w-7xl items-center justify-center gap-2 px-3 py-2 text-center text-xs font-semibold leading-snug sm:px-6 sm:text-sm">
        <AlertTriangle
          className="h-4 w-4 shrink-0 text-[var(--bg-tint-orange)]"
          aria-hidden="true"
        />
        <span>Decision-support prototype, not a real emergency service.</span>
      </div>
    </div>
  );
}
