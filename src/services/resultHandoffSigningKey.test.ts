import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { deriveStagingResultHandoffSigningKey, readLegacyResultHandoffSigningKey } from "./resultHandoffSigningKey";

const primaryFixture = "unit-test-auth-root-qb9_6gbd41CYsDtfAxH18";
const alternateFixture = "alternate-auth-fixture-alone-for-key-tests";
const dedicatedFixture = "dedicated-result-signing-fixture-never-a-real-secret";

function configure(t: TestContext) {
  const originals = {
    AUTH_SECRET: process.env.AUTH_SECRET,
    NEXTAUTH_SECRET: process.env.NEXTAUTH_SECRET,
    TRAVEL_RESULT_HANDOFF_AUTHORIZATION_SECRET: process.env.TRAVEL_RESULT_HANDOFF_AUTHORIZATION_SECRET,
  };
  t.after(() => {
    for (const [key, value] of Object.entries(originals)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
  delete process.env.AUTH_SECRET;
  delete process.env.NEXTAUTH_SECRET;
  delete process.env.TRAVEL_RESULT_HANDOFF_AUTHORIZATION_SECRET;
}

test("derives the stable staging V2 signing key from the canonical auth root", t => {
  configure(t);
  process.env.AUTH_SECRET = primaryFixture;
  const key = deriveStagingResultHandoffSigningKey("staging");
  // Independently computed RFC 5869 extract and expand fixture.
  assert.equal(key?.toString("hex"), "49caf6691b6c9a56b5ce0c16936c1024f2ee1e5e567ba3d6b2843d3f9f1228c6");
  process.env.NEXTAUTH_SECRET = alternateFixture;
  process.env.TRAVEL_RESULT_HANDOFF_AUTHORIZATION_SECRET = dedicatedFixture;
  assert.deepEqual(deriveStagingResultHandoffSigningKey("staging"), key);
  assert.equal(deriveStagingResultHandoffSigningKey("production"), undefined);
  delete process.env.AUTH_SECRET;
  const aliasKey = deriveStagingResultHandoffSigningKey("staging");
  assert.equal(aliasKey?.length, 32);
  assert.notDeepEqual(aliasKey, key);
  process.env.AUTH_SECRET = alternateFixture;
  assert.deepEqual(deriveStagingResultHandoffSigningKey("staging"), aliasKey);
});

test("fails closed without a valid canonical root even when another key is configured", t => {
  configure(t);
  process.env.TRAVEL_RESULT_HANDOFF_AUTHORIZATION_SECRET = dedicatedFixture;
  assert.equal(deriveStagingResultHandoffSigningKey("staging"), undefined);
  process.env.NEXTAUTH_SECRET = alternateFixture;
  for (const root of ["short", " ".repeat(32), ` ${primaryFixture}`]) {
    process.env.AUTH_SECRET = root;
    assert.equal(deriveStagingResultHandoffSigningKey("staging"), undefined);
  }
});

test("the previous dedicated verification key keeps its original compatibility checks", t => {
  configure(t);
  process.env.AUTH_SECRET = primaryFixture;
  process.env.NEXTAUTH_SECRET = alternateFixture;
  assert.equal(readLegacyResultHandoffSigningKey(), undefined);
  for (const key of ["short", primaryFixture, alternateFixture]) {
    process.env.TRAVEL_RESULT_HANDOFF_AUTHORIZATION_SECRET = key;
    assert.equal(readLegacyResultHandoffSigningKey(), undefined);
  }
  process.env.TRAVEL_RESULT_HANDOFF_AUTHORIZATION_SECRET = dedicatedFixture;
  assert.equal(readLegacyResultHandoffSigningKey(), dedicatedFixture);
});
