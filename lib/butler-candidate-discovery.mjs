import { resolveCatalogueMedia } from "./catalogue-media-resolver.mjs";
import { readHostedDiscoveryState } from "./hosted-discovery.mjs";

const array = value => Array.isArray(value) ? value : [];
const object = value => value && typeof value === "object" && !Array.isArray(value) ? value : {};
const text = value => typeof value === "string" ? value.trim() : "";
const normalized = value => text(value).normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const unique = values => [...new Set(values.filter(Boolean))];

const MIDDLE_EASTERN_COVERAGE_SEEDS = Object.freeze([
  "Lattafa", "Maison Alhambra", "Afnan", "Zimaya", "Fragrance World",
  "French Avenue", "Paris Corner", "Emir", "Khadlaj", "Swiss Arabian",
  "Rasasi", "Ajmal", "Ard Al Zaafaran", "Al Haramain", "Asdaaf",
]);

const PROFILE_DISCOVERY_TERMS = Object.freeze([
  "smoke", "incense", "leather", "suede", "resin", "coffee", "fresh", "cold", "dark", "oud",
]);

export const DEMO_RECOMMENDATION_PRESENTATION_PREFERENCE = Object.freeze({
  profileId: "profile-demo",
  durable: false,
  source: "STATIC_READ_ONLY_BUTLER_GUIDANCE",
  seriousCandidateRange: "2_TO_4_WHEN_SUPPORTED",
  bottleRule: "SHOW_ONLY_CONFIDENT_EXACT_VARIANT",
  noteRule: "RELIABLE_PYRAMID_OR_KEY_NOTES",
  contextFields: Object.freeze(["WHY_SURFACED", "STATUS", "MAIN_RISK", "RELIABLE_CURRENT_PRICE", "SEASON"]),
  casualMentions: "COMPACT",
  futurePersistence: "Move to a controlled-write user presentation preference when that path is enabled.",
});

export function buildBroadDiscoveryPlan({ request = "", bootstrapClaims = [] } = {}) {
  const requestText = normalized(request);
  const profileText = normalized(array(bootstrapClaims).map(claim => [claim.subject, claim.statement].filter(Boolean).join(" ")).join(" "));
  const asksForMiddleEastern = /middle eastern|arabian|arabic|clone house|affordable house/.test(requestText);
  const requestTerms = requestText.split(" ").filter(term => term.length >= 4 && !["what", "should", "seriously", "consider", "buying", "under", "broader", "field", "give", "obvious", "names"].includes(term));
  const thematicTerms = PROFILE_DISCOVERY_TERMS.filter(term => requestText.includes(term) || profileText.includes(term));
  return {
    strategy: "BROAD_IDENTITY_RETRIEVAL_FOR_VERIFICATION",
    asksForMiddleEastern,
    houseCoverageSeeds: asksForMiddleEastern ? [...MIDDLE_EASTERN_COVERAGE_SEEDS] : [],
    openMarketTerms: unique([...requestTerms, ...thematicTerms]).slice(0, 20),
    houseSeedsAreWhitelist: false,
    hardCodedFragrances: [],
    authorityBoundary: "DISCOVERY_IDENTITY_ONLY",
  };
}

async function discoveryRows(db, sql, args) {
  try { return array((await db.prepare(sql).bind(...args).all()).results); } catch { return []; }
}

function discoveryLead(row, reasonCodes) {
  return {
    id: row.id,
    brand: row.raw_brand,
    name: row.raw_name,
    concentration: row.raw_concentration || null,
    variant: row.raw_variant || null,
    releaseYear: Number(row.release_year) || null,
    candidateGroupId: row.candidate_group_id,
    canonicalMatchStatus: row.canonical_match_status,
    matchedCanonicalId: row.matched_canonical_id || null,
    authority: "DISCOVERY_ONLY",
    recommendationEligibility: "VERIFICATION_LEAD_ONLY",
    exclusionReasons: unique(reasonCodes),
  };
}

export async function retrieveBroadDiscoveryCandidates(db, { request = "", bootstrapClaims = [], budgetEur = null } = {}) {
  const plan = buildBroadDiscoveryPlan({ request, bootstrapClaims });
  const state = await readHostedDiscoveryState(db);
  if (!state.available) return { available: false, plan, recordsConsidered: 0, housesConsidered: [], verificationLeads: [], winnerEligibleCount: 0, exclusionSummary: {} };
  const base = "SELECT r.* FROM hosted_discovery_records r JOIN hosted_discovery_sources s ON s.version_id=r.version_id AND s.key=r.source_key WHERE r.version_id=? AND s.usage_state IN ('DISCOVERY_ONLY','CANONICAL_ELIGIBLE')";
  const batches = [];
  for (const house of plan.houseCoverageSeeds) {
    batches.push(discoveryRows(db, base + " AND r.normalized_brand=? ORDER BY r.release_year DESC,r.normalized_name LIMIT 20", [Number(state.id), normalized(house)]));
  }
  if (plan.openMarketTerms.length) {
    const clauses = plan.openMarketTerms.map(() => "r.normalized_full LIKE ?").join(" OR ");
    batches.push(discoveryRows(db, base + " AND (" + clauses + ") ORDER BY r.release_year DESC,r.normalized_brand,r.normalized_name LIMIT 300", [Number(state.id), ...plan.openMarketTerms.map(term => "%" + term + "%")]));
  }
  const resolved = await Promise.all(batches);
  const records = [...new Map(resolved.flat().map(row => [row.candidate_group_id || row.id, row])).values()];
  const perHouse = new Map();
  const selected = [];
  for (const row of records) {
    const house = normalized(row.raw_brand);
    const count = perHouse.get(house) || 0;
    if (count >= 2) continue;
    perHouse.set(house, count + 1);
    selected.push(row);
    if (selected.length >= 24) break;
  }
  const reasons = ["LOW_FACTUAL_DEPTH", "SPECULATIVE_ONLY"];
  if (Number.isFinite(Number(budgetEur))) reasons.push("PRICE_UNVERIFIED_FOR_BUDGET");
  const leads = selected.map(row => discoveryLead(row, [...reasons, ...(row.canonical_match_status === "UNMATCHED" ? ["POOR_EXACT_PRODUCT_CONFIDENCE"] : [])]));
  const exclusionSummary = {};
  for (const lead of leads) for (const reason of lead.exclusionReasons) exclusionSummary[reason] = (exclusionSummary[reason] || 0) + 1;
  return {
    available: true,
    version: state.version_key,
    plan,
    recordsConsidered: records.length,
    housesConsidered: unique(records.map(row => row.raw_brand)).sort(),
    verificationLeads: leads,
    winnerEligibleCount: 0,
    exclusionSummary,
    safety: "Discovery identities require separate canonical fact, sensory, price, availability, and media verification before recommendation eligibility.",
  };
}

function exactIdentityMedia(candidate, record) {
  if (String(record.fragrance_id || record.fragranceId || "") !== String(candidate.fragranceId || candidate.id || "")) return false;
  if (String(record.role || record.media_role || record.mediaRole || "").toUpperCase() !== "PRIMARY_PRODUCT_IMAGE") return false;
  if (record.identityMatch === false || record.identity_match === 0) return false;
  const expectedConcentration = normalized(candidate.concentration || candidate.evidence?.concentration);
  const mediaConcentration = normalized(record.concentration || record.media_concentration);
  if (expectedConcentration && expectedConcentration !== mediaConcentration) return false;
  const expectedVariant = normalized(candidate.variant || candidate.variantName || candidate.evidence?.variant);
  const mediaVariant = normalized(record.variant || record.media_variant);
  return !(expectedVariant && expectedVariant !== mediaVariant);
}

export function candidateImagePresentation(candidate, mediaRows = [], options = {}) {
  const supplied = array(mediaRows).filter(record => exactIdentityMedia(candidate, record));
  const records = supplied.map(record => ({...record,identityMatch:true}));
  const acceptable = records.filter(record => String(record.verification_state || record.verificationState || "").toUpperCase() === "VERIFIED");
  const resolved = resolveCatalogueMedia(acceptable, "card", options);
  if (resolved.kind !== "media") return { confidence: records.length ? "FALLBACK" : "MISSING", image:null, presentationState:resolved.presentationState };
  return { confidence:"VERIFIED_EXACT", image:resolved.url, presentationState:resolved.presentationState };
}

export function candidateNotePresentation(candidate) {
  const evidence = object(candidate?.evidence);
  const pyramid = object(evidence.notePyramid || evidence.note_pyramid || candidate?.notePyramid);
  const top = array(pyramid.top).filter(Boolean), heart = array(pyramid.heart).filter(Boolean), base = array(pyramid.base).filter(Boolean);
  if (top.length || heart.length || base.length) return { kind:"PYRAMID", top, heart, base };
  const notes = array(evidence.notes || candidate?.notes).filter(Boolean).slice(0, 8);
  return notes.length ? { kind:"KEY_NOTES", notes } : null;
}

function statusFor(candidate) {
  const decision = String(candidate.decision || candidate.disposition || "").toUpperCase();
  if (decision.includes("BUY")) return "BUY";
  if (decision.includes("RETEST")) return "RETEST";
  if (decision.includes("TEST") || decision.includes("SAMPLE")) return "TEST";
  if (decision.includes("HOLD") || decision === "NO_PURCHASE") return "HOLD";
  return "CURIOSITY";
}

function mainRisk(candidate) {
  const direct = array(candidate.risk || candidate.risks).map(item => text(typeof item === "string" ? item : item?.detail || item?.label)).find(Boolean);
  if (direct) return direct;
  return array(candidate.why?.factors).filter(item => ["CAUTION", "PENALTY", "STRONG_PENALTY"].includes(item.direction)).map(item => text(item.detail || item.label)).find(Boolean) || null;
}

function reliablePrice(candidate) {
  const price = candidate.currentPrice || candidate.price || candidate.trace?.personalized?.priceEur || candidate.evidence?.price;
  if (!price) return null;
  if (typeof price === "object") {
    const confidence = String(price.confidence || price.verificationState || "").toUpperCase();
    if (!price.current && !price.observedAt) return null;
    if (confidence && !["VERIFIED", "HIGH", "CURRENT"].includes(confidence)) return null;
    return { amount:Number(price.eur || price.amount), currency:price.currency || "EUR", sizeMl:Number(price.sizeMl) || null, observedAt:price.observedAt || null };
  }
  return null;
}

function whySurfaced(candidate) {
  return array(candidate.why?.factors).filter(item => item.direction === "SUPPORT").map(item => text(item.detail || item.label)).filter(Boolean).slice(0, 2);
}

export function buildRecommendationPresentation({ sections = [], mediaRows = [], profileId = "profile-demo", mediaOptions = {} } = {}) {
  const candidates = array(sections).flatMap(section => array(section.candidates).map(candidate => ({ sectionTitle:section.title || null, ...candidate })));
  const serious = candidates.filter(candidate => String(candidate.decision || candidate.disposition || "").toUpperCase() !== "RESEARCH_LEAD");
  const primary = serious.slice(0, 4).map(candidate => ({
    fragranceId:candidate.fragranceId,
    displayName:candidate.displayName || [candidate.brand, candidate.name].filter(Boolean).join(" "),
    image:candidateImagePresentation(candidate, mediaRows, mediaOptions),
    notes:candidateNotePresentation(candidate),
    whySurfaced:whySurfaced(candidate),
    status:statusFor(candidate),
    experienceStatus:(candidate.trace?.personalized?.directPositiveCount || candidate.trace?.personalized?.directNegativeCount) ? "KNOWN_DIRECT_EXPERIENCE" : candidate.collectionStatus || "NO_DIRECT_EXPERIENCE",
    mainRisk:mainRisk(candidate),
    currentPrice:reliablePrice(candidate),
    season:candidate.evidence?.season || null,
  }));
  const primaryIds = new Set(primary.map(item => item.fragranceId));
  const secondary = candidates.filter(candidate => !primaryIds.has(candidate.fragranceId)).map(candidate => ({ fragranceId:candidate.fragranceId, displayName:candidate.displayName || [candidate.brand,candidate.name].filter(Boolean).join(" "), status:statusFor(candidate), compact:true }));
  return { strategy:"BROAD_RETRIEVAL_NARROW_PRESENTATION", primaryRange:"2_TO_4_WHEN_SUPPORTED", primaryCandidates:primary, secondaryCandidates:secondary, preference:profileId === "profile-demo" ? DEMO_RECOMMENDATION_PRESENTATION_PREFERENCE : null };
}

export function summarizeCandidateExclusions(rankings = []) {
  const summary = {}, samples = {};
  const add = (code, id) => { summary[code] = (summary[code] || 0) + 1; if (!samples[code]) samples[code] = []; if (samples[code].length < 3) samples[code].push(id); };
  for (const entry of array(rankings)) {
    const candidate = entry.candidate || entry.pack || entry;
    const id = candidate.fragranceId || candidate.id || "unknown";
    const factors = array(candidate.why?.factors || candidate.trace?.personalized?.factors || candidate.personalized?.factors);
    for (const factor of factors) {
      if (!["CAUTION", "PENALTY", "STRONG_PENALTY"].includes(factor.direction)) continue;
      const code = ({ PRICE_VALUE:"WRONG_PRICE", REDUNDANCY:"REDUNDANT_WITH_COLLECTION", HARD_NO:"PERSONAL_HARD_NO_RISK", ACCESS:"UNAVAILABLE_OR_HARD_TO_SAMPLE", EVIDENCE_QUALITY:"LOW_EVIDENCE" })[factor.type] || factor.type;
      add(code, id);
      if (/dry|rooty/i.test(factor.detail || "")) add("DRYNESS_RISK", id);
      if (/dense|compressed|suffocat/i.test(factor.detail || "")) add("DENSITY_OR_COMPRESSION_RISK", id);
    }
    for (const reason of array(entry.reasons)) {
      if (/budget|price/i.test(reason)) add("WRONG_PRICE", id);
      else if (/task|require|required|constraint/i.test(reason)) add("TASK_MISMATCH", id);
      else if (/evidence|unknown|support/i.test(reason)) add("LOW_EVIDENCE", id);
      else add("OTHER_REJECTION", id);
    }
  }
  return { counts:summary, samples };
}
