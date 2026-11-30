import { createHash } from "node:crypto";
import { addObservationInterpretation, interpretObservation, recordObservationEvent, recomputeObservationCurrentView } from "./personal-observations.mjs";

export const RecommendationOutcomeAction = Object.freeze(["NOT_ACTED","WORN","TESTED","SAMPLED","BOUGHT","SKIPPED","REJECTED_PRE_TEST","FEEDBACK_RECEIVED","UNKNOWN"]);
export const PredictionMatch = Object.freeze(["MATCHED","PARTIALLY_MATCHED","MISMATCHED","UNKNOWN"]);
export const OutcomePatternState = Object.freeze(["ISOLATED_OUTCOME","REPEATED_PATTERN","SUSTAINED_PATTERN"]);
export const OutcomeConfidence = Object.freeze(["SUPPORTED","PLAUSIBLE","UNCERTAIN"]);

const now = () => new Date().toISOString();
const text = value => typeof value === "string" ? value : value == null ? "" : String(value);
const object = value => value && typeof value === "object" && !Array.isArray(value);
const array = value => Array.isArray(value) ? value : [];
const hash = value => createHash("sha256").update(value).digest("hex").slice(0,24);
const parse = (value,fallback) => { try { return value == null ? fallback : JSON.parse(value); } catch { return fallback; } };
const upper = value => text(value).trim().toUpperCase();
const cleanObject = value => object(value) ? value : {};
function stableValue(value){
  if(Array.isArray(value))return value.map(stableValue);
  if(object(value))return Object.fromEntries(Object.keys(value).sort().map(key=>[key,stableValue(value[key])]));
  return value;
}
function stableFingerprint(value){return hash(JSON.stringify(stableValue(value)));}

export function ensureRecommendationOutcomeSchema(db) {
  db.exec?.(`CREATE TABLE IF NOT EXISTS recommendation_instances (
    id TEXT NOT NULL, profile_id TEXT NOT NULL, event_id TEXT, request_id TEXT, task_id TEXT, fragrance_id TEXT NOT NULL,
    request_mode TEXT NOT NULL, rank INTEGER, confidence_class TEXT, exploratory INTEGER NOT NULL DEFAULT 0,
    raw_request TEXT, interpreted_request_json TEXT NOT NULL DEFAULT '{}', recommendation_json TEXT NOT NULL,
    factors_json TEXT NOT NULL DEFAULT '[]', evidence_ids_json TEXT NOT NULL DEFAULT '[]', semantic_mappings_json TEXT NOT NULL DEFAULT '[]',
    hard_no_state TEXT, redundancy_json TEXT NOT NULL DEFAULT '[]', price_value_json TEXT NOT NULL DEFAULT '{}', access_json TEXT NOT NULL DEFAULT '{}',
    source_evidence_json TEXT NOT NULL DEFAULT '{}', comparison_json TEXT NOT NULL DEFAULT '{}', created_at TEXT NOT NULL,
    PRIMARY KEY(profile_id,id)
  );
  CREATE INDEX IF NOT EXISTS idx_recommendation_instances_profile_fragrance ON recommendation_instances(profile_id,fragrance_id,created_at);
  CREATE TABLE IF NOT EXISTS recommendation_outcome_events (
    id TEXT NOT NULL, profile_id TEXT NOT NULL, recommendation_id TEXT NOT NULL, fragrance_id TEXT NOT NULL,
    action_type TEXT NOT NULL, raw_feedback TEXT, structured_json TEXT NOT NULL DEFAULT '{}', raw_provenance_type TEXT,
    interpretation_provenance_type TEXT, confidence TEXT NOT NULL, observation_event_id TEXT, occurred_at TEXT NOT NULL, created_at TEXT NOT NULL,
    PRIMARY KEY(profile_id,id), FOREIGN KEY(profile_id,recommendation_id) REFERENCES recommendation_instances(profile_id,id)
  );
  CREATE INDEX IF NOT EXISTS idx_recommendation_outcomes_profile_recommendation ON recommendation_outcome_events(profile_id,recommendation_id,occurred_at);
  CREATE INDEX IF NOT EXISTS idx_recommendation_outcomes_profile_fragrance ON recommendation_outcome_events(profile_id,fragrance_id,occurred_at);
  CREATE TABLE IF NOT EXISTS recommendation_outcome_evaluations (
    id TEXT NOT NULL, profile_id TEXT NOT NULL, recommendation_id TEXT NOT NULL, revision INTEGER NOT NULL,
    payload_json TEXT NOT NULL, created_at TEXT NOT NULL, PRIMARY KEY(profile_id,id), UNIQUE(profile_id,recommendation_id,revision)
  );
  CREATE TABLE IF NOT EXISTS recommendation_outcome_signals (
    id TEXT NOT NULL, profile_id TEXT NOT NULL, signal_key TEXT NOT NULL, revision INTEGER NOT NULL, state TEXT NOT NULL,
    payload_json TEXT NOT NULL, created_at TEXT NOT NULL, PRIMARY KEY(profile_id,id), UNIQUE(profile_id,signal_key,revision)
  );
  CREATE INDEX IF NOT EXISTS idx_recommendation_outcome_signals_profile ON recommendation_outcome_signals(profile_id,signal_key,revision);`);
}

function candidateSnapshot(candidate,section,result,options={}) {
  const meta=cleanObject(candidate.outcomeMetadata), trace=cleanObject(candidate.trace), personalized=cleanObject(trace.personalized), createdAt=options.createdAt||now();
  const taskId=text(meta.taskId||section.taskId), requestId=text(options.requestId||result.requestId||result.ledger?.conversationId||"")||null;
  const recommendationEventId=text(options.recommendationEventId||result.recommendationEventId||requestId||"")||`derived-${stableFingerprint({profileId:options.profileId||"",rawRequest:options.rawRequest??(result.inferenceTrace?.rawCurrentUserMessage||null),response:result.response})}`;
  const id=text(options.id)||`recommendation-${hash(JSON.stringify([options.profileId||"",recommendationEventId,taskId,candidate.fragranceId,meta.rank,stableFingerprint(candidate)]))}`;
  return {id,recommendationEventId,requestId,taskId,fragranceId:text(candidate.fragranceId),requestMode:upper(meta.mode||"NEW"),rank:Number(meta.rank)||null,confidenceClass:upper(meta.confidenceClass||candidate.recommendationClass||"UNKNOWN"),exploratory:Boolean(meta.exploratory),rawRequest:options.rawRequest??result.inferenceTrace?.rawCurrentUserMessage??null,interpretedRequest:cleanObject(options.interpretedRequest||result.understood),recommendation:candidate,factors:array(candidate.why?.factors),evidenceIds:array(candidate.why?.evidenceIds),semanticMappings:array(personalized.semanticMappings||candidate.why?.factors?.filter?.(item=>item?.type==="PERSONAL_SEMANTIC")||[]),hardNoState:personalized.hardNoState||null,redundancy:array(meta.redundancy),priceValue:{priceEur:meta.priceEur??null,factors:array(candidate.why?.factors).filter(item=>item?.type==="PRICE_VALUE")},access:{sampleability:meta.accessibility||"UNKNOWN"},sourceEvidence:{candidateFacts:candidate.evidence||{},risk:candidate.risk||[],unknowns:candidate.unknowns||[],traceSource:trace.discovery||null},comparison:cleanObject(options.comparison),createdAt};
}

export function recommendationInstancesFromResult(result,{profileId,requestId,recommendationEventId,rawRequest,createdAt}={}) {
  const comparisons=array(result?.comparisons), rows=[];
  const sections=array(result?.response?.sections), fallbackEventId=recommendationEventId||result?.recommendationEventId||requestId||`derived-${stableFingerprint({profileId,rawRequest:rawRequest??(result?.inferenceTrace?.rawCurrentUserMessage||null),response:sections.map(section=>({taskId:section.taskId,candidates:array(section.candidates).map(candidate=>({fragranceId:candidate.fragranceId,rank:candidate.outcomeMetadata?.rank,decision:candidate.decision}))}))})}`;
  for(const section of sections) for(const candidate of array(section.candidates)) {
    if(upper(candidate?.decision)==="RESEARCH_LEAD")continue;
    const comparison=comparisons.find(item=>item?.candidateA?.fragranceId===candidate.fragranceId||item?.candidateB?.fragranceId===candidate.fragranceId)||{};
    rows.push(candidateSnapshot(candidate,section,result,{profileId,requestId,recommendationEventId:fallbackEventId,rawRequest,createdAt,comparison}));
  }
  return rows;
}

function validateProfile(profileId,input) {
  if(!text(profileId))throw new Error("profileId is required");
  if(input?.profileId&&text(input.profileId)!==text(profileId))throw new Error("Recommendation outcome profile mismatch");
}

export async function recordRecommendationInstance(db,profileId,input) {
  ensureRecommendationOutcomeSchema(db);validateProfile(profileId,input);
  if(!object(input)||!text(input.id)||!text(input.fragranceId))throw new Error("Recommendation instance id and fragranceId are required");
  const mode=upper(input.requestMode||"NEW");if(!["WEAR","TEST","BUY","NEW"].includes(mode))throw new Error("Invalid recommendation request mode");
  const createdAt=input.createdAt||now();
  await db.prepare(`INSERT INTO recommendation_instances(id,profile_id,event_id,request_id,task_id,fragrance_id,request_mode,rank,confidence_class,exploratory,raw_request,interpreted_request_json,recommendation_json,factors_json,evidence_ids_json,semantic_mappings_json,hard_no_state,redundancy_json,price_value_json,access_json,source_evidence_json,comparison_json,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(profile_id,id) DO NOTHING`).bind(input.id,profileId,input.recommendationEventId||null,input.requestId||null,input.taskId||null,input.fragranceId,mode,input.rank??null,input.confidenceClass||"UNKNOWN",input.exploratory?1:0,input.rawRequest??null,JSON.stringify(cleanObject(input.interpretedRequest)),JSON.stringify(cleanObject(input.recommendation)),JSON.stringify(array(input.factors)),JSON.stringify(array(input.evidenceIds)),JSON.stringify(array(input.semanticMappings)),input.hardNoState||null,JSON.stringify(array(input.redundancy)),JSON.stringify(cleanObject(input.priceValue)),JSON.stringify(cleanObject(input.access)),JSON.stringify(cleanObject(input.sourceEvidence)),JSON.stringify(cleanObject(input.comparison)),createdAt).run();
  return readRecommendationInstance(db,profileId,input.id);
}

export async function recordRecommendationResult(db,profileId,result,options={}) {
  const instances=recommendationInstancesFromResult(result,{...options,profileId});
  const stored=[];for(const instance of instances)stored.push(await recordRecommendationInstance(db,profileId,instance));return stored;
}

function tri(raw,yes,no) { const lower=raw.toLowerCase();if(yes.test(lower))return true;if(no.test(lower))return false;return null; }
function stated(raw,pattern) { return pattern.test(raw.toLowerCase()); }
function confidence(value){const v=upper(value);return ["HIGH","MEDIUM","LOW"].includes(v)?v:"MEDIUM"}

export function interpretRecommendationOutcome(rawFeedback="",{actionType="FEEDBACK_RECEIVED",context={}}={}) {
  const raw=text(rawFeedback),lower=raw.toLowerCase(),observation=raw.trim()?interpretObservation(raw):null,observerMention=/\b(?:wife|husband|partner|friend|colleague|coworker)\b/.test(lower),personalClause=observerMention&&/\bbut i\b/.test(lower)?`i${lower.split(/\bbut i\b/).at(-1)}`:lower;
  let predictionMatch="UNKNOWN";
  if(/\b(?:nailed|exactly right|spot on|you were right)\b/.test(lower))predictionMatch="MATCHED";
  else if(/\b(?:not what i (?:expected|meant)|way .+ than i expected|you were wrong|total miss|nothing like)\b/.test(lower))predictionMatch="MISMATCHED";
  else if(/\b(?:partly right|mixed|opening.+but|good.+but|great.+but|liked?.+but)\b/.test(lower))predictionMatch="PARTIALLY_MATCHED";
  const positive=/\b(?:love|loved|like|liked|great|amazing|beautiful|nailed|excellent)\b/.test(personalClause),negative=/\b(?:hate|hated|dislike|disliked|boring|awful|bad|cloying|didn'?t care for|did not care for)\b/.test(personalClause);
  const sentiment=positive&&negative?"mixed":positive?"positive":negative?"negative":"neutral_or_unclear";
  const stageResults=array(observation?.stages).map(stage=>({stage:stage.stage,sentiment:stage.sentiment,descriptors:stage.descriptors,rawText:stage.rawText}));
  const valueNegative=/\b(?:not worth|wouldn'?t pay|would not pay|too expensive|overpriced|not [€$£]?\d+ good)\b/.test(lower);
  const price=raw.match(/[€$£]\s?\d+(?:[.,]\d+)?|\d+(?:[.,]\d+)?\s?(?:euros?|eur|dollars?|usd|pounds?|gbp)/i)?.[0]||null;
  return {version:"phase2f-d-deterministic-1",predictionMatch,sentiment,wouldWearAgain:tri(raw,/\b(?:would|will|want to) wear (?:it )?again\b/,/\b(?:wouldn'?t|would not|won't) wear (?:it )?again\b/),wouldTestAgain:tri(raw,/\b(?:would|will|want to) (?:test|sample) (?:it )?again\b/,/\b(?:wouldn'?t|would not|won't) (?:test|sample) (?:it )?again\b/),wouldBuy:tri(raw,/\b(?:would|will|want to) buy\b/,/\b(?:wouldn'?t|would not|won't|never) buy\b/),contextFit:tri(raw,/\b(?:worked|fit|perfect|appropriate) (?:for|at|in)\b/,/\b(?:didn'?t|did not) (?:work|fit)|wrong for\b/),sensoryFit:sentiment==="positive"?true:sentiment==="negative"?false:null,stageResults,observerOutcome:observerMention?{observer:lower.match(/\b(wife|husband|partner|friend|colleague|coworker)\b/)?.[1],sentiment:/\b(?:loved|liked)\b/.test(lower.split(/\bbut i\b/)[0])?"positive":/\b(?:hated|disliked|didn'?t care)\b/.test(lower.split(/\bbut i\b/)[0])?"negative":"unclear",rawText:raw}:null,valueOutcome:{acceptable:valueNegative?false:null,statedPrice:price,rawText:valueNegative?raw:null},noveltyOutcome:stated(raw,/\b(?:surpris|unexpected|new for me|different)\b/)?"SURPRISING":null,redundancyOutcome:stated(raw,/\b(?:redundant|same as|already have|too similar)\b/)?"TOO_SIMILAR":null,accessOutcome:stated(raw,/\b(?:couldn'?t find|hard to sample|unavailable|sold out)\b/)?"ACCESS_PROBLEM":null,requestInterpretationIssue:stated(raw,/\b(?:not what i meant|misunderstood (?:me|the request)|wrong context)\b/),actionType:upper(actionType),context:cleanObject(context),ambiguity:observation?.ambiguity||"NO_FEEDBACK"};
}

function nonUserProvenance(input){return [input.role,input.sourceActor,input.observer].filter(Boolean).some(value=>upper(value)!=="USER")}
function actualExperience(action,input){return ["WORN","TESTED","SAMPLED"].includes(action)||input.actualExperience===true}

export async function recordRecommendationOutcome(db,profileId,input) {
  ensureRecommendationOutcomeSchema(db);validateProfile(profileId,input);
  if(!object(input)||!text(input.recommendationId))throw new Error("recommendationId is required");
  if(nonUserProvenance(input))throw new Error("Recommendation feedback must be user-originated");
  const instance=await readRecommendationInstance(db,profileId,input.recommendationId);if(!instance)throw new Error("Unknown recommendation instance for profile");
  const action=upper(input.actionType||"UNKNOWN");if(!RecommendationOutcomeAction.includes(action))throw new Error("Invalid recommendation outcome action");
  const raw=input.rawFeedback==null?null:text(input.rawFeedback);if(raw!==null&&!raw.trim())throw new Error("rawFeedback cannot be blank");
  const occurredAt=input.occurredAt||now(),id=text(input.id)||`recommendation-outcome-${hash(JSON.stringify([profileId,input.recommendationId,action,raw,occurredAt]))}`;
  const structured=cleanObject(input.structuredInterpretation||interpretRecommendationOutcome(raw||"",{actionType:action,context:input.context}));
  const interpretationProvenance=upper(input.interpretationProvenanceType||"SYSTEM_INTERPRETATION");if(!["SYSTEM_INTERPRETATION","USER_CONFIRMED_INTERPRETATION"].includes(interpretationProvenance))throw new Error("Invalid outcome interpretation provenance");
  let observationEventId=null;
  const observerOnly=raw&&/\b(?:wife|husband|partner|friend|colleague|coworker)\b/i.test(raw)&&!/\b(?:i|me|my)\b/i.test(raw);
  if(raw&&actualExperience(action,input)&&!observerOnly){
    const requestedKind=input.fragranceKind||instance.recommendation?.sourceKind||(instance.sourceEvidence?.traceSource?.source==="discovery"?"discovery":"canonical"),fragranceKind=requestedKind==="discovery"?"discovery":"canonical",mixedObserver=/\b(?:wife|husband|partner|friend|colleague|coworker)\b/i.test(raw)&&/\bbut\s+i\b/i.test(raw),personalRaw=mixedObserver?(raw.match(/\bbut\s+(i\b.*)$/i)?.[1]||raw):raw;
    const observation=await recordObservationEvent(db,profileId,{id:`recommendation-observation-${id}`,rawText:raw,sourceActor:"user",observer:"user",fragranceKind,fragranceId:instance.fragrance_id,occurredAt,sourceConversationId:`recommendation:${instance.id}`,context:cleanObject(input.context)},{interpret:!mixedObserver});
    if(mixedObserver){const personalInterpretation=interpretObservation(personalRaw);if(structured.sentiment&&structured.sentiment!=="neutral_or_unclear"){personalInterpretation.sentiment=structured.sentiment;personalInterpretation.stages=personalInterpretation.stages.map(stage=>({...stage,sentiment:structured.sentiment}))}await addObservationInterpretation(db,profileId,observation.id,personalInterpretation,{version:"phase2f-d-user-clause-1",provenanceType:"SYSTEM_INTERPRETATION",confidence:"MEDIUM"});}
    observationEventId=observation.id;await recomputeObservationCurrentView(db,profileId,{fragranceId:instance.fragrance_id,fragranceKind});
  }
  await db.prepare(`INSERT INTO recommendation_outcome_events(id,profile_id,recommendation_id,fragrance_id,action_type,raw_feedback,structured_json,raw_provenance_type,interpretation_provenance_type,confidence,observation_event_id,occurred_at,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(profile_id,id) DO NOTHING`).bind(id,profileId,instance.id,instance.fragrance_id,action,raw,JSON.stringify(structured),raw?"DIRECT_USER_FEEDBACK":null,interpretationProvenance,confidence(input.confidence),observationEventId,occurredAt,now()).run();
  await recomputeRecommendationEvaluation(db,profileId,instance.id);await recomputeOutcomeSignals(db,profileId);
  return readRecommendationOutcome(db,profileId,id);
}

function causes(instance,outcomes){const result=[];const add=(category,confidenceValue,evidenceIds,reason)=>result.push({category,confidence:confidenceValue,evidenceIds:[...new Set(evidenceIds)],reason});const misses=outcomes.filter(x=>x.structured.predictionMatch==="MISMATCHED"),allIds=outcomes.map(x=>x.id);
  if(outcomes.some(x=>x.structured.requestInterpretationIssue))add("REQUEST_INTERPRETATION_ERROR","SUPPORTED",outcomes.filter(x=>x.structured.requestInterpretationIssue).map(x=>x.id),"The user explicitly identified a request/context misunderstanding.");
  if(misses.length&&array(instance.semanticMappings).length)add("PERSONAL_SEMANTIC_MISMATCH",misses.length>=2?"PLAUSIBLE":"UNCERTAIN",misses.map(x=>x.id),"Observed feedback conflicts with a semantic mapping used by the recommendation.");
  if(outcomes.some(x=>array(x.structured.stageResults).some(s=>s.sentiment==="positive")&&array(x.structured.stageResults).some(s=>s.sentiment==="negative")))add("LIFECYCLE_STAGE_MISMATCH","PLAUSIBLE",allIds,"Different stages produced opposing reactions.");
  if(outcomes.some(x=>x.structured.valueOutcome?.acceptable===false))add("PRICE_VALUE_MISMATCH","SUPPORTED",outcomes.filter(x=>x.structured.valueOutcome?.acceptable===false).map(x=>x.id),"The user separated scent fit from unacceptable value.");
  if(outcomes.some(x=>x.structured.contextFit===false))add("CONTEXT_MISMATCH","PLAUSIBLE",outcomes.filter(x=>x.structured.contextFit===false).map(x=>x.id),"The observed context did not fit.");
  if(instance.hard_no_state==="SUPPORTED"&&misses.length)add("HARD_NO_WARNING_UNDERESTIMATED","PLAUSIBLE",misses.map(x=>x.id),"A recorded hard-no warning was present when the recommendation missed.");
  if(outcomes.some(x=>x.structured.redundancyOutcome==="TOO_SIMILAR"))add("REDUNDANCY_MISMATCH","SUPPORTED",allIds,"The user explicitly reported excessive similarity.");
  if(outcomes.some(x=>x.structured.accessOutcome==="ACCESS_PROBLEM"))add("SAMPLEABILITY_ACCESS_MISMATCH","SUPPORTED",allIds,"The user reported an access or sampleability problem.");
  return result;
}

function evaluate(instance,outcomes){const withFeedback=outcomes.filter(x=>x.raw_feedback||x.structured.predictionMatch!=="UNKNOWN"),matches=withFeedback.filter(x=>x.structured.predictionMatch==="MATCHED").length,partials=withFeedback.filter(x=>x.structured.predictionMatch==="PARTIALLY_MATCHED").length,misses=withFeedback.filter(x=>x.structured.predictionMatch==="MISMATCHED").length;let predictionMatch="UNKNOWN";if(misses&&matches+partials)predictionMatch="PARTIALLY_MATCHED";else if(misses)predictionMatch="MISMATCHED";else if(partials)predictionMatch="PARTIALLY_MATCHED";else if(matches)predictionMatch="MATCHED";
  const latest=outcomes.at(-1)?.structured||{},mode=instance.request_mode;let intentResult="UNRESOLVED";
  if(mode==="TEST")intentResult=withFeedback.length?(latest.sentiment==="negative"?"LEARNING_VALUE":"USEFUL_TEST"):"UNRESOLVED";
  else if(mode==="BUY")intentResult=latest.wouldBuy===true&&latest.valueOutcome?.acceptable!==false&&latest.sentiment!=="negative"?"BUY_FIT":latest.wouldBuy===false||latest.valueOutcome?.acceptable===false?"BUY_MISS":"UNRESOLVED";
  else if(mode==="WEAR")intentResult=latest.contextFit===true||latest.wouldWearAgain===true?"WEAR_FIT":latest.contextFit===false||latest.wouldWearAgain===false?"WEAR_MISS":"UNRESOLVED";
  const exploratorySurprise=Boolean(instance.exploratory&&withFeedback.some(x=>x.structured.sentiment==="positive"&&["MATCHED","UNKNOWN"].includes(x.structured.predictionMatch)));
  return {recommendationId:instance.id,fragranceId:instance.fragrance_id,requestMode:mode,confidenceClass:instance.confidence_class,exploratory:Boolean(instance.exploratory),predictionMatch,intentResult,dimensions:{sentiments:withFeedback.map(x=>({outcomeId:x.id,value:x.structured.sentiment})),wouldWearAgain:latest.wouldWearAgain??null,wouldTestAgain:latest.wouldTestAgain??null,wouldBuy:latest.wouldBuy??null,contextFit:latest.contextFit??null,sensoryFit:latest.sensoryFit??null,stageResults:withFeedback.flatMap(x=>array(x.structured.stageResults).map(stage=>({...stage,outcomeId:x.id}))),observerOutcomes:withFeedback.filter(x=>x.structured.observerOutcome).map(x=>({...x.structured.observerOutcome,outcomeId:x.id})),valueOutcomes:withFeedback.filter(x=>x.structured.valueOutcome?.acceptable!==null).map(x=>({...x.structured.valueOutcome,outcomeId:x.id})),noveltyOutcomes:withFeedback.filter(x=>x.structured.noveltyOutcome).map(x=>({outcomeId:x.id,value:x.structured.noveltyOutcome})),accessOutcomes:withFeedback.filter(x=>x.structured.accessOutcome).map(x=>({outcomeId:x.id,value:x.structured.accessOutcome}))},errorCauses:causes(instance,outcomes),exploratorySurprise,outcomeIds:outcomes.map(x=>x.id),observationEventIds:outcomes.map(x=>x.observation_event_id).filter(Boolean)};
}

export async function recomputeRecommendationEvaluation(db,profileId,recommendationId){const instance=await readRecommendationInstance(db,profileId,recommendationId);if(!instance)return null;const rows=await db.prepare("SELECT * FROM recommendation_outcome_events WHERE profile_id=? AND recommendation_id=? ORDER BY occurred_at,id").bind(profileId,recommendationId).all(),outcomes=rows.results.map(mapOutcome),payload=evaluate(instance,outcomes),latest=await db.prepare("SELECT * FROM recommendation_outcome_evaluations WHERE profile_id=? AND recommendation_id=? ORDER BY revision DESC LIMIT 1").bind(profileId,recommendationId).first(),previous=parse(latest?.payload_json,null);if(previous&&JSON.stringify(previous)===JSON.stringify(payload))return{...latest,payload};const revision=Number(latest?.revision||0)+1,id=`recommendation-evaluation-${hash(JSON.stringify([profileId,recommendationId,revision,payload]))}`;await db.prepare("INSERT INTO recommendation_outcome_evaluations(id,profile_id,recommendation_id,revision,payload_json,created_at) VALUES(?,?,?,?,?,?)").bind(id,profileId,recommendationId,revision,JSON.stringify(payload),now()).run();return{id,profile_id:profileId,recommendation_id:recommendationId,revision,payload};}

function signalRows(evaluations){const groups=new Map();for(const evaluation of evaluations){for(const cause of array(evaluation.payload.errorCauses)){const key=`error:${cause.category}`;if(!groups.has(key))groups.set(key,{kind:"POSSIBLE_ERROR",category:cause.category,supportingOutcomeIds:[],contradictingOutcomeIds:[]});groups.get(key).supportingOutcomeIds.push(...cause.evidenceIds)}if(evaluation.payload.exploratorySurprise){const key="success:EXPLORATORY_SURPRISE";if(!groups.has(key))groups.set(key,{kind:"SURPRISE_POSITIVE",category:"EXPLORATORY_SURPRISE",supportingOutcomeIds:[],contradictingOutcomeIds:[]});groups.get(key).supportingOutcomeIds.push(...evaluation.payload.outcomeIds)}}const matchedIds=evaluations.filter(item=>item.payload.predictionMatch==="MATCHED").flatMap(item=>item.payload.outcomeIds);for(const group of groups.values())if(group.kind==="POSSIBLE_ERROR")group.contradictingOutcomeIds.push(...matchedIds);return groups;}
export async function recomputeOutcomeSignals(db,profileId){ensureRecommendationOutcomeSchema(db);const rows=await db.prepare("SELECT * FROM recommendation_outcome_evaluations WHERE profile_id=? ORDER BY created_at,id").bind(profileId).all(),latestByRecommendation=new Map();for(const row of rows.results){const previous=latestByRecommendation.get(row.recommendation_id);if(!previous||Number(row.revision)>Number(previous.revision))latestByRecommendation.set(row.recommendation_id,row)}const evaluations=[...latestByRecommendation.values()].map(row=>({...row,payload:parse(row.payload_json,{})})),groups=signalRows(evaluations),stored=[];for(const [signalKey,group] of groups){group.supportingOutcomeIds=[...new Set(group.supportingOutcomeIds)];group.contradictingOutcomeIds=[...new Set(group.contradictingOutcomeIds)];const effective=Math.max(0,group.supportingOutcomeIds.length-group.contradictingOutcomeIds.length),state=effective>=3?"SUSTAINED_PATTERN":effective>=2?"REPEATED_PATTERN":"ISOLATED_OUTCOME",payload={...group,signalKey,state,confidence:state==="SUSTAINED_PATTERN"?"PLAUSIBLE":"UNCERTAIN",revisable:true,hypothesisStatus:"CANDIDATE",phase1cPromotion:"DEFERRED_UNTIL_ADMISSIBLE_PERSONAL_EVIDENCE_LINK_EXISTS",promotedToTasteModel:false};const latest=await db.prepare("SELECT * FROM recommendation_outcome_signals WHERE profile_id=? AND signal_key=? ORDER BY revision DESC LIMIT 1").bind(profileId,signalKey).first(),previous=parse(latest?.payload_json,null);if(previous&&JSON.stringify(previous)===JSON.stringify(payload)){stored.push({...latest,payload});continue}const revision=Number(latest?.revision||0)+1,id=`outcome-signal-${hash(JSON.stringify([profileId,signalKey,revision,payload]))}`;await db.prepare("INSERT INTO recommendation_outcome_signals(id,profile_id,signal_key,revision,state,payload_json,created_at) VALUES(?,?,?,?,?,?,?)").bind(id,profileId,signalKey,revision,state,JSON.stringify(payload),now()).run();stored.push({id,profile_id:profileId,signal_key:signalKey,revision,state,payload})}return stored;}

function mapInstance(row){return row?{...row,exploratory:Boolean(row.exploratory),interpretedRequest:parse(row.interpreted_request_json,{}),recommendation:parse(row.recommendation_json,{}),factors:parse(row.factors_json,[]),evidenceIds:parse(row.evidence_ids_json,[]),semanticMappings:parse(row.semantic_mappings_json,[]),redundancy:parse(row.redundancy_json,[]),priceValue:parse(row.price_value_json,{}),access:parse(row.access_json,{}),sourceEvidence:parse(row.source_evidence_json,{}),comparison:parse(row.comparison_json,{})}:null}
function mapOutcome(row){return row?{...row,structured:parse(row.structured_json,{})}:null}
export async function readRecommendationInstance(db,profileId,id){ensureRecommendationOutcomeSchema(db);return mapInstance(await db.prepare("SELECT * FROM recommendation_instances WHERE profile_id=? AND id=?").bind(profileId,id).first())}
export async function readRecommendationOutcome(db,profileId,id){ensureRecommendationOutcomeSchema(db);return mapOutcome(await db.prepare("SELECT * FROM recommendation_outcome_events WHERE profile_id=? AND id=?").bind(profileId,id).first())}

export async function readRecommendationOutcomeHistory(db,profileId,{recommendationId,fragranceId}={}){ensureRecommendationOutcomeSchema(db);const clauses=["profile_id=?"],args=[profileId];if(recommendationId){clauses.push("id=?");args.push(recommendationId)}if(fragranceId){clauses.push("fragrance_id=?");args.push(fragranceId)}const rows=await db.prepare(`SELECT * FROM recommendation_instances WHERE ${clauses.join(" AND ")} ORDER BY created_at,id`).bind(...args).all(),instances=[];for(const row of rows.results){const [outcomes,evaluations]=await Promise.all([db.prepare("SELECT * FROM recommendation_outcome_events WHERE profile_id=? AND recommendation_id=? ORDER BY occurred_at,id").bind(profileId,row.id).all(),db.prepare("SELECT * FROM recommendation_outcome_evaluations WHERE profile_id=? AND recommendation_id=? ORDER BY revision,id").bind(profileId,row.id).all()]);instances.push({...mapInstance(row),outcomes:outcomes.results.map(mapOutcome),evaluations:evaluations.results.map(item=>({...item,payload:parse(item.payload_json,{})})),latestEvaluation:evaluations.results.length?{...evaluations.results.at(-1),payload:parse(evaluations.results.at(-1).payload_json,{})}:null})}const signalRowsResult=await db.prepare("SELECT * FROM recommendation_outcome_signals WHERE profile_id=? ORDER BY signal_key,revision").bind(profileId).all(),signals=signalRowsResult.results.map(row=>({...row,payload:parse(row.payload_json,{})})),latestSignals=[...new Map(signals.map(item=>[item.signal_key,item])).values()];const evaluations=instances.map(item=>item.latestEvaluation?.payload).filter(Boolean);return{profileId,instances,signals,latestSignals,summary:{recommendations:instances.length,confirmedOutcomes:instances.reduce((n,item)=>n+item.outcomes.filter(x=>x.raw_feedback||x.action_type!=="UNKNOWN").length,0),highConfidenceWithOutcomes:evaluations.filter(x=>x.confidenceClass==="HIGH_CONFIDENCE"&&x.outcomeIds.length).length,matches:evaluations.filter(x=>x.predictionMatch==="MATCHED").length,partialMatches:evaluations.filter(x=>x.predictionMatch==="PARTIALLY_MATCHED").length,misses:evaluations.filter(x=>x.predictionMatch==="MISMATCHED").length,exploratorySurprises:evaluations.filter(x=>x.exploratorySurprise).length,testLearningOutcomes:evaluations.filter(x=>x.intentResult==="LEARNING_VALUE").length,calibratedAccuracyClaimed:false},automaticRankingWeightsChanged:false};}

// Recent history is a factual retrieval page, not a novelty score. Fetch only
// the requested instances before hydrating their recorded outcomes.
export async function readRecommendationHistoryPage(db,profileId,{fragranceId,limit=30,offset=0}={}){
  ensureRecommendationOutcomeSchema(db);
  const where=fragranceId?"profile_id=? AND fragrance_id=?":"profile_id=?",values=fragranceId?[profileId,fragranceId]:[profileId];
  const rows=await db.prepare(`SELECT * FROM recommendation_instances WHERE ${where} ORDER BY created_at DESC,id DESC LIMIT ? OFFSET ?`).bind(...values,limit+1,offset).all();
  const selected=rows.results.slice(0,limit),instances=[];
  for(const row of selected){
    const outcomes=await db.prepare("SELECT * FROM recommendation_outcome_events WHERE profile_id=? AND recommendation_id=? ORDER BY occurred_at,id").bind(profileId,row.id).all();
    instances.push({...mapInstance(row),outcomes:outcomes.results.map(mapOutcome)});
  }
  const hasMore=rows.results.length>limit;
  return{profileId,instances,offset,hasMore,nextOffset:hasMore?offset+instances.length:null,ordering:"NEWEST_FIRST",automaticRankingWeightsChanged:false};
}
