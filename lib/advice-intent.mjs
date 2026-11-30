const normalize = value => String(value || "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const STOP = new Set("a an and are as at be can do does for from i if in is it me my of on or should still that the this to normally what when where which why with you your".split(" "));

export const AdviceIntent = Object.freeze({
  RECOMMENDATION: "RECOMMENDATION",
  WEAR_SELECTION: "WEAR_SELECTION",
  EXPLANATION: "EXPLANATION",
  COMPARISON: "COMPARISON",
  PROFILE_INTERPRETATION: "PROFILE_INTERPRETATION",
  AMBIGUOUS_MIXED: "AMBIGUOUS_MIXED",
  OTHER: "OTHER",
});

export function classifyAdviceIntent(text) {
  const q = normalize(text);
  const comparison = /\b(compare|versus|vs|which one makes more sense to buy|why .{1,60} over .{1,60})\b/.test(q);
  const wear = /\bwhat should i wear\b|\bwear (?:today|tonight)\b|\bgive me something .{1,40}(?:tonight|today)\b/.test(q);
  const explicitSelection = /\b(?:recommend|suggest)\s+(?:me\s+)?(?:a|an|some|something|one|fragrance|perfume|bottle|anything|what)\b|\bwhat should i (?:wear|try|test|sample|buy|choose|pick)\b|\bwhich (?:one )?(?:is )?better (?:for|tonight|today)\b|\b(?:find|show|give) me (?:a|an|some|something|one|the)\b|\bi want (?:a|an|something|one)\b/.test(q);
  const profile = /\b(?:what patterns? are you noticing|what do i seem|what am i like|what am i missing from my collection|am i actually|do i actually|do i really|is .{2,35} actually a problem for me|what does my taste|what are you noticing)\b/.test(q);
  const explanation = /\bwhy\b|\bhow come\b|\bexplain\b|\bwhat does .{1,80} mean\b|\bwhat makes .{1,80} work\b/.test(q);
  const softSelection = /\b(?:something|maybe|thinking about|considering)\b/.test(q) && /\b(?:wear|try|test|sample|buy|recommend|fragrance|perfume|tonight|today)\b/.test(q);

  if (comparison) return AdviceIntent.COMPARISON;
  if (wear) return AdviceIntent.WEAR_SELECTION;
  if (/\b(?:help me decide|decide what i should buy|what i should buy)\b/.test(q)) return AdviceIntent.RECOMMENDATION;
  if (explicitSelection) return AdviceIntent.RECOMMENDATION;
  if (profile) return AdviceIntent.PROFILE_INTERPRETATION;
  if (explanation && softSelection) return AdviceIntent.AMBIGUOUS_MIXED;
  if (explanation) return AdviceIntent.EXPLANATION;
  return AdviceIntent.OTHER;
}

function claimTerms(claim) {
  const payload = claim?.payload || (() => { try { return JSON.parse(claim?.payload_json || "{}"); } catch { return {}; } })();
  return normalize([claim?.subject, claim?.statement, ...(payload.matchTerms || [])].join(" ")).split(" ").filter(term => term.length > 3 && !STOP.has(term));
}

function relevantItems(items, query, read) {
  const terms = [...new Set(normalize(query).split(" ").filter(term => term.length > 3 && !STOP.has(term)))];
  return (items || []).map(item => {
    const text = normalize(read(item));
    const score = terms.reduce((total, term) => total + Number(text.includes(term)), 0);
    return { item, score };
  }).filter(entry => entry.score > 0).sort((a, b) => b.score - a.score);
}

export function buildProfileExplanation({ intent, text, claims = [], evidence = [], fragrances = [] } = {}) {
  if (intent === AdviceIntent.AMBIGUOUS_MIXED) return "I can either explain the pattern or make a fragrance shortlist, but this request could mean both. Which would help more right now?";
  const matchingClaims = relevantItems(claims, text, claim => [claim?.subject, claim?.statement, ...claimTerms(claim)].join(" ")).slice(0, 3).map(entry => entry.item);
  const byId = new Map(fragrances.map(item => [item.id, item]));
  const q = normalize(text);
  const profileQuestion = intent === AdviceIntent.PROFILE_INTERPRETATION;
  let namedFragrance = fragrances.filter(item => {
    if (!["Owned","Tested","Wishlist","Passed"].includes(item?.status)) return false;
    const name = normalize(item?.name);
    const words = name.split(" ");
    if (intent === AdviceIntent.PROFILE_INTERPRETATION && words.length === 1) return false;
    const distinctiveSuffix = words.length > 2 ? words.slice(-2).join(" ") : name;
    return name.length >= 5 && (q.includes(name) || distinctiveSuffix.length >= 7 && q.includes(distinctiveSuffix));
  }).sort((a,b) => normalize(b.name).length - normalize(a.name).length)[0];
  if (profileQuestion && /\bvanilla\b/.test(q) && !/\b(?:body shop|vanilla fragrance|vanilla perfume)\b/.test(q)) namedFragrance = undefined;
  const scopedEvidence = namedFragrance ? evidence.filter(item => String(item.subjectId || item.fragranceId || "") === String(namedFragrance.id)) : evidence;
  const matchingEvidence = relevantItems(scopedEvidence, text, item => [byId.get(item?.subjectId || item?.fragranceId)?.name, item?.rawText, item?.raw_text, item?.payload?.rawText, item?.payload?.text].join(" ")).slice(0, 2).map(entry => entry.item);
  const opening = namedFragrance ? `Your saved record for ${namedFragrance.brand} ${namedFragrance.name} is the place to start.` : profileQuestion ? "The profile points to a pattern, not a fixed rule." : "A liked note is only one part of the whole fragrance.";
  const savedVerdict = String(namedFragrance?.verdict || "").trim();
  const usefulVerdict = savedVerdict && !/^(catalogue identity imported|ownership recorded|no personal experience|new entry)/i.test(savedVerdict);
  const savedContext = namedFragrance ? usefulVerdict ? `Its saved profile context says: ${savedVerdict}` : `It is recorded as ${namedFragrance.status || "unclassified"}, but this record does not contain a specific wear explanation.` : null;
  const claimText = matchingClaims.map(claim => {
    const statement = String(claim.statement || "").trim();
    const confidence = String(claim.confidence || "").replaceAll("_", " ").toLowerCase();
    return statement ? `Your current profile model says ${statement.charAt(0).toLowerCase()}${statement.slice(1).replace(/[.!?]$/,"")}${confidence ? ` (${confidence} confidence)` : ""}.` : "";
  }).filter(Boolean);
  const evidenceText = matchingEvidence.map(item => {
    const raw = String(item.rawText || item.raw_text || item.payload?.rawText || item.payload?.text || "").trim();
    return raw ? `A directly recorded reaction relevant here is: “${raw.slice(0, 220)}${raw.length > 220 ? "…" : ""}”` : "";
  }).filter(Boolean);
  const evidenceNotice = matchingEvidence.length
    ? namedFragrance ? "That reaction is linked to this fragrance and is stronger evidence than a general profile claim." : "That direct reaction is stronger evidence than a general profile claim, though it applies to its own fragrance and context."
    : "I don’t have a directly recorded wear reaction matched to this question, so the profile claim is a revisable guide rather than proof of what happened in a particular wear.";
  const conclusion = matchingClaims.length || matchingEvidence.length
    ? "That is the best-supported explanation available from your profile; anything more specific would need evidence from the fragrance and the wear in question."
    : namedFragrance ? "The saved status and description are context, not proof of why a particular wear worked. A specific observation would make the explanation stronger." : "I don’t have enough profile-linked evidence on this point to claim a personal cause. If you name the fragrance or describe the wear, I can ground the explanation in that record.";
  return [opening, savedContext, ...claimText, ...evidenceText, evidenceNotice, conclusion].filter(Boolean).join(" ");
}

export function buildComparisonExplanation({ text, fragrances = [], evidence = [] } = {}) {
  const query = normalize(text);
  const matched = (fragrances || []).filter(item => {
    const name = normalize(item?.name), full = normalize(`${item?.brand} ${item?.name}`);
    return (name.length >= 4 && query.includes(name)) || (full.length >= 7 && query.includes(full));
  });
  if (matched.length !== 2) return "I can compare named options, but I can’t identify exactly two fragrances in this request. Name the two you have in mind and I’ll separate what the catalogue says from what your own wear evidence supports.";
  const describe = item => {
    const reactions = (evidence || []).filter(event => String(event.subjectId || event.fragranceId || "") === String(item.id || ""));
    const known = [item.family, item.scene, Array.isArray(item.notes) && item.notes.length ? `listed notes: ${item.notes.slice(0, 5).join(", ")}` : null].filter(Boolean);
    return `${item.brand} ${item.name}: ${known.length ? known.join("; ") : "the saved catalogue has little descriptive detail"}; ${reactions.length ? `${reactions.length} directly attributable personal reaction(s) are linked` : "no directly attributable personal reaction is linked"}.`;
  };
  return `The saved records distinguish them this way: ${describe(matched[0])} ${describe(matched[1])} Those facts describe the records, not a proven winner. I don’t have a stored comparison for this request, so I won’t invent a ranking from the note lists alone.`;
}
