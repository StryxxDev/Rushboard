import './style.css'
import { Engine, type RunResult } from './game/engine'
import { GameAudio } from './game/audio'
import { generateCourse, hashSeed, type GameMode } from './game/course'
import { simulateBot, ghostNameFor, SKILL_BY_RANK, type GhostData } from './game/bot'
import {
  fetchChallengeGhost,
  fetchLeaderboardRemote,
  fetchRankedCandidates,
  onlineEnabled,
  submitRunRemote,
} from './game/supabase'
import {
  CAPES,
  GLB_CHARACTERS,
  RANKS,
  SKINS,
  formatDist,
  formatTime,
  loadProfile,
  loadRecords,
  rankFor,
  rankIndex,
  rankProgress,
  saveProfile,
  saveRecord,
  type Profile,
} from './game/storage'

const q = (sel: string) => document.querySelector(sel) as HTMLElement
const qIn = (sel: string) => document.querySelector(sel) as HTMLInputElement

const MODE_LABEL: Record<GameMode, string> = {
  normal: 'NORMAL',
  rhythm: 'RITMO',
  training: 'TREINO',
  ranked: 'RANKED',
  duel: '1V1',
  tournament: 'TORNEIO',
}

let profile: Profile = loadProfile()
const audio = new GameAudio()

let view: 'lobby' | 'playing' | 'over' = 'lobby'
let retryFn: (() => void) | null = null
let currentSeedText = ''
let nextFn: (() => void) | null = null
let uploadedFile: File | null = null
let queueTimers: number[] = []
let countdownTimer: number | null = null
let bannerTimer: number | null = null
let coinFlashTimer: number | null = null

interface DuelLocalState {
  seed: string
  p1Name: string
  p2Name: string
  score: [number, number]
  stage: 'p1' | 'p2'
  p1Recording: GhostData | null
  p1TimeMs: number
}
let duelLocal: DuelLocalState | null = null
let duelCodeScore: [number, number] = [0, 0]
try {
  const raw = localStorage.getItem('rb_duel_code_score')
  if (raw) duelCodeScore = JSON.parse(raw) as [number, number]
} catch { /* ignore */ }

let tourneyRound = 0
let tourneyResults: boolean[] = []

const engine = new Engine(q('#game') as HTMLCanvasElement, audio, {
  onHud: (h) => {
    q('#hudTime').textContent = formatTime(h.timeMs)
    q('#hudDist').textContent = formatDist(h.dist)
    q('#hudScore').textContent = h.score.toLocaleString('pt-BR')
    q('#hudSpeed').textContent = `×${h.speedMult.toFixed(1)}`
    const gb = q('#ghostBar')
    if (h.ghost) {
      gb.hidden = false
      q('#ghostName').textContent = h.ghost.name
      const pct = Math.round(h.ghost.progress * 100)
      ;(q('#ghostFill') as HTMLElement).style.width = `${pct}%`
      ;(q('#ghostDot') as HTMLElement).style.left = `${pct}%`
      q('#ghostStatus').textContent = h.ghost.dead
        ? 'caiu!'
        : h.ghost.ahead
          ? 'à frente'
          : 'atrás…'
    } else {
      gb.hidden = true
    }
  },
  onCountdown: (n) => {
    const el = q('#countdown')
    if (n > 0) {
      el.hidden = false
      el.classList.remove('go')
      el.textContent = String(n)
      el.classList.remove('pop')
      void el.offsetWidth
      el.classList.add('pop')
      audio.count(false)
    } else {
      el.hidden = false
      el.classList.add('go')
      el.textContent = 'VAI!'
      el.classList.remove('pop')
      void el.offsetWidth
      el.classList.add('pop')
      audio.count(true)
      if (countdownTimer) window.clearTimeout(countdownTimer)
      countdownTimer = window.setTimeout(() => { el.hidden = true }, 650)
    }
  },
  onCoinHit: () => {
    const f = q('#coinFlash')
    f.classList.add('hit')
    if (coinFlashTimer) window.clearTimeout(coinFlashTimer)
    coinFlashTimer = window.setTimeout(() => f.classList.remove('hit'), 90)
  },
  onPauseChange: (paused) => {
    q('#pauseOverlay').hidden = !paused
  },
  onGameOver: (r) => handleGameOver(r),
})

function randomSeed(): string {
  return `rb${Math.random().toString(36).slice(2, 10)}`
}

function makeCode(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  let code = ''
  for (let i = 0; i < 5; i++) code += alphabet[Math.floor(Math.random() * alphabet.length)]
  return code
}

function toast(msg: string, ms = 2600) {
  const t = q('#toast')
  t.textContent = msg
  t.hidden = false
  window.setTimeout(() => { t.hidden = true }, ms)
}

function showVsBanner(title: string, sub: string) {
  const b = q('#vsBanner')
  b.innerHTML = `${title}<small>${sub}</small>`
  b.hidden = false
  if (bannerTimer) window.clearTimeout(bannerTimer)
  bannerTimer = window.setTimeout(() => { b.hidden = true }, 2200)
}

// ---------- lobby / perfil ----------
function applyCosmetics() {
  const skin = SKINS.find((s) => s.id === profile.skin) ?? SKINS[0]
  const cape = CAPES.find((c) => c.id === profile.cape) ?? CAPES[0]
  engine.setCosmetics(skin.color, cape.color, cape.color2, cape.id !== 'nenhuma', cape.file ? { file: cape.file, height: cape.modelHeight ?? 0.92, rotationY: cape.modelRotationY ?? 180 } : null)
}

function renderProfileUI() {
  q('#profileNameTop').textContent = profile.name
  q('#profileRankTop').textContent = `${rankFor(profile.rankPoints)} · ${profile.rankPoints} pts`
  q('#avatarLetter').textContent = (profile.name.trim()[0] ?? 'J').toUpperCase()
  q('#heroRank').textContent = rankFor(profile.rankPoints)
  q('#heroPoints').textContent = `${profile.rankPoints} pts`
  const prog = rankProgress(profile.rankPoints)
  ;(q('#heroRankFill') as HTMLElement).style.width = `${Math.round(prog.frac * 100)}%`
  const idx = rankIndex(profile.rankPoints)
  q('#heroRankNext').textContent = prog.next === null
    ? 'Rank máximo alcançado. Lenda!'
    : `Faltam ${prog.next - profile.rankPoints} pts para ${RANKS[idx + 1]}`
  const chips: string[] = []
  const modes: GameMode[] = ['normal', 'rhythm', 'training']
  for (const m of modes) {
    const best = profile.best[m]
    if (best) chips.push(`<span class="best-chip">${MODE_LABEL[m]} <b>${formatTime(best)}</b></span>`)
  }
  q('#bestChips').innerHTML = chips.join('')
  const rhythmRecord = q('#rhythmRecord')
  if (rhythmRecord) {
    rhythmRecord.textContent = profile.best.rhythm
      ? `Seu recorde no Ritmo: ${formatTime(profile.best.rhythm)}`
      : 'Sem recorde ainda — seja o primeiro!'
  }
  renderCharPicker()
  const nameInput = qIn('#profileNameInput')
  if (document.activeElement !== nameInput) nameInput.value = profile.name
}

let loadingModelId: string | null = null
function renderCharPicker() {
  const wrap = q('#charPicker')
  if (!wrap) return
  const opts = [
    { id: 'padrao', name: 'Padrão', icon: '🏃', color: '#ff7a1a', color2: '#ff2e88' },
    ...GLB_CHARACTERS.map((c) => ({ id: c.id, name: c.name, icon: c.icon, color: c.color, color2: c.color2 })),
  ]
  const sel = GLB_CHARACTERS.some((c) => c.id === profile.model) ? profile.model : 'padrao'
  wrap.innerHTML = `<span class="char-picker-label">👤 Personagem</span>` + opts.map((o) => `
    <button class="char-opt ${sel === o.id ? 'sel' : ''}" data-char="${o.id}" title="${o.name}">
      <span class="co-icon" style="background:linear-gradient(150deg,${o.color},${o.color2})">${o.icon}</span>
      <span class="co-name">${loadingModelId === o.id ? '…' : o.name}</span>
    </button>`).join('')
  wrap.querySelectorAll('[data-char]').forEach((el) => {
    el.addEventListener('click', () => {
      audio.ensure(); audio.click()
      void selectModel((el as HTMLElement).dataset.char!)
    })
  })
}
async function selectModel(id: string) {
  if (loadingModelId) return
  if (id === 'padrao') {
    profile.model = 'padrao'
    saveProfile(profile)
    engine.clearCharacterModel()
    applyCosmetics()
    renderLocker()
    renderProfileUI()
    toast('Personagem padrão ativado.')
    return
  }
  const c = GLB_CHARACTERS.find((m) => m.id === id)
  if (!c) return
  loadingModelId = id
  profile.model = id
  saveProfile(profile)
  renderLocker()
  try {
    const msg = await engine.loadCharacterFromUrl(c.file, c.height, c.rotationY)
    toast(`✓ ${c.name} aplicado (${msg})`)
  } catch (err) {
    console.error('Falha ao carregar personagem GLB:', err)
    profile.model = 'padrao'
    saveProfile(profile)
    engine.clearCharacterModel()
    toast(`⚠ Não consegui carregar ${c.name}.`)
  } finally {
    loadingModelId = null
    renderProfileUI()
    renderLocker()
  }
}

function renderLocker() {
  const modelGrid = q('#modelGrid')
  if (modelGrid) {
    const stdSel = profile.model === 'padrao' || !GLB_CHARACTERS.some((m) => m.id === profile.model)
    modelGrid.innerHTML = `
      <button class="swatch ${stdSel ? 'sel' : ''}" data-model="padrao">
        <span class="sw glb-thumb" style="background:linear-gradient(150deg,#ff7a1a,#ff2e88)">🏃</span>
        <b>Padrão</b><small>Corredor procedural com skins e capas</small>
      </button>` + GLB_CHARACTERS.map((c) => `
      <button class="swatch ${profile.model === c.id ? 'sel' : ''}" data-model="${c.id}">
        <span class="sw glb-thumb" style="background:linear-gradient(150deg,${c.color},${c.color2})">${c.icon}</span>
        <b>${c.name}</b><small>${loadingModelId === c.id ? 'Carregando…' : c.desc} · GLB</small>
      </button>`).join('')
    modelGrid.querySelectorAll('[data-model]').forEach((el) => {
      el.addEventListener('click', () => {
        audio.ensure(); audio.click()
        void selectModel((el as HTMLElement).dataset.model!)
      })
    })
  }
  const skinGrid = q('#skinGrid')
  skinGrid.innerHTML = SKINS.map((s) => `
    <button class="swatch ${profile.skin === s.id ? 'sel' : ''}" data-skin="${s.id}">
      <span class="sw" style="background:${s.color}"></span><b>${s.name}</b><small>${s.desc}</small>
    </button>`).join('')
  skinGrid.querySelectorAll('[data-skin]').forEach((el) => {
    el.addEventListener('click', () => {
      profile.skin = (el as HTMLElement).dataset.skin!
      saveProfile(profile)
      applyCosmetics()
      renderLocker()
      audio.ensure(); audio.click()
    })
  })
  const capeGrid = q('#capeGrid')
  capeGrid.innerHTML = CAPES.map((c) => {
    const locked = !profile.unlocks.includes(c.id)
    const bg = c.color2 ? `linear-gradient(160deg, ${c.color}, ${c.color2})` : c.color
    return `
    <button class="swatch ${profile.cape === c.id ? 'sel' : ''} ${locked ? 'locked' : ''}" data-cape="${c.id}">
      <span class="sw" style="background:${bg}"></span><b>${c.name}</b><small>${locked ? '🔒 ' : ''}${c.desc}</small>
    </button>`
  }).join('')
  capeGrid.querySelectorAll('[data-cape]').forEach((el) => {
    el.addEventListener('click', () => {
      const id = (el as HTMLElement).dataset.cape!
      if (!profile.unlocks.includes(id)) {
        toast('🔒 Vença um torneio para desbloquear a capa Campeão!')
        return
      }
      profile.cape = id
      saveProfile(profile)
      applyCosmetics()
      renderLocker()
      audio.ensure(); audio.click()
    })
  })
}

function renderRankLadder() {
  const cur = rankIndex(profile.rankPoints)
  q('#rankLadder').innerHTML = RANKS.map((r, i) => `
    <div class="rank-step ${i === cur ? 'current' : i < cur ? 'done' : ''}"><b>${r}</b>${i + 1}</div>`).join('')
}

let lbFilter: string = 'all'
let lbToken = 0
async function renderLeaderboard() {
  const token = ++lbToken
  const body = q('#lbBody')
  const source = q('#lbSource')
  body.innerHTML = '<tr><td colspan="5">Buscando no Supabase…</td></tr>'
  let remote = null
  if (onlineEnabled) {
    try { remote = await fetchLeaderboardRemote(lbFilter) } catch { remote = null }
  }
  if (token !== lbToken) return
  if (remote && remote.length > 0) {
    const youName = profile.name.trim().toLowerCase()
    body.innerHTML = remote.map((r, i) => {
      const you = r.name.trim().toLowerCase() === youName
      const modeLabel = MODE_LABEL[r.mode as GameMode] ?? r.mode.toUpperCase()
      return `<tr class="${you ? 'you' : ''}">
        <td>${i === 0 ? '🥇' : i === 1 ? '🥈' : i === 2 ? '🥉' : i + 1}</td>
        <td>${escapeHtml(r.name)}${you ? ' (você)' : ''}</td>
        <td><span class="mode-pill">${modeLabel}</span></td>
        <td><b>${formatTime(r.time_ms)}</b></td>
        <td>${formatDist(r.distance)}</td>
      </tr>`
    }).join('')
    source.textContent = '🌐 Ranking online — projeto blocks-surf no Supabase'
    return
  }
  let records = loadRecords()
  if (lbFilter !== 'all') records = records.filter((r) => r.mode === lbFilter)
  records.sort((a, b) => b.timeMs - a.timeMs)
  const top = records.slice(0, 15)
  body.innerHTML = top.length
    ? top.map((r, i) => `
      <tr class="${r.you ? 'you' : ''}">
        <td>${i === 0 ? '🥇' : i === 1 ? '🥈' : i === 2 ? '🥉' : i + 1}</td>
        <td>${escapeHtml(r.name)}${r.you ? ' (você)' : ''}</td>
        <td><span class="mode-pill">${MODE_LABEL[r.mode]}</span></td>
        <td><b>${formatTime(r.timeMs)}</b></td>
        <td>${formatDist(r.dist)}</td>
      </tr>`).join('')
    : '<tr><td colspan="5">Nenhuma corrida ainda. Seja o primeiro!</td></tr>'
  source.textContent = onlineEnabled
    ? 'Ranking online ainda vazio aqui — mostrando os recordes deste navegador'
    : 'Modo local — mostrando os recordes deste navegador'
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!))
}

function nextSaturday20h(): Date {
  const now = new Date()
  const d = new Date(now)
  d.setHours(20, 0, 0, 0)
  let add = (6 - now.getDay() + 7) % 7 // sábado = 6
  if (add === 0 && now.getTime() > d.getTime()) add = 7
  d.setDate(d.getDate() + add)
  return d
}

function renderTournament() {
  const when = nextSaturday20h()
  q('#tourneyWhen').textContent = when.toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: 'short' }) + ' · 20h'
  const rounds = ['Quartas de final', 'Semifinal', 'Final']
  const opps = ['Prata · "bia.veloz"', 'Ouro · "TouroLouco"', 'Diamante · "MajuNoCoin"']
  q('#bracket').innerHTML = rounds.map((r, i) => {
    const won = tourneyResults[i]
    const live = tourneyRound === i && view !== 'playing'
    const cls = won ? 'won' : live ? 'live' : ''
    return `<div class="round ${cls}"><span>${r}</span><span>${won ? '✔ vencida' : `vs ${opps[i]}`}</span></div>`
  }).join('')
}

// ---------- sheets ----------
function openSheet(name: string) {
  document.querySelectorAll('.sheet').forEach((s) => {
    ;(s as HTMLElement).hidden = (s as HTMLElement).dataset.sheet !== name
  })
  q('#sheetOverlay').hidden = false
  if (name === 'locker') renderLocker()
  if (name === 'leaderboard') renderLeaderboard()
  if (name === 'ranked') renderRankLadder()
  if (name === 'tournament') renderTournament()
  if (name === 'duel') {
    const out = qIn('#duelCodeOut')
    if (!out.value) out.value = makeCode()
    renderDuelScore()
  }
}
function closeSheets() { q('#sheetOverlay').hidden = true }
function sheetOpen() { return !q('#sheetOverlay').hidden }

q('#sheetClose').addEventListener('click', () => { audio.ensure(); audio.click(); closeSheets() })
q('#sheetOverlay').addEventListener('click', (e) => { if (e.target === e.currentTarget) closeSheets() })

function bindTopButton(id: string, fn: () => void) {
  q(id).addEventListener('click', () => { audio.ensure(); fn() })
}
bindTopButton('#helpBtn', () => openSheet('help'))
bindTopButton('#leaderBtn', () => openSheet('leaderboard'))
bindTopButton('#lockerBtn', () => openSheet('locker'))
bindTopButton('#profileChip', () => openSheet('locker'))
bindTopButton('#logoBtn', () => { if (view !== 'playing') goLobby() })
bindTopButton('#fullBtn', () => {
  if (document.fullscreenElement) void document.exitFullscreen()
  else void document.documentElement.requestFullscreen().catch(() => toast('Tela cheia não disponível aqui.'))
})
bindTopButton('#soundBtn', () => {
  audio.ensure()
  audio.setMuted(!audio.muted)
  updateSoundIcon()
  audio.click()
})
const ICON_SOUND_ON = '<svg viewBox="0 0 24 24"><path d="M11 5 6 9H2v6h4l5 4V5z" fill="currentColor" stroke="none"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>'
const ICON_SOUND_OFF = '<svg viewBox="0 0 24 24"><path d="M11 5 6 9H2v6h4l5 4V5z" fill="currentColor" stroke="none"/><line x1="22" y1="9" x2="16" y2="15"/><line x1="16" y1="9" x2="22" y2="15"/></svg>'
function updateSoundIcon() { q('#soundBtn').innerHTML = audio.muted ? ICON_SOUND_OFF : ICON_SOUND_ON }
updateSoundIcon()

qIn('#profileNameInput').addEventListener('input', () => {
  const v = qIn('#profileNameInput').value.trim()
  if (v) {
    profile.name = v
    saveProfile(profile)
    renderProfileUI()
  }
})


// importar GLB do computador do jogador (teste imediato, sem enviar o arquivo)
q('#glbApplyBtn').addEventListener('click', async () => {
  const input = qIn('#glbFile')
  const file = input.files?.[0]
  const status = q('#glbStatus')
  if (!file) {
    toast('Escolha um arquivo .glb primeiro.')
    return
  }
  const slot = (q('#glbSlot') as HTMLSelectElement).value
  const rotation = Number((q('#glbRotation') as HTMLSelectElement).value) || 0
  const btn = q('#glbApplyBtn') as HTMLButtonElement
  btn.disabled = true
  btn.textContent = 'Carregando…'
  status.textContent = `Carregando ${file.name}…`
  audio.ensure()
  try {
    const msg = slot === 'train'
      ? await engine.importTrainModel(file, rotation)
      : await engine.importCharacterModel(file, rotation)
    status.textContent = `✓ ${file.name} aplicado (${msg}). Feche esta janela e corra!`
    toast('📦 Modelo GLB aplicado!')
    audio.click()
  } catch (err) {
    console.error('Falha ao carregar GLB:', err)
    status.textContent = 'Não consegui ler esse arquivo. Confira se é um .glb válido (binário) e tente de novo.'
    toast('⚠ Esse .glb não pôde ser carregado.')
  } finally {
    btn.disabled = false
    btn.textContent = 'Aplicar modelo'
  }
})
q('#glbClearBtn').addEventListener('click', () => {
  engine.clearImportedModels()
  q('#glbStatus').textContent = 'Modelos padrão restaurados.'
  qIn('#glbFile').value = ''
  audio.click()
})

document.querySelectorAll('[data-lbtab]').forEach((el) => {
  el.addEventListener('click', () => {
    document.querySelectorAll('[data-lbtab]').forEach((x) => x.classList.remove('active'))
    el.classList.add('active')
    lbFilter = (el as HTMLElement).dataset.lbtab!
    renderLeaderboard()
    audio.click()
  })
})

document.querySelectorAll('[data-dueltab]').forEach((el) => {
  el.addEventListener('click', () => {
    document.querySelectorAll('[data-dueltab]').forEach((x) => x.classList.remove('active'))
    el.classList.add('active')
    const tab = (el as HTMLElement).dataset.dueltab
    document.querySelectorAll('[data-duelpanel]').forEach((p) => {
      ;(p as HTMLElement).hidden = (p as HTMLElement).dataset.duelpanel !== tab
    })
    audio.click()
  })
})

// ---------- início de corrida ----------
function beginRunInternal(mode: GameMode, seed: string, ghost: GhostData | null, playerName: string, banner?: string) {
  closeSheets()
  q('#queueOverlay').hidden = true
  q('#lobby').hidden = true
  q('#overPanel').hidden = true
  q('#pauseOverlay').hidden = true
  q('#hud').hidden = false
  q('#topbar').hidden = true
  q('#hudMode').textContent = MODE_LABEL[mode]
  q('#ghostBar').hidden = !ghost
  view = 'playing'

  audio.ensure()
  if (mode === 'rhythm') {
    const source = (document.querySelector('input[name="musicSource"]:checked') as HTMLInputElement | null)?.value ?? 'generated'
    if (source === 'upload' && uploadedFile) audio.playUploaded(uploadedFile)
    else if (audio.hasUploaded && source !== 'upload') audio.stopUploaded()
    if (!(source === 'upload' && uploadedFile)) audio.startBeat()
  } else {
    audio.stopMusic()
  }

  engine.startRun({ mode, seed, ghost, playerName })
  if (banner) showVsBanner(banner, ghost ? `👻 ${ghost.name} · sobreviveu ${formatTime(ghost.survivalTime)}` : MODE_LABEL[mode])
}

function startSolo(mode: 'normal' | 'training') {
  const seed = randomSeed()
  retryFn = () => startSolo(mode)
  beginRun(mode, seed, null, profile.name)
}

function startRhythm() {
  const source = (document.querySelector('input[name="musicSource"]:checked') as HTMLInputElement | null)?.value ?? 'generated'
  if (source === 'upload' && !uploadedFile) {
    toast('♪ Escolha um arquivo de áudio — ou volte para a batida gerada.')
    return
  }
  const seed = randomSeed()
  retryFn = () => startRhythm()
  beginRun('rhythm', seed, null, profile.name)
}

qIn('#musicFile').addEventListener('change', () => {
  const file = qIn('#musicFile').files?.[0] ?? null
  uploadedFile = file
  q('#musicFileName').textContent = file ? `♪ ${file.name}` : 'Nenhum arquivo escolhido.'
  if (file) {
    const up = document.querySelector('input[name="musicSource"][value="upload"]') as HTMLInputElement
    up.checked = true
  }
})
q('#rhythmPlayBtn').addEventListener('click', () => { audio.ensure(); startRhythm() })

// ranked com fila
const OPP_ENTER_NAMES = ['bia.veloz', 'TouroLouco', 'kiko_runner', 'MajuNoCoin', 'pedro_zz', 'LaraHop', 'vini_flip', 'RafaSprint', 'duda_triple']
function startRankedQueue() {
  closeSheets()
  q('#queueOverlay').hidden = false
  q('#opponentCard').hidden = true
  ;(q('#queueOverlay .spinner') as HTMLElement).style.display = ''
  q('#queueTitle').textContent = 'Procurando rival…'
  q('#queueText').textContent = 'Nível próximo ao seu. Mesmo percurso — quem dura mais, vence.'
  audio.ensure(); audio.click()

  let oppName = OPP_ENTER_NAMES[Math.floor(Math.random() * OPP_ENTER_NAMES.length)]
  let oppPoints = Math.max(0, Math.min(2400, profile.rankPoints + Math.floor(Math.random() * 121) - 60))
  let skillIdx = rankIndex(oppPoints)
  let oppIsRemote = false
  let oppBestTimeMs = 0
  const skillIdxForTime = (ms: number) =>
    ms < 25000 ? 1 : ms < 45000 ? 2 : ms < 80000 ? 3 : ms < 130000 ? 4 : ms < 200000 ? 5 : ms < 320000 ? 6 : 7
  void fetchRankedCandidates(profile.name).then((cands) => {
    if (!cands.length) return
    const playerBestMs = Object.values(profile.best).reduce<number>((m, v) => Math.max(m, v ?? 0), 0)
    const targetMs = playerBestMs > 0 ? playerBestMs : 30000
    const nearest = [...cands]
      .sort((a, b) => Math.abs(a.bestTimeMs - targetMs) - Math.abs(b.bestTimeMs - targetMs))
      .slice(0, 5)
    const pick = nearest[Math.floor(Math.random() * nearest.length)]
    oppName = pick.name
    oppIsRemote = true
    oppBestTimeMs = pick.bestTimeMs
    oppPoints = Math.max(0, Math.min(2400, Math.round(pick.bestTimeMs / 1000)))
    skillIdx = skillIdxForTime(pick.bestTimeMs)
  }).catch(() => { /* mantém rival da casa */ })

  queueTimers.forEach((t) => window.clearTimeout(t))
  queueTimers = [
    window.setTimeout(() => { audio.count(false) }, 700),
    window.setTimeout(() => {
      q('#queueTitle').textContent = 'Rival encontrado!'
      q('#opponentCard').hidden = false
      ;(q('#queueOverlay .spinner') as HTMLElement).style.display = 'none'
      q('#oppAvatar').textContent = oppName[0].toUpperCase()
      q('#oppName').textContent = oppName
      q('#oppRank').textContent = oppIsRemote ? `${rankFor(oppPoints)} · recorde online ${formatTime(oppBestTimeMs)}` : `${rankFor(oppPoints)} · ${oppPoints} pts`
      q('#queueText').textContent = oppIsRemote ? '🌐 Rival real do ranking online! Mesmo percurso para os dois…' : 'Preparando o mesmo percurso para os dois…'
      audio.count(true)
    }, 1400),
    window.setTimeout(() => {
      const seed = randomSeed()
      const course = generateCourse(seed, 'ranked')
      const ghost = simulateBot(course, oppName, SKILL_BY_RANK(skillIdx), Date.now() % 100000)
      retryFn = () => startRankedQueue()
      beginRun('ranked', seed, ghost, profile.name, `◆ ${profile.name} × 👻 ${oppName}`)
    }, 2400),
  ]
}
q('#rankedPlayBtn').addEventListener('click', () => startRankedQueue())
q('#cancelQueueBtn').addEventListener('click', () => {
  queueTimers.forEach((t) => window.clearTimeout(t))
  q('#queueOverlay').hidden = true
  audio.click()
})

// 1v1 código
q('#duelNewCodeBtn').addEventListener('click', () => {
  qIn('#duelCodeOut').value = makeCode()
  audio.click()
})
let duelCodeLoading = false
async function startDuelCode(codeRaw: string) {
  if (duelCodeLoading) return
  const code = codeRaw.trim().toUpperCase()
  if (code.length < 3) {
    toast('Digite um código com pelo menos 3 letras/números.')
    return
  }
  duelCodeLoading = true
  const btn = q('#duelCodePlayBtn') as HTMLButtonElement
  btn.disabled = true
  btn.textContent = 'Procurando fantasma…'
  try {
    const seed = `duel-${code}`
    const remoteGhost = await Promise.race([
      fetchChallengeGhost(hashSeed(seed), profile.name),
      new Promise<null>((res) => window.setTimeout(() => res(null), 6000)),
    ])
    const ghost = remoteGhost ?? simulateBot(
      generateCourse(seed, 'duel'),
      ghostNameFor(code),
      SKILL_BY_RANK(3),
      parseInt(code.replace(/[^0-9A-Z]/gi, ''), 36) % 100000 || 12345,
    )
    retryFn = () => { void startDuelCode(code) }
    beginRun(
      'duel',
      seed,
      ghost,
      profile.name,
      remoteGhost ? `⚔ Código ${code} · fantasma de ${remoteGhost.name}` : `⚔ Código ${code} · primeiro a 3`,
    )
    if (remoteGhost) toast(`👻 ${remoteGhost.name} já correu este código: ${formatTime(remoteGhost.survivalTime)}`)
  } finally {
    duelCodeLoading = false
    btn.disabled = false
    btn.textContent = 'Correr com este código'
  }
}
q('#duelCodePlayBtn').addEventListener('click', () => { audio.ensure(); startDuelCode(qIn('#duelCodeIn').value) })

// 1v1 mesmo PC
function renderDuelScore() {
  q('#duelScoreP1').textContent = String(duelLocal?.score[0] ?? 0)
  q('#duelScoreP2').textContent = String(duelLocal?.score[1] ?? 0)
}
function startDuelLocalP1() {
  if (!duelLocal) return
  duelLocal.stage = 'p1'
  duelLocal.p1Recording = null
  const { seed, p1Name } = duelLocal
  retryFn = () => startDuelLocalP1()
  beginRun('duel', seed, null, p1Name, `⚔ ${p1Name} corre primeiro`)
}
function startDuelLocalP2() {
  if (!duelLocal || !duelLocal.p1Recording) return
  duelLocal.stage = 'p2'
  const { seed, p2Name, p1Recording } = duelLocal
  retryFn = () => startDuelLocalP2()
  beginRun('duel', seed, p1Recording, p2Name, `⚔ ${p2Name} × fantasma de ${p1Recording.name}`)
}
q('#duelLocalPlayBtn').addEventListener('click', () => {
  audio.ensure()
  const p1 = qIn('#duelP1Name').value.trim() || 'Jogador 1'
  const p2 = qIn('#duelP2Name').value.trim() || 'Jogador 2'
  duelLocal = {
    seed: randomSeed(),
    p1Name: p1,
    p2Name: p2,
    score: duelLocal?.score ?? [0, 0],
    stage: 'p1',
    p1Recording: null,
    p1TimeMs: 0,
  }
  startDuelLocalP1()
})
q('#duelResetBtn').addEventListener('click', () => {
  if (duelLocal) duelLocal.score = [0, 0]
  duelCodeScore = [0, 0]
  localStorage.setItem('rb_duel_code_score', JSON.stringify(duelCodeScore))
  renderDuelScore()
  toast('Placar zerado. Primeiro a 3!')
  audio.click()
})

// torneio
const TOURNEY_SKILL = [2, 4, 6]
const TOURNEY_OPPS = ['bia.veloz', 'TouroLouco', 'MajuNoCoin']
function startTournamentRound(round: number) {
  tourneyRound = round
  const seed = randomSeed()
  const course = generateCourse(seed, 'tournament')
  const ghost = simulateBot(course, TOURNEY_OPPS[round], SKILL_BY_RANK(TOURNEY_SKILL[round]), 9000 + round * 777)
  retryFn = () => startTournamentRound(round)
  beginRun('tournament', seed, ghost, profile.name, `♛ ${['Quartas', 'Semifinal', 'Final'][round]} · 👻 ${TOURNEY_OPPS[round]}`)
}
q('#tourneyPlayBtn').addEventListener('click', () => {
  audio.ensure()
  tourneyResults = []
  startTournamentRound(0)
})

// CTAs do hero
q('#playNowBtn')?.addEventListener('click', () => { audio.ensure(); audio.click(); startSolo('normal') })
q('#tourneyCtaBtn')?.addEventListener('click', () => { audio.ensure(); audio.click(); openSheet('tournament') })

// cartões do lobby
document.querySelectorAll('.mode-card').forEach((card) => {
  card.addEventListener('click', () => {
    audio.ensure(); audio.click()
    const mode = (card as HTMLElement).dataset.mode as GameMode
    if (mode === 'normal' || mode === 'training') startSolo(mode)
    else if (mode === 'rhythm') openSheet('rhythm')
    else if (mode === 'ranked') openSheet('ranked')
    else if (mode === 'duel') openSheet('duel')
    else if (mode === 'tournament') openSheet('tournament')
  })
})

// ---------- fim de corrida ----------
function handleGameOver(r: RunResult) {
  view = 'over'
  audio.stopMusic()

  const isYou = r.recording.name === profile.name
  const prevBest = profile.best[r.mode] ?? 0
  const isRecord = isYou && r.timeMs > prevBest && r.timeMs > 3000
  if (isYou) {
    if (r.timeMs > prevBest) profile.best[r.mode] = r.timeMs
    if (r.dist > (profile.bestDist[r.mode] ?? 0)) profile.bestDist[r.mode] = r.dist
  }
  saveRecord({
    name: r.recording.name,
    mode: r.mode,
    timeMs: r.timeMs,
    dist: r.dist,
    score: r.score,
    date: new Date().toISOString(),
    you: isYou,
  })
  saveProfile(profile)
  renderProfileUI()
  if (r.timeMs >= 3000) {
    void submitRunRemote({
      name: r.recording.name,
      mode: r.mode,
      timeMs: r.timeMs,
      dist: r.dist,
      score: r.score,
      cause: r.reason,
      seedNumber: hashSeed(currentSeedText || String(r.mode)),
      recording: currentCtx?.kind === 'duelCode' ? r.recording : null,
    }).then((ok) => {
      if (ok && (currentCtx?.kind === 'duelCode' || isRecord)) toast('🌐 Corrida enviada ao ranking online!')
    })
  }

  q('#overReason').textContent = r.reason
  const badge = q('#overBadge')
  badge.textContent = r.cause === 'coin' ? 'MOEDA TOCADA!' : 'FIM DA CORRIDA'
  badge.classList.toggle('coin', r.cause === 'coin')
  q('#overTime').textContent = formatTime(r.timeMs)
  q('#overDist').textContent = formatDist(r.dist)
  q('#overScore').textContent = r.score.toLocaleString('pt-BR')
  q('#overBest').textContent = profile.best[r.mode] ? formatTime(profile.best[r.mode]!) : formatTime(r.timeMs)
  q('#overRecord').hidden = !isRecord
  q('#overVersus').textContent = ''
  q('#overRankLine').hidden = true
  q('#nextStepBtn').hidden = true
  nextFn = null
  q('#retryBtn').textContent = 'Correr de novo'

  const ghost = (engine as unknown as { ghost?: GhostData | null }).ghost ?? null
  void ghost

  // contexto guardado no momento do início (tipos de duelo/ranked/torneio)
  const ctx = currentCtx
  if (ctx?.kind === 'ranked' && ctx.ghost) {
    const win = r.timeMs > ctx.ghost.survivalTime
    const delta = win ? 18 : -12
    profile.rankPoints = Math.max(0, profile.rankPoints + delta)
    if (win) profile.wins++; else profile.losses++
    saveProfile(profile)
    renderProfileUI()
    renderRankLadder()
    q('#overVersus').textContent = win
      ? `🏆 Você venceu ${ctx.ghost.name} (${formatTime(ctx.ghost.survivalTime)})! ${ctx.ghost.deathReason ?? ''}`
      : `👻 ${ctx.ghost.name} venceu (${formatTime(ctx.ghost.survivalTime)}). ${ctx.ghost.deathReason ?? ''}`
    const line = q('#overRankLine')
    line.hidden = false
    line.innerHTML = `${win ? '<span class="plus">+18 pts</span>' : '<span class="minus">−12 pts</span>'} · Agora: <b>${rankFor(profile.rankPoints)}</b> (${profile.rankPoints} pts)`
    q('#retryBtn').textContent = 'Nova partida ranked'
    if (win) audio.win(); else audio.lose()
  } else if (ctx?.kind === 'duelCode' && ctx.ghost) {
    const win = r.timeMs > ctx.ghost.survivalTime
    if (win) duelCodeScore[0]++; else duelCodeScore[1]++
    localStorage.setItem('rb_duel_code_score', JSON.stringify(duelCodeScore))
    const champion = duelCodeScore[0] >= 3 || duelCodeScore[1] >= 3
    q('#overVersus').textContent = win
      ? `Rodada sua! Placar ${duelCodeScore[0]} × ${duelCodeScore[1]}${champion ? ' — você fechou o duelo em 3!' : ''}`
      : `Rodada de ${ctx.ghost.name}. Placar ${duelCodeScore[0]} × ${duelCodeScore[1]}${champion ? ' — duelo encerrado.' : ''}`
    q('#overVersus').style.color = win ? 'var(--green)' : '#22d3ee'
    const nb = q('#nextStepBtn')
    nb.hidden = false
    if (champion) {
      nb.textContent = 'Novo duelo (gerar código)'
      nextFn = () => {
        duelCodeScore = [0, 0]
        localStorage.setItem('rb_duel_code_score', JSON.stringify(duelCodeScore))
        qIn('#duelCodeOut').value = makeCode()
        goLobby()
        openSheet('duel')
      }
    } else {
      nb.textContent = 'Próxima rodada (mesmo código)'
      nextFn = () => startDuelCode(ctx.code)
    }
    if (win) audio.win(); else audio.lose()
  } else if (ctx?.kind === 'duelLocal' && duelLocal) {
    q('#overVersus').style.color = '#22d3ee'
    if (duelLocal.stage === 'p1') {
      duelLocal.p1Recording = r.recording
      duelLocal.p1TimeMs = r.timeMs
      q('#overVersus').textContent = `${duelLocal.p1Name}: ${formatTime(r.timeMs)} — agora ${duelLocal.p2Name} repete o percurso com esse fantasma!`
      q('#retryBtn').textContent = `${duelLocal.p1Name} tentar de novo`
      const nb = q('#nextStepBtn')
      nb.hidden = false
      nb.textContent = `${duelLocal.p2Name} corre agora`
      nextFn = () => startDuelLocalP2()
      audio.click()
    } else {
      const p2win = r.timeMs > duelLocal.p1TimeMs
      if (p2win) duelLocal.score[1]++; else duelLocal.score[0]++
      const [s1, s2] = duelLocal.score
      renderDuelScore()
      const champion = s1 >= 3 || s2 >= 3
      const winnerName = champion ? (s1 >= 3 ? duelLocal.p1Name : duelLocal.p2Name) : ''
      q('#overVersus').textContent = champion
        ? `🏆 ${winnerName} venceu o duelo por ${s1} × ${s2}!`
        : `${p2win ? duelLocal.p2Name : duelLocal.p1Name} levou a rodada (${formatTime(Math.max(r.timeMs, duelLocal.p1TimeMs))}). Placar ${s1} × ${s2} — primeiro a 3.`
      q('#retryBtn').textContent = `${duelLocal.p2Name} repetir a rodada`
      const nb = q('#nextStepBtn')
      nb.hidden = false
      if (champion) {
        nb.textContent = 'Novo duelo'
        nextFn = () => {
          if (duelLocal) { duelLocal.score = [0, 0]; duelLocal.seed = randomSeed() }
          renderDuelScore()
          startDuelLocalP1()
        }
      } else {
        nb.textContent = 'Próxima rodada'
        nextFn = () => {
          if (duelLocal) duelLocal.seed = randomSeed()
          startDuelLocalP1()
        }
      }
      if (p2win) audio.win(); else audio.lose()
    }
  } else if (ctx?.kind === 'tournament' && ctx.ghost) {
    const win = r.timeMs > ctx.ghost.survivalTime
    tourneyResults[ctx.round] = win
    if (win && ctx.round < 2) {
      q('#overVersus').textContent = `✔ ${ctx.ghost.name} ficou para trás! Próxima: ${['semifinal', 'final'][ctx.round]}.`
      const nb = q('#nextStepBtn')
      nb.hidden = false
      nb.textContent = ctx.round === 0 ? 'Ir para a semifinal' : 'Ir para a grande final'
      nextFn = () => startTournamentRound(ctx.round + 1)
      audio.win()
    } else if (win) {
      if (!profile.unlocks.includes('campeao')) profile.unlocks.push('campeao')
      profile.cape = 'campeao'
      saveProfile(profile)
      applyCosmetics()
      q('#overVersus').textContent = '♛ CAMPEÃO DO TORNEIO! A capa Campeão é sua — vista no locker.'
      const nb = q('#nextStepBtn')
      nb.hidden = false
      nb.textContent = 'Voltar ao lobby'
      nextFn = () => goLobby()
      audio.win()
    } else {
      q('#overVersus').textContent = `Eliminado por ${ctx.ghost.name} (${formatTime(ctx.ghost.survivalTime)}). O torneio recomeça do zero.`
      const nb = q('#nextStepBtn')
      nb.hidden = false
      nb.textContent = 'Tentar o torneio de novo'
      nextFn = () => { tourneyResults = []; startTournamentRound(0) }
      audio.lose()
    }
    q('#retryBtn').textContent = 'Repetir esta corrida'
  } else {
    if (isRecord) audio.win(); else audio.lose()
  }

  q('#overPanel').hidden = false
  q('#hud').hidden = true
}

// contexto da corrida atual (para decidir a tela de fim)
type RunCtx =
  | { kind: 'solo' }
  | { kind: 'ranked'; ghost: GhostData | null }
  | { kind: 'duelCode'; code: string; ghost: GhostData | null }
  | { kind: 'duelLocal' }
  | { kind: 'tournament'; round: number; ghost: GhostData | null }
let currentCtx: RunCtx = { kind: 'solo' }

// embrulha beginRun registrando o contexto certo por modo
function beginRun(mode: GameMode, seed: string, ghost: GhostData | null, playerName: string, banner?: string) {
  currentSeedText = seed
  if (mode === 'ranked') currentCtx = { kind: 'ranked', ghost }
  else if (mode === 'tournament') currentCtx = { kind: 'tournament', round: tourneyRound, ghost }
  else if (mode === 'duel' && duelLocal && duelLocal.stage === 'p2' && ghost?.name === duelLocal.p1Name) currentCtx = { kind: 'duelLocal' }
  else if (mode === 'duel' && duelLocal && duelLocal.stage === 'p1' && !ghost && duelLocal.p1Recording === null && seed === duelLocal.seed) currentCtx = { kind: 'duelLocal' }
  else if (mode === 'duel') {
    const code = seed.startsWith('duel-') ? seed.slice(5) : ''
    currentCtx = code ? { kind: 'duelCode', code, ghost } : { kind: 'solo' }
  } else currentCtx = { kind: 'solo' }
  beginRunInternal(mode, seed, ghost, playerName, banner)
}

q('#retryBtn').addEventListener('click', (e) => {
  ;(e.currentTarget as HTMLElement).blur()
  if (retryFn) { audio.ensure(); retryFn() }
})
q('#nextStepBtn').addEventListener('click', (e) => {
  ;(e.currentTarget as HTMLElement).blur()
  if (nextFn) { audio.ensure(); nextFn() }
})
q('#overMenuBtn').addEventListener('click', () => { audio.click(); goLobby() })

function goLobby() {
  view = 'lobby'
  engine.toMenu()
  audio.stopMusic()
  q('#overPanel').hidden = true
  q('#hud').hidden = true
  q('#pauseOverlay').hidden = true
  q('#lobby').hidden = false
  q('#topbar').hidden = false
  renderProfileUI()
  renderTournament()
}

// pausa
q('#pauseBtn').addEventListener('click', () => engine.pauseToggle())
q('#resumeBtn').addEventListener('click', () => engine.pauseToggle())
q('#restartBtn').addEventListener('click', () => {
  engine.pauseToggle()
  if (retryFn) retryFn()
})
q('#quitBtn').addEventListener('click', () => { audio.click(); goLobby() })

// controles touch (botões)
document.querySelectorAll('#touchControls button').forEach((btn) => {
  btn.addEventListener('pointerdown', (e) => {
    e.preventDefault()
    audio.ensure()
    const act = (btn as HTMLElement).dataset.act
    if (act === 'left') engine.move(-1)
    else if (act === 'right') engine.move(1)
    else if (act === 'jump') engine.jump()
    else if (act === 'roll') engine.roll()
  })
})

// teclado global
window.addEventListener('keydown', (e) => {
  const target = e.target as HTMLElement
  const inInput = target.tagName === 'INPUT' || target.tagName === 'TEXTAREA'
  if (e.code === 'Escape') {
    if (!q('#queueOverlay').hidden) {
      queueTimers.forEach((t) => window.clearTimeout(t))
      q('#queueOverlay').hidden = true
      return
    }
    if (sheetOpen()) { closeSheets(); return }
    if (view === 'playing') { engine.pauseToggle(); return }
    if (view === 'over') { goLobby(); return }
  }
  if (inInput) return
  audio.ensure()
  if (e.code === 'KeyM') { audio.setMuted(!audio.muted); updateSoundIcon(); return }
    if (view === 'playing' && (e.code === 'KeyP')) engine.pauseToggle()
  else if (view === 'over') {
    if (e.code === 'Space' || e.code === 'Enter' || e.code === 'KeyR') {
      e.preventDefault()
      if (retryFn) retryFn()
    } else if (e.code === 'KeyH') goLobby()
  } else if (view === 'lobby' && e.code === 'Enter' && !sheetOpen()) {
    startSolo('normal')
  }
})
window.addEventListener('pointerdown', () => audio.ensure(), { passive: true })
document.addEventListener('visibilitychange', () => {
  if (document.hidden && view === 'playing' && engine.isPlaying && !engine.isPaused) engine.pauseToggle()
})

// ---------- boot ----------
applyCosmetics()
if (profile.model && profile.model !== 'padrao') {
  const c = GLB_CHARACTERS.find((m) => m.id === profile.model)
  if (c) {
    void engine.loadCharacterFromUrl(c.file, c.height, c.rotationY).catch(() => {
      profile.model = 'padrao'
      saveProfile(profile)
    })
  }
}
renderProfileUI()
renderLocker()
renderRankLadder()
renderTournament()
renderLeaderboard()
engine.toMenu()
