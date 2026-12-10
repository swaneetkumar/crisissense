"use client";

import { useEffect, useId } from "react";
import { AlertCircle, Mic, MicOff, X } from "lucide-react";
import {
  useVoiceInput,
  VOICE_LANGUAGES,
  VOICE_PRIVACY_NOTE,
  VOICE_UNSUPPORTED_MESSAGE,
  type VoiceLanguageCode,
} from "@/lib/voice";

export interface VoiceListeningVisualState {
  isListening: boolean;
  interimText: string;
}

export interface VoiceInputButtonProps {
  mode: "single" | "bulk";
  disabled?: boolean;
  onFinalTranscript: (transcript: string) => void;
  onListeningChange?: (state: VoiceListeningVisualState) => void;
  renderInlineInterim?: boolean;
  truncationNotice?: string | null;
}

export function VoiceInputButton({
  mode,
  disabled = false,
  onFinalTranscript,
  onListeningChange,
  renderInlineInterim,
  truncationNotice = null,
}: VoiceInputButtonProps) {
  const voice = useVoiceInput({ onFinalTranscript });

  const langSelectId = useId();
  const buttonId = useId();
  const privacyId = useId();
  const unsupportedId = useId();

  useEffect(() => {
    onListeningChange?.({
      isListening: voice.isListening,
      interimText: voice.interimText,
    });
  }, [voice.isListening, voice.interimText, onListeningChange]);

  const showInlineInterim =
    renderInlineInterim ?? onListeningChange === undefined;
  const buttonDisabled = disabled || !voice.isSupported;
  const buttonText = voice.isListening
    ? "Stop voice input"
    : mode === "bulk"
      ? "Voice input (new line)"
      : "Voice input";

  return (
    <div className="space-y-2 rounded-control border border-line bg-secondary/70 p-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-2">
          <label
            htmlFor={langSelectId}
            className="text-xs font-semibold text-ink-secondary"
          >
            Voice language
          </label>
          <select
            id={langSelectId}
            value={voice.language}
            onChange={(event) =>
              voice.setLanguage(event.target.value as VoiceLanguageCode)
            }
            disabled={disabled}
            className="input-field min-h-[44px] px-2.5 py-2 text-xs font-medium disabled:cursor-not-allowed disabled:opacity-50"
          >
            {VOICE_LANGUAGES.map((langOption) => (
              <option key={langOption.code} value={langOption.code}>
                {langOption.label}
              </option>
            ))}
          </select>
        </div>

        <button
          id={buttonId}
          type="button"
          onClick={voice.toggleListening}
          disabled={buttonDisabled}
          aria-pressed={voice.isListening}
          aria-describedby={
            !voice.isSupported ? `${unsupportedId} ${privacyId}` : privacyId
          }
          className={`focus-ring inline-flex min-h-[44px] items-center gap-2 rounded-control border px-3.5 py-2 text-xs font-semibold transition-colors motion-reduce:transition-none disabled:cursor-not-allowed disabled:opacity-50 ${
            voice.isListening
              ? "btn-danger-solid"
              : "btn-secondary"
          }`}
        >
          {voice.isListening ? (
            <MicOff className="h-4 w-4 shrink-0" aria-hidden="true" />
          ) : (
            <Mic className="h-4 w-4 shrink-0 text-brand" aria-hidden="true" />
          )}
          <span>{buttonText}</span>
        </button>

        {voice.isListening && (
          <span className="inline-flex items-center gap-1.5 rounded-full border border-brand bg-tint px-3 py-1 text-xs font-semibold text-brand-hover">
            <Mic className="h-3.5 w-3.5 shrink-0 text-brand-hover" aria-hidden="true" />
            <span>{showInlineInterim ? "Mic active" : "Mic on"}</span>
          </span>
        )}
      </div>

      {showInlineInterim && voice.isListening && (
        <div
          aria-live="off"
          className="flex flex-wrap items-center gap-2 rounded-control-sm border border-line bg-surface px-3 py-2 text-xs text-ink-secondary"
        >
          <Mic className="h-3.5 w-3.5 shrink-0 text-brand" aria-hidden="true" />
          <span className="font-semibold text-brand-hover">Listening...</span>
          <span className="italic text-ink-muted">
            {voice.interimText || "Speak clearly..."}
          </span>
        </div>
      )}

      {!voice.isSupported && (
        <p id={unsupportedId} className="text-xs font-medium text-ink-secondary">
          {VOICE_UNSUPPORTED_MESSAGE}
        </p>
      )}

      {voice.errorMessage && (
        <div
          role="alert"
          className="flex items-start justify-between gap-2 rounded-control border border-crit-edge bg-crit-bg px-3 py-2 text-xs font-medium text-crit-fg"
        >
          <div className="flex items-start gap-2">
            <AlertCircle
              className="mt-0.5 h-4 w-4 shrink-0 text-crit-fg"
              aria-hidden="true"
            />
            <span>{voice.errorMessage}</span>
          </div>
          <button
            type="button"
            onClick={voice.clearError}
            aria-label="Dismiss voice error"
            className="focus-ring inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-control-sm p-1 text-crit-fg hover:bg-surface/60"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      )}

      {truncationNotice && (
        <div
          role="status"
          aria-live="polite"
          className="rounded-control-sm border border-high-edge bg-tint px-3 py-1.5 text-xs font-medium text-brand-hover"
        >
          {truncationNotice}
        </div>
      )}

      <p id={privacyId} className="text-xs leading-relaxed text-ink-muted">
        {VOICE_PRIVACY_NOTE}
      </p>

      <div
        className="sr-only"
        role="status"
        aria-live="polite"
        aria-atomic="true"
      >
        {voice.statusAnnouncement}
      </div>
    </div>
  );
}
