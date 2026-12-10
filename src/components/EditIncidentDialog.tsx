"use client";

import {
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type RefObject,
} from "react";
import { AlertCircle, X } from "lucide-react";
import { getMessageHtmlLang } from "@/lib/sanitize";
import {
  getEffectiveFields,
  parseOperatorEditForm,
  type OperatorEditInput,
  type OperatorOverrides,
  type StoredReport,
} from "@/lib/store";
import {
  ResourceEnum,
  UrgencyEnum,
  type Resource,
  type Urgency,
} from "@/schemas/common";

const RESOURCE_LABELS: Record<Resource, string> = {
  boat: "Boat",
  ambulance: "Ambulance",
  medical: "Medical",
  food: "Food",
  water: "Water",
  shelter: "Shelter",
  rescue_team: "Rescue team",
  other: "Other",
};

const URGENCY_LABELS: Record<Urgency, string> = {
  critical: "Critical",
  high: "High",
  medium: "Medium",
  low: "Low",
};

interface EditIncidentDialogProps {
  report: StoredReport;
  returnFocusRef: RefObject<HTMLButtonElement | null>;
  onClose: () => void;
  onSave: (overrides: OperatorOverrides) => void;
}

export function EditIncidentDialog({
  report,
  returnFocusRef,
  onClose,
  onSave,
}: EditIncidentDialogProps) {
  const effective = getEffectiveFields(report);
  const titleId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const firstInputRef = useRef<HTMLInputElement>(null);

  const [location, setLocation] = useState(effective?.location ?? "");
  const [peopleCount, setPeopleCount] = useState(
    effective?.people_count !== null && effective?.people_count !== undefined
      ? String(effective.people_count)
      : ""
  );
  const [injuries, setInjuries] = useState<"unknown" | "true" | "false">(
    effective?.injuries === true
      ? "true"
      : effective?.injuries === false
        ? "false"
        : "unknown"
  );
  const [injuryDetail, setInjuryDetail] = useState(
    effective?.injury_detail ?? ""
  );
  const [resourcesNeeded, setResourcesNeeded] = useState<Resource[]>(
    effective?.resources_needed ?? []
  );
  const [urgency, setUrgency] = useState<Urgency>(
    effective?.urgency ?? "medium"
  );
  const [fieldErrors, setFieldErrors] = useState<
    Partial<Record<keyof OperatorEditInput, string>>
  >({});

  useEffect(() => {
    const returnEl = returnFocusRef.current;
    firstInputRef.current?.focus();

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
        return;
      }

      if (event.key !== "Tab" || !dialogRef.current) {
        return;
      }

      const focusable = Array.from(
        dialogRef.current.querySelectorAll<HTMLElement>(
          'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
        )
      );
      if (focusable.length === 0) {
        return;
      }

      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last?.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first?.focus();
      }
    };

    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      returnEl?.focus();
    };
  }, [onClose, returnFocusRef]);

  const toggleResource = (resource: Resource) => {
    setResourcesNeeded((prev) =>
      prev.includes(resource)
        ? prev.filter((item) => item !== resource)
        : [...prev, resource]
    );
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const result = parseOperatorEditForm({
      location,
      people_count: peopleCount,
      injuries,
      injury_detail: injuryDetail,
      resources_needed: resourcesNeeded,
      urgency,
    });

    if (!result.success) {
      setFieldErrors(result.fieldErrors);
      return;
    }

    setFieldErrors({});
    onSave(result.data);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[rgba(43,26,14,0.55)] p-4 backdrop-blur-xs"
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="card-surface max-h-[90vh] w-full max-w-lg overflow-y-auto p-5 text-ink shadow-overlay"
      >
        <div className="mb-4 flex items-center justify-between gap-2 border-b border-line pb-3">
          <h2 id={titleId} className="text-lg font-bold text-ink">
            Edit report details
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close edit dialog"
            className="btn-secondary min-h-[44px] min-w-[44px] p-2"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <p
          lang={getMessageHtmlLang(effective?.language, report.maskedText)}
          className="mb-4 rounded-control border border-line bg-page p-3 text-xs leading-relaxed text-ink-secondary"
        >
          {report.maskedText}
        </p>

        <form onSubmit={handleSubmit} noValidate className="space-y-4">
          <div>
            <label
              htmlFor={`edit-location-${report.id}`}
              className="mb-1 block text-xs font-semibold text-ink"
            >
              Location (leave blank for Unknown)
            </label>
            <input
              ref={firstInputRef}
              id={`edit-location-${report.id}`}
              type="text"
              value={location}
              onChange={(e) => setLocation(e.target.value)}
              placeholder="Location unknown"
              className="input-field w-full px-3 py-2 text-sm"
            />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label
                htmlFor={`edit-people-${report.id}`}
                className="mb-1 block text-xs font-semibold text-ink"
              >
                People count (blank for Unknown)
              </label>
              <input
                id={`edit-people-${report.id}`}
                type="text"
                inputMode="numeric"
                value={peopleCount}
                onChange={(e) => setPeopleCount(e.target.value)}
                placeholder="Unknown"
                aria-invalid={Boolean(fieldErrors.people_count)}
                className="input-field w-full px-3 py-2 text-sm"
              />
              {fieldErrors.people_count && (
                <p
                  role="alert"
                  className="mt-1 flex items-center gap-1 text-xs font-semibold text-crit-fg"
                >
                  <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>{fieldErrors.people_count}</span>
                </p>
              )}
            </div>

            <div>
              <label
                htmlFor={`edit-urgency-${report.id}`}
                className="mb-1 block text-xs font-semibold text-ink"
              >
                Urgency
              </label>
              <select
                id={`edit-urgency-${report.id}`}
                value={urgency}
                onChange={(e) => setUrgency(e.target.value as Urgency)}
                className="input-field w-full px-3 py-2 text-sm"
              >
                {UrgencyEnum.options.map((level) => (
                  <option key={level} value={level}>
                    {URGENCY_LABELS[level]}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label
                htmlFor={`edit-injuries-${report.id}`}
                className="mb-1 block text-xs font-semibold text-ink"
              >
                Injuries
              </label>
              <select
                id={`edit-injuries-${report.id}`}
                value={injuries}
                onChange={(e) =>
                  setInjuries(e.target.value as "unknown" | "true" | "false")
                }
                className="input-field w-full px-3 py-2 text-sm"
              >
                <option value="unknown">Unknown</option>
                <option value="true">Yes</option>
                <option value="false">No</option>
              </select>
            </div>

            <div>
              <label
                htmlFor={`edit-injury-detail-${report.id}`}
                className="mb-1 block text-xs font-semibold text-ink"
              >
                Injury detail
              </label>
              <input
                id={`edit-injury-detail-${report.id}`}
                type="text"
                value={injuryDetail}
                disabled={injuries !== "true"}
                onChange={(e) => setInjuryDetail(e.target.value)}
                placeholder={injuries === "true" ? "Describe injury" : "Only when Yes"}
                className="input-field w-full px-3 py-2 text-sm disabled:opacity-45"
              />
            </div>
          </div>

          <fieldset className="rounded-control border border-line bg-secondary/45 p-3">
            <legend className="px-1 text-xs font-bold text-ink">
              Resources needed
            </legend>
            <div className="mt-1 grid grid-cols-1 gap-2 sm:grid-cols-2">
              {ResourceEnum.options.map((res) => {
                const checked = resourcesNeeded.includes(res);
                return (
                  <label
                    key={res}
                    className="flex min-h-[44px] cursor-pointer items-center gap-2 rounded-control-sm px-2 text-xs font-medium text-ink hover:bg-tint/70"
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleResource(res)}
                      className="h-4 w-4 accent-[var(--brand-primary)]"
                    />
                    <span>{RESOURCE_LABELS[res]}</span>
                  </label>
                );
              })}
            </div>
          </fieldset>

          <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line pt-3">
            <button
              type="button"
              onClick={onClose}
              className="btn-secondary px-4 py-2 text-xs"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="btn-primary px-4 py-2 text-xs"
            >
              Save changes
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
