import type { ComponentPropsWithoutRef } from "react";
import { textButtonClassName } from "./controlStyles";

export default function HistoryNavigationButton({
  className = "",
  ...props
}: Omit<ComponentPropsWithoutRef<"button">, "type">) {
  return (
    <button
      {...props}
      type="button"
      className={`${textButtonClassName} min-h-11 rounded-md border-0 bg-transparent text-xs/5 font-semibold text-[#2d5185] hover:underline ${className}`}
    />
  );
}
