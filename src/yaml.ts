export type Yaml = string | boolean | Yaml[] | { [key: string]: Yaml };

function parseScalar(raw: string): string | boolean {
  let value = raw.trim();
  if (
    (value.startsWith('"') && value.endsWith('"') && value.length >= 2) ||
    (value.startsWith("'") && value.endsWith("'") && value.length >= 2)
  ) {
    return value.slice(1, -1);
  }
  value = value.replace(/\s+#.*$/, "").trim();
  if (value === "true") return true;
  if (value === "false") return false;
  if (value === "null" || value === "~") return "";
  return value;
}

function parseInlineList(raw: string): Yaml[] | null {
  const value = raw.trim();
  if (!value.startsWith("[") || !value.endsWith("]")) return null;
  const inner = value.slice(1, -1).trim();
  if (!inner) return [];
  return inner.split(",").map((part) => parseScalar(part.trim()));
}

/**
 * Indent-sensitive YAML subset: nested maps, scalar lists, and lists of maps.
 * Enough for routes, skill frontmatter, and design specs. Not a general YAML library.
 */
export function parseSimpleYaml(text: string): Record<string, Yaml> {
  const root: Record<string, Yaml> = {};
  const frames: { indent: number; value: Record<string, Yaml> | Yaml[] }[] = [{ indent: -1, value: root }];
  const lines = text.split(/\r?\n/);
  const nextContent = (start: number): string => {
    for (let i = start; i < lines.length; i++) {
      const candidate = lines[i] ?? "";
      if (!candidate.trim() || candidate.trim().startsWith("#")) continue;
      return candidate;
    }
    return "";
  };
  for (let index = 0; index < lines.length; index++) {
    const rawLine = lines[index] ?? "";
    if (!rawLine.trim() || rawLine.trim().startsWith("#")) continue;
    const indent = rawLine.match(/^ */)?.[0].length ?? 0;
    const trimmed = rawLine.trim();
    while (frames.length > 1 && indent <= frames[frames.length - 1]!.indent) frames.pop();
    const parent = frames[frames.length - 1]!.value;
    if (trimmed.startsWith("- ")) {
      if (!Array.isArray(parent)) throw new Error(`yaml list item outside a list: ${rawLine}`);
      const payload = trimmed.slice(2).trim();
      const kv = payload.match(/^([^:]+):\s*(.*)$/);
      if (!kv) {
        parent.push(parseScalar(payload));
        continue;
      }
      const obj: Record<string, Yaml> = {};
      const scalar = kv[2] ?? "";
      if (scalar.trim()) {
        const inline = parseInlineList(scalar);
        obj[kv[1]!.trim()] = inline ?? parseScalar(scalar);
      }
      parent.push(obj);
      frames.push({ indent, value: obj });
      continue;
    }
    const kv = trimmed.match(/^([^:]+):\s*(.*)$/);
    if (!kv) throw new Error(`yaml line: ${rawLine}`);
    if (Array.isArray(parent)) throw new Error(`yaml key inside a list: ${rawLine}`);
    const key = kv[1]!.trim();
    const scalar = kv[2] ?? "";
    if (!scalar.trim()) {
      const upcoming = nextContent(index + 1).trim();
      if (upcoming.startsWith("- ")) {
        const list: Yaml[] = [];
        parent[key] = list;
        frames.push({ indent, value: list });
      } else {
        const child: Record<string, Yaml> = {};
        parent[key] = child;
        frames.push({ indent, value: child });
      }
      continue;
    }
    const inline = parseInlineList(scalar);
    parent[key] = inline ?? parseScalar(scalar);
  }
  return root;
}

export function yamlStrings(value: Yaml | undefined): string[] {
  if (typeof value === "string") return value.trim() ? [value.trim()] : [];
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === "string" && item.trim().length > 0).map((item) => item.trim());
}

export function splitFrontmatter(text: string): { data: Record<string, Yaml>; body: string } {
  const normalized = text.replace(/^\uFEFF/, "");
  if (!normalized.startsWith("---\n") && !normalized.startsWith("---\r\n")) return { data: {}, body: text };
  const firstBreak = normalized.indexOf("\n");
  const rest = normalized.slice(firstBreak + 1);
  const close = rest.search(/\r?\n---\s*(?:\r?\n|$)/);
  if (close < 0) return { data: {}, body: text };
  const yaml = rest.slice(0, close);
  const marker = rest.slice(close).match(/^\r?\n---\s*(?:\r?\n|$)/);
  const body = rest.slice(close + (marker?.[0].length ?? 0));
  return { data: parseSimpleYaml(yaml), body };
}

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
