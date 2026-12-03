import { headers } from "next/headers";

export const CONSENT_TYPES = [
  "profile_visibility",
  "medical_information",
  "training_evaluations",
  "cross_club_visibility",
  "photos_and_media",
  "videos_and_recordings",
  "performance_tracking",
  "provincial_selection_sharing",
  "national_selection_sharing",
] as const;
export type ConsentType = (typeof CONSENT_TYPES)[number];

export const RELATIONSHIPS = ["mother", "father", "guardian", "other"] as const;

// Choices from a form with one checkbox per consent type (unchecked = refused).
export function choicesFromForm(formData: FormData) {
  return Object.fromEntries(CONSENT_TYPES.map((t) => [t, formData.get(t) === "on"])) as Record<ConsentType, boolean>;
}

// IP address and browser of the person confirming, kept as proof with each consent.
export async function requestEvidence() {
  const h = await headers();
  const forwarded = h.get("x-forwarded-for")?.split(",")[0]?.trim();
  const ip = forwarded || h.get("x-real-ip") || "";
  const valid = /^[0-9a-fA-F:.]+$/.test(ip) ? ip : "";
  return { ip: valid, userAgent: (h.get("user-agent") ?? "").slice(0, 500) };
}
