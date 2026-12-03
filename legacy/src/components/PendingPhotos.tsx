import { useState } from 'react';
import { useReachability } from '../app/connection';
import { formatShortDateTime } from '../app/format';
import { discardPhoto, type OutboxEntry, retryPhoto, useOutbox } from '../app/outbox';
import { Button } from './Button';
import { Card } from './Card';
import { Dialog } from './Dialog';
import { Hint } from './Hint';
import { NotifyButton } from './NotifyButton';
import { PhotoThumb } from './PhotoThumb';
import { SectionTitle } from './SectionTitle';

/**
 * The photos of a group that wait on this device for the server: what is still
 * to be uploaded, what is on its way, and what the server would not take.
 * Shows nothing while nothing waits.
 */
export function PendingPhotos({ token }: { token: string }) {
    const outbox = useOutbox();
    const offline = useReachability() === 'offline';
    const [discarding, setDiscarding] = useState<OutboxEntry | null>(null);
    const entries = outbox.entries.filter((entry) => entry.token === token);
    if (entries.length === 0) return null;

    const status = (entry: OutboxEntry): string => {
        if (entry.rejected) return entry.rejected;
        if (outbox.sending === entry.id) return 'wird hochgeladen und erkannt …';
        return offline ? 'wartet auf die Verbindung zum Server' : 'wartet auf den Upload';
    };

    return (
        <section className="flex flex-col gap-2" aria-label="Vorgemerkte Fotos">
            <SectionTitle>Vorgemerkte Fotos</SectionTitle>
            <Card>
                {entries.map((entry) => (
                    <div key={entry.id} className="flex items-center gap-3 px-3.5 py-2">
                        <PhotoThumb photo={entry.photo} />
                        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                            <span className="truncate font-medium">
                                Foto vom {formatShortDateTime(entry.takenAt)}
                            </span>
                            <span
                                className={`text-[13px] ${
                                    entry.rejected ? 'font-semibold text-warn' : 'text-muted'
                                }`}
                            >
                                {status(entry)}
                            </span>
                        </span>
                        {entry.rejected && (
                            <Button
                                variant="text"
                                aria-label={`Foto vom ${formatShortDateTime(entry.takenAt)} erneut hochladen`}
                                onClick={() => void retryPhoto(entry.id)}
                            >
                                Erneut
                            </Button>
                        )}
                        <Button
                            variant="text"
                            // A photo on its way would become a receipt anyway.
                            disabled={outbox.sending === entry.id}
                            aria-label={`Foto vom ${formatShortDateTime(entry.takenAt)} verwerfen`}
                            onClick={() => setDiscarding(entry)}
                        >
                            Verwerfen
                        </Button>
                    </div>
                ))}
            </Card>
            <Hint>
                Diese Fotos liegen nur auf diesem Gerät. Splitti lädt sie hoch, sobald es den Server
                erreicht; daraus werden Belege, deren Positionen noch offen sind.
            </Hint>
            <NotifyButton />

            {discarding && (
                <Dialog title="Foto verwerfen?" onClose={() => setDiscarding(null)}>
                    <p className="m-0 text-sm text-muted">
                        Das Foto vom {formatShortDateTime(discarding.takenAt)} ist noch nicht auf
                        dem Server. Verwirfst du es, ist es weg.
                    </p>
                    <Button
                        onClick={() => {
                            void discardPhoto(discarding.id);
                            setDiscarding(null);
                        }}
                    >
                        Verwerfen
                    </Button>
                    <Button variant="secondary" onClick={() => setDiscarding(null)}>
                        Behalten
                    </Button>
                </Dialog>
            )}
        </section>
    );
}
