import type { MeetingsState, RelayApi } from '@relay/shared';
import { usePushed } from './usePushed';

const read = () => window.relay.meetings();
const subscribe: RelayApi['onMeetingsChanged'] = (listener) => window.relay.onMeetingsChanged(listener);

/** The calendar's state from the main process: null until the first answer arrives. */
export const useMeetings = (): MeetingsState | null => usePushed(read, subscribe);
