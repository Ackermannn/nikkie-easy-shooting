/* =========================================================================
   RAPI // 火线 —— 站桩第一人称射击 Demo
   Canvas 2D 伪 3D / 零依赖 / 双击 index.html 即可游玩
   ========================================================================= */
(() => {
  'use strict';

  /* ------------------------------ 常量 ------------------------------ */
  const W = 1280;
  const H = 720;
  const HORIZON = 300;     // 地平线屏幕 y
  const FOCAL = 900;       // 投影焦距
  const CAM_H = 1.15;      // 摄像机高度（米）

  const FIRE_INTERVAL = 0.115;
  const MAG_SIZE = 30;
  const RELOAD_TIME = 1.2;
  const MAX_HP = 100;
  const SPAWN_Z = 34;

  const PACK_DROP = 0.10;   // 击杀掉落血包概率
  const PACK_HEAL = 0.20;   // 回血比例（最大生命）
  const PACK_LIFE = 12;     // 血包存活秒数
  const PACK_H = 0.5;       // 血包世界高度（米）

  // 掩体是场景实体：敌人在玩家躲藏时改打掩体，掩体血量为 0 就整体坍塌
  const COVER_MAX_HP = 620;
  // 掩体顶沿的屏幕 y（躲藏时 .cover 高 22.4em / bottom:-0.8% → 顶沿 ≈ 0.287 舞台宽 → 367）
  const COVER_TOP_Y = 367;

  const ENEMY_DEF = {
    drone: {
      hp: 2, speed: 4.4, h: 0.95, hitW: 0.38, score: 100,
      color: '#22d3ee', dmg: 8, range: 7.0, cd: 1.1,
    },
    trooper: {
      hp: 3, speed: 2.5, h: 1.85, hitW: 0.52, score: 150,
      color: '#fbbf24', dmg: 15, range: 6.2, cd: 1.7,
    },
    elite: {
      hp: 14, speed: 1.7, h: 2.60, hitW: 0.90, score: 500,
      color: '#f43f5e', dmg: 25, range: 7.2, cd: 2.1,
    },
  };

  /* ---------------------- 波次难度系数（只缩放攻击性） ----------------------
     用户反馈：前几关太难。这里不动 hp / speed（"打不死"和"太能打"是两种体验），
     只把敌人的【命中率 / 开火间隔 / 单发伤害】按波次缩放：
       第 1 关 0.42 → 第 4 关约 0.71 → 第 7 关及以后 1.0（回到原难度）
     ramp 用线性而非曲线，越小越软是平滑过渡，玩家不会在第 6/7 关撞到突兀的墙。 */
  function waveDiff(wave) {
    const ramp = Math.min(1, Math.max(0, (wave - 1) / 6)); // 1→0，7→1
    return 0.42 + 0.58 * ramp;                              // 0.42 → 1.0
  }
  // 射击间隔倍数：第 1 关 1.58 → 第 7 关起 1.0。用 2-diff 而不是 1/diff，
  // 是为了避免它和命中率、伤害三重相乘后把前几关压成"完全没有威胁"。
  function fireGapMul(wave) {
    return 2 - waveDiff(wave);
  }
  // 命中率缩放后的绝对下限：再软也要保留一点威胁感
  const ACC_FLOOR = 0.08;

  const LANES = [-2.6, -1.3, 1.3, 2.6];

  /* ------------------------------ DOM ------------------------------ */
  const $ = (id) => document.getElementById(id);
  const gameEl = $('game');
  const canvas = $('scene');
  const ctx = canvas.getContext('2d');
  const charEl = $('character');
  const coverEl = $('cover');
  // 前层掩体 / 血条均已移除（index.html 里不再有对应节点），旧变量与调用点一并清掉
  const charKickEl = $('char-kick');
  const charHurtEl = $('char-hurt');
  const crossEl = $('crosshair');
  const hurtEl = $('hurt-overlay');
  const bannerEl = $('wave-banner');
  const hitmarkEl = document.querySelector('.hitmark');

  const DPR = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = W * DPR;
  canvas.height = H * DPR;
  ctx.setTransform(DPR, 0, 0, DPR, 0, 0);

  /* ------------------------------ 工具 ------------------------------ */
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }

  function rr(c, x, y, w, h, r) {
    if (r > w / 2) r = w / 2;
    if (r > h / 2) r = h / 2;
    c.beginPath();
    c.moveTo(x + r, y);
    c.lineTo(x + w - r, y);
    c.quadraticCurveTo(x + w, y, x + w, y + r);
    c.lineTo(x + w, y + h - r);
    c.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    c.lineTo(x + r, y + h);
    c.quadraticCurveTo(x, y + h, x, y + h - r);
    c.lineTo(x, y + r);
    c.quadraticCurveTo(x, y, x + r, y);
    c.closePath();
  }

  function hexA(hex, a) {
    const n = parseInt(hex.slice(1), 16);
    return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
  }

  function projX(x, z) { return W / 2 + (x * FOCAL) / z; }
  function projY(z) { return HORIZON + (CAM_H * FOCAL) / z; }

  /* ------------------------------ 状态 ------------------------------ */
  const G = {
    state: 'menu',       // menu | playing | paused | over
    time: 0,
    hp: MAX_HP,
    score: 0,
    best: 0,
    wave: 0,
    kills: 0,
    shots: 0,
    hits: 0,
    ammo: MAG_SIZE,
    reloading: false,
    reloadT: 0,
    fireCd: 0,
    firing: false,
    aimX: W / 2,
    aimY: H / 2,
    bloom: 0,
    shake: 0,
    hurtT: 0,
    enemies: [],
    particles: [],
    texts: [],
    tracers: [],
    packs: [],
    spawnQueue: [],
    spawnT: 0,
    inWave: false,
    waveDelay: 0,
    inCover: false,
    coverHp: COVER_MAX_HP,
    coverAlive: true,
  };

  try {
    G.best = parseInt(localStorage.getItem('rapi-best') || '0', 10) || 0;
  } catch (e) { G.best = 0; }

  /* ------------------------------ 音效 ------------------------------ */
  const SFX = {
    ctx: null,
    out: null,
    noise: null,
    muted: false,

    /* 受伤语音池：3 个 <audio> 预先建好复用，避免每次 new Audio() 的首次解码延迟。
       音频走 HTMLAudioElement，绕开 WebAudio 的 muted 链路，所以下面 voiceHurt()
       自己判 SFX.muted。 */
    voiceEls: null,
    voiceLast: null,
    voiceAt: 0,

    voiceInit() {
      if (this.voiceEls) return;
      const list = [];
      for (let i = 1; i <= 3; i++) {
        const a = new Audio('assets/voice/c010_Damage_' + i + '.wav');
        a.preload = 'auto';
        a.volume = 0.45;
        list.push(a);
      }
      this.voiceEls = list;
    },

    // 停止并倒回：元数据未就绪时个别浏览器会抛 InvalidStateError，兜住
    voiceRewind(a) {
      try { a.pause(); } catch (e) { /* ignore */ }
      try { a.currentTime = 0; } catch (e) { /* 尚未 readyState>=1，等下次播放 */ }
    },

    // 受伤语音：随机挑一条，绝不与上一条重叠（先停再播），120ms 冷却防叠噪音
    voiceHurt() {
      if (this.muted) return;
      // 只有阵亡 / 过关的整段台词能让呻吟让位（Win 约 3.9 秒，Die 约 1.5 秒）。
      // 短语音不再压住呻吟：它们只是点缀，而呻吟是挨打时最主要的听觉反馈，
      // 后期杀敌换弹极频繁，若让短语音优先会让呻吟大半时候直接被吞掉。
      if (longVoiceBusy()) return;
      this.voiceInit();
      if (!this.voiceEls) return;
      const now = Date.now();
      if (now - this.voiceAt < 120) return;
      this.voiceAt = now;

      const n = this.voiceEls.length;
      let i = (Math.random() * n) | 0;
      if (n > 1 && this.voiceEls[i] === this.voiceLast) i = (i + 1) % n; // 避开上一条
      const el = this.voiceEls[i];

      // 先掐掉其余正在播的，再重播选中的这条 —— 任何时候最多一路语音
      for (const a of this.voiceEls) {
        if (a !== el && !a.paused) this.voiceRewind(a);
      }
      this.voiceRewind(el);
      this.voiceLast = el;
      const p = el.play();
      if (p && p.catch) p.catch(() => { /* 自动播放策略拦截时静默失败 */ });
    },

    // 静音时立刻掐断正在播的语音
    voiceStop() {
      if (!this.voiceEls) return;
      for (const a of this.voiceEls) {
        if (!a.paused) this.voiceRewind(a);
      }
    },

    init() {
      if (this.ctx) {
        if (this.ctx.state === 'suspended') this.ctx.resume();
        return;
      }
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      const ac = new AC();
      this.ctx = ac;
      this.out = ac.createGain();
      this.out.gain.value = 0.5;
      this.out.connect(ac.destination);

      const len = Math.floor(ac.sampleRate * 0.4);
      const buf = ac.createBuffer(1, len, ac.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
      this.noise = buf;
    },

    play(fn) {
      if (this.muted) return;
      this.init();
      if (!this.ctx) return;
      try { fn(this.ctx, this.out, this.noise); } catch (e) { /* ignore */ }
    },

    shoot() {
      this.play((ac, out, noise) => {
        const t = ac.currentTime;
        const src = ac.createBufferSource();
        src.buffer = noise;
        const bp = ac.createBiquadFilter();
        bp.type = 'bandpass';
        bp.Q.value = 0.8;
        bp.frequency.setValueAtTime(2400, t);
        bp.frequency.exponentialRampToValueAtTime(520, t + 0.09);
        const g = ac.createGain();
        g.gain.setValueAtTime(0.5, t);
        g.gain.exponentialRampToValueAtTime(0.001, t + 0.1);
        src.connect(bp); bp.connect(g); g.connect(out);
        src.start(t); src.stop(t + 0.11);

        const o = ac.createOscillator();
        o.type = 'sine';
        o.frequency.setValueAtTime(170, t);
        o.frequency.exponentialRampToValueAtTime(52, t + 0.09);
        const og = ac.createGain();
        og.gain.setValueAtTime(0.45, t);
        og.gain.exponentialRampToValueAtTime(0.001, t + 0.1);
        o.connect(og); og.connect(out);
        o.start(t); o.stop(t + 0.12);
      });
    },

    hit(crit) {
      this.play((ac, out) => {
        const t = ac.currentTime;
        const o = ac.createOscillator();
        o.type = 'square';
        o.frequency.setValueAtTime(crit ? 1560 : 1080, t);
        const g = ac.createGain();
        g.gain.setValueAtTime(0.085, t);
        g.gain.exponentialRampToValueAtTime(0.001, t + 0.06);
        o.connect(g); g.connect(out);
        o.start(t); o.stop(t + 0.07);
      });
    },

    kill() {
      this.play((ac, out) => {
        const t = ac.currentTime;
        const o = ac.createOscillator();
        o.type = 'sawtooth';
        o.frequency.setValueAtTime(480, t);
        o.frequency.exponentialRampToValueAtTime(90, t + 0.18);
        const lp = ac.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.value = 1600;
        const g = ac.createGain();
        g.gain.setValueAtTime(0.12, t);
        g.gain.exponentialRampToValueAtTime(0.001, t + 0.2);
        o.connect(lp); lp.connect(g); g.connect(out);
        o.start(t); o.stop(t + 0.22);
      });
    },

    zap() {
      this.play((ac, out) => {
        const t = ac.currentTime;
        const o = ac.createOscillator();
        o.type = 'sawtooth';
        o.frequency.setValueAtTime(900, t);
        o.frequency.exponentialRampToValueAtTime(200, t + 0.12);
        const g = ac.createGain();
        g.gain.setValueAtTime(0.055, t);
        g.gain.exponentialRampToValueAtTime(0.001, t + 0.13);
        o.connect(g); g.connect(out);
        o.start(t); o.stop(t + 0.14);
      });
    },

    hurt() {
      this.play((ac, out, noise) => {
        const t = ac.currentTime;
        const o = ac.createOscillator();
        o.type = 'sine';
        o.frequency.setValueAtTime(110, t);
        o.frequency.exponentialRampToValueAtTime(42, t + 0.3);
        const g = ac.createGain();
        g.gain.setValueAtTime(0.3, t);
        g.gain.exponentialRampToValueAtTime(0.001, t + 0.32);
        o.connect(g); g.connect(out);
        o.start(t); o.stop(t + 0.34);

        const src = ac.createBufferSource();
        src.buffer = noise;
        const lp = ac.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.value = 900;
        const ng = ac.createGain();
        ng.gain.setValueAtTime(0.18, t);
        ng.gain.exponentialRampToValueAtTime(0.001, t + 0.22);
        src.connect(lp); lp.connect(ng); ng.connect(out);
        src.start(t); src.stop(t + 0.24);
      });
    },

    click(freq, gain, dur) {
      this.play((ac, out, noise) => {
        const t = ac.currentTime;
        const src = ac.createBufferSource();
        src.buffer = noise;
        const bp = ac.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.value = freq;
        bp.Q.value = 1.2;
        const g = ac.createGain();
        g.gain.setValueAtTime(gain, t);
        g.gain.exponentialRampToValueAtTime(0.001, t + dur);
        src.connect(bp); bp.connect(g); g.connect(out);
        src.start(t); src.stop(t + dur + 0.01);
      });
    },

    reloadStart() { this.click(900, 0.12, 0.05); },
    reloadEnd() { this.click(1500, 0.14, 0.06); setTimeout(() => this.click(700, 0.1, 0.05), 70); },

    wave() {
      this.play((ac, out) => {
        const t = ac.currentTime;
        [523.25, 659.25, 783.99].forEach((f, i) => {
          const o = ac.createOscillator();
          o.type = 'triangle';
          o.frequency.value = f;
          const g = ac.createGain();
          const st = t + i * 0.085;
          g.gain.setValueAtTime(0.0001, st);
          g.gain.exponentialRampToValueAtTime(0.065, st + 0.02);
          g.gain.exponentialRampToValueAtTime(0.0001, st + 0.34);
          o.connect(g); g.connect(out);
          o.start(st); o.stop(st + 0.38);
        });
      });
    },

    over() {
      this.play((ac, out) => {
        const t = ac.currentTime;
        [392, 311.13, 233.08].forEach((f, i) => {
          const o = ac.createOscillator();
          o.type = 'sawtooth';
          o.frequency.value = f;
          const lp = ac.createBiquadFilter();
          lp.type = 'lowpass';
          lp.frequency.value = 1200;
          const g = ac.createGain();
          const st = t + i * 0.18;
          g.gain.setValueAtTime(0.0001, st);
          g.gain.exponentialRampToValueAtTime(0.08, st + 0.03);
          g.gain.exponentialRampToValueAtTime(0.0001, st + 0.6);
          o.connect(lp); lp.connect(g); g.connect(out);
          o.start(st); o.stop(st + 0.65);
        });
      });
    },
  };

  /* ------------------------------ 阵亡 / 过关语音 ------------------------------ */
  // 两条整段台词（角色 c010 日配），各自独立，不与上面 SFX 的 WebAudio 链路共用
  const voiceDie = new Audio('assets/voice/c010_Die_1.wav');
  const voiceWin = new Audio('assets/voice/c010_Win_1.wav');
  voiceDie.preload = 'auto';
  voiceWin.preload = 'auto';
  voiceDie.volume = 0.5;
  voiceWin.volume = 0.5;

  // 静音开关对 HTMLAudioElement 无效，所以播放/停止都得自己判 SFX.muted
  function stopVoices() {
    const list = [voiceDie, voiceWin];
    for (let i = 0; i < list.length; i++) {
      const el = list[i];
      if (el && !el.paused) { el.pause(); el.currentTime = 0; }
    }
  }

  // 整段台词是否正在播：供 SFX.voiceHurt() 让位（函数声明会提升，SFX 方法运行时可用）
  function longVoiceBusy() {
    return !voiceDie.paused || !voiceWin.paused;
  }

  let voiceDieUsed = false;   // endGame 可能被残留 tick 再调一次，防重复播放

  function playVoice(el) {
    if (!el) return;
    if (SFX.muted) return;
    stopAllVoice();   // 全部掐掉再播：受伤池 + 其余台词 + 短语音
    try {
      el.currentTime = 0;
      const p = el.play();
      if (p && p.catch) p.catch(() => { /* 自动播放策略拦截时静默失败 */ });
    } catch (e) { /* ignore */ }
  }

  /* ------------------------------ 短语音（开战 / 击杀 / 换弹） ------------------------------ */
  // 三套各 3 条（角色 c010 日配），与上面的受伤池、阵亡/过关台词分开管理。
  // 全部走 playShortVoice() 一个入口，播放前先把其它人声掐掉，保证任何时候最多一路人声。
  // 优先级：Die/Win > 受伤呻吟 > Battle_Ready / Kill_Monster / Reload
  const VOICE_RELOAD_GAP = 4000;    // 换弹语音冷却：30 发一匣，后期一波要换两三次，条条都念会很吵
  const VOICE_KILL_GAP = 8000;      // 击杀语音冷却：后期杀敌太密，拉长以给呻吟让出空间
  const VOICE_KILL_CHANCE = 0.08;   // 击杀语音触发概率，随机，不是每杀一个都念

  const shortVoiceReload = [];
  const shortVoiceKill = [];
  const shortVoiceReady = [];

  function loadShortVoice(list, base, vol) {
    for (let i = 1; i <= 3; i++) {
      const a = new Audio('assets/voice/' + base + i + '.wav');
      a.preload = 'auto';
      a.volume = vol;
      list.push(a);
    }
  }
  loadShortVoice(shortVoiceReload, 'c010_Reload_', 0.45);
  loadShortVoice(shortVoiceKill, 'c010_Kill_Monster_', 0.45);
  loadShortVoice(shortVoiceReady, 'c010_Battle_Ready_', 0.45);

  let voiceReloadAt = 0;     // 换弹语音上次真正播出的时间戳
  let voiceKillAt = 0;       // 击杀语音上次真正播出的时间戳
  let shortVoiceLast = null; // 上一句短语音，随机挑选时避开

  function shortVoiceSet(kind) {
    if (kind === 'reload') return shortVoiceReload;
    if (kind === 'kill') return shortVoiceKill;
    if (kind === 'ready') return shortVoiceReady;
    return null;
  }

  // 掐掉所有短语音
  function stopShortVoice() {
    const sets = [shortVoiceReload, shortVoiceKill, shortVoiceReady];
    for (let k = 0; k < sets.length; k++) {
      const list = sets[k];
      for (let i = 0; i < list.length; i++) {
        const el = list[i];
        if (!el.paused) SFX.voiceRewind(el);   // 复用带 try/catch 的倒回，兜住元数据未就绪
      }
    }
  }

  // 所有人声一起掐：静音开关、开新局、播 Die/Win 之前都走这里
  function stopAllVoice() {
    if (SFX.voiceStop) SFX.voiceStop();
    stopVoices();
    stopShortVoice();
  }

  // 受伤呻吟是否正在播。短语音播之前要检查它：呻吟比短语音重要，不主动打断。
  function hurtVoiceBusy() {
    const els = SFX.voiceEls;
    if (!els) return false;
    for (let i = 0; i < els.length; i++) {
      if (!els[i].paused) return true;
    }
    return false;
  }

  // 短语音统一播放入口：先掐掉其它所有人声，再播挑中的这条。
  // 返回 true 表示确实播了 —— 调用方据此更新冷却，被让位时不白耗冷却。
  function playShortVoice(kind) {
    if (SFX.muted) return false;
    if (longVoiceBusy()) return false;   // 阵亡 / 过关的整段台词优先，短语音让位
    if (hurtVoiceBusy()) return false;   // 正挨打的呻吟正在播，短语音让位，不打断它
    const list = shortVoiceSet(kind);
    if (!list || !list.length) return false;

    const n = list.length;
    let i = (Math.random() * n) | 0;
    if (n > 1 && list[i] === shortVoiceLast) i = (i + 1) % n;   // 避开上一条
    const el = list[i];

    stopAllVoice();
    shortVoiceLast = el;
    try {
      el.currentTime = 0;
      const p = el.play();
      if (p && p.catch) p.catch(() => { /* 自动播放策略拦截时静默失败 */ });
    } catch (e) { /* ignore */ }
    return true;
  }

  /* ------------------------------ 背景数据 ------------------------------ */
  const stars = [];
  for (let i = 0; i < 110; i++) {
    stars.push({
      x: Math.random() * W,
      y: Math.random() * (HORIZON - 40),
      r: Math.random() * 1.3 + 0.3,
      a: Math.random() * 0.45 + 0.15,
      tw: Math.random() * 6,
    });
  }

  const buildings = [];
  (function makeSkyline() {
    let x = -80;
    while (x < W + 80) {
      const bw = 26 + Math.random() * 74;
      const bh = 24 + Math.random() * 150;
      const b = {
        x, w: bw, h: bh, windows: [],
        strip: Math.random() < 0.3 ? (Math.random() < 0.5 ? '#22d3ee' : '#f43f5e') : null,
      };
      const n = Math.floor(Math.random() * 6);
      for (let i = 0; i < n; i++) {
        b.windows.push({
          x: Math.random() * (bw - 8) + 4,
          y: Math.random() * (bh - 12) + 6,
          a: Math.random() * 0.45 + 0.15,
        });
      }
      buildings.push(b);
      x += bw + 4 + Math.random() * 26;
    }
  })();

  const skyGrad = ctx.createLinearGradient(0, 0, 0, HORIZON + 4);
  skyGrad.addColorStop(0, '#04070e');
  skyGrad.addColorStop(0.42, '#0a1526');
  skyGrad.addColorStop(0.76, '#14263f');
  skyGrad.addColorStop(1, '#1d3a58');

  const groundGrad = ctx.createLinearGradient(0, HORIZON, 0, H);
  groundGrad.addColorStop(0, '#132743');
  groundGrad.addColorStop(0.22, '#0a1626');
  groundGrad.addColorStop(1, '#03060c');

  const depthGrad = ctx.createLinearGradient(0, HORIZON, 0, H);
  depthGrad.addColorStop(0, 'rgba(34,211,238,0)');
  depthGrad.addColorStop(0.3, 'rgba(34,211,238,0.05)');
  depthGrad.addColorStop(1, 'rgba(34,211,238,0.18)');

  const runwayGrad = ctx.createLinearGradient(0, HORIZON, 0, H);
  runwayGrad.addColorStop(0, 'rgba(34,211,238,0)');
  runwayGrad.addColorStop(0.45, 'rgba(34,211,238,0.10)');
  runwayGrad.addColorStop(1, 'rgba(34,211,238,0.45)');

  const horizonGlow = ctx.createLinearGradient(0, HORIZON - 60, 0, HORIZON + 120);
  horizonGlow.addColorStop(0, 'rgba(20,45,75,0)');
  horizonGlow.addColorStop(0.42, 'rgba(40,120,170,0.20)');
  horizonGlow.addColorStop(0.56, 'rgba(34,211,238,0.10)');
  horizonGlow.addColorStop(1, 'rgba(10,20,35,0)');

  /* ------------------------------ 投影 ------------------------------ */
  function enemyScreen(e) {
    const s = FOCAL / e.z;
    const h = e.def.h * s;
    const cx = projX(e.x, e.z);
    const bottom = projY(e.z) + (e.bobPx || 0);
    const halfW = (h * e.def.hitW) / 2;
    return { cx, bottom, h, halfW, top: bottom - h, left: cx - halfW, right: cx + halfW };
  }

  function pickEnemy(x, y) {
    let best = null;
    for (let i = 0; i < G.enemies.length; i++) {
      const e = G.enemies[i];
      const r = enemyScreen(e);
      if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) {
        if (!best || e.z < best.e.z) best = { e, r };
      }
    }
    return best;
  }

  /* ------------------------------ 血包 ------------------------------ */
  function packScreen(p) {
    const s = FOCAL / p.z;
    const size = PACK_H * s;
    const cx = projX(p.x, p.z);
    const ground = projY(p.z);
    // 轻微上下浮动
    const bob = Math.sin(G.time * 2.4 + p.seed) * size * 0.08;
    const half = size / 2;
    const cy = ground - half + bob;
    return { cx, cy, size, half, ground, s };
  }

  function pickPack(x, y) {
    let best = null;
    for (let i = 0; i < G.packs.length; i++) {
      const p = G.packs[i];
      const r = packScreen(p);
      if (x >= r.cx - r.half && x <= r.cx + r.half &&
          y >= r.cy - r.half && y <= r.cy + r.half) {
        if (!best || p.z < best.p.z) best = { p, r };
      }
    }
    return best;
  }

  function spawnPack(x, z) {
    G.packs.push({
      x,
      z,
      seed: Math.random() * 100,
      life: PACK_LIFE,
      max: PACK_LIFE,
      spin: 0,
    });
  }

  function pickupPack(p) {
    const idx = G.packs.indexOf(p);
    if (idx === -1) return;
    G.packs.splice(idx, 1);

    const r = packScreen(p);
    const heal = MAX_HP * PACK_HEAL;
    G.hp = Math.min(MAX_HP, G.hp + heal);

    addText(r.cx, r.cy - r.size * 0.6, '+' + Math.round(heal) + ' HP', '#7dffb0', 22);

    for (let i = 0; i < 14; i++) {
      const a = Math.random() * Math.PI * 2;
      const sp = 50 + Math.random() * 240;
      G.particles.push({
        x: r.cx,
        y: r.cy,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp - 70,
        life: 0.35 + Math.random() * 0.35,
        max: 0.7,
        size: 1.5 + Math.random() * 2.5,
        color: Math.random() < 0.4 ? '#ffffff' : '#7dffb0',
        grav: 420,
      });
    }

    SFX.click(1050, 0.10, 0.06);
    updateHud();
  }

  function updatePacks(dt) {
    for (let i = G.packs.length - 1; i >= 0; i--) {
      const p = G.packs[i];
      p.life -= dt;
      p.spin += dt * 1.6;
      if (p.life <= 0) G.packs.splice(i, 1);
    }
  }

  function drawPacks() {
    if (!G.packs.length) return;
    const list = G.packs.slice().sort((a, b) => b.z - a.z);
    for (let i = 0; i < list.length; i++) {
      const p = list[i];
      const r = packScreen(p);
      if (r.ground < HORIZON - 10) continue;

      const fade = p.life < 1.2 ? clamp(p.life / 1.2, 0, 1) : 1;
      const pulse = 0.55 + Math.sin(G.time * 4 + p.seed) * 0.25;
      const half = r.half;

      ctx.save();
      ctx.globalAlpha = fade;

      // 地面投影
      ctx.fillStyle = 'rgba(0,0,0,0.5)';
      ctx.beginPath();
      ctx.ellipse(r.cx, r.ground, half * 0.95, half * 0.28, 0, 0, Math.PI * 2);
      ctx.fill();

      // 脉冲光晕
      const halo = ctx.createRadialGradient(r.cx, r.cy, 0, r.cx, r.cy, half * 2.6);
      halo.addColorStop(0, 'rgba(125,255,176,' + (pulse * 0.34).toFixed(3) + ')');
      halo.addColorStop(1, 'rgba(125,255,176,0)');
      ctx.fillStyle = halo;
      ctx.fillRect(r.cx - half * 2.6, r.cy - half * 2.6, half * 5.2, half * 5.2);

      // 箱体（自转用横向压缩模拟）
      const spin = 1 - Math.abs(Math.sin(p.spin)) * 0.32;
      ctx.translate(r.cx, r.cy);
      ctx.scale(spin, 1);

      rr(ctx, -half, -half, half * 2, half * 2, half * 0.22);
      const body = ctx.createLinearGradient(0, -half, 0, half);
      body.addColorStop(0, '#f4fff8');
      body.addColorStop(1, '#cfeede');
      ctx.fillStyle = body;
      ctx.fill();

      ctx.strokeStyle = '#25d07a';
      ctx.lineWidth = Math.max(1, half * 0.14);
      ctx.stroke();

      // 白色十字 + 绿色描边（先画大一圈的绿十字做描边）
      const t = half * 0.28;
      const g = t + Math.max(1, half * 0.09);
      ctx.fillStyle = '#25d07a';
      ctx.fillRect(-g, -half * 0.62 - (g - t), g * 2, half * 1.24 + (g - t) * 2);
      ctx.fillRect(-half * 0.62 - (g - t), -g, half * 1.24 + (g - t) * 2, g * 2);
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(-t, -half * 0.62, t * 2, half * 1.24);
      ctx.fillRect(-half * 0.62, -t, half * 1.24, t * 2);

      // 微光
      ctx.globalCompositeOperation = 'lighter';
      ctx.fillStyle = 'rgba(125,255,176,' + (pulse * 0.5).toFixed(3) + ')';
      rr(ctx, -half, -half, half * 2, half * 2, half * 0.22);
      ctx.fill();

      ctx.restore();
    }
  }

  /* ------------------------------ 输入 ------------------------------ */
  function toGameCoords(clientX, clientY) {
    const r = gameEl.getBoundingClientRect();
    return {
      x: ((clientX - r.left) / r.width) * W,
      y: ((clientY - r.top) / r.height) * H,
    };
  }

  function moveAim(clientX, clientY) {
    const p = toGameCoords(clientX, clientY);
    G.aimX = clamp(p.x, 0, W);
    G.aimY = clamp(p.y, 0, H);
    crossEl.style.left = (G.aimX / W) * 100 + '%';
    crossEl.style.top = (G.aimY / H) * 100 + '%';

    // 角色轻微视差
    const px = G.aimX / W - 0.5;
    const py = G.aimY / H - 0.5;
    charEl.style.transform =
      `translateX(calc(-50% + ${(px * 16).toFixed(2)}px)) translateY(${(py * 8).toFixed(2)}px)`;
  }

  gameEl.addEventListener('mousemove', (e) => moveAim(e.clientX, e.clientY));

  gameEl.addEventListener('mousedown', (e) => {
    if (G.state !== 'playing') return;
    if (e.button === 2) {
      e.preventDefault();
      // 右键 = 切换掩体：进掩体后一直待着（松手不退出），再点一次才出来
      if (G.inCover) exitCover();
      else enterCover();
      return;
    }
    if (e.button !== 0) return;
    e.preventDefault();
    // 左键 = 出掩体射击
    if (G.inCover) exitCover();
    G.firing = true;
    tryFire(0);
  });

  window.addEventListener('mouseup', (e) => {
    if (e.button === 0) G.firing = false;
  });
  window.addEventListener('blur', () => {
    G.firing = false;
    exitCover();
    if (G.state === 'playing') togglePause();
  });

  document.addEventListener('contextmenu', (e) => {
    if (e.target === canvas || gameEl.contains(e.target)) e.preventDefault();
  });

  window.addEventListener('keydown', (e) => {
    if (e.code === 'KeyR') {
      if (G.state === 'playing') startReload();
    } else if (e.code === 'Escape' || e.code === 'KeyP') {
      togglePause();
    }
  });

  /* ------------------------------ 界面 ------------------------------ */
  function showScreen(id) {
    document.querySelectorAll('.screen').forEach((s) => s.classList.add('hidden'));
    $(id).classList.remove('hidden');
    gameEl.classList.add('in-menu');
  }

  function hideScreens() {
    document.querySelectorAll('.screen').forEach((s) => s.classList.add('hidden'));
    gameEl.classList.remove('in-menu');
  }

  function updateHud() {
    $('wave-num').textContent = String(G.wave).padStart(2, '0');
    $('score-num').textContent = G.score.toLocaleString('en-US');

    const hp = Math.ceil(G.hp);
    $('hp-num').textContent = hp;
    $('hp-fill').style.width = (G.hp / MAX_HP) * 100 + '%';
    $('hp-row').classList.toggle('low', G.hp <= 30);
    gameEl.classList.toggle('danger', G.hp <= 30 && G.state === 'playing');

    const acc = G.shots ? Math.round((G.hits / G.shots) * 100) + '%' : '--';
    $('acc-num').textContent = acc;
    $('best-num').textContent = G.best.toLocaleString('en-US');

    updateAmmo();
  }

  function updateAmmo() {
    const pips = $('ammo-pips').children;
    for (let i = 0; i < pips.length; i++) {
      pips[i].classList.toggle('on', i < G.ammo);
    }
    crossEl.classList.toggle('reloading', G.reloading);
    // 换弹中进度由 updateReload 每帧驱动，这里只处理结束后复位
    if (!G.reloading) crossEl.style.setProperty('--rd', '100.53');
    const hint = $('reload-hint');
    if (G.reloading) {
      hint.textContent = G.inCover ? '掩体换弹中…' : '换弹中…';
      hint.classList.add('show');
    } else if (G.ammo === 0) {
      hint.textContent = 'R 换弹';
      hint.classList.add('show');
    } else if (G.inCover) {
      hint.textContent = '掩体中';
      hint.classList.add('show');
    } else {
      hint.classList.remove('show');
    }
  }

  function buildPips() {
    const wrap = $('ammo-pips');
    wrap.innerHTML = '';
    for (let i = 0; i < MAG_SIZE; i++) {
      const el = document.createElement('i');
      wrap.appendChild(el);
    }
  }

  function showBanner(text, danger) {
    bannerEl.textContent = text;
    bannerEl.classList.toggle('danger', !!danger);
    bannerEl.classList.remove('show');
    void bannerEl.offsetWidth;
    bannerEl.classList.add('show');
  }

  function kickCharacter() {
    charKickEl.classList.remove('kick');
    void charKickEl.offsetWidth;
    charKickEl.classList.add('kick');
  }

  // 受击抖动：独立层重触发（与 kickCharacter 同一写法）。
  // 单独一层 → 受伤时即使正在换弹/连发，也不会互相打断动画。
  function hurtCharacter() {
    if (!charHurtEl) return;
    charHurtEl.classList.remove('hurt');
    void charHurtEl.offsetWidth;
    charHurtEl.classList.add('hurt');
  }

  function showHitmark() {
    hitmarkEl.classList.remove('show');
    void hitmarkEl.getBoundingClientRect();
    hitmarkEl.classList.add('show');
  }

  function hurtFlash() {
    G.hurtT = 0.4;
    hurtEl.style.opacity = '0.85';
  }

  /* ------------------------------ 敌人 ------------------------------ */
  function buildWave(wave) {
    const q = [];
    const eliteWave = wave % 5 === 0;
    let count = Math.min(16, 1 + Math.ceil(wave * 1.15));
    for (let i = 0; i < count; i++) {
      let type = 'trooper';
      if (wave >= 3 && Math.random() < 0.38) type = 'drone';
      if (eliteWave && i % 4 === 0 && i < 6) type = 'elite';
      q.push(type);
    }
    return q;
  }

  function spawnEnemy(type) {
    const def = ENEMY_DEF[type];
    const lane = LANES[(Math.random() * LANES.length) | 0];
    G.enemies.push({
      type,
      def,
      x: lane + (Math.random() - 0.5) * 0.5,
      z: SPAWN_Z + Math.random() * 3,
      hp: def.hp,
      maxHp: def.hp,
      seed: Math.random() * 100,
      bobPx: 0,
      flash: 0,
      atkT: (def.cd * 0.6 + Math.random() * 0.5) * fireGapMul(G.wave),
      spawnFade: 0,
      sway: (Math.random() - 0.5) * 0.3,
    });
  }

  function updateEnemies(dt) {
    const speedMul = 1 + G.wave * 0.02;
    for (let i = G.enemies.length - 1; i >= 0; i--) {
      const e = G.enemies[i];
      e.spawnFade = Math.min(1, e.spawnFade + dt * 2.5);
      e.flash = Math.max(0, e.flash - dt);

      if (e.z > e.def.range) {
        e.z = Math.max(e.def.range, e.z - e.def.speed * speedMul * dt);
      }

      // 任何距离都能开火；远处只是更难打中掩体后的玩家（见 enemyAttack）
      e.atkT -= dt;
      if (e.atkT <= 0) {
        e.atkT = e.def.cd * fireGapMul(G.wave); // 波次越早，射击间隔越长（射速更慢）
        enemyAttack(e);
      }

      e.x += Math.sin(G.time * 0.9 + e.seed) * e.sway * dt;
      const hPx = (e.def.h * FOCAL) / e.z;
      e.bobPx = Math.sin(G.time * 3.2 + e.seed) * hPx * (e.type === 'drone' ? 0.05 : 0.012);
    }
  }

  function enemyAttack(e) {
    if (G.state !== 'playing') return;
    const hPx = (e.def.h * FOCAL) / e.z;
    const fx = projX(e.x, e.z);
    const fy = projY(e.z) - hPx * 0.55;
    const blocked = coverBlocks();

    // 距离越远越不准、也越不疼：贴脸 100%，出生点约 20% 命中 / 50% 伤害
    // 波次难度系数只缩放"攻击性"，并给命中率留 ACC_FLOOR 下限
    const d = waveDiff(G.wave);
    const near = e.def.range + 1.5;
    const prox = clamp(1 - (e.z - near) / (SPAWN_Z - near), 0, 1);
    const acc = Math.max(ACC_FLOOR, (0.2 + 0.8 * prox) * d);
    const hitPlayer = !blocked && Math.random() < acc;

    // 躲在掩体后：挡板替玩家挨打，人绝对安全，伤害转嫁给掩体
    // 但打掩体也不是必中——用和打玩家同一套 acc（所以 waveDiff / ACC_FLOOR 自动生效）
    if (blocked) {
      if (Math.random() >= acc) {
        // 打偏：弹道贴着掩体顶沿上方飞过去，不扣掩体血、不震屏、不出火花
        const missX = W / 2 + (Math.random() < 0.5 ? -1 : 1) * (170 + Math.random() * 210);
        G.tracers.push({
          x1: fx, y1: fy,
          x2: missX, y2: COVER_TOP_Y - 20 - Math.random() * 60,
          life: 0.3, max: 0.3,
          color: '#ffb020',
          w: 2.2,
        });
        SFX.zap();
        return;
      }
      const hitX = W / 2 + (Math.random() - 0.5) * 190;
      G.tracers.push({
        x1: fx, y1: fy,
        x2: hitX, y2: COVER_TOP_Y + Math.random() * 26,
        life: 0.3, max: 0.3,
        color: '#ffb020',
        w: 2.6,
      });
      SFX.zap();
      coverSparkCss(hitX);
      G.shake = Math.max(G.shake, 3);
      damageCover(Math.max(1, Math.round(e.def.dmg * (0.5 + 0.5 * prox) * d)));
      return;
    }

    // 打中玩家 → 弹道收在准星附近；打偏 → 从身侧擦过去
    const hitX = hitPlayer
      ? W / 2 + (Math.random() - 0.5) * 90
      : W / 2 + (Math.random() < 0.5 ? -1 : 1) * (210 + Math.random() * 190);

    G.tracers.push({
      x1: fx, y1: fy,
      x2: hitX, y2: H - 30,
      life: 0.3, max: 0.3,
      color: '#ff4d6d',
      w: 2.6,
    });

    SFX.zap();
    if (!hitPlayer) return;
    damagePlayer(Math.max(1, Math.round(e.def.dmg * (0.5 + 0.5 * prox) * d)));
  }

  // 掩体中弹闪光（画在掩体 DOM 上，不会被 canvas 图层盖住）
  let coverSparkT = 0;
  function coverSparkCss(screenX) {
    // 火花只落在地面上能看到的那层挡板上，不跟着隐藏的前层走
    const cr = coverEl.getBoundingClientRect();
    const gr = gameEl.getBoundingClientRect();
    if (!cr.width) return;
    const localPx = ((screenX / W) * gr.width) - (cr.left - gr.left);
    const pct = clamp((localPx / cr.width) * 100, 6, 94);
    coverEl.style.setProperty('--hx', pct.toFixed(2) + '%');
    coverEl.classList.remove('hit');
    void coverEl.offsetWidth;
    coverEl.classList.add('hit');
    clearTimeout(coverSparkT);
    coverSparkT = setTimeout(() => coverEl.classList.remove('hit'), 300);
  }

  function damagePlayer(dmg) {
    if (G.state !== 'playing') return;
    G.hp = Math.max(0, G.hp - dmg);
    G.shake = Math.max(G.shake, 8);
    hurtFlash();
    hurtCharacter();
    SFX.hurt();
    SFX.voiceHurt();
    updateHud();
    if (G.hp <= 0) endGame();
  }

  /* ------------------------------ 掩体 ------------------------------ */
  function enterCover() {
    if (G.state !== 'playing' || G.inCover) return;
    if (!G.coverAlive) return;
    G.inCover = true;
    G.firing = false;
    charEl.classList.add('in-cover');
    gameEl.classList.add('in-cover');
    SFX.click(520, 0.10, 0.06);
    updateAmmo();
  }

  function exitCover() {
    if (!G.inCover) return;
    G.inCover = false;
    charEl.classList.remove('in-cover');
    gameEl.classList.remove('in-cover');
    updateAmmo();
  }

  // 躲在掩体后就是无敌：敌人伤害全部转移到掩体上
  function coverBlocks() {
    return G.inCover && G.coverAlive;
  }

  // 残血阈值：血量 ≤ 10% 时掩体外观整体崩坏（血条已移除，此处只管视觉）
  const COVER_CRITICAL_RATIO = 0.10;

  // 掩体状态刷新：驱动 --dmg 渐进裂缝 + ≤10% 时的破碎外观
  // 注：函数名沿用旧名，force 参数为兼容旧调用点保留（血条已删，不再需要它）
  function updateCoverBar(force) { // eslint-disable-line no-unused-vars
    const ratio = G.coverAlive ? clamp(G.coverHp / COVER_MAX_HP, 0, 1) : 0;
    // 存活且残血 → 破碎外观；回满 / 已被摧毁 → 撤回（.destroyed 才是摧毁态）
    coverEl.classList.toggle('critical', G.coverAlive && ratio <= COVER_CRITICAL_RATIO);
    coverEl.style.setProperty('--dmg', ((1 - ratio) * 0.92).toFixed(3));
  }

  function damageCover(dmg) {
    if (!G.coverAlive) return;
    G.coverHp = Math.max(0, G.coverHp - dmg);
    updateCoverBar();
    if (G.coverHp <= 0) breakCover();
  }

  function breakCover() {
    if (!G.coverAlive) return;
    G.coverAlive = false;
    G.inCover = false;
    charEl.classList.remove('in-cover');
    gameEl.classList.remove('in-cover');
    coverEl.classList.add('destroyed');
    // 摧毁态用 .destroyed，必须撤掉残血破碎外观，两者不能同时存在
    coverEl.classList.remove('critical');
    updateAmmo();

    // 坍塌扬尘
    const gr = gameEl.getBoundingClientRect();
    const cr = coverEl.getBoundingClientRect();
    const cx = ((cr.left - gr.left) + cr.width / 2) / gr.width * W;
    const cy = ((cr.top - gr.top) + cr.height * 0.35) / gr.height * H;
    for (let i = 0; i < 46; i++) {
      const a = Math.random() * Math.PI * 2;
      const sp = 40 + Math.random() * 320;
      G.particles.push({
        x: cx + (Math.random() - 0.5) * cr.width / gr.width * W,
        y: cy + (Math.random() - 0.5) * cr.height / gr.height * H * 0.7,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp - 90,
        life: 0.5 + Math.random() * 0.7,
        max: 1.2,
        size: 2 + Math.random() * 6,
        color: Math.random() < 0.5 ? '#8b98a8' : '#5b6673',
        grav: 420,
      });
    }
    G.shake = Math.max(G.shake, 16);
    addText(W / 2, COVER_TOP_Y - 40, '掩体被摧毁', '#ff7d92', 26);
    SFX.zap();
  }

  // 掩体重铸：波次间隙把挡板补满，被打塌的也重新立起来
  function restoreCover() {
    G.coverHp = COVER_MAX_HP;
    G.coverAlive = true;
    coverEl.classList.remove('destroyed', 'hit', 'critical');
    updateCoverBar(true);
    if (G.inCover) {
      G.inCover = false;
      charEl.classList.remove('in-cover');
      gameEl.classList.remove('in-cover');
      updateAmmo();
    }
  }

  function killEnemy(e) {
    const idx = G.enemies.indexOf(e);
    if (idx === -1) return;
    G.enemies.splice(idx, 1);

    const r = enemyScreen(e);
    const cx = r.cx;
    const cy = r.top + r.h * 0.45;

    for (let i = 0; i < 26; i++) {
      const a = Math.random() * Math.PI * 2;
      const sp = 60 + Math.random() * 420;
      G.particles.push({
        x: cx + (Math.random() - 0.5) * r.halfW,
        y: cy + (Math.random() - 0.5) * r.h * 0.4,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp - 60,
        life: 0.4 + Math.random() * 0.45,
        max: 0.85,
        size: 1.5 + Math.random() * 3.5,
        color: Math.random() < 0.4 ? '#ffffff' : e.def.color,
        grav: 560,
      });
    }

    G.score += e.def.score;
    G.kills++;
    addText(cx, cy - r.h * 0.1, '+' + e.def.score, '#9ff5ff', Math.max(15, Math.min(26, r.h * 0.1)));

    // 概率掉落血包（落在敌人死亡时的世界坐标）
    if (Math.random() < PACK_DROP) spawnPack(e.x, e.z);

    SFX.kill();
    // 击杀语音：8% 概率 + 8 秒冷却，两个条件都要满足，不是每杀一个都念
    if (Math.random() < VOICE_KILL_CHANCE && Date.now() - voiceKillAt >= VOICE_KILL_GAP) {
      if (playShortVoice('kill')) voiceKillAt = Date.now();
    }
    updateHud();
  }

  /* ------------------------------ 射击 ------------------------------ */
  function muzzlePoint() {
    const cr = charEl.getBoundingClientRect();
    const gr = gameEl.getBoundingClientRect();
    return {
      x: ((cr.left - gr.left) + cr.width * 0.55) / gr.width * W,
      y: ((cr.top - gr.top) + cr.height * 0.35) / gr.height * H,
    };
  }

  function tryFire(dt) {
    G.fireCd -= dt;
    if (G.state !== 'playing') return;
    if (!G.firing) return;
    if (G.inCover) return;      // 躲在掩体后不能开火，必须先探头
    if (G.reloading) return;
    if (G.ammo <= 0) { startReload(); return; }
    if (G.fireCd > 0) return;
    fire();
  }

  function fire() {
    G.ammo--;
    G.shots++;
    G.fireCd = FIRE_INTERVAL;
    G.bloom = Math.min(0.55, G.bloom + 0.16);
    G.shake = Math.max(G.shake, 2.6);

    SFX.shoot();
    kickCharacter();

    const mz = muzzlePoint();

    // 血包优先：命中血包则直接结束本次射击，不再判定敌人
    const pack = pickPack(G.aimX, G.aimY);
    if (pack) {
      G.hits++;
      G.tracers.push({
        x1: mz.x, y1: mz.y, x2: G.aimX, y2: G.aimY,
        life: 0.05, max: 0.05, color: '#7dffb0', w: 2.2,
      });
      pickupPack(pack.p);
      if (G.ammo <= 0) startReload();
      updateHud();
      return;
    }

    const hit = pickEnemy(G.aimX, G.aimY);

    if (hit) {
      const r = hit.r;
      const crit = G.aimY < r.top + r.h * 0.24;
      const dmg = crit ? 2 : 1;

      G.hits++;
      hit.e.hp -= dmg;
      hit.e.flash = 0.12;

      spawnHitParticles(G.aimX, G.aimY, hit.e.def.color, crit);
      addText(G.aimX, G.aimY - 12, crit ? '暴击 2' : '1', crit ? '#ffd166' : '#eaf6ff', crit ? 24 : 18);
      showHitmark();
      SFX.hit(crit);

      G.tracers.push({
        x1: mz.x, y1: mz.y, x2: G.aimX, y2: G.aimY,
        life: 0.05, max: 0.05, color: '#a8f6ff', w: 2,
      });

      if (hit.e.hp <= 0) killEnemy(hit.e);
    } else {
      G.tracers.push({
        x1: mz.x, y1: mz.y, x2: G.aimX, y2: G.aimY,
        life: 0.045, max: 0.045, color: 'rgba(160,230,255,0.5)', w: 1.4,
      });
    }

    if (G.ammo <= 0) startReload();
    updateHud();
  }

  function startReload() {
    if (G.state !== 'playing') return;
    if (G.reloading || G.ammo >= MAG_SIZE) return;
    G.reloading = true;
    G.reloadT = RELOAD_TIME;
    charEl.classList.add('reloading');
    // 换弹即自动缩回掩体：换弹有 1.2 秒定身，自动进掩体把这段空档变成安全期
    if (!G.inCover) enterCover();
    SFX.reloadStart();
    setTimeout(() => { if (G.reloading) SFX.click(480, 0.1, 0.06); }, 330);   // 弹匣脱出
    setTimeout(() => { if (G.reloading) SFX.click(1200, 0.13, 0.07); }, 830); // 弹匣拍入
    // 换弹语音：4 秒冷却，避免后期一波两三次换弹时条条都念
    if (Date.now() - voiceReloadAt >= VOICE_RELOAD_GAP) {
      if (playShortVoice('reload')) voiceReloadAt = Date.now();
    }
    updateHud();
  }

  // 波次间隙补满弹匣：直接打断换弹并填满，不播换弹动画
  function refillAmmo() {
    G.reloading = false;
    G.reloadT = 0;
    G.ammo = MAG_SIZE;
    charEl.classList.remove('reloading');
    crossEl.style.setProperty('--rd', '100.53');
    updateAmmo();
  }

  function updateReload(dt) {
    if (!G.reloading) return;
    G.reloadT -= dt;
    const CIRC = 100.53; // r=16 的周长，与 style.css 中 stroke-dasharray 对齐
    const p = clamp(1 - G.reloadT / RELOAD_TIME, 0, 1);
    crossEl.style.setProperty('--rd', (CIRC * (1 - p)).toFixed(2));
    if (G.reloadT <= 0) {
      G.reloading = false;
      G.ammo = MAG_SIZE;
      crossEl.style.setProperty('--rd', '100.53');
      charEl.classList.remove('reloading');
      SFX.reloadEnd();
      updateHud();
    }
  }

  /* ------------------------------ 粒子 / 文字 ------------------------------ */
  function spawnHitParticles(x, y, color, crit) {
    const n = crit ? 16 : 9;
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const sp = 60 + Math.random() * (crit ? 420 : 280);
      G.particles.push({
        x, y,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp - 40,
        life: 0.3 + Math.random() * 0.3,
        max: 0.6,
        size: 1 + Math.random() * (crit ? 3 : 2),
        color: Math.random() < 0.35 ? '#ffffff' : color,
        grav: 520,
      });
    }
  }

  function addText(x, y, text, color, size, delay) {
    G.texts.push({
      x, y, text, color, size: size || 18,
      vy: -58, life: 0.75, max: 0.75,
      delay: delay || 0,   // 延迟出现，用来让多条提示错开显示
    });
  }

  function updateParticles(dt) {
    for (let i = G.particles.length - 1; i >= 0; i--) {
      const p = G.particles[i];
      p.life -= dt;
      if (p.life <= 0) { G.particles.splice(i, 1); continue; }
      p.vy += p.grav * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vx *= 1 - 2.2 * dt;
    }
  }

  function updateTexts(dt) {
    for (let i = G.texts.length - 1; i >= 0; i--) {
      const t = G.texts[i];
      if (t.delay > 0) { t.delay -= dt; continue; }   // 未到出场时间：不动也不衰减
      t.life -= dt;
      if (t.life <= 0) { G.texts.splice(i, 1); continue; }
      t.y += t.vy * dt;
      t.vy *= 1 - 2.5 * dt;
    }
  }

  function updateTracers(dt) {
    for (let i = G.tracers.length - 1; i >= 0; i--) {
      const t = G.tracers[i];
      t.life -= dt;
      if (t.life <= 0) G.tracers.splice(i, 1);
    }
  }

  function updateHurt(dt) {
    if (G.hurtT > 0) {
      G.hurtT = Math.max(0, G.hurtT - dt);
      hurtEl.style.opacity = (G.hurtT / 0.4 * 0.85).toFixed(3);
    }
  }

  /* ------------------------------ 波次 ------------------------------ */
  function startWave() {
    G.wave++;
    G.spawnQueue = buildWave(G.wave);
    G.spawnT = 0.5;
    G.inWave = true;
    showBanner('WAVE ' + String(G.wave).padStart(2, '0'), G.wave % 5 === 0);
    SFX.wave();
    updateHud();
  }

  function updateWaves(dt) {
    if (G.inWave) {
      if (G.spawnQueue.length) {
        G.spawnT -= dt;
        if (G.spawnT <= 0) {
          spawnEnemy(G.spawnQueue.shift());
          G.spawnT = Math.max(0.32, 0.95 - G.wave * 0.045) * (0.75 + Math.random() * 0.5);
        }
      } else if (G.enemies.length === 0) {
        G.inWave = false;
        G.waveDelay = 2.6;
        // 波次间隙：玩家与掩体一起补满，掩体若已摧毁则重铸；弹匣也补满
        G.hp = MAX_HP;
        restoreCover();
        refillAmmo();
        updateHud();
        // 每 5 关（精英波）念一次胜利台词；这条台词约 10 秒，比 2.6 秒间隙长，
        // 每关都放会盖住下一波枪声，所以只在小节点放
        if (G.wave % 5 === 0) playVoice(voiceWin);
        // 三条提示错开出场，避免叠成一坨看不清
        addText(W / 2, 268, '生命 100', '#7dffb0', 20, 0);
        addText(W / 2, 300, '弹匣 ' + MAG_SIZE + '/' + MAG_SIZE, '#ffd166', 20, 0.28);
        addText(W / 2, 332, '掩体重铸', '#22d3ee', 20, 0.56);
      }
    } else {
      G.waveDelay -= dt;
      if (G.waveDelay <= 0) startWave();
    }
  }

  /* ------------------------------ 流程 ------------------------------ */
  function startGame() {
    SFX.init();
    voiceDieUsed = false;   // 新一局重新允许阵亡语音
    stopAllVoice();         // 上一局残留的任何人声（台词 / 短语音）直接掐断

    G.state = 'playing';
    G.hp = MAX_HP;
    G.score = 0;
    G.wave = 0;
    G.kills = 0;
    G.shots = 0;
    G.hits = 0;
    G.ammo = MAG_SIZE;
    G.reloading = false;
    G.reloadT = 0;
    G.fireCd = 0;
    G.firing = false;
    G.bloom = 0;
    G.shake = 0;
    G.hurtT = 0;

    G.enemies.length = 0;
    G.particles.length = 0;
    G.texts.length = 0;
    G.tracers.length = 0;
    G.packs.length = 0;
    G.spawnQueue.length = 0;
    G.inWave = false;
    G.waveDelay = 0.7;

    charEl.classList.remove('reloading');
    G.inCover = false;
    charEl.classList.remove('in-cover');
    gameEl.classList.remove('in-cover');
    // 掩体每局重铸：满血、可见、裂缝清零
    G.coverHp = COVER_MAX_HP;
    G.coverAlive = true;
    coverEl.classList.remove('destroyed', 'hit', 'critical');
    updateCoverBar(true);
    // 残留的角色动画类：这两个类只在触发处 add，不清理会跨局带进新一局
    if (charHurtEl) charHurtEl.classList.remove('hurt');
    if (charKickEl) charKickEl.classList.remove('kick');
    hurtEl.style.opacity = 0;
    gameEl.classList.remove('danger', 'paused');

    hideScreens();
    updateHud();

    // 开战语音：每局只播一次。放在所有清理（stopVoices / 类名重置）之后，
    // 免得刚播出来就被本函数开头的清理掐掉；playShortVoice 内部会再统一掐一次残留人声。
    voiceReloadAt = 0;   // 新一局冷却归零，否则会被上一局的时间戳挡住
    voiceKillAt = 0;
    playShortVoice('ready');
  }

  function togglePause() {
    if (G.state === 'playing') {
      G.state = 'paused';
      G.firing = false;
      exitCover();
      gameEl.classList.add('paused');
      showScreen('pause-screen');
    } else if (G.state === 'paused') {
      G.state = 'playing';
      gameEl.classList.remove('paused');
      hideScreens();
    }
  }

  function endGame() {
    G.state = 'over';
    G.firing = false;
    G.reloading = false;
    G.inCover = false;
    charEl.classList.remove('reloading', 'in-cover');
    gameEl.classList.remove('paused', 'in-cover');
    G.best = Math.max(G.best, G.score);

    try { localStorage.setItem('rapi-best', String(G.best)); } catch (e) { /* ignore */ }

    $('go-score').textContent = G.score.toLocaleString('en-US');
    $('go-wave').textContent = G.wave;
    $('go-kills').textContent = G.kills;
    $('go-acc').textContent = (G.shots ? Math.round((G.hits / G.shots) * 100) : 0) + '%';
    $('go-best').textContent = G.best.toLocaleString('en-US');

    updateHud();
    showScreen('over-screen');
    SFX.over();

    // 阵亡语音：endGame() 可能被残留 tick 再次调用，用一次性开关挡住
    if (!voiceDieUsed) {
      voiceDieUsed = true;
      playVoice(voiceDie);
    }
  }

  /* ------------------------------ 绘制 ------------------------------ */
  function drawSky() {
    ctx.fillStyle = skyGrad;
    ctx.fillRect(0, 0, W, HORIZON + 4);

    for (let i = 0; i < stars.length; i++) {
      const s = stars[i];
      const a = s.a * (0.72 + 0.28 * Math.sin(G.time * 1.4 + s.tw));
      ctx.fillStyle = 'rgba(205,238,255,' + a.toFixed(3) + ')';
      ctx.fillRect(s.x, s.y, s.r, s.r);
    }

    const mg = ctx.createRadialGradient(985, 120, 0, 985, 120, 280);
    mg.addColorStop(0, 'rgba(244,63,94,0.20)');
    mg.addColorStop(0.38, 'rgba(126,64,168,0.10)');
    mg.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = mg;
    ctx.fillRect(600, 0, 700, 480);

    ctx.save();
    ctx.beginPath();
    ctx.arc(985, 120, 42, 0, Math.PI * 2);
    ctx.fillStyle = '#c9d9ec';
    ctx.shadowColor = 'rgba(190,220,255,0.75)';
    ctx.shadowBlur = 46;
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.fillStyle = 'rgba(150,175,205,0.45)';
    ctx.beginPath(); ctx.arc(972, 110, 9, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.arc(1002, 133, 6, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.arc(992, 100, 4, 0, Math.PI * 2); ctx.fill();
    ctx.restore();

    for (let i = 0; i < buildings.length; i++) {
      const b = buildings[i];
      const by = HORIZON - b.h;

      ctx.fillStyle = '#08111f';
      ctx.fillRect(b.x, by, b.w, b.h + 6);

      ctx.fillStyle = 'rgba(60,120,170,0.16)';
      ctx.fillRect(b.x, by, b.w, 1.5);

      for (let j = 0; j < b.windows.length; j++) {
        const w = b.windows[j];
        ctx.fillStyle = 'rgba(120,220,255,' + w.a.toFixed(3) + ')';
        ctx.fillRect(b.x + w.x, by + w.y, 2, 2);
      }

      if (b.strip) {
        ctx.fillStyle = hexA(b.strip, 0.22);
        ctx.fillRect(b.x + b.w * 0.5, by + 6, 1.5, b.h - 12);
      }
    }
  }

  function drawGround() {
    ctx.fillStyle = groundGrad;
    ctx.fillRect(0, HORIZON, W, H - HORIZON);

    const zBottom = (CAM_H * FOCAL) / (H - HORIZON);

    // 纵向网格
    ctx.strokeStyle = depthGrad;
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let X = -16; X <= 16; X++) {
      const bx = W / 2 + (X * FOCAL) / zBottom;
      ctx.moveTo(W / 2, HORIZON);
      ctx.lineTo(bx, H);
    }
    ctx.stroke();

    // 横向网格
    const zs = [2.6, 3.1, 3.8, 4.7, 5.8, 7.2, 9, 11.5, 14.5, 18.5, 24, 31, 40, 52, 68];
    ctx.lineWidth = 1;
    for (let i = 0; i < zs.length; i++) {
      const z = zs[i];
      const y = projY(z);
      if (y > H) continue;
      const a = clamp(0.34 * Math.sqrt(2.6 / z), 0.03, 0.34);
      ctx.strokeStyle = 'rgba(70,190,230,' + a.toFixed(3) + ')';
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(W, y);
      ctx.stroke();
    }

    // 中央跑道
    ctx.strokeStyle = runwayGrad;
    ctx.lineWidth = 2;
    ctx.beginPath();
    for (let k = -1; k <= 1; k += 2) {
      const bx = W / 2 + (k * 1.4 * FOCAL) / zBottom;
      ctx.moveTo(W / 2, HORIZON);
      ctx.lineTo(bx, H);
    }
    ctx.stroke();

    // 地平线辉光
    ctx.fillStyle = horizonGlow;
    ctx.fillRect(0, HORIZON - 60, W, 180);
  }

  /* ---------- 敌人绘制 ---------- */
  function drawTrooper(e) {
    const c = e.def.color;

    ctx.fillStyle = 'rgba(0,0,0,0.5)';
    ctx.beginPath();
    ctx.ellipse(0, 0, 26, 6, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#0a121d';
    rr(ctx, -15, -44, 11, 44, 3); ctx.fill();
    rr(ctx, 4, -44, 11, 44, 3); ctx.fill();

    ctx.fillStyle = '#0e1826';
    rr(ctx, -17, -50, 34, 10, 3); ctx.fill();

    ctx.fillStyle = '#111d2c';
    rr(ctx, -21, -82, 42, 36, 5); ctx.fill();

    ctx.fillStyle = '#1b2c42';
    rr(ctx, -15, -78, 30, 24, 3); ctx.fill();

    ctx.fillStyle = c;
    ctx.globalAlpha = 0.9;
    ctx.fillRect(-9, -70, 18, 2.5);
    ctx.globalAlpha = 1;

    ctx.fillStyle = '#0f1b2a';
    rr(ctx, -30, -82, 12, 16, 3); ctx.fill();
    rr(ctx, 18, -82, 12, 16, 3); ctx.fill();

    ctx.fillStyle = '#0c1623';
    rr(ctx, -9, -99, 18, 17, 5); ctx.fill();

    ctx.fillStyle = c;
    ctx.shadowColor = c;
    ctx.shadowBlur = 7;
    ctx.fillRect(-7, -93, 14, 3.5);
    ctx.shadowBlur = 0;

    ctx.save();
    ctx.translate(8, -60);
    ctx.rotate(-0.22);
    ctx.fillStyle = '#060b12';
    ctx.fillRect(-6, -1.5, 32, 4);
    ctx.fillRect(18, -5, 8, 3.5);
    ctx.restore();

    ctx.strokeStyle = hexA(c, 0.5);
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(-21, -80); ctx.lineTo(-21, -48);
    ctx.moveTo(-30, -80); ctx.lineTo(-30, -68);
    ctx.moveTo(-9, -97); ctx.lineTo(-9, -84);
    ctx.stroke();
  }

  function drawDrone(e) {
    const c = e.def.color;
    const t = G.time * 6 + e.seed;

    ctx.fillStyle = 'rgba(0,0,0,0.26)';
    ctx.beginPath();
    ctx.ellipse(0, 0, 14, 4, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.save();
    ctx.translate(0, -62);

    ctx.strokeStyle = 'rgba(120,230,255,0.3)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(-26, -12);
    ctx.lineTo(26, -12);
    ctx.stroke();

    ctx.fillStyle = '#0b1622';
    ctx.beginPath();
    ctx.moveTo(0, -20);
    ctx.lineTo(17, -9);
    ctx.lineTo(14, 12);
    ctx.lineTo(-14, 12);
    ctx.lineTo(-17, -9);
    ctx.closePath();
    ctx.fill();

    ctx.strokeStyle = hexA(c, 0.7);
    ctx.lineWidth = 1.5;
    ctx.stroke();

    ctx.fillStyle = c;
    ctx.shadowColor = c;
    ctx.shadowBlur = 11;
    ctx.beginPath();
    ctx.ellipse(0, -2, 6, 4, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.shadowBlur = 0;

    ctx.fillStyle = 'rgba(34,211,238,0.5)';
    ctx.beginPath();
    ctx.ellipse(0, 16, 6, 3 + Math.sin(t) * 1.4, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();
  }

  function drawElite(e) {
    const c = e.def.color;
    const t = G.time * 2 + e.seed;

    ctx.fillStyle = 'rgba(0,0,0,0.55)';
    ctx.beginPath();
    ctx.ellipse(0, 0, 44, 9, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#0a111b';
    rr(ctx, -30, -40, 20, 40, 4); ctx.fill();
    rr(ctx, 10, -40, 20, 40, 4); ctx.fill();

    ctx.fillStyle = '#131d2b';
    rr(ctx, -38, -84, 76, 48, 8); ctx.fill();

    ctx.fillStyle = '#1d2b3e';
    rr(ctx, -28, -78, 56, 34, 5); ctx.fill();

    const pulse = 0.55 + Math.sin(t) * 0.22;
    ctx.fillStyle = 'rgba(244,63,94,' + pulse.toFixed(2) + ')';
    ctx.shadowColor = '#f43f5e';
    ctx.shadowBlur = 18;
    ctx.beginPath();
    ctx.arc(0, -58, 8, 0, Math.PI * 2);
    ctx.fill();
    ctx.shadowBlur = 0;

    ctx.fillStyle = '#0e1824';
    rr(ctx, -54, -88, 18, 26, 4); ctx.fill();
    rr(ctx, 36, -88, 18, 26, 4); ctx.fill();

    ctx.fillStyle = hexA(c, 0.8);
    ctx.fillRect(-52, -84, 14, 3);
    ctx.fillRect(38, -84, 14, 3);

    ctx.fillStyle = '#0c1420';
    rr(ctx, -12, -102, 24, 18, 5); ctx.fill();

    ctx.fillStyle = c;
    ctx.shadowColor = c;
    ctx.shadowBlur = 6;
    ctx.fillRect(-9, -96, 18, 3.5);
    ctx.shadowBlur = 0;

    ctx.strokeStyle = hexA(c, 0.45);
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(-38, -82); ctx.lineTo(-38, -40);
    ctx.moveTo(-54, -86); ctx.lineTo(-54, -64);
    ctx.moveTo(38, -82); ctx.lineTo(38, -40);
    ctx.stroke();
  }

  function drawEnemy(e) {
    const r = enemyScreen(e);
    if (r.bottom < HORIZON - 10) return;

    const s = r.h / 100;
    ctx.save();
    ctx.translate(r.cx, r.bottom);
    ctx.scale(s, s);
    ctx.globalAlpha = e.spawnFade;

    const halo = ctx.createRadialGradient(0, -52, 0, 0, -52, 88);
    halo.addColorStop(0, hexA(e.def.color, 0.2));
    halo.addColorStop(1, hexA(e.def.color, 0));
    ctx.fillStyle = halo;
    ctx.fillRect(-92, -150, 184, 160);

    if (e.type === 'drone') drawDrone(e);
    else if (e.type === 'elite') drawElite(e);
    else drawTrooper(e);

    if (e.flash > 0) {
      const a = (e.flash / 0.12) * 0.55;
      const fl = ctx.createRadialGradient(0, -55, 0, 0, -55, 46);
      fl.addColorStop(0, 'rgba(255,255,255,' + a.toFixed(3) + ')');
      fl.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.globalCompositeOperation = 'lighter';
      ctx.fillStyle = fl;
      ctx.fillRect(-60, -110, 120, 110);
      ctx.globalCompositeOperation = 'source-over';
    }

    ctx.restore();

    if (e.type === 'elite' && e.hp < e.maxHp) {
      const bw = Math.max(40, r.h * 0.72);
      const bx = r.cx - bw / 2;
      const by = Math.max(8, r.top - 16);
      ctx.fillStyle = 'rgba(0,0,0,0.6)';
      ctx.fillRect(bx, by, bw, 6);
      ctx.fillStyle = '#f43f5e';
      ctx.fillRect(bx, by, bw * (e.hp / e.maxHp), 6);
      ctx.fillStyle = 'rgba(255,255,255,0.35)';
      ctx.fillRect(bx, by, bw * (e.hp / e.maxHp), 1.5);
    }
  }

  function drawParticles() {
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (let i = 0; i < G.particles.length; i++) {
      const p = G.particles[i];
      const a = clamp(p.life / p.max, 0, 1);
      ctx.globalAlpha = a;
      ctx.fillStyle = p.color;
      ctx.fillRect(p.x - p.size / 2, p.y - p.size / 2, p.size, p.size);
    }
    ctx.restore();
  }

  function drawTexts() {
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (let i = 0; i < G.texts.length; i++) {
      const t = G.texts[i];
      if (t.delay > 0) continue;   // 延迟出场：这一帧还不画
      const a = clamp(t.life / t.max, 0, 1);
      ctx.globalAlpha = a;
      ctx.font = '700 ' + t.size + 'px "Cascadia Mono", Consolas, monospace';
      ctx.fillStyle = 'rgba(0,0,0,0.55)';
      ctx.fillText(t.text, t.x + 2, t.y + 2);
      ctx.fillStyle = t.color;
      ctx.fillText(t.text, t.x, t.y);
    }
    ctx.restore();
  }

  function drawTracers() {
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (let i = 0; i < G.tracers.length; i++) {
      const t = G.tracers[i];
      const a = clamp(t.life / t.max, 0, 1);
      ctx.globalAlpha = a;
      ctx.strokeStyle = t.color;
      ctx.lineWidth = t.w;
      ctx.beginPath();
      ctx.moveTo(t.x1, t.y1);
      ctx.lineTo(t.x2, t.y2);
      ctx.stroke();
      ctx.globalAlpha = a * 0.5;
      ctx.lineWidth = t.w * 3;
      ctx.stroke();
    }
    ctx.restore();
  }

  function render() {
    ctx.save();

    if (G.shake > 0.15) {
      const s = G.shake;
      ctx.translate((Math.random() - 0.5) * s, (Math.random() - 0.5) * s);
    }

    drawSky();
    drawGround();

    const list = G.enemies.slice().sort((a, b) => b.z - a.z);
    for (let i = 0; i < list.length; i++) drawEnemy(list[i]);

    drawPacks();

    drawTracers();
    drawParticles();
    drawTexts();

    ctx.restore();
  }

  /* ------------------------------ 主循环 ------------------------------ */
  function update(dt) {
    G.time += dt;

    if (G.state === 'playing') {
      updateWaves(dt);
      updateEnemies(dt);
      updateReload(dt);
      tryFire(dt);

      G.shake = Math.max(0, G.shake - dt * 42);
      G.bloom = Math.max(0, G.bloom - dt * 2.8);

      crossEl.style.setProperty('--bloom', G.bloom.toFixed(3));
      crossEl.classList.toggle('locked', !!pickEnemy(G.aimX, G.aimY));
    } else {
      G.shake = Math.max(0, G.shake - dt * 42);
    }

    updateParticles(dt);
    updatePacks(dt);
    updateTexts(dt);
    updateTracers(dt);
    updateHurt(dt);
  }

  let last = performance.now();
  function frame(now) {
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    update(dt);
    render();
    requestAnimationFrame(frame);
  }

  /* ------------------------------ 启动 ------------------------------ */
  buildPips();
  updateHud();
  moveAim(window.innerWidth / 2, window.innerHeight / 2);
  requestAnimationFrame(frame);

  // .kick 用完必须撤掉：否则换弹时被 `#character.reloading #char-kick` 压住的这条动画，
  // 会在 reloading 类撤掉的瞬间复活，凭空补抖一次。只清 kick，不动 reloadShake。
  charKickEl.addEventListener('animationend', (e) => {
    if (e.animationName === 'kick') charKickEl.classList.remove('kick');
  });

  $('start-btn').addEventListener('click', startGame);
  $('retry-btn').addEventListener('click', startGame);
  $('restart-btn').addEventListener('click', startGame);
  $('resume-btn').addEventListener('click', togglePause);

  $('mute-btn').addEventListener('click', () => {
    SFX.muted = !SFX.muted;
    const b = $('mute-btn');
    b.textContent = SFX.muted ? 'SND OFF' : 'SND ON';
    b.classList.toggle('muted', SFX.muted);
    if (!SFX.muted) { SFX.init(); SFX.click(1200, 0.1, 0.05); }
    else { stopAllVoice(); } // 受伤池 + 阵亡/过关台词 + 短语音全部手动掐断
  });

  // 首次进入游戏时解锁音频
  document.addEventListener('pointerdown', () => { SFX.init(); SFX.voiceInit(); }, { once: true });

  // 调试句柄：index.html?debug 时暴露内部状态
  if (/[?&]debug/.test(location.search)) window.G = G;
})();
