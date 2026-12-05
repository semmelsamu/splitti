import { useEffect } from 'react';

import { onNotice } from '../app/notice';
import { useToast } from './useToast';

/** Shows the confirmations of the app that are not tied to one screen. */
export function NoticeToast() {
    const [toast, showToast] = useToast();
    useEffect(() => onNotice(showToast), [showToast]);
    return toast;
}
