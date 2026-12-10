"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { MAX_MESSAGE_LENGTH } from "@/schemas/api";

export type VoiceLanguageCode = "en-IN" | "hi-IN" | "bn-IN";

export interface VoiceLanguageOption {
  code: VoiceLanguageCode;
  label: string;
}

export const VOICE_LANGUAGES: readonly VoiceLanguageOption[] = [
  { code: "en-IN", label: "English (India) (en-IN)" },
  { code: "hi-IN", label: "Hindi (hi-IN)" },
  { code: "bn-IN", label: "Bengali (bn-IN)" },
] as const;

export const DEFAULT_VOICE_LANGUAGE: VoiceLanguageCode = "en-IN";
export const VOICE_LANG_STORAGE_ID = "crisissense.voice.lang.v1";
export const VOICE_MAX_SESSION_MS = 60_000;

export const VOICE_UNSUPPORTED_MESSAGE =
  "Voice input is not supported in this browser. Chrome or Edge on desktop or Android works best.";

export const VOICE_PRIVACY_NOTE =
  "Voice recognition is done by your browser's speech service, which may send audio to the browser vendor (for example Google in Chrome). Do not speak personal details such as phone numbers.";

export interface SpeechRecognitionAlternativeLike {
  transcript?: string;
  confidence?: number;
}

export interface SpeechRecognitionResultLike {
  readonly isFinal?: boolean;
  readonly length?: number;
  readonly [index: number]: SpeechRecognitionAlternativeLike | undefined;
}

export interface SpeechRecognitionEventLike {
  readonly resultIndex?: number;
  readonly results: ArrayLike<SpeechRecognitionResultLike | undefined>;
}

export interface SpeechRecognitionErrorEventLike {
  readonly error?: string;
  readonly message?: string;
}

export interface SpeechRecognitionInstance {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives?: number;
  onstart: (() => void) | null;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort?: () => void;
}

export type SpeechRecognitionConstructor = new () => SpeechRecognitionInstance;

interface WindowWithSpeechRecognition extends Window {
  SpeechRecognition?: SpeechRecognitionConstructor;
  webkitSpeechRecognition?: SpeechRecognitionConstructor;
}

export function isVoiceLanguageCode(value: unknown): value is VoiceLanguageCode {
  return value === "en-IN" || value === "hi-IN" || value === "bn-IN";
}

const langListeners = new Set<() => void>();

function emitVoiceLanguageChange(): void {
  for (const listener of langListeners) {
    listener();
  }
}

export function loadSavedVoiceLanguage(): VoiceLanguageCode {
  if (typeof window === "undefined") {
    return DEFAULT_VOICE_LANGUAGE;
  }
  try {
    const raw = window.localStorage.getItem(VOICE_LANG_STORAGE_ID);
    if (isVoiceLanguageCode(raw)) {
      return raw;
    }
    return DEFAULT_VOICE_LANGUAGE;
  } catch {
    return DEFAULT_VOICE_LANGUAGE;
  }
}

export function saveVoiceLanguage(lang: VoiceLanguageCode): void {
  if (!isVoiceLanguageCode(lang) || typeof window === "undefined") {
    return;
  }
  try {
    window.localStorage.setItem(VOICE_LANG_STORAGE_ID, lang);
  } catch {
    // Ignore storage failures (private mode / quota / disabled storage).
  }
  emitVoiceLanguageChange();
}

function subscribeVoiceLanguage(listener: () => void): () => void {
  langListeners.add(listener);
  if (typeof window === "undefined") {
    return () => {
      langListeners.delete(listener);
    };
  }
  const onStorage = (event: StorageEvent) => {
    if (event.key === VOICE_LANG_STORAGE_ID || event.key === null) {
      listener();
    }
  };
  window.addEventListener("storage", onStorage);
  return () => {
    langListeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

export function getSpeechRecognitionConstructor(): SpeechRecognitionConstructor | null {
  if (typeof window === "undefined") {
    return null;
  }
  const win = window as WindowWithSpeechRecognition;
  if (typeof win.SpeechRecognition === "function") {
    return win.SpeechRecognition;
  }
  if (typeof win.webkitSpeechRecognition === "function") {
    return win.webkitSpeechRecognition;
  }
  return null;
}

export function isVoiceInputSupported(): boolean {
  return getSpeechRecognitionConstructor() !== null;
}

export function mapSpeechErrorCode(errorCode: string | undefined): string {
  switch (errorCode) {
    case "not-allowed":
    case "service-not-allowed":
      return "Microphone permission was denied. Allow microphone access for this site in your browser settings and try again.";
    case "audio-capture":
      return "No microphone was found. Connect or enable a microphone and try again.";
    case "no-speech":
      return "No speech was heard. Speak closer to the microphone and try again.";
    case "network":
      return "Voice recognition encountered a network error reaching your browser's speech service. Check your connection or type the message.";
    case "language-not-supported":
      return "The selected language is not supported by your browser's speech service. Try switching to English (India) or typing the message.";
    case "aborted":
      return "Voice input was stopped before completion.";
    default:
      return "Voice input stopped due to a browser speech recognition error. You can continue by typing.";
  }
}

export interface AppendTranscriptResult {
  nextText: string;
  truncated: boolean;
}

/**
 * Appends finalized speech text without overwriting existing typed content.
 * - Single mode joins with a space (unless already ending with whitespace) and caps total text at maxLength.
 * - Bulk mode appends as a new line and caps the appended phrase at maxLength.
 */
export function appendRecognizedTranscript(
  existing: string,
  incomingFinal: string,
  options: { mode: "single" | "bulk"; maxLength?: number }
): AppendTranscriptResult {
  const maxLength = options.maxLength ?? MAX_MESSAGE_LENGTH;
  const trimmedIncoming = incomingFinal.replace(/\s+/g, " ").trim();
  if (!trimmedIncoming) {
    return { nextText: existing, truncated: false };
  }

  if (options.mode === "bulk") {
    const cappedLine =
      trimmedIncoming.length > maxLength
        ? trimmedIncoming.slice(0, maxLength)
        : trimmedIncoming;
    const truncated = cappedLine.length < trimmedIncoming.length;

    if (existing.trim().length === 0) {
      return { nextText: cappedLine, truncated };
    }
    const separator = existing.endsWith("\n") ? "" : "\n";
    return {
      nextText: `${existing}${separator}${cappedLine}`,
      truncated,
    };
  }

  // Single-message mode
  if (existing.length >= maxLength) {
    return { nextText: existing.slice(0, maxLength), truncated: true };
  }

  if (existing.trim().length === 0) {
    const capped =
      trimmedIncoming.length > maxLength
        ? trimmedIncoming.slice(0, maxLength)
        : trimmedIncoming;
    return {
      nextText: capped,
      truncated: capped.length < trimmedIncoming.length,
    };
  }

  const separator = /\s$/.test(existing) ? "" : " ";
  const combined = `${existing}${separator}${trimmedIncoming}`;
  if (combined.length > maxLength) {
    return {
      nextText: combined.slice(0, maxLength),
      truncated: true,
    };
  }

  return { nextText: combined, truncated: false };
}

const emptySubscribe = () => () => {};

export interface UseVoiceInputOptions {
  language?: VoiceLanguageCode;
  onFinalTranscript: (transcript: string) => void;
  maxSessionMs?: number;
}

export interface UseVoiceInputReturn {
  isSupported: boolean;
  isListening: boolean;
  language: VoiceLanguageCode;
  setLanguage: (lang: VoiceLanguageCode) => void;
  interimText: string;
  errorMessage: string | null;
  statusAnnouncement: string;
  toggleListening: () => void;
  stopListening: (reason?: "user" | "timeout" | "blur" | "unmount") => void;
  clearError: () => void;
}

export function useVoiceInput({
  language: controlledLanguage,
  onFinalTranscript,
  maxSessionMs = VOICE_MAX_SESSION_MS,
}: UseVoiceInputOptions): UseVoiceInputReturn {
  const isHydrated = useSyncExternalStore(
    emptySubscribe,
    () => true,
    () => false
  );
  const storedLanguage = useSyncExternalStore(
    subscribeVoiceLanguage,
    loadSavedVoiceLanguage,
    () => DEFAULT_VOICE_LANGUAGE
  );

  const activeLanguage = controlledLanguage ?? storedLanguage;
  const isSupported = isHydrated ? isVoiceInputSupported() : false;

  const [isListening, setIsListening] = useState(false);
  const [interimText, setInterimText] = useState("");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [statusAnnouncement, setStatusAnnouncement] = useState("");

  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);
  const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const windowListenersCleanupRef = useRef<(() => void) | null>(null);
  const onFinalRef = useRef(onFinalTranscript);
  useEffect(() => {
    onFinalRef.current = onFinalTranscript;
  }, [onFinalTranscript]);

  const releaseRecognition = useCallback((useAbort: boolean) => {
    if (timeoutRef.current !== null) {
      clearTimeout(timeoutRef.current);
      timeoutRef.current = null;
    }

    if (windowListenersCleanupRef.current !== null) {
      windowListenersCleanupRef.current();
      windowListenersCleanupRef.current = null;
    }

    const instance = recognitionRef.current;
    recognitionRef.current = null;

    if (instance) {
      instance.onstart = null;
      instance.onresult = null;
      instance.onerror = null;
      instance.onend = null;

      try {
        if (useAbort && typeof instance.abort === "function") {
          instance.abort();
        } else {
          instance.stop();
        }
      } catch {
        try {
          instance.stop();
        } catch {
          // Ignore double-stop / already-ended exceptions from Web Speech API.
        }
      }
    }
  }, []);

  const stopListening = useCallback(
    (reason: "user" | "timeout" | "blur" | "unmount" = "user") => {
      const wasActive = recognitionRef.current !== null;
      releaseRecognition(reason === "unmount");
      setIsListening(false);
      setInterimText("");

      if (reason === "unmount") {
        return;
      }

      if (wasActive) {
        if (reason === "timeout") {
          setStatusAnnouncement(
            "Listening stopped automatically after 60 seconds"
          );
        } else if (reason === "blur") {
          setStatusAnnouncement("Listening stopped when window lost focus");
        } else {
          setStatusAnnouncement("Listening stopped");
        }
      }
    },
    [releaseRecognition]
  );

  // Stop & release microphone whenever component unmounts.
  useEffect(() => {
    return () => {
      releaseRecognition(true);
    };
  }, [releaseRecognition]);

  const startListening = useCallback(() => {
    const Ctor = getSpeechRecognitionConstructor();
    if (!Ctor) {
      setErrorMessage(VOICE_UNSUPPORTED_MESSAGE);
      setIsListening(false);
      return;
    }

    // Ensure no stale session/listeners remain before starting a fresh session.
    releaseRecognition(true);
    setErrorMessage(null);
    setInterimText("");

    let recognition: SpeechRecognitionInstance;
    try {
      recognition = new Ctor();
    } catch {
      setErrorMessage(
        "Could not start browser voice recognition. You can continue typing your message."
      );
      setIsListening(false);
      return;
    }

    recognition.lang = activeLanguage;
    recognition.continuous = true;
    recognition.interimResults = true;
    recognitionRef.current = recognition;

    const handleWindowBlur = () => {
      stopListening("blur");
    };
    const handleVisibilityChange = () => {
      if (typeof document !== "undefined" && document.hidden) {
        stopListening("blur");
      }
    };

    if (typeof window !== "undefined") {
      window.addEventListener("blur", handleWindowBlur);
    }
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", handleVisibilityChange);
    }
    windowListenersCleanupRef.current = () => {
      if (typeof window !== "undefined") {
        window.removeEventListener("blur", handleWindowBlur);
      }
      if (typeof document !== "undefined") {
        document.removeEventListener(
          "visibilitychange",
          handleVisibilityChange
        );
      }
    };

    timeoutRef.current = setTimeout(() => {
      stopListening("timeout");
    }, maxSessionMs);

    recognition.onstart = () => {
      if (recognitionRef.current !== recognition) {
        return;
      }
      setIsListening(true);
      setStatusAnnouncement("Listening started");
    };

    recognition.onresult = (event: SpeechRecognitionEventLike) => {
      if (recognitionRef.current !== recognition) {
        return;
      }
      const startIndex =
        typeof event.resultIndex === "number" && event.resultIndex >= 0
          ? event.resultIndex
          : 0;
      const finalChunks: string[] = [];
      const interimChunks: string[] = [];

      for (let i = startIndex; i < event.results.length; i++) {
        const res = event.results[i];
        const transcript = res?.[0]?.transcript;
        if (typeof transcript !== "string") {
          continue;
        }
        const trimmed = transcript.trim();
        if (!trimmed) {
          continue;
        }
        if (res?.isFinal) {
          finalChunks.push(trimmed);
        } else {
          interimChunks.push(trimmed);
        }
      }

      if (finalChunks.length > 0) {
        const joinedFinal = finalChunks.join(" ");
        onFinalRef.current(joinedFinal);
        setInterimText(interimChunks.join(" "));
        setStatusAnnouncement("Text added");
      } else {
        setInterimText(interimChunks.join(" "));
      }
    };

    recognition.onerror = (event: SpeechRecognitionErrorEventLike) => {
      if (recognitionRef.current !== recognition) {
        return;
      }
      const friendly = mapSpeechErrorCode(event.error);
      releaseRecognition(true);
      setIsListening(false);
      setInterimText("");
      setErrorMessage(friendly);
      setStatusAnnouncement("Listening stopped");
    };

    recognition.onend = () => {
      if (recognitionRef.current !== recognition) {
        return;
      }
      releaseRecognition(false);
      setIsListening(false);
      setInterimText("");
      setStatusAnnouncement("Listening stopped");
    };

    try {
      setIsListening(true);
      setStatusAnnouncement("Listening started");
      recognition.start();
    } catch {
      releaseRecognition(true);
      setIsListening(false);
      setInterimText("");
      setErrorMessage(
        "Unable to start microphone capture. Check browser permissions and try again."
      );
      setStatusAnnouncement("Listening stopped");
    }
  }, [activeLanguage, maxSessionMs, releaseRecognition, stopListening]);

  const toggleListening = useCallback(() => {
    if (isListening) {
      stopListening("user");
    } else {
      startListening();
    }
  }, [isListening, startListening, stopListening]);

  const setLanguage = useCallback(
    (nextLang: VoiceLanguageCode) => {
      if (!isVoiceLanguageCode(nextLang)) {
        return;
      }
      if (isListening) {
        stopListening("user");
      }
      saveVoiceLanguage(nextLang);
    },
    [isListening, stopListening]
  );

  const clearError = useCallback(() => {
    setErrorMessage(null);
  }, []);

  return {
    isSupported,
    isListening,
    language: activeLanguage,
    setLanguage,
    interimText,
    errorMessage,
    statusAnnouncement,
    toggleListening,
    stopListening,
    clearError,
  };
}
