import { ApiProblem } from "@/lib/api/client";
import { normalizePhone } from "@/lib/phoneNumber";

/**
 * A refusal already received, as a reason to stop offering the control. Only 403: any
 * other refusal is a reason to try again with different input.
 */
export function refusalReason(error: unknown): string | null {
  if (error instanceof ApiProblem && error.status === 403) {
    return error.remediation ?? error.message;
  }
  return null;
}

/** The owner as the operator heard them: who the invitation goes to. */
export interface OwnerDetails {
  name: string;
  email: string;
  phone: string;
}

/** What is wrong with an owner's mobile as typed; null when it can be read, or was left empty. */
export function ownerPhoneProblem(typed: string): string | null {
  return typed.trim() === "" || normalizePhone(typed) !== null
    ? null
    : "Enter a phone number, like 98765 43210 or +91 98765 43210.";
}

/** The mobile as the server takes it: with its country code, or null when none was typed. */
export function ownerPhone(typed: string): string | null {
  return typed.trim() === "" ? null : (normalizePhone(typed) ?? typed.trim());
}
