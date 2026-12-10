import { z } from "zod";

export const LanguageEnum = z.enum([
  "hindi",
  "bengali_romanized",
  "english",
  "mixed",
  "unknown",
]);
export type Language = z.infer<typeof LanguageEnum>;

export const ResourceEnum = z.enum([
  "boat",
  "ambulance",
  "medical",
  "food",
  "water",
  "shelter",
  "rescue_team",
  "other",
]);
export type Resource = z.infer<typeof ResourceEnum>;

export const UrgencyEnum = z.enum(["critical", "high", "medium", "low"]);
export type Urgency = z.infer<typeof UrgencyEnum>;

export const VerificationStatusEnum = z.enum([
  "pending",
  "needs_verification",
  "confirmed",
  "edited",
  "rejected",
]);
export type VerificationStatus = z.infer<typeof VerificationStatusEnum>;
