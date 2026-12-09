import assert from "node:assert/strict";
import { once } from "node:events";
import test from "node:test";
import { createApp, createDatabase } from "../src/server.js";

test("stores a valid application, queues both emails, and protects admin data", async (t) => {
  const database = createDatabase(":memory:");
  let emailWorkerCalls = 0;
  const config = {
    signupUrl: "https://signup.example.com/create",
    adminPassword: "test-password",
    secondEmailDelayMinutes: 5,
    smtpHost: "",
    smtpPort: 587,
    smtpUser: "",
    smtpPass: "",
    fromEmail: "",
  };
  const app = createApp({
    database,
    config,
    processEmails: async () => {
      emailWorkerCalls += 1;
    },
  });
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(async () => {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
    });
    database.close();
  });

  const address = server.address();
  assert.ok(address && typeof address === "object");
  const baseUrl = `http://127.0.0.1:${address.port}`;
  const homepage = await fetch(baseUrl);
  assert.equal(homepage.status, 200);
  assert.match(await homepage.text(), /KaziPulse Microtasks – Early Access Interest Form/);
  assert.equal((await fetch(`${baseUrl}/admin.html`)).status, 404);

  const payload = {
    fullName: "Ada Example",
    email: "ada@example.com",
    tasks: ["AI Feedback & Text Tasks"],
    country: "Uganda",
    mobileMoneyEligible: null,
    computerAndInternet: "Yes",
    weeklyHours: "5–10 hours",
    startAvailability: new Date().toISOString().slice(0, 10),
    agreedTerms: true,
  };

  const submissionResponse = await fetch(`${baseUrl}/api/submit`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
  });
  assert.equal(submissionResponse.status, 201);
  assert.deepEqual(await submissionResponse.json(), {
    id: 1,
    signupUrl: config.signupUrl,
  });
  assert.equal(emailWorkerCalls, 1);

  const denied = await fetch(`${baseUrl}/api/admin/submissions`);
  assert.equal(denied.status, 401);
  assert.equal(denied.headers.get("www-authenticate"), 'Basic realm="KaziPulse Admin"');

  const authorization = `Basic ${Buffer.from(`admin:${config.adminPassword}`).toString("base64")}`;
  const submissionsResponse = await fetch(`${baseUrl}/api/admin/submissions`, {
    headers: { authorization },
  });
  assert.equal(submissionsResponse.status, 200);
  const [submission] = await submissionsResponse.json();
  assert.equal(submission.fullName, "Ada Example");
  assert.equal(submission.mobileMoneyEligible, null);
  assert.equal(submission.startAvailability, payload.startAvailability);
  assert.equal(submission.email1.status, "queued");
  assert.equal(submission.email2.status, "queued");

  const csvResponse = await fetch(`${baseUrl}/api/admin/submissions.csv`, {
    headers: { authorization },
  });
  assert.equal(csvResponse.status, 200);
  const csv = await csvResponse.text();
  assert.match(csv, /"weekly_hours","start_availability","email1_status"/);
  assert.ok(csv.includes(`,"${payload.startAvailability}",`));
});
