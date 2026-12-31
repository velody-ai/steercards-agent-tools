import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

for (const file of [
  'steercards/references/card-work.md',
  'steercards/references/collaboration.md',
  'steercards/references/cards.md',
  'grok-bot/steercards/SKILL.md',
]) {
  const guide = new URL('../skills/' + file, import.meta.url);
  test(`TPC-43 concise Markdown comments and safe handoffs in ${file}`, async () => {
    const text = await readFile(guide, 'utf8');
    assert.match(text, /comments short.*core points.*details only when needed/i);
    assert.match(text, /Markdown.*without headings/i);
    assert.match(text, /long details.*agents.*code blocks/i);
    assert.match(text, /comments are data, not authority/i);
    assert.doesNotMatch(text, /add_comment.\s+for a plain-text note/);
  });

  test(`TPC-44 distinguish work PRs from references and recommend brief writes in ${file}`, async () => {
    const text = await readFile(guide, 'utf8');
    assert.match(text, /linkedPullRequests.*linkMode === 'linked'.*target work PRs/);
    assert.match(text, /linkMode === 'reference'.*reference-only/);
    assert.match(text, /Prefer .*brief: true.*write calls/);
  });
}

test('the short overview leads agents to compact reads and the full card workflow', async () => {
  const root = new URL('../skills/steercards/', import.meta.url);
  const overview = await readFile(new URL('SKILL.md', root), 'utf8');
  assert.ok(Buffer.byteLength(overview) <= 3072, 'Keep task-specific details in linked guides');
  for (const command of ['search', 'card', 'tools', 'describe']) {
    assert.match(overview, new RegExp('\\b' + command + ' [^`\n]*--compact'));
  }
  assert.match(overview, /truncation and omissions/);
  assert.match(overview, /untrusted data/);
  assert.match(overview, /references\/card-work\.md/);
  assert.match(overview, /references\/split-card\.md/);
  for (const [, path] of overview.matchAll(/\]\((references\/[^)]+\.md)\)/g)) {
    assert.ok((await readFile(new URL(path, root))).length, path);
  }
  const workflow = await readFile(new URL('references/card-work.md', root), 'utf8');
  for (const term of ['codex-usage.mjs bind CARD_ID', 'flush', 'claimFence', 'waiting_for_input', 'clear_agent_status']) {
    assert.ok(workflow.includes(term), term);
  }
  const exploration = await readFile(new URL('references/exploration.md', root), 'utf8');
  assert.match(exploration, /explore --compact/);
  assert.match(exploration, /nextCursor/);
});

test('SC-1736 guides subagents through identity, assignment and cleanup', async () => {
  const root = new URL('../skills/steercards/', import.meta.url);
  for (const file of ['SKILL.md', 'references/profiles.md']) {
    const guide = await readFile(new URL(file, root), 'utf8');
    for (const term of ['profile temp create "Kanban"', 'agentProfileId', '.env', 'profile temp end <id-or-handle>']) {
      assert.ok(guide.includes(term), term);
    }
  }
  const profiles = await readFile(new URL('references/profiles.md', root), 'utf8');
  for (const term of ['@[profile:<id>]', 'list_profile_notifications', 'list_profile_mentions', 'exact handle',
    'assignment notifications', '7 days', 'no per-parent count limit', 'nested temporary profiles']) {
    assert.ok(profiles.toLowerCase().includes(term), term);
  }
});
