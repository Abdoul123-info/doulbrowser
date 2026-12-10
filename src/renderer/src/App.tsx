import { useState, useEffect, useCallback } from 'react';
import { Sidebar, type Section } from './components/Sidebar';
import { Explorer } from './components/Explorer';
import { DownloadList } from './components/DownloadList';
import { SettingsModal } from './components/SettingsModal';
import { DownloadNotification } from './components/DownloadNotification';
import { NotificationManager } from './components/NotificationManager';
import { QualitySelector } from './components/QualitySelector';
import { AboutModal } from './components/AboutModal';
import { AdminModal } from './components/AdminModal';
import { LicenseGate } from './components/LicenseGate';
import { MP3ConverterModal } from './components/MP3ConverterModal';
import { VideoCompressorModal } from './components/VideoCompressorModal';
import { BatchDownloadModal } from './components/BatchDownloadModal';
import { BackgroundTasks } from './components/BackgroundTasks';
import { FeedbackModal } from './components/FeedbackModal';
import { ExtensionUpdateNotification } from './components/ExtensionUpdateNotification';
import { AnnounceBanner } from './components/AnnounceBanner';

export default function App() {
  const [activeFilter, setActiveFilter] = useState('all');
  // [v2.6.0] Interface unique comme DoulGet mobile : Explorer (navigateur) / Téléchargements / Fichiers
  const [section, setSection] = useState<Section>('explorer');
  const [activeCount, setActiveCount] = useState(0);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [isAboutOpen, setIsAboutOpen] = useState(false);
  const [isAdminOpen, setIsAdminOpen] = useState(false);
  const [isConverterOpen, setIsConverterOpen] = useState(false);
  const [isCompressorOpen, setIsCompressorOpen] = useState(false);
  const [isBatchOpen, setIsBatchOpen] = useState(false);
  const [externalBatchData, setExternalBatchData] = useState<any>(null);
  const [batchUrl, setBatchUrl] = useState<string | null>(null); // [v2.6.0] playlist ouverte depuis l'Explorer
  const [isFeedbackOpen, setIsFeedbackOpen] = useState(false);

  // Background Tasks State
  const [minimizedTasks, setMinimizedTasks] = useState<Record<string, { status: string; progress: number }>>({});

  const [isActivated, setIsActivated] = useState<boolean | null>(null);

  const checkActivation = async () => {
    try {
      const status = await window.api.getLicenseStatus();
      setIsActivated(status.isActivated);
    } catch (error) {
      console.error('Failed to check license status:', error);
      setIsActivated(false);
    }
  };

  useEffect(() => {
    checkActivation();

    // [v1.9.30] Listen for remote deactivation (Heartbeat or System Admin)
    window.api.onLicenseDeactivated((_event, reason) => {
      alert(reason);
      setIsActivated(false);
    });

    // [v2.5.0] Licence retrouvée sur le serveur (réinstallation de DoulGet ou de
    // Windows) : on ouvre l'application sans faire retaper la clé au client.
    window.api.onLicenseRestored(() => {
      setIsActivated(true);
    });

    // [v1.9.34] Heartbeat for Online status (every 2 minutes)
    const heartbeat = setInterval(() => {
      window.api.pingLicense();
    }, 2 * 60 * 1000);
    window.api.pingLicense();

    // [v1.6.1] Auto-trigger feedback after 5th completed download
    // [v2.6.0] Une seule fois pour de bon : les marques sont relues a chaque fin de
    // telechargement (avant, la fenetre revenait a chaque fichier tant que l'appli
    // restait ouverte). Pas de verification en ligne : la RLS de `feedback` interdit
    // la lecture, elle repondait toujours « pas encore envoye ».
    window.api.onDownloadComplete(() => {
      if (localStorage.getItem('dg_feedback_shown') === 'true' ||
          localStorage.getItem('dg_feedback_submitted') === 'true') return;
      const downloadCount = parseInt(localStorage.getItem('dg_completed_count') || '0', 10) + 1;
      localStorage.setItem('dg_completed_count', String(downloadCount));
      if (downloadCount >= 5) {
        localStorage.setItem('dg_feedback_shown', 'true');
        setIsFeedbackOpen(true);
      }
    });

    // [v1.5.1] Catch batch downloads from extension
    window.api.onExternalBatch((_event, data) => {
      console.log('📥 Received external batch:', data);
      setExternalBatchData(data);
      setIsBatchOpen(true);
    });

    return () => clearInterval(heartbeat);
  }, []);


  // [v2.4.2] FIX boucle "Maximum update depth exceeded":
  // 1) useCallback -> identité stable (avant: nouvelle fonction à chaque rendu,
  //    or les modals ont onReportState dans les deps de leur useEffect)
  // 2) bail-out si l'état est identique -> même référence, pas de re-rendu
  const handleTaskStateUpdate = useCallback((type: string, state: { status: string; progress: number }) => {
    setMinimizedTasks(prev => {
      const cur = prev[type];
      if (cur && cur.status === state.status && cur.progress === state.progress) return prev;
      return { ...prev, [type]: state };
    });
  }, []);

  const reportConverterState = useCallback(
    (s: { status: string; progress: number }) => handleTaskStateUpdate('converter', s),
    [handleTaskStateUpdate]
  );
  const reportCompressorState = useCallback(
    (s: { status: string; progress: number }) => handleTaskStateUpdate('compressor', s),
    [handleTaskStateUpdate]
  );

  // Le moteur du navigateur est dessiné par-dessus l'interface : on le cache quand une fenêtre s'ouvre.
  const overlayOpen = isSettingsOpen || isAboutOpen || isAdminOpen || isConverterOpen || isCompressorOpen ||
    isBatchOpen || isFeedbackOpen;

  return (
    <>
      {isActivated === false ? (
        <LicenseGate
          onActivated={() => setIsActivated(true)}
          onAdminClick={() => setIsAdminOpen(true)}
        />
      ) : (
        <div className="flex h-screen bg-background text-foreground font-sans antialiased selection:bg-blue-500/30">
          <Sidebar
            section={section}
            onOpenExplorer={() => setSection('explorer')}
            activeCount={activeCount}
            activeFilter={activeFilter}
            onFilterChange={(f) => { setActiveFilter(f); setSection('downloads'); }}
            onSettingsClick={() => setIsSettingsOpen(true)}
            onAboutClick={() => setIsAboutOpen(true)}
            onAdminClick={() => setIsAdminOpen(true)}
            onConverterClick={() => setIsConverterOpen(true)}
            onCompressorClick={() => setIsCompressorOpen(true)}
            onBatchClick={() => setIsBatchOpen(true)}
            onFeedbackClick={() => setIsFeedbackOpen(true)}
          />
          {/* Les deux vues restent montées (téléchargements suivis, page web gardée) ; seule l'une est visible. */}
          <div className={section === 'explorer' ? 'flex-1 flex min-w-0' : 'hidden'}>
            <Explorer
              active={section === 'explorer' && !overlayOpen}
              onShowDownloads={() => { setActiveFilter('all'); setSection('downloads'); }}
              onOpenPlaylist={(url) => { setExternalBatchData(null); setBatchUrl(url); setIsBatchOpen(true); }}
            />
          </div>
          <div className={section === 'downloads' ? 'flex-1 flex min-w-0' : 'hidden'}>
            <DownloadList filter={activeFilter} onActiveCountChange={setActiveCount} />
          </div>
          <SettingsModal
            isOpen={isSettingsOpen}
            onClose={() => setIsSettingsOpen(false)}
          />
          <AboutModal
            isOpen={isAboutOpen}
            onClose={() => setIsAboutOpen(false)}
          />
          <DownloadNotification />
          <NotificationManager />
          <QualitySelector />
          <MP3ConverterModal
            isOpen={isConverterOpen}
            onClose={() => {
              setIsConverterOpen(false);
              setMinimizedTasks(prev => { const n = { ...prev }; delete n.converter; return n; });
            }}
            isMinimized={!!minimizedTasks.converter && !isConverterOpen}
            onMinimize={() => setIsConverterOpen(false)}
            onReportState={reportConverterState}
          />
          <VideoCompressorModal
            isOpen={isCompressorOpen}
            onClose={() => {
              setIsCompressorOpen(false);
              setMinimizedTasks(prev => { const n = { ...prev }; delete n.compressor; return n; });
            }}
            isMinimized={!!minimizedTasks.compressor && !isCompressorOpen}
            onMinimize={() => setIsCompressorOpen(false)}
            onReportState={reportCompressorState}
          />
          <BatchDownloadModal
            isOpen={isBatchOpen}
            onClose={() => {
              setIsBatchOpen(false);
              setExternalBatchData(null);
              setBatchUrl(null);
            }}
            externalData={externalBatchData}
            initialUrl={batchUrl}
          />
          <FeedbackModal
            isOpen={isFeedbackOpen}
            onClose={() => setIsFeedbackOpen(false)}
          />

          <BackgroundTasks
            tasks={Object.entries(minimizedTasks)
              .filter(([id, s]) => {
                const isModalOpen = (id === 'converter' && isConverterOpen) ||
                  (id === 'compressor' && isCompressorOpen) ||
                  (id === 'batch' && isBatchOpen);
                return s.status !== 'idle' && !isModalOpen;
              })
              .map(([id, s]) => ({
                id: id as any,
                title: id,
                progress: s.progress,
                status: s.status as any
              }))
            }
            onRestore={(type) => {
              if (type === 'converter') setIsConverterOpen(true);
              if (type === 'compressor') setIsCompressorOpen(true);
              if (type === 'batch') setIsBatchOpen(true);
            }}
            onClose={(type) => {
              setMinimizedTasks(prev => { const n = { ...prev }; delete n[type]; return n; });
            }}
          />
          <ExtensionUpdateNotification />
          <AnnounceBanner />
        </div>
      )}

      {/* AdminModal is always available in the DOM to be opened via hidden triggers */}
      <AdminModal
        isOpen={isAdminOpen}
        onClose={() => setIsAdminOpen(false)}
      />
    </>
  );
}
