import {test} from 'node:test';
import assert from 'node:assert/strict';
import {calculateReviewHours,reviewDates} from './shiftHoursReview';
import {parseCsvToObjects} from './shiftAutomationLegacy';
import {filterShiftsReportsBySupervisorNames} from './shiftsAdminZoneFilter';
import {shiftImportRanges} from './shiftImportRange';
import {collectReviewOnlyWakeelEmployees} from './shiftsLegacyAnalyze';

const file=parseCsvToObjects(`shift id,employee id,shift status,planned start date,planned end date,planned start time,planned end time,actual start date,actual end date,actual start time,actual end time
1,1,EVALUATED,2026-12-14,2026-12-15,23:00,01:00,2026-12-14,2026-12-15,23:15,00:45
2,1,PUBLISHED,2026-12-15,2026-12-15,12:00,14:00,,,,
3,1,NO_SHOW(UNEXCUSED),2026-12-15,2026-12-15,15:00,16:00,,,,
4,2,NO_SHOW_EXCUSED(EXCUSED),2026-12-15,2026-12-15,15:00,16:00,,,,
5,3,EVALUATED,2026-12-15,2026-12-16,23:30,00:30,2026-12-15,2026-12-16,23:45,00:15
6,4,PUBLISHED,2026-12-15,2026-12-15,10:00,11:00,,,,
`);
const employees=[{employee_id:'1',supervisors:'A'},{employee_id:'2',supervisors:'A'},{employee_id:'3',supervisors:'B'},{employee_id:'4',supervisors:'B'}];
test('clips overnight and keeps distinct riders, statuses and sessions',()=>{
  const result=calculateReviewHours([file,file],'2026-12-15',employees,new Date('2026-12-15T09:00:00Z'));
  const a=result.rows.find(r=>r.employee_id==='1')!;
  const b=result.rows.find(r=>r.employee_id==='2')!;
  const c=result.rows.find(r=>r.employee_id==='3')!;
  assert.equal(a.booked_hours,3);assert.equal(a.actual_hours,.75);
  assert.equal(a.no_show_hours,1);assert.equal(b.no_show_hours,1);
  assert.equal(a.evaluated_sessions,1);assert.equal(a.published_sessions,1);assert.equal(a.no_show_sessions,1);
  assert.equal(a.future_sessions,1);assert.equal(result.rows.find(r=>r.employee_id==='4')?.future_sessions,0);
  assert.equal(a.future_hours,2);assert.equal(result.rows.find(r=>r.employee_id==='4')?.stale_published_sessions,1);
  assert.equal(b.sessions,0);assert.equal(b.no_show_sessions,1);
  assert.equal(c.booked_hours,.5);assert.equal(c.actual_hours,.25);
  assert.deepEqual(reviewDates([file]),['2026-12-14','2026-12-15','2026-12-16']);
  const reviewHoursByDate={'2026-12-15':result};
  const scoped=filterShiftsReportsBySupervisorNames({reviewHoursByDate},['2026-12-15'],new Set(['A']));
  assert.deepEqual(scoped.reports.reviewHoursByDate?.['2026-12-15'].rows.map(r=>r.employee_id),['1','2']);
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
test('includes Wakeel review riders absent from HQ without changing the HQ list',()=>{
  const csv=parseCsvToObjects(`shift id,employee id,employee name,shift status,planned start date,planned end date,planned start time,planned end time,actual start date,actual end date,actual start time,actual end time
11,1,Assigned _WAKEEL,EVALUATED,2026-12-25,2026-12-25,10:00,11:00,2026-12-25,2026-12-25,10:00,11:00
12,5,Former _WAKEEL,NO_SHOW,2026-12-25,2026-12-25,11:00,12:00,,,,
13,6,Other company,EVALUATED,2026-12-25,2026-12-25,12:00,13:00,2026-12-25,2026-12-25,12:00,13:00`);
  const hq=[{employee_id:'1',supervisors:'A',city:'Alexandria'}];
  const missing=collectReviewOnlyWakeelEmployees([{name:'rooster_Alexandria_2026-12-24_to_2026-12-26.csv'}],[csv],hq.map(r=>r.employee_id));
  assert.deepEqual(missing,[{employee_id:'5',supervisors:'',city:'Alexandria'}]);
  assert.equal(hq.length,1);
  const review=calculateReviewHours([csv],'2026-12-25',[...hq,...missing]);
  assert.equal(review.rows.length,2);
  const scoped=filterShiftsReportsBySupervisorNames({reviewHoursByDate:{'2026-12-25':review},assignedRowsByDate:{'2026-12-25':[{...hq[0]}]},unassignedRowsByDate:{'2026-12-25':[]},supervisorOptions:['A']},['2026-12-25'],new Set(['A']),'Alexandria');
  assert.equal(scoped.reports.reviewHoursByDate?.['2026-12-25'].rows.length,2);
  assert.equal(scoped.reports.supervisorSummaryByDate?.['2026-12-25'][0].totalBookedHours,1);
  assert.equal(review.rows.reduce((sum,r)=>sum+r.booked_hours+r.no_show_hours,0),2);
});
