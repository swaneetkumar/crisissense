export interface PiiRedactionBreakdown {
  phone: number;
  email: number;
  aadhaar: number;
  pan: number;
  voterId: number;
  vehicle: number;
  total: number;
}

export interface PiiMaskResult {
  maskedText: string;
  piiRedactedCount: number;
  breakdown: PiiRedactionBreakdown;
}

const EMAIL_PATTERN = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const INTL_PLUS_PHONE_PATTERN =
  /(?<![A-Za-z0-9.])\+\d{1,3}[\s.-]?(?:\(\d{2,4}\)[\s.-]?)?\d(?:[\s.-]?\d){7,12}(?![A-Za-z0-9])/g;
const INTL_00_PHONE_PATTERN =
  /(?<![A-Za-z0-9])00(?:91[\s.-]?[6-9]\d{2}(?:[\s.-]?\d){7}|[1-9]\d{0,2}[\s.-](?:\(\d{2,4}\)[\s.-]?)?\d(?:[\s.-]?\d){8,11})(?![A-Za-z0-9])/g;
const INDIA_91_SEP_PHONE_PATTERN =
  /(?<![A-Za-z0-9])91[\s.-][6-9]\d(?:[\s.-]?\d){8}(?![A-Za-z0-9])/g;
const INDIA_91_COMPACT_PHONE_PATTERN = /(?<![A-Za-z0-9])91[6-9]\d{9}(?![A-Za-z0-9])/g;
const AADHAAR_PATTERN =
  /(?<![A-Za-z0-9])(?:\d{4}[\s-]\d{4}[\s-]\d{4}|\d{12})(?![A-Za-z0-9])/g;
const INDIA_MOBILE_10_PATTERN =
  /(?<![A-Za-z0-9])(?:0[\s.-]?)?[6-9]\d(?:[\s.-]?\d){8}(?![A-Za-z0-9])/g;
const INDIA_LANDLINE_PATTERN =
  /(?<![A-Za-z0-9])(?:\(0\d{2,4}\)[\s.-]?|0\d{2,4}[\s.-])(?:\d{6,8}|\d{3,4}[\s.-]\d{3,4})(?![A-Za-z0-9])|(?<![A-Za-z0-9])0\d{10}(?![A-Za-z0-9])/g;
const PAN_PATTERN = /(?<![A-Za-z0-9])[A-Z]{5}\d{4}[A-Z](?![A-Za-z0-9])/g;
const VOTER_ID_PATTERN = /(?<![A-Za-z0-9])[A-Z]{3}\d{7}(?![A-Za-z0-9])/g;
const VEHICLE_NUMBER_PATTERN =
  /(?<![A-Za-z0-9])[A-Z]{2}[\s-]?\d{2}[\s-]?[A-Z]{1,2}[\s-]?\d{4}(?![A-Za-z0-9])/g;

const UUID_PATTERN =
  /\b[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\b/gi;

function findProtectedUuidRanges(text: string): Array<[number, number]> {
  const ranges: Array<[number, number]> = [];
  UUID_PATTERN.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = UUID_PATTERN.exec(text)) !== null) {
    ranges.push([m.index, m.index + m[0].length]);
  }
  return ranges;
}

function replaceAndCount(
  text: string,
  pattern: RegExp,
  replacement: string,
  protectUuids = false
): { next: string; count: number } {
  const protectedRanges = protectUuids ? findProtectedUuidRanges(text) : [];
  let count = 0;
  const next = text.replace(pattern, (matched, offset: number) => {
    if (protectedRanges.length > 0) {
      const end = offset + matched.length;
      if (protectedRanges.some(([s, e]) => offset < e && end > s)) {
        return matched;
      }
    }
    count += 1;
    return replacement;
  });
  return { next, count };
}

/**
 * Masks email addresses, Indian/international phone numbers (+91, 0091, landlines),
 * 12-digit Aadhaar-like IDs, PAN, Voter ID (EPIC), and Indian vehicle numbers while
 * leaving short emergency counts, ages, sector numbers, and 6-digit PIN codes untouched.
 */
export function maskPII(input: string): PiiMaskResult {
  if (!input) {
    return {
      maskedText: "",
      piiRedactedCount: 0,
      breakdown: {
        phone: 0,
        email: 0,
        aadhaar: 0,
        pan: 0,
        voterId: 0,
        vehicle: 0,
        total: 0,
      },
    };
  }

  let current = input;
  let emailCount = 0;
  let phoneCount = 0;
  let aadhaarCount = 0;
  let panCount = 0;
  let voterIdCount = 0;
  let vehicleCount = 0;

  const emailPass = replaceAndCount(current, EMAIL_PATTERN, "[REDACTED_EMAIL]");
  current = emailPass.next;
  emailCount += emailPass.count;

  const plusPhonePass = replaceAndCount(
    current,
    INTL_PLUS_PHONE_PATTERN,
    "[REDACTED_PHONE]",
    true
  );
  current = plusPhonePass.next;
  phoneCount += plusPhonePass.count;

  const zeroZeroPhonePass = replaceAndCount(
    current,
    INTL_00_PHONE_PATTERN,
    "[REDACTED_PHONE]",
    true
  );
  current = zeroZeroPhonePass.next;
  phoneCount += zeroZeroPhonePass.count;

  const india91SepPass = replaceAndCount(
    current,
    INDIA_91_SEP_PHONE_PATTERN,
    "[REDACTED_PHONE]",
    true
  );
  current = india91SepPass.next;
  phoneCount += india91SepPass.count;

  const india91CompactPass = replaceAndCount(
    current,
    INDIA_91_COMPACT_PHONE_PATTERN,
    "[REDACTED_PHONE]",
    true
  );
  current = india91CompactPass.next;
  phoneCount += india91CompactPass.count;

  const aadhaarPass = replaceAndCount(
    current,
    AADHAAR_PATTERN,
    "[REDACTED_ID]",
    true
  );
  current = aadhaarPass.next;
  aadhaarCount += aadhaarPass.count;

  const mobile10Pass = replaceAndCount(
    current,
    INDIA_MOBILE_10_PATTERN,
    "[REDACTED_PHONE]",
    true
  );
  current = mobile10Pass.next;
  phoneCount += mobile10Pass.count;

  const landlinePass = replaceAndCount(
    current,
    INDIA_LANDLINE_PATTERN,
    "[REDACTED_PHONE]",
    true
  );
  current = landlinePass.next;
  phoneCount += landlinePass.count;

  const panPass = replaceAndCount(current, PAN_PATTERN, "[REDACTED_ID]");
  current = panPass.next;
  panCount += panPass.count;

  const voterPass = replaceAndCount(current, VOTER_ID_PATTERN, "[REDACTED_ID]");
  current = voterPass.next;
  voterIdCount += voterPass.count;

  const vehiclePass = replaceAndCount(
    current,
    VEHICLE_NUMBER_PATTERN,
    "[REDACTED_ID]"
  );
  current = vehiclePass.next;
  vehicleCount += vehiclePass.count;

  const total =
    phoneCount +
    emailCount +
    aadhaarCount +
    panCount +
    voterIdCount +
    vehicleCount;

  return {
    maskedText: current,
    piiRedactedCount: total,
    breakdown: {
      phone: phoneCount,
      email: emailCount,
      aadhaar: aadhaarCount,
      pan: panCount,
      voterId: voterIdCount,
      vehicle: vehicleCount,
      total,
    },
  };
}
