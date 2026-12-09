import { Download, Clock, Trash2, LayoutGrid, Settings, Info, Sparkles, Music, Minimize2, ListTodo, Star, Compass, FolderOpen, Loader2, PanelLeftClose, PanelLeftOpen } from 'lucide-react';
import { useState, useEffect } from 'react';
import clsx from 'clsx';
import { useTranslation } from '../utils/i18n';

export type Section = 'explorer' | 'downloads';

type SidebarProps = {
    section: Section;
    onOpenExplorer: () => void;
    activeCount: number;
    activeFilter: string;
    onFilterChange: (filter: string) => void;
    onSettingsClick: () => void;
    onAboutClick: () => void;
    onAdminClick: () => void;
    onConverterClick: () => void;
    onCompressorClick: () => void;
    onBatchClick: () => void;
    onFeedbackClick: () => void; // [v1.6.1]
};

export function Sidebar({ section, onOpenExplorer, activeCount, activeFilter, onFilterChange, onSettingsClick, onAboutClick, onAdminClick, onConverterClick, onCompressorClick, onBatchClick, onFeedbackClick }: SidebarProps) {
    const { t } = useTranslation();
    const [logoClicks, setLogoClicks] = useState(0);
    const [version, setVersion] = useState('...');
    const [updateInfo, setUpdateInfo] = useState<{ available: boolean, url?: string, hash?: string, dismissed?: boolean } | null>(null);
    const [updateStatus, setUpdateStatus] = useState<'idle' | 'downloading' | 'ready' | 'error'>('idle');
    const [updateProgress, setUpdateProgress] = useState(0);
    // [v2.6.0] Barre repliable en colonne d'icones (bouton ou Ctrl+B), choix retenu.
    const [collapsed, setCollapsed] = useState(() => localStorage.getItem('dg_sidebar_collapsed') === 'true');
    useEffect(() => {
        localStorage.setItem('dg_sidebar_collapsed', String(collapsed));
    }, [collapsed]);
    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            if (e.ctrlKey && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'b') {
                e.preventDefault();
                setCollapsed(c => !c);
            }
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, []);

    useEffect(() => {
        // Get actual version
        window.api.getAppVersion().then(v => setVersion(v));

        // Initial update check
        checkUpdates();

        // Check for updates every 4 hours
        const interval = setInterval(checkUpdates, 4 * 60 * 60 * 1000);

        // [v1.6.0] Auto-update listeners
        window.api.onUpdateProgress((_e, progress) => {
            setUpdateProgress(progress);
            setUpdateStatus('downloading');
        });
        window.api.onUpdateReady(() => {
            setUpdateProgress(100);
            setUpdateStatus('ready');
        });
        window.api.onUpdateError((_e, err) => {
            console.error('[Update] Error:', err);
            setUpdateStatus('error');
        });

        return () => clearInterval(interval);
    }, []);

    const checkUpdates = async () => {
        try {
            const res = await window.api.checkAppUpdate();
            if (res.updateAvailable) {
                setUpdateInfo({ available: true, url: res.downloadUrl, hash: res.updateHash });
            }
        } catch (e) {
            console.warn('[Update] Check failed:', e);
        }
    };

    const handleStartUpdate = async () => {
        if (!updateInfo?.url || !updateInfo?.hash) return;
        setUpdateStatus('downloading');
        setUpdateProgress(0);
        await window.api.startAppUpdate(updateInfo.url, updateInfo.hash);
    };

    const handleInstallUpdate = async () => {
        await window.api.installAppUpdate();
    };

    const handleLogoClick = () => {
        const newCount = logoClicks + 1;
        setLogoClicks(newCount);

        if (newCount >= 5) {
            onAdminClick();
            setLogoClicks(0);
        }

        // Reset clicks after 2 seconds of inactivity
        setTimeout(() => setLogoClicks(0), 2000);
    };

    // [v2.6.0] Trois entrées principales comme DoulGet mobile : Explorer, Téléchargements, Fichiers.
    // Les filtres de la liste deviennent des sous-entrées de « Téléchargements ».
    const subItems = [
        { id: 'all', label: t.sidebar.allDownloads, icon: LayoutGrid },
        { id: 'downloading', label: t.sidebar.downloading, icon: Loader2 },
        { id: 'queued', label: t.sidebar.queued, icon: Clock },
        { id: 'trash', label: t.sidebar.trash, icon: Trash2 },
    ];
    const inDownloads = section === 'downloads' && activeFilter !== 'finished';
    const inFiles = section === 'downloads' && activeFilter === 'finished';
    const mainBtn = (on: boolean) => clsx(
        "w-full flex items-center gap-3 py-2.5 rounded-xl transition-all text-sm font-semibold relative",
        collapsed ? "justify-center px-0" : "px-4",
        on ? "bg-blue-600 text-white shadow-lg shadow-blue-900/20" : "text-muted-foreground hover:bg-white/5 hover:text-foreground"
    );

    const toolBtn = clsx(
        "w-full flex items-center gap-3 py-2.5 rounded-xl transition-all text-sm font-medium text-muted-foreground hover:bg-white/5 hover:text-foreground group",
        collapsed ? "justify-center px-0" : "px-4"
    );
    const footBtn = (extra: string) => clsx(
        "w-full flex items-center gap-3 py-2 rounded-lg transition-all text-xs font-medium",
        collapsed ? "justify-center px-0" : "px-3",
        extra
    );

    return (
        <div className={clsx(
            "bg-secondary/30 h-screen flex flex-col border-r border-border backdrop-blur-md shrink-0 transition-[width] duration-200 overflow-hidden",
            collapsed ? "w-16" : "w-64"
        )}>
            {/* Header / Logo */}
            {collapsed ? (
                <div className="pt-5 pb-2 flex justify-center">
                    <button
                        onClick={() => setCollapsed(false)}
                        title={t.sidebarExtra.expandSidebar}
                        aria-label={t.sidebarExtra.expandSidebar}
                        className="w-9 h-9 rounded-lg flex items-center justify-center text-muted-foreground hover:bg-white/5 hover:text-foreground transition-colors"
                    >
                        <PanelLeftOpen className="w-5 h-5" />
                    </button>
                </div>
            ) : (
            <div className="p-6 pb-2 relative">
                <button
                    onClick={() => setCollapsed(true)}
                    title={t.sidebarExtra.collapseSidebar}
                    aria-label={t.sidebarExtra.collapseSidebar}
                    className="absolute top-6 right-4 w-8 h-8 rounded-lg flex items-center justify-center text-muted-foreground hover:bg-white/5 hover:text-foreground transition-colors"
                >
                    <PanelLeftClose className="w-4 h-4" />
                </button>
                <h1
                    onClick={handleLogoClick}
                    className="text-2xl font-black bg-gradient-to-br from-blue-400 via-indigo-400 to-purple-500 bg-clip-text text-transparent cursor-default select-none active:scale-95 transition-all tracking-tight"
                >
                    DoulGet
                </h1>
                <p className="text-[10px] text-muted-foreground font-mono opacity-40 mt-1 uppercase tracking-widest px-0.5">Professional Edition</p>
            </div>
            )}

            {/* Scrollable Navigation */}
            <nav className={clsx("flex-1 py-4 overflow-y-auto overflow-x-hidden space-y-8 custom-scrollbar", collapsed ? "px-2" : "px-3")}>

                {/* Primary Navigation Group */}
                <div className="space-y-1">
                    {collapsed ? <div className="mx-3 mb-2 border-t border-white/5" /> : <p className="px-4 text-[10px] font-bold text-muted-foreground/50 uppercase tracking-widest mb-2">{t.sidebarExtra.navGroup}</p>}

                    <button onClick={onOpenExplorer} className={mainBtn(section === 'explorer')} title={collapsed ? t.sidebarExtra.explorer : undefined}>
                        <Compass className={clsx("w-4 h-4", section === 'explorer' ? "text-white" : "text-blue-400/70")} />
                        {!collapsed && t.sidebarExtra.explorer}
                    </button>

                    <button onClick={() => onFilterChange(inDownloads ? activeFilter : 'all')} className={mainBtn(inDownloads)} title={collapsed ? t.sidebarExtra.downloads : undefined}>
                        <Download className={clsx("w-4 h-4", inDownloads ? "text-white" : "text-blue-400/70")} />
                        {!collapsed && <span className="flex-1 text-left">{t.sidebarExtra.downloads}</span>}
                        {activeCount > 0 && (
                            <span className={clsx(
                                "min-w-[20px] h-5 px-1.5 rounded-full text-[10px] font-bold flex items-center justify-center",
                                collapsed && "absolute -top-1 right-0 min-w-[16px] h-4 px-1 text-[9px]",
                                inDownloads ? "bg-white text-blue-700" : "bg-blue-600 text-white"
                            )}>{activeCount}</span>
                        )}
                    </button>
                    {inDownloads && !collapsed && (
                        <div className="ml-6 pl-3 border-l border-white/10 space-y-0.5 py-1">
                            {subItems.map((item) => (
                                <button
                                    key={item.id}
                                    onClick={() => onFilterChange(item.id)}
                                    className={clsx(
                                        "w-full flex items-center gap-2.5 px-3 py-1.5 rounded-lg transition-all text-xs font-medium",
                                        activeFilter === item.id ? "bg-white/10 text-foreground" : "text-muted-foreground hover:bg-white/5 hover:text-foreground"
                                    )}
                                >
                                    <item.icon className="w-3.5 h-3.5 text-blue-400/70" />
                                    {item.label}
                                </button>
                            ))}
                        </div>
                    )}

                    <button onClick={() => onFilterChange('finished')} className={mainBtn(inFiles)} title={collapsed ? t.sidebarExtra.files : undefined}>
                        <FolderOpen className={clsx("w-4 h-4", inFiles ? "text-white" : "text-blue-400/70")} />
                        {!collapsed && t.sidebarExtra.files}
                    </button>
                </div>

                {/* Tools Group */}
                <div className="space-y-1">
                    {collapsed ? <div className="mx-3 mb-2 border-t border-white/5" /> : <p className="px-4 text-[10px] font-bold text-muted-foreground/50 uppercase tracking-widest mb-2">{t.sidebarExtra.toolsGroup}</p>}

                    {/* Batch Downloader */}
                    <button
                        onClick={onBatchClick}
                        title={collapsed ? t.sidebarExtra.batch : undefined}
                        className={toolBtn}
                    >
                        <div className="w-8 h-8 rounded-lg bg-blue-500/10 flex items-center justify-center group-hover:bg-blue-500/20 transition-colors">
                            <ListTodo className="w-4 h-4 text-blue-400" />
                        </div>
                        {!collapsed && t.sidebarExtra.batch}
                    </button>

                    {/* Convertisseur MP3 */}
                    <button
                        onClick={onConverterClick}
                        title={collapsed ? t.sidebarExtra.converter : undefined}
                        className={toolBtn}
                    >
                        <div className="w-8 h-8 rounded-lg bg-indigo-500/10 flex items-center justify-center group-hover:bg-indigo-500/20 transition-colors">
                            <Music className="w-4 h-4 text-indigo-400" />
                        </div>
                        {!collapsed && t.sidebarExtra.converter}
                    </button>

                    {/* Compresseur Vidéo */}
                    <button
                        onClick={onCompressorClick}
                        title={collapsed ? t.sidebarExtra.compressor : undefined}
                        className={toolBtn}
                    >
                        <div className="w-8 h-8 rounded-lg bg-pink-500/10 flex items-center justify-center group-hover:bg-pink-500/20 transition-colors">
                            <Minimize2 className="w-4 h-4 text-pink-400" />
                        </div>
                        {!collapsed && t.sidebarExtra.compressor}
                    </button>
                </div>
            </nav>

            {/* Bottom Footer Section */}
            <div className={clsx("border-t border-white/5 bg-black/10 backdrop-blur-xl", collapsed ? "p-2" : "p-3")}>

                {/* Update Available Banner (Floating above footer if needed) */}
                {updateInfo?.available && !updateInfo?.dismissed && collapsed && (
                    <button
                        onClick={() => setCollapsed(false)}
                        title={t.sidebarExtra.updateAvailable}
                        className="w-full mb-2 py-2 rounded-lg bg-blue-600/20 text-blue-300 flex items-center justify-center"
                    >
                        <Sparkles className="w-4 h-4 animate-pulse" />
                    </button>
                )}
                {updateInfo?.available && !updateInfo?.dismissed && !collapsed && (
                    <div className="mb-3 px-1">
                        {updateStatus === 'idle' && (
                            <div className="relative group/update">
                                <button
                                    onClick={handleStartUpdate}
                                    className="w-full bg-blue-600 hover:bg-blue-500 text-white text-[10px] font-bold py-2 rounded-lg shadow-lg flex items-center justify-center gap-1.5 transition-all"
                                >
                                    <Sparkles className="w-3 h-3 animate-pulse" />
                                    {t.sidebarExtra.updateAvailable}
                                </button>
                                <button
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        setUpdateInfo(prev => prev ? { ...prev, dismissed: true } : null);
                                    }}
                                    className="absolute -top-1 -right-1 w-4 h-4 bg-muted rounded-full flex items-center justify-center text-[8px] hover:bg-destructive hover:text-white transition-colors border border-border cursor-pointer shadow-sm"
                                >
                                    ✕
                                </button>
                            </div>
                        )}
                        {updateStatus === 'downloading' && (
                            <div className="rounded-lg bg-blue-900/30 border border-blue-500/30 p-2">
                                <div className="text-[9px] text-blue-300 font-bold mb-1.5 flex justify-between uppercase">
                                    <span>{t.sidebarExtra.updateDownloading}</span>
                                    <span>{updateProgress}%</span>
                                </div>
                                <div className="w-full h-1 bg-blue-900/50 rounded-full overflow-hidden">
                                    <div
                                        className="h-full bg-blue-400 rounded-full transition-all duration-300"
                                        style={{ width: `${updateProgress}%` }}
                                    />
                                </div>
                            </div>
                        )}
                        {updateStatus === 'ready' && (
                            <button
                                onClick={handleInstallUpdate}
                                className="w-full bg-green-600 hover:bg-green-500 text-white text-[10px] font-bold py-2.5 rounded-lg shadow-lg flex items-center justify-center gap-1.5 animate-bounce shadow-green-900/20"
                            >
                                <Sparkles className="w-3.5 h-3.5" />
                                {t.sidebarExtra.updateReady}
                            </button>
                        )}
                        {updateStatus === 'error' && (
                            <button
                                onClick={handleStartUpdate}
                                className="w-full bg-destructive/20 hover:bg-destructive/30 text-destructive text-[10px] font-bold py-2 rounded-lg border border-destructive/30 flex flex-col items-center justify-center gap-0.5 transition-all"
                            >
                                <span>{t.sidebarExtra.updateError || 'Échec du téléchargement'}</span>
                                <span className="opacity-70 font-normal uppercase text-[8px]">Réessayer</span>
                            </button>
                        )}
                    </div>
                )}

                {/* Secondary Actions Group */}
                <div className="flex flex-col gap-0.5">
                    {/* Settings */}
                    <button
                        onClick={onSettingsClick}
                        title={collapsed ? t.sidebar.settings : undefined}
                        className={footBtn("text-muted-foreground hover:bg-white/5 hover:text-foreground")}
                    >
                        <Settings className="w-4 h-4 text-muted-foreground/60" />
                        {!collapsed && t.sidebar.settings}
                    </button>

                    {/* About */}
                    <button
                        onClick={onAboutClick}
                        title={collapsed ? (t.sidebar.about || 'À propos') : undefined}
                        className={footBtn("text-muted-foreground hover:bg-white/5 hover:text-foreground")}
                    >
                        <Info className="w-4 h-4 text-muted-foreground/60" />
                        {!collapsed && (t.sidebar.about || 'À propos')}
                    </button>

                    {/* Feedback */}
                    <button
                        onClick={onFeedbackClick}
                        title={collapsed ? t.sidebarExtra.feedback : undefined}
                        className={footBtn("text-yellow-500/60 hover:text-yellow-400 hover:bg-yellow-500/5")}
                    >
                        <Star className="w-4 h-4" />
                        {!collapsed && t.sidebarExtra.feedback}
                    </button>
                </div>

                {/* Version Info */}
                {!collapsed && <div className="mt-2 pt-2 border-t border-white/5 flex items-center justify-between px-3">
                    <span className="text-[10px] text-muted-foreground/30 font-mono tracking-widest">BUILD 2026</span>
                    <span className="text-[10px] text-muted-foreground/50 font-mono font-bold">v{version}</span>
                </div>}
            </div>
        </div>
    );
}
