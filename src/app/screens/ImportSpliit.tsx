// Takes over a group from Spliit, reached from the start screen. Not one of
// the nine screens of the plan: the plan postponed "Übernahme der Daten aus
// der bisherigen App" until after the first version.
//
// Two steps: choose the export file of Spliit, then look at what would be
// created, say who you are, and import. The result is a new group.

import { CheckIcon } from 'lucide-react';
import { useRef, useState } from 'react';
import { Button } from '../../components/Button';
import { ErrorNote } from '../../components/ErrorNote';
import { Hint } from '../../components/Hint';
import { MemberDot } from '../../components/MemberDot';
import { Screen } from '../../components/Screen';
import { SectionTitle } from '../../components/SectionTitle';
import type { SpliitPreviewDto } from '../../shared/api-types';
import { api, errorMessage } from '../api';
import { rememberGroup, setIdentity } from '../device';
import { balanceText, formatDate } from '../format';
import { navigate } from '../router';

/** Far more than any group exports; keeps a wrong file from being read into memory. */
const MAX_FILE_BYTES = 20 * 1024 * 1024;

interface Chosen {
    fileName: string;
    /** The parsed export, sent again when importing. */
    data: unknown;
    preview: SpliitPreviewDto;
}

/** "214 Belege · 12 Zahlungen · 03.01.2024 bis 10.11.2026" */
function contentsText(preview: SpliitPreviewDto): string {
    const parts = [
        preview.receiptCount === 1 ? '1 Beleg' : `${preview.receiptCount} Belege`,
        preview.paymentCount === 1 ? '1 Zahlung' : `${preview.paymentCount} Zahlungen`,
    ];
    if (preview.firstDate && preview.lastDate) {
        parts.push(
            preview.firstDate === preview.lastDate
                ? formatDate(preview.firstDate)
                : `${formatDate(preview.firstDate)} bis ${formatDate(preview.lastDate)}`,
        );
    }
    return parts.join(' · ');
}

export function ImportSpliit() {
    const fileInput = useRef<HTMLInputElement>(null);
    const [chosen, setChosen] = useState<Chosen | null>(null);
    /** Id of the participant in Spliit that this device is. */
    const [me, setMe] = useState<string | null>(null);
    const [error, setError] = useState('');
    const [busy, setBusy] = useState(false);

    const onFile = async (input: HTMLInputElement) => {
        const file = input.files?.[0];
        // Choosing the same file again must trigger a change again.
        input.value = '';
        if (!file) return;
        setError('');
        if (file.size > MAX_FILE_BYTES) {
            setError('Die Datei ist zu groß für eine Exportdatei von Spliit.');
            return;
        }
        setBusy(true);
        try {
            let data: unknown;
            try {
                data = JSON.parse(await file.text());
            } catch {
                setError(
                    'Die Datei ist kein JSON. Spliit bietet zwei Exporte an; gebraucht wird „Als JSON exportieren“.',
                );
                return;
            }
            const preview = await api.previewSpliitImport(data);
            setChosen({ fileName: file.name, data, preview });
            // In a group of one there is nobody else to be.
            setMe(preview.members.length === 1 ? (preview.members[0]?.id ?? null) : null);
        } catch (failure) {
            setError(errorMessage(failure));
        } finally {
            setBusy(false);
        }
    };

    const runImport = async () => {
        if (!chosen || !me) return;
        setBusy(true);
        setError('');
        try {
            const { token, memberId } = await api.importSpliit(chosen.data, me);
            rememberGroup(token, chosen.preview.groupName);
            setIdentity(token, memberId);
            navigate(`/g/${token}`, { replace: true });
        } catch (failure) {
            setError(errorMessage(failure));
            setBusy(false);
        }
    };

    const chooseFile = () => fileInput.current?.click();

    return (
        <Screen
            title="Aus Spliit importieren"
            back="/"
            footer={
                chosen ? (
                    <>
                        <Hint>
                            Es entsteht eine neue Gruppe in Splitti. In Spliit ändert sich nichts.
                        </Hint>
                        <Button disabled={busy || !me} onClick={() => void runImport()}>
                            Importieren
                        </Button>
                    </>
                ) : (
                    <Button tall disabled={busy} onClick={chooseFile}>
                        Exportdatei auswählen
                    </Button>
                )
            }
        >
            <div className="flex flex-col gap-5 p-4">
                {!chosen && (
                    <>
                        <p className="m-0 text-sm text-ink">
                            Übernimmt eine Gruppe aus Spliit in eine neue Gruppe in Splitti: die
                            Mitglieder, alle Ausgaben mit ihrer Aufteilung und die Rückzahlungen.
                            Kategorien, Notizen und angehängte Bilder bleiben in Spliit.
                        </p>
                        <section className="flex flex-col gap-2" aria-label="So geht es">
                            <SectionTitle>So geht es</SectionTitle>
                            <ol className="m-0 flex list-decimal flex-col gap-2 pl-5 text-sm text-ink">
                                <li>In Spliit die Gruppe öffnen und zu „Ausgaben“ gehen.</li>
                                <li>
                                    Oben auf den Knopf mit dem Pfeil nach unten („Exportieren“)
                                    tippen und „Als JSON exportieren“ wählen.
                                </li>
                                <li>Die heruntergeladene Datei hier auswählen.</li>
                            </ol>
                        </section>
                        {busy && (
                            <p className="m-0 text-sm text-muted" role="status">
                                Datei wird gelesen …
                            </p>
                        )}
                    </>
                )}

                {chosen && (
                    <>
                        <section className="flex flex-col gap-1" aria-label="Gruppe">
                            <h2 className="m-0 text-xl font-semibold [overflow-wrap:anywhere]">
                                {chosen.preview.groupName}
                            </h2>
                            <p className="m-0 text-sm text-muted" data-testid="import-contents">
                                {contentsText(chosen.preview)}
                            </p>
                            <div className="flex items-center gap-2">
                                <span className="min-w-0 flex-1 truncate text-[13px] text-muted">
                                    {chosen.fileName}
                                </span>
                                <Button variant="text" disabled={busy} onClick={chooseFile}>
                                    Andere Datei
                                </Button>
                            </div>
                        </section>

                        <section className="flex flex-col gap-2" aria-label="Wer bist du?">
                            <SectionTitle>Wer bist du?</SectionTitle>
                            <div className="flex flex-col gap-2">
                                {chosen.preview.members.map((member) => {
                                    const selected = member.id === me;
                                    return (
                                        <button
                                            key={member.id}
                                            type="button"
                                            aria-pressed={selected}
                                            onClick={() => setMe(member.id)}
                                            className={`flex min-h-14 cursor-pointer items-center gap-3 rounded-lg border bg-white px-3.5 py-2 text-left text-base text-ink ${
                                                selected
                                                    ? 'border-accent outline-2 -outline-offset-2 outline-accent'
                                                    : 'border-field'
                                            }`}
                                        >
                                            <MemberDot color={member.color} />
                                            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                                                <span className="truncate font-medium">
                                                    {member.name}
                                                </span>
                                                <span className="text-[13px] text-muted">
                                                    {balanceText(member.balanceCents)}
                                                </span>
                                            </span>
                                            {selected && (
                                                <CheckIcon
                                                    size={20}
                                                    strokeWidth={3}
                                                    className="shrink-0 text-accent"
                                                />
                                            )}
                                        </button>
                                    );
                                })}
                            </div>
                            <Hint>
                                Dieses Gerät wird dir zugeordnet. Unter jedem Namen steht der Saldo
                                nach dem Import: Vergleiche ihn mit Spliit.
                            </Hint>
                        </section>

                        {chosen.preview.notes.length > 0 && (
                            <section className="flex flex-col gap-2" aria-label="Hinweise">
                                <SectionTitle>Hinweise</SectionTitle>
                                <ul className="m-0 flex list-disc flex-col gap-1.5 pl-5 text-[13px] text-ink">
                                    {chosen.preview.notes.map((note) => (
                                        <li key={note}>{note}</li>
                                    ))}
                                </ul>
                            </section>
                        )}
                    </>
                )}

                <ErrorNote>{error}</ErrorNote>
            </div>
            <input
                ref={fileInput}
                type="file"
                accept="application/json,.json"
                className="hidden"
                aria-label="Exportdatei von Spliit"
                onChange={(event) => void onFile(event.currentTarget)}
            />
        </Screen>
    );
}
