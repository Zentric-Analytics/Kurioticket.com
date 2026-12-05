import assert from 'node:assert/strict';
import vm from 'node:vm';
import {createHash} from 'node:crypto';
import ts from 'typescript';

/** Test-only extraction of the current write path, not an application backend.
 * Calls the actual Prisma SQL builder with timing around its synchronous call.
 * Provider, auth, cache-reader and database acquisition capabilities are absent.
 */
export function measuredFlightCacheWriter(source, {Prisma, runCacheWrite, clock, onBuild}) {
  const ast=ts.createSourceFile('searchCache.ts',source,ts.ScriptTarget.Latest,true);
  const names=['createPrismaFlightCacheBackend','buildFlightCacheUpsertQuery'];
  const selected=ast.statements.filter(node=>ts.isFunctionDeclaration(node)&&names.includes(node.name?.text));
  assert.equal(selected.length,2,'Expected exactly the current backend and SQL-builder declarations');
  const conflict=ast.statements.filter(node=>ts.isClassDeclaration(node)&&node.name?.text==='FlightCachePublicationConflict');
  assert.equal(conflict.length,1,'Expected the current publication-conflict declaration');
  const factory=selected.find(node=>node.name.text===names[0]);
  let builderCalls=0;
  const visit=node=>{if(ts.isCallExpression(node)&&ts.isIdentifier(node.expression)&&node.expression.text===names[1])builderCalls++;ts.forEachChild(node,visit);};
  visit(factory);
  assert.equal(builderCalls,1,'Review instrumentation if the write preparation shape changes');
  const code=ts.transpileModule([...conflict,...selected].map(node=>node.getFullText(ast)).join('\n'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText;
  const context=vm.createContext({exports:{},Prisma,runCacheWrite,withCacheDiagnosticStage:(_stage,_required,task)=>task(),Date,JSON,Error,RangeError});
  vm.runInContext(code,context);
  const original=context.exports.buildFlightCacheUpsertQuery;
  context.buildFlightCacheUpsertQuery=records=>{
    const start=clock();
    try {return original(records);}
    finally {const durationMs=clock()-start;assert.ok(Number.isFinite(durationMs)&&durationMs>=0,'Invalid measurement clock');onBuild({rows:records.length,durationMs});}
  };
  return {
    sourceSha256:createHash('sha256').update(source).digest('hex'),
    create(database){
      assert.equal(typeof database?.$transaction,'function');
      const backend=context.exports.createPrismaFlightCacheBackend(()=>database);
      return {write:records=>backend.write(records)};
    },
  };
}
