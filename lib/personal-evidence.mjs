// Phase 1A extends existing JSON storage; no historical text extraction.
export const EvidenceType = Object.freeze(Object.fromEntries([
  "FRAGRANCE_OBSERVATION", "SENSORY_CONCEPT", "DECISION_PREFERENCE", "CONTEXT_PREFERENCE",
  "COLLECTION_PREFERENCE", "SOCIAL_OBSERVATION", "EXTERNAL_FACT",
].map(value => [value, value])));
export const DecisionDimensions = Object.freeze([
  "pleasantness", "artistic_interest", "desire_to_smell_like", "wearability", "ownership_value",
  "price_value", "redundancy", "blind_buy_confidence", "emotional_association", "context_suitability",
]);
export const LifecycleStages = Object.freeze(["opening", "transition", "heart", "drydown", "elapsed_time", "longevity", "projection"]);
export const Provenance = Object.freeze({
  USER_STATED_PREFERENCE:"USER_STATED_PREFERENCE", USER_REACTION:"USER_REACTION", OWNED:"OWNED", TESTED:"TESTED",
  ASSISTANT_SUGGESTION:"ASSISTANT_SUGGESTION", DATABASE_FACT:"DATABASE_FACT", EXTERNAL_SOURCE:"EXTERNAL_SOURCE", MODEL_INFERENCE:"MODEL_INFERENCE",
});
const personalProvenance = new Set([Provenance.USER_STATED_PREFERENCE, Provenance.USER_REACTION, Provenance.OWNED, Provenance.TESTED]);
const object = value => value && typeof value === "object" && !Array.isArray(value);
function json(value) { try { return typeof value === "string" ? JSON.parse(value) : value; } catch { return null; } }

export function normalizeEvidence(event) {
  const storedValue = json(event.value_json), structured = json(event.structured_json) || event.structured;
  const metadata = storedValue?.phase1aEvidence || (object(structured) ? structured : {});
  const data = {...metadata, ...event};
  const persisted = "value_json" in event || "structured_json" in event;
  const typed = Boolean(data.evidenceType || data.evidence_type);
  const provenanceType = event.provenance_type || data.provenanceType || data.provenance_type || Provenance.MODEL_INFERENCE;
  // Keep the legacy in-memory explicit personal provenance contract. Persisted
  // records require explicit source/observer; never infer either from prose.
  const legacyUser = !persisted && !typed && personalProvenance.has(provenanceType);
  const rawText = event.raw_text ?? event.claim ?? data.rawText ?? data.raw_text ?? "";
  const subjectId = event.subject_id ?? event.fragrance_id ?? data.subjectId ?? data.fragranceId ?? null;
  return {
    id: data.id || data.evidenceId || data.evidence_id || crypto.randomUUID(),
    evidenceType: data.evidenceType || data.evidence_type || null,
    subjectId, fragranceId: subjectId, rawText, claim: rawText,
    value: event.value ?? (storedValue?.phase1aEvidence ? storedValue.originalValue : storedValue) ?? event.structured ?? null,
    provenanceType, sourceId: event.source_id ?? data.sourceId ?? null,
    sourceActor: data.sourceActor ?? data.source_actor ?? (legacyUser ? "user" : "unknown"),
    observer: data.observer ?? (legacyUser ? "user" : "unknown"),
    perceptionSurface: data.perceptionSurface ?? data.perception_surface ?? null,
    lifecycleStage: data.lifecycleStage ?? data.lifecycle_stage ?? null,
    elapsedTime: data.elapsedTime ?? data.elapsed_time ?? null,
    wearContext: data.wearContext ?? data.wear_context ?? null,
    sensoryDescriptors: data.sensoryDescriptors ?? data.sensory_descriptors ?? [],
    reaction: data.reaction ?? null,
    decisionDimensions: data.decisionDimensions ?? data.decision_dimensions ?? null,
    confidence: Number(event.confidence ?? data.confidence ?? 50),
    timestamp: event.observed_at ?? event.occurred_at ?? data.timestamp ?? new Date().toISOString(),
    conversationTurnId: data.conversationTurnId ?? data.conversation_turn_id ?? null,
    createdAt: event.created_at ?? data.createdAt ?? new Date().toISOString(),
    userConfirmed: event.user_confirmed !== undefined ? event.user_confirmed === 1 : data.userConfirmed === true,
    storageOrigin: data.storageOrigin ?? null,
    intake: data.intake ?? null,
    legacyUnstructured: persisted && !typed,
  };
}

export function evidenceExclusionReason(evidence) {
  if (evidence.intake && evidence.intake.status !== "ACCEPTED") return `intake_status:${evidence.intake.status}`;
  if (!personalProvenance.has(evidence.provenanceType)) return `non_personal_provenance:${evidence.provenanceType}`;
  if (evidence.evidenceType === EvidenceType.EXTERNAL_FACT) return "external_fact";
  if (evidence.legacyUnstructured) return "historical_record_without_explicit_evidence_type";
  if (evidence.evidenceType && !Object.hasOwn(EvidenceType, evidence.evidenceType)) return "unknown_evidence_type";
  if (evidence.sourceActor !== "user") return `non_user_source:${evidence.sourceActor}`;
  if (evidence.observer !== "user") return `other_or_unknown_observer:${evidence.observer}`;
  if (evidence.evidenceType === EvidenceType.SOCIAL_OBSERVATION) return "social_observation";
  if (typeof evidence.rawText !== "string" || !evidence.rawText.trim()) return "missing_raw_text";
  return null;
}

export function validateEvidenceWrite(input) {
  if(input.rawText!==undefined&&input.claim!==undefined&&input.rawText!==input.claim)throw new Error("Invalid conflicting raw text and claim");
  const evidence = normalizeEvidence(input);
  if(evidence.intake){
    const {status,rawMessage,rawSpan}=evidence.intake;
    if(!["ACCEPTED","PENDING","REJECTED"].includes(status))throw new Error("Invalid intake status");
    if(!evidence.conversationTurnId || typeof rawMessage!=="string" || !rawSpan || !Number.isInteger(rawSpan.start) || !Number.isInteger(rawSpan.end) || rawSpan.start<0 || rawSpan.end>rawMessage.length || rawSpan.end<=rawSpan.start || rawMessage.slice(rawSpan.start,rawSpan.end)!==evidence.rawText)throw new Error("Invalid intake source span");
  }
  if (!Object.hasOwn(EvidenceType, evidence.evidenceType)) throw new Error("A supported evidenceType is required");
  if (!Object.values(Provenance).includes(evidence.provenanceType)) throw new Error("Unknown provenance type");
  if (typeof evidence.rawText !== "string" || !evidence.rawText.trim()) throw new Error("rawText is required");
  for (const key of ["sourceActor", "observer"]) {
    if (typeof evidence[key] !== "string" || !evidence[key].trim() || evidence[key] === "unknown") throw new Error(`${key} is required`);
  }
  if (evidence.fragranceId !== null && typeof evidence.fragranceId !== "string") throw new Error("fragranceId must be a string or null");
  if (!Array.isArray(evidence.sensoryDescriptors) || evidence.sensoryDescriptors.some(value => typeof value !== "string")) throw new Error("sensoryDescriptors must be strings");
  if (evidence.lifecycleStage !== null && !LifecycleStages.includes(evidence.lifecycleStage)) throw new Error("Unknown lifecycle stage");
  if (evidence.decisionDimensions !== null && (!object(evidence.decisionDimensions) || Object.keys(evidence.decisionDimensions).some(key => !DecisionDimensions.includes(key)))) throw new Error("Unknown decision dimension");
  if (!Number.isFinite(evidence.confidence) || evidence.confidence < 0 || evidence.confidence > 100) throw new Error("confidence must be between 0 and 100");
  for (const key of ["timestamp", "createdAt"]) if (!Number.isFinite(Date.parse(evidence[key]))) throw new Error(`Invalid ${key}`);
  return evidence;
}

export function evidenceDiagnostic(store, fragrances = []) {
  const admitted = new Set(store.userEvidence);
  return {
    loadedCount: store.all.length, admittedCount: store.userEvidence.length,
    excludedCount: store.all.length - store.userEvidence.length,
    items: store.all.map(item => {
      const fragrance = fragrances.find(fragrance => fragrance.id === item.fragranceId);
      return {...item, fragranceIdentity: fragrance ? {id: fragrance.id, brand: fragrance.brand, name: fragrance.name} : null,
        enteredUserEvidence: admitted.has(item), exclusionReason: evidenceExclusionReason(item)};
    }),
  };
}
