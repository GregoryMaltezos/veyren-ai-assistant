const REGISTRY = Object.freeze({
  "profile-demo": Object.freeze({
    compact: Object.freeze({
      aliases:["compact","crowded"],
      searchTerms:["compact","crowded","close"],
      meaning:"A fictional demo preference for fragrances whose notes feel closely grouped.",
      notTheSameAs:["strong projection","sweetness"],
      examples:["Demo House Amber One","Demo House Amber Two"],
      relationship:"Fictional labels demonstrate a profile-scoped semantic dictionary.",
    }),
    bright: Object.freeze({
      aliases:["bright"],
      searchTerms:["citrus","sparkling"],
    }),
  }),
});

const normalized = value => String(value ?? "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

export function resolvePersonalConcept(profileId, value) {
  const needle=normalized(value), concepts=REGISTRY[profileId] || {};
  return Object.entries(concepts).find(([,concept])=>concept.aliases.some(alias=>needle.includes(normalized(alias))))?.[1] || null;
}
