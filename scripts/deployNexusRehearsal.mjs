import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash,randomBytes } from 'node:crypto';
import { mkdirSync,mkdtempSync,readFileSync,writeFileSync,unlinkSync,rmdirSync } from 'node:fs';
import { GetSecretValueCommand, PutSecretValueCommand, SecretsManagerClient } from '@aws-sdk/client-secrets-manager';
import { join,resolve } from 'node:path';
import { tmpdir } from 'node:os';

const region='us-east-1', account='851725413787';
const prefix='ifthen-snoozer-nexus';
const rehearsal='snoozer-nexus-rehearsal';
const specialist='snoozer-nexus-specialist';
const worker='snoozer-nexus-delivery';
const stable='snoozer-staging-rehearsal';
const bucket=prefix+'-'+account+'-'+region;
const hmacSecret='ifthen/snoozer/nexus-rehearsal/producer';
const receiverSecret='ifthen/token/dev/connectors/snoozer-producer';
const endpointHost='https://nexus-rehearsal.d1yszajjlde5t5.amplifyapp.com';
const routes=[
  'GET /health','GET /assessment-questions','GET /content/assessment','GET /content/assessment/meta',
  'POST /welcome/arrival/start','POST /visit/handoff','POST /visit/redeem','POST /visit/renew','POST /visit/end',
  'POST /journey/resolve','POST /journey/event','POST /assessment','POST /recommendations/resolve',
  'POST /ask-snoozer','POST /hud/ask','POST /hud/tts','POST /hud/script','POST /shopify/showroom/catalog','POST /shopify/getProduct',
];
const dir=resolve('.nexus-artifacts');
const scratch=mkdtempSync(join(tmpdir(),'ifthen-nexus-'));
const filesWritten=[];
const ref=key=>({Ref:key});
const attr=(resource,attribute)=>({'Fn::GetAtt':[resource,attribute]});
const arn=(service,resource)=>'arn:aws:'+service+':'+region+':'+account+':'+resource;
const roleTrust={Version:'2012-10-17',Statement:[{Effect:'Allow',Principal:{Service:'lambda.amazonaws.com'},Action:'sts:AssumeRole'}]};
const selector='{runtime:Runtime,handler:Handler,architecture:Architectures[0],role:Role,vars:Environment.Variables,memory:MemorySize,timeout:Timeout,revision:RevisionId,code:CodeSha256}';
function run(cmd,args,env=process.env){
  const out=spawnSync(cmd,args,{encoding:'utf8',env,maxBuffer:12*1024*1024});
  if(out.error||out.status!==0)throw new Error(out.error?.message??(out.stderr||out.stdout).trim());
  return out.stdout.trim();
}
function aws(...args){return JSON.parse(run('aws',[...args,'--region',region,'--output','json','--no-cli-pager'])||'null');}
function deploy(name,resources,outputs={}){
  const path=resolve(dir,name+'.json');
  writeFileSync(path,JSON.stringify({AWSTemplateFormatVersion:'2010-09-09',Resources:resources,Outputs:outputs},null,2));
  console.log(run('aws',['cloudformation','deploy','--stack-name',name,'--template-file',path,'--capabilities','CAPABILITY_NAMED_IAM',
    '--no-fail-on-empty-changeset','--region',region,'--no-cli-pager']));
  const result=aws('cloudformation','describe-stacks','--stack-name',name);
  return Object.fromEntries((result.Stacks[0].Outputs??[]).map(item=>[item.OutputKey,item.OutputValue]));
}
function lookup(service,args){
  try{return aws(service,...args);}
  catch(error){if(String(error.message).includes('ResourceNotFoundException'))return null;throw error;}
}
const logs=(name)=>({
  Effect:'Allow',Action:['logs:CreateLogStream','logs:PutLogEvents'],Resource:arn('logs','log-group:/aws/lambda/'+name+':*'),
});
function functionRole(id,name,permissions=[]){
  return {Type:'AWS::IAM::Role',Properties:{AssumeRolePolicyDocument:roleTrust,
    Policies:[{PolicyName:id,PolicyDocument:{Version:'2012-10-17',Statement:[logs(name),...permissions]}}]}};
}
function logGroup(name){return {Type:'AWS::Logs::LogGroup',Properties:{LogGroupName:'/aws/lambda/'+name,RetentionInDays:14}};}
const invokeVersion=(name,alias)=>aws('lambda','get-alias','--function-name',name,'--name',alias,'--query','FunctionVersion');
const sha=run('git',['rev-parse','HEAD']);
assert.match(sha,/^[a-f0-9]{40}$/);
assert.equal(run('git',['status','--porcelain']),'');
assert.equal(aws('sts','get-caller-identity','--query','Account'),account);
const shared=invokeVersion(stable,'ascension-development');
const candidate=invokeVersion(stable,'ascension-candidate');
assert.equal(shared,'15');
const baseline=aws('lambda','get-function-configuration','--function-name',stable,'--qualifier',shared,'--query',selector);
assert.equal(baseline.runtime,'nodejs24.x');
assert.equal(baseline.vars.SHOWROOM_CREDENTIAL_ENV,'ascension-rehearsal');
assert.equal(baseline.vars.SHOPIFY_ADMIN_OPERATIONS,'disabled');
assert.equal(baseline.vars.SHOWROOM_VISIT_CREDENTIALS,'required');
assert.equal(baseline.vars.SHOWROOM_DEVICE_CREDENTIALS,'required');
assert.ok(!baseline.vars.SHOPIFY_ADMIN_TOKEN&&!baseline.vars.SHOPIFY_ADMIN_SECRET_ID);

mkdirSync(dir,{recursive:true});
const zip=resolve(dir,sha.slice(0,16)+'.zip');
try {
  console.log(run(process.execPath,['scripts/packageLambda.mjs'],{...process.env,SNOOZER_RELEASE_ARCHIVE:zip,SNOOZER_RELEASE_COMMIT:sha}));
  const checksum=createHash('sha256').update(readFileSync(zip)).digest('base64');
  const key='releases/'+sha+'/'+Buffer.from(checksum,'base64').toString('hex')+'.zip';
  deploy('Snoozer-nexus-artifacts',{
    Bucket:{Type:'AWS::S3::Bucket',DeletionPolicy:'Retain',UpdateReplacePolicy:'Retain',Properties:{
      BucketName:bucket,VersioningConfiguration:{Status:'Enabled'},
      BucketEncryption:{ServerSideEncryptionConfiguration:[{ServerSideEncryptionByDefault:{SSEAlgorithm:'AES256'}}]},
      PublicAccessBlockConfiguration:{BlockPublicAcls:true,IgnorePublicAcls:true,BlockPublicPolicy:true,RestrictPublicBuckets:true},
    }},
  });
  aws('s3api','put-object','--bucket',bucket,'--key',key,'--body',zip,'--checksum-algorithm','SHA256');
  const fn=(name,handler,role,log,timeout,environment)=>({Type:'AWS::Lambda::Function',DependsOn:log,Properties:{
    FunctionName:name,Runtime:'nodejs24.x',Handler:handler,Architectures:['arm64'],Timeout:timeout,MemorySize:256,
    Role:attr(role,'Arn'),Code:{S3Bucket:bucket,S3Key:key},Environment:{Variables:environment},
  }});
  const specVersion='SpecialistVersion'+sha.slice(0,12);
  const pipeline=deploy('Snoozer-nexus-delivery',{
    Key:{Type:'AWS::SecretsManager::Secret',DeletionPolicy:'Retain',Properties:{Name:hmacSecret,SecretString:'{}'}},
    DeadLetters:{Type:'AWS::SQS::Queue',Properties:{QueueName:prefix+'-dead',SqsManagedSseEnabled:true,MessageRetentionPeriod:1209600}},
    Events:{Type:'AWS::SQS::Queue',Properties:{QueueName:prefix+'-events',SqsManagedSseEnabled:true,MessageRetentionPeriod:345600,
      VisibilityTimeout:90,RedrivePolicy:{deadLetterTargetArn:attr('DeadLetters','Arn'),maxReceiveCount:4}}},
    WorkerLog:logGroup(worker),SpecialistLog:logGroup(specialist),ApplicationLog:logGroup(rehearsal),
    WorkerRole:functionRole('ConsumeNexusQueue',worker,[
      {Effect:'Allow',Action:['sqs:ReceiveMessage','sqs:DeleteMessage','sqs:GetQueueAttributes','sqs:ChangeMessageVisibility'],Resource:attr('Events','Arn')},
      {Effect:'Allow',Action:['secretsmanager:GetSecretValue'],Resource:ref('Key')},
    ]),
    SpecialistRole:functionRole('NexusSpecialist',specialist),
    Delivery:fn(worker,'services/nexusDelivery.handler','WorkerRole','WorkerLog',12,{PRODUCER_SECRET:ref('Key')}),
    Specialist:fn(specialist,'services/nexusSpecialist.handler','SpecialistRole','SpecialistLog',5,{NEXUS_RELEASE:sha}),
    [specVersion]:{Type:'AWS::Lambda::Version',DeletionPolicy:'Retain',Properties:{FunctionName:ref('Specialist'),CodeSha256:checksum}},
    SpecialistAlias:{Type:'AWS::Lambda::Alias',Properties:{Name:'rehearsal',FunctionName:ref('Specialist'),FunctionVersion:attr(specVersion,'Version')}},
    Mapping:{Type:'AWS::Lambda::EventSourceMapping',Properties:{FunctionName:ref('Delivery'),EventSourceArn:attr('Events','Arn'),
      Enabled:true,BatchSize:1,FunctionResponseTypes:['ReportBatchItemFailures'],ScalingConfig:{MaximumConcurrency:2}}},
  },{QueueUrl:{Value:ref('Events')},QueueArn:{Value:attr('Events','Arn')},DeadLetterUrl:{Value:ref('DeadLetters')},
    SpecialistVersion:{Value:attr(specVersion,'Version')}});
  await enroll();
  const source=arn('lambda','function:'+rehearsal);
  const policyPath=temporary('publish-policy', {
    Version:'2012-10-17',Statement:[{Effect:'Allow',Action:'sqs:SendMessage',Resource:pipeline.QueueArn,
      Condition:{ArnEquals:{'lambda:SourceFunctionArn':source}}},logs(rehearsal)],
  });
  aws('iam','put-role-policy','--role-name',baseline.role.split('/').at(-1),'--policy-name','SnoozerNexusRehearsalPublishOnly','--policy-document','file://'+policyPath);
  const vars={...baseline.vars,SHOWROOM_CREDENTIAL_ENV:'nexus-rehearsal',NEXUS_PUBLISH_QUEUE:pipeline.QueueUrl,
    CUSTOMER_PROFILE_TTL_DAYS:'1'};
  const configurationInput={FunctionName:rehearsal,
    Role:baseline.role,Runtime:'nodejs24.x',Handler:baseline.handler,MemorySize:baseline.memory,
    Timeout:baseline.timeout,Environment:{Variables:vars}};
  const previous=lookup('lambda',['get-alias','--function-name',rehearsal,'--name','rehearsal']);
  const current=lookup('lambda',['get-function-configuration','--function-name',rehearsal,'--query','RevisionId']);
  if(!current){
    const input=temporary('lambda-create',{...configurationInput,Architectures:[baseline.architecture||'arm64'],Code:{S3Bucket:bucket,S3Key:key}});
    confidentialConfig('create-function',input,'FunctionName');
    aws('lambda','wait','function-active-v2','--function-name',rehearsal);
  }else{
    const input=temporary('lambda-update',{...configurationInput,RevisionId:current});
    confidentialConfig('update-function-configuration',input,'RevisionId');
    aws('lambda','wait','function-updated-v2','--function-name',rehearsal);
    const revision=aws('lambda','get-function-configuration','--function-name',rehearsal,'--query','RevisionId');
    aws('lambda','update-function-code','--function-name',rehearsal,'--s3-bucket',bucket,'--s3-key',key,'--revision-id',revision,'--query','RevisionId');
    aws('lambda','wait','function-updated-v2','--function-name',rehearsal);
  }
  const revision=aws('lambda','get-function-configuration','--function-name',rehearsal,'--query','RevisionId');
  const version=aws('lambda','publish-version','--function-name',rehearsal,'--code-sha256',checksum,
    '--revision-id',revision,'--description','Nexus '+sha,'--query','Version');
  if(previous)aws('lambda','update-alias','--function-name',rehearsal,'--name','rehearsal','--function-version',version,'--revision-id',previous.RevisionId,'--query','AliasArn');
  else aws('lambda','create-alias','--function-name',rehearsal,'--name','rehearsal','--function-version',version,'--query','AliasArn');
  const apiResources={
    Api:{Type:'AWS::ApiGatewayV2::Api',Properties:{Name:'snoozer-nexus-rehearsal',ProtocolType:'HTTP',
      CorsConfiguration:{AllowOrigins:[endpointHost],AllowMethods:['GET','POST','OPTIONS'],
        AllowHeaders:['content-type','authorization','x-showroom-station','x-showroom-enrollment','x-showroom-visit','x-hud','x-request-id'],MaxAge:300}}},
    Integration:{Type:'AWS::ApiGatewayV2::Integration',Properties:{ApiId:ref('Api'),IntegrationType:'AWS_PROXY',
      IntegrationUri:source+':rehearsal',PayloadFormatVersion:'2.0',TimeoutInMillis:28500}},
    Permission:{Type:'AWS::Lambda::Permission',Properties:{Action:'lambda:InvokeFunction',Principal:'apigateway.amazonaws.com',
      FunctionName:source+':rehearsal',SourceArn:{'Fn::Join':['',['arn:aws:execute-api:'+region+':'+account+':',ref('Api'),'/*']]}}},
    Stage:{Type:'AWS::ApiGatewayV2::Stage',Properties:{ApiId:ref('Api'),StageName:'$default',AutoDeploy:true,
      DefaultRouteSettings:{ThrottlingRateLimit:4,ThrottlingBurstLimit:10}}},
  };
  routes.forEach((RouteKey,i)=>{apiResources['Route'+i]={Type:'AWS::ApiGatewayV2::Route',Properties:{ApiId:ref('Api'),RouteKey,
    Target:{'Fn::Join':['',['integrations/',ref('Integration')]]}}};});
  const api=deploy('Snoozer-nexus-http',apiResources,{Endpoint:{Value:attr('Api','ApiEndpoint')}});
  let health;
  for(let attempt=0;attempt<12;attempt++){
    try{
      const result=await fetch(api.Endpoint+'/health',{signal:AbortSignal.timeout(5000)});
      if(result.ok){health=(await result.json()).data;if(health?.commit===sha)break;}
    }catch{}
    await new Promise(resolve=>setTimeout(resolve,3000));
  }
  assert.equal(health?.commit,sha);
  assert.equal(health?.environment,'nexus-rehearsal');
  assert.equal(health?.shopifyAdmin,'disabled');
  assert.equal(invokeVersion(stable,'ascension-development'),shared);
  assert.equal(invokeVersion(stable,'ascension-candidate'),candidate);
  const manifest={sha,environment:'nexus-rehearsal',function:rehearsal,version,alias:'rehearsal',endpoint:api.Endpoint,
    codeSha256:checksum,artifact:'s3://'+bucket+'/'+key,immutableRollbackVersion:previous?.FunctionVersion??null,
    specialist:{function:specialist,alias:'rehearsal',version:pipeline.SpecialistVersion},queue:pipeline.QueueUrl,
    deadLetters:pipeline.DeadLetterUrl,academy:health.academyVersion,sharedVersion:shared,ascensionCandidateVersion:candidate,
    deployedAt:new Date().toISOString(),promoted:false};
  const output=resolve(dir,'release.json');
  writeFileSync(output,JSON.stringify(manifest,null,2));
  aws('s3api','put-object','--bucket',bucket,'--key','releases/'+sha+'/manifest.json','--body',output,'--content-type','application/json');
  console.log(JSON.stringify(manifest,null,2));
}catch(error){
  // Commands handling environment inputs never emit the raw input or AWS response.
  console.error('Nexus release failed:',String(error.message??'').slice(0,650));
  process.exitCode=1;
}finally{
  for(const path of filesWritten)unlinkSync(path);
  rmdirSync(scratch);
}

function temporary(name,value){
  const target=join(scratch,name+'.json');
  writeFileSync(target,JSON.stringify(value),{mode:0o600});
  filesWritten.push(target);
  return target;
}
function confidentialConfig(operation,input,query){
  try{return aws('lambda',operation,'--cli-input-json','file://'+input,'--query',query);}
  catch(error){
    const code=/\(([A-Za-z]+Exception|[A-Za-z]+Denied)\)/.exec(String(error.message))?.[1];
    throw new Error('Nexus Lambda configuration '+operation+' failed'+(code?' ('+code+')':''));
  }
}
async function enroll(){
  const sm=new SecretsManagerClient({region,maxAttempts:2});
  const read=async id=>JSON.parse((await sm.send(new GetSecretValueCommand({SecretId:id}))).SecretString??'{}');
  const [producer,receiver]=await Promise.all([read(hmacSecret),read(receiverSecret)]);
  if(producer.key||receiver.key){
    assert.ok(typeof producer.key==='string'&&producer.key.length>=32&&producer.key===receiver.key&&receiver.disabled!==true,
      'Producer and receiver key revisions differ or are disabled');
    return;
  }
  const key=randomBytes(48).toString('base64url');
  // Receiver support and placeholder exist before either credential is installed.
  await sm.send(new PutSecretValueCommand({SecretId:receiverSecret,SecretString:JSON.stringify({key})}));
  await sm.send(new PutSecretValueCommand({SecretId:hmacSecret,SecretString:JSON.stringify({key})}));
}
