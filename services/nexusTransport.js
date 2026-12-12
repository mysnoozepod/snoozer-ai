const { createHash } = require('node:crypto');
const { SQSClient, SendMessageCommand } = require('@aws-sdk/client-sqs');

const widths = { 'visit.created': [], 'visit.ended': [], 'assessment.completed': [], 'rest_test.completed': [],
  'product.tested': ['productId'], 'recommendation.shown': ['productId'], 'quote.prepared': [], 'checkout.prepared': [], 'assistance.requested': [],
  'journey.progressed': ['stage'], 'model.outcome': ['model','outcome','latencyMs','retrievalMs','inputTokens','cachedTokens','outputTokens','academy','academyMode'],
  'voice.outcome': ['outcome','latencyMs'], 'device.health': ['state'], 'service.health': ['state','release'] };
const hash = value => createHash('sha256').update(value).digest('hex');
const journeyKey = /^journey_[a-f0-9]{20}$/;
function observation({ type, journeyId, discriminator, at, release, payload = {} }) {
  if (!Object.hasOwn(widths,type) || !journeyKey.test(journeyId ?? '') ||
      typeof discriminator !== 'string' || discriminator.length > 90 || !/^[a-f0-9]{40}$/.test(release ?? '') ||
      !Number.isFinite(Date.parse(at))) return null;
  const safePayload = {};
  for (const name of widths[type]) {
    const value = payload[name];
    if (typeof value==='string' && /^[a-z0-9_-]{1,80}$/i.test(value)) safePayload[name]=value;
    else if (typeof value==='number'&&Number.isInteger(value)&&value>=0&&value<=2_000_000) safePayload[name]=value;
  }
  const subjectId = hash('nexus-rehearsal:journey:' + journeyId);
  const eventId = hash(subjectId + ':' + type + ':' + discriminator);
  return { messageId:eventId,category:'observation',producer:'snoozer-dev',destination:'token',organization:'ifthen',
    business:'mysnoozepod',environment:'rehearsal',schemaVersion:1,classification:'simulation',origin:'application',release,
    observation:{eventId,subjectId,correlationId:subjectId,location:'studio',timestamp:new Date(Date.parse(at)).toISOString(),schemaVersion:1,type,payload:safePayload} };
}
function createPublisher({queue,environment,send,report=()=>{}}) {
  const enabled=environment==='nexus-rehearsal' && /^https:\/\/sqs\.us-east-1\.amazonaws\.com\/[0-9]{12}\/ifthen-snoozer-nexus-events$/.test(queue??'');
  const client=enabled&&!send?new SQSClient({region:'us-east-1',maxAttempts:1}):null;
  async function publish(input) {
    if (!enabled) return {status:'disabled'};
    const envelope=observation(input);
    if(!envelope)return {status:'invalid-observation'};
    const started=Date.now();
    try{
      const signal=AbortSignal.timeout(140);
      const delivery=send??((body,abortSignal)=>client.send(new SendMessageCommand({QueueUrl:queue,MessageBody:body}),{abortSignal}));
      await delivery(JSON.stringify(envelope),signal);
      report({status:'queued',eventId:envelope.messageId,durationMs:Date.now()-started,type:input.type});
      return {status:'queued',eventId:envelope.messageId};
    }catch{
      report({status:'enqueue_failed',eventId:envelope.messageId,durationMs:Date.now()-started,type:input.type});
      return {status:'enqueue_failed'};
    }
  }
  return {publish};
}
module.exports={observation,createPublisher};
