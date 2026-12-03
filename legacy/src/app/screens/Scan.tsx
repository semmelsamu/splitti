// Screen 5: capture a receipt (wireframe scan.html). Live camera picture with
// a frame, or a photo from the gallery; then the upload and the recognition
// on the server, with progress. Without the server the photo is put aside on
// the device and sent later (outbox.ts).

import { useCallback, useEffect, useRef, useState } from 'react';
import { Button } from '../../components/Button';
import { ErrorNote } from '../../components/ErrorNote';
import { Hint } from '../../components/Hint';
import { NotifyButton } from '../../components/NotifyButton';
import { Screen } from '../../components/Screen';
import { ApiRequestError, errorMessage, uploadScan } from '../api';
import { probeServer, reachability, useReachability } from '../connection';
import { draftFromScan, storeDraft } from '../draft';
import { waitingPhotosText } from '../format';
import { useGroup } from '../group';
import { queuePhoto, useOutbox, waitingCount } from '../outbox';
import { navigate } from '../router';

/**
 * The live picture, or why there is none: the page is not served over HTTPS,
 * the camera is not allowed for it, or the browser finds no camera.
 */
type Camera = 'starting' | 'on' | 'insecure' | 'denied' | 'missing';

const NO_PICTURE: Record<Exclude<Camera, 'starting' | 'on'>, string> = {
    insecure: 'Ohne HTTPS zeigt der Browser das Kamerabild nicht in der Seite.',
    denied: 'Die Kamera ist für diese Seite nicht erlaubt.',
    missing: 'Der Browser findet keine Kamera.',
};
type Phase = { step: 'idle' } | { step: 'uploading'; share: number } | { step: 'recognising' };

export function Scan() {
    const group = useGroup();
    const video = useRef<HTMLVideoElement>(null);
    const stream = useRef<MediaStream | null>(null);
    const galleryInput = useRef<HTMLInputElement>(null);
    const cameraInput = useRef<HTMLInputElement>(null);
    const [camera, setCamera] = useState<Camera>('starting');
    const [phase, setPhase] = useState<Phase>({ step: 'idle' });
    const [error, setError] = useState('');
    /** The last photo was put aside instead of uploaded. */
    const [putAside, setPutAside] = useState(false);
    const offline = useReachability() === 'offline';
    const waiting = waitingCount(useOutbox(), group.token);

    // The live picture needs HTTPS and the user's permission. Without either the
    // shutter opens the camera app of the phone instead.
    useEffect(() => {
        let cancelled = false;
        const start = async () => {
            if (!navigator.mediaDevices?.getUserMedia) {
                // Browsers hide the camera interface from pages without HTTPS.
                setCamera(window.isSecureContext ? 'missing' : 'insecure');
                return;
            }
            try {
                const media = await navigator.mediaDevices.getUserMedia({
                    audio: false,
                    video: {
                        facingMode: { ideal: 'environment' },
                        width: { ideal: 2560 },
                        height: { ideal: 1440 },
                    },
                });
                if (cancelled) {
                    for (const track of media.getTracks()) track.stop();
                    return;
                }
                stream.current = media;
                if (video.current) {
                    video.current.srcObject = media;
                    await video.current.play().catch(() => undefined);
                }
                setCamera('on');
            } catch (failure) {
                if (cancelled) return;
                const refused =
                    failure instanceof DOMException &&
                    (failure.name === 'NotAllowedError' || failure.name === 'SecurityError');
                setCamera(refused ? 'denied' : 'missing');
            }
        };
        void start();
        return () => {
            cancelled = true;
            for (const track of stream.current?.getTracks() ?? []) track.stop();
            stream.current = null;
        };
    }, []);

    const send = useCallback(
        async (photo: Blob) => {
            /** Without the server: keep the photo on the device, it is sent later. */
            const putPhotoAside = async () => {
                try {
                    await queuePhoto(
                        { token: group.token, name: group.name, memberId: group.me.id },
                        photo,
                    );
                    setPutAside(true);
                } catch {
                    setError(
                        'Keine Verbindung zum Server, und dieses Gerät kann das Foto nicht vormerken. Heb den Zettel auf und scanne ihn im Heimnetz.',
                    );
                }
                setPhase({ step: 'idle' });
            };

            setError('');
            setPutAside(false);
            setPhase({ step: 'uploading', share: 0 });
            // Ask the server for a sign of life first: an upload into a network that
            // swallows requests would hang for a long time.
            if (reachability() === 'offline' || !(await probeServer())) {
                await putPhotoAside();
                return;
            }
            try {
                const scan = await uploadScan(group.token, photo, (share) => {
                    setPhase(share >= 1 ? { step: 'recognising' } : { step: 'uploading', share });
                });
                storeDraft(group.token, draftFromScan(scan, group.me.id));
                navigate(`/g/${group.token}/beleg/neu`, { replace: true });
            } catch (failure) {
                // The connection broke on the way: the photo is not lost.
                if (failure instanceof ApiRequestError && failure.status === 0) {
                    await putPhotoAside();
                    return;
                }
                setError(errorMessage(failure));
                setPhase({ step: 'idle' });
            }
        },
        [group.token, group.name, group.me.id],
    );

    const takePhoto = async () => {
        const element = video.current;
        const track = stream.current?.getVideoTracks()[0];
        if (camera !== 'on' || !element || !track) {
            cameraInput.current?.click();
            return;
        }
        // A still photo in full sensor resolution where the browser offers it …
        const Capture = (
            window as unknown as {
                ImageCapture?: new (track: MediaStreamTrack) => { takePhoto(): Promise<Blob> };
            }
        ).ImageCapture;
        if (Capture) {
            try {
                void send(await new Capture(track).takePhoto());
                return;
            } catch {
                // … otherwise the current frame of the live picture.
            }
        }
        const canvas = document.createElement('canvas');
        canvas.width = element.videoWidth;
        canvas.height = element.videoHeight;
        canvas.getContext('2d')?.drawImage(element, 0, 0);
        canvas.toBlob(
            (blob) => {
                if (blob) void send(blob);
                else setError('Das Foto konnte nicht aufgenommen werden.');
            },
            'image/jpeg',
            0.92,
        );
    };

    const onFile = (input: HTMLInputElement | null) => {
        const file = input?.files?.[0];
        if (input) input.value = '';
        if (file) void send(file);
    };

    const busy = phase.step !== 'idle';
    /** No live picture: the shutter hands over to the camera app of the phone. */
    const off = camera !== 'starting' && camera !== 'on';

    return (
        <Screen
            title="Zettel scannen"
            back={`/g/${group.token}`}
            footer={
                <div className="flex items-center gap-3">
                    <Button
                        variant="secondary"
                        tall
                        className="flex-1"
                        disabled={busy}
                        onClick={() => galleryInput.current?.click()}
                    >
                        Aus Galerie
                    </Button>
                    <button
                        type="button"
                        aria-label="Foto aufnehmen"
                        disabled={busy}
                        onClick={() => void takePhoto()}
                        className="flex h-[68px] w-[68px] shrink-0 cursor-pointer items-center justify-center rounded-full border-4 border-accent bg-white p-0 disabled:opacity-50"
                    >
                        <span className="h-12 w-12 rounded-full bg-accent" />
                    </button>
                    <div className="flex-1 text-xs text-muted">
                        {offline
                            ? 'Ohne Verbindung wird das Foto vorgemerkt und später hochgeladen.'
                            : 'Danach läuft die Erkennung einige Sekunden auf dem Server.'}
                    </div>
                </div>
            }
        >
            <div className="flex h-full flex-col gap-3 p-4">
                <div className="relative flex min-h-[280px] flex-1 items-center justify-center overflow-hidden rounded-lg bg-[#e5e5e5]">
                    <video
                        ref={video}
                        muted
                        playsInline
                        className={`absolute inset-0 h-full w-full object-cover ${camera === 'on' ? '' : 'hidden'}`}
                    />
                    {/* The frame shows how to hold the receipt: upright, top to bottom. */}
                    <div
                        className={`relative box-border flex h-[86%] max-h-[460px] w-[190px] flex-col items-center justify-between rounded-md border-2 border-dashed px-2 py-4 text-center text-[13px] ${
                            camera === 'on'
                                ? 'border-white text-white [text-shadow:0_0_4px_#000]'
                                : 'border-[#3d3d3d] text-[#3d3d3d]'
                        }`}
                    >
                        <span className="font-semibold">oben</span>
                        <span>
                            {camera === 'on' && 'Zettel in den Rahmen'}
                            {camera === 'starting' && 'Kamera startet …'}
                            {off && (
                                <>
                                    Kein Kamerabild.
                                    <br />
                                    Der Auslöser öffnet die Kamera des Handys.
                                </>
                            )}
                        </span>
                        <span className="font-semibold">unten</span>
                    </div>

                    {busy && (
                        <div
                            role="status"
                            aria-live="polite"
                            className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-white/90 px-8 text-center"
                        >
                            <div className="font-semibold">
                                {phase.step === 'uploading'
                                    ? 'Foto wird hochgeladen …'
                                    : 'Positionen werden erkannt …'}
                            </div>
                            <div className="h-2 w-full max-w-[220px] overflow-hidden rounded-full bg-line">
                                {phase.step === 'uploading' ? (
                                    <div
                                        className="h-full rounded-full bg-accent transition-[width]"
                                        style={{ width: `${Math.round(phase.share * 100)}%` }}
                                    />
                                ) : (
                                    <div className="h-full w-1/3 animate-[splitti-progress_1.2s_ease-in-out_infinite] rounded-full bg-accent" />
                                )}
                            </div>
                            <div className="text-[13px] text-muted">
                                {phase.step === 'uploading'
                                    ? 'Schritt 1 von 2'
                                    : 'Schritt 2 von 2 · das dauert einige Sekunden'}
                            </div>
                        </div>
                    )}
                </div>
                <ErrorNote>{error}</ErrorNote>
                {putAside && (
                    <div
                        role="status"
                        data-testid="put-aside"
                        className="flex flex-col gap-1 rounded-lg bg-panel px-3 py-2 text-sm"
                    >
                        <span>
                            <strong>Foto vorgemerkt.</strong> Splitti lädt es hoch, sobald es den
                            Server erreicht. {waiting > 0 && `${waitingPhotosText(waiting)}.`} Du
                            kannst gleich den nächsten Zettel aufnehmen.
                        </span>
                        <NotifyButton />
                    </div>
                )}
                <p className="m-0 text-center text-sm text-ink">
                    Zettel aufrecht und vollständig fotografieren, von der ersten Position bis zur
                    Summe.
                </p>
                {off && (
                    // A page cannot make the browser open the camera app; it can only ask
                    // for it. Browsers without the camera permission of the phone open
                    // their photo picker instead, without saying why.
                    <Hint>
                        {NO_PICTURE[camera]} Öffnet der Auslöser die Galerie statt der Kamera, fehlt
                        dem Browser die Kamera-Berechtigung: in den Einstellungen des Handys unter
                        Apps beim Browser die Kamera erlauben.
                    </Hint>
                )}
            </div>
            <input
                ref={galleryInput}
                type="file"
                accept="image/jpeg,image/png,image/*"
                className="hidden"
                aria-label="Foto aus der Galerie"
                onChange={(event) => onFile(event.currentTarget)}
            />
            <input
                ref={cameraInput}
                type="file"
                accept="image/*"
                capture="environment"
                className="hidden"
                aria-label="Foto mit der Kamera aufnehmen"
                onChange={(event) => onFile(event.currentTarget)}
            />
        </Screen>
    );
}
