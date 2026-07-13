import type { ConfigSchema } from "./api";

export type ConfigValues = Record<string, Record<string, string[]>>;

export interface ParsedIni {
  sectionOrder: string[];
  values: ConfigValues;
}

function ensureSection(values: ConfigValues, section: string): Record<string, string[]> {
  if (!values[section]) values[section] = {};
  return values[section];
}

function ensureKey(sectionValues: Record<string, string[]>, key: string): string[] {
  if (!sectionValues[key]) sectionValues[key] = [];
  return sectionValues[key];
}

export function parseIni(content: string): ParsedIni {
  const values: ConfigValues = {};
  const sectionOrder: string[] = [];
  let currentSection = "";

  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#") || line.startsWith(";")) continue;

    const sectionMatch = line.match(/^\[(.+)]$/);
    if (sectionMatch) {
      currentSection = sectionMatch[1].trim();
      if (!currentSection) continue;
      ensureSection(values, currentSection);
      if (!sectionOrder.includes(currentSection)) sectionOrder.push(currentSection);
      continue;
    }

    const eq = line.indexOf("=");
    if (eq <= 0 || !currentSection) continue;
    const key = line.slice(0, eq).trim();
    const value = line.slice(eq + 1).trim();
    if (!key) continue;
    const sec = ensureSection(values, currentSection);
    ensureKey(sec, key).push(value);
  }

  return { sectionOrder, values };
}

export function normalizeValues(schema: ConfigSchema, parsed: ParsedIni): ConfigValues {
  const next: ConfigValues = {};
  for (const section of schema.sections) {
    const sec = ensureSection(next, section.name);
    const parsedSec = parsed.values[section.name] ?? {};
    for (const opt of section.options) {
      sec[opt.key] = [...(parsedSec[opt.key] ?? [])];
    }
  }
  return next;
}

export function stringifyIni(
  values: ConfigValues,
  schema: ConfigSchema,
  includeEmptySection = false,
): string {
  const lines: string[] = [];
  for (const section of schema.sections) {
    const secValues = values[section.name] ?? {};
    const optionLines: string[] = [];
    for (const option of section.options) {
      const arr = secValues[option.key] ?? [];
      for (const val of arr) {
        if (val.trim().length === 0) continue;
        optionLines.push(`${option.key}=${val}`);
      }
    }
    if (optionLines.length === 0 && !includeEmptySection) continue;
    lines.push(`[${section.name}]`);
    lines.push(...optionLines);
    lines.push("");
  }

  while (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
  return lines.join("\n");
}

export function setValue(values: ConfigValues, section: string, key: string, value: string[]): ConfigValues {
  return {
    ...values,
    [section]: {
      ...(values[section] ?? {}),
      [key]: value,
    },
  };
}

export function firstValue(values: ConfigValues, section: string, key: string): string {
  return values[section]?.[key]?.[0] ?? "";
}

export function isTruthyIni(v: string): boolean {
  const x = v.trim().toLowerCase();
  return x === "1" || x === "true" || x === "yes" || x === "on";
}
