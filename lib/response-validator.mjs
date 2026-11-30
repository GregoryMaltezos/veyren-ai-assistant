const normalize = value => String(value || "")
  .normalize("NFKD")
  .replace(/[\u0300-\u036f]/g, "")
  .toLowerCase()
  .replace(/[^a-z0-9]+/g, " ")
  .trim();

const esc = value => String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function hasNormalizedTerm(text, term) {
  const normalizedText = normalize(text);
  const normalizedTerm = normalize(term);
  if (!normalizedText || !normalizedTerm) return false;
  const phrase = esc(normalizedTerm).replace(/\s+/g, "\\s+");
  return new RegExp(`(?:^|\\s)${phrase}(?:$|\\s)`).test(normalizedText);
}

const CLAIM_GROUPS = {
  smoke: ["smoke", "smoky", "ash", "ashy", "char", "charred", "ember", "incense", "tobacco"],
  coffee: ["coffee", "cafe", "café", "arabica", "roast", "roasted"],
  cold: ["cold", "icy", "iced", "chilly", "cooling", "freezing", "air conditioning", "menthol", "camphor"],
  airy: ["air", "airy", "breathable", "ventilated", "moving", "transparent"],
  dense: ["dense", "density", "airless", "thick", "heavy", "compressed", "suffocating", "suffocate"],
  sweet: ["sweet", "sweetness", "syrup", "syrupy", "vanilla", "caramel", "praline", "sugar", "gourmand"],
  dry: ["dry", "dryness", "austere", "rooty", "arid"],
  performance: ["performance", "projection", "longevity", "lasting", "hours", "strong", "weak"],
};

function candidateFacts(candidate) {
  return normalize(JSON.stringify({
    evidence: candidate.evidence,
    risk: candidate.risk,
    unknowns: candidate.unknowns,
    trace: candidate.trace,
    decision: candidate.decision,
  }));
}

function canonicalIdentityMatches(answer, identities) {
  const text = normalize(answer);
  const matches = [];
  for (const identity of identities.filter(Boolean)) {
    const patterns = [
      {value: normalize(`${identity.brand || ""} ${identity.name || ""}`), specificity: 2},
      {value: normalize(identity.name), specificity: 1},
    ].filter((pattern, index, all) => pattern.value.length >= 4 && all.findIndex(other => other.value === pattern.value) === index);
    for (const pattern of patterns) {
      const phrase = esc(pattern.value).replace(/\s+/g, "\\s+");
      const matcher = new RegExp(`(?:^|\\s)(${phrase})(?=$|\\s)`, "g");
      for (const match of text.matchAll(matcher)) {
        const start = match.index + match[0].length - match[1].length;
        matches.push({identity, start, end: start + match[1].length, specificity: pattern.specificity});
      }
    }
  }

  const selected = [];
  for (const match of matches.sort((a, b) =>
    (b.end - b.start) - (a.end - a.start) || b.specificity - a.specificity || a.start - b.start
  )) {
    if (selected.some(existing => match.start < existing.end && existing.start < match.end)) continue;
    selected.push(match);
  }
  return selected.sort((a, b) => a.start - b.start);
}

function mentionedAllowedCandidates(answer, allowed) {
  const ids = new Set(canonicalIdentityMatches(answer, allowed).map(match => String(match.identity.fragranceId)));
  return allowed.filter(candidate => ids.has(String(candidate.fragranceId)));
}

function paragraphMentionsCandidate(paragraph, candidate) {
  const text = normalize(paragraph);
  const name = normalize(candidate.name);
  const full = normalize(`${candidate.brand} ${candidate.name}`);
  return text.includes(full) || text.includes(name);
}

function paragraphFor(answer, candidate, candidates) {
  const paragraphs = String(answer).split(/\n\s*\n/);
  const index = paragraphs.findIndex(paragraph => paragraphMentionsCandidate(paragraph, candidate));
  if (index < 0) return "";
  const attributed = [];
  for (let i = index; i < paragraphs.length; i += 1) {
    const mentionsOtherCandidate = i > index && candidates.some(other =>
      other !== candidate && paragraphMentionsCandidate(paragraphs[i], other)
    );
    if (mentionsOtherCandidate) break;
    attributed.push(paragraphs[i]);
  }
  return attributed.join("\n");
}

function unsupportedClaims(answer, mentioned) {
  const errors = [];
  for (const candidate of mentioned) {
    const paragraph = normalize(paragraphFor(answer, candidate, mentioned));
    const facts = candidateFacts(candidate);
    for (const [group, terms] of Object.entries(CLAIM_GROUPS)) {
      const claimed = terms.some(term => hasNormalizedTerm(paragraph, term));
      const supported = terms.some(term => hasNormalizedTerm(facts, term));
      if (claimed && !supported) errors.push(`unsupported ${group} claim for ${candidate.displayName}`);
    }
  }
  return errors;
}

function comparisonReferenceIsPromoted(answer, fragrance) {
  const identities = [...new Set([
    normalize(`${fragrance.brand || ""} ${fragrance.name || ""}`),
    normalize(fragrance.name),
  ].filter(value => value.length >= 4))];
  const text = normalize(answer);
  return identities.some(identity => {
    const phrase = esc(identity).replace(/\s+/g, "\\s+");
    const directAction = new RegExp(`(?:^|\\s)(?:buy|purchase|choose|sample|recommend|shortlist|pick|try|go\\s+with)(?:\\s+the)?\\s+${phrase}(?=$|\\s)`);
    const directVerdict = new RegExp(`(?:^|\\s)${phrase}\\s+(?:is|would\\s+be|should\\s+be)\\s+(?:(?:my|the|your)\\s+)?(?:winner|best\\s+pick|top\\s+pick|recommendation|choice|next\\s+bottle)(?=$|\\s)`);
    const promotedLine = new RegExp(`(?:^|\\n)\\s*(?:#{1,6}\\s*)?(?:\\d+[.)]\\s*|[-*]\\s*)${phrase}\\s*(?:$|[|:-]\\s*(?:winner|best\\s+pick|top\\s+pick|recommendation|choice|buy|shortlist))`, "m");
    return directAction.test(text) || directVerdict.test(text) || promotedLine.test(String(answer));
  });
}

function sectionText(answer, section, allSections) {
  const raw = String(answer || "");
  const title = String(section.title || "").trim();
  if (!title) return raw;
  const start = raw.search(new RegExp(esc(title).replace(/\\\s+/g, "\\s+"), "i"));
  if (start < 0) return "";
  const tail = raw.slice(start + title.length);
  const nextStarts = allSections
    .filter(other => other !== section && other.title)
    .map(other => tail.search(new RegExp(esc(String(other.title)).replace(/\\\s+/g, "\\s+"), "i")))
    .filter(index => index >= 0);
  return raw.slice(start, nextStarts.length ? start + title.length + Math.min(...nextStarts) : raw.length);
}

export function validateSelectiveModelResponse({answer, authoritativeResponse, allFragrances = [], comparisonReferences = []}) {
  const errors = [];
  const sections = authoritativeResponse?.sections || [];
  const allowed = sections.flatMap(section => (section.candidates || []).map(candidate => ({...candidate, taskId: section.taskId, sectionTitle: section.title})));
  const allowedById = new Map(allowed.map(candidate => [String(candidate.fragranceId), candidate]));
  const allowedIds = new Set(allowedById.keys());
  const comparisonIds = new Set(comparisonReferences.map(reference => String(reference.id)));
  const scopedTaskIds = new Set(sections.map(section => String(section.taskId)));
  const raw = String(answer || "").trim();

  if (!raw || raw.length < 100) errors.push("empty or implausibly short response");
  if (/\btask_[a-z0-9]+\b|\b(?:taskId|responseScopeTaskIds|AUTHORIZED CANDIDATES|AUTHORITATIVE V2 RESULT)\b/i.test(raw)) errors.push("internal adviser instructions leaked into the reply");
  if (/\[[ \t]*\][ \t]*\(#fragrance-|\[[ \t]*\][ \t]*\([^\r\n)]*\)|\*\*[ \t]*\*\*/i.test(raw)) errors.push("empty candidate name or link");

  for (const match of raw.matchAll(/\[([^\]]*)\]\(#fragrance-([^)]+)\)/gi)) {
    const [, label, id] = match;
    const candidate = allowedById.get(id);
    if (!candidate) errors.push(`candidate link is outside allowed retrieval: ${id}`);
    else if (!normalize(label).includes(normalize(candidate.name))) errors.push(`candidate link identity mismatch: ${id}`);
  }

  const mentioned = mentionedAllowedCandidates(raw, allowed);
  const mentionedIds = new Set(mentioned.map(candidate => String(candidate.fragranceId)));

  // Resolve overlapping canonical identities to the longest specific span before checking their roles.
  const catalogueMentions = canonicalIdentityMatches(raw, allFragrances);
  for (const {identity: fragrance} of catalogueMentions) {
    const id = String(fragrance.id || "");
    if (allowedIds.has(id)) continue;
    if (comparisonIds.has(id) && !comparisonReferenceIsPromoted(raw, fragrance)) continue;
    errors.push(`candidate invented or outside focused retrieval: ${fragrance.brand} ${fragrance.name}`.trim());
  }

  for (const candidate of mentioned) {
    if (!candidate.fragranceId || !candidate.brand || !candidate.name || !candidate.displayName) errors.push(`incomplete canonical identity: ${candidate.fragranceId || "unknown"}`);
    if (candidate.displayName.trim() !== `${candidate.brand} ${candidate.name}`.trim()) errors.push(`canonical identity mismatch: ${candidate.fragranceId}`);
    if (!scopedTaskIds.has(String(candidate.taskId))) errors.push(`wrong-task candidate: ${candidate.displayName}`);
    if (!allowedIds.has(String(candidate.fragranceId))) errors.push(`candidate contradicts deterministic eligibility: ${candidate.displayName}`);
    const budget = candidate.trace?.targetEvidence?.budgetEur;
    const price = candidate.trace?.candidateEvidence?.price?.[0]?.eur;
    if (budget != null && price != null && Number(price) > Number(budget)) errors.push(`budget violation for ${candidate.displayName}: ${price} > ${budget}`);
  }

  errors.push(...unsupportedClaims(raw, mentioned));

  // Candidate omission is valid, but omission of an entire focused task is not.
  for (const section of sections) {
    const candidates = section.candidates || [];
    const taskMentions = mentioned.filter(candidate => String(candidate.taskId) === String(section.taskId));
    if (candidates.length && taskMentions.length === 0) {
      const scopedText=normalize(sectionText(raw,section,sections)||(sections.length===1?raw:""));
      const explicitNoPurchase=/(?:wouldn t|would not|don t|do not|shouldn t|should not) (?:buy|bottle) (?:any|one|these|them)|(?:buy|bottle) none|none of (?:these|them).{0,40}(?:worth buying|convincing enough)|(?:save|keep) (?:the )?(?:money|budget|€?\d+)/.test(scopedText);
      if(!explicitNoPurchase)errors.push(`task coverage missing authorized candidate for ${section.title || section.taskId}`);
      continue;
    }
    if (!candidates.length) {
      const scopedText = normalize(sectionText(raw, section, sections));
      const explicitlyUnsupported = /(?:no|not|none|without).{0,50}(?:supported|defensible|eligible|authorized).{0,30}(?:candidate|winner|option|bottle)|(?:catalogue|catalog|search).{0,60}(?:has not|hasn t|does not|did not|found no).{0,40}(?:candidate|winner|option)/.test(scopedText);
      if (!explicitlyUnsupported) errors.push(`task coverage missing explicit no-supported-candidate statement for ${section.title || section.taskId}`);
    }
  }

  // Omission is explicitly valid. A selective answer may discuss one, some, or all allowed candidates.
  return {valid: errors.length === 0, errors: [...new Set(errors)], mentionedCandidateIds: [...mentionedIds], allowedCandidateIds: [...allowedIds]};
}

export function minimalValidationFallback() {
  return "The generated recommendation failed validation, so I’m not showing an unreliable answer. Retry or inspect the debug trace.";
}
