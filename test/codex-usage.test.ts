import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appendFile, copyFile, mkdir, mkdtemp, readFile, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';

test('bound turns flush on card changes and completion, deduplicate responses and ignore references',async()=>{
  const root=await mkdtemp(join(tmpdir(),'card-codex-'));
  const script=fileURLToPath(new URL('../skills/steercards/scripts/codex-usage.mjs',import.meta.url));
  const thread=randomUUID(), first=randomUUID(), second=randomUUID();
  const sessions=join(root,'sessions','2026','12','12'), file=join(sessions,'rollout-test-'+thread+'.jsonl');
  const env={...process.env,CODEX_THREAD_ID:thread,CODEX_HOME:root};
  const run=(...args:string[])=>execFileSync(process.execPath,[script,...args],{cwd:root,env,stdio:'pipe'});
  const emit=(...events:unknown[])=>appendFile(file,events.map(r=>JSON.stringify(r)+'\n').join(''));
  const lifecycle=(type:string,turn_id:string)=>({type:'event_msg',payload:{type,turn_id}});
  const usage=(turn_id:string,response_id:string,input_tokens:number,output_tokens:number)=>({
    type:'token_usage_record',payload:{thread_id:thread,turn_id,response_id,usage:{input_tokens,output_tokens}}
  });
  async function reports(){ return (await readFile(join(root,'reports.jsonl'),'utf8')).trim().split('\n').map(line=>JSON.parse(line)); }
  async function until(check:()=>Promise<boolean>){const end=Date.now()+14000;while(Date.now()<end){if(await check()) return;await delay(150);}assert.fail('Timed out waiting for collector');}
  try {
    await mkdir(sessions,{recursive:true});await mkdir(join(root,'.steercards','cli'),{recursive:true});
    await writeFile(join(root,'.steercards','cli','generic.mjs'),"throw Error('Expected interactive Codex preference');");
    await writeFile(join(root,'session_index.jsonl'),JSON.stringify({id:thread,thread_name:'테스트 대화'})+'\n');
    await writeFile(join(root,'.steercards','cli','codex.mjs'),`import {appendFileSync,readFileSync} from 'node:fs';
      const row=JSON.parse(readFileSync(0,'utf8'));appendFileSync('reports.jsonl',JSON.stringify(row)+'\\n');
      console.log(JSON.stringify({structuredContent:{ok:true}}));`);
    await emit(lifecycle('task_started',first),usage(first,'1',8,2),usage(first,'1',8,2));
    assert.throws(()=>run('bind','101','작업 A','  '));
    run('bind','101','작업 A','서버  구현');
    assert.throws(()=>run('bind','101','작업 A','QA'));
    assert.equal((await reports())[0].title,'테스트 대화');
    assert.equal((await reports())[0].input,8);
    assert.throws(()=>run('work','102','QA'));
    run('work','101','QA');
    run('flush');
    await delay(1500);
    assert.equal((await reports()).length,1,'unchanged usage must not send a second MCP report');
    await emit(usage(first,'2',3,1));run('flush');
    await until(async()=>(await reports()).some(r=>r.turnId===first && r.input===11));
    run('work','101','서버 구현');
    await emit(usage(first,'3',1,2),lifecycle('task_complete',first));
    await until(async()=>(await reports()).some(r=>r.turnId===first && r.input===12 && r.output===5));
    await emit(lifecycle('task_started',second),usage(second,'4',5,1));
    run('bind','102','작업 B','로그인 화면 수정');
    await emit({type:'event_msg',payload:{type:'user_message',message:'카드 A 참고'}},usage(second,'5',0,0),lifecycle('task_complete',second));
    await until(async()=>(await reports()).some(r=>r.cardId===102 && r.revision===2));
    const all=await reports();
    assert.ok(all.every(r=>r.cardId===(r.turnId===first?101:102)));
    assert.deepEqual(all.filter(r=>r.turnId===first).at(-1).workItems,[
      {name:'서버 구현',input:9,output:4,partial:false},
      {name:'QA',input:3,output:1,partial:false},
    ]);
    assert.equal(all.at(-1).workItems[0].name,'로그인 화면 수정');
    assert.equal(all.at(-1).input,5);
    assert.equal(all.at(-1).partial,false);
  } finally { await rm(root,{recursive:true,force:true}); }
});

test('automatic transitions allocate each response once across A, B, A and a shared batch',async()=>{
  const root=await mkdtemp(join(tmpdir(),'card-multi-'));
  const script=fileURLToPath(new URL('../skills/steercards/scripts/codex-usage.mjs',import.meta.url));
  const thread=randomUUID(), turn=randomUUID(), profile=randomUUID();
  const sessions=join(root,'sessions','2026','12','13'), file=join(sessions,'rollout-test-'+thread+'.jsonl');
  const env={...process.env,CODEX_THREAD_ID:thread,CODEX_HOME:root};
  const run=(...args:string[])=>execFileSync(process.execPath,[script,...args],{cwd:root,env,stdio:'pipe'});
  const emit=(type:string,payload:object)=>appendFile(file,JSON.stringify({type,payload:{thread_id:thread,turn_id:turn,...payload}})+'\n');
  const usage=(response_id:string,input_tokens:number,output_tokens:number)=>emit('token_usage_record',{response_id,usage:{input_tokens,output_tokens}});
  const reports=join(root,'reports.jsonl');
  async function next(revision:number) {
    const end=Date.now()+12000;
    while(Date.now()<end){
      const lines=(await readFile(reports,'utf8')).trim().split('\n').filter(Boolean);
      const row=lines.map(line=>JSON.parse(line)).find(r=>r.revision===revision);
      if(row) return row;
      await delay(100);
    }
    assert.fail('Missing revision '+revision);
  }
  try {
    await mkdir(sessions,{recursive:true});await mkdir(join(root,'.steercards','cli'),{recursive:true});
    await writeFile(reports,'');
    await writeFile(join(root,'.steercards','cli','codex.mjs'),`import {appendFileSync,readFileSync} from 'node:fs';
      appendFileSync('reports.jsonl',readFileSync(0,'utf8')+'\\n');
      console.log(JSON.stringify({structuredContent:{ok:true}}));`);
    await emit('event_msg',{type:'task_started'});
    await usage('a',10,1);
    run('change','','flush',profile);
    assert.equal(await readFile(reports,'utf8'),'');
    run('change','101','select',profile);
    assert.equal((await next(1)).cardId,101);
    await usage('b',7,3);await usage('b',7,3);
    run('change','102','select',profile);
    const second=await next(2);
    assert.equal(second.agentProfileId,profile);
    assert.deepEqual(second.allocations.map((s:any)=>[s.cardId,s.input,s.output]),[[101,10,1],[102,7,3]]);
    run('bind','101','복귀','QA');
    await usage('qa',5,1);
    run('change','','flush',profile);
    assert.deepEqual((await next(3)).allocations[0].workItems.map((s:any)=>s.name),['카드 작업','QA']);
    await usage('shared',9,4);
    run('change','102,101,102','select',profile);
    const batch=await next(4);
    assert.deepEqual(batch.allocations.map((s:any)=>[s.cardId,s.input,s.output]),[[101,20,4],[102,11,5]]);
    assert.equal(batch.input,31);assert.equal(batch.output,9);
    assert.ok(batch.allocations.every((s:any)=>s.workItems.at(-1).name==='공동 작업 (균등 배분)'));
    assert.throws(()=>run('change','103','select',randomUUID()));
    run('change','102','select',profile);
    await usage('last',4,2);await emit('event_msg',{type:'task_complete'});
    assert.deepEqual((await next(5)).allocations.map((s:any)=>s.input),[20,15]);
  } finally {await rm(root,{recursive:true,force:true});}
});

async function external(t:import('node:test').TestContext) {
  const root=await mkdtemp(join(tmpdir(),'external-codex-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const script=fileURLToPath(new URL('../skills/steercards/scripts/codex-usage.mjs',import.meta.url));
  const thread=randomUUID(), first=randomUUID(), second=randomUUID();
  const sessions=join(root,'sessions','2026','12','13'), cli=join(root,'.steercards','cli');
  const file=join(sessions,'rollout-'+thread+'.jsonl'), log=join(root,'calls');
  await mkdir(sessions,{recursive:true});
  await mkdir(cli,{recursive:true});
  await writeFile(log,'');
  const env:NodeJS.ProcessEnv={...process.env,CODEX_HOME:root};
  delete env.CODEX_THREAD_ID;
  delete env.REPLY;
  delete env.FAIL_TURN;
  const install=(name:string)=>writeFile(join(cli,name+'.mjs'),`
    import {appendFileSync,readFileSync} from 'node:fs';
    const args=process.argv.slice(2);
    const payload=args[0]==='card'?null:JSON.parse(readFileSync(0,'utf8'));
    appendFileSync('calls',JSON.stringify({args,payload,name:'${name}'})+'\\n');
    if(!payload) console.log(JSON.stringify({ok:true,data:{card:{id:args[1]==='SC-1549'?101:null}}}));
    else if(process.env.FAIL_TURN===payload.turnId){
      console.error('PRIVATE'.repeat(500));
      console.log(JSON.stringify({structuredContent:{ok:false,error:{code:'CODEX_USAGE_CONFLICT',message:'PRIVATE'}}}));
      process.exitCode=1;
    } else console.log(process.env.REPLY ?? JSON.stringify({structuredContent:{ok:true,data:{applied:true}}}));
  `);
  const calls=async()=> (await readFile(log,'utf8')).split('\n').filter(Boolean).map(line=>JSON.parse(line));
  const emit=(...rows:unknown[])=>appendFile(file,rows.map(row=>JSON.stringify(row)+'\n').join(''));
  const usage=(turn_id:string,response_id:string|null,input_tokens=8,output_tokens:number|null=2,thread_id=thread)=>({
    type:'token_usage_record',payload:{thread_id,turn_id,response_id,usage:{input_tokens,output_tokens}}
  });
  let path=script;
  const copy=async(dir:string)=>{
    const target=join(root,dir,'skills','steercards','scripts');
    await mkdir(target,{recursive:true});
    path=join(target,'codex-usage.mjs');
    await copyFile(script,path);
  };
  function run(status:number,...args:string[]) {
    const result=spawnSync(process.execPath,[path,'report',...args,'--json'],{cwd:root,env,encoding:'utf8',timeout:5000});
    assert.ifError(result.error);
    assert.equal(result.status,status,result.stdout+result.stderr);
    assert.doesNotMatch(result.stdout+result.stderr,/PRIVATE/);
    const data=JSON.parse(result.stdout);
    assert.equal(data.ok,status===0);
    return {...data,stderr:result.stderr};
  }
  return {root,thread,first,second,install,env,run,emit,usage,calls,copy,file};
}

test('external reports resolve keys, discover finished turns and replay cumulative usage',async t=>{
  const {root,thread,first,second,install,env,run,emit,usage,calls}=await external(t);
  await install('claude-code');
  await writeFile(join(root,'session_index.jsonl'),JSON.stringify({id:thread,thread_name:'Indexed'})+'\n');
  await writeFile(join(root,'exec'),JSON.stringify({type:'thread.started',thread_id:thread})+
    '\n{"type":"turn.completed","usage":{"input_tokens":999}}');
  await emit(usage(first,'one'),usage(first,'one'),usage(second,'other',7,6,randomUUID()),
    {type:'event_msg',payload:{type:'token_count',input_tokens:999}},
    {type:'event_msg',payload:{type:'task_complete',turn_id:first}});
  const args=['SC-1549','--exec-json','exec','--work','  QA   pass '];
  const reported=run(0,...args);
  assert.equal(reported.cardId,101);
  assert.equal(reported.client,'claude-code');
  assert.equal(reported.turns[0].completed,true);
  env.CODEX_THREAD_ID=randomUUID();
  env.REPLY=JSON.stringify({ok:true,data:{applied:false}});
  assert.equal(run(0,...args,'--thread',thread).turns[0].applied,false);
  await emit(usage(first,'two',3,1));
  delete env.REPLY;
  const profile=randomUUID();
  run(0,'101','--thread',thread,'--title','Explicit','--profile',profile);
  const rows=await calls();
  assert.deepEqual(rows[0].args,['card','SC-1549']);
  assert.deepEqual(rows[1].args,['call','report_codex_card_usage','--stdin']);
  assert.deepEqual(rows[1].payload,rows[3].payload);
  assert.deepEqual(rows[1].payload,{threadId:thread,turnId:first,title:'Indexed',cardId:101,revision:1,
    input:8,output:2,partial:false,workItems:[{name:'QA pass',input:8,output:2,partial:false}]});
  assert.deepEqual(rows[4].payload,{threadId:thread,turnId:first,title:'Explicit',agentProfileId:profile,
    cardId:101,revision:2,input:11,output:3,partial:false,workItems:[{name:'카드 작업',input:11,output:3,partial:false}]});
  assert.match(run(1,'SC-99','--thread',thread).error,/lookup/);
});

test('multi-turn selection, partial snapshots, preflight and failed batch retry',async t=>{
  const {root,thread,first,second,install,env,run,emit,usage,calls,file}=await external(t);
  await install('generic');
  await emit(usage(first,'a'),usage(second,'b',0,null),usage(second,null));
  await appendFile(file,'{"PRIVATE"');
  const args=['101','--thread',thread];
  assert.match(run(1,...args).error,/--all-turns/);
  assert.match(run(1,...args,'--turn',randomUUID()).error,/No usage/);
  const preview=run(0,...args,'--turn',second,'--dry-run');
  assert.match(preview.stderr,/Incomplete/);
  assert.equal(preview.turns.length,1);
  assert.ok(!('applied' in preview.turns[0]));
  assert.deepEqual(preview.turns[0].payload,{threadId:thread,turnId:second,title:'Codex',cardId:101,revision:2,
    input:0,output:null,partial:true,workItems:[{name:'카드 작업',input:0,output:null,partial:true}]});
  const dir=join(root,'.steercards','usage',thread);
  await assert.rejects(readFile(dir),{code:'ENOENT'});
  await mkdir(dir,{recursive:true});
  const binding=join(dir,second+'.json');
  await writeFile(binding,JSON.stringify({boundaries:[{ids:[101,102]}]}));
  assert.match(run(1,...args,'--all-turns').error,/Interactive/);
  assert.deepEqual(await calls(),[]);
  await rm(binding);
  env.FAIL_TURN=second;
  const failed=run(1,...args,'--all-turns');
  assert.equal(failed.turns[0].applied,true);
  assert.match(failed.turns[1].error,/CODEX_USAGE_CONFLICT/);
  delete env.FAIL_TURN;
  const retry=run(0,...args,'--all-turns');
  assert.deepEqual(retry.turns.map((turn:any)=>turn.turnId),[first,second]);
  const rows=await calls();
  assert.deepEqual(rows.slice(0,2),rows.slice(2));
});

test('invalid input and untrusted launcher output fail without leaking details',async t=>{
  const {root,thread,first,install,env,run,emit,usage,calls,file}=await external(t);
  await install('grok-bot');
  env.CODEX_THREAD_ID=thread;
  const args=['3','--thread',thread];
  await emit({type:'event_msg',payload:{type:'task_started',turn_id:first}});
  assert.match(run(1,...args).error,/No usage/);
  assert.match(run(1,'3','--thread',randomUUID()).error,/rollout/);
  await emit(usage(first,'a'));
  for(const bad of [['3'],['0','--thread',thread],['SC-1549','--thread',thread,'--dry-run'],
    [...args,'--thread',randomUUID()],[...args,'--turn',first,'--all-turns'],[...args,'--work',' '],
    [...args,'--title','x'.repeat(161)],[...args,'--profile','AAAAAAAA-AAAA-AAAA-AAAA-AAAAAAAAAAAA'],
    [...args,'--client','../PRIVATE'],[...args,'--PRIVATE']]) run(1,...bad);
  const started=(id:string)=>JSON.stringify({type:'thread.started',thread_id:id});
  for(const line of ['{}','{PRIVATE',started(randomUUID()),started(thread)+'\n'+started(randomUUID())]){
    await writeFile(join(root,'exec'),line);
    run(1,...args,'--exec-json','exec');
  }
  assert.deepEqual(await calls(),[]);
  for(const reply of ['PRIVATE','{"ok":true}','{"isError":true,"structuredContent":{"ok":true,"data":{"applied":true}}}']){
    env.REPLY=reply;
    assert.ok(run(1,...args).turns[0].error);
  }
  delete env.REPLY;
  const second=randomUUID();
  await emit(usage(second,'b',Number.MAX_SAFE_INTEGER),usage(second,'c',1));
  const before=await calls();
  assert.match(run(1,...args,'--all-turns').error,/range/);
  assert.deepEqual(await calls(),before);
  await appendFile(file,'PRIVATE\n');
  run(1,...args);
});

test('only canonical launchers qualify, with directory preference and explicit aliases',async t=>{
  const {thread,first,install,run,emit,usage,copy}=await external(t);
  await emit(usage(first,'a'));
  const args=['3','--thread',thread,'--dry-run'];
  await install('other');
  assert.match(run(1,...args).error,/setup/);
  await install('grok-bot');
  assert.equal(run(0,...args).client,'grok-bot');
  await install('cursor');
  assert.match(run(1,...args).error,/--client/);
  await copy('.cursor');
  assert.equal(run(0,...args).client,'cursor');
  await copy('.claude');
  assert.equal(run(0,...args).client,'grok-bot');
  await install('claude-code');
  assert.match(run(1,...args).error,/--client/);
  await install('codex');
  for(const alias of ['codex-cli','codex-app']) assert.equal(run(0,...args,'--client',alias).client,'codex');
});

async function project(t: import('node:test').TestContext) {
  const fixture = await external(t);
  const { root, env, thread, first, second, emit, usage, copy, install } = fixture;
  await copy('.claude');
  await install('claude-code');
  await emit(usage(first, 'one'), usage(second, 'two'));
  await writeFile(join(root, 'exec'), JSON.stringify({type:'thread.started',thread_id:thread}));
  const runtime = new URL('../dist/pinned-runtime.mjs', import.meta.url).href;
  const cli = join(root, '.steercards', 'cli');
  const launcher = join(cli, 'grok-bot.mjs');
  await install('grok-bot');
  const fake = await readFile(launcher, 'utf8');
  await writeFile(launcher, `
    if (['usage','codex-exec'].includes(process.argv[2])) {
      process.argv.splice(2,0,'--project-file','--cwd',${JSON.stringify(root)});
      await import('${runtime}');
    } else await import('./fake.mjs');
  `);
  await writeFile(join(cli, 'fake.mjs'), fake);
  function invoke(...args: string[]) {
    const result = spawnSync(process.execPath, ['--', launcher, ...args], {cwd:root,env,encoding:'utf8',timeout:15000});
    assert.ifError(result.error);
    return result;
  }
  return {...fixture, invoke, cli, marker:join(root,'.steercards','usage','reported','101.json')};
}

test('usage report infers the client, scopes key lookups and defaults exec captures to all turns', async t => {
  const {invoke, calls, run, thread, first, marker} = await project(t);
  const args = ['SC-1549','--workspace','44','--exec-json','exec'];
  for (const id of ['0','1.1','9007199254740992']) assert.match(run(1,'101','--thread',thread,'--workspace',id).error,/workspace/);
  assert.equal(run(0,...args,'--client','claude-code').turns.length,2);
  await rm(marker);
  const report = (...options:string[]) => {
    const result = invoke('usage','report',...options,'--json');
    assert.equal(result.status,0);
    return JSON.parse(result.stdout);
  };
  assert.equal(report('101','--exec-json','exec','--turn',first,'--client=claude-code','--dry-run').client,'claude-code');
  await assert.rejects(readFile(marker),{code:'ENOENT'});
  const result = report(...args);
  assert.equal(result.client,'grok-bot');
  assert.equal(result.turns.length,2);
  const rows = await calls();
  for (const i of [0,3]) assert.deepEqual(rows[i].args,['card','SC-1549','--workspace','44']);
  assert.equal(rows[4].name,'grok-bot');
  const saved = JSON.parse(await readFile(marker,'utf8'));
  assert.equal(saved.threadId,thread);
  assert.equal(saved.turnCount,2);
  assert.ok(saved.timestamp);
});

test('codex-exec captures privately, reports even on failure and gives a safe retry', {skip:process.platform==='win32'}, async t => {
  const {invoke, root, env, calls, marker, first} = await project(t);
  env.STEERCARDS_CODEX_BIN = join(root,'stub.cjs');
  await writeFile(env.STEERCARDS_CODEX_BIN,`#!/usr/bin/env node
    const fs = require('node:fs');
    const args = process.argv.slice(2);
    if (args[0] !== 'exec' || args.filter(a=>a==='--json').length!==1 || !args.includes('PRIVATE')) process.exit(99);
    if (!process.env.NO_THREAD) console.log(fs.readFileSync('exec','utf8'));
    console.log(JSON.stringify({type:'item.completed',item:{type:'agent_message',text:'PRIVATE'}}));
    console.error('stub stderr');
    process.exitCode = Number(process.env.STUB_EXIT || 0);
  `,{mode:0o700});
  const profile = randomUUID();
  const args = ['codex-exec','SC-1549','--workspace','44','--work','QA pass','--profile',profile,'--title','Review'];
  const success = invoke(...args,'--json-out','capture file','--','exec','PRIVATE');
  assert.equal(success.status,0);
  assert.match(success.stderr,/stub stderr/);
  const file = JSON.parse(success.stdout).jsonOut;
  assert.equal(file,join(root,'capture file'));
  assert.equal((await stat(file)).mode & 0o777,0o600);
  assert.equal(JSON.parse(await readFile(marker,'utf8')).turnCount,2);
  const rows = await calls();
  assert.deepEqual(rows[0].args,['card','SC-1549','--workspace','44']);
  assert.equal(rows[1].payload.agentProfileId,profile);
  assert.equal(rows[1].payload.title,'Review');
  assert.equal(rows[1].payload.workItems[0].name,'QA pass');
  env.TMPDIR = root;
  env.STUB_EXIT = '7';
  assert.equal(invoke(...args,'--json','PRIVATE').status,7);
  assert.equal((await calls()).length,6);
  delete env.STUB_EXIT;
  env.FAIL_TURN = first;
  await rm(marker);
  const failed = invoke(...args,'--','PRIVATE');
  assert.equal(failed.status,0);
  assert.match(failed.stderr,/Warning:.*usage report failed/);
  assert.match(failed.stderr,/Retry: node -- .steercards\/cli\/grok-bot.mjs usage report SC-1549 --exec-json .* --all-turns --workspace 44 --work 'QA pass'/);
  assert.ok(failed.stderr.includes(JSON.parse(failed.stdout).jsonOut));
  assert.doesNotMatch(failed.stdout+failed.stderr,/PRIVATE/);
  await assert.rejects(readFile(marker),{code:'ENOENT'});
  env.NO_THREAD = '1';
  assert.doesNotMatch(invoke(...args,'PRIVATE').stderr,/Warning/);
  assert.equal((await calls()).length,9);
  delete env.FAIL_TURN;
  await writeFile(env.STEERCARDS_CODEX_BIN,`#!/usr/bin/env node
    const fs = require('node:fs');
    fs.writeSync(1,fs.readFileSync('exec'));
    process.kill(process.ppid,'SIGTERM');
    setTimeout(()=>process.exit(88),2000);
  `);
  assert.equal(invoke(...args,'--','PRIVATE').status,143);
  assert.equal((await calls()).length,12);
});

test('completion notices follow confirmed CLI and Code Mode writes without changing JSON', async t => {
  const {root, env, cli, marker, invoke} = await project(t);
  env.STEERCARDS_AGENT_KEY = 'fixture';
  env.STEERCARDS_AGENT_PROFILE_ID = '';
  env.STEERCARDS_MCP_URL = 'https://fixture.invalid/mcp';
  const runtime = new URL('../dist/pinned-runtime.mjs',import.meta.url).href;
  const tools = ['clear_agent_status','submit_card','finish_agent_run'];
  for (const client of ['grok-bot','codex']) await writeFile(join(cli,client+'.mjs'),`
    globalThis.fetch = async (_,init) => {
      if (init.method !== 'POST') return new Response(null,{status:405});
      const rpc = JSON.parse(init.body);
      if (rpc.id === undefined) return new Response(null,{status:202});
      const result = rpc.method === 'initialize'
        ? {protocolVersion:'2025-11-25',capabilities:{tools:{}},serverInfo:{name:'fixture',version:'1'}}
        : rpc.method === 'tools/list'
          ? {tools:${JSON.stringify(tools)}.map(name=>({name,inputSchema:{type:'object'}}))}
          : {content:[],structuredContent:{ok:rpc.params.arguments.cardId!==999,data:{}}};
      return Response.json({jsonrpc:'2.0',id:rpc.id,result});
    };
    await import('${runtime}');
  `);
  const call = (tool:string,cardId=101) => ['call',tool,'--json',JSON.stringify({cardId})];
  for (const tool of tools) {
    const result = invoke(...call(tool));
    assert.equal(result.status,0);
    const out = JSON.parse(result.stdout); assert.ok((out.structuredContent ?? out).ok);
    assert.match(result.stderr,/Notice: No Codex usage report recorded for card 101 .*grok-bot.mjs usage report 101/);
  }
  assert.doesNotMatch(invoke(...call(tools[0],999)).stderr,/Notice/);
  const codex = spawnSync(process.execPath,[join(cli,'codex.mjs'),...call(tools[1])],{cwd:root,env,encoding:'utf8'});
  assert.equal(codex.status,0);
  assert.doesNotMatch(codex.stderr,/Notice/);
  await mkdir(join(root,'.steercards','usage','reported'),{recursive:true});
  await writeFile(marker,'{}');
  assert.doesNotMatch(invoke(...call(tools[0])).stderr,/Notice/);
  await utimes(marker,0,0);
  assert.match(invoke(...call(tools[0])).stderr,/Notice/);
  const input = tools.map((name,i)=>`call('${name}',{cardId:${101+i}});`).join('\n')+'return true;';
  const batch = spawnSync(process.execPath,[join(cli,'grok-bot.mjs'),'code','--board','5','--write'],{cwd:root,env,input,encoding:'utf8'});
  assert.equal(batch.status,0);
  assert.equal(JSON.parse(batch.stdout).writes.length,3);
  for (const id of [101,102,103]) assert.ok(batch.stderr.includes('card '+id+' recently'));
});

test('standalone codex-usage.mjs report records the completion marker and accepts --workspace', async t => {
  const {invoke, run, root, env, marker} = await project(t);
  const script = fileURLToPath(new URL('../skills/steercards/scripts/codex-usage.mjs', import.meta.url));
  const standalone = (...args: string[]) => spawnSync(process.execPath, ['--', script, 'report', ...args], {cwd:root, env, encoding:'utf8', timeout:15000});
  const dry = standalone('101', '--exec-json', 'exec', '--dry-run', '--client', 'grok-bot');
  assert.equal(dry.status, 0);
  await assert.rejects(readFile(marker), {code:'ENOENT'});
  const live = standalone('SC-1549', '--workspace', '44', '--exec-json', 'exec', '--client', 'grok-bot', '--json');
  assert.equal(live.status, 0, live.stderr);
  assert.equal(JSON.parse(live.stdout).turns.length, 2);
  assert.equal(JSON.parse(await readFile(marker, 'utf8')).turnCount, 2);
  void invoke;
  void run;
});
