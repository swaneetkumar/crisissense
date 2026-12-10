export function AppFooter() {
  return (
    <footer className="border-t border-line bg-secondary text-ink-secondary">
      <div className="mx-auto flex w-full max-w-7xl flex-col gap-2 px-4 py-5 text-xs sm:flex-row sm:items-center sm:justify-between sm:px-6 lg:px-8">
        <p className="font-semibold text-ink">
          CrisisSense · Decision-support prototype, not a real emergency
          service.
        </p>
        <p className="text-ink-muted">
          Suggestions only · PII masked · Operator verification required
        </p>
      </div>
    </footer>
  );
}
