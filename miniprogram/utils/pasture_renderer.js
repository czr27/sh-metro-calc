// 精细 16-bit 纸娃娃像素风牧场 Canvas 2D 渲染引擎（2px 细腻像素颗粒）
// 包含：远山蓝天白云、木框玫瑰花圃（红/粉像素玫瑰+小蝴蝶）、前后木纹围栏、
//       精细轮廓明暗纸娃娃奶牛与骏马（走路、低头吃草、甩尾巴、开心、生气、10次冒像素红心+花瓣）

function createPastureEngine(canvas, ctx, width, height) {
  const U = 2; // 细腻 2px 像素基准单位
  const W = width;
  const H = height;
  const fenceTopY = Math.round(H * 0.29);
  const pastureMinY = Math.round(H * 0.44);
  const pastureMaxY = Math.round(H * 0.77);

  // 像素草丛与零星野花
  const grassTufts = [];
  for (let i = 0; i < 20; i++) {
    grassTufts.push({
      x: 20 + ((i * 47 + 13) % Math.max(80, W - 40)),
      y: pastureMinY + 6 + ((i * 31) % Math.max(30, pastureMaxY - pastureMinY + 18)),
      type: i % 3,
      phase: i * 0.65
    });
  }

  // 两处木框玫瑰花圃（左上角围栏内侧 + 右下角围栏内侧）
  const flowerbeds = [
    { x: 14, y: fenceTopY + 18, w: 66, h: 24, roses: [[12, 8, 'red'], [28, 12, 'pink'], [44, 7, 'red'], [56, 13, 'rose']] },
    { x: Math.max(90, W - 86), y: H - 44, w: 72, h: 24, roses: [[12, 10, 'rose'], [28, 7, 'red'], [44, 12, 'pink'], [60, 8, 'red']] }
  ];

  // 小蝴蝶围绕花圃飞舞
  const butterfly = { x: flowerbeds[0].x + 30, y: flowerbeds[0].y - 6, phase: 0 };

  const clouds = [
    { x: W * 0.14, y: 10, speed: 5.0, scale: 1 },
    { x: W * 0.62, y: 16, speed: 3.6, scale: 0.85 }
  ];

  function makeAnimal(kind, x, y, dir) {
    return {
      kind,
      x,
      y,
      dir,
      speed: kind === 'cow' ? 23 : 33,
      state: 'walk', // walk | eat | happy | angry
      stateTimer: 2.5 + Math.random() * 2.5,
      walkPhase: Math.random() * 6,
      tailPhase: Math.random() * 6,
      jumpY: 0,
      vy: 0
    };
  }

  const animals = [
    makeAnimal('cow', W * 0.30, Math.round(H * 0.56), 1),
    makeAnimal('horse', W * 0.68, Math.round(H * 0.71), -1)
  ];

  const particles = [];
  let shakeTimer = 0;
  let globalTime = 0;
  let rafId = null;
  let lastTs = 0;
  let destroyed = false;
  let isRosePatron = false;
  let lovePoseTimer = 0;
  let cosmetics = {
    sunglasses: false,
    cigar: false,
    goldChain: false,
    proudWalk: false,
    gardenTheme: 'rose',
    season: 'spring'
  };

  function px(x, y, w, h, color) {
    ctx.fillStyle = color;
    ctx.fillRect(Math.round(x), Math.round(y), Math.round(w), Math.round(h));
  }

  // 在局部坐标系中按 U(2px) 网格画精细像素块
  function gpx(gx, gy, gw, gh, color) {
    ctx.fillStyle = color;
    ctx.fillRect(Math.round(gx * U), Math.round(gy * U), Math.round(gw * U), Math.round(gh * U));
  }

  // 精细像素云
  function drawCloud(cx, cy, sc) {
    const s = Math.max(1.5, U * sc);
    const put = (x, y, w, h, c) => px(cx + x * s, cy + y * s, w * s, h * s, c);
    put(5, 0, 8, 2, '#ffffff');
    put(3, 2, 13, 3, '#ffffff');
    put(1, 4, 18, 3, '#ffffff');
    put(0, 6, 20, 2, '#f0f9ff');
    put(2, 8, 16, 1, '#bae6fd');
  }

  // 精细像素花卉（支持 4 种花圃主题：玫瑰 / 向日葵 / 郁金香 / 樱花）
  function drawPixelRose(rx, ry, variant, sway) {
    const theme = cosmetics.gardenTheme || 'rose';
    // 花茎与两片锯齿叶
    px(rx, ry, 2, 8, '#15803d');
    px(rx - 4, ry + 3, 4, 2, '#16a34a');
    px(rx - 2, ry + 2, 2, 2, '#22c55e');
    px(rx + 2, ry + 4, 4, 2, '#16a34a');
    px(rx + 2, ry + 3, 2, 2, '#22c55e');

    if (theme === 'sunflower') {
      // 向日葵金田：金黄花瓣环 + 深褐花盘
      px(rx - 4 + sway, ry - 10, 10, 10, '#f59e0b');
      px(rx - 6 + sway, ry - 8, 14, 6, '#facc15');
      px(rx - 2 + sway, ry - 12, 6, 14, '#fde047');
      px(rx - 2 + sway, ry - 8, 6, 6, '#78350f');
      px(rx + sway, ry - 6, 2, 2, '#451a03');
      px(rx - 2 + sway, ry - 8, 2, 2, '#b45309');
      return;
    }

    if (theme === 'tulip') {
      // 郁金香花园：紫/金/珊瑚三色杯状花苞
      const tPal = {
        red:  { dark: '#6d28d9', mid: '#8b5cf6', hi: '#ddd6fe' },
        pink: { dark: '#d97706', mid: '#fbbf24', hi: '#fef3c7' },
        rose: { dark: '#ea580c', mid: '#fb7185', hi: '#ffedd5' }
      };
      const pal = tPal[variant] || tPal.red;
      px(rx - 2 + sway, ry - 2, 6, 2, '#166534');
      px(rx - 4 + sway, ry - 8, 10, 6, pal.dark);
      px(rx - 2 + sway, ry - 8, 6, 6, pal.mid);
      px(rx - 4 + sway, ry - 10, 2, 4, pal.mid);
      px(rx + sway, ry - 11, 2, 5, pal.hi);
      px(rx + 4 + sway, ry - 10, 2, 4, pal.mid);
      return;
    }

    if (theme === 'sakura') {
      // 樱花落英圃：木质小枝 + 淡粉樱花簇
      px(rx, ry - 2, 2, 10, '#78350f');
      px(rx - 6 + sway, ry - 8, 14, 6, '#f9a8d4');
      px(rx - 4 + sway, ry - 11, 10, 10, '#fbcfe8');
      px(rx - 2 + sway, ry - 9, 6, 4, '#fff1f2');
      px(rx + 2 + sway, ry - 7, 2, 2, '#f472b6');
      px(rx - 4 + sway, ry - 5, 2, 2, '#f472b6');
      return;
    }

    // 默认：经典玫瑰园（红/粉/玫红）
    const palettes = {
      red:  { dark: '#881337', mid: '#e11d48', hi: '#fda4af' },
      pink: { dark: '#9d174d', mid: '#f472b6', hi: '#fce7f3' },
      rose: { dark: '#9f1239', mid: '#fb7185', hi: '#ffe4e6' }
    };
    const pal = palettes[variant] || palettes.red;
    // 花萼
    px(rx - 2 + sway, ry - 2, 6, 2, '#166534');
    // 玫瑰花苞（层叠花瓣像素）
    px(rx - 4 + sway, ry - 8, 10, 6, pal.dark);
    px(rx - 2 + sway, ry - 10, 6, 8, pal.mid);
    px(rx - 4 + sway, ry - 6, 8, 4, pal.mid);
    px(rx - 2 + sway, ry - 8, 4, 2, pal.hi);
    px(rx + 2 + sway, ry - 6, 2, 2, pal.hi);
  }

  // 木框玫瑰花圃
  function drawFlowerbed(fb) {
    const { x, y, w, h, roses } = fb;
    // 花圃投影
    px(x + 2, y + h, w, 4, 'rgba(20, 83, 45, 0.22)');
    // 木框外沿与木纹高光
    px(x, y, w, h, '#78350f');
    px(x + 2, y + 2, w - 4, 2, '#b45309');
    px(x + 2, y + h - 4, w - 4, 2, '#92400e');
    // 深色肥沃花土（冬季覆盖薄雪边）
    px(x + 4, y + 4, w - 8, h - 8, '#5c3a21');
    for (let sx = x + 6; sx < x + w - 8; sx += 8) {
      px(sx, y + 6, 2, 2, '#452815');
      px(sx + 4, y + 10, 2, 2, '#71492c');
      px(sx + 2, y + 14, 2, 2, '#452815');
    }
    if (cosmetics.season === 'winter') {
      px(x, y, w, 3, '#f8fafc');
      px(x + 2, y + 3, 12, 2, '#e2e8f0');
      px(x + w - 16, y + 3, 14, 2, '#e2e8f0');
    }
    // 种植的像素玫瑰（打赏用户额外绽放金边玫瑰与微光）
    roses.forEach(([ox, oy, variant], idx) => {
      const sway = Math.round(Math.sin(globalTime * 2.2 + idx * 1.1));
      drawPixelRose(x + ox, y + oy, variant, sway);
      if (isRosePatron) {
        px(x + ox - 2 + sway, y + oy - 12, 2, 2, '#fde047');
      }
    });
    if (isRosePatron) {
      const swayG = Math.round(Math.sin(globalTime * 2.8));
      drawPixelRose(x + Math.round(w * 0.5), y + 5, 'red', swayG);
      px(x + Math.round(w * 0.5) - 4 + swayG, y - 7, 2, 2, '#facc15');
      px(x + Math.round(w * 0.5) + 4 + swayG, y - 5, 2, 2, '#fef08a');
    }
  }

  // 背景：春夏秋冬四季天际、像素太阳、远山树影、草地/雪地细节、后排木围栏
  function drawBackground() {
    const season = cosmetics.season || 'spring';
    const pal = {
      spring: {
        sky1: '#7dd3fc', sky2: '#bae6fd', sky3: '#e0f2fe',
        sunHalo: 'rgba(254, 240, 138, 0.38)', sunOut: '#fde047', sunIn: '#fef9c3',
        hill: '#86efac', hillTop: '#bbf7d0',
        g1: '#86efac', g2: '#a7f3d0', g3: '#6ee7b7', g4: '#4ade80',
        tex1: '#22c55e', tex2: '#16a34a',
        tuft1: '#15803d', tuft2: '#166534', tuft3: '#22c55e', dot: '#fef08a'
      },
      summer: {
        sky1: '#0284c7', sky2: '#38bdf8', sky3: '#bae6fd',
        sunHalo: 'rgba(253, 224, 71, 0.48)', sunOut: '#facc15', sunIn: '#fef08a',
        hill: '#4ade80', hillTop: '#86efac',
        g1: '#4ade80', g2: '#86efac', g3: '#22c55e', g4: '#16a34a',
        tex1: '#15803d', tex2: '#166534',
        tuft1: '#14532d', tuft2: '#166534', tuft3: '#15803d', dot: '#f472b6'
      },
      autumn: {
        sky1: '#fb923c', sky2: '#fdba74', sky3: '#ffedd5',
        sunHalo: 'rgba(251, 146, 60, 0.42)', sunOut: '#f97316', sunIn: '#fde047',
        hill: '#d97706', hillTop: '#fbbf24',
        g1: '#fde68a', g2: '#fef3c7', g3: '#fcd34d', g4: '#f59e0b',
        tex1: '#d97706', tex2: '#b45309',
        tuft1: '#b45309', tuft2: '#92400e', tuft3: '#d97706', dot: '#ef4444'
      },
      winter: {
        sky1: '#94a3b8', sky2: '#cbd5e1', sky3: '#f1f5f9',
        sunHalo: 'rgba(255, 255, 255, 0.42)', sunOut: '#fef08a', sunIn: '#ffffff',
        hill: '#cbd5e1', hillTop: '#ffffff',
        g1: '#f1f5f9', g2: '#ffffff', g3: '#e2e8f0', g4: '#cbd5e1',
        tex1: '#cbd5e1', tex2: '#94a3b8',
        tuft1: '#94a3b8', tuft2: '#64748b', tuft3: '#cbd5e1', dot: '#ffffff'
      }
    }[season] || {};

    // 细腻四季天空分层
    px(0, 0, W, fenceTopY, pal.sky1);
    px(0, Math.round(fenceTopY * 0.35), W, fenceTopY, pal.sky2);
    px(0, Math.round(fenceTopY * 0.72), W, fenceTopY, pal.sky3);

    // 像素太阳 + 光晕（夏季额外有脉冲阳光芒）
    const sx = W - 36, sy = 14;
    px(sx - 6, sy - 6, 22, 22, pal.sunHalo);
    if (season === 'summer') {
      const ray = Math.sin(globalTime * 4) > 0 ? 2 : 0;
      px(sx + 4, sy - 10 - ray, 2, 4, '#fde047');
      px(sx + 4, sy + 16 + ray, 2, 4, '#fde047');
      px(sx - 10 - ray, sy + 4, 4, 2, '#fde047');
      px(sx + 16 + ray, sy + 4, 4, 2, '#fde047');
    }
    px(sx - 2, sy - 4, 14, 18, pal.sunOut);
    px(sx - 4, sy - 2, 18, 14, pal.sunOut);
    px(sx, sy, 10, 10, pal.sunIn);

    clouds.forEach((cl) => drawCloud(cl.x, cl.y, cl.scale));

    // 远景像素山丘
    for (let hx = 0; hx < W; hx += 6) {
      const hillH = 8 + Math.round(Math.sin(hx * 0.032) * 5 + Math.cos(hx * 0.017) * 4);
      px(hx, fenceTopY - hillH, 6, hillH, pal.hill);
      px(hx, fenceTopY - hillH, 6, 2, pal.hillTop);
    }

    // 多层次草地/雪地 + 细腻纹理
    px(0, fenceTopY, W, H - fenceTopY, pal.g1);
    px(0, fenceTopY, W, 12, pal.g2);
    px(0, Math.round(H * 0.56), W, H, pal.g3);
    px(0, Math.round(H * 0.68), W, H, pal.g4);
    for (let gx = 6; gx < W; gx += 18) {
      px(gx, fenceTopY + 14 + ((gx * 7) % 36), 4, 2, pal.tex1);
      px(gx + 8, fenceTopY + 50 + ((gx * 11) % 44), 4, 2, pal.tex2);
    }

    // 后排精细木纹围栏 + 地面阴影（冬季带积雪帽）
    px(0, fenceTopY + 14, W, 4, 'rgba(20, 83, 45, 0.16)');
    px(0, fenceTopY - 6, W, 6, '#92400e');
    px(0, fenceTopY - 6, W, 2, season === 'winter' ? '#f8fafc' : '#d97706');
    px(0, fenceTopY + 4, W, 6, '#78350f');
    px(0, fenceTopY + 4, W, 2, '#b45309');
    for (let x = 8; x < W; x += 38) {
      px(x, fenceTopY - 14, 10, 30, '#451a03'); // 描边
      px(x + 2, fenceTopY - 12, 6, 26, '#92400e');
      px(x + 2, fenceTopY - 12, 2, 26, '#d97706'); // 高光
      px(x + 6, fenceTopY - 12, 2, 26, '#78350f'); // 阴影
      if (season === 'winter') px(x, fenceTopY - 16, 10, 4, '#ffffff');
    }

    // 摇曳像素草丛
    grassTufts.forEach((g) => {
      const sway = Math.round(Math.sin(globalTime * 2.5 + g.phase));
      px(g.x, g.y, 2, 6, pal.tuft1);
      px(g.x - 2 + sway, g.y + 2, 2, 4, pal.tuft2);
      px(g.x + 2 + sway, g.y + 1, 2, 5, pal.tuft3);
      if (g.type === 0) px(g.x + sway, g.y - 2, 2, 2, pal.dot);
    });

    // 后排花圃（先画，动物可走在其前方）
    drawFlowerbed(flowerbeds[0]);
  }

  function drawFrontLayer() {
    const season = cosmetics.season || 'spring';
    // 右下角前景花圃
    drawFlowerbed(flowerbeds[1]);

    // 像素小蝴蝶（冬季休眠隐藏）
    if (season !== 'winter') {
      const bx = Math.round(butterfly.x);
      const by = Math.round(butterfly.y);
      const wingUp = Math.sin(globalTime * 16) > 0;
      px(bx, by, 2, 2, '#1e293b');
      px(bx - 4, by - (wingUp ? 2 : 0), 4, 4, season === 'autumn' ? '#fb923c' : '#fde047');
      px(bx + 2, by - (wingUp ? 2 : 0), 4, 4, season === 'autumn' ? '#f97316' : '#facc15');
    }

    // 前景底部木围栏（冬季覆雪）
    const fy = H - 12;
    px(0, fy, W, 4, '#78350f');
    px(0, fy, W, 2, season === 'winter' ? '#f8fafc' : '#b45309');
    px(0, fy + 6, W, 4, '#451a03');
    for (let x = 12; x < W; x += 48) {
      px(x, fy - 6, 8, 18, '#451a03');
      px(x + 2, fy - 4, 4, 14, '#92400e');
      px(x + 2, fy - 4, 2, 14, '#d97706');
      if (season === 'winter') px(x, fy - 8, 8, 3, '#ffffff');
    }
  }

  // 精细纸娃娃像素奶牛 & 骏马（使用 2px 网格 gpx，带描边、阴影与多部件联动）
  function drawAnimal(a) {
    const isCow = a.kind === 'cow';
    const isWalk = a.state === 'walk';
    const isEat = a.state === 'eat';
    const isLove = a.state === 'love_pose';
    const isHappy = a.state === 'happy' || isLove;
    const isAngry = a.state === 'angry';

    const isProud = !!cosmetics.proudWalk && !isEat && !isAngry;
    const bob = isWalk
      ? Math.round(Math.abs(Math.sin(a.walkPhase)) * (isProud ? -2.7 : -1.5))
      : (isLove ? Math.round(Math.sin(globalTime * 5) * -1) : (isAngry ? Math.round(Math.sin(globalTime * 30)) : 0));
    const legSwing = isWalk
      ? Math.round(Math.sin(a.walkPhase) * (isProud ? 3.2 : 2.4))
      : (isAngry ? Math.round(Math.sin(globalTime * 26) * 1.5) : 0);
    const frontLift = isLove ? -4 : (isProud && isWalk && Math.sin(a.walkPhase) > 0.35 ? -2 : 0); // 比心抬蹄 / 骄傲高抬腿
    const tailSwing = Math.round(Math.sin(a.tailPhase) * (isAngry ? 3.5 : (isHappy || isProud ? 3.2 : 1.5)));
    const headDrop = isEat
      ? 7 + Math.round(Math.sin(globalTime * 10))
      : (isProud ? -2 : (isHappy ? -1 : 0));

    ctx.save();
    // 地面椭圆像素阴影
    px(a.x - 22, a.y + 18, 44, 6, 'rgba(20, 83, 45, 0.22)');
    px(a.x - 18, a.y + 16, 36, 2, 'rgba(20, 83, 45, 0.14)');

    ctx.translate(Math.round(a.x), Math.round(a.y + a.jumpY + bob * U));
    ctx.scale(a.dir, 1);

    if (isCow) {
      // ==================== 精细纸娃娃像素奶牛 ====================
      // 1) 尾巴（独立甩尾）
      gpx(-13, -3, 3, 1, '#1e293b');
      gpx(-15, -2 + Math.round(tailSwing * 0.4), 2, 3, '#334155');
      gpx(-16, 1 + tailSwing, 3, 3, '#1e293b');
      gpx(-15, 2 + tailSwing, 1, 1, '#475569');

      // 2) 后景两条腿（深一点增加层次）
      gpx(-9 - legSwing, 4, 3, 6, '#cbd5e1');
      gpx(-9 - legSwing, 9, 3, 2, '#1e293b');
      gpx(4 - legSwing, 4, 3, 6, '#cbd5e1');
      gpx(4 - legSwing, 9, 3, 2, '#1e293b');

      // 3) 身体轮廓 + 奶白身躯 + 腹底阴影 + 粉嫩牛乳 + 黑色有机斑纹
      gpx(-11, -6, 21, 11, '#1e293b'); // 深色外轮廓
      gpx(-10, -5, 19, 9, '#ffffff');  // 白色主体
      gpx(-10, 2, 19, 2, '#e2e8f0');   // 腹底阴影
      gpx(-5, 4, 5, 2, '#f9a8d4');     // 粉色小牛乳
      // 奶牛斑点
      gpx(-8, -5, 5, 4, '#1e293b');
      gpx(-7, -4, 3, 2, '#334155');
      gpx(1, -3, 5, 5, '#1e293b');
      gpx(2, -2, 3, 2, '#334155');
      gpx(-2, 0, 3, 2, '#475569');

      // 4) 前景两条腿（更亮；比心时前蹄抬起）
      gpx(-7 + legSwing, 4, 3, 6, '#ffffff');
      gpx(-7 + legSwing, 4, 1, 6, '#e2e8f0');
      gpx(-7 + legSwing, 9, 3, 2, '#334155');
      gpx(6 + legSwing + (isLove ? 2 : 0), 4 + frontLift, 3, 6, '#ffffff');
      gpx(6 + legSwing + (isLove ? 2 : 0), 4 + frontLift, 1, 6, '#e2e8f0');
      gpx(6 + legSwing + (isLove ? 2 : 0), 9 + frontLift, 3, 2, '#334155');

      // 5) 纸娃娃头部（吃草时向下低头）
      const hx = 7, hy = -9 + headDrop;
      // 牛角（弯曲渐变）
      gpx(hx + 1, hy - 3, 2, 3, '#d97706');
      gpx(hx + 2, hy - 4, 2, 2, '#fde68a');
      gpx(hx + 6, hy - 3, 2, 3, '#d97706');
      gpx(hx + 7, hy - 4, 2, 2, '#fde68a');
      // 耳朵
      gpx(hx - 2, hy + 1, 3, 2, '#1e293b');
      gpx(hx - 1, hy + 2, 2, 1, '#fbcfe8');
      // 头部轮廓与填充
      gpx(hx, hy, 10, 9, '#1e293b');
      gpx(hx + 1, hy + 1, 8, 7, '#ffffff');
      gpx(hx + 1, hy + 1, 3, 3, '#1e293b'); // 额头斑纹
      // 粉色大鼻子 + 鼻孔
      gpx(hx + 6, hy + 4, 6, 5, '#1e293b');
      gpx(hx + 7, hy + 5, 4, 3, '#fbcfe8');
      gpx(hx + 7, hy + 7, 4, 1, '#f472b6');
      gpx(hx + 8, hy + 6, 1, 1, '#9d174d');
      gpx(hx + 10, hy + 6, 1, 1, '#9d174d');
      // 眼睛与情绪表情
      if (cosmetics.sunglasses) {
        // 霸气像素墨镜（带镜片反光）
        gpx(hx + 3, hy + 2, 7, 3, '#0f172a');
        gpx(hx + 4, hy + 3, 2, 1, '#38bdf8');
        gpx(hx + 7, hy + 3, 2, 1, '#38bdf8');
        gpx(hx + 4, hy + 2, 1, 1, '#ffffff');
        gpx(hx + 7, hy + 2, 1, 1, '#ffffff');
        gpx(hx + 1, hy + 3, 2, 1, '#0f172a'); // 镜腿
      } else if (isAngry) {
        gpx(hx + 4, hy + 2, 3, 1, '#dc2626'); // 怒眉
        gpx(hx + 5, hy + 3, 2, 2, '#111827');
      } else if (isHappy) {
        gpx(hx + 4, hy + 3, 3, 1, '#111827'); // 开心眯眼
        gpx(hx + 4, hy + 5, 2, 1, '#fda4af'); // 腮红
      } else {
        gpx(hx + 5, hy + 3, 2, 2, '#111827');
        gpx(hx + 5, hy + 3, 1, 1, '#ffffff'); // 眼神高光
      }
      // 24K 大金项链（垂在脖颈胸前）
      if (cosmetics.goldChain) {
        gpx(hx - 1, hy + 7, 2, 3, '#b45309');
        gpx(hx, hy + 8, 5, 2, '#facc15');
        gpx(hx + 1, hy + 9, 4, 2, '#eab308');
        gpx(hx + 3, hy + 10, 2, 2, '#fde047'); // 金吊坠
        if (Math.sin(globalTime * 7) > 0.3) gpx(hx + 3, hy + 10, 1, 1, '#ffffff');
      }
      // 像素雪茄（叼在嘴边，带红火头与烟灰）
      if (cosmetics.cigar && !isEat) {
        gpx(hx + 11, hy + 7, 4, 2, '#78350f');
        gpx(hx + 12, hy + 7, 2, 1, '#a16207');
        gpx(hx + 15, hy + 7, 1, 2, '#d6d3d1'); // 烟灰
        gpx(hx + 16, hy + 7, 1, 2, Math.sin(globalTime * 10) > 0 ? '#ef4444' : '#fb923c'); // 火星
      }
    } else {
      // ==================== 精细纸娃娃像素骏马 ====================
      // 1) 多缕飘逸马尾
      gpx(-13, -5, 3, 2, '#451a03');
      gpx(-16, -3 + Math.round(tailSwing * 0.4), 4, 4, '#78350f');
      gpx(-17, 1 + tailSwing, 4, 4, '#451a03');
      gpx(-16, 2 + tailSwing, 2, 2, '#92400e');

      // 2) 后景马腿（带白蹄袜与黑蹄）
      gpx(-9 - legSwing, 4, 2, 7, '#92400e');
      gpx(-9 - legSwing, 8, 2, 2, '#fef3c7');
      gpx(-9 - legSwing, 10, 2, 1, '#1c1917');
      gpx(5 - legSwing, 4, 2, 7, '#92400e');
      gpx(5 - legSwing, 8, 2, 2, '#fef3c7');
      gpx(5 - legSwing, 10, 2, 1, '#1c1917');

      // 3) 身体轮廓 + 枣红高光与阴影 + 蓝底金边小马鞍
      gpx(-11, -6, 21, 10, '#451a03');
      gpx(-10, -5, 19, 8, '#c2692b');
      gpx(-9, -5, 16, 2, '#ea8c4a');   // 背部受光高光
      gpx(-10, 1, 19, 2, '#9a4e1c');   // 腹底阴影
      // 马鞍
      gpx(-5, -6, 9, 6, '#1d4ed8');
      gpx(-4, -5, 7, 4, '#3b82f6');
      gpx(-5, -1, 9, 1, '#facc15');    // 金边装饰

      // 4) 前景马腿（比心时前蹄抬起）
      gpx(-7 + legSwing, 4, 2, 7, '#c2692b');
      gpx(-7 + legSwing, 8, 2, 2, '#ffffff');
      gpx(-7 + legSwing, 10, 2, 1, '#292524');
      gpx(7 + legSwing + (isLove ? 2 : 0), 4 + frontLift, 2, 7, '#c2692b');
      gpx(7 + legSwing + (isLove ? 2 : 0), 8 + frontLift, 2, 2, '#ffffff');
      gpx(7 + legSwing + (isLove ? 2 : 0), 10 + frontLift, 2, 1, '#292524');

      // 5) 脖颈 + 鬃毛 + 马头（吃草低头）
      const hx = 6, hy = -12 + headDrop;
      // 脖颈
      gpx(hx, hy + 4, 6, 8, '#451a03');
      gpx(hx + 1, hy + 4, 4, 7, '#c2692b');
      // 飘逸鬃毛
      gpx(hx - 2, hy + 1, 3, 8, '#451a03');
      gpx(hx - 1, hy + 2, 2, 6, '#78350f');
      // 马耳
      gpx(hx + 2, hy - 3, 2, 3, '#451a03');
      gpx(hx + 2, hy - 2, 1, 2, '#c2692b');
      // 马头与吻部
      gpx(hx + 1, hy, 12, 7, '#451a03');
      gpx(hx + 2, hy + 1, 10, 5, '#c2692b');
      gpx(hx + 3, hy + 1, 5, 1, '#ea8c4a'); // 额头高光
      gpx(hx + 9, hy + 2, 3, 4, '#fde68a'); // 浅金马嘴
      gpx(hx + 11, hy + 4, 1, 1, '#78350f'); // 鼻孔
      // 表情
      if (cosmetics.sunglasses) {
        // 骏马霸气墨镜
        gpx(hx + 4, hy + 1, 7, 3, '#0f172a');
        gpx(hx + 5, hy + 2, 2, 1, '#38bdf8');
        gpx(hx + 8, hy + 2, 2, 1, '#38bdf8');
        gpx(hx + 5, hy + 1, 1, 1, '#ffffff');
        gpx(hx + 8, hy + 1, 1, 1, '#ffffff');
        gpx(hx + 2, hy + 2, 2, 1, '#0f172a');
      } else if (isAngry) {
        gpx(hx + 5, hy + 1, 3, 1, '#dc2626');
        gpx(hx + 6, hy + 2, 2, 2, '#111827');
      } else if (isHappy) {
        gpx(hx + 5, hy + 2, 3, 1, '#111827');
        gpx(hx + 5, hy + 4, 2, 1, '#fda4af');
      } else {
        gpx(hx + 6, hy + 2, 2, 2, '#111827');
        gpx(hx + 6, hy + 2, 1, 1, '#ffffff');
      }
      // 24K 大金项链（垂在马脖胸前）
      if (cosmetics.goldChain) {
        gpx(hx, hy + 8, 5, 2, '#facc15');
        gpx(hx + 1, hy + 9, 4, 2, '#eab308');
        gpx(hx + 3, hy + 10, 2, 2, '#fde047');
        if (Math.sin(globalTime * 7 + 1) > 0.3) gpx(hx + 3, hy + 10, 1, 1, '#ffffff');
      }
      // 像素雪茄（叼在马嘴边）
      if (cosmetics.cigar && !isEat) {
        gpx(hx + 12, hy + 4, 4, 2, '#78350f');
        gpx(hx + 13, hy + 4, 2, 1, '#a16207');
        gpx(hx + 16, hy + 4, 1, 2, '#d6d3d1');
        gpx(hx + 17, hy + 4, 1, 2, Math.sin(globalTime * 10 + 1) > 0 ? '#ef4444' : '#fb923c');
      }
    }

    ctx.restore();

    // 生气头顶像素怒筋💢
    if (isAngry) {
      const ax = Math.round(a.x + a.dir * 20);
      const ay = Math.round(a.y - 30 + a.jumpY);
      px(ax, ay, 8, 2, '#dc2626');
      px(ax + 3, ay - 3, 2, 8, '#dc2626');
      px(ax - 1, ay - 1, 2, 2, '#f87171');
      px(ax + 7, ay + 1, 2, 2, '#f87171');
    }
  }

  // 精细 16-bit 像素红心（带高光与暗红边）
  function drawPixelHeart(cx, cy, alpha) {
    ctx.save();
    ctx.globalAlpha = Math.max(0, Math.min(1, alpha));
    const s = 3;
    const pat = [
      '01100110',
      '12311221',
      '13222221',
      '12222221',
      '01222210',
      '00122100',
      '00011000'
    ];
    const cmap = { '1': '#9f1239', '2': '#e11d48', '3': '#fda4af' };
    const ox = Math.round(cx - (8 * s) / 2);
    const oy = Math.round(cy - (7 * s) / 2);
    for (let r = 0; r < pat.length; r++) {
      for (let c = 0; c < pat[r].length; c++) {
        const ch = pat[r][c];
        if (ch !== '0') {
          ctx.fillStyle = cmap[ch];
          ctx.fillRect(ox + c * s, oy + r * s, s, s);
        }
      }
    }
    ctx.restore();
  }

  function spawnParticles(kind, x, y) {
    if (kind === 'heart') {
      particles.push({ kind: 'heart', x, y: y - 18, vx: 0, vy: -44, life: 1.3, maxLife: 1.3 });
      // 伴随玫瑰花瓣与金色星星飘散
      const colors = ['#e11d48', '#fb7185', '#f472b6', '#facc15'];
      for (let i = 0; i < 8; i++) {
        const ang = (Math.PI * 2 * i) / 8;
        particles.push({
          kind: 'petal', x, y: y - 16,
          vx: Math.cos(ang) * 44, vy: Math.sin(ang) * 38 - 14,
          life: 0.75, maxLife: 0.75, color: colors[i % colors.length]
        });
      }
    } else if (kind === 'spark') {
      for (let i = 0; i < 5; i++) {
        particles.push({
          kind: 'spark', x: x + (Math.random() * 20 - 10), y: y - 20,
          vx: (Math.random() - 0.5) * 42, vy: -32 - Math.random() * 24,
          life: 0.45, maxLife: 0.45, color: i % 2 === 0 ? '#facc15' : '#fda4af'
        });
      }
    } else if (kind === 'steam') {
      for (let i = 0; i < 4; i++) {
        particles.push({
          kind: 'steam', x: x + (Math.random() * 20 - 10), y: y - 22,
          vx: (Math.random() - 0.5) * 24, vy: -26 - Math.random() * 16,
          life: 0.55, maxLife: 0.55, color: '#ffffff'
        });
      }
    } else if (kind === 'grass') {
      particles.push({
        kind: 'grass', x, y: y + 12,
        vx: (Math.random() - 0.5) * 18, vy: -16,
        life: 0.4, maxLife: 0.4, color: '#16a34a'
      });
    }
  }

  function update(dt) {
    globalTime += dt;
    if (shakeTimer > 0) shakeTimer = Math.max(0, shakeTimer - dt);

    clouds.forEach((cl) => {
      cl.x += cl.speed * dt;
      if (cl.x > W + 24) cl.x = -52;
    });

    // 小蝴蝶在两个花圃间优雅盘旋
    butterfly.phase += dt * 1.4;
    const anchor = flowerbeds[Math.floor(butterfly.phase / 8) % 2];
    const targetX = anchor.x + anchor.w * 0.5 + Math.cos(butterfly.phase * 1.8) * 24;
    const targetY = anchor.y - 8 + Math.sin(butterfly.phase * 3.1) * 8;
    butterfly.x += (targetX - butterfly.x) * Math.min(1, dt * 2.2);
    butterfly.y += (targetY - butterfly.y) * Math.min(1, dt * 2.2);

    animals.forEach((a) => {
      a.tailPhase += dt * (a.state === 'angry' ? 14 : (a.state === 'happy' || a.state === 'love_pose' ? 10 : 4.4));

      if (a.jumpY < 0 || a.vy !== 0) {
        a.jumpY += a.vy * dt;
        a.vy += 430 * dt;
        if (a.jumpY >= 0) { a.jumpY = 0; a.vy = 0; }
      }

      a.stateTimer -= dt;
      if (a.state === 'love_pose') {
        const targetX = a.kind === 'cow' ? W * 0.5 - 30 : W * 0.5 + 30;
        const targetY = Math.round(H * 0.62);
        a.x += (targetX - a.x) * Math.min(1, dt * 6);
        a.y += (targetY - a.y) * Math.min(1, dt * 6);
        a.dir = a.kind === 'cow' ? 1 : -1;
        if (a.stateTimer <= 0) {
          a.state = 'walk';
          a.stateTimer = 2.5;
        }
      } else if (a.state === 'walk') {
        const speedMul = cosmetics.proudWalk ? 1.28 : 1.0;
        a.walkPhase += dt * (a.kind === 'cow' ? 7.5 : 9.5) * speedMul;
        a.x += a.dir * a.speed * speedMul * dt;
        if (a.x > W - 36) { a.x = W - 36; a.dir = -1; }
        if (a.x < 36) { a.x = 36; a.dir = 1; }
        if (cosmetics.proudWalk && Math.random() < dt * 2.8) {
          particles.push({
            kind: 'spark',
            x: a.x - a.dir * 16 + (Math.random() - 0.5) * 8,
            y: a.y - 6 + (Math.random() - 0.5) * 10,
            vx: -a.dir * 12,
            vy: -16 - Math.random() * 14,
            life: 0.75,
            maxLife: 0.75,
            color: Math.random() < 0.5 ? '#fde047' : '#ffffff'
          });
        }
        if (a.stateTimer <= 0) {
          if (Math.random() < 0.45) {
            a.state = 'eat';
            a.stateTimer = 2.2 + Math.random() * 1.8;
          } else {
            a.dir = Math.random() < 0.5 ? -a.dir : a.dir;
            a.stateTimer = 2.2 + Math.random() * 2.4;
          }
        }
      } else if (a.state === 'eat') {
        if (Math.random() < dt * 2.8) spawnParticles('grass', a.x + a.dir * 26, a.y);
        if (a.stateTimer <= 0) {
          a.state = 'walk';
          a.stateTimer = 2.4 + Math.random() * 2.4;
        }
      } else if (a.state === 'happy' || a.state === 'angry') {
        if (a.state === 'angry' && Math.random() < dt * 4.5) spawnParticles('steam', a.x + a.dir * 14, a.y);
        if (a.stateTimer <= 0) {
          a.state = 'walk';
          a.stateTimer = 2.4 + Math.random() * 2.0;
        }
      }

      // 抽雪茄：从雪茄头缓缓冒出像素烟圈
      if (cosmetics.cigar && a.state !== 'eat' && Math.random() < dt * 3.2) {
        particles.push({
          kind: 'steam',
          x: a.x + a.dir * (a.kind === 'cow' ? 44 : 46),
          y: a.y - (a.kind === 'cow' ? 6 : 16),
          vx: a.dir * 8 + (Math.random() - 0.5) * 8,
          vy: -20 - Math.random() * 12,
          life: 1.0,
          maxLife: 1.0,
          color: Math.random() < 0.5 ? '#e2e8f0' : '#f8fafc'
        });
      }
    });

    // 樱花花圃主题：微风偶发飘落淡粉花瓣
    if (cosmetics.gardenTheme === 'sakura' && Math.random() < dt * 2.2) {
      particles.push({
        kind: 'petal',
        x: Math.random() * W,
        y: -4,
        vx: -10 + (Math.random() - 0.5) * 16,
        vy: 18 + Math.random() * 12,
        life: 2.6,
        maxLife: 2.6,
        color: Math.random() < 0.5 ? '#fbcfe8' : '#f9a8d4'
      });
    }
    // 四季氛围粒子：秋飘红叶 / 冬飘雪花 / 夏飘萤火微光
    if (cosmetics.season === 'autumn' && Math.random() < dt * 3.0) {
      const leafCols = ['#ea580c', '#dc2626', '#f59e0b', '#d97706'];
      particles.push({
        kind: 'petal',
        x: Math.random() * W,
        y: -4,
        vx: -18 + (Math.random() - 0.5) * 16,
        vy: 20 + Math.random() * 16,
        life: 2.6,
        maxLife: 2.6,
        color: leafCols[Math.floor(Math.random() * leafCols.length)]
      });
    } else if (cosmetics.season === 'winter' && Math.random() < dt * 7.5) {
      particles.push({
        kind: 'spark',
        x: Math.random() * W,
        y: -4,
        vx: (Math.random() - 0.5) * 18,
        vy: 26 + Math.random() * 18,
        life: 3.4,
        maxLife: 3.4,
        color: Math.random() < 0.7 ? '#ffffff' : '#e0f2fe'
      });
    } else if (cosmetics.season === 'summer' && Math.random() < dt * 1.8) {
      particles.push({
        kind: 'spark',
        x: 16 + Math.random() * (W - 32),
        y: fenceTopY + Math.random() * (H - fenceTopY - 24),
        vx: (Math.random() - 0.5) * 12,
        vy: -10 - Math.random() * 8,
        life: 1.5,
        maxLife: 1.5,
        color: '#fef08a'
      });
    }

    if (lovePoseTimer > 0) {
      lovePoseTimer = Math.max(0, lovePoseTimer - dt);
      if (Math.random() < dt * 16) {
        // 漫天玫瑰花瓣雨
        const cols = ['#e11d48', '#f43f5e', '#fb7185', '#f472b6', '#fde047'];
        particles.push({
          kind: 'petal',
          x: Math.random() * W,
          y: -4,
          vx: (Math.random() - 0.5) * 28,
          vy: 28 + Math.random() * 24,
          life: 2.2,
          maxLife: 2.2,
          color: cols[Math.floor(Math.random() * cols.length)]
        });
      }
    }

    for (let i = particles.length - 1; i >= 0; i--) {
      const pt = particles[i];
      pt.x += pt.vx * dt;
      pt.y += pt.vy * dt;
      if (pt.kind === 'petal') pt.vy += 45 * dt;
      pt.life -= dt;
      if (pt.life <= 0) particles.splice(i, 1);
    }
  }

  function render() {
    ctx.imageSmoothingEnabled = false;
    ctx.save();
    if (shakeTimer > 0) {
      ctx.translate(Math.round(Math.sin(globalTime * 55) * 3), 0);
    }
    drawBackground();
    const sorted = animals.slice().sort((a, b) => a.y - b.y);
    sorted.forEach(drawAnimal);
    // 牛马合体比心时，在两只中间头顶绘制闪烁超大像素红心！
    if (lovePoseTimer > 0) {
      const pulse = 1 + Math.sin(globalTime * 10) * 0.12;
      const hx = W * 0.5;
      const hy = Math.round(H * 0.62) - 42 + Math.round(Math.sin(globalTime * 6) * 3);
      ctx.save();
      ctx.translate(hx, hy);
      ctx.scale(pulse * 1.45, pulse * 1.45);
      drawPixelHeart(0, 0, Math.min(1, lovePoseTimer * 1.5));
      ctx.restore();
    }
    drawFrontLayer();

    particles.forEach((pt) => {
      const alpha = pt.life / pt.maxLife;
      if (pt.kind === 'heart') {
        drawPixelHeart(pt.x, pt.y, alpha);
      } else {
        ctx.save();
        ctx.globalAlpha = Math.max(0, alpha);
        const w = pt.kind === 'steam' ? 6 : (pt.kind === 'petal' ? 4 : 3);
        const h = pt.kind === 'steam' ? 6 : 3;
        px(pt.x, pt.y, w, h, pt.color);
        ctx.restore();
      }
    });
    ctx.restore();
  }

  function loop(ts) {
    if (destroyed) return;
    const now = (typeof ts === 'number' && !isNaN(ts)) ? ts : Date.now();
    if (!lastTs) lastTs = now;
    const dt = Math.min(0.05, Math.max(0.008, (now - lastTs) / 1000));
    lastTs = now;
    update(dt);
    render();
    rafId = canvas.requestAnimationFrame(loop);
  }

  function hitTest(tx, ty) {
    let best = animals[0];
    let bestD = 1e9;
    animals.forEach((a) => {
      const d = Math.hypot(a.x - tx, a.y - ty);
      if (d < bestD) { bestD = d; best = a; }
    });
    return best;
  }

  function triggerHappy(who, emitHeart) {
    const a = animals.find((x) => x.kind === who) || animals[0];
    a.state = 'happy';
    a.stateTimer = 1.25;
    a.vy = -148;
    spawnParticles(emitHeart ? 'heart' : 'spark', a.x, a.y);
  }

  function triggerAngry() {
    shakeTimer = 0.6;
    animals.forEach((a) => {
      a.state = 'angry';
      a.stateTimer = 2.4;
      a.vy = -90;
      spawnParticles('steam', a.x, a.y);
    });
  }

  function setRosePatron(flag) {
    isRosePatron = !!flag;
  }

  function setCosmetics(opts) {
    if (!opts || typeof opts !== 'object') return;
    cosmetics = Object.assign({}, cosmetics, opts);
  }

  function triggerRoseCelebration() {
    isRosePatron = true;
    lovePoseTimer = 4.6;
    animals.forEach((a) => {
      a.state = 'love_pose';
      a.stateTimer = 4.6;
      a.vy = -120;
    });
    spawnParticles('heart', W * 0.5, Math.round(H * 0.52));
  }

  function start() {
    if (rafId) return;
    lastTs = 0;
    rafId = canvas.requestAnimationFrame(loop);
  }

  function destroy() {
    destroyed = true;
    if (rafId && canvas.cancelAnimationFrame) canvas.cancelAnimationFrame(rafId);
    rafId = null;
  }

  return { start, destroy, hitTest, triggerHappy, triggerAngry, setRosePatron, setCosmetics, triggerRoseCelebration };
}

module.exports = { createPastureEngine };
