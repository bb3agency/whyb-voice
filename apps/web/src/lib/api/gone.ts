import { ApiProblem } from "./client";

/**
 * A removal whose answer was lost is pressed again, and the server then says there is nothing
 * there (404). That is what the press asked for, so it counts as done rather than as a failure.
 */
export async function goneIsDone<T>(request: Promise<T>): Promise<T | undefined> {
  try {
    return await request;
  } catch (error) {
    if (error instanceof ApiProblem && error.status === 404) return undefined;
    throw error;
  }
}
