// Screen 5: capture a receipt (wireframe scan.html). Live camera picture with
// a frame, or a photo from the gallery; then the upload and the recognition
// on the server, with progress. Without the server the screen leads to "Foto
// vormerken" and takes the photo along.

import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { Button } from '../../components/Button';
import { ErrorNote } from '../../components/ErrorNote';
import { Hint } from '../../components/Hint';
import { Screen } from '../../components/Screen';
import { errorMessage, isUnreachable, uploadScan } from '../api';
import { probeServer, useReachability } from '../connection';
import { draftFromScan, storeDraft } from '../draft';
import { useGroup } from '../group';
import { handOverPhoto } from '../handover';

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
    const navigate = useNavigate();
    const group = useGroup();
    const video = useRef<HTMLVideoElement>(null);
    const stream = useRef<MediaStream | null>(null);
    const galleryInput = useRef<HTMLInputElement>(null);
    const cameraInput = useRef<HTMLInputElement>(null);
    const [camera, setCamera] = useState<Camera>('starting');
    const [phase, setPhase] = useState<Phase>({ step: 'idle' });
    const [error, setError] = useState('');
    const offline = useReachability() === 'offline';
    const queuePath = `/unterwegs/foto?g=${encodeURIComponent(group.token)}`;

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
            setError('');
            setPhase({ step: 'uploading', share: 0 });
            // Ask the server for a sign of life first: an upload into a network that
            // swallows requests would hang for a long time.
            if (!(await probeServer())) {
                // Without the server the photo is queued instead; it goes along.
                handOverPhoto(group.token, photo);
                navigate(queuePath);
                return;
            }
            try {
                const scan = await uploadScan(group.token, photo, (share) => {
                    setPhase(share >= 1 ? { step: 'recognising' } : { step: 'uploading', share });
                });
                storeDraft(group.token, draftFromScan(scan, group.me.id));
                navigate(`/g/${group.token}/beleg/neu`, { replace: true });
            } catch (failure) {
                if (isUnreachable(failure)) {
                    // The server went away during the upload: same way out.
                    handOverPhoto(group.token, photo);
                    navigate(queuePath);
                    return;
                }
                setError(errorMessage(failure));
                setPhase({ step: 'idle' });
            }
        },
        [group.token, group.me.id, navigate, queuePath],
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
                        Danach läuft die Erkennung einige Sekunden auf dem Server.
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
                {offline && !busy && (
                    <div className="flex flex-col gap-2 rounded-lg border border-line bg-panel p-3">
                        <p className="m-0 text-sm">
                            Ohne Verbindung wird nichts erkannt. Du kannst das Foto vormerken; im
                            Heimnetz wird es dann erkannt.
                        </p>
                        <Button variant="secondary" onClick={() => navigate(queuePath)}>
                            Foto vormerken
                        </Button>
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
