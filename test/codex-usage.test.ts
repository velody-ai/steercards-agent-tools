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
