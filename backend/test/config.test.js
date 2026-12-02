import assert from "node:assert/strict";
import test from "node:test";

const originalLoadEnvFile = process.loadEnvFile;
process.loadEnvFile = () => {};
let loadConfig;
let configModule;
let paymentsModule;
try {
  configModule = await import("../src/config.js");
  ({ loadConfig } = configModule);
  paymentsModule = await import("../src/routes/payments.js");
} finally {
  process.loadEnvFile = originalLoadEnvFile;
}

test("PayMongo defaults to the activated card, GCash, and Maya methods", () => {
  const originalMethods = process.env.PAYMONGO_PAYMENT_METHODS;
  delete process.env.PAYMONGO_PAYMENT_METHODS;
  try {
    assert.deepEqual(
      loadConfig({
        jwtSecret: "test-jwt-secret-for-config-test-000000",
        faceDescriptorKey: "a".repeat(64),
      }).payMongoPaymentMethods,
      ["card", "gcash", "paymaya"],
    );
  } finally {
    if (originalMethods === undefined) delete process.env.PAYMONGO_PAYMENT_METHODS;
    else process.env.PAYMONGO_PAYMENT_METHODS = originalMethods;
  }
});

test("PayMongo secret values are trimmed and have surrounding quotes removed", () => {
  for (const secretInput of [
    ' \t"sk_test_config_test" \r\n',
    " \t'sk_test_config_test' \r\n",
  ]) {
    const config = loadConfig({
      jwtSecret: "test-jwt-secret-for-config-test-000000",
      faceDescriptorKey: "a".repeat(64),
      payMongoSecretKey: secretInput,
    });
    assert.equal(config.payMongoSecretKey === "sk_test_config_test", true);
    assert.equal(config.payMongoSecretKeySource, "override");
  }
});

test("PayMongo startup validation rejects missing and invalid keys", () => {
  const validatePayMongoConfig = configModule.validatePayMongoConfig;
  assert.equal(typeof validatePayMongoConfig, "function");
  const config = (payMongoSecretKey) => ({ payMongoSecretKey });
  assert.throws(() => validatePayMongoConfig(config("")), /PAYMONGO_SECRET_KEY/);
  assert.throws(() => validatePayMongoConfig(config("pk_test_not_secret")), /PAYMONGO_SECRET_KEY/);
  assert.doesNotThrow(() => validatePayMongoConfig(config("sk_test_config_test")));
  assert.doesNotThrow(() => validatePayMongoConfig(config("sk_live_config_test")));
});

test("PayMongo key diagnostics contain only the allowed metadata", () => {
  const fakeSecretKey = "sk_test_metadata_test";
  const config = loadConfig({
    jwtSecret: "test-jwt-secret-for-config-test-000000",
    faceDescriptorKey: "a".repeat(64),
    payMongoSecretKey: fakeSecretKey,
  });
  const metadata = configModule.getPayMongoKeyMetadata(config);
  assert.deepEqual(Object.keys(metadata).sort(), ["length", "loaded", "prefixType", "source"]);
  assert.equal(metadata.loaded, true);
  assert.equal(metadata.prefixType, "test");
  assert.equal(metadata.length, fakeSecretKey.length);
  assert.equal(metadata.source, "override");
  assert.equal(JSON.stringify(metadata).includes(fakeSecretKey), false);
});

test("PayMongo provider errors redact credentials and return generic messages", async () => {
  const payMongoRequest = paymentsModule.payMongoRequest;
  const fakeSecretKey = "sk_test_error_redaction_test";
  const fakeAuthorization = `Basic ${Buffer.from(`${fakeSecretKey}:`).toString("base64")}`;
  const originalFetch = globalThis.fetch;
  const originalConsoleError = console.error;

  try {
    for (const responseCase of [
      {
        status: 401,
        code: "payment_provider_auth_failed",
        message: "Payment provider authentication failed (check server configuration).",
      },
      {
        status: 422,
        code: "payment_provider_error",
        message: "PayMongo could not process the payment request.",
      },
    ]) {
      const logs = [];
      globalThis.fetch = async (_url, init) => {
        assert.equal(init.headers.Authorization === fakeAuthorization, true);
        return new Response(JSON.stringify({
          errors: [{
            code: "network_error",
            detail: `{"Authorization":"${fakeAuthorization}"}; key=${fakeSecretKey}; Received non-200 response: 404`,
          }],
        }), { status: responseCase.status, headers: { "Content-Type": "application/json" } });
      };
      console.error = (...args) => logs.push(args);

      let thrown;
      try {
        await payMongoRequest({ payMongoSecretKey: fakeSecretKey }, "/checkout_sessions", { method: "POST" });
      } catch (error) {
        thrown = error;
      }

      assert.equal(thrown?.status, 502);
      assert.equal(thrown?.code, responseCase.code);
      assert.equal(thrown?.message === responseCase.message, true);
      const safeResponse = JSON.stringify({ code: thrown?.code, message: thrown?.message });
      const safeLogs = JSON.stringify(logs);
      assert.equal(safeResponse.includes(fakeSecretKey), false);
      assert.equal(safeResponse.includes(fakeAuthorization), false);
      assert.equal(safeLogs.includes(fakeSecretKey), false);
      assert.equal(safeLogs.includes(fakeAuthorization), false);
      assert.equal(/authorization/i.test(safeLogs), false);
      assert.equal(logs.length, 1);
      assert.deepEqual(Object.keys(logs[0][1]).sort(), ["code", "detail", "status"]);
    }
  } finally {
    globalThis.fetch = originalFetch;
    console.error = originalConsoleError;
  }
});
