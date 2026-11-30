import { runAdviserV2 } from "./adviser-v2.mjs";
import { readButlerConversation } from "./butler-conversation.mjs";
import { readCurrentLivingProfile } from "./living-user-model.mjs";
import { readHypotheses } from "./hypothesis-repository.mjs";
import { readObservationHistory } from "./personal-observations.mjs";
import { readRecommendationHistoryPage } from "./recommendation-outcomes.mjs";
import { readPredictionDecisionState } from "./prediction-decision-learning.mjs";
import { readProfileBootstrap } from "./profile-bootstrap.mjs";
import { searchHostedDiscovery } from "./hosted-discovery.mjs";
import { evidenceExclusionReason, normalizeEvidence } from "./personal-evidence.mjs";
import { presentationGuidance } from "./butler-response-quality.mjs";
import { recommendationJudgmentForRequest } from "./butler-recommendation-judgment.mjs";
import { buildRecommendationPresentation, retrieveBroadDiscoveryCandidates, summarizeCandidateExclusions } from "./butler-candidate-discovery.mjs";
import { resolvePersonalConcept } from "./personal-concept-registry.mjs";
import { PERSONAL_EVIDENCE_TYPES, evidenceStrengthFor, normalizeEvidenceTypes } from "./evidence-types.mjs";
import { resolveRecoveredExperienceFragranceId } from "./historical-evidence-import.mjs";
import { resolveProfileHistoricalIdentity } from "./historical-identity-reconciliation.mjs";
import { MEMORY_PRECEDENCE, MEMORY_PROVENANCE, memoryProvenance, memoryRank, provenanceForInterpretation, provenanceForProfileClaim } from "./memory-provenance.mjs";
import { isNormalCatalogueProduct } from "./catalogue-eligibility.mjs";

const object = value => value && typeof value === "object" && !Array.isArray(value) ? value : {};
const array = value => Array.isArray(value) ? value : [];
const text = value => typeof value === "string" ? value.trim() : "";
const parse = (value, fallback) => { try { return JSON.parse(value); } catch { return fallback; } };
const bounded = (value, fallback = 20, max = 100) => Math.max(1, Math.min(max, Number(value) || fallback));
const normalized = value => text(value).normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const editDistance = (left, right) => { const a = normalized(left), b = normalized(right); if (!a || !b) return 999; const previous = Array.from({ length: b.length + 1 }, (_, index) => index); for (let i = 1; i <= a.length; i++) { let diagonal = previous[0]; previous[0] = i; for (let j = 1; j <= b.length; j++) { const above = previous[j], cost = a[i - 1] === b[j - 1] ? 0 : 1; previous[j] = Math.min(previous[j] + 1, previous[j - 1] + 1, diagonal + cost); diagonal = above; } } return previous[b.length]; };

const definitions = [
  ["get_profile_understanding", "Retrieve profile-scoped claims, approved evidence-linked facets, uncertainty, competing explanations, and working hypotheses for broad taste questions. These are context, not answers or direct quotes. Challenge them when direct evidence points elsewhere. Do not call this for a memory question about one fragrance; use get_personal_evidence alone. Use get_personal_evidence for exact wording or chronology. Do not treat a stored claim as a required conclusion.", { type:"object", properties:{ query:{type:"string",maxLength:240} }, additionalProperties:false }],
  ["get_collection", "Retrieve profile collection state without inferring taste from ownership. Status filtering occurs before pagination; use offset to continue through the collection.", { type:"object", properties:{ status:{type:"string",maxLength:40}, limit:{type:"integer",minimum:1,"maximum":100}, offset:{type:"integer",minimum:0,maximum:10000} }, additionalProperties:false }],
  ["get_fragrance_detail", "Use after an exact canonical fragrance ID is known and identity, verified facts, or this profile's state for that fragrance is needed. Returns canonical facts plus profile-scoped observations and wears. Do not guess IDs or use fuzzy search results as identity.", { type:"object", required:["fragrance_id"], properties:{ fragrance_id:{type:"string",maxLength:160} }, additionalProperties:false }],
  ["search_catalogue", "Search Verified and private Local Usable identities or literal note, accord, and pyramid claims. Results are compact and mechanically ordered, never ranked for personal fit. Claim provenance is separate from identity trust; inspect detail and personal evidence before judging. Use offset to continue or search again with another literal concept. Discovery supplies lower-authority identity leads when canonical search is insufficient.", { type:"object", required:["query"], properties:{ query:{type:"string",maxLength:240}, match_field:{type:"string",enum:["IDENTITY","NOTES","ACCORDS","PYRAMID","ANY"]}, limit:{type:"integer",minimum:1,maximum:40}, offset:{type:"integer",minimum:0,maximum:10000} }, additionalProperties:false }],
  ["search_discovery", "Use when canonical search is insufficient and a broader fragrance identity lead is needed. Returns bounded lower-authority discovery matches. Do not present discovery records as verified facts or attach them to canonical identity by fuzzy similarity.", { type:"object", required:["query"], properties:{ query:{type:"string",maxLength:240}, limit:{type:"integer",minimum:1,maximum:40} }, additionalProperties:false }],
  ["get_recent_wears", "Use when recency, season, context, or actual wear frequency matters. Returns bounded profile-scoped wear events. Do not call for general taste questions or treat missing wears as dislike.", { type:"object", properties:{ fragrance_id:{type:"string",maxLength:160}, limit:{type:"integer",minimum:1,maximum:100} }, additionalProperties:false }],
  ["get_observations", "Use when the answer depends on exact prior reactions to a known fragrance, including stage, physical response, or observer attribution. Returns immutable raw observations with separate interpretations. Do not use it as a broad profile summary.", { type:"object", properties:{ fragrance_id:{type:"string",maxLength:160}, limit:{type:"integer",minimum:1,maximum:100} }, additionalProperties:false }],
  ["get_personal_evidence", "Retrieve attributable profile evidence without deciding what it proves. Evidence types separate actual experience from shopping intent, self-hypothesis, constraints, outcomes, partner reports, performance observations, and decision-process preferences. Interpretations and stored hypotheses remain secondary and challengeable. Use exact quotes or chronology when the user asks. Exact quotes expose direct user wording only; inherited profile source text requires the separate audit-only include_inherited_source_text option. Do not treat direct-user provenance as proof of direct experience.", { type:"object", properties:{ topic:{type:"string",maxLength:240}, concept:{type:"string",maxLength:160}, fragrance:{type:"string",maxLength:160}, lifecycle:{type:"string",maxLength:40,enum:["OPENING","TRANSITION","HEART","DRYDOWN","LATE_DRYDOWN","WHOLE_WEAR","UNKNOWN"]}, observer:{type:"string",maxLength:80}, evidence_types:{type:"array",maxItems:9,items:{type:"string",enum:PERSONAL_EVIDENCE_TYPES}}, group_by_type:{type:"boolean"}, include_contradictions:{type:"boolean"}, include_exact_quotes:{type:"boolean"}, include_inherited_source_text:{type:"boolean"}, longitudinal:{type:"boolean"}, limit:{type:"integer",minimum:1,maximum:50} }, additionalProperties:false }],
  ["get_recommendation_history", "Retrieve factual profile-scoped recommendations and recorded outcomes, including recent exposure when the user asks for something different. Newest first; use offset for older pages. Repetition is context for Butler judgment, not an automatic score or rejection.", { type:"object", properties:{ fragrance_id:{type:"string",maxLength:160}, limit:{type:"integer",minimum:1,maximum:100}, offset:{type:"integer",minimum:0,maximum:10000} }, additionalProperties:false }],
  ["get_open_decisions", "Use for an unresolved test, buy, pass, or comparison decision. Returns profile-scoped decision contexts and outcomes without collapsing sensory fit into decision utility. Do not use it merely because the user mentions a fragrance.", { type:"object", properties:{ limit:{type:"integer",minimum:1,maximum:100} }, additionalProperties:false }],
  ["get_weather_context", "Use only when current server-supplied weather materially affects wear advice. Returns the request weather snapshot or an explicit unavailable state. Do not call for timeless profile or catalogue questions.", { type:"object", properties:{}, additionalProperties:false }],
  ["get_recent_butler_context", "Use to resume an earlier OLFACTA decision or Butler conversation across ChatGPT threads. Returns bounded recent context; summaries are navigation context, never evidence. Do not call merely because the user asks a new fragrance question.", { type:"object", properties:{ limit:{type:"integer",minimum:1,maximum:10}, turn_limit:{type:"integer",minimum:1,maximum:24} }, additionalProperties:false }],
  ["analyze_recommendation_candidates", "Optional experimental deterministic Adviser fallback for constrained candidate comparison. Its score and shortlist are not Butler authority. Prefer iterative catalogue, collection, evidence, and history retrieval for Butler-led decisions. Discovery-only identities remain verification leads, not supported recommendations.", { type:"object", required:["request"], properties:{ request:{type:"string",maxLength:2000}, mode:{type:"string",maxLength:20,enum:["WEAR","TEST","BUY","NEW"]}, context:{type:"object"} }, additionalProperties:false }],
];

export const BUTLER_TOOL_DEFINITIONS = Object.freeze(definitions.map(([name, description, inputSchema]) => ({ name, description, inputSchema })));
export const BUTLER_READ_ONLY_TOOL_NAMES = Object.freeze(definitions.map(([name]) => name));
export const BUTLER_TOOL_SCHEMAS = Object.freeze(definitions.map(([name, description, parameters]) => ({ type:"function", function:{ name, description, parameters } })));

const definitionMap = new Map(definitions.map(item => [item[0], item]));

export function validateButlerToolCall(call) {
  const source = object(call), fn = object(source.function), name = text(fn.name || source.name);
  if (!definitionMap.has(name)) throw new Error("Unsupported Butler tool");
  let args = fn.arguments ?? source.arguments ?? {};
  if (typeof args === "string") { try { args = JSON.parse(args); } catch { throw new Error("Invalid Butler tool arguments"); } }
  args = object(args);
  const schema = definitionMap.get(name)[2], allowed = new Set(Object.keys(schema.properties || {}));
  if (Object.keys(args).some(key => !allowed.has(key))) throw new Error("Unexpected Butler tool argument");
  for (const required of schema.required || []) if (!text(args[required])) throw new Error(`Butler tool requires ${required}`);
  for (const [key, rule] of Object.entries(schema.properties || {})) {
    if (args[key] === undefined) continue;
    if (rule.type === "string" && typeof args[key] !== "string") throw new Error(`Butler tool argument ${key} must be text`);
    if (rule.type === "string" && rule.maxLength && args[key].length > rule.maxLength) throw new Error(`Butler tool argument ${key} is too long`);
    if (rule.type === "integer" && !Number.isInteger(args[key])) throw new Error(`Butler tool argument ${key} must be an integer`);
    if (rule.type === "integer" && (args[key] < rule.minimum || args[key] > rule.maximum)) throw new Error(`Butler tool argument ${key} is out of range`);
    if (rule.type === "boolean" && typeof args[key] !== "boolean") throw new Error(`Butler tool argument ${key} must be a boolean`);
    if (rule.type === "object" && (!args[key] || typeof args[key] !== "object" || Array.isArray(args[key]))) throw new Error(`Butler tool argument ${key} must be an object`);
    if (rule.type === "object" && JSON.stringify(args[key]).length > 8192) throw new Error(`Butler tool argument ${key} is too large`);
    if (rule.type === "array" && !Array.isArray(args[key])) throw new Error(`Butler tool argument ${key} must be an array`);
    if (rule.type === "array" && rule.maxItems && args[key].length > rule.maxItems) throw new Error(`Butler tool argument ${key} is too large`);
    if (rule.type === "array" && rule.items?.enum && args[key].some(value => !rule.items.enum.includes(String(value).toUpperCase()))) throw new Error(`Invalid Butler tool argument ${key}`);
    if (rule.enum && !rule.enum.includes(String(args[key]).toUpperCase())) throw new Error(`Invalid Butler tool argument ${key}`);
  }
  return { name, arguments: args };
}

async function tableExists(db, name) {
  return Boolean(await db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").bind(name).first());
}

function searchTerms(profileId, args) {
  const terms = [args.topic, args.concept, args.fragrance].map(normalized).filter(Boolean);
  for (const value of [...terms]) {
    if (value.endsWith("y") && value.length > 5) terms.push(value.slice(0, -1));
    if (value.endsWith("s") && value.length > 5) terms.push(value.slice(0, -1));
  }
  const expanded=terms.flatMap(value => [value, ...value.split(" ").filter(term => term.length > 3)]);
  const concept=resolvePersonalConcept(profileId,args.concept||args.topic);
  if(concept)expanded.push(...concept.searchTerms);
  return [...new Set(expanded)];
}

function matches(value, terms) {
  const haystack = normalized(typeof value === "string" ? value : JSON.stringify(value));
  return !terms.length || terms.some(term => haystack.includes(term));
}

function inheritedSemanticSignals(value) {
  const signals=[];
  if (/really nice|smelled very good|strong fit/i.test(value)) signals.push("POSITIVE_INITIAL_REACTION");
  if (/pure vanilla|vanilla-heavy|vanilla dominance|collapses? into vanilla/i.test(value)) signals.push("VANILLA_DOMINANCE_IN_DEVELOPMENT");
  if (/destroyed.{0,80}(?:initial )?appeal|lost.{0,80}appeal|less convinced/i.test(value)) signals.push("APPEAL_DECLINED_IN_DEVELOPMENT");
  if (/wife|spouse|partner/i.test(value)) signals.push("PARTNER_COMPATIBILITY_CONCERN");
  if (/overcompressed|too dense|suffocat/i.test(value)) signals.push("DENSITY_OR_BREATHABILITY_CONCERN");
  return signals.length ? signals : ["UNSTRUCTURED_INHERITED_CONTEXT"];
}

function bootstrapExcerpts(source, terms, limit, includeSourceText=false, requestedFragrance="") {
  if (!source?.raw_text || !terms.length) return [];
  const lines = source.raw_text.split(/\r?\n/), seen = new Set(), excerpts = [];
  for (let index = 0; index < lines.length && excerpts.length < limit; index++) {
    if (!matches(lines[index], terms)) continue;
    const start = Math.max(0, index - 5), end = Math.min(lines.length, index + 13), key = `${start}:${end}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const sourceSummaryText=(lines.slice(start, end).join("\n").trim()).slice(0, 720);
    const excerpt={
      id:`${source.id}:lines-${start + 1}-${end}`,
      type:"INHERITED_PROFILE_CONTEXT",
      semanticSignals:inheritedSemanticSignals(sourceSummaryText),
      sourceName:source.source_name,
      sourceVersion:source.source_version,
      lineStart:start + 1,
      lineEnd:end,
      occurredAt:source.imported_at,
      provenanceClass:MEMORY_PROVENANCE.INHERITED_SYNTHESIS_UNVERIFIED,
      quoteable:false,
      userAuthored:false,
      sourceSummaryTextRole:"LEGACY_SYNTHESIS_REFERENCE_ONLY",
      fragranceReferenceMatch:Boolean(requestedFragrance&&normalized(sourceSummaryText).includes(requestedFragrance)),
      provenance:{ type:source.source_type, directObservation:false, derived:false, exactSourceText:includeSourceText },
      memoryProvenance:memoryProvenance(MEMORY_PROVENANCE.INHERITED_SYNTHESIS_UNVERIFIED),
    };
    if(includeSourceText)excerpt.sourceSummaryText=sourceSummaryText;
    excerpts.push(excerpt);
  }
  return excerpts;
}

function evidencePresentation(profileId, args, result) {
  const direct = result.evidence.filter(item => item.provenance?.directObservation), sourceOnly = result.evidence.filter(item => !item.provenance?.directObservation);
  const concept = resolvePersonalConcept(profileId,args.concept||args.topic);
  const missingFragrance=result.fragranceResolution?.requested&&!result.fragranceResolution.evidenceCount;
  const stateOnly=result.fragranceResolution?.requested&&direct.length===0&&result.evidence.some(item=>item.type==="PERSONAL_STATE_SNAPSHOT")&&result.evidence.every(item=>!item.provenance?.directObservation);
  const compact=value=>{const single=text(typeof value==="string"?value:JSON.stringify(value)).replace(/\s+/g," ");return single.length>220?`${single.slice(0,217)}…`:single};
  const hypothesisHistory=result.evidence.filter(item=>item.type==="HYPOTHESIS"), newest=hypothesisHistory.at(-1), previous=hypothesisHistory.length>1?hypothesisHistory.at(-2):null;
  return {
    kind:args.longitudinal ? "EVIDENCE_TIMELINE" : args.concept ? "PERSONAL_CONCEPT" : hypothesisHistory.length>1 ? "HYPOTHESIS_CHANGE" : hypothesisHistory.length===1 ? "HYPOTHESIS" : result.evidence.length>1 ? "EVIDENCE_STACK" : "PROFILE_SNAPSHOT",
    title:args.concept ? "PERSONAL LANGUAGE EVIDENCE" : "PERSONAL EVIDENCE",
    retrievalNote:missingFragrance ? `This search found no personal memory tied to ${result.fragranceResolution.requested}; it does not establish that no such memory exists.` : stateOnly ? `I have a profile state for ${result.fragranceResolution.requested}, but no direct wear memory is recorded in this result.` : args.longitudinal ? `This requested timeline contains ${direct.length} direct user source${direct.length === 1 ? "" : "s"} and ${sourceOnly.length} derived or inherited source${sourceOnly.length === 1 ? "" : "s"}.` : null,
    previous:previous?compact(previous.statement):null,
    current:newest?compact(newest.statement):null,
    supports:newest?.supportingEvidenceIds?.length||0,
    challenges:newest?.contradictingEvidenceIds?.length||0,
    hypothesisRole:newest?"Challengeable Phase 1C working model. It is secondary to attributable direct evidence and does not require agreement.":null,
    meaning:concept?.meaning || null,
    notTheSameAs:concept?.notTheSameAs || [],
    examples:concept?.examples || [],
    relationship:concept?.relationship || null,
    evidenceCards:result.evidence.filter(item=>item.provenance?.directObservation).slice(0,8).map(item=>({fragrance:item.fragranceLabel||item.fragranceId||"General profile evidence",reaction:item.exactWording||item.reportedContent||item.summary||null,date:item.occurredAt||null,lifecycle:item.lifecycle||null,evidenceTypes:item.evidenceTypes,evidenceStrength:item.evidenceStrength,provenance:item.provenance?.type||"USER_OBSERVATION",source:item.sourceReference||null})),
    evidenceCount:result.evidence.length,
    directObservationCount:direct.length,
    inheritedPriorCount:sourceOnly.length,
    responseGuidance:presentationGuidance({prompt:[args.topic,args.concept,args.fragrance,args.longitudinal?"show evidence chronologically":""].filter(Boolean).join(" "),component:args.longitudinal?"EVIDENCE_TIMELINE":args.concept?"PERSONAL_CONCEPT":null,directEvidenceCount:direct.length,inheritedPriorCount:sourceOnly.length}),
  };
}

async function personalEvidence(db, profileId, args) {
  const limit = bounded(args.limit, args.longitudinal ? 20 : 8, 50), terms = searchTerms(profileId,args), includeExact = args.include_exact_quotes === true;
  const [bootstrap, hypotheses, observations, evidenceRows, phraseRows, meaningRows, catalogueRows, stateRows, classificationRows] = await Promise.all([
    readProfileBootstrap(db, profileId),
    readHypotheses(db, profileId, { history:Boolean(args.longitudinal) }),
    readObservationHistory(db, profileId, { limit:5000 }),
    tableExists(db,"evidence_events").then(ok => ok ? db.prepare("SELECT * FROM evidence_events WHERE profile_id=? AND kind<>'conversation_intake_receipt' ORDER BY occurred_at,id").bind(profileId).all() : {results:[]}),
    tableExists(db,"personal_perceptual_phrases").then(ok => ok ? db.prepare("SELECT * FROM personal_perceptual_phrases WHERE profile_id=? AND status='ACTIVE' ORDER BY created_at,id").bind(profileId).all() : {results:[]}),
    tableExists(db,"personal_perceptual_meanings").then(ok => ok ? db.prepare("SELECT * FROM personal_perceptual_meanings WHERE profile_id=? ORDER BY created_at,id").bind(profileId).all() : {results:[]}),
    db.prepare("SELECT id,canonical_brand,canonical_name,concentration,variant_name FROM catalogue_fragrances ORDER BY canonical_brand,canonical_name").all(),
    db.prepare("SELECT fragrance_id,payload_json,updated_at FROM fragrance_state WHERE profile_id=? ORDER BY updated_at,fragrance_id").bind(profileId).all(),
    tableExists(db,"personal_evidence_classifications").then(ok => ok ? db.prepare("SELECT evidence_id,evidence_type,is_primary,rationale FROM personal_evidence_classifications WHERE profile_id=? ORDER BY evidence_id,is_primary DESC,evidence_type").bind(profileId).all() : {results:[]}),
  ]);
  const classifications=new Map();
  for(const row of array(classificationRows.results)){const entry=classifications.get(row.evidence_id)||{types:[],primary:null,rationale:null};entry.types.push(row.evidence_type);if(row.is_primary)entry.primary=row.evidence_type;if(row.rationale)entry.rationale=row.rationale;classifications.set(row.evidence_id,entry)}
  const catalogue = new Map(array(catalogueRows.results).map(row => [row.id,row])), states = array(stateRows.results).map(row => ({...parse(row.payload_json,{}),fragranceId:row.fragrance_id,updatedAt:row.updated_at}));
  const requestedFragrance = normalized(args.fragrance), historicalIdentity=requestedFragrance?await resolveProfileHistoricalIdentity(db,profileId,args.fragrance):{status:"UNRESOLVED",canonicalId:null,candidates:[]};
  const genericFragranceMatches=requestedFragrance?[...new Set([...states.filter(item => matches([item.fragranceId,item.brand,item.name], [requestedFragrance])).map(item => item.fragranceId),...array(catalogueRows.results).filter(item=>matches([item.id,item.canonical_brand,item.canonical_name],[requestedFragrance])).map(item=>item.id)])]:[];
  const fragranceMatches=historicalIdentity.status==="EXACT_MATCH"?[historicalIdentity.canonicalId]:historicalIdentity.status==="AMBIGUOUS"?[]:genericFragranceMatches;
  const relevant = value => {const fragranceId=value?.fragrance_id||value?.fragranceId||value?.subjectId;if(requestedFragrance){if(fragranceId)return fragranceMatches.includes(fragranceId)||array(value?.context?.relatedFragranceIds).some(id=>fragranceMatches.includes(id));const unresolved=normalized(value?.context?.unresolvedFragranceName||value?.unresolvedFragranceName);if(unresolved)return unresolved.includes(requestedFragrance)||requestedFragrance.includes(unresolved);return matches(value,[requestedFragrance])}return matches(value,terms)};
  const items = [];
  for (const event of observations) {
    const context=object(event.context),butlerProposal=context.provenanceType==="OWNER-APPROVED BUTLER PROPOSAL"&&context.userConfirmed===true,ownerTransfer=context.provenanceType==="OWNER-APPROVED CHATGPT TRANSFER"&&context.userConfirmed===true,approvedNonDirect=butlerProposal||ownerTransfer;
    const observer=context.reportedObserverRelationship||context.observer||context.sourceRole||"user",lifecycle=context.lifecycleStage||null;
    const classification=classifications.get(event.id),evidenceTypes=normalizeEvidenceTypes(classification?.types),evidenceStrength=evidenceStrengthFor(evidenceTypes);
    const direct=!event.legacy&&context.directObservation!==false,memoryClass=context.sourceAuthority==="USER_CORRECTION"?MEMORY_PROVENANCE.USER_CORRECTION:includeExact?MEMORY_PROVENANCE.DIRECT_USER_QUOTE:MEMORY_PROVENANCE.DIRECT_USER_OBSERVATION;
    if(!relevant(event)||args.lifecycle&&normalized(lifecycle)!==normalized(args.lifecycle)||args.observer&&normalized(observer)!==normalized(args.observer))continue;
    items.push({id:event.id,type:"PERSONAL_OBSERVATION",evidenceTypes,evidenceRoles:evidenceTypes.map(type=>({type,strength:evidenceStrengthFor([type])})),primaryEvidenceType:classification?.primary||evidenceTypes[0],evidenceStrength,classificationRationale:classification?.rationale||null,fragranceId:event.fragrance_id||null,relatedFragranceIds:array(context.relatedFragranceIds),correctsEvidenceId:context.correctsEvidenceId||null,fragranceLabel:catalogue.has(event.fragrance_id)?`${catalogue.get(event.fragrance_id).canonical_brand} ${catalogue.get(event.fragrance_id).canonical_name}`:context.unresolvedFragranceName||null,exactWording:includeExact&&direct?event.raw_text:undefined,reportedContent:approvedNonDirect||!includeExact&&direct?event.raw_text:undefined,summary:approvedNonDirect?"Owner-approved, non-direct report":includeExact?undefined:"Matching attributable user statement",occurredAt:event.occurred_at,lifecycle,testModality:context.testModality||"UNKNOWN",excitementSignal:context.excitementSignal||"UNKNOWN",observationType:context.observationType||null,sourceReference:context.sourceReference||event.source_conversation_id||null,entityResolutionConfidence:context.entityResolutionConfidence||null,sourceAuthority:context.sourceAuthority||null,interpretations:array(event.interpretations).map(row=>({version:row.version,provenanceType:row.provenance_type,payload:row.payload,active:Boolean(row.active),memoryProvenance:provenanceForInterpretation(row.provenance_type,{rejected:row.payload?.state==="REJECTED"})})),memoryProvenance:direct?memoryProvenance(memoryClass,{verbatimAvailable:true,wordingExposed:includeExact,persisted:true}):butlerProposal?memoryProvenance(MEMORY_PROVENANCE.OWNER_APPROVED_BUTLER_PROPOSAL,{persisted:true}):ownerTransfer?memoryProvenance(MEMORY_PROVENANCE.OWNER_CONFIRMED_TRANSFERRED_REPORT,{persisted:true}):memoryProvenance(MEMORY_PROVENANCE.INHERITED_SYNTHESIS_UNVERIFIED),provenance:{type:context.provenanceType||event.provenance_type||"USER_OBSERVATION",directObservation:direct,directUserSource:direct,sourceActor:context.sourceRole||"user",observer,reportedBy:context.reportedBy||null,importBatchId:context.importBatchId||null,storage:event.legacy?"adviser_v2_evidence":"personal_observation_events"}});
  }
  for (const row of array(evidenceRows.results)) { const normalizedEvidence=normalizeEvidence(row), exclusionReason=evidenceExclusionReason(normalizedEvidence); if (!exclusionReason&&relevant(row)) items.push({id:row.id,type:"EVIDENCE_EVENT",fragranceId:row.fragrance_id||null,exactWording:includeExact?row.raw_text:undefined,summary:includeExact?undefined:row.kind,occurredAt:row.occurred_at,structured:parse(row.structured_json,{}),memoryProvenance:memoryProvenance(includeExact?MEMORY_PROVENANCE.DIRECT_USER_QUOTE:MEMORY_PROVENANCE.DIRECT_USER_OBSERVATION,{verbatimAvailable:true,wordingExposed:includeExact}),provenance:{type:normalizedEvidence.provenanceType,directObservation:true,sourceActor:normalizedEvidence.sourceActor,observer:normalizedEvidence.observer,storage:"evidence_events"}}); }
  for (const row of array(phraseRows.results)) if (relevant(row)) items.push({id:row.id,type:"PERCEPTUAL_PHRASE",fragranceId:row.fragrance_id||null,exactWording:includeExact?row.raw_phrase:undefined,summary:includeExact?undefined:"Matching personal phrase",occurredAt:row.created_at,stage:row.stage,memoryProvenance:memoryProvenance(includeExact?MEMORY_PROVENANCE.DIRECT_USER_QUOTE:MEMORY_PROVENANCE.DIRECT_USER_OBSERVATION,{verbatimAvailable:true,wordingExposed:includeExact}),provenance:{type:row.provenance_type,directObservation:Boolean(row.observation_id),sourceObservationId:row.observation_id||null,storage:"personal_perceptual_phrases"}});
  for (const row of array(meaningRows.results)) if (relevant(row)) items.push({id:row.id,type:"PERCEPTUAL_MEANING",statement:parse(row.meaning_json,{}),occurredAt:row.created_at,status:row.state,confidence:row.confidence,memoryProvenance:provenanceForInterpretation(row.provenance_type,{rejected:row.state==="REJECTED"}),provenance:{type:row.provenance_type,directObservation:false,sourceObservationId:row.source_observation_id||null,storage:"personal_perceptual_meanings"}});
  // Fragrance state is an owner-scoped profile snapshot, not a verbatim wear
  // record. Surface it for exact fragrance retrieval while keeping it clearly
  // inherited and non-quoteable so Butler cannot turn a summary into memory.
  for (const state of states) if (relevant(state)) {
    const summary=[state.verdict,state.scene,state.lifecycle,state.risk].filter(Boolean).join("\n");
    if (!summary) continue;
    const label=catalogue.has(state.fragranceId)?`${catalogue.get(state.fragranceId).canonical_brand} ${catalogue.get(state.fragranceId).canonical_name}`:state.name||state.fragranceId;
    items.push({
      id:`fragrance-state-${state.fragranceId}`,
      type:"PERSONAL_STATE_SNAPSHOT",
      fragranceId:state.fragranceId,
      fragranceLabel:label,
      summary,
      status:state.status||null,
      occurredAt:state.updatedAt||null,
      stateOnly:true,
      quoteable:false,
      userAuthored:false,
      memoryProvenance:memoryProvenance(MEMORY_PROVENANCE.HISTORICAL_PROFILE_SUMMARY),
      provenance:{type:"FRAGRANCE_STATE_SNAPSHOT",directObservation:false,derived:false,exactSourceText:false,storage:"fragrance_state"},
    });
  }
  for (const hypothesis of array(hypotheses)) if (relevant(hypothesis)) items.push({id:hypothesis.hypothesisId,type:"HYPOTHESIS",epistemicRole:"CHALLENGEABLE_WORKING_MODEL",requiresAgreement:false,statement:hypothesis.claim||hypothesis.statement||hypothesis,occurredAt:hypothesis.updatedAt||null,status:hypothesis.status||null,confidence:hypothesis.confidence||null,supportingEvidenceIds:array(hypothesis.supportingEvidenceIds||hypothesis.evidenceIds),contradictingEvidenceIds:array(hypothesis.contradictingEvidenceIds),memoryProvenance:memoryProvenance(MEMORY_PROVENANCE.WORKING_HYPOTHESIS),provenance:{type:"PHASE_1C_HYPOTHESIS",directObservation:false,derived:true,revisable:true}});
  for (const claim of array(bootstrap?.claims)) if (relevant(claim)) { const inheritedText=[claim.statement,claim.payload?.sourceExcerpt].filter(Boolean).join("\n"),item={id:claim.id,type:"BOOTSTRAP_CLAIM",claimType:claim.claim_type,subject:claim.subject,sentiment:claim.sentiment,semanticSignals:inheritedSemanticSignals(inheritedText),occurredAt:claim.created_at,status:claim.status,confidence:claim.confidence,provenanceClass:MEMORY_PROVENANCE.HISTORICAL_PROFILE_SUMMARY,quoteable:false,userAuthored:false,sourceSummaryTextRole:"LEGACY_SYNTHESIS_REFERENCE_ONLY",memoryProvenance:memoryProvenance(MEMORY_PROVENANCE.HISTORICAL_PROFILE_SUMMARY),provenance:{type:"BOOTSTRAP_DERIVATION",directObservation:false,derived:true,sourceId:claim.source_id}};if(args.include_inherited_source_text===true)item.sourceSummaryText=inheritedText;items.push(item); }
  if (!includeExact && !args.longitudinal && !args.include_inherited_source_text) for (const source of array(bootstrap?.sources)) if (terms.length && matches(source.raw_text,terms)) items.push({id:source.id,type:"BOOTSTRAP_SOURCE_MATCH",summary:"Matching inherited profile context",occurredAt:source.imported_at,memoryProvenance:memoryProvenance(MEMORY_PROVENANCE.INHERITED_SYNTHESIS_UNVERIFIED),provenance:{type:source.source_type,directObservation:false,derived:false,exactSourceText:false}});
  if (includeExact || args.longitudinal || args.include_inherited_source_text) for (const source of array(bootstrap?.sources)) items.push(...bootstrapExcerpts(source,terms,Math.min(args.longitudinal?5:2,limit),args.include_inherited_source_text===true,requestedFragrance));
  const requestedTypes=Array.isArray(args.evidence_types)?new Set(args.evidence_types.map(value=>String(value).toUpperCase())):null;
  const observerItems=args.observer?items.filter(item=>normalized(item.provenance?.observer)===normalized(args.observer)):items;
  const filteredItems=requestedTypes?observerItems.filter(item=>Array.isArray(item.evidenceTypes)&&item.evidenceTypes.some(type=>requestedTypes.has(type))):observerItems;
  filteredItems.sort((left,right)=>{if(!args.longitudinal){const authority=memoryRank(left)-memoryRank(right);if(authority)return authority}const date=String(left.occurredAt||"").localeCompare(String(right.occurredAt||""));return args.longitudinal?date:-date});
  const evidence = filteredItems.slice(0,limit), direct=evidence.filter(item=>item.provenance?.directObservation),directObservationCount=direct.length, directSentiments=new Set(direct.filter(item=>item.evidenceTypes?.includes("EXPERIENCE")).flatMap(item=>item.interpretations?.filter(row=>row.active).map(row=>row.payload?.sentiment)).filter(value=>value&&value!=="mixed"&&value!=="neutral_or_unclear")), contradictoryDirect=directSentiments.has("positive")&&directSentiments.has("negative")?direct.filter(item=>item.evidenceTypes?.includes("EXPERIENCE")):[],fragranceEvidenceCount=requestedFragrance?evidence.filter(item=>item.fragranceReferenceMatch||matches(item,[requestedFragrance])||fragranceMatches.includes(item.fragranceId)).length:0;
  const unresolvedDirect=evidence.some(item=>item.provenance?.directObservation&&!item.fragranceId&&normalized(item.fragranceLabel)===requestedFragrance);
  const identityEvidenceStatus=requestedFragrance?(unresolvedDirect?"HISTORICAL_EVIDENCE_CANONICAL_UNRESOLVED":fragranceMatches.length?"CANONICAL_MATCH":"NO_CANONICAL_MATCH"):"NOT_REQUESTED";
  const profileHasEvidence=observations.length>0||array(evidenceRows.results).length>0||array(phraseRows.results).length>0||Boolean(bootstrap?.sources?.length);
  const inheritedOnly=evidence.length>0&&evidence.every(item=>!item.provenance?.directObservation&&item.type!=="PERSONAL_STATE_SNAPSHOT");
  const coverageStatus=directObservationCount>0?(unresolvedDirect?"UNRESOLVED_IDENTITY_EVIDENCE":"DIRECT_EVIDENCE"):evidence.some(item=>item.type==="PERSONAL_STATE_SNAPSHOT")?"STATE_OR_INHERITED_ONLY":inheritedOnly?"INHERITED_ONLY":evidence.length?"INDIRECT_MATCH":profileHasEvidence?"NO_QUERY_MATCH":"NO_PERSONAL_EVIDENCE";
  const result = {
    kind:"PERSONAL_EVIDENCE",
    profileId,
    query:{topic:text(args.topic)||null,concept:text(args.concept)||null,fragrance:text(args.fragrance)||null},
    fragranceResolution:{requested:text(args.fragrance)||null,matchedIds:fragranceMatches,evidenceCount:fragranceEvidenceCount,identityEvidenceStatus,personalHistory:historicalIdentity},
    evidence,
    evidenceByType:args.group_by_type ? Object.fromEntries(PERSONAL_EVIDENCE_TYPES.map(type=>[type,evidence.filter(item=>item.evidenceTypes?.includes(type))]).filter(([,values])=>values.length)) : undefined,
    contradictions:args.include_contradictions === false ? [] : [...new Map([...contradictoryDirect,...evidence.filter(item=>item.contradictingEvidenceIds?.length || item.status === "CONTRADICTED" || item.status === "WEAKENING")].map(item=>[item.id,item])).values()],
    knownExceptions:evidence.filter(item=>/exception|counterexample/i.test(JSON.stringify(item))),
    coverage:{matched:evidence.length>0,status:coverageStatus,profileHasEvidence,directObservationCount,experienceCount:evidence.filter(item=>item.evidenceTypes?.includes("EXPERIENCE")).length,bootstrapSourceMatchCount:evidence.filter(item=>item.type==="INHERITED_PROFILE_CONTEXT").length,directUserEvidence:directObservationCount>0,bootstrapPriorEvidence:evidence.some(item=>item.provenance?.type==="MASTER_PROFILE_BOOTSTRAP"||item.provenance?.type==="BOOTSTRAP_DERIVATION"),absenceReason:evidence.length?null:coverageStatus},
    provenance:{profileScoped:true,conversationSummaryEvidence:false,bootstrapIsDirectObservation:false,noFabricatedEvidence:true},
    memoryPrecedence:MEMORY_PRECEDENCE,
  };
  result.presentation=evidencePresentation(profileId,args,result);
  return result;
}

function catalogueRow(row) {
  const payload = parse(row.payload_json, {});
  return { ...payload, id:row.id, brand:row.canonical_brand, name:row.canonical_name, concentration:row.concentration, variant:row.variant_name, verificationState:row.verification_state, trustTier:row.verification_state==='VERIFIED'?'VERIFIED':row.verification_state==='LOCAL_USABLE'?'LOCAL_USABLE':'REVIEW' };
}

async function profileUnderstanding(db, profileId, query) {
  const [living, hypotheses, bootstrap] = await Promise.all([
    readCurrentLivingProfile(db, profileId), readHypotheses(db, profileId), readProfileBootstrap(db, profileId),
  ]);
  const terms = text(query).toLowerCase().split(/[^a-z0-9]+/).filter(term => term.length > 3);
  const allClaims = array(living?.payload?.claims), claims = terms.length ? allClaims.filter(claim => terms.some(term => JSON.stringify(claim).toLowerCase().includes(term))).slice(0, 30) : allClaims.slice(0, 30);
  const inheritedCount=array(bootstrap?.claims).length, directCount=Number(living?.sourceCounts?.observations||0), distinctClaims=[...new Map([...claims,...array(bootstrap?.claims)].map(item=>[item.sourceClaimKey||item.claim_key||item.interpretation||item.statement||item.id,item])).values()];
  const guidance=presentationGuidance({prompt:query||"What do you know about me?",directEvidenceCount:directCount,inheritedPriorCount:inheritedCount}),specificMemory=guidance.intent==="MEMORY_RECALL";
  const selected=(specificMemory?[]:distinctClaims.slice(0,6)).map(claim=>({...claim,memoryProvenance:provenanceForProfileClaim(claim)}));
  const selectedHypotheses=specificMemory?[]:array(hypotheses).slice(0,6).map(item=>({...item,epistemicRole:"CHALLENGEABLE_WORKING_MODEL",requiresAgreement:false,memoryProvenance:memoryProvenance(MEMORY_PROVENANCE.WORKING_HYPOTHESIS)}));
  const facetTable=await db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='veyren_approved_facets'").first();
  const facetRows=facetTable?await db.prepare("SELECT payload_json FROM veyren_approved_facets WHERE profile_id=? ORDER BY updated_at DESC LIMIT 100").bind(profileId).all():{results:[]};
  const approvedFacets=specificMemory?[]:array(facetRows.results).map(row=>parse(row.payload_json,{})).filter(facet=>!terms.length||terms.some(term=>JSON.stringify(facet).toLowerCase().includes(term))).slice(0,6).map(facet=>({...facet,epistemicRole:"OWNER_APPROVED_DERIVED_FACET",directObservation:false,quoteable:false}));
  const result={ kind:"PROFILE_UNDERSTANDING", profileId, revision:living?.revision || null, claims:selected, approvedFacets, coverage:specificMemory?[]:array(living?.payload?.coverage).filter(item=>selected.some(claim=>claim.subject===item.axis)).slice(0,6), competingExplanations:specificMemory?[]:array(living?.payload?.competingExplanations).slice(0,4), hypotheses:selectedHypotheses, bootstrap:{ sourceIds:array(bootstrap?.sources).map(item=>item.id), claimCount:inheritedCount, directObservation:false, memoryProvenance:memoryProvenance(MEMORY_PROVENANCE.HISTORICAL_PROFILE_SUMMARY) }, provenance:{ derived:true, conversationSummaryEvidence:false }, memoryPrecedence:MEMORY_PRECEDENCE };
  result.presentation={kind:specificMemory?"MEMORY_RECALL_CONTEXT":"PROFILE_SNAPSHOT",title:specificMemory?null:"PROFILE MATERIAL",retrievalNote:specificMemory?null:`Retrieved ${selected.length} current derived claims and ${result.hypotheses.length} challengeable hypotheses. Use them as context, not conclusions.`,stillLearning:specificMemory?null:array(result.coverage).find(item=>["UNKNOWN","UNRESOLVED","UNDEREXPLORED"].includes(item.state))?.axis||null,evidenceCount:specificMemory?0:distinctClaims.length+result.hypotheses.length,directEvidenceCount:directCount,inheritedPriorCount:inheritedCount,responseGuidance:{...guidance,component:specificMemory?null:"PROFILE_SNAPSHOT"}};
  return result;
}

async function collection(db, profileId, args) {
  const limit = bounded(args.limit, 100, 100), offset = args.offset || 0, status = text(args.status);
  const where = status ? "profile_id=? AND lower(CASE WHEN json_valid(payload_json) THEN json_extract(payload_json,'$.status') END)=lower(?)" : "profile_id=?";
  const values = status ? [profileId,status] : [profileId];
  const rows = await db.prepare(`SELECT fragrance_id,payload_json,updated_at FROM fragrance_state WHERE ${where} ORDER BY updated_at DESC,fragrance_id LIMIT ? OFFSET ?`).bind(...values,limit+1,offset).all();
  const items = array(rows.results).slice(0,limit).map(row => ({ ...parse(row.payload_json, {}), id:row.fragrance_id, updatedAt:row.updated_at }));
  return { profileId, items, count:items.length, offset, hasMore:array(rows.results).length>limit, nextOffset:array(rows.results).length>limit?offset+items.length:null };
}

async function fragranceDetail(db, profileId, fragranceId) {
  const [fragrance, state, claims, observations, wears] = await Promise.all([
    db.prepare("SELECT * FROM catalogue_fragrances WHERE id=?").bind(fragranceId).first(),
    db.prepare("SELECT payload_json,updated_at FROM fragrance_state WHERE profile_id=? AND fragrance_id=?").bind(profileId, fragranceId).first(),
    db.prepare("SELECT field_name,value_json,verification_state,source_key,source_record_id FROM catalogue_claims WHERE fragrance_id=? AND active=1 ORDER BY confidence DESC LIMIT 100").bind(fragranceId).all(),
    readObservationHistory(db, profileId, { fragranceId, limit:50 }),
    db.prepare("SELECT id,worn_at,context_json,note,created_at FROM wear_events WHERE profile_id=? AND fragrance_id=? ORDER BY worn_at DESC LIMIT 50").bind(profileId, fragranceId).all(),
  ]);
  if (!fragrance) return { found:false, fragranceId };
  return { found:true, canonical:catalogueRow(fragrance), claims:array(claims.results).map(row=>({...row,value:parse(row.value_json,null)})), personal:{ profileId, state:state?parse(state.payload_json,{}):null, observations, wears:array(wears.results).map(row=>({...row,context:parse(row.context_json,{})})) } };
}

async function searchCatalogue(db, args) {
  const rawQuery = text(args.query), query = rawQuery.toLowerCase(), normalizedQuery = normalized(rawQuery), limit = bounded(args.limit, 20, 40), offset=args.offset||0, field=String(args.match_field||"IDENTITY").toUpperCase();
  if(!rawQuery) return {authority:"CANONICAL",query:rawQuery,matchField:field,results:[],offset,hasMore:false,nextOffset:null};
  const identity="(instr(lower(f.canonical_name),?)>0 OR instr(lower(f.canonical_brand),?)>0 OR instr(lower(f.canonical_brand||' '||f.canonical_name),?)>0)";
  const claimFields=field==="ANY"?["notes","accords","pyramid"]:field==="IDENTITY"?[]:[field.toLowerCase()];
  const claimMatch=claimFields.length?`EXISTS (SELECT 1 FROM catalogue_claims c WHERE c.fragrance_id=f.id AND c.active=1 AND c.field_name IN (${claimFields.map(()=>"?").join(",")}) AND instr(lower(c.value_json),?)>0)`:"";
  const match=field==="IDENTITY"?identity:field==="ANY"?`(${identity} OR ${claimMatch})`:claimMatch;
  const values=field==="IDENTITY"?[query,query,query]:field==="ANY"?[query,query,query,...claimFields,query]:[...claimFields,query];
  const fetchLimit=Math.min(161,limit*4+1);
  const rows=await db.prepare(`SELECT f.* FROM catalogue_fragrances f WHERE f.verification_state IN ('VERIFIED','LOCAL_USABLE') AND ${match} ORDER BY CASE WHEN lower(f.canonical_brand||' '||f.canonical_name)=? THEN 0 WHEN lower(f.canonical_name)=? THEN 1 ELSE 2 END,CASE WHEN f.verification_state='VERIFIED' THEN 0 ELSE 1 END,f.canonical_brand,f.canonical_name,f.id LIMIT ? OFFSET ?`).bind(...values,query,query,fetchLimit,offset).all();
  const raw=array(rows.results),matched=[];let consumed=0;
  for(const row of raw){consumed++;if(isNormalCatalogueProduct(row))matched.push(row);if(matched.length===limit)break}
  if (!matched.length && offset===0 && field==="IDENTITY" && normalizedQuery.length >= 4) {
    const broad = await db.prepare("SELECT * FROM catalogue_fragrances WHERE verification_state IN ('VERIFIED','LOCAL_USABLE') LIMIT 5000").all();
    const threshold = Math.max(1, Math.floor(normalizedQuery.replaceAll(" ", "").length * 0.25));
    matched.push(...array(broad.results).filter(row=>isNormalCatalogueProduct(row)).map(row => ({ row, distance: Math.min(editDistance(normalizedQuery, row.canonical_name), editDistance(normalizedQuery, `${row.canonical_brand} ${row.canonical_name}`)) })).filter(item => item.distance <= threshold).sort((a, b) => a.distance - b.distance || String(a.row.canonical_name).localeCompare(String(b.row.canonical_name))).slice(0, limit).map(item => item.row));
  }
  const ids=matched.map(row=>row.id),claims=ids.length&&claimFields.length?await db.prepare(`SELECT fragrance_id,field_name,value_json,source_key,verification_state,confidence FROM catalogue_claims WHERE active=1 AND fragrance_id IN (${ids.map(()=>"?").join(",")}) AND field_name IN (${claimFields.map(()=>"?").join(",")}) AND instr(lower(value_json),?)>0 ORDER BY confidence DESC LIMIT 160`).bind(...ids,...claimFields,query).all():{results:[]};
  const claimById=new Map();for(const claim of array(claims.results)){const list=claimById.get(claim.fragrance_id)||[];if(list.length<3)list.push({field:claim.field_name,sourceKey:claim.source_key,verificationState:claim.verification_state,confidence:claim.confidence,matchedValue:String(parse(claim.value_json,claim.value_json)).slice(0,160)});claimById.set(claim.fragrance_id,list)}
  const results=matched.map(row=>({id:row.id,brand:row.canonical_brand,name:row.canonical_name,concentration:row.concentration,variant:row.variant_name,releaseYear:row.release_year,trustTier:row.verification_state,identityMatch:field==="ANY"||field==="IDENTITY"?normalized(`${row.canonical_brand} ${row.canonical_name}`).includes(normalized(rawQuery)):false,matchedClaims:claimById.get(row.id)||[]}));
  const hasMore=consumed<raw.length||raw.length===fetchLimit;
  return {authority:"CANONICAL",query:rawQuery,matchField:field,ordering:"LITERAL_RELEVANCE_THEN_IDENTITY_NOT_PERSONAL_FIT",results,offset,hasMore,nextOffset:hasMore?offset+consumed:null};
}

async function analyzeCandidates(db, profileId, args, requestContext={}) {
  const [stateRows, catalogueRows, evidenceRows, observationRows, bootstrap, mediaRows] = await Promise.all([
    db.prepare("SELECT payload_json FROM fragrance_state WHERE profile_id=?").bind(profileId).all(),
    // Keep personally evidenced identities available to Butler even when an
    // imported historical row has not yet been promoted to the shared local
    // catalogue state. Broad recommendation retrieval remains bounded to
    // verified/local rows; this exception only preserves the demo user's own links.
    db.prepare("SELECT * FROM catalogue_fragrances WHERE verification_state IN ('VERIFIED','LOCAL_USABLE') OR id IN (SELECT DISTINCT fragrance_id FROM personal_observation_events WHERE profile_id=?) ORDER BY canonical_brand,canonical_name LIMIT 5000").bind(profileId).all(),
    db.prepare("SELECT * FROM evidence_events WHERE profile_id=? ORDER BY occurred_at DESC LIMIT 500").bind(profileId).all(),
    db.prepare("SELECT id,fragrance_id,raw_text,occurred_at,context_json,explicit_rating FROM personal_observation_events WHERE profile_id=? ORDER BY occurred_at DESC LIMIT 500").bind(profileId).all(),
    readProfileBootstrap(db, profileId),
    tableExists(db,"catalogue_media").then(ok => ok ? db.prepare("SELECT * FROM catalogue_media WHERE selected=1").all() : {results:[]}),
  ]);
  const stored = array(stateRows.results).map(row=>parse(row.payload_json,null)).filter(Boolean), canonical = array(catalogueRows.results).filter(row=>isNormalCatalogueProduct(row)).map(row=>({ ...catalogueRow(row), status:"Candidate", score:50, scene:parse(row.payload_json,{}).scene||"Not documented", family:parse(row.payload_json,{}).family||"Unclassified", notes:array(parse(row.payload_json,{}).notes), performance:parse(row.payload_json,{}).performance||"Unknown", lifecycle:parse(row.payload_json,{}).lifecycle||"Not documented", verdict:"No personal experience recorded for this profile." }));
  const fragrances = [...new Map([...canonical,...stored].map(item=>[item.id,item])).values()];
  const observationEvidence = array(observationRows.results).map(row=>{const context=parse(row.context_json,{});return{ id:row.id, fragranceId:resolveRecoveredExperienceFragranceId({...row,context},fragrances), rawText:row.raw_text, context, explicitRating:row.explicit_rating, provenanceType:"USER_REACTION", sourceActor:"user", observer:"user", timestamp:row.occurred_at }});
  const trustedContext={...object(args.context),...(requestContext.weather?{weather:requestContext.weather}:{}),requestMode:text(args.mode)||undefined};
  const result = runAdviserV2({ text:args.request, fragrances, events:[...array(evidenceRows.results),...observationEvidence], context:trustedContext, personalLearning:{ bootstrapClaims:array(bootstrap?.claims).map(claim=>({...claim,memoryProvenance:provenanceForProfileClaim(claim)})) } });
  const sections=array(result.response?.sections), explanation=result.explanation || null;
  const requestKey=normalized(args.request),historyAliases=await tableExists(db,"personal_fragrance_identity_aliases")?await db.prepare("SELECT alias_normalized,canonical_fragrance_id FROM personal_fragrance_identity_aliases WHERE profile_id=? ORDER BY length(alias_normalized) DESC,alias_normalized").bind(profileId).all():{results:[]},historyPositions=new Map();
  for(const row of array(historyAliases.results)){const position=row.alias_normalized.length>2?requestKey.indexOf(row.alias_normalized):-1;if(position<0)continue;historyPositions.set(row.canonical_fragrance_id,Math.min(position,historyPositions.get(row.canonical_fragrance_id)??Number.MAX_SAFE_INTEGER))}
  const historyCandidateIds=[...historyPositions].sort((left,right)=>left[1]-right[1]).map(([id])=>id),explicitCandidates=(historyCandidateIds.length?historyCandidateIds.map(id=>fragrances.find(item=>item.id===id)).filter(Boolean):fragrances.filter(item=>normalized(item.name).length>2&&requestKey.includes(normalized(item.name)))).slice(0,2),comparisonRows=explicitCandidates.map(item=>{const direct=observationEvidence.filter(event=>event.fragranceId===item.id),latest=direct.at(0);return{candidate:[item.brand,item.name].filter(Boolean).join(" "),tradeoff:latest?`Known direct experience: ${latest.rawText}`:[item.family&&item.family!=="Unclassified"?item.family:null,item.scene&&item.scene!=="Not documented"?item.scene:null,item.status&&item.status!=="Candidate"?item.status:null].filter(Boolean).join(" · ")||"Personal comparison evidence is still incomplete.",experienceStatus:direct.length?"DIRECTLY_TRIED":"UNKNOWN",evidenceIds:direct.map(event=>event.id)}});
  if(!comparisonRows.length)comparisonRows.push(...sections.slice(0,2).map(section=>({candidate:section.title||section.taskId,tradeoff:section.summary||section.answer||null})).filter(row=>row.candidate&&row.tradeoff));
  const candidates=sections.flatMap(section=>array(section.candidates)),judgment=recommendationJudgmentForRequest(args.request,{mode:text(args.mode)||result.understood?.recommendationMode,context:trustedContext,candidates,observations:observationEvidence.map(item=>({fragranceId:item.fragranceId,rawText:item.rawText,context:item.context,explicitRating:item.explicitRating,occurredAt:item.timestamp})),profileContextText:bootstrap?.rawContext||""});
  const discoveryAudit=await retrieveBroadDiscoveryCandidates(db,{request:args.request,bootstrapClaims:array(bootstrap?.claims),budgetEur:result.understood?.budgetEur});
  const richPresentation=buildRecommendationPresentation({sections,mediaRows:array(mediaRows.results),profileId});
  const candidateExclusions=summarizeCandidateExclusions(array(result.rankings).flatMap(group=>array(group.ranking?.ranked)));
  return { specialist:"DETERMINISTIC_ADVISER_V2", specialistRole:"CANDIDATE_ANALYSIS_INPUT", finalJudgment:false, understood:result.understood, sections, explanation, recommendationJudgment:judgment, recommendationEngineWasTool:true, discoveryAudit, candidateExclusions, presentation:{kind:"BUYING_COMPARISON",title:"CANDIDATE MATERIAL",retrievalNote:null,comparisonRows,responseGuidance:{...presentationGuidance({prompt:args.request,component:"BUYING_COMPARISON"}),recommendationJudgment:judgment.responsePolicy},...richPresentation} };
}

async function recentButlerContext(db, profileId, args) {
  const limit = bounded(args.limit, 3, 10), turnLimit = bounded(args.turn_limit, 12, 24);
  const rows = await db.prepare(`SELECT id FROM butler_conversation_threads WHERE profile_id=? ORDER BY updated_at DESC LIMIT ${limit}`).bind(profileId).all();
  const conversations = [];
  for (const row of array(rows.results)) {
    const conversation = await readButlerConversation(db, profileId, row.id, { turnLimit, receiptLimit: 10 });
    if (!conversation) continue;
    conversations.push({
      id: conversation.id,
      updatedAt: conversation.updatedAt,
      summary: conversation.summary,
      activeFocus: conversation.activeFocus,
      pendingClarification: conversation.pendingClarification,
      turns: array(conversation.turns).map(turn => ({ id:turn.id, role:turn.role, rawText:turn.rawText, createdAt:turn.createdAt })),
      recommendationReferences: conversation.recommendationReferences,
      summaryIsEvidence: false,
    });
  }
  return { profileId, conversations, count:conversations.length, conversationContextIsEvidence:false };
}

export async function executeButlerTool(db, profileId, call, context = {}) {
  const { name, arguments:args } = validateButlerToolCall(call);
  switch (name) {
    case "get_profile_understanding": return profileUnderstanding(db, profileId, args.query);
    case "get_collection": return collection(db, profileId, args);
    case "get_fragrance_detail": return fragranceDetail(db, profileId, args.fragrance_id);
    case "search_catalogue": return searchCatalogue(db, args);
    case "search_discovery": return { authority:"DISCOVERY_ONLY", ...(await searchHostedDiscovery({ db, query:args.query, limit:bounded(args.limit,20,40), diagnostics:false })) };
    case "get_recent_wears": { const limit=bounded(args.limit,20,100), where=args.fragrance_id?"profile_id=? AND fragrance_id=?":"profile_id=?", values=args.fragrance_id?[profileId,args.fragrance_id]:[profileId], rows=await db.prepare(`SELECT id,fragrance_id,worn_at,context_json,note,created_at FROM wear_events WHERE ${where} ORDER BY worn_at DESC LIMIT ${limit}`).bind(...values).all(); return { profileId, wears:array(rows.results).map(row=>({...row,context:parse(row.context_json,{})})) }; }
    case "get_observations": return { profileId, observations:await readObservationHistory(db,profileId,{fragranceId:args.fragrance_id,limit:bounded(args.limit,50,100)}) };
    case "get_personal_evidence": return personalEvidence(db,profileId,args);
    case "get_recommendation_history": return readRecommendationHistoryPage(db,profileId,{fragranceId:args.fragrance_id,limit:bounded(args.limit,30,100),offset:args.offset||0});
    case "get_open_decisions": { const state=await readPredictionDecisionState(db,profileId,{limit:bounded(args.limit,50,100)}); return { profileId, decisions:state.decisions, outcomes:state.decisionOutcomes, tasteClaimsCreated:false }; }
    case "get_weather_context": return { source:"SERVER_REQUEST_CONTEXT", available:Boolean(context.weather), weather:context.weather || null };
    case "get_recent_butler_context": return recentButlerContext(db, profileId, args);
    case "analyze_recommendation_candidates": return analyzeCandidates(db, profileId, args, context);
    default: throw new Error("Unsupported Butler tool");
  }
}
