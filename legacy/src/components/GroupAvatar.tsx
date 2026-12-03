import { useState } from 'react';

interface GroupAvatarProps {
    /** Name of the group; its first letter stands in when there is no picture. */
    name: string;
    /** Address of the picture, or null without one. */
    src: string | null;
    /** Edge in pixels. */
    size?: number;
    /** Text for screen readers; empty where the name stands next to the picture anyway. */
    alt?: string;
}

/** The picture of a group in a circle. Without one: the first letter of its name. */
export function GroupAvatar({ name, src, size = 40, alt = '' }: GroupAvatarProps) {
    /** The address that failed to load; a new picture gets a new chance. */
    const [failed, setFailed] = useState<string | null>(null);
    if (src && failed !== src) {
        return (
            <img
                src={src}
                alt={alt}
                width={size}
                height={size}
                onError={() => setFailed(src)}
                data-group-avatar=""
                className="shrink-0 rounded-full bg-panel object-cover"
                style={{ width: size, height: size }}
            />
        );
    }
    const initial = [...name.trim()][0]?.toLocaleUpperCase('de') ?? '';
    return (
        <span
            aria-hidden="true"
            data-group-avatar=""
            className="flex shrink-0 items-center justify-center rounded-full bg-panel font-semibold text-muted"
            style={{ width: size, height: size, fontSize: Math.round(size * 0.42) }}
        >
            {initial}
        </span>
    );
}
