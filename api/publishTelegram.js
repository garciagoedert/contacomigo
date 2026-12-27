'use strict';
const crypto = require('node:crypto');
const { getFirebaseAdmin, verifyFirebaseIdToken } = require('./_firebaseAdmin');
const CHANNEL = '@trilhanews';
const COLLECTION = 'trilha_telegram_posts';
const PUBLIC_KEY = `-----BEGIN PUBLIC KEY-----
MCowBQYDK2VwAyEAu8SOfFk20emFRBM6ysbfT416vFyn5KCdrd1TN23uuUI=
-----END PUBLIC KEY-----`;
function parseEnvelope(req) {
  let b = req.body;
  if (Buffer.isBuffer(b)) b = b.toString('utf8');
  if (typeof b === 'string') b = JSON.parse(b);
  if (!b || typeof b.payload !== 'string' || b.payload.length > 1300000 ||
    typeof b.signature !== 'string' || !/^[A-Za-z0-9+/=]{80,100}$/.test(b.signature) ||
    !Number.isSafeInteger(b.timestamp) || Math.abs(Date.now()-b.timestamp)>300000) return null;
  if (!crypto.verify(null, Buffer.from(b.timestamp+'.'+b.payload), PUBLIC_KEY, Buffer.from(b.signature,'base64'))) return null;
  return JSON.parse(Buffer.from(b.payload,'base64url').toString('utf8'));
}
function target(p) {
  if (typeof p.id !== 'string') return null;
  if (p.kind === 'article' && /^[a-z0-9-]{8,120}$/.test(p.id))
    return {key:'article-'+p.id, url:'https://www.trilhanews.com/artigos/'+p.id, button:'Ler matéria completa'};
  if (p.kind === 'youtube' && /^[A-Za-z0-9_-]{11}$/.test(p.id))
    return {key:'youtube-'+p.id, url:'https://youtu.be/'+p.id, button:'Assistir no YouTube'};
  if (p.kind === 'instagram' && /^[A-Za-z0-9_-]{6,30}$/.test(p.id))
    return {key:'instagram-'+p.id, url:'https://www.instagram.com/p/'+p.id+'/', button:'Ver no Instagram'};
  return null;
}
function jpeg(value) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9+/]+={0,2}$/.test(value) || value.length>900000) return null;
  const b=Buffer.from(value,'base64');
  return b.length>=1024 && b.length<=650000 && b[0]===255 && b[1]===216 && b.at(-2)===255 && b.at(-1)===217 ? b : null;
}
function safeState(d) { return {status:d.status,key:d.key,message_id:d.messageId||null,permalink:d.permalink||null,error:d.error||null}; }
async function telegram(method,body,deadline=Infinity) {
  const ms=Math.min(12000,deadline-Date.now());
  if(ms<350)throw new Error('sync deadline');
  const token=process.env.TELEGRAM_BOT_TOKEN;
  if (!token || !/^\d+:[A-Za-z0-9_-]+$/.test(token)) throw Object.assign(new Error('not configured'),{httpStatus:503});
  const form=body instanceof FormData;
  const r=await fetch('https://api.telegram.org/bot'+token+'/'+method,{
    method:'POST', ...(form?{body}:{headers:{'Content-Type':'application/json'},body:JSON.stringify(body||{})}),
    signal:AbortSignal.timeout(ms)
  });
  const d=await r.json().catch(()=>({}));
  if (!r.ok || d.ok!==true) throw Object.assign(new Error('telegram rejected'),{
    httpStatus:r.status, telegramCode:Number.isInteger(d.error_code)?d.error_code:null,
  });
  return d.result;
}
async function verify(deadline=Infinity) {
  const me=await telegram('getMe',{},deadline);
  const c=await telegram('getChat',{chat_id:CHANNEL},deadline);
  if (me?.is_bot!==true || String(me.username).toLowerCase()!=='trilhanews_bot' || !Number.isSafeInteger(me.id) || c?.type!=='channel' ||
      String(c.username).toLowerCase()!=='trilhanews' || !Number.isSafeInteger(c.id)) throw new Error('unexpected channel');
  const member=await telegram('getChatMember',{chat_id:c.id,user_id:me.id},deadline);
  if(member?.status!=='administrator' || member.can_post_messages!==true) throw new Error('no posting permission');
  return {channel:c.username,bot:me.username,chat_id:c.id,can_change_info:member.can_change_info===true,photo_id:c.photo?.big_file_unique_id||null,linked_discussion:!!c.linked_chat_id};
}
function safeError(e) { return {http_status:Number.isInteger(e?.httpStatus)?e.httpStatus:null,telegram_code:Number.isInteger(e?.telegramCode)?e.telegramCode:null}; }
function validText(p,photo) {
  return typeof p.title==='string' && p.title.trim().length>0 && p.title.length<=180 &&
    typeof p.summary==='string' && p.summary.trim().length>0 && p.summary.length<=(photo?650:1800);
}
async function processAction(p,res,{deadline=Infinity,verified=null}={}) {
  try {
    if(p.action==='verify') {
      const v=verified||await verify(deadline);
      return res.status(200).json({status:'verified',channel:v.channel,bot:v.bot,can_change_info:v.can_change_info,has_photo:!!v.photo_id});
    }
    if(p.action==='audit_permissions'){
      const v=verified||await verify(deadline);
      const admins=await telegram('getChatAdministrators',{chat_id:v.chat_id,return_bots:true},deadline);
      if(!Array.isArray(admins)||!admins.some(a=>a.status==='creator')||
        !admins.some(a=>a.user?.username?.toLowerCase()===String(v.bot).toLowerCase()))throw new Error('incomplete admins');
      return res.status(200).json({status:'audited',channel:v.channel,linked_discussion:v.linked_discussion,
        administrators:admins.map(a=>({
          username:a.user?.username||null, name:[a.user?.first_name,a.user?.last_name].filter(Boolean).join(' '),
          is_bot:a.user?.is_bot===true, role:a.status,
          can_publish:a.status==='creator'||a.can_post_messages===true,
          can_add_admins:a.status==='creator'||a.can_promote_members===true
        }))});
    }
    if(p.action==='set_avatar'){
      const image=jpeg(p.jpeg);
      if(!image)return res.status(400).json({error:'invalid_image'});
      const v=verified||await verify(deadline);
      if(!v.can_change_info)return res.status(403).json({error:'bot_cannot_change_channel_info'});
      const form=new FormData();
      form.set('chat_id',String(v.chat_id));
      form.set('photo',new Blob([image],{type:'image/jpeg'}),'trilha-news-avatar.jpg');
      const ok=await telegram('setChatPhoto',form);
      const c=await telegram('getChat',{chat_id:v.chat_id});
      if(ok!==true||c?.id!==v.chat_id||!c?.photo?.big_file_unique_id)
        return res.status(502).json({status:'needs_reconciliation'});
      return res.status(200).json({status:'avatar_updated',channel:v.channel});
    }
    const t=target(p);
    if(!t) return res.status(400).json({error:'invalid_target'});
    const db=getFirebaseAdmin().firestore();
    const ref=db.collection(COLLECTION).doc(t.key);
    let snap=await ref.get();
    if(p.action==='status') return res.status(snap.exists?200:404).json(snap.exists?safeState(snap.data()):{status:'missing'});
    if(p.action!=='publish') return res.status(400).json({error:'invalid_action'});
    if(snap.exists) return res.status(200).json(safeState(snap.data()));
    const image=p.jpeg===undefined?null:jpeg(p.jpeg);
    if((p.jpeg!==undefined&&!image)||!validText(p,image)) return res.status(400).json({error:'invalid_media_or_text'});
    if(p.kind==='article'){
      const q=await db.collection('newsletter_posts').where('slug','==',p.id).limit(1).get();
      if(q.empty||q.docs[0].data()?.status!=='sent') return res.status(404).json({error:'article_not_published'});
    }
    const v=verified||await verify(deadline);
    const text=p.title.trim()+'\n\n'+p.summary.trim()+'\n\n'+t.url;
    const keyboard={inline_keyboard:[[{text:t.button,url:t.url}]]};
    if(Date.now()+1000>=deadline)return res.status(503).json({status:'deferred',key:t.key});
    const data={key:t.key,kind:p.kind,id:p.id,status:'sending',createdAt:Date.now(),updatedAt:Date.now()};
    try{await ref.create(data);}catch(e){snap=await ref.get();if(snap.exists)return res.status(200).json(safeState(snap.data()));throw e;}
    let result;
    try{
      if(image){
        const form=new FormData();
        form.set('chat_id',String(v.chat_id));
        form.set('photo',new Blob([image],{type:'image/jpeg'}),'trilha-news.jpg');
        form.set('caption',text);
        form.set('reply_markup',JSON.stringify(keyboard));
        result=await telegram('sendPhoto',form,deadline);
      }else{
        result=await telegram('sendMessage',{chat_id:v.chat_id,text,reply_markup:keyboard,link_preview_options:{is_disabled:false}},deadline);
      }
      if(result?.chat?.id!==v.chat_id||!Number.isSafeInteger(result?.message_id)||result.message_id<1) throw new Error('unexpected result');
    }catch(e){
      const error=safeError(e);
      const status='needs_reconciliation';
      await ref.update({status,error,updatedAt:Date.now()});
      return res.status(502).json(safeState({...data,status,error}));
    }
    const published={status:'published',messageId:result.message_id,permalink:'https://t.me/trilhanews/'+result.message_id,updatedAt:Date.now()};
    await ref.update(published);
    return res.status(200).json(safeState({...data,...published}));
  }catch(e){return res.status(502).json({error:'publisher_unavailable',detail:safeError(e)});}
}

// Stable server-side synchronization. The existing ledger is shared with the
// signed publisher, so restoring the task cannot create duplicate posts.
const START_MS=Date.parse('2026-12-27T02:52:00Z');
const YOUTUBE_CHANNEL='UCgb132mB7mGh18QaiziqE9w';
function timestamp(value) {
  if (typeof value?.toMillis==='function') return value.toMillis();
  if (value instanceof Date) return value.valueOf();
  if (typeof value==='string') return Date.parse(value);
  return NaN;
}
function cleanText(v,max) {
  return String(v||'').replace(/[\u0000-\u001f\u007f]/g,' ').replace(/\s+/g,' ').trim().slice(0,max);
}
function articleCandidate(d) {
  const sent=timestamp(d.sentAt)||timestamp(d.createdAt);
  if(d.status!=='sent'||!Number.isFinite(sent)||sent<START_MS||sent>Date.now()+60000) return null;
  const id=cleanText(d.slug,120);
  if(!target({kind:'article',id})||!d.title) return null;
  const sponsor=d.isSponsored===true;
  const brand=cleanText(d.sponsorName,80);
  const category=cleanText(d.category,60)||'Geral';
  const prefix=sponsor?'CONTEÚDO PATROCINADO'+(brand?' | '+brand:'')+' — ':'';
  const title=cleanText(prefix+cleanText(d.title,180),180);
  const summary=sponsor
    ? ('Matéria patrocinada publicada no Trilha News.'+(brand.toLowerCase()==='metrifique-se'?' Metrifique-se é um serviço do mesmo grupo do Trilha News.':'')+' Conheça a matéria completa e a identificação do patrocinador no portal.')
    : ('Nova matéria publicada na editoria de '+category+' do Trilha News. Leia a análise e o contexto no portal.');
  return {kind:'article',id,title,summary,sent};
}
async function videoCandidates(deadline) {
  const ms=Math.min(4500,deadline-Date.now());
  if(ms<600)return [];
  // Only the official channel feed. Titles and dates come from its public metadata.
  const resp=await fetch('https://www.youtube.com/feeds/videos.xml?channel_id='+YOUTUBE_CHANNEL,{signal:AbortSignal.timeout(ms)});
  if(!resp.ok)throw new Error('youtube_feed_unavailable');
  const xml=await resp.text();
  if(xml.length>1000000) throw new Error('invalid_feed_size');
  const Parser=require('rss-parser');
  const feed=await new Parser({customFields:{feed:['yt:channelId'],item:['yt:videoId','yt:channelId']}}).parseString(xml);
  if(feed['yt:channelId']!==YOUTUBE_CHANNEL)throw new Error('unexpected_youtube_channel');
  return (feed.items||[]).map(item=>{
    const id=item['yt:videoId'], sent=Date.parse(item.isoDate||item.pubDate);
    if(item['yt:channelId']!==YOUTUBE_CHANNEL||!target({kind:'youtube',id})||!Number.isFinite(sent)||sent<START_MS||sent>Date.now()+60000||!item.title)return null;
    const title=cleanText(item.title,180);
    const sponsored=/patrocinad[oa]|publicidade/i.test(title);
    return {kind:'youtube',id,sent,title:cleanText((sponsored?'CONTEÚDO PATROCINADO | ':'')+title,180),
      summary:sponsored?'Vídeo patrocinado publicado no canal oficial do Trilha News. Assista ao conteúdo e à identificação comercial no YouTube.':'Novo vídeo publicado no canal oficial do Trilha News. Assista pelo link.'};
  }).filter(Boolean);
}
async function callInternal(p,opts={}) {
  const r={http:200,body:null,status(n){this.http=n;return this;},json(b){this.body=b;return this;}};
  await processAction(p,r,opts);
  return {http:r.http,...r.body};
}
async function syncTelegram({db=getFirebaseAdmin().firestore(),dryRun=false,limit=2,includeVideos=true,deadline=Date.now()+18000}={}) {
  if(Date.now()+500>=deadline) return {status:'deferred',results:[]};
  const cutoff=new Date(Math.max(START_MS,Date.now()-7*86400000));
  const snap=await db.collection('newsletter_posts').where('sentAt','>=',cutoff).orderBy('sentAt','asc').limit(150).get();
  const articles=snap.docs.map(s=>articleCandidate(s.data())).filter(Boolean);
  const warnings=[];
  let videos=[];
  if(includeVideos) {
    try{videos=await videoCandidates(deadline);}catch{warnings.push('youtube_feed_unavailable');}
  }
  // Article first to ensure the pending test is not replaced by a new video.
  const candidates=[...articles.sort((a,b)=>a.sent-b.sent),...videos.sort((a,b)=>a.sent-b.sent)];
  const unique=[...new Map(candidates.map(x=>[x.kind+'-'+x.id,x])).values()];
  const refs=unique.map(p=>db.collection(COLLECTION).doc(target(p).key));
  const existing=refs.length?await db.getAll(...refs):[];
  const pending=unique.filter((p,i)=>!existing[i]?.exists);
  const held=existing.filter(s=>s.exists&&s.data().status!=='published').map(s=>safeState(s.data()));
  if(Date.now()+1000>=deadline)return {status:'deferred',pending:pending.length,held,warnings,results:[]};
  const v=await verify(deadline);
  const admins=await telegram('getChatAdministrators',{chat_id:v.chat_id,return_bots:true},deadline);
  const approved=Array.isArray(admins)&&admins.some(a=>a.status==='creator'&&String(a.user?.username).toLowerCase()==='garciagoedert')&&
    admins.some(a=>a.status==='administrator'&&String(a.user?.username).toLowerCase()==='trilhanews_bot'&&a.can_post_messages===true)&&
    admins.every(a=>!(a.status==='creator'||a.can_post_messages===true||a.can_promote_members===true)||
      (a.status==='creator'&&String(a.user?.username).toLowerCase()==='garciagoedert')||
      (String(a.user?.username).toLowerCase()==='trilhanews_bot'&&a.can_promote_members!==true));
  if(!approved||v.linked_discussion) return {status:'permissions_need_review',channel:v.channel,bot:v.bot,results:[],warnings:['channel_permissions_changed']};
  const report={status:dryRun?'preview':'synced',channel:v.channel,bot:v.bot,permissions:'verified',found:unique.length,pending:pending.length,held,warnings,results:[]};
  if(dryRun){report.results=pending.slice(0,10).map(({kind,id,title})=>({kind,id,title,status:'pending'}));return report;}
  for(const p of pending.slice(0,Math.min(3,Math.max(1,Number(limit)||1)))){
    if(Date.now()+1300>=deadline){report.warnings.push('deferred_due_to_time');break;}
    const result=await callInternal({action:'publish',...p},{deadline,verified:v});
    report.results.push({kind:p.kind,id:p.id,...result});
    // Never retry any send with uncertain outcome.
    if(result.status!=='published')break;
  }
  return report;
}
function requestBody(req) {
  let b=req.body;
  if(Buffer.isBuffer(b)) b=b.toString('utf8');
  if(typeof b==='string')b=JSON.parse(b);
  return b&&typeof b==='object'&&!Array.isArray(b)?b:{};
}
function matchesSecret(candidate,expected) {
  const a=Buffer.from(candidate||''),b=Buffer.from(expected||'');
  return b.length>=16&&a.length===b.length&&crypto.timingSafeEqual(a,b);
}
async function authorizedSync(req,ownerOnly=false) {
  const authorization=String(req.headers?.authorization||'');
  const bearer=authorization.startsWith('Bearer ')?authorization.slice(7).trim():'';
  const cron=String(process.env.CRON_SECRET||'').trim();
  const header=typeof req.headers?.['x-cron-secret']==='string'?req.headers['x-cron-secret'].trim():'';
  if(!ownerOnly&&(matchesSecret(bearer,cron)||matchesSecret(header,cron)))return true;
  if(!bearer)return false;
  try {
    const decoded=await verifyFirebaseIdToken(bearer);
    const user=await getFirebaseAdmin().firestore().collection('users').doc(decoded.uid).get();
    return user.exists&&user.data()?.role==='admin'&&(!ownerOnly||String(decoded.email||'').toLowerCase()==='paulo@southsea.com.br');
  }catch{return false;}
}
module.exports=async function handler(req,res) {
  res.setHeader('Cache-Control','no-store');
  if(req.method!=='POST')return res.status(405).json({error:'method_not_allowed'});
  // Preserve the established signed API exactly, including its dedupe ledger.
  let signed;try{signed=parseEnvelope(req);}catch{}
  if(signed)return processAction(signed,res);
  let b;try{b=requestBody(req);}catch{return res.status(400).json({error:'invalid_request'});}
  if(!['sync','audit_permissions','publish_verified_link'].includes(b.action)||!await authorizedSync(req,b.action==='publish_verified_link'))return res.status(401).json({error:'unauthorized'});
  try {
    if(b.action==='audit_permissions')return processAction(b,res);
    if(b.action==='publish_verified_link'){
      // Owner-only fallback for a public media item verified in its official
      // channel by the owner/authorized editorial workflow. Never accepts
      // arbitrary destination URLs or bot credentials from the client.
      if(!['youtube','instagram'].includes(b.kind)||!target(b)||!validText(b,false))return res.status(400).json({error:'invalid_media_or_text'});
      const audit=await callInternal({action:'audit_permissions'});
      const admins=audit.administrators||[];
      if(audit.http!==200||audit.linked_discussion||!admins.some(x=>x.username==='garciagoedert'&&x.role==='creator')||
          !admins.some(x=>x.username==='trilhanews_bot'&&x.can_publish&&!x.can_add_admins)||
          admins.some(x=>(x.can_publish||x.can_add_admins)&&!['garciagoedert','trilhanews_bot'].includes(x.username)))
        return res.status(409).json({status:'permissions_need_review'});
      return processAction({action:'publish',kind:b.kind,id:b.id,title:b.title,summary:b.summary},res);
    }
    const report=await syncTelegram({dryRun:b.dryRun===true,limit:Math.min(3,Math.max(1,Number(b.limit)||1)),includeVideos:b.includeVideos!==false});
    return res.status(200).json(report);
  }catch(e){return res.status(502).json({error:'sync_unavailable',detail:safeError(e)});}
};
module.exports.syncTelegram=syncTelegram;
