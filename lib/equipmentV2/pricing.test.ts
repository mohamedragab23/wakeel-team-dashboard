import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  priceBreakdown,
  splitInstallments,
  installmentLadder,
  formatPiastersAsEgp,
  FULL_LIABILITY_PIASTERS,
  LIABILITY_AFTER_SECURITY_PAID_PIASTERS,
} from '@/lib/equipmentV2/pricing';

describe('equipment V2 pricing', () => {
  it('900 EGP = bag 530 + two mandatory t-shirts 270 + security inquiry 100', () => {
    const b = priceBreakdown({ bagType: 'motorcycle', securityPaidUpfront: false });
    assert.equal(b.bagPiasters, 53000);
    assert.equal(b.tshirtsCount, 2);
    assert.equal(b.tshirtsPiasters, 27000);
    assert.equal(b.securityInquiryPiasters, 10000);
    assert.equal(b.totalPiasters, 90000);
    assert.equal(b.totalPiasters, FULL_LIABILITY_PIASTERS);
  });

  it('800 EGP when the security inquiry was paid cash at recruitment', () => {
    const b = priceBreakdown({ bagType: 'bicycle', securityPaidUpfront: true });
    assert.equal(b.bagPiasters, 53000);
    assert.equal(b.securityInquiryPiasters, 0);
    assert.equal(b.totalPiasters, 80000);
    assert.equal(b.totalPiasters, LIABILITY_AFTER_SECURITY_PAID_PIASTERS);
  });

  it('bag price is the same for motorcycle and bicycle', () => {
    const moto = priceBreakdown({ bagType: 'motorcycle', securityPaidUpfront: false });
    const bike = priceBreakdown({ bagType: 'bicycle', securityPaidUpfront: false });
    assert.equal(moto.totalPiasters, bike.totalPiasters);
  });

  it('900 splits 300/300/300 and the parts sum exactly', () => {
    const parts = installmentLadder(90000);
    assert.deepEqual(parts, [30000, 30000, 30000]);
    assert.equal(parts.reduce((a, b) => a + b, 0), 90000);
  });

  it('800 splits 267/267/266 and the parts sum exactly', () => {
    const parts = installmentLadder(80000);
    assert.deepEqual(parts, [26700, 26700, 26600]);
    assert.equal(parts.reduce((a, b) => a + b, 0), 80000);
  });

  it('generic split has no float drift and every part is whole EGP', () => {
    for (const total of [0, 100, 200, 30000, 99900, 123400]) {
      const parts = splitInstallments(total, 3);
      assert.equal(parts.length, 3);
      assert.equal(parts.reduce((a, b) => a + b, 0), total);
      assert.ok(parts.every((p) => Number.isInteger(p) && p >= 0 && p % 100 === 0));
    }
  });

  it('free bag replacement at Talabat creates zero liability', () => {
    const b = priceBreakdown({
      bagType: 'motorcycle',
      securityPaidUpfront: false,
      isFreeTalabatReplacement: true,
    });
    assert.equal(b.totalPiasters, 0);
    assert.equal(b.isFreeTalabatReplacement, true);
  });

  it('rejects invalid bag type and invalid totals', () => {
    assert.throws(() => priceBreakdown({ bagType: 'scooter' as never, securityPaidUpfront: false }));
    assert.throws(() => installmentLadder(85000));
    assert.throws(() => splitInstallments(-5));
    assert.throws(() => splitInstallments(100.5));
    assert.throws(() => splitInstallments(150));
  });

  it('REGRESSION (audit F1): the old greedy 300-cap split is NOT used — 800 is exactly [26700, 26700, 26600]', () => {
    // lib/money.ts splitInstallmentsMilliemes filled greedily to a 300 EGP cap,
    // so 800 became [30000, 30000, 20000]. The V2 split must never do that.
    // Whole-EGP rounding (267/267/266) is Mohamed's decision (2026-11-29):
    // the Talabat sheet takes whole EGP only.
    assert.deepEqual(splitInstallments(80000, 3), [26700, 26700, 26600]);
    assert.deepEqual(splitInstallments(90000, 3), [30000, 30000, 30000]);
    assert.notDeepEqual(splitInstallments(80000, 3), [30000, 30000, 20000]);
  });

  it('an Admin-sheet snapshot is the price authority; constants are fallback defaults only', () => {
    const fromSheet = priceBreakdown(
      { bagType: 'motorcycle', securityPaidUpfront: false },
      {
        bagPiasters: 50000,
        tshirtPiasters: 10000,
        tshirtsCount: 2,
        securityInquiryPiasters: 5000,
        source: 'admin-sheet',
        capturedAtIso: '2026-11-29T09:00:00.000Z',
      },
    );
    assert.equal(fromSheet.totalPiasters, 75000);
    assert.equal(fromSheet.pricingSnapshot.source, 'admin-sheet');
    const fromDefaults = priceBreakdown({ bagType: 'motorcycle', securityPaidUpfront: false });
    assert.equal(fromDefaults.totalPiasters, 90000);
    assert.equal(fromDefaults.pricingSnapshot.source, 'defaults');
  });

  it('rejects invalid pricing snapshots', () => {
    const bad = {
      bagPiasters: -1,
      tshirtPiasters: 13500,
      tshirtsCount: 2,
      securityInquiryPiasters: 10000,
      source: 'admin-sheet' as const,
    };
    assert.throws(() => priceBreakdown({ bagType: 'motorcycle', securityPaidUpfront: false }, bad));
    assert.throws(() =>
      priceBreakdown(
        { bagType: 'motorcycle', securityPaidUpfront: false },
        { ...bad, bagPiasters: 53000, tshirtsCount: 0 },
      ),
    );
  });

  it('formats piasters as EGP', () => {
    assert.equal(formatPiastersAsEgp(90000), '900.00');
    assert.equal(formatPiastersAsEgp(26700), '267.00');
    assert.equal(formatPiastersAsEgp(26600), '266.00');
  });
});
