import React from 'react';

export class ChunkErrorBoundary extends React.Component {
    constructor(props) {
        super(props);
        this.state = { hasError: false };
    }

    static getDerivedStateFromError() {
        return { hasError: true };
    }

    componentDidCatch(error, info) {
        console.error('[Quran ChunkErrorBoundary]', error, info);
    }

    render() {
        if (this.state.hasError) {
            return (
                <div className="p-6 text-center bg-white dark:bg-neutral-950 rounded-xl border border-red-200 dark:border-red-900/50 space-y-3 my-4">
                    <i className="fa-solid fa-wifi text-2xl text-red-400"></i>
                    <p className="text-sm font-semibold text-gray-800 dark:text-gray-100">
                        Bölüm yüklenemedi. İnternet bağlantınızı kontrol edin.
                    </p>
                    <div className="flex justify-center gap-2">
                        <button
                            type="button"
                            onClick={() => this.setState({ hasError: false })}
                            className="px-4 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold transition-colors"
                        >
                            Tekrar Dene
                        </button>
                        {typeof this.props.onDismiss === 'function' && (
                            <button
                                type="button"
                                onClick={() => {
                                    this.setState({ hasError: false });
                                    this.props.onDismiss();
                                }}
                                className="px-4 py-1.5 rounded-lg bg-gray-100 dark:bg-neutral-800 text-gray-700 dark:text-gray-200 text-xs font-bold transition-colors"
                            >
                                Kapat
                            </button>
                        )}
                    </div>
                </div>
            );
        }
        return this.props.children;
    }
}

export default class ErrorBoundary extends React.Component {
    constructor(props) {
        super(props);
        this.state = { hasError: false, error: null };
    }

    static getDerivedStateFromError(error) {
        return { hasError: true, error };
    }

    componentDidCatch(error, info) {
        console.error('[Quran ErrorBoundary]', error, info);
    }

    render() {
        if (this.state.hasError) {
            return (
                <div className="flex flex-col items-center justify-center min-h-screen p-6 bg-gray-50 dark:bg-black text-center">
                    <i className="fa-solid fa-triangle-exclamation text-5xl text-red-500 mb-4"></i>
                    <h2 className="text-xl font-bold text-gray-800 dark:text-gray-100 mb-2">Bir şeyler yanlış gitti</h2>
                    <p className="text-sm text-gray-500 dark:text-slate-400 mb-4 max-w-md">
                        Uygulama beklenmeyen bir hata ile karşılaştı. Sayfayı yenilemek genellikle sorunu çözer.
                    </p>
                    {this.state.error && (
                        <pre className="text-xs text-red-400 bg-red-50 dark:bg-red-950/30 p-2 rounded mb-4 max-w-md overflow-auto">
                            {String(this.state.error?.message || this.state.error)}
                        </pre>
                    )}
                    <div className="flex gap-2">
                        <button
                            onClick={() => window.location.reload()}
                            className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg font-bold text-sm shadow-sm transition-colors"
                        >
                            <i className="fa-solid fa-rotate-right mr-2"></i> Yenile
                        </button>
                        <button
                            onClick={() => { window.location.hash = ''; window.location.reload(); }}
                            className="px-4 py-2 bg-gray-200 dark:bg-gray-800 hover:bg-gray-300 dark:hover:bg-gray-700 text-gray-700 dark:text-gray-200 rounded-lg font-bold text-sm shadow-sm transition-colors"
                        >
                            Ana sayfaya dön
                        </button>
                    </div>
                </div>
            );
        }
        return this.props.children;
    }
}
