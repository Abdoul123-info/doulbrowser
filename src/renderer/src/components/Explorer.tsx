// [v2.6.0] Onglet « Explorer » : le navigateur intégré, disposé comme celui de DoulGet mobile
// (en-tête avec adresse, accueil avec favoris et récents, pastille de téléchargement en bas).
// La page web elle-même est dessinée par le moteur Chromium du processus principal, posé exactement
// sur la zone « areaRef » : on lui envoie les limites de cette zone à chaque changement de taille.
import { useEffect, useLayoutEffect, useRef, useState, useCallback } from 'react';
import { ArrowLeft, ArrowRight, RotateCw, X, Lock, Globe, Download, Music, MoreVertical, ChevronUp, ChevronDown, Film, Search, Check, Plus, Loader2, ListVideo } from 'lucide-react';
import clsx from 'clsx';
import { useTranslation } from '../utils/i18n';
import { HistoryPanel } from './HistoryPanel';

type NavState = Parameters<Parameters<typeof window.api.nav.onState>[0]>[0];
type Detection = NavState['detections'][number];

const EMPTY: NavState = {
    home: true, url: '', title: '', loading: false, secure: false, canBack: false, canForward: false,
    detections: [], favoris: [], recents: [], playlist: null, tabs: [], activeTab: 0
};

const TXT = {
    fr: {
        address: 'Rechercher ou saisir une adresse',
        homeTitle: 'Où voulez-vous aller ?',
        homeSub: 'Ouvrez un site, lancez la vidéo : DoulGet la détecte et vous la téléchargez en un clic.',
        favorites: 'Favoris',
        recents: 'Récents',
        noRecents: 'Les sites visités apparaîtront ici.',
        remove: 'Retirer',
        video: 'Vidéo',
        mp3: 'MP3',
        detected: (n: number) => (n > 1 ? `${n} vidéos détectées` : '1 vidéo détectée'),
        started: 'Téléchargement lancé',
        see: 'Voir',
        back: 'Précédent', forward: 'Suivant', reload: 'Actualiser', stop: 'Arrêter', more: 'Plus',
        playlist: 'Playlist', playlistTitle: 'Playlist YouTube', playlistSub: 'Choisissez les vidéos à télécharger', quality: 'Qualité', best: 'Meilleure', readingQualities: 'Lecture des qualités…', noQualities: 'Qualités indisponibles, la meilleure sera prise.', mb: 'Mo', gb: 'Go',
        allHistory: 'Tout l’historique', newTab: 'Nouvel onglet', newTabKey: 'Nouvel onglet (Ctrl+T)', closeTab: 'Fermer l’onglet (Ctrl+W)',
        kinds: { page: 'Page vidéo', mp4: 'Fichier vidéo', hls: 'Flux HLS (.m3u8)', dash: 'Flux DASH (.mpd)', file: 'Fichier' }
    },
    en: {
        address: 'Search or type an address',
        homeTitle: 'Where do you want to go?',
        homeSub: 'Open a site, play the video: DoulGet detects it and you download it in one click.',
        favorites: 'Favorites',
        recents: 'Recent',
        noRecents: 'Visited sites will show up here.',
        remove: 'Remove',
        video: 'Video',
        mp3: 'MP3',
        detected: (n: number) => (n > 1 ? `${n} videos detected` : '1 video detected'),
        started: 'Download started',
        see: 'View',
        back: 'Back', forward: 'Forward', reload: 'Reload', stop: 'Stop', more: 'More',
        playlist: 'Playlist', playlistTitle: 'YouTube playlist', playlistSub: 'Choose the videos to download', quality: 'Quality', best: 'Best', readingQualities: 'Reading qualities…', noQualities: 'Qualities unavailable, the best one will be used.', mb: 'MB', gb: 'GB',
        allHistory: 'All history', newTab: 'New tab', newTabKey: 'New tab (Ctrl+T)', closeTab: 'Close tab (Ctrl+W)',
        kinds: { page: 'Video page', mp4: 'Video file', hls: 'HLS stream (.m3u8)', dash: 'DASH stream (.mpd)', file: 'File' }
    }
};

function hostOf(url: string): string {
    try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return url; }
}

const TILE_COLORS = ['#3B82F6', '#EF4444', '#10B981', '#F59E0B', '#8B5CF6', '#EC4899', '#06B6D4', '#84CC16'];
function tileColor(s: string): string {
    let h = 0;
    for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
    return TILE_COLORS[h % TILE_COLORS.length];
}

type Props = {
    /** Onglet visible et aucune fenêtre (réglages, à propos…) ouverte par-dessus. */
    active: boolean;
    onShowDownloads: () => void;
    /** Ouvre « Téléchargement groupé » sur cette playlist. */
    onOpenPlaylist: (url: string) => void;
};

export function Explorer({ active, onShowDownloads, onOpenPlaylist }: Props) {
    const { lang } = useTranslation();
    const s = TXT[lang === 'en' ? 'en' : 'fr'];
    const [nav, setNav] = useState<NavState>(EMPTY);
    const [editing, setEditing] = useState(false);
    const [text, setText] = useState('');
    const [homeText, setHomeText] = useState('');
    const [expanded, setExpanded] = useState(false);
    const [toast, setToast] = useState(false);
    const [showHistory, setShowHistory] = useState(false);
    // Rangée « Qualité » ouverte pour une détection (page vidéo) : null = fermée.
    const [qualityFor, setQualityFor] = useState<string | null>(null);
    const [qualities, setQualities] = useState<{ status: 'loading' | 'ok' | 'error'; list: { height: number; size: number }[] }>({ status: 'loading', list: [] });
    const areaRef = useRef<HTMLDivElement>(null);
    const addressRef = useRef<HTMLInputElement>(null);
    const toastTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

    useEffect(() => {
        const offState = window.api.nav.onState(setNav);
        const offToast = window.api.nav.onToast(() => {
            setToast(true);
            clearTimeout(toastTimer.current);
            toastTimer.current = setTimeout(() => setToast(false), 6000);
        });
        // Léger délai : laisse passer le changement d'onglet (qui, lui, sort l'adresse du mode saisie).
        const offFocus = window.api.nav.onFocusAddress(() => setTimeout(() => addressRef.current?.focus(), 60));
        const offHistory = window.api.nav.onShowHistory(() => setShowHistory(true));
        window.api.nav.ready();
        return () => { offState(); offToast(); offFocus(); offHistory(); clearTimeout(toastTimer.current); };
    }, []);

    // Limites de la zone de page → moteur Chromium. null = caché (autre onglet ou fenêtre par-dessus).
    const sendBounds = useCallback(() => {
        const el = areaRef.current;
        if (!active || !el || showHistory) { window.api.nav.setBounds(null); return; }
        const r = el.getBoundingClientRect();
        window.api.nav.setBounds(r.width > 0 && r.height > 0 ? { x: r.left, y: r.top, width: r.width, height: r.height } : null);
    }, [active, showHistory]);

    useLayoutEffect(() => {
        sendBounds();
        const el = areaRef.current;
        const ro = el ? new ResizeObserver(sendBounds) : null;
        if (el && ro) ro.observe(el);
        window.addEventListener('resize', sendBounds);
        return () => { ro?.disconnect(); window.removeEventListener('resize', sendBounds); };
    }, [sendBounds, nav.home, nav.detections.length > 0, !!nav.playlist, expanded, qualityFor]);

    useEffect(() => () => window.api.nav.setBounds(null), []);

    useEffect(() => { if (nav.detections.length < 2) setExpanded(false); }, [nav.detections.length]);
    useEffect(() => {
        if (qualityFor && !nav.detections.some((d) => d.id === qualityFor)) setQualityFor(null);
    }, [nav.detections, qualityFor]);

    const openQualities = (id: string) => {
        if (qualityFor === id) { setQualityFor(null); return; }
        setQualityFor(id);
        setQualities({ status: 'loading', list: [] });
        window.api.nav.qualities(id).then((r) => {
            setQualities(r.ok && r.list.length ? { status: 'ok', list: r.list } : { status: 'error', list: [] });
        }).catch(() => setQualities({ status: 'error', list: [] }));
    };

    const pickQuality = (id: string, height?: number) => {
        window.api.nav.download(id, false, height);
        setQualityFor(null);
    };

    const sizeLabel = (b: number) => {
        if (!b) return '';
        const mb = b / (1024 * 1024);
        return mb >= 1024 ? `${(mb / 1024).toFixed(1)} ${s.gb}` : `${Math.max(1, Math.round(mb))} ${s.mb}`;
    };

    // Changement d'onglet : l'adresse quitte le mode saisie.
    useEffect(() => {
        setEditing(false);
        setExpanded(false);
        setShowHistory(false);
        setQualityFor(null);
        if (document.activeElement === addressRef.current) addressRef.current?.blur();
    }, [nav.activeTab]);

    // Raccourcis d'onglets quand le clavier est dans l'interface (dans une page, le moteur les gère).
    useEffect(() => {
        if (!active) return;
        const onKey = (e: KeyboardEvent) => {
            if (!e.ctrlKey) return;
            const k = e.key.toLowerCase();
            if (k === 'h') { e.preventDefault(); setShowHistory((v) => !v); }
            else if (k === 't') { e.preventDefault(); window.api.nav.newTab(); }
            else if (k === 'w') { e.preventDefault(); window.api.nav.closeTab(nav.activeTab); }
            else if (e.key === 'Tab') { e.preventDefault(); window.api.nav.cycleTab(e.shiftKey ? -1 : 1); }
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [active, nav.activeTab]);

    const submit = (value: string) => {
        if (!value.trim()) return;
        window.api.nav.go(value);
        setShowHistory(false);
        setEditing(false);
        addressRef.current?.blur();
    };

    const shownAddress = editing ? text : (nav.home ? '' : (nav.url ? hostOf(nav.url) : ''));
    const first: Detection | undefined = nav.detections[0];

    const DetectionButtons = ({ d }: { d: Detection }) => (
        <div className="flex items-center gap-1.5 shrink-0">
            <button
                // Page vidéo : on choisit d'abord la qualité. Fichier ou flux direct : téléchargé tel quel.
                onClick={() => (d.kind === 'page' ? openQualities(d.id) : window.api.nav.download(d.id, false))}
                className={clsx(
                    'flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-white text-xs font-semibold transition-colors',
                    qualityFor === d.id ? 'bg-blue-500 ring-2 ring-blue-300/50' : 'bg-blue-600 hover:bg-blue-500'
                )}
            >
                <Download className="w-3.5 h-3.5" /> {s.video}
                {d.kind === 'page' && <ChevronUp className={clsx('w-3 h-3 transition-transform', qualityFor !== d.id && 'rotate-180')} />}
            </button>
            {d.audioOk && (
                <button
                    onClick={() => window.api.nav.download(d.id, true)}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 text-foreground text-xs font-semibold transition-colors"
                >
                    <Music className="w-3.5 h-3.5" /> {s.mp3}
                </button>
            )}
        </div>
    );

    const iconBtn = 'w-9 h-9 flex items-center justify-center rounded-lg text-muted-foreground hover:bg-white/10 hover:text-foreground transition-colors disabled:opacity-30 disabled:hover:bg-transparent';

    return (
        <div className="flex-1 flex flex-col h-screen min-w-0 bg-background">
            {/* Rangée d'onglets */}
            <div className="h-9 shrink-0 flex items-end gap-1 px-2 pt-1.5 bg-secondary/40 border-b border-border overflow-hidden">
                {nav.tabs.map((t) => {
                    const on = t.id === nav.activeTab;
                    const label = t.home ? s.newTab : (t.title || hostOf(t.url));
                    return (
                        <div
                            key={t.id}
                            title={t.home ? s.newTab : `${t.title}
${t.url}`}
                            onClick={() => window.api.nav.selectTab(t.id)}
                            onAuxClick={(e) => { if (e.button === 1) window.api.nav.closeTab(t.id); }}
                            className={clsx(
                                'group h-full min-w-0 flex-1 max-w-[200px] flex items-center gap-1.5 pl-2.5 pr-1 rounded-t-lg cursor-default select-none transition-colors',
                                on ? 'bg-background text-foreground' : 'text-muted-foreground hover:bg-white/5 hover:text-foreground'
                            )}
                        >
                            {t.loading ? <Loader2 className="w-3.5 h-3.5 shrink-0 animate-spin text-blue-400" />
                                : t.home ? <Search className="w-3.5 h-3.5 shrink-0" />
                                    : <Globe className="w-3.5 h-3.5 shrink-0" />}
                            <span className="flex-1 min-w-0 truncate text-xs">{label}</span>
                            <button
                                title={s.closeTab}
                                onClick={(e) => { e.stopPropagation(); window.api.nav.closeTab(t.id); }}
                                className={clsx(
                                    'w-5 h-5 shrink-0 flex items-center justify-center rounded hover:bg-white/15',
                                    on ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
                                )}
                            >
                                <X className="w-3 h-3" />
                            </button>
                        </div>
                    );
                })}
                <button
                    title={s.newTabKey}
                    disabled={nav.tabs.length >= 12}
                    onClick={() => window.api.nav.newTab()}
                    className="h-7 w-7 mb-0.5 shrink-0 flex items-center justify-center rounded-lg text-muted-foreground hover:bg-white/10 hover:text-foreground disabled:opacity-30"
                >
                    <Plus className="w-4 h-4" />
                </button>
            </div>

            {/* En-tête : ← → · adresse · détections · ⋮ */}
            <div className="h-14 shrink-0 flex items-center gap-1 px-2 border-b border-border bg-secondary/20">
                <button className={iconBtn} title={s.back} disabled={!nav.canBack} onClick={() => window.api.nav.back()}>
                    <ArrowLeft className="w-4 h-4" />
                </button>
                <button className={iconBtn} title={s.forward} disabled={!nav.canForward} onClick={() => window.api.nav.forward()}>
                    <ArrowRight className="w-4 h-4" />
                </button>

                <div className={clsx(
                    'flex-1 min-w-0 h-10 mx-1 flex items-center gap-2 pl-3 pr-1 rounded-full border transition-colors',
                    editing ? 'border-blue-500 bg-background' : 'border-border bg-secondary/40'
                )}>
                    {nav.home || editing ? <Search className="w-4 h-4 text-muted-foreground shrink-0" />
                        : nav.secure ? <Lock className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                            : <Globe className="w-4 h-4 text-muted-foreground shrink-0" />}
                    <input
                        ref={addressRef}
                        value={shownAddress}
                        placeholder={s.address}
                        spellCheck={false}
                        onFocus={(e) => { setText(nav.home ? '' : nav.url); setEditing(true); setTimeout(() => e.target.select(), 0); }}
                        onBlur={() => setEditing(false)}
                        onChange={(e) => setText(e.target.value)}
                        onKeyDown={(e) => {
                            if (e.key === 'Enter') submit(text);
                            if (e.key === 'Escape') addressRef.current?.blur();
                        }}
                        className="flex-1 min-w-0 bg-transparent outline-none text-sm text-foreground placeholder:text-muted-foreground/60"
                    />
                    {!nav.home && !editing && (
                        <button
                            className="w-8 h-8 flex items-center justify-center rounded-full text-muted-foreground hover:bg-white/10 hover:text-foreground"
                            title={nav.loading ? s.stop : s.reload}
                            onClick={() => (nav.loading ? window.api.nav.stop() : window.api.nav.reload())}
                        >
                            {nav.loading ? <X className="w-4 h-4" /> : <RotateCw className="w-4 h-4" />}
                        </button>
                    )}
                </div>

                {nav.detections.length > 0 && (
                    <button
                        onClick={() => setExpanded((v) => !v)}
                        title={s.detected(nav.detections.length)}
                        className="relative h-9 px-3 flex items-center gap-1.5 rounded-lg bg-blue-600/20 text-blue-300 hover:bg-blue-600/30 text-xs font-bold"
                    >
                        <Download className="w-4 h-4" /> {nav.detections.length}
                    </button>
                )}
                <button className={iconBtn} title={s.more} onClick={() => window.api.nav.menu()}>
                    <MoreVertical className="w-4 h-4" />
                </button>
            </div>

            {/* Barre de chargement */}
            <div className="h-0.5 shrink-0 bg-transparent overflow-hidden">
                {nav.loading && <div className="h-full w-1/3 bg-blue-500 animate-[navload_1.1s_ease-in-out_infinite]" />}
            </div>

            {/* Zone de page : le moteur se pose ici. Sur l'accueil, React l'occupe. */}
            <div ref={areaRef} className="flex-1 min-h-0 relative">
                {showHistory ? (
                    <HistoryPanel
                        lang={lang === 'en' ? 'en' : 'fr'}
                        onOpen={(url) => { window.api.nav.go(url); setShowHistory(false); }}
                        onClose={() => setShowHistory(false)}
                    />
                ) : nav.home && (
                    <div className="absolute inset-0 overflow-y-auto custom-scrollbar">
                        <div className="max-w-3xl mx-auto px-8 py-10">
                            <h2 className="text-2xl font-bold text-foreground">{s.homeTitle}</h2>
                            <p className="text-sm text-muted-foreground mt-1">{s.homeSub}</p>

                            <form
                                className="mt-6 flex items-center gap-3 h-12 px-4 rounded-2xl border border-border bg-secondary/40 focus-within:border-blue-500"
                                onSubmit={(e) => { e.preventDefault(); submit(homeText); setHomeText(''); }}
                            >
                                <Search className="w-5 h-5 text-muted-foreground" />
                                <input
                                    value={homeText}
                                    onChange={(e) => setHomeText(e.target.value)}
                                    placeholder={s.address}
                                    spellCheck={false}
                                    className="flex-1 bg-transparent outline-none text-base text-foreground placeholder:text-muted-foreground/60"
                                />
                            </form>

                            <p className="mt-8 mb-3 text-[11px] font-bold text-muted-foreground/60 uppercase tracking-widest">{s.favorites}</p>
                            <div className="grid grid-cols-[repeat(auto-fill,minmax(104px,1fr))] gap-3">
                                {nav.favoris.map((f) => (
                                    <div key={f.adresse} className="relative group">
                                        <button
                                            onClick={() => window.api.nav.go(f.adresse)}
                                            className="w-full flex flex-col items-center gap-2 p-3 rounded-xl hover:bg-white/5 transition-colors"
                                        >
                                            <span
                                                className="w-12 h-12 rounded-2xl flex items-center justify-center text-white text-lg font-bold"
                                                style={{ backgroundColor: tileColor(f.adresse) }}
                                            >
                                                {(f.nom || hostOf(f.adresse)).charAt(0).toUpperCase()}
                                            </span>
                                            <span className="text-xs text-foreground/90 w-full truncate text-center">{f.nom}</span>
                                        </button>
                                        <button
                                            title={s.remove}
                                            onClick={() => window.api.nav.removeFavorite(f.adresse)}
                                            className="absolute top-1 right-1 w-5 h-5 rounded-full bg-secondary text-muted-foreground hover:bg-red-600 hover:text-white text-[10px] hidden group-hover:flex items-center justify-center"
                                        >
                                            <X className="w-3 h-3" />
                                        </button>
                                    </div>
                                ))}
                            </div>

                            <div className="mt-8 mb-2 flex items-center">
                                <p className="flex-1 text-[11px] font-bold text-muted-foreground/60 uppercase tracking-widest">{s.recents}</p>
                                <button onClick={() => setShowHistory(true)} className="text-xs font-semibold text-blue-400 hover:text-blue-300">
                                    {s.allHistory}
                                </button>
                            </div>
                            {nav.recents.length === 0 ? (
                                <p className="text-sm text-muted-foreground/70">{s.noRecents}</p>
                            ) : (
                                <div className="flex flex-col">
                                    {nav.recents.map((r) => (
                                        <button
                                            key={r.adresse}
                                            onClick={() => window.api.nav.go(r.adresse)}
                                            className="flex items-center gap-3 px-3 py-2 rounded-lg hover:bg-white/5 text-left"
                                        >
                                            <Globe className="w-4 h-4 text-muted-foreground shrink-0" />
                                            <span className="text-sm text-foreground truncate">{r.titre || hostOf(r.adresse)}</span>
                                            <span className="text-xs text-muted-foreground/60 truncate ml-auto shrink-0 max-w-[40%]">{hostOf(r.adresse)}</span>
                                        </button>
                                    ))}
                                </div>
                            )}
                        </div>
                    </div>
                )}
            </div>

            {/* Liste de toutes les vidéos détectées (dépliée) */}
            {!showHistory && expanded && nav.detections.length > 0 && (
                <div className="shrink-0 max-h-64 overflow-y-auto custom-scrollbar border-t border-border bg-secondary/30">
                    {nav.detections.map((d) => (
                        <div key={d.id} className="flex items-center gap-3 px-4 py-2 border-b border-white/5">
                            <Film className="w-4 h-4 text-blue-400 shrink-0" />
                            <div className="flex-1 min-w-0">
                                <p className="text-sm text-foreground truncate">{d.title || hostOf(d.url)}</p>
                                <p className="text-[11px] text-muted-foreground">{s.kinds[d.kind]}</p>
                            </div>
                            <DetectionButtons d={d} />
                        </div>
                    ))}
                </div>
            )}

            {/* Rangée « Qualité » (au-dessus de la pastille, la page web se resserre pour lui faire place) */}
            {qualityFor && !showHistory && (
                <div className="shrink-0 min-h-[52px] flex items-center gap-2 px-4 py-2 border-t border-border bg-secondary/30 overflow-x-auto custom-scrollbar">
                    <span className="text-[11px] font-bold text-muted-foreground/70 uppercase tracking-widest shrink-0 mr-1">{s.quality}</span>
                    <button
                        onClick={() => pickQuality(qualityFor)}
                        className="shrink-0 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold"
                    >
                        {s.best}
                    </button>
                    {qualities.status === 'loading' && (
                        <span className="flex items-center gap-2 text-xs text-muted-foreground shrink-0">
                            <Loader2 className="w-3.5 h-3.5 animate-spin" /> {s.readingQualities}
                        </span>
                    )}
                    {qualities.status === 'error' && <span className="text-xs text-muted-foreground shrink-0">{s.noQualities}</span>}
                    {qualities.status === 'ok' && qualities.list.map((q) => (
                        <button
                            key={q.height}
                            onClick={() => pickQuality(qualityFor, q.height)}
                            className="shrink-0 flex items-baseline gap-1.5 px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 text-foreground text-xs font-semibold"
                        >
                            {q.height}p
                            {q.size > 0 && <span className="text-[10px] font-normal text-muted-foreground">{sizeLabel(q.size)}</span>}
                        </button>
                    ))}
                    <button className={clsx(iconBtn, 'ml-auto shrink-0')} onClick={() => setQualityFor(null)}>
                        <X className="w-4 h-4" />
                    </button>
                </div>
            )}

            {/* Pastille de téléchargement (comme sur mobile) */}
            {(first || nav.playlist) && !showHistory && (
                <div className="shrink-0 h-16 flex items-center gap-3 px-4 border-t border-border bg-secondary/40">
                    <div className="w-10 h-10 rounded-xl bg-blue-600/20 flex items-center justify-center shrink-0">
                        {first ? <Film className="w-5 h-5 text-blue-400" /> : <ListVideo className="w-5 h-5 text-blue-400" />}
                    </div>
                    <div className="flex-1 min-w-0">
                        <p className="text-sm font-semibold text-foreground truncate">{first ? (first.title || hostOf(first.url)) : s.playlistTitle}</p>
                        {toast ? (
                            // Confirmation à la place du sous-titre : la pastille ne bouge pas, pas de clic à côté.
                            <p className="text-[11px] text-emerald-300 flex items-center gap-1.5">
                                <Check className="w-3 h-3" /> {s.started} ·
                                <button
                                    onClick={() => { setToast(false); onShowDownloads(); }}
                                    className="font-bold underline underline-offset-2 hover:text-white"
                                >
                                    {s.see}
                                </button>
                            </p>
                        ) : first ? (
                            <p className="text-[11px] text-muted-foreground">
                                {s.kinds[first.kind]}{nav.detections.length > 1 ? ' · ' + s.detected(nav.detections.length) : ''}
                            </p>
                        ) : (
                            <p className="text-[11px] text-muted-foreground">{s.playlistSub}</p>
                        )}
                    </div>
                    {nav.playlist && (
                        <button
                            onClick={() => nav.playlist && onOpenPlaylist(nav.playlist)}
                            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold transition-colors shrink-0"
                        >
                            <ListVideo className="w-3.5 h-3.5" /> {s.playlist}
                        </button>
                    )}
                    {first && <DetectionButtons d={first} />}
                    {nav.detections.length > 1 && (
                        <button className={iconBtn} onClick={() => setExpanded((v) => !v)}>
                            {expanded ? <ChevronDown className="w-4 h-4" /> : <ChevronUp className="w-4 h-4" />}
                        </button>
                    )}
                </div>
            )}

            {/* Confirmation (seulement s'il n'y a pas de pastille, ex. clic droit « Télécharger avec DoulGet ») */}
            {toast && !first && !nav.playlist && (
                <div className="shrink-0 h-11 flex items-center gap-3 px-4 bg-emerald-600/20 border-t border-emerald-500/30">
                    <Check className="w-4 h-4 text-emerald-400" />
                    <span className="text-sm text-emerald-200 flex-1">{s.started}</span>
                    <button
                        onClick={() => { setToast(false); onShowDownloads(); }}
                        className="text-xs font-bold text-emerald-300 hover:text-white px-3 py-1 rounded-md hover:bg-emerald-600/30"
                    >
                        {s.see}
                    </button>
                </div>
            )}
        </div>
    );
}
