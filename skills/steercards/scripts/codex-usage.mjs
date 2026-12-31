import { parseArgs } from 'node:util';
import { createInterface } from 'node:readline';
import { createReadStream, readdirSync, realpathSync } from 'node:fs';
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

class ReportError extends Error {}

const clients = ['codex','generic','claude-code','grok-bot','cursor','claude-desktop'];

function resolveLauncher(requested, interactive=false) {
  const dir = resolve('.steercards','cli');
  const client = ['codex-app','codex-cli'].includes(requested) ? 'codex' : requested;
  if (client !== undefined && !clients.includes(client)) throw new ReportError('Unknown --client. Choose '+clients.join(', ')+'.');
  let files;
  try { files = readdirSync(dir,{withFileTypes:true}).filter(entry=>entry.isFile()).map(entry=>entry.name); }
  catch { throw new ReportError('Run project CLI setup in this directory first.'); }
  const installed = clients.filter(name=>files.includes(name+'.mjs'));
  const selected = name=>({client:name,path:join(dir,name+'.mjs')});
  if (client) {
    if (!installed.includes(client)) throw new ReportError('Run project CLI setup for '+client+' first.');
    return selected(client);
  }
  if (interactive && installed.includes('codex')) return selected('codex');
  const roots = {codex:'.agents',generic:'.agents','claude-code':'.claude','grok-bot':'.claude',cursor:'.cursor'};
  const matches = installed.filter(name=>roots[name] && script===resolve(roots[name],'skills','steercards','scripts','codex-usage.mjs'));
  if (matches.length===1) return selected(matches[0]);
  if (installed.length===1) return selected(installed[0]);
  if (!installed.length) throw new ReportError('Run project CLI setup in this directory first.');
  throw new ReportError('Choose --client from '+installed.join(', ')+'.');
}

function invoke(launcher,args,input) {
  let stdout, failed = false;
  try {
    stdout = execFileSync(process.execPath,['--',launcher,...args],
      {input:JSON.stringify(input),encoding:'utf8',stdio:['pipe','pipe','pipe'],timeout:20_000,maxBuffer:1024*1024});
  } catch (error) {
    if (error.code==='ETIMEDOUT') throw new ReportError('Project CLI timed out. Retry the same command.');
    // The CLI prints the product envelope on stdout even on a nonzero exit.
    stdout = error.stdout;
    failed = true;
  }
  let response, product;
  try {
    response = JSON.parse(stdout);
    product = response.structuredContent ?? (response.content?.[0]?.type==='text' ? JSON.parse(response.content[0].text) : response);
  } catch { throw new ReportError('Project CLI failed or returned invalid JSON. Check the project connection.'); }
  if (product?.error?.code==='CODEX_USAGE_CONFLICT')
    throw new ReportError('CODEX_USAGE_CONFLICT: Check previous card and work attribution before retrying.');
  if (failed || response.isError || product?.ok!==true)
    throw new ReportError(args[0]==='card' ? 'Card lookup failed. Check the key or supply a numeric ID.' : 'Card usage report was not accepted.');
  return product.data;
}

function report(request, launcher) {
  return invoke(launcher,['call','report_codex_card_usage','--stdin'],request);
}

function reportInteractive(job,snapshot) {
  const launcher = resolveLauncher(undefined,true);
  report({cardId:job.cardId,threadId:job.thread,turnId:job.turn,title:job.title,agentProfileId:job.agentProfileId,...snapshot},launcher.path);
}

function workName(label) {
  const name = label.normalize('NFC').trim().replace(/\s+/gu,' ');
  if (!name || name.length>64 || /[\u0000-\u001f\u007f]/u.test(name)) throw new ReportError('Use a short work name (1–64 characters).');
  return name;
}

function reportOptions(args) {
  const string = {type:'string'}, boolean = {type:'boolean'};
  let parsed;
  try {
    parsed = parseArgs({args,allowPositionals:true,strict:true,tokens:true,options:{
      thread:string,'exec-json':string,turn:string,'all-turns':boolean,title:string,work:string,
      profile:string,client:string,workspace:string,'dry-run':boolean,json:boolean,
    }});
  } catch { throw new ReportError('Invalid report options. Check option names and values.'); }
  const names = parsed.tokens.filter(t=>t.kind==='option').map(t=>t.name);
  if (new Set(names).size!==names.length) throw new ReportError('Specify each report option only once.');
  const {values:v,positionals:[card]} = parsed;
  if (v.workspace!==undefined && (!/^[1-9]\d*$/.test(v.workspace) || !validId(Number(v.workspace))))
    throw new ReportError('--workspace must be a positive safe integer.');
  if (v['exec-json']!==undefined && v.turn===undefined) v['all-turns']=true;
  const numeric = /^\d+$/.test(card);
  if (parsed.positionals.length!==1 || !(numeric ? validId(Number(card)) : /^[A-Za-z][A-Za-z0-9]*-[1-9]\d*$/.test(card)))
    throw new ReportError('Expected a positive numeric card ID or card key such as SC-1549.');
  if (!numeric && v['dry-run']) throw new ReportError('Use a numeric card ID for --dry-run. Card keys require a CLI lookup.');
  if (v.turn!==undefined && (v['all-turns'] || !uuid.test(v.turn))) throw new ReportError('Use --turn UUID or --all-turns.');
  if (v.profile!==undefined && (!uuid.test(v.profile) || v.profile!==v.profile.toLowerCase()))
    throw new ReportError('Use a lowercase UUID for --profile.');
  const title = v.title?.trim();
  if (title!==undefined && (!title || title.length>160 || /[\u0000-\u001f\u007f]/u.test(title)))
    throw new ReportError('Use a short title (1–160 characters).');
  return {...v,card:numeric ? Number(card) : card,title,work:workName(v.work ?? '카드 작업')};
}

async function externalThread({thread,'exec-json':file}) {
  if (thread!==undefined && !uuid.test(thread)) throw new ReportError('Expected --thread UUID.');
  if (file!==undefined) {
    let found;
    try {
      const lines = createInterface({input:createReadStream(file),crlfDelay:Infinity});
      for await (const line of lines) {
        if (!line.trim()) continue;
        const event = JSON.parse(line);
        if (event?.type!=='thread.started') continue;
        if (typeof event.thread_id!=='string' || !uuid.test(event.thread_id)) throw new ReportError('Invalid thread.started thread ID.');
        if ((found && found!==event.thread_id) || (thread && thread!==event.thread_id))
          throw new ReportError('Conflicting thread IDs. Select one thread.');
        found = event.thread_id;
      }
    } catch (error) {
      if (error instanceof ReportError) throw error;
      throw new ReportError('Cannot read --exec-json. Expected codex exec --json JSONL.');
    }
    if (!found) throw new ReportError('No thread.started event in --exec-json.');
    return found;
  }
  if (!thread) throw new ReportError('Specify --thread UUID or --exec-json FILE.');
  return thread;
}

async function historicalTurns(sessions,thread,options) {
  const rollout = await findRollout(sessions,thread).catch(()=>{throw new ReportError('No readable rollout. Check CODEX_HOME and --thread.');});
  const meters = new Map(), completed = new Set();
  const offset = await readRecords(rollout,0,row=>{
    const p = row?.payload, id = p?.turn_id;
    if (typeof id!=='string' || !uuid.test(id) || (options.turn && options.turn!==id)) return;
    if (row.type==='event_msg') {
      if (p.type==='task_complete') completed.add(id);
      if (p.type==='task_started') completed.delete(id);
    }
    if (row.type!=='token_usage_record' || p.thread_id!==thread) return;
    if (!meters.has(id)) meters.set(id,turnMeter(thread,id));
    meters.get(id).observe(row);
  }).catch(()=>{throw new ReportError('Cannot read Codex rollout JSONL.');});
  if (offset<(await stat(rollout)).size) console.error('Incomplete or newly appended rollout data skipped. Retry after writing finishes.');
  if (!meters.size) throw new ReportError('No usage records for the selected thread or turn.');
  if (meters.size>1 && !options['all-turns']) throw new ReportError('Multiple turns found. Specify --turn UUID or --all-turns.');
  for (const id of meters.keys()) {
    try { await stat(resolve('.steercards','usage',thread,id+'.json')); }
    catch (error) { if (error.code==='ENOENT') continue; throw error; }
    throw new ReportError('Interactive binding exists for '+id+'. Use the existing collector and flush.');
  }
  return {meters,completed};
}

async function reportExternal(args,sessions) {
  const options = reportOptions(args);
  const dryRun = !!options['dry-run'];
  const threadId = await externalThread(options);
  const {meters,completed} = await historicalTurns(sessions,threadId,options);
  const title = options.title ?? await conversationTitle(join(sessions,'..','session_index.jsonl'),threadId,'Codex');
  const launcher = resolveLauncher(options.client);
  const cardId = typeof options.card==='number' ? options.card : invoke(launcher.path,['card',options.card,...(options.workspace ? ['--workspace',options.workspace] : [])])?.card?.id;
  if (!validId(cardId)) throw new ReportError('Card lookup returned no valid numeric ID.');
  const requests = Array.from(meters,([turnId,meter])=>{
    const snapshot = meter.snapshot([{start:0,ids:[cardId],name:options.work}]);
    if (snapshot.revision>2147483646 || [snapshot.input,snapshot.output].some(n=>n!==null && !Number.isSafeInteger(n)))
      throw new ReportError('Usage totals or revision exceed the supported range.');
    return {threadId,turnId,title,...(options.profile ? {agentProfileId:options.profile} : {}),...snapshot};
  });
  const turns = requests.map(request=>{
    const {turnId,revision,input,output,partial} = request;
    const turn = {turnId,revision,input,output,partial,completed:completed.has(turnId)};
    if (dryRun) return {...turn,payload:request};
    try {
      const applied = report(request,launcher.path)?.applied;
      if (typeof applied!=='boolean') throw new ReportError('Invalid usage response. Expected a boolean applied result.');
      return {...turn,applied};
    } catch (error) { return {...turn,error:reportMessage(error)}; }
  });
  const ok = turns.every(turn=>!turn.error);
  const result = {ok,dryRun,cardId,threadId,client:launcher.client,turns};
  // Record the report for the completion reminder when this is a Steercards project.
  if (ok && !dryRun && (await stat('.steercards').catch(()=>undefined))?.isDirectory()) {
    const dir = resolve('.steercards','usage','reported');
    const temp = join(dir,cardId+'.'+process.pid+'.tmp');
    try {
      await mkdir(dir,{recursive:true,mode:0o700});
      await writeFile(temp,JSON.stringify({timestamp:Date.now(),threadId,turnCount:turns.length}),{flag:'wx',mode:0o600});
      await rename(temp,join(dir,cardId+'.json'));
    } catch { console.error('[steercards] Usage reported but the local marker could not be saved.'); }
  }
  if (options.json || dryRun) console.log(JSON.stringify(result,null,options.json ? 0 : 2));
  else for (const turn of turns) {
    const outcome = turn.error ?? (turn.applied ? 'applied' : 'no change');
    console.log(turn.turnId+' revision '+turn.revision+' ('+(turn.input ?? '?')+' in, '+(turn.output ?? '?')+' out'+(turn.partial ? ', partial' : '')+'): '+outcome);
  }
  if (!ok) process.exitCode=1;
}

function reportMessage(error) {
  return error instanceof ReportError ? error.message : 'Usage report failed. Check the rollout and project setup.';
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
  const name = workName(auto
    ? ids.length>1 ? '공동 작업 (균등 배분)' : old.findLast(b=>b.ids.length===1 && b.ids[0]===ids[0])?.name ?? '카드 작업'
    : label ?? (action==='bind' ? '카드 작업' : ''));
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
  const sessions = join(process.env.CODEX_HOME || join(homedir(),'.codex'),'sessions');
  if (action==='report') return reportExternal(process.argv.slice(3),sessions);
  const thread = process.env.CODEX_THREAD_ID;
  if (!thread || !uuid.test(thread)) throw Error('Run this command inside the assigned Codex conversation.');
  const dir = resolve('.steercards','usage',thread);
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
      try { reportInteractive(job,meter.snapshot(boundaries(job))); } catch (error) { initialError = error; }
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
        reportInteractive(current,meter.snapshot(boundaries(current)));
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

// argv can contain a directory alias (e.g. /var on macOS) while the module
// URL is canonical. Older Node 22 versions lack import.meta.main.
function isEntryPoint() {
  if (import.meta.main !== undefined) return import.meta.main;
  try { return Boolean(process.argv[1]) && realpathSync(process.argv[1]) === script; }
  catch { return false; }
}
if (isEntryPoint()) run().catch(error=>{
  // CLI errors can include command arguments. Only expose our own bounded messages.
  if (process.argv[2]==='report') {
    const message = reportMessage(error);
    if (process.argv.includes('--json')) console.log(JSON.stringify({ok:false,error:message}));
    else console.error(message);
  } else console.error(error.status !== undefined || error.stderr ? 'Token report failed. Retry bind with the same card.' : error.message);
  process.exitCode=1;
});
