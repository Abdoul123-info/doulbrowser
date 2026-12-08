// [v2.6.0] Navigateur DoulGet intégré DANS la fenêtre principale (onglet « Explorer », comme DoulGet
// mobile). Le moteur Chromium (WebContentsView) est posé par-dessus la zone que l'interface React lui
// réserve : React mesure cette zone et envoie ses limites ici (« nav:bounds »). L'en-tête, l'accueil
// (favoris, récents) et la pastille de téléchargement sont dessinés par React.
// Il détecte les vidéos (pages YouTube/TikTok/Facebook…, fichiers MP4, listes .m3u8 et .mpd) et les
// envoie dans la file de téléchargement de l'appli. Aucune extension à installer.
import { app, BrowserWindow, WebContentsView, ipcMain, session, shell, clipboard, Menu } from 'electron'
import { existsSync, readFileSync, writeFileSync } from 'fs'
import { join } from 'path'
import { spawn } from 'child_process'
import { ensureYtDlpAvailable } from './binaries'

import { state } from './globals'
import { addToDownloadQueue, fetchVideoInfo } from './downloader'

const PARTITION = 'persist:doulget-nav'
const MAX_DETECTIONS = 20
const MIN_MEDIA_BYTES = 1_500_000

type Kind = 'page' | 'mp4' | 'hls' | 'dash' | 'file'

interface Detection {
  id: string
  kind: Kind
  url: string
  pageUrl: string
  title: string
  mime: string
  audioOk: boolean
}

interface Favori {
  nom: string
  adresse: string
}
interface Recent {
  titre: string
  adresse: string
}
interface NavData {
  favoris: Favori[]
  recents: Recent[]
}
interface Bounds {
  x: number
  y: number
  width: number
  height: number
}

const DEFAULT_FAVORIS: Favori[] = [
  { nom: 'Google', adresse: 'https://www.google.com' },
  { nom: 'YouTube', adresse: 'https://www.youtube.com' },
  { nom: 'Facebook', adresse: 'https://www.facebook.com' },
  { nom: 'TikTok', adresse: 'https://www.tiktok.com' },
  { nom: 'Instagram', adresse: 'https://www.instagram.com' },
  { nom: 'X', adresse: 'https://x.com' }
]

// Hôtes dont les flux sont découpés en morceaux inutilisables : on passe par l'adresse de la page.
const SKIP_NETWORK_HOSTS =
  /(googlevideo\.com|fbcdn\.net|cdninstagram\.com|tiktokcdn[\w.-]*\.com|twimg\.com|doubleclick\.net|googlesyndication\.com|adservice\.|\.ads\.)/i
// Petits morceaux d'un flux : jamais proposés (un seul morceau = quelques secondes de vidéo).
const SEGMENT_RE = /(\.m4s|\.ts|\.aac|\.cmfv|\.cmfa)(\?|$)|chunk-stream|\/seg[-_]?\d|segment\d|videoplayback/i

// [v2.6.0] Onglets : chaque onglet a son propre moteur (créé à la première page visitée), ses
// détections et son état. Seul l'onglet actif est posé dans la zone de page ; les autres restent
// hors de la fenêtre (ils continuent de vivre : une vidéo peut finir de charger).
interface Tab {
  id: number
  view: WebContentsView | null
  detections: Detection[]
  onHome: boolean
  loading: boolean
}
const MAX_TABS = 12

let mainWin: BrowserWindow | null = null
let tabs: Tab[] = []
let activeId = 0
let nextTabId = 1
let bounds: Bounds | null = null // zone réservée par React ; null = navigateur caché (autre onglet, fenêtre ouverte…)
let fullscreenHtml = false
let hooksInstalled = false
let nextId = 1
let data: NavData | null = null

function createTab(): Tab {
  const t: Tab = { id: nextTabId++, view: null, detections: [], onHome: true, loading: false }
  tabs.push(t)
  return t
}

function active(): Tab {
  let t = tabs.find((x) => x.id === activeId)
  if (!t) {
    t = tabs[0] || createTab()
    activeId = t.id
  }
  return t
}

function userAgent(): string {
  return `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${process.versions.chrome} Safari/537.36`
}

function dataPath(): string {
  return join(app.getPath('userData'), 'navigateur.json')
}

function loadData(): NavData {
  if (data) return data
  let d: NavData = { favoris: DEFAULT_FAVORIS.slice(), recents: [] }
  try {
    if (existsSync(dataPath())) {
      const raw = JSON.parse(readFileSync(dataPath(), 'utf8'))
      if (Array.isArray(raw.favoris)) d.favoris = raw.favoris.filter((f: any) => f && f.nom && f.adresse)
      if (Array.isArray(raw.recents)) d.recents = raw.recents.filter((r: any) => r && r.adresse)
    }
  } catch {
    d = { favoris: DEFAULT_FAVORIS.slice(), recents: [] }
  }
  data = d
  return d
}

// ── Historique (toutes les pages visitées, gardé à part des « récents » de l'accueil) ───────────
interface Visite {
  id: number
  titre: string
  adresse: string
  date: number
}
const MAX_HISTORY = 2000
let history: Visite[] | null = null
let historyTimer: ReturnType<typeof setTimeout> | null = null

function historyPath(): string {
  return join(app.getPath('userData'), 'navigateur-historique.json')
}

function loadHistory(): Visite[] {
  if (history) return history
  history = []
  try {
    if (existsSync(historyPath())) {
      const raw = JSON.parse(readFileSync(historyPath(), 'utf8'))
      if (Array.isArray(raw)) history = raw.filter((v: any) => v && typeof v.adresse === 'string' && typeof v.date === 'number')
    }
  } catch {
    history = []
  }
  return history
}

// Écriture groupée : une navigation peut produire plusieurs changements de titre en une seconde.
function saveHistorySoon(): void {
  if (historyTimer) clearTimeout(historyTimer)
  historyTimer = setTimeout(() => {
    historyTimer = null
    try {
      writeFileSync(historyPath(), JSON.stringify(loadHistory()), 'utf8')
    } catch (e) {
      console.error('[Navigateur] Historique non enregistré:', e)
    }
  }, 1000)
}

function addVisit(url: string, title: string): void {
  if (!isHttp(url)) return
  const h = loadHistory()
  const last = h[0]
  // Même page rechargée ou titre arrivé après coup : on met à jour la dernière visite.
  if (last && last.adresse === url && Date.now() - last.date < 30 * 60 * 1000) {
    if (title) last.titre = title
    last.date = Date.now()
  } else {
    h.unshift({ id: Date.now() * 1000 + Math.floor(Math.random() * 1000), titre: title, adresse: url, date: Date.now() })
    if (h.length > MAX_HISTORY) h.length = MAX_HISTORY
  }
  saveHistorySoon()
}

function searchHistory(query: string): Visite[] {
  const q = query.trim().toLowerCase()
  const h = loadHistory()
  const list = q ? h.filter((v) => v.titre.toLowerCase().includes(q) || v.adresse.toLowerCase().includes(q)) : h
  return list.slice(0, 500)
}

function saveData(): void {
  try {
    writeFileSync(dataPath(), JSON.stringify(loadData()), 'utf8')
  } catch (e) {
    console.error('[Navigateur] Enregistrement impossible:', e)
  }
}

function isHttp(url: string): boolean {
  return /^https?:\/\//i.test(url)
}

function resolveInput(raw: string): string | null {
  const t = raw.trim()
  if (!t) return null
  if (isHttp(t)) return t
  if (/^[\w-]+(\.[\w-]+)+(:\d+)?([/?#].*)?$/.test(t) && !/\s/.test(t)) return 'https://' + t
  if (/^[a-z][a-z0-9+.-]*:/i.test(t) && !/\s/.test(t)) return null // file:, javascript:, etc.
  return 'https://www.google.com/search?q=' + encodeURIComponent(t)
}

// ── Détection des vidéos ──────────────────────────────────────────────────────────────────────
// Page d'une vidéo que yt-dlp sait télécharger (même idée que « proposerPageVideo » du mobile).
function pageVideoMatch(url: string): boolean {
  let u: URL
  try {
    u = new URL(url)
  } catch {
    return false
  }
  const host = u.hostname.replace(/^(www|m|music|mobile)\./, '')
  const p = u.pathname
  if (host === 'youtube.com') return (p === '/watch' && u.searchParams.has('v')) || /^\/(shorts|live)\/[\w-]+/.test(p)
  if (host === 'youtu.be') return /^\/[\w-]{6,}/.test(p)
  if (host === 'tiktok.com') return /\/video\/\d+/.test(p) || /^\/t\/\w+/.test(p)
  if (host === 'vm.tiktok.com') return p.length > 1
  if (host === 'facebook.com') return /^\/(watch|reel|share\/(v|r)|[^/]+\/videos)\b/.test(p)
  if (host === 'fb.watch') return p.length > 1
  if (host === 'instagram.com') return /^\/(reel|reels|p|tv)\/[\w-]+/.test(p)
  if (host === 'x.com' || host === 'twitter.com') return /\/status\/\d+/.test(p)
  return false
}

function liveWc(t: Tab = active()): Electron.WebContents | null {
  return t.view && !t.view.webContents.isDestroyed() ? t.view.webContents : null
}

function currentUrl(t: Tab = active()): string {
  return liveWc(t)?.getURL() || ''
}

function currentTitle(t: Tab = active()): string {
  const title = liveWc(t)?.getTitle() || ''
  if (title) return title
  try {
    return currentUrl(t) ? new URL(currentUrl(t)).hostname : ''
  } catch {
    return ''
  }
}

function addDetection(t: Tab, d: Omit<Detection, 'id'>): void {
  if (t.detections.some((x) => x.url === d.url)) return
  t.detections.unshift({ ...d, id: 'd' + nextId++ })
  if (t.detections.length > MAX_DETECTIONS) t.detections.length = MAX_DETECTIONS
  pushState()
}

function refreshPageDetection(t: Tab): void {
  t.detections = t.detections.filter((d) => d.kind !== 'page')
  const url = currentUrl(t)
  if (url && pageVideoMatch(url)) {
    t.detections.unshift({
      id: 'd' + nextId++,
      kind: 'page',
      url,
      pageUrl: url,
      title: currentTitle(t),
      mime: 'video/mp4',
      audioOk: true
    })
    prefetchQualities(t, url)
  }
  if (url && !t.onHome) detectPlaylistSoon(t, url)
  pushState()
}

// [v2.6.0] Lecture des qualités dès l'ouverture d'une page vidéo, pour que la liste soit prête
// au clic sur « Vidéo ». Petit délai : on ne lance pas yt-dlp pour une page qu'on ne fait que
// traverser (lecture automatique, retour arrière rapide).
function prefetchQualities(t: Tab, url: string): void {
  setTimeout(() => {
    if (!tabs.includes(t) || currentUrl(t) !== url) return
    readQualities(url).catch(() => undefined)
  }, 2500)
}

// ── [v2.6.0] Vrai nom de la vidéo ─────────────────────────────────────────────────────────────
// Le titre de l'onglet est figé au moment où la vidéo est repérée : sur les sites qui changent de
// page sans recharger, c'est souvent celui de la page d'avant, ou juste le nom du site. Au clic,
// on relit donc le nom dans la page (titre de partage, sinon titre de l'onglet, sinon titre
// principal), et pour les pages vidéo connues on préfère le titre donné par yt-dlp.
const ytTitles = new Map<string, string>()

const TITLE_SEPARATORS = /\s+[|\-–—•·]\s+/

function cleanTitle(raw: string, pageUrl: string): string {
  let s = (raw || '').replace(/\s+/g, ' ').trim()
  s = s.replace(/^\(\d+\+?\)\s*/, '') // « (3) Titre » : compteur de notifications
  let site = ''
  try {
    site = new URL(pageUrl).hostname.replace(/^(www|m|mobile|music|web)\./, '').split('.')[0].toLowerCase()
  } catch {
    /* sans nom de site */
  }
  // On retire les morceaux de fin (ou de début) qui ne sont que le nom du site : « … | Facebook ».
  for (let i = 0; i < 3; i++) {
    const parts = s.split(TITLE_SEPARATORS)
    if (parts.length < 2) break
    const isSite = (x: string) => {
      const k = x.toLowerCase().replace(/[^a-z0-9]/g, '')
      // Nom de site d'au moins 3 lettres (pas « x » de x.com) : « Facebook », « Vimeo », « dailymotion.com »…
      return site.length >= 3 && (k === site || k.startsWith(site) || (k.length >= 4 && site.startsWith(k)))
    }
    if (isSite(parts[parts.length - 1])) s = parts.slice(0, -1).join(' - ')
    else if (isSite(parts[0])) s = parts.slice(1).join(' - ')
    else break
  }
  return s.trim()
}

async function readPageTitle(t: Tab): Promise<string> {
  const wc = liveWc(t)
  if (!wc) return ''
  try {
    // Monde isolé : la page ne peut pas modifier les fonctions qu'on appelle.
    const r = await wc.executeJavaScriptInIsolatedWorld(1001, [
      {
        code: `(() => {
          const m = (s) => (document.querySelector(s)?.getAttribute('content') || '').trim();
          const h1 = (document.querySelector('h1')?.textContent || '').trim();
          return m('meta[property="og:title"]') || m('meta[name="twitter:title"]') || document.title || h1;
        })()`
      }
    ])
    return typeof r === 'string' ? r.slice(0, 300) : ''
  } catch {
    return ''
  }
}

async function bestTitle(t: Tab, d: Detection): Promise<string> {
  const page = d.pageUrl || currentUrl(t)
  if (d.kind === 'page' && ytTitles.get(d.url)) return ytTitles.get(d.url) as string
  // Le nom de la page n'est fiable que si l'onglet montre encore la page où la vidéo a été vue.
  if (page && currentUrl(t) === page) {
    const live = cleanTitle(await readPageTitle(t), page)
    if (live) return live
  }
  return cleanTitle(d.title, page) || d.title
}

// ── [v2.6.0] Playlists hors YouTube ───────────────────────────────────────────────────────────
// Sur une adresse qui ressemble à une liste (chaîne, album, saison…), yt-dlp vérifie en arrière-
// plan si c'en est vraiment une, sans rien télécharger. Le lecteur « générique » de yt-dlp est
// désactivé : seuls les sites qu'il connaît vraiment répondent.
const LIST_HINT = /(playlist|[?&]list=|\/albums?\/|\/sets(\/|$)|\/channels?\/|\/c\/|\/user\/|\/@[\w.-]+\/?$|\/collections?\/|\/series\/|\/seasons?\/|\/showcase\/|\/videos\/?$)/i
const playlistFound = new Map<string, string | null>()
const playlistPending = new Set<string>()

function probePlaylist(url: string): Promise<string | null> {
  return new Promise((resolve) => {
    const bin = ensureYtDlpAvailable()
    if (!bin) return resolve(null)
    const args = ['--flat-playlist', '--dump-single-json', '--playlist-end', '3', '--no-warnings', '--ies', 'default,-generic', url]
    const cp = spawn(bin, args, { windowsHide: true })
    let out = ''
    const timer = setTimeout(() => cp.kill(), 30000)
    cp.stdout.on('data', (b) => {
      out += b.toString()
      if (out.length > 2_000_000) cp.kill()
    })
    cp.on('error', () => resolve(null))
    cp.on('close', () => {
      clearTimeout(timer)
      try {
        const data = JSON.parse(out)
        const entries = Array.isArray(data?.entries) ? data.entries.filter(Boolean) : []
        if (data?._type === 'playlist' && entries.length >= 2) {
          const page = typeof data.webpage_url === 'string' && /^https?:/i.test(data.webpage_url) ? data.webpage_url : url
          return resolve(page)
        }
      } catch {
        /* pas une liste */
      }
      resolve(null)
    })
  })
}

function detectPlaylistSoon(t: Tab, url: string): void {
  if (!/^https?:/i.test(url) || playlistOf(url) || !LIST_HINT.test(url)) return
  if (playlistFound.has(url) || playlistPending.has(url)) return
  setTimeout(() => {
    if (!tabs.includes(t) || currentUrl(t) !== url || playlistPending.has(url)) return
    playlistPending.add(url)
    probePlaylist(url)
      .then((found) => {
        playlistFound.set(url, found)
        if (playlistFound.size > 200) playlistFound.delete(playlistFound.keys().next().value as string)
      })
      .finally(() => {
        playlistPending.delete(url)
        if (tabs.includes(t) && currentUrl(t) === url) pushState()
      })
  }, 2500)
}

function playlistFor(url: string): string | null {
  return playlistOf(url) || playlistFound.get(url) || null
}

// [v2.6.0] Playlist YouTube : vidéo lue dans une liste (…&list=…) ou page /playlist. On renvoie
// l'adresse de la liste elle-même ; la fenêtre « Téléchargement groupé » la lit avec yt-dlp.
function playlistOf(url: string): string | null {
  let u: URL
  try {
    u = new URL(url)
  } catch {
    return null
  }
  const host = u.hostname.replace(/^(www|m|music)\./, '')
  if (host !== 'youtube.com') return null
  const list = u.searchParams.get('list')
  if (!list || !/^[\w-]{10,}$/.test(list)) return null
  return 'https://www.youtube.com/playlist?list=' + list
}

function tabOfWebContents(id: number): Tab | undefined {
  return tabs.find((t) => t.view && !t.view.webContents.isDestroyed() && t.view.webContents.id === id)
}

function headerValue(headers: Record<string, string[] | string> | undefined, name: string): string {
  if (!headers) return ''
  const key = Object.keys(headers).find((k) => k.toLowerCase() === name)
  if (!key) return ''
  const v = headers[key]
  return Array.isArray(v) ? v[0] || '' : v || ''
}

function installHooks(): void {
  if (hooksInstalled) return
  hooksInstalled = true
  const ses = session.fromPartition(PARTITION)
  ses.setUserAgent(userAgent())

  ses.webRequest.onHeadersReceived({ urls: ['http://*/*', 'https://*/*'] }, (details, callback) => {
    try {
      const t = details.webContentsId !== undefined ? tabOfWebContents(details.webContentsId) : undefined
      if (t) classify(t, details)
    } catch (e) {
      console.error('[Navigateur] Détection:', e)
    }
    callback({ responseHeaders: details.responseHeaders })
  })

  ses.setPermissionRequestHandler((_wc, permission, cb) => {
    cb(permission === 'fullscreen' || permission === 'clipboard-sanitized-write')
  })

  // Un site qui propose un fichier à télécharger : on l'envoie à la file de DoulGet.
  ses.on('will-download', (_event, item) => {
    const url = item.getURL()
    const filename = item.getFilename()
    const mime = item.getMimeType()
    item.cancel()
    if (isHttp(url)) void queueDownload(url, filename, mime, false, 'file')
  })
}

function classify(t: Tab, details: Electron.OnHeadersReceivedListenerDetails): void {
  const url = details.url
  if (details.resourceType === 'image' || details.resourceType === 'stylesheet' || details.resourceType === 'script' || details.resourceType === 'font') return
  if (SKIP_NETWORK_HOSTS.test(url) || SEGMENT_RE.test(url)) return

  const type = headerValue(details.responseHeaders, 'content-type').toLowerCase()
  const path = url.split('?')[0].toLowerCase()
  let kind: Kind | null = null
  let mime = type.split(';')[0].trim()

  if (/mpegurl/.test(type) || path.endsWith('.m3u8')) kind = 'hls'
  else if (/dash\+xml/.test(type) || path.endsWith('.mpd')) kind = 'dash'
  else if (/^video\//.test(type) || /^audio\//.test(type) || path.endsWith('.mp4') || path.endsWith('.webm')) {
    let total = parseInt(headerValue(details.responseHeaders, 'content-length') || '0', 10)
    const range = headerValue(details.responseHeaders, 'content-range')
    if (range.includes('/')) {
      const t = parseInt(range.split('/')[1], 10)
      if (!isNaN(t)) total = t
    }
    if (total >= MIN_MEDIA_BYTES) {
      kind = 'mp4'
      if (!mime) mime = 'video/mp4'
    }
  }
  if (!kind) return
  if (details.statusCode >= 400) return

  addDetection(t, {
    kind,
    url,
    pageUrl: currentUrl(t),
    title: currentTitle(t),
    mime: mime || 'video/mp4',
    audioOk: kind === 'hls' || kind === 'dash'
  })
}

// ── Téléchargement ────────────────────────────────────────────────────────────────────────────
function sanitizeName(s: string): string {
  return (
    s
      .replace(/[<>:"/\\|?*\x00-\x1f]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 120) || 'video'
  )
}

function send(channel: string, payload?: unknown): void {
  if (mainWin && !mainWin.isDestroyed()) mainWin.webContents.send(channel, payload)
}

async function queueDownload(url: string, filename: string, mime: string, audio: boolean, kind: Kind, maxHeight?: number): Promise<void> {
  if (!mainWin || mainWin.isDestroyed()) return
  const headers: Record<string, string> = { 'User-Agent': userAgent() }
  const page = currentUrl()
  if (page) headers['Referer'] = page
  if (kind !== 'page') {
    // Liens signés ou protégés : les cookies du site aident le téléchargeur à être accepté.
    try {
      const cookies = await session.fromPartition(PARTITION).cookies.get({ url })
      if (cookies.length) headers['Cookie'] = cookies.map((c) => c.name + '=' + c.value).join('; ')
    } catch {
      /* sans cookies */
    }
  }
  addToDownloadQueue(url, mainWin, state.appSettings.downloadPath, filename || undefined, 'download-detected', mime || undefined, 0, headers, audio, maxHeight)
  send('nav:toast')
}

async function downloadDetection(id: string, audio: boolean, maxHeight?: number): Promise<void> {
  const d = active().detections.find((x) => x.id === id)
  if (!d) return
  const base = sanitizeName(await bestTitle(active(), d))
  const ext = audio ? '.mp3' : d.kind === 'file' ? '' : '.mp4'
  await queueDownload(d.url, base + ext, d.mime, audio, d.kind, audio ? undefined : maxHeight)
}

// ── Qualités d'une page vidéo (comme la feuille « Qualité » du mobile) ─────────────────────────
// yt-dlp lit les formats une fois par vidéo ; le résultat est gardé pour les clics suivants.
interface Quality {
  height: number
  size: number // octets estimés (0 = inconnu)
}
const qualityCache = new Map<string, Promise<Quality[]>>()

const STANDARD_QUALITIES = [144, 240, 360, 480, 720, 1080, 1440, 2160, 4320]

function qualityLabel(width: number, height: number): number {
  if (!width || !height) return height || 0
  const short = Math.min(width, height)
  const long = Math.max(width, height)
  const need = Math.max(short, (long * 9) / 16) * 0.98 // petite marge (ex. 1916 × 1080)
  return STANDARD_QUALITIES.find((q) => q >= need) || Math.round(need)
}

// Vidéo lue dans une playlist (…&list=…) : sans ce nettoyage, yt-dlp lirait toute la liste.
function singleVideoUrl(url: string): string {
  try {
    const u = new URL(url)
    if (/(^|\.)youtube\.com$/.test(u.hostname) && u.searchParams.has('v')) {
      return 'https://www.youtube.com/watch?v=' + u.searchParams.get('v')
    }
  } catch {
    /* adresse laissée telle quelle */
  }
  return url
}

function readQualities(url: string): Promise<Quality[]> {
  const cached = qualityCache.get(url)
  if (cached) return cached
  const p = fetchVideoInfo(singleVideoUrl(url), { 'User-Agent': userAgent() }).then((info: any) => {
    if (typeof info?.title === 'string' && info.title.trim()) {
      ytTitles.set(url, info.title.trim())
      if (ytTitles.size > 100) ytTitles.delete(ytTitles.keys().next().value as string)
    }
    const formats: any[] = Array.isArray(info?.formats) ? info.formats : []
    const size = (f: any): number => Number(f?.filesize || f?.filesize_approx || 0)
    const audioSize = Math.max(0, ...formats.filter((f) => f.vcodec === 'none' && f.acodec && f.acodec !== 'none').map(size))
    const byHeight = new Map<number, number>()
    for (const f of formats) {
      // Même règle que le téléchargement : « 720p » = l'image tient dans 720 × 1280 (ou 1280 × 720
      // en vertical). Un film large 854 × 358 est donc du 480p, comme l'affiche YouTube.
      const h = qualityLabel(Number(f.width || 0), Number(f.height || 0))
      if (!f.vcodec || f.vcodec === 'none' || h < 144) continue
      const s = size(f) ? size(f) + (f.acodec && f.acodec !== 'none' ? 0 : audioSize) : 0
      byHeight.set(h, Math.max(byHeight.get(h) || 0, s))
    }
    return [...byHeight.entries()].map(([height, s]) => ({ height, size: s })).sort((a, b) => b.height - a.height)
  })
  qualityCache.set(url, p)
  p.catch(() => qualityCache.delete(url)) // échec : on pourra réessayer
  if (qualityCache.size > 50) qualityCache.delete(qualityCache.keys().next().value as string)
  return p
}

// ── Moteur et disposition ─────────────────────────────────────────────────────────────────────
// Pour cacher une page, on la pousse hors de la fenêtre (même taille) au lieu de setVisible(false)
// ou de la retirer : sous Windows, ces deux voies laissaient l'interface ou la page sans se redessiner.
function layout(): void {
  if (!mainWin || mainWin.isDestroyed()) return
  const [w, h] = mainWin.getContentSize()
  const cur = active()
  for (const t of tabs) {
    if (!t.view) continue
    if (t === cur && fullscreenHtml) {
      t.view.setBounds({ x: 0, y: 0, width: w, height: h })
    } else if (t === cur && bounds && !t.onHome) {
      t.view.setBounds(bounds)
    } else {
      const b = bounds || { x: 0, y: 0, width: Math.max(1, w), height: Math.max(1, h) }
      t.view.setBounds({ x: -(w + b.width + 100), y: b.y, width: b.width, height: b.height })
    }
  }
}

function tabInfo(t: Tab): { id: number; title: string; url: string; home: boolean; loading: boolean } {
  const wc = liveWc(t)
  const url = wc ? wc.getURL() : ''
  return {
    id: t.id,
    title: t.onHome ? '' : wc?.getTitle() || url,
    url: t.onHome ? '' : url,
    home: t.onHome,
    loading: !t.onHome && t.loading
  }
}

function pushState(): void {
  const t = active()
  const wc = liveWc(t)
  const url = wc ? wc.getURL() : ''
  const d = loadData()
  send('nav:state', {
    home: t.onHome,
    url: t.onHome ? '' : url,
    title: t.onHome ? '' : wc?.getTitle() || '',
    loading: !t.onHome && t.loading,
    secure: url.startsWith('https://'),
    canBack: !t.onHome,
    canForward: !!wc && (t.onHome ? !!url : wc.navigationHistory.canGoForward()),
    detections: t.onHome
      ? []
      : t.detections.map((x) => ({ id: x.id, kind: x.kind, url: x.url, title: x.title, audioOk: x.audioOk })),
    favoris: d.favoris,
    recents: d.recents.slice(0, 12),
    playlist: t.onHome ? null : playlistFor(url),
    tabs: tabs.map(tabInfo),
    activeTab: t.id
  })
}

function ensureView(t: Tab): WebContentsView | null {
  if (t.view) return t.view
  if (!mainWin || mainWin.isDestroyed()) return null
  installHooks()
  const view = new WebContentsView({
    webPreferences: { partition: PARTITION, sandbox: true, contextIsolation: true, nodeIntegration: false }
  })
  t.view = view
  view.setBackgroundColor('#FFFFFF')
  mainWin.contentView.addChildView(view)
  const wc = view.webContents
  wc.setUserAgent(userAgent())
  // Un lien « nouvelle fenêtre » s'ouvre dans un nouvel onglet (ou ici si le nombre maximum est atteint).
  wc.setWindowOpenHandler((d) => {
    if (isHttp(d.url)) {
      if (tabs.length < MAX_TABS) openTab(d.url)
      else wc.loadURL(d.url).catch(() => undefined)
    }
    return { action: 'deny' }
  })
  wc.on('did-start-loading', () => {
    t.loading = true
    pushState()
  })
  wc.on('did-stop-loading', () => {
    t.loading = false
    pushState()
  })
  wc.on('did-start-navigation', (details) => {
    if (details.isMainFrame && !details.isSameDocument) {
      t.detections = []
      pushState()
    }
  })
  wc.on('did-navigate', () => {
    // [v2.6.0] Des réponses de l'ancienne page arrivent encore après le début de la navigation et
    // portaient son titre (« blender sur Vimeo » affiché sur archive.org). À la nouvelle page, on ne
    // garde que ce qui lui appartient (ou le fichier ouvert directement comme page).
    const now = wc.getURL()
    t.detections = t.detections.filter((d) => d.pageUrl === now || d.url === now)
    refreshPageDetection(t)
    addRecent(wc.getURL(), wc.getTitle())
    addVisit(wc.getURL(), wc.getTitle())
  })
  wc.on('did-navigate-in-page', (_e, url, isMainFrame) => {
    if (!isMainFrame) return
    refreshPageDetection(t)
    addVisit(url, wc.getTitle()) // YouTube et autres sites « une page » changent d'adresse sans recharger
  })
  wc.on('page-title-updated', () => {
    t.detections.forEach((d) => {
      if (d.kind === 'page' || d.pageUrl === wc.getURL()) d.title = wc.getTitle() || d.title
    })
    addRecent(wc.getURL(), wc.getTitle())
    addVisit(wc.getURL(), wc.getTitle())
    pushState()
  })
  wc.on('enter-html-full-screen', () => {
    if (t.id !== activeId) return
    fullscreenHtml = true
    mainWin?.setFullScreen(true)
    layout()
  })
  wc.on('leave-html-full-screen', () => {
    fullscreenHtml = false
    mainWin?.setFullScreen(false)
    layout()
  })
  wc.on('before-input-event', (e, input) => {
    if (input.type !== 'keyDown') return
    const k = input.key.toLowerCase()
    if (input.control && k === 'l') {
      e.preventDefault()
      mainWin?.webContents.focus()
      send('nav:focus-address')
    } else if (input.control && k === 'h') {
      e.preventDefault()
      mainWin?.webContents.focus()
      send('nav:show-history')
    } else if (input.control && k === 't') {
      e.preventDefault()
      openTab()
    } else if (input.control && k === 'w') {
      e.preventDefault()
      closeTab(t.id)
    } else if (input.control && input.key === 'Tab') {
      e.preventDefault()
      cycleTab(input.shift ? -1 : 1)
    } else if (input.key === 'F5' || (input.control && k === 'r')) {
      e.preventDefault()
      wc.reload()
    } else if (input.alt && input.key === 'ArrowLeft') {
      e.preventDefault()
      goBack()
    } else if (input.alt && input.key === 'ArrowRight') {
      e.preventDefault()
      goForward()
    }
  })
  wc.on('context-menu', (_e, params) => showContextMenu(params))
  return view
}

function goTo(raw: string, t: Tab = active()): void {
  const url = resolveInput(raw)
  const v = ensureView(t)
  if (!url || !v) return
  t.onHome = false
  t.detections = []
  v.webContents.loadURL(url).catch(() => {
    /* échec de chargement : la page d'erreur du moteur s'affiche */
  })
  layout()
  pushState()
}

function goHome(): void {
  active().onHome = true
  layout()
  pushState()
}

function goBack(): void {
  const t = active()
  const wc = liveWc(t)
  if (!t.onHome && wc && wc.navigationHistory.canGoBack()) wc.navigationHistory.goBack()
  else goHome()
}

function goForward(): void {
  const t = active()
  const wc = liveWc(t)
  if (!wc) return
  if (t.onHome && wc.getURL()) {
    // Retour à la page quittée par « Accueil ».
    t.onHome = false
    layout()
    refreshPageDetection(t)
    return
  }
  if (wc.navigationHistory.canGoForward()) wc.navigationHistory.goForward()
}

// ── Onglets ───────────────────────────────────────────────────────────────────────────────────
function openTab(url?: string): void {
  if (tabs.length >= MAX_TABS) return
  const t = createTab()
  activeId = t.id
  fullscreenHtml = false
  if (url) goTo(url, t)
  else {
    layout()
    pushState()
    send('nav:focus-address')
  }
}

function selectTab(id: number): void {
  if (!tabs.some((t) => t.id === id) || id === activeId) return
  activeId = id
  fullscreenHtml = false
  if (mainWin?.isFullScreen()) mainWin.setFullScreen(false)
  layout()
  pushState()
}

function cycleTab(step: number): void {
  if (tabs.length < 2) return
  const i = tabs.findIndex((t) => t.id === activeId)
  selectTab(tabs[(i + step + tabs.length) % tabs.length].id)
}

function closeTab(id: number): void {
  const i = tabs.findIndex((t) => t.id === id)
  if (i < 0) return
  const [t] = tabs.splice(i, 1)
  if (t.id === activeId) {
    const next = tabs[i] || tabs[i - 1]
    activeId = next ? next.id : createTab().id
    fullscreenHtml = false
  }
  layout()
  if (t.view) {
    try {
      mainWin?.contentView.removeChildView(t.view)
      if (!t.view.webContents.isDestroyed()) t.view.webContents.close()
    } catch {
      /* fenêtre déjà fermée */
    }
    t.view = null
  }
  pushState()
}

function addRecent(url: string, title: string): void {
  if (!isHttp(url)) return
  const d = loadData()
  d.recents = [{ titre: title, adresse: url }, ...d.recents.filter((r) => r.adresse !== url)].slice(0, 30)
  saveData()
}

function addFavorite(): void {
  const wc = liveWc()
  const url = wc?.getURL() || ''
  if (!wc || !isHttp(url)) return
  const d = loadData()
  if (!d.favoris.some((f) => f.adresse === url)) {
    d.favoris.push({ nom: (wc.getTitle() || new URL(url).hostname).slice(0, 24), adresse: url })
    saveData()
    pushState()
  }
}

function fr(): boolean {
  return state.appSettings.language !== 'en'
}

function showMenu(): void {
  if (!mainWin) return
  const t = active()
  const wc = liveWc(t)
  const url = t.onHome ? '' : wc?.getURL() || ''
  const menu = Menu.buildFromTemplate([
    { label: fr() ? 'Nouvel onglet' : 'New tab', accelerator: 'Ctrl+T', enabled: tabs.length < MAX_TABS, click: () => openTab() },
    { label: fr() ? 'Accueil' : 'Home', click: goHome },
    { label: fr() ? 'Historique' : 'History', accelerator: 'Ctrl+H', click: () => send('nav:show-history') },
    { type: 'separator' },
    { label: fr() ? 'Ajouter aux favoris' : 'Add to favorites', enabled: isHttp(url), click: addFavorite },
    { label: fr() ? 'Copier le lien' : 'Copy link', enabled: isHttp(url), click: () => clipboard.writeText(url) },
    {
      label: fr() ? 'Actualiser la détection' : 'Refresh detection',
      enabled: isHttp(url),
      click: () => {
        t.detections = []
        wc?.reload()
      }
    },
    {
      label: fr() ? 'Ouvrir dans le navigateur du PC' : 'Open in the PC browser',
      enabled: isHttp(url),
      click: () => void shell.openExternal(url)
    }
  ])
  menu.popup({ window: mainWin })
}

// Clic droit dans une page : les gestes habituels d'un navigateur.
function showContextMenu(params: Electron.ContextMenuParams): void {
  const wc = liveWc()
  if (!mainWin || !wc) return
  const items: Electron.MenuItemConstructorOptions[] = []
  const link = isHttp(params.linkURL) ? params.linkURL : ''
  const media = params.mediaType === 'video' || params.mediaType === 'audio' ? params.srcURL : ''
  if (link) {
    items.push(
      { label: fr() ? 'Ouvrir le lien' : 'Open link', click: () => goTo(link) },
      {
        label: fr() ? 'Ouvrir dans un nouvel onglet' : 'Open in new tab',
        enabled: tabs.length < MAX_TABS,
        click: () => openTab(link)
      },
      { label: fr() ? 'Copier le lien' : 'Copy link', click: () => clipboard.writeText(link) },
      {
        label: fr() ? 'Télécharger avec DoulGet' : 'Download with DoulGet',
        click: () => void queueDownload(link, '', '', false, pageVideoMatch(link) ? 'page' : 'file')
      },
      { type: 'separator' }
    )
  }
  if (isHttp(media)) {
    items.push(
      {
        label: fr() ? 'Télécharger cette vidéo' : 'Download this video',
        click: () => void queueDownload(media, sanitizeName(currentTitle()) + '.mp4', 'video/mp4', false, 'mp4')
      },
      { type: 'separator' }
    )
  }
  if (params.selectionText) items.push({ label: fr() ? 'Copier' : 'Copy', role: 'copy' })
  if (params.isEditable) {
    items.push({ label: fr() ? 'Couper' : 'Cut', role: 'cut' }, { label: fr() ? 'Coller' : 'Paste', role: 'paste' })
  }
  if (items.length && items[items.length - 1].type !== 'separator') items.push({ type: 'separator' })
  items.push(
    { label: fr() ? 'Précédent' : 'Back', enabled: wc.navigationHistory.canGoBack(), click: goBack },
    { label: fr() ? 'Suivant' : 'Forward', enabled: wc.navigationHistory.canGoForward(), click: goForward },
    { label: fr() ? 'Actualiser' : 'Reload', click: () => wc.reload() }
  )
  Menu.buildFromTemplate(items).popup({ window: mainWin })
}

// ── Messages de l'interface ───────────────────────────────────────────────────────────────────
export function registerBrowserIpc(main: BrowserWindow): void {
  mainWin = main
  const ok = (e: Electron.IpcMainEvent): boolean => !!mainWin && !mainWin.isDestroyed() && e.sender === mainWin.webContents
  const okInvoke = (e: Electron.IpcMainInvokeEvent): boolean =>
    !!mainWin && !mainWin.isDestroyed() && e.sender === mainWin.webContents

  main.on('resize', layout)
  // L'interface se recharge : la page web ne doit pas rester posée sur un écran vide.
  main.webContents.on('did-start-loading', () => {
    bounds = null
    layout()
  })
  main.on('closed', () => {
    mainWin = null
    tabs = []
  })
  // Dernières visites pas encore écrites (écriture groupée) : on les enregistre avant de quitter.
  app.on('before-quit', () => {
    if (!historyTimer) return
    clearTimeout(historyTimer)
    historyTimer = null
    try {
      writeFileSync(historyPath(), JSON.stringify(loadHistory()), 'utf8')
    } catch {
      /* rien de plus à faire */
    }
  })

  ipcMain.on('nav:ready', (e) => ok(e) && pushState())
  ipcMain.on('nav:bounds', (e, b: Bounds | null) => {
    if (!ok(e)) return
    if (b && [b.x, b.y, b.width, b.height].every((n) => Number.isFinite(n)) && b.width > 0 && b.height > 0) {
      bounds = { x: Math.round(b.x), y: Math.round(b.y), width: Math.round(b.width), height: Math.round(b.height) }
    } else {
      bounds = null
    }
    layout()
  })
  ipcMain.on('nav:go', (e, raw: string) => ok(e) && goTo(String(raw)))
  ipcMain.on('nav:back', (e) => ok(e) && goBack())
  ipcMain.on('nav:forward', (e) => ok(e) && goForward())
  ipcMain.on('nav:home', (e) => ok(e) && goHome())
  ipcMain.on('nav:reload', (e) => ok(e) && liveWc()?.reload())
  ipcMain.on('nav:stop', (e) => ok(e) && liveWc()?.stop())
  ipcMain.on('nav:menu', (e) => ok(e) && showMenu())
  ipcMain.on('nav:tab-new', (e) => ok(e) && openTab())
  ipcMain.on('nav:tab-select', (e, id: number) => ok(e) && selectTab(Number(id)))
  ipcMain.on('nav:tab-close', (e, id: number) => ok(e) && closeTab(Number(id)))
  ipcMain.on('nav:tab-cycle', (e, step: number) => ok(e) && cycleTab(Number(step) < 0 ? -1 : 1))
  ipcMain.on('nav:download', (e, id: string, audio: boolean, maxHeight?: number) => {
    if (ok(e)) void downloadDetection(String(id), !!audio, Number(maxHeight) > 0 ? Number(maxHeight) : undefined)
  })
  ipcMain.handle('nav:qualities', async (e, id: string) => {
    if (!okInvoke(e)) return { ok: false, list: [] }
    const d = active().detections.find((x) => x.id === String(id))
    if (!d || d.kind !== 'page') return { ok: false, list: [] }
    try {
      return { ok: true, list: await readQualities(d.url) }
    } catch (err) {
      console.error('[Navigateur] Qualités illisibles:', err)
      return { ok: false, list: [] }
    }
  })
  ipcMain.handle('nav:history-get', (e, query: string) => (okInvoke(e) ? searchHistory(String(query || '')) : []))
  ipcMain.on('nav:history-remove', (e, id: number) => {
    if (!ok(e)) return
    const h = loadHistory()
    const v = h.find((x) => x.id === Number(id))
    history = h.filter((x) => x.id !== Number(id))
    // Plus aucune visite de cette adresse : elle quitte aussi les récents de l'accueil.
    if (v && !history.some((x) => x.adresse === v.adresse)) {
      const d = loadData()
      d.recents = d.recents.filter((r) => r.adresse !== v.adresse)
      saveData()
    }
    saveHistorySoon()
    pushState()
  })
  ipcMain.on('nav:history-clear', (e) => {
    if (!ok(e)) return
    history = []
    loadData().recents = []
    saveData()
    saveHistorySoon()
    pushState()
  })
  ipcMain.on('nav:fav-remove', (e, adresse: string) => {
    if (!ok(e)) return
    const d = loadData()
    d.favoris = d.favoris.filter((f) => f.adresse !== adresse)
    saveData()
    pushState()
  })
}
