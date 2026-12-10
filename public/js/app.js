import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';

// Public browser configuration only. Never place a Supabase secret/service-role key here.
const SUPABASE_URL = 'https://iahiwwoptpjnhjnqtzgk.supabase.co';
const SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_jNHxaRjBBCqEy8BA0HFZbQ_vK40QcGy';
const configured = !SUPABASE_URL.includes('YOUR_') && !SUPABASE_PUBLISHABLE_KEY.includes('YOUR_');
const STORAGE_KEY = 'raja-kallan-active-room-v1';
const HEARTBEAT_MS = 15000;
const POLL_MS = 15000;
const $ = (id) => document.getElementById(id);
const screens = ['home','lobby','role','discussion','result'];
let supabase, user, roomId, roomCode, me, room, players=[], mySecret, policePrompts=[];
let channel, refreshBusy=false, timerInterval, heartbeatInterval, pollInterval, lastRefresh=0;
let authReady=false, realtimeReady=false, reconnectTimer=null;

function toast(message){
  const el=$('toast'); el.textContent=message; el.classList.add('show');
  setTimeout(()=>el.classList.remove('show'),2800);
}
function show(name){ screens.forEach(s=>$(`${s}-screen`).classList.toggle('active',s===name)); }
function setConnection(text){
  const label=$('connection-label');
  label.textContent=text;
  label.dataset.state=text.toLowerCase().replace(/\s+/g,'-');
  if(label.parentElement) label.parentElement.dataset.state=label.dataset.state;
}
function escapeHtml(value){ return String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
function saveRoom(){ if(roomId&&roomCode) localStorage.setItem(STORAGE_KEY,JSON.stringify({roomId,roomCode,name:me?.display_name||''})); }
function clearSavedRoom(){ localStorage.removeItem(STORAGE_KEY); }
async function ensureAuth(){
  const {data:{session},error}=await supabase.auth.getSession();
  if(error) throw error;
  if(session?.user){ user=session.user; return; }
  const {data,error:signInError}=await supabase.auth.signInAnonymously();
  if(signInError) throw signInError;
  user=data.user;
}
async function api(action,extra={}){
  const {data:{session},error:sessionError}=await supabase.auth.getSession();
  if(sessionError||!session?.access_token) throw new Error('Your login session has expired. Please reload the page.');
  const {data,error}=await supabase.functions.invoke('game-api',{
    body:{action,roomId,...extra},
    headers:{Authorization:`Bearer ${session.access_token}`}
  });
  if(error) throw new Error(data?.error||error.message);
  if(data?.error) throw new Error(data.error);
  return data;
}
async function init(){
  if(!configured){ setConnection('Setup required'); toast('Supabase configuration is missing.'); return; }
  try{
    supabase=createClient(SUPABASE_URL,SUPABASE_PUBLISHABLE_KEY,{
      auth:{persistSession:true,autoRefreshToken:true,detectSessionInUrl:true,storage:window.localStorage}
    });
    await ensureAuth();
    authReady=true;
    supabase.auth.onAuthStateChange((_event,session)=>{
      if(session?.user){ user=session.user; authReady=true; }
      else { user=null; authReady=false; realtimeReady=false; setConnection('Disconnected'); }
    });
    setConnection('Signed in');
    window.addEventListener('offline',()=>{realtimeReady=false;setConnection('Disconnected');});
    window.addEventListener('online',()=>{
      if(!authReady){setConnection('Reconnecting');return;}
      if(roomId) subscribe(); else setConnection('Signed in');
    });
    $('create-form').addEventListener('submit',createRoom);
    $('join-form').addEventListener('submit',joinRoom);
    $('start-game').addEventListener('click',startRound);
    $('leave-lobby').addEventListener('click',leaveRoom);
    $('copy-code').addEventListener('click',()=>navigator.clipboard.writeText(roomCode).then(()=>toast('Room code copied.')));
    $('reveal-role').addEventListener('click',revealRole);
    $('hide-role').addEventListener('click',hideRole);
    $('continue-to-game').addEventListener('click',()=>show('discussion'));
    $('ready-button').addEventListener('click',toggleReady);
    $('next-ready-button').addEventListener('click',toggleReady);
    $('next-round').addEventListener('click',startRound);
    $('back-home').addEventListener('click',()=>{cleanup();clearSavedRoom();show('home');});
    // Do not call leave on unload: closing a tab must permit heartbeat-based reconnection.
    document.addEventListener('visibilitychange',()=>{ if(!document.hidden&&roomId){sendHeartbeat().catch(()=>{});loadRoom();} });
    window.addEventListener('online',()=>{if(roomId){sendHeartbeat().catch(()=>{});loadRoom();}});
    await restoreRoom();
  }catch(e){ authReady=false; realtimeReady=false; setConnection('Disconnected'); console.error('Supabase initialisation/authentication failed:',e); toast(`Supabase connection failed: ${e.message||'Check your network and configuration.'}`); }
}
async function createRoom(e){
  e.preventDefault();
  try{
    const name=$('host-name').value.trim();
    const result=await api('create',{name});
    await enterRoom(result.roomId,result.code,name);
  }catch(e){toast(e.message);}
}
async function joinRoom(e){
  e.preventDefault();
  try{
    const name=$('join-name').value.trim(), code=$('room-code').value.trim().toUpperCase();
    const result=await api('join',{name,code});
    await enterRoom(result.roomId,result.code||code,name);
  }catch(e){toast(e.message);}
}
async function restoreRoom(){
  let saved;
  try{saved=JSON.parse(localStorage.getItem(STORAGE_KEY)||'null');}catch{}
  if(!saved?.roomId||!saved?.roomCode){show('home');return;}
  roomId=saved.roomId; roomCode=saved.roomCode;
  try{
    // The join action is expected to reconnect an existing authenticated member.
    const result=await api('join',{name:saved.name||'Player',code:roomCode});
    roomId=result.roomId||roomId; roomCode=result.code||roomCode;
    await enterRoom(roomId,roomCode,saved.name||'Player',false);
    toast('Your previous room has been restored.');
  }catch(e){
    console.warn('Room restore failed:',e);
    cleanup(); clearSavedRoom(); show('home');
    toast('Could not restore your previous room. You can rejoin using its room code.');
  }
}
async function enterRoom(id,code,name,save=true){
  roomId=id; roomCode=code;
  if(save) localStorage.setItem(STORAGE_KEY,JSON.stringify({roomId,roomCode,name}));
  await loadRoom();
  subscribe();
  startBackgroundTasks();
  if(room?.status==='lobby') show('lobby');
  else if(room?.status==='complete') show('result');
  else show(mySecret?'discussion':'role');
}
async function loadRoom(){
  if(refreshBusy||!roomId||!supabase)return;
  refreshBusy=true;
  const previousStatus=room?.status;
  try{
    const [{data:r,error:re},{data:p,error:pe}]=await Promise.all([
      supabase.from('rooms').select('*').eq('id',roomId).single(),
      supabase.from('players').select('*').eq('room_id',roomId).order('seat')
    ]);
    if(re)throw re;if(pe)throw pe;
    room=r; players=p||[];
    me=players.find(p=>p.user_id===user.id);
    if(!me){toast('Your player membership was not found. Rejoin the room.');cleanup();clearSavedRoom();show('home');return;}
    saveRoom();
    mySecret=null; policePrompts=[];
    if(room.status!=='lobby'){
      const {data:s,error:se}=await supabase.from('private_roles').select('*')
        .eq('room_id',roomId).eq('round_number',room.round_number).eq('user_id',user.id).maybeSingle();
      if(se) console.warn('Private role query:',se.message);
      mySecret=s||null;
      if(mySecret?.role==='Police'){
        const {data:promptRow,error:promptError}=await supabase.from('private_room_prompts')
          .select('prompts').eq('room_id',roomId).eq('round_number',room.round_number).maybeSingle();
        if(promptError) console.warn('Police prompts query:',promptError.message);
        policePrompts=Array.isArray(promptRow?.prompts)?promptRow.prompts:[];
      }
    }
    render();
    if(previousStatus==='lobby'&&room.status!=='lobby'&&room.status!=='complete') show('role');
    if(room.status==='complete') await renderResults();
    lastRefresh=Date.now();
  }catch(e){console.error(e);toast(e.message||'Could not refresh room.');}
  finally{refreshBusy=false;}
}
function subscribe(){
  if(!supabase||!roomId||!authReady)return;
  realtimeReady=false;
  setConnection(navigator.onLine?'Connecting':'Disconnected');
  if(channel)supabase.removeChannel(channel);
  channel=supabase.channel(`room-${roomId}`)
    .on('postgres_changes',{event:'*',schema:'public',table:'rooms',filter:`id=eq.${roomId}`},()=>loadRoom())
    .on('postgres_changes',{event:'*',schema:'public',table:'players',filter:`room_id=eq.${roomId}`},()=>loadRoom())
    .on('postgres_changes',{event:'*',schema:'public',table:'round_results',filter:`room_id=eq.${roomId}`},()=>loadRoom())
    .on('postgres_changes',{event:'*',schema:'public',table:'private_room_prompts',filter:`room_id=eq.${roomId}`},()=>loadRoom())
    .subscribe(status=>{
      console.info('Supabase Realtime status:',status);
      if(status==='SUBSCRIBED'){
        realtimeReady=true; setConnection('Connected'); loadRoom();
        if(reconnectTimer){clearTimeout(reconnectTimer);reconnectTimer=null;}
      }else if(status==='CHANNEL_ERROR'||status==='TIMED_OUT'||status==='CLOSED'){
        realtimeReady=false; setConnection(navigator.onLine?'Reconnecting':'Disconnected');
        if(reconnectTimer)clearTimeout(reconnectTimer);
        reconnectTimer=setTimeout(()=>{if(roomId&&navigator.onLine)subscribe();},5000);
      }else if(status==='JOINING'){setConnection('Connecting');}
    });
}
function startBackgroundTasks(){
  clearInterval(heartbeatInterval);clearInterval(pollInterval);
  heartbeatInterval=setInterval(()=>sendHeartbeat().catch(e=>console.warn('Heartbeat failed',e)),HEARTBEAT_MS);
  pollInterval=setInterval(()=>{if(roomId&&Date.now()-lastRefresh>12000)loadRoom();},POLL_MS);
  sendHeartbeat().catch(()=>{});
}
async function sendHeartbeat(){if(roomId)await api('heartbeat');}
function isConnected(p){
  if(p.connected===false)return false;
  if(!p.last_seen_at)return true; // Compatibility with rows created before heartbeat tracking.
  return Date.now()-new Date(p.last_seen_at).getTime()<45000;
}
function render(){
  if(!room)return;
  $('display-room-code').textContent=roomCode;
  $('player-count').textContent=`${players.length} / 4`;
  const readyCount=players.filter(p=>p.ready===true&&isConnected(p)).length;
  $('ready-count').textContent=`${readyCount}/4 PLAYERS READY`;
  $('player-slots').innerHTML=Array.from({length:4},(_,i)=>{
    const p=players.find(x=>x.seat===i+1);
    const connected=p?isConnected(p):false;
    const state=!p?'OPEN SEAT':!connected?'DISCONNECTED':p.ready?'READY':'NOT READY';
    return `<div class="player-slot ${p?'filled':''}">
      <span>${p?escapeHtml(p.display_name):'Waiting for player…'}</span>
      <small>${p?.user_id===room.host_id?'HOST · ':''}${state}</small>
    </div>`;
  }).join('');
  const allReady=players.length===4&&players.every(p=>p.ready===true&&isConnected(p));
  const isHost=room.host_id===user.id;
  $('host-note').textContent=isHost
    ?(allReady?'All four players are ready. You can start the round.':`Waiting for all four players to be Ready (${readyCount}/4).`)
    :`Waiting for the host. ${readyCount}/4 players are Ready.`;
  $('start-game').disabled=!isHost||!allReady;
  $('start-game').classList.toggle('hidden',!isHost);
  const canReady=room.status==='lobby'||room.status==='complete';
  $('ready-button').textContent=me?.ready?'Not Ready':(room.status==='complete'?'Ready for next round':'Ready');
  $('ready-button').classList.toggle('btn-secondary',!!me?.ready);
  $('ready-button').classList.toggle('btn-primary',!me?.ready);
  $('ready-button').disabled=!canReady||!me||!isConnected(me);
  $('ready-button').classList.toggle('hidden',!canReady);
  $('ready-note').textContent=`${readyCount} of 4 players are ready. All four must be connected and ready.`;
  if(room.status==='lobby'){show('lobby');return;}
  if(room.status==='complete'){show('result');return;}
  if(!mySecret){show('role');return;}
  renderDiscussion();
}
async function toggleReady(){
  try{await api('ready',{ready:!me?.ready});await loadRoom();}
  catch(e){toast(e.message||'Could not update Ready status.');}
}
function revealRole(){
  if(!mySecret){toast('Your private role is still loading.');return;}
  $('role-content').innerHTML=`<div class="role-reveal-name">${escapeHtml(mySecret.role.toUpperCase())}</div><p>${escapeHtml(mySecret.clue)}</p>`;
  $('role-content').classList.remove('hidden');$('reveal-role').classList.add('hidden');
  $('hide-role').classList.remove('hidden');$('continue-to-game').classList.remove('hidden');
}
function hideRole(){
  $('role-content').classList.add('hidden');$('reveal-role').classList.remove('hidden');
  $('hide-role').classList.add('hidden');$('continue-to-game').classList.add('hidden');
}
function renderDiscussion(){
  const sc=room.scenario||{};
  $('round-number').textContent=room.round_number;
  $('scenario-title').textContent=sc.title||'Case file';
  $('scenario-description').textContent=sc.description||'';
  $('my-clue').textContent=mySecret?.clue||'Private clue unavailable.';
  const isPolice=mySecret?.role==='Police';
  const toolkit=$('questions-panel');
  toolkit.classList.toggle('hidden',!isPolice);
  if(isPolice){
    $('question-list').innerHTML=policePrompts.map((q,i)=>`<div class="question-item"><b>0${i+1}</b><span>${escapeHtml(q)}</span></div>`).join('');
    $('question-count').textContent=`${policePrompts.length} prompts`;
  }else $('question-list').innerHTML='';
  $('discussion-players').innerHTML=players.map(p=>`<div class="discussion-player"><span>${escapeHtml(p.display_name)}</span><small>${p.user_id===user.id?'YOU':''}${!isConnected(p)?' · DISCONNECTED':''}</small></div>`).join('');
  $('accusation-panel').classList.toggle('hidden',!isPolice);
  $('accusation-help').textContent='Only you, as Police, can submit the final accusation after the timer ends.';
  $('accusation-controls').innerHTML=isPolice
    ?`<select id="accuse-select" aria-label="Choose suspected player">${players.filter(p=>p.id!==me.id).map(p=>`<option value="${p.id}">${escapeHtml(p.display_name)}</option>`).join('')}</select><button id="accuse-button" class="btn btn-primary" disabled>Accuse this player</button>`
    :'';
  if(isPolice)$('accuse-button').addEventListener('click',submitAccusation);
  startTimer();
}
function startTimer(){
  clearInterval(timerInterval);
  const tick=()=>{
    const elapsed=Math.floor((Date.now()-new Date(room.started_at).getTime())/1000);
    const left=Math.max(0,(room.discussion_seconds||240)-elapsed);
    $('timer').textContent=`${String(Math.floor(left/60)).padStart(2,'0')}:${String(left%60).padStart(2,'0')}`;
    $('timer-status').textContent=left?'Discuss. Question. Defend.':'Discussion time is over. Police may accuse.';
    const btn=$('accuse-button');if(btn)btn.disabled=left>0;
  };
  tick();timerInterval=setInterval(tick,1000);
}
async function submitAccusation(){
  try{await api('accuse',{playerId:$('accuse-select').value});toast('Accusation submitted.');await loadRoom();}
  catch(e){toast(e.message);}
}
async function startRound(){
  try{await api('start');mySecret=null;policePrompts=[];await loadRoom();if(room.status!=='lobby'){show('role');hideRole();}}
  catch(e){toast(e.message);}
}
async function renderResults(){
  clearInterval(timerInterval);
  const [{data:roles,error:roleError},{data:results,error:resultError}]=await Promise.all([
    supabase.from('private_roles').select('player_id,role').eq('room_id',roomId).eq('round_number',room.round_number),
    supabase.from('round_results').select('*').eq('room_id',roomId).eq('round_number',room.round_number)
  ]);
  if(roleError)console.warn(roleError);if(resultError)console.warn(resultError);
  const thief=roles?.find(r=>r.role==='Kallan');
  const accused=players.find(p=>p.id===room.accused_player_id);
  $('result-banner').innerHTML=`<h2>${room.caught?'The Kallan was caught.':'The Kallan escaped.'}</h2><p>${room.caught?`${escapeHtml(accused?.display_name||'The accused player')} was the Kallan.`:`${escapeHtml(players.find(p=>p.id===thief?.player_id)?.display_name||'The Kallan')} was not identified.`}</p>`;
  $('role-results').innerHTML=(roles||[]).map(r=>{
    const p=players.find(x=>x.id===r.player_id),score=results?.find(x=>x.player_id===r.player_id)?.points_awarded||0;
    return `<div class="result-row"><span>${escapeHtml(p?.display_name||'Player')}</span><b>${escapeHtml(r.role)}</b><strong>+${score}</strong></div>`;
  }).join('');
  $('leaderboard').innerHTML=[...players].sort((a,b)=>b.total_points-a.total_points).map((p,i)=>`<div class="result-row"><span>${i+1}. ${escapeHtml(p.display_name)}</span><strong>${p.total_points} pts</strong></div>`).join('');
  $('next-round').classList.toggle('hidden',room.host_id!==user.id);
  const readyCount=players.filter(p=>p.ready===true&&isConnected(p)).length;
  const allReady=players.length===4&&players.every(p=>p.ready===true&&isConnected(p));
  $('next-round').disabled=room.host_id!==user.id||!allReady;
  $('next-round-note').textContent=`${readyCount}/4 players ready for the next round.`;
  $('next-ready-button').textContent=me?.ready?'Not Ready':'Ready for next round';
  $('next-ready-button').disabled=!me||!isConnected(me);
  $('next-ready-button').classList.toggle('btn-primary',!me?.ready);
  $('next-ready-button').classList.toggle('btn-secondary',!!me?.ready);
}
async function leaveRoom(){
  try{await api('leave');}catch(e){toast(e.message);}
  cleanup();clearSavedRoom();show('home');
}
function cleanup(){
  if(channel)supabase.removeChannel(channel);channel=null;
  realtimeReady=false; if(reconnectTimer)clearTimeout(reconnectTimer);reconnectTimer=null;
  if(authReady)setConnection('Signed in');
  clearInterval(timerInterval);clearInterval(heartbeatInterval);clearInterval(pollInterval);
  roomId=null;roomCode=null;room=null;players=[];mySecret=null;policePrompts=[];
}
init();
