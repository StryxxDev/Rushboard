import type { GameMode } from './course'

export interface LockerItem { id: string; name: string; color: string; color2?: string; desc: string; file?: string; modelHeight?: number; modelRotationY?: number }

export const SKINS: LockerItem[] = [
  { id: 'padrao', name: 'Runner', color: '#ff7a1a', desc: 'Laranja clássico' },
  { id: 'oceano', name: 'Oceano', color: '#1a9bff', desc: 'Azul profundo' },
  { id: 'neon', name: 'Néon', color: '#22e07a', desc: 'Verde neon' },
  { id: 'magenta', name: 'Magenta', color: '#ff2e88', desc: 'Rosa choque' },
  { id: 'roxo', name: 'Ultravioleta', color: '#8b5bff', desc: 'Roxo cósmico' },
  { id: 'dourado', name: 'Dourado', color: '#ffc21a', desc: 'Brilho de campeão' },
]

export const CAPES: LockerItem[] = [
  { id: 'nenhuma', name: 'Sem capa', color: '#000000', desc: 'Visual limpo' },
  { id: 'vermelha', name: 'Vermelha', color: '#e53935', desc: 'Clássica' },
  { id: 'galaxia', name: 'Galáxia', color: '#5b3df5', color2: '#ff2e88', desc: 'Nebulosa roxa' },
  { id: 'fogo', name: 'Fênix', color: '#ff7a1a', color2: '#e53935', desc: 'Chamas vivas' },
  { id: 'oceano', name: 'Abissal', color: '#0fb5c9', color2: '#1a9bff', desc: 'Profundezas' },
  { id: 'dourada', name: 'Real', color: '#ffc21a', color2: '#ff8c1a', desc: 'Ouro maciço' },
  { id: 'sombra', name: 'Sombra', color: '#23232e', desc: 'Quase invisível' },
  { id: 'brasil', name: 'Brasil', color: '#009b3a', color2: '#fedf00', desc: 'Capa GLB · bandeira do Brasil', file: '/models/capas/capa-brasil.glb', modelHeight: 0.92, modelRotationY: 180 },
  { id: 'rb', name: 'RB', color: '#14141c', color2: '#cfd4e6', desc: 'Capa GLB · logo RB', file: '/models/capas/capa-rb.glb', modelHeight: 0.92, modelRotationY: 180 },
  { id: 'campeao', name: 'Campeão do Torneio', color: '#ffffff', color2: '#ffc21a', desc: 'Vença um torneio para desbloquear' },
]

export interface GlbCharacter {
  id: string
  name: string
  file: string
  height: number
  rotationY: number
  desc: string
  color: string
  color2: string
  icon: string
}

export const GLB_CHARACTERS: GlbCharacter[] = [
  { id: 'chibi-ninja', name: 'Chibi Ninja', file: '/models/personagens/chibi-ninja.glb', height: 1.62, rotationY: 180, desc: 'Cabeça grande, corpo compacto', color: '#ff2e88', color2: '#8b5bff', icon: '🥷' },
  { id: 'esqueleto-street', name: 'Esqueleto Street', file: '/models/personagens/esqueleto-street.glb', height: 1.92, rotationY: 180, desc: 'Ossos e streetwear', color: '#cfd4e6', color2: '#4a4a63', icon: '💀' },
  { id: 'runner-ninja', name: 'Runner Ninja', file: '/models/personagens/runner-ninja.glb', height: 1.85, rotationY: 180, desc: 'Ninja corredor', color: '#ff7a1a', color2: '#e53935', icon: '⚡' },
]

export interface Profile {
  name: string
  rankPoints: number
  wins: number
  losses: number
  skin: string
  cape: string
  model: string
  unlocks: string[]
  best: Partial<Record<GameMode, number>>
  bestDist: Partial<Record<GameMode, number>>
}

export interface RunRecord {
  name: string
  mode: GameMode
  timeMs: number
  dist: number
  score: number
  date: string
  you?: boolean
}

export const RANKS = ['Ferro', 'Bronze', 'Prata', 'Ouro', 'Platina', 'Diamante', 'Mítico', 'Lenda'] as const
const RANK_THRESHOLDS = [0, 100, 260, 470, 730, 1050, 1450, 1950]

export function rankIndex(points: number): number {
  let idx = 0
  RANK_THRESHOLDS.forEach((t, i) => { if (points >= t) idx = i })
  return idx
}
export function rankFor(points: number): string { return RANKS[rankIndex(points)] }
export function rankProgress(points: number): { floor: number; next: number | null; frac: number } {
  const idx = rankIndex(points)
  const floor = RANK_THRESHOLDS[idx]
  const next = idx < RANK_THRESHOLDS.length - 1 ? RANK_THRESHOLDS[idx + 1] : null
  const frac = next === null ? 1 : Math.max(0, Math.min(1, (points - floor) / (next - floor)))
  return { floor, next, frac }
}

const PROFILE_KEY = 'rb_profile_v1'
const RECORDS_KEY = 'rb_records_v1'

export function defaultProfile(): Profile {
  return {
    name: 'Jogador',
    rankPoints: 0,
    wins: 0,
    losses: 0,
    skin: 'padrao',
    cape: 'fogo',
    model: 'runner-ninja',
    unlocks: ['padrao', 'oceano', 'neon', 'magenta', 'roxo', 'dourado', 'vermelha', 'galaxia', 'fogo', 'dourada', 'sombra', 'brasil', 'rb'],
    best: {},
    bestDist: {},
  }
}

export function loadProfile(): Profile {
  try {
    const raw = localStorage.getItem(PROFILE_KEY)
    if (!raw) return defaultProfile()
    const parsed = JSON.parse(raw) as Profile
    const merged = { ...defaultProfile(), ...parsed }
    merged.unlocks = [...new Set([...defaultProfile().unlocks, ...(parsed.unlocks ?? [])])]
    return merged
  } catch {
    return defaultProfile()
  }
}

export function saveProfile(p: Profile) {
  try { localStorage.setItem(PROFILE_KEY, JSON.stringify(p)) } catch { /* ignore */ }
}

const DEMO_RECORDS: Omit<RunRecord, 'you'>[] = [
  { name: 'm4rcos_09', mode: 'rhythm', timeMs: 254310, dist: 32180, score: 812400, date: 'demo' },
  { name: 'LiaFerreira', mode: 'normal', timeMs: 187450, dist: 21340, score: 468200, date: 'demo' },
  { name: 'tio_patinho', mode: 'training', timeMs: 142800, dist: 11230, score: 224900, date: 'demo' },
  { name: 'BrxzzRunner', mode: 'rhythm', timeMs: 121660, dist: 14980, score: 371050, date: 'demo' },
  { name: 'no_coin_nina', mode: 'normal', timeMs: 98420, dist: 10610, score: 198700, date: 'demo' },
  { name: 'K4IO', mode: 'training', timeMs: 87300, dist: 7210, score: 131480, date: 'demo' },
  { name: 'duda_triple', mode: 'normal', timeMs: 61040, dist: 6340, score: 104200, date: 'demo' },
  { name: 'enzo.surf', mode: 'rhythm', timeMs: 45210, dist: 4410, score: 68900, date: 'demo' },
]

export function loadRecords(): RunRecord[] {
  try {
    const raw = localStorage.getItem(RECORDS_KEY)
    if (!raw) {
      localStorage.setItem(RECORDS_KEY, JSON.stringify([]))
      return [...DEMO_RECORDS]
    }
    const mine = JSON.parse(raw) as RunRecord[]
    return [...mine, ...DEMO_RECORDS]
  } catch {
    return [...DEMO_RECORDS]
  }
}

export function saveRecord(r: RunRecord) {
  try {
    const raw = localStorage.getItem(RECORDS_KEY)
    const mine: RunRecord[] = raw ? (JSON.parse(raw) as RunRecord[]) : []
    mine.push(r)
    mine.sort((a, b) => b.timeMs - a.timeMs)
    localStorage.setItem(RECORDS_KEY, JSON.stringify(mine.slice(0, 120)))
  } catch { /* ignore */ }
}

export function clearRecords() {
  localStorage.setItem(RECORDS_KEY, JSON.stringify([]))
}

export function formatTime(ms: number): string {
  const totalSec = ms / 1000
  const m = Math.floor(totalSec / 60)
  const s = totalSec - m * 60
  const ss = s.toFixed(2).padStart(5, '0')
  return m > 0 ? `${m}:${ss}` : `${ss}`
}

export function formatDist(m: number): string {
  return m >= 1000 ? `${(m / 1000).toFixed(2)} km` : `${Math.floor(m)} m`
}
