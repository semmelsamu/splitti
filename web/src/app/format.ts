// Text for people: amounts, dates, and how balances are worded.

// Money is always an integer number of cents; here cents turn into text and typed
// text into cents. Nothing in the app calculates with amounts beyond that.

/** 1163 → "11,63"; -50 → "-0,50". */
export function formatCents(cents: number): string {
    if (!Number.isInteger(cents)) throw new Error(`Not an integer cent amount: ${cents}`);
    const sign = cents < 0 ? '-' : '';
    const abs = Math.abs(cents);
    const euros = Math.floor(abs / 100);
    const rest = abs % 100;
    return `${sign}${euros},${String(rest).padStart(2, '0')}`;
}

/** 1163 → "11,63 €". */
export function formatEuro(cents: number): string {
    return `${formatCents(cents)} €`;
}

/**
 * Reads an amount typed by a person: "40", "40,5", "40,50", "40.50", "-0,25", "1.234,56", "12 €".
 * Returns integer cents, or null if the text is not an amount.
 */
export function parseAmount(input: string): number | null {
    let text = input.trim().replace(/€/g, '').replace(/\s+/g, '');
    if (text === '') return null;

    let negative = false;
    if (text.startsWith('-') || text.startsWith('−')) {
        negative = true;
        text = text.slice(1);
    } else if (text.startsWith('+')) {
        text = text.slice(1);
    }

    // With both separators present, the last one is the decimal separator ("1.234,56").
    const lastComma = text.lastIndexOf(',');
    const lastDot = text.lastIndexOf('.');
    if (lastComma !== -1 && lastDot !== -1) {
        const thousands = lastComma > lastDot ? '.' : ',';
        text = text.split(thousands).join('');
    }
    text = text.replace(',', '.');

    const match = /^(\d{1,7})(?:\.(\d{1,2}))?$/.exec(text);
    if (!match) return null;
    const euros = Number(match[1]);
    const decimals = (match[2] ?? '').padEnd(2, '0');
    const cents = euros * 100 + Number(decimals);
    return negative ? -cents : cents;
}

/** "2026-11-10" → "10.11.2026" */
export function formatDate(iso: string): string {
    const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
    return match ? `${match[3]}.${match[2]}.${match[1]}` : iso;
}

/** "2026-11-10" → "10.11." */
export function formatShortDate(iso: string): string {
    const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
    return match ? `${match[3]}.${match[2]}.` : iso;
}

/** ISO timestamp → "12.11.2026, 20:15" in the device's time zone. */
export function formatDateTime(iso: string): string {
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return iso;
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${pad(date.getDate())}.${pad(date.getMonth() + 1)}.${date.getFullYear()}, ${pad(
        date.getHours(),
    )}:${pad(date.getMinutes())}`;
}

/** ISO timestamp → "12.11., 20:15" in the device's time zone, for narrow lists. */
export function formatShortDateTime(iso: string): string {
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return iso;
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${pad(date.getDate())}.${pad(date.getMonth() + 1)}., ${pad(date.getHours())}:${pad(
        date.getMinutes(),
    )}`;
}

/** Today as YYYY-MM-DD in the device's time zone. */
export function todayIso(): string {
    const now = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/**
 * "bekommt 12,40 €", "schuldet 8,15 €" or "ausgeglichen", for a list of members.
 * The line of the device's own member starts with "Du", so it says "bekommst"
 * and "schuldest".
 */
export function balanceText(cents: number, own = false): string {
    if (cents > 0) return `${own ? 'bekommst' : 'bekommt'} ${formatEuro(cents)}`;
    if (cents < 0) return `${own ? 'schuldest' : 'schuldet'} ${formatEuro(-cents)}`;
    return 'ausgeglichen';
}

/** "du bekommst 12,40 €", "du schuldest 8,15 €" or "ausgeglichen" (for the start screen). */
export function ownBalanceText(cents: number): string {
    if (cents > 0) return `du bekommst ${formatEuro(cents)}`;
    if (cents < 0) return `du schuldest ${formatEuro(-cents)}`;
    return 'ausgeglichen';
}

/** "1 Mitglied", "4 Mitglieder" */
export function memberCountText(count: number): string {
    return count === 1 ? '1 Mitglied' : `${count} Mitglieder`;
}

/**
 * What is still to do on a receipt with open positions: "Nichts erkannt",
 * "6 Positionen, noch nichts zugeordnet" or "2 von 6 Positionen offen".
 */
export function openPositionsText(itemCount: number, openCount: number): string {
    if (itemCount === 0) return 'Nichts erkannt, Positionen von Hand eintragen';
    if (openCount === itemCount) {
        return itemCount === 1
            ? '1 Position, noch nicht zugeordnet'
            : `${itemCount} Positionen, noch nichts zugeordnet`;
    }
    return `${openCount} von ${itemCount} Positionen offen`;
}

/** Whether a receipt still waits for someone to split it. */
export function needsSplitting(receipt: { itemCount: number; openCount: number }): boolean {
    return receipt.itemCount === 0 || receipt.openCount > 0;
}

/**
 * "4 Personen · je 10,00 €", or "je etwa" when it does not divide evenly; only
 * the number of people without an amount. Only a hint: the amount per person
 * rounded down. The server does the split.
 */
export function perPersonText(cents: number | null, people: number): string {
    if (people <= 0) return 'Wähle aus, wer sich den Betrag teilt.';
    const count = people === 1 ? '1 Person' : `${people} Personen`;
    if (cents === null || cents <= 0) return count;
    const even = cents % people === 0;
    return `${count} · je ${even ? '' : 'etwa '}${formatEuro(Math.floor(cents / people))}`;
}
