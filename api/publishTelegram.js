'use strict';
const crypto = require('node:crypto');
const { getFirebaseAdmin } = require('./_firebaseAdmin');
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
async function telegram(method,body) {
  const token=process.env.TELEGRAM_BOT_TOKEN;
  if (!token || !/^\d+:[A-Za-z0-9_-]+$/.test(token)) throw Object.assign(new Error('not configured'),{httpStatus:503});
  const form=body instanceof FormData;
  const r=await fetch('https://api.telegram.org/bot'+token+'/'+method,{
    method:'POST', ...(form?{body}:{headers:{'Content-Type':'application/json'},body:JSON.stringify(body||{})}),
    signal:AbortSignal.timeout(12000)
  });
  const d=await r.json().catch(()=>({}));
  if (!r.ok || d.ok!==true) throw Object.assign(new Error('telegram rejected'),{
    httpStatus:r.status, telegramCode:Number.isInteger(d.error_code)?d.error_code:null,
  });
  return d.result;
}
async function verify() {
  const me=await telegram('getMe',{});
  const c=await telegram('getChat',{chat_id:CHANNEL});
  if (me?.is_bot!==true || !Number.isSafeInteger(me.id) || c?.type!=='channel' ||
      String(c.username).toLowerCase()!=='trilhanews' || !Number.isSafeInteger(c.id)) throw new Error('unexpected channel');
  const member=await telegram('getChatMember',{chat_id:c.id,user_id:me.id});
  if(member?.status!=='administrator' || member.can_post_messages!==true) throw new Error('no posting permission');
  return {channel:c.username,bot:me.username,chat_id:c.id,can_change_info:member.can_change_info===true,photo_id:c.photo?.big_file_unique_id||null,linked_discussion:!!c.linked_chat_id};
}
function safeError(e) { return {http_status:Number.isInteger(e?.httpStatus)?e.httpStatus:null,telegram_code:Number.isInteger(e?.telegramCode)?e.telegramCode:null}; }
function validText(p,photo) {
  return typeof p.title==='string' && p.title.trim().length>0 && p.title.length<=180 &&
    typeof p.summary==='string' && p.summary.trim().length>0 && p.summary.length<=(photo?650:1800);
}
module.exports=async function handler(req,res) {
  res.setHeader('Cache-Control','no-store');
  if(req.method!=='POST') return res.status(405).json({error:'method_not_allowed'});
  let p;try{p=parseEnvelope(req);}catch{}
  if(!p) return res.status(401).json({error:'unauthorized'});
  try {
    if(p.action==='verify') {
      const v=await verify();
      return res.status(200).json({status:'verified',channel:v.channel,bot:v.bot,can_change_info:v.can_change_info,has_photo:!!v.photo_id});
    }
    if(p.action==='audit_permissions'){
      const v=await verify();
      const admins=await telegram('getChatAdministrators',{chat_id:v.chat_id,return_bots:true});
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
      const v=await verify();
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
    const v=await verify();
    const text=p.title.trim()+'\n\n'+p.summary.trim()+'\n\n'+t.url;
    const keyboard={inline_keyboard:[[{text:t.button,url:t.url}]]};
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
        result=await telegram('sendPhoto',form);
      }else{
        result=await telegram('sendMessage',{chat_id:v.chat_id,text,reply_markup:keyboard,link_preview_options:{is_disabled:false}});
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
};
