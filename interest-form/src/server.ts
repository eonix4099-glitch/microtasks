import { createHash, timingSafeEqual } from "node:crypto";
import { mkdirSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import express, {
  type ErrorRequestHandler,
  type NextFunction,
  type Request,
  type Response,
} from "express";
import { DatabaseSync } from "node:sqlite";
import nodemailer, { type Transporter } from "nodemailer";
import {
  validateSubmission,
  type SubmissionInput,
} from "./validation.js";

interface AppConfig {
  signupUrl: string;
  adminPassword: string;
  secondEmailDelayMinutes: number;
  smtpHost: string;
  smtpPort: number;
  smtpUser: string;
  smtpPass: string;
  fromEmail: string;
}

interface AppDependencies {
  database: DatabaseSync;
  config: AppConfig;
  processEmails: () => Promise<void>;
}

const DB_PATH = resolve(process.env.DB_PATH ?? "data/kazipulse.db");
const PUBLIC_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "../../public");
const ADMIN_PAGE = readFileSync(
  resolve(dirname(fileURLToPath(import.meta.url)), "../../private/admin.html"),
  "utf8",
);

function integerSetting(
  name: string,
  raw: string | undefined,
  fallback: number,
  min: number,
  max: number,
): number {
  const value = raw === undefined || raw === "" ? fallback : Number(raw);
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new Error(`${name} must be an integer between ${min} and ${max}.`);
  }
  return value;
}

function readConfig(): AppConfig {
  const adminPassword = process.env.ADMIN_PASSWORD ?? "";
  if (!adminPassword.trim()) {
    throw new Error("ADMIN_PASSWORD must be set before the server starts.");
  }

  const signupUrl = process.env.KAZIPULSE_SIGNUP_URL
    ?? "https://your-signup-link.com";
  let parsedSignupUrl: URL;
  try {
    parsedSignupUrl = new URL(signupUrl);
  } catch {
    throw new Error("KAZIPULSE_SIGNUP_URL must be a valid HTTP(S) URL.");
  }
  if (parsedSignupUrl.protocol !== "http:" && parsedSignupUrl.protocol !== "https:") {
    throw new Error("KAZIPULSE_SIGNUP_URL must use HTTP or HTTPS.");
  }
  const smtpUser = process.env.SMTP_USER ?? "";
  const smtpPass = process.env.SMTP_PASS ?? "";
  if (Boolean(smtpUser) !== Boolean(smtpPass)) {
    throw new Error("SMTP_USER and SMTP_PASS must either both be set or both be empty.");
  }

  return {
    signupUrl: parsedSignupUrl.toString(),
    adminPassword,
    secondEmailDelayMinutes: integerSetting(
      "SECOND_EMAIL_DELAY_MINUTES",
      process.env.SECOND_EMAIL_DELAY_MINUTES,
      5,
      0,
      525600,
    ),
    smtpHost: process.env.SMTP_HOST?.trim() ?? "",
    smtpPort: integerSetting("SMTP_PORT", process.env.SMTP_PORT, 587, 1, 65535),
    smtpUser,
    smtpPass,
    fromEmail: process.env.FROM_EMAIL?.trim() ?? "",
  };
}

export function createDatabase(filePath: string): DatabaseSync {
  mkdirSync(dirname(filePath), { recursive: true });
  const database = new DatabaseSync(filePath);
  database.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = FULL;
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS submissions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      full_name TEXT NOT NULL,
      email TEXT NOT NULL,
      tasks_json TEXT NOT NULL,
      country TEXT NOT NULL,
      mobile_money_eligible TEXT,
      computer_and_internet TEXT NOT NULL,
      weekly_hours TEXT NOT NULL,
      start_availability TEXT,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS email_jobs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      submission_id INTEGER NOT NULL REFERENCES submissions(id) ON DELETE CASCADE,
      email_type TEXT NOT NULL CHECK (email_type IN ('initial', 'followup')),
      status TEXT NOT NULL DEFAULT 'queued'
        CHECK (status IN ('queued', 'sending', 'sent')),
      due_at TEXT NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0,
      last_error TEXT,
      sent_at TEXT,
      UNIQUE (submission_id, email_type)
    );
    CREATE INDEX IF NOT EXISTS email_jobs_due_idx
      ON email_jobs(status, due_at);
    CREATE INDEX IF NOT EXISTS submissions_created_idx
      ON submissions(created_at DESC);
  `);
  const submissionColumns = database.prepare("PRAGMA table_info(submissions)").all();
  if (!submissionColumns.some((column) => column.name === "start_availability")) {
    database.exec("ALTER TABLE submissions ADD COLUMN start_availability TEXT");
  }
  database.prepare("UPDATE email_jobs SET status = 'queued' WHERE status = 'sending'").run();
  return database;
}

function htmlEscape(value: string): string {
  return value.replace(/[&<>"']/g, (character) => {
    const entities: Record<string, string> = {
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    };
    return entities[character]!;
  });
}

function formatResponses(submission: SubmissionInput): string {
  return [
    `Full Name: ${submission.fullName}`,
    `Email Address: ${submission.email}`,
    `Tasks of Interest: ${submission.tasks.join(", ")}`,
    `Country of Residence: ${submission.country}`,
    ...(submission.country === "Kenya"
      ? [`M-Pesa or Airtel Money: ${submission.mobileMoneyEligible}`]
      : []),
    `Computer and Reliable Internet: ${submission.computerAndInternet}`,
    `Hours per Week: ${submission.weeklyHours}`,
    ...(submission.startAvailability
      ? [`How Soon Can You Start Taking Tasks?: ${submission.startAvailability}`]
      : []),
    "Terms: Agreed",
  ].join("\n");
}

function createEmailBody(submission: SubmissionInput): { text: string; html: string } {
  const responses = formatResponses(submission);
  const escapedResponses = htmlEscape(responses).replace(/\n/g, "<br>");
  return {
    text: `Hi ${submission.fullName},\n\nThank you for showing interest in KaziPulse Microtasks. We have received your responses:\n\n${responses}\n\nWe’ll be in touch with the next steps.`,
    html: `<p>Hi ${htmlEscape(submission.fullName)},</p><p>Thank you for showing interest in KaziPulse Microtasks. We have received your responses:</p><p>${escapedResponses}</p><p>We’ll be in touch with the next steps.</p>`,
  };
}

function createFollowupBody(
  submission: SubmissionInput,
  signupUrl: string,
): { text: string; html: string } {
  return {
    text: `Hi ${submission.fullName},\n\nThanks again for your interest in KaziPulse Microtasks. Continue by creating your account with this email address (${submission.email}):\n\n${signupUrl}\n\nAfter signing up, complete the Starter tasks, top up slots, and start paid tasks.`,
    html: `<p>Hi ${htmlEscape(submission.fullName)},</p><p>Thanks again for your interest in KaziPulse Microtasks. Create your account using <strong>${htmlEscape(submission.email)}</strong>, then complete the Starter tasks, top up slots, and start paid tasks.</p><p><a href="${htmlEscape(signupUrl)}">Create your KaziPulse account</a></p>`,
  };
}

function safePasswordMatch(candidate: string, password: string): boolean {
  const candidateHash = createHash("sha256").update(candidate).digest();
  const passwordHash = createHash("sha256").update(password).digest();
  return timingSafeEqual(candidateHash, passwordHash);
}

function requireAdmin(
  config: AppConfig,
  request: Request,
  response: Response,
  next: NextFunction,
): void {
  const header = request.header("authorization") ?? "";
  const match = /^Basic\s+([^\s]+)$/i.exec(header);
  if (match) {
    const decoded = Buffer.from(match[1]!, "base64").toString("utf8");
    const separator = decoded.indexOf(":");
    const username = separator >= 0 ? decoded.slice(0, separator) : "";
    const password = separator >= 0 ? decoded.slice(separator + 1) : "";
    if (username === "admin" && safePasswordMatch(password, config.adminPassword)) {
      next();
      return;
    }
  }
  response.setHeader("WWW-Authenticate", 'Basic realm="KaziPulse Admin"');
  response.status(401).send("Authentication required.");
}

function queryRows(database: DatabaseSync): Record<string, unknown>[] {
  return database.prepare(`
    SELECT
      s.id, s.full_name, s.email, s.tasks_json, s.country,
      s.mobile_money_eligible, s.computer_and_internet, s.weekly_hours,
      s.start_availability, s.created_at,
      initial.status AS email1_status,
      initial.attempts AS email1_attempts,
      initial.last_error AS email1_error,
      followup.status AS email2_status,
      followup.attempts AS email2_attempts,
      followup.last_error AS email2_error
    FROM submissions s
    JOIN email_jobs initial
      ON initial.submission_id = s.id AND initial.email_type = 'initial'
    JOIN email_jobs followup
      ON followup.submission_id = s.id AND followup.email_type = 'followup'
    ORDER BY s.created_at DESC, s.id DESC
  `).all();
}

function csvCell(value: unknown): string {
  let text = value === null || value === undefined ? "" : String(value);
  if (/^[\u0000-\u0020]*[=+\-@]/.test(text)) {
    text = `'${text}`;
  }
  return `"${text.replace(/"/g, '""')}"`;
}

function rowForClient(row: Record<string, unknown>): Record<string, unknown> {
  return {
    id: row.id,
    fullName: row.full_name,
    email: row.email,
    tasks: JSON.parse(String(row.tasks_json)) as string[],
    country: row.country,
    mobileMoneyEligible: row.mobile_money_eligible,
    computerAndInternet: row.computer_and_internet,
    weeklyHours: row.weekly_hours,
    startAvailability: row.start_availability,
    createdAt: row.created_at,
    email1: {
      status: row.email1_status,
      attempts: row.email1_attempts,
      error: row.email1_error,
    },
    email2: {
      status: row.email2_status,
      attempts: row.email2_attempts,
      error: row.email2_error,
    },
  };
}

export function createApp({ database, config, processEmails }: AppDependencies) {
  const app = express();
  app.disable("x-powered-by");
  app.use(express.json({ limit: "16kb" }));

  app.get("/healthz", (_request, response) => {
    response.json({ status: "ok" });
  });

  app.post("/api/submit", (request, response) => {
    const result = validateSubmission(request.body);
    if (!result.ok) {
      response.status(400).json({
        error: "Please check the highlighted fields.",
        fields: result.errors,
      });
      return;
    }

    const submission = result.value;
    const now = new Date();
    const submittedAt = now.toISOString();
    const initialDueAt = submittedAt;
    const followupDueAt = new Date(
      now.getTime() + config.secondEmailDelayMinutes * 60_000,
    ).toISOString();

    database.exec("BEGIN");
    try {
      const insert = database.prepare(`
        INSERT INTO submissions (
          full_name, email, tasks_json, country, mobile_money_eligible,
          computer_and_internet, weekly_hours, start_availability, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      const submissionId = Number(insert.run(
        submission.fullName,
        submission.email,
        JSON.stringify(submission.tasks),
        submission.country,
        submission.mobileMoneyEligible,
        submission.computerAndInternet,
        submission.weeklyHours,
        submission.startAvailability,
        submittedAt,
      ).lastInsertRowid);
      const queue = database.prepare(`
        INSERT INTO email_jobs (submission_id, email_type, due_at)
        VALUES (?, ?, ?)
      `);
      queue.run(submissionId, "initial", initialDueAt);
      queue.run(submissionId, "followup", followupDueAt);
      database.exec("COMMIT");
      void processEmails().catch((error: unknown) => {
        console.error("Email queue processing failed:", error);
      });
      response.status(201).json({ id: submissionId, signupUrl: config.signupUrl });
    } catch (error) {
      database.exec("ROLLBACK");
      throw error;
    }
  });

  app.get("/admin", (request, response, next) => {
    requireAdmin(config, request, response, next);
  }, (_request, response) => {
    response.type("html").send(ADMIN_PAGE);
  });

  app.get("/api/admin/submissions", (request, response, next) => {
    requireAdmin(config, request, response, next);
  }, (_request, response) => {
    response.json(queryRows(database).map(rowForClient));
  });

  app.get("/api/admin/submissions.csv", (request, response, next) => {
    requireAdmin(config, request, response, next);
  }, (_request, response) => {
    const columns = [
      "id", "created_at", "full_name", "email", "tasks", "country",
      "mobile_money_eligible", "computer_and_internet", "weekly_hours",
      "start_availability",
      "email1_status", "email1_attempts", "email1_error",
      "email2_status", "email2_attempts", "email2_error",
    ];
    const rows = queryRows(database).map((row) => [
      row.id,
      row.created_at,
      row.full_name,
      row.email,
      (JSON.parse(String(row.tasks_json)) as string[]).join("; "),
      row.country,
      row.mobile_money_eligible,
      row.computer_and_internet,
      row.weekly_hours,
      row.start_availability,
      row.email1_status,
      row.email1_attempts,
      row.email1_error,
      row.email2_status,
      row.email2_attempts,
      row.email2_error,
    ]);
    const csv = [
      columns.map(csvCell).join(","),
      ...rows.map((row) => row.map(csvCell).join(",")),
    ].join("\r\n");
    response
      .type("text/csv")
      .setHeader("Content-Disposition", 'attachment; filename="kazipulse-submissions.csv"')
      .send(csv);
  });

  app.use(express.static(PUBLIC_DIR, { index: "index.html" }));

  const errorHandler: ErrorRequestHandler = (error, _request, response, _next) => {
    console.error("Request failed:", error);
    const status =
      typeof error === "object" &&
      error !== null &&
      "status" in error &&
      typeof error.status === "number" &&
      error.status >= 400 &&
      error.status < 500
        ? error.status
        : 500;
    response.status(status).json({
      error: status === 413 ? "Request body is too large." : "The request could not be completed.",
    });
  };
  app.use(errorHandler);

  return app;
}

async function main(): Promise<void> {
  const port = integerSetting("PORT", process.env.PORT, 3000, 1, 65535);
  const config = readConfig();
  const database = createDatabase(DB_PATH);
  const transporter: Transporter = nodemailer.createTransport({
    host: config.smtpHost || "127.0.0.1",
    port: config.smtpPort,
    secure: config.smtpPort === 465,
    ...(config.smtpUser && config.smtpPass
      ? { auth: { user: config.smtpUser, pass: config.smtpPass } }
      : {}),
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 15_000,
  });

  let processing = false;
  const processEmails = async (): Promise<void> => {
    if (processing) return;
    processing = true;
    try {
      const jobs = database.prepare(`
        SELECT id, submission_id, email_type, attempts
        FROM email_jobs
        WHERE status = 'queued' AND due_at <= ?
        ORDER BY due_at ASC, id ASC
        LIMIT 20
      `).all(new Date().toISOString());

      for (const job of jobs) {
        const jobId = Number(job.id);
        const submissionId = Number(job.submission_id);
        const emailType = String(job.email_type);
        const attempts = Number(job.attempts) + 1;
        const submissionRow = database.prepare(`
          SELECT full_name, email, tasks_json, country, mobile_money_eligible,
            computer_and_internet, weekly_hours, start_availability
          FROM submissions WHERE id = ?
        `).get(submissionId);
        if (!submissionRow) {
          throw new Error(`Email job ${jobId} has no matching submission.`);
        }

        database.prepare(`
          UPDATE email_jobs SET status = 'sending', attempts = ? WHERE id = ?
        `).run(attempts, jobId);

        const submission: SubmissionInput = {
          fullName: String(submissionRow.full_name),
          email: String(submissionRow.email),
          tasks: JSON.parse(String(submissionRow.tasks_json)) as SubmissionInput["tasks"],
          country: String(submissionRow.country) as SubmissionInput["country"],
          mobileMoneyEligible: submissionRow.mobile_money_eligible as SubmissionInput["mobileMoneyEligible"],
          computerAndInternet: String(submissionRow.computer_and_internet) as SubmissionInput["computerAndInternet"],
          weeklyHours: String(submissionRow.weekly_hours) as SubmissionInput["weeklyHours"],
          startAvailability: submissionRow.start_availability === null
            ? null
            : String(submissionRow.start_availability) as SubmissionInput["startAvailability"],
          agreedTerms: true,
        };
        try {
          if (!config.smtpHost || !config.fromEmail) {
            throw new Error("Set SMTP_HOST and FROM_EMAIL to enable email delivery.");
          }
          const body = emailType === "initial"
            ? createEmailBody(submission)
            : createFollowupBody(submission, config.signupUrl);
          await transporter.sendMail({
            from: config.fromEmail,
            to: submission.email,
            subject: emailType === "initial"
              ? "Thanks for your interest in KaziPulse Microtasks"
              : "Your next steps with KaziPulse Microtasks",
            ...body,
          });
          database.prepare(`
            UPDATE email_jobs
            SET status = 'sent', sent_at = ?, last_error = NULL
            WHERE id = ?
          `).run(new Date().toISOString(), jobId);
        } catch (error) {
          const retryDelayMs = Math.min(60 * 60_000, 30_000 * (2 ** Math.min(attempts - 1, 7)));
          const message = error instanceof Error ? error.message : String(error);
          database.prepare(`
            UPDATE email_jobs
            SET status = 'queued', due_at = ?, last_error = ?
            WHERE id = ?
          `).run(
            new Date(Date.now() + retryDelayMs).toISOString(),
            message.slice(0, 500),
            jobId,
          );
          console.error(`Email ${emailType} for submission ${submissionId} failed; retry queued:`, error);
        }
      }
    } finally {
      processing = false;
    }
  };

  const app = createApp({ database, config, processEmails });
  const server = app.listen(port, "0.0.0.0", () => {
    console.log(`KaziPulse interest form listening on port ${port}.`);
  });

  const poller = setInterval(() => {
    void processEmails().catch((error: unknown) => {
      console.error("Email queue poll failed:", error);
    });
  }, 30_000);
  void processEmails().catch((error: unknown) => {
    console.error("Email queue startup check failed:", error);
  });

  const shutdown = (): void => {
    clearInterval(poller);
    server.close(() => {
      database.close();
      process.exit(0);
    });
  };
  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error: unknown) => {
    console.error("Unable to start KaziPulse interest form:", error);
    process.exitCode = 1;
  });
}
