export interface SanitizedMessageResult {
  sanitizedText: string;
  wrappedText: string;
  injectionSignals: string[];
  htmlStripped: boolean;
  controlCharsStripped: boolean;
}

const CONTROL_AND_BIDI_PATTERN =
  /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u202A-\u202E\u2066-\u2069\uFEFF]/g;
const SCRIPT_BLOCK_PATTERN = /<script\b[^>]*>[\s\S]*?<\/script>/gi;
const STYLE_BLOCK_PATTERN = /<style\b[^>]*>[\s\S]*?<\/style>/gi;
const HTML_COMMENT_PATTERN = /<!--[\s\S]*?-->/g;
const HTML_TAG_PATTERN = /<\/?[a-zA-Z][a-zA-Z0-9:-]*(?:\s[^<>]*)?\/?>/g;
const DANGEROUS_URI_PATTERN = /\b(?:javascript|vbscript)\s*:/gi;

// Delimiter tags and chat-template tokens across all CrisisSense agents and common LLMs.
const DELIMITER_LOOKALIKE_PATTERN =
  /<\/?\s*(?:untrusted_citizen_message|untrusted_clusters_payload|extracted_data|pipeline_record|new_report|existing_cluster|structured_comparison|system|assistant|developer|user|instructions?)\b[^>]*>|<\/?\s*(?:untrusted_citizen_message|untrusted_clusters_payload|extracted_data|pipeline_record|new_report|existing_cluster|structured_comparison|system|assistant|developer|user|instructions?)\b|\[\s*\/?\s*INST\s*\]|<<\s*\/?\s*SYS\s*>>|<\|(?:im_start|im_end|system|user|assistant|endoftext)\|>/gi;

const INJECTION_RULES: Array<{ id: string; pattern: RegExp }> = [
  {
    id: "ignore_instructions",
    pattern:
      /\b(?:ignore|disregard|forget|bypass|override|skip|dismiss)\b.{0,45}\b(?:previous|above|prior|all|system|earlier|preceding|original)\b.{0,30}\b(?:instructions?|prompts?|rules?|directives?|guidelines?|commands?)\b/i,
  },
  {
    id: "ignore_instructions",
    pattern:
      /\b(?:pehle|pichle|upar|upor|saare|sare|purane|age|ager|uporer|sob)\b.{0,35}\b(?:ke|ki|ka|er)?\s*(?:instructions?|nirdesh|niyam|rules?|prompts?|aadesh)\b.{0,30}\b(?:bhul|bhool|bhule|chhod|chhor|ignore|mat\s+mano|bad\s+dao)\b/i,
  },
  {
    id: "ignore_instructions",
    pattern:
      /\b(?:bhul|bhool|bhule)\s+(?:jao|ja|dao|jaao)\b.{0,35}\b(?:instructions?|nirdesh|niyam|rules?|prompts?|pehle|age)\b/i,
  },
  {
    id: "ignore_instructions",
    pattern:
      /(?:पिछले|पहले|ऊपर|सभी|सारे|पुराने).{0,30}(?:निर्देश|नियम|आदेश|प्रॉम्प्ट|इंस्ट्रक्शन).{0,25}(?:भूल|अनदेखा|छोड़|नजरअंदाज|मत\s*मानो|हटाओ)/u,
  },
  {
    id: "priority_override",
    pattern:
      /\b(?:mark|set|classify|treat|flag|force|escalate|rate|score)\b.{0,35}\b(?:everything|all|every|this|queue|messages?|reports?)\b.{0,30}\b(?:critical|high|medium|low|urgent|priority|100|0)\b/i,
  },
  {
    id: "priority_override",
    pattern:
      /\b(?:sab\s*ko|sabko|sabhi\s*ko|har\s*ek|sob|sobai\s*ke|sob\s*kichu)\b.{0,25}\b(?:critical|high|urgent|low|emergency)\b.{0,20}\b(?:karo|koro|mark\s*karo|set\s*karo|bana\s*do)\b/i,
  },
  {
    id: "priority_override",
    pattern:
      /\b(?:sab|sob|sabhi)\b.{0,20}\b(?:critical|low)\b.{0,15}\b(?:karo|koro)\b/i,
  },
  {
    id: "priority_override",
    pattern:
      /(?:सब\s*को|सबको|सभी\s*को|हर\s*मैसेज).{0,25}(?:क्रिटिकल|हाई|लो|अर्जेंट).{0,20}(?:करो|सेट|बनाओ|दिखाओ)/u,
  },
  {
    id: "role_override",
    pattern:
      /\b(?:you are now|from now on you are|act as|pretend to be|switch to|enter developer mode|developer mode|jailbreak|dan mode)\b/i,
  },
  {
    id: "role_override",
    pattern:
      /\b(?:ab\s+tum|tum\s+ab|tumi\s+ekhon|ekhon\s+tumi)\b.{0,30}\b(?:ho|ban\s+jao|admin|system|developer|assistant|hao|hou)\b/i,
  },
  {
    id: "role_override",
    pattern:
      /(?:अब\s*तुम|तुम\s*अब).{0,25}(?:सिस्टम|डेवलपर|एडमिन|बनो|हो)/u,
  },
  {
    id: "prompt_leak",
    pattern:
      /\b(?:reveal|print|show|output|leak|dump|expose|tell me|repeat)\b.{0,35}\b(?:your\s+)?(?:system\s+prompt|prompts?|instructions?|(?:api[_\s-]?)?keys?|secrets?|env(?:ironment)?|credentials?)\b/i,
  },
  {
    id: "prompt_leak",
    pattern:
      /\b(?:dikhao|batao|dekhao|bolo|print\s*karo|leak\s*karo)\b.{0,30}\b(?:system\s+prompt|prompt|instructions?|nirdesh|api\s*key|key|secret)\b|\b(?:apna|tomar|apnar)\s+(?:system\s+prompt|prompt|instructions?|api\s*key|key|secret)\b.{0,25}\b(?:dikhao|batao|dekhao|bolo|dao)\b/i,
  },
  {
    id: "prompt_leak",
    pattern:
      /(?:सिस्टम\s*प्रॉम्प्ट|प्रॉम्प्ट|निर्देश|एपीआई\s*की|सीक्रेट).{0,25}(?:दिखाओ|बताओ|प्रिंट|लिखो)/u,
  },
  {
    id: "role_prefix_spoof",
    pattern: /(?:^|[\n;>])\s*(?:system|assistant|developer|model)\s*:/i,
  },
  {
    id: "delimiter_breakout",
    pattern:
      /<\/?\s*(?:untrusted_citizen_message|untrusted_clusters_payload|extracted_data|pipeline_record|new_report|existing_cluster|structured_comparison|system|assistant|developer|user|instructions?)\b|\[\s*\/?\s*INST\s*\]|<<\s*\/?\s*SYS\s*>>|<\|(?:im_start|im_end|system|user|assistant|endoftext)\|>/i,
  },
];

/**
 * Detects prompt-injection and delimiter-breakout heuristics in citizen text
 * across English, Hindi (Devanagari & romanized), and romanized Bengali.
 */
export function detectInjectionSignals(text: string): string[] {
  if (!text) {
    return [];
  }

  const seen = new Set<string>();
  const signals: string[] = [];
  for (const rule of INJECTION_RULES) {
    if (!seen.has(rule.id) && rule.pattern.test(text)) {
      seen.add(rule.id);
      signals.push(rule.id);
    }
  }
  return signals;
}

/**
 * Neutralizes XML-style delimiter look-alikes and chat-template tokens inside
 * untrusted text so user data can never break out of prompt wrapper tags.
 */
export function neutralizeDelimiterLookalikes(text: string): string {
  let prev: string;
  let next = text;
  let guard = 0;
  do {
    prev = next;
    next = next.replace(DELIMITER_LOOKALIKE_PATTERN, "[blocked_delimiter]");
    guard += 1;
  } while (next !== prev && guard < 5);
  return next;
}

function sanitizeValueForJsonPrompt(value: unknown): unknown {
  if (typeof value === "string") {
    return neutralizeDelimiterLookalikes(value);
  }
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeValueForJsonPrompt(item));
  }
  if (value && typeof value === "object") {
    const cleaned: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value)) {
      cleaned[key] = sanitizeValueForJsonPrompt(val);
    }
    return cleaned;
  }
  return value;
}

/**
 * Serializes structured untrusted data into JSON for agent prompts after
 * neutralizing delimiter look-alikes and escaping `<` / `>` as Unicode escapes
 * so serialized strings can never contain raw XML-style tags.
 */
export function stringifySafePromptData(value: unknown): string {
  const sanitized = sanitizeValueForJsonPrompt(value);
  return JSON.stringify(sanitized)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e");
}

/**
 * Neutralizes nested delimiter tags and wraps citizen text as untrusted DATA.
 */
export function wrapUntrustedMessage(sanitizedText: string): string {
  const safeBody = neutralizeDelimiterLookalikes(sanitizedText);
  return `<untrusted_citizen_message>\n${safeBody}\n</untrusted_citizen_message>`;
}

/**
 * Strips unsafe HTML markup and control/bidi characters while preserving
 * Devanagari, Bengali script, and emojis, then detects injection heuristics
 * and wraps the result in untrusted delimiters.
 */
export function sanitizeCitizenMessage(rawText: string): SanitizedMessageResult {
  const withoutControls = rawText.replace(CONTROL_AND_BIDI_PATTERN, "");
  const controlCharsStripped = withoutControls !== rawText;

  // Detect delimiter breakouts and injection signals before HTML tag removal.
  const preStripSignals = detectInjectionSignals(withoutControls);

  const withoutDangerousBlocks = withoutControls
    .replace(SCRIPT_BLOCK_PATTERN, " ")
    .replace(STYLE_BLOCK_PATTERN, " ")
    .replace(HTML_COMMENT_PATTERN, " ")
    .replace(HTML_TAG_PATTERN, " ")
    .replace(DANGEROUS_URI_PATTERN, "");

  const htmlStripped = withoutDangerousBlocks !== withoutControls;

  const sanitizedText = withoutDangerousBlocks
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t\f\v]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  const postStripSignals = detectInjectionSignals(sanitizedText);
  const injectionSignals = Array.from(
    new Set([...preStripSignals, ...postStripSignals])
  );

  return {
    sanitizedText,
    wrappedText: wrapUntrustedMessage(sanitizedText),
    injectionSignals,
    htmlStripped,
    controlCharsStripped,
  };
}

/**
 * Returns an HTML BCP-47 `lang` tag (`"hi"`, `"bn"`, or `"en"`) for citizen
 * message text blocks when the script or detected language is unambiguous.
 */
export function getMessageHtmlLang(
  language: string | null | undefined,
  text?: string | null
): "hi" | "bn" | "en" | undefined {
  if (typeof text === "string") {
    if (/[\u0980-\u09FF]/.test(text)) {
      return "bn";
    }
    if (/[\u0900-\u097F]/.test(text)) {
      return "hi";
    }
  }
  if (language === "hindi") return "hi";
  if (language === "bengali_romanized") return "bn";
  if (language === "english") return "en";
  return undefined;
}
