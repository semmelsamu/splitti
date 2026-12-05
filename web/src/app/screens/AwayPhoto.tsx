// "Queue photo": the device keeps a photo of a receipt from the camera or the
// gallery. The device recognizes nothing. The server recognizes the photo when
// the app is open in the home network again.

import { CameraIcon, ImageIcon } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Navigate, useNavigate, useSearchParams } from 'react-router';

import { Button } from '../../components/Button';
import { ErrorNote } from '../../components/ErrorNote';
import { Hint } from '../../components/Hint';
import { Screen } from '../../components/Screen';
import { addQueued, newQueueId } from '../away-store';
import { requestSync } from '../away-sync';
import { knownGroup } from '../device';
import { dropHandedOverPhoto, handedOverPhoto } from '../handover';
import { showNotice } from '../notice';

export function AwayPhoto() {
    const navigate = useNavigate();
    const [params] = useSearchParams();
    const token = params.get('g') ?? '';
    const group = knownGroup(token);
    // "Scan receipt" hands over the photo it had when it found the server out of reach.
    const [photo, setPhoto] = useState<Blob | null>(() => handedOverPhoto(token));
    /** The photo came from "Scan receipt", which could not reach the server. */
    const [fromScan] = useState(() => handedOverPhoto(token) !== null);
    const [preview, setPreview] = useState<string | null>(null);
    const [error, setError] = useState('');
    const [busy, setBusy] = useState(false);
    const cameraInput = useRef<HTMLInputElement>(null);
    const galleryInput = useRef<HTMLInputElement>(null);

    // The photo is in this screen now.
    useEffect(() => dropHandedOverPhoto(), []);

    useEffect(() => {
        if (!photo) return;
        const address = URL.createObjectURL(photo);
        setPreview(address);
        return () => {
            URL.revokeObjectURL(address);
            setPreview(null);
        };
    }, [photo]);

    if (!group) return <Navigate to="/away" replace />;

    const onFile = (input: HTMLInputElement) => {
        const file = input.files?.[0];
        input.value = '';
        if (file) {
            setPhoto(file);
            setError('');
        }
    };

    const queue = async () => {
        if (!photo || busy) return;
        setBusy(true);
        setError('');
        try {
            await addQueued({
                id: newQueueId(),
                kind: 'photo',
                token,
                memberId: group.memberId,
                createdAt: new Date().toISOString(),
                status: 'waiting',
                // The server reads the kind of picture from the upload.
                photo: photo.type ? photo : new Blob([photo], { type: 'image/jpeg' }),
            });
            showNotice('Photo queued');
            requestSync();
            void navigate('/away', { replace: true });
        } catch {
            setError('The device could not save the photo. Is the storage full?');
            setBusy(false);
        }
    };

    return (
        <Screen
            title="Queue photo"
            back="/away"
            offlineBar={false}
            footer={
                <Button tall disabled={!photo || busy} onClick={() => void queue()}>
                    Queue
                </Button>
            }
        >
            <div className="flex flex-col gap-3 p-4">
                {fromScan && (
                    <p
                        role="status"
                        className="m-0 rounded-lg bg-warn-bg px-3 py-2 text-sm font-semibold text-warn"
                    >
                        No connection to the server. Your photo is still here. Queue it, and the
                        server recognizes it when you are on your home network.
                    </p>
                )}
                <p className="m-0 text-sm text-muted">
                    For the group <span className="font-semibold text-ink">{group.name}</span>
                </p>
                <div className="flex min-h-[280px] items-center justify-center overflow-hidden rounded-lg bg-[#e5e5e5]">
                    {preview ? (
                        <img
                            src={preview}
                            alt="The chosen receipt"
                            className="max-h-[420px] w-full object-contain"
                        />
                    ) : (
                        <span className="px-8 text-center text-[13px] text-[#3d3d3d]">
                            No photo chosen yet.
                        </span>
                    )}
                </div>
                <div className="flex gap-2.5">
                    <Button
                        variant="secondary"
                        className="flex flex-1 items-center justify-center gap-2"
                        disabled={busy}
                        onClick={() => cameraInput.current?.click()}
                    >
                        <CameraIcon size={18} aria-hidden="true" />
                        Camera
                    </Button>
                    <Button
                        variant="secondary"
                        className="flex flex-1 items-center justify-center gap-2"
                        disabled={busy}
                        onClick={() => galleryInput.current?.click()}
                    >
                        <ImageIcon size={18} aria-hidden="true" />
                        From gallery
                    </Button>
                </div>
                <ErrorNote>{error}</ErrorNote>
                <p className="m-0 text-center text-sm text-ink">
                    Photograph the receipt upright and in full, from the first item to the total.
                </p>
                <Hint>
                    The photo stays on this device. The server recognizes the receipt only when you
                    open Splitti on your home network again. Then the receipt appears in the group
                    under “Queued receipts”.
                </Hint>
            </div>
            <input
                ref={cameraInput}
                type="file"
                accept="image/*"
                capture="environment"
                className="hidden"
                aria-label="Take a photo with the camera"
                onChange={(event) => onFile(event.currentTarget)}
            />
            <input
                ref={galleryInput}
                type="file"
                accept="image/jpeg,image/png,image/*"
                className="hidden"
                aria-label="Photo from the gallery"
                onChange={(event) => onFile(event.currentTarget)}
            />
        </Screen>
    );
}
