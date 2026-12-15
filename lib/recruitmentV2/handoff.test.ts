import {test} from 'node:test';
import assert from 'node:assert/strict';
import {InMemoryRecruitmentV2Store} from './store';
import {ensurePendingNotification} from './pendingNotification';
import {verifyRoster} from './verifyRoster';
import {readAssignedRiders} from '@/lib/dataService';
import {buildRiderRow} from './riders';

test('pending admin alert is counted only once on sequential retries', async () => {
  const store = new InMemoryRecruitmentV2Store();
  const input = {candidateId:'T1',candidateName:'مثال',riderCode:'999999991',adminId:'demo-admin'};
  assert.equal(await ensurePendingNotification(store,input),true);
  assert.equal(await ensurePendingNotification(store,input),false);
  assert.equal(store.notifications.length,1);
  assert.deepEqual(store.notifications[0].slice(1,3),['admin','demo-admin']);
});
test('create, repeat, transfer, reject stale or duplicate supervisor roster', async () => {
  const store = new InMemoryRecruitmentV2Store();
  const read = async (owner:string) => readAssignedRiders([[],...store.riderRows], c=>c===owner);
  for (const supervisorCode of ['A','A','B']) {
    const built = buildRiderRow({riderCode:'999999991', fullName:'مثال',phone:'01000000000',zone:'Alexandria',
      governorate:'الإسكندرية', supervisorCode,supervisorName:'مشرف',activationDateIso:'2026-11-29'});
    assert.ok(built.ok);
    await store.upsertRiderRow(built.row);
    await verifyRoster(built.row,read);
    assert.equal((await read(supervisorCode==='A'?'B':'A')).length,0);
    assert.equal(store.riderRows.length,1);
    await assert.rejects(verifyRoster(built.row,async()=>[]));
    await assert.rejects(verifyRoster(built.row,async c=>[...await read(c),...await read(c)]));
  }
});
import {handoffs} from './receipt';
import {ACTIVATION_STATUS_VALUE} from './config';
import {buildFunnelEvent} from './funnel';
import {candidateCellRanges} from './candidateCellRanges';
test('receipt requires both roster and current assignment and resets on reassignment',()=>{
  const row:string[]=[];row[0]='example';row[10]=ACTIVATION_STATUS_VALUE;row[36]='A';row[37]='2026-12-14T01:02:03Z';row[40]='999999991';
  const roster=[{code:'999999991',name:'test',status:'نشط'}];
  const [item]=handoffs([row],[],'A',roster);
  assert.equal(item.received,false);
  assert.equal(handoffs([row],[],'B',roster).length,0);
  assert.equal(handoffs([row],[],'A',[]).length,0);
  const ev=buildFunnelEvent({candidateId:row[0],eventId:item.id,type:'supervisor_received',actorUserId:'A',actorRole:'supervisor'});
  assert.equal(handoffs([row],[ev],'A',roster)[0].received,true);
  row[37]='2026-12-15T01:02:03Z';
  assert.equal(handoffs([row],[ev],'A',roster)[0].received,false);
});
test('assignment touches only selected columns',()=>{
  assert.deepEqual(candidateCellRanges('C',7,{36:'A',37:'time'}).map(r=>r.range),["'C'!AK7","'C'!AL7"]);
});
