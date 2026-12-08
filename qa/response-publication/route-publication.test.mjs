import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import vm from 'node:vm';
import { resolve } from 'node:path';
import { createPolicy, root } from './load-policy.mjs';

const require=createRequire(import.meta.url),ts=require('typescript');
const {NextResponse}=require('next/server');
const requestId='78e1de9e-6dfe-494f-9fdb-83726d83bf64';
const canonical=value=>JSON.parse(JSON.stringify(value));
function load(source,dependencies={}) {
  const exports={};
  vm.runInNewContext(ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,
    {exports,require:name=>{assert.ok(Object.hasOwn(dependencies,name),`Unexpected route dependency ${name}`);return dependencies[name];},
      Request,Response,Headers,URL,URLSearchParams,Buffer,Object,Array,JSON,Map,Set,Date,
      performance:{now:()=>1},console:{info(){},error(){throw Error('Unexpected route logging failure');}},
      process:{env:{NODE_ENV:'production'}}});
  return exports;
}
const source=path=>readFileSync(resolve(root,path),'utf8');
function module(path,dependencies){return load(source(path),dependencies);}

// Exact AST-selected public projection functions are self-contained. Loading
// the complete cache module would introduce database/cache capabilities which
// this isolated response test deliberately does not supply.
const cacheSource=source('src/lib/searchCache.ts');
const cacheAst=ts.createSourceFile('searchCache.ts',cacheSource,ts.ScriptTarget.Latest,true);
const selected=cacheAst.statements.filter(s=>ts.isFunctionDeclaration(s)&&['toPublicFlight','toPublicHotel'].includes(s.name?.text));
assert.equal(selected.length,2);
const publicProjection=load(selected.map(s=>s.getText(cacheAst)).join('\n'));

async function exercise(product,{baseline=false,platform='web',optIn=true,revoked=false,mutate=false,unavailable=false}={}) {
  const policy=createPolicy({baseline}),deferred=[],histories=[],providerCalls=[];
  const sandbox=module('src/shared/presentation/sandboxInventory.ts');
  const groups=module('src/lib/hotels/groupHotelOffers.ts');
  const accounting=module('src/lib/hotels/hotelResultAccounting.ts',{'./groupHotelOffers':groups});
  const classifier=module('src/lib/travel/searchContract.ts',{
    '@/shared/search/lifecycle':module('src/shared/search/lifecycle.ts',{'../presentation/sandboxInventory':sandbox}),
    '@/shared/search/inventory':module('src/shared/search/inventory.ts',{'../presentation/sandboxInventory':sandbox}),
    '@/shared/presentation/sandboxInventory':sandbox,
    '@/services/travel/hotelInventorySource':module('src/services/travel/hotelInventorySource.ts'),
    '@/lib/cars/carResults':module('src/lib/cars/carResults.ts'),
  });
  const diagnostics=module('src/shared/search/diagnostics.ts');
  const responseHelper=module('src/lib/search/diagnosticResponse.ts',{'@/shared/search/diagnostics':diagnostics});
  const consentConstants=module('src/lib/visitor-consent-constants.ts');
  const sessions=module('src/lib/operationalSearchSession.ts',{
    '@/lib/visitor-consent-constants':consentConstants,
    'node:crypto':require('node:crypto'),'@/lib/visitor-identity':{
      isSameOriginRequest(request){return request.headers.get('origin')===new URL(request.url).origin;},
      visitorTrackingDenied(request,transport){assert.equal(transport,'web');return (request.headers.get('cookie')??'').split(';').some(value=>value.trim()===consentConstants.visitorDenialCookieName+'=1');},
    },
    '@/lib/stagingSafety':{getPublicEnvironment(){throw Error('Session admission is outside fixture');}},
  });
  const session={reference:{id:'38d77b62-f43d-40d5-9597-a6ff76f02c28',environment:'production',expiresAt:new Date('2099-01-01')},
    credential:'synthetic-session-only',transport:platform==='web'?'web':'native',newCredential:true};
  const live={id:'live-fixture',provider:'Independent fixture',dataSource:'live',inventoryProvenance:{providerId:'synthetic',mode:'live',details:'none'},
    propertyGroupId:'live-property',price:123.45,currency:'USD',variants:[{id:'rate-live',price:123.45}],legs:[],
    offers:[{id:'car-live',totalPrice:123.45}],rawProviderReference:'must-not-publish'};
  const restricted=sandbox.displayOnlyInventory({...live,id:'kayak-sandbox:fixture',provider:'KAYAK sandbox',
    inventorySource:'kayak-sandbox',inventoryProvenance:{providerId:'kayak',mode:'sandbox'},propertyGroupId:'sandbox-property'},'r1');
  const rows=[restricted,live];let reads=0,attached=0;
  const aggregate={results:rows,status:'available',warnings:[],latencyMs:42,providerStatuses:[{provider:'synthetic',status:'success',latencyMs:42,results:rows}],
    performance:{supplierMs:1,normalizationMs:1,deduplicationMs:1,aggregationMs:1,offerCount:2,connectingOfferCount:0}};
  if(unavailable){aggregate.results=[];aggregate.status='unavailable';aggregate.unavailableMessage='Synthetic supplier unavailable';
    aggregate.providerStatuses[0].status='failed';aggregate.providerStatuses[0].results=[];}
  const search={tripType:'round-trip',origin:'LAX',destination:product==='hotel'?'New York':'SFO',departureDate:'2099-12-25',returnDate:'2099-12-29',
    adults:2,children:0,infants:0,travelers:2,cabinClass:'economy',checkIn:'2099-12-25',checkOut:'2099-12-29',guests:2,rooms:1,
    pickupLocation:'LHR',dropoffLocation:'LHR',pickupDate:'2099-12-25',dropoffDate:'2099-12-29',pickupTime:'10:00',dropoffTime:'10:00',driverAge:'25'};
  const request=new Request(`https://kurioticket.com/api/${product==='car'?'cars':product==='hotel'?'hotels':'flights'}/search`,{
    method:'POST',headers:{'content-type':'application/json','x-search-request-id':requestId,
      ...(optIn?{'x-sandbox-results-policy':'1'}:{}),...(platform==='web'?{origin:'https://kurioticket.com'}:{'x-mobile-platform':platform})},body:JSON.stringify(search)});
  const schema={safeParse:value=>({success:true,data:value})};
  const deps={
    '@/lib/productionSandboxPolicy':{...policy,withProductionSandboxRequest:(req,task)=>policy.withProductionSandboxRequest(req,task,async()=>{
      reads++;if(reads>1&&mutate){live.price=999;live.variants[0].price=888;live.offers[0].totalPrice=777;}
      return {enabled:!(revoked&&reads>1),revision:'r1',available:true};
    })},
    '@/lib/operationalGuestDeviceObservation':{withOperationalGuestDevice:(_req,value)=>value},
    '@/shared/presentation/sandboxInventory':sandbox,
    '@/shared/search/diagnostics':diagnostics,'@/lib/search/diagnosticResponse':responseHelper,
    '@/lib/search/diagnosticContext':{withSearchDiagnosticContext:(_p,_id,task)=>task()},
    '@/lib/botSecurity':{withBotSearch:(_request,task)=>task()},
    '@/lib/searchNetworkObservation':{searchNetworkObservation:()=>({})},
    'next/server':{NextResponse,after:callback=>deferred.push(callback)},
    '@/lib/operationalSearchSession':{...sessions,prepareOperationalSearchSession:()=>session,
      attachOperationalSearchSession:(response,prepared)=>{attached++;assert.ok(response instanceof Response);return sessions.attachOperationalSearchSession(response,prepared);}},
    '@/lib/searchCrawlerGate':{searchCrawlerMetadata:()=>({})},
    '@/lib/rate-limit':{getClientIp:()=>undefined,checkRateLimit:()=>({allowed:true})},
    '@/lib/searchCache':publicProjection,'@/lib/validation':{flightSearchSchema:schema,hotelSearchSchema:schema},
    '@/lib/travel/searchContract':classifier,
    '@/services/operationalActivityService':{logSearchHistory:async value=>histories.push(canonical(value)),logProviderCall:async value=>providerCalls.push(canonical(value))},
    '@/services/analyticsService':{trackAnalyticsEvent:async()=>{throw Error('Consent-free fixture must not emit analytics');}},
    '@/services/travel/flightAggregator':{searchFlights:async()=>aggregate},
    '@/services/travel/hotelAggregator':{searchHotels:async()=>aggregate,searchHotelsByProvider:async()=>aggregate},
    '@/services/travel/providerSearchOutcome':module('src/services/travel/providerSearchOutcome.ts'),
    '@/services/travel/carAggregator':{searchCars:async()=>aggregate},
    '@/lib/feature-controls/service':{isFeatureEnabled:async()=>true},
    '@/services/requestActivityIdentity':{resolveRequestActivityIdentity:async()=>({userId:null,visitorId:null,applicationSource:platform==='web'?'WEB':platform.toUpperCase()})},
    '@/services/handoffSearchBinding':{createHandoffSearchBinding:()=>undefined,handoffSearchHistoryMetadata:()=>({}),handoffSearchProof:()=>({})},
    '@/services/resultHandoffAuthorization':{issueResultHandoffAuthorization:()=>({}),canIssueResultHandoffAuthorization:()=>false},
    '@/lib/kayak-client-ip':{getKayakClientIp:()=>undefined},
    './providerDiagnostics':{logNativeFlightProviderDiagnostics:()=>{}},
    '@/lib/search-journey':{resolveSearchRequestId:()=>requestId},
    'node:crypto':{createHash},'@/lib/hotels/hotelResultAccounting':accounting,
    '@/lib/hotelSearchRecordedStatus':module('src/lib/hotelSearchRecordedStatus.ts'),
    '@/services/travel/kayakSandbox':{isKayakSandboxEnabled:()=>false},
    '@/services/travel/hotelOperationalBinding':{returnedKayakHotelSnapshot(){throw Error('Production must not create staging snapshot');},rememberHotelOperationalBinding(){throw Error('Production must not bind staging snapshot');},rememberHotelSnapshotHandoffOrigin(){throw Error('Production must not bind staging snapshot origin');}},
    '@/lib/application-source':{applicationMetadata:value=>value},
    '@/shared/cars/carSearchFeedback':module('src/shared/cars/carSearchFeedback.ts'),
    '@/lib/cars/carsSearchUtils':{validateCarsForm:()=>({})},
    '@/lib/locations/searchTargetSchema':{searchLocationSchema:{safeParse:()=>({success:false})}},
  };
  const route=module(product==='flight'?'src/app/api/flights/search/handler.ts':`src/app/api/${product==='hotel'?'hotels':'cars'}/search/route.ts`,deps);
  const response=await(product==='flight'?route.handleFlightSearch(request,'customer'):route.POST(request));
  assert.equal(attached,1);assert.equal(response.status,unavailable?503:200);
  const text=await response.text();
  for(const callback of deferred)await callback();
  assert.equal(histories.length,1);assert.equal(providerCalls.length,1);
  return {text,headers:[...response.headers],cookies:response.headers.getSetCookie(),status:response.status,statusText:response.statusText,histories,providerCalls,reads};
}

for(const product of ['flight','hotel','car']) test(`${product} actual route preserves session decoration final policy and after-response history`,async()=>{
  for(const platform of ['web','android','ios']) for(const scenario of [{},{revoked:true},{optIn:false},{revoked:true,mutate:true},{unavailable:true}]) {
    const options={platform,...scenario};
    const baseline=await exercise(product,{...options,baseline:true});
    const candidate=await exercise(product,options);
    assert.deepEqual(candidate,baseline);
    const payload=JSON.parse(candidate.text);
    assert.equal(payload.results.length,scenario.unavailable?0:scenario.revoked||scenario.optIn===false?1:2);
    assert.equal(candidate.histories[0].resultCount,payload.results.length);
    if(platform==='web')assert.match(candidate.headers.find(([k])=>k==='set-cookie')?.[1]||'',/synthetic-session-only.*HttpOnly; SameSite=Lax; Secure/);
    else assert.equal(candidate.headers.find(([k])=>k==='x-kt-search-session')?.[1],'synthetic-session-only');
    if(scenario.mutate)assert.equal(payload.results[0].price,123.45);
    if(product==='hotel')assert.equal(candidate.histories[0].query.hotelResultAccounting.offerCount,payload.results.length);
    if(product!=='car')for(const row of payload.results)assert.equal(Object.hasOwn(row,'rawProviderReference'),false);
  }
});

test('current public projections are shallow and cannot certify transferred producer ownership',()=>{
  const original={id:'fixture',provider:'Independent fixture',variants:[{id:'rate',price:123}],legs:[{segments:[]}],rawProviderReference:'synthetic-private'};
  const hotel=publicProjection.toPublicHotel(original),flight=publicProjection.toPublicFlight(original);
  assert.notEqual(hotel,original);assert.notEqual(flight,original);
  assert.equal(hotel.variants,original.variants);assert.equal(flight.legs,original.legs);
  assert.equal(Object.hasOwn(hotel,'rawProviderReference'),false);assert.equal(Object.hasOwn(flight,'rawProviderReference'),false);
  original.variants[0].price=999;assert.equal(hotel.variants[0].price,999);
});
