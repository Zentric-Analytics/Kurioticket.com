/** Test-only resource lifecycle: failures never expose raw database errors and
 * cleanup failure cannot prevent the owned client from being disconnected. */
export async function runFlightCacheFixture({profile,cleanup,disconnect,onFailure}) {
  let passed=true;
  const report=(phase,error)=>{
    passed=false;
    let code='unexpected';
    try {const value=error?.code;if(typeof value==='string'&&['P2010','P2028','ERR_ASSERTION'].includes(value))code=value;} catch { /* Unknown error objects remain opaque. */ }
    try {onFailure({phase,code});} catch { /* A reporting sink cannot own cleanup. */ }
  };
  try {await profile();} catch(error){report('profile',error);}
  finally {
    try {await cleanup();} catch(error){report('cleanup',error);}
    finally {try {await disconnect();} catch(error){report('disconnect',error);}}
  }
  return passed;
}
