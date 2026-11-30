import { createHash } from "node:crypto";

export const BOOTSTRAP_PROVENANCE = "MASTER_PROFILE_BOOTSTRAP";
export const BOOTSTRAP_DERIVATION = "BOOTSTRAP_DERIVATION";
const hash=value=>createHash("sha256").update(String(value)).digest("hex");
const text=value=>typeof value==="string"?value.trim():"";
const parse=(value,fallback)=>{try{return typeof value==="string"?JSON.parse(value):value??fallback}catch{return fallback}};
const rows=async(db,sql,args=[])=>(await db.prepare(sql).bind(...args).all()).results;
const identityText=value=>text(value).normalize("NFKD").replace(/[\u0300-\u036f]/g,"").toLowerCase().replace(/[^a-z0-9]+/g," ").trim();

export function ensureProfileBootstrapSchema(db){
  db.exec?.(`CREATE TABLE IF NOT EXISTS profile_bootstrap_sources(profile_id TEXT NOT NULL,id TEXT NOT NULL,source_type TEXT NOT NULL,source_name TEXT NOT NULL,source_version TEXT NOT NULL,content_hash TEXT NOT NULL,raw_text TEXT NOT NULL,metadata_json TEXT NOT NULL DEFAULT '{}',imported_at TEXT NOT NULL,PRIMARY KEY(profile_id,id),UNIQUE(profile_id,source_type,source_name,source_version));
  CREATE TABLE IF NOT EXISTS profile_bootstrap_claims(profile_id TEXT NOT NULL,id TEXT NOT NULL,source_id TEXT NOT NULL,claim_key TEXT NOT NULL,claim_type TEXT NOT NULL,subject TEXT NOT NULL,statement TEXT NOT NULL,sentiment TEXT,confidence TEXT NOT NULL,scope_json TEXT NOT NULL DEFAULT '{}',payload_json TEXT NOT NULL DEFAULT '{}',status TEXT NOT NULL DEFAULT 'ACTIVE',created_at TEXT NOT NULL,PRIMARY KEY(profile_id,id),UNIQUE(profile_id,source_id,claim_key),FOREIGN KEY(profile_id,source_id) REFERENCES profile_bootstrap_sources(profile_id,id));
  CREATE INDEX IF NOT EXISTS idx_profile_bootstrap_claims_subject ON profile_bootstrap_claims(profile_id,subject,status);
  CREATE TABLE IF NOT EXISTS profile_bootstrap_reconciliations(profile_id TEXT NOT NULL,id TEXT NOT NULL,source_id TEXT NOT NULL,identity_key TEXT NOT NULL,requested_status TEXT,resolution TEXT NOT NULL,fragrance_id TEXT,prior_status TEXT,applied_status TEXT,payload_json TEXT NOT NULL DEFAULT '{}',created_at TEXT NOT NULL,PRIMARY KEY(profile_id,id),UNIQUE(profile_id,source_id,identity_key),FOREIGN KEY(profile_id,source_id) REFERENCES profile_bootstrap_sources(profile_id,id));
  CREATE INDEX IF NOT EXISTS idx_profile_bootstrap_reconciliation ON profile_bootstrap_reconciliations(profile_id,resolution);
  CREATE TABLE IF NOT EXISTS fragrance_state_history(profile_id TEXT NOT NULL,id TEXT NOT NULL,fragrance_id TEXT NOT NULL,prior_payload_json TEXT,resulting_payload_json TEXT NOT NULL,mutation_source TEXT NOT NULL CHECK(mutation_source IN ('user_lifecycle_change','user_collection_edit','bootstrap_reconciliation','migration','admin_repair','system_import')),mutation_id TEXT NOT NULL,created_at TEXT NOT NULL,PRIMARY KEY(profile_id,id),UNIQUE(profile_id,mutation_id));
  CREATE INDEX IF NOT EXISTS idx_fragrance_state_history_profile_fragrance ON fragrance_state_history(profile_id,fragrance_id,created_at);`);
}

function validate(input){
  const source=input?.source||{},rawText=typeof input?.rawText==="string"?input.rawText:"";
  if(!text(source.type)||!text(source.name)||!text(source.version))throw new Error("Bootstrap source type, name, and version are required");
  if(!rawText.trim())throw new Error("Bootstrap raw source text is required");
  const claims=Array.isArray(input.claims)?input.claims:[];
  if(!claims.length)throw new Error("Bootstrap derived claims are required");
  for(const claim of claims){if(!text(claim.key)||!text(claim.subject)||!text(claim.statement))throw new Error("Each bootstrap claim requires key, subject, and statement");if(!["LIKELY","PLAUSIBLE","SPECULATIVE","UNKNOWN"].includes(claim.confidence))throw new Error("Bootstrap claims cannot exceed LIKELY confidence")}
  return{source,rawText,claims,reconciliation:Array.isArray(input.reconciliation)?input.reconciliation:[]};
}

function hydrateSource(row){return row?{...row,metadata:parse(row.metadata_json,{})}:null}
function hydrateClaim(row){return{...row,scope:parse(row.scope_json,{}),payload:parse(row.payload_json,{})}}
function hydrateReconciliation(row){return{...row,payload:parse(row.payload_json,{})}}

export async function readProfileBootstrap(db,profileId){
  ensureProfileBootstrapSchema(db);
  const sources=(await rows(db,"SELECT * FROM profile_bootstrap_sources WHERE profile_id=? ORDER BY imported_at,id",[profileId])).map(hydrateSource);
  const claims=(await rows(db,"SELECT * FROM profile_bootstrap_claims WHERE profile_id=? ORDER BY claim_key,id",[profileId])).map(hydrateClaim);
  const reconciliation=(await rows(db,"SELECT * FROM profile_bootstrap_reconciliations WHERE profile_id=? ORDER BY identity_key,id",[profileId])).map(hydrateReconciliation);
  return{profileId,sources,claims,reconciliation,rawContext:sources.at(-1)?.raw_text||"",provenance:{sourceType:BOOTSTRAP_PROVENANCE,derivedType:BOOTSTRAP_DERIVATION,directObservation:false,revisable:true}};
}

export async function importProfileBootstrap(db,profileId,input,{importedAt=new Date().toISOString()}={}){
  ensureProfileBootstrapSchema(db);const {source,rawText,claims,reconciliation}=validate(input),sourceId=`bootstrap-${hash([profileId,source.type,source.name,source.version].join("|" )).slice(0,24)}`,contentHash=hash(rawText);
  const existing=await db.prepare("SELECT * FROM profile_bootstrap_sources WHERE profile_id=? AND id=?").bind(profileId,sourceId).first();
  if(existing&&existing.content_hash!==contentHash)throw new Error("Bootstrap source version is immutable; use a new source version");
  const states=await rows(db,"SELECT fragrance_id,payload_json FROM fragrance_state WHERE profile_id=? ORDER BY fragrance_id",[profileId]),stateById=new Map(states.map(row=>[row.fragrance_id,{row,payload:parse(row.payload_json,{})}]));
  const requestedIds=reconciliation.map(item=>text(item.fragranceId)).filter(Boolean),canonicalById=new Map();
  for(const fragranceId of requestedIds){const row=await db.prepare("SELECT id,canonical_brand,canonical_name,concentration,variant_name,payload_json FROM catalogue_fragrances WHERE id=?").bind(fragranceId).first();if(row)canonicalById.set(fragranceId,row)}
  const statements=[];
  let insertedCount=0;
  if(!existing)statements.push(db.prepare("INSERT INTO profile_bootstrap_sources(profile_id,id,source_type,source_name,source_version,content_hash,raw_text,metadata_json,imported_at) VALUES(?,?,?,?,?,?,?,?,?)").bind(profileId,sourceId,source.type,source.name,source.version,contentHash,rawText,JSON.stringify(source.metadata||{}),importedAt));
  for(const claim of claims){const id=`bootstrap-claim-${hash([profileId,sourceId,claim.key].join("|" )).slice(0,24)}`;statements.push(db.prepare("INSERT OR IGNORE INTO profile_bootstrap_claims(profile_id,id,source_id,claim_key,claim_type,subject,statement,sentiment,confidence,scope_json,payload_json,status,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)").bind(profileId,id,sourceId,claim.key,claim.type||"PREFERENCE_PRIOR",claim.subject,claim.statement,claim.sentiment||null,claim.confidence,JSON.stringify(claim.scope||{}),JSON.stringify({...claim.payload,sourceExcerpt:claim.sourceExcerpt||null,matchTerms:claim.matchTerms||[]}),"ACTIVE",importedAt))}
  const resolved=[];
  for(const item of reconciliation){const found=item.fragranceId?stateById.get(item.fragranceId):null,canonical=item.fragranceId?canonicalById.get(item.fragranceId):null,priorStatus=found?.payload?.status||null;let resolution="PENDING_IDENTITY",appliedStatus=null;
    if(item.ambiguous)resolution=found?"AMBIGUOUS_PRESERVED":"PENDING_AMBIGUOUS_IDENTITY";
    else if(found&&((item.brand&&identityText(found.payload.brand)!==identityText(item.brand))||(item.name&&identityText(found.payload.name)!==identityText(item.name))))resolution="PENDING_IDENTITY_CONFLICT";
    else if(found&&priorStatus===item.status)resolution="CONFIRMED_EXISTING";
    else if(found)resolution="PENDING_STATUS_CONFLICT";
    else if(item.action==="INSERT_IF_MISSING"&&canonical){const identityMatches=(!item.brand||identityText(canonical.canonical_brand)===identityText(item.brand))&&(!item.name||identityText(canonical.canonical_name)===identityText(item.name))&&(!item.concentration||identityText(canonical.concentration)===identityText(item.concentration))&&(!item.variant||identityText(canonical.variant_name||"standard")===identityText(item.variant));if(identityMatches){const payload={...parse(canonical.payload_json,{}),id:canonical.id,brand:canonical.canonical_brand,name:canonical.canonical_name,status:item.status};if(canonical.concentration)payload.concentration=canonical.concentration;if(canonical.variant_name)payload.variant=canonical.variant_name;const payloadJson=JSON.stringify(payload),mutationId=`bootstrap:${sourceId}:${canonical.id}`,historyId=`state-${hash([profileId,mutationId].join("|")).slice(0,24)}`;statements.push(db.prepare("INSERT OR IGNORE INTO fragrance_state(profile_id,fragrance_id,payload_json,updated_at) VALUES(?,?,?,?)").bind(profileId,canonical.id,payloadJson,importedAt));statements.push(db.prepare("INSERT OR IGNORE INTO fragrance_state_history(profile_id,id,fragrance_id,prior_payload_json,resulting_payload_json,mutation_source,mutation_id,created_at) VALUES(?,?,?,?,?,?,?,?)").bind(profileId,historyId,canonical.id,null,payloadJson,"bootstrap_reconciliation",mutationId,importedAt));resolution="INSERTED";appliedStatus=item.status;insertedCount++}else resolution="PENDING_IDENTITY_CONFLICT"}
    const identityKey=item.identityKey||item.fragranceId||`${item.brand||""}:${item.name||""}`,id=`bootstrap-reconcile-${hash([profileId,sourceId,identityKey].join("|" )).slice(0,24)}`,record={...item,identityKey,resolution,priorStatus,appliedStatus:null};resolved.push(record);
    record.appliedStatus=appliedStatus;statements.push(db.prepare("INSERT OR IGNORE INTO profile_bootstrap_reconciliations(profile_id,id,source_id,identity_key,requested_status,resolution,fragrance_id,prior_status,applied_status,payload_json,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)").bind(profileId,id,sourceId,identityKey,item.status||null,resolution,item.fragranceId||null,priorStatus,appliedStatus,JSON.stringify({brand:item.brand||null,name:item.name||null,reason:item.reason||null,ambiguous:Boolean(item.ambiguous),action:item.action||null}),importedAt))}
  statements.push(db.prepare("UPDATE profiles SET master_profile=?,updated_at=? WHERE id=?").bind(rawText,importedAt,profileId));
  if(db.batch)await db.batch(statements);else for(const statement of statements)await statement.run();
  const result=await readProfileBootstrap(db,profileId);
  return{...result,sourceId,contentHash,idempotent:Boolean(existing),reconciliationResult:result.reconciliation,collectionChanged:insertedCount>0,insertedCount};
}
