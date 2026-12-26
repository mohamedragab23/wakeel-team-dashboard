import { test } from 'node:test';
import assert from 'node:assert/strict';
import { filterEmployeesForViewer, type LegacyEmployeeRow } from './shiftAutomationLegacy';

const rows:LegacyEmployeeRow[] = [
  {employee_id:'1',employee_name:'A',contract_name:'wakeel',city:'Alexandria',supervisors:'First'},
  {employee_id:'2',employee_name:'B',contract_name:'wakeel',city:'Alexandria',supervisors:'SUP02'},
  {employee_id:'3',employee_name:'C',contract_name:'wakeel',city:'Alexandria',supervisors:''},
];

test('a supervisor cannot see unassigned riders when name or code is absent',()=>{
  assert.deepEqual(filterEmployeesForViewer(rows,{role:'supervisor',name:'FIRST'}).map(r=>r.employee_id),['1']);
  assert.deepEqual(filterEmployeesForViewer(rows,{role:'supervisor',code:'sup02'}).map(r=>r.employee_id),['2']);
  assert.deepEqual(filterEmployeesForViewer(rows,{role:'supervisor'}),[]);
  assert.deepEqual(filterEmployeesForViewer(rows,null),[]);
});

test('an empty admin scope returns no riders while an unrestricted admin keeps access',()=>{
  assert.deepEqual(filterEmployeesForViewer(rows,{role:'admin'},{allowedSupervisorNames:new Set()}),[]);
  assert.deepEqual(filterEmployeesForViewer(rows,{role:'admin'},{allowedSupervisorNames:new Set(['First'])}).map(r=>r.employee_id),['1']);
  assert.deepEqual(filterEmployeesForViewer(rows,{role:'admin'}),rows);
});
