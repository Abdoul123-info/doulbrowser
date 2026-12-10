// DoulGet - script de page (version Chrome Web Store)
// Repere les videos et les fichiers de la page et les envoie a l'application
// DoulGet pour Windows, seulement quand l'utilisateur clique sur un bouton.
// Ne fonctionne pas sur YouTube (exclu dans le manifeste et ici).

(function () {
    const EXCLUDED_HOSTS = ['youtube.com', 'youtu.be', 'youtube-nocookie.com'];
    const host = location.hostname.toLowerCase();
    if (EXCLUDED_HOSTS.some(h => host === h || host.endsWith('.' + h))) return;

    function isContextValid() {
        try {
            return typeof chrome !== 'undefined' && chrome.runtime && !!chrome.runtime.id;
        } catch(e) { return false; }
    }

    function dgetMessage(key, fallback = '') {
        try {
            if (typeof chrome !== 'undefined' && chrome.i18n) {
                return chrome.i18n.getMessage(key) || fallback;
            }
        } catch (e) {}
        return fallback;
    }

    const videoUrlMap = new WeakMap(); 

    if (isContextValid() && chrome.runtime.onMessage) {
        chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
            if (request.action === 'videoCaptured') {
                const allVideos = findAllVideos();
                console.log(`🔍 Found ${allVideos.length} video elements`);
                // On n'attribue l'URL capturée qu'à la vidéo qui la joue RÉELLEMENT.
                // Avant, la même url était écrite sur TOUS les <video> : sur un feed qui
                // précharge (TikTok), la dernière capture est celle de la vidéo suivante,
                // donc toutes les vidéos — y compris celle regardée — se retrouvaient
                // associées à la vidéo d'après (téléchargement de la mauvaise vidéo).
                // Page à vidéo unique : l'attribution reste évidente, on la conserve.
                allVideos.forEach(video => {
                    const src = video.currentSrc || video.src || '';
                    const owns = (src && src === request.url) || allVideos.length === 1;
                    const prev = videoUrlMap.get(video) || {};
                    videoUrlMap.set(video, {
                        cdnUrl: owns ? request.url : prev.cdnUrl,
                        // En-têtes (Cookie/Referer/UA) : valables pour tout le site,
                        // on les garde même quand l'url ne concerne pas cette vidéo.
                        headers: request.headers,
                        capturedAt: Date.now()
                    });
                    if (owns) console.log('📹 Mapped video to CDN:', request.url.substring(0, 60));
                });
                
                // Fichier detecte par le service worker : proposer la petite fenetre
                if (request.showImmediate || request.action === 'requestShowBar') {
                    if (window === window.top) {
                        showFloatingCapture(request.url, request.filename || 'download', request.headers || {});
                    }
                }
                if (allVideos.length === 0 || request.filename) {
                    console.log('📦 Triggering floating capture bar for:', request.filename || request.url);
                    showFloatingCapture(request.url, request.filename, request.headers);
                }
            }
            if (request.action === 'detectVideo') {
                // [TikTok] Sur le feed "Pour toi", location.href = tiktok.com/foryou (pas
                // une vidéo précise). On résout dans l'ordre :
                //   1) l'URL de page si c'est déjà une vidéo précise (/@x/video/id) -> yt-dlp
                //   2) le flux CDN capturé de la vidéo active (sniffé par background.js) -> direct
                //   3) repli: location.href (comportement historique)
                (async () => {
                    let url = getActiveTikTokVideoUrl();
                    let headers = {};
                    let via = 'page-url';
                    const onTikTok = location.hostname.includes('tiktok.com');
                    if (!url) {
                        const active = getMostActiveVideo();
                        const mapped = active && videoUrlMap.get(active);
                        console.log('[DoulGet detectVideo] activeVideo=', !!active, ' mappedCdn=', mapped && mapped.cdnUrl ? mapped.cdnUrl.substring(0, 70) : null);
                        // Sur TikTok, le flux de la vidéo ACTIVE elle-même prime : les
                        // caches ci-dessous retiennent la dernière url capturée, qui est
                        // celle de la vidéo PRÉCHARGÉE (suivante) — voir videoCaptured.
                        if (onTikTok && active) {
                            const elemSrc = active.currentSrc || active.src || '';
                            if (/^https?:/i.test(elemSrc)) { url = elemSrc; via = 'active-element-src'; }
                        }
                        if (!url && mapped && mapped.cdnUrl) { url = mapped.cdnUrl; headers = mapped.headers || {}; via = 'videoUrlMap-cdn'; }
                        // Jamais de cache global sur TikTok : il désignerait la suivante.
                        if (!url && !onTikTok) {
                            try {
                                const res = await chrome.runtime.sendMessage({ action: 'getCachedVideoUrl' });
                                console.log('[DoulGet detectVideo] getCachedVideoUrl ->', res);
                                if (res && res.success && res.url) { url = res.url; headers = res.headers || {}; via = 'getCachedVideoUrl-cdn'; }
                            } catch (e) { console.log('[DoulGet detectVideo] getCachedVideoUrl error', e); }
                        }
                    }
                    if (!url) { url = location.href; via = 'fallback-location'; }
                    console.log('[DoulGet detectVideo] FINAL url=', url, ' via=', via);
                    chrome.runtime.sendMessage({ action: 'sendDownload', url: url, filename: document.title || 'video', type: 'video/mp4', headers: { ...headers, 'Referer': location.href } }, (res) => {
                        sendResponse({ success: !!(res && res.success) });
                    });
                })();
                return true;
            }
        });
    }

    function findAllVideos() {
        const videos = new Set();
        document.querySelectorAll('video').forEach(v => videos.add(v));
        document.querySelectorAll('*').forEach(el => { if (el.shadowRoot) el.shadowRoot.querySelectorAll('video').forEach(v => videos.add(v)); });
        try {
            document.querySelectorAll('iframe').forEach(iframe => {
                try {
                    const iframeDoc = iframe.contentDocument || iframe.contentWindow.document;
                    if (iframeDoc) iframeDoc.querySelectorAll('video').forEach(v => videos.add(v));
                } catch (e) {}
            });
        } catch (e) {}

        return Array.from(videos).filter(v => {
            try {
                const rect = v.getBoundingClientRect();
                const style = window.getComputedStyle(v);
                const isVisible = rect.width > 10 && rect.height > 10 && style.display !== 'none' && style.visibility !== 'hidden' && v.isConnected;
                if (!isVisible) return false;
                return true;
            } catch (e) { return false; }
        });
    }

    // [TikTok] Retourne l'élément <video> le plus "actif" : en lecture et/ou le plus visible.
    function getMostActiveVideo() {
        try {
            const vh = window.innerHeight || document.documentElement.clientHeight || 0;
            let best = null, bestScore = -Infinity;
            document.querySelectorAll('video').forEach((v) => {
                const r = v.getBoundingClientRect();
                if (r.width < 50 || r.height < 50) return;
                const visible = Math.min(r.bottom, vh) - Math.max(r.top, 0);
                if (visible <= 0) return;
                const score = visible + (!v.paused ? 1e6 : 0);
                if (score > bestScore) { bestScore = score; best = v; }
            });
            return best;
        } catch (e) { return null; }
    }

    // [TikTok] Résout l'URL de PAGE d'une vidéo précise quand elle est disponible
    // (yt-dlp gère mieux ces URLs, sans watermark). Retourne null sur le feed
    // "Pour toi" -> l'appelant bascule alors sur le flux CDN capturé.
    function getActiveTikTokVideoUrl() {
        try {
            if (!location.hostname.includes('tiktok.com')) return null;

            // Déjà sur une page vidéo/photo précise -> l'URL courante est bonne.
            if (/\/(video|photo)\/\d+/.test(location.pathname)) return location.href;

            // Feed "Pour toi" : reconstruire l'URL canonique depuis l'<article> de la
            // vidéo active. L'ID est dans l'id du lecteur (xgwrapper-0-<id>) et le pseudo
            // dans le lien /@auteur du même article. Validé sur le DOM réel du feed :
            // il n'existe AUCUN lien /video/id direct, d'où l'ancienne résolution qui
            // échouait toujours.
            const active = getMostActiveVideo();
            if (!active) return null;
            const art = active.closest('article[data-e2e="recommend-list-item-container"]') || active.closest('article');
            if (!art) return null;
            const wrap = art.querySelector('[id^="xgwrapper-"]');
            const idMatch = wrap && wrap.id.match(/(\d{15,})/);
            const videoId = idMatch ? idMatch[1] : null;
            const authorA = art.querySelector('a[href^="/@"]');
            const authorMatch = authorA && (authorA.getAttribute('href') || '').match(/^\/(@[^/?]+)/);
            const author = authorMatch ? authorMatch[1] : null;
            if (author && videoId) {
                return `https://www.tiktok.com/${author}/video/${videoId}`;
            }
            return null;
        } catch (e) {
            return null;
        }
    }

    function findAllDownloadLinks() {
        const links = new Set();
        const extensions = ['pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'zip', 'rar', '7z', 'tar', 'gz', 'txt', 'csv', 'exe', 'dmg', 'apk', 'iso', 'msi', 'xz', 'bz2', 'epub', 'azw'];
        const extRegex = new RegExp(`\\.(${extensions.join('|')})(\\W|$)`, 'i');

        function scanNode(node) {
            if (!node) return;
            const elements = node.querySelectorAll ? node.querySelectorAll('a[href]') : [];
            elements.forEach(el => {
                try {
                    const href = el.href;
                    if (!href || (!href.startsWith('http') && !href.startsWith('/'))) return;
                    if (el.hasAttribute('download') || extRegex.test(href)) {
                        links.add(el);
                    }
                } catch (e) {}
            });
            if (node.querySelectorAll) {
                node.querySelectorAll('*').forEach(el => { if (el.shadowRoot) scanNode(el.shadowRoot); });
            }
            if (node === document) {
                document.querySelectorAll('iframe').forEach(iframe => {
                    try {
                        const iframeDoc = iframe.contentDocument || iframe.contentWindow.document;
                        if (iframeDoc) scanNode(iframeDoc);
                    } catch (e) {}
                });
            }
        }
        scanNode(document);
        return Array.from(links);
    }

    // Titre propre pour le nom du fichier : og:title, sinon <h1>, sinon titre de l'onglet.
    function getCleanTitle() {
        const isUsable = (t) => !!t && t.trim().length > 2;
        if (window !== window.top) {
            const t = document.querySelector('meta[property="og:title"]')?.content?.trim() || '';
            return isUsable(t) ? t : 'download';
        }
        let title = document.querySelector('meta[property="og:title"]')?.content?.trim() || '';
        if (!isUsable(title)) title = document.querySelector('h1')?.textContent?.trim() || '';
        if (!isUsable(title)) title = (document.title || '').trim();
        title = title.replace(/[<>:"/\\|?*]/g, ' ').replace(/\s+/g, ' ').trim().substring(0, 120);
        return title || 'download';
    }

    function setupVideoOverlays() {
        const url = location.href;
        const siteBlacklist = ['mail.google.com', 'gmail.com', 'outlook.live.com', 'outlook.office.com', 'mail.yahoo.com', 'docs.google.com', 'sheets.google.com', 'slides.google.com', 'drive.google.com', 'accounts.google.com', 'myaccount.google.com', 'web.whatsapp.com', 'web.telegram.org', 'notion.so', 'trello.com', 'slack.com', 'figma.com', 'canva.com'];
        if (siteBlacklist.some(site => url.includes(site))) return;

        const videos = findAllVideos();
        const downloadLinks = findAllDownloadLinks();
        videos.forEach(attachButton);
        downloadLinks.forEach(link => {
            try { attachLinkButton(link); } catch (e) {}
        });
    }

    function attachButton(video) {
        const isTopFrame = window === window.top;
        const currentUrl = location.href;
        const videoSrc = video.currentSrc || video.src;
        const isSocialSite = ['tiktok.com', 'instagram.com', 'facebook.com'].some(site => currentUrl.includes(site));
        if (isSocialSite && !isTopFrame) return;

        if (video.hasAttribute('data-doul-attached')) {
            const lastSrc = video.getAttribute('data-doul-last-url');
            const lastHref = video.getAttribute('data-doul-last-href');
            if ((lastSrc && lastSrc !== videoSrc) || (lastHref && lastHref !== currentUrl)) {
                if (video.doulContainer && video.doulContainer.innerText.includes('%')) return; 
                if (video.doulContainer) { video.doulContainer.remove(); video.doulContainer = null; }
                video.removeAttribute('data-doul-attached');
            } else return;
        }
        
        video.setAttribute('data-doul-attached', 'true');
        video.setAttribute('data-doul-last-url', videoSrc);
        video.setAttribute('data-doul-last-href', currentUrl);

        const allVideos = findAllVideos();
        document.querySelectorAll('.doul-download-container').forEach(cont => {
             if (!allVideos.some(v => v.doulContainer === cont)) cont.remove();
        });

        const container = document.createElement('div');
        video.doulContainer = container; 
        container.className = 'doul-download-container';
        // Le clic sur nos boutons ne doit pas atteindre la page (X ouvrait le post,
        // Pinterest mettait la video en pause).
        ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'touchstart', 'touchend'].forEach((type) => {
            container.addEventListener(type, (ev) => ev.stopPropagation());
        });

        const overlaidSites = ['facebook.com', 'fb.com', 'fb.watch', 'tiktok.com', 'instagram.com'];
        const isOverlaid = overlaidSites.some(s => location.href.includes(s));
        const posTop = isOverlaid ? 'auto' : '10px';
        const posBottom = isOverlaid ? '120px' : 'auto';

        container.style.cssText = `
            all: unset !important;
            position: absolute !important;
            top: ${posTop} !important;
            bottom: ${posBottom} !important;
            left: 10px !important;
            z-index: 2147483647 !important;
            display: inline-flex !important;
            flex-direction: row !important;
            flex-wrap: nowrap !important;
            align-items: center !important;
            justify-content: flex-start !important;
            gap: 10px !important;
            padding: 8px !important;
            border-radius: 12px !important;
            background: rgba(15, 23, 42, 0.7) !important;
            backdrop-filter: blur(10px) !important;
            -webkit-backdrop-filter: blur(10px) !important;
            border: 1px solid rgba(255, 255, 255, 0.1) !important;
            box-shadow: 0 8px 32px rgba(0, 0, 0, 0.5) !important;
            width: auto !important;
            height: auto !important;
            white-space: nowrap !important;
            pointer-events: auto !important;
            transition: all 0.3s cubic-bezier(0.4, 0, 0.2, 1) !important;
            opacity: 0.95 !important;
        `;

        function createActionButton(text, isAudio) {
            const btn = document.createElement('button');
            btn.innerHTML = text;
            btn.style.cssText = `
                all: unset !important;
                background: ${isAudio ? '#6366f1' : '#007AFF'} !important;
                color: #ffffff !important;
                border: none !important;
                padding: 6px 12px !important;
                border-radius: 6px !important;
                cursor: pointer !important;
                font-size: 12px !important;
                font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif !important;
                font-weight: 600 !important;
                box-shadow: 0 2px 6px rgba(0,0,0,0.3) !important;
                opacity: 0.98 !important;
                transition: all 0.2s ease !important;
                white-space: nowrap !important;
                display: inline-flex !important;
                flex-shrink: 0 !important;
                align-items: center !important;
                justify-content: center !important;
                gap: 5px !important;
                z-index: 2147483647 !important;
            `;
            btn.onmouseenter = () => btn.style.opacity = '1';
            btn.onmouseleave = () => btn.style.opacity = '0.98';
            btn.onclick = async (e) => {
                e.preventDefault(); e.stopPropagation();
                const currentUrl = location.href;
                let downloadUrl = null, cachedHeaders = {};
                // TikTok retiré d'ici : yt-dlp ne peut plus extraire ses pages (blocage
                // anti-bot), donc on passe par le flux CDN signé capturé + en-têtes,
                // téléchargé en direct côté app. Instagram RESTE ici : son CDN diffuse
                // en segments DASH (vidéo/audio séparés, byte-ranges) inutilisables en
                // direct -> l'URL de page via yt-dlp est la seule voie exploitable.
                const usePageUrlSites = ['facebook.com', 'fb.com', 'fb.watch', 'instagram.com'];
                // Pinterest diffuse l'image et le son separement (flux .cmfv/.cmfa) :
                // l'adresse de l'epingle permet a DoulGet de recuperer la video complete.
                const pinMatch = /(^|\.)pinterest\.[a-z.]+$/i.test(location.hostname) && location.pathname.match(/\/pin\/(\d+)/);
                // X : l'adresse du post (yt-dlp), trouvee dans l'article de la video.
                const onX = /(^|\.)(x|twitter)\.com$/i.test(location.hostname);
                let xStatusUrl = null;
                if (onX) {
                    const art = video.closest('article');
                    const timeLink = art && art.querySelector('a[href*="/status/"] time');
                    const a = timeLink ? timeLink.closest('a') : (art && art.querySelector('a[href*="/status/"]'));
                    const href = a ? a.href : (/\/status\/\d+/.test(location.pathname) ? location.href : '');
                    const m = href.match(/^https:\/\/(?:x|twitter)\.com\/[^/]+\/status\/\d+/i);
                    if (m) xStatusUrl = m[0];
                }
                if (pinMatch) {
                    downloadUrl = `${location.origin}/pin/${pinMatch[1]}/`;
                } else if (xStatusUrl) {
                    downloadUrl = xStatusUrl;
                } else if (usePageUrlSites.some(site => currentUrl.includes(site))) {
                    downloadUrl = currentUrl;
                } else if (currentUrl.includes('tiktok.com')) {
                    // [TikTok] N'utiliser QUE des sources attribuables à la vidéo ACTIVE.
                    // TikTok précharge la vidéo suivante ; or videoUrlMap et
                    // getCachedVideoUrl ne retiennent que la DERNIÈRE url capturée sur
                    // l'onglet — c'est-à-dire celle de la vidéo préchargée. Les utiliser
                    // ici téléchargeait systématiquement la vidéo d'après (ou celle
                    // encore après si TikTok précharge deux crans). On les EXCLUT donc
                    // du chemin TikTok : mieux vaut l'URL de page que la mauvaise vidéo.
                    const targetVideo = getMostActiveVideo() || video;
                    // URL canonique /@auteur/video/id EN PREMIER : yt-dlp y trouve un
                    // format COMPLET (vidéo + audio dans le même fichier) et sait
                    // préférer le H.264. Le flux CDN du lecteur, lui, est celui que le
                    // navigateur a négocié : souvent du H.265 « bytevc1 » (Windows ne le
                    // lit pas sans extension payante -> il fallait VLC) et parfois une
                    // piste vidéo SEULE (TikTok diffuse l'audio séparément) -> fichiers
                    // muets. Constaté par ffprobe sur les fichiers réellement obtenus.
                    downloadUrl = getActiveTikTokVideoUrl();
                    if (!downloadUrl) {
                        // Article introuvable (mise en page inattendue) : repli sur le
                        // flux de CETTE vidéo — imparfait, mais c'est bien la bonne vidéo.
                        const elemSrc = targetVideo.currentSrc || targetVideo.src || '';
                        if (/^https?:/i.test(elemSrc)) {
                            downloadUrl = elemSrc;
                            const m = videoUrlMap.get(targetVideo);
                            cachedHeaders = (m && m.headers) || {};
                        }
                    }
                    if (!downloadUrl) downloadUrl = currentUrl;
                } else {
                    let targetVideo = video;
                    if (!downloadUrl) {
                        const mapped = videoUrlMap.get(targetVideo);
                        if (mapped && mapped.cdnUrl) { downloadUrl = mapped.cdnUrl; cachedHeaders = mapped.headers || {}; }
                    }
                    if (!downloadUrl) {
                        try {
                            const res = await chrome.runtime.sendMessage({ action: 'getCachedVideoUrl' });
                            if (res && res.success && res.url) { downloadUrl = res.url; cachedHeaders = res.headers || {}; }
                        } catch (err) { }
                    }
                    if (!downloadUrl) downloadUrl = currentUrl;
                }
                try {
                    let cleanTitle = getCleanTitle();
                    // TikTok : le titre de page du feed est générique ("Regarde des vidéos
                    // tendance...") -> nommer d'après l'auteur + l'id de la vidéo active.
                    if (currentUrl.includes('tiktok.com')) {
                        const built = getActiveTikTokVideoUrl();
                        const mt = built && built.match(/@([^/]+)\/(?:video|photo)\/(\d+)/);
                        if (mt) cleanTitle = `TikTok @${mt[1]} ${mt[2]}`;
                    }
                    // Instagram : le titre de page est toujours générique ("Instagram") ->
                    // tous les fichiers s'appelleraient "Instagram.mp4" et se télescoperaient
                    // (l'app "reprend" l'ancien fichier -> vidéo corrompue). On nomme d'après
                    // l'ID du Reel/post pour garantir un nom unique par vidéo.
                    if (pinMatch) cleanTitle = `Pinterest ${pinMatch[1]}`;
                    const xm = xStatusUrl && xStatusUrl.match(/\/([^/]+)\/status\/(\d+)/);
                    if (xm) cleanTitle = `X @${xm[1]} ${xm[2]}`;
                    // Facebook : le titre de page vaut souvent juste « Facebook » -> tous les
                    // fichiers auraient le même nom. On nomme d'après l'id de la vidéo ou du reel.
                    if (currentUrl.includes('facebook.com') || currentUrl.includes('fb.watch')) {
                        const fm = currentUrl.match(/\/(?:reel|videos|watch\/live)\/(?:[^/?#]*\/)?(\d{6,})/) || currentUrl.match(/[?&]v=(\d{6,})/);
                        if (fm) cleanTitle = `Facebook ${fm[1]}`;
                        else if (/^facebook$/i.test(cleanTitle) || cleanTitle === 'download') cleanTitle = `Facebook ${Date.now()}`;
                    }
                    if (currentUrl.includes('instagram.com')) {
                        const im = currentUrl.match(/\/(?:reel|reels|p|tv)\/([A-Za-z0-9_-]+)/);
                        if (im) cleanTitle = `Instagram ${im[1]}`;
                    }
                    const filename = `${cleanTitle}${isAudio ? '.mp3' : '.mp4'}`;
                    btn.textContent = '...';
                    chrome.runtime.sendMessage({ action: 'sendDownload', url: downloadUrl, filename: filename, type: isAudio ? 'audio/mpeg' : 'video/mp4', audioOnly: isAudio, headers: { ...cachedHeaders, 'Referer': location.href } }, (response) => {
                        if (chrome.runtime.lastError || !response?.success) { btn.textContent = '⚠️ DoulGet ?'; btn.title = dgetMessage('statusDisconnected', 'DoulGet ne répond pas'); setTimeout(() => { btn.innerHTML = text; btn.title = ''; }, 4000); return; }
                        btn.textContent = '⏳'; btn.style.pointerEvents = 'none';
                        let lastPercentage = 0;
                        const poll = setInterval(() => {
                            if (!isContextValid()) { clearInterval(poll); return; }
                            chrome.runtime.sendMessage({ action: 'getDownloadStatus', url: downloadUrl, audioOnly: isAudio }, (res) => {
                                if (chrome.runtime.lastError || !res?.success) { if (lastPercentage > 95) complete(); return; }
                                const data = res.data;
                                if (data.status === 'completed') complete();
                                else if (data.status === 'downloading') { lastPercentage = Math.round(data.progress || 0); btn.textContent = `${lastPercentage}%`; }
                                else if (['error', 'cancelled'].includes(data.status)) { clearInterval(poll); btn.innerHTML = text; btn.style.pointerEvents = 'all'; }
                            });
                        }, 1000);
                        function complete() {
                            clearInterval(poll); btn.textContent = '✅'; btn.style.background = '#34C759 !important';
                            setTimeout(() => { btn.innerHTML = text; btn.style.background = (isAudio ? '#6366f1' : '#007AFF') + ' !important'; btn.style.pointerEvents = 'all'; }, 2000);
                        }
                    });
                } catch (e) { btn.textContent = '🔄'; }
            };
            return btn;
        }

        const btnVideo = createActionButton(dgetMessage('videoBtn', '🎬 Vidéo'), false);
        const btnAudio = createActionButton(dgetMessage('audioBtn', '🎵 Audio'), true);
        container.appendChild(btnVideo); container.appendChild(btnAudio);

        // [FIX Instagram] Le feed imbrique la vidéo très profondément : le conteneur
        // en position:absolute se cale sur un parent géant et finit HORS de l'écran
        // (elementFromPoint renvoie null), donc le clic tombe sur la vidéo (pause) au
        // lieu du bouton. On ancre le conteneur en position:fixed sur le rectangle réel
        // de la vidéo, attaché au body (échappe à tout contexte d'empilement), et on le
        // ré-actualise au défilement / redimensionnement.
        if (location.href.includes('instagram.com')) {
            container.setAttribute('data-doul-fixed', '1');
            container.style.setProperty('position', 'fixed', 'important');
            container.style.setProperty('bottom', 'auto', 'important');
            container.style.setProperty('top', '-9999px', 'important');
            container.style.setProperty('left', '-9999px', 'important');
            document.body.appendChild(container);
            const reposition = () => {
                if (!document.body.contains(container)) return false;
                const vr = video.getBoundingClientRect();
                const onScreen = vr.width > 40 && vr.height > 40 && vr.bottom > 60 && vr.top < window.innerHeight - 60;
                if (!onScreen) { container.style.setProperty('display', 'none', 'important'); return true; }
                container.style.setProperty('display', 'inline-flex', 'important');
                const ch = container.offsetHeight || 44;
                let topPx = Math.min(vr.bottom - ch - 16, window.innerHeight - ch - 8);
                topPx = Math.max(8, topPx);
                const leftPx = Math.max(8, vr.left + 12);
                container.style.setProperty('top', topPx + 'px', 'important');
                container.style.setProperty('left', leftPx + 'px', 'important');
                return true;
            };
            reposition();
            const rid = setInterval(() => { if (!reposition()) clearInterval(rid); }, 300);
            window.addEventListener('scroll', reposition, true);
            window.addEventListener('resize', reposition);
            video.addEventListener('loadstart', () => {
                btnVideo.innerHTML = dgetMessage('videoBtn', '🎬 Vidéo');
                btnAudio.innerHTML = dgetMessage('audioBtn', '🎵 Audio');
            });
            return;
        }

        let parentContainer = null;
        {
            let candidate = video.parentElement;
            for (let i = 0; i < 10 && candidate && candidate !== document.body; i++) {
                const cRect = candidate.getBoundingClientRect();
                if (cRect.width >= 200 && cRect.height >= 100) { parentContainer = candidate; break; }
                candidate = candidate.parentElement;
            }
        }
        if (!parentContainer) parentContainer = video.parentElement || document.body;
        if (window.getComputedStyle(parentContainer).position === 'static') parentContainer.style.setProperty('position', 'relative', 'important');

        const existing = parentContainer.querySelector('.doul-download-container');
        if (existing) {
             if (video.doulContainer !== existing) {
                 if (video.doulContainer && video.doulContainer.parentNode) video.doulContainer.remove();
                 video.doulContainer = existing;
             }
             return;
        }
        parentContainer.appendChild(container);
        video.addEventListener('loadstart', () => { 
            btnVideo.innerHTML = dgetMessage('videoBtn', '🎬 Vidéo'); 
            btnAudio.innerHTML = dgetMessage('audioBtn', '🎵 Audio'); 
        });
    }

    function attachLinkButton(link) {
        if (link.hasAttribute('data-doul-attached')) return;
        link.setAttribute('data-doul-attached', 'true');
        const btn = document.createElement('button');
        btn.innerHTML = '⬇️';
        btn.style.cssText = 'all:unset;display:inline-flex;align-items:center;justify-content:center;width:20px;height:20px;margin:0 5px;background:#007AFF;color:white;border-radius:4px;cursor:pointer;font-size:10px;vertical-align:middle;z-index:100';
        btn.onclick = (e) => {
            e.preventDefault(); e.stopPropagation();
            btn.textContent = '⏳';
            const filename = (link.textContent || 'download').trim().substring(0, 50);
            chrome.runtime.sendMessage({ action: 'sendDownload', url: link.href, filename: filename, headers: { 'Referer': location.href } }, (res) => {
                btn.textContent = res?.success ? '✅' : '❌';
                setTimeout(() => { btn.textContent = '⬇️'; }, 2000);
            });
        };
        link.after(btn);
    }

    // Petite fenetre pour un fichier detecte (piece jointe, PDF...). Rien n'est
    // envoye tant que l'utilisateur ne clique pas sur Telecharger.
    let currentFloatingCapture = null;
    function showFloatingCapture(url, filename, headers) {
        if (!document.body || !filename || !isContextValid()) return;
        if (window !== window.top) return;
        if (currentFloatingCapture) currentFloatingCapture.remove();

        const bar = document.createElement('div');
        bar.id = 'doulget-capture-bar';
        bar.style.cssText = `
            all: unset !important;
            position: fixed !important;
            top: 15px !important;
            right: 15px !important;
            width: 340px !important;
            background: #1c1c1e !important;
            border: 2px solid #007AFF !important;
            border-radius: 14px !important;
            box-shadow: 0 12px 40px rgba(0,0,0,0.6) !important;
            z-index: 2147483647 !important;
            padding: 12px 16px !important;
            display: flex !important;
            flex-direction: column !important;
            gap: 10px !important;
            font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif !important;
            color: #ffffff !important;
            pointer-events: auto !important;
        `;

        const header = document.createElement('div');
        header.style.cssText = 'display:flex; justify-content:space-between; align-items:center; width:100%';
        const titleSpan = document.createElement('span');
        titleSpan.style.cssText = 'font-size:13px; font-weight:700';
        titleSpan.textContent = dgetMessage('captureTitle', 'DoulGet');
        const closeBtn = document.createElement('button');
        closeBtn.style.cssText = 'all:unset; cursor:pointer; opacity:0.6';
        closeBtn.textContent = '✕';
        closeBtn.onclick = () => bar.remove();
        header.appendChild(titleSpan);
        header.appendChild(closeBtn);

        const body = document.createElement('div');
        body.style.cssText = 'font-size:12px; opacity:0.9; overflow:hidden; text-overflow:ellipsis; white-space:nowrap';
        body.textContent = filename;

        const dlBtn = document.createElement('button');
        dlBtn.textContent = dgetMessage('downloadBtn', 'Télécharger');
        dlBtn.style.cssText = 'all:unset; background:#007AFF; color:white; padding:8px; border-radius:8px; text-align:center; cursor:pointer; font-size:12px; font-weight:700';
        dlBtn.onclick = () => {
            dlBtn.textContent = dgetMessage('sending', 'Envoi...');
            dlBtn.style.opacity = '0.6';
            try {
                chrome.runtime.sendMessage({ action: 'sendDownload', url: url, filename: filename, headers: { ...(headers || {}), 'Referer': location.href } }, (res) => {
                    if (chrome.runtime.lastError || !res?.success) {
                        dlBtn.textContent = dgetMessage('error', 'Erreur') + ' — DoulGet ?';
                        dlBtn.style.opacity = '1';
                        return;
                    }
                    bar.remove();
                });
            } catch (e) {
                dlBtn.textContent = dgetMessage('error', 'Erreur');
                dlBtn.style.opacity = '1';
            }
        };

        bar.appendChild(header);
        bar.appendChild(body);
        bar.appendChild(dlBtn);
        document.body.appendChild(bar);
        currentFloatingCapture = bar;
        setTimeout(() => { if (bar.parentNode) bar.remove(); }, 20000);
    }

    // Demarrage : boutons sur les videos deja presentes, puis nouvel examen toutes
    // les 3 s (videos chargees plus tard) et apres une navigation interne au site.
    setupVideoOverlays();
    setInterval(() => { if (isContextValid()) setupVideoOverlays(); }, 3000);

    let lastHref = location.href;
    setInterval(() => {
        if (location.href !== lastHref) {
            lastHref = location.href;
            setTimeout(() => { if (isContextValid()) setupVideoOverlays(); }, 1000);
        }
    }, 1000);

    if (location.href.toLowerCase().split('?')[0].endsWith('.pdf')) {
        let pdfName = 'document.pdf';
        try { pdfName = decodeURIComponent(location.pathname.split('/').pop()) || pdfName; } catch (e) {}
        setTimeout(() => showFloatingCapture(location.href, pdfName), 1500);
    }
})();
