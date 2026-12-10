// [v2.6.0] Erreurs claires : on traduit la sortie brute (yt-dlp, réseau, disque) en un
// message compréhensible et un code que l'interface peut utiliser pour proposer la
// bonne action. Le texte « Lien expiré » est gardé tel quel : d'autres parties du
// code s'en servent (pas de nouvel essai, bouton « page d'origine »).

export type DownloadErrorCode =
  | 'PROTECTED'
  | 'LOGIN_REQUIRED'
  | 'NOT_FOUND'
  | 'ACCESS_DENIED'
  | 'EXPIRED'
  | 'NETWORK'
  | 'DISK_FULL'
  | 'UNSUPPORTED'
  | 'UNKNOWN'

export const EXPIRED_MESSAGE = "Lien expiré. Veuillez capturer à nouveau l'épisode sur le site."

const MESSAGES: Record<Exclude<DownloadErrorCode, 'UNKNOWN' | 'EXPIRED'>, string> = {
  PROTECTED: 'Vidéo protégée : téléchargement impossible.',
  LOGIN_REQUIRED: 'Connexion requise : ouvrez le site, connectez-vous, puis réessayez.',
  NOT_FOUND: 'Vidéo introuvable : supprimée, privée ou lien incorrect.',
  ACCESS_DENIED: "Accès refusé par le site. Réessayez plus tard ou depuis la page de la vidéo.",
  NETWORK: 'Connexion perdue. Vérifiez Internet, puis réessayez.',
  DISK_FULL: 'Disque plein : libérez de la place, puis réessayez.',
  UNSUPPORTED: "Lien non pris en charge (ce n'est pas une vidéo ni un fichier)."
}

/** Erreurs qu'un nouvel essai automatique ne peut pas réparer. */
export const NO_RETRY_CODES: DownloadErrorCode[] = ['PROTECTED', 'LOGIN_REQUIRED', 'NOT_FOUND', 'EXPIRED', 'DISK_FULL', 'UNSUPPORTED']

/**
 * @param raw   texte d'erreur brut (message d'exception ou sortie de yt-dlp)
 * @param isPage vrai quand l'adresse est une page de site (réseau social, plugin),
 *               faux pour un lien de fichier ou de flux capturé (qui, lui, peut expirer)
 */
export function classifyError(raw: string, isPage: boolean): { code: DownloadErrorCode; message: string } {
  const s = raw || ''
  // Un message deja classe repasse parfois par ici (essais successifs) : le reconnaitre.
  for (const [code, message] of Object.entries(MESSAGES)) {
    if (s.includes(message)) return { code: code as DownloadErrorCode, message }
  }
  if (s === EXPIRED_MESSAGE || s.includes('Lien expiré')) return { code: 'EXPIRED', message: EXPIRED_MESSAGE }
  if (/ENOSPC|No space left|disk is full|espace insuffisant/i.test(s)) return { code: 'DISK_FULL', message: MESSAGES.DISK_FULL }
  if (/\bDRM\b|drm protected|widevine|playready|fairplay/i.test(s)) return { code: 'PROTECTED', message: MESSAGES.PROTECTED }
  if (/Unsupported URL|URL non support/i.test(s)) return { code: 'UNSUPPORTED', message: MESSAGES.UNSUPPORTED }
  if (/Sign in|log ?in required|login required|requires authentication|use --cookies|private video|account is private|HTTP Error 401/i.test(s)) {
    return { code: 'LOGIN_REQUIRED', message: MESSAGES.LOGIN_REQUIRED }
  }
  if (/Video unavailable|HTTP Error 404|\b404\b|Not Found|has been removed|no longer available|Vidéo indisponible/i.test(s)) {
    return { code: 'NOT_FOUND', message: MESSAGES.NOT_FOUND }
  }
  if (/IP address is blocked|blocked from accessing|geo.?restrict|not available in your country/i.test(s)) {
    return { code: 'ACCESS_DENIED', message: MESSAGES.ACCESS_DENIED }
  }
  if (/HTTP Error 403|\b403\b|Forbidden|HTTP Error 410|\b410\b/i.test(s)) {
    return isPage ? { code: 'ACCESS_DENIED', message: MESSAGES.ACCESS_DENIED } : { code: 'EXPIRED', message: EXPIRED_MESSAGE }
  }
  if (/ENOTFOUND|EAI_AGAIN|ECONNRESET|ECONNREFUSED|ETIMEDOUT|ENETUNREACH|socket hang up|timed? ?out|Timeout|getaddrinfo|Connection reset|Network is unreachable|urlopen error|Failed to resolve|Temporary failure in name resolution|Pas de connexion/i.test(s)) {
    return { code: 'NETWORK', message: MESSAGES.NETWORK }
  }
  return { code: 'UNKNOWN', message: s || 'Échec du téléchargement.' }
}
