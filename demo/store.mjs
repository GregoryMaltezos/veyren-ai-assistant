import {DatabaseSync} from 'node:sqlite';
import {mkdirSync} from 'node:fs';
import path from 'node:path';
import {ensureButlerConversationSchema} from '../lib/butler-conversation.mjs';
export function openDemo(filename=':memory:'){
 if(filename!==':memory:')mkdirSync(path.dirname(filename),{recursive:true});
 const sqlite=new DatabaseSync(filename);
 sqlite.exec(`PRAGMA foreign_keys=ON;
 CREATE TABLE IF NOT EXISTS profiles(id TEXT PRIMARY KEY);
 CREATE TABLE IF NOT EXISTS fragrance_state(profile_id TEXT, fragrance_id TEXT, payload_json TEXT, updated_at TEXT);
 INSERT OR IGNORE INTO profiles VALUES('profile-demo');`);
 if(!sqlite.prepare('SELECT 1 FROM fragrance_state LIMIT 1').get()){
  const put=sqlite.prepare('INSERT INTO fragrance_state VALUES(?,?,?,?)');
  for(const [id,name,status] of [['demo-citrus','Citrus Study','OWNED'],['demo-amber','Amber Study','SAMPLED']])put.run('profile-demo',id,JSON.stringify({brand:'Fictional House',name,status}),'2026-01-01');
 }
 ensureButlerConversationSchema(sqlite);
 const db={exec:sql=>sqlite.exec(sql),prepare(sql){const make=(args=[])=>({bind:(...values)=>make(values),async all(){return {results:sqlite.prepare(sql).all(...args)}},async first(){return sqlite.prepare(sql).get(...args)||null},async run(){return sqlite.prepare(sql).run(...args)}});return make()}};
 return {db,sqlite};
}
