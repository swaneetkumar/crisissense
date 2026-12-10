export interface MessageLlmBudget {
  readonly limit: number;
  remaining: () => number;
  used: () => number;
  consume: () => boolean;
}

/**
 * Concurrency-safe per-message Gemini call budget (shared across Prioritizer
 * and Auditor so a single message makes at most `limit` Gemini calls across those stages).
 */
export function createMessageLlmBudget(limit = 2): MessageLlmBudget {
  let remainingCalls = Math.max(0, Math.floor(limit));
  let usedCalls = 0;

  return {
    limit,
    remaining: () => remainingCalls,
    used: () => usedCalls,
    consume: () => {
      if (remainingCalls <= 0) {
        return false;
      }
      remainingCalls -= 1;
      usedCalls += 1;
      return true;
    },
  };
}
