/** Indent-sensitive map parser for the workflow files this factory ships. Not a general YAML library. */
export function parseYamlMaps(text: string): Record<string, unknown> {
  const root: Record<string, unknown> = {};
  const stack: { indent: number; obj: Record<string, unknown> }[] = [{ indent: -1, obj: root }];
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim() || line.trim().startsWith("#")) continue;
    const indent = line.match(/^ */)?.[0].length ?? 0;
    const match = line.trim().match(/^([^:]+):\s*(.*)$/);
    if (!match) throw new Error(`bad workflow line: ${line}`);
    const key = match[1]!.trim();
    let raw = match[2]!.trim();
    if (raw && !raw.startsWith('"') && !raw.startsWith("'")) raw = raw.replace(/\s+#.*$/, "");
    while (stack.length > 1 && indent <= stack[stack.length - 1]!.indent) stack.pop();
    const parent = stack[stack.length - 1]!.obj;
    if (!raw) {
      const child: Record<string, unknown> = {};
      parent[key] = child;
      stack.push({ indent, obj: child });
    } else {
      parent[key] = raw.replace(/^["']|["']$/g, "");
    }
  }
  return root;
}
