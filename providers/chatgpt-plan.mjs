import {createHash,createPublicKey,randomBytes,randomUUID,verify} from 'node:crypto'
import {mkdir,readFile,rename,unlink,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {homedir} from 'node:os'

const auth='https://auth.openai.com'
const resource='https://api.openai.com/v1'
const directory=process.env.PATCHBRUSH_PLAN_DIR||join(process.env.LOCALAPPDATA||homedir(),'Patchbrush')
const file=join(directory,'chatgpt-plan.json')
const grant='chatgpt.tokens.use.direct'
const random=()=>randomBytes(32).toString('base64url')
let pending, busy=false, catalog, refresh
const statePromise=readFile(file,'utf8').then(JSON.parse,error=>{
 if(error.code==='ENOENT')return {host:'urn:uuid:'+randomUUID(),accounts:[]}
 throw Error('Could not read the local ChatGPT connection.')
})
statePromise.catch(()=>{})
async function save(data){
 await mkdir(directory,{recursive:true,mode:0o700})
 const temporary=join(directory,randomUUID()+'.tmp')
 try{
  await writeFile(temporary,JSON.stringify(data),{flag:'wx',mode:0o600})
  await rename(temporary,file)
 }finally{await unlink(temporary).catch(()=>{})}
}
async function json(url,options){
 const response=await fetch(url,{...options,redirect:'error',signal:AbortSignal.timeout(15000)})
 if(!response.ok)throw Error('OpenAI returned HTTP '+response.status+'.')
 return response.json()
}
const form=parameters=>({method:'POST',body:new URLSearchParams(parameters)})
const exchange=parameters=>json(auth+'/api/accounts/oauth/token',form({...parameters,resource}))
const current=data=>data.accounts.find(account=>account.client===data.active)
const authorized=account=>Boolean(account?.tokens?.scope?.split(/\s+/).includes(grant))

export async function status(){
 const data=await statePromise
 return {connected:authorized(current(data)),accounts:data.accounts.map(({client,email})=>({client,email})),active:data.active}
}

export async function start(origin,client){
 if(busy)throw Error('Wait for the current account operation.')
 busy=true
 try{
  const data=await statePromise
  const account=data.accounts.find(account=>account.client===client)
  if(client&&!account)throw Error('Choose a saved ChatGPT account.')
  await save(data)
  const attempt={state:random(),nonce:random(),verifier:random(),redirect_uri:origin+'/auth/chatgpt/callback',account,expires:Date.now()+600000}
  pending=attempt
  const url=new URL(auth+'/api/accounts/authorize')
  url.search=new URLSearchParams({
   client_id:account?.client||'dynamic_agent_client',ext_agent_host_id:data.host,response_type:'code',
   redirect_uri:attempt.redirect_uri,scope:'openid profile email offline_access resource.invoke '+grant,
   resource,state:attempt.state,nonce:attempt.nonce,code_challenge_method:'S256',
   code_challenge:createHash('sha256').update(attempt.verifier).digest('base64url'),
   ...(account?(account.email?{login_hint:account.email}:{}):{agent_name_hint:'Patchbrush'}),
  })
  return {url:url.href}
 }finally{busy=false}
}

async function identity(token,client,nonce){
 const parts=typeof token==='string'&&token.length<65536?token.split('.'):[]
 if(parts.length!==3)throw Error('OpenAI did not return a valid identity token.')
 const decode=part=>JSON.parse(Buffer.from(part,'base64url').toString('utf8'))
 const header=decode(parts[0]),claims=decode(parts[1])
 if(header.alg!=='RS256'||typeof header.kid!=='string')throw Error('Unsupported OpenAI identity signature.')
 const {keys}=await json(auth+'/.well-known/jwks.json')
 const jwk=keys.find(key=>key.kid===header.kid&&key.kty==='RSA'&&(!key.use||key.use==='sig'))
 const audience=Array.isArray(claims.aud)?claims.aud:[claims.aud]
 if(!jwk||!verify('RSA-SHA256',Buffer.from(parts[0]+'.'+parts[1]),createPublicKey({key:jwk,format:'jwk'}),Buffer.from(parts[2],'base64url'))||
    claims.iss!==auth||!audience.includes(client)||(audience.length>1&&claims.azp!==client)||
    (claims.azp&&claims.azp!==client)||!Number.isFinite(claims.exp)||claims.exp<=Date.now()/1000||
    claims.nonce!==nonce||typeof claims.sub!=='string'||!claims.sub){
  throw Error('Could not verify the ChatGPT account.')
 }
 return claims
}
function credentials(tokens,prior={}){
 const {access_token,refresh_token=prior.refresh_token,scope=prior.scope,expires_in}=tokens
 if(typeof access_token!=='string'||!access_token||typeof refresh_token!=='string'||!refresh_token||
    typeof scope!=='string'||!scope.split(/\s+/).includes(grant)||!Number.isFinite(expires_in)||expires_in<=0){
  throw Error('ChatGPT plan usage was not granted. Sign in and allow plan usage.')
 }
 return {access_token,refresh_token,scope,expires:Date.now()+expires_in*1000}
}

export async function finish(query){
 const attempt=pending
 if(busy||refresh||!attempt||attempt.expires<Date.now()||query.get('state')!==attempt.state)throw Error('Sign-in expired or did not match. Start again in Patchbrush.')
 pending=null
 if(query.has('error'))throw Error('ChatGPT sign-in was canceled.')
 const returned=query.get('client_id'),client=attempt.account?.client||returned,code=query.get('code')
 if(!code||!/^oaiapp_[A-Za-z0-9_-]+$/.test(client||'')||(returned&&client!==returned))throw Error('OpenAI did not return the expected registration.')
 busy=true
 try{
  const result=await exchange({grant_type:'authorization_code',client_id:client,code,code_verifier:attempt.verifier,redirect_uri:attempt.redirect_uri})
  const claims=await identity(result.id_token,client,attempt.nonce)
  const data=await statePromise
  const previous=data.accounts.find(account=>account.client===client)
  if(previous&&previous.subject!==claims.sub)throw Error('The signed-in account did not match the saved registration.')
  const account={client,subject:claims.sub,email:typeof claims.email==='string'?claims.email:'ChatGPT account',tokens:credentials(result)}
  const next={...data,active:client,accounts:[...data.accounts.filter(item=>item.client!==client),account]}
  await save(next)
  Object.assign(data,next)
  catalog=null
 }finally{busy=false}
}

export async function disconnect(){
 if(busy||refresh)throw Error('Wait for the current account operation.')
 busy=true
 pending=null
 try{
  const data=await statePromise,account=current(data)
  if(!account?.tokens)return {}
  let revoked=false
  try{
   const discovery=await json(auth+'/.well-known/openid-configuration')
   const endpoint=new URL(discovery.revocation_endpoint)
   if(endpoint.origin!==auth)throw Error('Unexpected revocation endpoint.')
   const response=await fetch(endpoint,{...form({token:account.tokens.refresh_token,token_type_hint:'refresh_token',client_id:account.client}),redirect:'error',signal:AbortSignal.timeout(8000)})
   revoked=response.ok
  }catch{}
  const next={...data,accounts:data.accounts.map(item=>item===account?{client:item.client,subject:item.subject,email:item.email}:item)}
  await save(next)
  Object.assign(data,next)
  catalog=null
  return {warning:revoked?'':'Signed out locally. Manage any remaining access in ChatGPT Settings.'}
 }finally{busy=false}
}

async function token(){
 const data=await statePromise,account=current(data)
 if(!authorized(account))throw Error('Connect a ChatGPT plan in Settings.')
 if(busy)throw Error('Wait for the current account operation.')
 if(account.tokens.expires>Date.now()+60000)return account.tokens.access_token
 if(!refresh){
  refresh=(async()=>{
   const result=await exchange({grant_type:'refresh_token',client_id:account.client,refresh_token:account.tokens.refresh_token})
   const replacement={...account,tokens:credentials(result,account.tokens)}
   const next={...data,accounts:data.accounts.map(item=>item===account?replacement:item)}
   await save(next)
   Object.assign(data,next)
   return replacement.tokens.access_token
  })().finally(()=>{refresh=null})
 }
 return refresh
}

export async function models(){
 const data=await statePromise
 if(catalog?.client===data.active&&catalog.expires>Date.now())return catalog.models
 const client=data.active
 const result=await json(resource+'/models',{headers:{Authorization:'Bearer '+await token()}})
 const models=(result.models||[]).filter(model=>model.visibility==='list'&&typeof model.slug==='string'&&typeof model.display_name==='string')
  .map(model=>({value:model.slug,label:model.display_name}))
 if(!models.length)throw Error('This ChatGPT account returned no available models.')
 catalog={client,models,expires:Date.now()+300000}
 return models
}

export async function respond(payload){
 const choices=await models()
 const model=payload.model||choices[0].value
 if(!choices.some(choice=>choice.value===model))throw Error('Choose a model available on your connected ChatGPT plan.')
 const response=await fetch(resource+'/responses',{
  method:'POST',headers:{Authorization:'Bearer '+await token(),'Content-Type':'application/json'},
  body:JSON.stringify({...payload,model,store:false,stream:true}),signal:AbortSignal.timeout(120000),redirect:'error',
 })
 if(!response.ok)throw Error('ChatGPT plan request failed (HTTP '+response.status+'). Check ChatGPT usage or reconnect in Settings.')
 const decoder=new TextDecoder()
 let buffer=''
 for await(const chunk of response.body){
  buffer+=decoder.decode(chunk,{stream:true})
  let newline
  while((newline=buffer.indexOf('\n'))>=0){
   const line=buffer.slice(0,newline).trim()
   buffer=buffer.slice(newline+1)
   if(!line.startsWith('data:')||line==='data: [DONE]')continue
   const event=JSON.parse(line.slice(5))
   if(event.type==='response.completed')return event.response
   if(['response.failed','response.incomplete','error'].includes(event.type)){
    const code=event.response?.error?.code||event.code
    if(code==='subscription_sharing_usage_limit_exceeded'||code==='subscription_sharing_usage_unavailable'){
     throw Error('ChatGPT plan usage is unavailable. Check ChatGPT Settings → Usage.')
    }
    throw Error('ChatGPT did not complete the reply.')
   }
  }
  if(buffer.length>8_000_000)throw Error('ChatGPT returned an oversized event.')
 }
 throw Error('ChatGPT ended the reply before completion.')
}
