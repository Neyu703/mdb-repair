import { message } from "./message";
import type { Message } from "./message";

export function validateFile(file: Pick<File, "name" | "size">): Message | null {
  if (!/\.(mdb|accdb)$/i.test(file.name)) return message("validate.extension");
  if (file.size === 0) return message("validate.empty");
  return null;
}
