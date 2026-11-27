import { useEffect, useRef } from 'react';

/**
 * Checkbox with a 44 px hit area around its 20 px box (UX spec: checkboxes have a larger clickable area; WCAG 2.5.8)
 * and the "indeterminate" state for "select all" when only some rows are selected.
 */
export function Checkbox({
  checked,
  indeterminate,
  onChange,
  label,
}: {
  checked: boolean;
  indeterminate?: boolean;
  onChange: () => void;
  label: string;
}) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = !!indeterminate;
  }, [indeterminate]);
  return (
    <label className="-m-2.5 flex size-11 shrink-0 cursor-pointer items-center justify-center">
      <input
        ref={ref}
        type="checkbox"
        className="size-5 accent-[rgb(var(--primary-solid))]"
        checked={checked}
        onChange={onChange}
        aria-label={label}
      />
    </label>
  );
}
