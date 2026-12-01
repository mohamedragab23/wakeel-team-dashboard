import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildDeliveryPhotoFileName,
  uploadDeliveryPhoto,
  type DriveUploadClient,
} from '@/lib/equipmentV2/drivePhotos';
import { DELIVERY_PHOTOS_FOLDER_ID_DEFAULT } from '@/lib/equipmentV2/config';

function fakeClient(outcome: { id?: string; error?: { message: string; code?: number } }): {
  client: DriveUploadClient;
  calls: Array<{ name: string; parents?: string[]; mimeType?: string }>;
} {
  const calls: Array<{ name: string; parents?: string[]; mimeType?: string }> = [];
  const client: DriveUploadClient = {
    files: {
      create: async (params) => {
        calls.push({
          name: params.requestBody.name,
          parents: params.requestBody.parents,
          mimeType: params.requestBody.mimeType,
        });
        if (outcome.error) {
          const e = new Error(outcome.error.message) as Error & { code?: number };
          e.code = outcome.error.code;
          throw e;
        }
        return { data: { id: outcome.id ?? 'fake-file-id', webViewLink: 'https://drive.google.com/fake' } };
      },
    },
  };
  return { client, calls };
}

describe('equipment V2 Drive photos', () => {
  it('uploads into the CONFIRMED folder by default (no new folder)', async () => {
    const { client, calls } = fakeClient({ id: 'file-123' });
    const result = await uploadDeliveryPhoto(
      {
        buffer: Buffer.from([1, 2, 3]),
        mimeType: 'image/jpeg',
        originalName: 'photo.jpg',
        riderCode: '652049',
        deliveryId: 'del-1',
      },
      client,
    );
    assert.equal(result.fileId, 'file-123');
    assert.equal(result.folderId, DELIVERY_PHOTOS_FOLDER_ID_DEFAULT);
    assert.equal(result.folderId, '17CxCIPGITKU7RnBB7ciFcYcmVOzUkzvL');
    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0].parents, ['17CxCIPGITKU7RnBB7ciFcYcmVOzUkzvL']);
    assert.equal(calls[0].name, 'EQ-652049-del-1.jpg');
  });

  it('builds safe file names from rider code + delivery id', () => {
    assert.equal(buildDeliveryPhotoFileName('652049', 'del-1', 'IMG_001.HEIC'), 'EQ-652049-del-1.heic');
    assert.equal(buildDeliveryPhotoFileName('652049', 'del-1', 'weird name!!.png'), 'EQ-652049-del-1.png');
    assert.equal(buildDeliveryPhotoFileName('652049', 'del-1'), 'EQ-652049-del-1.jpg');
  });

  it('rejects empty buffers and non-image mime types without touching Drive', async () => {
    const { client, calls } = fakeClient({});
    await assert.rejects(
      () =>
        uploadDeliveryPhoto(
          { buffer: Buffer.alloc(0), mimeType: 'image/jpeg', riderCode: '652049', deliveryId: 'del-1' },
          client,
        ),
      /صورة إثبات التسليم مطلوبة/,
    );
    await assert.rejects(
      () =>
        uploadDeliveryPhoto(
          { buffer: Buffer.from([1]), mimeType: 'application/pdf', riderCode: '652049', deliveryId: 'del-1' },
          client,
        ),
      /JPG أو PNG أو WebP/,
    );
    assert.equal(calls.length, 0);
  });

  it('a Drive 403 becomes a clear message about sharing the folder with the service account', async () => {
    const { client } = fakeClient({ error: { message: 'Request failed with status code 403', code: 403 } });
    await assert.rejects(
      () =>
        uploadDeliveryPhoto(
          { buffer: Buffer.from([1, 2]), mimeType: 'image/jpeg', riderCode: '652049', deliveryId: 'del-1' },
          client,
        ),
      /403.*service account|حساب الخدمة/,
    );
  });
});
