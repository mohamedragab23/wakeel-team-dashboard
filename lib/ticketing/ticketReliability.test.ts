import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createTicketRecord } from './services/ticketService';
import { isTicketRequestId, isTransientConnectionError, retryTransientConnection, TicketRequestConflict } from './requestReliability';

const actor = {role:'supervisor' as const,code:'SUP-TEST',name:'Test Supervisor'};
const request = {type:'general_request' as const,zone:'Alexandria',subject:'Test',description:'Example'};
const requestId = '11111111-1111-4111-8111-111111111111';
const file = {name:'test.pdf',type:'application/pdf',size:3,buffer:Buffer.from('pdf')};

function fakeDependencies(options:{dropAfterCommit?:boolean;failBeforeConnect?:boolean} = {}) {
  let rows = new Map<string,Record<string,unknown>>();
  let notifications = 0, audits = 0, stages = 0, discards = 0, attempts = 0;
  let drop = Boolean(options.dropAfterCommit), fail = Boolean(options.failBeforeConnect);
  const connectionError = () => Object.assign(new Error('simulated disconnect'),{code:'ECONNRESET'});
  const db = {async begin(callback:(sql:any)=>Promise<unknown>) {
    attempts++;
    if (fail) {fail=false; throw connectionError();}
    const txRows = new Map(rows);
    let txNotifications = 0, txAudits = 0;
    const sql = async (strings:TemplateStringsArray,...values:any[]) => {
      const query = strings.join('?');
      if (query.includes('INSERT INTO tickets (')) {
        const [id,type,priority,zone,code,name,subject,description,payload] = values;
        if (txRows.has(id)) return [];
        const row = {id,ticketNumber:123,type,status:'new',priority,zone,supervisorCode:code,supervisorName:name,subject,description,payload:JSON.parse(payload),createdAt:'2026-12-15',updatedAt:'2026-12-15',closedAt:null,slaDueAt:null,assignedAdminCode:null};
        txRows.set(id,row);
        return [row];
      }
      if (query.includes('FROM tickets WHERE id =')) return txRows.has(values[0]) ? [txRows.get(values[0])] : [];
      if (query.includes('INSERT INTO ticket_notifications')) {txNotifications++; return [];}
      if (query.includes('INSERT INTO ticket_audit_logs')) {txAudits++; return [];}
      throw new Error('unexpected query in fake transaction');
    };
    const result = await callback(sql);
    rows = txRows; notifications += txNotifications; audits += txAudits;
    if (drop) {drop=false; throw connectionError();}
    return result;
  }};
  const stageAttachment = async () => {
    stages++;
    return {insert:async()=>({} as any),discard:async()=>{discards++;}};
  };
  return {deps:{getSql:()=>db as any,stageAttachment:stageAttachment as any},stats:()=>({rows:rows.size,notifications,audits,stages,discards,attempts})};
}

test('retries a connection failure before writing only once',async()=>{
  const f=fakeDependencies({failBeforeConnect:true});
  const result=await createTicketRecord(request,actor,[],requestId,f.deps);
  assert.equal(result.ticket.id,requestId);
  assert.deepEqual(f.stats(),{rows:1,notifications:1,audits:1,stages:0,discards:0,attempts:2});
});

test('a lost commit response cannot duplicate a ticket, notification, or attachment',async()=>{
  const f=fakeDependencies({dropAfterCommit:true});
  const result=await createTicketRecord(request,actor,[file],requestId,f.deps);
  assert.equal(result.ticket.id,requestId);
  assert.deepEqual(f.stats(),{rows:1,notifications:1,audits:1,stages:1,discards:0,attempts:2});
  await assert.rejects(createTicketRecord({...request,description:'changed'},actor,[file],requestId,f.deps),TicketRequestConflict);
  await assert.rejects(createTicketRecord(request,{...actor,code:'OTHER'},[file],requestId,f.deps),TicketRequestConflict);
  assert.equal(f.stats().rows,1);
});

test('only temporary connection errors are retried and IDs must be UUID v4',async()=>{
  assert.equal(isTransientConnectionError({cause:{code:'CONNECT_TIMEOUT'}}),true);
  assert.equal(isTransientConnectionError({code:'23505'}),false);
  let attempts=0;
  await assert.rejects(retryTransientConnection(async()=>{attempts++; throw Object.assign(new Error('constraint'),{code:'23505'});},async()=>{}));
  assert.equal(attempts,1);
  assert.equal(isTicketRequestId(requestId),true);
  assert.equal(isTicketRequestId('not-a-uuid'),false);
});
