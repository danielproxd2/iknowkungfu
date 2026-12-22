/** Quote a repo path for the shell that runs catalog commands. Plain paths stay readable. */
export function shellQuote(file: string): string {
  const safe = file.startsWith("-") ? `./${file}` : file;
  if (/^[\w@%+=:,./-]+$/.test(safe)) return safe;
  return process.platform === "win32" ? `"${safe}"` : `'${safe.replaceAll("'", `'\\''`)}'`;
}

/** Fill the `{file}` slot of a test-file command. */
export function fillFile(command: string, file: string): string {
  return command.replaceAll("{file}", () => shellQuote(file));
}
