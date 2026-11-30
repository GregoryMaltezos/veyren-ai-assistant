const now = () => new Date().toISOString();
const text = value => typeof value === "string" ? value.trim() : "";
const array = value => Array.isArray(value) ? value : [];
const object = value => value && typeof value === "object" && !Array.isArray(value) ? value : {};
const parse = (value, fallback) => { try { return JSON.parse(value); } catch { return fallback; } };

export const BUTLER_CONVERSATION_VERSION = "butler-phase1-conversation-1";
export const BUTLER_TURN_ROLES = Object.freeze(["user", "assistant"]);

const schema = [
  `CREATE TABLE IF NOT EXISTS butler_conversation_threads (
    profile_id TEXT NOT NULL REFERENCES profiles(id), id TEXT NOT NULL,
    title TEXT, status TEXT NOT NULL DEFAULT 'ACTIVE', summary_json TEXT NOT NULL DEFAULT '{}',
    active_focus_json TEXT NOT NULL DEFAULT '{}', pending_clarification_json TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL, PRIMARY KEY(profile_id,id))`,
  `CREATE INDEX IF NOT EXISTS idx_butler_threads_profile_updated ON butler_conversation_threads(profile_id,updated_at)`,
  `CREATE TABLE IF NOT EXISTS butler_conversation_turns (
    profile_id TEXT NOT NULL, thread_id TEXT NOT NULL, id TEXT NOT NULL, sequence INTEGER NOT NULL,
    role TEXT NOT NULL CHECK(role IN ('user','assistant')), raw_text TEXT NOT NULL,
    response_json TEXT NOT NULL DEFAULT '{}', created_at TEXT NOT NULL,
    PRIMARY KEY(profile_id,id), UNIQUE(profile_id,thread_id,sequence),
    FOREIGN KEY(profile_id,thread_id) REFERENCES butler_conversation_threads(profile_id,id))`,
  `CREATE INDEX IF NOT EXISTS idx_butler_turns_thread_sequence ON butler_conversation_turns(profile_id,thread_id,sequence)`,
  `CREATE TABLE IF NOT EXISTS butler_tool_receipts (
    profile_id TEXT NOT NULL, thread_id TEXT NOT NULL, id TEXT NOT NULL, turn_id TEXT NOT NULL,
    tool_name TEXT NOT NULL, arguments_json TEXT NOT NULL, result_json TEXT NOT NULL,
    status TEXT NOT NULL, latency_ms INTEGER NOT NULL, created_at TEXT NOT NULL,
    PRIMARY KEY(profile_id,id), FOREIGN KEY(profile_id,thread_id) REFERENCES butler_conversation_threads(profile_id,id))`,
  `CREATE INDEX IF NOT EXISTS idx_butler_receipts_thread ON butler_tool_receipts(profile_id,thread_id,created_at)`,
  `CREATE TABLE IF NOT EXISTS butler_recommendation_references (
    profile_id TEXT NOT NULL, thread_id TEXT NOT NULL, id TEXT NOT NULL, turn_id TEXT NOT NULL,
    fragrance_id TEXT NOT NULL, recommendation_id TEXT, relation TEXT NOT NULL,
    created_at TEXT NOT NULL, PRIMARY KEY(profile_id,id),
    FOREIGN KEY(profile_id,thread_id) REFERENCES butler_conversation_threads(profile_id,id))`,
];

export function ensureButlerConversationSchema(db) {
  if (db?.exec) db.exec(schema.join(";"));
}

function id(prefix = "butler") {
  return `${prefix}-${globalThis.crypto?.randomUUID?.() || Math.random().toString(36).slice(2)}`;
}

function hydrateThread(row) {
  return row ? {
    id: row.id, profileId: row.profile_id, title: row.title, status: row.status,
    summary: parse(row.summary_json, {}), activeFocus: parse(row.active_focus_json, {}),
    pendingClarification: parse(row.pending_clarification_json, {}),
    createdAt: row.created_at, updatedAt: row.updated_at,
  } : null;
}

function hydrateTurn(row) {
  return row ? { id: row.id, profileId: row.profile_id, threadId: row.thread_id,
    sequence: Number(row.sequence), role: row.role, rawText: row.raw_text,
    response: parse(row.response_json, {}), createdAt: row.created_at } : null;
}

function hydrateReceipt(row) {
  return row ? { id: row.id, profileId: row.profile_id, threadId: row.thread_id,
    turnId: row.turn_id, toolName: row.tool_name, arguments: parse(row.arguments_json, {}),
    result: parse(row.result_json, {}), status: row.status, latencyMs: Number(row.latency_ms),
    createdAt: row.created_at } : null;
}

export async function createButlerThread(db, profileId, input = {}) {
  ensureButlerConversationSchema(db);
  const createdAt = input.createdAt || now(), threadId = text(input.id) || id("butler-thread");
  await db.prepare(`INSERT INTO butler_conversation_threads
    (profile_id,id,title,status,summary_json,active_focus_json,pending_clarification_json,created_at,updated_at)
    VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(profile_id,id) DO NOTHING`)
    .bind(profileId, threadId, text(input.title) || null, "ACTIVE", "{}", "{}", "{}", createdAt, createdAt).run();
  return readButlerThread(db, profileId, threadId);
}

export async function readButlerThread(db, profileId, threadId) {
  ensureButlerConversationSchema(db);
  return hydrateThread(await db.prepare("SELECT * FROM butler_conversation_threads WHERE profile_id=? AND id=?").bind(profileId, threadId).first());
}

export async function appendButlerTurn(db, profileId, threadId, input = {}) {
  ensureButlerConversationSchema(db);
  const thread = await readButlerThread(db, profileId, threadId);
  if (!thread) throw new Error("Conversation thread does not belong to profile");
  const role = text(input.role).toLowerCase();
  if (!BUTLER_TURN_ROLES.includes(role)) throw new Error("Invalid Butler turn role");
  const rawText = typeof input.rawText === "string" ? input.rawText : "";
  if (!rawText.trim()) throw new Error("Butler turn text is required");
  const turnId = text(input.id) || id(`butler-${role}-turn`), createdAt = input.createdAt || now();
  const existing = await db.prepare("SELECT * FROM butler_conversation_turns WHERE profile_id=? AND id=?").bind(profileId, turnId).first();
  if (existing) {
    const prior = hydrateTurn(existing);
    if (prior.threadId !== threadId || prior.role !== role || prior.rawText !== rawText || JSON.stringify(prior.response) !== JSON.stringify(object(input.response))) throw new Error("Butler turns are immutable");
    return prior;
  }
  const latest = await db.prepare("SELECT MAX(sequence) AS sequence FROM butler_conversation_turns WHERE profile_id=? AND thread_id=?").bind(profileId, threadId).first();
  const sequence = Number(latest?.sequence || 0) + 1;
  await db.prepare(`INSERT INTO butler_conversation_turns
    (profile_id,thread_id,id,sequence,role,raw_text,response_json,created_at) VALUES(?,?,?,?,?,?,?,?)`)
    .bind(profileId, threadId, turnId, sequence, role, rawText, JSON.stringify(object(input.response)), createdAt).run();
  await db.prepare("UPDATE butler_conversation_threads SET updated_at=? WHERE profile_id=? AND id=?").bind(createdAt, profileId, threadId).run();
  return readButlerTurn(db, profileId, turnId);
}

export async function readButlerTurn(db, profileId, turnId) {
  return hydrateTurn(await db.prepare("SELECT * FROM butler_conversation_turns WHERE profile_id=? AND id=?").bind(profileId, turnId).first());
}

export async function readButlerConversation(db, profileId, threadId, { turnLimit = 24, receiptLimit = 40 } = {}) {
  ensureButlerConversationSchema(db);
  const thread = await readButlerThread(db, profileId, threadId);
  if (!thread) return null;
  const turnSize = Math.max(1, Math.min(100, Number(turnLimit) || 24));
  const receiptSize = Math.max(1, Math.min(100, Number(receiptLimit) || 40));
  const [turns, receipts, references] = await Promise.all([
    db.prepare(`SELECT * FROM (SELECT * FROM butler_conversation_turns WHERE profile_id=? AND thread_id=? ORDER BY sequence DESC LIMIT ${turnSize}) ORDER BY sequence`).bind(profileId, threadId).all(),
    db.prepare(`SELECT * FROM butler_tool_receipts WHERE profile_id=? AND thread_id=? ORDER BY created_at DESC LIMIT ${receiptSize}`).bind(profileId, threadId).all(),
    db.prepare("SELECT * FROM butler_recommendation_references WHERE profile_id=? AND thread_id=? ORDER BY created_at").bind(profileId, threadId).all(),
  ]);
  return { ...thread, turns: array(turns.results).map(hydrateTurn), toolReceipts: array(receipts.results).map(hydrateReceipt).reverse(), recommendationReferences: array(references.results).map(row => ({ id: row.id, turnId: row.turn_id, fragranceId: row.fragrance_id, recommendationId: row.recommendation_id, relation: row.relation, createdAt: row.created_at })) };
}

export async function recordButlerToolReceipt(db, profileId, threadId, input = {}) {
  ensureButlerConversationSchema(db);
  const receipt = { id: text(input.id) || id("butler-tool"), turnId: text(input.turnId), toolName: text(input.toolName), arguments: object(input.arguments), result: object(input.result), status: text(input.status) || "OK", latencyMs: Math.max(0, Math.round(Number(input.latencyMs) || 0)), createdAt: input.createdAt || now() };
  if (!receipt.turnId || !receipt.toolName) throw new Error("Tool receipt requires turn and tool identity");
  await db.prepare(`INSERT INTO butler_tool_receipts(profile_id,thread_id,id,turn_id,tool_name,arguments_json,result_json,status,latency_ms,created_at)
    VALUES(?,?,?,?,?,?,?,?,?,?) ON CONFLICT(profile_id,id) DO NOTHING`).bind(profileId, threadId, receipt.id, receipt.turnId, receipt.toolName, JSON.stringify(receipt.arguments), JSON.stringify(receipt.result), receipt.status, receipt.latencyMs, receipt.createdAt).run();
  return receipt;
}

export async function recordButlerRecommendationReferences(db, profileId, threadId, turnId, references = [], createdAt = now()) {
  ensureButlerConversationSchema(db);
  for (const reference of array(references)) {
    const fragranceId = text(reference.fragranceId);
    if (!fragranceId) continue;
    const referenceId = text(reference.id) || `butler-reference-${threadId}-${turnId}-${fragranceId}-${text(reference.relation) || "mentioned"}`;
    await db.prepare(`INSERT INTO butler_recommendation_references(profile_id,thread_id,id,turn_id,fragrance_id,recommendation_id,relation,created_at)
      VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(profile_id,id) DO NOTHING`).bind(profileId, threadId, referenceId, turnId, fragranceId, text(reference.recommendationId) || null, text(reference.relation) || "mentioned", createdAt).run();
  }
}

export function buildConversationSummary(turns = [], prior = {}) {
  const recent = array(turns).slice(-12).map(turn => ({ id: turn.id, role: turn.role, text: String(turn.rawText || "").slice(0, 320) }));
  return { version: BUTLER_CONVERSATION_VERSION, kind: "CONVERSATION_SUMMARY", isEvidence: false, priorSummaryVersion: prior.version || null, turnCount: array(turns).length, recent };
}

export async function updateButlerThreadState(db, profileId, threadId, input = {}) {
  ensureButlerConversationSchema(db);
  const current = await readButlerThread(db, profileId, threadId);
  if (!current) throw new Error("Conversation thread does not belong to profile");
  const summary = object(input.summary), focus = object(input.activeFocus), pending = object(input.pendingClarification), updatedAt = input.updatedAt || now();
  await db.prepare(`UPDATE butler_conversation_threads SET summary_json=?,active_focus_json=?,pending_clarification_json=?,updated_at=? WHERE profile_id=? AND id=?`)
    .bind(JSON.stringify(summary), JSON.stringify(focus), JSON.stringify(pending), updatedAt, profileId, threadId).run();
  return readButlerThread(db, profileId, threadId);
}

export function isConversationSummaryEvidence(value) {
  return object(value).isEvidence === true;
}
