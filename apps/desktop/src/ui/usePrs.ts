import type { PrDeskState, RelayApi } from '@relay/shared';
import { usePushed } from './usePushed';

const read = () => window.relay.prs();
const subscribe: RelayApi['onPrsChanged'] = (listener) => window.relay.onPrsChanged(listener);

/** The PRs that need you, from the main process: null until the first answer arrives. */
export const usePrs = (): PrDeskState | null => usePushed(read, subscribe);
