import { readPersistedEvidence } from "./evidence-repository.mjs";
import { reviseHypotheses, validateHypothesis } from "./hypotheses.mjs";

export async function readHypotheses(db,profileId,{history=false}={}){
  const query=history?"SELECT payload_json FROM adviser_v2_hypothesis_revisions WHERE profile_id=? ORDER BY hypothesis_id,revision":"SELECT r.payload_json FROM adviser_v2_hypothesis_revisions r WHERE r.profile_id=? AND r.revision=(SELECT MAX(h.revision) FROM adviser_v2_hypothesis_revisions h WHERE h.profile_id=r.profile_id AND h.hypothesis_id=r.hypothesis_id) ORDER BY r.hypothesis_id";
  const rows=await db.prepare(query).bind(profileId).all();
  return rows.results.map(row=>JSON.parse(row.payload_json));
}

export async function refreshHypotheses(db,profileId){
  for(let attempt=0;attempt<3;attempt++){
    const evidence=await readPersistedEvidence(db,profileId),previous=await readHypotheses(db,profileId);
    const revisions=reviseHypotheses(evidence,previous);
    for(const revision of revisions){
      const result=validateHypothesis(revision,evidence);
      if(!result.valid)throw new Error(`Invalid hypothesis revision: ${result.errors.join(", ")}`);
    }
    if(!revisions.length)return previous;
    try{
      await db.batch(revisions.map(h=>db.prepare("INSERT INTO adviser_v2_hypothesis_revisions (profile_id,hypothesis_id,revision,payload_json,created_at) VALUES (?,?,?,?,?)").bind(profileId,h.hypothesisId,h.revision,JSON.stringify(h),h.updatedAt)));
      return await readHypotheses(db,profileId);
    }catch(error){
      // Another request may have appended this version first. Never overwrite it.
      if(attempt===2||!/unique|constraint/i.test(String(error.message)))throw error;
    }
  }
}
