import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { evaluate } from './evaluate.mjs';

test('reviewed parents match the ordinary read sequence', async () => {
  const board = { properties: [{ id: 1, type: 'status', options: [{ id: 2, name: '검토중' }] }], cards: [1,2,3].map(id => ({ id, propertyValues: { 1: id === 3 ? 4 : 2 } })) };
  const card = id => ({ key: 'X-' + id, url: '/X-' + id, childProgress: { done: id === 1 ? 0 : 1, total: 1 } });
  const baseline = board.cards.filter(c => c.propertyValues[1] === 2).map(c => card(c.id)).filter(c => c.childProgress.done < c.childProgress.total).map(({ key, url }) => ({ key, url }));
  const reads = [];
  const report = await evaluate(await readFile(new URL('review.js', import.meta.url), 'utf8'), async (name, id) => {
    const { childProgress, ...detail } = card(id);
    const data = name === 'board' ? { board } : { card: detail, childProgress };
    reads.push(Buffer.byteLength(JSON.stringify(data)));
    return data;
  });
  assert.deepEqual(report.result, baseline);
  assert.equal(report.reads, 3);
  assert.equal(report.complete, true);
  console.log(JSON.stringify({ baselineReadBytes: reads.reduce((a,b) => a+b, 0), ...report }));
});
test('read budgets and host capabilities', async () => {
  const unused = () => { throw Error('unexpected read'); };
  assert.deepEqual((await evaluate('return [typeof process,typeof fetch,typeof require,typeof write,typeof std]', unused)).result, Array(5).fill('undefined'));
  await assert.rejects(evaluate('while (true) {}', unused, { timeoutMs: 50 }));
  await assert.rejects(evaluate('return "x".repeat(17000)', unused));
  assert.equal((await evaluate('for(let i=0;i<21;i++){try {board()} catch {}} return true', async () => ({}))).complete, false);
});
