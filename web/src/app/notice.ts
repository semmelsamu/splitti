// Short confirmations that outlive a change of screen ("Photo queued",
// "Entry “Bakery” saved"). The app shows them in one place
// (components/NoticeToast.tsx).

const listeners = new Set<(message: string) => void>();

export function showNotice(message: string): void {
    for (const listener of listeners) listener(message);
}

export function onNotice(listener: (message: string) => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
}
