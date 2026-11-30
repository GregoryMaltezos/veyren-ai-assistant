import { createHash } from "node:crypto";
import { addObservationInterpretation, interpretObservation, recordObservationEvent, recomputeObservationCurrentView } from "./personal-observations.mjs";
import { recomputeLivingProfile } from "./living-user-model.mjs";
import { normalizeEvidenceTypes } from "./evidence-types.mjs";

export const HISTORICAL_PROVENANCE = "HISTORICAL_USER_OBSERVATION";
export const HISTORICAL_INTERPRETATION_VERSION = "historical-user-evidence-v1";
const DIRECT = "DIRECT_USER_EVIDENCE";
const stages = new Set(["opening", "transition", "heart", "drydown", "late_drydown", "whole_wear", "unknown"]);
const confidence = new Set(["HIGH", "MEDIUM", "LOW", "NOT_APPLICABLE"]);
const modalities = new Set(["OWNED", "FULLY_WORN", "SKIN_TESTED", "STRIP_TESTED", "CAP_SNIFFED", "STORE_SMELLED", "HISTORICALLY_TESTED", "UNKNOWN"]);
const reportedObservers = new Set(["user", "wife", "partner", "friend", "other"]);
const directSourceKinds = new Set(["RAW_USER_TURN", "OWNER_CORRECTION_TURN"]);
const hash = value => createHash("sha256").update(String(value)).digest("hex").slice(0, 24);
const normalized = value => String(value || "").normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();
const array = value => Array.isArray(value) ? value : [];
const parse = (value, fallback) => { try { return typeof value === "string" ? JSON.parse(value) : value ?? fallback; } catch { return fallback; } };

export async function ensureEvidenceClassificationSchema(db) {
  await db.prepare("CREATE TABLE IF NOT EXISTS personal_evidence_classifications(profile_id TEXT NOT NULL,evidence_id TEXT NOT NULL,classification_version TEXT NOT NULL,evidence_type TEXT NOT NULL CHECK(evidence_type IN ('EXPERIENCE','SHOPPING_INTENT','SELF_HYPOTHESIS','DECISION_CONSTRAINT','OUTCOME','PARTNER_OBSERVATION','PERFORMANCE_OBSERVATION','META_PREFERENCE','UNKNOWN')),is_primary INTEGER NOT NULL DEFAULT 0,rationale TEXT,created_at TEXT NOT NULL,PRIMARY KEY(profile_id,evidence_id,classification_version,evidence_type),FOREIGN KEY(profile_id,evidence_id) REFERENCES personal_observation_events(profile_id,id))").run();
  await db.prepare("CREATE INDEX IF NOT EXISTS idx_personal_evidence_classifications_profile_type ON personal_evidence_classifications(profile_id,evidence_type,created_at)").run();
}

async function resolveIdentity(db, candidate) {
  const proposed = candidate.fragrance || {};
  if (!proposed.id) return { kind:"unresolved", id:null, label:proposed.unresolvedName || null, confidence:candidate.entityResolutionConfidence || "NOT_APPLICABLE", reason:proposed.unresolvedName ? "No exact local canonical identity was available" : "The user turn did not identify one fragrance" };
  const row = await db.prepare("SELECT id,canonical_brand,canonical_name,concentration,variant_name FROM catalogue_fragrances WHERE id=?").bind(proposed.id).first();
  if (!row) return { kind:"unresolved", id:null, label:proposed.name || proposed.id, confidence:"LOW", reason:"Proposed canonical ID is absent from the local catalogue" };
  if (proposed.name && normalized(row.canonical_name) !== normalized(proposed.name)) return { kind:"unresolved", id:null, label:proposed.name, confidence:"LOW", reason:"Proposed name does not match the canonical row" };
  return { kind:"canonical", id:row.id, label:`${row.canonical_brand} ${row.canonical_name}`, concentration:row.concentration || null, variant:row.variant_name || null, confidence:candidate.entityResolutionConfidence || "HIGH", reason:"Exact checked-in canonical ID and name match" };
}

function rejection(candidate) {
  if (candidate.classification !== DIRECT) return candidate.rejectionReason || "Candidate is not classified as direct user evidence";
  if (candidate.sourceRole !== "user" || !directSourceKinds.has(candidate.sourceKind)) return "Only an attributed raw user or owner-correction turn may be imported";
  if (!String(candidate.rawText || "").trim()) return "Raw user wording is missing";
  if (!candidate.sourceRef || !candidate.sourceCapturedAt) return "Source reference and capture time are required";
  if (!stages.has(candidate.lifecycleStage)) return "Lifecycle stage is missing or invalid";
  if (!confidence.has(candidate.entityResolutionConfidence || "NOT_APPLICABLE")) return "Entity-resolution confidence is invalid";
  if (!modalities.has(candidate.testModality || "UNKNOWN")) return "Test modality is invalid";
  if (!reportedObservers.has(candidate.reportedObserver || "user")) return "Reported observer is invalid";
  return null;
}

export async function auditHistoricalEvidence(db, manifest) {
  if (!manifest?.batchId || !manifest?.profileId || !array(manifest.candidates).length) throw new Error("Historical evidence manifest is incomplete");
  const seen = new Map(), candidates = [];
  for (const candidate of manifest.candidates) {
    let reason = rejection(candidate), duplicateOf = null;
    const key = normalized(candidate.rawText);
    if (!reason && seen.has(key)) { duplicateOf = seen.get(key); reason = `Exact normalized duplicate of ${duplicateOf}`; }
    if (!reason) seen.set(key, candidate.candidateId);
    const identity = await resolveIdentity(db, candidate);
    candidates.push({
      candidateId:candidate.candidateId,
      source:candidate.sourceRef,
      sourceRole:candidate.sourceRole,
      observer:candidate.reportedObserver || "user",
      rawWording:candidate.rawText,
      resolvedFragrance:identity,
      proposedObservationType:candidate.observationType || null,
      evidenceTypes:normalizeEvidenceTypes(candidate.evidenceTypes),
      proposedLifecycle:candidate.lifecycleStage || null,
      testModality:candidate.testModality || "UNKNOWN",
      confidence:identity.confidence,
      concepts:array(candidate.concepts),
      sentiment:candidate.sentiment || null,
      excitementSignal:candidate.excitementSignal || "UNKNOWN",
      provenanceClass:candidate.provenanceClass || "DIRECT_USER_OBSERVATION",
      exactQuoteAvailable:candidate.exactQuoteAvailable === true,
      classification:candidate.classification,
      disposition:reason ? "REJECT" : "ACCEPT",
      rejectionReason:reason,
      duplicateOf,
    });
  }
  const accepted = candidates.filter(item => item.disposition === "ACCEPT"), rejected = candidates.filter(item => item.disposition === "REJECT"), contradictions = [];
  for (let left = 0; left < accepted.length; left++) for (let right = left + 1; right < accepted.length; right++) {
    if (!accepted[left].evidenceTypes.includes("EXPERIENCE") || !accepted[right].evidenceTypes.includes("EXPERIENCE")) continue;
    const overlap = accepted[left].concepts.filter(concept => accepted[right].concepts.includes(concept));
    if (overlap.length && accepted[left].sentiment && accepted[right].sentiment && accepted[left].sentiment !== accepted[right].sentiment && ![accepted[left].sentiment, accepted[right].sentiment].includes("mixed")) contradictions.push({ concepts:overlap, earlier:accepted[left].candidateId, later:accepted[right].candidateId, handling:"PRESERVE_BOTH_CHRONOLOGICALLY" });
  }
  return { mode:"DRY_RUN", batchId:manifest.batchId, profileId:manifest.profileId, total:candidates.length, accepted:accepted.length, rejected:rejected.length, candidates, contradictions, safeToApply:accepted.length > 0 && rejected.every(item => item.rejectionReason) };
}

export async function importHistoricalEvidence(db, manifest, {recompute=true} = {}) {
  const audit = await auditHistoricalEvidence(db, manifest);
  if (!audit.safeToApply) throw new Error("Historical evidence dry-run did not pass");
  await ensureEvidenceClassificationSchema(db);
  let inserted = 0, replayed = 0;
  const interpretationVersion=manifest.interpretationVersion || HISTORICAL_INTERPRETATION_VERSION;
  for (const reviewed of audit.candidates.filter(item => item.disposition === "ACCEPT")) {
    const candidate = manifest.candidates.find(item => item.candidateId === reviewed.candidateId);
    const id = `historical-${hash([manifest.profileId, manifest.batchId, candidate.sourceRef, normalized(candidate.rawText)].join("|"))}`;
    const existing = await db.prepare("SELECT id FROM personal_observation_events WHERE profile_id=? AND id=?").bind(manifest.profileId,id).first();
    const context = {
      provenanceType:HISTORICAL_PROVENANCE,
      importBatchId:manifest.batchId,
      sourceReference:candidate.sourceRef,
      sourceCapturedAt:candidate.sourceCapturedAt,
      observationType:candidate.observationType,
      lifecycleStage:candidate.lifecycleStage,
      testModality:candidate.testModality || "UNKNOWN",
      entityResolutionConfidence:reviewed.resolvedFragrance.confidence,
      unresolvedFragranceName:reviewed.resolvedFragrance.kind === "unresolved" ? reviewed.resolvedFragrance.label : null,
      sourceRole:"user",
      observer:candidate.reportedObserver || "user",
      sourceAuthority:candidate.provenanceClass || "DIRECT_USER_OBSERVATION",
      exactQuoteAvailable:candidate.exactQuoteAvailable === true,
      excitementSignal:candidate.excitementSignal || "UNKNOWN",
      directObservation:true,
    };
    await recordObservationEvent(db, manifest.profileId, {
      id,
      fragranceKind:reviewed.resolvedFragrance.kind,
      fragranceId:reviewed.resolvedFragrance.id,
      rawText:candidate.rawText,
      occurredAt:candidate.sourceCapturedAt,
      sourceConversationId:candidate.sourceRef,
      sourceActor:"user",
      observer:"user",
      context,
    }, { interpret:false });
    const interpretation = interpretObservation(candidate.rawText,{version:interpretationVersion,confidence:"MEDIUM"});
    await addObservationInterpretation(db, manifest.profileId, id, {...interpretation, sentiment:candidate.sentiment, concepts:array(candidate.concepts), claimRelations:{supports:array(candidate.claimRelations?.supports),contradicts:array(candidate.claimRelations?.contradicts)}, historical:{observationType:candidate.observationType,lifecycleStage:candidate.lifecycleStage,testModality:candidate.testModality||"UNKNOWN",sourceReference:candidate.sourceRef,importBatchId:manifest.batchId,excitementSignal:candidate.excitementSignal||"UNKNOWN"}}, {version:interpretationVersion,provenanceType:"SYSTEM_INTERPRETATION",confidence:"MEDIUM"});
    const evidenceTypes = normalizeEvidenceTypes(candidate.evidenceTypes);
    for (const evidenceType of evidenceTypes) await db.prepare("INSERT OR IGNORE INTO personal_evidence_classifications(profile_id,evidence_id,classification_version,evidence_type,is_primary,rationale,created_at) VALUES(?,?,?,?,?,?,?)").bind(manifest.profileId,id,interpretationVersion,evidenceType,evidenceType === (candidate.primaryEvidenceType || evidenceTypes[0]) ? 1 : 0,candidate.evidenceTypeRationale || null,candidate.sourceCapturedAt).run();
    if (existing) replayed++; else inserted++;
  }
  let livingProfileRevision=null;
  if(inserted>0&&recompute){await recomputeObservationCurrentView(db,manifest.profileId);const recomputedAt=new Date().toISOString(),living=await recomputeLivingProfile(db,manifest.profileId,{cutoffAt:recomputedAt,createdAt:recomputedAt});livingProfileRevision=living.revision}
  return {...audit,mode:"APPLY",inserted,replayed,livingProfileRevision};
}

export function historicalObservationContext(row) {
  const context = parse(row?.context_json,{});
  return context.provenanceType === HISTORICAL_PROVENANCE ? context : null;
}

export function resolveRecoveredExperienceFragranceId(event, fragrances = []) {
  if (event?.fragranceId || event?.fragrance_id) return event.fragranceId || event.fragrance_id;
  const context = event?.context || parse(event?.context_json,{}), label = normalized(context.unresolvedFragranceName);
  if (!label || !["HIGH", "MEDIUM"].includes(String(context.entityResolutionConfidence || "").toUpperCase())) return null;
  const matches = array(fragrances).filter(fragrance => {
    const name = normalized(fragrance.name || fragrance.canonical_name);
    const full = normalized([fragrance.brand || fragrance.canonical_brand, fragrance.name || fragrance.canonical_name].filter(Boolean).join(" "));
    return label === name || label === full;
  });
  return matches.length === 1 ? matches[0].id : null;
}
