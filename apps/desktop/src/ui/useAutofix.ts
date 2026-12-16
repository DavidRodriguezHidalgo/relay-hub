import type { AutofixEntry, RelayApi } from '@relay/shared';
import { usePushed } from './usePushed';

const read = () => window.relay.getAutofix();
const subscribe: RelayApi['onAutofixChanged'] = (listener) => window.relay.onAutofixChanged(listener);

/** The PRs with autofix on, from the main process: null until the first answer arrives. */
export const useAutofix = (): AutofixEntry[] | null => usePushed(read, subscribe);
