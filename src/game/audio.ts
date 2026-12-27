// Sons sintetizados (WebAudio) + motor de ritmo.
// Ritmo: beat eletrônico gerado (kick/snare/hat/bass) ou música enviada pelo jogador.

export class GameAudio {
  private ctx: AudioContext | null = null
  private master: GainNode | null = null
  private analyser: AnalyserNode | null = null
  private beatGain: GainNode | null = null
  private mediaSource: MediaElementAudioSourceNode | null = null
  private uploadedEl: HTMLAudioElement | null = null
  private beatTimer: number | null = null
  private nextStepTime = 0
  private step = 0
  private beatIntensity = 0.3
  muted: boolean

  constructor() {
    this.muted = localStorage.getItem('rb_muted') === '1'
  }

  ensure() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') void this.ctx.resume()
      return
    }
    try {
      const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
      this.ctx = new AC()
      this.master = this.ctx.createGain()
      this.master.gain.value = this.muted ? 0 : 0.8
      this.analyser = this.ctx.createAnalyser()
      this.analyser.fftSize = 256
      this.analyser.connect(this.master)
      this.master.connect(this.ctx.destination)
      this.beatGain = this.ctx.createGain()
      this.beatGain.gain.value = 0.9
      this.beatGain.connect(this.analyser)
    } catch {
      this.ctx = null
    }
  }

  setMuted(m: boolean) {
    this.muted = m
    localStorage.setItem('rb_muted', m ? '1' : '0')
    if (this.ctx && this.master) {
      this.master.gain.setValueAtTime(m ? 0 : 0.8, this.ctx.currentTime)
    }
  }

  private tone(freq: number, dur: number, type: OscillatorType = 'sine', vol = 0.2, slideTo?: number, when = 0, dest?: AudioNode) {
    if (!this.ctx || !this.master) return
    const t0 = this.ctx.currentTime + when
    const osc = this.ctx.createOscillator()
    const g = this.ctx.createGain()
    osc.type = type
    osc.frequency.setValueAtTime(freq, t0)
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(Math.max(20, slideTo), t0 + dur)
    g.gain.setValueAtTime(vol, t0)
    g.gain.exponentialRampToValueAtTime(0.001, t0 + dur)
    osc.connect(g)
    g.connect(dest ?? this.master)
    osc.start(t0)
    osc.stop(t0 + dur + 0.02)
  }

  private noise(dur: number, vol: number, freqFrom: number, freqTo: number, when = 0, type: BiquadFilterType = 'bandpass') {
    if (!this.ctx || !this.master) return
    const t0 = this.ctx.currentTime + when
    const len = Math.max(1, Math.floor(this.ctx.sampleRate * dur))
    const buffer = this.ctx.createBuffer(1, len, this.ctx.sampleRate)
    const data = buffer.getChannelData(0)
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1
    const src = this.ctx.createBufferSource()
    src.buffer = buffer
    const filter = this.ctx.createBiquadFilter()
    filter.type = type
    filter.frequency.setValueAtTime(freqFrom, t0)
    filter.frequency.exponentialRampToValueAtTime(Math.max(40, freqTo), t0 + dur)
    const g = this.ctx.createGain()
    g.gain.setValueAtTime(vol, t0)
    g.gain.exponentialRampToValueAtTime(0.001, t0 + dur)
    src.connect(filter)
    filter.connect(g)
    g.connect(this.master)
    src.start(t0)
  }

  click() { this.tone(700, 0.07, 'triangle', 0.12) }
  jump() { this.noise(0.16, 0.14, 600, 2200); this.tone(300, 0.16, 'sine', 0.08, 620) }
  roll() { this.noise(0.2, 0.16, 900, 300); this.tone(180, 0.14, 'sine', 0.1, 90) }
  swoosh() { this.noise(0.13, 0.13, 500, 1800) }
  coin() {
    // clink metálico: duas notas agudas rápidas
    this.tone(1568, 0.09, 'square', 0.07)
    this.tone(2093, 0.16, 'square', 0.06, undefined, 0.06)
    this.tone(2637, 0.1, 'triangle', 0.08, undefined, 0.12)
  }
  crash() {
    this.noise(0.4, 0.35, 3000, 200, 0, 'lowpass')
    this.tone(120, 0.45, 'sine', 0.4, 40)
    this.tone(90, 0.5, 'triangle', 0.3, 35, 0.05)
  }
  count(final: boolean) { this.tone(final ? 880 : 440, final ? 0.35 : 0.14, 'triangle', 0.22) }
  win() {
    ;[523, 659, 784, 1047].forEach((f, i) => this.tone(f, 0.22, 'triangle', 0.18, undefined, i * 0.11))
  }
  lose() {
    ;[392, 330, 262].forEach((f, i) => this.tone(f, 0.25, 'triangle', 0.15, undefined, i * 0.13))
  }

  // ---- Ritmo gerado ----
  setBeatIntensity(v: number) { this.beatIntensity = Math.max(0, Math.min(1, v)) }

  startBeat() {
    this.ensure()
    if (!this.ctx || this.beatTimer !== null) return
    this.stopUploaded()
    this.step = 0
    this.nextStepTime = this.ctx.currentTime + 0.06
    const bpm = 118
    const stepDur = 60 / bpm / 4 // semicolcheia
    const roots = [55, 43.65, 65.41, 49] // Am F C G (Hz)
    const schedule = () => {
      if (!this.ctx || !this.beatGain) return
      while (this.nextStepTime < this.ctx.currentTime + 0.14) {
        const s = this.step % 16
        const bar = Math.floor(this.step / 16) % 4
        const when = Math.max(0, this.nextStepTime - this.ctx.currentTime)
        const inten = this.beatIntensity
        if (s % 4 === 0) this.tone(120, 0.18, 'sine', 0.5 + inten * 0.3, 42, when, this.beatGain)
        if (s === 4 || s === 12) this.noiseToBeat(0.14, 0.22 + inten * 0.1, 1800, 900, when)
        if (s % 2 === 0) this.noiseToBeat(0.05, 0.07 + inten * 0.06, 7000, 5000, when)
        if (s % 2 === 0) {
          const note = roots[bar] * (s % 8 < 4 ? 2 : 3)
          this.tone(note, 0.16, 'sawtooth', 0.07 + inten * 0.05, undefined, when, this.beatGain)
        }
        if (inten > 0.65 && s % 4 === 2) this.tone(roots[bar] * 8, 0.12, 'square', 0.05, undefined, when, this.beatGain)
        this.nextStepTime += stepDur
        this.step++
      }
    }
    schedule()
    this.beatTimer = window.setInterval(schedule, 30)
  }

  private noiseToBeat(dur: number, vol: number, freqFrom: number, freqTo: number, when: number) {
    if (!this.ctx || !this.beatGain) return
    const t0 = this.ctx.currentTime + when
    const len = Math.max(1, Math.floor(this.ctx.sampleRate * dur))
    const buffer = this.ctx.createBuffer(1, len, this.ctx.sampleRate)
    const data = buffer.getChannelData(0)
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1
    const src = this.ctx.createBufferSource()
    src.buffer = buffer
    const filter = this.ctx.createBiquadFilter()
    filter.type = 'highpass'
    filter.frequency.setValueAtTime(freqFrom, t0)
    filter.frequency.exponentialRampToValueAtTime(freqTo, t0 + dur)
    const g = this.ctx.createGain()
    g.gain.setValueAtTime(vol, t0)
    g.gain.exponentialRampToValueAtTime(0.001, t0 + dur)
    src.connect(filter)
    filter.connect(g)
    g.connect(this.beatGain)
    src.start(t0)
  }

  stopBeat() {
    if (this.beatTimer !== null) {
      clearInterval(this.beatTimer)
      this.beatTimer = null
    }
  }

  // ---- Música enviada pelo jogador ----
  get hasUploaded(): boolean { return !!this.uploadedEl }

  playUploaded(file: File) {
    this.ensure()
    if (!this.ctx || !this.analyser) return
    this.stopBeat()
    if (!this.uploadedEl) {
      const el = new Audio()
      el.loop = true
      el.volume = 0.9
      try {
        this.mediaSource = this.ctx.createMediaElementSource(el)
        this.mediaSource.connect(this.analyser)
      } catch {
        this.mediaSource = null
      }
      this.uploadedEl = el
    }
    if (this.uploadedEl.src.startsWith('blob:')) URL.revokeObjectURL(this.uploadedEl.src)
    this.uploadedEl.src = URL.createObjectURL(file)
    void this.uploadedEl.play()
  }

  stopUploaded() {
    if (this.uploadedEl) {
      this.uploadedEl.pause()
      this.uploadedEl = null
    }
  }

  restartUploaded() {
    if (this.uploadedEl) {
      this.uploadedEl.currentTime = 0
      void this.uploadedEl.play()
    }
  }

  stopMusic() {
    this.stopBeat()
    this.stopUploaded()
  }

  /** nível geral 0..1 (para visualizador/ritmo) */
  getLevel(): number {
    if (!this.analyser) return 0.15 + Math.sin(performance.now() / 300) * 0.05
    const data = new Uint8Array(this.analyser.frequencyBinCount)
    this.analyser.getByteFrequencyData(data)
    let sum = 0
    for (let i = 0; i < data.length; i++) sum += data[i]
    return Math.min(1, (sum / data.length / 255) * 1.6)
  }

  getFrequency(index: number, total: number): number {
    if (!this.analyser) {
      const t = performance.now() / 280
      return 0.35 + 0.3 * Math.sin(t + index * 0.7) * Math.sin(t * 0.5 + index)
    }
    const data = new Uint8Array(this.analyser.frequencyBinCount)
    this.analyser.getByteFrequencyData(data)
    const bin = Math.floor((index / Math.max(1, total)) * data.length * 0.75)
    return (data[bin] ?? 0) / 255
  }
}
