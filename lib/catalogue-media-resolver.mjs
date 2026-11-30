const DEFAULT_FIXTURE_BASE = "/media/catalogue";
import { mediaUseAllowed } from './catalogue-media-policy.mjs';

export const MEDIA_STORAGE_PROVIDERS = Object.freeze({
  FIXTURE: "fixture",
  PUBLIC: "public",
  EXTERNAL: "external",
  REMOTE: "remote",
  LOCAL: "local",
});

export const MEDIA_PRESENTATION_STATES = Object.freeze({
  VERIFIED_EXACT_PRODUCT_IMAGE: "VERIFIED_EXACT_PRODUCT_IMAGE",
  MEDIA_EXISTS_UNUSABLE: "MEDIA_EXISTS_UNUSABLE",
  NO_MEDIA_AVAILABLE: "NO_MEDIA_AVAILABLE",
});

function cleanKey(value) {
  const key = String(value || "").replaceAll("\\", "/").replace(/^\/+/, "");
  if (!key || key.split("/").some(part => part === "..")) throw new Error("Unsafe media storage key");
  return key;
}

function joinUrl(base, key) {
  return `${String(base).replace(/\/+$/, "")}/${cleanKey(key).split("/").map(encodeURIComponent).join("/")}`;
}

function remoteIdentityBound(record) {
  if (record.identityMatch === true || record.identity_match === 1) return true;
  const mediaIdentity = record.identityKey || record.identity_key || record.fragranceIdentityKey || record.fragrance_identity_key;
  const expectedIdentity = record.expectedIdentityKey || record.expected_identity_key || record.canonicalIdentityKey || record.canonical_identity_key;
  if (mediaIdentity && expectedIdentity && String(mediaIdentity) === String(expectedIdentity)) return true;
  return Boolean(record.fragranceId && record.canonicalFragranceId && String(record.fragranceId) === String(record.canonicalFragranceId));
}

function productAllowed(record, role, options) {
  const verification = String(record.verificationState || record.verification_state || "").toUpperCase();
  return role === "card" || role === "medium" || role === "full"
    ? String(record.mediaRole || record.media_role || record.role || "").toUpperCase() === "PRIMARY_PRODUCT_IMAGE"
      && verification === "VERIFIED"
      && remoteIdentityBound(record)
      && mediaUseAllowed(record, options)
    : false;
}

export function resolveMediaUrl(record, role = "card", options = {}) {
  if (!record) return null;
  const provider = String(record.storageProvider || record.storage_provider || "fixture");
  const explicit = record[`${role}Url`] || record[`${role}_url`];
  if (!productAllowed(record, role, options)) return null;
  if (explicit && /^https:\/\//i.test(explicit) && options.allowRemote === true) return explicit;
  const roleKey = record[`${role}StorageKey`] || record[`${role}_storage_key`] || record[`${role}Path`] || record[`${role}_path`];
  if (!roleKey) return null;
  if (provider === MEDIA_STORAGE_PROVIDERS.REMOTE) return options.allowRemote === true && /^https:\/\//i.test(roleKey) ? roleKey : null;
  if (provider === MEDIA_STORAGE_PROVIDERS.LOCAL) return options.allowLocal === true && /^media\/[a-z0-9_-]+\/[a-f0-9]{64}\/(?:card|medium|full)\.webp$/.test(roleKey)
    ? `/__veyren-local-catalogue-media?key=${encodeURIComponent(roleKey)}` : null;
  if (provider === MEDIA_STORAGE_PROVIDERS.PUBLIC) return joinUrl('/', roleKey);
  if (provider === MEDIA_STORAGE_PROVIDERS.EXTERNAL) {
    const base = options.externalBaseUrl || globalThis.process?.env?.OLFACTA_MEDIA_BASE_URL;
    return base ? joinUrl(base, roleKey) : null;
  }
  return joinUrl(options.fixtureBaseUrl || DEFAULT_FIXTURE_BASE, roleKey);
}

export function resolveCatalogueMedia(records = [], role = "card", options = {}) {
  const hadRecords = records.length > 0;
  const selected = records
    .filter(record => Number(record.selected ?? 1) === 1 && !["CONFLICTED", "MISSING"].includes(record.verificationState || record.verification_state))
    .sort((a, b) => String(a.id || "").localeCompare(String(b.id || "")))[0];
  const url = resolveMediaUrl(selected, role, options);
  if (url) {
    const checksum = selected.checksum || selected.transformationVersion || selected.transformation_version;
    const version = checksum ? `${url.includes('?')?'&':'?'}v=${encodeURIComponent(String(checksum).slice(0, 32))}` : "";
    return { kind: "media", url: `${url}${version}`, record: selected, presentationState: MEDIA_PRESENTATION_STATES.VERIFIED_EXACT_PRODUCT_IMAGE, rightsState: selected.licenseStatus || selected.license_status || "UNRESOLVED" };
  }
  return { kind: "fallback", url: null, reason: hadRecords ? "Media exists but is unusable" : "No resolved media is available", presentationState: hadRecords ? MEDIA_PRESENTATION_STATES.MEDIA_EXISTS_UNUSABLE : MEDIA_PRESENTATION_STATES.NO_MEDIA_AVAILABLE };
}

export function responsiveMediaContract(records = [], options = {}) {
  const card = resolveCatalogueMedia(records, "card", options), medium = resolveCatalogueMedia(records, "medium", options), full = resolveCatalogueMedia(records, "full", options);
  const urls = [card, medium, full].filter(item => item.kind === "media").map(item => item.url);
  return { card, medium, full, srcSet: urls.join(", "), sizes: "(max-width: 720px) 42vw, (max-width: 1200px) 240px, 320px", presentationState: card.presentationState || medium.presentationState || full.presentationState };
}

export function referenceFixtureMedia(fragranceId) {
  // Historical derivatives have no exact-image provenance or reuse clearance.
  // Keep the API for legacy callers, but never promote those files to display media.
  void fragranceId;
  return [];
}
