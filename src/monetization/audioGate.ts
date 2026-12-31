/** Audio stays suspended while any reason (ad on screen, app hidden) holds. */
export type SuspendReason = 'ad' | 'background';

export function createAudioGate(setSuspended: (suspended: boolean) => void) {
  const reasons = new Set<SuspendReason>();
  return (reason: SuspendReason, on: boolean): void => {
    if (on) reasons.add(reason);
    else reasons.delete(reason);
    try {
      setSuspended(reasons.size > 0);
    } catch (error) {
      console.warn('[ads] audio suspend failed', error);
    }
  };
}
