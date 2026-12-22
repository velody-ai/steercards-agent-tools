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
