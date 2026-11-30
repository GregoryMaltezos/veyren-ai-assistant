// Portfolio replacement: no inherited private profile or evaluation examples.
// The public runtime keeps the original tool loop, storage and validators.
export const BUTLER_JUDGMENT_PRINCIPLES=Object.freeze([
 'Use retrieved facts to support product claims; mark predictions as uncertain.',
 'Treat collection ownership, an observation and a purchase decision as separate data.',
 'Keep summaries and model interpretations separate from attributable user evidence.',
 'Request clarification when the available evidence cannot support a conclusion.',
]);
export function responsePlanForPrompt(prompt=''){
 const value=String(prompt).toLowerCase();
 const intent=/show.*evidence|chronolog|provenance/.test(value)?'EVIDENCE_REQUEST':/compare|versus/.test(value)?'BUYING_DECISION':/remember|what did i/.test(value)?'MEMORY_RECALL':'GENERAL_FRAGRANCE';
 return {intent,depth:/go deeper|exact evidence/.test(value)?'DEEP':'NORMAL',component:intent==='EVIDENCE_REQUEST'?'EVIDENCE_TIMELINE':null,provenanceLevel:intent==='EVIDENCE_REQUEST'?'DETAILED':'QUIET',responseLayers:['RETRIEVED_FACT','MARKED_INTERPRETATION'],reasoningFreedom:'Use the retrieved evidence and preserve uncertainty.'};
}
export function presentationGuidance({prompt='',component=null,directEvidenceCount=0,inheritedPriorCount=0}={}){
 const plan=responsePlanForPrompt(prompt);
 return {...plan,component:component??plan.component,evidenceState:directEvidenceCount>0?inheritedPriorCount>0?'MIXED':'DIRECT':inheritedPriorCount>0?'INHERITED':'UNKNOWN',sparseDirectEvidence:directEvidenceCount>0&&directEvidenceCount<10};
}
