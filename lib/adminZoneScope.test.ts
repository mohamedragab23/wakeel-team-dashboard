import assert from 'node:assert/strict';
import { test } from 'node:test';
import { resolveSupervisorCodesInAdminDataScope } from './adminZoneScope';

test('a configured supervisor tree fails closed when its root cannot be resolved', () => {
  const scope = resolveSupervisorCodesInAdminDataScope(
    { role: 'admin', permissions: 'limited:live_riders', linkedSupervisorCode: 'WA-01' },
    []
  );
  assert.ok(scope instanceof Set);
  assert.equal(scope.size, 0);
});

test('an unresolved tree does not fall back to a wider zone scope', () => {
  const scope = resolveSupervisorCodesInAdminDataScope(
    {
      role: 'admin',
      permissions: 'limited:live_riders',
      linkedSupervisorCode: 'WA-01',
      dataZone: 'Alexandria',
    },
    []
  );
  assert.ok(scope instanceof Set);
  assert.equal(scope.size, 0);
});

test('a feature-limited admin without a data scope remains unrestricted', () => {
  assert.equal(
    resolveSupervisorCodesInAdminDataScope({ role: 'admin', permissions: 'limited:live_riders' }, []),
    null
  );
});
