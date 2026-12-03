// 云函数：authorLikes — 全网汇总作者获赞爱心 + 按 OPENID 隔离每个用户自己的爱心与进度
const cloud = require('wx-server-sdk');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const _ = db.command;

const GLOBAL_COL = 'author_stats';
const USER_COL = 'user_likes';
const GLOBAL_DOC_ID = 'global_likes';

async function ensureGlobalDoc() {
  try {
    const r = await db.collection(GLOBAL_COL).doc(GLOBAL_DOC_ID).get();
    return {
      total_hearts: Number((r.data && r.data.total_hearts) || 0),
      total_roses: Number((r.data && r.data.total_roses) || 0)
    };
  } catch (e) {
    try {
      await db.collection(GLOBAL_COL).add({
        data: { _id: GLOBAL_DOC_ID, total_hearts: 0, total_roses: 0, updated_at: db.serverDate() }
      });
    } catch (_) {}
    return { total_hearts: 0, total_roses: 0 };
  }
}

exports.main = async (event) => {
  const { OPENID } = cloud.getWXContext();
  const action = (event && event.action) || 'get';

  if (action === 'get') {
    const g = await ensureGlobalDoc();
    let myTaps = 0, myHearts = 0, myRoses = 0;
    if (OPENID) {
      try {
        const ur = await db.collection(USER_COL).doc(OPENID).get();
        if (ur.data) {
          myTaps = Number(ur.data.my_taps || 0);
          myHearts = Number(ur.data.my_hearts || 0);
          myRoses = Number(ur.data.my_roses || 0);
        }
      } catch (_) {}
    }
    return {
      ok: true,
      my_taps: myTaps,
      my_hearts: myHearts,
      my_roses: myRoses,
      total_hearts: Math.max(g.total_hearts, myHearts),
      total_roses: Math.max(g.total_roses, myRoses)
    };
  }

  if (action === 'add_heart') {
    await ensureGlobalDoc();
    await db.collection(GLOBAL_COL).doc(GLOBAL_DOC_ID).update({
      data: { total_hearts: _.inc(1), updated_at: db.serverDate() }
    });
    const gDoc = await db.collection(GLOBAL_COL).doc(GLOBAL_DOC_ID).get();
    const total = Number((gDoc.data && gDoc.data.total_hearts) || 1);
    const totalRoses = Number((gDoc.data && gDoc.data.total_roses) || 0);

    let myHearts = Number(event.my_hearts || 0);
    let myTaps = Number(event.my_taps || 0);
    let myRoses = 0;
    if (OPENID) {
      try {
        await db.collection(USER_COL).doc(OPENID).update({
          data: {
            my_hearts: _.inc(1),
            my_taps: Math.max(myTaps, 10),
            updated_at: db.serverDate()
          }
        });
        const ur = await db.collection(USER_COL).doc(OPENID).get();
        if (ur.data) {
          myHearts = Number(ur.data.my_hearts || myHearts);
          myTaps = Number(ur.data.my_taps || myTaps);
          myRoses = Number(ur.data.my_roses || 0);
        }
      } catch (_) {
        myHearts = Math.max(1, myHearts);
        try {
          await db.collection(USER_COL).add({
            data: {
              _id: OPENID,
              my_hearts: myHearts,
              my_taps: Math.max(10, myTaps),
              my_roses: 0,
              updated_at: db.serverDate()
            }
          });
        } catch (__) {}
      }
    }
    return {
      ok: true,
      my_taps: myTaps,
      my_hearts: myHearts,
      my_roses: myRoses,
      total_hearts: Math.max(total, myHearts),
      total_roses: Math.max(totalRoses, myRoses)
    };
  }

  if (action === 'add_rose') {
    await ensureGlobalDoc();
    await db.collection(GLOBAL_COL).doc(GLOBAL_DOC_ID).update({
      data: { total_roses: _.inc(1), updated_at: db.serverDate() }
    });
    const gDoc = await db.collection(GLOBAL_COL).doc(GLOBAL_DOC_ID).get();
    const totalHearts = Number((gDoc.data && gDoc.data.total_hearts) || 0);
    const totalRoses = Number((gDoc.data && gDoc.data.total_roses) || 1);

    let myRoses = 1;
    if (OPENID) {
      try {
        await db.collection(USER_COL).doc(OPENID).update({
          data: { my_roses: _.inc(1), updated_at: db.serverDate() }
        });
        const ur = await db.collection(USER_COL).doc(OPENID).get();
        if (ur.data) myRoses = Number(ur.data.my_roses || 1);
      } catch (_) {
        try {
          await db.collection(USER_COL).add({
            data: { _id: OPENID, my_hearts: 0, my_taps: 0, my_roses: 1, updated_at: db.serverDate() }
          });
        } catch (__) {}
      }
    }
    return {
      ok: true,
      my_roses: myRoses,
      total_hearts: totalHearts,
      total_roses: Math.max(totalRoses, myRoses)
    };
  }

  return { ok: false, error: 'unknown action' };
};
