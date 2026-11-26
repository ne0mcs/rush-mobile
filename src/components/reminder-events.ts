const listeners = new Set<(owner: string) => void>();
export function remindersChanged(owner: string) {
  for (const listener of listeners) listener(owner);
}
export function subscribeReminders(listener: (owner: string) => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
