import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runCode } from '../src/code-mode.js';
import type { Runtime } from '../src/runtime.js';

const ok = (data: Record<string, unknown>) => ({ content: [], structuredContent: { ok: true, data } });
const run = (program: string, write: boolean, callTool: Runtime['callTool']) =>
  runCode(program, { callTool }, 186, write, AbortSignal.timeout(8000));

test('dependent reads and writes share the board and pass through claim fences', async () => {
  const calls: unknown[] = [];
  const result = await run(`
    const created = call('create_card', {title: 'First'});
    const detail = JSON.parse(card(created.card.id));
    call('update_card', {cardId: detail.card.id, claimFence: {epoch: 1}, title: 'Second'});
    return detail.card.id;`, true, async (tool, args) => {
    calls.push([tool, args]);
    return ok({ card: { id: 7 } });
  });
  assert.equal(result.result, 7);
  assert.deepEqual(calls, [
    ['create_card', { title: 'First', boardId: 186 }],
    ['get_card', { cardId: 7, boardId: 186 }],
    ['update_card', { cardId: 7, claimFence: { epoch: 1 }, title: 'Second', boardId: 186 }],
  ]);
  assert.deepEqual(result.writes.map(w => w.outcome), ['confirmed', 'confirmed']);
});

test('scope, read-only mode and the tool allowlist reject before dispatch', async () => {
  let calls = 0;
  for (const [program, write] of [
    ["call('create_card', {})", false],
    ["call('add_comment', {boardId: 9})", true],
    ["call('delete_project', {})", true],
  ] as const) {
    const report = await run(program, write, async () => { calls++; return ok({}); });
    assert.equal(report.ok, false);
    assert.deepEqual(report.writes, []);
  }
  assert.equal(calls, 0);
});

test('a failed write stops further dispatch even when caught, preserving earlier confirmations', async () => {
  for (const transportFailure of [true, false]) {
    let calls = 0;
    const report = await run(`
      for (const cardId of [10,11,12]) {
        try { call('add_comment', {cardId, body:'Ready'}); } catch {}
      }
      return true;`, true, async () => {
      if (++calls === 1) return ok({});
      if (transportFailure) throw Error('private diagnostic');
      return { content: [], structuredContent: { ok: false, error: { code: 'FORBIDDEN' } } };
    });
    assert.equal(report.ok, false);
    assert.equal(report.error, transportFailure ? 'Tool request failed.' : 'FORBIDDEN');
    assert.equal(calls, 2);
    assert.deepEqual(report.writes, [
      { tool: 'add_comment', cardId: 10, outcome: 'confirmed' },
      { tool: 'add_comment', cardId: 11, outcome: 'unconfirmed' },
    ]);
  }
});

test('preserves incomplete reads, execution limits and isolation', async () => {
  const read: Runtime['callTool'] = async () => ok({ nextCursor: 'next' });
  const report = await run('return [JSON.parse(board()).nextCursor, typeof process, typeof require, typeof fetch]', false, read);
  assert.deepEqual(report.result, ['next', 'undefined', 'undefined', 'undefined']);
  assert.equal(report.complete, false);
  const limited = await run('for (let i=0; i<21; i++) board(); return true;', false, read);
  assert.equal(limited.ok, false);
  assert.equal(limited.calls, 20);
  const failedOutput = await run("call('create_card', {}); return 'x'.repeat(17000)", true, read);
  assert.equal(failedOutput.ok, false);
  assert.deepEqual(failedOutput.writes, [{ tool: 'create_card', outcome: 'confirmed' }]);
});
