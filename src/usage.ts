import { execFile } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';
import { promisify } from 'node:util';

const execute = promisify(execFile);
const transitions = new Set(['start_card','submit_card','set_card_property_value','move_card','set_agent_status']);
const checkpoints = new Set(['update_card','add_comment','clear_agent_status','archive_card','restore_card',
  'link_cards','unlink_cards','finish_agent_run','submit_completion_report']);
export type Change = {tool:string;cardId?:number;statusChanged?:boolean;agentProfileId?:string};
type ProductData = {run?:{cardId?:number};agentRun?:{cardId?:number};card?:{id?:number};agentStatus?:{cardId?:number};comment?:{cardId?:number};cardId?:number;statusChanged?:boolean};

export function usageChange(tool:string,raw:unknown,args:Record<string,unknown>,defaultProfileId?:string):Change {
  const agentProfileId = args.agentProfileId ?? defaultProfileId;
  const data = raw as ProductData | undefined;
  const id = data?.card?.id ?? data?.agentStatus?.cardId ?? data?.comment?.cardId ?? data?.cardId ?? data?.run?.cardId ?? data?.agentRun?.cardId ?? args.cardId;
  return {tool,cardId:typeof id==='number' && Number.isSafeInteger(id) && id>0 ? id : undefined,
    statusChanged:data?.statusChanged,agentProfileId:typeof agentProfileId==='string' ? agentProfileId : undefined};
}

// Node resolves cwd through directory aliases but argv may retain the alias.
export function isCodexLauncher(cwd: string) {
  const entry = process.argv[1];
  if (!entry || basename(entry) !== 'codex.mjs') return false;
  const dir = resolve(cwd, '.steercards/cli');
  if (resolve(dirname(entry)) === dir) return true;
  try { return realpathSync(dirname(entry)) === realpathSync(dir); }
  catch { return false; }
}

export async function signalUsage(cwd:string, writes:Change[]) {
  if (!process.env.CODEX_THREAD_ID || !isCodexLauncher(cwd)) return;
  const confirmed = writes.filter(w=>transitions.has(w.tool) || checkpoints.has(w.tool));
  const targets = confirmed.filter(w=>transitions.has(w.tool) && w.statusChanged!==false && w.cardId);
  if (!confirmed.length) return;
  const ids = [...new Set(targets.map(w=>w.cardId))];
  const profiles = [...new Set(confirmed.map(w=>w.agentProfileId).filter(Boolean))];
  try {
    if (profiles.length>1) throw Error('Ambiguous reporting profile.');
    await execute(process.execPath, ['--',resolve(cwd,'.agents/skills/steercards/scripts/codex-usage.mjs'),
      'change',ids.join(','),ids.length?'select':'flush',profiles[0] ?? ''], {cwd,timeout:15000});
  } catch {
    // Never report a committed product write as failed or echo a local file/command.
    process.stderr.write('Card change saved. Codex usage tracking unavailable. Check the current turn binding.\n');
  }
}
