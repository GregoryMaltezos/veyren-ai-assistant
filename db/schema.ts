import { index, integer, primaryKey, real, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

export const profiles = sqliteTable("profiles", {
  id: text("id").primaryKey(),
  displayName: text("display_name").notNull(),
  masterProfile: text("master_profile").notNull().default(""),
  settingsJson: text("settings_json").notNull().default("{}"),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const fragranceState = sqliteTable("fragrance_state", {
  profileId: text("profile_id").notNull().references(() => profiles.id),
  fragranceId: text("fragrance_id").notNull(),
  payloadJson: text("payload_json").notNull(),
  updatedAt: text("updated_at").notNull(),
}, table => [primaryKey({ columns: [table.profileId, table.fragranceId] })]);

export const evidenceEvents = sqliteTable("evidence_events", {
  id: text("id").notNull(),
  profileId: text("profile_id").notNull().references(() => profiles.id),
  fragranceId: text("fragrance_id"),
  kind: text("kind").notNull(),
  rawText: text("raw_text").notNull(),
  structuredJson: text("structured_json").notNull().default("{}"),
  occurredAt: text("occurred_at").notNull(),
  createdAt: text("created_at").notNull(),
}, table => [primaryKey({ columns: [table.profileId, table.id] })]);

export const recommendationOutcomes = sqliteTable("recommendation_outcomes", {
  id: text("id").notNull(),
  profileId: text("profile_id").notNull().references(() => profiles.id),
  fragranceId: text("fragrance_id").notNull(),
  recommendationJson: text("recommendation_json").notNull(),
  outcomeJson: text("outcome_json"),
  createdAt: text("created_at").notNull(),
  resolvedAt: text("resolved_at"),
}, table => [primaryKey({ columns: [table.profileId, table.id] })]);

export const catalogueFragrances = sqliteTable("catalogue_fragrances", {
  id: text("id").primaryKey(),
  canonicalBrand: text("canonical_brand").notNull(),
  canonicalName: text("canonical_name").notNull(),
  concentration: text("concentration"),
  variantName: text("variant_name"),
  identityKey: text("identity_key").notNull().default(""),
  verificationState: text("verification_state").notNull().default("LOW_CONFIDENCE"),
  gender: text("gender"),
  releaseYear: integer("release_year"),
  payloadJson: text("payload_json").notNull().default("{}"),
  updatedAt: text("updated_at").notNull(),
});

export const catalogueClaims = sqliteTable("catalogue_claims", {
  id: text("id").primaryKey(),
  fragranceId: text("fragrance_id").notNull().references(() => catalogueFragrances.id),
  sourceKey: text("source_key").notNull(),
  sourceRecordId: text("source_record_id"),
  sourceUrl: text("source_url"),
  fieldName: text("field_name").notNull(),
  valueJson: text("value_json").notNull(),
  confidence: integer("confidence").notNull().default(50),
  verificationState: text("verification_state").notNull().default("LOW_CONFIDENCE"),
  verified: integer("verified").notNull().default(0),
  active: integer("active").notNull().default(1),
  licenseId: text("license_id"),
  attribution: text("attribution"),
  importedAt: text("imported_at").notNull(),
});

export const catalogueSources = sqliteTable("catalogue_sources", {
  key: text("key").primaryKey(),
  name: text("name").notNull(),
  originUrl: text("origin_url"),
  metadataLicense: text("metadata_license"),
  mediaLicense: text("media_license"),
  attribution: text("attribution"),
  redistributionAllowed: integer("redistribution_allowed").notNull().default(0),
  metadataRedistributionAllowed: integer("metadata_redistribution_allowed").notNull().default(0),
  mediaRedistributionAllowed: integer("media_redistribution_allowed").notNull().default(0),
  adapterVersion: text("adapter_version"),
  status: text("status").notNull().default("accepted"),
  termsUrl: text("terms_url"),
  upstreamProvenance: text("upstream_provenance"),
  importedAt: text("imported_at").notNull(),
});

export const catalogueAliases = sqliteTable("catalogue_aliases", {
  id: text("id").primaryKey(),
  fragranceId: text("fragrance_id").notNull().references(() => catalogueFragrances.id),
  sourceKey: text("source_key").notNull(),
  sourceRecordId: text("source_record_id").notNull(),
  normalizedBrand: text("normalized_brand").notNull(),
  normalizedName: text("normalized_name").notNull(),
  normalizedConcentration: text("normalized_concentration").notNull().default(""),
  normalizedVariant: text("normalized_variant").notNull().default(""),
  createdAt: text("created_at").notNull(),
});

export const catalogueMedia = sqliteTable("catalogue_media", {
  id: text("id").primaryKey(),
  fragranceId: text("fragrance_id").notNull().references(() => catalogueFragrances.id),
  role: text("role").notNull(),
  sourceKey: text("source_key").notNull(),
  sourceUrl: text("source_url").notNull(),
  storageProvider: text("storage_provider").notNull().default("fixture"),
  originalStorageKey: text("original_storage_key"),
  cardStorageKey: text("card_storage_key"),
  mediumStorageKey: text("medium_storage_key"),
  fullStorageKey: text("full_storage_key"),
  cardPath: text("card_path"),
  mediumPath: text("medium_path"),
  fullPath: text("full_path"),
  width: integer("width"),
  height: integer("height"),
  mimeType: text("mime_type"),
  checksum: text("checksum"),
  licenseStatus: text("license_status"),
  retrievedAt: text("retrieved_at"),
  transformationVersion: text("transformation_version"),
  verificationState: text("verification_state").notNull().default("LOW_CONFIDENCE"),
  selected: integer("selected").notNull().default(0),
  importedAt: text("imported_at").notNull(),
});

export const catalogueImportRuns = sqliteTable("catalogue_import_runs", {
  id: text("id").primaryKey(), sourceKey: text("source_key").notNull(), status: text("status").notNull(), startedAt: text("started_at").notNull(), completedAt: text("completed_at"), rawRows: integer("raw_rows").notNull().default(0), processedRows: integer("processed_rows").notNull().default(0), errorText: text("error_text"),
});

export const catalogueStagingRows = sqliteTable("catalogue_staging_rows", {
  sourceKey: text("source_key").notNull(), sourceRecordId: text("source_record_id").notNull(), rowChecksum: text("row_checksum").notNull(), rawJson: text("raw_json").notNull(), normalizedJson: text("normalized_json"), status: text("status").notNull().default("STAGED"), canonicalFragranceId: text("canonical_fragrance_id"), errorText: text("error_text"), adapterVersion: text("adapter_version"), discoveryStrategy: text("discovery_strategy"), stagedAt: text("staged_at").notNull(), processedAt: text("processed_at"),
}, table => [primaryKey({columns:[table.sourceKey,table.sourceRecordId]})]);

export const catalogueIdentityReview = sqliteTable("catalogue_identity_review", {
  sourceKey: text("source_key").notNull(), sourceRecordId: text("source_record_id").notNull(), reason: text("reason").notNull(), candidateIdsJson: text("candidate_ids_json").notNull().default("[]"), createdAt: text("created_at").notNull(),
}, table => [primaryKey({columns:[table.sourceKey,table.sourceRecordId]})]);

export const catalogueNoteTerms = sqliteTable("catalogue_note_terms", {
  sourceKey: text("source_key").notNull(), sourceRecordId: text("source_record_id").notNull(), sourceWording: text("source_wording").notNull(), normalizedTerm: text("normalized_term").notNull(), taxonomyGroup: text("taxonomy_group"), language: text("language").notNull().default("en"), licenseId: text("license_id").notNull(), sourceUrl: text("source_url"), createdAt: text("created_at").notNull(),
}, table => [primaryKey({columns:[table.sourceKey,table.sourceRecordId,table.language]})]);

export const wearEvents = sqliteTable("wear_events", {
  id: text("id").notNull(),
  profileId: text("profile_id").notNull().references(() => profiles.id),
  fragranceId: text("fragrance_id").notNull(),
  wornAt: text("worn_at").notNull(),
  contextJson: text("context_json").notNull().default("{}"),
  note: text("note").notNull().default(""),
  createdAt: text("created_at").notNull(),
}, table => [primaryKey({ columns: [table.profileId, table.id] })]);

export const recommendationRuns = sqliteTable("recommendation_runs", {
  id: text("id").notNull(),
  profileId: text("profile_id").notNull().references(() => profiles.id),
  queryText: text("query_text").notNull(),
  constraintsJson: text("constraints_json").notNull().default("{}"),
  shortlistJson: text("shortlist_json").notNull().default("[]"),
  analystJson: text("analyst_json"),
  criticJson: text("critic_json"),
  createdAt: text("created_at").notNull(),
}, table => [primaryKey({ columns: [table.profileId, table.id] })]);

export const adviserV2Tasks = sqliteTable("adviser_v2_tasks", {
  id: text("id").notNull(),
  profileId: text("profile_id").notNull().references(() => profiles.id),
  topic: text("topic").notNull(),
  intent: text("intent").notNull(),
  budgetEur: real("budget_eur"),
  status: text("status").notNull().default("active"),
  taskJson: text("task_json").notNull().default("{}"),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, table => [primaryKey({ columns: [table.profileId, table.id] })]);

export const adviserV2Evidence = sqliteTable("adviser_v2_evidence", {
  id: text("id").notNull(),
  profileId: text("profile_id").notNull().references(() => profiles.id),
  subjectId: text("subject_id"),
  taskId: text("task_id"),
  claim: text("claim").notNull(),
  valueJson: text("value_json"),
  provenanceType: text("provenance_type").notNull(),
  sourceId: text("source_id"),
  confidence: integer("confidence").notNull().default(50),
  userConfirmed: integer("user_confirmed").notNull().default(0),
  observedAt: text("observed_at").notNull(),
  createdAt: text("created_at").notNull(),
}, table => [primaryKey({ columns: [table.profileId, table.id] })]);

export const adviserV2Runs = sqliteTable("adviser_v2_runs", {
  id: text("id").notNull(),
  profileId: text("profile_id").notNull().references(() => profiles.id),
  queryText: text("query_text").notNull(),
  intentJson: text("intent_json").notNull(),
  ledgerJson: text("ledger_json").notNull(),
  targetsJson: text("targets_json").notNull(),
  retrievalJson: text("retrieval_json").notNull(),
  criticJson: text("critic_json").notNull(),
  responseJson: text("response_json").notNull(),
  validationJson: text("validation_json").notNull(),
  createdAt: text("created_at").notNull(),
}, table => [primaryKey({ columns: [table.profileId, table.id] })]);

export const adviserV2HypothesisRevisions = sqliteTable("adviser_v2_hypothesis_revisions", {
  profileId: text("profile_id").notNull().references(() => profiles.id),
  hypothesisId: text("hypothesis_id").notNull(),
  revision: integer("revision").notNull(),
  payloadJson: text("payload_json").notNull(),
  createdAt: text("created_at").notNull(),
}, table => [primaryKey({columns: [table.profileId, table.hypothesisId, table.revision]})]);

export const profileBootstrapSources = sqliteTable("profile_bootstrap_sources", {
  profileId: text("profile_id").notNull().references(() => profiles.id),
  id: text("id").notNull(), sourceType: text("source_type").notNull(), sourceName: text("source_name").notNull(), sourceVersion: text("source_version").notNull(),
  contentHash: text("content_hash").notNull(), rawText: text("raw_text").notNull(), metadataJson: text("metadata_json").notNull().default("{}"), importedAt: text("imported_at").notNull(),
}, table => [primaryKey({columns:[table.profileId,table.id]}),uniqueIndex("uq_profile_bootstrap_source_version").on(table.profileId,table.sourceType,table.sourceName,table.sourceVersion)]);

export const profileBootstrapClaims = sqliteTable("profile_bootstrap_claims", {
  profileId:text("profile_id").notNull().references(()=>profiles.id),id:text("id").notNull(),sourceId:text("source_id").notNull(),claimKey:text("claim_key").notNull(),claimType:text("claim_type").notNull(),subject:text("subject").notNull(),statement:text("statement").notNull(),sentiment:text("sentiment"),confidence:text("confidence").notNull(),scopeJson:text("scope_json").notNull().default("{}"),payloadJson:text("payload_json").notNull().default("{}"),status:text("status").notNull().default("ACTIVE"),createdAt:text("created_at").notNull(),
},table=>[primaryKey({columns:[table.profileId,table.id]}),uniqueIndex("uq_profile_bootstrap_claim").on(table.profileId,table.sourceId,table.claimKey)]);

export const profileBootstrapReconciliations = sqliteTable("profile_bootstrap_reconciliations", {
  profileId:text("profile_id").notNull().references(()=>profiles.id),id:text("id").notNull(),sourceId:text("source_id").notNull(),identityKey:text("identity_key").notNull(),requestedStatus:text("requested_status"),resolution:text("resolution").notNull(),fragranceId:text("fragrance_id"),priorStatus:text("prior_status"),appliedStatus:text("applied_status"),payloadJson:text("payload_json").notNull().default("{}"),createdAt:text("created_at").notNull(),
},table=>[primaryKey({columns:[table.profileId,table.id]}),uniqueIndex("uq_profile_bootstrap_reconciliation").on(table.profileId,table.sourceId,table.identityKey)]);

export const fragranceStateHistory = sqliteTable("fragrance_state_history", {
  profileId:text("profile_id").notNull().references(()=>profiles.id),
  id:text("id").notNull(),
  fragranceId:text("fragrance_id").notNull(),
  priorPayloadJson:text("prior_payload_json"),
  resultingPayloadJson:text("resulting_payload_json").notNull(),
  mutationSource:text("mutation_source").notNull(),
  mutationId:text("mutation_id").notNull(),
  createdAt:text("created_at").notNull(),
},table=>[
  primaryKey({columns:[table.profileId,table.id]}),
  uniqueIndex("uq_fragrance_state_history_mutation").on(table.profileId,table.mutationId),
  index("idx_fragrance_state_history_profile_fragrance").on(table.profileId,table.fragranceId,table.createdAt),
]);

export const butlerConversationThreads = sqliteTable("butler_conversation_threads", {
  profileId:text("profile_id").notNull().references(()=>profiles.id), id:text("id").notNull(),
  title:text("title"), status:text("status").notNull().default("ACTIVE"), summaryJson:text("summary_json").notNull().default("{}"),
  activeFocusJson:text("active_focus_json").notNull().default("{}"), pendingClarificationJson:text("pending_clarification_json").notNull().default("{}"),
  createdAt:text("created_at").notNull(), updatedAt:text("updated_at").notNull(),
},table=>[primaryKey({columns:[table.profileId,table.id]})]);

export const butlerConversationTurns = sqliteTable("butler_conversation_turns", {
  profileId:text("profile_id").notNull(), threadId:text("thread_id").notNull(), id:text("id").notNull(), sequence:integer("sequence").notNull(),
  role:text("role").notNull(), rawText:text("raw_text").notNull(), responseJson:text("response_json").notNull().default("{}"), createdAt:text("created_at").notNull(),
},table=>[primaryKey({columns:[table.profileId,table.id]}),uniqueIndex("uq_butler_turn_sequence").on(table.profileId,table.threadId,table.sequence)]);

export const butlerToolReceipts = sqliteTable("butler_tool_receipts", {
  profileId:text("profile_id").notNull(), threadId:text("thread_id").notNull(), id:text("id").notNull(), turnId:text("turn_id").notNull(),
  toolName:text("tool_name").notNull(), argumentsJson:text("arguments_json").notNull(), resultJson:text("result_json").notNull(), status:text("status").notNull(), latencyMs:integer("latency_ms").notNull(), createdAt:text("created_at").notNull(),
},table=>[primaryKey({columns:[table.profileId,table.id]})]);

export const butlerRecommendationReferences = sqliteTable("butler_recommendation_references", {
  profileId:text("profile_id").notNull(), threadId:text("thread_id").notNull(), id:text("id").notNull(), turnId:text("turn_id").notNull(),
  fragranceId:text("fragrance_id").notNull(), recommendationId:text("recommendation_id"), relation:text("relation").notNull(), createdAt:text("created_at").notNull(),
},table=>[primaryKey({columns:[table.profileId,table.id]})]);

export const personalEvidenceClassifications = sqliteTable("personal_evidence_classifications", {
  profileId:text("profile_id").notNull(), evidenceId:text("evidence_id").notNull(), classificationVersion:text("classification_version").notNull(),
  evidenceType:text("evidence_type").notNull(), isPrimary:integer("is_primary").notNull().default(0), rationale:text("rationale"), createdAt:text("created_at").notNull(),
},table=>[
  primaryKey({columns:[table.profileId,table.evidenceId,table.classificationVersion,table.evidenceType]}),
  index("idx_personal_evidence_classifications_profile_type").on(table.profileId,table.evidenceType,table.createdAt),
]);

export const releaseCandidates = sqliteTable("release_candidates", {
  id:text("id").primaryKey(), identityKey:text("identity_key").notNull().unique(), brand:text("brand").notNull(), name:text("name").notNull(),
  concentration:text("concentration"), variant:text("variant"), releaseYear:integer("release_year").notNull(), canonicalId:text("canonical_id"),
  identityStatus:text("identity_status").notNull(), factsJson:text("facts_json").notNull(), sourcesJson:text("sources_json").notNull(),
  reviewState:text("review_state").notNull().default("STAGED"), createdAt:text("created_at").notNull(), refreshedAt:text("refreshed_at").notNull(),
},table=>[index("idx_release_year").on(table.releaseYear,table.refreshedAt)]);

export const releaseCandidateActions = sqliteTable("release_candidate_actions", {
  profileId:text("profile_id").notNull(), candidateId:text("candidate_id").notNull(), state:text("state").notNull(), updatedAt:text("updated_at").notNull(),
},table=>[primaryKey({columns:[table.profileId,table.candidateId]})]);

export const releaseCandidateActionEvents = sqliteTable("release_candidate_action_events", {
  profileId:text("profile_id").notNull(), id:text("id").notNull(), candidateId:text("candidate_id").notNull(), priorState:text("prior_state").notNull(),
  resultingState:text("resulting_state").notNull(), createdAt:text("created_at").notNull(),
},table=>[primaryKey({columns:[table.profileId,table.id]})]);
