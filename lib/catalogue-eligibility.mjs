const NON_FRAGRANCE_TERMS = /\b(?:deodorant|antiperspirant|body\s+spray|body\s+mist|fragrance\s+mist|aftershave|shower\s+(?:gel|wash)|body\s+wash|candle|diffuser|room\s+spray|linen\s+spray|gift\s+set|sample\s+set|discovery\s+set|miniature\s+set|deodorant\s+stick|grooming)\b/i;
const FINE_FRAGRANCE_TERMS = /\b(?:eau\s+de\s+(?:parfum|toilette|cologne)|parfum|extrait|cologne|perfume|fragrance|attar|oil)\b/i;

function parsePayload(row = {}) {
  if (row.payload && typeof row.payload === 'object') return row.payload;
  if (typeof row.payload_json === 'string') {
    try { return JSON.parse(row.payload_json) || {}; } catch { return {}; }
  }
  return {};
}

function claimText(claims = []) {
  return claims.flatMap(claim => {
    if (claim == null) return [];
    if (typeof claim === 'string') return [claim];
    const value = claim.value ?? claim.value_json;
    if (typeof value === 'string') {
      try { return [JSON.stringify(JSON.parse(value))]; } catch { return [value]; }
    }
    return value == null ? [] : [JSON.stringify(value)];
  }).join(' ');
}

export function classifyCatalogueProduct(row = {}, claims = []) {
  const payload = parsePayload(row);
  const text = [row.canonical_brand, row.canonical_name, row.brand, row.name, row.concentration, row.variant_name, row.variant, row.raw_brand, row.raw_name, row.raw_concentration, row.raw_variant, payload.productType, payload.product_type, payload.category, payload.format, claimText(claims)].filter(Boolean).join(' ');
  if (NON_FRAGRANCE_TERMS.test(text)) return 'NON_FRAGRANCE';
  // A known personal-care aerosol with no perfume concentration is a product
  // listing, while legitimate perfume oils, attars, colognes, and niche houses
  // remain eligible without a brand blacklist.
  const brand = String(row.canonical_brand || row.brand || row.raw_brand || payload.brand || '').trim().toUpperCase();
  const hasFineSignal = FINE_FRAGRANCE_TERMS.test(text);
  if (/\b(?:AXE|LYNX)\b/i.test(brand) && !hasFineSignal) return 'NON_FRAGRANCE';
  return hasFineSignal || row.concentration || payload.concentration || payload.perfumer || payload.pyramid || payload.notes ? 'FINE_FRAGRANCE' : 'AMBIGUOUS_FRAGRANCE_PRODUCT';
}

export function isNormalCatalogueProduct(row = {}, claims = []) {
  // Local usable identities are allowed to remain searchable when the source
  // has not supplied a concentration or pyramid yet. Only explicit product
  // pollution is removed from normal catalogue surfaces.
  return classifyCatalogueProduct(row, claims) !== 'NON_FRAGRANCE';
}
