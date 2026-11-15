import { useEffect, useState } from 'react';

/** A small view of a photo that only exists on this device yet. */
export function PhotoThumb({ photo }: { photo: Blob }) {
    const [src, setSrc] = useState<string | null>(null);
    useEffect(() => {
        const address = URL.createObjectURL(photo);
        setSrc(address);
        return () => URL.revokeObjectURL(address);
    }, [photo]);
    return src ? (
        <img
            src={src}
            alt=""
            className="box-border h-[42px] w-8 shrink-0 rounded-[3px] border border-line bg-panel object-cover object-top"
        />
    ) : (
        <span aria-hidden="true" className="h-[42px] w-8 shrink-0 rounded-[3px] bg-panel" />
    );
}
