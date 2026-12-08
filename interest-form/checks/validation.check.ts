import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createDatabase } from "../src/server.js";
import { validateSubmission } from "../src/validation.js";

const validSubmission = {
  fullName: "  Ada Example ",
  email: "ada@example.com",
  tasks: ["AI Feedback & Text Tasks"],
  country: "Kenya",
  mobileMoneyEligible: "Yes",
  computerAndInternet: "Yes",
  weeklyHours: "5–10 hours",
  agreedTerms: true,
};

test("validates and trims a complete Kenya application", () => {
  const result = validateSubmission(validSubmission);
  assert.equal(result.ok, true);
  if (result.ok) {
    assert.equal(result.value.fullName, "Ada Example");
    assert.equal(result.value.mobileMoneyEligible, "Yes");
  }
});

test("requires payout eligibility only for Kenya and clears it elsewhere", () => {
  const missingKenyaAnswer = validateSubmission({
    ...validSubmission,
    mobileMoneyEligible: null,
  });
  assert.equal(missingKenyaAnswer.ok, false);
  if (!missingKenyaAnswer.ok) {
    assert.equal("mobileMoneyEligible" in missingKenyaAnswer.errors, true);
  }

  const otherCountry = validateSubmission({
    ...validSubmission,
    country: "Uganda",
    mobileMoneyEligible: "Yes",
  });
  assert.equal(otherCountry.ok, true);
  if (otherCountry.ok) {
    assert.equal(otherCountry.value.mobileMoneyEligible, null);
  }
});

test("rejects invalid task choices, malformed email, and missing agreement", () => {
  const result = validateSubmission({
    ...validSubmission,
    email: "not-an-email",
    tasks: ["unknown task"],
    agreedTerms: false,
  });
  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.deepEqual(Object.keys(result.errors).sort(), ["agreedTerms", "email", "tasks"]);
  }
});

test("persists submissions and queued emails after reopening the SQLite file", () => {
  const directory = mkdtempSync(join(tmpdir(), "kazipulse-form-"));
  const databasePath = join(directory, "kazipulse.db");
  try {
    const firstDatabase = createDatabase(databasePath);
    firstDatabase.prepare(`
      INSERT INTO submissions (
        full_name, email, tasks_json, country, mobile_money_eligible,
        computer_and_internet, weekly_hours, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run("Ada Example", "ada@example.com", '["AI Feedback & Text Tasks"]', "Kenya", "Yes", "Yes", "5–10 hours", new Date().toISOString());
    firstDatabase.prepare(`
      INSERT INTO email_jobs (submission_id, email_type, due_at)
      VALUES (1, 'initial', ?), (1, 'followup', ?)
    `).run(new Date().toISOString(), new Date().toISOString());
    firstDatabase.close();

    const reopenedDatabase = createDatabase(databasePath);
    try {
      const submission = reopenedDatabase.prepare(
        "SELECT full_name FROM submissions WHERE id = 1",
      ).get();
      const queuedJobs = reopenedDatabase.prepare(
        "SELECT COUNT(*) AS count FROM email_jobs WHERE submission_id = 1",
      ).get();
      assert.equal(submission?.full_name, "Ada Example");
      assert.equal(queuedJobs?.count, 2);
    } finally {
      reopenedDatabase.close();
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
