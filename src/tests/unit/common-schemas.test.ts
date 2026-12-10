import { describe, expect, it } from "vitest";
import {
  LanguageEnum,
  ResourceEnum,
  UrgencyEnum,
  VerificationStatusEnum,
} from "@/schemas/common";

describe("common enums", () => {
  it("accepts valid plan values and rejects invalid ones", () => {
    expect(LanguageEnum.parse("bengali_romanized")).toBe("bengali_romanized");
    expect(ResourceEnum.parse("rescue_team")).toBe("rescue_team");
    expect(UrgencyEnum.parse("critical")).toBe("critical");
    expect(VerificationStatusEnum.parse("needs_verification")).toBe(
      "needs_verification"
    );

    expect(() => LanguageEnum.parse("french")).toThrow();
    expect(() => ResourceEnum.parse("helicopter")).toThrow();
    expect(() => UrgencyEnum.parse("extreme")).toThrow();
  });
});
