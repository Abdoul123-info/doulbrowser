import { sep, join } from 'path'

// [v2.6.0] Rangement automatique : un sous-dossier par type de fichier.
// Avant, tout ce qui n'etait pas audio allait dans Videos (installateurs et PDF compris).
export type SubFolder = 'Videos' | 'Audios' | 'Programmes' | 'Archives' | 'Documents'

export const ALL_SUBFOLDERS: SubFolder[] = ['Videos', 'Audios', 'Programmes', 'Archives', 'Documents']

const EXTENSION_FOLDERS: Record<string, SubFolder> = {
  exe: 'Programmes', msi: 'Programmes', apk: 'Programmes', dmg: 'Programmes', iso: 'Programmes',
  zip: 'Archives', rar: 'Archives', '7z': 'Archives', tar: 'Archives', gz: 'Archives', xz: 'Archives',
  pdf: 'Documents', doc: 'Documents', docx: 'Documents', xls: 'Documents', xlsx: 'Documents',
  ppt: 'Documents', pptx: 'Documents', epub: 'Documents', txt: 'Documents'
}

function extensionOf(name?: string): string {
  if (!name) return ''
  const clean = name.split('?')[0].split('#')[0]
  const last = clean.split(/[\\/]/).pop() || ''
  const dot = last.lastIndexOf('.')
  return dot > 0 ? last.slice(dot + 1).toLowerCase() : ''
}

/** Sous-dossier d'un telechargement : d'apres le nom du fichier, sinon l'adresse. */
export function getSubFolder(audioOnly: boolean, filename?: string, url?: string): SubFolder {
  if (audioOnly) return 'Audios'
  let ext = extensionOf(filename)
  if (!EXTENSION_FOLDERS[ext] && url) {
    try { ext = extensionOf(new URL(url).pathname) } catch { /* adresse invalide */ }
  }
  return EXTENSION_FOLDERS[ext] || 'Videos'
}

/** baseDir/<sous-dossier>, sans doubler le sous-dossier s'il est deja dans le chemin. */
export function withSubFolder(baseDir: string, subFolder: SubFolder): string {
  const already = baseDir.endsWith(subFolder) || baseDir.includes(sep + subFolder + sep) || baseDir.endsWith(sep + subFolder)
  return already ? baseDir : join(baseDir, subFolder)
}
