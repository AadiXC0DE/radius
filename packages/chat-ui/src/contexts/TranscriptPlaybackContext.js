import { createContext } from 'react';
// Optional presentation clock for passive replay. Live conversations continue
// to own their normal timers and disclosure animations when no provider exists.
export const TranscriptPlaybackContext = createContext(null);
