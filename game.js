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

  const LANES = [-2.6, -1.3, 1.3, 2.6];

  /* ------------------------------ DOM ------------------------------ */
  const $ = (id) => document.getElementById(id);
  const gameEl = $('game');
  const canvas = $('scene');
  const ctx = canvas.getContext('2d');
  const charEl = $('character');
  const charKickEl = $('char-kick');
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
    if (e.button !== 0) return;
    if (G.state !== 'playing') return;
    e.preventDefault();
    G.firing = true;
    tryFire(0);
  });

  window.addEventListener('mouseup', () => { G.firing = false; });
  window.addEventListener('blur', () => {
    G.firing = false;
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
    const meter = $('reload-meter');
    meter.classList.toggle('show', G.reloading);
    if (!G.reloading) $('reload-meter-fill').style.transform = 'scaleX(0)';
    const hint = $('reload-hint');
    if (G.reloading) {
      hint.textContent = '换弹中…';
      hint.classList.add('show');
    } else if (G.ammo === 0) {
      hint.textContent = 'R 换弹';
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

  let bannerTimer = 0;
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
      atkT: def.cd * 0.6 + Math.random() * 0.5,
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
      } else {
        e.atkT -= dt;
        if (e.atkT <= 0) {
          e.atkT = e.def.cd;
          enemyAttack(e);
        }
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

    G.tracers.push({
      x1: fx, y1: fy,
      x2: W / 2 + (Math.random() - 0.5) * 260,
      y2: H - 30,
      life: 0.3, max: 0.3, color: '#ff4d6d', w: 2.6,
    });

    SFX.zap();
    damagePlayer(e.def.dmg);
  }

  function damagePlayer(dmg) {
    if (G.state !== 'playing') return;
    G.hp = Math.max(0, G.hp - dmg);
    G.shake = Math.max(G.shake, 8);
    hurtFlash();
    SFX.hurt();
    updateHud();
    if (G.hp <= 0) endGame();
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
    SFX.reloadStart();
    setTimeout(() => { if (G.reloading) SFX.click(480, 0.1, 0.06); }, 330);   // 弹匣脱出
    setTimeout(() => { if (G.reloading) SFX.click(1200, 0.13, 0.07); }, 830); // 弹匣拍入
    updateHud();
  }

  function updateReload(dt) {
    if (!G.reloading) return;
    G.reloadT -= dt;
    $('reload-meter-fill').style.transform =
      'scaleX(' + clamp(1 - G.reloadT / RELOAD_TIME, 0, 1) + ')';
    if (G.reloadT <= 0) {
      G.reloading = false;
      G.ammo = MAG_SIZE;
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

  function addText(x, y, text, color, size) {
    G.texts.push({
      x, y, text, color, size: size || 18,
      vy: -58, life: 0.75, max: 0.75,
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
        G.hp = Math.min(MAX_HP, G.hp + 6);
        updateHud();
      }
    } else {
      G.waveDelay -= dt;
      if (G.waveDelay <= 0) startWave();
    }
  }

  /* ------------------------------ 流程 ------------------------------ */
  function startGame() {
    SFX.init();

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
    hurtEl.style.opacity = 0;
    gameEl.classList.remove('danger', 'paused');

    hideScreens();
    updateHud();
  }

  function togglePause() {
    if (G.state === 'playing') {
      G.state = 'paused';
      G.firing = false;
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
    charEl.classList.remove('reloading');
    gameEl.classList.remove('paused');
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
  });

  // 首次进入游戏时解锁音频
  document.addEventListener('pointerdown', () => SFX.init(), { once: true });

  // 调试句柄：index.html?debug 时暴露内部状态
  if (/[?&]debug/.test(location.search)) window.G = G;
})();
