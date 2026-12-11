const metro = require('../../utils/metro_fare.js');
const opt = require('../../utils/optimizer.js');
const pasture = require('../../utils/pasture_renderer.js');

const STORAGE_KEY = 'sh_metro_profiles_v1';
const LIKE_STORAGE_KEY = 'sh_metro_author_likes_v1';
const COSMETICS_STORAGE_KEY = 'sh_metro_pasture_cosmetics_v1';

// 纯 JS UTF-8 Base64 编解码（兼容中文站名/备注，零依赖）
const B64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
function utf8ToBase64(str) {
  const bytes = [];
  for (let i = 0; i < str.length; i++) {
    let c = str.charCodeAt(i);
    if (c >= 0xd800 && c <= 0xdbff && i + 1 < str.length) {
      const c2 = str.charCodeAt(++i);
      c = 0x10000 + ((c - 0xd800) << 10) + (c2 - 0xdc00);
    }
    if (c < 0x80) bytes.push(c);
    else if (c < 0x800) bytes.push(0xc0 | (c >> 6), 0x80 | (c & 0x3f));
    else if (c < 0x10000) bytes.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));
    else bytes.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 0x3f), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));
  }
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i], b1 = bytes[i + 1], b2 = bytes[i + 2];
    const has1 = i + 1 < bytes.length, has2 = i + 2 < bytes.length;
    const n = (b0 << 16) | ((has1 ? b1 : 0) << 8) | (has2 ? b2 : 0);
    out += B64_CHARS[(n >> 18) & 63] + B64_CHARS[(n >> 12) & 63]
      + (has1 ? B64_CHARS[(n >> 6) & 63] : '=')
      + (has2 ? B64_CHARS[n & 63] : '=');
  }
  return out;
}
function base64ToUtf8(b64) {
  const clean = String(b64 || '').replace(/[\r\n\s]/g, '');
  if (!clean || clean.length % 4 === 1) throw new Error('invalid base64');
  const bytes = [];
  for (let i = 0; i < clean.length; i += 4) {
    const c0 = B64_CHARS.indexOf(clean[i]);
    const c1 = B64_CHARS.indexOf(clean[i + 1]);
    const c2 = clean[i + 2] === '=' ? -1 : B64_CHARS.indexOf(clean[i + 2]);
    const c3 = clean[i + 3] === '=' ? -1 : B64_CHARS.indexOf(clean[i + 3]);
    if (c0 < 0 || c1 < 0 || (clean[i + 2] !== '=' && c2 < 0) || (clean[i + 3] !== '=' && c3 < 0)) {
      throw new Error('invalid base64 char');
    }
    const n = (c0 << 18) | (c1 << 12) | ((c2 >= 0 ? c2 : 0) << 6) | (c3 >= 0 ? c3 : 0);
    bytes.push((n >> 16) & 255);
    if (c2 >= 0) bytes.push((n >> 8) & 255);
    if (c3 >= 0) bytes.push(n & 255);
  }
  let out = '';
  for (let i = 0; i < bytes.length; ) {
    const b0 = bytes[i++];
    if (b0 < 0x80) { out += String.fromCharCode(b0); }
    else if ((b0 & 0xe0) === 0xc0) {
      out += String.fromCharCode(((b0 & 0x1f) << 6) | (bytes[i++] & 0x3f));
    } else if ((b0 & 0xf0) === 0xe0) {
      out += String.fromCharCode(((b0 & 0x0f) << 12) | ((bytes[i++] & 0x3f) << 6) | (bytes[i++] & 0x3f));
    } else {
      const cp = (((b0 & 0x07) << 18) | ((bytes[i++] & 0x3f) << 12) | ((bytes[i++] & 0x3f) << 6) | (bytes[i++] & 0x3f)) - 0x10000;
      out += String.fromCharCode(0xd800 + (cp >> 10), 0xdc00 + (cp & 0x3ff));
    }
  }
  return out;
}
const COW_LINES = [
  '🐮 哞~ 谢谢老板投喂，早高峰一定有座！',
  '🐮 摸摸牛头，今年通勤一路不限流！',
  '🐮 打工人互助！省下的地铁费够多喝两杯咖啡~',
  '🐮 作者正连夜给牛马添草料，感谢支持！',
  '🐮 再点几下就能攒出大爱心送给作者啦！'
];
const HORSE_LINES = [
  '🐴 嘶~ 祝你次卡次次用满，绝不亏一分！',
  '🐴 拍拍马背，换乘一路绿灯准点下班！',
  '🐴 牛马帮你算账，你只管轻松通勤！',
  '🐴 听说给作者点赞的人，周末都不加班~',
  '🐴 跑得快不如算得准，谢谢你的鼓励！'
];
const ANGRY_LINES = [
  '💢 🐮 哞！！别狂戳啦，牛也是要喘气的！慢点点~',
  '😤 🐴 嘶律律！点这么快，马要尥蹶子啦！歇两秒！',
  '💢 🐮 慢点慢点！牛马也要按劳动法休息的！',
  '😤 🐴 救命，要被你点出工伤了！缓一口气再点吧！'
];
const WD_LABELS = ['一', '二', '三', '四', '五', '六', '日'];
const TIER_IDS = ['p35', 'p45', 'p60', 'p90'];
const TIER_LABELS = ['35次卡（190元）', '45次卡（210元）', '60次卡（270元）', '90次卡（390元）'];
const LOCK_IDS = ['', 'p35', 'p45', 'p60', 'p90'];
const LOCK_LABELS = ['自动混选最优', '仅限 35次卡', '仅限 45次卡', '仅限 60次卡', '仅限 90次卡'];
const HORIZON_VALS = [90, 180, 365];
const HORIZON_LABELS = ['近3个月(90天)', '近半年(180天)', '近一年(365天)'];
const REM_SCOPE_VALS = [90, 180, 365];
const REM_SCOPE_LABELS = ['未来3个月', '未来半年', '未来一年'];
const COMMUTE_MODES = ['legal_workday', 'custom_weekdays', 'every_n_days'];
const COMMUTE_LABELS = ['跟随国定工作日（推荐）', '自定义每周固定星期几', '每 N 天通勤一次'];

Page({
  data: {
    today: '',
    mainTab: 'config',
    heroSaveVsCard: 0,
    heroNextAction: '点击「计算近一年最优方案」获取购卡与刷卡建议',
    wdLabels: WD_LABELS,
    fareQuickList: [3, 4, 5, 6, 7, 8, 9, 10],
    commuteModeLabels: COMMUTE_LABELS,
    tierLabels: TIER_LABELS,
    lockLabels: LOCK_LABELS,
    horizonLabels: HORIZON_LABELS,

    // Profile
    profileNames: ['-- 临时方案 --'],
    profileIds: [''],
    profileIndex: 0,
    currentProfileId: '',
    projectionMsg: '',
    pendingPatch: null,

    // Core config
    fareMode: 'fare',
    baseFare: '6',
    originStation: '',
    destStation: '',
    originSugs: [],
    destSugs: [],
    routeInfo: null,

    commuteModeIdx: 0,
    customWeekdaysMap: { 0: true, 1: true, 2: true, 3: true, 4: true, 5: false, 6: false },
    followHolidays: true,
    includeMakeup: true,
    commuteCycleDays: '2',
    commuteCycleAnchor: '',
    commuteTrips: '2',
    startDate: '',

    // Accordions
    openBus: false,
    openExisting: false,
    openExtra: false,
    openAdv: false,

    // Bus
    busEnabled: false,
    busFare: '2',
    busCountPerMetro: '1',
    busTransferCoupled: true,
    busDetailed: false,
    outBusBefore: '1',
    outBusBeforeTr: true,
    outBusAfter: '0',
    outBusAfterTr: true,
    retBusBefore: '0',
    retBusBeforeTr: true,
    retBusAfter: '1',
    retBusAfterTr: true,
    standaloneBusPerDay: '0',

    // Existing
    existingMode: 'none',
    existingExpiryDate: '',
    existingTierIdx: 1,
    existingActDate: '',
    existingRem: '',
    initialMonthSpend: '0',

    // Extra
    recurringRules: [],
    recTrips: '2',
    recFare: '5',
    recBusCount: '0',
    recWeekMap: { 0: false, 1: false, 2: false, 3: false, 4: false, 5: true, 6: false },
    oneOffEvents: [],
    tripMethodOverrides: {},

    // Adv
    lockIdx: 0,
    horizonIdx: 2,

    // Results
    dateSpan: '',
    strategies: [],
    activeStrategyId: 'optimal_mix',
    activeStrategyName: '',
    activeStats: null,
    activeTierDist: '',
    activeCashSum: '0',
    activePasses: [],
    activeMonthly: [],
    monthsList: [],
    activeMonth: '',
    calCells: [],

    // Modal (sequential leg builder + repeat cycle)
    modalDay: null,
    modalMeta: '',
    modalCanEditMethod: false,
    modalDayRules: [],
    modalChain: [],
    modalAddKind: '',
    mLegMetroMode: 'fare',
    mLegFare: '5',
    mLegOrigin: '',
    mLegDest: '',
    mLegOriginSugs: [],
    mLegDestSugs: [],
    mLegRouteText: '',
    mLegBusFare: '2',
    mLegTransfer: false,
    showTransferHint: false,
    mRepeatMode: 'once',
    mRepWeekMap: {},
    mRepInterval: '7',
    mRepeatUntil: '',
    mRepFollowHolidays: false,
    recBusTransfer: true,

    // Phone calendar reminders
    remActivate: true,
    remSwitch: true,
    remAdvanceDays: '0',
    remTime: '06:00',
    remScopeLabels: REM_SCOPE_LABELS,
    remScopeIdx: 0,
    remCount: 0,
    remPreviewText: '设置后可将关键激活日与切卡日一键写入系统日历',

    // Like Author Pasture
    myTaps: 0,
    likeStep: 0,
    myHearts: 0,
    authorTotalHearts: 0,
    myRoses: 0,
    authorTotalRoses: 0,
    cloudLikeSynced: false,
    likeAngry: false,
    cosmetics: {
      sunglasses: false,
      cigar: false,
      goldChain: false,
      proudWalk: false,
      gardenTheme: 'rose',
      season: 'spring'
    },
    likeSpeech: '点击围栏里散步/吃草的像素牛或像素马，每点 10 次冒出一颗大红心送给作者（别点太快，牛马会生气哦~）',
    backupCode: ''
  },

  onLoad() {
    const today = opt.fmtDate(new Date());
    this.setData({ today, startDate: today, commuteCycleAnchor: today });
    this._allResult = null;
    this._lastCalcStartDate = '';
    this._tapTimes = [];
    this._loadLikeState();
    this._loadProfilesMeta();
    const store = this._readStore();
    if (store.lastId && store.profiles[store.lastId]) {
      this._openProfile(store.lastId);
    } else {
      this.onCalculate();
    }
  },

  noop() {},

  // --- Like Author Pasture (Pixel Canvas 2D + CloudBase) ---
  onUnload() {
    this._stopPasture();
  },
  _stopPasture() {
    if (this._pastureEngine) {
      this._pastureEngine.destroy();
      this._pastureEngine = null;
    }
  },
  _initPastureCanvas() {
    this._stopPasture();
    const q = wx.createSelectorQuery();
    q.select('#pastureCanvas').fields({ node: true, size: true, rect: true }).exec((res) => {
      const item = res && res[0];
      if (!item || !item.node) return;
      const canvas = item.node;
      const ctx = canvas.getContext('2d');
      const dpr = (wx.getWindowInfo ? wx.getWindowInfo().pixelRatio : 2) || 2;
      const w = Math.max(240, Math.round(item.width));
      const h = Math.max(150, Math.round(item.height));
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      ctx.scale(dpr, dpr);
      this._canvasRect = { left: item.left, top: item.top, width: w, height: h };
      this._pastureEngine = pasture.createPastureEngine(canvas, ctx, w, h);
      if (this.data.myRoses > 0) this._pastureEngine.setRosePatron(true);
      this._pastureEngine.setCosmetics(this.data.cosmetics);
      this._pastureEngine.start();
    });
  },
  _loadLikeState() {
    try {
      const s = wx.getStorageSync(LIKE_STORAGE_KEY);
      if (s && typeof s === 'object') {
        const myTaps = Number(s.myTaps || 0);
        const myHearts = Number(s.myHearts || 0);
        const myRoses = Number(s.myRoses || 0);
        this.setData({
          myTaps,
          likeStep: myTaps % 10,
          myHearts,
          myRoses,
          authorTotalHearts: Math.max(myHearts, Number(s.authorTotalHearts || myHearts)),
          authorTotalRoses: Math.max(myRoses, Number(s.authorTotalRoses || myRoses))
        });
      }
    } catch (e) {}
    try {
      const savedCos = wx.getStorageSync(COSMETICS_STORAGE_KEY);
      if (savedCos && typeof savedCos === 'object') {
        const merged = Object.assign({}, this.data.cosmetics, savedCos);
        this.setData({ cosmetics: merged });
      }
    } catch (e) {}
    this._syncCloudLikes('get');
  },
  _syncCloudLikes(action, extra) {
    if (!wx.cloud || !wx.cloud.callFunction) return;
    wx.cloud.callFunction({
      name: 'authorLikes',
      data: Object.assign({ action }, extra || {}),
      success: (res) => {
        const r = res && res.result;
        if (!r || !r.ok) return;
        const myHearts = Math.max(this.data.myHearts, Number(r.my_hearts || 0));
        const myTaps = Math.max(this.data.myTaps, Number(r.my_taps || 0));
        const myRoses = Math.max(this.data.myRoses, Number(r.my_roses || 0));
        const total = Math.max(myHearts, Number(r.total_hearts || 0));
        const totalRoses = Math.max(myRoses, Number(r.total_roses || 0));
        this._saveLikeState(myTaps, myHearts, total, myRoses, totalRoses);
        if (this._pastureEngine && myRoses > 0) this._pastureEngine.setRosePatron(true);
        this.setData({
          myTaps,
          likeStep: myTaps % 10,
          myHearts,
          myRoses,
          authorTotalHearts: total,
          authorTotalRoses: totalRoses,
          cloudLikeSynced: true
        });
      },
      fail: () => {}
    });
  },
  _saveLikeState(myTaps, myHearts, authorTotalHearts, myRoses, authorTotalRoses) {
    try {
      wx.setStorageSync(LIKE_STORAGE_KEY, {
        myTaps,
        myHearts,
        authorTotalHearts,
        myRoses: myRoses != null ? myRoses : this.data.myRoses,
        authorTotalRoses: authorTotalRoses != null ? authorTotalRoses : this.data.authorTotalRoses
      });
    } catch (e) {}
  },
  onToggleCosmetic(e) {
    const key = e.currentTarget.dataset.k;
    if (!key) return;
    const next = Object.assign({}, this.data.cosmetics, { [key]: !this.data.cosmetics[key] });
    try { wx.setStorageSync(COSMETICS_STORAGE_KEY, next); } catch (_) {}
    if (this._pastureEngine) this._pastureEngine.setCosmetics(next);
    const tips = {
      sunglasses: next.sunglasses ? '🕶️ 牛马戴上墨镜了！谁也不爱，专心省通勤费~' : '🕶️ 摘下墨镜，露出清澈的打工人眼神！',
      cigar: next.cigar ? '🚬 牛马叼起雪茄吞云吐雾，大佬气场拉满！' : '🚬 掐掉雪茄，回归健康绿色通勤！',
      goldChain: next.goldChain ? '⛓️ 24K 大金链子上身！今年省下的地铁费全换成金子~' : '⛓️ 收起金项链，保持低调奢华！',
      proudWalk: next.proudWalk ? '😎 昂首挺胸骄傲踱步！走出六亲不认的省钱步伐~' : '😎 恢复佛系散步节奏~'
    };
    this.setData({ cosmetics: next, likeAngry: false, likeSpeech: tips[key] || this.data.likeSpeech });
  },
  onSelectGardenTheme(e) {
    const theme = e.currentTarget.dataset.theme;
    if (!theme) return;
    const next = Object.assign({}, this.data.cosmetics, { gardenTheme: theme });
    try { wx.setStorageSync(COSMETICS_STORAGE_KEY, next); } catch (_) {}
    if (this._pastureEngine) this._pastureEngine.setCosmetics(next);
    const names = {
      rose: '🌹 花圃换成「经典玫瑰园」啦！',
      sunflower: '🌻 花圃换成「向日葵金田」，通勤路上天天向阳！',
      tulip: '🌷 花圃换成「郁金香花园」，色彩缤纷心情好！',
      sakura: '🌸 花圃换成「樱花落英圃」，微风还会飘樱花瓣哦~'
    };
    this.setData({ cosmetics: next, likeAngry: false, likeSpeech: names[theme] || this.data.likeSpeech });
  },
  onSelectSeason(e) {
    const season = e.currentTarget.dataset.season;
    if (!season) return;
    const next = Object.assign({}, this.data.cosmetics, { season });
    try { wx.setStorageSync(COSMETICS_STORAGE_KEY, next); } catch (_) {}
    if (this._pastureEngine) this._pastureEngine.setCosmetics(next);
    const names = {
      spring: '🌱 牧场切换到春天啦！春风拂面，通勤不堵车~',
      summer: '☀️ 牧场切换到盛夏！烈日当空，地铁空调开足马力~',
      autumn: '🍁 牧场切换到金秋！红叶飘落，省下的钱买杯热拿铁~',
      winter: '❄️ 牧场下雪啦！围栏积起白雪，牛马裹紧小毛衣等你点~'
    };
    this.setData({ cosmetics: next, likeAngry: false, likeSpeech: names[season] || this.data.likeSpeech });
  },
  onRewardRose() {
    const myRoses = this.data.myRoses + 1;
    const authorTotalRoses = this.data.authorTotalRoses + 1;
    if (this._pastureEngine) this._pastureEngine.triggerRoseCelebration();
    this._saveLikeState(this.data.myTaps, this.data.myHearts, this.data.authorTotalHearts, myRoses, authorTotalRoses);
    this.setData({
      myRoses,
      authorTotalRoses,
      likeAngry: false,
      likeSpeech: '🌹 牛马收到你的玫瑰啦！正为你合体抬蹄比大爱心，花圃已为你永久点亮金边玫瑰 ❤️'
    });
    this._syncCloudLikes('add_rose');
  },
  onTapCanvas(e) {
    let who = Math.random() < 0.5 ? 'cow' : 'horse';
    if (this._pastureEngine && this._canvasRect && e.detail) {
      const tx = (e.detail.x || 0) - this._canvasRect.left;
      const ty = (e.detail.y || 0) - this._canvasRect.top;
      const hit = this._pastureEngine.hitTest(tx, ty);
      if (hit && hit.kind) who = hit.kind;
    }
    this._handleAnimalTap(who);
  },
  _handleAnimalTap(who) {
    const now = Date.now();
    this._tapTimes = (this._tapTimes || []).filter((t) => now - t <= 1500);
    this._tapTimes.push(now);

    // 1.5 秒内连点 >= 6 次触发牛马生气
    if (this._tapTimes.length >= 6 || this.data.likeAngry) {
      const angryMsg = ANGRY_LINES[Math.floor(Math.random() * ANGRY_LINES.length)];
      if (this._pastureEngine) this._pastureEngine.triggerAngry();
      this.setData({ likeAngry: true, likeSpeech: angryMsg });
      clearTimeout(this._angryTimer);
      this._angryTimer = setTimeout(() => {
        this.setData({
          likeAngry: false,
          likeSpeech: '呼~ 牛马喘过气来了！谢谢手下留情，欢迎继续温柔投喂~'
        });
        this._tapTimes = [];
      }, 2400);
      return;
    }

    const myTaps = this.data.myTaps + 1;
    const step = myTaps % 10;
    let myHearts = this.data.myHearts;
    let authorTotalHearts = this.data.authorTotalHearts;
    let speech = who === 'cow'
      ? COW_LINES[Math.floor(Math.random() * COW_LINES.length)]
      : HORSE_LINES[Math.floor(Math.random() * HORSE_LINES.length)];

    const gotHeart = step === 0;
    if (this._pastureEngine) this._pastureEngine.triggerHappy(who, gotHeart);

    if (gotHeart) {
      myHearts += 1;
      authorTotalHearts += 1;
      speech = `❤️ 收到你送出的第 ${myHearts} 颗像素大爱心！作者感动得连夜多加了一筐草料~`;
      this._syncCloudLikes('add_heart', { my_taps: myTaps, my_hearts: myHearts });
    }

    this._saveLikeState(myTaps, myHearts, authorTotalHearts);
    this.setData({
      myTaps,
      likeStep: step,
      myHearts,
      authorTotalHearts,
      likeSpeech: speech
    });
  },

  onMainTab(e) {
    const t = e.currentTarget.dataset.t;
    this.setData({ mainTab: t }, () => {
      if (t === 'like') {
        this._initPastureCanvas();
        this._syncCloudLikes('get');
      } else {
        this._stopPasture();
      }
    });
  },

  onShareAppMessage() {
    const st = this.data.activeStats;
    const title = st
      ? `上海地铁次卡算账：月均¥${st.avg_monthly_cost}，年省¥${this.data.heroSaveVsCard}`
      : '沪铁次卡规划助手：一键算清2026上海地铁次卡最优买法';
    return { title, path: '/pages/index/index' };
  },

  onShareTimeline() {
    return { title: '沪铁次卡规划助手 · 2026上海地铁次卡最优规划' };
  },

  // --- Storage ---
  _readStore() {
    try {
      const s = wx.getStorageSync(STORAGE_KEY);
      if (s && typeof s === 'object' && s.profiles) return s;
    } catch (e) {}
    return { lastId: '', profiles: {} };
  },
  _writeStore(s) {
    try { wx.setStorageSync(STORAGE_KEY, s); } catch (e) {}
  },
  _loadProfilesMeta() {
    const store = this._readStore();
    const names = ['-- 新建/临时方案 --'];
    const ids = [''];
    const list = Object.keys(store.profiles).map((id) => ({ id, p: store.profiles[id] }))
      .sort((a, b) => String(b.p.updated_at || '').localeCompare(String(a.p.updated_at || '')));
    list.forEach(({ id, p }) => {
      names.push((p.name || '未命名') + (p.adopted_plan ? ' ★' : ''));
      ids.push(id);
    });
    const idx = Math.max(0, ids.indexOf(this.data.currentProfileId || store.lastId || ''));
    this.setData({ profileNames: names, profileIds: ids, profileIndex: idx });
  },

  _openProfile(pid) {
    const store = this._readStore();
    const p = store.profiles[pid];
    if (!p) return;
    store.lastId = pid;
    const todayStr = this.data.today || opt.fmtDate(new Date());
    const cfg = Object.assign({}, p.config || {});
    const hasPast = !!(cfg.start_date && cfg.start_date < todayStr);

    // 保留原始起算日与全部历史日子（可回溯查看与修改）；计算时自动先回放历史得出今日初始状态，再从今日起推算一年
    this._adoptedPlan = p.adopted_plan || null;
    this._lastCalcStartDate = '';
    this._writeStore(store);
    this._applyConfig(cfg);
    this.setData({ currentProfileId: pid });
    this._loadProfilesMeta();
    this.onCalculate();
    if (hasPast) {
      wx.showToast({ title: '已保留历史记录并按今日起推算一年', icon: 'none', duration: 1800 });
    }
  },

  onProfileChange(e) {
    const idx = Number(e.detail.value);
    const pid = this.data.profileIds[idx] || '';
    this.setData({ profileIndex: idx });
    if (!pid) {
      this.setData({ currentProfileId: '' });
      return;
    }
    this._openProfile(pid);
  },

  onSaveProfile() {
    const store = this._readStore();
    const curId = this.data.currentProfileId;
    const defName = (curId && store.profiles[curId] && store.profiles[curId].name) || '我的通勤方案';
    wx.showModal({
      title: '保存当前档案',
      editable: true,
      placeholderText: '输入档案名称',
      content: defName,
      success: (res) => {
        if (!res.confirm) return;
        const name = (res.content || '').trim() || defName;
        const pid = curId || ('p_' + Date.now());
        const existing = store.profiles[pid] || {};
        let adopted = existing.adopted_plan || null;
        if (this._allResult && this._allResult.strategies && this._allResult.strategies.length) {
          const st = this._allResult.strategies.find((s) => s.id === this.data.activeStrategyId) || this._allResult.strategies[0];
          adopted = {
            strategy_id: st.id,
            strategy_name: st.name,
            passes_schedule: st.passes_schedule,
            calendar: st.calendar.map((c) => ({
              date: c.date, month: c.month, metro_cash: c.metro_cash,
              active_pass_id: c.active_pass_id, pass_remaining_after: c.pass_remaining_after
            }))
          };
        }
        store.profiles[pid] = {
          name,
          updated_at: new Date().toISOString(),
          config: this._collectConfig(),
          adopted_plan: adopted
        };
        store.lastId = pid;
        this._writeStore(store);
        this.setData({ currentProfileId: pid });
        this._loadProfilesMeta();
        wx.showToast({ title: '档案与进度已保存', icon: 'success' });
      }
    });
  },
  onDeleteProfile() {
    const pid = this.data.currentProfileId;
    if (!pid) return;
    wx.showModal({
      title: '删除档案',
      content: '确认删除当前选中的档案？',
      success: (r) => {
        if (!r.confirm) return;
        const store = this._readStore();
        delete store.profiles[pid];
        if (store.lastId === pid) store.lastId = '';
        this._writeStore(store);
        this.setData({ currentProfileId: '' });
        this._loadProfilesMeta();
      }
    });
  },

  // --- 本地存档 Base64 导入导出（仅含非计算值：通勤参数、注入记录、装扮偏好） ---
  onBackupInput(e) {
    this.setData({ backupCode: e.detail.value });
  },
  onExportBackup() {
    const store = this._readStore();
    const cleanProfiles = {};
    Object.keys(store.profiles || {}).forEach((id) => {
      const p = store.profiles[id];
      if (!p || !p.config) return;
      cleanProfiles[id] = {
        name: p.name || '我的通勤方案',
        updated_at: p.updated_at || new Date().toISOString(),
        config: p.config
      };
    });
    // 若当前尚未保存任何档案，把当前界面上的非计算参数也一并打包进去
    const curCfg = this._collectConfig();
    const payload = {
      v: 1,
      app: 'sh_metro_calc',
      exported_at: new Date().toISOString(),
      lastId: store.lastId || '',
      profiles: cleanProfiles,
      current_config: curCfg,
      cosmetics: this.data.cosmetics
    };
    try {
      const code = utf8ToBase64(JSON.stringify(payload));
      this.setData({ backupCode: code });
      wx.setClipboardData({
        data: code,
        success: () => wx.showToast({ title: '备份口令已复制', icon: 'success' })
      });
    } catch (e) {
      wx.showToast({ title: '导出失败，请重试', icon: 'none' });
    }
  },
  onImportBackup() {
    const raw = String(this.data.backupCode || '').trim();
    if (!raw) {
      wx.showToast({ title: '请先在上方粘贴备份口令', icon: 'none' });
      return;
    }
    let parsed = null;
    try {
      const jsonStr = raw.startsWith('{') ? raw : base64ToUtf8(raw);
      parsed = JSON.parse(jsonStr);
    } catch (e) {
      wx.showToast({ title: '口令格式无效，请检查是否完整复制', icon: 'none' });
      return;
    }
    if (!parsed || typeof parsed !== 'object' || (!parsed.profiles && !parsed.current_config)) {
      wx.showToast({ title: '未识别到有效的存档数据', icon: 'none' });
      return;
    }
    const pCount = parsed.profiles ? Object.keys(parsed.profiles).length : 0;
    wx.showModal({
      title: '确认恢复本地存档',
      content: `识别到 ${pCount} 个通勤档案及牧场装扮偏好，恢复将覆盖当前本地存档并自动按今日重算，是否继续？`,
      success: (r) => {
        if (!r.confirm) return;
        const todayStr = this.data.today || opt.fmtDate(new Date());
        const nextProfiles = {};
        Object.keys(parsed.profiles || {}).forEach((id) => {
          const p = parsed.profiles[id];
          if (p && p.config) {
            nextProfiles[id] = {
              name: p.name || '恢复的方案',
              updated_at: p.updated_at || new Date().toISOString(),
              config: p.config,
              adopted_plan: null
            };
          }
        });
        const nextLastId = (parsed.lastId && nextProfiles[parsed.lastId])
          ? parsed.lastId
          : (Object.keys(nextProfiles)[0] || '');
        this._writeStore({ lastId: nextLastId, profiles: nextProfiles });

        if (parsed.cosmetics && typeof parsed.cosmetics === 'object') {
          const mergedCos = Object.assign({}, this.data.cosmetics, parsed.cosmetics);
          try { wx.setStorageSync(COSMETICS_STORAGE_KEY, mergedCos); } catch (_) {}
          this.setData({ cosmetics: mergedCos });
          if (this._pastureEngine) this._pastureEngine.setCosmetics(mergedCos);
        }

        if (nextLastId && nextProfiles[nextLastId]) {
          this._openProfile(nextLastId);
        } else if (parsed.current_config) {
          const cfg = Object.assign({}, parsed.current_config);
          if (cfg.start_date && cfg.start_date < todayStr) cfg.start_date = todayStr;
          this._lastCalcStartDate = '';
          this._applyConfig(cfg);
          this.setData({ currentProfileId: '' });
          this._loadProfilesMeta();
          this.onCalculate();
        }
        wx.showToast({ title: '存档已恢复并重算', icon: 'success' });
      }
    });
  },

  // --- Form handlers ---
  onToggleAcc(e) {
    const k = e.currentTarget.dataset.k;
    this.setData({ [k]: !this.data[k] });
  },
  onFareMode(e) { this.setData({ fareMode: e.currentTarget.dataset.v }); },
  onQuickFare(e) { this.setData({ baseFare: String(e.currentTarget.dataset.f) }); },
  onBaseFareInput(e) { this.setData({ baseFare: e.detail.value }); },
  onOriginInput(e) {
    const v = e.detail.value;
    this.setData({ originStation: v, originSugs: v.trim() ? metro.searchStations(v, 10) : [] });
  },
  onDestInput(e) {
    const v = e.detail.value;
    this.setData({ destStation: v, destSugs: v.trim() ? metro.searchStations(v, 10) : [] });
  },
  onPickOrigin(e) {
    this.setData({ originStation: e.currentTarget.dataset.name, originSugs: [] }, () => this._tryFare());
  },
  onPickDest(e) {
    this.setData({ destStation: e.currentTarget.dataset.name, destSugs: [] }, () => this._tryFare());
  },
  _tryFare() {
    if (!this.data.originStation || !this.data.destStation) return;
    const r = metro.estimateFare(this.data.originStation, this.data.destStation);
    if (r.ok) {
      r.linesText = (r.lines_used || []).join(' → ') + (r.transfers.length ? `（换乘：${r.transfers.join('、')}）` : '（直达）');
      this.setData({ routeInfo: r, baseFare: String(r.fare) });
    } else {
      wx.showToast({ title: r.error || '查询失败', icon: 'none' });
    }
  },
  onCommuteModeChange(e) { this.setData({ commuteModeIdx: Number(e.detail.value) }); },
  onToggleWeekday(e) {
    const w = Number(e.currentTarget.dataset.w);
    const m = Object.assign({}, this.data.customWeekdaysMap);
    m[w] = !m[w];
    this.setData({ customWeekdaysMap: m });
  },
  onFollowHolidays(e) { this.setData({ followHolidays: e.detail.value }); },
  onIncludeMakeup(e) { this.setData({ includeMakeup: e.detail.value }); },
  onCycleDaysInput(e) { this.setData({ commuteCycleDays: e.detail.value }); },
  onCycleAnchorChange(e) { this.setData({ commuteCycleAnchor: e.detail.value }); },
  onCommuteTripsInput(e) { this.setData({ commuteTrips: e.detail.value }); },
  onStartDateChange(e) { this.setData({ startDate: e.detail.value }); },

  onBusEnabled(e) { this.setData({ busEnabled: e.detail.value }); },
  onBusFareInput(e) { this.setData({ busFare: e.detail.value }); },
  onBusCountInput(e) { this.setData({ busCountPerMetro: e.detail.value }); },
  onBusDetailed(e) { this.setData({ busDetailed: e.detail.value }); },
  onNumField(e) { this.setData({ [e.currentTarget.dataset.f]: e.detail.value }); },
  onBoolField(e) { this.setData({ [e.currentTarget.dataset.f]: e.detail.value }); },

  onExistingMode(e) { this.setData({ existingMode: e.currentTarget.dataset.v }); },
  onExistingExpiryChange(e) { this.setData({ existingExpiryDate: e.detail.value }); },
  onExistingTierChange(e) { this.setData({ existingTierIdx: Number(e.detail.value) }); },
  onExistingActChange(e) { this.setData({ existingActDate: e.detail.value }); },
  onExistingRemInput(e) { this.setData({ existingRem: e.detail.value }); },

  onToggleRecWd(e) {
    const w = Number(e.currentTarget.dataset.w);
    const m = Object.assign({}, this.data.recWeekMap);
    m[w] = !m[w];
    this.setData({ recWeekMap: m });
  },
  onAddRec() {
    const wds = Object.keys(this.data.recWeekMap).filter((k) => this.data.recWeekMap[k]).map(Number);
    if (!wds.length) { wx.showToast({ title: '请先选择星期', icon: 'none' }); return; }
    const list = this.data.recurringRules.concat([{
      id: 'r_' + Date.now(),
      name: '每周循环',
      desc: '周' + wds.map((w) => WD_LABELS[w]).join('/'),
      kind: 'weekdays',
      weekdays: wds,
      trips: Number(this.data.recTrips || 2),
      fare: Number(this.data.recFare || 5),
      bus_count: Number(this.data.recBusCount || 0),
      bus_transfer_coupled: this.data.recBusTransfer !== false
    }]);
    this.setData({ recurringRules: list }, () => this.onCalculate());
  },
  onDelRec(e) {
    const list = this.data.recurringRules.slice();
    list.splice(Number(e.currentTarget.dataset.i), 1);
    this.setData({ recurringRules: list }, () => this.onCalculate());
  },
  onDelEv(e) {
    const list = this.data.oneOffEvents.slice();
    list.splice(Number(e.currentTarget.dataset.i), 1);
    this.setData({ oneOffEvents: list }, () => this.onCalculate());
  },
  onLockChange(e) { this.setData({ lockIdx: Number(e.detail.value) }); },
  onHorizonChange(e) { this.setData({ horizonIdx: Number(e.detail.value) }); },

  // --- Config serialize ---
  _collectConfig() {
    const d = this.data;
    const wds = Object.keys(d.customWeekdaysMap).filter((k) => d.customWeekdaysMap[k]).map(Number);
    return {
      start_date: d.startDate || d.today,
      horizon_days: HORIZON_VALS[d.horizonIdx] || 365,
      fare_mode: d.fareMode,
      base_fare: Number(d.baseFare || 6),
      origin_station: d.originStation,
      dest_station: d.destStation,
      commute_mode: COMMUTE_MODES[d.commuteModeIdx] || 'legal_workday',
      custom_weekdays: wds,
      follow_holidays: d.followHolidays,
      include_makeup_workdays: d.includeMakeup,
      commute_cycle_days: Number(d.commuteCycleDays || 2),
      commute_cycle_anchor: d.commuteCycleAnchor || d.startDate || d.today,
      commute_trips_per_day: Number(d.commuteTrips || 0),
      bus_enabled: d.busEnabled,
      bus_fare: Number(d.busFare || 2),
      bus_mode: d.busDetailed ? 'detailed' : 'simple',
      bus_count_per_metro: Number(d.busCountPerMetro || 0),
      bus_transfer_coupled: d.busTransferCoupled !== false,
      outbound_bus_before: Number(d.outBusBefore || 0),
      outbound_bus_before_transfer: d.outBusBeforeTr !== false,
      outbound_bus_after: Number(d.outBusAfter || 0),
      outbound_bus_after_transfer: d.outBusAfterTr !== false,
      return_bus_before: Number(d.retBusBefore || 0),
      return_bus_before_transfer: d.retBusBeforeTr !== false,
      return_bus_after: Number(d.retBusAfter || 0),
      return_bus_after_transfer: d.retBusAfterTr !== false,
      standalone_bus_per_day: Number(d.standaloneBusPerDay || 0),
      existing_pass_mode: d.existingMode,
      existing_expiry_date: d.existingExpiryDate,
      existing_tier_id: TIER_IDS[d.existingTierIdx] || 'p45',
      existing_activation_date: d.existingActDate,
      existing_remaining_rides: d.existingRem === '' ? null : Number(d.existingRem),
      initial_month_spend: Number(d.initialMonthSpend || 0),
      recurring_rules: d.recurringRules,
      one_off_events: d.oneOffEvents,
      trip_method_overrides: d.tripMethodOverrides || {},
      locked_tier_id: LOCK_IDS[d.lockIdx] || ''
    };
  },

  _applyConfig(cfg) {
    const wmap = { 0: false, 1: false, 2: false, 3: false, 4: false, 5: false, 6: false };
    (cfg.custom_weekdays || [0, 1, 2, 3, 4]).forEach((w) => { wmap[w] = true; });
    this.setData({
      startDate: cfg.start_date || this.data.today,
      horizonIdx: Math.max(0, HORIZON_VALS.indexOf(Number(cfg.horizon_days || 365))),
      fareMode: cfg.fare_mode || 'fare',
      baseFare: String(cfg.base_fare != null ? cfg.base_fare : 6),
      originStation: cfg.origin_station || '',
      destStation: cfg.dest_station || '',
      commuteModeIdx: Math.max(0, COMMUTE_MODES.indexOf(cfg.commute_mode || 'legal_workday')),
      customWeekdaysMap: wmap,
      followHolidays: cfg.follow_holidays !== false,
      includeMakeup: cfg.include_makeup_workdays !== false,
      commuteCycleDays: String(cfg.commute_cycle_days || 2),
      commuteCycleAnchor: cfg.commute_cycle_anchor || this.data.today,
      commuteTrips: String(cfg.commute_trips_per_day != null ? cfg.commute_trips_per_day : 2),
      busEnabled: !!cfg.bus_enabled,
      busFare: String(cfg.bus_fare != null ? cfg.bus_fare : 2),
      busDetailed: cfg.bus_mode === 'detailed',
      busCountPerMetro: String(cfg.bus_count_per_metro != null ? cfg.bus_count_per_metro : 1),
      busTransferCoupled: cfg.bus_transfer_coupled !== false,
      outBusBefore: String(cfg.outbound_bus_before != null ? cfg.outbound_bus_before : 1),
      outBusBeforeTr: cfg.outbound_bus_before_transfer !== false,
      outBusAfter: String(cfg.outbound_bus_after != null ? cfg.outbound_bus_after : 0),
      outBusAfterTr: cfg.outbound_bus_after_transfer !== false,
      retBusBefore: String(cfg.return_bus_before != null ? cfg.return_bus_before : 0),
      retBusBeforeTr: cfg.return_bus_before_transfer !== false,
      retBusAfter: String(cfg.return_bus_after != null ? cfg.return_bus_after : 1),
      retBusAfterTr: cfg.return_bus_after_transfer !== false,
      standaloneBusPerDay: String(cfg.standalone_bus_per_day != null ? cfg.standalone_bus_per_day : 0),
      existingMode: cfg.existing_pass_mode || 'none',
      existingExpiryDate: cfg.existing_expiry_date || '',
      existingTierIdx: Math.max(0, TIER_IDS.indexOf(cfg.existing_tier_id || 'p45')),
      existingActDate: cfg.existing_activation_date || '',
      existingRem: cfg.existing_remaining_rides != null ? String(cfg.existing_remaining_rides) : '',
      initialMonthSpend: String(cfg.initial_month_spend || 0),
      recurringRules: cfg.recurring_rules || [],
      oneOffEvents: cfg.one_off_events || [],
      tripMethodOverrides: (cfg.trip_method_overrides && typeof cfg.trip_method_overrides === 'object')
        ? JSON.parse(JSON.stringify(cfg.trip_method_overrides))
        : {},
      lockIdx: Math.max(0, LOCK_IDS.indexOf(cfg.locked_tier_id || ''))
    });
  },

  // --- Calculate & Render ---
  onCalculate(switchToPlan, onDone) {
    const goPlan = switchToPlan === true || (switchToPlan && switchToPlan.type === 'tap');
    wx.showLoading({ title: '计算最优方案…' });
    setTimeout(() => {
      try {
        const cfg = this._collectConfig();
        const todayStr = this.data.today || opt.fmtDate(new Date());
        const newStartDate = cfg.start_date || todayStr;
        const startDateChanged = !!(this._lastCalcStartDate && newStartDate && newStartDate !== this._lastCalcStartDate);
        const prevPastMethods = {};
        if (startDateChanged && this._activeStrategyFull && Array.isArray(this._activeStrategyFull.calendar)) {
          this._activeStrategyFull.calendar.forEach((cd) => {
            if (cd && (cd.is_past || (todayStr && cd.date < todayStr))) {
              const map = {};
              (cd.trips || []).forEach((tr, idx) => {
                const k = String(tr.trip_idx != null ? tr.trip_idx : idx);
                if (tr.method === 'pass' || tr.method === 'card') map[k] = tr.method;
              });
              if (Object.keys(map).length) prevPastMethods[cd.date] = map;
            }
          });
        }

        const solveOpts = {
          todayDate: new Date(),
          adoptedPlan: this._adoptedPlan || null
        };
        let res = opt.solveAllStrategies(cfg, solveOpts);
        let nextOv = null;
        let totalLocked = 0;

        // 修改规划起始日期后，对已计算过的过去日期中发生刷卡方式变化的趟次，
        // 自动转为手动覆盖以保留过去的方式，并重新计算
        if (startDateChanged && Object.keys(prevPastMethods).length > 0) {
          nextOv = JSON.parse(JSON.stringify(this.data.tripMethodOverrides || {}));
          for (let round = 0; round < 3; round++) {
            const st = (res.strategies || []).find((s) => s.id === this.data.activeStrategyId)
              || (res.strategies || [])[0];
            if (!st || !Array.isArray(st.calendar)) break;
            let added = 0;
            st.calendar.forEach((cd) => {
              if (!cd || !(cd.is_past || (todayStr && cd.date < todayStr))) return;
              const prevDay = prevPastMethods[cd.date];
              if (!prevDay) return;
              (cd.trips || []).forEach((tr, idx) => {
                const k = String(tr.trip_idx != null ? tr.trip_idx : idx);
                const prevM = prevDay[k];
                if ((prevM === 'pass' || prevM === 'card') && tr.method !== prevM && !tr.override_unmet) {
                  if (!nextOv[cd.date] || typeof nextOv[cd.date] !== 'object') nextOv[cd.date] = {};
                  if (nextOv[cd.date][k] !== prevM) {
                    nextOv[cd.date][k] = prevM;
                    added += 1;
                    totalLocked += 1;
                  }
                }
              });
            });
            if (added === 0) break;
            cfg.trip_method_overrides = nextOv;
            res = opt.solveAllStrategies(cfg, solveOpts);
          }
        }

        this._lastCalcStartDate = newStartDate;
        this._allResult = res;
        let sid = this.data.activeStrategyId;
        if (!res.strategies.find((s) => s.id === sid)) sid = res.strategies[0].id;
        const patch = {
          dateSpan: `${res.start_date} ~ ${res.end_date}`,
          strategies: res.strategies.map((s) => ({
            id: s.id, name: s.name, badge: s.badge,
            badges: s.badges || [s.badge],
            mergedText: (s.merged_names && s.merged_names.length) ? ('同：' + s.merged_names.join(' / ')) : '',
            diff_vs_default: s.diff_vs_default,
            diff_monthly_vs_default: s.diff_monthly_vs_default,
            stats: s.stats
          })),
          activeStrategyId: sid
        };
        if (totalLocked > 0 && nextOv) patch.tripMethodOverrides = nextOv;
        if (goPlan) patch.mainTab = 'plan';
        this.setData(patch, () => {
          this._renderActiveStrategy();
          if (typeof onDone === 'function') onDone();
          if (totalLocked > 0) {
            wx.showToast({ title: `已锁定${totalLocked}趟变化的过去行程`, icon: 'none', duration: 2200 });
          }
        });
      } catch (e) {
        wx.showToast({ title: '计算异常', icon: 'none' });
      } finally {
        wx.hideLoading();
      }
    }, 30);
  },

  onSelectStrategy(e) {
    this.setData({ activeStrategyId: e.currentTarget.dataset.id }, () => this._renderActiveStrategy());
  },

  onSelectMonth(e) {
    this.setData({ activeMonth: e.currentTarget.dataset.m }, () => this._renderCalendar());
  },

  _renderActiveStrategy() {
    if (!this._allResult) return;
    const s = this._allResult.strategies.find((x) => x.id === this.data.activeStrategyId) || this._allResult.strategies[0];
    const st = s.stats;
    const dist = Object.keys(st.tier_counts || {}).map((k) => `${k}×${st.tier_counts[k]}`).join('、') || '不买次卡';
    const monthSet = [];
    (s.calendar || []).forEach((c) => {
      if (c.month && monthSet.indexOf(c.month) < 0) monthSet.push(c.month);
    });
    const months = monthSet.length ? monthSet : s.monthly_summary.map((m) => m.month);
    const todayMk = (this.data.today || opt.fmtDate(new Date())).slice(0, 7);
    const activeMonth = months.indexOf(this.data.activeMonth) >= 0
      ? this.data.activeMonth
      : (months.indexOf(todayMk) >= 0 ? todayMk : (months[0] || ''));
    const cardOnly = this._allResult.strategies.find((x) => x.id === 'card_only');
    const saveVsCard = cardOnly ? Math.round((cardOnly.stats.total_cost - st.total_cost) * 10) / 10 : 0;
    let nextAction = '当前方案无需购买次卡，全程刷交通卡/乘车码最划算。';
    const exPass = (s.passes_schedule || []).find((p) => p.is_existing);
    const nextBuy = (s.passes_schedule || []).find((p) => !p.is_existing);
    const todayStr = this.data.today || opt.fmtDate(new Date());
    const todayCal = (s.calendar || []).find((c) => c.date === todayStr) || (s.calendar && s.calendar[0]) || null;
    const hasTodayPass = !!(todayCal && todayCal.active_pass_name);
    const todayRem = hasTodayPass ? Math.max(0, Number(todayCal.pass_remaining_after || 0)) : null;

    if (exPass && nextBuy) {
      const remTxt = hasTodayPass ? `本日结束次卡剩 ${todayRem} 次，` : '';
      nextAction = `${remTxt}预计用到 ${exPass.end_date}；下张 ${nextBuy.activate_date} 激活「${nextBuy.tier_name} ¥${nextBuy.price}」（${nextBuy.buy_earliest}起可购）`;
    } else if (nextBuy) {
      if (hasTodayPass && nextBuy.activate_date <= todayStr) {
        nextAction = `今日启用「${nextBuy.tier_name} ¥${nextBuy.price}」，本日结束预计剩 ${todayRem} 次（用到 ${nextBuy.end_date}）`;
      } else {
        nextAction = `下一步建议：${nextBuy.activate_date} 激活「${nextBuy.tier_name} ¥${nextBuy.price}」（${nextBuy.buy_earliest}起可购，预计用到 ${nextBuy.end_date}）`;
      }
    } else if (exPass) {
      const remTxt = hasTodayPass ? `本日结束次卡预计剩 ${todayRem} 次，` : '';
      nextAction = `${remTxt}预计用到 ${exPass.end_date}，之后刷交通卡更划算。`;
    }
    this._activeStrategyFull = s;
    this.setData({
      activeStrategyName: s.name,
      activeStats: st,
      heroSaveVsCard: saveVsCard,
      heroNextAction: nextAction,
      activeTierDist: dist,
      activeCashSum: (Math.round((st.metro_card_cost + st.bus_cost) * 10) / 10).toFixed(1),
      activePasses: s.passes_schedule,
      activeMonthly: s.monthly_summary,
      monthsList: months,
      activeMonth
    }, () => {
      this._renderCalendar();
      this._updateReminderPreview();
    });
  },

  // --- Phone calendar reminder handlers ---
  onRemActivate(e) { this.setData({ remActivate: e.detail.value }, () => this._updateReminderPreview()); },
  onRemSwitch(e) { this.setData({ remSwitch: e.detail.value }, () => this._updateReminderPreview()); },
  onRemAdvanceInput(e) { this.setData({ remAdvanceDays: e.detail.value }, () => this._updateReminderPreview()); },
  onRemTimeChange(e) { this.setData({ remTime: e.detail.value }, () => this._updateReminderPreview()); },
  onRemScopeChange(e) { this.setData({ remScopeIdx: Number(e.detail.value) }, () => this._updateReminderPreview()); },

  _getReminderEvents() {
    if (!this._activeStrategyFull) return [];
    return opt.buildReminderEvents(this._activeStrategyFull, {
      remind_activate: this.data.remActivate,
      remind_switch: this.data.remSwitch,
      advance_days: Math.max(0, Number(this.data.remAdvanceDays || 0)),
      remind_time: this.data.remTime || '06:00',
      scope_days: REM_SCOPE_VALS[this.data.remScopeIdx] || 90
    });
  },

  _updateReminderPreview() {
    const evs = this._getReminderEvents();
    let txt = '当前条件下暂无需要提醒的切换或激活事件。';
    if (evs.length) {
      const first = evs[0];
      txt = `共 ${evs.length} 条提醒，最近一条：${first.remind_date} ${first.remind_time}「${first.title}」`;
    }
    this.setData({ remCount: evs.length, remPreviewText: txt });
  },

  onSyncPhoneCalendar() {
    if (!wx.addPhoneCalendar) {
      wx.showToast({ title: '当前微信版本不支持写入日历', icon: 'none' });
      return;
    }
    const evs = this._getReminderEvents();
    if (!evs.length) {
      wx.showToast({ title: '暂无可写入的提醒', icon: 'none' });
      return;
    }
    wx.showModal({
      title: '写入手机系统日历',
      content: `将把未来 ${REM_SCOPE_LABELS[this.data.remScopeIdx]} 内的 ${evs.length} 条提醒（${this.data.remTime} 闹钟）写入系统日历，是否继续？`,
      success: (res) => {
        if (!res.confirm) return;
        this._writeCalendarBatch(evs);
      }
    });
  },

  _writeCalendarBatch(evs) {
    let okCount = 0;
    let idx = 0;
    wx.showLoading({ title: `写入中 0/${evs.length}` });
    const next = () => {
      if (idx >= evs.length) {
        wx.hideLoading();
        wx.showToast({ title: `已写入 ${okCount} 条日历提醒`, icon: 'success' });
        return;
      }
      const ev = evs[idx];
      wx.addPhoneCalendar({
        title: ev.title,
        startTime: ev.start_sec,
        endTime: ev.end_sec,
        description: ev.description,
        alarm: true,
        alarmOffset: 0,
        success: () => {
          okCount += 1;
          idx += 1;
          wx.showLoading({ title: `写入中 ${idx}/${evs.length}` });
          next();
        },
        fail: (err) => {
          wx.hideLoading();
          const msg = (err && err.errMsg) || '';
          if (msg.indexOf('auth deny') >= 0 || msg.indexOf('authorize') >= 0) {
            wx.showModal({
              title: '需要日历写入权限',
              content: '你之前拒绝了手机日历权限，请前往设置页开启「添加到日历」后重试。',
              confirmText: '去设置',
              success: (r) => { if (r.confirm) wx.openSetting(); }
            });
          } else {
            wx.showToast({ title: `已写入 ${okCount} 条（中断）`, icon: 'none' });
          }
        }
      });
    };
    next();
  },

  _renderCalendar() {
    const s = this._activeStrategyFull;
    const mk = this.data.activeMonth;
    if (!s || !mk) return;
    const [yy, mm] = mk.split('-').map(Number);
    const totalDays = new Date(yy, mm, 0).getDate();
    const firstDow = (new Date(yy, mm - 1, 1).getDay() + 6) % 7;
    const byDate = {};
    s.calendar.forEach((d) => { if (d.month === mk) byDate[d.date] = d; });

    const cells = [];
    for (let i = 0; i < firstDow; i++) cells.push({ key: 'e' + i, empty: true });
    for (let dayNum = 1; dayNum <= totalDays; dayNum++) {
      const ds = `${yy}-${mm < 10 ? '0' + mm : mm}-${dayNum < 10 ? '0' + dayNum : dayNum}`;
      const cd = byDate[ds];
      if (!cd) {
        cells.push({ key: ds, dayNum, date: '', out: true });
        continue;
      }
      let actFlag = '', expFlag = '', exhFlag = '';
      (cd.pass_events || []).forEach((ev) => {
        if (ev.type === 'activate') actFlag = '激' + ev.tier_name.replace('次卡', '');
        else if (ev.type === 'existing') actFlag = '持卡';
        else if (ev.type === 'expire') expFlag = '到期';
        else if (ev.type === 'exhaust') exhFlag = '用尽';
      });
      let rideTxt = '';
      if (cd.day_mode === 'pass') rideTxt = '次' + cd.pass_rides;
      else if (cd.day_mode === 'card') rideTxt = '卡' + cd.card_rides;
      else if (cd.day_mode === 'mixed') rideTxt = `次${cd.pass_rides}卡${cd.card_rides}`;
      const spend = Math.round((cd.cash_cost + cd.pass_purchase_cost) * 10) / 10;
      cells.push({
        key: ds, dayNum, date: ds, out: false,
        day_mode: cd.day_mode, isToday: ds === this.data.today, isPast: !!cd.is_past,
        holiday_tag: cd.holiday_tag, actFlag, expFlag, exhFlag,
        hasOverrideDiff: !!cd.has_override_diff,
        rideTxt, spendTxt: spend > 0 ? '¥' + spend : ''
      });
    }
    this.setData({ calCells: cells });
  },

  // --- Day modal (sequential leg builder + repeat cycle) ---
  _buildModalDayRules(ds) {
    const out = [];
    (this.data.oneOffEvents || []).forEach((ev) => {
      if (ev && ev.date === ds) {
        out.push({
          uid: ev.id,
          isRecurring: false,
          title: ev.action === 'skip_commute' ? '请假/不出门' : (ev.summary || ev.label || '临时行程'),
          desc: ev.action === 'skip_commute' ? '取消当天常规通勤' : (ev.date + ' 仅当天生效')
        });
      }
    });
    (this.data.recurringRules || []).forEach((r) => {
      if (opt.matchRecurringRuleOnDate(r, ds, this.data.startDate)) {
        const rangeTxt = (r.start_date ? (r.start_date + '起') : '') + (r.end_date ? (' 至 ' + r.end_date) : ' 持续有效');
        out.push({
          uid: r.id,
          isRecurring: true,
          title: r.summary || r.name || '循环行程',
          desc: `${r.desc || '周期重复'} · ${rangeTxt}${r.follow_holidays ? ' · 节假日跳过' : ''}`
        });
      }
    });
    return out;
  },
  _buildModalMeta(cd) {
    const parts = [];
    if (cd.holiday_name) parts.push(`${cd.holiday_name}(${cd.holiday_tag || ''})`);
    if (cd.active_pass_name) parts.push(`持卡：${cd.active_pass_name}（日终剩${cd.pass_remaining_after}次）`);
    if (cd.pass_purchase_cost > 0) parts.push(`当日购卡¥${cd.pass_purchase_cost}`);
    return parts.join(' · ') || '普通日期';
  },
  onTapDay(e) {
    const ds = e.currentTarget.dataset.date;
    if (!ds || !this._activeStrategyFull) return;
    const cd = this._activeStrategyFull.calendar.find((x) => x.date === ds);
    if (!cd) return;
    const wMap = {};
    wMap[cd.weekday] = true;
    this.setData({
      modalDay: cd,
      modalMeta: this._buildModalMeta(cd),
      modalCanEditMethod: true,
      modalDayRules: this._buildModalDayRules(ds),
      modalChain: [],
      modalAddKind: '',
      mLegMetroMode: 'fare',
      mLegFare: this.data.baseFare || '5',
      mLegOrigin: '',
      mLegDest: '',
      mLegOriginSugs: [],
      mLegDestSugs: [],
      mLegRouteText: '',
      mLegBusFare: this.data.busFare || '2',
      mLegTransfer: false,
      showTransferHint: false,
      mRepeatMode: 'once',
      mRepWeekMap: wMap,
      mRepInterval: '7',
      mRepeatUntil: '',
      mRepFollowHolidays: false
    });
  },
  onSetTripMethod(e) {
    const md = this.data.modalDay;
    if (!md) return;
    const ds = md.date;
    const tripIdx = Number(e.currentTarget.dataset.idx);
    const modeVal = e.currentTarget.dataset.ov; // 'auto' | 'pass' | 'card'
    const key = String(tripIdx);
    const curOv = (this.data.tripMethodOverrides && this.data.tripMethodOverrides[ds])
      ? (this.data.tripMethodOverrides[ds][key] || '')
      : '';
    if ((modeVal === 'auto' && !curOv) || modeVal === curOv) return;

    const nextAll = Object.assign({}, this.data.tripMethodOverrides || {});
    if (modeVal === 'auto') {
      if (nextAll[ds]) {
        const nextDay = Object.assign({}, nextAll[ds]);
        delete nextDay[key];
        if (Object.keys(nextDay).length) nextAll[ds] = nextDay;
        else delete nextAll[ds];
      }
    } else {
      const nextDay = Object.assign({}, nextAll[ds] || {});
      nextDay[key] = modeVal;
      nextAll[ds] = nextDay;
    }

    this.setData({ tripMethodOverrides: nextAll }, () => {
      this.onCalculate(false, () => {
        const s = this._activeStrategyFull;
        const updatedCd = s && Array.isArray(s.calendar) ? s.calendar.find((x) => x.date === ds) : null;
        if (updatedCd && this.data.modalDay && this.data.modalDay.date === ds) {
          this.setData({
            modalDay: updatedCd,
            modalMeta: this._buildModalMeta(updatedCd),
            modalCanEditMethod: true
          });
          const tr = (updatedCd.trips || []).find((x, idx) => (x.trip_idx != null ? x.trip_idx : idx) === tripIdx);
          if (tr && tr.override_unmet) {
            wx.showToast({ title: '当天无可用次卡余次，已按交通卡计', icon: 'none', duration: 2200 });
            return;
          }
        }
        wx.showToast({
          title: modeVal === 'auto'
            ? '已恢复自动计算'
            : (modeVal === 'pass' ? '已覆盖为用次卡' : '已覆盖为刷交通卡'),
          icon: 'none',
          duration: 1400
        });
      });
    });
  },
  onCloseModal() { this.setData({ modalDay: null, modalAddKind: '', showTransferHint: false }); },
  onMRepeatMode(e) { this.setData({ mRepeatMode: e.currentTarget.dataset.v }); },
  onToggleMRepWd(e) {
    const w = Number(e.currentTarget.dataset.w);
    const m = Object.assign({}, this.data.mRepWeekMap);
    m[w] = !m[w];
    this.setData({ mRepWeekMap: m });
  },
  onMRepeatUntilChange(e) { this.setData({ mRepeatUntil: e.detail.value }); },
  onClearMRepeatUntil() { this.setData({ mRepeatUntil: '' }); },
  onPickAddKind(e) {
    const k = e.currentTarget.dataset.k;
    const nextKind = this.data.modalAddKind === k ? '' : k;
    const hasPrev = this.data.modalChain.length > 0;
    this.setData({
      modalAddKind: nextKind,
      mLegTransfer: hasPrev,
      mLegOriginSugs: [],
      mLegDestSugs: []
    });
  },
  onMLegMetroMode(e) { this.setData({ mLegMetroMode: e.currentTarget.dataset.v }); },
  onMLegQuickFare(e) { this.setData({ mLegFare: String(e.currentTarget.dataset.f), mLegRouteText: '' }); },
  onMLegOriginInput(e) {
    const v = e.detail.value;
    this.setData({ mLegOrigin: v, mLegOriginSugs: v.trim() ? metro.searchStations(v, 8) : [] });
  },
  onMLegDestInput(e) {
    const v = e.detail.value;
    this.setData({ mLegDest: v, mLegDestSugs: v.trim() ? metro.searchStations(v, 8) : [] });
  },
  onPickMLegOrigin(e) {
    this.setData({ mLegOrigin: e.currentTarget.dataset.name, mLegOriginSugs: [] }, () => this._tryMLegFare());
  },
  onPickMLegDest(e) {
    this.setData({ mLegDest: e.currentTarget.dataset.name, mLegDestSugs: [] }, () => this._tryMLegFare());
  },
  _tryMLegFare() {
    if (!this.data.mLegOrigin || !this.data.mLegDest) return;
    const r = metro.estimateFare(this.data.mLegOrigin, this.data.mLegDest);
    if (r.ok) {
      this.setData({
        mLegFare: String(r.fare),
        mLegRouteText: `${this.data.mLegOrigin}→${this.data.mLegDest}（${r.distance_km}km）`
      });
    }
  },
  onToggleTransferHint() {
    this.setData({ showTransferHint: !this.data.showTransferHint });
  },
  onConfirmAddLeg() {
    const kind = this.data.modalAddKind;
    if (!kind) return;
    const fare = Math.max(0, Number(kind === 'metro' ? this.data.mLegFare : this.data.mLegBusFare) || 0);
    if (fare <= 0) {
      wx.showToast({ title: '请输入大于0的票价', icon: 'none' });
      return;
    }
    const routeTag = (kind === 'metro' && this.data.mLegMetroMode === 'station' && this.data.mLegOrigin && this.data.mLegDest)
      ? `${this.data.mLegOrigin}→${this.data.mLegDest}`
      : '';
    const leg = {
      id: 'l_' + Date.now() + '_' + this.data.modalChain.length,
      kind,
      fare,
      transfer_from_prev: !!this.data.mLegTransfer,
      routeTag,
      label: routeTag || '临时行程'
    };
    this.setData({
      modalChain: this.data.modalChain.concat([leg]),
      modalAddKind: '',
      mLegTransfer: false
    });
  },
  onDelChainLeg(e) {
    const idx = Number(e.currentTarget.dataset.i);
    const list = this.data.modalChain.slice();
    list.splice(idx, 1);
    this.setData({ modalChain: list });
  },
  onModalSubmitChain() {
    if (!this.data.modalDay || !this.data.modalChain.length) return;
    const ds = this.data.modalDay.date;
    const summary = this.data.modalChain
      .map((l) => `${l.kind === 'metro' ? '铁' : '公'}¥${l.fare}${l.transfer_from_prev ? '(换)' : ''}`)
      .join(' → ');
    const cleanLegs = this.data.modalChain.map((l) => ({
      kind: l.kind,
      fare: l.fare,
      transfer_from_prev: l.transfer_from_prev,
      label: l.label
    }));
    const mode = this.data.mRepeatMode || 'once';
    if (mode === 'once') {
      const list = this.data.oneOffEvents.concat([{
        id: 'e_' + Date.now(),
        date: ds,
        action: 'add_chain',
        label: '临时行程',
        summary,
        legs: cleanLegs
      }]);
      this.setData({ oneOffEvents: list, modalDay: null, modalChain: [], modalAddKind: '' }, () => this.onCalculate());
      return;
    }

    let desc = '';
    let weekdays = [];
    let intervalDays = 7;
    if (mode === 'weekdays') {
      weekdays = Object.keys(this.data.mRepWeekMap).filter((k) => this.data.mRepWeekMap[k]).map(Number).sort((a, b) => a - b);
      if (!weekdays.length) {
        wx.showToast({ title: '请至少选择一个星期', icon: 'none' });
        return;
      }
      desc = '每周' + weekdays.map((w) => WD_LABELS[w]).join('/');
    } else {
      intervalDays = Math.max(1, Number(this.data.mRepInterval || 7) | 0);
      desc = `每${intervalDays}天`;
    }
    const endDate = (this.data.mRepeatUntil || '').trim();
    if (endDate && endDate < ds) {
      wx.showToast({ title: '截止日期不能早于当天', icon: 'none' });
      return;
    }
    const nextRecs = this.data.recurringRules.concat([{
      id: 'rc_' + Date.now(),
      name: '循环行程',
      desc,
      summary,
      kind: mode,
      weekdays,
      interval_days: intervalDays,
      start_date: ds,
      anchor_date: ds,
      end_date: endDate,
      follow_holidays: !!this.data.mRepFollowHolidays,
      excluded_dates: [],
      legs: cleanLegs
    }]);
    this.setData({ recurringRules: nextRecs, modalDay: null, modalChain: [], modalAddKind: '' }, () => this.onCalculate());
  },
  onDeleteDayRule(e) {
    if (!this.data.modalDay) return;
    const ds = this.data.modalDay.date;
    const uid = e.currentTarget.dataset.uid;
    const isRec = e.currentTarget.dataset.rec === '1';
    if (!isRec) {
      const list = this.data.oneOffEvents.filter((x) => x.id !== uid);
      this.setData({ oneOffEvents: list, modalDay: null }, () => this.onCalculate());
      return;
    }
    wx.showActionSheet({
      itemList: [`仅删除这一天（${ds}）`, '删除整个循环序列'],
      success: (res) => {
        if (res.tapIndex === 0) {
          const nextRecs = this.data.recurringRules.map((r) => {
            if (r.id !== uid) return r;
            const ex = Array.isArray(r.excluded_dates) ? r.excluded_dates.slice() : [];
            if (ex.indexOf(ds) < 0) ex.push(ds);
            return Object.assign({}, r, { excluded_dates: ex });
          });
          this.setData({ recurringRules: nextRecs, modalDay: null }, () => this.onCalculate());
        } else if (res.tapIndex === 1) {
          const nextRecs = this.data.recurringRules.filter((r) => r.id !== uid);
          this.setData({ recurringRules: nextRecs, modalDay: null }, () => this.onCalculate());
        }
      }
    });
  },
  onModalSkip() {
    if (!this.data.modalDay) return;
    const ds = this.data.modalDay.date;
    const list = this.data.oneOffEvents.concat([{
      id: 'e_' + Date.now(), date: ds, action: 'skip_commute', label: '请假/不出门'
    }]);
    this.setData({ oneOffEvents: list, modalDay: null }, () => this.onCalculate());
  },
  onModalClear() {
    if (!this.data.modalDay) return;
    const ds = this.data.modalDay.date;
    const nextOv = Object.assign({}, this.data.tripMethodOverrides || {});
    delete nextOv[ds];
    const matchedRecIds = (this.data.recurringRules || [])
      .filter((r) => opt.matchRecurringRuleOnDate(r, ds, this.data.startDate))
      .map((r) => r.id);
    if (!matchedRecIds.length) {
      const list = this.data.oneOffEvents.filter((e) => e.date !== ds);
      this.setData({ oneOffEvents: list, tripMethodOverrides: nextOv, modalDay: null }, () => this.onCalculate());
      return;
    }
    wx.showActionSheet({
      itemList: [`仅清除当天（${ds}）的加趟、请假与刷卡覆盖`, '连同当天涉及的循环序列一起删除'],
      success: (res) => {
        const nextOneOff = this.data.oneOffEvents.filter((e) => e.date !== ds);
        let nextRecs;
        if (res.tapIndex === 0) {
          nextRecs = this.data.recurringRules.map((r) => {
            if (matchedRecIds.indexOf(r.id) < 0) return r;
            const ex = Array.isArray(r.excluded_dates) ? r.excluded_dates.slice() : [];
            if (ex.indexOf(ds) < 0) ex.push(ds);
            return Object.assign({}, r, { excluded_dates: ex });
          });
        } else {
          nextRecs = this.data.recurringRules.filter((r) => matchedRecIds.indexOf(r.id) < 0);
        }
        this.setData({ oneOffEvents: nextOneOff, recurringRules: nextRecs, tripMethodOverrides: nextOv, modalDay: null }, () => this.onCalculate());
      }
    });
  }
});
