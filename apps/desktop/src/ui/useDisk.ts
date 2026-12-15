import type { DiskSpace, RelayApi } from '@relay/shared';
import { usePushed } from './usePushed';

const read = () => window.relay.getDiskSpace();
const subscribe: RelayApi['onDiskSpace'] = (listener) => window.relay.onDiskSpace(listener);

/** The free space on the home disk, from the main process: null until it is measured, or when it cannot be read. */
export const useDisk = (): DiskSpace | null => usePushed(read, subscribe);
