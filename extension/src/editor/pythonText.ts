/**
 * Python source with comments and the insides of strings blanked out (replaced by spaces), so a
 * line-based check can't match inside them. Columns stay where they were. Quotes are kept, so
 * `"robot"` still reads as a string. Triple-quoted strings can span lines.
 */
export function codeOnly(lines: readonly string[]): string[] {
  let open: string | undefined; // the quote of a string still open at the end of the last line
  return lines.map((line) => {
    let out = "";
    let i = 0;
    while (i < line.length) {
      if (open) {
        if (line[i] === "\\") {
          out += "  ".slice(0, Math.min(2, line.length - i));
          i += 2;
        } else if (line.startsWith(open, i)) {
          out += open;
          i += open.length;
          open = undefined;
        } else {
          out += " ";
          i += 1;
        }
        continue;
      }
      const ch = line[i]!;
      if (ch === "#") {
        out += " ".repeat(line.length - i);
        break;
      }
      if (ch === '"' || ch === "'") {
        open = line.startsWith(ch.repeat(3), i) ? ch.repeat(3) : ch;
        out += open;
        i += open.length;
        continue;
      }
      out += ch;
      i += 1;
    }
    // A single-quoted string can't run past the end of its line (outside a backslash continuation).
    if (open && open.length === 1) open = undefined;
    return out;
  });
}
