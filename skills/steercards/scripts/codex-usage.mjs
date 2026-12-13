import { createReadStream } from 'node:fs';
import { mkdir, open, rename, readFile, readdir, stat, unlink, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';

async function conversationTitle(index, thread, fallback) {
  let title = fallback;
  try {
    await readRecords(index,0,row=>{
      if (row.id === thread && typeof row.thread_name === 'string' && row.thread_name.trim()) title=row.thread_name;
    });
  } catch { /* Some clients expose only a rollout; use the supplied task title there. */ }
  return title.replace(/[\r\n\t]+/g,' ').trim().slice(0,160);
}

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const script = fileURLToPath(import.meta.url);
const interval = 60_000;

// Inspect filenames only until finding the explicitly selected thread.
export async function findRollout(root, thread) {
  if (!uuid.test(thread)) throw Error('Codex thread ID is unavailable.');
  async function visit(dir, depth) {
    const entries = (await readdir(dir,{withFileTypes:true})).sort((a,b)=>b.name.localeCompare(a.name));
    for (const entry of entries) {
      const path = join(dir,entry.name);
      if (depth === 3 && entry.isFile() && entry.name.endsWith('-'+thread+'.jsonl')) return path;
      if (depth < 3 && entry.isDirectory() && /^\d{2,4}$/.test(entry.name)) {
        const found = await visit(path,depth+1);
        if (found) return found;
      }
    }
  }
  const path = await visit(root,0);
  if (!path) throw Error('No rollout file for the current Codex thread.');
  return path;
}

// Keep the response delta, never the duplicate token_count or thread-wide cumulative counter.
export function turnMeter(thread, selectedTurn) {
  const turn = selectedTurn;
  let finished = false, revision = 0, seenInput = false, seenOutput = false;
  let input = 0, output = 0, missing = false, activeTurn, observedStart = false;
  const responses = new Set();
  const deltas = [];
  return {
    observe({type,payload:p}) {
      if (!p) return;
      if (type === 'event_msg' && p.type === 'task_started') {
        activeTurn = p.turn_id;
        if (selectedTurn && activeTurn === turn) finished = false;
        else if (selectedTurn && observedStart) finished = true;
        if (activeTurn === turn) observedStart = true;
      }
      if (!selectedTurn) {
        if (type === 'event_msg' && p.type === 'task_complete' && p.turn_id === activeTurn) activeTurn = undefined;
        return;
      }
      if (type === 'event_msg' && p.type === 'task_complete' && p.turn_id === turn) finished = true;
      if (type !== 'token_usage_record' || p.thread_id !== thread || p.turn_id !== turn) return;
      if (typeof p.response_id !== 'string' || !p.response_id) { missing = true; deltas.push([null,null]); revision++; return; }
      if (responses.has(p.response_id)) return;
      responses.add(p.response_id);
      const add = (value) => Number.isSafeInteger(value) && value >= 0;
      deltas.push([add(p.usage?.input_tokens) ? p.usage.input_tokens : null,
        add(p.usage?.output_tokens) ? p.usage.output_tokens : null]);
      if (add(p.usage?.input_tokens)) { input += p.usage.input_tokens; seenInput = true; } else missing = true;
      if (add(p.usage?.output_tokens)) { output += p.usage.output_tokens; seenOutput = true; } else missing = true;
      revision++;
    },
    get activeTurn() { return activeTurn; },
    get finished() { return finished; },
    snapshot(boundaries) {
      if (!boundaries?.length || !revision)
        return {revision,input:seenInput ? input : null,output:seenOutput ? output : null,partial:missing || !seenInput || !seenOutput};
      // A boundary starts at the next unique response. A single Code Mode batch
      // can start several cards at once; label those indivisible responses explicitly.
      const cards = new Map();
      let index = 0;
      for (const [position, delta] of deltas.entries()) {
        while (boundaries[index+1]?.start <= position) index++;
        const {ids,name} = boundaries[index];
        for (const [rank,cardId] of ids.entries()) {
          const card = cards.get(cardId) ?? {cardId,input:null,output:null,partial:false,items:new Map()};
          const item = card.items.get(name) ?? {name,input:null,output:null,partial:false};
          for (const [i,key] of ['input','output'].entries()) {
            const n = delta[i];
            if (n === null) { item.partial = card.partial = true; continue; }
            const count = Math.floor(n / ids.length) + Number(rank < n % ids.length);
            item[key] = (item[key] ?? 0) + count;
            card[key] = (card[key] ?? 0) + count;
          }
          card.items.set(name,item);
          cards.set(cardId,card);
        }
      }
      const allocations = Array.from(cards.values(),({items,...card})=>({...card,workItems:[...items.values()]}));
      const total = this.snapshot();
      return allocations.length === 1 ? {...total,cardId:allocations[0].cardId,workItems:allocations[0].workItems}
        : {...total,cardId:allocations[0].cardId,allocations};
    },
  };
}

// Advance only past complete lines. A write interrupted mid-JSON is retried on the next read.
export async function readRecords(path, offset, visit) {
  const size = (await stat(path)).size;
  if (offset > size) throw Error('Codex rollout was truncated.');
  if (size === offset) return offset;
  let tail = Buffer.alloc(0);
  for await (const chunk of createReadStream(path,{start:offset,end:size-1})) {
    const bytes = Buffer.concat([tail,chunk]);
    let start = 0, end;
    while ((end=bytes.indexOf(10,start)) !== -1) {
      const line = bytes.subarray(start,end);
      if (line.length) visit(JSON.parse(line.toString('utf8')));
      start = end+1;
    }
    offset += start;
    tail = bytes.subarray(start);
  }
  return offset;
}

function report(job, snapshot) {
  const request = {cardId:job.cardId,threadId:job.thread,turnId:job.turn,title:job.title,agentProfileId:job.agentProfileId,...snapshot};
  const data = execFileSync(process.execPath,['--',resolve('.steercards/cli/codex.mjs'),'call','report_codex_card_usage','--stdin'],
    {input:JSON.stringify(request),encoding:'utf8',stdio:['pipe','pipe','pipe'],timeout:20_000,maxBuffer:1024*1024});
  const response = JSON.parse(data);
  if (!(response.structuredContent ?? response).ok) throw Error('Card usage report was not accepted.');
}

const validId = id => Number.isSafeInteger(id) && id>0;
function boundaries(job) {
  // Resume jobs created by a single-card collector before a managed update.
  return (job.boundaries ?? [{start:0,name:'카드 작업'}]).map(b=>({...b,ids:b.ids ?? [job.cardId]}));
}

async function checkpoint({dir,rollout,sessions,thread,turn,action,arg,title,work}) {
  const auto = action === 'change';
  const ids = arg ? [...new Set(arg.split(',').map(Number))].sort((a,b)=>a-b) : [];
  if (!(auto && title==='flush') && (!ids.length || !ids.every(validId) || ids.length>128 || (!auto && ids.length!==1))) throw Error('Invalid card ID.');
  const path = join(dir,turn+'.json');
  let job;
  try { job = JSON.parse(await readFile(path,'utf8')); }
  catch (e) { if (e.code !== 'ENOENT') throw e; }
  if (job && (job.thread!==thread || job.turn!==turn)) throw Error('Invalid turn binding.');
  if (!job && (action==='work' || (auto && title==='flush'))) {
    if (auto) return;
    throw Error('Bind this turn first.');
  }
  if (auto && work && !uuid.test(work)) throw Error('Invalid agent profile.');
  if (auto && work && job?.agentProfileId && job.agentProfileId!==work) throw Error('Profile changed.');
  const meter = turnMeter(thread,turn);
  await readRecords(rollout,0,r=>meter.observe(r));
  const old = job ? boundaries(job) : [];
  const last = old.at(-1);
  const same = last?.ids.join(',')===ids.join(',');
  const label = action==='work' ? title : work;
  if (!auto && action==='bind' && (!title?.trim() || title.length>160)) throw Error('Expected a short conversation title.');
  if (action==='work' && !same) throw Error('Use bind to switch cards.');
  const name = auto
    ? ids.length>1 ? '공동 작업 (균등 배분)' : old.findLast(b=>b.ids.length===1 && b.ids[0]===ids[0])?.name ?? '카드 작업'
    : (label ?? (action==='bind' ? '카드 작업' : '')).normalize('NFC').trim().replace(/\s+/gu,' ');
  if (!name || name.length>64 || /[\u0000-\u001f\u007f]/u.test(name)) throw Error('Use a short work name (1–64 characters).');
  if (same && action==='bind' && last.name!==name && !last.auto) throw Error('Use work CARD_ID "name" to change work.');
  if (!job) {
    job = {cardId:ids[0],thread,turn,title:await conversationTitle(join(sessions,'..','session_index.jsonl'),thread,auto?'Codex':title.trim())};
  }
  const attachProfile = auto && work && !job.agentProfileId;
  if (attachProfile) job.agentProfileId = work;
  let changed = false;
  if (!last || (!(auto && title==='flush') && (!same || last.name!==name))) {
    const revision = meter.snapshot().revision;
    // An automatic transition belongs to the response that issued it. Never
    // move a response already included in a report (including an uncertain one).
    const start = !last ? 0 : auto && revision > (job.sealed ?? revision)
      ? Math.max(last.start,revision-1) : revision;
    if (last?.start>start) throw Error('Codex rollout was truncated.');
    if (last?.start===start) old.pop();
    old.push({start,ids,name,auto});
    if (new Set(old.flatMap(b=>b.ids)).size>128 || new Set(old.map(b=>b.name)).size>128)
      throw Error('Too many cards or work names for one turn.');
    job.boundaries = old;
    changed = true;
  }
  if (job.sealed!==meter.snapshot().revision) {
    job.sealed = meter.snapshot().revision;
    changed = true;
  }
  if (changed || attachProfile) {
    const temp = path+'.'+process.pid+'.tmp';
    await writeFile(temp,JSON.stringify(job),{mode:0o600,flag:'wx'});
    await rename(temp,path);
  }
  return {job,meter};
}

// Only the local checkpoint is serialized. Never hold a file lock during network I/O.
async function withLock(path,run) {
  for (let attempt=0;attempt<100;attempt++) {
    let file;
    try { file=await open(path,'wx',0o600); }
    catch (error) {
      if (error.code!=='EEXIST') throw error;
      const lock=await stat(path).catch(()=>null);
      if (lock && Date.now()-lock.mtimeMs>60_000) await unlink(path).catch(()=>{});
      await delay(50);
      continue;
    }
    try { return await run(); }
    finally { await file.close(); await unlink(path).catch(()=>{}); }
  }
  throw Error('Usage checkpoint is busy.');
}

async function run() {
  const [action,arg,title,work] = process.argv.slice(2);
  const thread = process.env.CODEX_THREAD_ID;
  if (!thread || !uuid.test(thread)) throw Error('Run this command inside the assigned Codex conversation.');
  const dir = resolve('.steercards','usage',thread);
  const sessions = join(process.env.CODEX_HOME || join(homedir(),'.codex'),'sessions');
  const rollout = await findRollout(sessions,thread);
  if (action === 'bind' || action === 'work' || action === 'change') {
    const finder = turnMeter(thread);
    await readRecords(rollout,0,r=>finder.observe(r));
    const turn = finder.activeTurn;
    if (!uuid.test(turn)) throw Error('No active Codex turn.');
    await mkdir(dir,{recursive:true,mode:0o700});
    const lock = join(dir,turn+'.lock');
    const state = await withLock(lock,()=>checkpoint({dir,rollout,sessions,thread,turn,action,arg,title,work}));
    if (!state) return;
    const {job,meter} = state;
    const pending = join(dir,turn+'.pending');
    let initialError;
    if (action==='bind' && meter.snapshot().revision) {
      try { report(job,meter.snapshot(boundaries(job))); } catch (error) { initialError = error; }
    }
    if (action!=='work') await writeFile(join(dir,'flush'),String(Date.now()),{mode:0o600});
    for (const file of await readdir(dir)) {
      const id = basename(file,'.json');
      if (!uuid.test(id) || !file.endsWith('.json')) continue;
      await withLock(join(dir,id+'.lock'),async()=>{
        const path = join(dir,id+'.alive');
        const heartbeat = await stat(path).catch(()=>null);
        if (heartbeat && Date.now()-heartbeat.mtimeMs < 30_000) return;
        if (!await stat(join(dir,file)).catch(()=>null)) return;
        await writeFile(path,'',{mode:0o600});
        const acknowledged = id===turn && action==='bind' && !initialError ? meter.snapshot().revision : -1;
        const worker = spawn(process.execPath,[script,'watch',id,String(acknowledged)],{detached:true,stdio:'ignore'});
        worker.unref();
      });
    }
    if (initialError) throw initialError;
    if (action==='change' && await stat(pending).catch(()=>null)) throw Error('Usage report pending.');
    if (action==='bind') console.log(JSON.stringify({cardId:Number(arg),turn,tracking:true}));
    return;
  }
  if (action === 'flush') {
    await writeFile(join(dir,'flush'),String(Date.now()),{mode:0o600});
    return;
  }
  if (action !== 'watch' || !uuid.test(arg)) throw Error('Expected bind, work, flush, or watch.');
  const path = join(dir,arg+'.json');
  const job = JSON.parse(await readFile(path,'utf8'));
  if (job.thread !== thread || job.turn !== arg) throw Error('Invalid turn binding.');
  const heartbeat = join(dir,arg+'.alive');
  const meter = turnMeter(thread,arg);
  const acknowledged = Number(title ?? -1);
  let offset = 0, sent = acknowledged, lastAttempt = acknowledged >= 0 ? Date.now() : 0, lastSignal = 0, stableSince = 0, finalAttempted = false, renewedAt = 0;
  const deadline = Date.now()+24*60*60*1000;
  while (Date.now() < deadline) {
    if (Date.now()-renewedAt >= 10_000) {
      await writeFile(heartbeat,'',{mode:0o600});
      renewedAt = Date.now();
    }
    const signal = (await stat(join(dir,'flush')).catch(()=>null))?.mtimeMs ?? 0;
    const next = await readRecords(rollout,offset,r=>meter.observe(r));
    if (next !== offset || !stableSince) stableSince = Date.now();
    offset = next;
    const snapshot = meter.snapshot();
    const final = meter.finished && Date.now()-stableSince >= 2000;
    if (snapshot.revision && snapshot.revision !== sent && (Date.now()-lastAttempt >= interval || signal > lastSignal || (final && !finalAttempted))) {
      // Keep a signal pending if the model has not emitted its usage record yet.
      lastSignal = signal;
      lastAttempt = Date.now();
      if (final) finalAttempted = true;
      try {
        const current = await withLock(join(dir,arg+'.lock'),async()=>{
          const state = JSON.parse(await readFile(path,'utf8'));
          if (state.turn!==arg || state.thread!==thread) throw Error('Invalid binding.');
          if ((state.sealed ?? 0)<snapshot.revision) {
            state.sealed = snapshot.revision;
            const temp = path+'.'+process.pid+'.tmp';
            await writeFile(temp,JSON.stringify(state),{mode:0o600,flag:'wx'});
            await rename(temp,path);
          }
          return state;
        });
        report(current,meter.snapshot(boundaries(current)));
        sent = snapshot.revision;
        await unlink(join(dir,arg+'.pending')).catch(()=>{});
      } catch {
        // Mark a failed upload for the next CLI checkpoint, without storing request data.
        await writeFile(join(dir,arg+'.pending'),'',{mode:0o600}).catch(()=>{});
      }
    }
    if (final && (!snapshot.revision || sent === snapshot.revision)) { await unlink(path).catch(()=>{}); await unlink(heartbeat).catch(()=>{}); return; }
    await delay(1000);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === script) run().catch(error=>{
  // CLI errors can include command arguments. Only expose our own bounded messages.
  console.error(error.status !== undefined || error.stderr ? 'Token report failed. Retry bind with the same card.' : error.message);
  process.exitCode=1;
});
