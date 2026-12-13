import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appendFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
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
