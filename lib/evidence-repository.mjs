import { validateEvidenceWrite } from "./personal-evidence.mjs";

// Reuse V2 storage, including its original value/provenance columns. Append only.
export function evidenceInsertStatement(db, profileId, input) {
  const item = validateEvidenceWrite(input);
  return db.prepare(`INSERT INTO adviser_v2_evidence
    (id,profile_id,subject_id,task_id,claim,value_json,provenance_type,source_id,confidence,user_confirmed,observed_at,created_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`).bind(
    item.id, profileId, item.fragranceId, input.taskId ?? null, item.rawText,
    JSON.stringify({phase1aEvidence: item, originalValue: input.value ?? null}),
    item.provenanceType, item.sourceId, item.confidence, item.userConfirmed ? 1 : 0, item.timestamp, item.createdAt,
  );
}

export async function readPersistedEvidence(db, profileId) {
  const [v2, events] = await Promise.all([
    db.prepare("SELECT * FROM adviser_v2_evidence WHERE profile_id=? ORDER BY observed_at, id").bind(profileId).all(),
    db.prepare("SELECT * FROM evidence_events WHERE profile_id=? AND kind <> 'conversation_intake_receipt' ORDER BY occurred_at, id").bind(profileId).all(),
  ]);
  return [...v2.results.map(row => ({...row, storageOrigin: "adviser_v2_evidence"})),
    ...events.results.map(row => ({...row, storageOrigin: "evidence_events"}))];
}
