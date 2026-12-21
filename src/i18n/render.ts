// Turns core messages into text in the current language; shared by the screen, the export and the tests.
import { isMessage } from "../core/message";
import type { ListValue, Message, MessageValue } from "../core/message";
import { i18n } from "./index";

function renderItem(item: string | Message, quoted: boolean): string {
  if (typeof item !== "string") return renderMessage(item);
  return quoted ? i18n.t("common.quote", { text: item }) : item;
}

/** "“A”, “B” and 3 more" (quoted) or "2 forms, 1 report" (plain), with the separators of the current language. */
export function renderList({ items, quoted, more }: ListValue): string {
  const parts = items.map((item) => renderItem(item, quoted));
  if (more > 0) parts.push(i18n.t("common.more", { count: more }));
  return new Intl.ListFormat(i18n.language, { style: "long", type: quoted ? "conjunction" : "unit" }).format(parts);
}

function renderValue(value: MessageValue): string | number {
  if (typeof value === "string" || typeof value === "number") return value;
  return isMessage(value) ? renderMessage(value) : renderList(value);
}

export function renderMessage({ key, values = {} }: Message): string {
  return i18n.t(key, Object.fromEntries(Object.entries(values).map(([name, value]) => [name, renderValue(value)])));
}
