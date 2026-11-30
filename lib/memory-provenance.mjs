export const MEMORY_PROVENANCE = Object.freeze({
  USER_CORRECTION:"USER_CORRECTION",
  DIRECT_USER_QUOTE:"DIRECT_USER_QUOTE",
  DIRECT_USER_OBSERVATION:"DIRECT_USER_OBSERVATION",
  USER_CONFIRMED_INTERPRETATION:"USER_CONFIRMED_INTERPRETATION",
  OWNER_APPROVED_BUTLER_PROPOSAL:"OWNER_APPROVED_BUTLER_PROPOSAL",
  OWNER_CONFIRMED_TRANSFERRED_REPORT:"OWNER_CONFIRMED_TRANSFERRED_REPORT",
  HISTORICAL_PROFILE_SUMMARY:"HISTORICAL_PROFILE_SUMMARY",
  ASSISTANT_INTERPRETATION:"ASSISTANT_INTERPRETATION",
  INHERITED_SYNTHESIS_UNVERIFIED:"INHERITED_SYNTHESIS_UNVERIFIED",
  WORKING_HYPOTHESIS:"WORKING_HYPOTHESIS",
});

export const MEMORY_PRECEDENCE = Object.freeze([
  MEMORY_PROVENANCE.USER_CORRECTION,
  MEMORY_PROVENANCE.DIRECT_USER_QUOTE,
  MEMORY_PROVENANCE.DIRECT_USER_OBSERVATION,
  MEMORY_PROVENANCE.USER_CONFIRMED_INTERPRETATION,
  MEMORY_PROVENANCE.OWNER_APPROVED_BUTLER_PROPOSAL,
  MEMORY_PROVENANCE.OWNER_CONFIRMED_TRANSFERRED_REPORT,
  MEMORY_PROVENANCE.HISTORICAL_PROFILE_SUMMARY,
  MEMORY_PROVENANCE.ASSISTANT_INTERPRETATION,
  MEMORY_PROVENANCE.INHERITED_SYNTHESIS_UNVERIFIED,
  MEMORY_PROVENANCE.WORKING_HYPOTHESIS,
]);

const rank = new Map(MEMORY_PRECEDENCE.map((category,index)=>[category,index]));

export function memoryProvenance(category, options={}) {
  const resolved=Object.values(MEMORY_PROVENANCE).includes(category)?category:MEMORY_PROVENANCE.INHERITED_SYNTHESIS_UNVERIFIED;
  const direct=[MEMORY_PROVENANCE.USER_CORRECTION,MEMORY_PROVENANCE.DIRECT_USER_QUOTE,MEMORY_PROVENANCE.DIRECT_USER_OBSERVATION,MEMORY_PROVENANCE.USER_CONFIRMED_INTERPRETATION].includes(resolved);
  const canQuote=resolved===MEMORY_PROVENANCE.DIRECT_USER_QUOTE&&options.wordingExposed===true;
  return {
    category:resolved,
    precedence:rank.get(resolved),
    directUserSource:direct,
    wordingVerbatim:canQuote,
    verbatimAvailable:Boolean(options.verbatimAvailable),
    canQuote,
    canParaphrase:[MEMORY_PROVENANCE.USER_CORRECTION,MEMORY_PROVENANCE.DIRECT_USER_QUOTE,MEMORY_PROVENANCE.DIRECT_USER_OBSERVATION,MEMORY_PROVENANCE.USER_CONFIRMED_INTERPRETATION,MEMORY_PROVENANCE.OWNER_APPROVED_BUTLER_PROPOSAL,MEMORY_PROVENANCE.OWNER_CONFIRMED_TRANSFERRED_REPORT].includes(resolved),
    challengeable:!direct,
    reliability:options.reliability||(
      resolved===MEMORY_PROVENANCE.USER_CORRECTION?"CURRENT_EXPLICIT":
      resolved===MEMORY_PROVENANCE.DIRECT_USER_QUOTE?"DIRECT_VERBATIM":
      resolved===MEMORY_PROVENANCE.DIRECT_USER_OBSERVATION?"DIRECT_ATTRIBUTABLE":
      resolved===MEMORY_PROVENANCE.USER_CONFIRMED_INTERPRETATION?"USER_CONFIRMED":
      resolved===MEMORY_PROVENANCE.OWNER_APPROVED_BUTLER_PROPOSAL?"OWNER_APPROVED_NON_VERBATIM":
      resolved===MEMORY_PROVENANCE.OWNER_CONFIRMED_TRANSFERRED_REPORT?"OWNER_CONFIRMED_NON_DIRECT":
      resolved===MEMORY_PROVENANCE.HISTORICAL_PROFILE_SUMMARY?"CONTEXTUAL_PRIOR":
      resolved===MEMORY_PROVENANCE.WORKING_HYPOTHESIS?"REVISABLE_THEORY":"UNVERIFIED_SYNTHESIS"
    ),
    attributionGuidance:canQuote?"May attribute the exposed wording directly to the user.":resolved===MEMORY_PROVENANCE.OWNER_APPROVED_BUTLER_PROPOSAL?"Owner-approved conversational report, not an authenticated verbatim quote. Paraphrase with the named observer and reporter; keep Butler interpretation separate.":resolved===MEMORY_PROVENANCE.OWNER_CONFIRMED_TRANSFERRED_REPORT?"Paraphrase as the demo user's confirmed report about another person; never quote that person or imply a direct account from them.":direct?"May paraphrase conservatively, but do not invent or reconstruct a quote.":resolved===MEMORY_PROVENANCE.HISTORICAL_PROFILE_SUMMARY?"Older profile summary only. Do not put its wording in the user's mouth.":"Interpretation or synthesis only. Do not attribute its wording to the user.",
    sessionOnlyCorrection:resolved===MEMORY_PROVENANCE.USER_CORRECTION&&options.persisted!==true,
  };
}

export function memoryRank(item) {
  return Number.isInteger(item?.memoryProvenance?.precedence)?item.memoryProvenance.precedence:MEMORY_PRECEDENCE.length;
}

export function provenanceForInterpretation(provenanceType,{rejected=false}={}) {
  const type=String(provenanceType||"").toUpperCase();
  if(type==="USER_CONFIRMED_INTERPRETATION")return memoryProvenance(rejected?MEMORY_PROVENANCE.USER_CORRECTION:MEMORY_PROVENANCE.USER_CONFIRMED_INTERPRETATION,{persisted:true});
  return memoryProvenance(MEMORY_PROVENANCE.ASSISTANT_INTERPRETATION);
}

export function provenanceForProfileClaim(claim={}) {
  const authority=String(claim.sourceAuthority||claim.source_authority||"").toUpperCase();
  const kind=String(claim.kind||claim.claim_type||"").toUpperCase();
  if(claim.source_id||authority.includes("MASTER_PROFILE")||kind.includes("BOOTSTRAP"))return memoryProvenance(MEMORY_PROVENANCE.HISTORICAL_PROFILE_SUMMARY);
  if(kind.includes("HYPOTHESIS"))return memoryProvenance(MEMORY_PROVENANCE.WORKING_HYPOTHESIS);
  if(authority.includes("USER_CONFIRMED"))return memoryProvenance(MEMORY_PROVENANCE.USER_CONFIRMED_INTERPRETATION,{persisted:true});
  if(authority.includes("DIRECT_USER")||authority==="USER_OBSERVATION"||Array.isArray(claim.supportingEvidenceIds)&&claim.supportingEvidenceIds.length)return memoryProvenance(MEMORY_PROVENANCE.DIRECT_USER_OBSERVATION,{verbatimAvailable:false});
  if(authority.includes("SYSTEM")||authority.includes("ASSISTANT"))return memoryProvenance(MEMORY_PROVENANCE.ASSISTANT_INTERPRETATION);
  return memoryProvenance(MEMORY_PROVENANCE.INHERITED_SYNTHESIS_UNVERIFIED);
}
