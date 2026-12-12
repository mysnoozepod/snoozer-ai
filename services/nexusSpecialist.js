const allowed=new Set(['journey-process-review','recommendation-friction-review']);
const id=/^[A-Za-z0-9_-]{1,80}$/;
const known=['schemaVersion','requestId','category','producer','destination','environment','orgId','businessId','locationId',
  'capability','objective','deliverable','depth','budgetMs','modelBudgetUsd','evidence'];
const findingsFor={
  'journey-process-review':[
    ['visit-created','Start the analysis with successfully opened visits.'],['rest_test-completed','Use completed Rest Tests to inspect progression.'],
    ['checkout-prepared','Checkout preparation establishes a development handoff only.'],['assistance-requested','Inspect assistance timing against the preceding stage.'],
  ],
  'recommendation-friction-review':[
    ['recommendation-shown','Use recommendations with authoritative source references.'],['product-tested','Review test-to-recommendation sequence.'],
    ['assistance-requested','Review where operational assistance was requested.'],['quote-prepared','Compare progression to quote preparation.'],
  ],
};
function analyze(request,release) {
  if(!request||typeof request!=='object'||Object.keys(request).some(key=>!known.includes(key))||
    request.schemaVersion!==1||!id.test(request.requestId??'')||request.category!=='specialist-request'||request.producer!=='token'||
    request.destination!=='snoozer'||request.environment!=='rehearsal'||request.orgId!=='ifthen'||request.businessId!=='mysnoozepod'||
    !['main-showroom','studio'].includes(request.locationId)||!allowed.has(request.capability)||request.depth!==0||
    request.deliverable!=='management-evidence'||request.modelBudgetUsd!==0||
    !Number.isInteger(request.budgetMs)||request.budgetMs<250||request.budgetMs>4000||
    typeof request.objective!=='string'||request.objective.length<3||request.objective.length>180||
    !Array.isArray(request.evidence)||request.evidence.length>12||
    request.evidence.some(entry=>!entry||Object.keys(entry).some(field=>!['id','title','count','denominator'].includes(field))||
      !id.test(entry.id??'')||typeof entry.title!=='string'||entry.title.length>90||
      !Number.isInteger(entry.count)||entry.count<0||entry.count>10_000||
      entry.denominator!==null&&(!Number.isInteger(entry.denominator)||entry.denominator<1||entry.denominator>10_000))){
    return {error:'SPECIALIST_REQUEST_INVALID'};
  }
  const selected=findingsFor[request.capability].flatMap(([id,interpretation])=>{
    const fact=request.evidence.find(row=>row.id===id);
    return fact?[{text:interpretation+' Observed '+fact.count+'.',evidence:[fact.id]}]:[];
  });
  return {schemaVersion:1,category:'specialist-result',requestId:request.requestId,specialist:'snoozer',capability:request.capability,
    release,status:selected.length?'complete':'insufficient-evidence',mode:'deterministic',estimatedCostUsd:0,
    summary:selected.length?'Snoozer identified '+selected.length+' evidence-supported rehearsal observations.':'The authorized observations do not establish this retail pattern.',
    findings:selected,recommendations:selected.length?['Review the event timeline with operations and verify this pattern against an independent rehearsal.']:[],
    limitations:['Evidence is confined to the supplied aggregate counts.','Development preparation provides no purchase or causal evidence.']};
}
exports.handler=async request=>analyze(request,process.env.NEXUS_RELEASE??'local');
exports.analyze=analyze;
