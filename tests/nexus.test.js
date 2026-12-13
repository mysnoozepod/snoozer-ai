const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createHmac } = require('node:crypto');
const { observation, createPublisher, journeyObservations } = require('../services/nexusTransport');
const { createConsumer } = require('../services/nexusDelivery');
const { analyze } = require('../services/nexusSpecialist');

const release = 'a'.repeat(40);
const now = Date.parse('2026-12-12T18:00:00Z');
const input = {type:'visit.created', journeyId:'journey_'+'f'.repeat(20), discriminator:'verified-welcome', at:new Date(now).toISOString(), release};
const queue = 'https://sqs.us-east-1.amazonaws.com/123456789012/ifthen-snoozer-nexus-events';
const request = {schemaVersion:1,requestId:'test',category:'specialist-request',producer:'token',destination:'snoozer',environment:'rehearsal',
  orgId:'ifthen',businessId:'mysnoozepod',locationId:'studio',capability:'journey-process-review',objective:'Review application coverage',
  deliverable:'management-evidence',depth:0,budgetMs:3600,modelBudgetUsd:0,evidence:[{id:'visit-created',title:'Observed arrivals',count:5,denominator:null}]};

test('publication is stable, pseudonymous, and only includes allowed fields',()=>{
  const first=observation({...input,payload:{name:'Sample',profileId:'shopper#123456',email:'fixture@example.com'}});
  assert.deepEqual(first,observation(input));
  assert.equal(first.classification,'simulation');
  assert.equal(first.origin,'application');
  assert.equal(first.observation.timestamp,input.at);
  assert.ok(!JSON.stringify(first).includes(input.journeyId));
  assert.notEqual(first.messageId,observation({...input,journeyId:'journey_'+'1'.repeat(20)}).messageId);
});

test('only rehearsal publication is enabled and a queue failure stays isolated',async()=>{
  const disabled=createPublisher({queue,environment:'ascension-rehearsal',send:()=>assert.fail('must not publish')});
  assert.equal((await disabled.publish(input)).status,'disabled');
  const publisher=createPublisher({queue,environment:'nexus-rehearsal',send:async()=>{throw new Error('timeout');}});
  assert.equal((await publisher.publish(input)).status,'enqueue_failed');
});

test('accepted journey revisions are translated without private feedback or inferred checkout',()=>{
  const before={journeyId:input.journeyId,revision:12,currentSurface:'pod',restTestState:{}};
  const after={...before,revision:13,restTestState:{completedAt:input.at,status:'completed',productHandle:'approved-bed',ratings:{privacy:'fixture'}}};
  const products=new Set(['approved-bed']);
  assert.deepEqual(journeyObservations(before,after,'rest_test_feedback',products),
    [{type:'rest_test.completed'},{type:'product.tested',payload:{productId:'approved-bed'}}]);
  assert.deepEqual(journeyObservations(after,after,'rest_test_feedback',products),[]);
  assert.deepEqual(journeyObservations(before,after,'rest_test_feedback',new Set()),[]);
  assert.deepEqual(journeyObservations(before,{...after,currentSurface:'checkout'},'journey_surface_changed',products),
    [{type:'journey.progressed',payload:{stage:'checkout'}}]);
});

test('worker preserves identity and raw payload across accepted and repeated delivery',async()=>{
  const message=observation(input), body=JSON.stringify(message), key='z'.repeat(48);
  let delivered=0;
  const consumer=createConsumer({getKey:async()=>key,now:()=>now,request:async(url,options)=>{
    assert.match(url,/\/events\/snoozer$/);
    assert.equal(options.body,body);
    assert.equal(options.headers['x-token-signature'],createHmac('sha256',key).update('v1.snoozer-dev.'+now/1000+'.'+body).digest('hex'));
    return Response.json({eventId:message.messageId,state:++delivered===1?'applied':'duplicate'},{status:202});
  }});
  const event={Records:[{body,messageId:'queue-1'}]};
  assert.deepEqual(await consumer(event),{batchItemFailures:[]});
  assert.deepEqual(await consumer(event),{batchItemFailures:[]});
});

test('worker reports retry only for failed or mis-scoped queue entries',async()=>{
  const base=observation(input);
  const consumer=createConsumer({getKey:async()=>'z'.repeat(48),request:async()=>new Response(null,{status:503})});
  const records=[base,{...base,organization:'outside'}].map((record,i)=>({body:JSON.stringify(record),messageId:'q'+i}));
  assert.deepEqual(await consumer({Records:records}),{batchItemFailures:[{itemIdentifier:'q0'},{itemIdentifier:'q1'}]});
});

test('specialist grounds its bounded analysis in allowed aggregate input',()=>{
  const result=analyze(request,release);
  assert.equal(result.release,release);
  assert.equal(result.estimatedCostUsd,0);
  assert.deepEqual(result.findings[0].evidence,['visit-created']);
  assert.equal(analyze({...request,evidence:[]},release).status,'insufficient-evidence');
  for(const invalid of [{depth:1},{modelBudgetUsd:1},{orgId:'outside'},{capability:'arbitrary'},{budgetMs:4001},{environment:'production'},
    {inputs:'unsafe'},{evidence:[{...request.evidence[0],customer:'example'}]}]){
    assert.equal(analyze({...request,...invalid},release).error,'SPECIALIST_REQUEST_INVALID');
  }
});
