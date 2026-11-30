import { createHash } from "node:crypto";
import { importHistoricalEvidence } from "./historical-evidence-import.mjs";
import { recomputeObservationCurrentView } from "./personal-observations.mjs";
import { recomputeLivingProfile } from "./living-user-model.mjs";

const array=value=>Array.isArray(value)?value:[];
const parse=(value,fallback={})=>{try{return typeof value==="string"?JSON.parse(value):value??fallback}catch{return fallback}};
const normalize=value=>String(value||"").normalize("NFKD").replace(/[\u0300-\u036f]/g,"").toLowerCase().replace(/[^a-z0-9]+/g," ").trim();
const hash=value=>createHash("sha256").update(String(value)).digest("hex").slice(0,24);

export async function ensureHistoricalIdentitySchema(db){
  await db.prepare("CREATE TABLE IF NOT EXISTS personal_fragrance_identity_bindings(profile_id TEXT NOT NULL,owner_identity_normalized TEXT NOT NULL,canonical_fragrance_id TEXT NOT NULL,confidence TEXT NOT NULL CHECK(confidence IN ('EXACT_MATCH','HIGH_CONFIDENCE','AMBIGUOUS','UNRESOLVED')),source_ref TEXT NOT NULL,created_at TEXT NOT NULL,PRIMARY KEY(profile_id,owner_identity_normalized),FOREIGN KEY(canonical_fragrance_id) REFERENCES catalogue_fragrances(id))").run();
  await db.prepare("CREATE TABLE IF NOT EXISTS personal_fragrance_identity_aliases(profile_id TEXT NOT NULL,alias_normalized TEXT NOT NULL,canonical_fragrance_id TEXT NOT NULL,alias_text TEXT NOT NULL,source_ref TEXT NOT NULL,created_at TEXT NOT NULL,PRIMARY KEY(profile_id,alias_normalized,canonical_fragrance_id),FOREIGN KEY(canonical_fragrance_id) REFERENCES catalogue_fragrances(id))").run();
  await db.prepare("CREATE INDEX IF NOT EXISTS idx_personal_fragrance_alias_profile ON personal_fragrance_identity_aliases(profile_id,alias_normalized)").run();
}

async function canonicalRow(db,id){return db.prepare("SELECT id,canonical_brand,canonical_name,concentration,variant_name,verification_state,payload_json FROM catalogue_fragrances WHERE id=?").bind(id).first()}
function identityMatches(row,canonical){return row&&normalize(row.canonical_brand)===normalize(canonical.brand)&&normalize(row.canonical_name)===normalize(canonical.name)&&normalize(row.concentration)===normalize(canonical.concentration)&&normalize(row.variant_name)===normalize(canonical.variant)}

export async function auditHistoricalIdentityReconciliation(db,manifest){
  if(!manifest?.batchId||!manifest?.profileId||!array(manifest.identities).length)throw new Error("Historical identity reconciliation manifest is incomplete");
  const review=[];
  for(const item of manifest.identities){
    const row=await canonicalRow(db,item.canonical?.id),safeConfidence=["EXACT_MATCH","HIGH_CONFIDENCE"].includes(item.confidence),canInsert=item.insertCanonical!==false;
    let disposition="READY",issue=null;
    if(!safeConfidence){disposition="UNRESOLVED";issue="Identity confidence is not sufficient for a write"}
    else if(row&&!identityMatches(row,item.canonical)){disposition="CONFLICT";issue="Existing canonical identity does not exactly match the reviewed manifest"}
    else if(!row&&!canInsert){disposition="UNRESOLVED";issue="Required existing canonical identity is absent"}
    const events=item.linkHistory?await db.prepare("SELECT id,raw_text,fragrance_id,context_json FROM personal_observation_events WHERE profile_id=? ORDER BY occurred_at,id").bind(manifest.profileId).all():{results:[]};
    const linked=array(events.results).filter(event=>event.fragrance_id===item.canonical.id||normalize(parse(event.context_json).unresolvedFragranceName||parse(event.context_json).ownerFragranceName)===normalize(item.ownerIdentity));
    review.push({ownerIdentity:item.ownerIdentity,canonicalIdentity:[item.canonical.brand,item.canonical.name].join(" "),canonicalId:item.canonical.id,brand:item.canonical.brand,concentration:item.canonical.concentration,variant:item.canonical.variant,identityConfidence:item.confidence,aliases:item.aliases,directHistoryLinked:item.linkHistory&&linked.length>0,observationsLinked:linked.length,experienceModality:[...new Set(linked.map(event=>parse(event.context_json).testModality).filter(Boolean))],disposition,unresolvedIssue:issue});
  }
  return{mode:"DRY_RUN",batchId:manifest.batchId,profileId:manifest.profileId,review,safeToApply:review.every(item=>item.disposition==="READY")};
}

async function insertCanonical(db,item,at){
  const existing=await canonicalRow(db,item.canonical.id);
  if(existing){if(!identityMatches(existing,item.canonical))throw new Error(`Canonical identity conflict for ${item.canonical.id}`);return false}
  if(item.insertCanonical===false)throw new Error(`Missing required canonical identity ${item.canonical.id}`);
  const c=item.canonical,payload={id:c.id,brand:c.brand,name:c.name,concentration:c.concentration,variant:c.variant,identityProvenance:{sourceRef:item.sourceRef,confidence:item.confidence,scope:"IDENTITY_ONLY"}};
  await db.prepare("INSERT INTO catalogue_fragrances(id,canonical_brand,canonical_name,concentration,variant_name,identity_key,verification_state,gender,release_year,payload_json,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)").bind(c.id,c.brand,c.name,c.concentration,c.variant,[c.brand,c.name,c.concentration||"unspecified",c.variant||"standard"].map(normalize).join("|"),"OWNER_VERIFIED_IDENTITY",null,null,JSON.stringify(payload),at).run();
  return true;
}

async function linkEvents(db,manifest,item){
  if(!item.linkHistory)return{changed:0,eventIds:[]};
  const rows=await db.prepare("SELECT id,fragrance_kind,fragrance_id,context_json FROM personal_observation_events WHERE profile_id=? ORDER BY occurred_at,id").bind(manifest.profileId).all();
  let changed=0;const eventIds=[];
  for(const row of array(rows.results)){
    const context=parse(row.context_json),ownerName=context.unresolvedFragranceName||context.ownerFragranceName;
    if(normalize(ownerName)!==normalize(item.ownerIdentity))continue;
    eventIds.push(row.id);
    if(row.fragrance_kind==="canonical"&&row.fragrance_id===item.canonical.id)continue;
    const historyId=`identity-${hash([manifest.batchId,manifest.profileId,row.id,item.canonical.id].join("|"))}`;
    await db.prepare("INSERT OR IGNORE INTO personal_observation_identity_history(id,profile_id,event_id,fragrance_kind,fragrance_id,identity_status,candidate_ids_json,reason,provenance_type,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)").bind(historyId,manifest.profileId,row.id,"canonical",item.canonical.id,"canonical","[]","reviewed_exact_historical_identity","USER_CONFIRMED_INTERPRETATION",manifest.appliedAt).run();
    const nextContext={...context,ownerFragranceName:ownerName,unresolvedFragranceName:null,entityResolutionConfidence:item.confidence,identityReconciliation:{batchId:manifest.batchId,canonicalFragranceId:item.canonical.id,confidence:item.confidence,sourceRef:item.sourceRef}};
    await db.prepare("UPDATE personal_observation_events SET fragrance_kind='canonical',fragrance_id=?,identity_status='canonical',identity_candidates_json='[]',context_json=? WHERE profile_id=? AND id=?").bind(item.canonical.id,JSON.stringify(nextContext),manifest.profileId,row.id).run();
    changed++;
  }
  return{changed,eventIds};
}

export async function resolveProfileHistoricalIdentity(db,profileId,query){
  const key=normalize(query);if(!key)return{status:"UNRESOLVED",canonicalId:null,candidates:[]};
  try{
    const rows=await db.prepare("SELECT a.canonical_fragrance_id,f.canonical_brand,f.canonical_name,f.concentration,f.variant_name FROM personal_fragrance_identity_aliases a JOIN catalogue_fragrances f ON f.id=a.canonical_fragrance_id WHERE a.profile_id=? AND a.alias_normalized=? ORDER BY a.canonical_fragrance_id").bind(profileId,key).all(),matches=array(rows.results);
    if(matches.length===1)return{status:"EXACT_MATCH",canonicalId:matches[0].canonical_fragrance_id,candidates:matches,source:"PROFILE_HISTORY_ALIAS"};
    if(matches.length>1)return{status:"AMBIGUOUS",canonicalId:null,candidates:matches,source:"PROFILE_HISTORY_ALIAS"};
  }catch(error){if(!/no such table/i.test(String(error?.message)))throw error}
  return{status:"UNRESOLVED",canonicalId:null,candidates:[],source:"NO_PROFILE_HISTORY_ALIAS"};
}

export async function applyHistoricalIdentityReconciliation(db,manifest){
  const audit=await auditHistoricalIdentityReconciliation(db,manifest);if(!audit.safeToApply)throw new Error("Historical identity reconciliation dry-run did not pass");
  await ensureHistoricalIdentitySchema(db);
  let canonicalInserted=0,bindingsInserted=0,aliasesInserted=0,eventsLinked=0;
  for(const item of manifest.identities){
    if(await insertCanonical(db,item,manifest.appliedAt))canonicalInserted++;
    const ownerKey=normalize(item.ownerIdentity),existing=await db.prepare("SELECT canonical_fragrance_id FROM personal_fragrance_identity_bindings WHERE profile_id=? AND owner_identity_normalized=?").bind(manifest.profileId,ownerKey).first();
    if(existing&&existing.canonical_fragrance_id!==item.canonical.id)throw new Error(`Profile identity conflict for ${item.ownerIdentity}`);
    const bindingResult=await db.prepare("INSERT OR IGNORE INTO personal_fragrance_identity_bindings(profile_id,owner_identity_normalized,canonical_fragrance_id,confidence,source_ref,created_at) VALUES(?,?,?,?,?,?)").bind(manifest.profileId,ownerKey,item.canonical.id,item.confidence,item.sourceRef,manifest.appliedAt).run();
    bindingsInserted+=Number(bindingResult.meta?.changes??bindingResult.changes??0);
    for(const alias of array(item.aliases)){
      const result=await db.prepare("INSERT OR IGNORE INTO personal_fragrance_identity_aliases(profile_id,alias_normalized,canonical_fragrance_id,alias_text,source_ref,created_at) VALUES(?,?,?,?,?,?)").bind(manifest.profileId,normalize(alias),item.canonical.id,alias,item.sourceRef,manifest.appliedAt).run();
      aliasesInserted+=Number(result.meta?.changes??result.changes??0);
    }
    eventsLinked+=(await linkEvents(db,manifest,item)).changed;
  }
  const correction=await importHistoricalEvidence(db,manifest.correction,{recompute:false});
  const overdose=manifest.identities.find(item=>item.ownerIdentity==="Club de Nuit Overdose");
  if(overdose)eventsLinked+=(await linkEvents(db,manifest,overdose)).changed;
  const changed=canonicalInserted+bindingsInserted+aliasesInserted+eventsLinked+correction.inserted>0;
  if(changed){await db.prepare("DELETE FROM personal_observation_current_views WHERE profile_id=?").bind(manifest.profileId).run();await recomputeObservationCurrentView(db,manifest.profileId);await recomputeLivingProfile(db,manifest.profileId,{cutoffAt:manifest.appliedAt,createdAt:manifest.appliedAt})}
  const review=(await auditHistoricalIdentityReconciliation(db,manifest)).review;
  return{...audit,mode:"APPLY",canonicalInserted,bindingsInserted,aliasesInserted,eventsLinked,correctionInserted:correction.inserted,idempotent:!changed,review};
}
