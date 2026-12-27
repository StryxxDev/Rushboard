// Curso determinístico (mesma seed = mesmo percurso) usado por
// treino, ranked (fantasma), 1v1 por código e torneio.

export type GameMode = 'normal' | 'rhythm' | 'training' | 'ranked' | 'duel' | 'tournament'
export type ItemType = 'coin' | 'low' | 'high' | 'train' | 'ramp'
export type LaneAction = 'none' | 'jump' | 'roll' | 'roof' | 'blocked'

export interface CourseItem {
  /** distância (m) percorrida pelo jogador quando o centro do item está nele */
  dist: number
  lane: number // 0,1,2
  type: ItemType
  len: number
  /** altura do centro da moeda (apenas moedas) */
  y: number
  /** topo (trens/rampas) */
  top: number
}

export interface LaneInfo {
  /** passar por esta pista sem ação já é seguro */
  safe: boolean
  action: LaneAction
}

export interface Pattern {
  id: number
  kind: string
  atDist: number
  length: number
  items: CourseItem[]
  laneInfo: LaneInfo[]
}

export interface Course {
  seed: number
  mode: GameMode
  patterns: Pattern[]
}

export const LANE_X = [-2.3, 0, 2.3]
export const TRAIN_TOP = 2.9

export function hashSeed(seed: string | number): number {
  const s = String(seed)
  let h = 2166136261
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return h >>> 0
}

export function mulberry32(seed: number) {
  let a = seed >>> 0
  return () => {
    a |= 0
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export function speedMultiplierAt(dist: number, mode: GameMode): number {
  const cap = mode === 'training' ? 2.25 : 4
  return Math.min(cap, 1 + dist / 1500)
}

export function speedAt(dist: number, mode: GameMode): number {
  return 13 * speedMultiplierAt(dist, mode)
}

const clamp01 = (v: number) => Math.max(0, Math.min(1, v))

interface RelItem extends Omit<CourseItem, 'dist'> {
  offset: number
}

export function generateCourse(seedInput: string | number, mode: GameMode): Course {
  const seed = typeof seedInput === 'number' ? seedInput >>> 0 : hashSeed(seedInput)
  const rnd = mulberry32(seed)
  const patterns: Pattern[] = []

  const pick = <T,>(arr: T[]) => arr[Math.floor(rnd() * arr.length)]
  const ri = (min: number, max: number) => min + rnd() * (max - min)

  const baseLaneInfo = (): LaneInfo[] => [
    { safe: true, action: 'none' },
    { safe: true, action: 'none' },
    { safe: true, action: 'none' },
  ]

  const coinTrail = (lane: number, items: RelItem[], info: LaneInfo[], start = 0, count = 7, y = 0.95) => {
    for (let i = 0; i < count; i++) {
      items.push({ offset: start + i * 1.15, lane, type: 'coin', len: 0, y, top: 0 })
    }
    info[lane] = { safe: false, action: 'jump' }
  }

  const builders: Record<string, (at: number) => Pattern> = {
    coinTrail: (at) => {
      const items: RelItem[] = []
      const info = baseLaneInfo()
      const lane = Math.floor(rnd() * 3)
      coinTrail(lane, items, info)
      return finish(at, 'coinTrail', items, info, 9)
    },
    coinArcTrap: (at) => {
      const items: RelItem[] = []
      const info = baseLaneInfo()
      const lane = Math.floor(rnd() * 3)
      items.push({ offset: 3.4, lane, type: 'low', len: 0.5, y: 0, top: 0.85 })
      const arcY = [1.1, 1.95, 2.35, 2.35, 1.95, 1.1]
      arcY.forEach((y, i) => items.push({ offset: 0.8 + i * 1.05, lane, type: 'coin', len: 0, y, top: 0 }))
      info[lane] = { safe: false, action: 'blocked' }
      return finish(at, 'coinArcTrap', items, info, 8)
    },
    lowBarriers: (at) => {
      const items: RelItem[] = []
      const info = baseLaneInfo()
      const lanes = rnd() < 0.45 ? [0, 1, 2] : rnd() < 0.5 ? [0, 2] : [pick([0, 1, 2])]
      lanes.forEach((lane) => {
        items.push({ offset: 0, lane, type: 'low', len: 0.5, y: 0, top: 0.85 })
        info[lane] = { safe: false, action: 'jump' }
      })
      return finish(at, 'lowBarriers', items, info, 2)
    },
    highBarriers: (at) => {
      const items: RelItem[] = []
      const info = baseLaneInfo()
      const lanes = rnd() < 0.45 ? [0, 1, 2] : rnd() < 0.5 ? [1, 2] : [pick([0, 1, 2])]
      lanes.forEach((lane) => {
        items.push({ offset: 0, lane, type: 'high', len: 0.5, y: 0, top: 0 })
        info[lane] = { safe: false, action: 'roll' }
      })
      return finish(at, 'highBarriers', items, info, 2)
    },
    mixedDoors: (at) => {
      const items: RelItem[] = []
      const info = baseLaneInfo()
      const order = [0, 1, 2].sort(() => rnd() - 0.5)
      items.push({ offset: 0, lane: order[0], type: 'low', len: 0.5, y: 0, top: 0.85 })
      info[order[0]] = { safe: false, action: 'jump' }
      items.push({ offset: 0, lane: order[1], type: 'high', len: 0.5, y: 0, top: 0 })
      info[order[1]] = { safe: false, action: 'roll' }
      coinTrail(order[2], items, info, -3, 6)
      return finish(at, 'mixedDoors', items, info, 8)
    },
    train: (at) => {
      const items: RelItem[] = []
      const info = baseLaneInfo()
      const lane = Math.floor(rnd() * 3)
      const len = ri(15, 27)
      items.push({ offset: len / 2, lane, type: 'train', len, y: 0, top: TRAIN_TOP })
      info[lane] = { safe: false, action: 'blocked' }
      if (rnd() < 0.55) {
        const other = (lane + 1 + Math.floor(rnd() * 2)) % 3
        coinTrail(other, items, info, len * 0.35, 6)
      }
      return finish(at, 'train', items, info, len + 2)
    },
    doubleTrain: (at) => {
      const items: RelItem[] = []
      const info = baseLaneInfo()
      const free = Math.floor(rnd() * 3)
      const lenA = ri(16, 26)
      const lenB = ri(13, 22)
      for (let lane = 0; lane < 3; lane++) {
        if (lane === free) continue
        const len = lane === (free + 1) % 3 ? lenA : lenB
        items.push({ offset: len / 2, lane, type: 'train', len, y: 0, top: TRAIN_TOP })
        info[lane] = { safe: false, action: 'blocked' }
      }
      if (rnd() < 0.6) coinTrail(free, items, info, 4, 6)
      return finish(at, 'doubleTrain', items, info, Math.max(lenA, lenB) + 2)
    },
    trainRamp: (at) => {
      const items: RelItem[] = []
      const info = baseLaneInfo()
      const lane = Math.floor(rnd() * 3)
      const len = ri(17, 26)
      items.push({ offset: 3, lane, type: 'ramp', len: 6, y: 0, top: TRAIN_TOP })
      items.push({ offset: 6 + len / 2, lane, type: 'train', len, y: 0, top: TRAIN_TOP })
      info[lane] = { safe: false, action: 'roof' }
      if (rnd() < 0.7) {
        for (let i = 0; i < 5; i++) {
          items.push({ offset: 12 + i * 1.2, lane, type: 'coin', len: 0, y: TRAIN_TOP + 0.95, top: 0 })
        }
      }
      return finish(at, 'trainRamp', items, info, 6 + len + 2)
    },
    zigzagCoins: (at) => {
      const items: RelItem[] = []
      const info = baseLaneInfo()
      const a = Math.floor(rnd() * 3)
      let b = Math.floor(rnd() * 3)
      if (b === a) b = (b + 1) % 3
      coinTrail(a, items, info, 0, 5)
      coinTrail(b, items, info, 7, 5)
      return finish(at, 'zigzagCoins', items, info, 14)
    },
    tripleCoins: (at) => {
      const items: RelItem[] = []
      const info = baseLaneInfo()
      // permuta alturas: chão (pular) / meio (rolar) / alto (correr por baixo)
      const heights = [
        { y: 0.95, action: 'jump' as LaneAction },
        { y: 1.5, action: 'roll' as LaneAction },
        { y: 2.3, action: 'none' as LaneAction },
      ].sort(() => rnd() - 0.5)
      for (let lane = 0; lane < 3; lane++) {
        for (let i = 0; i < 3; i++) {
          items.push({ offset: i * 1.25, lane, type: 'coin', len: 0, y: heights[lane].y, top: 0 })
        }
        info[lane] = { safe: heights[lane].action === 'none', action: heights[lane].action }
      }
      return finish(at, 'tripleCoins', items, info, 5)
    },
    coinGate: (at) => {
      const items: RelItem[] = []
      const info = baseLaneInfo()
      const free = Math.floor(rnd() * 3)
      for (let lane = 0; lane < 3; lane++) {
        if (lane === free) {
          if (rnd() < 0.5) {
            items.push({ offset: 3, lane, type: 'low', len: 0.5, y: 0, top: 0.85 })
            info[lane] = { safe: false, action: 'jump' }
          } else {
            items.push({ offset: 3, lane, type: 'high', len: 0.5, y: 0, top: 0 })
            info[lane] = { safe: false, action: 'roll' }
          }
        } else {
          coinTrail(lane, items, info, 0, 7)
        }
      }
      return finish(at, 'coinGate', items, info, 10)
    },
    wallCombo: (at) => {
      const items: RelItem[] = []
      const info = baseLaneInfo()
      const order = [0, 1, 2].sort(() => rnd() - 0.5)
      items.push({ offset: 0, lane: order[0], type: 'low', len: 0.5, y: 0, top: 0.85 })
      info[order[0]] = { safe: false, action: 'jump' }
      items.push({ offset: 0, lane: order[1], type: 'high', len: 0.5, y: 0, top: 0 })
      info[order[1]] = { safe: false, action: 'roll' }
      const len = ri(13, 19)
      items.push({ offset: len / 2, lane: order[2], type: 'train', len, y: 0, top: TRAIN_TOP })
      info[order[2]] = { safe: false, action: 'blocked' }
      return finish(at, 'wallCombo', items, info, len + 2)
    },
  }

  function finish(at: number, kind: string, rel: RelItem[], info: LaneInfo[], length: number): Pattern {
    return {
      id: patterns.length,
      kind,
      atDist: at,
      length,
      items: rel.map((r) => ({ dist: at + r.offset, lane: r.lane, type: r.type, len: r.len, y: r.y, top: r.top })),
      laneInfo: info,
    }
  }

  let dist = 42
  const TARGET = 42000
  let lastKind = ''
  while (dist < TARGET) {
    const diff = clamp01(dist / 3500)
    let pool: string[]
    if (mode === 'training') {
      pool = ['tripleCoins', 'zigzagCoins', 'coinGate', 'doubleTrain', 'trainRamp', 'wallCombo', 'mixedDoors', 'tripleCoins', 'coinArcTrap']
    } else if (dist < 500) {
      pool = ['coinTrail', 'coinTrail', 'lowBarriers', 'highBarriers', 'coinArcTrap']
    } else if (diff < 0.45) {
      pool = ['coinTrail', 'lowBarriers', 'highBarriers', 'coinArcTrap', 'train', 'mixedDoors', 'zigzagCoins', 'coinGate']
    } else {
      pool = ['train', 'doubleTrain', 'trainRamp', 'mixedDoors', 'wallCombo', 'tripleCoins', 'zigzagCoins', 'coinGate', 'coinArcTrap', 'lowBarriers', 'highBarriers']
    }
    let kind = pick(pool)
    if (kind === lastKind && rnd() < 0.7) kind = pick(pool)
    const pattern = builders[kind](dist)
    patterns.push(pattern)
    lastKind = kind

    let gap: number
    if (mode === 'training') gap = ri(9, 15)
    else if (mode === 'rhythm') gap = ri(15, 23)
    else gap = ri(17 - diff * 5, 26 - diff * 7)
    dist += pattern.length + gap
  }

  return { seed, mode, patterns }
}

/** Resumo legível da causa para a tela de fim de corrida. */
export function describePatternKind(kind: string): string {
  const map: Record<string, string> = {
    coinTrail: 'uma trilha de moedas',
    coinArcTrap: 'um arco de moedas sobre a barreira',
    train: 'um trem',
    doubleTrain: 'dois trens',
    wallCombo: 'um paredão',
  }
  return map[kind] ?? 'uma armadilha'
}
