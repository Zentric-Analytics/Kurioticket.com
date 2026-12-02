# MF020 — Node timestamp primitive and next controller

The previous goal turn was progress: a private-context prototype and deterministic index-timestamp false-clean witness changed the next action. This turn implemented and tested a Node-compatible timestamp primitive, still outside product source and unselected for deployment.

Nodev24.18.0 onWindows completed9tests, zero failures/skips. A real ownedfixtureFD accepted and returned the exact intended whole-second timestamp. Tests cover bounds, zero-second rejection, both Git racypredicate build modes, the fractional boundary, nonregular/multilink FDs, replacement/precision failures and fixed-code error redaction. R01independently ran8tests before the final test-only boundary addition; R01reviewed that delta and R02reviewed the limited primitive contract.

Git2.39.5's is_racy_stat explicitly disables the test when index.timestamp.sec is zero. The primitive therefore accepts only supported positive32-bit seconds, floors capturedBigIntnanoseconds to a whole second, stamps withoutDateconversion and verifies exactreadback on the same regular singly-linkedFD. A caller must still prove that FD is exclusively private and bind bytes/timestamps to a coherent source snapshot; this helper does not do those jobs.

The whole-second threshold is never later than the captured timestamp. It preserves existingracychecks and can addchecks. This is a proposedstricter failclosedcontent contract, not universalpredicate/work/timing equivalence. The independent USE_NSEC boundary model demonstrates a possible addedcheck. The actual local fractionalfixture returnedbaseline1/exact1/floor1; no observed0-to-1difference or compile-flag cause is invented.

The realWSLGit2.43fixture14 completed133mixedrows, including26conservative-context rows. The earlier false-clean witness remainedbaseline1/freshcopy0/exactcopy1/conservativecopy1. Representative4234entry latestsingle sample: originalwholeGit291.65ms, exactcaller322.76ms, conservativecaller320.88ms. All comparedclean outcomes remained0 and individualGitcalls stayed within existing2slimits. This is entry-count-only synthetic evidence with repeatedcontent, not Rendercapacity, realisticobjectdiversity or a total performance improvement.

ExactGit2.39.5 remains untested. To avoid the old Python separate-session cleanup problem, the next isolatedtest controller will own every created processgroup. A trusted per-group Node supervisor will spawn fixedGit inside its own group, enforce bounds and validate the actual passed creatorPID before and afterstartup. The parent will construct finite-schema RPC commands, permit oneactiveGitrequest, confine all paths to owned0700/tmp roots and stopallqueuedwork onshutdown. No arbitrary programs/PIDs/env/globaloptions may be accepted.

Review requires parent-death and supervisor-crash controls, ownPGID validation, handlers installed beforeGit, TERM-safe KILL escalation, cleanupoflingeringhelpers onnormalexit, bounded resultdelivery and failclosedmissingresults. Simultaneouscontrollerandsupervisor loss is not automatically solved. No controllerimplementation or targetexecution is claimed yet; no test may inferlivecleanliness.

Current authenticated reads confirm devb1/main71/weba7LIVE/worker2cLIVE unchanged. No productsource, PR, deployment, mobile, serviceflag, supplier, DB or emulator action occurred. The full mission remains ACTIVE, including Androidnetwork/adoption/search and all other R01-R11 gates.

Replayable original-filename source bundle: evidence/source-snapshots/mf020-v14/manifest.json. Primary Git reference: [Git2.39.5 racy timestamp implementation](https://raw.githubusercontent.com/git/git/v2.39.5/read-cache.c), [racy Git design](https://git-scm.com/docs/racy-git).

Oversight-copy note: bounded confidentiality/source-excerpt redactions and reference aliases may apply. The local original remains authoritative; see [availability](../evidence/EVIDENCE-AVAILABILITY.md).
