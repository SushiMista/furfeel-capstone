// shadcn's Calendar in FurFeel's token colors, styled for picking a range of days.
// It runs on react-day-picker 8, the version Tremor brings. shadcn's newest one, and the
// Base UI popover it pairs with, need date-fns 4, and Tremor needs 3.
import type { ComponentProps } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { DayPicker } from "react-day-picker";

const RANGE_END = "aria-selected:bg-brand aria-selected:font-semibold aria-selected:text-surface";

export function Calendar(props: ComponentProps<typeof DayPicker>) {
  return (
    <DayPicker
      className="p-3"
      classNames={{
        months: "flex flex-col gap-4 sm:flex-row",
        caption: "relative mb-2 flex h-8 items-center justify-center",
        caption_label: "text-sm font-semibold text-ink",
        nav_button:
          "absolute top-0 inline-flex h-8 w-8 items-center justify-center rounded-md text-ink-muted " +
          "hover:bg-surface-alt hover:text-ink disabled:pointer-events-none disabled:opacity-40",
        nav_button_previous: "left-0",
        nav_button_next: "right-0",
        table: "border-collapse",
        head_row: "flex",
        head_cell: "w-9 text-xs font-normal text-ink-muted",
        row: "mt-1 flex",
        // Sized here too: the blank cells before the 1st have nothing inside to hold them open.
        // One soft band runs behind the whole range, rounded at its ends and at each week's.
        cell:
          "h-9 w-9 p-0 [&:has([aria-selected])]:bg-brand-soft " +
          "[&:has([aria-selected]):first-child]:rounded-l-md [&:has([aria-selected]):last-child]:rounded-r-md " +
          "[&:has(.range-start)]:rounded-l-md [&:has(.range-end)]:rounded-r-md",
        day:
          "h-9 w-9 rounded-md text-sm text-ink hover:bg-surface-alt focus-visible:relative focus-visible:z-10 " +
          "disabled:pointer-events-none disabled:text-ink-muted disabled:opacity-50",
        day_today: "[&:not([aria-selected])]:bg-surface-alt [&:not([aria-selected])]:font-semibold",
        day_range_start: `range-start ${RANGE_END}`,
        day_range_end: `range-end ${RANGE_END}`,
      }}
      components={{
        IconLeft: () => <ChevronLeft size={16} aria-hidden="true" />,
        IconRight: () => <ChevronRight size={16} aria-hidden="true" />,
      }}
      {...props}
    />
  );
}
