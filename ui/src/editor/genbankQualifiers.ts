/**
 * bio-parsers hard-wraps qualifiers at arbitrary characters. GenBank readers
 * insert a space between note/label continuation lines, splitting words or DNA
 * identifiers. Keep each qualifier's exact value on one physical line. This also
 * preserves spaces when re-importing through bio-parsers, whose continuation
 * semantics differ from ordinary GenBank readers. Content takes priority over
 * the preferred display width; feature locations and sequence lines stay intact.
 */
export function reflowGenbankQualifiers(text: string): string {
  const indent = " ".repeat(21);
  const qualifier = /^ {21}\/[A-Za-z][A-Za-z0-9_]*=/;
  const lines = text.split(/\r?\n/);
  const output: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (!qualifier.test(line)) { output.push(line); continue; }
    let value = line.slice(21);
    while (i + 1 < lines.length && lines[i + 1]!.startsWith(indent) && !qualifier.test(lines[i + 1]!)) {
      const continuation = lines[++i]!.slice(21);
      // The serializer also writes a closing quote on an 80-column first
      // line when just one or two value characters remain on the next line.
      if (line.length === 80 && value === line.slice(21) && value.endsWith('"') &&
          continuation.length <= 3 && continuation.endsWith('"')) value = value.slice(0, -1);
      value += continuation;
    }
    output.push(indent + value);
  }
  return output.join("\r\n");
}
