# Public control semantics review

Current source ec194d1ea/base8d687 (hotel-only branch). Bootstrap/api/mobile/v1/config still emits legacy flights:true/hotels:false/cars:false; exactv1schema/default tests intentionally pin them. Nativebootstrap parses these booleans but current repository consumers do not use them as search gates. FeatureAvailabilityProvider uses travelApi.featureAvailability to/api/feature-availability, backed by environment-scoped feature controls; routeadmission independentlyenforces controls. This is a semantic distinction, not proof hotels/cars are disabled or provider requests accepted.

getPublicFeatureAvailability uses database-backed evaluator with10sverifiedcache; outagegraces differ bycritical/high/mediumrisk, cold/outageunknownfailsclosed, and ensureInitialized canbootstrapcontrolrows. Replacing the purebootstrapbooleans with thisreader would addDBdependency/mutations and clientcompatibility implications. Do not silentlyreplaceorrepurposev1fields without consumer/version/recoverycontract validation. Currentworkingweb/iOS preserved.

Provider registry capabilitymode live and Duffel effectivekeymode are differenttaxonomies: providersFor rejects test capabilitymode outsideNODE_ENVtest toexclude injectedtestproviders. Adminintegrationstatus already reports actualDuffel test/live APIenvironment separately. SimplychangingstaticDuffelcapabilitymode to test would wronglytripthetestprovider guard; not a legitimatefix. Preserveexistingadaptergate.

Next R10 design shoulddocument authoritativecontrols, localconfigurationreadiness, requesteligibility, observedupstreamhealth and publiclegacycontract separately; explicit unknownscope handling isrequired. Anyunification mustpreserve existingclientcompatibility, no supplierprobe, secret-free output, failclosedauthorization and bootstrapoutagerecovery. No source/config/service changes or operationalacceptanceclaimed inthisreview.

Oversight-copy note: bounded confidentiality/source-excerpt redactions and reference aliases may apply. The local original remains authoritative; see [availability](../evidence/EVIDENCE-AVAILABILITY.md).
