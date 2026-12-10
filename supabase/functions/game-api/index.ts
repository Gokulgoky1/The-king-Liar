import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };
const scenarios = [
 { title:'The Missing Necklace', description:'A diamond necklace disappeared during a family gathering at the old mansion. Four people were near the display room.', clues:['You noticed the display-room window was open shortly before the necklace disappeared.','You heard footsteps near the east corridor around the time of the incident.','A cup of tea was left untouched beside the display cabinet.','Someone mentioned that the lights flickered just before the necklace went missing.'], questions:['Where were you when the lights flickered?','Who had a reason to enter the display room?','What detail about the corridor or window do you remember?'] },
 { title:'The Stolen Temple Donation', description:'A sealed donation envelope went missing from the temple office after the evening event.', clues:['The office key was briefly left on the reception desk.','You saw a visitor leave through the side gate.','The donation register had a fresh ink mark beside the final entry.','You heard a metal drawer close after the event ended.'], questions:['Who had access to the office key?','When did you last see the envelope?','What did you notice near the side gate?'] },
 { title:'The Vanished Exam Paper', description:'A sealed examination paper disappeared from the staff room before the morning examination.', clues:['The staff-room door was not fully latched.','A blue folder was seen near the photocopier.','The corridor clock was five minutes slow.','Someone asked where the spare staff-room key was kept.'], questions:['When did you last see the sealed paper?','Who entered the staff room before the exam?','What unusual object did you notice?'] }
];
const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
const anonKey = Deno.env.get('SUPABASE_ANON_KEY')!;
const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const admin = createClient(supabaseUrl, serviceKey, { auth: { persistSession:false } });

function code(){ return crypto.randomUUID().replaceAll('-','').slice(0,6).toUpperCase(); }
function shuffle<T>(a:T[]):T[]{ return [...a].sort(()=>Math.random()-0.5); }
function fail(message:string,status=400){ return new Response(JSON.stringify({error:message}),{status,headers:{...cors,'Content-Type':'application/json'}}); }
Deno.serve(async (req)=>{
 if(req.method==='OPTIONS') return new Response('ok',{headers:cors});
 if(req.method!=='POST') return fail('POST required',405);
 try {
  const auth = req.headers.get('Authorization') || '';
  const token = auth.replace(/^Bearer\s+/i,'');
  if(!token) return fail('Sign in first.',401);
  const userClient=createClient(supabaseUrl,anonKey,{global:{headers:{Authorization:`Bearer ${token}`}},auth:{persistSession:false}});
  const {data:{user},error:authError}=await userClient.auth.getUser(token);
  if(authError||!user) return fail('Your session is invalid. Refresh and try again.',401);
  const body=await req.json(); const action=String(body.action||''); const uid=user.id;
  const member=async(roomId:string)=>{
   const {data,error}=await admin.from('players').select('*').eq('room_id',roomId).eq('user_id',uid).maybeSingle();
   if(error||!data) throw new Error('You are not a member of this room.'); return data;
  };
  if(action==='create'){
   const name=String(body.name||'').trim().slice(0,18); if(!name) return fail('Enter your name.');
   let room:any,err:any; for(let i=0;i<5;i++){ const {data,error}=await admin.from('rooms').insert({code:code(),host_id:uid}).select().single(); room=data;err=error;if(!error)break; }
   if(err||!room) return fail('Could not create room. Try again.',500);
   const {error:pe}=await admin.from('players').insert({room_id:room.id,user_id:uid,display_name:name,seat:1}); if(pe){await admin.from('rooms').delete().eq('id',room.id);return fail(pe.message,500);}
   return Response.json({roomId:room.id,code:room.code},{headers:cors});
  }
  if(action==='join'){
   const roomCode=String(body.code||'').toUpperCase().replace(/[^A-Z0-9]/g,''); const name=String(body.name||'').trim().slice(0,18);
   if(!name||roomCode.length!==6) return fail('Enter your name and a valid six-character room code.');
   const {data:room}=await admin.from('rooms').select('*').eq('code',roomCode).maybeSingle(); if(!room||room.status!=='lobby') return fail('Room not found or the game has already started.');
   const {data:existing}=await admin.from('players').select('*').eq('room_id',room.id).eq('user_id',uid).maybeSingle(); if(existing) return Response.json({roomId:room.id,code:room.code},{headers:cors});
   const {data:players}=await admin.from('players').select('seat').eq('room_id',room.id); if((players||[]).length>=4) return fail('This room is full.');
   const used=(players||[]).map((p:any)=>p.seat); const seat=[1,2,3,4].find(n=>!used.includes(n))!;
   const {error}=await admin.from('players').insert({room_id:room.id,user_id:uid,display_name:name,seat}); if(error)return fail(error.message,500);
   return Response.json({roomId:room.id,code:room.code},{headers:cors});
  }
  const roomId=String(body.roomId||''); if(!roomId) return fail('Missing room.');
  const me=await member(roomId);
  if(action==='start'){
   const {data:room}=await admin.from('rooms').select('*').eq('id',roomId).single();
   if(room.host_id!==uid) return fail('Only the host can start a round.');
   const {data:players}=await admin.from('players').select('*').eq('room_id',roomId).order('seat');
   if(!players||players.length!==4) return fail('Exactly four players are required.');
   if(room.status!=='lobby'&&room.status!=='complete') return fail('A round is already in progress.');
   const round=room.round_number+1; const scenario=scenarios[(round-1)%scenarios.length]; const roles=shuffle(['Raja','Mantri','Police','Kallan']);
   await admin.from('private_roles').delete().eq('room_id',roomId).eq('round_number',round);
   const privateRows=players.map((p:any,i:number)=>({room_id:roomId,round_number:round,player_id:p.id,user_id:p.user_id,role:roles[i],clue:scenario.clues[i]}));
   const {error:re}=await admin.from('private_roles').insert(privateRows); if(re)return fail(re.message,500);
   const {error:ue}=await admin.from('rooms').update({status:'discussion',round_number:round,scenario:{title:scenario.title,description:scenario.description,questions:scenario.questions},started_at:new Date().toISOString(),accused_player_id:null,caught:null}).eq('id',roomId);
   if(ue)return fail(ue.message,500);
   return Response.json({ok:true},{headers:cors});
  }
  if(action==='accuse'){
   const {data:room}=await admin.from('rooms').select('*').eq('id',roomId).single();
   if(room.status!=='discussion'&&room.status!=='accusation') return fail('The round is not accepting an accusation.');
   const {data:myRole}=await admin.from('private_roles').select('role').eq('room_id',roomId).eq('round_number',room.round_number).eq('user_id',uid).single();
   if(myRole.role!=='Police') return fail('Only the Police can accuse.');
   const elapsed=(Date.now()-new Date(room.started_at).getTime())/1000; if(elapsed<room.discussion_seconds) return fail('The four-minute discussion period has not ended.');
   const target=String(body.playerId||''); const {data:targetPlayer}=await admin.from('players').select('id').eq('room_id',roomId).eq('id',target).maybeSingle(); if(!targetPlayer||target===me.id)return fail('Select another player.');
   const {data:roles}=await admin.from('private_roles').select('player_id,role').eq('room_id',roomId).eq('round_number',room.round_number);
   const thief=roles?.find((r:any)=>r.role==='Kallan'); const caught=thief?.player_id===target;
   const points=roles!.map((r:any)=>({player_id:r.player_id,role:r.role,points_awarded:r.role==='Raja'?1000:r.role==='Mantri'?800:r.role==='Police'?(caught?500:0):(caught?0:500),accused_player_id:target,caught}));
   const {data:allPlayers}=await admin.from('players').select('*').eq('room_id',roomId);
   for(const p of allPlayers||[]){const award=points.find((x:any)=>x.player_id===p.id)?.points_awarded||0;await admin.from('players').update({total_points:p.total_points+award}).eq('id',p.id);}
   await admin.from('round_results').insert(points.map((p:any)=>({...p,room_id:roomId,round_number:room.round_number})));
   await admin.from('rooms').update({status:'complete',accused_player_id:target,caught}).eq('id',roomId);
   return Response.json({ok:true,caught},{headers:cors});
  }
  if(action==='leave'){
   const {data:room}=await admin.from('rooms').select('*').eq('id',roomId).single();
   if(room.status==='lobby'){await admin.from('players').delete().eq('room_id',roomId).eq('user_id',uid);const {data:remaining}=await admin.from('players').select('*').eq('room_id',roomId).order('seat');if(!remaining?.length)await admin.from('rooms').delete().eq('id',roomId);else if(room.host_id===uid)await admin.from('rooms').update({host_id:remaining[0].user_id}).eq('id',roomId);}
   else await admin.from('players').update({connected:false}).eq('room_id',roomId).eq('user_id',uid);
   return Response.json({ok:true},{headers:cors});
  }
  return fail('Unknown action.');
 } catch(e){ return fail(e instanceof Error?e.message:'Unexpected server error',500); }
});
