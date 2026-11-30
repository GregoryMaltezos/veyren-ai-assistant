export const PUBLIC_MEDIA_RIGHTS = new Set(['CLEARED', 'REDISTRIBUTABLE', 'MEDIA_CLEARED', 'PUBLIC_REUSE_CLEARED']);
export const LOCAL_MEDIA_RIGHTS = 'LOCAL_REFERENCE_MEDIA';

export function mediaUseAllowed(record, { allowLocal = false } = {}) {
  const rights = String(record?.licenseStatus || record?.license_status || record?.rightsState || record?.rights_state || '').toUpperCase();
  if (rights === LOCAL_MEDIA_RIGHTS) return allowLocal && String(record?.storageProvider || record?.storage_provider || '') === 'local';
  if (!PUBLIC_MEDIA_RIGHTS.has(rights)) return false;
  return ![record?.mediaRedistributionAllowed, record?.media_redistribution_allowed, record?.redistributionAllowed, record?.redistribution_allowed].some(value => value === false || value === 0);
}

export function publicMediaEligible(record) {
  return mediaUseAllowed(record, { allowLocal: false });
}
