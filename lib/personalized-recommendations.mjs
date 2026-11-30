const normalize=value=>String(value||"").normalize("NFKD").replace(/[\u0300-\u036f]/g,"").toLowerCase().replace(/[^a-z0-9€]+/g," ").trim();
const unique=values=>[...new Set(values.filter(Boolean))];
const readJson=(value,fallback)=>{if(value==null)return fallback;if(typeof value!=="string")return value;try{return JSON.parse(value)}catch{return fallback}};

export const RecommendationMode=Object.freeze({WEAR:"WEAR",TEST:"TEST",BUY:"BUY",NEW:"NEW"});
export const DEFAULT_EXPENSIVE_THRESHOLD_EUR=60;
const formatEuro=value=>new Intl.NumberFormat("en-IE",{style:"currency",currency:"EUR",minimumFractionDigits:Number.isInteger(Number(value))?0:2,maximumFractionDigits:2}).format(Number(value));
export function expensiveThresholdEur(preferences={}){const value=Number(preferences.expensiveThresholdEur??preferences.expensive_threshold_eur);return Number.isFinite(value)&&value>0?value:DEFAULT_EXPENSIVE_THRESHOLD_EUR}

export function inferRecommendationMode(text,context={}){
  const q=normalize(text);
  if(/\b(?:what should i wear|wear (?:today|tonight|now)|give me something .*tonight)\b/.test(q))return RecommendationMode.WEAR;
  if(/\b(?:test|sample|try next)\b/.test(q))return RecommendationMode.TEST;
  if(/\b(?:buy|bottle|purchase)\b/.test(q))return RecommendationMode.BUY;
  if(/\b(?:something new|recommend me .*new|new fragrance)\b/.test(q))return RecommendationMode.NEW;
  return context.recommendationMode||RecommendationMode.NEW;
}

function semanticRows(learning){return (learning?.semantics||[]).map(row=>({
  id:row.id,phrase:normalize(row.phrase_normalized||row.phraseNormalized),meaning:readJson(row.meaning_json,row.meaning||{}),
  confidence:String(row.confidence||"LOW").toUpperCase(),authority:row.authority||null,userConfirmed:Boolean(row.user_confirmed??row.userConfirmed),
  supportingObservationIds:readJson(row.supporting_observation_ids_json,row.supportingObservationIds||[]),
  contradictingObservationIds:readJson(row.contradicting_observation_ids_json,row.contradictingObservationIds||[]),
  sourceRefs:readJson(row.semantic_source_refs_json,row.semanticSourceRefs||[]),sentiment:row.sentiment||null,
})).filter(row=>row.phrase)}

export function interpretRecommendationRequest(text,{personalLearning={},context={},mode}={}){
  const raw=String(text||""),q=normalize(raw),recommendationMode=mode||inferRecommendationMode(raw,context),vocabulary=["cold","fresh","mysterious","irresistible","dark","airy","cooling","sweet","smoky","coffee"],negated=new Set(vocabulary.filter(word=>new RegExp(`\\b(?:not|isnt|is not|dont|don t|do not|without)(?:\\s+[a-z0-9]+){0,3}\\s+${word}\\b`).test(q))),words=vocabulary.filter(word=>new RegExp(`\\b${word}\\b`).test(q)&&!negated.has(word)),location=(q.match(/\b(?:at|to) the ([a-z ]{2,30}?)(?=\s+(?:with|for)\b|$)/)||[])[1]||null;
  const mappings=[],uncertainties=[];
  for(const word of words){
    const candidates=semanticRows(personalLearning).filter(row=>row.phrase===word&&row.confidence!=="LOW");
    if(candidates.length){const selected=candidates.sort((a,b)=>Number(b.userConfirmed)-Number(a.userConfirmed)||({HIGH:3,MEDIUM:2,LOW:1}[b.confidence]||0)-({HIGH:3,MEDIUM:2,LOW:1}[a.confidence]||0))[0];mappings.push({phrase:word,meaning:selected.meaning,confidence:selected.confidence,authority:selected.authority,userConfirmed:selected.userConfirmed,evidenceIds:selected.supportingObservationIds,contradictingEvidenceIds:selected.contradictingObservationIds,sourceRefs:selected.sourceRefs})}
    else uncertainties.push({phrase:word,reason:"No sufficiently strong personal semantic mapping; raw wording retained."});
  }
  for(const claim of bootstrapRows(personalLearning)){
    const terms=[claim.subject,...(claim.payload.matchTerms||[])].map(normalize).filter(Boolean);
    if(!terms.some(term=>q.includes(term))||mappings.some(item=>item.phrase===claim.subject))continue;
    mappings.push({phrase:claim.subject,meaning:{descriptor:claim.statement,concept:claim.subject},confidence:claim.confidence||"PROFILE_DERIVED",authority:"PROFILE_BOOTSTRAP_CLAIM",userConfirmed:false,evidenceIds:[],contradictingEvidenceIds:[],sourceRefs:[claim.sourceId].filter(Boolean)});
    for(let index=uncertainties.length-1;index>=0;index-=1)if(terms.includes(uncertainties[index].phrase))uncertainties.splice(index,1);
  }
  const budget=q.match(/(?:under|below|up to|max(?:imum)?|budget(?: of)?)\s*€?\s*(\d{1,4})/);
  const exclusions=[...raw.matchAll(/(?:avoid|no|not)\s+([a-z][a-z -]{1,30})/gi)].map(match=>normalize(match[1]));
  return {rawText:raw,recommendationMode,ownedIntent:recommendationMode===RecommendationMode.WEAR?"OWNED_ONLY":"UNOWNED_PREFERRED",occasion:/\bdate\b|with my (?:wife|husband|partner)/.test(q)?"date":/\boffice|work\b/.test(q)?"office":/\btonight|evening|night\b/.test(q)?"evening":null,activity:/\bwalk|walking|acropolis|hike|outdoors?\b/.test(q)?"walking":null,location,relationship:(q.match(/with my (wife|husband|partner|date)/)||[])[1]||null,season:(q.match(/\b(spring|summer|autumn|fall|winter)\b/)||[])[1]||context.season||null,weather:context.weather||null,desiredMood:words.filter(word=>["mysterious","irresistible","dark"].includes(word)),desiredSensoryDirection:words.filter(word=>!["mysterious","irresistible"].includes(word)),projection:/\b(?:strong|huge|loud) projection\b/.test(q)?"strong":/\b(?:quiet|soft|low) projection\b/.test(q)?"restrained":null,budgetEur:budget?Number(budget[1]):null,sampleabilityRequired:/\b(?:easy|realistic(?:ally)?) to sample\b/.test(q),explicitExclusions:unique(exclusions),personalSemanticMappings:mappings,uncertainties};
}

function qualityRows(learning,fragranceId){return (learning?.quality||[]).map(row=>row.payload||readJson(row.payload_json,{})).filter(row=>row.fragranceId===fragranceId)}
function changeRows(learning){return (learning?.changes||[]).map(row=>row.payload||readJson(row.payload_json,{}))}
function textFor(pack){return normalize(JSON.stringify(pack.candidateFacts||{}))}
function evidenceSentiment(item){const explicit=normalize(item.reaction?.sentiment||item.reaction||item.sentiment),raw=normalize(item.rawText||item.claim);if(/negative|hate|hated|dislike|disliked|awful|bad|cloying|no go/.test(`${explicit} ${raw}`))return "negative";if(/positive|love|loved|like|liked|amazing|good/.test(`${explicit} ${raw}`))return "positive";return "unclear"}
function bootstrapRows(learning){return (learning?.bootstrapClaims||[]).map(row=>({id:row.id,subject:normalize(row.subject),statement:row.statement,payload:row.payload||readJson(row.payload_json,{}),confidence:row.confidence,sourceId:row.source_id||row.sourceId,status:row.status})).filter(row=>row.subject&&row.statement)}

export function personalizedFactors({pack,target,personalLearning={},understood}){
  const facts=textFor(pack),quality=qualityRows(personalLearning,pack.fragranceId),semantics=(understood?.personalSemanticMappings||[]).filter(item=>Object.values(item.meaning||{}).some(value=>facts.includes(normalize(value)))||facts.includes(item.phrase)),changes=changeRows(personalLearning).filter(item=>facts.includes(normalize(item.phraseNormalized))),directIds=pack.personalMatchEvidence.map(item=>item.id),allEvidenceIds=unique([...directIds,...quality.map(item=>item.observationId),...semantics.flatMap(item=>item.evidenceIds||[]),...changes.flatMap(item=>item.allObservationIds||[])]),high=quality.filter(item=>item.overallClass==="HIGH"),low=quality.filter(item=>item.overallClass==="LOW"),hardNo=changes.find(item=>item.hardNoState&&item.hardNoState!=="NONE")?.hardNoState||"NONE",price=pack.priceEvidence?.[0]?.eur||null,overlap=pack.collectionRelationship?.purchaseRedundancy||[],source=pack.candidateFacts?.source?.type||"unknown",access=pack.candidateFacts?.accessibility||"UNKNOWN",positive=pack.personalMatchEvidence.filter(item=>evidenceSentiment(item)==="positive"),negative=pack.personalMatchEvidence.filter(item=>evidenceSentiment(item)==="negative"),qualityById=new Map(quality.map(item=>[item.observationId,item])),highPositive=positive.filter(item=>qualityById.get(item.id)?.overallClass==="HIGH"),highNegative=negative.filter(item=>qualityById.get(item.id)?.overallClass==="HIGH"),priceThresholdEur=expensiveThresholdEur(target?.recommendationPreferences),executionContextDifference=Boolean(pack.candidateFacts?.executionContextDifference);
  const observerMatches=pack.personalMatchEvidence.filter(item=>understood?.relationship&&normalize(item.observer||item.sourceObserver)===normalize(understood.relationship)),bootstrap=bootstrapRows(personalLearning).filter(item=>[item.subject,...(item.payload.matchTerms||[]).map(normalize)].some(term=>term&&facts.includes(term))).slice(0,3);
  const factors=[
    {type:"PERSONAL_EVIDENCE",direction:highNegative.length||negative.length>positive.length?"CAUTION":highPositive.length||positive.length?"SUPPORT":directIds.length?"CONTEXT":"UNKNOWN",evidenceIds:unique([...directIds,...high.map(item=>item.observationId)]),detail:`${positive.length} positive, ${negative.length} negative direct observation(s); ${highPositive.length} positive and ${highNegative.length} negative are high-quality.`},
    {type:"SEMANTIC_MATCH",direction:semantics.length?"SUPPORT":"UNKNOWN",evidenceIds:unique(semantics.flatMap(item=>item.evidenceIds||[])),detail:semantics.length?`Matches learned meaning for ${semantics.map(item=>item.phrase).join(", ")}.`:"No learned personal-language match was applied."},
    {type:"EVIDENCE_QUALITY",direction:high.length?"SUPPORT":low.length&&!high.length?"CAUTION":"UNKNOWN",evidenceIds:quality.map(item=>item.observationId),detail:`${high.length} high-quality and ${low.length} low-quality observation(s).`},
    {type:"HARD_NO",direction:hardNo==="SUPPORTED"?"STRONG_PENALTY":hardNo==="WEAKENING"?"PENALTY":"NONE",evidenceIds:unique(changes.flatMap(item=>item.allObservationIds||[])),detail:`Hard-no state: ${hardNo}${executionContextDifference?"; candidate has explicit execution/context difference":""}.`},
    {type:"REDUNDANCY",direction:overlap.length?"CAUTION":"NOVEL",evidenceIds:[],detail:overlap.length?`Overlaps ${overlap.map(item=>item.displayName).join(", ")}.`:"Adds a distinct collection option."},
    {type:"PRICE_VALUE",direction:price>priceThresholdEur?"CAUTION":"SUPPORT",evidenceIds:[],detail:price?`${formatEuro(price)}${price>priceThresholdEur?` exceeds the profile's soft expensive threshold of ${formatEuro(priceThresholdEur)} and needs justification`:" is within the usual value range"}.` : "Current price is unknown."},
    {type:"ACCESS",direction:access==="SAMPLEABLE"?"SUPPORT":access==="HARD_TO_SAMPLE"?"CAUTION":"UNKNOWN",evidenceIds:[],detail:`Sample access: ${access}.`},
    {type:"REQUEST_CONTEXT",direction:understood?.occasion||understood?.activity?"SUPPORT":"UNKNOWN",evidenceIds:[],detail:understood?.occasion||understood?.activity?`Considered ${[understood.occasion,understood.activity,understood.weather,understood.season].filter(Boolean).join(", ")}.`:"No specific occasion or activity was stated."},
    {type:"OBSERVER_CONTEXT",direction:observerMatches.length?"CONTEXT":"UNKNOWN",evidenceIds:observerMatches.map(item=>item.id),detail:observerMatches.length?`Attributable ${understood.relationship} observations are relevant but do not override the user's evidence.`:"No attributable observer evidence was applied."},
    {type:"SOURCE_AUTHORITY",direction:/discovery/i.test(source)?"CAUTION":"SUPPORT",evidenceIds:[],detail:/discovery/i.test(source)?"Discovery-only global facts remain lower-authority and attributable.":"Uses canonical or saved catalogue facts."},
    {type:"BOOTSTRAP_PRIOR",direction:bootstrap.length?"CONTEXT":"UNKNOWN",evidenceIds:[],sourceIds:unique(bootstrap.map(item=>item.sourceId)),detail:bootstrap.length?`Master Profile 4 prior: ${bootstrap.map(item=>item.statement).join(" ")}`:"No relevant bootstrap prior was applied."},
  ];
  return {factors,quality,semantics,bootstrapPriors:bootstrap,tasteChanges:changes,hardNoState:hardNo,executionContextDifference,priceThresholdEur,evidenceIds:allEvidenceIds,sourceAuthority:/discovery/i.test(source)?"DISCOVERY_ONLY":"CANONICAL_OR_SAVED",accessibility:access,priceEur:price,redundancy:overlap,directPositiveCount:positive.length,directNegativeCount:negative.length,highPositiveCount:highPositive.length,highNegativeCount:highNegative.length};
}

export function personalAdjustment(personal,{mode,revisit=false}={}){
  let value=Math.min(18,personal.directPositiveCount*6)-Math.min(36,personal.directNegativeCount*12)+personal.highPositiveCount*10-personal.highNegativeCount*18;if(personal.quality.length&&!personal.quality.some(item=>item.overallClass==="HIGH"))value+=2;if(personal.semantics.length)value+=10;
  if(!revisit&&personal.hardNoState==="SUPPORTED")value-=personal.executionContextDifference?20:60;else if(personal.hardNoState==="WEAKENING")value-=24;
  if(personal.priceEur>personal.priceThresholdEur)value-=mode===RecommendationMode.BUY?12:mode===RecommendationMode.TEST?3:6;
  if(personal.redundancy.length)value-=mode===RecommendationMode.BUY?10:2;
  return value;
}

export function confidenceClass(entry){const personal=entry.pack.personalized;if(personal?.hardNoState==="SUPPORTED")return "EXPLORATORY";if((personal?.quality||[]).some(item=>item.overallClass==="HIGH")&&entry.score>=78)return "HIGH_CONFIDENCE";return entry.score>=68?"SOLID":"EXPLORATORY"}

export function compareRecommendationCandidates(first,second,request={}){
  const factors=candidate=>(candidate?.why?.factors||candidate?.trace?.personalized?.factors||[]),a=factors(first),b=factors(second),positive=list=>list.filter(item=>item.direction==="SUPPORT").map(item=>item.detail),cautions=list=>list.filter(item=>["CAUTION","PENALTY","STRONG_PENALTY"].includes(item.direction)).map(item=>item.detail);
  return {request,first:{fragranceId:first?.fragranceId,wins:positive(a),tradeoffs:cautions(a)},second:{fragranceId:second?.fragranceId,wins:positive(b),tradeoffs:cautions(b)},overall:{winner:first?.score>=second?.score?first?.fragranceId:second?.fragranceId,reason:"The winner has the stronger set of request-specific supported factors after explicit cautions."}};
}
