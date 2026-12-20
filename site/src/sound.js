// Short cues and beds synthesised in the browser. No audio files.
export class Sound {
  constructor() {
    this.enabled = true;
    this.ctx = null;
    this.lastStep = 0;
  }

  unlock() {
    if (!this.enabled || !window.AudioContext) return;
    try {
      if (!this.ctx) {
        const c = this.ctx = new AudioContext();
        this.master = c.createGain();
        this.master.gain.value = .5;
        this.master.connect(c.destination);
        this.noise = c.createBuffer(1, c.sampleRate * 2, c.sampleRate);
        const wave = this.noise.getChannelData(0);
        for (let i = 0; i < wave.length; i++) wave[i] = Math.random() * 2 - 1;
        this.rain = this.bed(220, 1600);
        this.wind = this.bed(280, 980);
        this.engine = this.motor();
      }
      if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
    } catch { this.enabled = false; }
  }

  bed(highpass, lowpass) {
    const c = this.ctx;
    const source = c.createBufferSource();
    source.buffer = this.noise;
    source.loop = true;
    const hp = c.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = highpass;
    const lp = c.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = lowpass;
    const gain = c.createGain();
    gain.gain.value = 0;
    source.connect(hp).connect(lp).connect(gain).connect(this.master);
    source.start();
    return { hp, lp, gain };
  }

  motor() {
    const c = this.ctx;
    const osc = c.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.value = 48;
    const lp = c.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 160;
    const noise = c.createBufferSource();
    noise.buffer = this.noise;
    noise.loop = true;
    const bp = c.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 150;
    bp.Q.value = .6;
    const grit = c.createGain();
    grit.gain.value = 0;
    const gain = c.createGain();
    gain.gain.value = 0;
    osc.connect(lp).connect(gain);
    noise.connect(bp).connect(grit).connect(gain);
    gain.connect(this.master);
    osc.start();
    noise.start();
    return { osc, lp, grit, gain };
  }

  toggle() {
    this.enabled = !this.enabled;
    this.unlock();
    if (this.master) this.master.gain.setTargetAtTime(this.enabled ? .5 : 0, this.ctx.currentTime, .03);
  }

  live() {
    return this.enabled && this.ctx && this.ctx.state === 'running';
  }

  ambience({ rain = 0, flying = false, driving = false, speed = 0 } = {}) {
    if (!this.live()) return;
    const t = this.ctx.currentTime;
    const wet = Math.max(0, Math.min(1, rain));
    this.rain.gain.gain.setTargetAtTime(wet * wet * .2, t, .18);
    this.rain.lp.frequency.setTargetAtTime(820 + wet * 900, t, .25);
    const wind = flying ? Math.min(.075, .01 + Math.abs(speed) * .0032) : 0;
    this.wind.gain.gain.setTargetAtTime(wind, t, .14);
    this.wind.lp.frequency.setTargetAtTime(640 + Math.min(900, Math.abs(speed) * 28), t, .2);
    const drive = driving ? Math.min(.062, .016 + Math.abs(speed) * .003) : 0;
    this.engine.gain.gain.setTargetAtTime(drive, t, .07);
    this.engine.grit.gain.setTargetAtTime(driving ? .42 : 0, t, .08);
    this.engine.osc.frequency.setTargetAtTime(42 + (driving ? 10 : 0) + Math.abs(speed) * 7.2, t, .06);
    this.engine.lp.frequency.setTargetAtTime(130 + Math.abs(speed) * 16, t, .08);
  }

  step(speed, rain = 0) {
    if (!this.live()) return;
    const t = this.ctx.currentTime;
    if (t - this.lastStep < .07) return;
    this.lastStep = t;
    const run = Math.max(0, Math.min(1, (speed - 1.7) / 4.4));
    const wet = Math.max(0, Math.min(1, (rain - .12) / .65));
    this.thump(t, 62 + run * 36, .04 + run * .012, (.1 + run * .07) * (1 - wet * .5));
    this.burst(t, 650 + run * 420, 1700 + run * 1400, .045, (.055 + run * .04) * (1 - wet * .3));
    if (wet > .05) this.splash(t, wet, run);
  }

  splash(t, wet, run) {
    this.burst(t, 500, 2800 + run * 600, .1, .04 + wet * .11);
    this.drip(t, 780 + Math.random() * 520, .03 + wet * .02);
    if (wet > .35 || Math.random() < .7) this.drip(t + .028, 1300 + Math.random() * 700, .02);
  }

  thump(t, freq, duration, amount) {
    const c = this.ctx;
    const osc = c.createOscillator();
    const gain = c.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, t);
    osc.frequency.exponentialRampToValueAtTime(Math.max(28, freq * .45), t + duration);
    gain.gain.setValueAtTime(.0001, t);
    gain.gain.linearRampToValueAtTime(amount, t + .008);
    gain.gain.exponentialRampToValueAtTime(.0001, t + duration);
    osc.connect(gain).connect(this.master);
    osc.start(t);
    osc.stop(t + duration + .02);
  }

  burst(t, highpass, lowpass, duration, amount) {
    const c = this.ctx;
    const source = c.createBufferSource();
    source.buffer = this.noise;
    const hp = c.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = highpass;
    const lp = c.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = lowpass;
    const gain = c.createGain();
    gain.gain.setValueAtTime(.0001, t);
    gain.gain.linearRampToValueAtTime(amount, t + .01);
    gain.gain.exponentialRampToValueAtTime(.0001, t + duration);
    source.connect(hp).connect(lp).connect(gain).connect(this.master);
    source.start(t, Math.random());
    source.stop(t + duration + .02);
  }

  drip(t, freq, amount = .03) {
    const c = this.ctx;
    const osc = c.createOscillator();
    const gain = c.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, t);
    osc.frequency.exponentialRampToValueAtTime(Math.max(180, freq * .55), t + .09);
    gain.gain.setValueAtTime(.0001, t);
    gain.gain.linearRampToValueAtTime(amount, t + .006);
    gain.gain.exponentialRampToValueAtTime(.0001, t + .11);
    osc.connect(gain).connect(this.master);
    osc.start(t);
    osc.stop(t + .13);
  }

  cue(kind) {
    if (!this.live()) return;
    const c = this.ctx;
    const t = c.currentTime;
    if (kind === 'jump') {
      this.burst(t, 400, 1400, .07, .04);
      return;
    }
    if (kind === 'land') {
      this.thump(t, 54, .16, .16);
      this.burst(t, 120, 700, .12, .08);
      return;
    }
    if (kind === 'clunk') {
      this.thump(t, 140, .08, .07);
      this.burst(t, 200, 900, .06, .05);
      return;
    }
    if (kind === 'engine') {
      const osc = c.createOscillator();
      const gain = c.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(46, t);
      osc.frequency.exponentialRampToValueAtTime(92, t + .34);
      const lp = c.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 240;
      gain.gain.setValueAtTime(.0001, t);
      gain.gain.linearRampToValueAtTime(.05, t + .08);
      gain.gain.exponentialRampToValueAtTime(.0001, t + .42);
      osc.connect(lp).connect(gain).connect(this.master);
      osc.start(t);
      osc.stop(t + .46);
      return;
    }
    if (kind === 'flight') {
      const osc = c.createOscillator();
      const gain = c.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(180, t);
      osc.frequency.exponentialRampToValueAtTime(520, t + .28);
      gain.gain.setValueAtTime(.0001, t);
      gain.gain.linearRampToValueAtTime(.045, t + .03);
      gain.gain.exponentialRampToValueAtTime(.0001, t + .42);
      osc.connect(gain).connect(this.master);
      osc.start(t);
      osc.stop(t + .46);
      this.burst(t, 500, 2200, .35, .03);
      return;
    }
    if (kind !== 'launch') return;
    this.stopLaunch();
    const source = c.createBufferSource();
    source.buffer = this.noise;
    source.loop = true;
    const filter = c.createBiquadFilter();
    filter.type = 'bandpass';
    filter.Q.value = .7;
    filter.frequency.setValueAtTime(110, t);
    filter.frequency.linearRampToValueAtTime(780, t + 1.7);
    filter.frequency.exponentialRampToValueAtTime(90, t + 6.4);
    const gain = c.createGain();
    gain.gain.setValueAtTime(.0001, t);
    gain.gain.linearRampToValueAtTime(.42, t + 1.5);
    gain.gain.exponentialRampToValueAtTime(.0001, t + 6.6);
    const body = c.createOscillator();
    body.type = 'sine';
    body.frequency.setValueAtTime(48, t);
    body.frequency.linearRampToValueAtTime(36, t + 5);
    const bodyGain = c.createGain();
    bodyGain.gain.setValueAtTime(.0001, t);
    bodyGain.gain.linearRampToValueAtTime(.2, t + 1.4);
    bodyGain.gain.exponentialRampToValueAtTime(.0001, t + 6.6);
    source.connect(filter).connect(gain).connect(this.master);
    body.connect(bodyGain).connect(this.master);
    source.start(t);
    body.start(t);
    source.stop(t + 6.9);
    body.stop(t + 6.9);
    this.launchSource = source;
    this.launchBody = body;
  }

  stopLaunch() {
    if (this.launchSource) this.launchSource.stop();
    if (this.launchBody) this.launchBody.stop();
    this.launchSource = this.launchBody = null;
  }
}
