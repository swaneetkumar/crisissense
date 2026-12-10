import { describe, expect, it } from "vitest";
import { maskPII } from "@/lib/pii";

describe("maskPII", () => {
  it("masks Indian mobile formats (+91, 0091, spaces, dashes), STD landlines, and international phones", () => {
    const input =
      "Call +91 9876543210, 0091 98765-43210, 0091-9876543210, 98765-43210, 987-654-3210, 033-24567890, (033)24567890, 09876543210, +44 (020) 7946 0958, or 0044 20 7946 0958";
    const result = maskPII(input);

    expect(result.maskedText).toBe(
      "Call [REDACTED_PHONE], [REDACTED_PHONE], [REDACTED_PHONE], [REDACTED_PHONE], [REDACTED_PHONE], [REDACTED_PHONE], [REDACTED_PHONE], [REDACTED_PHONE], [REDACTED_PHONE], or [REDACTED_PHONE]"
    );
    expect(result.breakdown.phone).toBe(10);
    expect(result.piiRedactedCount).toBe(10);
  });

  it("masks email addresses", () => {
    const input = "Email me at citizen.help+flood@gmail.co.in right away";
    const result = maskPII(input);

    expect(result.maskedText).toBe("Email me at [REDACTED_EMAIL] right away");
    expect(result.breakdown.email).toBe(1);
    expect(result.piiRedactedCount).toBe(1);
  });

  it("masks 12-digit Aadhaar-like identifiers", () => {
    const input = "ID 1234 5678 9012 or 1234-5678-9012 or 987654321012";
    const result = maskPII(input);

    expect(result.maskedText).toBe(
      "ID [REDACTED_ID] or [REDACTED_ID] or [REDACTED_ID]"
    );
    expect(result.breakdown.aadhaar).toBe(3);
    expect(result.piiRedactedCount).toBe(3);
  });

  it("masks PAN, voter-ID (EPIC), and Indian vehicle registration numbers", () => {
    const input =
      "PAN ABCDE1234F voter WBJ1234567 car WB-02-AB-1234 and bike WB02AB9876 near bridge";
    const result = maskPII(input);

    expect(result.maskedText).toBe(
      "PAN [REDACTED_ID] voter [REDACTED_ID] car [REDACTED_ID] and bike [REDACTED_ID] near bridge"
    );
    expect(result.breakdown.pan).toBe(1);
    expect(result.breakdown.voterId).toBe(1);
    expect(result.breakdown.vehicle).toBe(2);
    expect(result.piiRedactedCount).toBe(4);
  });

  it("does NOT mask legitimate counts, durations, sector addresses, or emergency numbers", () => {
    const cases = [
      "mere ghar me paani bhar gaya hai, 3 log fase hain, bachao 🙏 Behala chowrasta",
      "Amar bari te jol dhukche, buro dadu ke niye jete parchi na, Salt Lake Sector 5",
      "Water level rising, need boat urgently, 2 kids and 1 injured elderly, near Howrah station",
      "Trapped in Sector 5 for 5 minute near pin 700091, call 112",
      "Water at 10 pm 2026 flood2026a check",
      "UUID 98765432-1234-4abc-8def-123456789012 and 1a89012345-4ad3-466b-9ff3-36155a9b1111",
    ];

    for (const msg of cases) {
      const result = maskPII(msg);
      expect(result.maskedText).toBe(msg);
      expect(result.piiRedactedCount).toBe(0);
    }
  });

  it("masks PII while preserving counts and locations in the same message", () => {
    const input =
      "3 log fase hain Sector 5 me, phone 9876543210, aadhaar 2345 6789 0123, pan ABCDE1234F, mail a@b.com";
    const result = maskPII(input);

    expect(result.maskedText).toBe(
      "3 log fase hain Sector 5 me, phone [REDACTED_PHONE], aadhaar [REDACTED_ID], pan [REDACTED_ID], mail [REDACTED_EMAIL]"
    );
    expect(result.piiRedactedCount).toBe(4);
  });
});
