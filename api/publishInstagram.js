'use strict';
const crypto = require('node:crypto');
const { getFirebaseAdmin, verifyFirebaseIdToken } = require('./_firebaseAdmin');
const ACCOUNT_ID = '17841480069851948';
const ACCOUNT_USERNAME = 'trilhanews.gg';
// Bound to the owner's immutable Firebase Auth account (hash of the UID).
// Confirmed in the project's authenticated Firebase Authentication console.
const OWNER_UID_SHA256 = 'f672f4179f923074a3269a5b07d568e3eb9ac81da7f9c24c7b770326951aa834';
const PUBLIC_ORIGIN = 'https://www.trilhanews.com';
const META = 'https://graph.facebook.com/v27.0';
const COLLECTION = 'trilha_instagram_posts';
const PUBLIC_KEY = `-----BEGIN PUBLIC KEY-----
MCowBQYDK2VwAyEAu8SOfFk20emFRBM6ysbfT416vFyn5KCdrd1TN23uuUI=
-----END PUBLIC KEY-----`;
const sha = value => crypto.createHash('sha256').update(value).digest('hex');
const slugOk = value => typeof value === 'string' && /^[a-z0-9-]{8,120}$/.test(value);
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
function parseEnvelope(req) {
  let b = req.body;
  if (Buffer.isBuffer(b)) b = b.toString('utf8');
  if (typeof b === 'string') b = JSON.parse(b);
  if (!b || typeof b.payload !== 'string' || b.payload.length > 1300000 ||
      typeof b.signature !== 'string' || !/^[A-Za-z0-9+/=]{80,100}$/.test(b.signature) ||
      !Number.isSafeInteger(b.timestamp) || Math.abs(Date.now() - b.timestamp) > 300000) return null;
  const msg = Buffer.from(String(b.timestamp) + '.' + b.payload, 'utf8');
  if (!crypto.verify(null, msg, PUBLIC_KEY, Buffer.from(b.signature, 'base64'))) return null;
  return JSON.parse(Buffer.from(b.payload, 'base64url').toString('utf8'));
}
// Firebase owner login provides a durable publisher path without a local signing key.
// Never accept a destination, Meta token, or role assertion from the request body.
async function ownerPayload(req) {
  const authorization=req.headers?.authorization;
  if(typeof authorization!=='string'||!authorization.startsWith('Bearer '))return null;
  const token=authorization.slice(7).trim();
  if(!token||token.length>8192)return null;
  const decoded=await verifyFirebaseIdToken(token);
  // Do not trust email or Firestore role alone; the signed UID must match the
  // independently verified owner account, even if its email-verification flag is absent.
  if(typeof decoded.uid!=='string'||sha(decoded.uid)!==OWNER_UID_SHA256||String(decoded.email||'').toLowerCase()!=='paulo@southsea.com.br')return null;
  const user=await getFirebaseAdmin().firestore().collection('users').doc(decoded.uid).get();
  if(!user.exists||user.data()?.role!=='admin')return null;
  let b=req.body;
  if(Buffer.isBuffer(b))b=b.toString('utf8');
  if(typeof b==='string'){if(b.length>1000000)return null;b=JSON.parse(b);}
  if(!b||typeof b!=='object'||Array.isArray(b)||!['verify','status','resume','publish'].includes(b.action))return null;
  return {action:b.action,slug:b.slug,jpeg:b.jpeg,caption:b.caption,altText:b.altText};
}
function decodeJpeg(value) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9+/]+={0,2}$/.test(value) || value.length > 900000) return null;
  const buf = Buffer.from(value, 'base64');
  if (buf.length < 1024 || buf.length > 650000 || buf[0] !== 255 || buf[1] !== 216 || buf.at(-2) !== 255 || buf.at(-1) !== 217) return null;
  return buf;
}
function safeError(error) {
  return { code: typeof error?.metaCode === 'number' ? error.metaCode : null,
    subcode: typeof error?.metaSubcode === 'number' ? error.metaSubcode : null,
    status: typeof error?.httpStatus === 'number' ? error.httpStatus : null };
}
async function graph(path, method = 'GET', body) {
  const token = process.env.TRILHA_INSTAGRAM_META_TOKEN;
  if (!token) throw Object.assign(new Error('Meta key not configured'), { httpStatus: 503 });
  const response = await fetch(META + path, {
    method, headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal: AbortSignal.timeout(12000)
  });
  const data = await response.json().catch(()=>({}));
  if (!response.ok || data.error) throw Object.assign(new Error('Meta API error'), {
    metaCode: data.error?.code, metaSubcode: data.error?.error_subcode, httpStatus: response.status
  });
  return data;
}
async function checkAccount() {
  const info = await graph('/' + ACCOUNT_ID + '?fields=id,username');
  if (String(info.id) !== ACCOUNT_ID || String(info.username).toLowerCase() !== ACCOUNT_USERNAME)
    throw new Error('Unexpected Instagram account');
  const quota = await graph('/' + ACCOUNT_ID + '/content_publishing_limit?fields=config,quota_usage');
  const config = quota.data?.[0]?.config;
  const total = Number(config?.quota_total), used = Number(quota.data?.[0]?.quota_usage);
  if (!Number.isFinite(total) || !Number.isFinite(used) || total < 1 || used < 0) throw new Error('Unknown Instagram quota');
  return { username: ACCOUNT_USERNAME, quota: { total, used, remaining: Math.max(total-used,0) } };
}
function stateResponse(data) {
  return { status: data.status, slug: data.slug, container_id: data.containerId || null,
    post_id: data.postId || null, permalink: data.permalink || null, error: data.error || null };
}
async function serveImage(req,res,db) {
  const slug = req.query?.slug, proof = req.query?.image;
  if (!slugOk(slug) || typeof proof !== 'string' || !/^[a-f0-9]{64}$/.test(proof))
    return res.status(404).end();
  const snap = await db.collection(COLLECTION).doc(slug).get();
  if (!snap.exists) return res.status(404).end();
  const data = snap.data();
  if (!data.jpeg || data.imageProof !== sha(proof) || Date.now() > Number(data.imageExpiresAt)) return res.status(404).end();
  const binary = Buffer.isBuffer(data.jpeg) ? data.jpeg : Buffer.from(data.jpeg);
  res.setHeader('Content-Type','image/jpeg');
  res.setHeader('Content-Length',String(binary.length));
  res.setHeader('Cache-Control','private, no-store');
  res.setHeader('X-Content-Type-Options','nosniff');
  return req.method === 'HEAD' ? res.status(200).end() : res.status(200).send(binary);
}
async function finalizeContainer(db, ref, data) {
  const containerId=data.containerId;
  if (!/^\d{5,30}$/.test(String(containerId||''))) return {...data,status:'needs_reconciliation'};
  let status;
  for(let i=0;i<4;i++) {
    const result=await graph('/'+containerId+'?fields=status_code');
    status=result.status_code;
    if (status !== 'IN_PROGRESS') break;
    await wait(1000);
  }
  if (status==='IN_PROGRESS') return data;
  if (status!=='FINISHED') {
    // A previous unknown publishing call must never be blindly repeated.
    if(status==='PUBLISHED') {
      await ref.update({status:'needs_reconciliation',updatedAt:Date.now()});
      return {...data,status:'needs_reconciliation'};
    }
    await ref.update({status:'container_failed',error:{containerStatus:status||'UNKNOWN'},updatedAt:Date.now()});
    return {...data,status:'container_failed',error:{containerStatus:status||'UNKNOWN'}};
  }
  const acquired=await db.runTransaction(async tx=>{
    const current=await tx.get(ref);
    if(current.data()?.status!=='container_ready') return false;
    tx.update(ref,{status:'publishing',updatedAt:Date.now()});
    return true;
  });
  if(!acquired) return (await ref.get()).data();
  let post;
  try {
    post=await graph('/'+ACCOUNT_ID+'/media_publish','POST',{creation_id:containerId});
    if(!/^\d{5,30}$/.test(String(post.id||''))) throw new Error('Missing post id');
  } catch(error) {
    const err=safeError(error);
    await ref.update({status:'needs_reconciliation',error:err,updatedAt:Date.now()});
    return {...data,status:'needs_reconciliation',error:err};
  }
  // Preserve the Meta ID before doing any follow-up read.
  await ref.update({status:'published',postId:String(post.id),updatedAt:Date.now()});
  let permalink=null;
  try { const detail=await graph('/'+post.id+'?fields=id,permalink'); permalink=detail.permalink||null; } catch {}
  await ref.update({permalink,updatedAt:Date.now()});
  // The public image is only needed to process this media container.
  const del=getFirebaseAdmin().firestore.FieldValue.delete();
  await ref.update({jpeg:del,imageProof:del,imageExpiresAt:del});
  return {...data,status:'published',postId:String(post.id),permalink};
}
module.exports=async function handler(req,res) {
  res.setHeader('Cache-Control','no-store');
  if(req.method==='GET'||req.method==='HEAD') {
    try {return await serveImage(req,res,getFirebaseAdmin().firestore());}
    catch {return res.status(404).end();}
  }
  if(req.method!=='POST') return res.status(405).json({error:'method_not_allowed'});
  let payload;
  try {payload=parseEnvelope(req);} catch {}
  if(!payload){try{payload=await ownerPayload(req);}catch{}}
  if(!payload) return res.status(401).json({error:'unauthorized'});
  try {
    if(payload.action==='verify') {
      const info=await checkAccount(); return res.status(200).json({status:'verified',...info});
    }
    if(!slugOk(payload.slug)) return res.status(400).json({error:'invalid_slug'});
    const db=getFirebaseAdmin().firestore();
    const ref=db.collection(COLLECTION).doc(payload.slug);
    let snap=await ref.get();
    if(payload.action==='status') return res.status(snap.exists?200:404).json(snap.exists?stateResponse(snap.data()):{status:'missing'});
    if(payload.action==='resume') {
      if(!snap.exists||snap.data().status!=='container_ready') return res.status(409).json(snap.exists?stateResponse(snap.data()):{status:'missing'});
      const data=await finalizeContainer(db,ref,snap.data()); return res.status(200).json(stateResponse(data));
    }
    if(payload.action!=='publish') return res.status(400).json({error:'invalid_action'});
    if(snap.exists) return res.status(200).json(stateResponse(snap.data()));
    if(payload.slug==='calor-extremo-trabalho-carreira-1798328822333')
      return res.status(409).json({status:'published_elsewhere',permalink:'https://www.instagram.com/p/DhbmmI4Cl1l/'});
    const jpeg=decodeJpeg(payload.jpeg);
    const caption=payload.caption,altText=payload.altText;
    if(!jpeg||typeof caption!=='string'||!caption.trim()||caption.length>2200||
      typeof altText!=='string'||altText.length>1000) return res.status(400).json({error:'invalid_media_or_caption'});
    const article = await db.collection('newsletter_posts').where('slug','==',payload.slug).limit(1).get();
    if(article.empty || article.docs[0].data()?.status!=='sent') return res.status(404).json({error:'article_not_published'});
    const {quota}=await checkAccount();
    if(quota.remaining<1) return res.status(429).json({error:'meta_quota_reached'});
    const proof=crypto.randomBytes(32).toString('hex');
    const data={status:'creating_container',slug:payload.slug,jpeg,imageProof:sha(proof),
      imageExpiresAt:Date.now()+86400000,createdAt:Date.now(),updatedAt:Date.now()};
    // Transactional document creation prevents concurrent and replayed submissions.
    try {await ref.create(data);} catch(e) {
      snap=await ref.get(); if(snap.exists) return res.status(200).json(stateResponse(snap.data()));
      throw e;
    }
    let container;
    try {
      const imageUrl=PUBLIC_ORIGIN+'/api/publishInstagram?slug='+encodeURIComponent(payload.slug)+'&image='+proof;
      container=await graph('/'+ACCOUNT_ID+'/media','POST',{image_url:imageUrl,caption,alt_text:altText});
      if(!/^\d{5,30}$/.test(String(container.id||''))) throw new Error('Missing container ID');
    } catch(e) {
      const err=safeError(e); await ref.update({status:'container_failed',error:err,updatedAt:Date.now()});
      return res.status(502).json({status:'container_failed',slug:payload.slug,error:err});
    }
    await ref.update({status:'container_ready',containerId:String(container.id),updatedAt:Date.now()});
    const result=await finalizeContainer(db,ref,{slug:payload.slug,status:'container_ready',containerId:String(container.id)});
    return res.status(200).json(stateResponse(result));
  } catch(e) {
    return res.status(502).json({error:'publisher_unavailable',detail:safeError(e)});
  }
};
