import React from 'react';

/**
 * React.lazy remembers a failed download forever, so a "Tekrar Dene" button could never work.
 * This version retries once by itself, and creates a fresh loader when the user asks to try again.
 */
const registry = new Set();

export function lazyWithRetry(load) {
    const entry = { Component: null, failed: false };
    const create = () => {
        entry.failed = false;
        entry.Component = React.lazy(async () => {
            try {
                return await load();
            } catch {
                await new Promise(r => setTimeout(r, 500));
                try {
                    return await load();
                } catch (err) {
                    entry.failed = true;
                    if (err && typeof err === 'object') {
                        try { err.isChunkError = true; } catch {}
                    }
                    throw err;
                }
            }
        });
    };
    entry.reset = () => { if (entry.failed) create(); };
    create();
    registry.add(entry);
    return function RetryableLazy(props) {
        const Component = entry.Component;
        return <Component {...props} />;
    };
}

export function resetFailedChunks() {
    registry.forEach(entry => entry.reset());
}
