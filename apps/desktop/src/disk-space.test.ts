import { describe, expect, it } from 'vitest';
import type { DiskSpace } from '@relay/shared';
import { LOW_DISK_BYTES, diskNotice, nextDiskState, readDiskSpace, sameDiskView } from './disk-space';

const GB = 1024 ** 3;
const statfsOf = (freeBytes: number) => async () => ({ bavail: Math.round(freeBytes), bsize: 1 });
const space = (gb: number, low: boolean): DiskSpace => ({ freeBytes: gb * GB, low });

describe('readDiskSpace', () => {
  it('is low below 20 GB and not at exactly 20 GB', async () => {
    expect(await readDiskSpace('/x', statfsOf(19.9 * GB))).toMatchObject({ low: true });
    expect(await readDiskSpace('/x', statfsOf(LOW_DISK_BYTES))).toEqual({ freeBytes: LOW_DISK_BYTES, low: false });
  });

  it('multiplies the blocks available to the user by the block size', async () => {
    const statfs = async () => ({ bavail: 1000, bsize: 4096 });
    expect((await readDiskSpace('/x', statfs))?.freeBytes).toBe(4_096_000);
  });

  it('leaves the state unknown when the read fails', async () => {
    expect(await readDiskSpace('/x', () => Promise.reject(new Error('EACCES')))).toBeNull();
    expect(diskNotice(space(30, false), null)).toBeNull();
  });
});

describe('diskNotice', () => {
  const notice = {
    title: 'Queda poco disco',
    body: '12,3 GB libres. Pulsa la papelera para que un agente proponga qué borrar.',
  };

  it('notifies once, when the disk crosses down', () => {
    expect(diskNotice(space(30, false), space(12.3, true))).toEqual(notice);
    expect(diskNotice(space(12.3, true), space(12.3, true))).toBeNull();
  });

  it('notifies on the first read when it is already low', () => {
    expect(diskNotice(null, space(12.3, true))).toEqual(notice);
  });

  it('does not notify when space comes back', () => {
    expect(diskNotice(space(12.3, true), space(30, false))).toBeNull();
  });
});

describe('nextDiskState', () => {
  it('does not notify again after a failed read between two low readings', () => {
    const first = nextDiskState(null, space(12.3, true));
    expect(first.notice).not.toBeNull();
    const failed = nextDiskState(first.known, null);
    expect(failed).toEqual({ known: first.known, notice: null });
    expect(nextDiskState(failed.known, space(12.1, true)).notice).toBeNull();
  });

  it('notifies on a first read that is low', () => {
    expect(nextDiskState(null, space(12.3, true)).notice).not.toBeNull();
  });
});

describe('sameDiskView', () => {
  it('ignores byte changes that do not change what is shown', () => {
    expect(sameDiskView(space(12.31, true), space(12.34, true))).toBe(true);
    expect(sameDiskView(space(12.3, true), space(12.4, true))).toBe(false);
    expect(sameDiskView(space(30, false), space(30, true))).toBe(false);
  });

  it('tells unknown from known', () => {
    expect(sameDiskView(null, null)).toBe(true);
    expect(sameDiskView(null, space(30, false))).toBe(false);
    expect(sameDiskView(space(30, false), null)).toBe(false);
  });
});
