const { createHmac } = require('node:crypto');
const { SecretsManagerClient, GetSecretValueCommand } = require('@aws-sdk/client-secrets-manager');
const client = new SecretsManagerClient({region:'us-east-1',maxAttempts:2});
const fixedTarget='https://7hyjur4bi4.execute-api.us-east-1.amazonaws.com/events/snoozer';

function createConsumer({getKey,request=fetch,now=Date.now,log=()=>{}}) {
  return async event=>{
    const failures=[];
    for(const record of event.Records??[]){
      try{
        if(typeof record.body!=='string'||Buffer.byteLength(record.body)>8192)throw new Error('INVALID_ENVELOPE');
        const payload=JSON.parse(record.body);
        if(payload?.category!=='observation'||payload.producer!=='snoozer-dev'||payload.environment!=='rehearsal'||
          payload.classification!=='simulation'||payload.destination!=='token'||payload.organization!=='ifthen'||
          payload.business!=='mysnoozepod'||payload.observation?.location!=='studio'||
          !/^[a-f0-9]{64}$/.test(payload.messageId??''))throw new Error('INVALID_ENVELOPE');
        const key=await getKey();
        if(typeof key!=='string'||key.length<32)throw new Error('PRODUCER_UNCONFIGURED');
        const timestamp=String(Math.floor(now()/1000));
        const signature=createHmac('sha256',key).update('v1.snoozer-dev.'+timestamp+'.').update(record.body).digest('hex');
        const response=await request(fixedTarget,{method:'POST',redirect:'error',headers:{
          'content-type':'application/json','x-token-producer':'snoozer-dev','x-token-timestamp':timestamp,'x-token-signature':signature,
        },body:record.body,signal:AbortSignal.timeout(4500)});
        if(response.status!==202)throw new Error('DELIVERY_'+response.status);
        const result=await response.json();
        if(result.eventId!==payload.messageId||!['applied','duplicate','out_of_order'].includes(result.state))throw new Error('INVALID_ACK');
        log({status:result.state,eventId:payload.messageId,at:new Date(now()).toISOString()});
      }catch(error){
        log({status:'retry',messageId:record.messageId,code:/^[A-Z0-9_]{1,40}$/.test(error.message??'')?error.message:'DELIVERY_UNAVAILABLE'});
        failures.push({itemIdentifier:record.messageId});
      }
    }
    return {batchItemFailures:failures};
  };
}
let cached;
exports.handler=createConsumer({getKey:async()=>{
  if(cached&&cached.expires>Date.now())return cached.key;
  const result=await client.send(new GetSecretValueCommand({SecretId:process.env.PRODUCER_SECRET}),{abortSignal:AbortSignal.timeout(2000)});
  const parsed=JSON.parse(result.SecretString??'{}');
  cached={key:parsed.key,expires:Date.now()+60000};
  return cached.key;
},log:entry=>console.info(JSON.stringify({event:'nexus.delivery',...entry}))});
exports.createConsumer=createConsumer;
