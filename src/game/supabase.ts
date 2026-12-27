import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import type { GhostData, GhostSample } from './bot'
import type { GameMode } from './course'

// Projeto "blocks-surf" (sa-east-1) — tabela `scores` existente, estendida pela
// migration `rushboard_online` (time_ms, cause, recording + insert para anon).
// A chave publishable é pública por design (RLS protege a tabela); pode ser
// sobrescrita pelas variáveis VITE_SUPABASE_URL / VITE_SUPABASE_PUBLISHABLE_KEY.
const FALLBACK_URL = 'https://fjkjkbgsbnopjeqvdbdc.supabase.co'
const FALLBACK_PUBLISHABLE_KEY = 'sb_publishable_x6fuoEKpAY00AekwVecnng_xc5TEHsW'

const url = import.meta.env.VITE_SUPABASE_URL || FALLBACK_URL
const key =
  import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY ||
  import.meta.env.VITE_SUPABASE_ANON_KEY ||
  FALLBACK_PUBLISHABLE_KEY

export const supabase: SupabaseClient | null = url && key ? createClient(url, key) : null
export const onlineEnabled = !!supabase

export interface RemoteScore {
  name: string
  score: number
  distance: number
  coins: number
  mode: string
  seed: number | null
  time_ms: number
  cause: string | null
  created_at: string
}

export interface RankedCandidate {
  name: string
  bestTimeMs: number
  bestScore: number
}

const RUSHBOARD_MODES = ['normal', 'training', 'rhythm', 'ranked', 'duel', 'tournament']

function sanitizeName(name: string): string {
  const clean = name.trim().replace(/\s+/g, ' ').slice(0, 16)
  return clean.length > 0 ? clean : 'Jogador'
}

/** Amostra a gravação para caber com folga no banco (alvo ~900 pontos). */
function downsampleRecording(rec: GhostData): GhostData {
  const samples = rec.samples
  if (samples.length <= 900) return rec
  const step = Math.ceil(samples.length / 900)
  const picked: GhostSample[] = []
  for (let i = 0; i < samples.length; i += step) picked.push(samples[i])
  const last = samples[samples.length - 1]
  if (picked[picked.length - 1] !== last) picked.push(last)
  return { ...rec, samples: picked }
}

function validateRecording(raw: unknown): GhostData | null {
  if (!raw || typeof raw !== 'object') return null
  const rec = raw as Partial<GhostData>
  if (!Array.isArray(rec.samples) || rec.samples.length < 5) return null
  const samples: GhostSample[] = []
  for (const s of rec.samples as Partial<GhostSample>[]) {
    if (
      typeof s?.t === 'number' && typeof s?.x === 'number' &&
      typeof s?.y === 'number' && typeof s?.dist === 'number' &&
      Number.isFinite(s.t) && Number.isFinite(s.x) && Number.isFinite(s.y) && Number.isFinite(s.dist)
    ) {
      samples.push({ t: s.t, x: s.x, y: s.y, dist: s.dist, rolling: !!s.rolling, dead: !!s.dead })
    }
  }
  if (samples.length < 5) return null
  const last = samples[samples.length - 1]
  return {
    name: typeof rec.name === 'string' && rec.name.trim() ? rec.name.slice(0, 16) : 'Jogador',
    samples,
    survivalTime: typeof rec.survivalTime === 'number' ? rec.survivalTime : Math.round(last.t * 1000),
    survivalDist: typeof rec.survivalDist === 'number' ? rec.survivalDist : Math.round(last.dist),
    deathReason: typeof rec.deathReason === 'string' ? rec.deathReason : null,
  }
}

/**
 * Envia uma corrida terminada para a tabela `scores` do Supabase.
 * No Rushboard, moedas são sempre 0 (tocar numa encerra a corrida) e o
 * ranking principal é por `time_ms`. Gravação do fantasma só vai em 1v1
 * por código, para virar o desafio de quem entrar com o código depois.
 */
export async function submitRunRemote(args: {
  name: string
  mode: GameMode
  timeMs: number
  dist: number
  score: number
  cause: string
  seedNumber: number
  recording?: GhostData | null
}): Promise<boolean> {
  if (!supabase) return false
  try {
    const recording = args.recording ? downsampleRecording(args.recording) : null
    const { error } = await supabase.from('scores').insert({
      name: sanitizeName(args.name),
      score: Math.max(1, Math.floor(args.score)),
      distance: Math.max(1, Math.floor(args.dist)),
      coins: 0,
      mode: args.mode,
      seed: Math.floor(args.seedNumber),
      time_ms: Math.max(0, Math.floor(args.timeMs)),
      cause: args.cause.slice(0, 120),
      recording: recording ? JSON.parse(JSON.stringify(recording)) : null,
    })
    return !error
  } catch {
    return false
  }
}

export async function fetchLeaderboardRemote(modeFilter: string): Promise<RemoteScore[] | null> {
  if (!supabase) return null
  try {
    let query = supabase
      .from('scores')
      .select('name, score, distance, coins, mode, seed, time_ms, cause, created_at')
      .gt('time_ms', 0)
      .order('time_ms', { ascending: false })
      .order('created_at', { ascending: true })
      .limit(60)
    query = modeFilter === 'all'
      ? query.in('mode', RUSHBOARD_MODES)
      : query.eq('mode', modeFilter)
    const { data, error } = await query
    if (error || !data) return null
    return data as RemoteScore[]
  } catch {
    return null
  }
}

/** Melhor recorde gravado de alguém para um código 1v1 (mesma seed). */
export async function fetchChallengeGhost(seedNumber: number, excludeName: string): Promise<GhostData | null> {
  if (!supabase) return null
  try {
    const { data, error } = await supabase
      .from('scores')
      .select('name, time_ms, recording')
      .eq('seed', Math.floor(seedNumber))
      .eq('mode', 'duel')
      .not('recording', 'is', null)
      .order('time_ms', { ascending: false })
      .limit(5)
    if (error || !data || data.length === 0) return null
    const rows = data as { name: string; time_ms: number; recording: unknown }[]
    const chosen = rows.find((r) => r.name.toLowerCase() !== excludeName.trim().toLowerCase()) ?? rows[0]
    return validateRecording(chosen.recording)
  } catch {
    return null
  }
}

/** Jogadores reais do ranking (melhor tempo por nome) para a fila ranked. */
export async function fetchRankedCandidates(excludeName: string): Promise<RankedCandidate[]> {
  if (!supabase) return []
  try {
    const { data, error } = await supabase
      .from('scores')
      .select('name, time_ms, score, mode')
      .gt('time_ms', 5000)
      .in('mode', RUSHBOARD_MODES)
      .order('time_ms', { ascending: false })
      .limit(120)
    if (error || !data) return []
    const byName = new Map<string, RankedCandidate>()
    for (const row of data as { name: string; time_ms: number; score: number }[]) {
      if (row.name.trim().toLowerCase() === excludeName.trim().toLowerCase()) continue
      const keyName = row.name.trim()
      const prev = byName.get(keyName)
      if (!prev || row.time_ms > prev.bestTimeMs) {
        byName.set(keyName, { name: keyName.slice(0, 16), bestTimeMs: row.time_ms, bestScore: row.score })
      }
    }
    return [...byName.values()]
  } catch {
    return []
  }
}
