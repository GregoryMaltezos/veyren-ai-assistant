const NORMALIZE = value => String(value || "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9€]+/g, " ").trim();
const TOKENS = value => new Set(NORMALIZE(value).split(/\s+/).filter(Boolean));
const uid = prefix => `${prefix}_${Math.random().toString(36).slice(2, 10)}`;

import { Provenance, normalizeEvidence, evidenceExclusionReason } from "./personal-evidence.mjs";
import { RecommendationMode, inferRecommendationMode, interpretRecommendationRequest, personalizedFactors, personalAdjustment, confidenceClass, compareRecommendationCandidates } from "./personalized-recommendations.mjs";
import { AdviceIntent, classifyAdviceIntent, buildComparisonExplanation, buildProfileExplanation } from "./advice-intent.mjs";
export { Provenance } from "./personal-evidence.mjs";
export { RecommendationMode, inferRecommendationMode, interpretRecommendationRequest, compareRecommendationCandidates } from "./personalized-recommendations.mjs";

export function routeIntent(text){
  const q=NORMALIZE(text);
  const classified=classifyAdviceIntent(text);
  if(classified===AdviceIntent.RECOMMENDATION)return "recommendation";
  if(classified===AdviceIntent.WEAR_SELECTION)return "wear_selection";
  if(classified===AdviceIntent.EXPLANATION)return "explanation";
  if(classified===AdviceIntent.COMPARISON)return "comparison";
  if(classified===AdviceIntent.PROFILE_INTERPRETATION)return "taste_analysis";
  if(classified===AdviceIntent.AMBIGUOUS_MIXED)return "ambiguous_mixed";
  if(/opinion.*(?:me|taste)|think.*(?:me|taste)|analy[sz]e.*taste|fragrance taste/.test(q))return "taste_analysis";
  if(/wore|wear report|smelled|tested|on my skin|i (?:liked|loved|hated|disliked)/.test(q))return "reaction_logging";
  if(/compare|versus| vs /.test(` ${q} `))return "comparison";
  if(/what should i wear|wear today|wear tonight|give me something .*tonight/.test(q))return "wear_selection";
  if(/what should i (?:test|sample)|recommend.*(?:test|sample)|something to (?:test|sample)/.test(q))return "recommendation";
  if(/buy|bottle|recommend|looking for|would like|want (?:a|frags|fragrance)|under €?\d+/.test(q))return "recommendation";
  if(/notes|price|release|who makes|lookup|find/.test(q))return "fragrance_lookup";
  return "open_conversation";
}

function budgetNear(text, topic){
  const q=NORMALIZE(text), re=new RegExp(`${topic}[\\s\\S]{0,100}?(?:under|below|up to|max|≤)\\s*€?\\s*(\\d{2,3})`,"i");
  const forward=q.match(re); if(forward)return Number(forward[1]);
  const reverse=q.match(new RegExp(`(?:under|below|up to|max|≤)\\s*€?\\s*(\\d{2,3})[\\s\\S]{0,50}?${topic}`,"i"));
  if(reverse)return Number(reverse[1]);const anywhere=q.match(/(?:under|below|up to|max|budget(?: of)?)\s*€?\s*(\d{2,3})/);return anywhere?Number(anywhere[1]):undefined;
}

function taskFrom(topic,text,previous){
  const smoke=topic==="smoke", coffee=topic==="coffee", budget=budgetNear(text,smoke?"smok\\w*":coffee?"(?:coffee|cafe)":"(?:office|night|cold|mist)") ?? previous?.budget;
  const recommendationMode=inferRecommendationMode(text,{recommendationMode:previous?.recommendationMode});
  return {id:previous?.id||uid("task"),intent:"recommendation",deliverable:"separate_bottle",topic,budget,recommendationMode,rawText:text,
    seasonContext:/fall|autumn/.test(NORMALIZE(text))?"fall":previous?.seasonContext,
    occasionContext:[...new Set([...(previous?.occasionContext||[]),...(/office/.test(NORMALIZE(text))?["office"]:[]),...(/night out|nights out|nightlife/.test(NORMALIZE(text))?["night_out"]:[])])],
    positiveReferences:[...new Set([...(previous?.positiveReferences||[]),...(/fyfx|fan your flames x/.test(NORMALIZE(text))?["nishane-fan-your-flames-x"]:[])])],
    negativeReferences:[...new Set([...(previous?.negativeReferences||[]),...(/musamam black intense/.test(NORMALIZE(text))?["lattafa-musamam-black-intense"]:[])])],
    explicitPreferences:[...new Set([...(previous?.explicitPreferences||[]),...(smoke?["recognizable smoke"]:coffee?["coffee role"]:topic==="cold_air"?["physical iced mist","cooling hydration"]:topic==="coastal"?["coastal or marine atmosphere"]:topic==="office"?["office role"]:topic==="night_out"?["night out role"]:[]),...(/air|airy|breathable|oxygen|ventilat/.test(NORMALIZE(text))?["air around composition"]:[])])],
    explicitAvoidances:[...new Set([...(previous?.explicitAvoidances||[]),...(/not dry|dry.*no go|dryness.*no/.test(NORMALIZE(text))?["dryness"]:[])])],status:"active"};
}

export function updateTaskLedger(previous,text){
  const ledger={tasks:(previous?.tasks||[]).map(x=>({...x})),updatedAt:new Date().toISOString(),responseScopeTaskIds:[],lastFocusedTaskIds:[...(previous?.lastFocusedTaskIds||[])]},q=NORMALIZE(text);
  if(["explanation","taste_analysis","ambiguous_mixed","comparison"].includes(routeIntent(text)))return {...ledger,responseScopeTaskIds:[],lastFocusedTaskIds:[...(previous?.lastFocusedTaskIds||[])]};
  const wantsSmoke=/smok|fyfx|fan your flames x/.test(q), wantsCoffee=/coffee|cafe/.test(q), wantsCold=/\b(?:cold|icy|iced|freezing|chilly|cooling|hydrating|air conditioning)\b/.test(q), wantsCoastal=/\b(?:coastal|coastline|marine|ocean|seaside)\b/.test(q);
  const focused=[];
  const upsert=topic=>{const i=ledger.tasks.findIndex(x=>x.topic===topic&&x.status==="active"),next=taskFrom(topic,text,i>=0?ledger.tasks[i]:undefined);if(i>=0)ledger.tasks[i]=next;else ledger.tasks.push(next);focused.push(next.id)};
  const removing=/\b(forget|remove|drop|cancel)\b/.test(q);
  if(removing){
    const topics=[/smok/.test(q)&&"smoke",/(?:coffee|cafe)/.test(q)&&"coffee",/\b(?:cold|icy|iced)\b/.test(q)&&"cold_air"].filter(Boolean);
    for(const task of ledger.tasks)if(topics.includes(task.topic))task.status="removed";
    ledger.turnRelation="REMOVE_TASK";ledger.lastFocusedTaskIds=[];return ledger;
  }
  if(wantsSmoke)upsert("smoke"); if(wantsCoffee)upsert("coffee"); if(wantsCold)upsert("cold_air"); if(wantsCoastal)upsert("coastal");
  const recommendationIntent=["recommendation","comparison"].includes(routeIntent(text));
  const asksForGeneralChoice=/\b(?:next bottle|what should i buy|decide what i should buy|help me decide what i should buy|recommend(?:ation)?(?:s)? for me)\b/.test(q)||classifyAdviceIntent(text)===AdviceIntent.RECOMMENDATION;
  if(!focused.length&&recommendationIntent&&asksForGeneralChoice)upsert("next_bottle");
  if(!focused.length&&routeIntent(text)==="wear_selection")upsert("wear_selection");
  if(!focused.length&&recommendationIntent&&/\b(?:test|sample|something new|recommend me .*new)\b/.test(q))upsert(/\b(?:test|sample)\b/.test(q)?"test_next":"next_bottle");
  const hasThematicTask=ledger.tasks.some(t=>["smoke","coffee","cold_air"].includes(t.topic)&&t.status==="active");
  if(!hasThematicTask&&/(?:one|something|fragrance|frag).{0,30}office|for (?:the )?office/.test(q))upsert("office");
  if(!hasThematicTask&&/(?:one|something|fragrance|frag).{0,30}night(?:s)? out|for fall night(?:s)? out/.test(q))upsert("night_out");
  const active=ledger.tasks.filter(x=>x.status==="active");
  const explicitBoth=/\b(both|recommendations for both)\b|what happened to.*coffee/.test(q);
  const pairedRoles=/\bone\b[\s\S]{0,60}\boffice\b[\s\S]{0,80}\bone\b[\s\S]{0,60}\bnight/.test(q);
  const constraintFollowUp=/\b(fall|autumn|office|night(?:s)? out|nightlife|not dry|dry.*no go|avoid dry|dont want dry|under\s*\d+)\b/.test(q)||/^(and|also|but)\b/.test(q);
  let scoped=focused.length?active.filter(t=>focused.includes(t.id)):
    explicitBoth||pairedRoles?active.filter(t=>t.topic==="smoke"||t.topic==="coffee"):
    constraintFollowUp?active.filter(t=>ledger.lastFocusedTaskIds.includes(t.id)):[];
  const bareBudget=q.match(/(?:under|below|up to|max)\s*\??\s*(\d{2,3})/);
  if(!focused.length&&bareBudget&&scoped.length===1)scoped[0].budget=Number(bareBudget[1]);
  if(scoped.length&&/\b(fall|autumn)\b/.test(q))for(const task of scoped)task.seasonContext="fall";
  if(scoped.length&&/\boffice\b/.test(q))for(const task of scoped)task.occasionContext=[...new Set([...(task.occasionContext||[]),"office"])];
  if(scoped.length&&/\b(night out|nights out|nightlife)\b/.test(q))for(const task of scoped)task.occasionContext=[...new Set([...(task.occasionContext||[]),"night_out"])];
  if(scoped.length&&/\b(not dry|dry might be a no go|dry(?:ness)? is a no go|avoid dry|dont want dry)\b/.test(q))for(const task of scoped)task.explicitAvoidances=[...new Set([...(task.explicitAvoidances||[]),"dryness"])];
  if(explicitBoth){for(const t of ledger.tasks)if(t.topic==="smoke"||t.topic==="coffee")t.status="active"}
  ledger.responseScopeTaskIds=scoped.map(t=>t.id);
  ledger.lastFocusedTaskIds=[...ledger.responseScopeTaskIds];
  const previousTopics=new Set((previous?.tasks||[]).filter(t=>t.status==="active").map(t=>t.topic));
  ledger.turnRelation=focused.some(id=>{const task=ledger.tasks.find(t=>t.id===id);return task&&!previousTopics.has(task.topic)})?(previousTopics.size?"ADD_TASK":"NEW_TASK"):focused.length?"REFINE_TASK":explicitBoth?"REVISIT_TASK":"FOLLOW_UP";
  return ledger;
}

export function evidenceFromEvent(event){
  return normalizeEvidence(event);
}

export function buildEvidenceStore(events=[]){
  const evidence=events.map(evidenceFromEvent);
  const userEvidence=evidence.filter(e=>evidenceExclusionReason(e)===null);
  return {all:evidence,userEvidence,excluded:evidence.filter(e=>evidenceExclusionReason(e)!==null).map(e=>({evidence:e,reason:evidenceExclusionReason(e)})),suggestions:evidence.filter(e=>e.provenanceType===Provenance.ASSISTANT_SUGGESTION)};
}

export function buildTargets(ledger,evidenceStore,context={}){
  const active=ledger.tasks.filter(t=>t.status==="active"), scoped=Array.isArray(ledger.responseScopeTaskIds)?active.filter(t=>ledger.responseScopeTaskIds.includes(t.id)):active;
  return scoped.map(task=>({taskId:task.id,topic:task.topic,budget:task.budget,seasonContext:task.seasonContext,recommendationMode:task.recommendationMode||RecommendationMode.NEW,recommendationPreferences:context.recommendationPreferences||{},revisit:/\brevisit|try again|reconsider\b/.test(NORMALIZE(task.rawText||"")),
    occasionContext:task.occasionContext,positiveReferences:task.positiveReferences,negativeReferences:task.negativeReferences,
    required:task.topic==="smoke"?["perceptible smoke"]:task.topic==="coffee"?["perceptible coffee"]:task.topic==="cold_air"?["physical cooling or iced-mist evidence"]:task.topic==="coastal"?["coastal or marine atmosphere"]:task.topic==="office"?["credible office suitability"]:task.topic==="night_out"?["credible night-out suitability"]:["overall personal suitability and collection value"],preferred:task.explicitPreferences,
    avoid:[...task.explicitAvoidances,...(task.topic==="smoke"?["target-only smoke claims"]:task.topic==="coffee"?["redundant sweet coffee gourmand"]:task.topic==="cold_air"?["generic freshness presented as cold","mineral marine punishment","detergent musk"]:task.topic==="coastal"&&/without (?:leaning|relying) (?:too hard )?on mineral|without (?:heavy )?(?:mineral|ambergris)/.test(NORMALIZE(task.rawText||""))?["prominent mineral or ambergris effects"]:["invented seasonal smell preferences"])],
    evidenceIds:evidenceStore.userEvidence.map(e=>e.id)}));
}

export function assessInformationSufficiency({targets=[],fragrances=[],evidenceStore,context={}}){
  const owned=fragrances.filter(f=>f?.status==="Owned");
  const persistentProfileAvailable=Boolean(context.profileAvailable||owned.length||evidenceStore?.userEvidence?.length);
  const assessments=targets.map(target=>{
    if(target.topic!=="next_bottle")return{taskId:target.taskId,sufficient:true,missingMaterialConstraint:null,clarificationQuestion:null};
    if(persistentProfileAvailable)return{taskId:target.taskId,sufficient:true,missingMaterialConstraint:null,clarificationQuestion:null};
    return {taskId:target.taskId,sufficient:false,missingMaterialConstraint:"no persistent taste or collection context is available",clarificationQuestion:"What role should this next bottle fill for you?"};
  });
  return {sufficient:assessments.every(item=>item.sufficient),assessments,clarificationQuestion:assessments.find(item=>!item.sufficient)?.clarificationQuestion||null};
}

export function resolveReferences(target,fragrances,evidenceStore){
  const byId=new Map(fragrances.map(f=>[f.id,f]));
  const resolve=(id,polarity)=>({id,polarity,fragrance:byId.get(id)||null,userEvidence:evidenceStore.userEvidence.filter(e=>e.subjectId===id)});
  return {positive:target.positiveReferences.map(id=>resolve(id,"positive")),negative:target.negativeReferences.map(id=>resolve(id,"negative"))};
}

function fieldText(f){return NORMALIZE([f.brand,f.name,f.scene,f.family,...(f.notes||[]),f.lifecycle,f.performance,f.verdict,f.risk].join(" "))}
function structuredText(f){return NORMALIZE([...(f.notes||[]),f.lifecycle].join(" "))}
function retrievalLanes(target,f){
  const notes=new Set((f.notes||[]).map(NORMALIZE)), lifecycle=NORMALIZE(f.lifecycle), scene=NORMALIZE(f.scene), all=fieldText(f), lanes=[];
  const has=(...values)=>values.some(value=>notes.has(value));
  if(target.topic==="smoke"){
    const direct=has("smoke","smoky","ash","char","embers")||/\b(smoke|smoky|ash|charred?|embers)\b/.test(lifecycle);
    if(direct)lanes.push("explicit smoke or ash");
    if(!direct&&/\b(smoke|smoky|ash|charred?|embers)\b/.test(scene))lanes.push("scene-described smoke, unverified");
    if(has("birch","birch tar","cade","burnt wood","charred woods")||/\b(birch|cade|burnt wood|charred wood)\b/.test(lifecycle))lanes.push("birch, cade or burnt wood");
    if(has("incense","olibanum","frankincense")&&/\b(atmosphere|air|smoke|incense|resin)\b/.test(`${scene} ${lifecycle}`))lanes.push("atmospheric incense");
    if(has("tobacco","tobacco leaf","black tobacco")&&(direct||/\b(smoky|smoke|char|embers)\b/.test(`${scene} ${lifecycle}`)))lanes.push("smoky tobacco");
    if((has("woods","wood","cedar","fir","resin","agarwood")||/\bwoods?\b/.test(lifecycle))&&direct)lanes.push("smoky woods");
    if(direct&&has("mint","juniper","eucalyptus","citrus","aromatic notes","green notes"))lanes.push("smoke with aromatic or fresh contrast");
    if(direct&&has("coconut","cream","milk","tonka bean","suede","cashmeran"))lanes.push("smoke with soft or creamy contrast");
  }else if(target.topic==="coffee"){
    const coffee=has("coffee","arabica coffee","roasted coffee","coffee blossom")||/\b(coffee|arabica|cafe)\b/.test(lifecycle);
    if(coffee&&(/\bcoffee\b/.test(scene)||/\b(coffee|arabica)\b/.test(lifecycle)))lanes.push("coffee dominant");
    if(coffee&&has("vanilla","caramel","cocoa","praline","chocolate","sugar"))lanes.push("coffee gourmand");
    if(coffee&&has("mint","citrus","bergamot","aromatic notes","green notes"))lanes.push("coffee with aromatic or fresh contrast");
    if(coffee&&(has("cinnamon","cardamom","pepper","woods","cedar","sandalwood")||/\b(spice|woods?)\b/.test(lifecycle)))lanes.push("coffee with spice or woods");
    if(coffee&&!lanes.length)lanes.push("coffee as a supporting accord");
  }else if(target.topic==="coastal"){
    if(hasExactMaterial(f,"coastal"))lanes.push("coastal or marine identity");
  }else if(["next_bottle","wear_selection","test_next"].includes(target.topic))lanes.push("eligible personal catalogue candidate");
  else if(hasExactMaterial(f,target.topic))lanes.push(target.topic);
  return [...new Set(lanes)];
}
function hasExactMaterial(f,kind){
  const notes=new Set((f.notes||[]).map(NORMALIZE)), text=fieldText(f);
  if(kind==="smoke")return ["smoke","smoky","ash","tobacco","tobacco leaf","black tobacco","incense","char","charred woods","embers"].some(n=>notes.has(n))||/\b(smoke|smoky|ash|tobacco|incense|char|charred|embers)\b/.test(text);
  if(kind==="coffee")return ["coffee","arabica coffee","roasted coffee","coffee blossom"].some(n=>notes.has(n))||/\b(coffee|arabica|cafe)\b/.test(text);
  if(kind==="cold_air")return ["mint","eucalyptus","camphor","menthol","juniper","aldehydes","ice","snow"].some(n=>notes.has(n))||/\b(iced|icy|cooling|cold air|air conditioning|snow|freezing|menthol)\b/.test(text);
  if(kind==="coastal")return ["marine","ocean","sea","aquatic","salt","sea salt","seaweed","algae"].some(n=>notes.has(n))||/\b(marine|ocean|coast|coastal|seaside|sea spray|sea air|salt water|aquatic)\b/.test(text);
  if(kind==="office")return /\b(office|work|professional|daytime|versatile|quiet|easy to wear)\b/.test(text)||Number(f.score)>=78;
  return /\b(night|evening|date|bar|club|after dark|cinema)\b/.test(text)||Number(f.score)>=82;
}

export function retrieveCandidates(target,fragrances){
  const eligible=target.recommendationMode===RecommendationMode.WEAR?f=>f.status==="Owned":f=>f.status!=="Owned"&&f.status!=="Passed";
  const hasProfileScope=target.topic==="next_bottle"&&fragrances.some(f=>typeof f.profileSaved==="boolean");
  return fragrances.filter(f=>eligible(f)&&f.id&&f.brand&&f.name)
    .filter(f=>!hasProfileScope||f.profileSaved)
    .filter(f=>target.budget===undefined||Number(f.price)>0&&Number(f.price)<=target.budget)
    .map(f=>({...f,retrievalLanes:retrievalLanes(target,f)})).filter(f=>f.retrievalLanes.length)
    .map(f=>({...f,retrievedForTaskId:target.taskId}));
}

export function buildCandidatePack(target,candidate,evidenceStore,owned=[],personalLearning={},understood=null){
  const personal=evidenceStore.userEvidence.filter(e=>e.subjectId===candidate.id), claims=(candidate.claims||[]).map(c=>({value:c.value,source:c.source||"catalogue",confidence:c.confidence??50}));
  const facts=NORMALIZE([candidate.scene,candidate.family,...(candidate.notes||[]),candidate.lifecycle,candidate.performance,candidate.verdict].join(" "));
  const notes=new Set((candidate.notes||[]).map(NORMALIZE)), lifecycle=NORMALIZE(candidate.lifecycle), lifecycleKnown=!!candidate.lifecycle&&!/^(?:not documented|official materials known|unknown)/i.test(candidate.lifecycle);
  const directSmoke=["smoke","smoky","ash","char","embers"].some(x=>notes.has(x))||/\b(smoke|smoky|ash|charred?|embers)\b/.test(lifecycle);
  const directCoffee=["coffee","arabica coffee","roasted coffee","coffee blossom"].some(x=>notes.has(x))||/\b(coffee|arabica|cafe)\b/.test(lifecycle);
  const smokeRole=directSmoke&&lifecycleKnown&&/\b(smoke|smoky|ash|charred?|embers)\b/.test(lifecycle);
  const coffeeRole=directCoffee&&lifecycleKnown&&/\b(coffee|arabica|cafe)\b/.test(lifecycle);
  const required=target.topic==="smoke"?["smoke presence","smoke role","density","air movement","sweetness texture","performance","current price"]:target.topic==="coffee"?["coffee presence","coffee role","density","sweetness texture","lifecycle","performance","current price"]:target.topic==="cold_air"?["physical cooling evidence","density","air movement","skin risk","current price"]:["task suitability","density","performance","current price"];
  const known={"smoke presence":directSmoke,"coffee presence":directCoffee,"physical cooling evidence":/\b(iced|icy|cooling|cold air|air conditioning|snow|menthol|mint|eucalyptus|camphor)\b/.test(facts),"smoke role":smokeRole,"coffee role":coffeeRole,density:/\b(dense|airy|airless|light|medium|heavy|breathable|transparent|thick|compressed)\b/.test(facts),"air movement":/\b(airy|air|moving|breathable|ventilated|transparent)\b/.test(facts),"sweetness texture":/\b(sweet|syrup|dry|gourmand|vanilla|caramel|praline|sugar)\b/.test(facts),performance:!!candidate.performance&&!/^unknown$/i.test(candidate.performance),lifecycle:lifecycleKnown,"current price":Number(candidate.price)>0,"skin risk":!!candidate.risk,"task suitability":true};
  const unknowns=required.filter(k=>!known[k]);
  const confidence=Math.max(10,Math.round(100*(required.length-unknowns.length)/required.length));
  const overlaps=owned.filter(o=>o.id!==candidate.id).map(o=>{const shared=(o.notes||[]).filter(n=>(candidate.notes||[]).map(NORMALIZE).includes(NORMALIZE(n)));return{fragranceId:o.id,displayName:`${o.brand} ${o.name}`,sharedNotes:shared}}).filter(x=>x.sharedNotes.length);
  const pack={taskId:target.taskId,fragranceId:candidate.id,collectionStatus:candidate.status,identity:{brand:candidate.brand,name:candidate.name,displayName:`${candidate.brand} ${candidate.name}`,url:candidate.url||null},
    priceEvidence:candidate.price?[{eur:Number(candidate.price),source:candidate.priceSource||"local reference",confidence:candidate.priceConfidence||40}]:[],
    candidateFacts:{notes:candidate.notes||[],scene:candidate.scene||null,family:candidate.family||null,lifecycle:candidate.lifecycle||null,performance:candidate.performance||null,source:{type:candidate.sourceType||"saved catalogue",url:candidate.sourceUrl||null,confidence:candidate.sourceConfidence||50},claims},retrievalLanes:candidate.retrievalLanes||[],taskEvidence:{directSmoke,directCoffee,smokeRole,coffeeRole,lifecycleKnown},
    experientialEvidence:personal.filter(e=>e.provenanceType===Provenance.USER_REACTION||e.provenanceType===Provenance.TESTED),personalMatchEvidence:personal,
    riskEvidence:candidate.risk?[{claim:candidate.risk,source:candidate.sourceType||"catalogue/personal record"}]:[],collectionRelationship:{tasteCompatibility:overlaps, purchaseRedundancy:target.recommendationMode===RecommendationMode.WEAR?[]:overlaps.filter(x=>x.sharedNotes.length>=Math.max(2,Math.ceil((candidate.notes||[]).length*.4)))},collectionOverlap:overlaps,unknowns,confidence};
  pack.candidateFacts.accessibility=candidate.accessibility||"UNKNOWN";pack.candidateFacts.executionContextDifference=Boolean(candidate.executionContextDifference||candidate.contextDifference||candidate.stageSpecificFit);pack.personalized=personalizedFactors({pack,target,personalLearning,understood});return pack;
}

export function critic(target,pack){
  const reasons=[], facts=NORMALIZE(JSON.stringify(pack.candidateFacts)), personal=NORMALIZE(JSON.stringify(pack.personalMatchEvidence)), risks=NORMALIZE(JSON.stringify(pack.riskEvidence));
  if(!pack.identity.brand||!pack.identity.name)reasons.push("missing identity");
  if(target.budget!==undefined&&!pack.priceEvidence.some(p=>p.eur<=target.budget))reasons.push("budget not verified");
  if(target.topic==="smoke"&&!/\b(smoke|smoky|ash|tobacco|incense|char|embers)\b/.test(facts))reasons.push("no smoke evidence");
  if(target.topic==="coffee"&&!/\b(coffee|arabica|cafe)\b/.test(facts))reasons.push("no coffee evidence");
  if(target.topic==="cold_air"&&!/\b(iced|icy|cooling|cold air|air conditioning|snow|freezing|menthol|mint|eucalyptus|camphor)\b/.test(facts))reasons.push("no physical cold evidence");
  if(target.topic==="coastal"&&!/\b(marine|ocean|coast|coastal|seaside|sea spray|sea air|salt water|aquatic|sea salt|seaweed|algae)\b/.test(facts))reasons.push("no explicit coastal or marine identity evidence");
  if(target.topic==="coastal"&&target.avoid.some(item=>/mineral or ambergris/i.test(item))&&/(?:strong|prominent|dominant|heavy|intense|overbearing)[\w\s-]{0,24}(?:mineral|ambergris)|(?:mineral|ambergris)[\w\s-]{0,24}(?:dominant|prominent|strong|heavy|intense|overbearing)/.test(`${facts} ${risks}`))reasons.push("explicitly prominent mineral or ambergris effects conflict with the request");
  if(target.avoid.includes("dryness")&&/\b(dry|rooty|austere|arid)\b/.test(`${facts} ${risks}`))reasons.push("contradicts explicit dryness avoidance");
  if(target.negativeReferences.length&&/dense|airless|suffocat|compressed/.test(`${facts} ${personal} ${risks}`))reasons.push("matches known density failure");
  return {accepted:reasons.length===0,reasons};
}

export function rankCandidates(target,packs){
  const scored=packs.map(pack=>{const check=critic(target,pack);if(!check.accepted)return{pack,score:0,rejected:true,reasons:check.reasons};
    const facts=NORMALIZE(JSON.stringify(pack.candidateFacts)), personal=0, tested=0, evidence=pack.taskEvidence;
    const explicitCold=/\b(iced|icy|cooling|cold air|air conditioning|snow|menthol)\b/.test(facts);
    const taskGatePass=target.topic==="smoke"?evidence.directSmoke&&evidence.smokeRole:target.topic==="coffee"?evidence.directCoffee&&evidence.coffeeRole:target.topic==="cold_air"?explicitCold:true;
    const taskFit=target.topic==="smoke"?(evidence.smokeRole?92:evidence.directSmoke?60:30):target.topic==="coffee"?(evidence.coffeeRole?90:evidence.directCoffee?60:25):target.topic==="cold_air"?(explicitCold?92:25):75;
    const material=taskGatePass?24:target.topic==="smoke"&&evidence.directSmoke||target.topic==="coffee"&&evidence.directCoffee?10:2;
    const risk=/dense|airless|syrup|church|funeral|suffocat/.test(facts)?-30:0, overlap=pack.collectionRelationship.purchaseRedundancy.length?-8:6, uncertainty=Math.min(18,pack.unknowns.length*3);
    const personalDelta=personalAdjustment(pack.personalized,{mode:target.recommendationMode,revisit:target.revisit}),personalFit=Math.max(0,Math.min(100,62+personal+tested+risk+personalDelta)), collectionValue=Math.max(0,Math.min(100,60+overlap)), evidenceConfidence=pack.confidence, failureRisk=Math.max(0,Math.min(100,-risk+uncertainty+(pack.personalized?.hardNoState==="SUPPORTED"?50:0)));
    const eligibleForWinner=taskGatePass&&taskFit>=75;
    return{pack,score:Math.max(0,Math.min(100,42+material+personal+tested+risk+overlap-uncertainty+personalDelta)),dimensions:{taskFit,personalFit,collectionValue,evidenceConfidence,failureRisk},taskGatePass,eligibleForWinner,rejected:false,reasons:[...pack.unknowns.map(x=>`unknown: ${x}`),...(pack.personalized?.hardNoState==="SUPPORTED"?["supported personal hard-no; strong penalty applied"]:[])]}}).sort((a,b)=>Number(b.eligibleForWinner)-Number(a.eligibleForWinner)||b.score-a.score);
  const survivors=scored.filter(x=>!x.rejected&&x.eligibleForWinner&&x.score>=62);return{ranked:scored,winner:survivors[0]||null,noWinner:survivors.length===0};
}

function candidateTrace(target,ranked,finalRank,decision){
  const pack=ranked.pack,notes=pack.candidateFacts.notes||[];
  return {
    candidate:pack.identity.displayName,task:target.topic,task_fit_score:ranked.dimensions?.taskFit||0,
    task_fit_evidence:pack.taskEvidence,task_gate_pass:Boolean(ranked.taskGatePass),personal_compatibility:ranked.dimensions?.personalFit||0,
    collection_value:ranked.dimensions?.collectionValue||0,evidence_confidence:ranked.dimensions?.evidenceConfidence||0,
    failure_risk:ranked.dimensions?.failureRisk||0,final_eligibility:Boolean(ranked.eligibleForWinner),final_rank:finalRank,decision,
    rejection_reason:ranked.reasons||[],discovery:{retrievalLanes:pack.retrievalLanes||[],source:pack.candidateFacts.source?.type||"unknown",reachedRanking:true},
    requestSatisfied:Boolean(ranked.taskGatePass),
    targetEvidence:{topic:target.topic,budgetEur:target.budget,seasonContext:target.seasonContext||null,occasionContext:target.occasionContext||[],positiveReferences:target.positiveReferences,negativeReferences:target.negativeReferences},
    candidateEvidence:{notes,scene:pack.candidateFacts.scene,family:pack.candidateFacts.family,lifecycle:pack.candidateFacts.lifecycle,performance:pack.candidateFacts.performance,price:pack.priceEvidence},
    personalCompatibility:pack.personalMatchEvidence,
    collectionRelationship:pack.collectionRelationship,
    risks:pack.riskEvidence,
    uncertainties:pack.unknowns,
    score:ranked.score,
    dimensions:ranked.dimensions,personalized:pack.personalized,
    eligibleForWinner:ranked.eligibleForWinner
  };
}

export function composeResponse(tasks,rankings){
  const money=value=>`${value} \u20ac`;
  const title=task=>task.topic==="smoke"?`Smoky${task.budget?` under ${money(task.budget)}`:""}`:task.topic==="coffee"?`Fall coffee${task.budget?` under ${money(task.budget)}`:""}`:task.topic==="coastal"?"Coastal atmosphere":task.topic==="cold_air"?"Iced mist and physical cold":task.topic==="office"?"For the office":task.topic==="night_out"?"For fall nights out":task.recommendationMode===RecommendationMode.WEAR?"What to wear":task.recommendationMode===RecommendationMode.TEST?"What to test":"Your next bottle";
  const decision=(task,index,research=false)=>research?"RESEARCH_LEAD":task.recommendationMode===RecommendationMode.WEAR?(index===0?"WEAR_NOW":"WEAR_ALTERNATIVE"):index===0?"SAMPLE_FIRST":"CALCULATED_GAMBLE";
  const present=(task,x,finalRank,decision)=>{const recommendationClass=confidenceClass(x);return{fragranceId:x.pack.fragranceId,brand:x.pack.identity.brand,name:x.pack.identity.name,displayName:x.pack.identity.displayName,url:x.pack.identity.url,score:x.score,decision,recommendationClass,collectionStatus:x.pack.collectionStatus,evidence:x.pack.candidateFacts,risk:x.pack.riskEvidence,unknowns:x.pack.unknowns,why:{factors:x.pack.personalized?.factors||[],evidenceIds:x.pack.personalized?.evidenceIds||[],uncertainties:x.pack.unknowns,exploratory:recommendationClass==="EXPLORATORY"},outcomeMetadata:{rank:finalRank,taskId:task.taskId,mode:task.recommendationMode,factorTypes:(x.pack.personalized?.factors||[]).map(item=>item.type),confidenceClass:recommendationClass,exploratory:recommendationClass==="EXPLORATORY",evidenceIds:x.pack.personalized?.evidenceIds||[],priceEur:x.pack.personalized?.priceEur||null,redundancy:x.pack.personalized?.redundancy||[],accessibility:x.pack.personalized?.accessibility||"UNKNOWN"},trace:candidateTrace(task,x,finalRank,decision)}};
  const groups=(task,candidates)=>task.recommendationMode===RecommendationMode.TEST?{realisticallySampleable:candidates.filter(c=>c.outcomeMetadata.accessibility==="SAMPLEABLE"),harderToSample:candidates.filter(c=>c.outcomeMetadata.accessibility!=="SAMPLEABLE")} : null;
  return {version:"v2",sections:tasks.map(task=>{const ranking=rankings.find(r=>r.taskId===task.taskId)?.ranking;
    if(!ranking)return{taskId:task.taskId,title:title(task),status:"no_winner",summary:"The catalogue could not be searched for this task. Retry the request when catalogue access is available.",groups:null,candidates:[]};
    const eligible=ranking.ranked.filter(x=>!x.rejected&&x.eligibleForWinner&&x.score>=62),supported=eligible.slice(0,6),leads=ranking.ranked.filter(x=>!x.rejected).slice(0,6);
    if(ranking.noWinner){const candidates=leads.map((x,i)=>present(task,x,i+1,"RESEARCH_LEAD"));return leads.length?{taskId:task.taskId,title:title(task),status:"insufficient",summary:"The catalogue contains research leads, but none proves the defining experience well enough to recommend a bottle.",groups:groups(task,candidates),candidates}:{taskId:task.taskId,title:title(task),status:"no_winner",summary:ranking.ranked.length?`The retrieved candidates failed the required constraints: ${[...new Set(ranking.ranked.flatMap(item=>item.reasons||[]))].slice(0,3).join("; ")||"none met the minimum support threshold"}. I do not have a viable pick from this evidence.`:`No saved catalogue item has explicit ${task.topic==="coastal"?"coastal or marine identity":"matching identity"} evidence, so I cannot claim a fit. Broaden the search or relax a constraint and I can check again.`,groups:null,candidates:[]}}
    const research=ranking.ranked.filter(x=>!x.rejected&&!x.eligibleForWinner).slice(0,Math.max(0,4-supported.length));
    const candidates=[...supported.map((x,i)=>present(task,x,i+1,decision(task,i))),...research.map((x,i)=>present(task,x,supported.length+i+1,decision(task,i,true)))];return{taskId:task.taskId,title:title(task),status:"ranked",summary:"Candidate evidence survived task-specific rejection.",groups:groups(task,candidates),candidates}}),priority:null};
}

export function renderSafeResponse(response){
  const clean=value=>String(value||"").replace(/\s+/g," ").trim();
  const sentence=value=>{const text=clean(value).replace(/\s*\.\s*\.$/,".").replace(/[.]$/,"");return text?text[0].toUpperCase()+text.slice(1):""};
  const money=value=>`${value} \u20ac`;
  const priceOf=candidate=>candidate.trace?.candidateEvidence?.price?.[0]?.eur;
  const noteSet=candidate=>new Set((candidate.evidence?.notes||[]).map(NORMALIZE));
  const exactSmoke=candidate=>["smoke","smoky","ash","char","charred woods","embers"].some(n=>noteSet(candidate).has(n));
  const secondarySmoke=candidate=>["tobacco","tobacco leaf","black tobacco","incense"].filter(n=>noteSet(candidate).has(n));
  const overlapNames=candidate=>(candidate.trace?.collectionRelationship?.purchaseRedundancy||[]).map(x=>x.displayName).filter(Boolean);
  const describe=(section,candidate,index)=>{
    const facts=candidate.evidence||{}, risk=clean(candidate.risk?.[0]?.claim).replace(/\b(?:do not|never) claim[^.]*\.?/gi,""), unknowns=candidate.unknowns||[], price=priceOf(candidate), rawScene=clean(facts.scene), scene=/^(?:needs personal evaluation|unknown|not documented)$/i.test(rawScene)?"":rawScene, lifecycle=clean(facts.lifecycle), overlaps=overlapNames(candidate), taskFit=candidate.trace?.dimensions?.taskFit||0, lines=[`**${candidate.brand} ${candidate.name}${price?` | about ${money(price)}`:""}**`];
    if(section.title.toLowerCase().includes("smok")){
      if(exactSmoke(candidate))lines.push(`${scene?`The documented scene is ${scene.toLowerCase()}. `:""}This is one of the few current leads with explicit smoke or ash evidence, rather than a tobacco note being treated as proof of a smoky experience.`);
      else if(secondarySmoke(candidate).length)lines.push(`${scene?`The documented scene is ${scene.toLowerCase()}. `:""}It enters this search through ${secondarySmoke(candidate).join(" and ")}. That makes it relevant, but it does not prove that the smoke will have the airy, fragrant-ash character you liked in Fan Your Flames X.`);
      else lines.push(`${scene?`The documented scene is ${scene.toLowerCase()}. `:""}The current record does not establish the role or character of smoke, so I would not call it a close Fan Your Flames X alternative.`);
    }else if(section.title.toLowerCase().includes("coffee"))lines.push(`${scene?`The documented scene is ${scene.toLowerCase()}. `:""}Coffee is explicitly present, but the important question for you is whether it reads as roasted café air or becomes another sweet coffee-and-vanilla block.`);
    else if(scene)lines.push(`The documented scene is ${scene.toLowerCase()}.`);
    if(lifecycle)lines.push(`What the record suggests over time: ${lifecycle}`);
    if(overlaps.length)lines.push(`Collection role: it overlaps most clearly with ${overlaps.join(" and ")}. It needs to offer a genuinely different texture or atmosphere to justify a bottle.`);
    if(risk)lines.push(`Your main risk is ${sentence(risk)}.`);
    if(unknowns.length)lines.push(`What I still do not know: ${unknowns.join(", ")}.`);
    if(candidate.decision==="WEAR_NOW")lines.push("**Decision: wear now.** It is the strongest owned option for the current request.");
    else if(candidate.decision==="WEAR_ALTERNATIVE")lines.push("**Decision: wear alternative.** It remains an owned, request-compatible option if you want a different direction.");
    else if(candidate.decision==="SAMPLE_FIRST")lines.push("**Decision: sample first.** The defining requested experience is documented, but your personal texture and density risks still make a blind buy unjustified.");
    else if(candidate.decision==="CALCULATED_GAMBLE")lines.push("**Decision: calculated gamble.** The task evidence is real, but its known personal risk keeps it behind the lead above.");
    else lines.push("**Decision: research lead, not a recommendation.** It is relevant to the search, but a task-critical property remains unproven.");
    return lines.join("\n\n");
  };
  const sections=(response?.sections||[]).map(section=>{
    const heading=`### ${section.title}`;
    if(!(section.candidates||[]).length)return `${heading}\n\nI do not currently have even a defensible catalogue lead for this job. I would not invent a recommendation or quietly substitute a different experience. This part needs broader research before you spend money.`;
    const intro=section.status==="ranked"?"I found supported candidates, but I am separating evidence from wishful similarity. Here is what each one actually contributes and where it may fail for you.":"The catalogue has leads, but not a bottle I can recommend confidently from the current evidence. I would use these as research or sampling directions, not force a winner.";
    return `${heading}\n\n${intro}\n\n${section.candidates.map((candidate,index)=>describe(section,candidate,index)).join("\n\n")}`;
  }).join("\n\n");
  const ranked=(response?.sections||[]).filter(s=>s.status==="ranked"&&s.candidates?.length), unsupported=(response?.sections||[]).filter(s=>s.status!=="ranked");
  const call=ranked.length?`I would sample the first supported lead in ${ranked.map(s=>s.title).join(" and ")}. I would not blind buy merely because it ranked first. ${unsupported.length?`For ${unsupported.map(s=>s.title).join(" and ")}, the honest answer is research first because the catalogue has not earned a winner.`:""}`:"I would not buy from this shortlist yet. The current catalogue has not earned a winner, so the correct next step is broader research rather than a polished justification of a weak match.";
  return `${sections}\n\n### What I would do\n\n${call}`.trim();
}

export function validateResponse(response,targets){
  const errors=[],sections=response.sections||[],seen=new Set();
  for(const target of targets){if(!sections.some(section=>section.taskId===target.taskId))errors.push(`missing task ${target.taskId}`)}
  for(const section of sections){
    if(seen.has(section.taskId))errors.push(`duplicate task ${section.taskId}`);seen.add(section.taskId);
    if(!targets.some(t=>t.taskId===section.taskId))errors.push(`unknown task ${section.taskId}`);
    if(!section.candidates?.some(candidate=>candidate.decision!=="RESEARCH_LEAD")&&!["no_winner","insufficient"].includes(section.status))errors.push(`task ${section.taskId} has no candidate or explicit no-winner status`);
    for(const c of section.candidates||[]){if(!c.fragranceId||!c.brand||!c.name||!c.displayName)errors.push(`incomplete identity in ${section.taskId}`);if(c.displayName.trim()!==`${c.brand} ${c.name}`.trim())errors.push(`render identity mismatch for ${c.fragranceId}`)}
  }
  for(const section of response.sections||[]){const target=targets.find(t=>t.taskId===section.taskId);for(const c of section.candidates||[]){if(target?.recommendationMode===RecommendationMode.WEAR&&c.collectionStatus!=="Owned")errors.push(`unowned wear candidate ${c.fragranceId}`);if(target?.recommendationMode!==RecommendationMode.WEAR&&c.collectionStatus==="Owned")errors.push(`owned new candidate ${c.fragranceId}`)}}
  return{valid:errors.length===0,errors};
}

export function runAdviserV2({text,ledger,events=[],fragrances=[],context={},personalLearning={}}){
  const cleanFragrances=fragrances.filter(Boolean);
  const intent=routeIntent(text),tasksBeforeProcessing=(ledger?.tasks||[]).map(task=>({...task})),nextLedger=updateTaskLedger(ledger,text),evidenceStore=buildEvidenceStore(events);
  if(["taste_analysis","explanation","ambiguous_mixed"].includes(intent)){
    const answer=buildProfileExplanation({intent:intent==="taste_analysis"?AdviceIntent.PROFILE_INTERPRETATION:intent==="ambiguous_mixed"?AdviceIntent.AMBIGUOUS_MIXED:AdviceIntent.EXPLANATION,text,claims:personalLearning.bootstrapClaims||[],evidence:evidenceStore.userEvidence,fragrances:cleanFragrances});
    return{intent,ledger:nextLedger,evidenceStore,targets:[],rankings:[],response:{version:"v2",intent,sections:[],explanation:{answer}},validation:{valid:true,errors:[]},explanation:{answer}};
  }
  if(intent==="comparison"){
    const answer=buildComparisonExplanation({text,fragrances:cleanFragrances,evidence:evidenceStore.userEvidence});
    return{intent,ledger:nextLedger,evidenceStore,targets:[],rankings:[],response:{version:"v2",intent,sections:[],explanation:{answer}},validation:{valid:true,errors:[]},explanation:{answer}};
  }
  const understood=interpretRecommendationRequest(text,{personalLearning,context}),targets=buildTargets(nextLedger,evidenceStore,context),informationSufficiency=assessInformationSufficiency({targets,fragrances:cleanFragrances,evidenceStore,context}),owned=cleanFragrances.filter(f=>f.status==="Owned"),rankings=targets.map(target=>{const refs=resolveReferences(target,cleanFragrances,evidenceStore),packs=retrieveCandidates(target,cleanFragrances).map(f=>buildCandidatePack(target,f,evidenceStore,owned,personalLearning,understood)),ranking=rankCandidates(target,packs);return{taskId:target.taskId,refs,ranking}}),response=composeResponse(targets,rankings),validation=validateResponse(response,targets);
  const inferenceTrace={rawCurrentUserMessage:text,parsedIntent:intent,extractedConstraints:targets.map(target=>({taskId:target.taskId,topic:target.topic,budget:target.budget,seasonContext:target.seasonContext||null,occasionContext:target.occasionContext||[],required:target.required,preferred:target.preferred,avoid:target.avoid})),tasksBeforeProcessing,tasksAfterProcessing:nextLedger.tasks.map(task=>({...task})),focusedTaskIds:[...nextLedger.responseScopeTaskIds],turnRelation:nextLedger.turnRelation,retrieval:rankings.map(group=>({taskId:group.taskId,query:targets.find(target=>target.taskId===group.taskId),filters:{excludedStatuses:["Owned","Passed"],budget:targets.find(target=>target.taskId===group.taskId)?.budget??null,requiresIdentity:true,profileSavedOnly:targets.find(target=>target.taskId===group.taskId)?.topic==="next_bottle"&&cleanFragrances.some(f=>typeof f.profileSaved==="boolean")},retrievedCandidates:group.ranking.ranked.map(entry=>({id:entry.pack.fragranceId,name:entry.pack.identity.displayName,retrievalLanes:entry.pack.retrievalLanes})),rankingInput:group.ranking.ranked.map(entry=>entry.pack),rankedCandidates:group.ranking.ranked.map(entry=>({id:entry.pack.fragranceId,name:entry.pack.identity.displayName,score:entry.score,rejected:entry.rejected,eligibleForWinner:entry.eligibleForWinner,reasons:entry.reasons}))})),cache:{retrieval:"disabled/miss",modelResponse:"disabled/miss"}};
  const sections=response.sections||[];const comparisons=sections.flatMap(section=>section.candidates?.length>=2?[compareRecommendationCandidates(section.candidates[0],section.candidates[1],understood)]:[]);return{intent,turnRelation:nextLedger.turnRelation,ledger:nextLedger,evidenceStore,targets,rankings,response,understood,comparisons,validation,informationSufficiency,inferenceTrace};
}
