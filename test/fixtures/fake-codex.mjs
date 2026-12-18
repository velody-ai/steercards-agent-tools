import { appendFileSync, readFileSync, writeSync, createReadStream } from 'node:fs';
import { createInterface } from 'node:readline';
import { randomUUID } from 'node:crypto';

const { SCENARIO, CODEX_HOME, STEERCARDS_AGENT_KEY: secret } = process.env;
const log = frame => appendFileSync('calls', JSON.stringify(frame) + '\n');
const send = frame => writeSync(1, JSON.stringify(frame) + '\n');
const args = process.argv.slice(2);
if (args[0] === 'exec') {
  log({ method: 'exec', args: args.slice(1, -1) });
  send({ type: 'thread.started', thread_id: args[1] === 'resume' ? args[3] : 'legacy' });
  process.exit(0);
}
if (args.join(' ') !== 'app-server --stdio') process.exit(2);
let threadId;
const finish = (status = 'completed') => send({ method: 'turn/completed', params: {
  threadId, turn: { id: 't', status },
} });
for await (const line of createInterface({ input: createReadStream('', { fd: 0 }) })) {
  const frame = JSON.parse(line);
  const { method, id, params } = frame;
  log(frame);
  const reply = result => send({ id, result });
  const reject = () => send({ id, error: { code: -1, message: secret } });
  switch (method) {
    case 'initialize':
      writeSync(2, secret + '\n');
      if (SCENARIO === 'bad-init') reject();
      else if (SCENARIO !== 'timeout') reply({ codexHome: SCENARIO === 'wrong-home' ? process.cwd() : CODEX_HOME });
      break;
    case 'initialized': break;
    case 'config/read': reply({ config: { sandbox_mode: 'read-only' } }); break;
    case 'thread/resume':
    case 'thread/start':
      if (SCENARIO === 'unsupported') { send({ id, error: { code: -32601 } }); break; }
      if (SCENARIO === 'lost-thread') process.kill(process.pid, 'SIGKILL');
      if (SCENARIO === 'bad-resume') { reject(); break; }
      threadId = params.threadId ?? (SCENARIO === 'bad-id' ? secret : randomUUID());
      reply({ thread: { id: threadId, cwd: process.cwd(), ephemeral: false }, sandbox: { type: 'readOnly' } });
      break;
    case 'turn/start':
      if (JSON.parse(readFileSync('store.json'))['42:' + process.env.CARD].sessionId !== threadId) process.exit(3);
      if (SCENARIO === 'disconnect') process.kill(process.pid, 'SIGKILL');
      if (SCENARIO === 'turn-error') { reject(); break; }
      if (SCENARIO === 'early') finish();
      reply({ turn: { id: 't', status: 'inProgress' } });
      send({ method: 'item/completed', params: { threadId, turnId: 't', item: { type: 'agentMessage', text: 'done ' + secret } } });
      send({ method: 'turn/completed', params: { threadId, turn: { id: 'other', status: 'completed' } } });
      if (SCENARIO !== 'early') send({ method: 'item/commandExecution/requestApproval', id: 4, params: {} });
      break;
    case 'thread/name/set':
      if (SCENARIO === 'rename') reject();
      else reply({});
      break;
    default:
      if (frame.result?.decision !== 'decline') process.exit(4);
      finish(SCENARIO === 'failed' ? 'failed' : 'completed');
  }
}
