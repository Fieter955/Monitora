import {clsx, type ClassValue} from "clsx";
import {twMerge} from "tailwind-merge";

/** Menggabungkan class Tailwind secara kondisional dengan resolusi konflik utility. */
export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}
