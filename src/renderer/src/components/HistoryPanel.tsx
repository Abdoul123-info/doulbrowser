// [v2.6.0] Historique du navigateur intégré : toutes les pages visitées, groupées par jour, avec
// recherche, retrait d'une visite et effacement complet. Dessiné par React dans la zone de page
// (le moteur Chromium est caché pendant ce temps).
import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Globe, Search, Trash2, X } from 'lucide-react';

type Visit = Awaited<ReturnType<typeof window.api.nav.historyGet>>[number];

const TXT = {
    fr: {
        title: 'Historique',
        search: 'Rechercher dans l’historique',
        empty: 'Aucune page visitée pour l’instant.',
        noResult: 'Aucun résultat.',
        clear: 'Effacer tout l’historique',
        confirm: 'Effacer tout l’historique et les récents ? Cette action est définitive.',
        yes: 'Effacer',
        no: 'Annuler',
        remove: 'Retirer de l’historique',
        back: 'Retour',
        today: 'Aujourd’hui',
        yesterday: 'Hier',
        locale: 'fr-FR'
    },
    en: {
        title: 'History',
        search: 'Search history',
        empty: 'No pages visited yet.',
        noResult: 'No results.',
        clear: 'Clear all history',
        confirm: 'Clear all history and recent sites? This cannot be undone.',
        yes: 'Clear',
        no: 'Cancel',
        remove: 'Remove from history',
        back: 'Back',
        today: 'Today',
        yesterday: 'Yesterday',
        locale: 'en-US'
    }
};

function hostOf(url: string): string {
    try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return url; }
}

function dayStart(t: number): number {
    const d = new Date(t);
    d.setHours(0, 0, 0, 0);
    return d.getTime();
}

type Props = {
    lang: 'fr' | 'en';
    onOpen: (url: string) => void;
    onClose: () => void;
};

export function HistoryPanel({ lang, onOpen, onClose }: Props) {
    const s = TXT[lang];
    const [query, setQuery] = useState('');
    const [items, setItems] = useState<Visit[]>([]);
    const [loaded, setLoaded] = useState(false);
    const [confirming, setConfirming] = useState(false);
    const inputRef = useRef<HTMLInputElement>(null);

    const load = (q: string) => window.api.nav.historyGet(q).then((list) => { setItems(list); setLoaded(true); });

    useEffect(() => { inputRef.current?.focus(); }, []);
    useEffect(() => {
        const t = setTimeout(() => void load(query), 150);
        return () => clearTimeout(t);
    }, [query]);

    // Groupes par jour : Aujourd'hui, Hier, puis la date.
    const groups = useMemo(() => {
        const today = dayStart(Date.now());
        const out: { label: string; items: Visit[] }[] = [];
        for (const v of items) {
            const d = dayStart(v.date);
            const label = d === today ? s.today
                : d === today - 86400000 ? s.yesterday
                    : new Date(d).toLocaleDateString(s.locale, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
            const last = out[out.length - 1];
            if (last && last.label === label) last.items.push(v);
            else out.push({ label, items: [v] });
        }
        return out;
    }, [items, s]);

    const time = (t: number) => new Date(t).toLocaleTimeString(s.locale, { hour: '2-digit', minute: '2-digit' });

    return (
        <div className="absolute inset-0 overflow-y-auto custom-scrollbar">
            <div className="max-w-3xl mx-auto px-8 py-8">
                <div className="flex items-center gap-3">
                    <button
                        title={s.back}
                        onClick={onClose}
                        className="w-9 h-9 flex items-center justify-center rounded-lg text-muted-foreground hover:bg-white/10 hover:text-foreground"
                    >
                        <ArrowLeft className="w-4 h-4" />
                    </button>
                    <h2 className="text-2xl font-bold text-foreground flex-1">{s.title}</h2>
                    {items.length > 0 && !query && (
                        <button
                            onClick={() => setConfirming(true)}
                            className="flex items-center gap-2 px-3 py-2 rounded-lg text-xs font-semibold text-red-300 hover:bg-red-600/20"
                        >
                            <Trash2 className="w-4 h-4" /> {s.clear}
                        </button>
                    )}
                </div>

                {confirming && (
                    <div className="mt-4 flex items-center gap-3 px-4 py-3 rounded-xl border border-red-500/40 bg-red-600/10">
                        <p className="flex-1 text-sm text-red-100">{s.confirm}</p>
                        <button
                            onClick={() => setConfirming(false)}
                            className="px-3 py-1.5 rounded-lg text-xs font-semibold text-muted-foreground hover:bg-white/10"
                        >
                            {s.no}
                        </button>
                        <button
                            onClick={() => { window.api.nav.historyClear(); setConfirming(false); setItems([]); }}
                            className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-red-600 hover:bg-red-500 text-white"
                        >
                            {s.yes}
                        </button>
                    </div>
                )}

                <div className="mt-5 flex items-center gap-3 h-11 px-4 rounded-2xl border border-border bg-secondary/40 focus-within:border-blue-500">
                    <Search className="w-4 h-4 text-muted-foreground" />
                    <input
                        ref={inputRef}
                        value={query}
                        onChange={(e) => setQuery(e.target.value)}
                        onKeyDown={(e) => { if (e.key === 'Escape') { if (query) setQuery(''); else onClose(); } }}
                        placeholder={s.search}
                        spellCheck={false}
                        className="flex-1 bg-transparent outline-none text-sm text-foreground placeholder:text-muted-foreground/60"
                    />
                    {query && (
                        <button onClick={() => setQuery('')} className="text-muted-foreground hover:text-foreground">
                            <X className="w-4 h-4" />
                        </button>
                    )}
                </div>

                {loaded && items.length === 0 && (
                    <p className="mt-8 text-sm text-muted-foreground/70">{query ? s.noResult : s.empty}</p>
                )}

                {groups.map((g) => (
                    <div key={g.label}>
                        <p className="mt-7 mb-2 text-[11px] font-bold text-muted-foreground/60 uppercase tracking-widest">{g.label}</p>
                        {g.items.map((v) => (
                            <div key={v.id} className="group flex items-center gap-3 px-3 py-2 rounded-lg hover:bg-white/5">
                                <span className="text-xs text-muted-foreground/60 w-11 shrink-0 tabular-nums">{time(v.date)}</span>
                                <Globe className="w-4 h-4 text-muted-foreground shrink-0" />
                                <button
                                    onClick={() => onOpen(v.adresse)}
                                    title={v.adresse}
                                    className="flex-1 min-w-0 flex items-center gap-3 text-left"
                                >
                                    <span className="text-sm text-foreground truncate">{v.titre || hostOf(v.adresse)}</span>
                                    <span className="text-xs text-muted-foreground/60 truncate ml-auto shrink-0 max-w-[35%]">{hostOf(v.adresse)}</span>
                                </button>
                                <button
                                    title={s.remove}
                                    onClick={() => { window.api.nav.historyRemove(v.id); setItems((list) => list.filter((x) => x.id !== v.id)); }}
                                    className="w-7 h-7 shrink-0 flex items-center justify-center rounded-md text-muted-foreground opacity-0 group-hover:opacity-100 hover:bg-red-600 hover:text-white"
                                >
                                    <X className="w-3.5 h-3.5" />
                                </button>
                            </div>
                        ))}
                    </div>
                ))}
            </div>
        </div>
    );
}
