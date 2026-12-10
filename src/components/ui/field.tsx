"use client";

import { useId, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from "react";

export function Field({
  label,
  hint,
  error,
  required,
  children,
  className = "",
}: {
  label?: ReactNode;
  hint?: ReactNode;
  error?: string;
  required?: boolean;
  children: ReactNode;
  className?: string;
}) {
  const id = useId();
  return (
    <div className={`space-y-1.5 ${className}`}>
      {label && (
        <label htmlFor={id} className="block text-xs font-medium text-navy-700">
          {label}
          {required && <span className="text-rose-500 ms-0.5">*</span>}
        </label>
      )}
      {label ? (
        <div>{children}</div>
      ) : children}
      {hint && !error && <p className="text-[11px] text-navy-400 leading-relaxed">{hint}</p>}
      {error && <p className="text-[11px] text-rose-600">{error}</p>}
    </div>
  );
}

const inputBase =
  "w-full h-10 rounded-lg border border-navy-200 bg-white px-3 text-sm text-navy-900 placeholder:text-navy-300 focus:border-teal-400 focus:ring-2 focus:ring-teal-100 outline-none disabled:bg-navy-50 disabled:text-navy-400";

export function Input({ className = "", ...rest }: InputHTMLAttributes<HTMLInputElement>) {
  return <input className={`${inputBase} ${className}`} {...rest} />;
}

export function Textarea({ className = "", rows = 3, ...rest }: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea rows={rows} className={`${inputBase} h-auto py-2 leading-relaxed ${className}`} {...rest} />;
}

export function Select({
  className = "",
  children,
  ...rest
}: SelectHTMLAttributes<HTMLSelectElement> & { children: ReactNode }) {
  return (
    <select className={`${inputBase} cursor-pointer ${className}`} {...rest}>
      {children}
    </select>
  );
}

/** Compact label + input row used in filters and forms. */
export function FormRow({ children, cols = 2 }: { children: ReactNode; cols?: 1 | 2 | 3 | 4 }) {
  const span = { 1: "sm:col-span-1", 2: "sm:col-span-1", 3: "sm:col-span-1", 4: "sm:col-span-1" } as const;
  void span;
  const gridCols = { 1: "grid-cols-1", 2: "sm:grid-cols-2", 3: "sm:grid-cols-3", 4: "sm:grid-cols-4" } as const;
  return <div className={`grid grid-cols-1 ${gridCols[cols]} gap-4`}>{children}</div>;
}
