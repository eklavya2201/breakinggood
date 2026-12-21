const PRIVATE_OR_MISSING = /repository not found|authentication failed|terminal prompts disabled|could not read username|could not read password/i;

/** Turn git clone output into the message a user should see. */
export function cloneFailureMessage(output: string): string {
  if (PRIVATE_OR_MISSING.test(output)) {
    return "this repo is private or doesn't exist. If it's yours, clone it yourself and run `breakinggood <folder>`";
  }
  return "git clone failed:\n" + output.trim();
}
