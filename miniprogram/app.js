let CLOUD_ENV_ID = '';
try {
  const localEnv = require('./env.local.js');
  if (localEnv && localEnv.CLOUD_ENV_ID) {
    CLOUD_ENV_ID = localEnv.CLOUD_ENV_ID;
  }
} catch (_) {}

App({
  globalData: {
    cloudReady: false
  },
  onLaunch() {
    if (wx.cloud) {
      try {
        const initOpts = { traceUser: true };
        if (CLOUD_ENV_ID) initOpts.env = CLOUD_ENV_ID;
        wx.cloud.init(initOpts);
        this.globalData.cloudReady = true;
      } catch (e) {
        this.globalData.cloudReady = false;
      }
    }
  }
});
