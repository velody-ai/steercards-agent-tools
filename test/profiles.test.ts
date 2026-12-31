import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { loadConfig } from '../src/config.js';
import { diagnose, profileStatus, temporaryProfile, updateProjectProfile } from '../src/profiles.js';
import { Runtime } from '../src/runtime.js';
import { setupWithCode } from '../src/setup-with-code.js';
import { usageChange } from '../src/usage.js';

const id = '550e8400-e29b-41d4-a716-446655440000';
const other = '550e8400-e29b-41d4-a716-446655440001';
const key = 'sc_agent_' + 'A'.repeat(43);
const builder = { id, handle: 'builder', displayName: 'Builder', deactivatedAt: null as number | null };

const child = { ...builder, id: other, handle: 'kanban', displayName: 'Kanban', isTemporary: true };

async function fixture(t: TestContext) {
  const cwd = await mkdtemp(join(tmpdir(), 'steercards-profile-'));
  const calls: { name: string; header?: string; args: unknown }[] = [];
  const state = { profiles: [builder], temporary: [child], workspaces: [{ id: 42 }], denied: false };
  t.after(() => rm(cwd, { recursive: true, force: true }));
  t.mock.method(globalThis, 'fetch', async (input: string, init: RequestInit) => {
    const req = new Request(input, init);
    assert.equal(req.headers.get('authorization'), 'Bearer ' + key);
    if (req.method !== 'POST') return new Response(null, { status: 405 });
    const rpc = await req.json();
    if (rpc.id === undefined) return new Response(null, { status: 202 });
    let result;
    if (rpc.method === 'initialize') {
      result = { protocolVersion: rpc.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'test', version: '1' } };
    } else if (rpc.method === 'tools/list') {
      result = { tools: ['list_workspaces', 'list_agent_profiles', 'create_temporary_agent_profile', 'list_temporary_agent_profiles', 'end_temporary_agent_profile'].map(name => ({ name, inputSchema: { type: 'object' } })) };
    } else {
      const header = req.headers.get('x-agent-profile-id') ?? undefined;
      const name = rpc.params.name;
      calls.push({ name, header, args: rpc.params.arguments });
      const data = name === 'list_agent_profiles' ? { profiles: state.profiles }
        : name === 'list_temporary_agent_profiles' ? { profiles: state.temporary }
        : name === 'create_temporary_agent_profile' ? { profile: child }
        : name === 'end_temporary_agent_profile' ? { profile: { ...child, deactivatedAt: 42 } }
        : { workspaces: state.workspaces };
      const product = header && state.denied ? { ok: false, error: { code: 'FORBIDDEN_ROLE', message: key } } : { ok: true, data };
      result = { content: [{ type: 'text', text: JSON.stringify(product) }] };
    }
    return Response.json({ jsonrpc: '2.0', id: rpc.id, result });
  });
  const url = 'https://fixture.example/api/mcp';
  const file = join(cwd, '.env');
  const original = `# test\nSTEERCARDS_AGENT_KEY=${key}\nSTEERCARDS_MCP_URL=${url}\nOTHER=kept\n`;
  return { cwd, file, original, calls, state, url };
}

test('profile selection resolves without the old header, verifies, preserves overrides and clears offline', async t => {
  const { cwd, file, original, calls, state } = await fixture(t);
  await writeFile(file, original);
  const options = { cwd, env: {} };
  assert.equal(profileStatus(await loadConfig(options)), null);
  assert.equal((await updateProjectProfile(options, other))?.id, other);
  assert.deepEqual(calls.splice(0), [{ name: 'list_workspaces', args: {}, header: other }]);
  assert.equal((await updateProjectProfile(options, '@builder'))?.id, id);
  assert.deepEqual(calls.splice(0), [
    { name: 'list_workspaces', args: {}, header: undefined },
    { name: 'list_agent_profiles', args: { workspaceId: 42 }, header: undefined },
    { name: 'list_workspaces', args: {}, header: id },
  ]);
  assert.equal(await readFile(file, 'utf8'), original + `STEERCARDS_AGENT_PROFILE_ID=${id}\n`);
  const config = await loadConfig(options);
  const status = { id, source: 'env-file', verified: false };
  assert.deepEqual(profileStatus(config), status);
  const runtime = new Runtime(config);
  try {
    assert.deepEqual((await diagnose(runtime, config)).profile, { ...status, verified: true, handle: 'builder', displayName: 'Builder' });
    await runtime.callTool('list_workspaces', { agentProfileId: other });
    assert.deepEqual(calls.at(-1), { name: 'list_workspaces', header: id, args: { agentProfileId: other } });
    state.denied = true;
    const failed = await diagnose(runtime, config);
    assert.equal(failed.connected, false);
    assert.match(failed.error!, /FORBIDDEN_ROLE.*profile clear/);
    assert.deepEqual(failed.profile, status);
    assert.ok(!JSON.stringify(failed).includes(key));
  } finally { await runtime.close(); }
  assert.equal(await updateProjectProfile(options, null), null);
  assert.equal(await readFile(file, 'utf8'), original);
});

test('failed discovery and validation preserve the default and a valid handle can recover it', async t => {
  const { cwd, file, original, calls, state } = await fixture(t);
  const stale = original + 'STEERCARDS_AGENT_PROFILE_ID=broken\n';
  await writeFile(file, stale);
  await assert.rejects(loadConfig({ cwd, env: {} }), /lowercase UUID/);
  state.workspaces.push({ id: 43 });
  await assert.rejects(updateProjectProfile({ cwd }, 'builder'), /--workspace/);
  const select = () => updateProjectProfile({ cwd }, 'builder', 42);
  state.profiles = [];
  await assert.rejects(select(), /not found/);
  state.profiles = [builder, builder];
  await assert.rejects(select(), /Ambiguous/);
  state.profiles = [{ ...builder, deactivatedAt: 1 }];
  await assert.rejects(select(), /inactive/);
  state.profiles = [builder];
  state.denied = true;
  await assert.rejects(select(), /FORBIDDEN_ROLE/);
  calls.length = 0;
  await updateProjectProfile({ cwd, dryRun: true }, 'builder', 42);
  assert.equal(calls.length, 0);
  assert.equal(await readFile(file, 'utf8'), stale);
  state.denied = false;
  await select();
  assert.equal(await readFile(file, 'utf8'), original + `STEERCARDS_AGENT_PROFILE_ID=${id}\n`);
});

test('after redemption a rejected profile leaves the saved key available for keep-key setup', async t => {
  const { cwd, file, url, state } = await fixture(t);
  const options = { cwd, url, client: 'generic', code: 'sc_install_' + 'C'.repeat(43), agentProfile: id };
  let exchanges = 0;
  const deps = { fetch: async () => {
    exchanges++;
    return Response.json({ token: key, key: { id: other }, installationId: id, profileIds: [id] });
  } };
  const preview = await setupWithCode({ ...options, dryRun: true }, deps);
  assert.equal(preview.status, 'dry-run');
  await assert.rejects(readFile(file), { code: 'ENOENT' });
  const duplicate = `STEERCARDS_AGENT_PROFILE_ID=${id}\nSTEERCARDS_AGENT_PROFILE_ID=${other}\n`;
  await writeFile(file, duplicate);
  const conflict = await setupWithCode(options, deps);
  assert.match(conflict.error!, /duplicate/);
  assert.equal(exchanges, 0);
  assert.equal(await readFile(file, 'utf8'), duplicate);
  await rm(file);
  state.denied = true;
  const failure = await setupWithCode(options, deps);
  assert.equal(failure.ok, false);
  assert.match(failure.error!, /FORBIDDEN_ROLE/);
  assert.equal(failure.credentials.status, 'saved');
  assert.equal(await readFile(file, 'utf8'), `STEERCARDS_AGENT_KEY=${key}\n`);
  state.denied = false;
  const kept = await setupWithCode({ ...options, keepAgentKey: true, agentProfile: '@builder' }, deps);
  assert.equal(kept.ok, true, kept.error);
  assert.equal(kept.doctor.profile?.verified, true);
  assert.equal(exchanges, 1);
  state.denied = true;
  const replaced = await setupWithCode({ ...options, replaceAgentKey: true, agentProfile: undefined }, deps);
  assert.equal(replaced.doctor.connected, false);
  assert.match(replaced.error!, /FORBIDDEN_ROLE/);
  assert.ok(!JSON.stringify(replaced).includes(key));
  assert.equal(await readFile(file, 'utf8'), `STEERCARDS_AGENT_KEY=${key}\nSTEERCARDS_AGENT_PROFILE_ID=${id}\n`);
});

test('usage follows the configured identity unless a call overrides it', () => {
  assert.equal(usageChange('update_card', {}, {}, id).agentProfileId, id);
  assert.equal(usageChange('update_card', {}, { agentProfileId: other }, id).agentProfileId, other);
});

test('temporary profiles resolve parents independently of the acting identity and never save a default', async t => {
  const { cwd, file, original, calls, state } = await fixture(t);
  const content = original + `STEERCARDS_AGENT_PROFILE_ID=${other}\n`;
  await writeFile(file, content);
  const config = await loadConfig({ cwd, env: {} });
  assert.deepEqual(await temporaryProfile(config, { action: 'create', name: 'Kanban', parent: 'builder' }), { profile: child });
  await temporaryProfile(config, { action: 'list', parent: id, all: true }, 42);
  await temporaryProfile(config, { action: 'list' }, 42);
  await temporaryProfile(config, { action: 'end', target: other }, 42);
  assert.deepEqual(calls.map(c => [c.name, c.args]), [
    ['list_workspaces', {}], ['list_agent_profiles', { workspaceId: 42 }],
    ['create_temporary_agent_profile', { workspaceId: 42, name: 'Kanban', parentProfileId: id }],
    ['list_temporary_agent_profiles', { workspaceId: 42, parentProfileId: id, includeInactive: true }],
    ['list_temporary_agent_profiles', { workspaceId: 42 }],
    ['end_temporary_agent_profile', { workspaceId: 42, profileId: other }],
  ]);
  assert.ok(calls.every(c => c.header === other));
  state.denied = true;
  await assert.rejects(temporaryProfile(config, { action: 'list' }, 42), error =>
    error instanceof Error && error.message.includes('FORBIDDEN_ROLE') && !error.message.includes(key));
  assert.equal(await readFile(file, 'utf8'), content);
});

test('temporary end fails before mutation on unsafe handle matches or ambiguous workspace', async t => {
  const { cwd, file, original, calls, state } = await fixture(t);
  await writeFile(file, original);
  const config = await loadConfig({ cwd, env: {} });
  const end = () => temporaryProfile(config, { action: 'end', target: 'kanban' });
  state.temporary = [];
  await assert.rejects(end(), /not found/);
  state.temporary = [child, child];
  await assert.rejects(end(), /Ambiguous/);
  state.temporary = [{ ...child, isTemporary: false }];
  await assert.rejects(end(), /not a temporary/);
  state.temporary = [{ ...child, deactivatedAt: 1 }];
  await assert.rejects(end(), /inactive/);
  state.workspaces.push({ id: 43 });
  await assert.rejects(end(), /--workspace/);
  assert.ok(!calls.some(c => c.name === 'end_temporary_agent_profile'));
});
