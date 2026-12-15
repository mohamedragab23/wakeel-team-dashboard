import test from 'node:test';
import assert from 'node:assert/strict';
import { buildDryRunSheet } from './dryRun';
import { buildSupervisorDeductionRecord, supervisorDeductionFromRow, supervisorDeductionToRow } from './supervisorDeductions';
import { mergeLegacyDeductions } from './legacyDeductionMerge';
import { DEDUCTION_IMPORT_HEADERS } from '../equipmentSheetConstants';
import { previewTalabatReport } from './talabatReportPreview';
import { snapshotSubmittedSheet } from './submittedSheetSnapshot';
import { allocationFromReports } from './allocationFromReports';
import type { PayoutCycle } from '../payoutCycles/types';
import { DEFAULT_PRICING_SNAPSHOT } from './pricing';

test('equipment is entered by the supervisor and never generated into an empty export', () => {
  const record = buildSupervisorDeductionRecord({riderCode:'123',supervisorCode:'WA-003',cycleId:'cycle',label:'معدات',amountEgp:200}, 'WA-003','one');
  assert.equal(supervisorDeductionFromRow(supervisorDeductionToRow(record))?.label,'معدات');
  const base = {cycleId:'cycle',cycles:[],liabilities:[],declarations:[]};
  assert.equal(buildDryRunSheet({...base,supervisorLines:[]}).sheet.rows.length,0);
  const lines = [{riderCode:'123',reason:'معدات',amountEgp:200},{riderCode:'123',reason:'سلفة',amountEgp:50}];
  assert.deepEqual(buildDryRunSheet({...base,supervisorLines:lines}).sheet.rows,[['123',250,'معدات 200 + سلفة 50','Wakeel']]);
  const duplicate=buildDryRunSheet({...base,supervisorLines:[...lines,lines[0]]}).sheet;
  assert.equal(duplicate.rows.length,0);
  assert.ok(duplicate.exceptions.length);
});

test('an open equipment liability does not generate a deduction without supervisor input', () => {
  const cycles=[1,2,3].map(n=>({cycleId:`c${n}`,cycleNumber:n,startDate:`2026-12-${String(n*7-6).padStart(2,'0')}`,endDate:`2026-12-${String(n*7).padStart(2,'0')}`}));
  const liability={liabilityId:'l1',deliveryId:'d1',riderCode:'123',riderName:'test',bagType:'motorcycle' as const,deliveryKind:'new' as const,originalDebtPiasters:90000,cashPaidPiasters:0,talabatDeductedPiasters:0,remainingPiasters:90000,status:'open' as const,approvedByUserId:'admin',priceSnapshot:DEFAULT_PRICING_SNAPSHOT,createdAtIso:'2026-12-01T00:00:00Z',updatedAtIso:'2026-12-01T00:00:00Z',activationDateIso:'2026-12-01'};
  const result=buildDryRunSheet({cycleId:'c1',cycles,liabilities:[liability],supervisorLines:[],declarations:[]});
  assert.ok(result.equipmentReport.lines.length>0);
  assert.deepEqual(result.sheet.rows,[]);
});

test('legacy amounts are milliemes, historical auto rows and ambiguous overlaps are excluded', () => {
  const cycle = {cycleId:'c1',year:2026,month:12,cycleNumber:2} as PayoutCycle;
  function row(fields:Record<string,string|number>) {return DEDUCTION_IMPORT_HEADERS.map(h=>fields[h] ?? '');}
  const data=[Array.from(DEDUCTION_IMPORT_HEADERS),
    row({'كود_المندوب':'123','السبب':'سلفة',currentCycleId:'c1',source:'supervisor',status:'open',deductionId:'x',remainingAmount:125000}),
    row({'كود_المندوب':'124','السبب':'معدات',currentCycleId:'c1',source:'auto_equipment',status:'open',deductionId:'y',remainingAmount:999000}),
    row({'كود_المندوب':'125','السبب':'سلفة',currentCycleId:'c1',source:'supervisor',status:'open',deductionId:'z',remainingAmount:50000}),
  ];
  const result=mergeLegacyDeductions(data,cycle,[{riderCode:'125',reason:'سلفة',amountEgp:50}]);
  assert.deepEqual(result.lines,[{riderCode:'123',reason:'سلفة',amountEgp:125}]);
  assert.ok(result.exceptions.some(e=>e.riderCode==='125'));
});

test('mixed wallet deduction requires exact human allocation in piasters', () => {
  const bytes=Buffer.from('test');
  const submitted=snapshotSubmittedSheet(bytes,'c1',[{ID:'123',Deduction:500,Reason:'معدات 300 + سلفة 200',Contract:'Wakeel'}]);
  const actual=previewTalabatReport(bytes,'c1',[{'Rider ID':'123','Applaied Deduction on Wallet':-350.16}]);
  const input={submitted,actual,liability:{liabilityId:'l1',riderCode:'123',remainingPiasters:30000},riderLiabilities:[{liabilityId:'l1',riderCode:'123'}],componentAllocationsEgp:[250.16,100],actorCode:'admin',requiredApprover:'admin',confirmed:true,confirmedCompleteComponents:true,actualDate:'2026-12-12',approvedAt:'2026-12-12T12:00:00Z'};
  assert.equal(allocationFromReports(input).approval.actualPiasters,25016);
  assert.throws(()=>allocationFromReports({...input,componentAllocationsEgp:[250.15,100]}));
});
