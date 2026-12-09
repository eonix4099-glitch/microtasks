import assert from "node:assert/strict";
import { once } from "node:events";
import test from "node:test";
import { createApp, createDatabase, sendEmailWithGmail } from "../src/server.js";

test("sends a MIME email through the Gmail HTTPS API using OAuth refresh credentials", async () => {
  const requests: Array<{ url: string; init?: RequestInit }> = [];
  const message = {
    from: "kazipulse.support@gmail.com",
    to: "ada@example.com",
    subject: "Welcome",
    text: "Welcome to KaziPulse — karibu.",
    html: "<p>Welcome to KaziPulse — karibu.</p>",
  };
  const request: typeof fetch = async (input, init) => {
    const url = String(input);
    requests.push({ url, init });
    if (url === "https://oauth2.googleapis.com/token") {
      return Response.json({ access_token: "test_access_token", expires_in: 3600 });
    }
    return new Response(null, { status: 200 });
  };

  await sendEmailWithGmail({
    gmailClientId: "test_client_id",
    gmailClientSecret: "test_client_secret",
    gmailRefreshToken: "test_refresh_token",
  }, message, request);

  assert.equal(requests[0].url, "https://oauth2.googleapis.com/token");
  assert.equal(requests[0].init?.method, "POST");
  assert.equal(
    requests[1].url,
    "https://gmail.googleapis.com/gmail/v1/users/me/messages/send",
  );
  assert.equal(
    new Headers(requests[1].init?.headers).get("authorization"),
    "Bearer test_access_token",
  );
  const raw = JSON.parse(String(requests[1].init?.body)).raw;
  const mimeMessage = Buffer.from(raw, "base64url").toString("utf8");
  assert.match(mimeMessage, /From: kazipulse\.support@gmail\.com/);
  assert.match(mimeMessage, /To: ada@example\.com/);
  assert.match(mimeMessage, /Content-Type: text\/plain; charset=UTF-8/);
  assert.match(mimeMessage, /Content-Type: text\/html; charset=UTF-8/);
  assert.ok(mimeMessage.includes(Buffer.from(message.text).toString("base64")));
  assert.ok(mimeMessage.includes(Buffer.from(message.html).toString("base64")));
});

test("reports Gmail API failures so the email job can be retried", async () => {
  let requestCount = 0;
  await assert.rejects(
    sendEmailWithGmail({
      gmailClientId: "test_client_id",
      gmailClientSecret: "test_client_secret",
      gmailRefreshToken: "test_refresh_token",
    }, {
      from: "kazipulse.support@gmail.com",
      to: "ada@example.com",
      subject: "Welcome",
      text: "Welcome to KaziPulse.",
      html: "<p>Welcome to KaziPulse.</p>",
    }, async () => {
      requestCount += 1;
      return requestCount === 1
        ? Response.json({ access_token: "test_access_token" })
        : new Response(null, { status: 403 });
    }),
    /Gmail API send request failed with HTTP 403/,
  );
});

test("stores a valid application, queues both emails, and protects admin data", async (t) => {
  const database = createDatabase(":memory:");
  let emailWorkerCalls = 0;
  const config = {
    signupUrl: "https://signup.example.com/create",
    adminPassword: "test-password",
    secondEmailDelayMinutes: 5,
    gmailClientId: "",
    gmailClientSecret: "",
    gmailRefreshToken: "",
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
  const homepageHtml = await homepage.text();
  assert.match(homepageHtml, /Contributor Onboarding Form/);
  assert.ok(homepageHtml.includes(
    "We strictly limited our first wave of signups to block bots and spam accounts, "
      + "protecting task availability and payouts for real workers. With our initial "
      + "verification complete, we’ve released a limited batch of extra slots - grab "
      + "yours while they’re open!",
  ));
  assert.match(homepageHtml, /Your application has been received\. We’re preparing your next step\./);
  assert.doesNotMatch(homepageHtml, /confirmation and next steps by email/i);
  assert.match(homepageHtml, /id="signup-step" hidden/);
  assert.match(homepageHtml, /}, 20_000\)/);
  assert.equal((await fetch(`${baseUrl}/admin.html`)).status, 404);

  const payload = {
    fullName: "Ada Example",
    email: "ada@example.com",
    tasks: ["AI Feedback & Text Tasks"],
    country: "Uganda",
    mobileMoneyEligible: "Yes",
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
  assert.equal(submission.mobileMoneyEligible, "Yes");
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
