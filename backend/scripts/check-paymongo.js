import { getPayMongoKeyMetadata, loadConfig, validatePayMongoConfig } from "../src/config.js";

const config = loadConfig();
const metadata = getPayMongoKeyMetadata(config);

console.log(`PayMongo key loaded: ${metadata.loaded ? "yes" : "no"}`);
console.log(`Prefix type: ${metadata.prefixType}`);
console.log(`Key length: ${metadata.length}`);
console.log(`Config source: ${metadata.source}`);

let validConfig = true;
try {
  validatePayMongoConfig(config);
} catch {
  validConfig = false;
  console.log("HTTP status: not requested");
  process.exitCode = 1;
}

if (validConfig) {
  let status = "unavailable";
  try {
    const response = await fetch("https://api.paymongo.com/v1/merchants/capabilities/payment_methods", {
      headers: {
        Authorization: `Basic ${Buffer.from(`${config.payMongoSecretKey}:`).toString("base64")}`,
        "Content-Type": "application/json",
      },
    });
    status = String(response.status);
    await response.body?.cancel();
    if (!response.ok) process.exitCode = 1;
  } catch {
    process.exitCode = 1;
  }
  console.log(`HTTP status: ${status}`);
}
