import {test} from 'node:test';
import assert from 'node:assert/strict';
import {calculateReviewHours,reviewDates} from './shiftHoursReview';
import {filterEmployeesForRoosterCity,parseCsvToObjects} from './shiftAutomationLegacy';
import {filterShiftsReportsBySupervisorNames} from './shiftsAdminZoneFilter';
import {shiftImportRanges} from './shiftImportRange';

const file=parseCsvToObjects(`shift id,employee id,shift status,planned start date,planned end date,planned start time,planned end time,actual start date,actual end date,actual start time,actual end time
1,1,EVALUATED,2026-12-14,2026-12-15,23:00,01:00,2026-12-14,2026-12-15,23:15,00:45
2,1,PUBLISHED,2026-12-15,2026-12-15,12:00,14:00,,,,
3,1,NO_SHOW(UNEXCUSED),2026-12-15,2026-12-15,15:00,16:00,,,,
4,2,NO_SHOW_EXCUSED(EXCUSED),2026-12-15,2026-12-15,15:00,16:00,,,,
5,3,EVALUATED,2026-12-15,2026-12-16,23:30,00:30,2026-12-15,2026-12-16,23:45,00:15
6,4,PUBLISHED,2026-12-15,2026-12-15,10:00,11:00,,,,
`);
const employees=[{employee_id:'1',supervisors:'A'},{employee_id:'2',supervisors:'A'},{employee_id:'3',supervisors:'B'},{employee_id:'4',supervisors:'B'}];
test('automatic import uses only the selected Rooster city for HQ',()=>{
  const hq=[
    {employee_id:'1',employee_name:'A',contract_name:'wakeel',city:'Alexandria',supervisors:'A'},
    {employee_id:'2',employee_name:'B',contract_name:'wakeel',city:'Mansoura',supervisors:'B'},
    {employee_id:'3',employee_name:'C',contract_name:'wakeel',city:'Nasr city',supervisors:'C'},
    {employee_id:'4',employee_name:'D',contract_name:'wakeel',city:'Heliopolis',supervisors:'D'},
  ];
  assert.deepEqual(filterEmployeesForRoosterCity(hq,'Alexandria').map(r=>r.employee_id),['1']);
  assert.deepEqual(filterEmployeesForRoosterCity(hq,'Mansoura').map(r=>r.employee_id),['2']);
  assert.deepEqual(filterEmployeesForRoosterCity(hq,'Cairo').map(r=>r.employee_id),['3','4']);
});
test('clips overnight and keeps distinct riders, statuses and sessions',()=>{
  const result=calculateReviewHours([file,file],'2026-12-15',employees,new Date('2026-12-15T09:00:00Z'));
  const a=result.rows.find(r=>r.employee_id==='1')!;
  const b=result.rows.find(r=>r.employee_id==='2')!;
  const c=result.rows.find(r=>r.employee_id==='3')!;
  assert.equal(a.booked_hours,3);assert.equal(a.actual_hours,.75);
  assert.equal(a.evaluated_sessions,1);assert.equal(a.published_sessions,1);assert.equal(a.no_show_sessions,1);
  assert.equal(a.future_sessions,1);assert.equal(result.rows.find(r=>r.employee_id==='4')?.future_sessions,0);
  assert.equal(a.remaining_booked_hours,2);assert.equal(a.next_published_start,'2026-12-15 12:00');
  assert.equal(b.sessions,0);assert.equal(b.no_show_sessions,1);
  assert.equal(c.booked_hours,.5);assert.equal(c.actual_hours,.25);
  assert.deepEqual(reviewDates([file]),['2026-12-14','2026-12-15','2026-12-16']);
  const reviewHoursByDate={'2026-12-15':result};
  const scoped=filterShiftsReportsBySupervisorNames({reviewHoursByDate},['2026-12-15'],new Set(['A']));
  assert.deepEqual(scoped.reports.reviewHoursByDate?.['2026-12-15'].rows.map(r=>r.employee_id),['1','2']);
});
test('remaining published hours are clipped to the selected day and import time',()=>{
  const published=parseCsvToObjects(`shift id,employee id,shift status,planned start date,planned end date,planned start time,planned end time,actual start date,actual end date,actual start time,actual end time
10,1,PUBLISHED,2026-12-15,2026-12-16,22:00,02:00,,,,
11,1,PUBLISHED,2026-12-15,2026-12-16,23:30,00:30,,,,
12,1,NO_SHOW,2026-12-15,2026-12-16,23:30,00:30,,,,
13,2,PUBLISHED,2026-12-15,2026-12-15,20:00,21:00,,,,
`);
  const now=new Date('2026-12-15T21:00:00Z'); // 23:00 in Cairo
  const today=calculateReviewHours([published,published],'2026-12-15',employees,now);
  const rider=today.rows.find(r=>r.employee_id==='1')!;
  assert.equal(rider.booked_hours,2.5);
  assert.equal(rider.remaining_booked_hours,1.5);
  assert.equal(rider.future_sessions,1);
  assert.equal(rider.next_published_start,'2026-12-15 23:30');
  assert.equal(today.rows.find(r=>r.employee_id==='2')?.remaining_booked_hours,0);
  const tomorrow=calculateReviewHours([published],'2026-12-16',employees,now).rows.find(r=>r.employee_id==='1')!;
  assert.equal(tomorrow.remaining_booked_hours,2.5);
  const after=calculateReviewHours([published],'2026-12-16',employees,new Date('2026-12-16T01:00:00Z')).rows.find(r=>r.employee_id==='1')!;
  assert.equal(after.remaining_booked_hours,0);
  assert.equal(after.next_published_start,null);
});
test('missing actual columns means unavailable',()=>{
  assert.equal(calculateReviewHours([{headers:['employee id'],rows:[]}],'2026-12-15',[]).supported,false);
});
test('counts actual time across midnight even outside the planned day',()=>{
  const extra=parseCsvToObjects(`shift id,employee id,shift status,planned start date,planned end date,planned start time,planned end time,actual start date,actual end date,actual start time,actual end time
7,1,EVALUATED,2026-12-14,2026-12-14,22:00,23:59,2026-12-14,2026-12-15,22:00,00:15
8,3,EVALUATED,2026-12-16,2026-12-16,00:15,01:00,2026-12-15,2026-12-16,23:55,00:50
9,2,NO_SHOW,2026-12-14,2026-12-14,22:00,23:59,2026-12-14,2026-12-15,22:00,00:30
`);
  const result=calculateReviewHours([extra,extra],'2026-12-15',employees);
  const late=result.rows.find(r=>r.employee_id==='1')!;
  const early=result.rows.find(r=>r.employee_id==='3')!;
  assert.equal(late.booked_hours,0);assert.equal(late.sessions,0);assert.equal(late.actual_hours,.25);assert.equal(late.evaluated_sessions,1);
  assert.equal(early.booked_hours,0);assert.equal(early.sessions,0);assert.equal(early.actual_hours,5/60);assert.equal(early.evaluated_sessions,1);
  assert.equal(result.rows.some(r=>r.employee_id==='2'),false);
  assert.ok(reviewDates([extra]).includes('2026-12-15'));
});
test('fetches adjacent days within Rooster export limits',()=>{
  assert.deepEqual(shiftImportRanges('2026-12-15','2026-12-15'),[{startDate:'2026-12-14',endDate:'2026-12-16'}]);
  assert.deepEqual(shiftImportRanges('2026-12-01','2026-12-31'),[{startDate:'2026-11-30',endDate:'2026-12-30'},{startDate:'2026-12-31',endDate:'2027-01-01'}]);
  assert.throws(()=>shiftImportRanges('2026-12-01','2027-01-01'));
  assert.throws(()=>shiftImportRanges('2026-02-30','2026-03-01'));
});
