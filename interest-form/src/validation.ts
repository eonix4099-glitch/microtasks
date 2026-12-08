export const TASK_OPTIONS = [
  "Short Surveys & Consumer Research",
  "App / Website UX Testing",
  "AI Feedback & Text Tasks",
  "Local Language / Voice Tasks",
] as const;

export const COUNTRIES = [
  "Kenya",
  "Uganda",
  "Tanzania",
  "Nigeria",
  "South Africa",
  "Other",
] as const;

export const WEEKLY_HOURS = [
  "Under 5 hours",
  "5–10 hours",
  "10+ hours",
] as const;

export type YesNo = "Yes" | "No";

export interface SubmissionInput {
  fullName: string;
  email: string;
  tasks: (typeof TASK_OPTIONS)[number][];
  country: (typeof COUNTRIES)[number];
  mobileMoneyEligible: YesNo | null;
  computerAndInternet: YesNo;
  weeklyHours: (typeof WEEKLY_HOURS)[number];
  agreedTerms: true;
}

export type ValidationResult =
  | { ok: true; value: SubmissionInput }
  | { ok: false; errors: Record<string, string> };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isOneOf<T extends readonly string[]>(
  value: unknown,
  options: T,
): value is T[number] {
  return typeof value === "string" && options.some((option) => option === value);
}

export function validateSubmission(input: unknown): ValidationResult {
  if (!isRecord(input)) {
    return { ok: false, errors: { form: "Please submit a valid form." } };
  }

  const errors: Record<string, string> = {};
  const fullName =
    typeof input.fullName === "string" ? input.fullName.trim() : "";
  const email = typeof input.email === "string" ? input.email.trim() : "";

  if (!fullName || fullName.length > 120) {
    errors.fullName = "Enter your name (up to 120 characters).";
  }
  if (
    email.length > 254 ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
  ) {
    errors.email = "Enter a valid email address.";
  }

  const tasks = Array.isArray(input.tasks) ? input.tasks : [];
  if (
    tasks.length === 0 ||
    tasks.some((task) => !isOneOf(task, TASK_OPTIONS))
  ) {
    errors.tasks = "Select at least one valid task.";
  }

  if (!isOneOf(input.country, COUNTRIES)) {
    errors.country = "Select a country from the list.";
  }

  let mobileMoneyEligible: YesNo | null = null;
  if (input.country === "Kenya") {
    if (input.mobileMoneyEligible === "Yes" || input.mobileMoneyEligible === "No") {
      mobileMoneyEligible = input.mobileMoneyEligible;
    } else {
      errors.mobileMoneyEligible = "Choose Yes or No.";
    }
  }

  let computerAndInternet: YesNo = "No";
  if (input.computerAndInternet === "Yes" || input.computerAndInternet === "No") {
    computerAndInternet = input.computerAndInternet;
  } else {
    errors.computerAndInternet = "Choose Yes or No.";
  }

  if (!isOneOf(input.weeklyHours, WEEKLY_HOURS)) {
    errors.weeklyHours = "Choose your available hours.";
  }
  if (input.agreedTerms !== true) {
    errors.agreedTerms = "You must agree before submitting.";
  }

  if (Object.keys(errors).length > 0) {
    return { ok: false, errors };
  }

  return {
    ok: true,
    value: {
      fullName,
      email,
      tasks: [...new Set(tasks as SubmissionInput["tasks"])],
      country: input.country as SubmissionInput["country"],
      mobileMoneyEligible,
      computerAndInternet,
      weeklyHours: input.weeklyHours as SubmissionInput["weeklyHours"],
      agreedTerms: true,
    },
  };
}
