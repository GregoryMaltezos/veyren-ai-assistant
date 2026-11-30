import {openDemo} from './store.mjs';
import {runButlerTurn,requestOllamaButler} from '../lib/butler-runtime.mjs';
import {readButlerConversation} from '../lib/butler-conversation.mjs';
const {db,sqlite}=openDemo('.demo/conversations.sqlite');
const live=process.argv.includes('--ollama');
let step=0;
const fixtureModel=async()=>++step===1?{message:{role:'assistant',content:'',tool_calls:[{function:{name:'get_collection',arguments:{limit:10}}}]}}:{message:{role:'assistant',content:JSON.stringify({prose:'Your synthetic collection contains Citrus Study (owned) and Amber Study (sampled). Ownership alone does not prove preference.',blocks:[],focus_updates:{},cited_tool_receipts:[],clarification_question:null})}};
try {
 const result=await runButlerTurn({db,profileId:'profile-demo',input:{message:'What is in my collection?',model:process.env.OLLAMA_MODEL||'qwen3:14b'},modelClient:live?payload=>requestOllamaButler(fetch,'http://127.0.0.1:11434/api/chat',payload,{signal:AbortSignal.timeout(60000)}):fixtureModel});
 const saved=await readButlerConversation(db,'profile-demo',result.threadId);
 console.log(JSON.stringify({mode:live?'OLLAMA_LIVE_UNVERIFIED':'SCRIPTED_MODEL_REAL_TOOLS',runtimeState:result.runtimeState,answer:result.prose,persistedTurns:saved.turns.length,tools:saved.toolReceipts.map(r=>({name:r.toolName,status:r.status})),threadId:result.threadId},null,2));
} finally {sqlite.close()}
