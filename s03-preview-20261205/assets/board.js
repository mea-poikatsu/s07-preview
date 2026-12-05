// POILINKA 作り直しプレビュー — 掲示板ロジック
// 現行 BoardApp.astro と同じ仕様（Supabase REST 読み書き・バリデーション・
// 自動ブロック・検索・通報）を、静的プレビュー用に実装し直したもの。
// 接続先・テーブルは本番と同一（投稿データは移行しない設計のため）。
const SUPABASE_URL = 'https://uqqehsrqjeioeawcrorz.supabase.co';
const SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InVxcWVoc3JxamVpb2Vhd2Nyb3J6Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTUyMjE4ODEsImV4cCI6MjExMDc5Nzg4MX0.avWISRhnKhpo-XdYuqP54JWOpNcn-suSISKFNe9CLA8';

const LIMITS = {
  codeMaxLength: 64, linkCodeMaxLength: 200, displayNameMaxLength: 30,
  serviceNameMaxLength: 50, commentMaxLength: 200, reportDetailMaxLength: 500,
  duplicateCodeWindowMin: 10, minPostIntervalSec: 60,
};
const LINK_CODE_SERVICES = ['rakuten-mobile'];
const OTHER_SLUG = 'other';
const PAGE_SIZE = 20;

const URL_PATTERN = /(https?:\/\/|www\.)/i;
const DOMAIN_PATTERN = /[a-z0-9-]+\.(com|net|org|jp|io|to|ly|me|app|site|online|xyz|info|biz|click|link)\b/i;
const EMAIL_PATTERN = /[^\s@]+@[^\s@]+\.[^\s@]+/;
const PHONE_HYPHEN_PATTERN = /0\d{1,4}-\d{1,4}-\d{4}/;
function looksLikePhone(v){ if(PHONE_HYPHEN_PATTERN.test(v)) return true; const d=v.replace(/\D/g,''); return d.length>=10&&d.length<=11&&d.startsWith('0'); }
function spamProblem(values){ for(const v of values){ if(!v) continue;
  if(URL_PATTERN.test(v)||DOMAIN_PATTERN.test(v)) return 'URLの投稿は禁止されています。紹介コードのみ投稿してください。';
  if(EMAIL_PATTERN.test(v)) return 'メールアドレスなどの個人情報は投稿できません。';
  if(looksLikePhone(v)) return '電話番号などの個人情報は投稿できません。'; } return null; }
function personalInfoProblem(values){ for(const v of values){ if(!v) continue;
  if(EMAIL_PATTERN.test(v)) return 'メールアドレスなどの個人情報は投稿できません。';
  if(looksLikePhone(v)) return '電話番号などの個人情報は投稿できません。'; } return null; }
const CODE_ALLOWED = /^[A-Za-z0-9_-]+$/;
function validatePostInput(raw, validSlugs){
  const serviceSlug=(raw.serviceSlug??'').trim(), displayName=(raw.displayName??'').trim(),
        inviteCode=(raw.inviteCode??'').trim(), comment=(raw.comment??'').trim(), serviceName=(raw.serviceName??'').trim();
  if(!serviceSlug||!validSlugs.includes(serviceSlug)) return {error:'サービスを選んでください。'};
  const isLinkCode=LINK_CODE_SERVICES.includes(serviceSlug), isOther=serviceSlug===OTHER_SLUG;
  if(!inviteCode) return {error:'紹介コードを入力してください。'};
  if(isLinkCode){
    if(inviteCode.length>LIMITS.linkCodeMaxLength) return {error:`紹介リンクは${LIMITS.linkCodeMaxLength}文字以内で入力してください。`};
    if(!/^https?:\/\//i.test(inviteCode)) return {error:'このサービスは紹介リンク型です。紹介リンク（URL）をそのまま入力してください。'};
  } else {
    if(inviteCode.length>LIMITS.codeMaxLength) return {error:`紹介コードは${LIMITS.codeMaxLength}文字以内で入力してください。`};
    if(!CODE_ALLOWED.test(inviteCode)) return {error:'紹介コードに使えるのは英数字・ハイフン・アンダースコアだけです。'};
  }
  if(isOther){
    if(!serviceName) return {error:'「その他」の場合はサービス名を入力してください。'};
    if(serviceName.length>LIMITS.serviceNameMaxLength) return {error:`サービス名は${LIMITS.serviceNameMaxLength}文字以内で入力してください。`};
  }
  if(displayName.length>LIMITS.displayNameMaxLength) return {error:`表示名は${LIMITS.displayNameMaxLength}文字以内で入力してください。`};
  if(comment.length>LIMITS.commentMaxLength) return {error:`コメントは${LIMITS.commentMaxLength}文字以内で入力してください。`};
  const problem=spamProblem([displayName,comment,isOther?serviceName:'']); if(problem) return {error:problem};
  const codeProblem=isLinkCode?personalInfoProblem([inviteCode]):spamProblem([inviteCode]); if(codeProblem) return {error:codeProblem};
  return {input:{serviceSlug,displayName,inviteCode,comment,serviceName:isOther?serviceName:''}};
}
function validateReportInput(raw){
  const reason=(raw.reason??'').trim(), detail=(raw.detail??'').trim();
  const reasons=['spam','false_info','personal_info','abuse','other'];
  if(!reasons.includes(reason)) return {error:'通報の理由を選んでください。'};
  if(detail.length>LIMITS.reportDetailMaxLength) return {error:`詳しい内容は${LIMITS.reportDetailMaxLength}文字以内で入力してください。`};
  const problem=spamProblem([detail]); if(problem) return {error:problem};
  return {input:{reason,detail}};
}

const HEADERS = { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${SUPABASE_ANON_KEY}`, 'Content-Type': 'application/json' };
const dateFmt = new Intl.DateTimeFormat('ja-JP',{timeZone:'Asia/Tokyo',year:'numeric',month:'numeric',day:'numeric',hour:'numeric',minute:'2-digit'});
const apiUrl = (p)=>`${SUPABASE_URL}/rest/v1/${p}`;
let hasServiceName = true;

// コピーボタン（動的追加分も委譲で処理）
document.addEventListener('click', async (e)=>{
  const btn = e.target.closest('[data-copy]'); if(!btn) return;
  const label = btn.querySelector('.copy-label');
  try{ await navigator.clipboard.writeText(btn.getAttribute('data-copy'));
    if(label){ const old=label.textContent; label.textContent='コピーしました♪'; setTimeout(()=>label.textContent=old,1600); }
  }catch{ if(label) label.textContent='長押しでコピーしてね'; }
});

function postCard(post, boardHref){
  const card=document.createElement('article'); card.className='post-card';
  const head=document.createElement('div'); head.className='post-head';
  let badge;
  if(post.service===OTHER_SLUG){ badge=document.createElement('span'); badge.className='service-badge'; badge.textContent=post.service_name||'その他'; }
  else { const a=document.createElement('a'); a.className='service-badge'; a.href=`${boardHref}${post.service}.html`; a.textContent=(window.__NAMES&&window.__NAMES[post.service])||post.service; badge=a; }
  const name=document.createElement('span'); name.className='post-name'; name.textContent=post.nickname||'無名';
  const time=document.createElement('time'); time.className='post-time'; time.dateTime=post.created_at; time.textContent=dateFmt.format(new Date(post.created_at));
  head.append(badge,name,time); card.appendChild(head);
  const codeRow=document.createElement('div'); codeRow.className='code-row';
  const code=document.createElement('code'); code.textContent=post.code;
  const copyBtn=document.createElement('button'); copyBtn.type='button'; copyBtn.className='copy-btn'; copyBtn.setAttribute('data-copy',post.code);
  const label=document.createElement('span'); label.className='copy-label'; label.textContent='コピー'; copyBtn.appendChild(label);
  codeRow.append(code,copyBtn); card.appendChild(codeRow);
  if(post.comment){ const c=document.createElement('p'); c.className='post-comment'; c.textContent=post.comment; card.appendChild(c); }
  const actions=document.createElement('div'); actions.className='post-actions';
  const rb=document.createElement('button'); rb.type='button'; rb.className='report-btn'; rb.textContent='通報する';
  rb.addEventListener('click',()=>openReport(post.id)); actions.appendChild(rb); card.appendChild(actions);
  return card;
}

// ---- 通報ダイアログ ----
let dialog, reportForm, reportError, reportPostId;
function openReport(postId){
  if(!dialog) return;
  reportPostId.value=String(postId); reportError.hidden=true; reportForm.reset(); reportPostId.value=String(postId);
  dialog.showModal();
}
function initReport(){
  dialog=document.getElementById('report-dialog'); if(!dialog) return;
  reportForm=document.getElementById('report-form'); reportError=document.getElementById('report-error'); reportPostId=document.getElementById('report-post-id');
  document.getElementById('report-cancel')?.addEventListener('click',()=>dialog.close());
  reportForm.addEventListener('submit', async (e)=>{
    e.preventDefault();
    const fd=new FormData(reportForm);
    const result=validateReportInput({reason:fd.get('reason')||'', detail:fd.get('detail')||''});
    if('error' in result){ reportError.textContent=result.error; reportError.hidden=false; return; }
    const submit=document.getElementById('report-submit'); submit.disabled=true;
    try{
      const res=await fetch(apiUrl('reports'),{method:'POST',headers:{...HEADERS,Prefer:'return=minimal'},
        body:JSON.stringify({post_id:Number(reportPostId.value),reason:result.input.reason,detail:result.input.detail||null})});
      if(!res.ok) throw new Error('report failed');
      dialog.close(); alert('通報を受け付けました。運営が確認します。ありがとうございました。');
    }catch{ reportError.textContent='送信できませんでした。時間をおいてもう一度お試しください。'; reportError.hidden=false; }
    finally{ submit.disabled=false; }
  });
}

// ---- 板ページ（一覧＋フォーム） ----
function initBoard(){
  const root=document.querySelector('.board-app'); if(!root) return;
  const fixedService=document.body.dataset.service||'';
  try{ window.__NAMES=JSON.parse(document.body.dataset.names||'{}'); }catch{ window.__NAMES={}; }
  const validSlugs=JSON.parse(document.body.dataset.slugs||'[]');
  const boardHref=document.body.dataset.boardHref||'';
  const listEl=document.getElementById('post-list'), moreBtn=document.getElementById('more-btn');
  let offset=0, searchQuery='';
  function buildQuery(){
    const p=new URLSearchParams();
    p.set('select', hasServiceName?'id,service,code,nickname,comment,created_at,service_name':'id,service,code,nickname,comment,created_at');
    p.set('status','eq.published'); p.set('order','created_at.desc');
    p.set('limit',String(PAGE_SIZE)); p.set('offset',String(offset));
    if(fixedService) p.set('service',`eq.${fixedService}`);
    if(searchQuery){ const q=searchQuery.replace(/[%_*,()]/g,' ').trim(); if(q) p.set('or',`(code.ilike.*${q}*,comment.ilike.*${q}*,nickname.ilike.*${q}*)`); }
    return `posts?${p.toString()}`;
  }
  async function loadPosts(reset){
    if(reset){ offset=0; listEl.replaceChildren();
      const l=document.createElement('p'); l.className='empty'; l.textContent='読み込み中…'; listEl.appendChild(l); }
    moreBtn.disabled=true;
    try{
      let res=await fetch(apiUrl(buildQuery()),{headers:HEADERS});
      if(!res.ok&&hasServiceName){ hasServiceName=false; res=await fetch(apiUrl(buildQuery()),{headers:HEADERS}); }
      if(!res.ok) throw new Error('load failed');
      const posts=await res.json();
      if(reset) listEl.replaceChildren();
      if(posts.length===0&&offset===0){ const em=document.createElement('p'); em.className='empty';
        em.textContent=searchQuery?'見つかりませんでした。別の言葉で検索してみてね。':'まだ投稿がありません。最初の投稿をしてみてね♪'; listEl.appendChild(em); }
      for(const post of posts) listEl.appendChild(postCard(post,boardHref));
      offset+=posts.length; moreBtn.hidden=posts.length<PAGE_SIZE;
    }catch{
      if(offset===0){ listEl.replaceChildren(); const er=document.createElement('p'); er.className='empty';
        er.textContent='読み込みに失敗しました。時間をおいてページを開き直してみてください。'; listEl.appendChild(er); }
      moreBtn.hidden=true;
    }finally{ moreBtn.disabled=false; }
  }
  moreBtn.addEventListener('click',()=>loadPosts(false));
  const searchForm=document.getElementById('search-form'), searchState=document.getElementById('search-state'), searchWord=document.getElementById('search-word');
  searchForm.addEventListener('submit',(e)=>{ e.preventDefault();
    const q=document.getElementById('search-q').value.trim(); searchQuery=q;
    searchState.hidden=!q; searchWord.textContent=q; loadPosts(true); });
  document.getElementById('search-clear')?.addEventListener('click',()=>{
    searchQuery=''; document.getElementById('search-q').value=''; searchState.hidden=true; loadPosts(true); });

  const commentInput=document.getElementById('f-comment'), commentCount=document.getElementById('comment-count');
  commentInput?.addEventListener('input',()=>{ if(commentCount) commentCount.textContent=String(commentInput.value.length); });

  const form=document.getElementById('post-form'), formError=document.getElementById('form-error'),
        formOk=document.getElementById('form-ok'), submitBtn=document.getElementById('post-submit');
  function showError(msg){ formError.textContent=msg; formError.hidden=false; formOk.hidden=true; }
  function friendlyError(err){ const t=`${err?.message??''} ${err?.details??''} ${err?.hint??''}`;
    if(t.includes('duplicate_code_window')) return '同じコードは10分間再投稿できません。時間をおいてお試しください。';
    if(err?.code==='23514'||t.includes('check constraint')) return '入力内容に使えない内容が含まれています。URL・メールアドレス・電話番号は投稿できません。';
    return '送信できませんでした。時間をおいてもう一度お試しください。'; }
  form.addEventListener('submit', async (e)=>{
    e.preventDefault(); formError.hidden=true; formOk.hidden=true;
    const fd=new FormData(form);
    if(((fd.get('website')||'')!=='')) return;
    const result=validatePostInput({ serviceSlug:fixedService, displayName:fd.get('nickname')||'',
      inviteCode:fd.get('code')||'', comment:fd.get('comment')||'', serviceName:fd.get('service_name')||'' }, validSlugs);
    if('error' in result){ showError(result.error); return; }
    const {input}=result;
    const last=Number(localStorage.getItem('keijiban-last-post')||0);
    if(Date.now()-last<LIMITS.minPostIntervalSec*1000){ showError('連続投稿は1分に1件までです。少し時間をおいてお試しください。'); return; }
    submitBtn.disabled=true;
    try{
      const since=new Date(Date.now()-LIMITS.duplicateCodeWindowMin*60*1000).toISOString();
      const dupParams=new URLSearchParams({select:'id',code:`eq.${input.inviteCode}`,created_at:`gte.${since}`,limit:'1'});
      const dupRes=await fetch(apiUrl(`posts?${dupParams.toString()}`),{headers:HEADERS});
      if(dupRes.ok){ const dups=await dupRes.json();
        if(dups.length>0){ showError('同じコードは10分間再投稿できません。時間をおいてお試しください。'); return; } }
      const payload={service:input.serviceSlug,code:input.inviteCode,nickname:input.displayName||'無名',comment:input.comment||null};
      if(input.serviceSlug===OTHER_SLUG&&hasServiceName) payload.service_name=input.serviceName;
      const res=await fetch(apiUrl('posts'),{method:'POST',headers:{...HEADERS,Prefer:'return=representation'},body:JSON.stringify(payload)});
      if(!res.ok){ const eb=await res.json().catch(()=>({})); throw Object.assign(new Error(eb.message||'insert failed'),eb); }
      localStorage.setItem('keijiban-last-post',String(Date.now()));
      formOk.hidden=false; form.reset(); if(commentCount) commentCount.textContent='0';
      searchQuery=''; searchState.hidden=true; await loadPosts(true);
    }catch(err){ showError(friendlyError(err)); }
    finally{ submitBtn.disabled=false; }
  });
  initReport();
  loadPosts(true);
}

// ---- トップの新着ストリップ（読み取り専用） ----
async function initLatest(){
  const el=document.getElementById('latest-list'); if(!el) return;
  try{ window.__NAMES=JSON.parse(document.body.dataset.names||'{}'); }catch{ window.__NAMES={}; }
  const boardHref=el.dataset.boardHref||'board/';
  try{
    const p=new URLSearchParams();
    p.set('select','id,service,code,nickname,comment,created_at,service_name');
    p.set('status','eq.published'); p.set('order','created_at.desc'); p.set('limit','5');
    let res=await fetch(apiUrl(`posts?${p.toString()}`),{headers:HEADERS});
    if(!res.ok){ p.set('select','id,service,code,nickname,comment,created_at'); res=await fetch(apiUrl(`posts?${p.toString()}`),{headers:HEADERS}); }
    if(!res.ok) throw new Error('load failed');
    const posts=await res.json(); el.replaceChildren();
    if(posts.length===0){ const em=document.createElement('p'); em.className='empty'; em.textContent='まだ投稿がありません。'; el.appendChild(em); return; }
    for(const post of posts){
      const row=document.createElement('a'); row.className='latest-row';
      row.href = post.service===OTHER_SLUG ? `${boardHref}other.html` : `${boardHref}${post.service}.html`;
      const badge=document.createElement('span'); badge.className='service-badge';
      badge.textContent = post.service===OTHER_SLUG ? (post.service_name||'その他') : ((window.__NAMES&&window.__NAMES[post.service])||post.service);
      const code=document.createElement('code'); code.textContent=post.code;
      const who=document.createElement('span'); who.className='who';
      who.textContent=`${post.nickname||'無名'} ・ ${dateFmt.format(new Date(post.created_at))}`;
      row.append(badge,code,who); el.appendChild(row);
    }
  }catch{ el.replaceChildren(); const er=document.createElement('p'); er.className='empty';
    er.textContent='読み込みに失敗しました。各板ページから見てね。'; el.appendChild(er); }
}

document.addEventListener('DOMContentLoaded',()=>{ initBoard(); initLatest(); });
