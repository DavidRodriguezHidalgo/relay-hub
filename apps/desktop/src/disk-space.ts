import { statfs as nodeStatfs } from 'node:fs/promises';
import { formatGb, type DiskSpace } from '@relay/shared';

/** Free space below this is low. */
export const LOW_DISK_BYTES = 20 * 1024 ** 3;

type StatFs = (path: string) => Promise<{ bavail: number | bigint; bsize: number | bigint }>;

/** What the volume holding `path` has free for the user; null when it cannot be read. */
export async function readDiskSpace(path: string, statfs: StatFs = nodeStatfs): Promise<DiskSpace | null> {
  try {
    const { bavail, bsize } = await statfs(path);
    const freeBytes = Number(bavail) * Number(bsize);
    return { freeBytes, low: freeBytes < LOW_DISK_BYTES };
  } catch {
    return null;
  }
}

/** The notification for a disk that has just become low; null while it stays as it was. */
export function diskNotice(prev: DiskSpace | null, next: DiskSpace | null): { title: string; body: string } | null {
  if (!next?.low || prev?.low) return null;
  return {
    title: 'Queda poco disco',
    body: `${formatGb(next.freeBytes)} libres. Pulsa la papelera para que un agente proponga qué borrar.`,
  };
}
