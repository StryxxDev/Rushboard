import * as THREE from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js'
import {
  type Course,
  type CourseItem,
  type GameMode,
  LANE_X,
  TRAIN_TOP,
  generateCourse,
  speedAt,
  speedMultiplierAt,
} from './course'
import { type GhostData, type GhostSample } from './bot'
import type { GameAudio } from './audio'

export interface RunConfig {
  mode: GameMode
  seed: string | number
  ghost?: GhostData | null
  playerName?: string
}

export interface RunResult {
  mode: GameMode
  timeMs: number
  dist: number
  score: number
  reason: string
  cause: 'coin' | 'crash'
  recording: GhostData
}

export interface HudState {
  timeMs: number
  dist: number
  speedMult: number
  score: number
  rhythmLevel: number
  ghost: { name: string; progress: number; dead: boolean; ahead: boolean } | null
}

interface Callbacks {
  onHud: (h: HudState) => void
  onGameOver: (r: RunResult) => void
  onCountdown: (n: number) => void
  onCoinHit: () => void
  onPauseChange: (paused: boolean) => void
}

type RunnerMats = {
  hoodie: THREE.MeshStandardMaterial
  cape: THREE.MeshStandardMaterial
  pants: THREE.MeshStandardMaterial
  skin: THREE.MeshStandardMaterial
  cap: THREE.MeshStandardMaterial
  shoe: THREE.MeshStandardMaterial
}

interface RunnerParts {
  root: THREE.Group
  inner: THREE.Group
  armL: THREE.Group
  armR: THREE.Group
  legL: THREE.Group
  legR: THREE.Group
  cape: THREE.Group
  mats: RunnerMats
}

interface ActiveItem {
  data: CourseItem
  obj: THREE.Object3D
  spin?: THREE.Object3D
}

const GRAVITY = 23
const JUMP_V = 9.8

function canvasTexture(w: number, h: number, draw: (g: CanvasRenderingContext2D) => void): THREE.CanvasTexture {
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  const g = c.getContext('2d')!
  draw(g)
  const tex = new THREE.CanvasTexture(c)
  tex.colorSpace = THREE.SRGBColorSpace
  tex.wrapS = THREE.RepeatWrapping
  tex.wrapT = THREE.RepeatWrapping
  return tex
}

function stripeTexture(a: string, b: string): THREE.CanvasTexture {
  return canvasTexture(128, 64, (g) => {
    g.fillStyle = a
    g.fillRect(0, 0, 128, 64)
    g.fillStyle = b
    for (let x = -64; x < 128; x += 32) {
      g.beginPath()
      g.moveTo(x, 64)
      g.lineTo(x + 16, 0)
      g.lineTo(x + 32, 0)
      g.lineTo(x + 16, 64)
      g.fill()
    }
  })
}

function buildingTexture(base: string): THREE.CanvasTexture {
  return canvasTexture(128, 256, (g) => {
    g.fillStyle = base
    g.fillRect(0, 0, 128, 256)
    for (let y = 10; y < 240; y += 22) {
      for (let x = 10; x < 118; x += 24) {
        const lit = Math.random() < 0.55
        g.fillStyle = lit ? (Math.random() < 0.3 ? '#ffd98a' : '#bfe9ff') : '#1b2334'
        g.fillRect(x, y, 14, 12)
      }
    }
  })
}

function graffitiTexture(): THREE.CanvasTexture {
  return canvasTexture(256, 64, (g) => {
    g.fillStyle = '#39415a'
    g.fillRect(0, 0, 256, 64)
    const colors = ['#ff2e88', '#1a9bff', '#ffc21a', '#22e07a', '#8b5bff']
    for (let i = 0; i < 9; i++) {
      g.fillStyle = colors[i % colors.length]
      g.globalAlpha = 0.85
      const x = Math.random() * 230
      const y = 12 + Math.random() * 34
      g.beginPath()
      g.ellipse(x, y, 14 + Math.random() * 26, 5 + Math.random() * 9, Math.random(), 0, Math.PI * 2)
      g.fill()
    }
    g.globalAlpha = 1
  })
}

function buildRunner(ghost = false): RunnerParts {
  const std = (color: string, extra: Partial<THREE.MeshStandardMaterialParameters> = {}) =>
    new THREE.MeshStandardMaterial({
      color,
      roughness: ghost ? 0.4 : 0.75,
      metalness: 0.05,
      transparent: ghost,
      opacity: ghost ? 0.5 : 1,
      emissive: ghost ? new THREE.Color('#22d3ee') : new THREE.Color('#000000'),
      emissiveIntensity: ghost ? 0.55 : 0,
      depthWrite: !ghost,
      ...extra,
    })

  const mats: RunnerMats = {
    hoodie: std('#ff7a1a'),
    cape: std('#e53935', { side: THREE.DoubleSide }),
    pants: std('#232838'),
    skin: std('#f2b183'),
    cap: std('#ffffff'),
    shoe: std('#f5f5f5'),
  }

  const root = new THREE.Group()
  const inner = new THREE.Group()
  root.add(inner)
  const shadowed = (m: THREE.Mesh) => { m.castShadow = !ghost; return m }

  // torso (hoodie)
  const torso = shadowed(new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.78, 0.38), mats.hoodie))
  torso.position.set(0, 1.24, 0)
  torso.rotation.x = -0.12
  inner.add(torso)
  const pocket = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.22, 0.04), mats.hoodie)
  pocket.position.set(0, 1.02, 0.21)
  inner.add(pocket)
  // mochila
  const pack = shadowed(new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.5, 0.18), mats.pants))
  pack.position.set(0, 1.3, 0.27)
  inner.add(pack)

  // cabeça + boné
  const head = shadowed(new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.42, 0.38), mats.skin))
  head.position.set(0, 1.84, -0.02)
  inner.add(head)
  const capTop = shadowed(new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.26, 0.14, 12), mats.cap))
  capTop.position.set(0, 2.08, -0.02)
  inner.add(capTop)
  const brim = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.05, 0.3), mats.cap)
  brim.position.set(0, 2.02, -0.3)
  inner.add(brim)

  const makeArm = (side: 1 | -1) => {
    const pivot = new THREE.Group()
    pivot.position.set(0.42 * side, 1.54, 0)
    const arm = shadowed(new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.62, 0.2), mats.hoodie))
    arm.position.set(0, -0.3, 0)
    pivot.add(arm)
    const hand = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.16, 0.18), mats.skin)
    hand.position.set(0, -0.64, 0)
    pivot.add(hand)
    inner.add(pivot)
    return pivot
  }
  const makeLeg = (side: 1 | -1) => {
    const pivot = new THREE.Group()
    pivot.position.set(0.19 * side, 0.94, 0)
    const leg = shadowed(new THREE.Mesh(new THREE.BoxGeometry(0.21, 0.68, 0.22), mats.pants))
    leg.position.set(0, -0.34, 0)
    pivot.add(leg)
    const shoe = shadowed(new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.13, 0.36), mats.shoe))
    shoe.position.set(0, -0.7, -0.05)
    pivot.add(shoe)
    inner.add(pivot)
    return pivot
  }
  const armL = makeArm(-1)
  const armR = makeArm(1)
  const legL = makeLeg(-1)
  const legR = makeLeg(1)

  // capa atrás (visível para a câmera)
  const cape = new THREE.Group()
  cape.position.set(0, 1.6, 0.3)
  const capeMesh = shadowed(new THREE.Mesh(new THREE.PlaneGeometry(0.6, 1.0, 1, 4), mats.cape))
  capeMesh.position.set(0, -0.48, 0.1)
  capeMesh.rotation.x = -0.28
  cape.add(capeMesh)
  inner.add(cape)

  return { root, inner, armL, armR, legL, legR, cape, mats }
}

export class Engine {
  private renderer: THREE.WebGLRenderer
  private scene = new THREE.Scene()
  private camera: THREE.PerspectiveCamera
  private cb: Callbacks
  private audio: GameAudio

  private state: 'menu' | 'starting' | 'playing' | 'paused' | 'crashing' | 'over' = 'menu'
  private stateBeforePause: 'starting' | 'playing' = 'playing'
  paused = false

  // corrida
  private mode: GameMode = 'normal'
  private course: Course | null = null
  private spawnIdx = 0
  private active: ActiveItem[] = []
  private dist = 0
  private runTime = 0
  private speed = 0
  private startElapsed = 0
  private lastCount = 99
  private crashT = 0
  private crashCause: 'coin' | 'crash' = 'crash'
  private crashReason = ''
  private gameOverSent = false
  private rhythmFactor = 1

  // jogador
  private player: RunnerParts
  private px = 0
  private py = 0
  private vy = 0
  private lane = 1
  private grounded = true
  private groundY = 0
  private rollT = 0
  private runPhase = 0
  private recording: GhostSample[] = []
  private recordTimer = 0
  private playerName = 'Você'

  // fantasma
  private ghostRunner: RunnerParts | null = null
  private ghost: GhostData | null = null
  private ghostIdx = 0

  // cenário
  private trackSegs: THREE.Group[] = []
  private wallSegs: THREE.Group[] = []
  private buildings: THREE.Mesh[] = []
  private lamps: THREE.Group[] = []
  private bars: THREE.Mesh[] = []
  private skyCanvas: HTMLCanvasElement
  private skyCtx: CanvasRenderingContext2D
  private skyTex: THREE.CanvasTexture
  private skyTop = new THREE.Color('#3d6fe0')
  private skyBot = new THREE.Color('#ffb26b')
  private curTop = new THREE.Color('#3d6fe0')
  private curBot = new THREE.Color('#ffb26b')

  // pools
  private coinPool: THREE.Group[] = []
  private lowPool: THREE.Group[] = []
  private highPool: THREE.Group[] = []
  private trainPool: THREE.Group[] = []
  private rampPool: THREE.Group[] = []
  private gltfLoader = new GLTFLoader()
  private importedCharWrapper: THREE.Group | null = null
  private importedCharMixer: THREE.AnimationMixer | null = null
  private importedTrainPool: THREE.Group[] = []
  private importedTrainTemplate: THREE.Group | null = null
  private importedUrls: string[] = []
  private capeModelWrapper: THREE.Group | null = null
  private capeModelMixer: THREE.AnimationMixer | null = null
  private capeModelFile: string | null = null
  private capeLoadToken = 0
  private coinGeo = new THREE.CylinderGeometry(0.46, 0.46, 0.13, 22).rotateX(Math.PI / 2)
  private coinMat = new THREE.MeshStandardMaterial({ color: '#ffc21a', metalness: 0.85, roughness: 0.28, emissive: new THREE.Color('#8a5a00'), emissiveIntensity: 0.5 })

  private lastMs = performance.now()
  private menuTime = 0

  constructor(canvas: HTMLCanvasElement, audio: GameAudio, cb: Callbacks) {
    this.audio = audio
    this.cb = cb
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' })
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
    this.renderer.shadowMap.enabled = true
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap
    this.camera = new THREE.PerspectiveCamera(62, 1, 0.1, 400)

    this.scene.fog = new THREE.Fog(new THREE.Color('#8a6bb8'), 55, 165)

    const hemi = new THREE.HemisphereLight(new THREE.Color('#cfe8ff'), new THREE.Color('#4a3566'), 0.95)
    this.scene.add(hemi)
    const sun = new THREE.DirectionalLight(new THREE.Color('#fff1d6'), 1.6)
    sun.position.set(7, 16, 6)
    sun.castShadow = true
    sun.shadow.mapSize.set(1024, 1024)
    sun.shadow.camera.left = -16
    sun.shadow.camera.right = 16
    sun.shadow.camera.top = 24
    sun.shadow.camera.bottom = -30
    sun.shadow.camera.far = 60
    sun.target.position.set(0, 0, -12)
    this.scene.add(sun)
    this.scene.add(sun.target)

    // céu em gradiente (redesenhado conforme o humor da cena)
    this.skyCanvas = document.createElement('canvas')
    this.skyCanvas.width = 4
    this.skyCanvas.height = 256
    this.skyCtx = this.skyCanvas.getContext('2d')!
    this.skyTex = new THREE.CanvasTexture(this.skyCanvas)
    this.skyTex.colorSpace = THREE.SRGBColorSpace
    this.scene.background = this.skyTex
    this.drawSky()

    this.buildEnvironment()
    this.buildPools()

    this.player = buildRunner(false)
    this.scene.add(this.player.root)

    this.ghostRunner = buildRunner(true)
    this.ghostRunner.root.visible = false
    this.scene.add(this.ghostRunner.root)

    window.addEventListener('resize', () => this.resize())
    this.resize()

    window.addEventListener('keydown', (e) => this.onKey(e))
    // swipe
    let tsX = 0; let tsY = 0; let tsT = 0
    canvas.addEventListener('touchstart', (e) => {
      const t = e.changedTouches[0]
      tsX = t.clientX; tsY = t.clientY; tsT = performance.now()
    }, { passive: true })
    canvas.addEventListener('touchend', (e) => {
      const t = e.changedTouches[0]
      const dx = t.clientX - tsX
      const dy = t.clientY - tsY
      if (performance.now() - tsT > 600) return
      if (Math.max(Math.abs(dx), Math.abs(dy)) < 28) return
      if (Math.abs(dx) > Math.abs(dy)) this.move(dx > 0 ? 1 : -1)
      else if (dy < 0) this.jump()
      else this.roll()
    }, { passive: true })

    const draco = new DRACOLoader()
    draco.setDecoderPath('https://www.gstatic.com/draco/versioned/decoders/1.5.7/')
    this.gltfLoader.setDRACOLoader(draco)
    void this.loadDefaultModels()
    this.renderer.setAnimationLoop(() => this.frame())
  }

  // ---------- ambiente ----------
  private drawSky() {
    const g = this.skyCtx
    const top = `#${this.curTop.getHexString()}`
    const bot = `#${this.curBot.getHexString()}`
    const grad = g.createLinearGradient(0, 0, 0, 256)
    grad.addColorStop(0, top)
    grad.addColorStop(0.65, bot)
    grad.addColorStop(1, bot)
    g.fillStyle = grad
    g.fillRect(0, 0, 4, 256)
    this.skyTex.needsUpdate = true
    const fog = this.scene.fog as THREE.Fog
    fog.color.copy(this.curBot).lerp(new THREE.Color('#5a4a8a'), 0.35)
  }

  private buildEnvironment() {
    const railMat = new THREE.MeshStandardMaterial({ color: '#9fb4c8', metalness: 0.85, roughness: 0.35 })
    const bedMat = new THREE.MeshStandardMaterial({ color: '#2b3040', roughness: 0.95 })
    const sleeperMat = new THREE.MeshStandardMaterial({ color: '#5d4630', roughness: 0.9 })
    const segLen = 10
    const segCount = 15
    const graff = graffitiTexture()
    const wallMat = new THREE.MeshStandardMaterial({ map: graff, roughness: 0.9 })

    for (let i = 0; i < segCount; i++) {
      const seg = new THREE.Group()
      const bed = new THREE.Mesh(new THREE.BoxGeometry(8.6, 0.22, segLen), bedMat)
      bed.position.y = -0.11
      bed.receiveShadow = true
      seg.add(bed)
      for (const lx of LANE_X) {
        for (const off of [-0.72, 0.72]) {
          const rail = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.1, segLen), railMat)
          rail.position.set(lx + off, 0.05, 0)
          seg.add(rail)
        }
      }
      for (let s = 0; s < 5; s++) {
        const sleeper = new THREE.Mesh(new THREE.BoxGeometry(7.8, 0.07, 0.42), sleeperMat)
        sleeper.position.set(0, 0.02, -segLen / 2 + 1 + s * 2)
        seg.add(sleeper)
      }
      // laterais gramadas/externas
      for (const side of [-1, 1]) {
        const outer = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.1, segLen), new THREE.MeshStandardMaterial({ color: '#2e3d33', roughness: 1 }))
        outer.position.set(side * 6.2, -0.16, 0)
        seg.add(outer)
      }
      seg.position.z = 5 - i * segLen
      this.scene.add(seg)
      this.trackSegs.push(seg)

      const wall = new THREE.Group()
      for (const side of [-1, 1]) {
        const wm = new THREE.Mesh(new THREE.BoxGeometry(0.5, 1.15, segLen), wallMat)
        wm.position.set(side * 5.05, 0.57, 0)
        wm.castShadow = true
        wall.add(wm)
        const cap = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.12, segLen), new THREE.MeshStandardMaterial({ color: '#59637e', roughness: 0.8 }))
        cap.position.set(side * 5.05, 1.2, 0)
        wall.add(cap)
      }
      wall.position.z = seg.position.z
      this.scene.add(wall)
      this.wallSegs.push(wall)
    }

    // prédios com janelas
    const buildingMats = ['#3a4666', '#4a3a5e', '#33465e'].map((c) => new THREE.MeshStandardMaterial({ map: buildingTexture(c), roughness: 0.9 }))
    const bGeo = new THREE.BoxGeometry(1, 1, 1)
    bGeo.translate(0, 0.5, 0)
    for (let i = 0; i < 22; i++) {
      const side = i % 2 === 0 ? -1 : 1
      const m = new THREE.Mesh(bGeo, buildingMats[i % 3])
      const h = 7 + Math.random() * 13
      m.scale.set(3.5 + Math.random() * 2.5, h, 3.5 + Math.random() * 2)
      m.position.set(side * (8.5 + Math.random() * 4), 0, 12 - i * 7)
      this.scene.add(m)
      this.buildings.push(m)
    }

    // postes de luz
    const poleMat = new THREE.MeshStandardMaterial({ color: '#39415a', roughness: 0.7 })
    const bulbMat = new THREE.MeshStandardMaterial({ color: '#ffe9b0', emissive: new THREE.Color('#ffb84d'), emissiveIntensity: 1.4 })
    for (let i = 0; i < 22; i++) {
      const g = new THREE.Group()
      const side = i % 2 === 0 ? -1 : 1
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.09, 3.4, 8), poleMat)
      pole.position.y = 1.7
      g.add(pole)
      const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.16, 10, 8), bulbMat)
      bulb.position.set(-side * 0.5, 3.35, 0)
      g.add(bulb)
      const arm = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.06, 0.06), poleMat)
      arm.position.set(-side * 0.25, 3.35, 0)
      g.add(arm)
      g.position.set(side * 4.6, 0, 8 - i * 6.5)
      this.scene.add(g)
      this.lamps.push(g)
    }

    // barras do visualizador de ritmo (duas fileiras)
    const barGeo = new THREE.BoxGeometry(0.34, 1, 0.34)
    barGeo.translate(0, 0.5, 0)
    for (let i = 0; i < 30; i++) {
      const side = i % 2 === 0 ? -1 : 1
      const idx = Math.floor(i / 2)
      const color = new THREE.Color().setHSL(0.78 - idx * 0.012, 0.95, 0.6)
      const mat = new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 0.9, roughness: 0.4 })
      const bar = new THREE.Mesh(barGeo, mat)
      bar.position.set(side * 4.55, 1.25, -6 - idx * 4.4)
      this.scene.add(bar)
      this.bars.push(bar)
    }
  }

  private buildPools() {
    for (let i = 0; i < 90; i++) {
      const g = new THREE.Group()
      const coin = new THREE.Mesh(this.coinGeo, this.coinMat)
      coin.castShadow = true
      g.add(coin)
      g.userData.spin = coin
      g.visible = false
      this.scene.add(g)
      this.coinPool.push(g)
    }
    const lowTex = stripeTexture('#f5f5f5', '#e53935')
    lowTex.repeat.set(2, 1)
    const lowMat = new THREE.MeshStandardMaterial({ map: lowTex, roughness: 0.7 })
    const darkMat = new THREE.MeshStandardMaterial({ color: '#2b3040', roughness: 0.8 })
    for (let i = 0; i < 14; i++) {
      const g = new THREE.Group()
      const board = new THREE.Mesh(new THREE.BoxGeometry(1.95, 0.42, 0.22), lowMat)
      board.position.y = 0.64
      board.castShadow = true
      g.add(board)
      for (const sx of [-0.85, 0.85]) {
        const leg = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.5, 0.3), darkMat)
        leg.position.set(sx, 0.25, 0)
        g.add(leg)
      }
      g.visible = false
      this.scene.add(g)
      this.lowPool.push(g)
    }
    const highTex = stripeTexture('#ffc21a', '#23232e')
    highTex.repeat.set(3, 1)
    const highMat = new THREE.MeshStandardMaterial({ map: highTex, roughness: 0.7 })
    for (let i = 0; i < 14; i++) {
      const g = new THREE.Group()
      for (const sx of [-1.02, 1.02]) {
        const post = new THREE.Mesh(new THREE.BoxGeometry(0.14, 2.5, 0.14), darkMat)
        post.position.set(sx, 1.25, 0)
        post.castShadow = true
        g.add(post)
      }
      const beam = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.16, 0.16), darkMat)
      beam.position.y = 2.42
      g.add(beam)
      const sign = new THREE.Mesh(new THREE.BoxGeometry(1.95, 1.0, 0.16), highMat)
      sign.position.y = 1.55
      sign.castShadow = true
      g.add(sign)
      g.visible = false
      this.scene.add(g)
      this.highPool.push(g)
    }
    const trainColors = ['#d94f30', '#2f7fd0', '#37b24d', '#e8a317', '#7b5ea7', '#e83e7a', '#1fb6ac']
    for (let i = 0; i < 9; i++) {
      const g = new THREE.Group()
      const bodyMat = new THREE.MeshStandardMaterial({ color: trainColors[i % trainColors.length], roughness: 0.55, metalness: 0.25 })
      const body = new THREE.Mesh(new THREE.BoxGeometry(1.95, 2.35, 1), bodyMat)
      body.position.y = 1.55
      body.castShadow = true
      g.add(body)
      const roof = new THREE.Mesh(new THREE.BoxGeometry(2.02, 0.2, 1), new THREE.MeshStandardMaterial({ color: '#39415a', roughness: 0.8 }))
      roof.position.y = 2.82
      roof.castShadow = true
      g.add(roof)
      const skirt = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.4, 1), new THREE.MeshStandardMaterial({ color: '#23232e', roughness: 0.9 }))
      skirt.position.y = 0.22
      g.add(skirt)
      // janelas laterais (faixa)
      const winMat = new THREE.MeshStandardMaterial({ color: '#bfe9ff', emissive: new THREE.Color('#7fc4e8'), emissiveIntensity: 0.35, roughness: 0.3 })
      for (const sx of [-0.99, 0.99]) {
        const win = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.55, 0.92), winMat)
        win.position.set(sx, 2.05, 0)
        win.scale.z = 1
        win.name = sx < 0 ? 'winL' : 'winR'
        g.add(win)
      }
      // frente (voltada ao jogador, +z)
      const front = new THREE.Group()
      const shield = new THREE.Mesh(new THREE.PlaneGeometry(1.5, 0.8), winMat)
      shield.position.set(0, 2.1, 0.02)
      front.add(shield)
      const lightMat = new THREE.MeshStandardMaterial({ color: '#fff3c4', emissive: new THREE.Color('#ffd34d'), emissiveIntensity: 2.2 })
      for (const sx of [-0.62, 0.62]) {
        const lamp = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.13, 0.08, 12).rotateX(Math.PI / 2), lightMat)
        lamp.position.set(sx, 1.15, 0.03)
        front.add(lamp)
      }
      const bumper = new THREE.Mesh(new THREE.BoxGeometry(1.95, 0.35, 0.08), new THREE.MeshStandardMaterial({ color: '#e53935', roughness: 0.7 }))
      bumper.position.set(0, 0.55, 0.03)
      front.add(bumper)
      g.add(front)
      g.userData = { body, roof, skirt, front, bodyMat }
      g.visible = false
      this.scene.add(g)
      this.trainPool.push(g)
    }
    for (let i = 0; i < 6; i++) {
      const g = new THREE.Group()
      g.add(this.makeRampMesh())
      g.visible = false
      this.scene.add(g)
      this.rampPool.push(g)
    }
  }

  private makeRampMesh(): THREE.Group {
    const g = new THREE.Group()
    const w = 0.98
    const top = TRAIN_TOP
    const len = 6
    const A = new THREE.Vector3(-w, 0, len / 2)
    const B = new THREE.Vector3(w, 0, len / 2)
    const C = new THREE.Vector3(-w, 0, -len / 2)
    const D = new THREE.Vector3(w, 0, -len / 2)
    const E = new THREE.Vector3(-w, top, -len / 2)
    const F = new THREE.Vector3(w, top, -len / 2)
    const tris: THREE.Vector3[][] = [
      [A, B, F], [A, F, E], // rampa
      [C, F, D], [C, E, F], // fundo alto
      [A, E, C], // esquerda
      [B, D, F], // direita
      [A, C, D], [A, D, B], // base
    ]
    const positions: number[] = []
    for (const tri of tris) for (const v of tri) positions.push(v.x, v.y, v.z)
    const geo = new THREE.BufferGeometry()
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
    geo.computeVertexNormals()
    const mat = new THREE.MeshStandardMaterial({ color: '#f2f2f2', roughness: 0.7, side: THREE.DoubleSide })
    const slopes = new THREE.Mesh(geo, mat)
    slopes.castShadow = true
    g.add(slopes)
    const angle = Math.atan2(top, len)
    const railLen = Math.hypot(top, len)
    const railMat = new THREE.MeshStandardMaterial({ color: '#e53935', roughness: 0.6 })
    for (const sx of [-w, w]) {
      const rail = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.08, railLen), railMat)
      rail.position.set(sx, top / 2 + 0.03, 0)
      rail.rotation.x = angle
      g.add(rail)
    }
    return g
  }

  private acquire(pool: THREE.Group[]): THREE.Group | null {
    const found = pool.find((g) => !g.visible)
    if (!found) return null
    found.visible = true
    return found
  }
  private release(obj: THREE.Object3D) { obj.visible = false }


  // ---------- modelos GLB importados ----------
  private normalizeImported(object: THREE.Object3D, opts: { targetHeight?: number; targetLength?: number; rotationY?: number }): THREE.Group {
    const holder = new THREE.Group()
    object.rotation.y += opts.rotationY ?? 0
    holder.add(object)
    const box = new THREE.Box3().setFromObject(holder)
    const size = box.getSize(new THREE.Vector3())
    const center = box.getCenter(new THREE.Vector3())
    const denom = opts.targetHeight ? size.y : Math.max(size.x, size.z)
    const target = opts.targetHeight ?? opts.targetLength ?? 0
    const scale = denom > 0 && target > 0 ? target / denom : 1
    object.position.x -= center.x
    object.position.y -= box.min.y
    object.position.z -= center.z
    holder.scale.setScalar(scale)
    holder.userData.baseScale = scale
    holder.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) {
        o.castShadow = true
        o.receiveShadow = false
      }
    })
    return holder
  }

  private applyCharacterModel(object: THREE.Object3D, animations: THREE.AnimationClip[], rotationDeg = 0, targetHeight = 1.9): string {
    this.clearImportedCharacter()
    const wrapper = this.normalizeImported(object, { targetHeight, rotationY: THREE.MathUtils.degToRad(rotationDeg) })
    wrapper.name = 'importedCharacter'
    this.player.root.add(wrapper)
    this.importedCharWrapper = wrapper
    this.player.inner.visible = false
    let msg = 'sem animação — corpo oscila ao correr'
    if (animations.length > 0) {
      const clip = animations.find((a) => /run|corr|walk|idle|anim/i.test(a.name)) ?? animations[0]
      this.importedCharMixer = new THREE.AnimationMixer(object)
      const action = this.importedCharMixer.clipAction(clip)
      action.loop = THREE.LoopRepeat
      action.play()
      msg = `animação "${clip.name}"`
    }
    return msg
  }

  private clearImportedCharacter() {
    if (this.importedCharWrapper) {
      this.importedCharWrapper.parent?.remove(this.importedCharWrapper)
      this.importedCharWrapper = null
    }
    this.importedCharMixer = null
    if (this.player) this.player.inner.visible = true
  }

  private applyTrainModel(object: THREE.Object3D, rotationDeg = 0): string {
    this.clearImportedTrain()
    const wrapper = this.normalizeImported(object, { targetLength: 16, rotationY: THREE.MathUtils.degToRad(rotationDeg) })
    this.importedTrainTemplate = wrapper
    for (let i = 0; i < 7; i++) {
      const clone = wrapper.clone(true) as THREE.Group
      clone.userData.importedTrain = true
      clone.userData.baseScale = wrapper.userData.baseScale
      clone.visible = false
      this.scene.add(clone)
      this.importedTrainPool.push(clone)
    }
    return 'trem GLB ativo nos trilhos'
  }

  private clearImportedTrain() {
    for (const g of this.importedTrainPool) this.scene.remove(g)
    this.importedTrainPool = []
    this.importedTrainTemplate = null
  }

  clearCharacterModel() {
    this.clearImportedCharacter()
  }


  private clearCapeModel() {
    if (this.capeModelWrapper) {
      this.capeModelWrapper.parent?.remove(this.capeModelWrapper)
      this.capeModelWrapper = null
    }
    this.capeModelMixer = null
  }

  private async loadCapeModel(model: { file: string; height: number; rotationY: number }) {
    const token = ++this.capeLoadToken
    this.capeModelFile = model.file
    try {
      const gltf = await this.gltfLoader.loadAsync(model.file)
      if (token !== this.capeLoadToken) return
      this.clearCapeModel()
      const wrapper = this.normalizeImported(gltf.scene, {
        targetHeight: model.height,
        rotationY: THREE.MathUtils.degToRad(model.rotationY),
      })
      wrapper.name = 'equippedCape'
      wrapper.position.set(0, 1.62 - model.height, 0.22)
      this.player.root.add(wrapper)
      this.capeModelWrapper = wrapper
      this.player.cape.visible = false
      const clips = gltf.animations ?? []
      if (clips.length > 0) {
        this.capeModelMixer = new THREE.AnimationMixer(gltf.scene)
        for (const clip of clips) {
          const action = this.capeModelMixer.clipAction(clip)
          action.loop = THREE.LoopRepeat
          action.play()
        }
      }
    } catch (err) {
      console.error('Falha ao carregar capa GLB:', err)
      if (token === this.capeLoadToken) {
        this.capeModelFile = null
        this.player.cape.visible = true
      }
    }
  }

  private updateCapeModel(dt: number, rollProgress: number) {
    const w = this.capeModelWrapper
    if (!w) return
    if (this.capeModelMixer) this.capeModelMixer.update(dt)
    const rolling = this.rollT > 0
    const dead = this.state === 'crashing' || this.state === 'over'
    w.rotation.x = dead ? -0.9 : rolling ? -rollProgress * 1.2 : !this.grounded ? -0.25 : -0.12 + Math.sin(this.runPhase * 1.7) * 0.06
    w.rotation.z = !dead && !rolling && this.grounded ? Math.sin(this.runPhase) * 0.05 : 0
  }

  async loadCharacterFromUrl(url: string, height = 1.9, rotationDeg = 0): Promise<string> {
    const gltf = await this.gltfLoader.loadAsync(url)
    return this.applyCharacterModel(gltf.scene, gltf.animations ?? [], rotationDeg, height)
  }

  clearImportedModels() {
    this.clearImportedCharacter()
    this.clearImportedTrain()
    for (const u of this.importedUrls) URL.revokeObjectURL(u)
    this.importedUrls = []
  }

  async importCharacterModel(file: File, rotationDeg = 0): Promise<string> {
    const url = URL.createObjectURL(file)
    this.importedUrls.push(url)
    const gltf = await this.gltfLoader.loadAsync(url)
    return this.applyCharacterModel(gltf.scene, gltf.animations ?? [], rotationDeg)
  }

  async importTrainModel(file: File, rotationDeg = 0): Promise<string> {
    const url = URL.createObjectURL(file)
    this.importedUrls.push(url)
    const gltf = await this.gltfLoader.loadAsync(url)
    return this.applyTrainModel(gltf.scene, rotationDeg)
  }

  private async loadDefaultModels() {
    try {
      const gltf = await this.gltfLoader.loadAsync('/models/personagem.glb')
      this.applyCharacterModel(gltf.scene, gltf.animations ?? [], 0)
    } catch { /* sem modelo padrão — usa o corredor procedural */ }
    try {
      const gltf = await this.gltfLoader.loadAsync('/models/trem.glb')
      this.applyTrainModel(gltf.scene, 0)
    } catch { /* sem trem padrão */ }
  }

  private updateImportedCharacter(dt: number, rollProgress: number) {
    const w = this.importedCharWrapper
    if (!w) return
    if (this.importedCharMixer) this.importedCharMixer.update(dt)
    const base = (w.userData.baseScale as number) ?? 1
    const rolling = this.rollT > 0
    const dead = this.state === 'crashing' || this.state === 'over'
    w.position.y = this.grounded && !rolling && !dead ? Math.abs(Math.sin(this.runPhase)) * 0.06 : 0
    w.rotation.x = dead ? -1.2 : rolling ? -rollProgress * 1.4 : !this.grounded ? -0.18 : -0.1 + Math.sin(this.runPhase) * 0.045
    w.rotation.y = !dead && !rolling ? Math.sin(this.runPhase) * 0.07 : 0
    w.rotation.z = !dead && !rolling && this.grounded ? Math.sin(this.runPhase) * 0.05 : 0
    if (rolling) w.scale.set(base, base * 0.62, base)
    else w.scale.setScalar(base)
  }

  private configureTrain(g: THREE.Group, len: number) {
    if (g.userData.importedTrain) {
      const base = (g.userData.baseScale as number) ?? 1
      g.scale.z = base * (len / 16)
      return
    }
    const { body, roof, skirt, front } = g.userData as { body: THREE.Mesh; roof: THREE.Mesh; skirt: THREE.Mesh; front: THREE.Group }
    body.scale.z = len
    roof.scale.z = len
    skirt.scale.z = len
    front.position.z = len / 2
    for (const name of ['winL', 'winR']) {
      const win = g.getObjectByName(name)
      if (win) { win.scale.z = len * 0.92 }
    }
  }

  // ---------- API pública ----------
  setCosmetics(skinColor: string, capeColor: string, capeColor2: string | undefined, hasCape: boolean, capeModel?: { file: string; height: number; rotationY: number } | null) {
    this.player.mats.hoodie.color.set(skinColor)
    this.player.mats.cap.color.set('#ffffff')
    if (capeModel) {
      this.player.cape.visible = false
      if (this.capeModelFile !== capeModel.file) {
        void this.loadCapeModel(capeModel)
      }
    } else {
      this.capeLoadToken++
      this.capeModelFile = null
      this.clearCapeModel()
      this.player.cape.visible = hasCape
    }
    if (capeColor2) {
      const tex = canvasTexture(32, 128, (ctx) => {
        const grad = ctx.createLinearGradient(0, 0, 0, 128)
        grad.addColorStop(0, capeColor)
        grad.addColorStop(1, capeColor2)
        ctx.fillStyle = grad
        ctx.fillRect(0, 0, 32, 128)
      })
      this.player.mats.cape.map = tex
      this.player.mats.cape.color.set('#ffffff')
      this.player.mats.cape.needsUpdate = true
    } else {
      this.player.mats.cape.map = null
      this.player.mats.cape.color.set(capeColor)
      this.player.mats.cape.needsUpdate = true
    }
  }

  startRun(config: RunConfig) {
    this.clearActive()
    this.mode = config.mode
    this.playerName = config.playerName ?? 'Você'
    this.course = generateCourse(config.seed, config.mode)
    this.spawnIdx = 0
    this.dist = 0
    this.runTime = 0
    this.speed = 0
    this.px = 0
    this.py = 0
    this.vy = 0
    this.lane = 1
    this.grounded = true
    this.groundY = 0
    this.rollT = 0
    this.recording = [{ t: 0, x: 0, y: 0, dist: 0, rolling: false, dead: false }]
    this.recordTimer = 0
    this.gameOverSent = false
    this.crashT = 0
    this.paused = false
    this.player.root.rotation.set(0, 0, 0)
    this.player.inner.rotation.set(0, 0, 0)

    this.ghost = config.ghost ?? null
    this.ghostIdx = 0
    if (this.ghostRunner) {
      this.ghostRunner.root.visible = !!this.ghost
      this.ghostRunner.inner.rotation.set(0, 0, 0)
    }

    this.state = 'starting'
    this.startElapsed = 0
    this.lastCount = 99
    this.rhythmFactor = 1
    this.lastMs = performance.now()
  }

  pauseToggle() {
    if (this.state === 'playing' || this.state === 'starting') {
      this.stateBeforePause = this.state
      this.state = 'paused'
      this.paused = true
      this.cb.onPauseChange(true)
    } else if (this.state === 'paused') {
      this.state = this.stateBeforePause
      this.paused = false
      this.lastMs = performance.now()
      this.cb.onPauseChange(false)
    }
  }

  get isPaused() { return this.state === 'paused' }
  get isPlaying() { return this.state === 'playing' || this.state === 'starting' }

  toMenu() {
    this.state = 'menu'
    this.paused = false
    this.clearActive()
    this.ghost = null
    if (this.ghostRunner) this.ghostRunner.root.visible = false
    this.px = 0
    this.py = 0
    this.vy = 0
    this.lane = 1
    this.rollT = 0
    this.player.inner.rotation.set(0, 0, 0)
    this.player.root.rotation.set(0, 0, 0)
    this.speed = 5
  }

  private clearActive() {
    for (const a of this.active) this.release(a.obj)
    this.active = []
    this.spawnIdx = 0
  }

  move(dir: -1 | 1) {
    if (this.state !== 'playing' && this.state !== 'starting') return
    const next = Math.max(0, Math.min(2, this.lane + dir))
    if (next !== this.lane) {
      this.lane = next
      this.audio.swoosh()
    }
  }

  jump() {
    if (this.state !== 'playing') return
    if (this.grounded) {
      this.vy = JUMP_V
      this.grounded = false
      this.rollT = 0
      this.audio.jump()
    }
  }

  roll() {
    if (this.state !== 'playing') return
    if (this.rollT > 0) return
    if (!this.grounded) this.vy = Math.min(this.vy, -17)
    this.rollT = 0.62
    this.audio.roll()
  }

  private onKey(e: KeyboardEvent) {
    const code = e.code
    if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Space'].includes(code)) {
      if (this.state === 'playing' || this.state === 'starting' || this.state === 'crashing') e.preventDefault()
    }
    if (e.repeat) return
    if (this.state !== 'playing') return
    switch (code) {
      case 'ArrowLeft': case 'KeyA': this.move(-1); break
      case 'ArrowRight': case 'KeyD': this.move(1); break
      case 'ArrowUp': case 'KeyW': case 'Space': this.jump(); break
      case 'ArrowDown': case 'KeyS': this.roll(); break
    }
  }

  private resize() {
    const w = window.innerWidth
    const h = window.innerHeight
    this.renderer.setSize(w, h, false)
    this.camera.aspect = w / h
    this.camera.updateProjectionMatrix()
  }

  // ---------- simulação ----------
  private spawnAhead() {
    if (!this.course) return
    while (this.spawnIdx < this.course.patterns.length) {
      const p = this.course.patterns[this.spawnIdx]
      if (p.atDist - this.dist > 140) break
      for (const item of p.items) this.instantiate(item)
      this.spawnIdx++
    }
  }

  private instantiate(item: CourseItem) {
    let pool: THREE.Group[] | null = null
    if (item.type === 'coin') pool = this.coinPool
    else if (item.type === 'low') pool = this.lowPool
    else if (item.type === 'high') pool = this.highPool
    else if (item.type === 'train') pool = this.importedTrainPool.length > 0 ? this.importedTrainPool : this.trainPool
    else pool = this.rampPool
    const obj = this.acquire(pool)
    if (!obj) return
    if (item.type === 'train') this.configureTrain(obj, item.len)
    const spin = item.type === 'coin' ? (obj.userData.spin as THREE.Object3D) : undefined
    this.active.push({ data: item, obj, spin })
  }

  private crash(cause: 'coin' | 'crash', reason: string) {
    if (this.state !== 'playing') return
    this.state = 'crashing'
    this.crashT = 0
    this.crashCause = cause
    this.crashReason = reason
    this.audio.crash()
    if (cause === 'coin') {
      this.audio.coin()
      this.cb.onCoinHit()
    }
    this.recording.push({ t: this.runTime, x: this.px, y: this.py, dist: this.dist, rolling: this.rollT > 0, dead: true })
  }

  private finishCrashing() {
    this.state = 'over'
    const rec: GhostData = {
      name: this.playerName,
      samples: this.recording,
      survivalTime: Math.round(this.runTime * 1000),
      survivalDist: Math.round(this.dist),
      deathReason: this.crashReason,
    }
    const result: RunResult = {
      mode: this.mode,
      timeMs: Math.round(this.runTime * 1000),
      dist: Math.round(this.dist),
      score: Math.floor(this.dist * (1 + speedMultiplierAt(this.dist, this.mode)) * 10),
      reason: this.crashReason,
      cause: this.crashCause,
      recording: rec,
    }
    if (!this.gameOverSent) {
      this.gameOverSent = true
      this.cb.onGameOver(result)
    }
  }

  private playerHeight() { return this.rollT > 0 ? 0.98 : 1.72 }

  private stepPlaying(dt: number) {
    // ritmo: intensidade segue a música
    let factor = 1
    if (this.mode === 'rhythm') {
      const level = this.audio.getLevel()
      const cycle = this.runTime % 32
      const drop = cycle > 21 && cycle < 29 ? 1 : cycle > 17 && cycle <= 21 ? (cycle - 17) / 4 : 0
      factor = 0.94 + drop * 0.34 + level * 0.12
      this.audio.setBeatIntensity(Math.min(1, 0.3 + drop * 0.7))
      this.rhythmFactor = factor
    }
    const baseSpeed = this.state === 'playing' ? speedAt(this.dist, this.mode) * factor : 0
    this.speed += (baseSpeed - this.speed) * Math.min(1, dt * (this.state === 'playing' ? 1.6 : 8))
    if (this.state === 'playing') {
      this.dist += this.speed * dt
      this.runTime += dt
    }

    this.spawnAhead()

    // posiciona itens
    for (const a of this.active) {
      const remaining = a.data.dist - this.dist
      a.obj.position.set(LANE_X[a.data.lane], a.data.type === 'coin' ? a.data.y : 0, -remaining)
      if (a.spin) a.spin.rotation.y += dt * 4.5
    }
    // libera os que ficaram para trás
    for (let i = this.active.length - 1; i >= 0; i--) {
      const a = this.active[i]
      const behind = this.dist - a.data.dist > (a.data.len / 2 + 14)
      if (behind) {
        this.release(a.obj)
        this.active.splice(i, 1)
      }
    }

    if (this.rollT > 0) this.rollT = Math.max(0, this.rollT - dt)

    // chão / tetos / rampas + colisão com trens
    let ground = 0
    for (const a of this.active) {
      const z = a.obj.position.z
      const lx = LANE_X[a.data.lane]
      if (a.data.type === 'train') {
        const half = a.data.len / 2
        if (Math.abs(this.px - lx) < 1.18 && z > -half - 0.3 && z < half + 0.3) {
          if (this.py >= TRAIN_TOP - 0.5) {
            ground = Math.max(ground, TRAIN_TOP)
          } else if (this.py < TRAIN_TOP - 0.35) {
            this.crash('crash', 'Você bateu num trem')
            return
          }
        }
      } else if (a.data.type === 'ramp') {
        const half = a.data.len / 2
        if (Math.abs(this.px - lx) < 1.05 && z > -half - 0.2 && z < half + 0.2) {
          const s = Math.max(0, Math.min(1, (z + half) / a.data.len))
          const h = s * TRAIN_TOP
          if (this.py <= h + 0.7) ground = Math.max(ground, h)
        }
      }
    }
    this.groundY = ground

    // física vertical
    if (!this.grounded || this.py > ground + 0.02) {
      this.vy -= GRAVITY * dt
      this.py += this.vy * dt
      this.grounded = false
      if (this.py <= ground) {
        this.py = ground
        this.vy = 0
        this.grounded = true
      }
    } else {
      this.py = ground
      this.vy = 0
      this.grounded = true
    }

    // movimento lateral suave
    const targetX = LANE_X[this.lane]
    this.px += (targetX - this.px) * Math.min(1, dt * 11)

    // colisões
    const pTop = this.py + this.playerHeight()
    for (const a of this.active) {
      const z = a.obj.position.z
      const lx = LANE_X[a.data.lane]
      if (Math.abs(z) > 2.2 && a.data.type !== 'train') continue
      if (a.data.type === 'coin') {
        if (Math.abs(this.px - lx) < 0.82 && Math.abs(z) < 0.62) {
          const cBot = a.data.y - 0.48
          const cTop = a.data.y + 0.48
          if (pTop > cBot && this.py < cTop) {
            this.crash('coin', 'Você tocou numa moeda!')
            return
          }
        }
      } else if (a.data.type === 'low') {
        if (Math.abs(this.px - lx) < 1.05 && Math.abs(z) < 0.55 && this.py < 0.82) {
          this.crash('crash', 'Você bateu na barreira')
          return
        }
      } else if (a.data.type === 'high') {
        if (Math.abs(this.px - lx) < 1.05 && Math.abs(z) < 0.55 && pTop > 1.02 && this.py < 2.05) {
          this.crash('crash', 'Você não rolou por baixo da barreira')
          return
        }
      }
    }

    // gravação para fantasma (1v1 mesmo PC)
    this.recordTimer += dt
    if (this.recordTimer >= 0.1) {
      this.recordTimer = 0
      this.recording.push({ t: this.runTime, x: this.px, y: this.py, dist: this.dist, rolling: this.rollT > 0, dead: false })
    }
  }

  private animateRunner(parts: RunnerParts, opts: { speedFactor: number; grounded: boolean; rolling: boolean; rollProgress: number; dead: boolean; phase: number }) {
    const { speedFactor, grounded, rolling, rollProgress, dead, phase } = opts
    const sf = Math.max(0.15, Math.min(1.6, speedFactor))
    if (rolling || !grounded || dead) parts.inner.position.y = 0
    if (dead) {
      parts.inner.rotation.x = -1.25
      parts.armL.rotation.x = 0.9
      parts.armR.rotation.x = -0.5
      parts.legL.rotation.x = 0.25
      parts.legR.rotation.x = -0.15
      return
    }
    if (rolling) {
      parts.inner.rotation.x = -rollProgress * Math.PI * 2
      parts.legL.rotation.x = -1.9
      parts.legR.rotation.x = -1.7
      parts.armL.rotation.x = -1.6
      parts.armR.rotation.x = -1.8
    } else if (!grounded) {
      parts.inner.rotation.x = -0.08
      parts.legL.rotation.x = -0.85
      parts.legR.rotation.x = 0.5
      parts.armL.rotation.x = -2.4
      parts.armR.rotation.x = -2.0
    } else {
      parts.inner.rotation.x = 0.08 * sf
      const swing = Math.sin(phase) * (0.12 + sf * 0.42)
      parts.legL.rotation.x = swing
      parts.legR.rotation.x = -swing
      parts.armL.rotation.x = -swing * 0.85
      parts.armR.rotation.x = swing * 0.85
      parts.inner.position.y = Math.abs(Math.sin(phase)) * 0.07 * sf
    }
    parts.cape.rotation.x = -(0.22 + Math.sin(phase * 1.4) * 0.12 + sf * 0.28)
  }

  private ghostSampleAt(time: number): GhostSample | null {
    if (!this.ghost || this.ghost.samples.length === 0) return null
    const s = this.ghost.samples
    while (this.ghostIdx < s.length - 1 && s[this.ghostIdx + 1].t <= time) this.ghostIdx++
    const a = s[Math.min(this.ghostIdx, s.length - 1)]
    const b = s[Math.min(this.ghostIdx + 1, s.length - 1)]
    if (!b || b.t === a.t) return a
    const k = Math.max(0, Math.min(1, (time - a.t) / (b.t - a.t)))
    return {
      t: time,
      x: a.x + (b.x - a.x) * k,
      y: a.y + (b.y - a.y) * k,
      dist: a.dist + (b.dist - a.dist) * k,
      rolling: k < 0.5 ? a.rolling : b.rolling,
      dead: b.dead,
    }
  }

  private updateGhost() {
    if (!this.ghostRunner || !this.ghost) return
    const smp = this.ghostSampleAt(this.runTime)
    if (!smp) return
    const dz = -(smp.dist - this.dist)
    this.ghostRunner.root.position.set(smp.x, smp.y, Math.max(-60, Math.min(3, dz)))
    this.ghostRunner.root.visible = true
    this.runPhaseGhost += 0.001
    this.animateRunner(this.ghostRunner, {
      speedFactor: 1,
      grounded: smp.y < 0.05 || smp.y > TRAIN_TOP - 0.1,
      rolling: smp.rolling && !smp.dead,
      rollProgress: 0.5,
      dead: smp.dead,
      phase: this.runTime * 11,
    })
  }
  private runPhaseGhost = 0

  private frame() {
    const now = performance.now()
    let dt = (now - this.lastMs) / 1000
    this.lastMs = now
    dt = Math.min(dt, 0.05)
    this.menuTime += dt

    if (this.state === 'paused') {
      this.renderer.render(this.scene, this.camera)
      return
    }

    let worldSpeed = 5
    const inRun = this.state === 'starting' || this.state === 'playing' || this.state === 'crashing' || this.state === 'over'

    if (this.state === 'starting') {
      this.startElapsed += dt
      const count = 3 - Math.floor(this.startElapsed)
      if (count >= 1 && count !== this.lastCount) {
        this.lastCount = count
        this.cb.onCountdown(count)
      }
      if (this.startElapsed >= 3) {
        this.state = 'playing'
        this.cb.onCountdown(0)
      }
      this.stepPlaying(dt)
      worldSpeed = 0
    } else if (this.state === 'playing') {
      this.stepPlaying(dt)
      worldSpeed = this.speed
    } else if (this.state === 'crashing') {
      this.crashT += dt
      this.speed = Math.max(0, this.speed - dt * 26)
      // roda o mundo desacelerando levemente reutilizando posições
      for (const a of this.active) {
        a.obj.position.z += this.speed * dt
      }
      this.dist += this.speed * dt
      if (this.crashT >= 0.85) this.finishCrashing()
      worldSpeed = this.speed
    } else if (this.state === 'over') {
      worldSpeed = 0
    } else {
      worldSpeed = 5
    }

    // só rola o cenário quando não está travado no arranca/contagem
    if (!(this.state === 'starting')) {
      this.scrollScenery(worldSpeed * dt)
    }

    // céu
    let topTarget = this.skyTop
    let botTarget = this.skyBot
    if (this.mode === 'rhythm' && inRun && (this.state === 'playing' || this.state === 'starting')) {
      const level = this.audio.getLevel()
      const cycle = this.runTime % 32
      const drop = cycle > 21 && cycle < 29 ? 1 : 0
      const calmTop = new THREE.Color('#3b2d8f')
      const calmBot = new THREE.Color('#ff7ac8')
      const dropTop = new THREE.Color('#160a33')
      const dropBot = new THREE.Color('#ff3860')
      topTarget = calmTop.lerp(dropTop, drop)
      botTarget = calmBot.lerp(dropBot, drop)
      topTarget.lerp(new THREE.Color('#ffffff'), level * 0.08)
    }
    this.curTop.lerp(topTarget, Math.min(1, dt * 2.2))
    this.curBot.lerp(botTarget, Math.min(1, dt * 2.2))
    this.drawSky()

    // barras do ritmo
    const barsActive = this.mode === 'rhythm' && inRun
    this.bars.forEach((bar, i) => {
      const idx = Math.floor(i / 2)
      let h: number
      if (barsActive) {
        const f = this.audio.getFrequency(idx, 15)
        h = 0.5 + f * (5.5 + Math.sin(this.menuTime * 2 + idx) * 0.8)
      } else {
        h = 0.8 + Math.sin(this.menuTime * 1.5 + idx * 0.8) * 0.35
      }
      bar.scale.y = h
      const mat = bar.material as THREE.MeshStandardMaterial
      mat.emissiveIntensity = barsActive ? 1.1 + h * 0.25 : 0.45
    })

    // animações do jogador
    this.runPhase += dt * (this.state === 'playing' ? (6 + this.speed * 0.28) : this.state === 'crashing' ? 4 : 9)
    const rollProgress = this.rollT > 0 ? 1 - this.rollT / 0.62 : 0
    this.animateRunner(this.player, {
      speedFactor: this.state === 'menu' ? 0.45 : Math.max(0.2, this.speed / 14),
      grounded: this.grounded,
      rolling: this.rollT > 0,
      rollProgress,
      dead: this.state === 'crashing' || this.state === 'over',
      phase: this.runPhase,
    })
    if (this.state !== 'crashing' && this.state !== 'over' && this.rollT <= 0) {
      this.player.inner.rotation.x = this.grounded ? -0.1 : -0.08
    }
    this.updateImportedCharacter(dt, rollProgress)
    this.updateCapeModel(dt, rollProgress)

    const playerZ = 0
    this.player.root.position.set(inRun || this.state === 'over' ? this.px : 0, (inRun || this.state === 'over') ? this.py : 0, playerZ)
    const targetX = LANE_X[this.lane]
    this.player.root.rotation.z = THREE.MathUtils.clamp((targetX - this.px) * -0.1, -0.35, 0.35)

    if (inRun && this.ghost) this.updateGhost()

    // câmera
    const sway = this.state === 'menu' ? Math.sin(this.menuTime * 0.5) * 0.5 : 0
    const shake = this.state === 'crashing' ? (Math.random() - 0.5) * 0.35 : 0
    const camX = this.px * 0.55 + sway + shake
    const camY = 5.1 + this.py * 0.38 + (this.state === 'crashing' ? (Math.random() - 0.5) * 0.2 : 0)
    this.camera.position.set(camX, camY, 7.6)
    this.camera.lookAt(this.px * 0.85 + sway, 1.7 + this.py * 0.3, -12)

    // HUD
    if (this.state === 'playing' || this.state === 'starting') {
      let ghostHud: HudState['ghost'] = null
      if (this.ghost) {
        const progress = this.ghost.survivalTime > 0 ? Math.min(1, this.runTime * 1000 / this.ghost.survivalTime) : 1
        const smp = this.ghostSampleAt(this.runTime)
        ghostHud = {
          name: this.ghost.name,
          progress,
          dead: !!smp?.dead || this.runTime * 1000 > this.ghost.survivalTime,
          ahead: smp ? smp.dist > this.dist : false,
        }
      }
      this.cb.onHud({
        timeMs: Math.round(this.runTime * 1000),
        dist: Math.round(this.dist),
        speedMult: this.speed / 13,
        score: Math.floor(this.dist * (1 + speedMultiplierAt(this.dist, this.mode)) * 10),
        rhythmLevel: this.mode === 'rhythm' ? this.audio.getLevel() : 0,
        ghost: ghostHud,
      })
    }

    this.renderer.render(this.scene, this.camera)
  }

  private scrollScenery(delta: number) {
    if (delta <= 0) return
    const segLen = 10
    const total = segLen * this.trackSegs.length
    for (const seg of this.trackSegs) {
      seg.position.z += delta
      if (seg.position.z > segLen / 2 + 2) seg.position.z -= total
    }
    for (const wall of this.wallSegs) {
      wall.position.z += delta
      if (wall.position.z > segLen / 2 + 2) wall.position.z -= total
    }
    for (const b of this.buildings) {
      b.position.z += delta
      if (b.position.z > 18) {
        b.position.z -= 155
        b.scale.y = 7 + Math.random() * 13
      }
    }
    for (const lamp of this.lamps) {
      lamp.position.z += delta
      if (lamp.position.z > 14) lamp.position.z -= 143
    }
  }
}
