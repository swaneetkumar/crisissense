// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { IntakePanel } from "@/components/IntakePanel";
import { ReportsProvider } from "@/components/ReportsProvider";
import { TriageConsole } from "@/components/TriageConsole";
import { maskPII } from "@/lib/pii";
import { sanitizeCitizenMessage } from "@/lib/sanitize";
import { STORAGE_KEY } from "@/lib/store";
import {
  appendRecognizedTranscript,
  VOICE_LANG_STORAGE_ID,
  VOICE_PRIVACY_NOTE,
  VOICE_UNSUPPORTED_MESSAGE,
  type SpeechRecognitionErrorEventLike,
  type SpeechRecognitionEventLike,
  type SpeechRecognitionInstance,
} from "@/lib/voice";
import type { TriageResponse } from "@/schemas/api";

class FakeSpeechRecognition implements SpeechRecognitionInstance {
  static instances: FakeSpeechRecognition[] = [];

  lang = "";
  continuous = false;
  interimResults = false;
  onstart: (() => void) | null = null;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null = null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null = null;
  onend: (() => void) | null = null;

  startCalls = 0;
  stopCalls = 0;
  abortCalls = 0;

  constructor() {
    FakeSpeechRecognition.instances.push(this);
  }

  start = vi.fn(() => {
    this.startCalls += 1;
    this.onstart?.();
  });

  stop = vi.fn(() => {
    this.stopCalls += 1;
  });

  abort = vi.fn(() => {
    this.abortCalls += 1;
  });

  emitInterim(transcript: string): void {
    this.onresult?.({
      resultIndex: 0,
      results: {
        length: 1,
        0: {
          isFinal: false,
          length: 1,
          0: { transcript, confidence: 0.5 },
        },
      },
    });
  }

  emitFinal(transcript: string): void {
    this.onresult?.({
      resultIndex: 0,
      results: {
        length: 1,
        0: {
          isFinal: true,
          length: 1,
          0: { transcript, confidence: 0.92 },
        },
      },
    });
  }

  emitError(error: string): void {
    this.onerror?.({ error, message: error });
  }

  emitEnd(): void {
    this.onend?.();
  }
}

function installFakeSpeechRecognition(variant: "standard" | "webkit" = "standard") {
  const win = window as unknown as Record<string, unknown>;
  delete win.SpeechRecognition;
  delete win.webkitSpeechRecognition;
  if (variant === "webkit") {
    win.webkitSpeechRecognition = FakeSpeechRecognition;
  } else {
    win.SpeechRecognition = FakeSpeechRecognition;
  }
}

function uninstallFakeSpeechRecognition() {
  const win = window as unknown as Record<string, unknown>;
  delete win.SpeechRecognition;
  delete win.webkitSpeechRecognition;
}

function renderIntake() {
  return render(
    <ReportsProvider>
      <IntakePanel />
    </ReportsProvider>
  );
}

describe("Phase 11c Voice Input (Web Speech API, Accessibility, Safety)", () => {
  beforeEach(() => {
    FakeSpeechRecognition.instances = [];
    uninstallFakeSpeechRecognition();
    window.localStorage.clear();
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
    uninstallFakeSpeechRecognition();
    window.localStorage.clear();
  });

  it("renders the Voice input button disabled with accessible explanation when SpeechRecognition is unsupported", () => {
    renderIntake();

    const voiceBtn = screen.getByRole("button", { name: /Voice input/i });
    expect(voiceBtn).toBeDisabled();
    expect(voiceBtn).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByText(VOICE_UNSUPPORTED_MESSAGE)).toBeInTheDocument();
    expect(screen.getByText(VOICE_PRIVACY_NOTE)).toBeInTheDocument();

    // Ensure privacy text does not add any forbidden dispatch/send button
    expect(
      screen.queryAllByRole("button", {
        name: /dispatch|assign|send|approve|deploy|notify/i,
      })
    ).toHaveLength(0);
  });

  it("toggles aria-pressed and Listening... indicator (including webkitSpeechRecognition), announces politely without stealing focus, and auto-stops at 60s and on tab blur", () => {
    vi.useFakeTimers();
    installFakeSpeechRecognition("webkit");
    const fetchSpy = vi.spyOn(globalThis, "fetch");

    renderIntake();

    const voiceBtn = screen.getByRole("button", { name: /Voice input/i });
    expect(voiceBtn).toBeEnabled();
    expect(voiceBtn).toHaveAttribute("aria-pressed", "false");

    // Focus button and press to start
    voiceBtn.focus();
    fireEvent.click(voiceBtn);

    expect(FakeSpeechRecognition.instances).toHaveLength(1);
    const firstInstance = FakeSpeechRecognition.instances[0]!;
    expect(firstInstance.start).toHaveBeenCalledTimes(1);
    expect(voiceBtn).toHaveAttribute("aria-pressed", "true");
    expect(voiceBtn).toHaveTextContent(/Stop voice input/i);
    expect(screen.getByText("Listening...")).toBeInTheDocument();
    expect(screen.getByText("Listening started")).toBeInTheDocument();
    expect(document.activeElement).toBe(voiceBtn);

    // Stop via second click
    fireEvent.click(voiceBtn);
    expect(firstInstance.stop).toHaveBeenCalledTimes(1);
    expect(voiceBtn).toHaveAttribute("aria-pressed", "false");
    expect(screen.queryByText("Listening...")).not.toBeInTheDocument();
    expect(screen.getByText("Listening stopped")).toBeInTheDocument();
    expect(document.activeElement).toBe(voiceBtn);

    // Auto-stop after 60 seconds
    fireEvent.click(voiceBtn);
    expect(FakeSpeechRecognition.instances).toHaveLength(2);
    const secondInstance = FakeSpeechRecognition.instances[1]!;
    expect(voiceBtn).toHaveAttribute("aria-pressed", "true");

    act(() => {
      vi.advanceTimersByTime(60_000);
    });
    expect(secondInstance.stop).toHaveBeenCalledTimes(1);
    expect(voiceBtn).toHaveAttribute("aria-pressed", "false");

    // Auto-stop on tab blur
    fireEvent.click(voiceBtn);
    const thirdInstance = FakeSpeechRecognition.instances[2]!;
    expect(voiceBtn).toHaveAttribute("aria-pressed", "true");

    act(() => {
      fireEvent(window, new Event("blur"));
    });
    expect(thirdInstance.stop).toHaveBeenCalledTimes(1);
    expect(voiceBtn).toHaveAttribute("aria-pressed", "false");

    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("keeps interim results out of textarea value, shows interim preview with Listening..., appends final text without overwriting in single and bulk modes, and NEVER auto-submits", () => {
    installFakeSpeechRecognition("standard");
    const fetchSpy = vi.spyOn(globalThis, "fetch");

    renderIntake();

    const textarea = screen.getByLabelText(
      /Citizen emergency message/i
    ) as HTMLTextAreaElement;
    fireEvent.change(textarea, { target: { value: "Water rising" } });

    const voiceBtn = screen.getByRole("button", { name: /Voice input/i });
    fireEvent.click(voiceBtn);

    const instance = FakeSpeechRecognition.instances[0]!;

    // Interim result appears in listening strip only, NOT inside textarea.value
    act(() => {
      instance.emitInterim("near Behala");
    });
    expect(textarea.value).toBe("Water rising");
    const interimPreview = screen.getByText("near Behala");
    expect(interimPreview).toBeInTheDocument();
    expect(interimPreview).toHaveClass("italic");

    // Final result appends with space and never overwrites operator text
    act(() => {
      instance.emitFinal("near Behala chowrasta");
    });
    expect(textarea.value).toBe("Water rising near Behala chowrasta");
    expect(screen.getByText("Text added")).toBeInTheDocument();

    // Switch to bulk mode -> unmounts single VoiceInputButton & releases mic, appends phrase as new line
    fireEvent.click(screen.getByRole("tab", { name: /Bulk mode/i }));
    expect(instance.abort).toHaveBeenCalledTimes(1);

    const bulkTextarea = screen.getByLabelText(
      /Bulk messages \(one per line\)/i
    ) as HTMLTextAreaElement;
    fireEvent.change(bulkTextarea, { target: { value: "First report at Garia" } });

    const bulkVoiceBtn = screen.getByRole("button", {
      name: /Voice input \(new line\)/i,
    });
    fireEvent.click(bulkVoiceBtn);
    const bulkInstance = FakeSpeechRecognition.instances[1]!;

    act(() => {
      bulkInstance.emitInterim("second phrase");
    });
    expect(bulkTextarea.value).toBe("First report at Garia");

    act(() => {
      bulkInstance.emitFinal("3 people trapped at Dum Dum");
    });
    expect(bulkTextarea.value).toBe(
      "First report at Garia\n3 people trapped at Dum Dum"
    );

    // Voice input alone NEVER submits or calls fetch
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("caps finalized voice text at the 1000-character limit and updates the counter", () => {
    installFakeSpeechRecognition("standard");
    renderIntake();

    const textarea = screen.getByLabelText(
      /Citizen emergency message/i
    ) as HTMLTextAreaElement;
    const prefix = "a".repeat(985);
    fireEvent.change(textarea, { target: { value: prefix } });

    fireEvent.click(screen.getByRole("button", { name: /Voice input/i }));
    const instance = FakeSpeechRecognition.instances[0]!;

    act(() => {
      instance.emitFinal("people trapped near Behala chowrasta urgent help");
    });

    expect(textarea.value.length).toBe(1000);
    expect(textarea.value.startsWith(`${prefix} `)).toBe(true);
    expect(screen.getByText("1000 / 1000 chars")).toBeInTheDocument();
    expect(
      screen.getByText(/reached the 1000-character limit and was capped/i)
    ).toBeInTheDocument();

    // Unit helper bulk phrase cap also caps oversized phrases at 1000 chars
    const bulkCapped = appendRecognizedTranscript(
      "Short first line",
      "x".repeat(1200),
      { mode: "bulk" }
    );
    expect(bulkCapped.truncated).toBe(true);
    expect(bulkCapped.nextText.split("\n")[1]).toHaveLength(1000);
  });

  it("handles permission denied, no microphone, no speech, network, and language-not-supported errors cleanly and releases mic on stop, error, and unmount", () => {
    installFakeSpeechRecognition("standard");

    const errorCases: Array<{ code: string; expectedText: RegExp }> = [
      { code: "not-allowed", expectedText: /permission was denied/i },
      { code: "audio-capture", expectedText: /No microphone was found/i },
      { code: "no-speech", expectedText: /No speech was heard/i },
      { code: "network", expectedText: /network error/i },
      {
        code: "language-not-supported",
        expectedText: /language is not supported/i,
      },
    ];

    const { unmount } = renderIntake();

    for (const tc of errorCases) {
      const btn = screen.getByRole("button", { name: /Voice input/i });
      fireEvent.click(btn);
      const inst =
        FakeSpeechRecognition.instances[
          FakeSpeechRecognition.instances.length - 1
        ]!;

      act(() => {
        inst.emitError(tc.code);
      });

      const alert = screen.getByRole("alert");
      expect(alert).toHaveTextContent(tc.expectedText);
      expect(btn).toHaveAttribute("aria-pressed", "false");
      expect(inst.abort).toHaveBeenCalledTimes(1);
    }

    // Start one final session and unmount while active -> microphone must be released
    const btn = screen.getByRole("button", { name: /Voice input/i });
    fireEvent.click(btn);
    const activeBeforeUnmount =
      FakeSpeechRecognition.instances[
        FakeSpeechRecognition.instances.length - 1
      ]!;
    expect(activeBeforeUnmount.abort).not.toHaveBeenCalled();

    unmount();
    expect(activeBeforeUnmount.abort).toHaveBeenCalledTimes(1);
  });

  it("passes selected language (en-IN, hi-IN, bn-IN) to SpeechRecognition, persists across renders, and survives corrupted localStorage", () => {
    installFakeSpeechRecognition("standard");
    window.localStorage.setItem(VOICE_LANG_STORAGE_ID, "{bad\0<script>");

    const view1 = renderIntake();

    const select1 = screen.getByLabelText(
      /Voice language/i
    ) as HTMLSelectElement;
    expect(select1.value).toBe("en-IN");

    fireEvent.change(select1, { target: { value: "hi-IN" } });
    expect(select1.value).toBe("hi-IN");
    expect(window.localStorage.getItem(VOICE_LANG_STORAGE_ID)).toBe(
      "hi-IN"
    );

    fireEvent.click(screen.getByRole("button", { name: /Voice input/i }));
    expect(FakeSpeechRecognition.instances[0]!.lang).toBe("hi-IN");
    fireEvent.click(screen.getByRole("button", { name: /Stop voice input/i }));

    fireEvent.change(select1, { target: { value: "bn-IN" } });
    fireEvent.click(screen.getByRole("button", { name: /Voice input/i }));
    expect(FakeSpeechRecognition.instances[1]!.lang).toBe("bn-IN");

    view1.unmount();

    // Re-mounting reads persisted "bn-IN" from localStorage cleanly
    renderIntake();
    const select2 = screen.getByLabelText(
      /Voice language/i
    ) as HTMLSelectElement;
    expect(select2.value).toBe("bn-IN");
  });

  it("masks spoken phone numbers through the same PII/sanitize submission pipeline and never stores raw phone numbers", async () => {
    installFakeSpeechRecognition("standard");
    const rawSpokenPhone = "9876543210";
    const spokenTranscript = `Help stuck near Garia call me on ${rawSpokenPhone}`;

    const sentPayloads: Array<{ messages?: string[] }> = [];
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async (url, init) => {
        if (String(url) === "/api/plan") {
          return new Response(
            JSON.stringify({
              plans: [],
              planner_mode: "fallback",
              fallback_reason: null,
              model: "gemini-3.5-flash-lite",
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        }

        const payload = JSON.parse(String(init?.body ?? "{}")) as {
          messages?: string[];
        };
        sentPayloads.push(payload);
        const submittedText = payload.messages?.[0] ?? "";
        const sanitized = sanitizeCitizenMessage(submittedText);
        const masked = maskPII(sanitized.sanitizedText);

        const response: TriageResponse = {
          results: [
            {
              messageId: "550e8400-e29b-41d4-a716-446655449801",
              maskedText: masked.maskedText,
              piiRedactedCount: masked.piiRedactedCount,
              injectionSignals: sanitized.injectionSignals,
              extraction: {
                messageId: "550e8400-e29b-41d4-a716-446655449801",
                language: "english",
                location: "Garia",
                people_count: null,
                injuries: null,
                injury_detail: null,
                resources_needed: ["rescue_team"],
                urgency: "high",
                confidence: 0.85,
                reason: "Person stuck near Garia requested help.",
                evidence_quotes: [{ field: "location", quote: "Garia" }],
                extraction_mode: "gemini",
                fallback_reason: null,
              },
              final_urgency: "high",
            },
          ],
          promptVersion: "extractor.v1",
          model: "gemini-3.5-flash-lite",
          fallback_used: false,
          summary: { gemini: 1, fallback: 0 },
        };

        return new Response(JSON.stringify(response), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      });

    render(
      <ReportsProvider>
        <TriageConsole />
      </ReportsProvider>
    );

    fireEvent.click(screen.getByRole("button", { name: /Voice input/i }));
    const inst = FakeSpeechRecognition.instances[0]!;
    act(() => {
      inst.emitFinal(spokenTranscript);
    });

    // Spoken transcript fills textarea ONLY; fetch NOT called yet
    const textarea = screen.getByLabelText(
      /Citizen emergency message/i
    ) as HTMLTextAreaElement;
    expect(textarea.value).toBe(spokenTranscript);
    expect(fetchMock).not.toHaveBeenCalled();

    // Operator manually submits via Analyse message button
    await act(async () => {
      fireEvent.click(
        screen.getByRole("button", { name: /^Analyse message$/i })
      );
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(sentPayloads[0]?.messages).toEqual([spokenTranscript]);

    const queue = screen.getByRole("region", { name: /Priority Queue/i });
    expect(within(queue).getByText(/\[REDACTED_PHONE\]/)).toBeInTheDocument();
    expect(within(queue).queryByText(/9876543210/)).not.toBeInTheDocument();

    const storedJson = window.localStorage.getItem(STORAGE_KEY) ?? "";
    expect(storedJson).toContain("[REDACTED_PHONE]");
    expect(storedJson).not.toContain(rawSpokenPhone);
  });
});
