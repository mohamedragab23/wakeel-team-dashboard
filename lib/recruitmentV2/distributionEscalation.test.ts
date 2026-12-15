import { test } from 'node:test';
import assert from 'node:assert/strict';
import { InMemoryRecruitmentV2Store } from './store';
import { runDistributionEscalation } from './distributionEscalation';
import { ACTIVATION_STATUS_VALUE } from './config';
import { buildFunnelEvent } from './funnel';

test('escalates at each threshold once and stops after assignment', async () => {
  const store = new InMemoryRecruitmentV2Store();
  const row = Array(58).fill('');
  row[0] = 'test'; row[1] = 'Test'; row[10] = ACTIVATION_STATUS_VALUE; row[40] = '12345';
  store.candidateRows.push(row);
  store.events.push(buildFunnelEvent({candidateId:'test',type:'activated',actorUserId:'tester',actorRole:'admin',createdAtIso:'2026-12-14T10:00:00.000Z'}));
  const run = (time:string) => runDistributionEscalation(store, 'admin', new Date(time));
  assert.equal((await run('2026-12-14T10:29:59Z')).created,0);
  assert.equal((await run('2026-12-14T10:30:00Z')).created,1);
  assert.equal((await run('2026-12-14T10:31:00Z')).created,0);
  assert.equal((await run('2026-12-14T12:00:00Z')).created,1);
  row[36] = 'supervisor';
  assert.equal((await run('2026-12-14T13:00:00Z')).created,0);
});
