import english from "./en.json";
import { currentLanguage } from "./language";

type Message = keyof typeof english;

/** Translate literal UI messages only. Arguments are inserted exactly once,
 * so user input like "$&", "{0}" or a Chinese filename remains untouched. */
export function tr(key: Message, ...args: unknown[]): string {
  const template = currentLanguage() === "en" ? english[key] : key;
  return args.length ? template.replace(/\{(\d+)\}/g, (_, index) => String(args[Number(index)])) : template;
}

// Only server-owned error messages pass through here, never document fields.
export function localizedError(message: string): string {
  return Object.prototype.hasOwnProperty.call(english, message) ? tr(message as Message) : message;
}
