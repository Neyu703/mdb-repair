// Translatable messages: the core never builds sentences, it only names a key plus values. The UI (and the report
// export) renders them in the chosen language, so the web worker stays free of texts and of i18next.
import type en from "../i18n/en.json";

type PluralSuffix = "zero" | "one" | "two" | "few" | "many" | "other";
type BaseKey<Key extends string> = Key extends `${infer Base}_${PluralSuffix}` ? Base : Key;

/** Every key of en.json, with the plural suffixes removed; a typo fails the type check. */
export type MessageKey = BaseKey<keyof typeof en & string>;

/** Items shown as a list; `quoted` puts each string in the language's quotation marks. `more` counts items left out. */
export type ListValue = { items: readonly (string | Message)[]; quoted: boolean; more: number };

export type MessageValue = string | number | Message | ListValue;

/** A text to show: a key plus the values for its placeholders. A `count` value selects the plural form. */
export type Message = { key: MessageKey; values?: Record<string, MessageValue> };

export function message(key: MessageKey, values?: Record<string, MessageValue>): Message {
  return values ? { key, values } : { key };
}

/** Names as a quoted list, at most `max` of them; the rest is only counted. */
export function quotedList(names: readonly string[], max = 5): ListValue {
  return { items: names.slice(0, max), quoted: true, more: Math.max(0, names.length - max) };
}

/** Messages joined as a plain list, e.g. "2 forms, 1 report". */
export function messageList(items: readonly Message[]): ListValue {
  return { items, quoted: false, more: 0 };
}

export function isMessage(value: MessageValue): value is Message {
  return typeof value === "object" && "key" in value;
}
