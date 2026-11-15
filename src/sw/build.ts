// Puts the service worker together: the rules for waiting photos, which the
// app uses as a module, and the worker itself, as one classic script.

/**
 * @param core Text of src/shared/outbox-core.js
 * @param worker Text of src/sw/service-worker.js
 * @param version Names the shell cache; a new build gets a new one.
 */
export function buildServiceWorker(core: string, worker: string, version: string): string {
    // A classic script has no exports; the declarations stay as they are.
    const rules = core.replace(/^export /gm, '');
    return `${rules}\n${worker.replaceAll('__VERSION__', version)}`;
}
