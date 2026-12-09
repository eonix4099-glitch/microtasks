import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { createDatabase } from "../src/server.js";
import { COUNTRIES, validateSubmission } from "../src/validation.js";

const validSubmission = {
  fullName: "  Ada Example ",
  email: "ada@example.com",
  tasks: ["AI Feedback & Text Tasks"],
  country: "Ghana",
  mobileMoneyEligible: "Yes",
  computerAndInternet: "Yes",
  weeklyHours: "5–10 hours",
  startAvailability: "This week",
  agreedTerms: true,
};

test("offers all 54 African countries once", () => {
  assert.equal(COUNTRIES.length, 54);
  assert.equal(new Set(COUNTRIES).size, 54);
});

test("validates and trims a complete application", () => {
  const result = validateSubmission(validSubmission);
  assert.equal(result.ok, true);
  if (result.ok) {
    assert.equal(result.value.fullName, "Ada Example");
    assert.equal(result.value.mobileMoneyEligible, "Yes");
  }
});

test("requires payout eligibility for every African country", () => {
  const missingPayoutAnswer = validateSubmission({
    ...validSubmission,
    mobileMoneyEligible: null,
  });
  assert.equal(missingPayoutAnswer.ok, false);
  if (!missingPayoutAnswer.ok) {
    assert.equal("mobileMoneyEligible" in missingPayoutAnswer.errors, true);
  }

  const otherCountry = validateSubmission({
    ...validSubmission,
    country: "Uganda",
    mobileMoneyEligible: "Yes",
  });
  assert.equal(otherCountry.ok, true);
  if (otherCountry.ok) {
    assert.equal(otherCountry.value.mobileMoneyEligible, "Yes");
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

test("validates today's availability date and rejects invalid or past dates", () => {
  const today = new Date().toISOString().slice(0, 10);
  const validDate = validateSubmission({
    ...validSubmission,
    startAvailability: today,
  });
  assert.equal(validDate.ok, true);

  const invalidDate = validateSubmission({
    ...validSubmission,
    startAvailability: "2026-02-30",
  });
  assert.equal(invalidDate.ok, false);
  if (!invalidDate.ok) {
    assert.equal("startAvailability" in invalidDate.errors, true);
  }

  const yesterday = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
  const pastDate = validateSubmission({
    ...validSubmission,
    startAvailability: yesterday,
  });
  assert.equal(pastDate.ok, false);

  const missingDate = validateSubmission({
    ...validSubmission,
    startAvailability: "Choose a date",
  });
  assert.equal(missingDate.ok, false);
});

test("adds the availability column to an existing database", () => {
  const directory = mkdtempSync(join(tmpdir(), "kazipulse-form-migration-"));
  const databasePath = join(directory, "kazipulse.db");
  try {
    const legacyDatabase = new DatabaseSync(databasePath);
    legacyDatabase.exec(`
      CREATE TABLE submissions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        full_name TEXT NOT NULL,
        email TEXT NOT NULL,
        tasks_json TEXT NOT NULL,
        country TEXT NOT NULL,
        mobile_money_eligible TEXT,
        computer_and_internet TEXT NOT NULL,
        weekly_hours TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      INSERT INTO submissions (
        full_name, email, tasks_json, country, computer_and_internet,
        weekly_hours, created_at
      ) VALUES (
        'Ada Example', 'ada@example.com', '[]', 'Uganda', 'Yes',
        '5–10 hours', '2026-01-01T00:00:00.000Z'
      );
    `);
    legacyDatabase.close();

    const migratedDatabase = createDatabase(databasePath);
    try {
      const submission = migratedDatabase.prepare(
        "SELECT full_name, start_availability FROM submissions WHERE id = 1",
      ).get();
      assert.equal(submission?.full_name, "Ada Example");
      assert.equal(submission?.start_availability, null);
    } finally {
      migratedDatabase.close();
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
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
        computer_and_internet, weekly_hours, start_availability, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run("Ada Example", "ada@example.com", '["AI Feedback & Text Tasks"]', "Ghana", "Yes", "Yes", "5–10 hours", "This week", new Date().toISOString());
    firstDatabase.prepare(`
      INSERT INTO email_jobs (submission_id, email_type, due_at)
      VALUES (1, 'initial', ?), (1, 'followup', ?)
    `).run(new Date().toISOString(), new Date().toISOString());
    firstDatabase.close();

    const reopenedDatabase = createDatabase(databasePath);
    try {
      const submission = reopenedDatabase.prepare(
        "SELECT full_name, start_availability FROM submissions WHERE id = 1",
      ).get();
      const queuedJobs = reopenedDatabase.prepare(
        "SELECT COUNT(*) AS count FROM email_jobs WHERE submission_id = 1",
      ).get();
      assert.equal(submission?.full_name, "Ada Example");
      assert.equal(submission?.start_availability, "This week");
      assert.equal(queuedJobs?.count, 2);
    } finally {
      reopenedDatabase.close();
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
