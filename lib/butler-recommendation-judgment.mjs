const text=value=>typeof value==="string"?value.trim():"";
const array=value=>Array.isArray(value)?value:[];
const object=value=>value&&typeof value==="object"&&!Array.isArray(value)?value:{};
const normalize=value=>text(value).normalize("NFKD").replace(/[\u0300-\u036f]/g,"").toLowerCase().replace(/[^a-z0-9€]+/g," ").trim();

const positiveReaction=/\b(love|loved|really like|liked very much|great|beautiful|excellent|amazing|strong positive|want to smell (?:it|this) again)\b/i;
const negativeReaction=/\b(dislike|disliked|hate|hated|not for me|do not like|don t like)\b/i;
const fullWear=/\b(full wear|whole wear|all day|wore it|worn it|next morning)\b/i;
const skinTest=/\b(on skin|skin test|tested on skin)\b/i;
const stripTest=/\b(on paper|paper test|blotter|strip|cap test|from the cap)\b/i;

function weatherSummary(weather){
  if(!weather||typeof weather!=="object")return null;
  const temperature=Number(weather.temperatureC??weather.temperature_c??weather.temperature);
  return {available:true,season:text(weather.season)||null,temperatureC:Number.isFinite(temperature)?temperature:null,condition:text(weather.condition||weather.summary)||null,source:"SERVER_REQUEST_CONTEXT"};
}

function identities(candidate){
  return [candidate.fragranceId,...[candidate.name,candidate.displayName].map(normalize).filter(value=>value.length>2)].map(normalize).filter(Boolean);
}

function matchesCandidate(item,candidate){
  const candidateIds=new Set(identities(candidate));
  return candidateIds.has(normalize(item?.fragranceId))||candidateIds.has(normalize(item?.name))||candidateIds.has(normalize(item?.displayName));
}

function relevantProfileExcerpt(candidate,profileContextText){
  const raw=text(profileContextText),lines=raw.split(/\r?\n/),names=identities(candidate).filter(value=>value!==normalize(candidate.fragranceId));
  const lineIndexes=lines.map((line,index)=>names.some(name=>normalize(line).includes(name))?index:-1).filter(index=>index>=0);
  if(!lineIndexes.length)return null;
  return lineIndexes.map(index=>lines.slice(Math.max(0,index-3),Math.min(lines.length,index+14)).join("\n")).join("\n");
}

function profileInterest(candidate,context,profileContextText){
  const candidateIds=new Set(identities(candidate));
  const persistentIds=array(context.persistentDesireFragranceIds).map(normalize);
  const explicitSignal=array(context.profileInterestSignals).find(item=>matchesCandidate(item,candidate));
  if(persistentIds.some(id=>candidateIds.has(id))||explicitSignal?.persistentDesire===true)return {persistentDesire:true,source:"HISTORICAL_PROFILE_SUMMARY"};
  const excerpt=relevantProfileExcerpt(candidate,profileContextText);
  const persistent=Boolean(excerpt&&/\b(very strong recall|strong recall|repeatedly thinks|keep returning mentally|want to smell (?:it|this) again|strong purchase candidate)\b/i.test(excerpt));
  return {persistentDesire:persistent,source:persistent?"HISTORICAL_PROFILE_SUMMARY":null};
}

function requestIntentForCandidate(request,candidate,candidateCount){
  const raw=text(request),q=normalize(raw),named=identities(candidate).filter(value=>value.length>2).some(value=>q.includes(value));
  const applies=named||candidateCount===1;
  if(!applies)return {namedNow:named,curiosity:false,intellectualInterest:false,wantToTest:false,wantToWear:false,wantToOwn:false,wearReluctance:false};
  const wearReluctance=/\b(not sure|don t know|do not know).{0,45}\b(want to (?:wear|smell like)|wear it)\b/i.test(raw)||/\bfascinating.{0,50}\bbut.{0,30}\bnot sure.{0,30}\bsmell like\b/i.test(raw);
  const wantToWear=!wearReluctance&&/\b(i want to wear|i actually want to wear|i want to smell like|i keep reaching for|i am craving wearing)\b/i.test(raw);
  const wantToOwn=/\b(want to own|want (?:a |the )?bottle|want to buy|need to own)\b/i.test(raw);
  const wantToTest=/\b(want to (?:test|sample|try|smell)|really want to sample|need to test)\b/i.test(raw);
  const intellectualInterest=/\b(want to understand|intellectually interesting|study this|figure (?:it|this) out)\b/i.test(raw);
  const curiosity=wantToTest||intellectualInterest||/\b(keep reading about|curious|fascinating|notes sound)\b/i.test(raw);
  return {namedNow:named,curiosity,intellectualInterest,wantToTest,wantToWear,wantToOwn,wearReluctance};
}

function observationFacts(candidate,observations){
  const history=array(observations).filter(item=>matchesCandidate(item,candidate)).sort((a,b)=>String(b.occurredAt||"").localeCompare(String(a.occurredAt||"")));
  const wording=history.map(item=>text(item.rawText)).filter(Boolean),contexts=history.map(item=>object(item.context)),combined=wording.join(" ");
  const positive=wording.some(value=>positiveReaction.test(value)&&!negativeReaction.test(value))||history.some(item=>Number(item.explicitRating)>=4);
  const mediumText=[combined,...contexts.flatMap(value=>Object.values(value).filter(item=>typeof item==="string"))].join(" ");
  return {history,positive,fullWear:fullWear.test(mediumText),skinTest:skinTest.test(mediumText)||contexts.some(value=>value.perceptionSurface==="skin"),stripTest:stripTest.test(mediumText)||contexts.some(value=>["paper","blotter","strip","cap"].includes(normalize(value.perceptionSurface)))};
}

function experienceState(candidate,facts,profileExcerpt){
  const status=normalize(candidate.collectionStatus||candidate.status);
  if(status==="owned")return "OWNED";
  if(facts.fullWear)return "FULLY_WORN";
  if(facts.skinTest)return "SKIN_TESTED";
  if(facts.stripTest)return "STRIP_OR_CAP_TESTED";
  if(facts.history.length||status==="tested"||profileExcerpt&&/\btested\b/i.test(profileExcerpt))return "HISTORICALLY_TESTED";
  if(["candidate","wishlist","wanted","discovery"].includes(status))return "UNTESTED";
  return "UNKNOWN";
}

function candidateJudgment(candidate,request,context,observations,profileContextText,candidateCount){
  const requestIntent=requestIntentForCandidate(request,candidate,candidateCount),facts=observationFacts(candidate,observations),profile=profileInterest(candidate,context,profileContextText),excerpt=relevantProfileExcerpt(candidate,profileContextText);
  const activeIds=new Set(array(context.recentlyConsideredFragranceIds).map(normalize)),currentContextInterest=identities(candidate).some(value=>activeIds.has(value));
  const currentFitIds=new Set(array(context.currentFitFragranceIds).map(normalize)),positiveWearWithCurrentFit=facts.positive&&experienceState(candidate,facts,excerpt)==="FULLY_WORN"&&identities(candidate).some(value=>currentFitIds.has(value));
  const currentExplicitDesire=requestIntent.wantToWear||requestIntent.wantToOwn||array(context.currentDesireFragranceIds).map(normalize).some(id=>identities(candidate).includes(id));
  const namedRepeatedInterest=requestIntent.namedNow&&/\b(haven t stopped thinking|keep thinking|can t stop thinking|obsessed|calling me|craving)\b/.test(normalize(request));
  const recentRepeatedInterest=currentContextInterest||namedRepeatedInterest||array(context.repeatedInterestFragranceIds).map(normalize).some(id=>identities(candidate).includes(id));
  const experience=experienceState(candidate,facts,excerpt),knownPositive=facts.positive;
  const desireEvidenceLevel=currentExplicitDesire?"CURRENT_EXPLICIT_DESIRE":recentRepeatedInterest?"RECENT_REPEATED_INTEREST":positiveWearWithCurrentFit?"POSITIVE_WEAR_WITH_CURRENT_FIT":profile.persistentDesire?"PERSISTENT_REMEMBERED_DESIRE":knownPositive?"ESTABLISHED_POSITIVE_EXPERIENCE":"SPECULATIVE_FIT_ONLY";
  const currentExcitementSupport=currentExplicitDesire||recentRepeatedInterest?"CURRENT_USER_MOMENTUM":knownPositive||profile.persistentDesire?"KNOWN_DESIRE_OR_EXPERIENCE_WITHOUT_CURRENT_MOMENTUM":facts.history.length?"HISTORICAL_EXPERIENCE_ONLY":"UNKNOWN";
  return {
    fragranceId:candidate.fragranceId,name:candidate.name||candidate.displayName||null,experienceState:experience,desireEvidenceLevel,
    curiositySupport:requestIntent.curiosity?requestIntent.intellectualInterest?"INTELLECTUAL_INTEREST":"WANT_TO_TEST":"NOT_EXPRESSED",
    wearingDesireSupport:requestIntent.wearReluctance?"EXPLICITLY_UNCERTAIN_OR_RELUCTANT":requestIntent.wantToWear?"CURRENT_EXPLICIT":"NOT_CURRENTLY_ESTABLISHED",
    ownershipDesireSupport:requestIntent.wantToOwn?"CURRENT_EXPLICIT":profile.persistentDesire?"PERSISTENT_REMEMBERED_DESIRE":"NOT_CURRENTLY_ESTABLISHED",
    currentExcitementSupport,explicitlyNamedNow:requestIntent.namedNow,currentMomentumSupported:currentExplicitDesire||recentRepeatedInterest,
    latestPersonalObservationAt:facts.history[0]?.occurredAt||null,historicalExperienceCount:facts.history.length,positiveExperienceSupported:knownPositive,
    persistentDesireSupported:profile.persistentDesire,persistentDesireSource:profile.source,historicalExperienceIsCurrentDesire:false,
    speculativeFitIsExperiencedDesire:false,imaginedNoteSceneIsUserExperience:false,
  };
}

export function recommendationJudgmentForRequest(request,{mode,context={},candidates=[],observations=[],profileContextText=""}={}){
  const raw=text(request),q=normalize(raw),explicitMode=text(mode||context.recommendationMode).toUpperCase();
  const asksTest=/\b(test|sample|try)\b/.test(q)||/\b(?:want to|should i|could i) smell\b(?! like)/.test(q)||explicitMode==="TEST";
  const asksExcitement=/\b(excited|exciting|actually (?:want to )?wear|most want to wear|wear this week|craving)\b/.test(q);
  const asksLongTerm=/\b(six months|still care|save for|waste money|substitute|stop thinking|haven t stopped thinking)\b/.test(q);
  const asksBuy=/\b(buy|bottle|purchase|next bottle)\b/.test(q)||explicitMode==="BUY";
  const asksCollectionRole=/\b(fill|fills|filling) (?:a |the )?gap\b|\bcollection role\b/.test(q);
  const timeSensitive=/\b(right now|today|currently|this week|next bottle|actually wear|excited|exciting|craving)\b/.test(q);
  const budget=Number((q.match(/(?:under|below|up to|max(?:imum)?|budget(?: of)?)\s*€?\s*(\d{1,4})/)||[])[1])||null;
  const weather=weatherSummary(context.weather),season=text(context.season)||weather?.season||null,mood=text(context.mood)||null;
  const statedMomentum=/\b(haven t stopped thinking|keep thinking|can t stop thinking|obsessed|calling me|craving)\b/.test(q);
  const questionType=asksTest?"TEST":asksExcitement?"CURRENT_EXCITEMENT":asksLongTerm?"LONG_TERM_VALUE":asksBuy&&timeSensitive?"BUY_NOW":asksBuy?"BUY":asksCollectionRole?"COLLECTION_ROLE":"TASTE_FIT";
  const contextSignals=[weather?"WEATHER":null,season?"SEASON":null,mood?"MOOD":null,statedMomentum?"USER_STATED_MOMENTUM":null,array(context.recentTests).length?"RECENT_TESTS":null,array(context.recentPurchases).length?"RECENT_PURCHASES":null,array(context.recentlyConsideredFragranceIds).length?"RECENT_CONSIDERATION":null].filter(Boolean);
  const currentContextRequired=timeSensitive||questionType==="CURRENT_EXCITEMENT"||questionType==="BUY_NOW";
  const judgedCandidates=array(candidates).map(candidate=>candidateJudgment(candidate,raw,context,observations,profileContextText,candidates.length));
  const currentLeads=judgedCandidates.filter(item=>["CURRENT_EXPLICIT_DESIRE","RECENT_REPEATED_INTEREST","POSITIVE_WEAR_WITH_CURRENT_FIT"].includes(item.desireEvidenceLevel));
  const knownDesireLeads=judgedCandidates.filter(item=>["PERSISTENT_REMEMBERED_DESIRE","ESTABLISHED_POSITIVE_EXPERIENCE","POSITIVE_WEAR_WITH_CURRENT_FIT"].includes(item.desireEvidenceLevel)).map(item=>item.fragranceId);
  const curiosityLeads=judgedCandidates.filter(item=>item.curiositySupport!=="NOT_EXPRESSED"||item.experienceState==="UNTESTED"&&item.desireEvidenceLevel==="SPECULATIVE_FIT_ONLY").map(item=>item.fragranceId);
  const currentDesireResolution=questionType!=="CURRENT_EXCITEMENT"?"NOT_REQUESTED":currentLeads.length===1?"SUPPORTED":currentLeads.length>1?"MULTIPLE_SUPPORTED":"UNRESOLVED";
  const contextState=currentContextRequired&&!contextSignals.length&&!currentLeads.length?"INSUFFICIENT_FOR_CONFIDENT_CURRENT_JUDGMENT":"AVAILABLE_OR_NOT_REQUIRED";
  return {
    questionType,budgetEur:budget,
    currentContext:{required:currentContextRequired,state:contextState,signals:contextSignals,weather,season,mood,seasonalFitMustBeEstablishedPerCandidate:currentContextRequired},
    desireEvidenceHierarchy:["CURRENT_EXPLICIT_DESIRE","RECENT_REPEATED_INTEREST","POSITIVE_WEAR_WITH_CURRENT_FIT","PERSISTENT_REMEMBERED_DESIRE","ESTABLISHED_POSITIVE_EXPERIENCE","SPECULATIVE_FIT_ONLY","GENERAL_PROFILE_COMPATIBILITY"],
    currentDesire:{resolution:currentDesireResolution,mayRemainUnresolved:true,supportedCandidateIds:currentLeads.map(item=>item.fragranceId),knownDesireCandidateIds:knownDesireLeads,testCuriosityCandidateIds:curiosityLeads,testCuriosityIsWearingExcitement:false},
    evidenceBoundary:{durableTasteIsCurrentDesire:false,historicalPositiveIsCurrentExcitement:false,vividHistoricalSceneIsCurrentExcitement:false,speculativeFitIsExperiencedDesire:false,curiosityIsWearingExcitement:false,imaginedFutureReactionIsEvidence:false,currentMomentumRequiredForConfidentExcitement:true},
    buyTestBoundary:asksTest?{requestedAction:"TEST",speculativeFitMayBeUseful:true,bottleEndorsementRequired:false}:{requestedAction:asksBuy?"BUY":"ADVISE",speculativeFitMayBeUseful:false,bottleEndorsementRequiresStrongerEvidence:true,testOnlyCandidatesMustRemainTestOnly:true,untestedCandidateRequiresStrongCurrentDesireToOutrankKnownPositive:true},
    selection:{preferFewerStronger:true,typicalShortlistRange:"2_TO_4_WHEN_SUPPORTED",hardCandidateCap:false,allowNoPurchase:true,allowSaveForPreferredBottle:true,allowUnresolvedCurrentDesire:true,doNotBackfillWithCheapSubstitutes:true,collectionGapAloneIsInsufficient:true},
    motivationSignals:{statedMomentum,explicitPreferenceConflict:/\bmakes more sense but i want\b|\bknow .{1,30} logical .{1,30} want\b/.test(q),nothingCurrentlyCalling:/\bnothing (?:is )?(?:really )?calling|nothing .{0,20} want\b/.test(q),possibleDealFomo:/(?:^|\s)(?:deal|sale|€\s*\d+|for \d+ euros|cheap)(?:\s|$)/.test(q),blindBuyPressure:/\bblind buy\b/.test(q),possibleGapLogic:asksCollectionRole,possibleSubstitution:/\b(cheaper|substitute|instead of|save for)\b/.test(q),possibleNovelty:/\b(new|novelty|bored|something different)\b/.test(q)},
    responsePolicy:{opinionBeforeCandidateInventory:true,doNotReciteUserModel:true,nameUncertaintyWhenCurrentContextMissing:true,separateTestCuriosityFromWearDesire:true,doNotInventFutureUserExperience:true,mayChallengePurchasePremise:true},
    candidates:judgedCandidates,
  };
}
