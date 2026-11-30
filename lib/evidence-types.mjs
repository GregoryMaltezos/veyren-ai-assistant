export const PERSONAL_EVIDENCE_TYPES = Object.freeze([
  "EXPERIENCE",
  "SHOPPING_INTENT",
  "SELF_HYPOTHESIS",
  "DECISION_CONSTRAINT",
  "OUTCOME",
  "PARTNER_OBSERVATION",
  "PERFORMANCE_OBSERVATION",
  "META_PREFERENCE",
  "UNKNOWN",
]);

const allowed = new Set(PERSONAL_EVIDENCE_TYPES);

export function normalizeEvidenceTypes(value) {
  const values = Array.isArray(value) ? value : value ? [value] : [];
  const normalized = [...new Set(values.map(item => String(item || "").trim().toUpperCase()).filter(item => allowed.has(item)))];
  return normalized.length ? normalized : ["UNKNOWN"];
}

export function evidenceStrengthFor(types, { repeated = false, explicitCorrection = false } = {}) {
  const set = new Set(normalizeEvidenceTypes(types));
  if (repeated && (set.has("EXPERIENCE") || set.has("PERFORMANCE_OBSERVATION"))) return "STRONG";
  if (set.has("OUTCOME") || explicitCorrection) return "STRONG";
  if (set.has("EXPERIENCE") || set.has("PERFORMANCE_OBSERVATION") || set.has("PARTNER_OBSERVATION")) return "MODERATE";
  if (set.has("SELF_HYPOTHESIS")) return "TENTATIVE";
  if (set.has("SHOPPING_INTENT") || set.has("DECISION_CONSTRAINT") || set.has("META_PREFERENCE")) return "CONTEXT_ONLY";
  return "UNKNOWN";
}

export function isExperientialEvidence(types) {
  const set = new Set(normalizeEvidenceTypes(types));
  return set.has("EXPERIENCE") || set.has("PERFORMANCE_OBSERVATION") || set.has("PARTNER_OBSERVATION");
}
