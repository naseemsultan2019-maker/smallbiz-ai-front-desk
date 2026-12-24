import { after } from "next/server";
import { errorMessage } from "./json";

/**
 * Runs `task` once the HTTP response has been sent, so a webhook is acknowledged at once however slow the AI is.
 * (httpSMS and Meta both give up after 5 seconds, and Meta unsubscribes a Page whose webhooks keep timing out.)
 * Outside a request (tests, scripts) there is no response to wait for, so the task simply runs now.
 * Never throws: work that is lost here is picked up by recoverMissedReplies().
 */
export async function runInBackground(label: string, task: () => Promise<void>): Promise<void> {
  const safe = async () => {
    try {
      await task();
    } catch (err) {
      console.error(`[background] ${label} failed`, errorMessage(err));
    }
  };
  try {
    after(safe);
  } catch {
    await safe();
  }
}
