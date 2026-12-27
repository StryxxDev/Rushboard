import { type Course, LANE_X, TRAIN_TOP, speedAt, mulberry32 } from './course'

export interface GhostSample {
  t: number
  x: number
  y: number
  dist: number
  rolling: boolean
  dead: boolean
}

export interface GhostData {
  name: string
  samples: GhostSample[]
  survivalTime: number // ms
  survivalDist: number
  deathReason: string | null
}

export interface BotSkill {
  /** chance de errar a decisão em cada padrão (0..0.18) */
  errorRate: number
  /** segundos de antecedência com que enxerga o padrão */
  reaction: number
  label: string
}

export const SKILL_BY_RANK = (rankIdx: number): BotSkill => {
  const table: BotSkill[] = [
    { errorRate: 0.11, reaction: 0.65, label: 'Ferro' },
    { errorRate: 0.09, reaction: 0.75, label: 'Bronze' },
    { errorRate: 0.075, reaction: 0.85, label: 'Prata' },
    { errorRate: 0.06, reaction: 0.95, label: 'Ouro' },
    { errorRate: 0.047, reaction: 1.05, label: 'Platina' },
    { errorRate: 0.036, reaction: 1.15, label: 'Diamante' },
    { errorRate: 0.026, reaction: 1.3, label: 'Mítico' },
    { errorRate: 0.017, reaction: 1.5, label: 'Lenda' },
  ]
  return table[Math.max(0, Math.min(table.length - 1, rankIdx))]
}

const REASON_BY_KIND: Record<string, string> = {
  coinTrail: 'Pegou uma moeda numa trilha',
  coinArcTrap: 'Caiu no arco de moedas',
  tripleCoins: 'Tropeçou nas moedas triplas',
  zigzagCoins: 'Pegou uma moeda no zig-zag',
  coinGate: 'Pegou uma moeda no portão',
  train: 'Bateu num trem',
  doubleTrain: 'Ficou sem pista entre dois trens',
  wallCombo: 'Bateu no paredão',
  trainRamp: 'Errou a rampa do trem',
  mixedDoors: 'Errou a porta mista',
  lowBarriers: 'Bateu na barreira',
  highBarriers: 'Bateu na barreira alta',
}

/**
 * Simula um corredor fantasma sobre o mesmo percurso (mesma seed):
 * ele enxerga os padrões, escolhe a pista e executa a ação; pode errar
 * conforme a habilidade. O resultado vira amostras de posição para replay.
 */
export function simulateBot(course: Course, name: string, skill: BotSkill, seedForBot: number): GhostData {
  const rnd = mulberry32(seedForBot)
  const mode = course.mode
  const dt = 0.08

  let dist = 0
  let t = 0
  let lane = 1
  let x = LANE_X[1]
  let y = 0
  let vy = 0
  let rollingUntil = -1
  let grounded = true
  let decidedUpTo = -1
  let decisions = 0
  let pending: { atDist: number; action: 'jump' | 'roll'; lane: number } | null = null
  let roofPattern: { start: number; end: number; lane: number } | null = null
  let deadAtDist = Number.POSITIVE_INFINITY
  let deadReason: string | null = null
  const samples: GhostSample[] = [{ t: 0, x, y, dist: 0, rolling: false, dead: false }]

  const patterns = course.patterns

  for (let steps = 0; steps < 400000; steps++) {
    const speed = speedAt(dist, mode)
    const lookahead = speed * skill.reaction

    // decide o próximo padrão ainda não decidido dentro da janela de reação
    for (let i = decidedUpTo + 1; i < patterns.length; i++) {
      const p = patterns[i]
      if (p.atDist - dist > lookahead && i > decidedUpTo + 1) break
      if (p.atDist - dist > lookahead) break
      if (p.atDist < dist - 5) { decidedUpTo = i; continue }

      decisions++
      const error = decisions > 4 && dist > 220 && rnd() < skill.errorRate
      // avalia pistas: prefere segura; senão a de ação executável mais perto
      const scored = p.laneInfo.map((info, li) => {
        let score = Math.abs(li - lane) * 2
        if (info.safe) score -= 10
        else if (info.action === 'jump' || info.action === 'roll') score -= 4
        else if (info.action === 'roof') score -= 2
        else score += 10 // blocked
        return { li, info, score }
      }).sort((a, b) => a.score - b.score)

      let choice = scored[0]
      let willDie = false
      if (error) {
        // metade dos erros: troca para uma pista bloqueada; metade: atrasa a ação
        if (rnd() < 0.5) {
          const bad = scored.filter((s) => !s.info.safe && s.info.action === 'blocked')
          if (bad.length) choice = bad[Math.floor(rnd() * bad.length)]
          else willDie = true
        } else {
          willDie = true
        }
      }

      if (willDie || choice.info.action === 'blocked') {
        deadAtDist = p.atDist + 1.5
        deadReason = REASON_BY_KIND[p.kind] ?? 'Não sobreviveu'
        decidedUpTo = i
        break
      }

      lane = choice.li
      const act = choice.info.action
      if (act === 'jump' || act === 'roll') {
        pending = { atDist: Math.max(dist + 1, p.atDist - speed * 0.32), action: act, lane }
      } else if (act === 'roof') {
        const train = p.items.find((it) => it.type === 'train')
        if (train) roofPattern = { start: train.dist - train.len / 2, end: train.dist + train.len / 2, lane }
      }
      decidedUpTo = i
    }

    if (pending && dist >= pending.atDist) {
      if (pending.action === 'jump' && grounded) {
        vy = 9.6
        grounded = false
      } else if (pending.action === 'roll') {
        if (!grounded) vy = Math.min(vy, -16)
        rollingUntil = t + 0.65
      }
      pending = null
    }

    // altura do chão: teto do trem se estiver na rampa/trem escolhido
    let groundY = 0
    if (roofPattern && lane === roofPattern.lane && dist >= roofPattern.start - 6 && dist <= roofPattern.end + 2) {
      if (dist < roofPattern.start) {
        const k = Math.max(0, Math.min(1, (dist - (roofPattern.start - 6)) / 6))
        groundY = k * TRAIN_TOP
      } else {
        groundY = TRAIN_TOP
      }
    }

    if (!grounded || y > groundY + 0.01) {
      vy -= 23 * dt
      y += vy * dt
      grounded = false
      if (y <= groundY) { y = groundY; vy = 0; grounded = true }
    } else {
      y = groundY
    }

    // moedas no teto do trem: bot rola/pula por instinto (aproximação visual)
    x += (LANE_X[lane] - x) * Math.min(1, dt * 9)

    const isDead = dist >= deadAtDist
    samples.push({ t, x, y, dist, rolling: t <= rollingUntil, dead: isDead })
    if (isDead) {
      samples.push({ t: t + 0.1, x, y: Math.max(0, y - 0.4), dist, rolling: false, dead: true })
      return { name, samples, survivalTime: Math.round(t * 1000), survivalDist: Math.round(dist), deathReason: deadReason }
    }

    dist += speed * dt
    t += dt
  }

  return { name, samples, survivalTime: Math.round(t * 1000), survivalDist: Math.round(dist), deathReason: deadReason }
}

export function ghostNameFor(seedText: string): string {
  const names = ['RafaSprint', 'bia.veloz', 'TouroLouco', 'kiko_runner', 'MajuNoCoin', 'pedro_zz', 'LaraHop', 'vini_flip']
  let h = 0
  for (const ch of seedText) h = (h * 31 + ch.charCodeAt(0)) >>> 0
  return names[h % names.length]
}
