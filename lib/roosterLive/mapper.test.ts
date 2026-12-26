import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { mapRawRoosterLiveRider } from './mapper';

const syncedAt = '2026-12-16T16:00:00.000Z';

describe('mapRawRoosterLiveRider current status', () => {
  it('keeps a currently working rider online when the shift has a completed break', () => {
    const rider = mapRawRoosterLiveRider({
      employee_id: 2218950,
      status: 'Working',
      performance: { time_spent: { number_of_breaks: 1, break_seconds: 6 } },
    }, syncedAt);

    assert.equal(rider?.riderId, '2218950');
    assert.equal(rider?.breaksCount, 1);
    assert.equal(rider?.breakTimeSeconds, 6);
    assert.equal(rider?.statusBucket, 'online');
  });

  it('marks an explicit current break as on break', () => {
    const rider = mapRawRoosterLiveRider({ employee_id: '42', status: 'On Break', breaks_count: 1 }, syncedAt);
    assert.equal(rider?.statusBucket, 'on_break');
  });

  it('keeps an explicitly busy rider in the busy bucket', () => {
    const rider = mapRawRoosterLiveRider({ employee_id: '45', status: 'Busy', breaks_count: 1 }, syncedAt);
    assert.equal(rider?.statusBucket, 'busy');
  });

  it('does not turn an offline rider into a break because of historical breaks', () => {
    const rider = mapRawRoosterLiveRider({ employee_id: '43', status: 'Offline', breaks_count: 2 }, syncedAt);
    assert.equal(rider?.statusBucket, 'offline');
  });

  it('keeps the live working state when the shift also records late time', () => {
    const rider = mapRawRoosterLiveRider({ employee_id: '44', status: 'Working', late_time: '00:03:00' }, syncedAt);
    assert.equal(rider?.statusBucket, 'online');
    assert.equal(rider?.lateTimeSeconds, 180);
  });
});
