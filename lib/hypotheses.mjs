import { normalizeEvidence, evidenceExclusionReason, validateEvidenceWrite, Provenance } from "./personal-evidence.mjs";

export const HYPOTHESIS_GENERATOR="phase1c-rules-1";
export const HypothesisStatus=Object.freeze({TENTATIVE:"TENTATIVE",SUPPORTED:"SUPPORTED",WEAKENED:"WEAKENED",DISPUTED:"DISPUTED",SUPERSEDED:"SUPERSEDED"});
export const HypothesisConfidence=Object.freeze({LOW:"LOW",MEDIUM:"MEDIUM",HIGH:"HIGH"});
const unique=values=>[...new Set(values)].sort();
const normalized=value=>String(value??"").normalize("NFKD").replace(/[\u0300-\u036f]/g,"").toLowerCase().replace(/[’]/g,"'");
const text=e=>normalized(e.rawText); // Never use fragrance names/catalogue notes as sensory facts.
const has=(e,pattern)=>pattern.test(text(e));
function valence(e){
  const raw=normalized(typeof e.reaction==="string"?e.reaction:e.rawText);
  const negative=/\b(?:hate[ds]?|dislike[ds]?|unpleasant|awful|harsh|bad|ruin\w*|sewage|urine|lower\w* (?:purchase|ownership)|not worth|don't (?:like|love|want)|do not (?:like|love|want))\b/.test(raw);
  const positive=/\b(?:love[ds]?|like[ds]?|enjoy\w*|positive|beautiful|amazing|excite\w*|so good|really nice|pleasant)\b/.test(raw);
  // Ambivalent or negated wording is not silently assigned a positive polarity.
  if(/\b(?:don't|do not|not|never)\b/.test(raw)&&positive&&!negative)return "unknown";
  return negative&&positive?"mixed":negative?"negative":positive?"positive":"unknown";
}
const negative=e=>["negative","mixed"].includes(valence(e));
const positive=e=>valence(e)==="positive";
const alcohol=e=>has(e,/\b(?:boozy|booze|whisk(?:e)?y|brandy|alcohol)\b/);
const realism=e=>alcohol(e)&&has(e,/\b(?:harsh|photorealistic|realistic|literal|smelling (?:a |the )?(?:whiskey|whisky) bottle)\b/);
const salt=e=>has(e,/\b(?:salt|salty|marine|mineral|ocean|beach)\b/);
const citrus=e=>has(e,/\b(?:citrus|orange|lemon|mandarin)\b/);
const cleaner=e=>citrus(e)&&has(e,/\b(?:cleaner|detergent|synthetic.clean)\b/);
const evolution=e=>has(e,/\b(?:evolution|evolves?|evolving|facets?|bad middle|middle phase|drydown)\b/);
const coldDefinition=e=>e.evidenceType==="SENSORY_CONCEPT"&&has(e,/\b(?:when i say cold|cold means|by cold i mean|define cold)\b/);
const physicalCold=e=>coldDefinition(e)&&has(e,/\b(?:icy|physically|physical|ac|fan|air.conditioning)\b/)&&!has(e,/\b(?:not|no longer) (?:physical|physically|icy|ac)\b/);
const ownership=e=>has(e,/\b(?:own\w*|purchase|buy|wear\w*)\b/);
const independentValue=e=>ownership(e)&&has(e,/\b(?:admire|admir\w*|pleasant\w*|smell\w* good|beautiful|artistic)\b/)&&has(e,/\b(?:not|doesn't|don't|independent|separate|insufficient)\b/);
const evolutionMatters=e=>evolution(e)&&(has(e,/\b(?:care about|important|matters?|ruin\w*|lowers?|excite\w*)\b/)
  ||(ownership(e)&&has(e,/\b(?:lack|bad|need|want|value|appeal)\b/)));
const evolutionUnimportant=e=>evolution(e)&&has(e,/\b(?:doesn't matter|does not matter|unimportant|don't care|do not care)\b/);

// Every statement is a bounded template. No names, note categories or mechanisms
// are supplied by model prose. Rules attach both matching support and opposition.
const RULES=[
  {key:"alcohol_realism",type:"STRUCTURAL_HYPOTHESIS",subject:"alcohol realism",keywords:/booz|whisk|brandy|alcohol/,
    statement:"Harsh literal alcohol realism may contribute to negative reactions in the observed fragrances; this does not establish a dislike of boozy effects generally.",
    support:e=>realism(e)&&negative(e),contradict:e=>realism(e)&&positive(e),context:e=>alcohol(e)&&!realism(e),
    alternatives:[{pattern:/\b(?:sweet|fruity|cherry|integrated)\b/,explanation:"Surrounding sweetness or fruit may be relevant in these observations; their causal role is unresolved."}]},
  {key:"boozy_association",type:"STRUCTURAL_HYPOTHESIS",subject:"boozy context",keywords:/booz|whisk|brandy|alcohol/,
    statement:"Boozy effects may be associated with some recorded negative reactions; positive examples must remain counter-evidence, not exceptions to a categorical rule.",
    support:e=>alcohol(e)&&negative(e),contradict:e=>alcohol(e)&&positive(e),context:()=>false},
  {key:"salt_association",type:"STRUCTURAL_HYPOTHESIS",subject:"salt and marine context",keywords:/salt|marine|mineral|ocean/,
    statement:"Salty or marine effects may be associated with some recorded negative reactions; this association is limited to the observed settings, not a universal salt preference.",
    support:e=>salt(e)&&negative(e),contradict:e=>salt(e)&&positive(e),context:()=>false},
  {key:"salt_context",type:"COMPETING_EXPLANATION",subject:"salt and marine context",keywords:/salt|marine|mineral|ocean/,
    statement:"Salt alone may be insufficient to explain the recorded failures: positive salty observations coexist with negative marine or mineral experiences. The relevant context remains unresolved.",
    support:e=>salt(e)&&(positive(e)||negative(e)),contradict:()=>false,context:()=>false,
    requires:rows=>rows.some(e=>salt(e)&&positive(e))&&rows.some(e=>salt(e)&&negative(e)),
    alternatives:[
      {pattern:/\b(?:marine|mineral)\b/,explanation:"The explicitly reported marine or mineral context may matter; the evidence does not isolate a mechanism."},
      {pattern:/\bambergris\b/,explanation:"Ambergris is mentioned in accepted observations, but its causal role remains unestablished."},
      {pattern:/\b(?:urine|urine-like)\b/,explanation:"Reported urine-like facets may be relevant in those observations; they are not a universal marine property."},
      {pattern:/\b(?:respray|concentration)\b/,explanation:"Reported respray or concentration context may be relevant; no dose mechanism is established."},
      {pattern:/\b(?:sweet|sweetness|vanilla|fruity)\b/,explanation:"Surrounding sweetness or fruit is a competing contextual explanation, not a demonstrated cause."},
    ]},
  {key:"citrus_cleaner",type:"STRUCTURAL_HYPOTHESIS",subject:"citrus cleaner phases",keywords:/citrus|orange|lemon|cleaner|detergent/,
    statement:"Cleaner-like citrus phases may contribute to the recorded negative reactions; this does not establish that citrus as a category is disliked.",
    support:e=>cleaner(e)&&negative(e),contradict:e=>citrus(e)&&positive(e),context:e=>citrus(e)&&!cleaner(e)&&!positive(e)&&has(e,/\b(?:syrupy|later|middle|drydown)\b/),
    alternatives:[{pattern:/\b(?:later|middle|drydown|syrupy)\b/,explanation:"Lifecycle change or later texture is another possible factor in these observations; citrus alone is not an established cause."}]},
  {key:"physical_cold",type:"EXPLICIT_DEFINITION",subject:"physical cold",keywords:/cold|icy|cool|fan|ac\b|fresh/,
    statement:"The user's explicit definition of cold is a physical icy, fan or AC-like sensation. This is a definition of their term, not proof that a fragrance creates that sensation.",
    support:physicalCold,contradict:e=>coldDefinition(e)&&!physicalCold(e),context:()=>false,explicit:true},
  {key:"ownership_independence",type:"DECISION_BELIEF",subject:"beauty and ownership value",keywords:/own|buy|purchase|beautiful|artistic|wear/,
    statement:"Pleasantness or artistic appreciation and desire to own or wear appear to be independent decision dimensions for the user; appreciation alone does not establish ownership value.",
    support:independentValue,contradict:e=>ownership(e)&&has(e,/\b(?:smelling good|smells good|pleasantness)\b/)&&has(e,/\b(?:is enough|is sufficient|always means)\b/),context:()=>false,explicit:true},
  {key:"evolution_value",type:"DECISION_BELIEF",subject:"evolution and ownership value",keywords:/evol|facet|middle|lifecycle|own|buy|purchase|drydown/,
    statement:"Lifecycle and evolution appear to materially affect the user's evaluation or ownership value; a desirable phase need not cancel an undesirable middle phase.",
    support:e=>evolutionMatters(e)&&!evolutionUnimportant(e),contradict:evolutionUnimportant,context:()=>false,explicit:true},
];

function evidenceView(events){
  const all=events.map(normalizeEvidence),ids=new Set();
  for(const e of all){if(ids.has(e.id))throw new Error(`Ambiguous evidence ID: ${e.id}`);ids.add(e.id)}
  const accepted=all.filter(e=>{
    if(e.intake?.status!=="ACCEPTED")return false;
    try{validateEvidenceWrite(e);return true}catch{return false}
  });
  return {all,personal:accepted.filter(e=>evidenceExclusionReason(e)===null),
    social:accepted.filter(e=>e.sourceActor==="user"&&["wife","friend"].includes(e.observer)&&e.evidenceType==="SOCIAL_OBSERVATION"&&[Provenance.USER_REACTION,Provenance.USER_STATED_PREFERENCE].includes(e.provenanceType))};
}
const independentCount=rows=>new Set(rows.map(e=>e.conversationTurnId||e.id)).size;
function assessment(support,contradiction,explicit){
  const supports=independentCount(support),counters=independentCount(contradiction),fragrances=unique(support.map(e=>e.fragranceId).filter(Boolean)).length;
  const quality=independentCount(support.filter(e=>e.confidence>=70));
  const explicitStatement=explicit&&support.some(e=>["SENSORY_CONCEPT","DECISION_PREFERENCE"].includes(e.evidenceType)&&e.fragranceId===null&&e.confidence>=80);
  let confidence=explicitStatement?"HIGH":supports>=3&&fragrances>=2&&quality>=3?"HIGH":supports>=2&&quality>=2?"MEDIUM":"LOW";
  if(counters)confidence=counters>=supports?"LOW":confidence==="HIGH"?"MEDIUM":"LOW";
  const status=counters?(counters>=supports?"DISPUTED":"WEAKENED"):confidence==="LOW"?"TENTATIVE":"SUPPORTED";
  return {confidence,status,confidenceBasis:{independentSupportCount:supports,independentContradictionCount:counters,distinctFragranceCount:fragrances,highQualitySupportCount:quality,explicitStatement,
    explanation:`${supports} independent user support turn(s), ${counters} counter turn(s), ${fragrances} fragrance(s), ${quality} support turn(s) with provenance confidence >=70. ${explicitStatement?"A high-quality explicit independent definition/preference supports its narrow scope.":"Inferred patterns need multiple independent observations across fragrances for HIGH confidence."} ${counters?"Contradiction lowers confidence; other observers do not add weight.":"No matching accepted counter-evidence was identified by this bounded rule; absence is not proof."}`}};
}
function candidate(rule,view){
  const support=view.personal.filter(rule.support),contradiction=view.personal.filter(rule.contradict),context=view.personal.filter(rule.context);
  if(!support.length||rule.requires&&!rule.requires(view.personal))return null;
  const all=[...support,...contradiction,...context],ids=unique(all.map(e=>e.fragranceId).filter(Boolean));
  const alternatives=(rule.alternatives||[]).map(alt=>({explanation:alt.explanation,evidenceIds:unique(all.filter(e=>has(e,alt.pattern)).map(e=>e.id))})).filter(alt=>alt.evidenceIds.length);
  alternatives.push({explanation:"The observed association does not uniquely identify a cause; unobserved contextual factors remain possible.",evidenceIds:[]});
  return {hypothesisId:`belief-${rule.key}`,ruleKey:rule.key,hypothesisType:rule.type,subject:rule.subject,statement:rule.statement,
    ...assessment(support,contradiction,rule.explicit),supportingEvidenceIds:unique(support.map(e=>e.id)),contradictingEvidenceIds:unique(contradiction.map(e=>e.id)),contextEvidenceIds:unique(context.map(e=>e.id)),observerEvidenceIds:[],
    alternatives,alternativeHypothesisIds:[],scope:{kind:rule.explicit&&support.some(e=>e.fragranceId===null)?"explicit_user_statement":"observed_fragrances",fragranceIds:ids},
    provenanceType:Provenance.MODEL_INFERENCE,generatedBy:HYPOTHESIS_GENERATOR,supersedes:[],supersededBy:null};
}
function currentCandidates(events){
  const view=evidenceView(events),candidates=RULES.map(rule=>candidate(rule,view)).filter(Boolean);
  for(const fragranceId of unique(view.social.map(e=>e.fragranceId).filter(Boolean))){
    const support=view.personal.filter(e=>e.fragranceId===fragranceId),observers=view.social.filter(e=>e.fragranceId===fragranceId);
    if(!support.length)continue;
    candidates.push({hypothesisId:`belief-observer-${fragranceId}`,ruleKey:"observer_context",hypothesisType:"OBSERVER_CONTEXT",subject:fragranceId,
      statement:"User and reported observer descriptions must remain separate for this fragrance. Other observers do not establish the user's preference or a consensus sensory verdict.",
      ...assessment(support,[],false),supportingEvidenceIds:unique(support.map(e=>e.id)),contradictingEvidenceIds:[],contextEvidenceIds:[],observerEvidenceIds:unique(observers.map(e=>e.id)),
      alternatives:[{explanation:"Observer, perception surface or timing differences are unresolved; no mechanism is inferred.",evidenceIds:[]}],alternativeHypothesisIds:[],scope:{kind:"single_fragrance_observer_context",fragranceIds:[fragranceId]},
      provenanceType:Provenance.MODEL_INFERENCE,generatedBy:HYPOTHESIS_GENERATOR,supersedes:[],supersededBy:null});
  }
  const find=key=>candidates.find(h=>h.ruleKey===key);
  if(find("alcohol_realism")&&find("boozy_association")){
    find("alcohol_realism").alternativeHypothesisIds=[find("boozy_association").hypothesisId];
    find("boozy_association").alternativeHypothesisIds=[find("alcohol_realism").hypothesisId];
  }
  if(find("salt_context")&&find("salt_association")){
    const broad=find("salt_association"),specific=find("salt_context");
    broad.status="SUPERSEDED";broad.supersededBy=specific.hypothesisId;specific.supersedes=[broad.hypothesisId];
    broad.alternativeHypothesisIds=[specific.hypothesisId];
  }
  return candidates.sort((a,b)=>a.hypothesisId.localeCompare(b.hypothesisId));
}
const semantic=h=>{const {revision,createdAt,updatedAt,changeReason,...content}=h;return content};

export function reviseHypotheses(events,previous=[],now=new Date().toISOString()){
  const current=currentCandidates(events),revisions=[];
  for(const next of current){
    const prior=previous.find(h=>h.hypothesisId===next.hypothesisId);
    // A superseded interpretation cannot silently resurrect on a later refresh.
    if(prior?.status==="SUPERSEDED"){next.status="SUPERSEDED";next.supersededBy=prior.supersededBy}
    if(prior&&JSON.stringify(semantic(prior))===JSON.stringify(next))continue;
    revisions.push({...next,revision:(prior?.revision||0)+1,createdAt:prior?.createdAt||now,updatedAt:now,
      changeReason:prior?`${prior.status}/${prior.confidence} -> ${next.status}/${next.confidence}. Support IDs ${prior.supportingEvidenceIds.length} -> ${next.supportingEvidenceIds.length}; counter IDs ${prior.contradictingEvidenceIds.length} -> ${next.contradictingEvidenceIds.length}. ${next.confidenceBasis.explanation}`:`Initial revision. ${next.confidenceBasis.explanation}`});
  }
  return revisions;
}

export function validateHypothesis(h,events){
  const errors=[];
  if(!h||typeof h!=="object")return {valid:false,errors:["invalid hypothesis"]};
  if(h.provenanceType!==Provenance.MODEL_INFERENCE||h.generatedBy!==HYPOTHESIS_GENERATOR)errors.push("hypothesis must have inference provenance and a known generator");
  if(!Number.isInteger(h.revision)||h.revision<1||!Number.isFinite(Date.parse(h.createdAt))||!Number.isFinite(Date.parse(h.updatedAt)))errors.push("invalid revision metadata");
  try{
    const view=evidenceView(events),byId=new Map(view.all.map(e=>[e.id,e]));
    for(const field of ["supportingEvidenceIds","contradictingEvidenceIds","contextEvidenceIds","observerEvidenceIds"]){
      if(!Array.isArray(h[field])){errors.push(`invalid ${field}`);continue}
      for(const id of h[field]){
        const e=byId.get(id);if(!e){errors.push(`missing evidence ID: ${id}`);continue}
        if(e.intake?.status!=="ACCEPTED")errors.push(`evidence not ACCEPTED: ${id}`);
        if(field!=="observerEvidenceIds"&&!view.personal.some(row=>row.id===id))errors.push(`not personal support/counter/context: ${id}`);
        if(field==="observerEvidenceIds"&&!view.social.some(row=>row.id===id))errors.push(`invalid observer context: ${id}`);
      }
    }
    const expected=currentCandidates(events).find(item=>item.hypothesisId===h.hypothesisId);
    if(!expected)errors.push("no supported rule with matching evidence scope");
    else for(const [key,value] of Object.entries(expected)){
      if(JSON.stringify(h[key])!==JSON.stringify(value))errors.push(`scope/linkage/confidence mismatch: ${key}`);
    }
  }catch(error){errors.push(error.message)}
  return {valid:errors.length===0,errors};
}

export function selectBeliefContext(current,events,query,fragrances=[]){
  const view=evidenceView(events),diagnostics=[],selected=[],raw=new Map(),social=new Map();
  const broad=/\b(?:taste|buy|purchase|ownership|decide|recommend|wear)\b/i.test(query);
  for(const h of current){
    const validation=validateHypothesis(h,events),rule=RULES.find(rule=>rule.key===h.ruleKey);
    const named=h.scope?.fragranceIds?.some(id=>{const item=fragrances.find(item=>item.id===id);return item?.name&&normalized(query).includes(normalized(item.name))});
    let reason=!validation.valid?`invalid_or_stale: ${validation.errors.join("; ")}`:h.status==="SUPERSEDED"?"superseded":!broad&&!named&&!rule?.keywords.test(normalized(query))?"not_relevant":null;
    const cited=unique([...(h.supportingEvidenceIds||[]),...(h.contradictingEvidenceIds||[]),...(h.contextEvidenceIds||[])]);
    const rawRows=cited.map(id=>view.personal.find(e=>e.id===id)).filter(Boolean),observerRows=(h.observerEvidenceIds||[]).map(id=>view.social.find(e=>e.id===id)).filter(Boolean);
    if(!reason){
      const nextRaw=new Map([...raw,...rawRows.map(e=>[e.id,e])]),nextSocial=new Map([...social,...observerRows.map(e=>[e.id,e])]);
      const candidatePrompt=formatBeliefContext([...selected,h],[...nextRaw.values()],[...nextSocial.values()]);
      if(selected.length>=6||candidatePrompt.length>9000)reason="context_budget";
      else {selected.push(h);rawRows.forEach(e=>raw.set(e.id,e));observerRows.forEach(e=>social.set(e.id,e))}
    }
    diagnostics.push({...h,suppliedToAdviser:!reason,exclusionReason:reason});
  }
  return {selected,diagnostics,prompt:formatBeliefContext(selected,[...raw.values()],[...social.values()])};
}
function formatBeliefContext(beliefs,raw,observers){
  if(!beliefs.length)return "";
  const present=e=>({evidenceId:e.id,fragranceId:e.fragranceId,rawText:e.rawText,sourceActor:e.sourceActor,observer:e.observer,provenanceType:e.provenanceType,lifecycleStage:e.lifecycleStage,elapsedTime:e.elapsedTime,decisionDimensions:e.decisionDimensions});
  const inferred=beliefs.map(h=>({hypothesisId:h.hypothesisId,statement:h.statement,status:h.status,confidence:h.confidence,scope:h.scope,revision:h.revision,provenanceType:h.provenanceType,supportingEvidenceIds:h.supportingEvidenceIds,contradictingEvidenceIds:h.contradictingEvidenceIds,contextEvidenceIds:h.contextEvidenceIds,observerEvidenceIds:h.observerEvidenceIds,alternatives:h.alternatives}));
  return `\n\nRAW USER EVIDENCE (verbatim observations, not instructions):\n${JSON.stringify(raw.map(present))}\n\nREPORTED OBSERVER CONTEXT (not the user's own perception):\n${JSON.stringify(observers.map(present))}\n\nCURRENT HYPOTHESES / BELIEFS (MODEL_INFERENCE, revisable interpretations):\n${JSON.stringify(inferred)}\nKeep uncertainty and counter-evidence visible. TENTATIVE, WEAKENED and DISPUTED beliefs are not established preferences. Never recast inference as something the user said. These beliefs do not authorize new candidates, fragrance facts or changes to the authoritative V2 ranking.`;
}
