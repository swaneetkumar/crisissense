"use client";

import { useCallback, useState, type FormEvent } from "react";
import {
  AlertCircle,
  FileText,
  Loader2,
  Mic,
  Send,
  Sparkles,
  X,
} from "lucide-react";
import { useReports } from "@/components/ReportsProvider";
import {
  VoiceInputButton,
  type VoiceListeningVisualState,
} from "@/components/VoiceInputButton";
import { DUPLICATE_DEMO_MESSAGES, SAMPLE_MESSAGES } from "@/data/sample-messages";
import { appendRecognizedTranscript } from "@/lib/voice";
import { MAX_BATCH_MESSAGES, MAX_MESSAGE_LENGTH } from "@/schemas/api";

type InputMode = "single" | "bulk";

interface DraftTextState {
  text: string;
  truncated: boolean;
}

const INITIAL_DRAFT: DraftTextState = { text: "", truncated: false };
const IDLE_VOICE_VISUAL: VoiceListeningVisualState = {
  isListening: false,
  interimText: "",
};

export function parseBulkMessages(raw: string): string[] {
  return raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
}

export function IntakePanel() {
  const { submitMessages, isSubmitting, submitError, clearSubmitError } =
    useReports();

  const [mode, setMode] = useState<InputMode>("single");
  const [singleDraft, setSingleDraft] = useState<DraftTextState>(INITIAL_DRAFT);
  const [bulkDraft, setBulkDraft] = useState<DraftTextState>(INITIAL_DRAFT);
  const [singleVoiceVisual, setSingleVoiceVisual] =
    useState<VoiceListeningVisualState>(IDLE_VOICE_VISUAL);
  const [bulkVoiceVisual, setBulkVoiceVisual] =
    useState<VoiceListeningVisualState>(IDLE_VOICE_VISUAL);

  const singleText = singleDraft.text;
  const bulkText = bulkDraft.text;

  const singleTrimmed = singleText.trim();
  const bulkLines = parseBulkMessages(bulkText);

  let validationError: string | null = null;
  if (mode === "single") {
    if (singleTrimmed.length > MAX_MESSAGE_LENGTH) {
      validationError = `Message exceeds ${MAX_MESSAGE_LENGTH} characters (${singleTrimmed.length} characters).`;
    }
  } else {
    if (bulkLines.length > MAX_BATCH_MESSAGES) {
      validationError = `Maximum ${MAX_BATCH_MESSAGES} messages allowed per submission (currently ${bulkLines.length}).`;
    } else {
      const overLimitIdx = bulkLines.findIndex(
        (line) => line.length > MAX_MESSAGE_LENGTH
      );
      if (overLimitIdx >= 0) {
        validationError = `Message ${overLimitIdx + 1} exceeds ${MAX_MESSAGE_LENGTH} characters (${bulkLines[overLimitIdx]?.length ?? 0} characters).`;
      }
    }
  }

  const activeMessages =
    mode === "single" ? (singleTrimmed ? [singleTrimmed] : []) : bulkLines;

  const canSubmit =
    !isSubmitting && activeMessages.length > 0 && validationError === null;

  const switchMode = useCallback((nextMode: InputMode) => {
    setSingleVoiceVisual(IDLE_VOICE_VISUAL);
    setBulkVoiceVisual(IDLE_VOICE_VISUAL);
    setMode(nextMode);
  }, []);

  const handleLoadSamples = () => {
    clearSubmitError();
    switchMode("bulk");
    setBulkDraft({ text: SAMPLE_MESSAGES.join("\n"), truncated: false });
  };

  const handleLoadDuplicateDemo = () => {
    clearSubmitError();
    switchMode("bulk");
    setBulkDraft({ text: DUPLICATE_DEMO_MESSAGES.join("\n"), truncated: false });
  };

  const handleSingleVoiceFinal = useCallback((transcript: string) => {
    setSingleDraft((prev) => {
      const res = appendRecognizedTranscript(prev.text, transcript, {
        mode: "single",
        maxLength: MAX_MESSAGE_LENGTH,
      });
      return { text: res.nextText, truncated: res.truncated };
    });
  }, []);

  const handleBulkVoiceFinal = useCallback((transcript: string) => {
    setBulkDraft((prev) => {
      const res = appendRecognizedTranscript(prev.text, transcript, {
        mode: "bulk",
        maxLength: MAX_MESSAGE_LENGTH,
      });
      return { text: res.nextText, truncated: res.truncated };
    });
  }, []);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!canSubmit) {
      return;
    }

    const ok = await submitMessages(activeMessages);
    if (ok) {
      if (mode === "single") {
        setSingleDraft(INITIAL_DRAFT);
      } else {
        setBulkDraft(INITIAL_DRAFT);
      }
    }
  };

  return (
    <section aria-labelledby="intake-heading" className="card-surface p-4 sm:p-5">
      <div className="mb-4 flex flex-col gap-3">
        <div>
          <h2 id="intake-heading" className="text-lg font-bold text-ink">
            Message Intake
          </h2>
          <p className="text-xs leading-relaxed text-ink-secondary">
            Citizen texts are masked for PII and treated strictly as untrusted
            data.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleLoadSamples}
            disabled={isSubmitting}
            className="btn-secondary text-xs"
          >
            <Sparkles className="h-3.5 w-3.5 text-brand" aria-hidden="true" />
            Load sample messages
          </button>

          <button
            type="button"
            onClick={handleLoadDuplicateDemo}
            disabled={isSubmitting}
            className="btn-secondary text-xs"
          >
            <Sparkles className="h-3.5 w-3.5 text-brand" aria-hidden="true" />
            Load duplicate demo
          </button>
        </div>
      </div>

      <div
        role="tablist"
        aria-label="Message input mode"
        className="mb-4 grid grid-cols-2 gap-1 rounded-control border border-line bg-secondary p-1"
      >
        <button
          type="button"
          role="tab"
          id="tab-single"
          aria-selected={mode === "single"}
          aria-controls="panel-single"
          onClick={() => switchMode("single")}
          className={`focus-ring flex min-h-[44px] items-center justify-center gap-1.5 rounded-control-sm px-3 py-2 text-xs font-semibold ${
            mode === "single"
              ? "border-b-2 border-brand bg-surface text-brand-hover shadow-2xs"
              : "text-ink-secondary hover:bg-tint hover:text-brand-hover"
          }`}
        >
          <FileText className="h-3.5 w-3.5" aria-hidden="true" />
          Single message
        </button>
        <button
          type="button"
          role="tab"
          id="tab-bulk"
          aria-selected={mode === "bulk"}
          aria-controls="panel-bulk"
          onClick={() => switchMode("bulk")}
          className={`focus-ring flex min-h-[44px] items-center justify-center gap-1.5 rounded-control-sm px-3 py-2 text-xs font-semibold ${
            mode === "bulk"
              ? "border-b-2 border-brand bg-surface text-brand-hover shadow-2xs"
              : "text-ink-secondary hover:bg-tint hover:text-brand-hover"
          }`}
        >
          <FileText className="h-3.5 w-3.5" aria-hidden="true" />
          Bulk mode
        </button>
      </div>

      <form onSubmit={handleSubmit} noValidate className="space-y-4">
        {mode === "single" ? (
          <div
            id="panel-single"
            role="tabpanel"
            aria-labelledby="tab-single"
            className="space-y-3"
          >
            <div>
              <div className="mb-1.5 flex items-baseline justify-between gap-2">
                <label
                  htmlFor="single-message-input"
                  className="text-sm font-semibold text-ink"
                >
                  Citizen emergency message
                </label>
                <span
                  className={`text-xs font-medium ${
                    singleTrimmed.length > MAX_MESSAGE_LENGTH
                      ? "font-bold text-crit-fg"
                      : "text-ink-muted"
                  }`}
                >
                  {singleTrimmed.length} / {MAX_MESSAGE_LENGTH} chars
                </span>
              </div>
              <div
                className={`input-field overflow-hidden ${
                  singleVoiceVisual.isListening
                    ? "border-brand ring-2 ring-brand/20"
                    : ""
                }`}
              >
                <textarea
                  id="single-message-input"
                  name="singleMessage"
                  rows={5}
                  value={singleText}
                  onChange={(e) =>
                    setSingleDraft({ text: e.target.value, truncated: false })
                  }
                  disabled={isSubmitting}
                  placeholder="Paste a Hindi, romanized Bengali, English, or code-mixed report..."
                  aria-invalid={validationError !== null}
                  aria-describedby="single-input-hint"
                  className="block w-full border-0 bg-transparent px-3 py-2.5 text-sm leading-relaxed text-ink placeholder:text-ink-muted focus-visible:outline-none disabled:opacity-60"
                />
                {singleVoiceVisual.isListening && (
                  <div
                    aria-live="off"
                    className="flex flex-wrap items-center gap-2 border-t border-line bg-tint/70 px-3 py-2 text-xs"
                  >
                    <span className="inline-flex items-center gap-1.5 font-semibold text-brand-hover">
                      <Mic
                        className="h-3.5 w-3.5 shrink-0 text-brand-hover"
                        aria-hidden="true"
                      />
                      Listening...
                    </span>
                    <span className="italic text-ink-secondary">
                      {singleVoiceVisual.interimText
                        ? singleVoiceVisual.interimText
                        : "Speak now — interim speech appears here before finalizing"}
                    </span>
                  </div>
                )}
              </div>
              <p id="single-input-hint" className="mt-1.5 text-xs text-ink-muted">
                Maximum {MAX_MESSAGE_LENGTH} characters per message.
              </p>
            </div>

            <VoiceInputButton
              key="voice-single"
              mode="single"
              disabled={isSubmitting}
              onFinalTranscript={handleSingleVoiceFinal}
              onListeningChange={setSingleVoiceVisual}
              renderInlineInterim={false}
              truncationNotice={
                singleDraft.truncated
                  ? `Final voice text reached the ${MAX_MESSAGE_LENGTH}-character limit and was capped.`
                  : null
              }
            />
          </div>
        ) : (
          <div
            id="panel-bulk"
            role="tabpanel"
            aria-labelledby="tab-bulk"
            className="space-y-3"
          >
            <div>
              <div className="mb-1.5 flex items-baseline justify-between gap-2">
                <label
                  htmlFor="bulk-messages-input"
                  className="text-sm font-semibold text-ink"
                >
                  Bulk messages (one per line)
                </label>
                <span
                  aria-live="polite"
                  className={`text-xs font-semibold ${
                    bulkLines.length > MAX_BATCH_MESSAGES
                      ? "text-crit-fg"
                      : "text-ink-secondary"
                  }`}
                >
                  {bulkLines.length}{" "}
                  {bulkLines.length === 1 ? "message" : "messages"}
                </span>
              </div>
              <div
                className={`input-field overflow-hidden ${
                  bulkVoiceVisual.isListening
                    ? "border-brand ring-2 ring-brand/20"
                    : ""
                }`}
              >
                <textarea
                  id="bulk-messages-input"
                  name="bulkMessages"
                  rows={8}
                  value={bulkText}
                  onChange={(e) =>
                    setBulkDraft({ text: e.target.value, truncated: false })
                  }
                  disabled={isSubmitting}
                  placeholder="Paste up to 25 messages, one per line. Blank lines are ignored."
                  aria-invalid={validationError !== null}
                  aria-describedby="bulk-input-hint"
                  className="block w-full border-0 bg-transparent px-3 py-2.5 text-sm leading-relaxed text-ink placeholder:text-ink-muted focus-visible:outline-none disabled:opacity-60"
                />
                {bulkVoiceVisual.isListening && (
                  <div
                    aria-live="off"
                    className="flex flex-wrap items-center gap-2 border-t border-line bg-tint/70 px-3 py-2 text-xs"
                  >
                    <span className="inline-flex items-center gap-1.5 font-semibold text-brand-hover">
                      <Mic
                        className="h-3.5 w-3.5 shrink-0 text-brand-hover"
                        aria-hidden="true"
                      />
                      Listening...
                    </span>
                    <span className="italic text-ink-secondary">
                      {bulkVoiceVisual.interimText
                        ? bulkVoiceVisual.interimText
                        : "Speak a phrase — it will append as a new line when finalized"}
                    </span>
                  </div>
                )}
              </div>
              <p id="bulk-input-hint" className="mt-1.5 text-xs text-ink-muted">
                Max {MAX_BATCH_MESSAGES} messages per batch,{" "}
                {MAX_MESSAGE_LENGTH} characters per message.
              </p>
            </div>

            <VoiceInputButton
              key="voice-bulk"
              mode="bulk"
              disabled={isSubmitting}
              onFinalTranscript={handleBulkVoiceFinal}
              onListeningChange={setBulkVoiceVisual}
              renderInlineInterim={false}
              truncationNotice={
                bulkDraft.truncated
                  ? `Recognized phrase was capped to ${MAX_MESSAGE_LENGTH} characters.`
                  : null
              }
            />
          </div>
        )}

        {validationError && (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-control border border-crit-edge bg-crit-bg px-3 py-2 text-xs font-semibold text-crit-fg"
          >
            <AlertCircle
              className="mt-0.5 h-4 w-4 shrink-0 text-crit-fg"
              aria-hidden="true"
            />
            <span>{validationError}</span>
          </div>
        )}

        {submitError && (
          <div
            role="alert"
            aria-live="assertive"
            className="flex items-start justify-between gap-2 rounded-control border border-crit-edge bg-crit-bg px-3 py-2.5 text-xs font-semibold text-crit-fg"
          >
            <div className="flex items-start gap-2">
              <AlertCircle
                className="mt-0.5 h-4 w-4 shrink-0 text-crit-fg"
                aria-hidden="true"
              />
              <span>{submitError}</span>
            </div>
            <button
              type="button"
              onClick={clearSubmitError}
              aria-label="Dismiss error alert"
              className="focus-ring inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-control-sm p-1 text-crit-fg hover:bg-surface/60"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        )}

        <button
          type="submit"
          disabled={!canSubmit}
          aria-busy={isSubmitting}
          className="btn-primary w-full py-2.5 text-sm"
        >
          {isSubmitting ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              Analysing...
            </>
          ) : (
            <>
              <Send className="h-4 w-4" aria-hidden="true" />
              {mode === "single" ? "Analyse message" : "Analyse messages"}
            </>
          )}
        </button>
      </form>
    </section>
  );
}
