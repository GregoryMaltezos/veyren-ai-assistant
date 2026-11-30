import { createHash } from "node:crypto";

export const OBSERVATION_VERSION = "phase2f-a-deterministic-1";
export const ObservationConfidence = Object.freeze(["HIGH", "MEDIUM", "LOW"]);
export const ObservationIdentityKinds = Object.freeze(["canonical", "discovery", "ambiguous", "unresolved"]);
const now = () => new Date().toISOString();
const object = value => value && typeof value === "object" && !Array.isArray(value);
const text = value => typeof value === "string" ? value : value == null ? "" : String(value);
const hash = value => createHash("sha256").update(value).digest("hex").slice(0, 24);

export function ensureObservationSchema(db) {
  db.exec?.(`CREATE TABLE IF NOT EXISTS personal_observation_events (
    id TEXT NOT NULL, profile_id TEXT NOT NULL, fragrance_kind TEXT NOT NULL, fragrance_id TEXT,
    identity_status TEXT NOT NULL, identity_candidates_json TEXT NOT NULL DEFAULT '[]', raw_text TEXT NOT NULL,
    occurred_at TEXT NOT NULL, source_conversation_id TEXT, context_json TEXT NOT NULL DEFAULT '{}',
    explicit_rating REAL, created_at TEXT NOT NULL, PRIMARY KEY(profile_id,id)
  );
  CREATE INDEX IF NOT EXISTS idx_personal_observations_profile_date ON personal_observation_events(profile_id,occurred_at);
  CREATE INDEX IF NOT EXISTS idx_personal_observations_profile_fragrance ON personal_observation_events(profile_id,fragrance_kind,fragrance_id);
  CREATE TABLE IF NOT EXISTS personal_observation_interpretations (
    id TEXT NOT NULL, profile_id TEXT NOT NULL, event_id TEXT NOT NULL, version TEXT NOT NULL,
    payload_json TEXT NOT NULL, provenance_type TEXT NOT NULL, confidence TEXT NOT NULL,
    active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, PRIMARY KEY(profile_id,id),
    FOREIGN KEY(profile_id,event_id) REFERENCES personal_observation_events(profile_id,id)
  );
  CREATE INDEX IF NOT EXISTS idx_personal_interpretations_event ON personal_observation_interpretations(profile_id,event_id,active);
  CREATE TABLE IF NOT EXISTS personal_observation_identity_history (
    id TEXT NOT NULL, profile_id TEXT NOT NULL, event_id TEXT NOT NULL, fragrance_kind TEXT NOT NULL,
    fragrance_id TEXT, identity_status TEXT NOT NULL, candidate_ids_json TEXT NOT NULL DEFAULT '[]',
    reason TEXT NOT NULL, provenance_type TEXT NOT NULL, created_at TEXT NOT NULL, PRIMARY KEY(profile_id,id),
    FOREIGN KEY(profile_id,event_id) REFERENCES personal_observation_events(profile_id,id)
  );
  CREATE TABLE IF NOT EXISTS personal_observation_current_views (
    profile_id TEXT NOT NULL, fragrance_key TEXT NOT NULL, payload_json TEXT NOT NULL,
    event_count INTEGER NOT NULL, derived_at TEXT NOT NULL, PRIMARY KEY(profile_id,fragrance_key)
  );`);
}

function confidence(value) {
  const result = text(value).toUpperCase();
  return ObservationConfidence.includes(result) ? result : "MEDIUM";
}

function identity(input = {}) {
  const kind = text(input.fragranceKind || input.identityKind || (input.fragranceId ? "canonical" : "unresolved")).toLowerCase();
  if (!ObservationIdentityKinds.includes(kind)) throw new Error("Invalid observation identity kind");
  if ((kind === "canonical" || kind === "discovery") && (!text(input.fragranceId) || text(input.fragranceId).length > 300)) throw new Error("Resolved observation identity requires fragranceId");
  if (kind === "ambiguous" && !Array.isArray(input.candidateIds)) throw new Error("Ambiguous observation identity requires candidateIds");
  return {kind, id: kind === "canonical" || kind === "discovery" ? text(input.fragranceId) : null, candidates: kind === "ambiguous" ? input.candidateIds.map(text) : []};
}

function stageFor(raw) {
  const value = raw.toLowerCase();
  if (/\b(?:drydown|dry down|next morning|late drydown)\b/.test(value)) return "drydown";
  if (/\b(?:middle|mid|heart)\b/.test(value)) return "mid";
  if (/\b(?:opening|first|initial|at first)\b/.test(value)) return "opening";
  if (/\b(?:early development|transition)\b/.test(value)) return "early_development";
  if (/\b(?:late)\b/.test(value)) return "late_drydown";
  return "overall";
}

function elapsed(raw) {
  return raw.match(/\b(?:after\s+)?(?:an?|one|two|three|four|five|six|seven|eight|nine|ten|\d+(?:[–-]\d+)?)\s+(?:hours?|minutes?)\b(?:\s+later)?|\bnext morning\b|\bimmediately\b/i)?.[0] || null;
}

function reaction(raw) {
  const match = raw.match(/\b(?:really\s+)?(?:love|loved|like|liked|enjoy|enjoyed|hate|hated|dislike|disliked|good|great|amazing|beautiful|bad|awful|cloying|annoying|sharp|harsh)\b/i);
  return match?.[0] || null;
}

function descriptors(raw) {
  const match = raw.match(/\b(?:burnt|burned|smoky|smoke|sweet|dry|woody|woods|syrupy|boozy|salty|cold|icy|airy|heavy|sharp|harsh|cloying|clean|green|dark|mint|marine|fresh|quiet|loud)\b/gi);
  return [...new Set((match || []).map(value => value.toLowerCase()))];
}

function sentiment(raw) {
  const value = raw.toLowerCase();
  if (/\b(?:love|loved|like|liked|enjoy|enjoyed|good|great|amazing|beautiful)\b/.test(value)) return "positive";
  if (/\b(?:hate|hated|dislike|disliked|bad|awful|cloying|annoying)\b/.test(value)) return "negative";
  return "neutral_or_unclear";
}

export function interpretObservation(rawText, { version = OBSERVATION_VERSION, confidence: level = "MEDIUM" } = {}) {
  if (typeof rawText !== "string" || !rawText.trim()) throw new Error("Observation rawText is required");
  const raw = rawText;
  const segments = raw.split(/(?:,?\s+(?:but|although)\s+|;\s+)(?=(?:the\s+)?(?:opening|middle|mid|heart|drydown|late|after|next morning)\b)/i).map(value => value.trim()).filter(Boolean);
  const stages = (segments.length ? segments : [raw]).map(segment => ({stage:stageFor(segment), elapsedTime:elapsed(segment), rawText:segment, descriptors:descriptors(segment), sentiment:sentiment(segment), reaction:reaction(segment)}));
  const timing = elapsed(raw), reactionText = reaction(raw);
  return {
    version, confidence: confidence(level), ambiguity: stages.length === 1 && stages[0].stage === "overall" && !timing ? "LOW_STRUCTURE" : "NONE",
    stages,
    descriptors: descriptors(raw), sentiment: reactionText ? sentiment(raw) : "neutral_or_unclear",
    context: extractObservationContext(raw),
  };
}

export function extractObservationContext(rawText) {
  const raw = text(rawText), lower = raw.toLowerCase();
  const count = raw.match(/\b(\d+)\s+(?:fragrances?|perfumes?|scents?)\s+(?:sprayed|on me|worn)/i);
  return {
    perceptionSurface: /\b(?:on|from)\s+(?:a\s+)?(?:blotter|paper|test strip)\b/i.test(raw) ? "blotter" : /\bon\s+(?:my\s+)?skin\b/i.test(raw) ? "skin" : null,
    overloadedTest: count ? {fragranceCount: Number(count[1]), stated: count[0]} : null,
    timing: elapsed(raw),
    environment: /\b(?:heat|hot|summer|ac|air conditioning|rain|beach|cafe|café|office|indoors?|outdoors?)\b/i.exec(raw)?.[0] || null,
    season: /\b(?:spring|summer|autumn|fall|winter)\b/i.exec(raw)?.[0] || null,
    timeOfDay: /\b(?:morning|afternoon|evening|night|tonight)\b/i.exec(raw)?.[0] || null,
    occasion: /\b(?:work|office|date|wedding|gym|party|travel)\b/i.exec(raw)?.[0] || null,
    rawContextText: lower.includes("on paper") || lower.includes("on skin") ? raw : null,
  };
}

function validateInput(input) {
  if (!object(input) || typeof input.rawText !== "string" || !input.rawText.trim() || input.rawText.length > 8000) throw new Error("Invalid observation rawText");
  if (input.sourceActor !== "user" || input.observer !== "user") throw new Error("Direct observation must be user-originated");
  const resolved = identity(input);
  if (input.explicitRating !== undefined && input.explicitRating !== null && (!Number.isFinite(Number(input.explicitRating)) || Number(input.explicitRating) < 0 || Number(input.explicitRating) > 10)) throw new Error("explicitRating must be between 0 and 10");
  return {resolved, rawText: input.rawText, occurredAt: input.occurredAt || now(), sourceConversationId: input.sourceConversationId || input.conversationTurnId || null, context: object(input.context) ? input.context : extractObservationContext(input.rawText), explicitRating: input.explicitRating == null ? null : Number(input.explicitRating)};
}

export async function recordObservationEvent(db, profileId, input, {interpret = true, interpretationVersion = OBSERVATION_VERSION} = {}) {
  ensureObservationSchema(db);
  const item = validateInput(input), created = now(), id = text(input.id) || `observation-${hash(JSON.stringify([profileId,item.rawText,item.occurredAt,item.sourceConversationId]))}`;
  await db.prepare(`INSERT INTO personal_observation_events(id,profile_id,fragrance_kind,fragrance_id,identity_status,identity_candidates_json,raw_text,occurred_at,source_conversation_id,context_json,explicit_rating,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(profile_id,id) DO NOTHING`).bind(id,profileId,item.resolved.kind,item.resolved.id,item.resolved.kind,JSON.stringify(item.resolved.candidates), item.rawText,item.occurredAt,item.sourceConversationId,JSON.stringify(item.context),item.explicitRating,created).run();
  if (interpret) await addObservationInterpretation(db, profileId, id, interpretObservation(item.rawText,{version:interpretationVersion}), {version:interpretationVersion,provenanceType:"SYSTEM_INTERPRETATION",confidence:"MEDIUM"});
  await db.prepare(`INSERT OR IGNORE INTO personal_observation_identity_history(id,profile_id,event_id,fragrance_kind,fragrance_id,identity_status,candidate_ids_json,reason,provenance_type,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)`).bind(`identity-${id}`,profileId,id,item.resolved.kind,item.resolved.id,item.resolved.kind,JSON.stringify(item.resolved.candidates),"initial_resolution","SYSTEM_INTERPRETATION",created).run();
  return readObservationEvent(db,profileId,id);
}

export async function addObservationInterpretation(db, profileId, eventId, payload, {version = payload?.version || OBSERVATION_VERSION, provenanceType = "SYSTEM_INTERPRETATION", confidence: level = "MEDIUM", active = true} = {}) {
  ensureObservationSchema(db);
  if (!object(payload)) throw new Error("Interpretation payload is required");
  if (!ObservationConfidence.includes(confidence(level))) throw new Error("Invalid interpretation confidence");
  if (!["SYSTEM_INTERPRETATION","USER_CONFIRMED_INTERPRETATION"].includes(provenanceType)) throw new Error("Invalid interpretation provenance");
  if (active) await db.prepare("UPDATE personal_observation_interpretations SET active=0 WHERE profile_id=? AND event_id=?").bind(profileId,eventId).run();
  const id=`interpretation-${hash(JSON.stringify([profileId,eventId,version,payload]))}`;
  await db.prepare("INSERT OR REPLACE INTO personal_observation_interpretations(id,profile_id,event_id,version,payload_json,provenance_type,confidence,active,created_at) VALUES(?,?,?,?,?,?,?,?,?)").bind(id,profileId,eventId,version,JSON.stringify(payload),provenanceType,confidence(level),active?1:0,now()).run();
  return {id,profileId,eventId,version,payload,provenanceType,confidence:confidence(level),active};
}

export async function reinterpretObservation(db, profileId, eventId, payload, options = {}) { return addObservationInterpretation(db,profileId,eventId,payload,{...options,active:true}); }

export async function correctObservationIdentity(db, profileId, eventId, input, {reason = "identity_correction", provenanceType = "SYSTEM_INTERPRETATION"} = {}) {
  ensureObservationSchema(db); const resolved=identity(input), current=await db.prepare("SELECT * FROM personal_observation_events WHERE profile_id=? AND id=?").bind(profileId,eventId).first();
  if (!current) throw new Error("Unknown observation event");
  const created=now();
  await db.prepare("INSERT INTO personal_observation_identity_history(id,profile_id,event_id,fragrance_kind,fragrance_id,identity_status,candidate_ids_json,reason,provenance_type,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)").bind(`identity-${hash(JSON.stringify([profileId,eventId,created,resolved]))}`,profileId,eventId,resolved.kind,resolved.id,resolved.kind,JSON.stringify(resolved.candidates),reason,provenanceType,created).run();
  await db.prepare("UPDATE personal_observation_events SET fragrance_kind=?,fragrance_id=?,identity_status=?,identity_candidates_json=? WHERE profile_id=? AND id=?").bind(resolved.kind,resolved.id,resolved.kind,JSON.stringify(resolved.candidates),profileId,eventId).run();
  return readObservationEvent(db,profileId,eventId);
}

export async function readObservationEvent(db, profileId, eventId) {
  ensureObservationSchema(db); const event=await db.prepare("SELECT * FROM personal_observation_events WHERE profile_id=? AND id=?").bind(profileId,eventId).first(); if (!event) return null;
  const [interpretations,identityHistory]=await Promise.all([db.prepare("SELECT * FROM personal_observation_interpretations WHERE profile_id=? AND event_id=? ORDER BY created_at,id").bind(profileId,eventId).all(),db.prepare("SELECT * FROM personal_observation_identity_history WHERE profile_id=? AND event_id=? ORDER BY created_at,id").bind(profileId,eventId).all()]);
  return {...event,identityCandidates:JSON.parse(event.identity_candidates_json||"[]"),context:JSON.parse(event.context_json||"{}"),interpretations:interpretations.results.map(row=>({...row,payload:JSON.parse(row.payload_json)})),identityHistory:identityHistory.results};
}

export async function readObservationHistory(db, profileId, {fragranceId,fragranceKind,limit = 500,offset = 0,includeLegacy = true} = {}) {
  ensureObservationSchema(db); const clauses=["profile_id=?"], args=[profileId]; if(fragranceId){clauses.push("fragrance_id=?");args.push(fragranceId)} if(fragranceKind){clauses.push("fragrance_kind=?");args.push(fragranceKind)}
  const pageSize=Math.max(1,Math.min(5000,Number(limit)||500)),pageOffset=Math.max(0,Number(offset)||0);
  const rows=await db.prepare(`SELECT * FROM personal_observation_events WHERE ${clauses.join(" AND ")} ORDER BY occurred_at,id LIMIT ${pageSize} OFFSET ${pageOffset}`).bind(...args).all();
  const selected=rows.results||[],ids=JSON.stringify(selected.map(row=>row.id));
  const [interpretations,identityHistory]=selected.length?await Promise.all([
    db.prepare("SELECT * FROM personal_observation_interpretations WHERE profile_id=? AND event_id IN (SELECT value FROM json_each(?)) ORDER BY created_at,id").bind(profileId,ids).all(),
    db.prepare("SELECT * FROM personal_observation_identity_history WHERE profile_id=? AND event_id IN (SELECT value FROM json_each(?)) ORDER BY created_at,id").bind(profileId,ids).all(),
  ]):[{results:[]},{results:[]}];
  const byEvent=(items)=>{const grouped=new Map();for(const item of items.results){const group=grouped.get(item.event_id)||[];group.push(item);grouped.set(item.event_id,group)}return grouped};
  const interpretationsByEvent=byEvent(interpretations),identityHistoryByEvent=byEvent(identityHistory);
  const events=selected.map(row=>({...row,identityCandidates:JSON.parse(row.identity_candidates_json||"[]"),context:JSON.parse(row.context_json||"{}"),interpretations:(interpretationsByEvent.get(row.id)||[]).map(item=>({...item,payload:JSON.parse(item.payload_json)})),identityHistory:identityHistoryByEvent.get(row.id)||[]}));
  if (!includeLegacy) return events;
  const legacy=await db.prepare("SELECT * FROM adviser_v2_evidence WHERE profile_id=? ORDER BY observed_at,id").bind(profileId).all();
  return [...legacy.results.map(row=>({id:row.id,profile_id:profileId,fragrance_kind:row.subject_id?"canonical":"unresolved",fragrance_id:row.subject_id,raw_text:row.claim,occurred_at:row.observed_at,legacy:true,provenance_type:row.provenance_type})),...events];
}

function fragranceKey(event) { return `${event.fragrance_kind}:${event.fragrance_id || event.id}`; }
export async function recomputeObservationCurrentView(db, profileId, {fragranceId,fragranceKind} = {}) {
  const events=await readObservationHistory(db,profileId,{fragranceId,fragranceKind,includeLegacy:false});
  const groups=new Map(); for(const event of events){const key=fragranceKey(event);if(!groups.has(key))groups.set(key,[]);groups.get(key).push(event)}
  for(const [key,items] of groups){const latest=items[items.length-1], sentiments=items.flatMap(event=>(event.interpretations||[]).filter(x=>x.active).flatMap(x=>x.payload?.stages||[]).map(stage=>stage.sentiment));const payload={fragranceKind:latest.fragrance_kind,fragranceId:latest.fragrance_id,eventCount:items.length,latestObservationId:latest.id,latestOccurredAt:latest.occurred_at,sentiments,descriptors:[...new Set(items.flatMap(event=>(event.interpretations||[]).flatMap(x=>x.payload?.descriptors||[])))],historyIds:items.map(event=>event.id)};await db.prepare("INSERT INTO personal_observation_current_views(profile_id,fragrance_key,payload_json,event_count,derived_at) VALUES(?,?,?,?,?) ON CONFLICT(profile_id,fragrance_key) DO UPDATE SET payload_json=excluded.payload_json,event_count=excluded.event_count,derived_at=excluded.derived_at").bind(profileId,key,JSON.stringify(payload),items.length,now()).run()}
  return readObservationCurrentViews(db,profileId,{fragranceId,fragranceKind});
}

export async function readObservationCurrentViews(db, profileId, {fragranceId,fragranceKind} = {}) {
  ensureObservationSchema(db); const clauses=["profile_id=?"],args=[profileId];if(fragranceId){clauses.push("fragrance_key LIKE ?");args.push(`%:${fragranceId}`)}if(fragranceKind){clauses.push("fragrance_key LIKE ?");args.push(`${fragranceKind}:%`)}const rows=await db.prepare(`SELECT * FROM personal_observation_current_views WHERE ${clauses.join(" AND ")} ORDER BY derived_at DESC`).bind(...args).all();return rows.results.map(row=>({...row,payload:JSON.parse(row.payload_json)}));
}
