// A photo on its way from "Scan receipt" to "Queue photo". The scan screen
// holds the photo when it finds the server out of reach. The photo must not get lost.

let waiting: { token: string; photo: Blob } | null = null;

export function handOverPhoto(token: string, photo: Blob): void {
    waiting = { token, photo };
}

/** The photo handed over for this group, if any. It stays until it is dropped. */
export function handedOverPhoto(token: string): Blob | null {
    return waiting?.token === token ? waiting.photo : null;
}

export function dropHandedOverPhoto(): void {
    waiting = null;
}
