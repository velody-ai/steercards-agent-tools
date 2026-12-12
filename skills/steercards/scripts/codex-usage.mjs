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
      if (boundaries?.length && revision) {
        const groups = new Map();
        let index = 0;
        for (const [position, [i,o]] of deltas.entries()) {
          while (boundaries[index+1]?.start <= position) index++;
          const name = boundaries[index].name;
          const row = groups.get(name) ?? {name,input:null,output:null,partial:false};
          if (i !== null) row.input = (row.input ?? 0) + i;
          if (o !== null) row.output = (row.output ?? 0) + o;
          row.partial ||= i === null || o === null;
          groups.set(name,row);
        }
        return {...this.snapshot(),workItems:[...groups.values()]};
      }
      return {revision,input:seenInput ? input : null,output:seenOutput ? output : null,partial:missing || !seenInput || !seenOutput};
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
  const request = {cardId:job.cardId,threadId:job.thread,turnId:job.turn,title:job.title,...snapshot};
  const data = execFileSync(process.execPath,['--',resolve('.steercards/cli/codex.mjs'),'call','report_codex_card_usage','--stdin'],
    {input:JSON.stringify(request),encoding:'utf8',stdio:['pipe','pipe','pipe'],timeout:20_000,maxBuffer:1024*1024});
  const response = JSON.parse(data);
  if (!(response.structuredContent ?? response).ok) throw Error('Card usage report was not accepted.');
}

async function run() {
  const [action,arg,title,work] = process.argv.slice(2);
  const thread = process.env.CODEX_THREAD_ID;
  if (!thread || !uuid.test(thread)) throw Error('Run this command inside the assigned Codex conversation.');
  const dir = resolve('.steercards','usage',thread);
  const sessions = join(process.env.CODEX_HOME || join(homedir(),'.codex'),'sessions');
  const rollout = await findRollout(sessions,thread);
  if (action === 'bind' || action === 'work') {
    const cardId = Number(arg);
    const raw = action === 'work' ? title : work;
    const name = raw?.normalize('NFC').trim().replace(/\s+/gu,' ');
    if ((action === 'work' || raw !== undefined) && (!name || name.length > 64 || /[\u0000-\u001f\u007f]/u.test(name)))
      throw Error('Use a short work name (1–64 characters).');
    if (!Number.isSafeInteger(cardId) || cardId <= 0 || !title?.trim() || title.length > 160) throw Error('bind CARD_ID "conversation title"');
    const finder = turnMeter(thread);
    await readRecords(rollout,0,r=>finder.observe(r));
    const turn = finder.activeTurn;
    if (!uuid.test(turn)) throw Error('No active Codex turn.');
    await mkdir(dir,{recursive:true,mode:0o700});
    const path = join(dir,turn+'.json');
    const meter = turnMeter(thread,turn);
    await readRecords(rollout,0,r=>meter.observe(r));
    if (action === 'work') {
      const job = JSON.parse(await readFile(path,'utf8'));
      if (job.cardId !== cardId || job.thread !== thread || job.turn !== turn || !job.boundaries?.length)
        throw Error('Bind this turn to the card with an initial work name first.');
      const last = job.boundaries.at(-1);
      if (last.name === name) return;
      const start = meter.snapshot().revision;
      if (start < last.start) throw Error('Codex rollout was truncated.');
      if (last.start === start) job.boundaries.pop();
      job.boundaries.push({start,name});
      if (new Set(job.boundaries.map(b=>b.name)).size > 128) throw Error('Too many work names for one turn.');
      // Only persist a local checkpoint. The next scheduled report includes the new allocation.
      const temp = path+'.'+process.pid+'.tmp';
      await writeFile(temp,JSON.stringify(job),{mode:0o600,flag:'wx'});
      await rename(temp,path);
      return;
    }
    let job = {cardId,thread,turn,boundaries:name ? [{start:0,name}] : undefined,title:await conversationTitle(join(sessions,'..','session_index.jsonl'),thread,title.trim())};
    try {
      const file = await open(path,'wx',0o600);
      try { await file.writeFile(JSON.stringify(job)); } finally { await file.close(); }
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      job = JSON.parse(await readFile(path,'utf8'));
      if (job.cardId !== cardId) throw Error('This turn already belongs to another card.');
      if (name && job.boundaries?.at(-1)?.name !== name) throw Error('Use work CARD_ID "name" to change work.');
    }
    // A failed first report leaves the turn bound. The watcher can replay it after a disconnect.
    let initialError;
    try { report(job,meter.snapshot(job.boundaries)); } catch (error) { initialError = error; }
    for (const file of await readdir(dir)) {
      const id = basename(file,'.json');
      if (!uuid.test(id) || !file.endsWith('.json')) continue;
      // Suppress duplicate workers for frequent binds. A crashed watcher is recoverable.
      const heartbeat = await stat(join(dir,id+'.alive')).catch(()=>null);
      if (heartbeat && Date.now()-heartbeat.mtimeMs < 30_000) continue;
      const acknowledged = id === turn && !initialError ? meter.snapshot().revision : -1;
      const worker = spawn(process.execPath,[script,'watch',id,String(acknowledged)],{detached:true,stdio:'ignore'});
      worker.unref();
    }
    if (initialError) throw initialError;
    console.log(JSON.stringify({cardId,turn,tracking:true}));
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
    const next = await readRecords(rollout,offset,r=>meter.observe(r));
    if (next !== offset || !stableSince) stableSince = Date.now();
    offset = next;
    const snapshot = meter.snapshot();
    const signal = (await stat(join(dir,'flush')).catch(()=>null))?.mtimeMs ?? 0;
    const final = meter.finished && Date.now()-stableSince >= 2000;
    if (snapshot.revision !== sent && (Date.now()-lastAttempt >= interval || signal > lastSignal || (final && !finalAttempted))) {
      lastAttempt = Date.now();
      if (final) finalAttempted = true;
      try {
        const {boundaries} = JSON.parse(await readFile(path,'utf8'));
        report(job,meter.snapshot(boundaries));
        sent = snapshot.revision;
      } catch { /* Keep the binding and retry the same revision. */ }
    }
    if (final && sent === snapshot.revision) { await unlink(path).catch(()=>{}); await unlink(heartbeat).catch(()=>{}); return; }
    lastSignal = signal;
    await delay(1000);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === script) run().catch(error=>{
  // CLI errors can include command arguments. Only expose our own bounded messages.
  console.error(error.status !== undefined || error.stderr ? 'Token report failed. Retry bind with the same card.' : error.message);
  process.exitCode=1;
});
