import { useCallback, useEffect, useRef } from 'react';

/**
 * Unified modal/overlay UX hook:
 * - Registers open overlay with global `window.__overlayRegistry` so mobile Back closes ONLY this modal
 * - Closes on Escape key
 * - Moves focus into the modal on open and restores focus to the opener on close
 */
export function useModalBackHandler(isOpen, overlayId, onClose, { containerRef = null } = {}) {
    const onCloseRef = useRef(onClose);
    onCloseRef.current = onClose;
    const overlayIdRef = useRef(overlayId);
    overlayIdRef.current = overlayId;

    const closedByPopstateRef = useRef(false);
    const skipHistoryBackRef = useRef(false);
    const registeredRef = useRef(false);
    const previousFocusRef = useRef(null);

    useEffect(() => {
        if (!isOpen || !overlayId) return;

        closedByPopstateRef.current = false;
        skipHistoryBackRef.current = false;
        previousFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;

        registeredRef.current = true;
        window.__overlayRegistry?.push(overlayId, () => {
            closedByPopstateRef.current = true;
            registeredRef.current = false;
            onCloseRef.current?.();
        });

        const handleKeyDown = (e) => {
            if (e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
                onCloseRef.current?.();
            }
        };
        document.addEventListener('keydown', handleKeyDown, true);

        // Move focus into the modal container on next paint for keyboard/screen-reader accessibility
        const rafId = requestAnimationFrame(() => {
            const container = containerRef?.current;
            if (!container) return;
            if (container.contains(document.activeElement)) return;
            const autoTarget = container.querySelector('[data-autofocus], button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])');
            if (autoTarget && typeof autoTarget.focus === 'function') {
                autoTarget.focus({ preventScroll: true });
            } else if (typeof container.focus === 'function') {
                container.focus({ preventScroll: true });
            }
        });

        return () => {
            cancelAnimationFrame(rafId);
            document.removeEventListener('keydown', handleKeyDown, true);
            if (registeredRef.current) {
                registeredRef.current = false;
                window.__overlayRegistry?.pop(overlayId, {
                    fromPopstate: closedByPopstateRef.current,
                    skipHistoryBack: skipHistoryBackRef.current
                });
            }
            const prev = previousFocusRef.current;
            previousFocusRef.current = null;
            if (prev && prev.isConnected && typeof prev.focus === 'function') {
                try { prev.focus({ preventScroll: true }); } catch {}
            }
        };
    }, [isOpen, overlayId, containerRef]);

    const closeForNavigation = useCallback(() => {
        skipHistoryBackRef.current = true;
        registeredRef.current = false;
        window.__overlayRegistry?.consumeForNavigation(overlayIdRef.current);
        onCloseRef.current?.();
    }, []);

    const closeWithoutHistoryBack = useCallback(() => {
        skipHistoryBackRef.current = true;
        registeredRef.current = false;
        window.__overlayRegistry?.pop(overlayIdRef.current, { fromPopstate: false, skipHistoryBack: true });
        onCloseRef.current?.();
    }, []);

    return { closeForNavigation, closeWithoutHistoryBack };
}
